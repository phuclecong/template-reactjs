import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  useCustomMutation,
  useNotification,
  type HttpError,
} from "@refinedev/core"
import type { components } from "@workspace/api/contract"
import {
  isReservedSlug,
  PAGE_DESCRIPTION_MAX,
  PAGE_ICON_NAMES,
  PAGE_ORDER_MAX,
  PAGE_ORDER_MIN,
  PAGE_SLUG_PATTERN,
  PAGE_TITLE_MAX,
  type PageIconName,
  type PageSection,
} from "@workspace/api/page-definition"
import {
  pageSubjectKey,
  type PageAccessMode,
  type PagePermissionLevel,
  type PageSubjectType,
} from "@workspace/api/page-access"
import { ADMIN_ROLE_ID } from "@workspace/api/policy"
import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import {
  Field,
  FieldError,
  FieldLabel,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Textarea } from "@workspace/ui/components/textarea"
import { XIcon } from "lucide-react"

import {
  PageSubjectPicker,
  type SubjectCandidate,
} from "@/components/page-subject-picker"
import { track } from "@/observability"
import { PAGE_ICONS } from "@/pages/page-icons"
import { usePageAccess } from "@/providers/page-access"
import { apiUrl } from "@/utils/api-url"
import { describeError, errorCode } from "@/utils/http-error"

type Page = components["schemas"]["Page"]
type PageCreateRequest = components["schemas"]["PageCreateRequest"]

const SLUG_REGEX = new RegExp(PAGE_SLUG_PATTERN)

type AdminDraft = {
  type: PageSubjectType
  id: string
  name: string
  status?: "active" | "inactive"
}

type PermissionDraft = AdminDraft & { level: PagePermissionLevel }

type FieldName =
  | "titleEn"
  | "titleVi"
  | "slug"
  | "descriptionEn"
  | "descriptionVi"
  | "order"
  | "icon"
  | "accessSettings"

type FieldErrors = Partial<Record<FieldName, string>>

/**
 * Derives the initial slug from the English title: lowercase, every run of
 * non-ASCII-alphanumeric characters collapsed to one hyphen, and leading or
 * trailing hyphens trimmed. The user may edit it until the first save.
 */
function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function isAdministratorRole(subject: { type: string; id: string }): boolean {
  return subject.type === "role" && subject.id === ADMIN_ROLE_ID
}

type ValidationResult =
  | { ok: true; payload: PageCreateRequest }
  | { ok: false; errors: FieldErrors }

/**
 * Validates the create form against the same limits the API enforces and
 * builds the request body. The server re-validates everything; this exists so
 * the user sees inline errors without a round trip.
 */
function validateCreatePage(
  values: {
    titleEn: string
    titleVi: string
    slug: string
    descriptionEn: string
    descriptionVi: string
    icon: PageIconName | ""
    section: PageSection | "none"
    order: string
    accessMode: PageAccessMode
    admins: AdminDraft[]
    permissions: PermissionDraft[]
  },
  t: ReturnType<typeof useTranslation>["t"]
): ValidationResult {
  const errors: FieldErrors = {}

  const titleEn = values.titleEn.trim()
  if (titleEn.length === 0) {
    errors.titleEn = t("pages.create.validation.titleRequired")
  } else if (titleEn.length > PAGE_TITLE_MAX) {
    errors.titleEn = t("pages.create.validation.titleTooLong")
  }

  const titleVi = values.titleVi.trim()
  if (titleVi.length > PAGE_TITLE_MAX) {
    errors.titleVi = t("pages.create.validation.titleTooLong")
  }

  const slug = values.slug.trim()
  if (slug.length === 0) {
    errors.slug = t("pages.create.validation.slugRequired")
  } else if (!SLUG_REGEX.test(slug)) {
    errors.slug = t("pages.create.validation.slugInvalid")
  } else if (isReservedSlug(slug)) {
    errors.slug = t("pages.create.validation.slugReserved")
  }

  const descriptionEn = values.descriptionEn.trim()
  const descriptionVi = values.descriptionVi.trim()
  if (
    descriptionEn.length > PAGE_DESCRIPTION_MAX ||
    descriptionVi.length > PAGE_DESCRIPTION_MAX
  ) {
    errors.descriptionEn = t("pages.create.validation.descriptionTooLong")
  }

  const orderText = values.order.trim()
  const order = Number(orderText)
  if (
    !/^\d+$/.test(orderText) ||
    !Number.isInteger(order) ||
    order < PAGE_ORDER_MIN ||
    order > PAGE_ORDER_MAX
  ) {
    errors.order = t("pages.create.validation.orderInvalid")
  }

  if (values.icon === "") {
    errors.icon = t("pages.create.validation.iconRequired")
  }

  // The pickers already prevent duplicates and admin/permission overlap; the
  // submit re-checks so a future caller cannot bypass the rule.
  const adminKeys = new Set(
    values.admins.map((admin) => pageSubjectKey(admin.type, admin.id))
  )
  const permissionKeys = new Set<string>()
  for (const permission of values.permissions) {
    const key = pageSubjectKey(permission.type, permission.id)
    if (permissionKeys.has(key) || adminKeys.has(key)) {
      errors.accessSettings = t("pages.create.validation.accessSettings")
      break
    }
    permissionKeys.add(key)
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const description =
    descriptionEn === "" && descriptionVi === ""
      ? null
      : {
          ...(descriptionEn === "" ? {} : { en: descriptionEn }),
          ...(descriptionVi === "" ? {} : { vi: descriptionVi }),
        }

  return {
    ok: true,
    payload: {
      slug,
      title: { en: titleEn, ...(titleVi === "" ? {} : { vi: titleVi }) },
      description,
      icon: values.icon as PageIconName,
      section: values.section === "none" ? null : values.section,
      order,
      accessMode: values.accessMode,
      // The Administrator Role is server-injected; it is not sent back.
      admins: values.admins
        .filter((admin) => !isAdministratorRole(admin))
        .map((admin) => ({ type: admin.type, id: admin.id })),
      permissions:
        values.accessMode === "private"
          ? values.permissions.map((permission) => ({
              type: permission.type,
              id: permission.id,
              level: permission.level,
            }))
          : [],
    },
  }
}

/**
 * The Administrator-only Create Page dialog (ADR-0028). A new Page always
 * starts as a Draft with the Administrator Role locked as a Page admin. The
 * slug is derived from the English title until the user edits it. Subject
 * options come from the shared `GET /pages` snapshot; no new endpoint is used.
 */
export function CreatePageDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated?: () => void
}) {
  const { t } = useTranslation()
  const { open: notify } = useNotification()
  const { pages, invalidatePageAccess } = usePageAccess()

  const subjectOptions = useMemo(() => {
    const withSettings = pages?.find((page) => page.settings !== null)
    return (
      withSettings?.settings?.subjectOptions ?? { users: [], roles: [] }
    )
  }, [pages])

  const [titleEn, setTitleEn] = useState("")
  const [titleVi, setTitleVi] = useState("")
  const [slug, setSlug] = useState("")
  const [slugTouched, setSlugTouched] = useState(false)
  const [descriptionEn, setDescriptionEn] = useState("")
  const [descriptionVi, setDescriptionVi] = useState("")
  const [icon, setIcon] = useState<PageIconName | "">("")
  const [section, setSection] = useState<PageSection | "none">("none")
  const [order, setOrder] = useState("0")
  const [accessMode, setAccessMode] = useState<PageAccessMode>("public")
  const [admins, setAdmins] = useState<AdminDraft[]>(() => [
    {
      type: "role",
      id: ADMIN_ROLE_ID,
      name: t("pages.create.administrator"),
      status: "active",
    },
  ])
  const [permissions, setPermissions] = useState<PermissionDraft[]>([])
  const [newAdmin, setNewAdmin] = useState<SubjectCandidate | null>(null)
  const [newSubject, setNewSubject] = useState<SubjectCandidate | null>(null)
  const [newLevel, setNewLevel] = useState<PagePermissionLevel>("view")
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)

  const { mutateAsync: createMutation, mutation } = useCustomMutation<
    Page,
    HttpError,
    PageCreateRequest
  >({})

  const usedKeys = useMemo(() => {
    const keys = new Set(
      admins.map((admin) => pageSubjectKey(admin.type, admin.id))
    )
    for (const permission of permissions) {
      keys.add(pageSubjectKey(permission.type, permission.id))
    }
    return keys
  }, [admins, permissions])

  const subjectCandidates = useMemo<SubjectCandidate[]>(() => {
    const users = subjectOptions.users.map((user) => ({
      type: "user" as const,
      id: user.id,
      name: user.name,
    }))
    const roles = subjectOptions.roles.map((role) => ({
      type: "role" as const,
      id: role.id,
      name: role.name,
    }))
    return [...users, ...roles].filter(
      (candidate) => !usedKeys.has(pageSubjectKey(candidate.type, candidate.id))
    )
  }, [subjectOptions, usedKeys])

  const handleTitleChange = (value: string) => {
    setTitleEn(value)
    if (!slugTouched) setSlug(slugifyTitle(value))
  }

  const handleSlugChange = (value: string) => {
    setSlugTouched(true)
    setSlug(value)
  }

  const removeAdmin = (admin: AdminDraft) => {
    if (isAdministratorRole(admin)) return
    setAdmins((current) =>
      current.filter(
        (entry) =>
          pageSubjectKey(entry.type, entry.id) !==
          pageSubjectKey(admin.type, admin.id)
      )
    )
  }

  const addAdmin = () => {
    if (!newAdmin) return
    setAdmins((current) => [
      ...current,
      { type: newAdmin.type, id: newAdmin.id, name: newAdmin.name },
    ])
    setNewAdmin(null)
  }

  const removePermission = (permission: PermissionDraft) => {
    setPermissions((current) =>
      current.filter(
        (entry) =>
          pageSubjectKey(entry.type, entry.id) !==
          pageSubjectKey(permission.type, permission.id)
      )
    )
  }

  const updatePermissionLevel = (
    permission: PermissionDraft,
    level: PagePermissionLevel
  ) => {
    setPermissions((current) =>
      current.map((entry) =>
        pageSubjectKey(entry.type, entry.id) ===
        pageSubjectKey(permission.type, permission.id)
          ? { ...entry, level }
          : entry
      )
    )
  }

  const addPermission = () => {
    if (!newSubject) return
    setPermissions((current) => [
      ...current,
      {
        type: newSubject.type,
        id: newSubject.id,
        level: newLevel,
        name: newSubject.name,
      },
    ])
    setNewSubject(null)
  }

  const submit = async () => {
    setFormError(null)
    const validation = validateCreatePage(
      {
        titleEn,
        titleVi,
        slug,
        descriptionEn,
        descriptionVi,
        icon,
        section,
        order,
        accessMode,
        admins,
        permissions,
      },
      t
    )
    if (!validation.ok) {
      setErrors(validation.errors)
      return
    }
    setErrors({})

    try {
      await createMutation({
        url: `${apiUrl}/pages`,
        method: "post",
        values: validation.payload,
      })
      // Ids and enums only: the slug is the Page id (ADR-0028).
      track("page.created", { pageId: validation.payload.slug })
      invalidatePageAccess()
      notify?.({ type: "success", message: t("pages.create.created") })
      onCreated?.()
      onClose()
    } catch (error) {
      const code = errorCode(error)
      if (code === "duplicate_slug") {
        setErrors({ slug: t("pages.create.errors.duplicate_slug") })
      } else if (code === "forbidden") {
        setFormError(t("pages.create.errors.forbidden"))
      } else {
        setFormError(t("pages.create.errors.invalid_page"))
      }
      notify?.({
        type: "error",
        message: t("pages.create.createFailed"),
        description: describeError(error) ?? undefined,
      })
    }
  }

  const fieldId = "create-page"
  const isSaving = mutation.isPending

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isSaving) onClose()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("pages.create.title")}</DialogTitle>
          <DialogDescription>
            {t("pages.create.description")}
          </DialogDescription>
        </DialogHeader>

        <form
          noValidate
          className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto pr-1"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          {formError ? (
            <p
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-destructive"
            >
              {formError}
            </p>
          ) : null}

          <Field data-invalid={Boolean(errors.titleEn)}>
            <FieldLabel htmlFor={`${fieldId}-title-en`}>
              {t("pages.create.titleEn")}
            </FieldLabel>
            <Input
              id={`${fieldId}-title-en`}
              autoFocus
              value={titleEn}
              onChange={(event) => handleTitleChange(event.target.value)}
              disabled={isSaving}
              aria-invalid={Boolean(errors.titleEn)}
            />
            <FieldError errors={[{ message: errors.titleEn }]} />
          </Field>

          <Field data-invalid={Boolean(errors.titleVi)}>
            <FieldLabel htmlFor={`${fieldId}-title-vi`}>
              {t("pages.create.titleVi")}
            </FieldLabel>
            <Input
              id={`${fieldId}-title-vi`}
              value={titleVi}
              onChange={(event) => setTitleVi(event.target.value)}
              disabled={isSaving}
              aria-invalid={Boolean(errors.titleVi)}
            />
            <FieldError errors={[{ message: errors.titleVi }]} />
          </Field>

          <Field data-invalid={Boolean(errors.slug)}>
            <FieldLabel htmlFor={`${fieldId}-slug`}>
              {t("pages.create.slug")}
            </FieldLabel>
            <Input
              id={`${fieldId}-slug`}
              value={slug}
              onChange={(event) => handleSlugChange(event.target.value)}
              disabled={isSaving}
              aria-invalid={Boolean(errors.slug)}
              aria-describedby={`${fieldId}-slug-hint`}
            />
            <p
              id={`${fieldId}-slug-hint`}
              className="text-sm text-muted-foreground"
            >
              {t("pages.create.slugHint")}
            </p>
            <FieldError errors={[{ message: errors.slug }]} />
          </Field>

          <Field data-invalid={Boolean(errors.descriptionEn)}>
            <FieldLabel htmlFor={`${fieldId}-description-en`}>
              {t("pages.create.descriptionEn")}
            </FieldLabel>
            <Textarea
              id={`${fieldId}-description-en`}
              rows={2}
              value={descriptionEn}
              onChange={(event) => setDescriptionEn(event.target.value)}
              disabled={isSaving}
              aria-invalid={Boolean(errors.descriptionEn)}
            />
            <FieldError errors={[{ message: errors.descriptionEn }]} />
          </Field>

          <Field data-invalid={Boolean(errors.descriptionEn)}>
            <FieldLabel htmlFor={`${fieldId}-description-vi`}>
              {t("pages.create.descriptionVi")}
            </FieldLabel>
            <Textarea
              id={`${fieldId}-description-vi`}
              rows={2}
              value={descriptionVi}
              onChange={(event) => setDescriptionVi(event.target.value)}
              disabled={isSaving}
              aria-invalid={Boolean(errors.descriptionEn)}
            />
            <FieldError errors={[{ message: errors.descriptionEn }]} />
          </Field>

          <Field data-invalid={Boolean(errors.icon)}>
            <FieldLabel>{t("pages.create.icon")}</FieldLabel>
            <div
              role="group"
              aria-label={t("pages.create.icon")}
              className="grid grid-cols-7 gap-2"
            >
              {PAGE_ICON_NAMES.map((name) => {
                const Icon = PAGE_ICONS[name]
                const selected = icon === name
                return (
                  <Button
                    key={name}
                    type="button"
                    variant={selected ? "default" : "outline"}
                    size="icon"
                    aria-label={name}
                    aria-pressed={selected}
                    onClick={() => setIcon(name)}
                    disabled={isSaving}
                  >
                    <Icon />
                  </Button>
                )
              })}
            </div>
            <FieldError errors={[{ message: errors.icon }]} />
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field>
              <FieldLabel htmlFor={`${fieldId}-section`}>
                {t("pages.create.section")}
              </FieldLabel>
              <Select
                value={section}
                onValueChange={(value) => {
                  if (value === "none" || value === "manage" || value === "preferences") {
                    setSection(value)
                  }
                }}
              >
                <SelectTrigger id={`${fieldId}-section`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {t("pages.create.sectionNone")}
                  </SelectItem>
                  <SelectItem value="manage">
                    {t("pages.create.sectionManage")}
                  </SelectItem>
                  <SelectItem value="preferences">
                    {t("pages.create.sectionPreferences")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field data-invalid={Boolean(errors.order)}>
              <FieldLabel htmlFor={`${fieldId}-order`}>
                {t("pages.create.order")}
              </FieldLabel>
              <Input
                id={`${fieldId}-order`}
                type="number"
                min={PAGE_ORDER_MIN}
                max={PAGE_ORDER_MAX}
                value={order}
                onChange={(event) => setOrder(event.target.value)}
                disabled={isSaving}
                aria-invalid={Boolean(errors.order)}
              />
              <FieldError errors={[{ message: errors.order }]} />
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor={`${fieldId}-access-mode`}>
              {t("pages.create.accessMode")}
            </FieldLabel>
            <Select
              value={accessMode}
              onValueChange={(value) => {
                if (value === "public" || value === "private") {
                  setAccessMode(value)
                }
              }}
            >
              <SelectTrigger id={`${fieldId}-access-mode`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="public">
                  {t("accessSettings.public")}
                </SelectItem>
                <SelectItem value="private">
                  {t("accessSettings.private")}
                </SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field data-invalid={Boolean(errors.accessSettings)}>
            <FieldLabel>{t("pages.create.admins")}</FieldLabel>
            <ul className="flex flex-col gap-2">
              {admins.map((admin) => (
                <li
                  key={pageSubjectKey(admin.type, admin.id)}
                  className="flex items-center gap-2"
                >
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {admin.name}
                    {admin.status === "inactive" ? (
                      <span className="ml-1 text-muted-foreground">
                        ({t("accessSettings.inactive")})
                      </span>
                    ) : null}
                  </span>
                  {!isAdministratorRole(admin) ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("accessSettings.removeAdmin", {
                        name: admin.name,
                      })}
                      onClick={() => removeAdmin(admin)}
                      disabled={isSaving}
                    >
                      <XIcon />
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t("pages.create.locked")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2">
              <PageSubjectPicker
                candidates={subjectCandidates}
                value={newAdmin}
                onSelect={(subject) => setNewAdmin(subject)}
                ariaLabel={t("accessSettings.addAdminLabel")}
              />
              <Button
                type="button"
                size="sm"
                onClick={addAdmin}
                disabled={!newAdmin || isSaving}
              >
                {t("accessSettings.addAdmin")}
              </Button>
            </div>
            <FieldError errors={[{ message: errors.accessSettings }]} />
          </Field>

          {accessMode === "private" ? (
            <Field data-invalid={Boolean(errors.accessSettings)}>
              <FieldLabel>{t("pages.create.permissions")}</FieldLabel>
              {permissions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("accessSettings.noPermissions")}
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {permissions.map((permission) => (
                    <li
                      key={pageSubjectKey(permission.type, permission.id)}
                      className="flex items-center gap-2"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {permission.name}
                      </span>
                      <Select
                        value={permission.level}
                        onValueChange={(value) => {
                          if (value === "view" || value === "edit") {
                            updatePermissionLevel(permission, value)
                          }
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label={t("accessSettings.levelLabel", {
                            name: permission.name,
                          })}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="view">
                            {t("accessSettings.view")}
                          </SelectItem>
                          <SelectItem value="edit">
                            {t("accessSettings.edit")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("accessSettings.removeSubject", {
                          name: permission.name,
                        })}
                        onClick={() => removePermission(permission)}
                        disabled={isSaving}
                      >
                        <XIcon />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex items-center gap-2">
                <PageSubjectPicker
                  candidates={subjectCandidates}
                  value={newSubject}
                  onSelect={(subject) => setNewSubject(subject)}
                  ariaLabel={t("accessSettings.subject")}
                />
                <Select
                  value={newLevel}
                  onValueChange={(value) => {
                    if (value === "view" || value === "edit") {
                      setNewLevel(value)
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label={t("accessSettings.level")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="view">
                      {t("accessSettings.view")}
                    </SelectItem>
                    <SelectItem value="edit">
                      {t("accessSettings.edit")}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  onClick={addPermission}
                  disabled={!newSubject || isSaving}
                >
                  {t("accessSettings.addPermission")}
                </Button>
              </div>
            </Field>
          ) : null}

          <DialogFooter className="-mx-1 px-1">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={isSaving}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={isSaving}>
              {t("pages.create.createAction")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

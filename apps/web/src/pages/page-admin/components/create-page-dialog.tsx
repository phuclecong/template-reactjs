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
  PAGE_SLUG_PATTERN,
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
import { XIcon } from "lucide-react"

import {
  PageSubjectPicker,
  type SubjectCandidate,
} from "@/components/page-subject-picker"
import { track } from "@/observability"
import {
  validatePageMetadata,
  type PageMetadataFieldErrors,
  type PageMetadataFieldName,
  type PageMetadataValues,
} from "@/pages/page-admin/components/page-metadata"
import { PageMetadataFields } from "@/pages/page-admin/components/page-metadata-fields"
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

type FieldErrors = PageMetadataFieldErrors &
  Partial<Record<"slug" | "accessSettings", string>>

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
  values: PageMetadataValues & {
    slug: string
    accessMode: PageAccessMode
    admins: AdminDraft[]
    permissions: PermissionDraft[]
  },
  t: ReturnType<typeof useTranslation>["t"]
): ValidationResult {
  const metadata = validatePageMetadata(values, t)
  const errors: FieldErrors = metadata.ok ? {} : { ...metadata.errors }

  const slug = values.slug.trim()
  if (slug.length === 0) {
    errors.slug = t("pages.create.validation.slugRequired")
  } else if (!SLUG_REGEX.test(slug)) {
    errors.slug = t("pages.create.validation.slugInvalid")
  } else if (isReservedSlug(slug)) {
    errors.slug = t("pages.create.validation.slugReserved")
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

  if (!metadata.ok) return { ok: false, errors }
  if (Object.keys(errors).length > 0) return { ok: false, errors }

  return {
    ok: true,
    payload: {
      slug,
      ...metadata.metadata,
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

  const [metadata, setMetadata] = useState<PageMetadataValues>({
    titleEn: "",
    titleVi: "",
    descriptionEn: "",
    descriptionVi: "",
    icon: "",
    section: "none",
    order: "0",
  })
  const [slug, setSlug] = useState("")
  const [slugTouched, setSlugTouched] = useState(false)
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

  const handleMetadataChange = (
    field: PageMetadataFieldName,
    value: string
  ) => {
    setMetadata((current) => ({ ...current, [field]: value }) as PageMetadataValues)
    if (field === "titleEn" && !slugTouched) setSlug(slugifyTitle(value))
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
        ...metadata,
        slug,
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

          <PageMetadataFields
            fieldId={fieldId}
            values={metadata}
            errors={errors}
            disabled={isSaving}
            onChange={handleMetadataChange}
          />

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

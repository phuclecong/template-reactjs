import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  useCustom,
  useCustomMutation,
  useNotification,
  type HttpError,
} from "@refinedev/core"
import type { components } from "@workspace/api/contract"
import type {
  PageAccessMode,
  PageId,
  PagePermissionLevel,
  PageSubjectType,
} from "@workspace/api/page-access"
import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { XIcon } from "lucide-react"

import { track } from "@/observability"
import { usePageAccess } from "@/providers/page-access"
import { apiUrl } from "@/utils/api-url"
import { describeError, errorCode } from "@/utils/http-error"

type Page = components["schemas"]["Page"]
type PageSettingsRequest = components["schemas"]["PageSettingsRequest"]

type PermissionDraft = {
  type: PageSubjectType
  id: string
  level: PagePermissionLevel
  name?: string
}

type SubjectCandidate = {
  type: PageSubjectType
  id: string
  name: string
}

function subjectKey(type: PageSubjectType, id: string): string {
  return `${type}:${id}`
}

function translateAccessSettingsError(
  t: ReturnType<typeof useTranslation>["t"],
  code: string | undefined
): string {
  if (code === "last_page_admin") {
    return t("accessSettings.errors.last_page_admin")
  }
  if (code === "invalid_page_settings") {
    return t("accessSettings.errors.invalid_page_settings")
  }
  if (code === "forbidden") {
    return t("accessSettings.errors.forbidden")
  }
  return t("accessSettings.saveFailed")
}

/**
 * The editable body of the Access settings dialog. It mounts only once the
 * `GET /pages/{id}` read has resolved, so its state initializes from `page`
 * directly — no setState-in-effect sync.
 */
function AccessSettingsForm({ page, onClose }: { page: Page; onClose: () => void }) {
  const { t } = useTranslation()
  const { open: notify } = useNotification()
  const { invalidatePageAccess } = usePageAccess()

  const [accessMode, setAccessMode] = useState<PageAccessMode>(page.accessMode)
  const [permissions, setPermissions] = useState<PermissionDraft[]>(
    page.permissions.map((permission) => ({
      type: permission.type,
      id: permission.id,
      level: permission.level,
      name: permission.name,
    }))
  )
  const [newSubject, setNewSubject] = useState("")
  const [newLevel, setNewLevel] = useState<PagePermissionLevel>("view")
  const [error, setError] = useState<string | null>(null)

  const { mutateAsync: saveMutation, mutation } = useCustomMutation<
    Page,
    HttpError,
    PageSettingsRequest
  >({})

  const usedKeys = useMemo(() => {
    const keys = new Set(
      page.admins.map((admin) => subjectKey(admin.type, admin.id))
    )
    for (const permission of permissions) {
      keys.add(subjectKey(permission.type, permission.id))
    }
    return keys
  }, [page.admins, permissions])

  const subjectCandidates = useMemo<SubjectCandidate[]>(() => {
    const users = page.subjectOptions.users.map((user) => ({
      type: "user" as const,
      id: user.id,
      name: user.name,
    }))
    const roles = page.subjectOptions.roles.map((role) => ({
      type: "role" as const,
      id: role.id,
      name: role.name,
    }))
    return [...users, ...roles].filter(
      (candidate) => !usedKeys.has(subjectKey(candidate.type, candidate.id))
    )
  }, [page.subjectOptions, usedKeys])

  const permissionName = (permission: PermissionDraft): string =>
    permission.name ?? permission.id

  const updatePermissionLevel = (
    permission: PermissionDraft,
    level: PagePermissionLevel
  ) => {
    setPermissions((current) =>
      current.map((entry) =>
        subjectKey(entry.type, entry.id) === subjectKey(permission.type, permission.id)
          ? { ...entry, level }
          : entry
      )
    )
  }

  const removePermission = (permission: PermissionDraft) => {
    setPermissions((current) =>
      current.filter(
        (entry) =>
          subjectKey(entry.type, entry.id) !==
          subjectKey(permission.type, permission.id)
      )
    )
  }

  const addPermission = () => {
    if (!newSubject) return
    const separator = newSubject.indexOf(":")
    const type = newSubject.slice(0, separator) as PageSubjectType
    const id = newSubject.slice(separator + 1)
    const candidate = subjectCandidates.find(
      (entry) => subjectKey(entry.type, entry.id) === newSubject
    )
    setPermissions((current) => [
      ...current,
      { type, id, level: newLevel, name: candidate?.name },
    ])
    setNewSubject("")
  }

  const handleSave = async () => {
    setError(null)
    try {
      await saveMutation({
        url: `${apiUrl}/pages/${page.id}`,
        method: "put",
        values: {
          accessMode,
          // The read-only Page admins (including the seeded Administrator Role
          // entry) are carried back unchanged so a save never orphans the Page.
          admins: page.admins.map((admin) => ({
            type: admin.type,
            id: admin.id,
          })),
          permissions: permissions.map((permission) => ({
            type: permission.type,
            id: permission.id,
            level: permission.level,
          })),
        },
      })
      track("page.access_updated", { pageId: page.id, accessMode })
      invalidatePageAccess()
      notify?.({ type: "success", message: t("accessSettings.saved") })
      onClose()
    } catch (saveError) {
      const code = errorCode(saveError)
      setError(translateAccessSettingsError(t, code))
      notify?.({
        type: "error",
        message: t("accessSettings.saveFailed"),
        description:
          describeError(saveError) ?? translateAccessSettingsError(t, code),
      })
    }
  }

  const fieldId = `access-settings-${page.id}`
  const isSaving = mutation.isPending

  return (
    <>
      <div className="flex flex-col gap-4">
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-destructive"
          >
            {error}
          </p>
        ) : null}

        <Field>
          <FieldLabel htmlFor={`${fieldId}-access-mode`}>
            {t("accessSettings.accessMode")}
          </FieldLabel>
          <Select
            value={accessMode}
            onValueChange={(value) => {
              if (value === "public" || value === "private") {
                setAccessMode(value)
              }
            }}
          >
            <SelectTrigger
              id={`${fieldId}-access-mode`}
              className="w-full"
              aria-label={t("accessSettings.accessMode")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="public">{t("accessSettings.public")}</SelectItem>
              <SelectItem value="private">
                {t("accessSettings.private")}
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>

        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-medium">{t("accessSettings.admins")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("accessSettings.adminsHint")}
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {page.admins.map((admin) => (
              <li key={subjectKey(admin.type, admin.id)}>
                {admin.name}
                {admin.status === "inactive" ? (
                  <span className="ml-1 text-muted-foreground">
                    ({t("accessSettings.inactive")})
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        {accessMode === "private" ? (
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">
              {t("accessSettings.permissions")}
            </h2>
            {permissions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("accessSettings.noPermissions")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {permissions.map((permission) => (
                  <li
                    key={subjectKey(permission.type, permission.id)}
                    className="flex items-center gap-2"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {permissionName(permission)}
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
                          name: permissionName(permission),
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
                        name: permissionName(permission),
                      })}
                      onClick={() => removePermission(permission)}
                    >
                      <XIcon />
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex items-center gap-2">
              <Select
                value={newSubject}
                onValueChange={(value) => setNewSubject(value ?? "")}
              >
                <SelectTrigger
                  size="sm"
                  className="min-w-0 flex-1"
                  aria-label={t("accessSettings.subject")}
                >
                  <SelectValue placeholder={t("accessSettings.subject")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectLabel>{t("accessSettings.users")}</SelectLabel>
                    {subjectCandidates
                      .filter((candidate) => candidate.type === "user")
                      .map((candidate) => (
                        <SelectItem
                          key={subjectKey(candidate.type, candidate.id)}
                          value={subjectKey(candidate.type, candidate.id)}
                        >
                          {candidate.name}
                        </SelectItem>
                      ))}
                  </SelectGroup>
                  <SelectGroup>
                    <SelectLabel>{t("accessSettings.roles")}</SelectLabel>
                    {subjectCandidates
                      .filter((candidate) => candidate.type === "role")
                      .map((candidate) => (
                        <SelectItem
                          key={subjectKey(candidate.type, candidate.id)}
                          value={subjectKey(candidate.type, candidate.id)}
                        >
                          {candidate.name}
                        </SelectItem>
                      ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Select
                value={newLevel}
                onValueChange={(value) => {
                  if (value === "view" || value === "edit") {
                    setNewLevel(value)
                  }
                }}
              >
                <SelectTrigger size="sm" aria-label={t("accessSettings.level")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="view">{t("accessSettings.view")}</SelectItem>
                  <SelectItem value="edit">{t("accessSettings.edit")}</SelectItem>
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
          </section>
        ) : null}
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={isSaving}
        >
          {t("common.cancel")}
        </Button>
        <Button type="button" onClick={handleSave} disabled={isSaving}>
          {t("common.save")}
        </Button>
      </DialogFooter>
    </>
  )
}

/**
 * The shared Page Access settings dialog (ADR-0027). In this slice it is opened
 * by an Administrator only; the Page admins list is rendered read-only and
 * carried back unchanged in the save payload. The Administrator can switch the
 * access mode and, when private, add or remove View/Edit permissions.
 */
export function AccessSettingsDialog({
  pageId,
  onClose,
}: {
  pageId: PageId
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { query } = useCustom<Page>({
    url: `${apiUrl}/pages/${pageId}`,
    method: "get",
    queryOptions: {
      queryKey: ["pages", pageId, "settings"],
      staleTime: 0,
    },
  })
  const page = query.data?.data ?? null

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("accessSettings.title")}</DialogTitle>
          <DialogDescription>{t("accessSettings.description")}</DialogDescription>
        </DialogHeader>

        {query.isLoading || !page ? (
          <p className="py-4 text-sm text-muted-foreground">
            {t("common.loading")}
          </p>
        ) : (
          <AccessSettingsForm page={page} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * The Administrator-only entry point (this slice gates on `isAdministrator`,
 * not `administer`). Owns the dialog open state and remounts the dialog per
 * open so each session fetches a fresh copy of the Page settings.
 */
export function AccessSettingsAction({ pageId }: { pageId: PageId }) {
  const { t } = useTranslation()
  const { isAdministrator } = usePageAccess()
  const [open, setOpen] = useState(false)
  const [version, setVersion] = useState(0)

  if (!isAdministrator) return null

  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setVersion((current) => current + 1)
          setOpen(true)
        }}
      >
        {t("accessSettings.action")}
      </Button>
      {open ? (
        <AccessSettingsDialog
          key={version}
          pageId={pageId}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}

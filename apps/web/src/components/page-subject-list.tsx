import { useTranslation } from "react-i18next"
import {
  pageSubjectKey,
  type PagePermissionLevel,
  type PageSubjectType,
} from "@workspace/api/page-access"
import { Button } from "@workspace/ui/components/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { XIcon } from "lucide-react"

import { isAdministratorRoleEntry } from "@/components/page-subject"

/** A subject row the shared Page admin and permission lists render. */
export type PageSubjectListEntry = {
  type: PageSubjectType
  id: string
  name?: string
  status?: "active" | "inactive"
}

export type PagePermissionListEntry = PageSubjectListEntry & {
  level: PagePermissionLevel
}

function subjectName(subject: PageSubjectListEntry): string {
  return subject.name ?? subject.id
}

/**
 * The editable Page admins list (ADR-0027), shared by the Access settings and
 * Create Page dialogs. The seeded Administrator Role is never removable; when
 * `lockedLabel` is set, that row shows the label instead of an empty cell.
 */
export function PageAdminList({
  admins,
  onRemove,
  disabled = false,
  lockedLabel,
}: {
  admins: readonly PageSubjectListEntry[]
  onRemove: (admin: PageSubjectListEntry) => void
  disabled?: boolean
  lockedLabel?: string
}) {
  const { t } = useTranslation()

  return (
    <ul className="flex flex-col gap-2">
      {admins.map((admin) => (
        <li
          key={pageSubjectKey(admin.type, admin.id)}
          className="flex items-center gap-2"
        >
          <span className="min-w-0 flex-1 truncate text-sm">
            {subjectName(admin)}
            {admin.status === "inactive" ? (
              <span className="ml-1 text-muted-foreground">
                ({t("accessSettings.inactive")})
              </span>
            ) : null}
          </span>
          {isAdministratorRoleEntry(admin) ? (
            lockedLabel ? (
              <span className="text-xs text-muted-foreground">
                {lockedLabel}
              </span>
            ) : null
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("accessSettings.removeAdmin", {
                name: subjectName(admin),
              })}
              onClick={() => onRemove(admin)}
              disabled={disabled}
            >
              <XIcon />
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * The editable Page permissions list (ADR-0027), shared by the Access settings
 * and Create Page dialogs. Each row exposes a view/edit level and a remove
 * action, with the same accessible names in both dialogs.
 */
export function PagePermissionList({
  permissions,
  onRemove,
  onLevelChange,
  disabled = false,
  emptyLabel,
}: {
  permissions: readonly PagePermissionListEntry[]
  onRemove: (permission: PagePermissionListEntry) => void
  onLevelChange: (
    permission: PagePermissionListEntry,
    level: PagePermissionLevel
  ) => void
  disabled?: boolean
  emptyLabel?: string
}) {
  const { t } = useTranslation()

  if (permissions.length === 0) {
    return emptyLabel ? (
      <p className="text-sm text-muted-foreground">{emptyLabel}</p>
    ) : null
  }

  return (
    <ul className="flex flex-col gap-2">
      {permissions.map((permission) => {
        const name = subjectName(permission)
        return (
          <li
            key={pageSubjectKey(permission.type, permission.id)}
            className="flex items-center gap-2"
          >
            <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
            <Select
              value={permission.level}
              onValueChange={(value) => {
                if (value === "view" || value === "edit") {
                  onLevelChange(permission, value)
                }
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={t("accessSettings.levelLabel", { name })}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="view">{t("accessSettings.view")}</SelectItem>
                <SelectItem value="edit">{t("accessSettings.edit")}</SelectItem>
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("accessSettings.removeSubject", { name })}
              onClick={() => onRemove(permission)}
              disabled={disabled}
            >
              <XIcon />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

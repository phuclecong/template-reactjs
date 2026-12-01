import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useTranslation } from "react-i18next"
import {
  useCan,
  useCustomMutation,
  useDelete,
  useInvalidate,
  useSelect,
  type HttpError,
} from "@refinedev/core"
import type { ColumnDef } from "@tanstack/react-table"
import { ADMIN_ROLE_ID, isAdministratorRoles } from "@workspace/api/policy"
import type { RoleRecord, RoleSummary } from "@workspace/api/schemas"
import {
  TablePageLayout,
  TableShellView,
} from "@workspace/shared-lib/components"
import { useDialog, useTableShell } from "@workspace/shared-lib/hooks"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Checkbox } from "@workspace/ui/components/checkbox"
import { ConfirmDialog } from "@workspace/ui/components/confirm-dialog"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover"

import { AccessSettingsAction } from "@/components/access-settings-dialog"
import { UsersFilterBar } from "@/pages/users/components/users-filter-bar"
import {
  USER_COLUMN_WIDTHS,
  USER_SKELETON_COLUMN_WIDTHS,
} from "@/pages/users/utils/column-widths"
import type { CurrentUser, UserRow } from "@/pages/users/utils"
import {
  buildUsersSearchParams,
  parseUsersUrlState,
  userFiltersFromCrud,
  userFiltersToCrud,
} from "@/pages/users/utils/url-state"
import { apiUrl } from "@/utils/api-url"
import { describeError, errorCode } from "@/utils/http-error"
import { roleIdsOf } from "@/utils/role-titles"

/** The search box commits after the user pauses for this long. */
const SEARCH_DEBOUNCE_MS = 300

/** Fetch every Role so the assignment control can offer the whole catalogue. */
const ROLE_PAGE_SIZE = 100

const getUserRowId = (user: UserRow) => user.id

/**
 * The fetched Role catalogue the assignment cell reads. It is supplied through
 * context rather than captured by the `columns` memo: rebuilding the columns
 * when Roles resolve would re-run Refine's filter effect and reset a page
 * restored from the URL.
 */
type RoleCatalogue = {
  records: readonly RoleRecord[]
  byId: ReadonlyMap<string, RoleRecord>
}

const EMPTY_ROLE_CATALOGUE: RoleCatalogue = { records: [], byId: new Map() }

const RoleCatalogueContext = createContext<RoleCatalogue>(EMPTY_ROLE_CATALOGUE)

/**
 * The caller's Users access, supplied through context for the same reason the
 * Role catalogue is: the `columns` memo must not depend on the asynchronous
 * `useCan` result, or its identity change re-seeds the table and resets a page
 * restored from the URL. The cells read this instead.
 */
type UsersAccess = {
  canEdit: boolean
  isAdmin: boolean
}

const UsersAccessContext = createContext<UsersAccess>({
  canEdit: false,
  isAdmin: false,
})

/** One Badge per held Role; an inactive Role is still shown but muted. */
function RoleChips({ roles }: { roles: readonly RoleSummary[] }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {roles.map((role) => (
        <Badge
          key={role.id}
          variant="outline"
          data-status={role.status}
          className={
            role.status === "inactive"
              ? "border-dashed font-normal text-muted-foreground opacity-60"
              : "font-normal"
          }
        >
          {role.title}
        </Badge>
      ))}
    </span>
  )
}

/**
 * The Administrator's Role-set editor. The chips themselves are the trigger,
 * so the committed set stays visible while closed. The draft is local and is
 * reset from the committed set each time the popover opens; Cancel or Escape
 * closes it without a request.
 */
function EditableRolesCell({
  user,
  isAdmin,
}: {
  user: UserRow
  isAdmin: boolean
}) {
  const { t } = useTranslation()
  const roleCatalogue = useContext(RoleCatalogueContext)
  const invalidate = useInvalidate()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string[]>(() => roleIdsOf(user.roles))
  const { mutate, mutation } = useCustomMutation<
    UserRow,
    HttpError,
    { roleIds: string[] }
  >({})

  // Active Roles are assignable. A held Role always appears; when the
  // catalogue has not loaded its title/status come from the User's own Role
  // summaries, and an inactive held Role is offered checked and disabled.
  // A non-Administrator can never offer the Administrator System Role, so it
  // is omitted from their options (the API enforces the same rule).
  const options = useMemo<RoleSummary[]>(() => {
    const byId = new Map<string, RoleSummary>()
    for (const role of roleCatalogue.records) {
      if (!isAdmin && role.id === ADMIN_ROLE_ID) continue
      if (role.status === "active") {
        byId.set(role.id, {
          id: role.id,
          title: role.title,
          status: role.status,
        })
      }
    }
    for (const held of user.roles) {
      if (!isAdmin && held.id === ADMIN_ROLE_ID) continue
      const catalogueRole = roleCatalogue.byId.get(held.id)
      const merged: RoleSummary = catalogueRole
        ? {
            id: catalogueRole.id,
            title: catalogueRole.title,
            status: catalogueRole.status,
          }
        : held
      if (merged.status === "inactive" || !byId.has(merged.id)) {
        byId.set(merged.id, merged)
      }
    }
    return [...byId.values()].sort(
      (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
    )
  }, [roleCatalogue, user.roles, isAdmin])

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next) setDraft(roleIdsOf(user.roles))
      setOpen(next)
    },
    [user.roles]
  )

  const toggleRole = useCallback((roleId: string, checked: boolean) => {
    setDraft((current) => {
      if (checked) {
        return current.includes(roleId) ? current : [...current, roleId]
      }
      return current.filter((id) => id !== roleId)
    })
  }, [])

  const handleSave = useCallback(() => {
    const roleIds = [...new Set(draft)]
    // The UI disables Save for an empty set; guard the handler as well so a
    // programmatic activation can never send an invalid replacement.
    if (roleIds.length === 0 || mutation.isPending) return
    mutate(
      {
        // One declarative replacement of the whole set; the row then refetches.
        url: `${apiUrl}/users/${user.id}/roles`,
        method: "put",
        values: { roleIds },
        successNotification: {
          message: t("users.rolesUpdated"),
          type: "success",
        },
        errorNotification: (error) => ({
          message: t("users.failedRolesUpdate"),
          type: "error",
          description:
            errorCode(error) === "last_administrator"
              ? t("users.lastAdministrator")
              : describeError(error),
        }),
      },
      {
        onSuccess: () => {
          setOpen(false)
          void invalidate({ resource: "users", invalidates: ["list"] })
        },
      }
    )
  }, [draft, mutation.isPending, mutate, user.id, t, invalidate])

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-auto max-w-full justify-start gap-1 p-0 text-left whitespace-normal"
            aria-label={t("users.rolesLabel", { name: user.name })}
          />
        }
      >
        <RoleChips roles={user.roles} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64">
        <div className="flex flex-col gap-2">
          {options.map((role) => (
            <label
              key={role.id}
              className="flex items-center gap-2 text-sm"
              data-status={role.status}
            >
              <Checkbox
                checked={draft.includes(role.id)}
                disabled={role.status === "inactive"}
                onCheckedChange={(checked) =>
                  toggleRole(role.id, Boolean(checked))
                }
                aria-label={role.title}
              />
              <span
                className={
                  role.status === "inactive"
                    ? "text-muted-foreground"
                    : undefined
                }
              >
                {role.title}
              </span>
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setOpen(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleSave}
            disabled={draft.length === 0 || mutation.isPending}
          >
            {t("common.save")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * The Roles column body. A caller without Users edit sees read-only chips; a
 * caller with Users edit gets the inline multi-select editor. A non-Administrator
 * cannot mint or demote an Administrator, so the editor is hidden for a target
 * that holds the Administrator System Role and that Role is never offered.
 */
function RolesCell({ user }: { user: UserRow }) {
  const { canEdit, isAdmin } = useContext(UsersAccessContext)
  const targetHoldsAdmin = roleIdsOf(user.roles).includes(ADMIN_ROLE_ID)
  if (!canEdit || (!isAdmin && targetHoldsAdmin)) {
    return <RoleChips roles={user.roles} />
  }
  return <EditableRolesCell user={user} isAdmin={isAdmin} />
}

/**
 * The Delete action for one row. Reads Users access from context so the
 * `columns` memo stays access-independent; a non-Administrator never gets a
 * delete control for a User holding the Administrator System Role.
 */
function UserDeleteAction({
  user,
  label,
  onDelete,
}: {
  user: UserRow
  label: string
  onDelete: (user: UserRow) => void
}) {
  const { isAdmin } = useContext(UsersAccessContext)
  const targetHoldsAdmin = roleIdsOf(user.roles).includes(ADMIN_ROLE_ID)
  if (!isAdmin && targetHoldsAdmin) return null
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      onClick={() => onDelete(user)}
    >
      {label}
    </Button>
  )
}

/**
 * Reference Refine table (ADR-0015) for Users, built on the shared table shell
 * (ticket #82). The shell owns `useTable`, the flat URL seed/mirror (ADR-0016),
 * server pagination, and the page/total trio; this feature keeps the Role
 * catalogue context, debounced search, member read-only rendering, and delete.
 */
export function UsersTable({ currentUser }: { currentUser: CurrentUser }) {
  const { t } = useTranslation()

  // Role options come from the Roles resource, not a hard-coded enum.
  const roleSelect = useSelect<RoleRecord>({
    resource: "roles",
    pagination: {
      currentPage: 1,
      pageSize: ROLE_PAGE_SIZE,
      mode: "server",
    },
    sorters: [{ field: "title", order: "asc" }],
  })
  const roleRecords = useMemo(
    () => roleSelect.query.data?.data ?? [],
    [roleSelect.query.data]
  )
  const roleOptions = useMemo(
    () => roleRecords.map((role) => ({ value: role.id, label: role.title })),
    [roleRecords]
  )
  const roleById = useMemo(
    () => new Map(roleRecords.map((role) => [role.id, role])),
    [roleRecords]
  )
  const roleCatalogue = useMemo<RoleCatalogue>(
    () => ({ records: roleRecords, byId: roleById }),
    [roleRecords, roleById]
  )

  const deleteMutation = useDelete<UserRow>({})

  const deleteDialog = useDialog<UserRow>()
  // Bind `open` to a stable local so the `columns` memo below can depend on it
  // (a `useCallback`) rather than on the fresh `deleteDialog` object.
  const openDelete = deleteDialog.open

  // Role-set mutation and deletion follow Users edit; the Administrator
  // carve-out is expressed per row below.
  const { data: canEditUsers } = useCan({ resource: "users", action: "edit" })
  const canEdit = canEditUsers?.can === true

  const isAdmin = isAdministratorRoles(roleIdsOf(currentUser.roles))

  const confirmDelete = useCallback(() => {
    if (!deleteDialog.data) return
    deleteMutation.mutate(
      {
        resource: "users",
        id: deleteDialog.data.id,
        successNotification: { message: t("users.deleted"), type: "success" },
        errorNotification: (error) => ({
          message: t("users.failedDelete"),
          type: "error",
          description: describeError(error),
        }),
      },
      { onSuccess: deleteDialog.close }
    )
  }, [deleteDialog.data, deleteDialog.close, deleteMutation, t])

  const columns = useMemo<ColumnDef<UserRow>[]>(() => {
    return [
      {
        accessorKey: "name",
        header: t("users.columns.name"),
        size: USER_COLUMN_WIDTHS.name,
      },
      {
        accessorKey: "email",
        header: t("users.columns.email"),
        size: USER_COLUMN_WIDTHS.email,
      },
      {
        id: "roles",
        header: t("users.columns.roles"),
        size: USER_COLUMN_WIDTHS.roles,
        enableSorting: false,
        cell: ({ row }) => <RolesCell user={row.original} />,
      },
      {
        id: "actions",
        header: t("users.columns.actions"),
        size: USER_COLUMN_WIDTHS.actions,
        enableSorting: false,
        cell: ({ row }) => (
          <UserDeleteAction
            user={row.original}
            label={t("users.delete")}
            onDelete={openDelete}
          />
        ),
      },
    ]
  }, [t, openDelete])

  const {
    reactTable,
    filters,
    tableQuery,
    page,
    pageSize,
    pageCount,
    total,
    stateKey,
    goToPage,
    changePageSize,
    changeFilters,
  } = useTableShell<UserRow>({
    resource: "users",
    parseUrl: parseUsersUrlState,
    buildUrl: buildUsersSearchParams,
    columns,
    getRowId: getUserRowId,
    // The actions column is defined above and visibility-gated per access, so
    // the `columns` identity stays stable as `useCan` resolves.
    initialState: { columnVisibility: { actions: false } },
  })

  useEffect(() => {
    reactTable.setColumnVisibility((previous) => ({
      ...previous,
      actions: canEdit,
    }))
  }, [reactTable, canEdit])

  const filterValues = useMemo(() => userFiltersFromCrud(filters), [filters])
  const hasActiveFilters = Boolean(filterValues.q || filterValues.roleId)

  // The search box is locally controlled for typing feel. An external change
  // (Clear, browser back/forward) is applied during render from the previous
  // committed value, so the input tracks the URL without an extra effect.
  const [searchValue, setSearchValue] = useState(filterValues.q)
  const [lastCommittedQuery, setLastCommittedQuery] = useState(filterValues.q)
  if (filterValues.q !== lastCommittedQuery) {
    setLastCommittedQuery(filterValues.q)
    setSearchValue(filterValues.q)
  }

  // The search commits from inside the change handler, not an effect: the
  // timer is state the handler owns, and it is cleared on unmount and whenever
  // the committed query changes from outside the input (Clear, back/forward).
  const searchTimerRef = useRef<number | null>(null)
  const cancelPendingSearch = useCallback(() => {
    if (searchTimerRef.current === null) return
    window.clearTimeout(searchTimerRef.current)
    searchTimerRef.current = null
  }, [])
  useEffect(() => cancelPendingSearch, [cancelPendingSearch])
  useEffect(() => {
    cancelPendingSearch()
  }, [filterValues.q, cancelPendingSearch])

  const changeSearch = useCallback(
    (value: string) => {
      setSearchValue(value)
      cancelPendingSearch()
      if (value === filterValues.q) return
      searchTimerRef.current = window.setTimeout(() => {
        searchTimerRef.current = null
        changeFilters(
          userFiltersToCrud({ q: value, roleId: filterValues.roleId })
        )
      }, SEARCH_DEBOUNCE_MS)
    },
    [cancelPendingSearch, changeFilters, filterValues.q, filterValues.roleId]
  )

  // Selecting a Role commits any pending search text too, so a keystroke whose
  // debounce has not fired is never dropped.
  const changeRoleFilter = useCallback(
    (roleId: string) => {
      cancelPendingSearch()
      changeFilters(userFiltersToCrud({ q: searchValue, roleId }))
    },
    [cancelPendingSearch, changeFilters, searchValue]
  )

  const clearFilters = useCallback(() => {
    cancelPendingSearch()
    setSearchValue("")
    changeFilters([])
  }, [cancelPendingSearch, changeFilters])

  return (
    <UsersAccessContext.Provider value={{ canEdit, isAdmin }}>
      <RoleCatalogueContext.Provider value={roleCatalogue}>
        <TablePageLayout>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-xl font-semibold">{t("users.title")}</h1>
            <div className="flex items-center gap-2">
              <AccessSettingsAction pageId="users" />
            </div>
          </div>

          <UsersFilterBar
            searchValue={searchValue}
            onSearchChange={changeSearch}
            roleId={filterValues.roleId}
            roleOptions={roleOptions}
            onRoleChange={changeRoleFilter}
            onClear={clearFilters}
          />

          <TableShellView
            table={reactTable}
            scrollResetKey={stateKey}
            isLoading={tableQuery.isLoading}
            isError={tableQuery.isError}
            isRetrying={tableQuery.isFetching}
            onRetry={() => {
              void tableQuery.refetch()
            }}
            loadingLabel={t("users.loading")}
            skeletonColumnWidths={USER_SKELETON_COLUMN_WIDTHS}
            skeletonRowCount={pageSize}
            errorTitle={t("users.error")}
            errorDescription={describeError(tableQuery.error)}
            retryLabel={t("users.retry")}
            empty={{
              title: hasActiveFilters
                ? t("users.emptyNoMatch")
                : t("users.empty"),
            }}
            pagination={{
              page,
              pageSize,
              pageCount,
              summary: t("users.total", { total }),
              onPageChange: goToPage,
              onPageSizeChange: changePageSize,
            }}
          />

          <ConfirmDialog
            open={deleteDialog.isOpen}
            onClose={deleteDialog.close}
            title={t("users.deleteTitle")}
            description={t("users.deleteBody", {
              name: deleteDialog.data?.name ?? "",
            })}
            confirmLabel={t("common.delete")}
            cancelLabel={t("common.cancel")}
            loading={deleteMutation.mutation.isPending}
            onConfirm={confirmDelete}
          />
        </TablePageLayout>
      </RoleCatalogueContext.Provider>
    </UsersAccessContext.Provider>
  )
}

// @vitest-environment jsdom
import type { ReactNode } from "react"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import {
  Refine,
  type AccessControlProvider,
  type DataProvider,
  type NotificationProvider,
} from "@refinedev/core"
import { I18nextProvider } from "react-i18next"
import { MemoryRouter, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { isAdministratorRoles } from "@workspace/api/policy"

import i18n from "@/utils/i18n"
import { UsersTable } from "@/pages/users/components/users-table"
import type { CurrentUser } from "@/pages/users/utils"
import { USER_SKELETON_COLUMN_WIDTHS } from "@/pages/users/utils/column-widths"

// The header's Access settings action reads the Page access query; stub it so
// the table unit test does not need a real Page access snapshot.
vi.mock("@/providers/page-access", () => ({
  usePageAccess: () => ({
    pages: [],
    isLoading: false,
    isAdministrator: false,
    getAccess: () => null,
    invalidatePageAccess: vi.fn(),
    homePath: "/dashboard",
  }),
}))

const ROLES = [
  {
    id: "rol_admin",
    title: "Administrator",
    description: "",
    status: "active",
    createdAt: "2025-12-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  },
  {
    id: "rol_member",
    title: "Member",
    description: "",
    status: "active",
    createdAt: "2025-12-02T00:00:00.000Z",
    updatedAt: "2026-06-02T00:00:00.000Z",
  },
  {
    id: "rol_manager",
    title: "Manager",
    description: "",
    status: "active",
    createdAt: "2025-12-03T00:00:00.000Z",
    updatedAt: "2026-06-03T00:00:00.000Z",
  },
  {
    id: "rol_developer",
    title: "Developer",
    description: "",
    status: "active",
    createdAt: "2025-12-04T00:00:00.000Z",
    updatedAt: "2026-06-04T00:00:00.000Z",
  },
  {
    id: "rol_writer",
    title: "Writer",
    description: "",
    status: "inactive",
    createdAt: "2025-12-05T00:00:00.000Z",
    updatedAt: "2026-06-05T00:00:00.000Z",
  },
  {
    id: "rol_auditor",
    title: "Auditor",
    description: "",
    status: "inactive",
    createdAt: "2025-12-06T00:00:00.000Z",
    updatedAt: "2026-06-06T00:00:00.000Z",
  },
]

type RoleSummary = {
  id: string
  title: string
  status: "active" | "inactive"
}

const summaryByTitle = (title: string): RoleSummary => {
  const role = ROLES.find((candidate) => candidate.title === title)
  if (!role) throw new Error(`Unknown Role fixture: ${title}`)
  return { id: role.id, title: role.title, status: role.status }
}

const USERS = [
  {
    id: "usr_admin",
    name: "Ada Admin",
    email: "admin@example.com",
    roles: [summaryByTitle("Administrator")],
  },
  {
    id: "usr_member",
    name: "Mia Member",
    email: "member@example.com",
    // An inactive Role the User already holds stays visible and muted.
    roles: [summaryByTitle("Member"), summaryByTitle("Writer")],
  },
  {
    id: "usr_bob",
    name: "Bob Multi",
    email: "bob@example.com",
    roles: [summaryByTitle("Member"), summaryByTitle("Manager")],
  },
]

const ADMIN: CurrentUser = {
  id: "usr_admin",
  roles: [
    { id: "rol_admin", title: "Administrator", status: "active" },
    { id: "rol_member", title: "Member", status: "active" },
  ],
}
const MEMBER: CurrentUser = {
  id: "usr_member",
  roles: [{ id: "rol_member", title: "Member", status: "active" }],
}

/** Mirrors the app provider's users matrix: an Administrator edits, a member reads. */
function makeAccessControl(currentUser: CurrentUser): AccessControlProvider {
  return {
    can: async ({ resource, action }) => {
      if (isAdministratorRoles(currentUser.roles.map((role) => role.id))) {
        return { can: true }
      }
      if (resource === "users") return { can: action === "list" }
      return { can: true }
    },
  }
}

type ListResult = { data: unknown[]; total: number }
type ListParams = { filters?: unknown[] }
type GetUsers = (params: ListParams) => Promise<ListResult>
type GetRoles = () => Promise<ListResult>
type ListCall = {
  resource: string
  filters?: unknown[]
  pagination?: { currentPage?: number; pageSize?: number }
}

type CustomCall = {
  url: string
  method: string
  payload?: unknown
}
type CustomHandler = (call: CustomCall) => Promise<{ data: unknown }>
type CapturedNotification = {
  message: unknown
  description?: unknown
  type: string
}

const usersCalls = (calls: ListCall[]) =>
  calls.filter((call) => call.resource === "users")

/** Reports the router's current query string to assertions. */
function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location-search">{location.search}</div>
}

/** A data provider whose Users and Roles lists answer with the given fakes. */
function makeDataProvider(
  getUsers: GetUsers,
  getRoles: GetRoles,
  onList?: (call: ListCall) => void,
  onCustom?: CustomHandler,
  onCustomCall?: (call: CustomCall) => void
): DataProvider {
  return {
    getList: async ({
      resource,
      filters,
      pagination,
    }: {
      resource: string
      filters?: unknown[]
      pagination?: ListCall["pagination"]
    }) => {
      onList?.({ resource, filters, pagination })
      if (resource === "roles") return getRoles()
      if (resource === "users") return getUsers({ filters })
      return { data: [], total: 0 }
    },
    custom: async ({
      url,
      method,
      payload,
    }: {
      url: string
      method: string
      payload?: unknown
    }) => {
      const call = { url, method, payload }
      onCustomCall?.(call)
      if (onCustom) return onCustom(call)
      return { data: {} }
    },
    getOne: async () => ({ data: {} }),
    create: async () => ({ data: {} }),
    update: async () => ({ data: {} }),
    deleteOne: async () => ({ data: {} }),
    getApiUrl: () => "/api",
  } as unknown as DataProvider
}

function renderTable({
  getUsers = async () => ({ data: USERS, total: USERS.length }),
  getRoles = async () => ({ data: ROLES, total: ROLES.length }),
  currentUser = ADMIN,
  initialEntries = ["/users"],
  onCustom,
}: {
  getUsers?: GetUsers
  getRoles?: GetRoles
  currentUser?: CurrentUser
  initialEntries?: string[]
  onCustom?: CustomHandler
} = {}) {
  const listCalls: ListCall[] = []
  const customCalls: CustomCall[] = []
  const notifications: CapturedNotification[] = []
  const provider = makeDataProvider(
    getUsers,
    getRoles,
    (call) => {
      listCalls.push(call)
    },
    onCustom,
    (call) => {
      customCalls.push(call)
    }
  )
  const notificationProvider: NotificationProvider = {
    open: ({ message, description, type }) => {
      notifications.push({ message, description, type })
    },
    close: () => {},
  }

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={initialEntries}>
        <I18nextProvider i18n={i18n}>
          <Refine
            dataProvider={provider}
            accessControlProvider={makeAccessControl(currentUser)}
            notificationProvider={notificationProvider}
            resources={[{ name: "users" }, { name: "roles" }]}
            options={{
              syncWithLocation: false,
              disableTelemetry: true,
              // Refine owns the QueryClient; disable retries so a failure
              // surfaces immediately instead of after its default backoff.
              reactQuery: {
                clientConfig: {
                  defaultOptions: { queries: { retry: false } },
                },
              },
            }}
          >
            {children}
          </Refine>
        </I18nextProvider>
        <LocationProbe />
      </MemoryRouter>
    )
  }

  const result = render(<UsersTable currentUser={currentUser} />, {
    wrapper: Wrapper,
  })

  return { ...result, listCalls, customCalls, notifications }
}

function skeletonWidths(container: HTMLElement): number[] {
  const firstRow = container.querySelector('[data-slot="table-skeleton-row"]')
  if (!firstRow) return []
  return Array.from(
    firstRow.querySelectorAll('[data-slot="table-skeleton-cell"]')
  ).map((cell) => Number((cell as HTMLElement).style.width.replace("px", "")))
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
})

describe("UsersTable page frame", () => {
  it("renders the table inside the shared viewport-fitted page frame", async () => {
    const { container } = renderTable({ currentUser: ADMIN })

    const frame = container.querySelector(
      '[data-slot="table-page-layout"]'
    ) as HTMLElement | null
    expect(frame).not.toBeNull()
    expect(frame).toContainElement(await screen.findByRole("table"))
  })
})

describe("UsersTable loading state", () => {
  it("reserves the Users column widths and page size without fake table semantics", async () => {
    let resolveUsers!: (result: ListResult) => void
    const usersResponse = new Promise<ListResult>((resolve) => {
      resolveUsers = resolve
    })

    const { container } = renderTable({ getUsers: () => usersResponse })

    expect(screen.getByRole("status")).toHaveTextContent("Loading users…")
    expect(screen.queryByRole("table")).toBeNull()
    expect(screen.queryByRole("columnheader")).toBeNull()
    expect(screen.queryByRole("navigation", { name: "Pagination" })).toBeNull()

    const rows = container.querySelectorAll('[data-slot="table-skeleton-row"]')
    expect(rows).toHaveLength(30)
    expect(skeletonWidths(container)).toEqual(USER_SKELETON_COLUMN_WIDTHS)

    // Resolve so the transition to the real table is exercised and no query is
    // left pending at unmount.
    resolveUsers({ data: USERS, total: USERS.length })
    expect(await screen.findByRole("cell", { name: "Ada Admin" })).toBeVisible()
    expect(screen.queryByRole("status")).toBeNull()
  })
})

describe("UsersTable error state", () => {
  it("offers an inline retry that reloads the list", async () => {
    const getUsers = vi
      .fn<GetUsers>()
      .mockRejectedValue({ message: "Backend unavailable" })

    renderTable({ getUsers })

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Could not load users.")
    expect(alert).toHaveTextContent("Backend unavailable")
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()

    getUsers.mockResolvedValue({ data: USERS, total: USERS.length })
    const callsBeforeRetry = getUsers.mock.calls.length

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Try again" }))

    expect(await screen.findByRole("cell", { name: "Ada Admin" })).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(getUsers.mock.calls.length).toBe(callsBeforeRetry + 1)
  })
})

describe("UsersTable empty state", () => {
  it("shows the empty-list message when there are no users", async () => {
    renderTable({ getUsers: async () => ({ data: [], total: 0 }) })

    expect(await screen.findByText("No users yet.")).toBeVisible()
  })

  it("shows the no-match message when a Role filter is active", async () => {
    renderTable({
      getUsers: async () => ({ data: [], total: 0 }),
      initialEntries: ["/users?roleId=rol_member"],
    })

    expect(
      await screen.findByText("No users match your search or filters.")
    ).toBeVisible()
  })
})

describe("UsersTable role filter", () => {
  it("sends the selected Role as an eq filter", async () => {
    const getUsers = vi.fn<GetUsers>(async () => ({
      data: USERS,
      total: USERS.length,
    }))

    renderTable({ getUsers })
    await screen.findByRole("cell", { name: "Ada Admin" })

    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Role" }))
    await user.click(await screen.findByRole("option", { name: "Member" }))

    await waitFor(() =>
      expect(getUsers).toHaveBeenLastCalledWith({
        filters: [{ field: "roleId", operator: "eq", value: "rol_member" }],
      })
    )
  })
})

describe("UsersTable URL state", () => {
  it("keeps a role-filtered deep link on page 2 after the Roles list resolves", async () => {
    let resolveRoles!: (result: ListResult) => void
    const rolesResponse = new Promise<ListResult>((resolve) => {
      resolveRoles = resolve
    })
    const getUsers = vi.fn<GetUsers>(async () => ({ data: USERS, total: 90 }))

    const { listCalls } = renderTable({
      getUsers,
      getRoles: () => rolesResponse,
      initialEntries: ["/users?roleId=rol_member&page=2"],
    })

    // The deep link seeds the first Users request with page 2.
    await waitFor(() => expect(getUsers).toHaveBeenCalled())
    expect(usersCalls(listCalls)[0]?.pagination?.currentPage).toBe(2)

    await act(async () => {
      resolveRoles({ data: ROLES, total: ROLES.length })
    })

    // The Role filter shows its fetched title once the Roles list lands.
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Role" })).toHaveValue(
        "Member"
      )
    )

    // Resolving Roles must not rebuild the columns in a way that resets the
    // restored page or rewrites it out of the URL.
    await waitFor(() =>
      expect(screen.getByTestId("location-search")).toHaveTextContent("page=2")
    )
    expect(
      usersCalls(listCalls).every((call) => call.pagination?.currentPage === 2)
    ).toBe(true)
  })

  it("does not wipe a filter committed after mount when the Roles list resolves", async () => {
    let resolveRoles!: (result: ListResult) => void
    const rolesResponse = new Promise<ListResult>((resolve) => {
      resolveRoles = resolve
    })
    const getUsers = vi.fn<GetUsers>(async () => ({
      data: USERS,
      total: USERS.length,
    }))

    renderTable({ getUsers, getRoles: () => rolesResponse })

    await screen.findByRole("cell", { name: "Ada Admin" })

    const user = userEvent.setup()
    await user.type(
      screen.getByRole("textbox", { name: "Search users" }),
      "ada"
    )

    await waitFor(() =>
      expect(getUsers).toHaveBeenLastCalledWith({
        filters: [{ field: "q", operator: "contains", value: "ada" }],
      })
    )

    await act(async () => {
      resolveRoles({ data: ROLES, total: ROLES.length })
    })

    // Open the Role filter: its fetched options prove the Roles query has
    // resolved and the table has re-rendered.
    await user.click(screen.getByRole("combobox", { name: "Role" }))
    await screen.findByRole("option", { name: "Member" })

    // The post-mount search filter survives with its value intact rather than
    // being replaced by an `undefined` value when the columns change.
    await waitFor(() =>
      expect(getUsers).toHaveBeenLastCalledWith({
        filters: [{ field: "q", operator: "contains", value: "ada" }],
      })
    )
    expect(screen.getByTestId("location-search")).toHaveTextContent("q=ada")
  })
})

function rowFor(name: string) {
  return screen.getByRole("row", { name: new RegExp(name) })
}

describe("UsersTable Role chips", () => {
  it("renders one chip per held Role and mutes inactive chips", async () => {
    renderTable({ currentUser: ADMIN })

    await screen.findByRole("cell", { name: "Ada Admin" })

    // A User holding several Roles shows every one of them.
    const bobRow = rowFor("Bob Multi")
    expect(within(bobRow).getByText("Member")).toBeVisible()
    expect(within(bobRow).getByText("Manager")).toBeVisible()

    // An already-held inactive Role stays visible but is visually muted.
    const miaRow = rowFor("Mia Member")
    expect(within(miaRow).getByText("Member")).toBeVisible()
    const writerChip = within(miaRow).getByText("Writer")
    expect(writerChip).toBeVisible()
    expect(writerChip).toHaveClass("opacity-60")
  })
})

describe("UsersTable member access", () => {
  it("shows read-only chips for every held Role and no editing control", async () => {
    renderTable({ currentUser: MEMBER })

    await screen.findByRole("cell", { name: "Ada Admin" })

    expect(within(rowFor("Ada Admin")).getByText("Administrator")).toBeVisible()
    const bobRow = rowFor("Bob Multi")
    expect(within(bobRow).getByText("Member")).toBeVisible()
    expect(within(bobRow).getByText("Manager")).toBeVisible()
    expect(within(rowFor("Mia Member")).getByText("Writer")).toBeVisible()

    expect(screen.queryByRole("button", { name: /^Roles for / })).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull()
  })
})

describe("UsersTable Role editor", () => {
  it("saves the whole Role set in one request and reflects the returned set", async () => {
    let users = USERS
    const getUsers = vi.fn<GetUsers>(async () => ({
      data: users,
      total: users.length,
    }))
    const onCustom: CustomHandler = async ({ payload }) => {
      const { roleIds } = payload as { roleIds: string[] }
      users = users.map((user) =>
        user.id === "usr_member"
          ? {
              ...user,
              roles: roleIds.map((roleId) => {
                const role = ROLES.find((candidate) => candidate.id === roleId)
                if (!role) throw new Error(`Unknown Role: ${roleId}`)
                return { id: role.id, title: role.title, status: role.status }
              }),
            }
          : user
      )
      return { data: users.find((user) => user.id === "usr_member") }
    }

    const { customCalls } = renderTable({ getUsers, onCustom })
    await screen.findByRole("cell", { name: "Mia Member" })

    const user = userEvent.setup()
    await user.click(
      screen.getByRole("button", { name: "Roles for Mia Member" })
    )

    // A held inactive Role is offered, checked, and locked so a save preserves it.
    const writer = await screen.findByRole("checkbox", { name: "Writer" })
    expect(writer).toBeChecked()
    expect(writer).toHaveAttribute("data-disabled")

    // An inactive Role the User does not hold is not offered.
    expect(screen.queryByRole("checkbox", { name: "Auditor" })).toBeNull()

    await user.click(screen.getByRole("checkbox", { name: "Manager" }))
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(customCalls).toHaveLength(1))
    expect(customCalls[0]).toEqual({
      url: "/api/users/usr_member/roles",
      method: "put",
      payload: { roleIds: ["rol_member", "rol_writer", "rol_manager"] },
    })

    // The users list is invalidated, and the row reflects the returned set.
    await waitFor(() =>
      expect(within(rowFor("Mia Member")).getByText("Manager")).toBeVisible()
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("closes on cancel without sending a request", async () => {
    const { customCalls } = renderTable()
    await screen.findByRole("cell", { name: "Mia Member" })

    const user = userEvent.setup()
    await user.click(
      screen.getByRole("button", { name: "Roles for Mia Member" })
    )
    await user.click(await screen.findByRole("checkbox", { name: "Manager" }))
    await user.click(screen.getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(customCalls).toHaveLength(0)
    expect(within(rowFor("Mia Member")).queryByText("Manager")).toBeNull()

    // Reopening starts from the committed set, not the discarded draft.
    await user.click(
      screen.getByRole("button", { name: "Roles for Mia Member" })
    )
    expect(
      await screen.findByRole("checkbox", { name: "Manager" })
    ).not.toBeChecked()
  })

  it("disables Save when the selection is empty and never sends a request", async () => {
    const { customCalls } = renderTable()
    await screen.findByRole("cell", { name: "Ada Admin" })

    const user = userEvent.setup()
    await user.click(
      screen.getByRole("button", { name: "Roles for Ada Admin" })
    )
    await user.click(
      await screen.findByRole("checkbox", { name: "Administrator" })
    )

    const save = screen.getByRole("button", { name: "Save" })
    expect(save).toBeDisabled()

    // Even if the disabled control is activated, the handler guards the request.
    fireEvent.click(save)
    expect(customCalls).toHaveLength(0)
  })

  it("surfaces the translated last-Administrator rejection", async () => {
    const onCustom: CustomHandler = async () => {
      throw {
        response: {
          data: {
            code: "last_administrator",
            message: "The server refuses this change.",
          },
        },
      }
    }

    const { notifications } = renderTable({ onCustom })
    await screen.findByRole("cell", { name: "Ada Admin" })

    const user = userEvent.setup()
    await user.click(
      screen.getByRole("button", { name: "Roles for Ada Admin" })
    )
    await user.click(await screen.findByRole("checkbox", { name: "Member" }))
    await user.click(screen.getByRole("checkbox", { name: "Administrator" }))
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() =>
      expect(notifications).toContainEqual({
        message: "Failed to update roles",
        description: "At least one Administrator must remain.",
        type: "error",
      })
    )
  })
})

// @vitest-environment jsdom
import type { ReactNode } from "react"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import {
  Refine,
  type AccessControlProvider,
  type DataProvider,
} from "@refinedev/core"
import { I18nextProvider } from "react-i18next"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/utils/i18n"
import { TasksTable } from "@/pages/tasks/components/tasks-table"
import type { CurrentUser } from "@/pages/users/utils"

// The header's Access settings action reads the Page access query; stub it so
// the table unit test does not need a `custom` data-provider method.
vi.mock("@/providers/page-access", () => ({
  usePageAccess: () => ({
    pages: [],
    isLoading: false,
    isAdministrator: false,
    getAccess: () => ({ view: true, edit: true, administer: false }),
    invalidatePageAccess: vi.fn(),
    homePath: "/dashboard",
  }),
}))

const USERS = [
  { id: "usr_admin", name: "Ada Admin" },
  { id: "usr_member", name: "Mia Member" },
]

const MEMBER: CurrentUser = {
  id: "usr_member",
  roles: [{ id: "rol_member", title: "Member", status: "active" }],
}
const MULTI_ROLE_ADMIN: CurrentUser = {
  id: "usr_admin",
  roles: [
    { id: "rol_admin", title: "Administrator", status: "active" },
    { id: "rol_member", title: "Member", status: "active" },
  ],
}

const TASKS = [
  {
    id: "tsk_mine",
    title: "Mine to edit",
    description: null,
    status: "todo",
    priority: "high",
    assigneeId: "usr_member",
    dueDate: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "tsk_theirs",
    title: "Someone else's task",
    description: null,
    status: "todo",
    priority: "low",
    assigneeId: "usr_admin",
    dueDate: null,
    createdAt: "2026-01-02T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
]

const UNOWNED_TASKS = TASKS.map((task) => ({
  ...task,
  id: `${task.id}_admin`,
  assigneeId: "usr_admin",
}))

type ListResult = { data: unknown[]; total: number }
type ListParams = { pagination?: { currentPage?: number } }
type GetList = (params: ListParams) => Promise<ListResult>

// The seeded public Tasks Page grants Edit, so the table's write surface stays
// visible; ownership (tested here) still decides which rows are selectable.
const accessControlProvider: AccessControlProvider = {
  can: async ({ resource }) => ({ can: resource === "tasks" }),
}

function makeDataProvider(
  getTasks: GetList,
  getUsers: GetList = async () => ({ data: USERS, total: USERS.length })
): DataProvider {
  return {
    getList: async ({ resource }: { resource: string }) => {
      if (resource === "tasks") return getTasks({})
      if (resource === "users") return getUsers({})
      return { data: [], total: 0 }
    },
    getOne: async () => ({ data: {} }),
    create: async () => ({ data: {} }),
    update: async () => ({ data: {} }),
    deleteOne: async () => ({ data: {} }),
    getApiUrl: () => "/api",
  } as unknown as DataProvider
}

function renderTable({
  getTasks = async () => ({ data: TASKS, total: TASKS.length }),
  currentUser = MEMBER,
}: {
  getTasks?: GetList
  currentUser?: CurrentUser
} = {}) {
  const provider = makeDataProvider(getTasks)

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={["/tasks"]}>
        <I18nextProvider i18n={i18n}>
          <Refine
            dataProvider={provider}
            accessControlProvider={accessControlProvider}
            resources={[{ name: "tasks" }, { name: "users" }]}
            options={{
              syncWithLocation: false,
              disableTelemetry: true,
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
      </MemoryRouter>
    )
  }

  return render(<TasksTable currentUser={currentUser} />, { wrapper: Wrapper })
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
})

describe("TasksTable page frame", () => {
  it("renders the table inside the shared viewport-fitted page frame", async () => {
    const { container } = renderTable({ currentUser: MEMBER })

    const frame = container.querySelector(
      '[data-slot="table-page-layout"]'
    ) as HTMLElement | null
    expect(frame).not.toBeNull()
    expect(frame).toContainElement(await screen.findByRole("table"))
  })
})

describe("TasksTable predicate selection", () => {
  it("disables only the checkbox of a task the current user cannot modify", async () => {
    renderTable({ currentUser: MEMBER })

    const mine = await screen.findByRole("checkbox", {
      name: "Select Mine to edit",
    })
    const theirs = screen.getByRole("checkbox", {
      name: "Select Someone else's task",
    })

    expect(mine).not.toHaveAttribute("aria-disabled", "true")
    expect(theirs).toHaveAttribute("aria-disabled", "true")
  })

  it("lets an Administrator holding admin among other Roles modify any task", async () => {
    renderTable({ currentUser: MULTI_ROLE_ADMIN })

    const mine = await screen.findByRole("checkbox", {
      name: "Select Mine to edit",
    })
    const theirs = screen.getByRole("checkbox", {
      name: "Select Someone else's task",
    })

    expect(mine).not.toHaveAttribute("aria-disabled", "true")
    expect(theirs).not.toHaveAttribute("aria-disabled", "true")
  })

  it("disables select-all when no row is selectable", async () => {
    renderTable({
      currentUser: MEMBER,
      getTasks: async () => ({
        data: UNOWNED_TASKS,
        total: UNOWNED_TASKS.length,
      }),
    })

    await screen.findByRole("checkbox", {
      name: "Select Mine to edit",
    })
    expect(
      screen.getByRole("checkbox", { name: "Select all tasks" })
    ).toHaveAttribute("aria-disabled", "true")
  })

  it("shows the bulk bar only after selecting a selectable row", async () => {
    const user = userEvent.setup()
    renderTable({ currentUser: MEMBER })

    const mine = await screen.findByRole("checkbox", {
      name: "Select Mine to edit",
    })
    expect(
      screen.queryByRole("region", { name: "Bulk actions" })
    ).toBeNull()

    await user.click(mine)

    expect(
      await screen.findByRole("region", { name: "Bulk actions" })
    ).toHaveTextContent("1 selected")
  })

  it("does not show the bulk bar when a disabled row is clicked", async () => {
    const user = userEvent.setup()
    renderTable({ currentUser: MEMBER })

    const theirs = await screen.findByRole("checkbox", {
      name: "Select Someone else's task",
    })
    await user.click(theirs)

    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Bulk actions" })
      ).toBeNull()
    )
  })
})

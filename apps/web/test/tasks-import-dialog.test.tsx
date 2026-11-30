// @vitest-environment jsdom
import type { ReactNode } from "react"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { QueryClient } from "@tanstack/react-query"
import { Refine, type DataProvider } from "@refinedev/core"
import { I18nextProvider } from "react-i18next"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/utils/i18n"
import { setSink, type Entry } from "@/observability"
import { TasksImportDialog } from "@/pages/tasks/components/tasks-import-dialog"
import { useTasksImport } from "@/pages/tasks/hooks/use-tasks-import"
import { TASK_IMPORT_MAX_BYTES } from "@/pages/tasks/utils/import"
import { deferred } from "./bulk-harness"

type CustomCall = {
  url: string
  method: string
  payload: Record<string, unknown>
}

type Preview = {
  plan: {
    line: number
    action: "create" | "update" | "invalid"
    id?: string
    reason?: string
  }[]
  summary: { create: number; update: number; invalid: number }
}

const PREVIEW: Preview = {
  plan: [
    { line: 2, action: "create" },
    { line: 3, action: "update", id: "tsk_001" },
    { line: 4, action: "invalid", reason: "unknown_assignee" },
    { line: 5, action: "invalid", reason: "invalid_status" },
  ],
  summary: { create: 1, update: 1, invalid: 2 },
}

type Apply = {
  results: {
    line: number
    status: "created" | "updated" | "failed"
    id?: string
    reason?: string
  }[]
  summary: { created: number; updated: number; failed: number }
}

const APPLY: Apply = {
  results: [
    { line: 2, status: "created", id: "tsk_new" },
    { line: 3, status: "updated", id: "tsk_001" },
    { line: 4, status: "failed", reason: "unknown_assignee" },
    { line: 5, status: "failed", reason: "invalid_status" },
  ],
  summary: { created: 1, updated: 1, failed: 2 },
}

const CLEAN: Apply = {
  results: [
    { line: 2, status: "created", id: "tsk_new" },
    { line: 3, status: "updated", id: "tsk_001" },
  ],
  summary: { created: 1, updated: 1, failed: 0 },
}

/** Dry run answers with the preview; anything else is the apply response. */
function dryRunThen(apply: Apply) {
  return async (call: CustomCall) =>
    call.payload.dryRun ? { data: PREVIEW } : { data: apply }
}

let events: Entry[] = []

/**
 * jsdom's `File` does not always expose `Blob.text()`. The hook only needs the
 * async text, so provide it explicitly; `size` still comes from the content.
 */
function csvFile(text: string, name = "tasks.csv"): File {
  const file = new File([text], name, { type: "text/csv" })
  Object.defineProperty(file, "text", { value: async () => text })
  return file
}

function renderDialog(
  {
    respond,
  }: {
    respond: (call: CustomCall) => Promise<{ data: unknown }>
  } = {
    respond: async () => ({ data: PREVIEW }),
  }
) {
  const calls: CustomCall[] = []
  const notifications: {
    message?: string
    description?: string
    type?: string
  }[] = []
  const onClose = vi.fn()

  // The test owns the QueryClient so list invalidation stays observable.
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")

  const dataProvider = {
    custom: vi.fn(async (params: CustomCall) => {
      calls.push({
        url: params.url,
        method: params.method,
        payload: params.payload,
      })
      return respond(params)
    }),
    getList: async () => ({ data: [], total: 0 }),
    getOne: async () => ({ data: {} }),
    create: async () => ({ data: {} }),
    update: async () => ({ data: {} }),
    deleteOne: async () => ({ data: {} }),
    getApiUrl: () => "/api",
  } as unknown as DataProvider

  // Mirrors `TasksTable`: the table owns the apply action and hands it to the
  // dialog through `onImport`.
  function Harness() {
    const { apply } = useTasksImport()
    return (
      <TasksImportDialog
        open
        onClose={onClose}
        onImport={(preview) => apply(preview.rows)}
      />
    )
  }

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <I18nextProvider i18n={i18n}>
        <Refine
          dataProvider={dataProvider}
          notificationProvider={{
            open: (notification) => {
              notifications.push(notification)
            },
            close: () => {},
          }}
          resources={[{ name: "tasks" }]}
          options={{
            syncWithLocation: false,
            disableTelemetry: true,
            reactQuery: { clientConfig: queryClient },
          }}
        >
          {children}
        </Refine>
      </I18nextProvider>
    )
  }

  const view = render(<Harness />, { wrapper: Wrapper })

  return { ...view, calls, notifications, onClose, invalidateSpy }
}

function upload(content: string, name?: string) {
  const input = document.querySelector(
    'input[type="file"]'
  ) as HTMLInputElement | null
  if (!input) throw new Error("The hidden CSV input is missing")
  fireEvent.change(input, { target: { files: [csvFile(content, name)] } })
}

beforeEach(async () => {
  events = []
  setSink((entry) => events.push(entry))
  await i18n.changeLanguage("en")
})

afterEach(() => {
  setSink()
})

describe("TasksImportDialog: preview", () => {
  it("shows create/update/invalid counts and only the invalid rows", async () => {
    renderDialog()

    upload("id,title\n,Alpha\ntsk_001,Beta\n,Gamma\n,Delta\n")

    expect(await screen.findByText("1 to create")).toBeVisible()
    expect(screen.getByText("1 to update")).toBeVisible()
    expect(screen.getByText("2 invalid")).toBeVisible()

    const dialog = screen.getByRole("dialog")
    const table = within(dialog).getByRole("table")
    const rows = within(table).getAllByRole("row")
    // One header row plus the two invalid rows; valid rows are not listed.
    expect(rows).toHaveLength(3)
    expect(within(table).getByText("4")).toBeVisible()
    expect(within(table).getByText("No user matches this email.")).toBeVisible()
    expect(within(table).getByText("5")).toBeVisible()
    expect(within(table).getByText("The status is not valid.")).toBeVisible()
    expect(within(table).queryByText("2")).toBeNull()
    expect(within(table).queryByText("3")).toBeNull()

    expect(
      within(dialog).getByRole("button", { name: "Import 2 valid rows" })
    ).toBeEnabled()
  })

  it("sends the parsed rows with their file lines to the dry run", async () => {
    const harness = renderDialog()

    upload("id,title\n,Alpha\ntsk_001,Beta\n")

    await screen.findByText("1 to create")
    expect(harness.calls).toHaveLength(1)
    expect(harness.calls[0]).toEqual({
      url: "/api/tasks/import",
      method: "post",
      payload: {
        dryRun: true,
        rows: [
          { line: 2, id: "", title: "Alpha" },
          { line: 3, id: "tsk_001", title: "Beta" },
        ],
      },
    })
  })

  it("disables the primary action when no row is valid", async () => {
    renderDialog({
      respond: async () => ({
        data: {
          plan: [{ line: 2, action: "invalid", reason: "invalid_title" }],
          summary: { create: 0, update: 0, invalid: 1 },
        },
      }),
    })

    upload("id,title\n,\n")

    const dialog = screen.getByRole("dialog")
    const primary = await within(dialog).findByRole("button", {
      name: "Import 0 valid rows",
    })
    expect(primary).toBeDisabled()
  })

  it("writes nothing when cancelling before applying", async () => {
    const harness = renderDialog()

    upload("id,title\n,Alpha\ntsk_001,Beta\n")
    await screen.findByText("1 to create")

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(harness.onClose).toHaveBeenCalledOnce()

    // Only the preview's dry run was sent; no write left the dialog.
    expect(harness.calls).toHaveLength(1)
    expect(harness.calls[0]?.payload).toMatchObject({ dryRun: true })
    expect(harness.notifications).toHaveLength(0)
  })

  it("reports a request-level failure through the notification provider", async () => {
    const harness = renderDialog({
      respond: async () => {
        throw new Error("network down")
      },
    })

    upload("id,title\n,Alpha\n")

    await waitFor(() => expect(harness.notifications).toHaveLength(1))
    expect(harness.notifications[0]).toMatchObject({
      message: "Import preview failed",
      type: "error",
    })
  })
})

describe("TasksImportDialog: apply", () => {
  const ALL_ROWS = [
    { line: 2, id: "", title: "Alpha" },
    { line: 3, id: "tsk_001", title: "Beta" },
    { line: 4, id: "", title: "Gamma" },
    { line: 5, id: "", title: "Delta" },
  ]

  async function previewAndApply(apply: Apply) {
    const harness = renderDialog({ respond: dryRunThen(apply) })
    upload("id,title\n,Alpha\ntsk_001,Beta\n,Gamma\n,Delta\n")
    await screen.findByText("1 to create")
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Import 2 valid rows",
      })
    )
    return harness
  }

  it("sends every previewed row with dryRun false and shows the result counts", async () => {
    const harness = await previewAndApply(APPLY)

    expect(await screen.findByText("1 created")).toBeVisible()
    expect(screen.getByText("1 updated")).toBeVisible()
    expect(screen.getByText("2 failed")).toBeVisible()

    // The server reclassifies: the write carries the same rows as the preview,
    // including the ones the dry run called invalid.
    expect(harness.calls).toHaveLength(2)
    expect(harness.calls[1]).toEqual({
      url: "/api/tasks/import",
      method: "post",
      payload: { dryRun: false, rows: ALL_ROWS },
    })
  })

  it("lists one line per Row failure with its file line and translated reason", async () => {
    await previewAndApply(APPLY)

    const table = within(screen.getByRole("dialog")).getByRole("table")
    const rows = within(table).getAllByRole("row")
    // Header plus the two failed rows.
    expect(rows).toHaveLength(3)
    expect(within(table).getByText("4")).toBeVisible()
    expect(within(table).getByText("No user matches this email.")).toBeVisible()
    expect(within(table).getByText("5")).toBeVisible()
    expect(within(table).getByText("The status is not valid.")).toBeVisible()
  })

  it("disables the primary action while applying", async () => {
    const gate = deferred<{ data: unknown }>()
    renderDialog({
      respond: async (call) =>
        call.payload.dryRun ? { data: PREVIEW } : gate.promise,
    })

    upload("id,title\n,Alpha\ntsk_001,Beta\n,Gamma\n,Delta\n")
    await screen.findByText("1 to create")
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Import 2 valid rows",
      })
    )

    const busy = await screen.findByRole("button", { name: "Importing…" })
    expect(busy).toBeDisabled()

    gate.resolve({ data: APPLY })
    expect(await screen.findByText("1 created")).toBeVisible()
  })

  it("notifies created and updated counts on a clean apply", async () => {
    const harness = await previewAndApply(CLEAN)

    await screen.findByText("1 created")
    await waitFor(() => expect(harness.notifications).toHaveLength(1))
    expect(harness.notifications[0]).toEqual({
      message: "Imported: 1 created, 1 updated",
      type: "success",
    })
  })

  it("notifies every Row failure line on a partial apply", async () => {
    const harness = await previewAndApply(APPLY)

    await screen.findByText("1 created")
    await waitFor(() => expect(harness.notifications).toHaveLength(1))
    expect(harness.notifications[0]).toEqual({
      message: "Imported: 1 created, 1 updated, 2 failed",
      description:
        "Line 4: No user matches this email.; Line 5: The status is not valid.",
      type: "error",
    })
  })

  it("emits task.imported and invalidates the tasks list after a successful apply", async () => {
    const harness = await previewAndApply(APPLY)

    await screen.findByText("1 created")

    const imported = events.find(
      (entry): entry is Extract<Entry, { kind: "event" }> =>
        entry.kind === "event" && entry.event === "task.imported"
    )
    expect(imported?.data).toEqual({ created: 1, updated: 1, failed: 2 })

    await waitFor(() => expect(harness.invalidateSpy).toHaveBeenCalledOnce())
    expect(harness.invalidateSpy.mock.calls[0]?.[0]).toMatchObject({
      queryKey: expect.arrayContaining(["tasks", "list"]),
    })
  })

  it("reports a request-level apply failure and returns to the preview", async () => {
    const harness = renderDialog({
      respond: async (call) => {
        if (call.payload.dryRun) return { data: PREVIEW }
        throw new Error("network down")
      },
    })

    upload("id,title\n,Alpha\ntsk_001,Beta\n,Gamma\n,Delta\n")
    await screen.findByText("1 to create")
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Import 2 valid rows",
      })
    )

    await waitFor(() => expect(harness.notifications).toHaveLength(1))
    expect(harness.notifications[0]).toMatchObject({
      message: "Import failed",
      description: "network down",
      type: "error",
    })

    // No result, no analytics, no invalidation: the user can try again.
    expect(
      await screen.findByRole("button", { name: "Import 2 valid rows" })
    ).toBeEnabled()
    expect(harness.invalidateSpy).not.toHaveBeenCalled()
    expect(
      events.some(
        (entry) => entry.kind === "event" && entry.event === "task.imported"
      )
    ).toBe(false)
  })
})

describe("TasksImportDialog: file-level rejection", () => {
  it("rejects an unknown header before any request", async () => {
    const harness = renderDialog()

    upload("id,nam\n1,x\n")

    expect(await screen.findByRole("alert")).toHaveTextContent(
      'Unknown column "nam".'
    )
    expect(harness.calls).toHaveLength(0)
  })

  it("rejects a duplicated header before any request", async () => {
    const harness = renderDialog()

    upload("id,title,ID\n1,x,2\n")

    expect(await screen.findByRole("alert")).toHaveTextContent(
      'Duplicate column "ID".'
    )
    expect(harness.calls).toHaveLength(0)
  })

  it("rejects an empty file before any request", async () => {
    const harness = renderDialog()

    upload("")

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file is empty."
    )
    expect(harness.calls).toHaveLength(0)
  })

  it("rejects a file above the row limit before any request", async () => {
    const harness = renderDialog()
    const rows = Array.from({ length: 5001 }, (_, index) => `,Task ${index}`)

    upload(`id,title\n${rows.join("\n")}\n`)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file has more than 5,000 rows."
    )
    expect(harness.calls).toHaveLength(0)
  })

  it("rejects a file above the byte limit before any request", async () => {
    const harness = renderDialog()

    upload("x".repeat(TASK_IMPORT_MAX_BYTES + 1))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file is larger than 5 MB."
    )
    expect(harness.calls).toHaveLength(0)
  })
})

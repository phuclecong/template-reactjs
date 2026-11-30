// @vitest-environment jsdom
import type { ReactNode } from "react"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { Refine, type DataProvider } from "@refinedev/core"
import { I18nextProvider } from "react-i18next"
import { beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/utils/i18n"
import { TasksImportDialog } from "@/pages/tasks/components/tasks-import-dialog"
import { TASK_IMPORT_MAX_BYTES } from "@/pages/tasks/utils/import"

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
            reactQuery: {
              clientConfig: {
                defaultOptions: {
                  queries: { retry: false },
                  mutations: { retry: false },
                },
              },
            },
          }}
        >
          {children}
        </Refine>
      </I18nextProvider>
    )
  }

  const view = render(<TasksImportDialog open onClose={onClose} />, {
    wrapper: Wrapper,
  })

  return { ...view, calls, notifications, onClose }
}

function upload(content: string, name?: string) {
  const input = document.querySelector(
    'input[type="file"]'
  ) as HTMLInputElement | null
  if (!input) throw new Error("The hidden CSV input is missing")
  fireEvent.change(input, { target: { files: [csvFile(content, name)] } })
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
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

  it("writes nothing when the primary action or cancel is used", async () => {
    const harness = renderDialog()

    upload("id,title\n,Alpha\ntsk_001,Beta\n")
    await screen.findByText("1 to create")

    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Import 2 valid rows",
      })
    )
    // #110 stops at the preview: no apply request, no notification.
    await waitFor(() => expect(harness.calls).toHaveLength(1))
    expect(harness.notifications).toHaveLength(0)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(harness.onClose).toHaveBeenCalledOnce()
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

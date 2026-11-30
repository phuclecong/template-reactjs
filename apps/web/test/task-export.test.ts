import type { TaskRecord } from "@workspace/api/schemas"
import Papa from "papaparse"
import { describe, expect, it } from "vitest"

import {
  TASK_EXPORT_COLUMNS,
  TASK_EXPORT_UNPARSE_CONFIG,
  mapTaskToExportRow,
} from "@/pages/tasks/utils/export"

const TASK: TaskRecord = {
  id: "tsk_001",
  title: "Author the OpenAPI contract",
  description: "Single source of truth for the API.",
  status: "done",
  priority: "high",
  assigneeId: "usr_admin",
  dueDate: "2026-02-03T12:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
}

/** A resolver backed by the Users lookup, keyed by user id. */
function emailsFor(entries: Record<string, string>) {
  return (userId: string) => entries[userId]
}

describe("mapTaskToExportRow", () => {
  it("emits exactly the seven export columns in header order", () => {
    const row = mapTaskToExportRow(
      TASK,
      emailsFor({ usr_admin: "admin@example.com" })
    )

    expect(Object.keys(row)).toEqual([...TASK_EXPORT_COLUMNS])
    expect(row).toEqual({
      id: "tsk_001",
      title: "Author the OpenAPI contract",
      description: "Single source of truth for the API.",
      status: "done",
      priority: "high",
      assignee: "admin@example.com",
      dueDate: "2026-02-03T12:00:00.000Z",
    })
  })

  it("never exports createdAt or updatedAt", () => {
    const row = mapTaskToExportRow(TASK, emailsFor({}))

    expect(row).not.toHaveProperty("createdAt")
    expect(row).not.toHaveProperty("updatedAt")
  })

  it("resolves the assignee id to the user's email", () => {
    const row = mapTaskToExportRow(
      { ...TASK, assigneeId: "usr_member" },
      emailsFor({ usr_admin: "admin@example.com", usr_member: "member@example.com" })
    )

    expect(row.assignee).toBe("member@example.com")
  })

  it("writes an empty assignee when the referenced user is gone", () => {
    const row = mapTaskToExportRow(
      { ...TASK, assigneeId: "usr_deleted" },
      emailsFor({})
    )

    expect(row.assignee).toBe("")
  })

  it("writes an empty assignee for an unassigned task", () => {
    const row = mapTaskToExportRow({ ...TASK, assigneeId: null }, emailsFor({}))

    expect(row.assignee).toBe("")
  })

  it("writes the seven-column header even for an empty export", () => {
    const csv = Papa.unparse([], TASK_EXPORT_UNPARSE_CONFIG)

    expect(csv).toBe("id,title,description,status,priority,assignee,dueDate")
  })

  it("keeps commas, quotes, and newlines in a cell intact", () => {
    const description = 'Has a comma, a "quote", and\r\na new line'
    const row = mapTaskToExportRow(
      { ...TASK, description },
      emailsFor({ usr_admin: "admin@example.com" })
    )

    const csv = Papa.unparse([row], TASK_EXPORT_UNPARSE_CONFIG)

    expect(csv.split("\r\n")[0]).toBe(
      "id,title,description,status,priority,assignee,dueDate"
    )

    const parsed = Papa.parse<Record<string, string>>(csv, {
      header: true,
      skipEmptyLines: true,
    })
    expect(parsed.meta.fields).toEqual([...TASK_EXPORT_COLUMNS])
    expect(parsed.data).toHaveLength(1)
    expect(parsed.data[0]).toMatchObject({
      description,
      assignee: "admin@example.com",
    })
  })

  it("writes empty cells for absent optional fields", () => {
    const row = mapTaskToExportRow(
      {
        ...TASK,
        description: null,
        priority: null,
        assigneeId: null,
        dueDate: null,
      },
      emailsFor({})
    )

    expect(row).toEqual({
      id: "tsk_001",
      title: "Author the OpenAPI contract",
      description: "",
      status: "done",
      priority: "",
      assignee: "",
      dueDate: "",
    })
  })
})

import { describe, expect, it } from "vitest"

import {
  TASK_IMPORT_MAX_BYTES,
  TASK_IMPORT_MAX_ROWS,
  parseTaskImportCsv,
} from "@/pages/tasks/utils/import"

describe("parseTaskImportCsv", () => {
  it("trims headers, matches them case-insensitively, and maps them to canonical columns", () => {
    const csv =
      " ID , Title , Duedate , DESCRIPTION \ntsk_001,Hello World,2026-01-02T00:00:00Z,Some text\n"

    expect(parseTaskImportCsv(csv)).toEqual({
      ok: true,
      rows: [
        {
          line: 2,
          id: "tsk_001",
          title: "Hello World",
          dueDate: "2026-01-02T00:00:00Z",
          description: "Some text",
        },
      ],
    })
  })

  it("emits only the columns present in the header", () => {
    const result = parseTaskImportCsv("title,status\nA task,todo\n")

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.rows[0]).toEqual({ line: 2, title: "A task", status: "todo" })
    expect(result.rows[0]).not.toHaveProperty("id")
    expect(result.rows[0]).not.toHaveProperty("dueDate")
  })

  it("numbers rows by their 1-based file line and skips blank lines without shifting later lines", () => {
    const csv = "id,title\n,One\n\n,Two\n"

    expect(parseTaskImportCsv(csv)).toEqual({
      ok: true,
      rows: [
        { line: 2, id: "", title: "One" },
        { line: 4, id: "", title: "Two" },
      ],
    })
  })

  it("preserves commas, quotes, and newlines inside quoted cells", () => {
    const csv = 'id,title\n1,"a, ""b""\nc"\n'

    expect(parseTaskImportCsv(csv)).toEqual({
      ok: true,
      rows: [{ line: 2, id: "1", title: 'a, "b"\nc' }],
    })
  })

  it("reports the physical start line after a quoted newline shifts later rows", () => {
    const csv = 'id,title\n1,"first line\nsecond line"\n2,After\n'

    expect(parseTaskImportCsv(csv)).toEqual({
      ok: true,
      rows: [
        { line: 2, id: "1", title: "first line\nsecond line" },
        { line: 4, id: "2", title: "After" },
      ],
    })
  })

  it("omits absent trailing cells on a short row instead of rejecting the file", () => {
    const csv = "id,title,status\n,Keep,todo\n2,Short\n"

    expect(parseTaskImportCsv(csv)).toEqual({
      ok: true,
      rows: [
        { line: 2, id: "", title: "Keep", status: "todo" },
        { line: 3, id: "2", title: "Short" },
      ],
    })
  })

  it("rejects a row with more cells than the header", () => {
    expect(parseTaskImportCsv("id,title\n1,Too,many\n")).toEqual({
      ok: false,
      error: { messageKey: "tasks.import.fileErrors.parse" },
    })
  })

  it("rejects an empty file", () => {
    expect(parseTaskImportCsv("   \n")).toEqual({
      ok: false,
      error: { messageKey: "tasks.import.fileErrors.empty" },
    })
  })

  it("rejects an unknown header", () => {
    expect(parseTaskImportCsv("id,nam\n1,x\n")).toEqual({
      ok: false,
      error: {
        messageKey: "tasks.import.fileErrors.unknownHeader",
        values: { header: "nam" },
      },
    })
  })

  it("rejects a duplicated header regardless of case", () => {
    expect(parseTaskImportCsv("id,title,ID\n1,x,2\n")).toEqual({
      ok: false,
      error: {
        messageKey: "tasks.import.fileErrors.duplicateHeader",
        values: { header: "ID" },
      },
    })
  })

  it("rejects a CSV parse error", () => {
    expect(parseTaskImportCsv('id,title\n1,"unterminated\n')).toEqual({
      ok: false,
      error: { messageKey: "tasks.import.fileErrors.parse" },
    })
  })

  it("rejects a file above the row limit", () => {
    const rows = Array.from(
      { length: TASK_IMPORT_MAX_ROWS + 1 },
      (_, index) => `${index + 1},Task ${index + 1}`
    )
    const result = parseTaskImportCsv(`id,title\n${rows.join("\n")}\n`)

    expect(result).toEqual({
      ok: false,
      error: { messageKey: "tasks.import.fileErrors.tooManyRows" },
    })
  })

  it("accepts a file at the row limit", () => {
    const rows = Array.from(
      { length: TASK_IMPORT_MAX_ROWS },
      (_, index) => `${index + 1},Task ${index + 1}`
    )
    const result = parseTaskImportCsv(`id,title\n${rows.join("\n")}\n`)

    expect(result.ok).toBe(true)
  })

  it("rejects a file above the byte limit", () => {
    expect(parseTaskImportCsv("id,title\n", TASK_IMPORT_MAX_BYTES + 1)).toEqual(
      {
        ok: false,
        error: { messageKey: "tasks.import.fileErrors.tooLarge" },
      }
    )
  })
})

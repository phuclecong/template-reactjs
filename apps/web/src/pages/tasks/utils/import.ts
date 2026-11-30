import type { TaskImportRow } from "@workspace/api/schemas"
import Papa from "papaparse"

/**
 * The seven importable Task columns, in Export order. `createdAt` and
 * `updatedAt` are deliberately absent: they are not importable (ADR-0021).
 */
export const TASK_IMPORT_COLUMNS = [
  "id",
  "title",
  "description",
  "status",
  "priority",
  "assignee",
  "dueDate",
] as const

export type TaskImportColumn = (typeof TASK_IMPORT_COLUMNS)[number]

/** Limits mirrored by the endpoint, which re-checks them. */
export const TASK_IMPORT_MAX_ROWS = 5000
export const TASK_IMPORT_MAX_BYTES = 5 * 1024 * 1024

/**
 * The endpoint's Row-failure vocabulary, mapped to translation keys so a new
 * reason is a type error rather than an untranslated string in the UI. The
 * preview and the apply result share these keys.
 */
export const TASK_IMPORT_REASON_KEYS = {
  duplicate_id: "tasks.import.reasons.duplicate_id",
  not_found: "tasks.import.reasons.not_found",
  invalid_title: "tasks.import.reasons.invalid_title",
  invalid_status: "tasks.import.reasons.invalid_status",
  invalid_priority: "tasks.import.reasons.invalid_priority",
  unknown_assignee: "tasks.import.reasons.unknown_assignee",
  invalid_due_date: "tasks.import.reasons.invalid_due_date",
} as const

export type TaskImportReason = keyof typeof TASK_IMPORT_REASON_KEYS

/** The literal translation keys, so `t` can type-check the lookup. */
export type TaskImportReasonKey =
  (typeof TASK_IMPORT_REASON_KEYS)[TaskImportReason]

export function taskImportReasonKey(
  reason: string | undefined
): TaskImportReasonKey | undefined {
  if (!reason) return undefined
  if (!(reason in TASK_IMPORT_REASON_KEYS)) return undefined
  return TASK_IMPORT_REASON_KEYS[reason as TaskImportReason]
}

/**
 * Translates a Row-failure reason with the preview's vocabulary, printing an
 * unknown reason raw rather than hiding it.
 */
export function translateTaskImportReason(
  t: (key: TaskImportReasonKey) => string,
  reason: string | undefined
): string | undefined {
  if (!reason) return undefined
  const key = taskImportReasonKey(reason)
  return key ? t(key) : reason
}

export type TaskImportFileErrorKey =
  | "tasks.import.fileErrors.empty"
  | "tasks.import.fileErrors.parse"
  | "tasks.import.fileErrors.tooManyRows"
  | "tasks.import.fileErrors.tooLarge"
  | "tasks.import.fileErrors.unknownHeader"
  | "tasks.import.fileErrors.duplicateHeader"

/**
 * A file-level problem the client rejects before any request. Row-level
 * problems are not listed here: those are the API's dry run to classify.
 */
export type TaskImportFileError = {
  messageKey: TaskImportFileErrorKey
  values?: Record<string, string>
}

export type TaskImportParseResult =
  | { ok: true; rows: TaskImportRow[] }
  | { ok: false; error: TaskImportFileError }

/** Header lookup: trimmed, lowercased header text to its canonical column. */
const COLUMN_BY_HEADER = new Map<string, TaskImportColumn>(
  TASK_IMPORT_COLUMNS.map((column) => [column.toLowerCase(), column])
)

function isBlankLine(cells: string[]): boolean {
  return cells.length === 0 || (cells.length === 1 && cells[0]!.trim() === "")
}

/**
 * Parses a Task CSV into contract rows, enforcing the file-level rules the
 * endpoint does not: parse errors, an empty file, unknown or duplicate headers,
 * and the row/byte limits (ADR-0021). Headers are trimmed and matched
 * case-insensitively; every data row gets its 1-based file line (the header is
 * line 1) and only the columns present in the header.
 *
 * Parsing is done without Papa's `header` mode so the file lines stay exact:
 * blank lines are filtered after their positions are recorded, and a trailing
 * newline does not invent a row.
 */
export function parseTaskImportCsv(
  text: string,
  byteSize = new TextEncoder().encode(text).byteLength
): TaskImportParseResult {
  if (byteSize > TASK_IMPORT_MAX_BYTES) {
    return {
      ok: false,
      error: { messageKey: "tasks.import.fileErrors.tooLarge" },
    }
  }
  if (text.trim() === "") {
    return { ok: false, error: { messageKey: "tasks.import.fileErrors.empty" } }
  }

  const parsed = Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: false,
    delimiter: ",",
  })
  const realErrors = parsed.errors.filter(
    (error) => error.code !== "UndetectableDelimiter"
  )
  if (realErrors.length > 0 || parsed.data.length === 0) {
    return {
      ok: false,
      error: { messageKey: "tasks.import.fileErrors.parse" },
    }
  }

  const [rawHeader, ...dataRows] = parsed.data
  if (!rawHeader) {
    return { ok: false, error: { messageKey: "tasks.import.fileErrors.empty" } }
  }

  const columns: TaskImportColumn[] = []
  const seen = new Set<TaskImportColumn>()
  for (const rawCell of rawHeader) {
    const header = rawCell.trim()
    const column = COLUMN_BY_HEADER.get(header.toLowerCase())
    if (!column) {
      return {
        ok: false,
        error: {
          messageKey: "tasks.import.fileErrors.unknownHeader",
          values: { header },
        },
      }
    }
    if (seen.has(column)) {
      return {
        ok: false,
        error: {
          messageKey: "tasks.import.fileErrors.duplicateHeader",
          values: { header },
        },
      }
    }
    seen.add(column)
    columns.push(column)
  }

  const rows: TaskImportRow[] = []
  for (const [index, cells] of dataRows.entries()) {
    if (isBlankLine(cells)) continue
    // A row whose width disagrees with the header cannot be mapped to columns:
    // treat it as a structural parse error rather than guessing.
    if (cells.length !== columns.length) {
      return {
        ok: false,
        error: { messageKey: "tasks.import.fileErrors.parse" },
      }
    }
    const row: TaskImportRow = { line: index + 2 }
    columns.forEach((column, columnIndex) => {
      row[column] = cells[columnIndex] ?? ""
    })
    rows.push(row)
  }

  if (rows.length > TASK_IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: { messageKey: "tasks.import.fileErrors.tooManyRows" },
    }
  }

  return { ok: true, rows }
}

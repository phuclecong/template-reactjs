import {
  TASK_CSV_COLUMNS,
  TASK_IMPORT_MAX_BYTES,
  TASK_IMPORT_MAX_ROWS,
  type TaskCsvColumn,
  type TaskImportRow,
} from "@workspace/api/schemas"
import Papa from "papaparse"

/**
 * The seven importable Task columns, in Export order. They come from the
 * shared schema module so Export and Import cannot drift; `createdAt` and
 * `updatedAt` are deliberately absent (ADR-0021).
 */
export const TASK_IMPORT_COLUMNS = TASK_CSV_COLUMNS

/** Limits shared with the endpoint, which re-checks them. */
export { TASK_IMPORT_MAX_BYTES, TASK_IMPORT_MAX_ROWS }

export type TaskImportColumn = TaskCsvColumn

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
 * problems are not listed here: those are the Import preview's job to
 * classify.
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
 * The 1-based physical line on which each CSV record starts, in file order.
 * Records end at an unquoted CR/LF pair, so a newline inside a quoted cell
 * advances the physical line count without starting a record. Blank lines are
 * records too, which keeps this list aligned with Papa's
 * `skipEmptyLines: false` output. A trailing newline adds no entry, matching
 * the empty trailing row Papa emits (which the parse loop drops).
 */
function recordStartLines(text: string): number[] {
  const starts: number[] = []
  let line = 1
  let inQuotes = false
  let atRecordStart = true
  let atFieldStart = true

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (atRecordStart) {
      starts.push(line)
      atRecordStart = false
      atFieldStart = true
    }

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          index += 1
        } else {
          inQuotes = false
          atFieldStart = false
        }
      } else if (char === "\n") {
        line += 1
      } else if (char === "\r") {
        if (text[index + 1] === "\n") index += 1
        line += 1
      }
      continue
    }

    if (char === '"' && atFieldStart) {
      inQuotes = true
      atFieldStart = false
    } else if (char === ",") {
      atFieldStart = true
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1
      line += 1
      atRecordStart = true
      atFieldStart = true
    } else {
      atFieldStart = false
    }
  }

  return starts
}

/**
 * Parses a Task CSV into contract rows, enforcing the file-level rules the
 * endpoint does not: parse errors, an empty file, unknown or duplicate headers,
 * and the row/byte limits (ADR-0021). Headers are trimmed and matched
 * case-insensitively; every data row gets the 1-based physical line where its
 * record starts (the header is line 1) and only the columns present in the
 * header.
 *
 * Parsing is done without Papa's `header` mode so the physical lines stay
 * exact: blank lines are filtered after their positions are recorded, a quoted
 * newline shifts later rows, and a trailing newline does not invent a row.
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

  const recordStarts = recordStartLines(text)
  const rows: TaskImportRow[] = []
  for (const [index, cells] of dataRows.entries()) {
    if (isBlankLine(cells)) continue
    // More cells than the header means an unescaped delimiter shifted the
    // columns, so writing the row would corrupt it: reject the file. Fewer
    // cells is a normal spreadsheet shape — the absent trailing cells are left
    // off the row so the endpoint treats those columns as omitted (unchanged
    // on update, defaulted on create) instead of clearing them.
    if (cells.length > columns.length) {
      return {
        ok: false,
        error: { messageKey: "tasks.import.fileErrors.parse" },
      }
    }
    const line = recordStarts[index + 1]
    if (line === undefined) {
      return {
        ok: false,
        error: { messageKey: "tasks.import.fileErrors.parse" },
      }
    }
    const row: TaskImportRow = { line }
    columns.forEach((column, columnIndex) => {
      if (columnIndex >= cells.length) return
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

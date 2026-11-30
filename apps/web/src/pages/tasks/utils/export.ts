import {
  TASK_CSV_COLUMNS,
  type TaskCsvColumn,
  type TaskRecord,
} from "@workspace/api/schemas"
import type { UnparseConfig } from "papaparse"

/**
 * The seven CSV columns of a Task Export, in file order. They come from the
 * shared schema module so Export and Import cannot drift; `createdAt` and
 * `updatedAt` are deliberately absent so an edited file can be Imported back
 * (ADR-0021).
 */
export const TASK_EXPORT_COLUMNS = TASK_CSV_COLUMNS

export type TaskExportColumn = TaskCsvColumn

/**
 * Papa Parse settings for the Export. Explicit `columns` locks the header to
 * the seven columns even when the filtered view is empty; `quotes: false`
 * leaves the header plain while Papa still quotes any cell containing a
 * delimiter, quote, or newline, so those values survive the round trip.
 */
export const TASK_EXPORT_UNPARSE_CONFIG: UnparseConfig = {
  header: true,
  quotes: false,
  columns: [...TASK_EXPORT_COLUMNS],
}

/** One exported Task row: every cell is a string the CSV can serialize. */
export type TaskExportRow = Record<TaskExportColumn, string>

/**
 * Maps a Task to its Export row. The Assignee cell is the User's email from the
 * on-demand Users lookup; a task pointing at a deleted User — or no User —
 * exports an empty cell rather than an id or a resurrected reference. Returns
 * empty cells for absent optional fields, and keys in `TASK_EXPORT_COLUMNS`
 * order so Papa Parse writes the header in that order.
 */
export function mapTaskToExportRow(
  task: TaskRecord,
  resolveEmail: (userId: string) => string | undefined
): TaskExportRow {
  return {
    id: task.id,
    title: task.title,
    description: task.description ?? "",
    status: task.status,
    priority: task.priority ?? "",
    assignee: task.assigneeId ? (resolveEmail(task.assigneeId) ?? "") : "",
    dueDate: task.dueDate ?? "",
  }
}

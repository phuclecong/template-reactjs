import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { useCustomMutation, type HttpError } from "@refinedev/core"
import type {
  TaskImportPlanEntry,
  TaskImportPreviewResponse,
  TaskImportRequest,
  TaskImportRow,
} from "@workspace/api/schemas"

import {
  TASK_IMPORT_MAX_BYTES,
  parseTaskImportCsv,
  type TaskImportFileError,
} from "@/pages/tasks/utils/import"
import { apiUrl } from "@/utils/api-url"
import { describeError } from "@/utils/http-error"

type TaskImportPreviewSummary = TaskImportPreviewResponse["summary"]

export type TasksImportState =
  | { status: "idle" }
  | { status: "loading"; fileName: string; phase: "reading" | "previewing" }
  | { status: "error"; fileName: string; error: TaskImportFileError }
  | {
      status: "ready"
      fileName: string
      rows: TaskImportRow[]
      plan: TaskImportPlanEntry[]
      summary: TaskImportPreviewSummary
    }

/**
 * The Tasks Import preview: parse a chosen CSV, then send its rows to
 * `POST /tasks/import` with `dryRun: true` and expose the returned plan.
 *
 * **Why a custom hook?** No Refine hook covers parse → preview → upsert, and
 * `useImport` cannot update existing Tasks or preview a file (ADR-0021). This
 * hook composes the existing primitives instead of replacing them: Papa Parse
 * parses, and `useCustomMutation` issues the dry run through the data provider
 * while its `errorNotification` reports a request-level failure. The apply
 * request, its `task.imported` event, and list invalidation belong to #111.
 *
 * File-level problems are the only ones rejected here. Everything row-shaped
 * is the API's dry run to classify, so the preview cannot disagree with the
 * write.
 */
export function useTasksImport() {
  const { t } = useTranslation()
  const [state, setState] = useState<TasksImportState>({ status: "idle" })
  const { mutateAsync } = useCustomMutation<
    TaskImportPreviewResponse,
    HttpError,
    TaskImportRequest
  >({})

  const reset = useCallback(() => {
    setState({ status: "idle" })
  }, [])

  const preview = useCallback(
    async (file: File) => {
      // Reject an oversized file before reading it into memory.
      if (file.size > TASK_IMPORT_MAX_BYTES) {
        setState({
          status: "error",
          fileName: file.name,
          error: { messageKey: "tasks.import.fileErrors.tooLarge" },
        })
        return
      }

      setState({ status: "loading", fileName: file.name, phase: "reading" })

      let text: string
      try {
        text = await file.text()
      } catch {
        setState({
          status: "error",
          fileName: file.name,
          error: { messageKey: "tasks.import.fileErrors.parse" },
        })
        return
      }

      const parsed = parseTaskImportCsv(text, file.size)
      if (!parsed.ok) {
        setState({
          status: "error",
          fileName: file.name,
          error: parsed.error,
        })
        return
      }

      setState({ status: "loading", fileName: file.name, phase: "previewing" })
      try {
        const response = await mutateAsync({
          url: `${apiUrl}/tasks/import`,
          method: "post",
          values: { dryRun: true, rows: parsed.rows },
          errorNotification: (error) => ({
            message: t("tasks.import.failed"),
            description: describeError(error),
            type: "error" as const,
          }),
        })
        setState({
          status: "ready",
          fileName: file.name,
          rows: parsed.rows,
          plan: response.data.plan,
          summary: response.data.summary,
        })
      } catch {
        // `errorNotification` reports the request failure; the dialog resets.
        setState({ status: "idle" })
      }
    },
    [mutateAsync, t]
  )

  return { state, preview, reset }
}

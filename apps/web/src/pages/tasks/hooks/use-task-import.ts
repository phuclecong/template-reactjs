import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  useCustomMutation,
  useInvalidate,
  type HttpError,
} from "@refinedev/core"
import type {
  TaskImportApplyResponse,
  TaskImportPlanEntry,
  TaskImportPreviewResponse,
  TaskImportRequest,
  TaskImportResultEntry,
  TaskImportRow,
} from "@workspace/api/schemas"

import { track } from "@/observability"
import {
  TASK_IMPORT_MAX_BYTES,
  parseTaskImportCsv,
  translateTaskImportReason,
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
 * `POST /tasks/import` with `dryRun: true` (the endpoint's Import preview) and
 * expose the returned plan.
 *
 * **Why a custom hook?** No Refine hook covers parse → preview → upsert, and
 * `useImport` cannot update existing Tasks or preview a file (ADR-0021). This
 * hook composes the existing primitives instead of replacing them: Papa Parse
 * parses, `useCustomMutation` issues the Import preview and the apply through
 * the data provider, `useInvalidate` refreshes the list, and `track` records
 * the Business event.
 *
 * File-level problems are the only ones rejected here. Everything row-shaped
 * is the Import preview's job to classify, and the apply sends every previewed
 * row again so the server's reclassification is the single source of truth.
 */
export function useTaskImport() {
  const { t } = useTranslation()
  const [state, setState] = useState<TasksImportState>({ status: "idle" })
  const invalidate = useInvalidate()
  const { mutateAsync: previewMutation } = useCustomMutation<
    TaskImportPreviewResponse,
    HttpError,
    TaskImportRequest
  >({})
  const { mutateAsync: applyMutation } = useCustomMutation<
    TaskImportApplyResponse,
    HttpError,
    TaskImportRequest
  >({})

  /** The request-level failure notification shared by both requests. */
  const requestErrorNotification = useCallback(
    (messageKey: "tasks.import.failed" | "tasks.import.applyFailed") =>
      (error?: HttpError) => ({
        message: t(messageKey),
        description: describeError(error),
        type: "error" as const,
      }),
    [t]
  )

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
        const response = await previewMutation({
          url: `${apiUrl}/tasks/import`,
          method: "post",
          values: { dryRun: true, rows: parsed.rows },
          errorNotification: requestErrorNotification("tasks.import.failed"),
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
    [previewMutation, requestErrorNotification]
  )

  /** One line per Row failure, matching the Bulk-action lifecycle's shape. */
  const failuresDescription = useCallback(
    (results: TaskImportResultEntry[]) =>
      results
        .filter((result) => result.status === "failed")
        .map((result) =>
          t("tasks.import.failureRow", {
            line: result.line,
            reason:
              translateTaskImportReason(t, result.reason) ??
              result.reason ??
              "",
          })
        )
        .join("; "),
    [t]
  )

  /**
   * Applies every previewed row with `dryRun: false`. The notification, the
   * `task.imported` Business event, and the list invalidation all run only
   * once the endpoint has accepted the write, so a request-level failure
   * leaves the list and analytics untouched.
   */
  const apply = useCallback(
    async (
      rows: TaskImportRow[]
    ): Promise<TaskImportApplyResponse | undefined> => {
      try {
        const response = await applyMutation({
          url: `${apiUrl}/tasks/import`,
          method: "post",
          values: { dryRun: false, rows },
          successNotification: (data) => {
            const result = data?.data
            const summary = result?.summary ?? {
              created: 0,
              updated: 0,
              failed: 0,
            }
            if (summary.failed > 0) {
              return {
                message: t("tasks.import.appliedWithFailures", summary),
                description: failuresDescription(result?.results ?? []),
                type: "error" as const,
              }
            }
            return {
              message: t("tasks.import.applied", {
                created: summary.created,
                updated: summary.updated,
              }),
              type: "success" as const,
            }
          },
          errorNotification: requestErrorNotification(
            "tasks.import.applyFailed"
          ),
        })

        const summary = response.data.summary
        track("task.imported", {
          created: summary.created,
          updated: summary.updated,
          failed: summary.failed,
        })
        // The endpoint publishes Live events for the created and updated ids;
        // this invalidation refreshes the table that issued the import.
        void invalidate({ resource: "tasks", invalidates: ["list"] })
        return response.data
      } catch {
        // `errorNotification` reports the failure; there is no result to show.
        return undefined
      }
    },
    [
      applyMutation,
      failuresDescription,
      invalidate,
      requestErrorNotification,
      t,
    ]
  )

  return { state, preview, apply }
}

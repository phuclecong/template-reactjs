import { useCallback, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  useExport,
  useNotification,
  type CrudFilter,
  type CrudSort,
} from "@refinedev/core"
import type { TaskRecord } from "@workspace/api/schemas"

import { track } from "@/observability"
import {
  TASK_EXPORT_UNPARSE_CONFIG,
  mapTaskToExportRow,
} from "@/pages/tasks/utils/export"
import { describeError } from "@/utils/http-error"

import { useUserEmailLookup } from "./use-user-email-lookup"

/**
 * The Tasks Export action: `useExport` streams the current view (the table's
 * filters and sorters, every matching row) through `mapData` into the seven
 * CSV columns, while the Users lookup resolved on demand supplies Assignee
 * emails. `useExport` is the Refine hook for this — the composition around it
 * only adds the second-resource lookup, the success notification, and the
 * Business event, which no single Refine hook provides.
 *
 * The row count comes from `mapData` itself so it is exact regardless of
 * commas, quotes, or newlines in any cell.
 */
export function useTaskExport({
  filters,
  sorters,
}: {
  filters: CrudFilter[]
  sorters: CrudSort[]
}) {
  const { t } = useTranslation()
  const { open } = useNotification()
  const { loadAll, resolveEmail } = useUserEmailLookup()
  const rowCountRef = useRef(0)
  const [isPreparing, setIsPreparing] = useState(false)

  /** The single failure notification for the users lookup and the export. */
  const notifyFailure = useCallback(
    (error: unknown) => {
      open?.({
        type: "error",
        message: t("tasks.export.failed"),
        description: describeError(error),
      })
    },
    [open, t]
  )

  const { triggerExport, isLoading } = useExport<TaskRecord>({
    resource: "tasks",
    filters,
    sorters,
    // Fetch in batches, following `total` to the end rather than trusting the
    // table's capped page.
    pageSize: 100,
    filename: "tasks",
    unparseConfig: TASK_EXPORT_UNPARSE_CONFIG,
    mapData: (task) => {
      rowCountRef.current += 1
      return mapTaskToExportRow(task, resolveEmail)
    },
    onError: notifyFailure,
  })

  const exportTasks = useCallback(async () => {
    rowCountRef.current = 0
    setIsPreparing(true)
    try {
      await loadAll()
    } catch (error) {
      notifyFailure(error)
      return
    } finally {
      setIsPreparing(false)
    }

    const csv = await triggerExport()
    // `useExport` reports fetch failures through `onError` and returns
    // undefined; do not claim success for a file that was never written.
    if (csv === undefined) return

    const count = rowCountRef.current
    track("task.exported", { count })
    open?.({
      type: "success",
      message: t("tasks.export.success", { count }),
    })
  }, [loadAll, notifyFailure, open, t, triggerExport])

  return { exportTasks, isExporting: isPreparing || isLoading }
}

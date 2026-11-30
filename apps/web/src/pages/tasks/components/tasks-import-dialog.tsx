import { useRef, useState, type ChangeEvent } from "react"
import { useTranslation } from "react-i18next"
import type {
  TaskImportApplyResponse,
  TaskImportPlanEntry,
  TaskImportPreviewResponse,
  TaskImportResultEntry,
  TaskImportRow,
} from "@workspace/api/schemas"
import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"

import { useTasksImport } from "@/pages/tasks/hooks/use-tasks-import"
import { translateTaskImportReason } from "@/pages/tasks/utils/import"

export type TasksImportPreview = {
  rows: TaskImportRow[]
  summary: TaskImportPreviewResponse["summary"]
}

/** The dialog's apply phase, separate from the parsed-file preview state. */
type ApplyState =
  | { status: "idle" }
  | { status: "applying" }
  | { status: "result"; result: TaskImportApplyResponse }

function ReasonLabel({ reason }: { reason?: string }) {
  const { t } = useTranslation()
  const label = translateTaskImportReason(t, reason)
  if (!label) return null
  return <>{label}</>
}

/** One table shared by the preview's invalid rows and the apply's failures. */
function FailureRows({
  label,
  rows,
}: {
  label: string
  rows: { line: number; reason?: string }[]
}) {
  const { t } = useTranslation()
  if (rows.length === 0) return null

  return (
    <section className="flex flex-col gap-2" aria-label={label}>
      <h3 className="text-sm font-medium">{label}</h3>
      <div className="max-h-56 overflow-auto rounded-md border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th scope="col" className="px-3 py-2">
                {t("tasks.import.line")}
              </th>
              <th scope="col" className="px-3 py-2">
                {t("tasks.import.reason")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((entry) => (
              <tr key={entry.line} className="border-t">
                <td className="px-3 py-2 tabular-nums">{entry.line}</td>
                <td className="px-3 py-2">
                  <ReasonLabel reason={entry.reason} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function InvalidRows({ plan }: { plan: TaskImportPlanEntry[] }) {
  const { t } = useTranslation()
  return (
    <FailureRows
      label={t("tasks.import.invalidRows")}
      rows={plan
        .filter((entry) => entry.action === "invalid")
        .map((entry) => ({ line: entry.line, reason: entry.reason }))}
    />
  )
}

/** The apply result: created/updated/failed counts plus every Row failure. */
function ImportResult({ result }: { result: TaskImportApplyResponse }) {
  const { t } = useTranslation()
  const { summary } = result
  const failed: TaskImportResultEntry[] = result.results.filter(
    (entry) => entry.status === "failed"
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-3 gap-2 rounded-md border p-3 text-center text-sm">
        <p>{t("tasks.import.result.created", { count: summary.created })}</p>
        <p>{t("tasks.import.result.updated", { count: summary.updated })}</p>
        <p>{t("tasks.import.result.failed", { count: summary.failed })}</p>
      </div>
      <FailureRows
        label={t("tasks.import.failedRows")}
        rows={failed.map((entry) => ({
          line: entry.line,
          reason: entry.reason,
        }))}
      />
    </div>
  )
}

/**
 * The single Import dialog: choose a CSV → preview the dry run → apply → result.
 * Only file-level problems are rejected locally; the invalid rows shown are the
 * API's classification. Applying sends every previewed row, so the server's
 * reclassification is what actually writes and what the result reports.
 *
 * The apply action itself lives in `TasksTable` and arrives through `onImport`,
 * which returns the endpoint's result for this dialog to display.
 */
export function TasksImportDialog({
  open,
  onClose,
  onImport,
}: {
  open: boolean
  onClose: () => void
  /** Applies the previewed rows and resolves with the endpoint's result. */
  onImport?: (
    preview: TasksImportPreview
  ) => Promise<TaskImportApplyResponse | undefined>
}) {
  const { t } = useTranslation()
  const { state, preview } = useTasksImport()
  const inputRef = useRef<HTMLInputElement>(null)
  const [applyState, setApplyState] = useState<ApplyState>({ status: "idle" })

  const applying = applyState.status === "applying"
  const result = applyState.status === "result" ? applyState.result : undefined

  const chooseFile = () => inputRef.current?.click()

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // Clearing lets the same file be chosen again and fires `change`.
    event.target.value = ""
    if (file) void preview(file)
  }

  const handleApply = async () => {
    if (state.status !== "ready" || applying || !onImport) return
    setApplyState({ status: "applying" })
    try {
      const applied = await onImport({
        rows: state.rows,
        summary: state.summary,
      })
      setApplyState(
        applied ? { status: "result", result: applied } : { status: "idle" }
      )
    } catch {
      // A request-level failure is already notified; keep the preview usable.
      setApplyState({ status: "idle" })
    }
  }

  const validCount =
    state.status === "ready" ? state.summary.create + state.summary.update : 0

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("tasks.import.title")}</DialogTitle>
          <DialogDescription>{t("tasks.import.description")}</DialogDescription>
        </DialogHeader>

        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          aria-label={t("tasks.import.chooseFile")}
          onChange={handleFileChange}
        />

        {result ? <ImportResult result={result} /> : null}

        {!result && state.status === "idle" ? (
          <div>
            <Button type="button" variant="outline" onClick={chooseFile}>
              {t("tasks.import.chooseFile")}
            </Button>
          </div>
        ) : null}

        {!result && state.status === "loading" ? (
          <p className="text-sm text-muted-foreground" role="status">
            {state.phase === "reading"
              ? t("tasks.import.reading")
              : t("tasks.import.preparing")}
          </p>
        ) : null}

        {!result && state.status === "error" ? (
          <div className="flex flex-col gap-3">
            <p role="alert" className="text-sm text-destructive">
              {t(state.error.messageKey, state.error.values)}
            </p>
            <div>
              <Button type="button" variant="outline" onClick={chooseFile}>
                {t("tasks.import.chooseFile")}
              </Button>
            </div>
          </div>
        ) : null}

        {!result && state.status === "ready" ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">{state.fileName}</p>
            <div className="grid grid-cols-3 gap-2 rounded-md border p-3 text-center text-sm">
              <p>
                {t("tasks.import.summary.create", {
                  count: state.summary.create,
                })}
              </p>
              <p>
                {t("tasks.import.summary.update", {
                  count: state.summary.update,
                })}
              </p>
              <p>
                {t("tasks.import.summary.invalid", {
                  count: state.summary.invalid,
                })}
              </p>
            </div>
            <InvalidRows plan={state.plan} />
            {applying ? (
              <p className="text-sm text-muted-foreground" role="status">
                {t("tasks.import.applying")}
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          {result ? (
            <Button type="button" onClick={onClose}>
              {t("common.done")}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={applying}
                onClick={onClose}
              >
                {t("common.cancel")}
              </Button>
              {state.status === "ready" ? (
                <Button
                  type="button"
                  disabled={applying || validCount === 0}
                  onClick={() => {
                    void handleApply()
                  }}
                >
                  {applying
                    ? t("tasks.import.applying")
                    : t("tasks.import.primary", { count: validCount })}
                </Button>
              ) : null}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

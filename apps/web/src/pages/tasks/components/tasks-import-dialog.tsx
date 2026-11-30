import { useEffect, useRef, type ChangeEvent } from "react"
import { useTranslation } from "react-i18next"
import type {
  TaskImportPlanEntry,
  TaskImportPreviewResponse,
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

/**
 * The endpoint's Row-failure vocabulary, mapped to translation keys so a new
 * reason is a type error here rather than an untranslated string in the UI.
 */
const REASON_KEYS = {
  duplicate_id: "tasks.import.reasons.duplicate_id",
  not_found: "tasks.import.reasons.not_found",
  invalid_title: "tasks.import.reasons.invalid_title",
  invalid_status: "tasks.import.reasons.invalid_status",
  invalid_priority: "tasks.import.reasons.invalid_priority",
  unknown_assignee: "tasks.import.reasons.unknown_assignee",
  invalid_due_date: "tasks.import.reasons.invalid_due_date",
} as const

type KnownReason = keyof typeof REASON_KEYS

function isKnownReason(reason: string): reason is KnownReason {
  return reason in REASON_KEYS
}

export type TasksImportPreview = {
  rows: TaskImportRow[]
  summary: TaskImportPreviewResponse["summary"]
}

function ReasonLabel({ reason }: { reason?: string }) {
  const { t } = useTranslation()
  if (!reason) return null
  if (!isKnownReason(reason)) return <>{reason}</>
  return <>{t(REASON_KEYS[reason])}</>
}

function InvalidRows({ plan }: { plan: TaskImportPlanEntry[] }) {
  const { t } = useTranslation()
  const invalid = plan.filter((entry) => entry.action === "invalid")
  if (invalid.length === 0) return null

  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t("tasks.import.invalidRows")}
    >
      <h3 className="text-sm font-medium">{t("tasks.import.invalidRows")}</h3>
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
            {invalid.map((entry) => (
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

/**
 * The single Import dialog (ticket #110): choose a CSV, preview the dry run,
 * and stop. Only file-level problems are rejected locally; the invalid rows
 * shown are the API's classification.
 *
 * The primary action is deliberately the seam for ticket #111, which wires the
 * apply request, its result summary, and list invalidation. Until then nothing
 * is written and no success is claimed.
 */
export function TasksImportDialog({
  open,
  onClose,
  onImport,
}: {
  open: boolean
  onClose: () => void
  /** #111 seam: receives the previewed rows to apply. Unset in #110. */
  onImport?: (preview: TasksImportPreview) => void
}) {
  const { t } = useTranslation()
  const { state, preview, reset } = useTasksImport()
  const inputRef = useRef<HTMLInputElement>(null)

  // Start each open from a clean slate: closing discards the parsed file.
  useEffect(() => {
    if (!open) reset()
  }, [open, reset])

  const chooseFile = () => inputRef.current?.click()

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // Clearing lets the same file be chosen again and fires `change`.
    event.target.value = ""
    if (file) void preview(file)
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

        {state.status === "idle" ? (
          <div>
            <Button type="button" variant="outline" onClick={chooseFile}>
              {t("tasks.import.chooseFile")}
            </Button>
          </div>
        ) : null}

        {state.status === "loading" ? (
          <p className="text-sm text-muted-foreground" role="status">
            {state.phase === "reading"
              ? t("tasks.import.reading")
              : t("tasks.import.preparing")}
          </p>
        ) : null}

        {state.status === "error" ? (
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

        {state.status === "ready" ? (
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
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {state.status === "ready" ? (
            <Button
              type="button"
              disabled={validCount === 0}
              // #111 seam: replace this with the apply mutation; #110 previews only.
              onClick={() =>
                onImport?.({ rows: state.rows, summary: state.summary })
              }
            >
              {t("tasks.import.primary", { count: validCount })}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

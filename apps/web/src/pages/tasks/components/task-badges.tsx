import { useTranslation } from "react-i18next"
import type { TaskPriority, TaskStatus } from "@workspace/api/schemas"
import { Badge } from "@workspace/ui/components/badge"

/**
 * Semantic colours for the Task status and priority pills. The vendored
 * registry `Badge` carries no semantic palette (ADR-0009), so the tones live
 * here as a repo-owned composition, matching the Roles `StatusBadge`.
 */
const TASK_STATUS_CLASSES: Record<TaskStatus, string> = {
  todo: "bg-muted text-muted-foreground",
  "in-progress":
    "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  done: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  blocked: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
}

const TASK_PRIORITY_CLASSES: Record<TaskPriority, string> = {
  low: "bg-muted text-muted-foreground",
  medium:
    "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  high: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
}

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const { t } = useTranslation()

  return (
    <Badge className={TASK_STATUS_CLASSES[status]}>
      {t(`tasks.status.${status}`)}
    </Badge>
  )
}

/** A Task with no Priority renders no pill, so `priority` is nullable. */
export function TaskPriorityBadge({
  priority,
}: {
  priority: TaskPriority | null | undefined
}) {
  const { t } = useTranslation()
  if (!priority) return null

  return (
    <Badge className={TASK_PRIORITY_CLASSES[priority]}>
      {t(`tasks.priority.${priority}`)}
    </Badge>
  )
}

import { useTranslation } from "react-i18next"
import {
  useCustomMutation,
  useNotification,
  type HttpError,
} from "@refinedev/core"
import type { components } from "@workspace/api/contract"
import { resolveLocalizedText } from "@workspace/api/page-definition"
import { ConfirmDialog } from "@workspace/ui/components/confirm-dialog"

import { track } from "@/observability"
import { usePageAccess } from "@/providers/page-access"
import { apiUrl } from "@/utils/api-url"
import { describeError, errorCode } from "@/utils/http-error"

type Page = components["schemas"]["Page"]
type PageSummary = components["schemas"]["PageSummary"]

function translateDeleteError(
  t: ReturnType<typeof useTranslation>["t"],
  code: string | undefined
): string {
  switch (code) {
    case "forbidden":
      return t("pages.delete.errors.forbidden")
    case "system_page":
      return t("pages.delete.errors.system_page")
    case "home_page":
      return t("pages.delete.errors.home_page")
    case "not_found":
      return t("pages.delete.errors.not_found")
    default:
      return t("pages.delete.errors.invalid_page")
  }
}

/**
 * Confirms and performs the Administrator-only hard delete of a Custom Page
 * (ADR-0028). The Page definition is the source of truth for routing and
 * endpoint claims, so a successful delete removes it from the shared Pages
 * query, which in turn drops it from navigation and makes its URL No-access;
 * its manifest claims grant nothing, so its endpoints fail closed. System Pages
 * and the current Home Page are rejected by the API, and that rejection reason
 * is surfaced if it is ever reached.
 */
export function DeletePageDialog({
  page,
  onClose,
}: {
  page: PageSummary | null
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const { open: notify } = useNotification()
  const { invalidatePageAccess } = usePageAccess()
  const language = i18n.resolvedLanguage ?? i18n.language

  const { mutateAsync, mutation } = useCustomMutation<
    Page,
    HttpError,
    Record<string, never>
  >({})

  const confirmDelete = async () => {
    if (!page) return
    try {
      await mutateAsync({
        url: `${apiUrl}/pages/${page.id}`,
        method: "delete",
        values: {},
      })
      // Ids and enums only: the slug is the Page id (ADR-0028).
      track("page.deleted", { pageId: page.id })
      invalidatePageAccess()
      notify?.({ type: "success", message: t("pages.delete.success") })
      onClose()
    } catch (error) {
      const message = translateDeleteError(t, errorCode(error))
      notify?.({
        type: "error",
        message: t("pages.delete.failed"),
        description: message ?? describeError(error) ?? undefined,
      })
      onClose()
    }
  }

  return (
    <ConfirmDialog
      open={page !== null}
      onClose={onClose}
      title={t("pages.delete.title")}
      description={
        page
          ? t("pages.delete.description", {
              page: resolveLocalizedText(page.title, language),
            })
          : undefined
      }
      confirmLabel={t("pages.delete.confirm")}
      cancelLabel={t("common.cancel")}
      tone="destructive"
      loading={mutation.isPending}
      onConfirm={() => void confirmDelete()}
    />
  )
}

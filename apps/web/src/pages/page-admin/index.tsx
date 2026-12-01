import { useState } from "react"
import { useTranslation } from "react-i18next"
import type { PageId } from "@workspace/api/page-access"
import { Button } from "@workspace/ui/components/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { AccessSettingsDialog } from "@/components/access-settings-dialog"
import { PagesPageSkeleton } from "@/components/page-skeletons"
import { pageById } from "@/pages/registry"
import { usePageAccess } from "@/providers/page-access"

/**
 * The central Pages administration table (ADR-0027). Administrator-only and
 * ungoverned: it reads the shared `GET /pages` snapshot, where an Administrator
 * receives the full settings for all five Pages. Five fixed rows, no search,
 * filter, or pagination; the row action opens the shared Access settings dialog
 * with an accessible name that identifies the Page.
 */
export function PagesView() {
  const { t } = useTranslation()
  const { pages, isLoading } = usePageAccess()
  const [adminPageId, setAdminPageId] = useState<PageId | null>(null)

  if (isLoading || !pages) return <PagesPageSkeleton />

  return (
    <main className="flex flex-col gap-6 p-6">
      <h1 className="text-xl font-semibold">{t("pages.title")}</h1>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("pages.columns.page")}</TableHead>
            <TableHead>{t("pages.columns.accessMode")}</TableHead>
            <TableHead>{t("pages.columns.admins")}</TableHead>
            <TableHead>{t("pages.columns.permissions")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("pages.columns.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pages.map((summary) => {
            const page = pageById(summary.id)
            const settings = summary.settings
            const admins = settings?.admins ?? []
            const permissions = settings?.permissions ?? []
            return (
              <TableRow key={summary.id}>
                <TableCell>{t(page.labelKey)}</TableCell>
                <TableCell>
                  {settings
                    ? t(`accessSettings.${settings.accessMode}`)
                    : "—"}
                </TableCell>
                <TableCell>
                  {admins.length > 0
                    ? admins.map((admin) => admin.name).join(", ")
                    : "—"}
                </TableCell>
                <TableCell>
                  {permissions.length > 0
                    ? permissions
                        .map(
                          (permission) =>
                            `${permission.name} (${
                              permission.level === "edit"
                                ? t("accessSettings.edit")
                                : t("accessSettings.view")
                            })`
                        )
                        .join(", ")
                    : "—"}
                </TableCell>
                <TableCell>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={t("pages.manageAccess", {
                      page: t(page.labelKey),
                    })}
                    onClick={() => setAdminPageId(summary.id)}
                  >
                    {t("pages.manage")}
                  </Button>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      {adminPageId ? (
        <AccessSettingsDialog
          key={adminPageId}
          pageId={adminPageId}
          onClose={() => setAdminPageId(null)}
        />
      ) : null}
    </main>
  )
}

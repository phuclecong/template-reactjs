import { useState } from "react"
import { useTranslation } from "react-i18next"
import type { PageId } from "@workspace/api/page-access"
import { resolveLocalizedText } from "@workspace/api/page-definition"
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
import { CreatePageDialog } from "@/pages/page-admin/components/create-page-dialog"
import { DeletePageDialog } from "@/pages/page-admin/components/delete-page-dialog"
import { EditPageDialog } from "@/pages/page-admin/components/edit-page-dialog"
import { hasPageComponent, hasPageManifest } from "@/pages/page-components"
import { usePageAccess } from "@/providers/page-access"

/**
 * The central Pages administration table (ADR-0028). It reads the shared
 * `GET /pages` snapshot: an Administrator governs every Page, including drafts,
 * while a Page admin sees only the Pages they administer. The snapshot also
 * carries published Pages for navigation, so non-Administrators filter it here.
 *
 * The table shows the definition the database owns — localized title and
 * description, lifecycle status, build component and manifest availability for
 * Custom Pages, and access settings. Creation, deletion, and Home changes stay
 * Administrator-only; page admins edit metadata and access for their Pages.
 */
export function PagesView() {
  const { t, i18n } = useTranslation()
  const { pages, isAdministrator, isLoading } = usePageAccess()
  const language = i18n.resolvedLanguage ?? i18n.language
  const [adminPageId, setAdminPageId] = useState<PageId | null>(null)
  const [editPageId, setEditPageId] = useState<PageId | null>(null)
  const [deletePageId, setDeletePageId] = useState<PageId | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  if (isLoading || !pages) return <PagesPageSkeleton />

  const visiblePages = isAdministrator
    ? pages
    : pages.filter((page) => page.access.administer)
  const editingPage = editPageId
    ? (pages.find((page) => page.id === editPageId) ?? null)
    : null
  const deletingPage = deletePageId
    ? (pages.find((page) => page.id === deletePageId) ?? null)
    : null

  return (
    <main className="flex flex-col gap-6 p-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">{t("pages.title")}</h1>
        {isAdministrator ? (
          <Button type="button" onClick={() => setCreateOpen(true)}>
            {t("pages.newPage")}
          </Button>
        ) : null}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("pages.columns.page")}</TableHead>
            <TableHead>{t("pages.columns.description")}</TableHead>
            <TableHead>{t("pages.columns.status")}</TableHead>
            <TableHead>{t("pages.columns.implementation")}</TableHead>
            <TableHead>{t("pages.columns.accessMode")}</TableHead>
            <TableHead>{t("pages.columns.admins")}</TableHead>
            <TableHead>{t("pages.columns.permissions")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("pages.columns.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visiblePages.map((summary) => {
            const title = resolveLocalizedText(summary.title, language)
            const description = resolveLocalizedText(
              summary.description,
              language
            )
            const settings = summary.settings
            const admins = settings?.admins ?? []
            const permissions = settings?.permissions ?? []
            const componentAvailable = hasPageComponent(summary.id)
            const manifestAvailable = hasPageManifest(summary.id)
            // System Pages intentionally have no manifest; their access lives
            // in static guards, so do not report the manifest as missing.
            const systemPage = summary.system
            // Deletion is Administrator-only; the API rejects System Pages
            // and the current Home Page, so the action is disabled with the
            // reason rather than hidden.
            const deleteBlockedReason = summary.system
              ? t("pages.delete.blocked.systemPage")
              : summary.isHome
                ? t("pages.delete.blocked.currentHome")
                : null
            return (
              <TableRow key={summary.id}>
                <TableCell>{title}</TableCell>
                <TableCell>{description || "—"}</TableCell>
                <TableCell>
                  {summary.status === "draft"
                    ? t("pages.status.draft")
                    : t("pages.status.published")}
                </TableCell>
                <TableCell>
                  {systemPage ? (
                    <span className="text-muted-foreground">
                      {t("pages.implementation.systemGuards")}
                    </span>
                  ) : (
                    <>
                      <span className="block">
                        {t("pages.implementation.line", {
                          part: t("pages.implementation.component"),
                          state: componentAvailable
                            ? t("pages.implementation.available")
                            : t("pages.implementation.missing"),
                        })}
                      </span>
                      <span className="block text-muted-foreground">
                        {t("pages.implementation.line", {
                          part: t("pages.implementation.manifest"),
                          state: manifestAvailable
                            ? t("pages.implementation.available")
                            : t("pages.implementation.missing"),
                        })}
                      </span>
                    </>
                  )}
                </TableCell>
                <TableCell>
                  {settings ? t(`accessSettings.${settings.accessMode}`) : "—"}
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
                  {summary.access.administer ? (
                    <div className="flex flex-col items-start gap-1">
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={t("pages.edit.actionFor", {
                            page: title,
                          })}
                          onClick={() => setEditPageId(summary.id)}
                        >
                          {t("pages.edit.action")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={t("pages.manageAccess", {
                            page: title,
                          })}
                          onClick={() => setAdminPageId(summary.id)}
                        >
                          {t("pages.manage")}
                        </Button>
                        {isAdministrator ? (
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            aria-label={t("pages.delete.actionFor", {
                              page: title,
                            })}
                            disabled={deleteBlockedReason !== null}
                            onClick={() => setDeletePageId(summary.id)}
                          >
                            {t("pages.delete.action")}
                          </Button>
                        ) : null}
                      </div>
                      {isAdministrator && deleteBlockedReason !== null ? (
                        <span className="text-xs text-muted-foreground">
                          {deleteBlockedReason}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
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
      {editingPage ? (
        <EditPageDialog
          key={editingPage.id}
          page={editingPage}
          onClose={() => setEditPageId(null)}
        />
      ) : null}
      <DeletePageDialog
        page={deletingPage}
        onClose={() => setDeletePageId(null)}
      />
      {createOpen ? (
        <CreatePageDialog onClose={() => setCreateOpen(false)} />
      ) : null}
    </main>
  )
}

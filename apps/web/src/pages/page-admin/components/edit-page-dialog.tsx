import { useState } from "react"
import { useTranslation } from "react-i18next"
import {
  useCustomMutation,
  useNotification,
  type HttpError,
} from "@refinedev/core"
import type { components } from "@workspace/api/contract"
import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import {
  Field,
  FieldLabel,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"

import { track } from "@/observability"
import {
  validatePageMetadata,
  type PageMetadataFieldErrors,
  type PageMetadataFieldName,
  type PageMetadataValues,
} from "@/pages/page-admin/components/page-metadata"
import { PageMetadataFields } from "@/pages/page-admin/components/page-metadata-fields"
import {
  hasPageComponent,
  hasPageManifest,
} from "@/pages/page-components"
import { usePageAccess } from "@/providers/page-access"
import { apiUrl } from "@/utils/api-url"
import { describeError, errorCode } from "@/utils/http-error"

type Page = components["schemas"]["Page"]
type PageSummary = components["schemas"]["PageSummary"]
type PageUpdateRequest = components["schemas"]["PageUpdateRequest"]

type UpdateAction = "metadata" | "publish" | "unpublish" | "home"

function translateUpdateError(
  t: ReturnType<typeof useTranslation>["t"],
  code: string | undefined
): string {
  switch (code) {
    case "forbidden":
      return t("pages.edit.errors.forbidden")
    case "system_page":
      return t("pages.edit.errors.system_page")
    case "home_page":
      return t("pages.edit.errors.home_page")
    case "page_not_published":
      return t("pages.edit.errors.page_not_published")
    case "not_found":
      return t("pages.edit.errors.not_found")
    default:
      return t("pages.edit.errors.invalid_page_update")
  }
}

/**
 * The Edit Page dialog (ADR-0028). An Administrator or one of the Page's Page
 * admins edits metadata and lifecycle; the slug is shown read-only because it
 * is immutable, and access settings keep their own dialog. Publishing is gated
 * on the build containing both the Page component and its manifest. Home
 * changes are Administrator-only. Every successful action invalidates the
 * shared Pages query so the sidebar and `/` follow, and emits a Business event
 * carrying only the Page id.
 */
export function EditPageDialog({
  page,
  onClose,
}: {
  page: PageSummary
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { open: notify } = useNotification()
  const { isAdministrator, invalidatePageAccess } = usePageAccess()

  const [values, setValues] = useState<PageMetadataValues>({
    titleEn: page.title.en,
    titleVi: page.title.vi ?? "",
    descriptionEn: page.description?.en ?? "",
    descriptionVi: page.description?.vi ?? "",
    icon: page.icon,
    section: page.section ?? "none",
    order: String(page.order),
  })
  const [errors, setErrors] = useState<PageMetadataFieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)

  const { mutateAsync: updateMutation, mutation } = useCustomMutation<
    Page,
    HttpError,
    PageUpdateRequest
  >({})

  const componentAvailable = hasPageComponent(page.id)
  const manifestAvailable = hasPageManifest(page.id)
  const canPublish = componentAvailable && manifestAvailable
  const publishBlockedReasons = [
    !componentAvailable ? t("pages.edit.publish.componentMissing") : null,
    !manifestAvailable ? t("pages.edit.publish.manifestMissing") : null,
  ].filter((reason): reason is string => reason !== null)

  const unpublishBlockedReason = page.system
    ? t("pages.edit.unpublish.systemPage")
    : page.isHome
      ? t("pages.edit.unpublish.currentHome")
      : null

  const isSaving = mutation.isPending

  const handleMetadataChange = (
    field: PageMetadataFieldName,
    value: string
  ) => {
    setValues((current) => ({ ...current, [field]: value }) as PageMetadataValues)
  }

  const runUpdate = async (
    body: PageUpdateRequest,
    action: UpdateAction,
    successMessage: string
  ) => {
    setFormError(null)
    try {
      await updateMutation({
        url: `${apiUrl}/pages/${page.id}`,
        method: "patch",
        values: body,
      })
      // Ids and enums only (ADR-0028): the slug is the Page id.
      track(action === "publish" ? "page.published" : "page.updated", {
        pageId: page.id,
      })
      invalidatePageAccess()
      notify?.({ type: "success", message: successMessage })
      onClose()
    } catch (error) {
      const code = errorCode(error)
      setFormError(translateUpdateError(t, code))
      notify?.({
        type: "error",
        message: translateUpdateError(t, code),
        description: describeError(error) ?? undefined,
      })
    }
  }

  const saveMetadata = async () => {
    const validation = validatePageMetadata(values, t)
    if (!validation.ok) {
      setErrors(validation.errors)
      return
    }
    setErrors({})
    await runUpdate(validation.metadata, "metadata", t("pages.edit.saved"))
  }

  const publish = () =>
    runUpdate(
      { status: "published" },
      "publish",
      t("pages.edit.publish.success")
    )

  const unpublish = () =>
    runUpdate(
      { status: "draft" },
      "unpublish",
      t("pages.edit.unpublish.success")
    )

  const setAsHome = () =>
    runUpdate({ isHome: true }, "home", t("pages.edit.home.success"))

  const fieldId = `edit-page-${page.id}`
  const isPublished = page.status === "published"

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isSaving) onClose()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("pages.edit.title")}</DialogTitle>
          <DialogDescription>{t("pages.edit.description")}</DialogDescription>
        </DialogHeader>

        <form
          noValidate
          className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto pr-1"
          onSubmit={(event) => {
            event.preventDefault()
            void saveMetadata()
          }}
        >
          {formError ? (
            <p
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-destructive"
            >
              {formError}
            </p>
          ) : null}

          <Field>
            <FieldLabel htmlFor={`${fieldId}-slug`}>
              {t("pages.create.slug")}
            </FieldLabel>
            <Input
              id={`${fieldId}-slug`}
              value={page.id}
              readOnly
              disabled
              aria-describedby={`${fieldId}-slug-hint`}
            />
            <p
              id={`${fieldId}-slug-hint`}
              className="text-sm text-muted-foreground"
            >
              {t("pages.edit.slugImmutable")}
            </p>
          </Field>

          <PageMetadataFields
            fieldId={fieldId}
            values={values}
            errors={errors}
            disabled={isSaving}
            onChange={handleMetadataChange}
          />

          <DialogFooter className="-mx-1 px-1">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={isSaving}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={isSaving}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>

        <section className="flex flex-col gap-2 border-t pt-4">
          <h2 className="text-sm font-medium">{t("pages.edit.status.label")}</h2>
          <p className="text-sm text-muted-foreground">
            {page.status === "draft"
              ? t("pages.status.draft")
              : t("pages.status.published")}
          </p>

          {page.status === "draft" ? (
            <div className="flex flex-col gap-1">
              <Button
                type="button"
                onClick={() => void publish()}
                disabled={isSaving || !canPublish}
              >
                {t("pages.edit.publish.action")}
              </Button>
              {!canPublish ? (
                <p className="text-sm text-muted-foreground">
                  {publishBlockedReasons.join(" ")}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => void unpublish()}
                disabled={isSaving || unpublishBlockedReason !== null}
              >
                {t("pages.edit.unpublish.action")}
              </Button>
              {unpublishBlockedReason !== null ? (
                <p className="text-sm text-muted-foreground">
                  {unpublishBlockedReason}
                </p>
              ) : null}
            </div>
          )}
        </section>

        {isAdministrator ? (
          <section className="flex flex-col gap-2 border-t pt-4">
            <h2 className="text-sm font-medium">
              {t("pages.edit.home.label")}
            </h2>
            {page.isHome ? (
              <p className="text-sm text-muted-foreground">
                {t("pages.edit.home.current")}
              </p>
            ) : isPublished ? (
              <div className="flex flex-col gap-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void setAsHome()}
                  disabled={isSaving}
                >
                  {t("pages.edit.home.setAsHome")}
                </Button>
                <p className="text-sm text-muted-foreground">
                  {t("pages.edit.home.hint")}
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("pages.edit.home.publishFirst")}
              </p>
            )}
          </section>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

import { useTranslation } from "react-i18next"

/**
 * In-shell surface for a Published Page whose component is missing from this
 * build (ADR-0028). The Page definition exists, so the URL is valid and access
 * has already passed, but the operator has not shipped the implementation yet.
 * It is distinct from the No-access page: the caller may view the Page, there is
 * simply nothing to render.
 */
export function PageNotImplemented({ title }: { title: string }) {
  const { t } = useTranslation()

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold">{t("notImplemented.title")}</h1>
      <p className="max-w-md text-muted-foreground">
        {title
          ? t("notImplemented.body", { page: title })
          : t("notImplemented.bodyGeneric")}
      </p>
    </div>
  )
}

import type { useTranslation } from "react-i18next"

type Translate = ReturnType<typeof useTranslation>["t"]

/** The Page action whose failure message is being resolved. */
export type PageErrorScope = "delete" | "update"

const ERROR_KEYS: Record<PageErrorScope, Record<string, string>> = {
  delete: {
    forbidden: "pages.delete.errors.forbidden",
    system_page: "pages.delete.errors.system_page",
    home_page: "pages.delete.errors.home_page",
    not_found: "pages.delete.errors.not_found",
  },
  update: {
    forbidden: "pages.edit.errors.forbidden",
    system_page: "pages.edit.errors.system_page",
    home_page: "pages.edit.errors.home_page",
    page_not_published: "pages.edit.errors.page_not_published",
    not_found: "pages.edit.errors.not_found",
  },
}

const FALLBACK_KEYS: Record<PageErrorScope, string> = {
  delete: "pages.delete.errors.invalid_page",
  update: "pages.edit.errors.invalid_page_update",
}

/**
 * The single translator for Page delete/update failures: maps the API error
 * code to the message for that action, falling back to its generic failure.
 */
export function translatePageError(
  t: Translate,
  scope: PageErrorScope,
  code: string | undefined
): string {
  const key = code ? ERROR_KEYS[scope][code] : undefined
  // The mapping intentionally holds plain strings; the typed `t` overload only
  // accepts literal keys, so resolve the chosen key through that narrower cast.
  const translate = t as unknown as (key: string) => string
  return translate(key ?? FALLBACK_KEYS[scope])
}

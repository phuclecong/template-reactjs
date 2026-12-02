import type { TFunction } from "i18next"
import {
  PAGE_DESCRIPTION_MAX,
  PAGE_ORDER_MAX,
  PAGE_ORDER_MIN,
  PAGE_TITLE_MAX,
  type PageIconName,
  type PageSection,
} from "@workspace/api/page-definition"

/** The metadata a Page definition owns outside access settings and identity. */
export interface PageMetadataValues {
  titleEn: string
  titleVi: string
  descriptionEn: string
  descriptionVi: string
  icon: PageIconName | ""
  section: PageSection | "none"
  order: string
}

export type PageMetadataFieldName = keyof PageMetadataValues

export type PageMetadataFieldErrors = Partial<
  Record<PageMetadataFieldName, string>
>

/** The normalized metadata a create or update request sends to the API. */
export interface NormalizedPageMetadata {
  title: { en: string; vi?: string }
  description: { en?: string; vi?: string } | null
  icon: PageIconName
  section: PageSection | null
  order: number
}

export type PageMetadataValidation =
  | { ok: true; metadata: NormalizedPageMetadata }
  | { ok: false; errors: PageMetadataFieldErrors }

/**
 * Validates the metadata fields against the same limits the API enforces and
 * builds the request fragment. Create and Edit share this so the two surfaces
 * cannot drift; the API still re-validates everything.
 */
export function validatePageMetadata(
  values: PageMetadataValues,
  t: TFunction
): PageMetadataValidation {
  const errors: PageMetadataFieldErrors = {}

  const titleEn = values.titleEn.trim()
  if (titleEn.length === 0) {
    errors.titleEn = t("pages.create.validation.titleRequired")
  } else if (titleEn.length > PAGE_TITLE_MAX) {
    errors.titleEn = t("pages.create.validation.titleTooLong")
  }

  const titleVi = values.titleVi.trim()
  if (titleVi.length > PAGE_TITLE_MAX) {
    errors.titleVi = t("pages.create.validation.titleTooLong")
  }

  const descriptionEn = values.descriptionEn.trim()
  const descriptionVi = values.descriptionVi.trim()
  if (
    descriptionEn.length > PAGE_DESCRIPTION_MAX ||
    descriptionVi.length > PAGE_DESCRIPTION_MAX
  ) {
    errors.descriptionEn = t("pages.create.validation.descriptionTooLong")
  }

  const orderText = values.order.trim()
  const order = Number(orderText)
  if (
    !/^\d+$/.test(orderText) ||
    !Number.isInteger(order) ||
    order < PAGE_ORDER_MIN ||
    order > PAGE_ORDER_MAX
  ) {
    errors.order = t("pages.create.validation.orderInvalid")
  }

  if (values.icon === "") {
    errors.icon = t("pages.create.validation.iconRequired")
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const description =
    descriptionEn === "" && descriptionVi === ""
      ? null
      : {
          ...(descriptionEn === "" ? {} : { en: descriptionEn }),
          ...(descriptionVi === "" ? {} : { vi: descriptionVi }),
        }

  return {
    ok: true,
    metadata: {
      title: { en: titleEn, ...(titleVi === "" ? {} : { vi: titleVi }) },
      description,
      icon: values.icon as PageIconName,
      section: values.section === "none" ? null : values.section,
      order,
    },
  }
}

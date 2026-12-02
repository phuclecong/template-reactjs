import { useTranslation } from "react-i18next"
import {
  PAGE_ICON_NAMES,
  PAGE_ORDER_MAX,
  PAGE_ORDER_MIN,
} from "@workspace/api/page-definition"
import { Button } from "@workspace/ui/components/button"
import {
  Field,
  FieldError,
  FieldLabel,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Textarea } from "@workspace/ui/components/textarea"

import { PAGE_ICONS } from "@/pages/page-icons"
import type {
  PageMetadataFieldErrors,
  PageMetadataFieldName,
  PageMetadataValues,
} from "@/pages/page-admin/components/page-metadata"

/**
 * The shared metadata inputs (localized titles and description, icon, section,
 * order) rendered by both the Create and Edit Page dialogs. The caller owns
 * state and the optional slug field.
 */
export function PageMetadataFields({
  fieldId,
  values,
  errors,
  disabled = false,
  onChange,
}: {
  fieldId: string
  values: PageMetadataValues
  errors: PageMetadataFieldErrors
  disabled?: boolean
  onChange: (field: PageMetadataFieldName, value: string) => void
}) {
  const { t } = useTranslation()

  return (
    <>
      <Field data-invalid={Boolean(errors.titleEn)}>
        <FieldLabel htmlFor={`${fieldId}-title-en`}>
          {t("pages.create.titleEn")}
        </FieldLabel>
        <Input
          id={`${fieldId}-title-en`}
          autoFocus
          value={values.titleEn}
          onChange={(event) => onChange("titleEn", event.target.value)}
          disabled={disabled}
          aria-invalid={Boolean(errors.titleEn)}
        />
        <FieldError errors={[{ message: errors.titleEn }]} />
      </Field>

      <Field data-invalid={Boolean(errors.titleVi)}>
        <FieldLabel htmlFor={`${fieldId}-title-vi`}>
          {t("pages.create.titleVi")}
        </FieldLabel>
        <Input
          id={`${fieldId}-title-vi`}
          value={values.titleVi}
          onChange={(event) => onChange("titleVi", event.target.value)}
          disabled={disabled}
          aria-invalid={Boolean(errors.titleVi)}
        />
        <FieldError errors={[{ message: errors.titleVi }]} />
      </Field>

      <Field data-invalid={Boolean(errors.descriptionEn)}>
        <FieldLabel htmlFor={`${fieldId}-description-en`}>
          {t("pages.create.descriptionEn")}
        </FieldLabel>
        <Textarea
          id={`${fieldId}-description-en`}
          rows={2}
          value={values.descriptionEn}
          onChange={(event) => onChange("descriptionEn", event.target.value)}
          disabled={disabled}
          aria-invalid={Boolean(errors.descriptionEn)}
        />
        <FieldError errors={[{ message: errors.descriptionEn }]} />
      </Field>

      <Field data-invalid={Boolean(errors.descriptionEn)}>
        <FieldLabel htmlFor={`${fieldId}-description-vi`}>
          {t("pages.create.descriptionVi")}
        </FieldLabel>
        <Textarea
          id={`${fieldId}-description-vi`}
          rows={2}
          value={values.descriptionVi}
          onChange={(event) => onChange("descriptionVi", event.target.value)}
          disabled={disabled}
          aria-invalid={Boolean(errors.descriptionEn)}
        />
        <FieldError errors={[{ message: errors.descriptionEn }]} />
      </Field>

      <Field data-invalid={Boolean(errors.icon)}>
        <FieldLabel>{t("pages.create.icon")}</FieldLabel>
        <div
          role="group"
          aria-label={t("pages.create.icon")}
          className="grid grid-cols-7 gap-2"
        >
          {PAGE_ICON_NAMES.map((name) => {
            const Icon = PAGE_ICONS[name]
            const selected = values.icon === name
            return (
              <Button
                key={name}
                type="button"
                variant={selected ? "default" : "outline"}
                size="icon"
                aria-label={name}
                aria-pressed={selected}
                onClick={() => onChange("icon", name)}
                disabled={disabled}
              >
                <Icon />
              </Button>
            )
          })}
        </div>
        <FieldError errors={[{ message: errors.icon }]} />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel htmlFor={`${fieldId}-section`}>
            {t("pages.create.section")}
          </FieldLabel>
          <Select
            value={values.section}
            onValueChange={(value) => {
              if (
                value === "none" ||
                value === "manage" ||
                value === "preferences"
              ) {
                onChange("section", value)
              }
            }}
          >
            <SelectTrigger id={`${fieldId}-section`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">
                {t("pages.create.sectionNone")}
              </SelectItem>
              <SelectItem value="manage">
                {t("pages.create.sectionManage")}
              </SelectItem>
              <SelectItem value="preferences">
                {t("pages.create.sectionPreferences")}
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>

        <Field data-invalid={Boolean(errors.order)}>
          <FieldLabel htmlFor={`${fieldId}-order`}>
            {t("pages.create.order")}
          </FieldLabel>
          <Input
            id={`${fieldId}-order`}
            type="number"
            min={PAGE_ORDER_MIN}
            max={PAGE_ORDER_MAX}
            value={values.order}
            onChange={(event) => onChange("order", event.target.value)}
            disabled={disabled}
            aria-invalid={Boolean(errors.order)}
          />
          <FieldError errors={[{ message: errors.order }]} />
        </Field>
      </div>
    </>
  )
}

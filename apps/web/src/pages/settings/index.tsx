import { useTheme } from "next-themes"
import { useTranslation } from "react-i18next"
import { Button } from "@workspace/ui/components/button"
import { AccessSettingsAction } from "@/components/access-settings-dialog"
import { formatCurrency } from "@/utils/currency"

/** A representative amount used only to demonstrate locale currency formatting. */
const SAMPLE_AMOUNT = 1234567.89

export function SettingsView() {
  const { t, i18n } = useTranslation()
  const { theme, setTheme } = useTheme()

  const locale = i18n.language === "vi" ? "vi" : "en"

  return (
    <div className="flex max-w-lg flex-col gap-8 p-6 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-medium">{t("settings.title")}</h1>
        <AccessSettingsAction pageId="settings" />
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="font-medium">{t("settings.theme.title")}</h2>
        <div className="flex gap-2">
          {(["light", "dark", "system"] as const).map((value) => (
            <Button
              key={value}
              type="button"
              variant={theme === value ? "default" : "outline"}
              onClick={() => setTheme(value)}
            >
              {t(`settings.theme.${value}`)}
            </Button>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-medium">{t("settings.locale.title")}</h2>
        <div className="flex gap-2">
          {(["en", "vi"] as const).map((value) => (
            <Button
              key={value}
              type="button"
              variant={locale === value ? "default" : "outline"}
              onClick={() => void i18n.changeLanguage(value)}
            >
              {t(`settings.locale.${value}`)}
            </Button>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-medium">{t("settings.currency.title")}</h2>
        <p className="text-muted-foreground">
          {t("settings.currency.sampleLabel")}:{" "}
          <span className="font-medium text-foreground">
            {formatCurrency(SAMPLE_AMOUNT, locale)}
          </span>
        </p>
      </section>
    </div>
  )
}

import { useTranslation } from "react-i18next";
import i18n from "@/lib/i18n";
import { useTheme } from "@/hooks/useTheme";
import { useSettingsStore } from "@/stores/settingsStore";
import type { Theme } from "@/stores/themeStore";
import { Field, inputClass } from "./Fields";
import { hintId } from "./fieldIds";

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "system", label: "settings.languageSystem" },
];

export function AppearanceSection() {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  const { theme, setTheme } = useTheme();

  const changeTheme = (next: Theme) => {
    setTheme(next);
    update("theme", next);
  };

  const changeLanguage = (code: string) => {
    update("language", code);
    const resolved = code === "system" ? undefined : code;
    void i18n.changeLanguage(resolved);
  };

  return (
    <section className="border-border bg-card space-y-4 rounded-lg border p-5">
      <h2
        tabIndex={-1}
        className="text-sm font-semibold focus-visible:outline-none"
      >
        {t("settings.appearance")}
      </h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={t("settings.theme")} htmlFor="settings-theme">
          <select
            id="settings-theme"
            value={theme}
            onChange={(event) => changeTheme(event.target.value as Theme)}
            className={inputClass}
          >
            <option value="system">{t("settings.themeSystem")}</option>
            <option value="light">{t("settings.themeLight")}</option>
            <option value="dark">{t("settings.themeDark")}</option>
          </select>
        </Field>
        <Field label={t("settings.language")} htmlFor="settings-language">
          <select
            id="settings-language"
            value={settings.language}
            onChange={(event) => changeLanguage(event.target.value)}
            className={inputClass}
          >
            {LANGUAGES.map((language) => (
              <option key={language.code} value={language.code}>
                {language.code === "system"
                  ? t(language.label)
                  : language.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          id="settings-close-to-tray"
          type="checkbox"
          checked={settings.closeToTray}
          onChange={(event) => update("closeToTray", event.target.checked)}
          aria-describedby={hintId("settings-close-to-tray")}
          className="size-4"
        />
        {t("settings.closeToTray")}
      </label>
      <p
        id={hintId("settings-close-to-tray")}
        className="text-muted-foreground text-xs"
      >
        {t("settings.closeToTrayHint")}
      </p>
    </section>
  );
}

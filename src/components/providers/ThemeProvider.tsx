import type { ReactNode } from "react";
import { useEffect } from "react";
import i18n from "@/lib/i18n";
import { useTheme } from "@/hooks/useTheme";
import { useThemeStore } from "@/stores/themeStore";
import { loadAppSettings } from "@/stores/settingsStore";
import type { Theme } from "@/stores/themeStore";

export function ThemeProvider({ children }: { children: ReactNode }) {
  const setTheme = useThemeStore((state) => state.setTheme);

  // Saved preferences are the source of truth for the theme and the language.
  useEffect(() => {
    let cancelled = false;
    void loadAppSettings().then((settings) => {
      if (cancelled) return;
      if (settings.theme) setTheme(settings.theme as Theme);
      const language = settings.language;
      if (language && language !== "system") {
        void i18n.changeLanguage(language);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [setTheme]);

  useTheme();
  return <>{children}</>;
}

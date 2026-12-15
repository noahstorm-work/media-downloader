import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router-dom";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSettingsStore } from "@/stores/settingsStore";
import { AppearanceSection } from "./AppearanceSection";
import { CookiesSection } from "./CookiesSection";
import { DownloadsSection } from "./DownloadsSection";
import { EngineSection } from "./EngineSection";
import { PlaylistsSection } from "./PlaylistsSection";
import { TroubleshootingSection } from "./TroubleshootingSection";
import { UpdatesSection } from "./UpdatesSection";

export function SettingsPage() {
  const { t } = useTranslation();
  const dirty = useSettingsStore((state) => state.dirty);
  const loaded = useSettingsStore((state) => state.loaded);
  const load = useSettingsStore((state) => state.load);
  const update = useSettingsStore((state) => state.update);
  const save = useSettingsStore((state) => state.save);
  const autoCheckUpdates = useSettingsStore(
    (state) => state.settings.autoCheckUpdates,
  );
  const [searchParams] = useSearchParams();
  const location = useLocation();

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "s"
      ) {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [save]);

  // The update banner links here with #updates.
  useEffect(() => {
    if (!loaded || location.hash !== "#updates") return;
    document.getElementById("updates")?.scrollIntoView({ block: "center" });
  }, [loaded, location.hash]);

  // The Download Doctor links here with ?focus=cookies; wait for the form so
  // there is something to scroll to.
  useEffect(() => {
    if (!loaded || searchParams.get("focus") !== "cookies") return;
    const target = document.getElementById("cookies-settings");
    target?.scrollIntoView({ block: "center" });
    target?.querySelector<HTMLInputElement>("input")?.focus();
  }, [loaded, searchParams]);

  // The store keeps the values shared with the rest of the app; wait until the
  // saved preferences have arrived before rendering the form.
  if (!loaded) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-live="polite"
        className="mx-auto max-w-3xl p-8"
      >
        <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-8 pb-24">
      <header>
        <h1 className="text-2xl font-semibold">{t("settings.title")}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {t("settings.subtitle")}
        </p>
      </header>

      <DownloadsSection />
      <CookiesSection />
      <PlaylistsSection />
      <AppearanceSection />
      <EngineSection />
      <TroubleshootingSection />
      <UpdatesSection
        autoCheck={autoCheckUpdates}
        onAutoCheckChange={(value) => update("autoCheckUpdates", value)}
      />

      {!dirty && (
        <div className="flex justify-end">
          <Button onClick={() => void save()}>
            <Save aria-hidden="true" /> {t("settings.save")}
          </Button>
        </div>
      )}

      {dirty && (
        <div className="border-border bg-background/95 fixed right-0 bottom-0 left-56 z-20 border-t backdrop-blur">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-8 py-3">
            <div>
              <p className="text-sm font-medium">{t("settings.unsaved")}</p>
              <p className="text-muted-foreground text-xs">
                {t("settings.saveHint", { ctrl: t("common.ctrl") })}
              </p>
            </div>
            <Button onClick={() => void save()}>
              <Save aria-hidden="true" /> {t("settings.save")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

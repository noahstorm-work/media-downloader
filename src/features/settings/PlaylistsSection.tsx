import { useTranslation } from "react-i18next";
import { useSettingsStore } from "@/stores/settingsStore";

export function PlaylistsSection() {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);

  return (
    <section className="border-border bg-card space-y-4 rounded-lg border p-5">
      <h2
        tabIndex={-1}
        className="text-sm font-semibold focus-visible:outline-none"
      >
        {t("settings.playlists")}
      </h2>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={settings.playlistIndexPrefix}
          onChange={(event) =>
            update("playlistIndexPrefix", event.target.checked)
          }
          className="size-4"
        />
        {t("settings.indexPrefix")}
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={settings.createM3u8}
          onChange={(event) => update("createM3u8", event.target.checked)}
          className="size-4"
        />
        {t("settings.m3u8")}
      </label>
      <p className="text-muted-foreground text-xs">{t("settings.m3u8Hint")}</p>
    </section>
  );
}

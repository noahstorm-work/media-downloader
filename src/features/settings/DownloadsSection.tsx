import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ExternalLink, FolderOpen } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { openFile } from "@/lib/files";
import {
  DEFAULT_FILENAME_PATTERN,
  DEFAULT_PLAYLIST_FILENAME_PATTERN,
  previewPath,
} from "@/lib/paths";
import { useSettingsStore } from "@/stores/settingsStore";
import { Field, inputClass } from "./Fields";
import { hintId } from "./fieldIds";

const SINGLE_PATTERN_ID = "settings-filename-pattern";
const PLAYLIST_PATTERN_ID = "settings-playlist-filename-pattern";
const BANDWIDTH_ID = "settings-bandwidth";
const PROXY_ID = "settings-proxy";

function PreviewRow({ label, path }: { label: string; path: string }) {
  return (
    <div className="space-y-0.5">
      <span className="text-muted-foreground">{label}</span>
      <code className="block break-all">{path}</code>
    </div>
  );
}

export function DownloadsSection() {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);

  const openFolder = async () => {
    if (!settings.downloadDir) {
      toast.error(t("settings.toasts.chooseFolder"));
      return;
    }
    await openFile(settings.downloadDir);
  };

  const chooseFolder = async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: settings.downloadDir || undefined,
      });
      if (typeof selected === "string") update("downloadDir", selected);
    } catch (error) {
      toast.error(t("settings.toasts.folderFailed"), {
        description: String(error),
      });
    }
  };

  const resetLayout = () => {
    update("filenamePattern", DEFAULT_FILENAME_PATTERN);
    update("playlistFilenamePattern", DEFAULT_PLAYLIST_FILENAME_PATTERN);
    toast.success(t("settings.toasts.layoutReset"));
  };

  return (
    <section className="border-border bg-card space-y-4 rounded-lg border p-5">
      <h2
        tabIndex={-1}
        className="text-sm font-semibold focus-visible:outline-none"
      >
        {t("settings.downloads")}
      </h2>
      <Field
        label={t("settings.downloadFolder")}
        htmlFor="settings-download-dir"
      >
        <div className="flex gap-2">
          <input
            id="settings-download-dir"
            value={settings.downloadDir}
            onChange={(event) => update("downloadDir", event.target.value)}
            placeholder="C:\\Users\\.\\Downloads"
            className={`${inputClass} flex-1`}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => void chooseFolder()}
          >
            <FolderOpen aria-hidden="true" /> {t("settings.browse")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => void openFolder()}
            aria-label={t("settings.openFolder")}
            title={t("settings.openFolder")}
          >
            <ExternalLink aria-hidden="true" />
          </Button>
        </div>
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label={t("settings.singlePattern")}
          hint={t("settings.singlePatternHint")}
          htmlFor={SINGLE_PATTERN_ID}
        >
          <input
            id={SINGLE_PATTERN_ID}
            aria-describedby={hintId(SINGLE_PATTERN_ID)}
            value={settings.filenamePattern}
            onChange={(event) => update("filenamePattern", event.target.value)}
            className={inputClass}
          />
        </Field>
        <Field
          label={t("settings.playlistPattern")}
          hint={t("settings.playlistPatternHint")}
          htmlFor={PLAYLIST_PATTERN_ID}
        >
          <input
            id={PLAYLIST_PATTERN_ID}
            aria-describedby={hintId(PLAYLIST_PATTERN_ID)}
            value={settings.playlistFilenamePattern}
            onChange={(event) =>
              update("playlistFilenamePattern", event.target.value)
            }
            className={inputClass}
          />
        </Field>
      </div>
      <div className="border-border bg-muted/40 space-y-2 rounded-md border p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground font-medium">
            {t("settings.preview")}
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={resetLayout}>
            {t("settings.resetLayout")}
          </Button>
        </div>
        <PreviewRow
          label={t("settings.previewSingle")}
          path={previewPath(
            settings.downloadDir,
            settings.filenamePattern,
            false,
            "mp4",
          )}
        />
        <PreviewRow
          label={t("settings.previewPlaylist")}
          path={previewPath(
            settings.downloadDir,
            settings.playlistFilenamePattern,
            true,
            "mp4",
          )}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={t("settings.concurrency")} htmlFor="settings-concurrency">
          <input
            id="settings-concurrency"
            type="number"
            min={1}
            max={8}
            value={settings.concurrency}
            onChange={(event) =>
              update("concurrency", Number(event.target.value) || 1)
            }
            className={inputClass}
          />
        </Field>
        <Field
          label={t("settings.bandwidth")}
          hint={t("settings.bandwidthHint")}
          htmlFor={BANDWIDTH_ID}
        >
          <input
            id={BANDWIDTH_ID}
            aria-describedby={hintId(BANDWIDTH_ID)}
            value={settings.bandwidthLimit ?? ""}
            onChange={(event) => update("bandwidthLimit", event.target.value)}
            placeholder="4M"
            className={inputClass}
          />
        </Field>
      </div>
      <Field
        label={t("settings.proxy")}
        hint={t("settings.proxyHint")}
        htmlFor={PROXY_ID}
      >
        <input
          id={PROXY_ID}
          aria-describedby={hintId(PROXY_ID)}
          value={settings.proxy ?? ""}
          onChange={(event) => update("proxy", event.target.value)}
          placeholder="socks5://127.0.0.1:1080"
          className={inputClass}
        />
      </Field>
      <div className="space-y-1">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            id="settings-resume-on-launch"
            type="checkbox"
            checked={settings.resumeOnLaunch}
            onChange={(event) => update("resumeOnLaunch", event.target.checked)}
            aria-describedby={hintId("settings-resume-on-launch")}
            className="size-4"
          />
          {t("settings.resumeOnLaunch")}
        </label>
        <p
          id={hintId("settings-resume-on-launch")}
          className="text-muted-foreground text-xs"
        >
          {t("settings.resumeOnLaunchHint")}
        </p>
      </div>
    </section>
  );
}

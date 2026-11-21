import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/tauri";
import {
  DEFAULT_FORMAT,
  type AppSettings,
  type EngineStatus,
} from "@/lib/types";

const FALLBACK: AppSettings = {
  downloadDir: "",
  filenamePattern: "{uploader}/{title}",
  playlistFilenamePattern: "{uploader}/{playlist}/{index} - {title}",
  playlistIndexPrefix: true,
  playlistPrefixTemplate: "{index} - {title}",
  concurrency: 3,
  bandwidthLimit: "",
  proxy: "",
  defaultFormat: DEFAULT_FORMAT,
  createM3u8: true,
  theme: "system",
  language: "en",
};

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

const inputClass =
  "h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-ring";

export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings>(FALLBACK);
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api
      .getSettings()
      .then(setSettings)
      .catch(() => toast.error("Could not load settings."));
    void api
      .engineStatus()
      .then(setEngine)
      .catch(() => toast.error("Could not read engine status."));
  }, []);

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) =>
    setSettings((current) => ({ ...current, [key]: value }));

  const save = async () => {
    setSaving(true);
    try {
      await api.saveSettings(settings);
      toast.success("Settings saved.");
    } catch (error) {
      toast.error("Could not save settings.", { description: String(error) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-8">
      <header>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Download location, file naming and engine preferences.
        </p>
      </header>

      <section className="border-border bg-card space-y-4 rounded-lg border p-5">
        <h2 className="text-sm font-semibold">Downloads</h2>
        <Field label="Download folder">
          <input
            value={settings.downloadDir}
            onChange={(event) => update("downloadDir", event.target.value)}
            placeholder="C:\\Users\\...\\Downloads"
            className={inputClass}
          />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Single video pattern">
            <input
              value={settings.filenamePattern}
              onChange={(event) =>
                update("filenamePattern", event.target.value)
              }
              className={inputClass}
            />
          </Field>
          <Field label="Playlist pattern">
            <input
              value={settings.playlistFilenamePattern}
              onChange={(event) =>
                update("playlistFilenamePattern", event.target.value)
              }
              className={inputClass}
            />
          </Field>
        </div>
        <p className="text-muted-foreground text-xs">
          Tokens: {"{title}"}, {"{uploader}"}, {"{playlist}"}, {"{index}"}
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Concurrent downloads">
            <input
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
          <Field label="Proxy (optional)">
            <input
              value={settings.proxy ?? ""}
              onChange={(event) => update("proxy", event.target.value)}
              placeholder="socks5://127.0.0.1:1080"
              className={inputClass}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.playlistIndexPrefix}
            onChange={(event) =>
              update("playlistIndexPrefix", event.target.checked)
            }
            className="size-4"
          />
          Prefix playlist files with their order (01, 02, ...)
        </label>
      </section>

      <section className="border-border bg-card space-y-4 rounded-lg border p-5">
        <h2 className="text-sm font-semibold">Engine</h2>
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
          <EngineRow
            label="yt-dlp"
            path={engine?.ytDlp}
            version={engine?.ytDlpVersion}
          />
          <EngineRow
            label="ffmpeg"
            path={engine?.ffmpeg}
            version={engine?.ffmpegVersion}
          />
          <EngineRow
            label="Deno"
            path={engine?.deno}
            version={engine?.denoVersion}
          />
        </dl>
        <p className="text-muted-foreground text-xs">
          The engine binaries are located automatically. If yt-dlp is missing,
          the app will look on your PATH or you can place it in the app's bin
          folder.
        </p>
      </section>

      <div className="flex justify-end">
        <Button onClick={() => void save()} disabled={saving}>
          <Save /> {saving ? "Saving..." : "Save settings"}
        </Button>
      </div>
    </div>
  );
}

function EngineRow({
  label,
  path,
  version,
}: {
  label: string;
  path?: string;
  version?: string;
}) {
  const found = Boolean(path);
  return (
    <div className="border-border rounded-md border p-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-1 text-sm font-medium">
        {found ? (version ?? "Found") : "Not found"}
      </dd>
      <dd className="text-muted-foreground truncate text-xs">{path ?? "-"}</dd>
    </div>
  );
}

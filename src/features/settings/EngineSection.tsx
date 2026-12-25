import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowUpCircle, Download, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, onEngineInstallProgress } from "@/lib/tauri";
import type { EngineInstallProgress, EngineStatus } from "@/lib/types";

function EngineRow({
  label,
  path,
  version,
  fallback,
  pending,
}: {
  label: string;
  path?: string;
  version?: string;
  fallback: string;
  pending?: boolean;
}) {
  const { t } = useTranslation();
  const found = Boolean(path);
  return (
    <div className="border-border rounded-md border p-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-1 text-sm font-medium" aria-busy={pending || undefined}>
        {pending
          ? t("common.loading")
          : found
            ? (version ?? fallback)
            : t("settings.notFound")}
      </dd>
      <dd className="text-muted-foreground truncate text-xs">
        {pending ? "-" : (path ?? "-")}
      </dd>
    </div>
  );
}

export function EngineSection() {
  const { t } = useTranslation();
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateOutput, setUpdateOutput] = useState("");
  const [installingFfmpeg, setInstallingFfmpeg] = useState(false);
  const [installProgress, setInstallProgress] =
    useState<EngineInstallProgress | null>(null);

  const loadEngine = async () => {
    setRefreshing(true);
    try {
      setEngine(await api.engineStatus());
    } catch {
      toast.error(t("settings.toasts.engineFailed"));
    } finally {
      setRefreshing(false);
    }
  };

  const updateEngine = async () => {
    setUpdating(true);
    try {
      const result = await api.updateYtDlp();
      setUpdateOutput(result.message);
      if (result.version) {
        setEngine((current) =>
          current ? { ...current, ytDlpVersion: result.version } : current,
        );
      }
      toast.success(t("settings.toasts.engineUpdated"), {
        description: result.version ? `yt-dlp ${result.version}` : undefined,
      });
    } catch (error) {
      const message = String(error);
      setUpdateOutput(message);
      toast.error(t("settings.toasts.engineUpdateFailed"), {
        description: message,
      });
    } finally {
      setUpdating(false);
    }
  };

  const installFfmpeg = async () => {
    setInstallingFfmpeg(true);
    setInstallProgress(null);
    try {
      const status = await api.installFfmpeg(Boolean(engine?.ffmpeg));
      setEngine(status);
      toast.success(t("settings.toasts.ffmpegInstalled"), {
        description: status.ffmpegVersion,
      });
    } catch (error) {
      toast.error(t("settings.toasts.ffmpegInstallFailed"), {
        description: String(error),
      });
    } finally {
      setInstallingFfmpeg(false);
      setInstallProgress(null);
    }
  };

  useEffect(() => {
    void api
      .engineStatus()
      .then(setEngine)
      .catch(() => toast.error(t("settings.toasts.engineFailed")));
  }, [t]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void onEngineInstallProgress(setInstallProgress).then((stop) => {
      unlisten = stop;
    });
    return () => unlisten?.();
  }, []);

  return (
    <section className="border-border bg-card space-y-4 rounded-lg border p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          tabIndex={-1}
          className="text-sm font-semibold focus-visible:outline-none"
        >
          {t("settings.engine")}
        </h2>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadEngine()}
            disabled={refreshing || updating}
          >
            <RefreshCw
              className={refreshing ? "animate-spin" : undefined}
              aria-hidden="true"
            />
            {t("common.refresh")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void updateEngine()}
            disabled={updating || refreshing || installingFfmpeg}
          >
            <ArrowUpCircle
              className={updating ? "animate-pulse" : undefined}
              aria-hidden="true"
            />
            {updating
              ? t("settings.updatingEngine")
              : t("settings.updateEngine")}
          </Button>
          <Button
            type="button"
            variant={engine?.ffmpeg ? "outline" : "default"}
            size="sm"
            onClick={() => void installFfmpeg()}
            disabled={installingFfmpeg || updating || refreshing}
          >
            <Download
              className={installingFfmpeg ? "animate-bounce" : undefined}
              aria-hidden="true"
            />
            {installingFfmpeg
              ? t("settings.installingFfmpeg")
              : engine?.ffmpeg
                ? t("settings.updateFfmpeg")
                : t("settings.installFfmpeg")}
          </Button>
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
        <EngineRow
          label="yt-dlp"
          path={engine?.ytDlp}
          version={engine?.ytDlpVersion}
          fallback={t("settings.found")}
          pending={!engine}
        />
        <EngineRow
          label="ffmpeg"
          path={engine?.ffmpeg}
          version={engine?.ffmpegVersion}
          fallback={t("settings.found")}
          pending={!engine}
        />
        <EngineRow
          label={`${t("settings.jsRuntime")}${
            engine?.jsRuntimeName ? ` (${engine.jsRuntimeName})` : ""
          }`}
          path={engine?.jsRuntime}
          version={engine?.jsRuntimeVersion}
          fallback={t("settings.found")}
          pending={!engine}
        />
      </dl>
      {installingFfmpeg && installProgress && (
        <p className="text-muted-foreground text-xs">
          {t("settings.ffmpegDownloading", {
            engine: installProgress.engine,
            percent: installProgress.total
              ? Math.round(
                  (installProgress.downloaded / installProgress.total) * 100,
                )
              : 0,
          })}
        </p>
      )}
      {updateOutput && (
        <pre className="border-border bg-muted/40 text-muted-foreground max-h-40 overflow-auto rounded-md border p-3 text-xs whitespace-pre-wrap">
          {updateOutput}
        </pre>
      )}
      <p className="text-muted-foreground text-xs">
        {t("settings.engineHint")}
      </p>
      <p className="text-muted-foreground text-xs">
        {t("settings.ffmpegHint")}
      </p>
      <p className="text-muted-foreground text-xs">
        {t("settings.engineUpdateHint")}
      </p>
    </section>
  );
}

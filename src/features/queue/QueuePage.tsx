import { memo } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import {
  FileVideo,
  FolderOpen,
  Music,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { DownloadDoctor } from "@/components/download/DownloadDoctor";
import { cn } from "@/lib/utils";
import { formatBytes, formatEta, formatSpeed } from "@/lib/format";
import { openFile, revealFile } from "@/lib/files";
import { useDownloadStore } from "@/stores/downloadStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { DownloadItem } from "@/lib/types";

interface QueueState {
  items: DownloadItem[];
}

const isActive = (item: DownloadItem) =>
  item.status === "queued" ||
  item.status === "downloading" ||
  item.status === "paused";

// The page only subscribes to ids, so progress events (which change an item
// object) never re-render the whole list. Each row subscribes to its own item.
const selectActiveIds = (state: QueueState) =>
  state.items.filter(isActive).map((item) => item.id);
const selectFinishedIds = (state: QueueState) =>
  state.items.filter((item) => !isActive(item)).map((item) => item.id);
const selectFailedIds = (state: QueueState) =>
  state.items.filter((item) => item.status === "failed").map((item) => item.id);

export function QueuePage() {
  const { t } = useTranslation();
  const activeIds = useDownloadStore(useShallow(selectActiveIds));
  const finishedIds = useDownloadStore(useShallow(selectFinishedIds));
  const failedIds = useDownloadStore(useShallow(selectFailedIds));
  const clearFinished = useDownloadStore((state) => state.clearFinished);
  const resume = useDownloadStore((state) => state.resume);
  const downloadDir = useSettingsStore((state) => state.settings.downloadDir);

  const clearHistory = async () => {
    const ok = await confirm(t("queue.clearConfirm"), {
      title: t("queue.clearHistory"),
      kind: "warning",
    });
    if (ok) await clearFinished();
  };

  const retryFailed = async () => {
    await Promise.all(failedIds.map((id) => resume(id)));
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("queue.title")}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {t("queue.summary", {
              active: activeIds.length,
              finished: finishedIds.length,
            })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {failedIds.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void retryFailed()}
            >
              <RotateCcw />{" "}
              {t("queue.retryFailed", { count: failedIds.length })}
            </Button>
          )}
          {downloadDir && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void openFile(downloadDir)}
            >
              <FolderOpen /> {t("queue.openFolder")}
            </Button>
          )}
          {finishedIds.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void clearHistory()}
            >
              <Trash2 /> {t("queue.clearHistory")}
            </Button>
          )}
        </div>
      </header>

      {activeIds.length === 0 && finishedIds.length === 0 && (
        <p className="border-border text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm">
          {t("queue.empty")}
        </p>
      )}

      <section className="space-y-3">
        {activeIds.map((id) => (
          <QueueRow key={id} id={id} />
        ))}
      </section>

      {finishedIds.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-muted-foreground text-sm font-medium">
            {t("queue.history")}
          </h2>
          {finishedIds.map((id) => (
            <QueueRow key={id} id={id} />
          ))}
        </section>
      )}
    </div>
  );
}

const QueueRow = memo(function QueueRow({ id }: { id: string }) {
  const { t } = useTranslation();
  const item = useDownloadStore((state) =>
    state.items.find((entry) => entry.id === id),
  );
  const pause = useDownloadStore((state) => state.pause);
  const resume = useDownloadStore((state) => state.resume);
  const cancel = useDownloadStore((state) => state.cancel);
  const remove = useDownloadStore((state) => state.remove);

  if (!item) return null;

  const isAudio = item.format.kind === "audio";
  const Icon = isAudio ? Music : FileVideo;
  const progress = Math.max(0, Math.min(100, item.progress));

  return (
    <div className="border-border bg-card rounded-lg border p-4">
      <div className="flex items-start gap-3">
        {item.thumbnail ? (
          <img
            src={item.thumbnail}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-14 w-24 rounded object-cover"
          />
        ) : (
          <div className="bg-muted flex h-14 w-24 items-center justify-center rounded">
            <Icon className="text-muted-foreground size-5" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="truncate text-sm font-medium">
              {item.title ?? item.url}
            </h3>
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                item.status === "completed" && "bg-green-500/15 text-green-600",
                item.status === "failed" && "bg-red-500/15 text-red-600",
                item.status === "downloading" && "bg-blue-500/15 text-blue-600",
                (item.status === "queued" || item.status === "paused") &&
                  "bg-muted text-muted-foreground",
                item.status === "cancelled" && "bg-muted text-muted-foreground",
              )}
            >
              {t(`status.${item.status}` as const)}
            </span>
          </div>
          <p className="text-muted-foreground mt-0.5 truncate text-xs">
            {item.uploader ?? t("common.unknown")} ·{" "}
            {isAudio ? t("common.audio") : t("common.video")}
            {item.playlistTitle ? ` · ${item.playlistTitle}` : ""}
            {item.totalSize ? ` · ${formatBytes(item.totalSize)}` : ""}
          </p>

          <div
            className="bg-muted mt-2 h-1.5 overflow-hidden rounded-full"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress)}
            aria-label={item.title ?? item.url}
          >
            <div
              className={cn(
                "h-full rounded-full transition-all",
                item.status === "failed" ? "bg-red-500" : "bg-primary",
              )}
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="text-muted-foreground mt-1 flex items-center justify-between text-xs">
            <span>
              {item.status === "downloading"
                ? `${progress.toFixed(1)}% · ${formatSpeed(item.speed)} · ETA ${formatEta(item.eta)}`
                : `${progress.toFixed(0)}%`}
            </span>
            <span>{formatBytes(item.downloadedSize)}</span>
          </div>

          {item.error && (
            <div className="mt-2 space-y-1">
              <p className="line-clamp-2 text-xs text-red-600">{item.error}</p>
              <DownloadDoctor rawLog={item.rawLog} itemId={item.id} />
              <details className="text-muted-foreground text-xs">
                <summary className="cursor-pointer">
                  {t("queue.rawLog")}
                </summary>
                <pre className="bg-muted mt-1 max-h-40 overflow-auto rounded p-2 whitespace-pre-wrap">
                  {item.rawLog || t("queue.noOutput")}
                </pre>
              </details>
            </div>
          )}
        </div>

        <div className="flex shrink-0 gap-1">
          {item.status === "downloading" && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void pause(item.id)}
              aria-label={t("queue.pause")}
            >
              <Pause />
            </Button>
          )}
          {(item.status === "paused" || item.status === "failed") && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void resume(item.id)}
              aria-label={t("queue.resume")}
            >
              <Play />
            </Button>
          )}
          {item.status === "queued" || item.status === "downloading" ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void cancel(item.id)}
              aria-label={t("queue.cancel")}
            >
              <X />
            </Button>
          ) : null}
          {item.status === "completed" && item.outputPath && (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("queue.openFile")}
                onClick={() => void openFile(item.outputPath!)}
              >
                <FileVideo />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("queue.revealInFolder")}
                onClick={() => void revealFile(item.outputPath!)}
              >
                <FolderOpen />
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void remove(item.id)}
            aria-label={t("common.remove")}
          >
            <Trash2 />
          </Button>
        </div>
      </div>
    </div>
  );
});

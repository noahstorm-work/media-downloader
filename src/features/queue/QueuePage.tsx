import { useTranslation } from "react-i18next";
import {
  FileVideo,
  FolderOpen,
  Music,
  Pause,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { confirm } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { DownloadDoctor } from "@/components/download/DownloadDoctor";
import { cn } from "@/lib/utils";
import { formatBytes, formatEta, formatSpeed } from "@/lib/format";
import { useDownloadStore } from "@/stores/downloadStore";
import type { DownloadItem } from "@/lib/types";

export function QueuePage() {
  const { t } = useTranslation();
  const items = useDownloadStore((state) => state.items);
  const pause = useDownloadStore((state) => state.pause);
  const resume = useDownloadStore((state) => state.resume);
  const cancel = useDownloadStore((state) => state.cancel);
  const remove = useDownloadStore((state) => state.remove);
  const clearFinished = useDownloadStore((state) => state.clearFinished);

  const clearHistory = async () => {
    const ok = await confirm(t("queue.clearConfirm"), {
      title: t("queue.clearHistory"),
      kind: "warning",
    });
    if (ok) await clearFinished();
  };

  const active = items.filter(
    (item) =>
      item.status === "queued" ||
      item.status === "downloading" ||
      item.status === "paused",
  );
  const finished = items.filter(
    (item) =>
      item.status === "completed" ||
      item.status === "failed" ||
      item.status === "cancelled",
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-8">
      <header className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t("queue.title")}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {t("queue.summary", {
              active: active.length,
              finished: finished.length,
            })}
          </p>
        </div>
        {finished.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void clearHistory()}
          >
            <Trash2 /> {t("queue.clearHistory")}
          </Button>
        )}
      </header>

      {items.length === 0 && (
        <p className="border-border text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm">
          {t("queue.empty")}
        </p>
      )}

      <section className="space-y-3">
        {active.map((item) => (
          <QueueRow
            key={item.id}
            item={item}
            onPause={() => void pause(item.id)}
            onResume={() => void resume(item.id)}
            onCancel={() => void cancel(item.id)}
            onRemove={() => void remove(item.id)}
          />
        ))}
      </section>

      {finished.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-muted-foreground text-sm font-medium">
            {t("queue.history")}
          </h2>
          {finished.map((item) => (
            <QueueRow
              key={item.id}
              item={item}
              onPause={() => void pause(item.id)}
              onResume={() => void resume(item.id)}
              onCancel={() => void cancel(item.id)}
              onRemove={() => void remove(item.id)}
            />
          ))}
        </section>
      )}
    </div>
  );
}

function QueueRow({
  item,
  onPause,
  onResume,
  onCancel,
  onRemove,
}: {
  item: DownloadItem;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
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

          <div className="bg-muted mt-2 h-1.5 overflow-hidden rounded-full">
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
              onClick={onPause}
              aria-label={t("queue.pause")}
            >
              <Pause />
            </Button>
          )}
          {(item.status === "paused" || item.status === "failed") && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onResume}
              aria-label={t("queue.resume")}
            >
              <Play />
            </Button>
          )}
          {item.status === "queued" || item.status === "downloading" ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={onCancel}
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
                onClick={() => void openPath(item.outputPath!)}
              >
                <FileVideo />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("queue.revealInFolder")}
                onClick={() => void revealItemInDir(item.outputPath!)}
              >
                <FolderOpen />
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={onRemove}
            aria-label={t("common.remove")}
          >
            <Trash2 />
          </Button>
        </div>
      </div>
    </div>
  );
}

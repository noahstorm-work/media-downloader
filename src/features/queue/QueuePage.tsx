import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useShallow } from "zustand/react/shallow";
import {
  Download,
  FileVideo,
  FolderOpen,
  Music,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DownloadDoctor } from "@/components/download/DownloadDoctor";
import { cn } from "@/lib/utils";
import { formatBytes, formatEta, formatSpeed } from "@/lib/format";
import { openFile, revealFile } from "@/lib/files";
import { useDownloadStore } from "@/stores/downloadStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { orderActive, orderFinished } from "./order";
import type { DownloadItem } from "@/lib/types";

interface QueueState {
  items: DownloadItem[];
}

// The page only subscribes to ids, so progress events (which change an item
// object) never re-render the whole list. Each row subscribes to its own item.
const selectActiveIds = (state: QueueState) =>
  orderActive(state.items).map((item) => item.id);
const selectFinishedIds = (state: QueueState) =>
  orderFinished(state.items).map((item) => item.id);
const selectFailedIds = (state: QueueState) =>
  state.items.filter((item) => item.status === "failed").map((item) => item.id);
const selectPausedIds = (state: QueueState) =>
  state.items.filter((item) => item.status === "paused").map((item) => item.id);
const selectStoppedIds = (state: QueueState) =>
  state.items
    .filter((item) => item.status === "cancelled")
    .map((item) => item.id);
// Rows the bulk actions can do something with: everything but completed.
const selectActionableIds = (state: QueueState) =>
  state.items
    .filter((item) => item.status !== "completed")
    .map((item) => item.id);

/** One row of the virtualized queue: a download card or the history heading. */
type QueueListRow =
  | { kind: "item"; key: string; id: string; selectable: boolean }
  | { kind: "history"; key: string; label: string };

/** The element that actually scrolls the page (see AppShell). */
function getScrollElement() {
  return document.getElementById("main-scroll");
}

export function QueuePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const activeIds = useDownloadStore(useShallow(selectActiveIds));
  const finishedIds = useDownloadStore(useShallow(selectFinishedIds));
  const failedIds = useDownloadStore(useShallow(selectFailedIds));
  const pausedIds = useDownloadStore(useShallow(selectPausedIds));
  const stoppedIds = useDownloadStore(useShallow(selectStoppedIds));
  const actionableIds = useDownloadStore(useShallow(selectActionableIds));
  const clearFinished = useDownloadStore((state) => state.clearFinished);
  const pauseMany = useDownloadStore((state) => state.pauseMany);
  const resumeMany = useDownloadStore((state) => state.resumeMany);
  const cancelMany = useDownloadStore((state) => state.cancelMany);
  const downloadDir = useSettingsStore((state) => state.settings.downloadDir);

  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const selectAllRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  // Rows can vanish (cleared, removed) while selected, so ignore stale ids.
  const selectedIds = useMemo(
    () => actionableIds.filter((id) => selected.has(id)),
    [actionableIds, selected],
  );

  const pausedSet = useMemo(() => new Set(pausedIds), [pausedIds]);
  const pausableAll = useMemo(
    () => activeIds.filter((id) => !pausedSet.has(id)),
    [activeIds, pausedSet],
  );
  const resumableAll = useMemo(
    () => [...pausedIds, ...stoppedIds],
    [pausedIds, stoppedIds],
  );

  const pausableSet = useMemo(() => new Set(pausableAll), [pausableAll]);
  const resumableSet = useMemo(() => new Set(resumableAll), [resumableAll]);
  const stoppableSet = useMemo(() => new Set(activeIds), [activeIds]);

  // With a selection the buttons act on it; otherwise they act on everything.
  const usingSelection = selectedIds.length > 0;
  const pausable = usingSelection
    ? selectedIds.filter((id) => pausableSet.has(id))
    : pausableAll;
  const resumable = usingSelection
    ? selectedIds.filter((id) => resumableSet.has(id))
    : resumableAll;
  const stoppable = usingSelection
    ? selectedIds.filter((id) => stoppableSet.has(id))
    : activeIds;

  const allSelected =
    actionableIds.length > 0 && selectedIds.length === actionableIds.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedIds.length > 0 && !allSelected;
    }
  }, [selectedIds.length, allSelected]);

  // A long history otherwise mounts a card per finished file, and every
  // progress flush (10 Hz) has to walk all of them. Virtualizing keeps the
  // mounted row count constant no matter how many files were downloaded.
  const rows = useMemo(() => {
    const next: QueueListRow[] = activeIds.map((id) => ({
      kind: "item",
      key: `active:${id}`,
      id,
      selectable: true,
    }));
    if (finishedIds.length > 0) {
      next.push({ kind: "history", key: "history", label: t("queue.history") });
      const selectable = new Set([...failedIds, ...stoppedIds]);
      for (const id of finishedIds) {
        next.push({
          kind: "item",
          key: `finished:${id}`,
          id,
          selectable: selectable.has(id),
        });
      }
    }
    return next;
  }, [activeIds, failedIds, finishedIds, stoppedIds, t]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual is safe here.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement,
    estimateSize: (index) => (rows[index]?.kind === "history" ? 40 : 128),
    overscan: 4,
    scrollMargin,
  });

  // Rows change height when a download starts or finishes; cached sizes above
  // a changed row would otherwise leave a gap.
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [rows.length, virtualizer]);

  // The window scrolls <main>, not the queue itself, so tell the virtualizer
  // where the list starts inside that scroll container.
  useLayoutEffect(() => {
    const scroller = getScrollElement();
    const list = listRef.current;
    if (!scroller || !list) return;
    const measure = () => {
      setScrollMargin(
        list.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop,
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [rows.length]);

  const toggle = useCallback((id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    setSelected((current) =>
      actionableIds.every((id) => current.has(id))
        ? new Set()
        : new Set(actionableIds),
    );
  }, [actionableIds]);

  const runBulk = async (
    action: "pause" | "resume" | "stop",
    ids: string[],
  ) => {
    if (ids.length === 0) return;
    try {
      if (action === "pause") await pauseMany(ids);
      else if (action === "resume") await resumeMany(ids);
      else await cancelMany(ids);
    } catch (error) {
      toast.error(t("queue.bulkFailed"), { description: String(error) });
    }
  };

  const stopMany = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      const ok = await confirm(t("queue.stopConfirm", { count: ids.length }), {
        title: t("queue.stop"),
        kind: "warning",
      });
      if (!ok) return;
    } catch (error) {
      toast.error(t("queue.bulkFailed"), { description: String(error) });
      return;
    }
    await runBulk("stop", ids);
    setSelected(new Set());
  };

  const clearHistory = async () => {
    try {
      const ok = await confirm(t("queue.clearConfirm"), {
        title: t("queue.clearHistory"),
        kind: "warning",
      });
      if (ok) await clearFinished();
    } catch (error) {
      toast.error(t("queue.clearFailed"), { description: String(error) });
    }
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
              onClick={() => void runBulk("resume", failedIds)}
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

      {actionableIds.length > 0 && (
        <div
          role="group"
          aria-label={t("queue.bulkActions")}
          className="border-border bg-card flex flex-wrap items-center gap-3 rounded-lg border px-4 py-2.5"
        >
          <label className="flex items-center gap-2 text-sm">
            <input
              ref={selectAllRef}
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              aria-label={t("queue.selectAll")}
              className="size-4"
            />
            {t("queue.selectAll")}
          </label>
          {usingSelection && (
            <span className="text-muted-foreground text-xs">
              {t("queue.selected", { count: selectedIds.length })}
            </span>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={pausable.length === 0}
              onClick={() => void runBulk("pause", pausable)}
            >
              <Pause />
              {usingSelection ? t("queue.pause") : t("queue.pauseAll")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={resumable.length === 0}
              onClick={() => void runBulk("resume", resumable)}
            >
              <Play />
              {usingSelection ? t("queue.resume") : t("queue.resumeAll")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={stoppable.length === 0}
              onClick={() => void stopMany(stoppable)}
            >
              <Square />
              {usingSelection ? t("queue.stop") : t("queue.stopAll")}
            </Button>
          </div>
        </div>
      )}

      {activeIds.length === 0 && finishedIds.length === 0 && (
        <div className="border-border bg-card/50 flex flex-col items-center rounded-xl border border-dashed p-10 text-center">
          <div className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full">
            <Download className="size-5" aria-hidden="true" />
          </div>
          <p className="text-foreground mt-3 text-sm font-medium">
            {t("queue.emptyTitle")}
          </p>
          <p className="text-muted-foreground mt-1 max-w-sm text-sm">
            {t("queue.empty")}
          </p>
          <Button className="mt-4" onClick={() => navigate("/")}>
            <Download /> {t("queue.emptyAction")}
          </Button>
        </div>
      )}

      {rows.length > 0 && (
        <div
          ref={listRef}
          className="relative"
          style={{
            height: Math.max(virtualizer.getTotalSize() - scrollMargin, 0),
          }}
        >
          {virtualizer.getVirtualItems().map((row) => {
            const entry = rows[row.index];
            if (!entry) return null;
            return (
              <div
                key={entry.key}
                data-index={row.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full pb-3"
                style={{
                  transform: `translateY(${row.start - scrollMargin}px)`,
                }}
              >
                {entry.kind === "history" ? (
                  <h2 className="text-muted-foreground px-1 pt-1 text-sm font-medium">
                    {entry.label}
                  </h2>
                ) : (
                  <QueueRow
                    id={entry.id}
                    checked={selected.has(entry.id)}
                    onToggle={entry.selectable ? toggle : undefined}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const QueueRow = memo(function QueueRow({
  id,
  checked,
  onToggle,
}: {
  id: string;
  checked?: boolean;
  onToggle?: (id: string) => void;
}) {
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
  const canStop =
    item.status === "queued" ||
    item.status === "downloading" ||
    item.status === "paused";

  return (
    <div
      data-testid="queue-row"
      className="border-border bg-card rounded-lg border p-4"
    >
      <div className="flex items-start gap-3">
        {onToggle && (
          <input
            type="checkbox"
            checked={checked ?? false}
            onChange={() => onToggle(item.id)}
            aria-label={t("queue.selectRow", {
              title: item.title ?? item.url,
            })}
            className="mt-1 size-4 shrink-0"
          />
        )}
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
            <Icon className="text-muted-foreground size-5" aria-hidden="true" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="truncate text-sm font-medium">
              {item.title ?? item.url}
            </h3>
            <span className="flex shrink-0 items-center gap-1">
              {item.interrupted && (
                <span
                  className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400"
                  title={t("queue.interruptedHint")}
                >
                  {t("queue.interrupted")}
                </span>
              )}
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                  item.status === "completed" &&
                    "bg-green-500/15 text-green-700 dark:text-green-400",
                  item.status === "failed" &&
                    "bg-red-500/15 text-red-700 dark:text-red-400",
                  item.status === "downloading" &&
                    "bg-blue-500/15 text-blue-700 dark:text-blue-400",
                  (item.status === "queued" || item.status === "paused") &&
                    "bg-muted text-muted-foreground",
                  item.status === "cancelled" &&
                    "bg-muted text-muted-foreground",
                )}
              >
                {t(`status.${item.status}` as const)}
              </span>
            </span>
          </div>
          <p className="text-muted-foreground mt-0.5 truncate text-xs">
            {item.uploader ?? t("common.unknown")} ·{" "}
            {isAudio ? t("common.audio") : t("common.video")}
            {item.playlistTitle ? ` · ${item.playlistTitle}` : ""}
            {item.totalSize ? ` · ${formatBytes(item.totalSize)}` : ""}
          </p>

          {item.status !== "completed" && (
            <div
              className="bg-muted mt-2 h-1.5 overflow-hidden rounded-full"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress)}
              aria-valuetext={`${Math.round(progress)}%`}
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
          )}

          <div className="text-muted-foreground mt-1 flex items-center justify-between text-xs">
            <span>
              {item.status === "completed"
                ? t("queue.downloaded")
                : item.status === "downloading"
                  ? `${progress.toFixed(1)}% · ${formatSpeed(item.speed)} · ${t("queue.eta")} ${formatEta(item.eta)}`
                  : `${progress.toFixed(0)}%`}
            </span>
            <span>{formatBytes(item.downloadedSize)}</span>
          </div>

          {item.error && (
            <div className="mt-2 space-y-1">
              <p className="line-clamp-2 text-xs text-red-700 dark:text-red-400">
                {item.error}
              </p>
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
              title={t("queue.pause")}
            >
              <Pause />
            </Button>
          )}
          {(item.status === "paused" ||
            item.status === "failed" ||
            item.status === "cancelled") && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void resume(item.id)}
              aria-label={t("queue.resume")}
              title={t("queue.resume")}
            >
              <Play />
            </Button>
          )}
          {canStop && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void cancel(item.id)}
              aria-label={t("queue.cancel")}
              title={t("queue.cancel")}
            >
              <X />
            </Button>
          )}
          {item.status === "completed" && item.outputPath && (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("queue.openFile")}
                title={t("queue.openFile")}
                onClick={() => void openFile(item.outputPath!)}
              >
                <FileVideo />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("queue.revealInFolder")}
                title={t("queue.revealInFolder")}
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
            title={t("common.remove")}
            className="hover:text-destructive"
          >
            <Trash2 />
          </Button>
        </div>
      </div>
    </div>
  );
});

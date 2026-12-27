import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useShallow } from "zustand/react/shallow";
import {
  ArrowDown,
  ArrowUp,
  ClipboardCopy,
  Download,
  FileVideo,
  FolderOpen,
  GripVertical,
  Link,
  MoreHorizontal,
  Music,
  Pause,
  Play,
  RotateCcw,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AnchoredMenu,
  ContextMenu,
  MenuItem,
} from "@/components/ui/context-menu";
import { contextMenuAnchor, isContextMenuKey } from "@/lib/contextMenu";
import { DownloadDoctor } from "@/components/download/DownloadDoctor";
import { cn } from "@/lib/utils";
import { copyText } from "@/lib/clipboard";
import { buildFailureReport } from "@/lib/failureReport";
import { classifyFailure, type FailureKind } from "@/lib/failures";
import { formatBytes, formatEta, formatSpeed } from "@/lib/format";
import { runCompletion } from "@/lib/taskbar";
import { openFile, revealFile } from "@/lib/files";
import { useDownloadStore } from "@/stores/downloadStore";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  moveQueuedItem,
  moveQueuedItemTo,
  orderActive,
  orderFinished,
  queuedIdsInOrder,
} from "./order";
import type { DownloadItem } from "@/lib/types";

interface QueueState {
  items: DownloadItem[];
}

const FAILURE_GROUPS: Array<{
  kind: FailureKind;
  labelKey:
    | "queue.failureRetryable"
    | "queue.failureNeedsAction"
    | "queue.failurePermanent";
}> = [
  { kind: "retryable", labelKey: "queue.failureRetryable" },
  { kind: "needs_action", labelKey: "queue.failureNeedsAction" },
  { kind: "permanent", labelKey: "queue.failurePermanent" },
];

type StatusFilter = "all" | "active" | "failed" | "completed";

/** DataTransfer MIME type used while dragging a queued row. */
const QUEUE_DRAG_MIME = "application/x-media-downloader-queue";

/** How long a row stays undoable before it is really deleted. */
const REMOVE_UNDO_MS = 6000;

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
const selectCompletedIds = (state: QueueState) =>
  state.items
    .filter((item) => item.status === "completed")
    .map((item) => item.id);

/** One row of the virtualized queue: a download card or a section heading. */
type QueueListRow =
  | {
      kind: "item";
      key: string;
      id: string;
      selectable: boolean;
      titleLevel: 3 | 4;
    }
  | { kind: "heading"; key: string; label: string; level: 2 | 3 };

/** The element that actually scrolls the page (see AppShell). */
function getScrollElement() {
  return document.getElementById("main-scroll");
}

function dayKey(updatedAt?: string): string {
  const parsed = updatedAt ? new Date(updatedAt) : new Date();
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayLabel(updatedAt: string | undefined, t: (key: string) => string) {
  const parsed = updatedAt ? new Date(updatedAt) : new Date();
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const startOfDay = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round(
    (startOfDay(new Date()) - startOfDay(date)) / 86_400_000,
  );
  if (days === 0) return t("queue.today");
  if (days === 1) return t("queue.yesterday");
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year:
      date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

export function QueuePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const activeIds = useDownloadStore(useShallow(selectActiveIds));
  const finishedIds = useDownloadStore(useShallow(selectFinishedIds));
  const failedIds = useDownloadStore(useShallow(selectFailedIds));
  const { recoverableFailedIds, needsActionFailedIds, permanentFailedIds } =
    useMemo(() => {
      const meta = new Map(
        useDownloadStore.getState().items.map((item) => [item.id, item]),
      );
      const recoverable: string[] = [];
      const needsAction: string[] = [];
      const permanent: string[] = [];
      for (const id of failedIds) {
        const item = meta.get(id);
        if (!item) continue;
        const kind = classifyFailure(item.error, item.rawLog);
        if (kind === "retryable") recoverable.push(id);
        else if (kind === "needs_action") needsAction.push(id);
        else permanent.push(id);
      }
      return {
        recoverableFailedIds: recoverable,
        needsActionFailedIds: needsAction,
        permanentFailedIds: permanent,
      };
    }, [failedIds]);
  const pausedIds = useDownloadStore(useShallow(selectPausedIds));
  const stoppedIds = useDownloadStore(useShallow(selectStoppedIds));
  const completedIds = useDownloadStore(useShallow(selectCompletedIds));
  const clearFinished = useDownloadStore((state) => state.clearFinished);
  const reorder = useDownloadStore((state) => state.reorder);
  const pauseMany = useDownloadStore((state) => state.pauseMany);
  const resumeMany = useDownloadStore((state) => state.resumeMany);
  const cancelMany = useDownloadStore((state) => state.cancelMany);
  const downloadDir = useSettingsStore((state) => state.settings.downloadDir);

  const [query, setQuery] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const statusParam = searchParams.get("status");
  const statusFilter: StatusFilter =
    statusParam === "active" ||
    statusParam === "failed" ||
    statusParam === "completed"
      ? statusParam
      : "all";
  const setStatusFilter = useCallback(
    (next: StatusFilter) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (next === "all") params.delete("status");
          else params.set("status", next);
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    id: string;
    focusTarget: HTMLElement;
  } | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const openContextMenu = useCallback(
    (
      event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>,
      id: string,
    ) => {
      setContextMenu({ ...contextMenuAnchor(event), id });
    },
    [],
  );
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const selectAllRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  // A row is hidden immediately but only deleted after the toast expires, so
  // "Undo" can put it back without touching the database twice.
  const [pendingRemove, setPendingRemove] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const pendingRemoveRef = useRef<Set<string>>(new Set());
  const pendingRemovalsRef = useRef<
    Map<number, { ids: string[]; timer: number }>
  >(new Map());
  const removalSeqRef = useRef(0);

  const removablePermanentIds = useMemo(
    () => permanentFailedIds.filter((id) => !pendingRemove.has(id)),
    [pendingRemove, permanentFailedIds],
  );

  const normalized = query.trim().toLowerCase();

  const pausedSet = useMemo(() => new Set(pausedIds), [pausedIds]);
  const failedSet = useMemo(() => new Set(failedIds), [failedIds]);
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

  // Build the visible rows from the ids the store exposes. Search fields are
  // read on demand instead of subscribed to, so a progress flush never
  // rebuilds the list.
  const rows = useMemo(() => {
    const meta = new Map(
      useDownloadStore.getState().items.map((item) => [item.id, item]),
    );
    const matches = (id: string) => {
      if (!normalized) return true;
      const item = meta.get(id);
      if (!item) return false;
      return [item.title, item.uploader, item.playlistTitle].some((value) =>
        value?.toLowerCase().includes(normalized),
      );
    };

    const next: QueueListRow[] = [];
    const showActive = statusFilter === "all" || statusFilter === "active";
    const showFinished = statusFilter !== "active";

    if (showActive) {
      const visibleActive = activeIds.filter(
        (id) => !pendingRemove.has(id) && matches(id),
      );
      if (visibleActive.length > 0) {
        next.push({
          kind: "heading",
          key: "active",
          label: t("queue.active"),
          level: 2,
        });
        for (const id of visibleActive) {
          next.push({
            kind: "item",
            key: `active:${id}`,
            id,
            selectable: true,
            titleLevel: 3,
          });
        }
      }
    }

    if (showFinished) {
      const failedSet = new Set(failedIds);
      const completedSet = new Set(completedIds);
      const selectableSet = new Set([...failedIds, ...stoppedIds]);

      if (statusFilter === "failed") {
        const byKind = new Map<FailureKind, string[]>();
        for (const id of finishedIds) {
          if (!failedSet.has(id) || pendingRemove.has(id) || !matches(id)) {
            continue;
          }
          const item = meta.get(id);
          const kind = classifyFailure(item?.error, item?.rawLog);
          const group = byKind.get(kind);
          if (group) group.push(id);
          else byKind.set(kind, [id]);
        }
        if (byKind.size > 0) {
          next.push({
            kind: "heading",
            key: "history",
            label: t("queue.history"),
            level: 2,
          });
          for (const group of FAILURE_GROUPS) {
            const ids = byKind.get(group.kind);
            if (!ids || ids.length === 0) continue;
            next.push({
              kind: "heading",
              key: `failure:${group.kind}`,
              label: t(group.labelKey, { count: ids.length }),
              level: 3,
            });
            for (const id of ids) {
              next.push({
                kind: "item",
                key: `finished:${id}`,
                id,
                selectable: selectableSet.has(id),
                titleLevel: 4,
              });
            }
          }
        }
      } else {
        const buckets = new Map<string, string[]>();
        for (const id of finishedIds) {
          if (pendingRemove.has(id) || !matches(id)) continue;
          if (statusFilter === "completed" && !completedSet.has(id)) {
            continue;
          }
          const key = dayKey(meta.get(id)?.updatedAt);
          const bucket = buckets.get(key);
          if (bucket) bucket.push(id);
          else buckets.set(key, [id]);
        }

        if (buckets.size > 0) {
          next.push({
            kind: "heading",
            key: "history",
            label: t("queue.history"),
            level: 2,
          });
          for (const [key, ids] of buckets) {
            const first = meta.get(ids[0] ?? "");
            next.push({
              kind: "heading",
              key: `day:${key}`,
              label: dayLabel(first?.updatedAt, t),
              level: 3,
            });
            for (const id of ids) {
              next.push({
                kind: "item",
                key: `finished:${id}`,
                id,
                selectable: selectableSet.has(id),
                titleLevel: 4,
              });
            }
          }
        }
      }
    }

    return next;
  }, [
    activeIds,
    completedIds,
    failedIds,
    finishedIds,
    normalized,
    pendingRemove,
    statusFilter,
    stoppedIds,
    t,
  ]);

  const selectableVisible = useMemo(
    () =>
      rows
        .filter(
          (row): row is Extract<QueueListRow, { kind: "item" }> =>
            row.kind === "item" && row.selectable,
        )
        .map((row) => row.id),
    [rows],
  );

  // Rows can vanish (cleared, removed) while selected, so ignore stale ids.
  const selectedIds = useMemo(
    () => selectableVisible.filter((id) => selected.has(id)),
    [selectableVisible, selected],
  );

  // With a selection the buttons act on it; otherwise they act on everything.
  const usingSelection = selectedIds.length > 0;
  const pausable = usingSelection
    ? selectedIds.filter((id) => pausableSet.has(id))
    : pausableAll;
  // Failed rows are selectable and the backend retries them through the same
  // resume path. Keep "Resume all" limited to paused and cancelled downloads so
  // a permanent failure is never retried just because it sits in the history.
  const resumable = usingSelection
    ? selectedIds.filter((id) => resumableSet.has(id) || failedSet.has(id))
    : resumableAll;
  const stoppable = usingSelection
    ? selectedIds.filter((id) => stoppableSet.has(id))
    : activeIds;

  const allSelected =
    selectableVisible.length > 0 &&
    selectableVisible.every((id) => selected.has(id));

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedIds.length > 0 && !allSelected;
    }
  }, [selectedIds.length, allSelected]);
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual is safe here.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement,
    estimateSize: (index) => (rows[index]?.kind === "heading" ? 40 : 128),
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
    setSelected((current) => {
      const next = new Set(current);
      const every = selectableVisible.every((id) => next.has(id));
      if (every) for (const id of selectableVisible) next.delete(id);
      else for (const id of selectableVisible) next.add(id);
      return next;
    });
  }, [selectableVisible]);

  const runBulk = async (
    action: "pause" | "resume" | "stop",
    ids: string[],
  ) => {
    if (ids.length === 0) return;
    try {
      if (action === "pause") await pauseMany(ids);
      else if (action === "resume") await resumeMany(ids);
      else await cancelMany(ids);
      const retrying =
        action === "resume" && ids.every((id) => failedSet.has(id));
      const key =
        action === "pause"
          ? "pausedCount"
          : action === "resume"
            ? retrying
              ? "retriedCount"
              : "resumedCount"
            : "stoppedCount";
      toast.success(t(`queue.${key}` as const, { count: ids.length }));
    } catch (error) {
      toast.error(t("queue.bulkFailed"), { description: String(error) });
    }
  };

  const retryFailed = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      await resumeMany(ids);
      toast.success(t("queue.retriedCount", { count: ids.length }));
    } catch (error) {
      toast.error(t("queue.bulkFailed"), { description: String(error) });
    }
  };

  const copyFailureReport = async () => {
    const failed = useDownloadStore
      .getState()
      .items.filter((item) => item.status === "failed");
    if (failed.length === 0) return;
    try {
      await copyText(buildFailureReport(failed));
      toast.success(t("queue.failureReportCopied"));
    } catch (error) {
      toast.error(t("queue.failureReportCopyFailed"), {
        description: String(error),
      });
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

  const beginRemoveMany = useCallback(
    (ids: string[], message: string) => {
      const fresh = ids.filter((id) => !pendingRemoveRef.current.has(id));
      if (fresh.length === 0) return;
      for (const id of fresh) pendingRemoveRef.current.add(id);
      setPendingRemove(new Set(pendingRemoveRef.current));

      const batchId = ++removalSeqRef.current;
      const timer = window.setTimeout(() => {
        pendingRemovalsRef.current.delete(batchId);
        void useDownloadStore
          .getState()
          .removeMany(fresh)
          .catch((error) => {
            toast.error(t("queue.bulkFailed"), {
              description: String(error),
            });
          })
          .finally(() => {
            for (const id of fresh) pendingRemoveRef.current.delete(id);
            setPendingRemove(new Set(pendingRemoveRef.current));
          });
      }, REMOVE_UNDO_MS);
      pendingRemovalsRef.current.set(batchId, { ids: fresh, timer });

      toast(message, {
        duration: REMOVE_UNDO_MS,
        action: {
          label: t("common.undo"),
          onClick: () => {
            const batch = pendingRemovalsRef.current.get(batchId);
            if (!batch) return;
            window.clearTimeout(batch.timer);
            pendingRemovalsRef.current.delete(batchId);
            for (const id of batch.ids) pendingRemoveRef.current.delete(id);
            setPendingRemove(new Set(pendingRemoveRef.current));
          },
        },
      });
    },
    [t],
  );

  const beginRemove = useCallback(
    (id: string) => {
      if (pendingRemoveRef.current.has(id)) return;
      const item = useDownloadStore
        .getState()
        .items.find((entry) => entry.id === id);
      const label = item?.title ?? item?.url;
      beginRemoveMany(
        [id],
        label
          ? t("queue.removed", { title: label })
          : t("queue.removedFallback"),
      );
    },
    [beginRemoveMany, t],
  );

  const requestRemove = useCallback(
    async (id: string) => {
      const item = useDownloadStore
        .getState()
        .items.find((entry) => entry.id === id);
      if (!item) return;
      const active =
        item.status === "queued" ||
        item.status === "downloading" ||
        item.status === "paused";
      if (active) {
        try {
          const ok = await confirm(
            t("queue.removeActiveConfirm", { title: item.title ?? item.url }),
            { title: t("common.remove"), kind: "warning" },
          );
          if (!ok) return;
        } catch {
          return;
        }
      }
      beginRemove(id);
      // The row and its menu disappear immediately; keep focus on the page
      // instead of dropping it on document.body.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          headingRef.current?.focus();
        }
      });
    },
    [beginRemove, t],
  );

  const removeUnavailable = async () => {
    if (removablePermanentIds.length === 0) return;
    try {
      const ok = await confirm(
        t("queue.removeUnavailableConfirm", {
          count: removablePermanentIds.length,
        }),
        { title: t("queue.removeUnavailableTitle"), kind: "warning" },
      );
      if (!ok) return;
    } catch {
      return;
    }
    beginRemoveMany(
      removablePermanentIds,
      t("queue.removedUnavailable", { count: removablePermanentIds.length }),
    );
    headingRef.current?.focus();
  };

  const clearHistory = async () => {
    try {
      const ok = await confirm(
        t("queue.clearConfirm", { count: finishedIds.length }),
        { title: t("queue.clearHistory"), kind: "warning" },
      );
      if (ok) await clearFinished();
    } catch (error) {
      toast.error(t("queue.clearFailed"), { description: String(error) });
    }
  };

  const resetFilters = () => {
    setQuery("");
    setStatusFilter("all");
  };

  const filters: { value: StatusFilter; label: string; count: number }[] = [
    {
      value: "all",
      label: t("queue.filterAll"),
      count: activeIds.length + finishedIds.length,
    },
    {
      value: "active",
      label: t("queue.filterActive"),
      count: activeIds.length,
    },
    {
      value: "failed",
      label: t("queue.filterFailed"),
      count: failedIds.length,
    },
    {
      value: "completed",
      label: t("queue.filterCompleted"),
      count: completedIds.length,
    },
  ];

  const applyReorder = useCallback(
    async (nextIds: string[], movedId: string) => {
      const item = useDownloadStore
        .getState()
        .items.find((entry) => entry.id === movedId);
      const title = item?.title ?? item?.url ?? "";
      try {
        await reorder(nextIds);
        const ordered = queuedIdsInOrder(useDownloadStore.getState().items);
        const total = ordered.length || nextIds.length;
        const index = ordered.indexOf(movedId);
        const position = index >= 0 ? index + 1 : total;
        toast.success(t("queue.reordered", { title, position, total }));
      } catch (error) {
        toast.error(t("queue.reorderFailed", { title }), {
          description: String(error),
        });
      }
    },
    [reorder, t],
  );

  const moveQueued = useCallback(
    (id: string, direction: "up" | "down") => {
      const next = moveQueuedItem(
        useDownloadStore.getState().items,
        id,
        direction,
      );
      if (next) void applyReorder(next, id);
    },
    [applyReorder],
  );

  const dropQueued = useCallback(
    (id: string, targetId: string) => {
      const next = moveQueuedItemTo(
        useDownloadStore.getState().items,
        id,
        targetId,
      );
      if (next) void applyReorder(next, id);
    },
    [applyReorder],
  );

  const hasAny = activeIds.length > 0 || finishedIds.length > 0;
  const queuedIds = queuedIdsInOrder(useDownloadStore.getState().items);
  const queuedPositions = new Map(
    queuedIds.map((id, index) => [id, index] as const),
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="text-2xl font-semibold focus-visible:outline-none"
          >
            {t("queue.title")}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm tabular-nums">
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
              disabled={recoverableFailedIds.length === 0}
              onClick={() => void retryFailed(recoverableFailedIds)}
              title={
                recoverableFailedIds.length === 0
                  ? t("queue.retryRecoverableNone")
                  : t("queue.retryRecoverableHint")
              }
            >
              <RotateCcw />{" "}
              {t("queue.retryRecoverable", {
                count: recoverableFailedIds.length,
              })}
            </Button>
          )}
          {failedIds.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={needsActionFailedIds.length === 0}
              onClick={() => void retryFailed(needsActionFailedIds)}
              title={
                needsActionFailedIds.length === 0
                  ? t("queue.retryNeedsActionNone")
                  : t("queue.retryNeedsActionHint")
              }
            >
              <RotateCcw />{" "}
              {t("queue.retryNeedsAction", {
                count: needsActionFailedIds.length,
              })}
            </Button>
          )}
          {failedIds.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyFailureReport()}
              title={t("queue.failureReportHint")}
            >
              <ClipboardCopy />{" "}
              {t("queue.failureReport", { count: failedIds.length })}
            </Button>
          )}
          {removablePermanentIds.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void removeUnavailable()}
              title={t("queue.removeUnavailableHint")}
            >
              <Trash2 aria-hidden="true" />{" "}
              {t("queue.removeUnavailable", {
                count: removablePermanentIds.length,
              })}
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

      {hasAny && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-0 flex-1 sm:max-w-sm">
            <Search
              className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              ref={searchRef}
              data-search-input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && query) {
                  event.preventDefault();
                  setQuery("");
                }
              }}
              placeholder={t("queue.searchPlaceholder")}
              aria-label={t("queue.searchPlaceholder")}
              className="border-input bg-background focus-visible:ring-ring h-11 w-full rounded-md border pr-12 pl-9 text-sm shadow-sm focus-visible:ring-2 focus-visible:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                aria-label={t("queue.clearSearch")}
                title={t("queue.clearSearch")}
                className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 items-center justify-center rounded transition-colors focus-visible:ring-2 focus-visible:outline-none"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
          <div
            role="group"
            aria-label={t("queue.filterLabel")}
            className="border-border flex gap-1 rounded-md border p-1"
          >
            {filters.map((filter) => (
              <Button
                key={filter.value}
                size="sm"
                variant={statusFilter === filter.value ? "secondary" : "ghost"}
                aria-pressed={statusFilter === filter.value}
                onClick={() => setStatusFilter(filter.value)}
              >
                {filter.label}
                <span
                  aria-hidden="true"
                  className="ml-1 text-xs tabular-nums opacity-70"
                >
                  {filter.count}
                </span>
              </Button>
            ))}
          </div>
        </div>
      )}

      <QueueProgress />

      {selectableVisible.length > 0 && (
        <div
          role="group"
          aria-label={t("queue.bulkActions")}
          className="border-border bg-card sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-2.5"
        >
          <label className="flex min-h-11 items-center gap-2 text-sm">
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
            <span className="text-muted-foreground text-xs tabular-nums">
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
              {usingSelection &&
              resumable.length > 0 &&
              resumable.every((id) => failedSet.has(id)) ? (
                <RotateCcw />
              ) : (
                <Play />
              )}
              {usingSelection
                ? resumable.length > 0 &&
                  resumable.every((id) => failedSet.has(id))
                  ? t("queue.retry")
                  : t("queue.resume")
                : t("queue.resumeAll")}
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

      {!hasAny && (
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

      {hasAny && rows.length === 0 && (
        <div className="border-border bg-card/50 flex flex-col items-center rounded-xl border border-dashed p-10 text-center">
          <div className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full">
            <Search className="size-5" aria-hidden="true" />
          </div>
          <p className="text-foreground mt-3 text-sm font-medium">
            {t("queue.noMatchesTitle")}
          </p>
          <p className="text-muted-foreground mt-1 max-w-sm text-sm">
            {t("queue.noMatchesHint")}
          </p>
          <Button
            className="mt-4"
            variant="outline"
            size="sm"
            onClick={resetFilters}
          >
            <X /> {t("queue.resetFilters")}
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
                {entry.kind === "heading" ? (
                  entry.level === 2 ? (
                    <h2 className="text-muted-foreground px-1 pt-1 text-sm font-medium">
                      {entry.label}
                    </h2>
                  ) : (
                    <h3 className="text-muted-foreground px-1 pt-1 text-sm font-medium">
                      {entry.label}
                    </h3>
                  )
                ) : (
                  <QueueRow
                    id={entry.id}
                    titleLevel={entry.titleLevel}
                    checked={selected.has(entry.id)}
                    onToggle={entry.selectable ? toggle : undefined}
                    onRemove={requestRemove}
                    onContextMenu={openContextMenu}
                    canMoveUp={
                      queuedPositions.has(entry.id) &&
                      (queuedPositions.get(entry.id) ?? 0) > 0
                    }
                    canMoveDown={
                      queuedPositions.has(entry.id) &&
                      (queuedPositions.get(entry.id) ?? 0) <
                        queuedIds.length - 1
                    }
                    onMove={moveQueued}
                    onDropOn={dropQueued}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {contextMenu && (
        <QueueContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          id={contextMenu.id}
          focusTarget={contextMenu.focusTarget}
          onClose={closeContextMenu}
          onRemove={requestRemove}
          canMoveUp={
            queuedPositions.has(contextMenu.id) &&
            (queuedPositions.get(contextMenu.id) ?? 0) > 0
          }
          canMoveDown={
            queuedPositions.has(contextMenu.id) &&
            (queuedPositions.get(contextMenu.id) ?? 0) < queuedIds.length - 1
          }
          onMove={moveQueued}
        />
      )}
    </div>
  );
}

function usePrioritizeDownload(item: DownloadItem | undefined) {
  const { t } = useTranslation();
  const prioritize = useDownloadStore((state) => state.prioritize);
  return async () => {
    if (!item) return;
    const title = item.title ?? item.url;
    try {
      await prioritize(item.id);
      toast.success(t("queue.downloadNextQueued", { title }));
    } catch {
      toast.error(t("queue.downloadNextFailed", { title }));
    }
  };
}

function QueueContextMenu({
  x,
  y,
  id,
  focusTarget,
  onClose,
  onRemove,
  canMoveUp,
  canMoveDown,
  onMove,
}: {
  x: number;
  y: number;
  id: string;
  focusTarget: HTMLElement | null;
  onClose: () => void;
  onRemove: (id: string) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (id: string, direction: "up" | "down") => void;
}) {
  const { t } = useTranslation();
  const item = useDownloadStore((state) =>
    state.items.find((entry) => entry.id === id),
  );
  const pause = useDownloadStore((state) => state.pause);
  const resume = useDownloadStore((state) => state.resume);
  const cancel = useDownloadStore((state) => state.cancel);
  const prioritizeDownload = usePrioritizeDownload(item);
  if (!item) return null;
  const title = item.title ?? item.url;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(item.url);
      toast.success(t("common.copied"));
    } catch {
      // Clipboard permission can be denied; nothing else to do.
    }
  };
  const active =
    item.status === "queued" ||
    item.status === "downloading" ||
    item.status === "paused";
  return (
    <ContextMenu
      x={x}
      y={y}
      label={t("queue.rowActions", { title })}
      onClose={onClose}
      returnFocus={focusTarget}
    >
      {item.status === "completed" && item.outputPath && (
        <>
          <MenuItem
            icon={FileVideo}
            onClick={() => {
              onClose();
              void openFile(item.outputPath!);
            }}
          >
            {t("queue.openFile")}
          </MenuItem>
          <MenuItem
            icon={FolderOpen}
            onClick={() => {
              onClose();
              void revealFile(item.outputPath!);
            }}
          >
            {t("queue.revealInFolder")}
          </MenuItem>
        </>
      )}
      {item.status === "queued" && (
        <>
          <MenuItem
            icon={ArrowUp}
            onClick={() => {
              onClose();
              void prioritizeDownload();
            }}
          >
            {t("queue.downloadNext")}
          </MenuItem>
          <MenuItem
            icon={ArrowUp}
            disabled={!canMoveUp}
            onClick={() => {
              onClose();
              onMove(item.id, "up");
            }}
          >
            {t("queue.moveUp")}
          </MenuItem>
          <MenuItem
            icon={ArrowDown}
            disabled={!canMoveDown}
            onClick={() => {
              onClose();
              onMove(item.id, "down");
            }}
          >
            {t("queue.moveDown")}
          </MenuItem>
        </>
      )}
      {item.status === "downloading" && (
        <MenuItem
          icon={Pause}
          onClick={() => {
            onClose();
            void pause(item.id);
          }}
        >
          {t("queue.pause")}
        </MenuItem>
      )}
      {(item.status === "paused" || item.status === "cancelled") && (
        <MenuItem
          icon={Play}
          onClick={() => {
            onClose();
            void resume(item.id);
          }}
        >
          {t("queue.resume")}
        </MenuItem>
      )}
      {item.status === "failed" && (
        <MenuItem
          icon={RotateCcw}
          onClick={() => {
            onClose();
            void resume(item.id);
          }}
        >
          {t("queue.retry")}
        </MenuItem>
      )}
      {active && (
        <MenuItem
          icon={X}
          onClick={() => {
            onClose();
            void cancel(item.id);
          }}
        >
          {t("queue.cancel")}
        </MenuItem>
      )}
      <MenuItem
        icon={Link}
        onClick={() => {
          onClose();
          void copyLink();
        }}
      >
        {t("common.copyLink")}
      </MenuItem>
      <MenuItem
        icon={Trash2}
        destructive
        onClick={() => {
          onClose();
          void onRemove(item.id);
        }}
      >
        {t("common.remove")}
      </MenuItem>
    </ContextMenu>
  );
}

/**
 * Overall progress across the whole run, updated at the event rate. The
 * percentage is the same mean the taskbar shows: finished files count as 100,
 * running and paused files contribute their own progress, and queued or failed
 * files count as 0. Only cancelled files drop out.
 */
function QueueProgress() {
  const { t } = useTranslation();
  const stats = useDownloadStore(
    useShallow((state) => {
      let pending = 0;
      let downloading = 0;
      let completed = 0;
      let total = 0;
      let speed = 0;
      for (const item of state.items) {
        if (!state.runIds.has(item.id) || item.status === "cancelled") {
          continue;
        }
        total += 1;
        if (item.status === "completed") completed += 1;
        if (item.status === "downloading") {
          downloading += 1;
          speed += item.speed ?? 0;
        }
        if (
          item.status === "queued" ||
          item.status === "downloading" ||
          item.status === "paused"
        ) {
          pending += 1;
        }
      }
      const percent = runCompletion(state.items, state.runIds) ?? 0;
      return { pending, downloading, completed, total, speed, percent };
    }),
  );

  if (stats.pending === 0) return null;
  const percent = Math.min(100, Math.max(0, stats.percent));

  return (
    <div className="border-border bg-card space-y-2 rounded-lg border p-4">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{t("queue.progressOverall")}</span>
        <span className="text-muted-foreground tabular-nums">
          {percent.toFixed(1)}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={t("queue.progressOverall")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        className="bg-muted h-2 overflow-hidden rounded-full"
      >
        <div
          className="bg-primary h-full rounded-full transition-[width] duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="text-muted-foreground flex flex-wrap gap-x-3 text-xs tabular-nums">
        <span>
          {t("queue.progressFiles", {
            done: stats.completed,
            count: stats.total,
          })}
        </span>
        {stats.downloading > 0 && <span>{formatSpeed(stats.speed)}</span>}
      </p>
    </div>
  );
}

function RowMenu({
  label,
  children,
}: {
  label: string;
  children: (close: (restoreFocus?: boolean) => void) => ReactNode;
}) {
  const [menuState, setMenuState] = useState({
    open: false,
    restoreFocus: false,
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback((restore = true) => {
    setMenuState({ open: false, restoreFocus: restore });
  }, []);

  useEffect(() => {
    if (menuState.open || !menuState.restoreFocus) return;
    triggerRef.current?.focus();
  }, [menuState.open, menuState.restoreFocus]);

  return (
    <div className="relative">
      <Button
        ref={triggerRef}
        variant="ghost"
        size="icon"
        aria-haspopup="menu"
        aria-expanded={menuState.open}
        aria-label={label}
        title={label}
        onClick={() =>
          setMenuState((current) => ({
            open: !current.open,
            restoreFocus: false,
          }))
        }
      >
        <MoreHorizontal />
      </Button>
      {menuState.open && (
        <AnchoredMenu anchorRef={triggerRef} label={label} onClose={close}>
          {children(close)}
        </AnchoredMenu>
      )}
    </div>
  );
}

const QueueRow = memo(function QueueRow({
  id,
  titleLevel = 3,
  checked,
  onToggle,
  onRemove,
  onContextMenu,
  canMoveUp = false,
  canMoveDown = false,
  onMove,
  onDropOn,
}: {
  id: string;
  titleLevel?: 3 | 4;
  checked?: boolean;
  onToggle?: (id: string) => void;
  onRemove: (id: string) => void;
  onContextMenu?: (
    event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>,
    id: string,
  ) => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMove?: (id: string, direction: "up" | "down") => void;
  onDropOn?: (id: string, targetId: string) => void;
}) {
  const { t } = useTranslation();
  const item = useDownloadStore((state) =>
    state.items.find((entry) => entry.id === id),
  );
  const pause = useDownloadStore((state) => state.pause);
  const resume = useDownloadStore((state) => state.resume);
  const cancel = useDownloadStore((state) => state.cancel);
  const prioritizeDownload = usePrioritizeDownload(item);
  const [dragOver, setDragOver] = useState(false);

  if (!item) return null;

  const isAudio = item.format.kind === "audio";
  const Icon = isAudio ? Music : FileVideo;
  const progress = Math.max(0, Math.min(100, item.progress));
  const canStop =
    item.status === "queued" ||
    item.status === "downloading" ||
    item.status === "paused";
  const title = item.title ?? item.url;
  const Title = titleLevel === 4 ? "h4" : "h3";
  const queued = item.status === "queued";

  return (
    <div
      data-testid="queue-row"
      tabIndex={-1}
      onContextMenu={(event) => onContextMenu?.(event, item.id)}
      onKeyDown={(event) => {
        if (isContextMenuKey(event)) onContextMenu?.(event, item.id);
      }}
      onDragOver={(event) => {
        if (!queued || !onDropOn) return;
        if (!Array.from(event.dataTransfer.types).includes(QUEUE_DRAG_MIME)) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDragOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={(event) => {
        if (!queued || !onDropOn) return;
        const sourceId = event.dataTransfer.getData(QUEUE_DRAG_MIME);
        setDragOver(false);
        if (!sourceId || sourceId === item.id) return;
        event.preventDefault();
        onDropOn(sourceId, item.id);
      }}
      className={cn(
        "border-border bg-card focus-visible:ring-ring rounded-lg border p-4 focus-visible:ring-2 focus-visible:outline-none",
        dragOver && "ring-primary ring-2",
      )}
    >
      <div className="flex items-start gap-3">
        {queued && (
          <span
            data-testid="queue-drag-handle"
            draggable
            aria-hidden="true"
            title={t("queue.reorderHandle", { title })}
            onDragStart={(event) => {
              event.dataTransfer.setData(QUEUE_DRAG_MIME, item.id);
              event.dataTransfer.effectAllowed = "move";
            }}
            className="text-muted-foreground hover:text-foreground -ml-1 flex h-11 w-5 shrink-0 cursor-grab items-center justify-center active:cursor-grabbing"
          >
            <GripVertical className="size-4" />
          </span>
        )}
        {onToggle && (
          <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
            <input
              type="checkbox"
              checked={checked ?? false}
              onChange={() => onToggle(item.id)}
              aria-label={t("queue.selectRow", { title })}
              className="size-4"
            />
          </label>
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
            <Title className="truncate text-sm font-medium">{title}</Title>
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
              aria-label={title}
            >
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-300",
                  item.status === "failed" ? "bg-red-500" : "bg-primary",
                )}
                style={{ width: `${progress}%` }}
              />
            </div>
          )}

          <div className="text-muted-foreground mt-1 flex items-center justify-between text-xs tabular-nums">
            <span>
              {item.status === "completed"
                ? t("queue.downloaded")
                : item.status === "downloading"
                  ? `${progress.toFixed(1)}% · ${formatSpeed(item.speed)} · ${t("queue.eta")} ${formatEta(item.eta)}`
                  : `${progress.toFixed(0)}%`}
            </span>
            <span>{formatBytes(item.downloadedSize)}</span>
          </div>

          {(item.status === "failed" || item.error) && (
            <div className="mt-2 space-y-1">
              {item.error && (
                <p className="line-clamp-2 text-xs text-red-700 dark:text-red-400">
                  {item.error}
                </p>
              )}
              <DownloadDoctor
                error={item.error}
                rawLog={item.rawLog}
                itemId={item.id}
              />
              <details className="text-muted-foreground text-xs">
                <summary className="inline-flex min-h-11 cursor-pointer items-center">
                  {t("queue.rawLog")}
                </summary>
                <pre className="bg-muted mt-1 max-h-40 overflow-auto rounded p-2 whitespace-pre-wrap">
                  {item.rawLog || t("queue.noOutput")}
                </pre>
              </details>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-start gap-1">
          {item.status === "downloading" && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void pause(item.id)}
              aria-label={t("queue.pauseRow", { title })}
              title={t("queue.pauseRow", { title })}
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
              aria-label={
                item.status === "failed"
                  ? t("queue.retryRow", { title })
                  : t("queue.resumeRow", { title })
              }
              title={
                item.status === "failed"
                  ? t("queue.retryRow", { title })
                  : t("queue.resumeRow", { title })
              }
            >
              {item.status === "failed" ? <RotateCcw /> : <Play />}
            </Button>
          )}
          {canStop && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void cancel(item.id)}
              aria-label={t("queue.cancelRow", { title })}
              title={t("queue.cancelRow", { title })}
            >
              <X />
            </Button>
          )}
          <RowMenu label={t("queue.rowActions", { title })}>
            {(close) => (
              <>
                {item.status === "queued" && (
                  <>
                    <MenuItem
                      icon={ArrowUp}
                      onClick={() => {
                        close();
                        void prioritizeDownload();
                      }}
                    >
                      {t("queue.downloadNext")}
                    </MenuItem>
                    <MenuItem
                      icon={ArrowUp}
                      disabled={!canMoveUp}
                      onClick={() => {
                        close();
                        onMove?.(item.id, "up");
                      }}
                    >
                      {t("queue.moveUp")}
                    </MenuItem>
                    <MenuItem
                      icon={ArrowDown}
                      disabled={!canMoveDown}
                      onClick={() => {
                        close();
                        onMove?.(item.id, "down");
                      }}
                    >
                      {t("queue.moveDown")}
                    </MenuItem>
                  </>
                )}
                {item.status === "completed" && item.outputPath && (
                  <>
                    <MenuItem
                      icon={FileVideo}
                      onClick={() => {
                        close();
                        void openFile(item.outputPath!);
                      }}
                    >
                      {t("queue.openFile")}
                    </MenuItem>
                    <MenuItem
                      icon={FolderOpen}
                      onClick={() => {
                        close();
                        void revealFile(item.outputPath!);
                      }}
                    >
                      {t("queue.revealInFolder")}
                    </MenuItem>
                  </>
                )}
                <MenuItem
                  icon={Trash2}
                  destructive
                  onClick={() => {
                    close();
                    void onRemove(item.id);
                  }}
                >
                  {t("common.remove")}
                </MenuItem>
              </>
            )}
          </RowMenu>
        </div>
      </div>
    </div>
  );
});

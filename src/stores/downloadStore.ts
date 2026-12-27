import { create } from "zustand";
import i18n from "@/lib/i18n";
import { sendDesktopNotification } from "@/lib/notifications";
import { api, onDownloadEvent } from "@/lib/tauri";
import { settleRun, syncTaskbarProgress } from "@/lib/taskbar";

import { applyEvents } from "@/stores/downloadEvents";
import { useSettingsStore } from "@/stores/settingsStore";
import type {
  DownloadEvent,
  DownloadItem,
  QueuePlaylistRequest,
  QueueRequest,
} from "@/lib/types";

/**
 * Ids of the downloads that belong to the run the taskbar bar is showing.
 * Finished files stay in the set until the whole run settles, otherwise the
 * denominator would shrink on every completion and the bar would jump.
 */
const taskbarRun = new Set<string>();

interface DownloadState {
  items: DownloadItem[];
  /** Ids of the downloads that belong to the run shown in the progress bars. */
  runIds: ReadonlySet<string>;
  loaded: boolean;
  load: () => Promise<void>;
  queue: (request: QueueRequest) => Promise<void>;
  queueMany: (
    requests: QueueRequest[],
  ) => Promise<{ queued: number; failed: number }>;
  queuePlaylist: (request: QueuePlaylistRequest) => Promise<void>;
  pause: (id: string) => Promise<void>;
  resume: (id: string) => Promise<void>;
  prioritize: (id: string) => Promise<void>;
  reorder: (ids: string[]) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  pauseMany: (ids: string[]) => Promise<void>;
  resumeMany: (ids: string[]) => Promise<void>;
  cancelMany: (ids: string[]) => Promise<void>;
  remove: (id: string) => Promise<void>;
  removeMany: (ids: string[]) => Promise<void>;
  clearFinished: () => Promise<void>;
  startListener: () => Promise<() => void>;
}

export const useDownloadStore = create<DownloadState>()((set, get) => ({
  items: [],
  runIds: new Set<string>(),
  loaded: false,

  load: async () => {
    const items = await api.getDownloads();
    settleRun(taskbarRun, items);
    syncTaskbarProgress(items, taskbarRun);
    set({ items, runIds: new Set(taskbarRun), loaded: true });
  },

  queue: async (request) => {
    const item = await api.queueDownload(request);
    taskbarRun.add(item.id);
    await get().load();
  },

  queueMany: async (requests) => {
    let queued = 0;
    let failed = 0;
    for (const request of requests) {
      try {
        const item = await api.queueDownload(request);
        taskbarRun.add(item.id);
        queued += 1;
      } catch {
        failed += 1;
      }
    }
    if (queued > 0) await get().load();
    return { queued, failed };
  },

  queuePlaylist: async (request) => {
    const items = await api.queuePlaylist(request);
    for (const item of items) taskbarRun.add(item.id);
    await get().load();
  },

  pause: async (id) => {
    await api.pauseDownload(id);
  },

  resume: async (id) => {
    taskbarRun.add(id);
    await api.resumeDownload(id);
  },

  prioritize: async (id) => {
    const updated = await api.prioritizeDownload(id);
    set((state) => ({
      items: state.items.map((item) =>
        item.id === id
          ? { ...item, queuePriority: updated.queuePriority }
          : item,
      ),
    }));
  },

  reorder: async (ids) => {
    const updated = await api.reorderQueue(ids);
    if (updated.length === 0) return;
    const changes = new Map(updated.map((item) => [item.id, item]));
    set((state) => ({
      items: state.items.map((item) => {
        const change = changes.get(item.id);
        return change
          ? {
              ...item,
              queuePriority: change.queuePriority,
              updatedAt: change.updatedAt,
            }
          : item;
      }),
    }));
  },

  cancel: async (id) => {
    await api.cancelDownload(id);
  },

  pauseMany: async (ids) => {
    if (ids.length > 0) await api.pauseDownloads(ids);
  },

  resumeMany: async (ids) => {
    if (ids.length > 0) {
      for (const id of ids) taskbarRun.add(id);
      await api.resumeDownloads(ids);
    }
  },

  cancelMany: async (ids) => {
    if (ids.length > 0) await api.cancelDownloads(ids);
  },

  remove: async (id) => {
    await api.removeDownload(id);
    await get().load();
  },

  removeMany: async (ids) => {
    for (const id of ids) await api.removeDownload(id);
    await get().load();
  },

  clearFinished: async () => {
    await api.clearFinished();
    await get().load();
  },

  startListener: async () => {
    // yt-dlp emits several lines per second per download. Applying every
    // event directly re-renders the whole app dozens of times per second, so
    // progress/log events are coalesced into one store update at ~10 Hz.
    // State changes (status/completed/failed) flush immediately.
    let buffer: DownloadEvent[] = [];
    let progressTimer: ReturnType<typeof setTimeout> | null = null;
    let urgentTimer: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      if (progressTimer) {
        clearTimeout(progressTimer);
        progressTimer = null;
      }
      if (urgentTimer) {
        clearTimeout(urgentTimer);
        urgentTimer = null;
      }
    };

    const flush = () => {
      clearTimers();
      if (buffer.length === 0) return;
      const events = buffer;
      buffer = [];
      const items = applyEvents(get().items, events);
      settleRun(taskbarRun, items);
      syncTaskbarProgress(items, taskbarRun);
      set({ items, runIds: new Set(taskbarRun) });
      for (const event of events) {
        if (event.type === "completed" || event.type === "failed") {
          const item = items.find((entry) => entry.id === event.data.id);
          void notifyDownload(event.type, item?.title);
        }
      }
    };

    const receive = (event: DownloadEvent) => {
      buffer.push(event);
      if (event.type === "progress" || event.type === "log") {
        if (!progressTimer) progressTimer = setTimeout(flush, 100);
      } else if (!urgentTimer) {
        // Status changes still land immediately, but waiting one tick lets a
        // bulk action ("pause all" on 1000 rows) arrive as a single update.
        urgentTimer = setTimeout(flush, 0);
      }
    };

    const unlisten = await onDownloadEvent(receive);
    await get().load();
    return () => {
      clearTimers();
      buffer = [];
      unlisten();
    };
  },
}));

async function notifyDownload(
  kind: "completed" | "failed",
  title?: string,
): Promise<void> {
  // Each event can be turned off in Settings; skip the permission prompt when
  // nothing would be shown anyway.
  const settings = useSettingsStore.getState().settings;
  if (kind === "completed" && !settings.notifyOnComplete) return;
  if (kind === "failed" && !settings.notifyOnFailed) return;

  await sendDesktopNotification(
    i18n.t(
      kind === "completed"
        ? "notifications.completeTitle"
        : "notifications.failedTitle",
    ),
    title ??
      i18n.t(
        kind === "completed"
          ? "notifications.completeBody"
          : "notifications.failedBody",
      ),
  );
}

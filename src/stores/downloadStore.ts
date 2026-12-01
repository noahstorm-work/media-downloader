import { create } from "zustand";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import i18n from "@/lib/i18n";
import { api, onDownloadEvent } from "@/lib/tauri";
import { syncTaskbarProgress } from "@/lib/taskbar";
import { applyEvent } from "@/stores/downloadEvents";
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

function settleTaskbarRun(items: DownloadItem[]): void {
  const liveIds = new Set(items.map((item) => item.id));
  for (const id of taskbarRun) {
    if (!liveIds.has(id)) taskbarRun.delete(id);
  }
  const pending = items.some(
    (item) =>
      taskbarRun.has(item.id) &&
      (item.status === "queued" ||
        item.status === "downloading" ||
        item.status === "paused"),
  );
  if (!pending) taskbarRun.clear();
}

interface DownloadState {
  items: DownloadItem[];
  loaded: boolean;
  load: () => Promise<void>;
  queue: (request: QueueRequest) => Promise<void>;
  queuePlaylist: (request: QueuePlaylistRequest) => Promise<void>;
  pause: (id: string) => Promise<void>;
  resume: (id: string) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  pauseMany: (ids: string[]) => Promise<void>;
  resumeMany: (ids: string[]) => Promise<void>;
  cancelMany: (ids: string[]) => Promise<void>;
  remove: (id: string) => Promise<void>;
  clearFinished: () => Promise<void>;
  startListener: () => Promise<() => void>;
}

export const useDownloadStore = create<DownloadState>()((set, get) => ({
  items: [],
  loaded: false,

  load: async () => {
    const items = await api.getDownloads();
    set({ items, loaded: true });
    settleTaskbarRun(items);
    syncTaskbarProgress(items, taskbarRun);
  },

  queue: async (request) => {
    const item = await api.queueDownload(request);
    taskbarRun.add(item.id);
    await get().load();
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
      set((state) => ({ items: events.reduce(applyEvent, state.items) }));
      const items = get().items;
      settleTaskbarRun(items);
      syncTaskbarProgress(items, taskbarRun);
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
  try {
    let granted = await isPermissionGranted();
    if (!granted) {
      granted = (await requestPermission()) === "granted";
    }
    if (!granted) return;
    sendNotification({
      title: i18n.t(
        kind === "completed"
          ? "notifications.completeTitle"
          : "notifications.failedTitle",
      ),
      body:
        title ??
        i18n.t(
          kind === "completed"
            ? "notifications.completeBody"
            : "notifications.failedBody",
        ),
    });
  } catch {
    // Notifications are best-effort; never let them break the queue.
  }
}

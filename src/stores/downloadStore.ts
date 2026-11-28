import { create } from "zustand";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import i18n from "@/lib/i18n";
import { api, onDownloadEvent } from "@/lib/tauri";
import { syncTaskbarProgress } from "@/lib/taskbar";
import type {
  DownloadEvent,
  DownloadItem,
  QueuePlaylistRequest,
  QueueRequest,
} from "@/lib/types";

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

function applyEvent(
  items: DownloadItem[],
  event: DownloadEvent,
): DownloadItem[] {
  switch (event.type) {
    case "started":
      return items.map((item) =>
        item.id === event.data.id
          ? { ...item, totalSize: event.data.totalSize ?? item.totalSize }
          : item,
      );
    case "progress": {
      const data = event.data;
      return items.map((item) =>
        item.id === data.id
          ? {
              ...item,
              progress: data.fraction,
              speed: data.speed,
              eta: data.eta,
              downloadedSize: data.downloaded,
              totalSize: data.total,
            }
          : item,
      );
    }
    case "status":
      return items.map((item) =>
        item.id === event.data.id
          ? { ...item, status: event.data.status }
          : item,
      );
    case "completed":
      return items.map((item) =>
        item.id === event.data.id
          ? {
              ...item,
              status: "completed",
              progress: 100,
              outputPath: event.data.outputPath,
            }
          : item,
      );
    case "failed":
      return items.map((item) =>
        item.id === event.data.id
          ? {
              ...item,
              status: "failed",
              error: event.data.error,
              rawLog: event.data.rawLog,
            }
          : item,
      );
    case "log":
      return items.map((item) => {
        if (item.id !== event.data.id) return item;
        const rawLog = `${item.rawLog}${event.data.line}\n`;
        return {
          ...item,
          rawLog: rawLog.length > 200_000 ? rawLog.slice(-200_000) : rawLog,
        };
      });
    default:
      return items;
  }
}

export const useDownloadStore = create<DownloadState>()((set, get) => ({
  items: [],
  loaded: false,

  load: async () => {
    const items = await api.getDownloads();
    set({ items, loaded: true });
    syncTaskbarProgress(items);
  },

  queue: async (request) => {
    await api.queueDownload(request);
    await get().load();
  },

  queuePlaylist: async (request) => {
    await api.queuePlaylist(request);
    await get().load();
  },

  pause: async (id) => {
    await api.pauseDownload(id);
  },

  resume: async (id) => {
    await api.resumeDownload(id);
  },

  cancel: async (id) => {
    await api.cancelDownload(id);
  },

  pauseMany: async (ids) => {
    if (ids.length > 0) await api.pauseDownloads(ids);
  },

  resumeMany: async (ids) => {
    if (ids.length > 0) await api.resumeDownloads(ids);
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
      syncTaskbarProgress(items);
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

import { create } from "zustand";
import { api, onDownloadEvent } from "@/lib/tauri";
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
  remove: (id: string) => Promise<void>;
  clearFinished: () => Promise<void>;
  startListener: () => Promise<() => void>;
}

function applyEvent(
  items: DownloadItem[],
  event: DownloadEvent,
): DownloadItem[] {
  switch (event.type) {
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
      return items.map((item) =>
        item.id === event.data.id
          ? { ...item, rawLog: `${item.rawLog}${event.data.line}\n` }
          : item,
      );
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

  remove: async (id) => {
    await api.removeDownload(id);
    await get().load();
  },

  clearFinished: async () => {
    await api.clearFinished();
    await get().load();
  },

  startListener: async () => {
    const unlisten = await onDownloadEvent((event) => {
      set((state) => ({ items: applyEvent(state.items, event) }));
    });
    await get().load();
    return unlisten;
  },
}));

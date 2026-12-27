import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppSettings,
  CookieCheck,
  DownloadEvent,
  DownloadItem,
  EngineInstallProgress,
  EngineStatus,
  EngineUpdate,
  MetadataResult,
  PlaylistSyncPreviewOutcome,
  PlaylistSyncReport,
  QueuePlaylistRequest,
  QueueRequest,
} from "./types";

export const api = {
  fetchMetadata: (url: string) =>
    invoke<MetadataResult>("fetch_metadata", { url }),

  cancelFetchMetadata: () => invoke<void>("cancel_fetch_metadata"),

  previewPlaylistSync: (playlistId: string, sourceUrl?: string) =>
    invoke<PlaylistSyncPreviewOutcome>("preview_playlist_sync", {
      playlistId,
      sourceUrl: sourceUrl ?? null,
    }),

  applyPlaylistSync: (token: string) =>
    invoke<PlaylistSyncReport>("apply_playlist_sync", { token }),

  openPath: (path: string) => invoke<void>("open_path", { path }),

  revealPath: (path: string) => invoke<void>("reveal_path", { path }),

  queueDownload: (request: QueueRequest) =>
    invoke<DownloadItem>("queue_download", { request }),

  queuePlaylist: (request: QueuePlaylistRequest) =>
    invoke<DownloadItem[]>("queue_playlist", { request }),

  getDownloads: () => invoke<DownloadItem[]>("get_downloads"),

  pauseDownload: (id: string) => invoke<void>("pause_download", { id }),

  resumeDownload: (id: string) => invoke<void>("resume_download", { id }),

  prioritizeDownload: (id: string) =>
    invoke<DownloadItem>("prioritize_download", { id }),

  reorderQueue: (ids: string[]) =>
    invoke<DownloadItem[]>("reorder_queue", { ids }),

  cancelDownload: (id: string) => invoke<void>("cancel_download", { id }),

  pauseDownloads: (ids: string[]) => invoke<void>("pause_downloads", { ids }),

  resumeDownloads: (ids: string[]) => invoke<void>("resume_downloads", { ids }),

  cancelDownloads: (ids: string[]) => invoke<void>("cancel_downloads", { ids }),

  removeDownload: (id: string) => invoke<void>("remove_download", { id }),

  /** Ids of completed downloads whose output file is missing on disk. */
  missingDownloads: () => invoke<string[]>("missing_downloads"),

  clearFinished: () => invoke<void>("clear_finished"),

  getSettings: () => invoke<AppSettings>("get_settings"),

  saveSettings: (value: AppSettings) =>
    invoke<void>("save_settings", { value }),

  engineStatus: () => invoke<EngineStatus>("engine_status"),

  diagnostics: () => invoke<string>("diagnostics"),

  updateYtDlp: () => invoke<EngineUpdate>("update_ytdlp"),

  testCookieSource: (
    cookiesFile: string | null,
    cookiesBrowser: string | null,
  ) =>
    invoke<CookieCheck>("test_cookie_source", { cookiesFile, cookiesBrowser }),

  installFfmpeg: (force: boolean) =>
    invoke<EngineStatus>("install_ffmpeg", { force }),
};

export async function onDownloadEvent(
  callback: (event: DownloadEvent) => void,
): Promise<UnlistenFn> {
  return listen<DownloadEvent>("download:event", (event) => {
    callback(event.payload);
  });
}

export async function onEngineInstallProgress(
  callback: (event: EngineInstallProgress) => void,
): Promise<UnlistenFn> {
  return listen<EngineInstallProgress>("engine:install-progress", (event) => {
    callback(event.payload);
  });
}

import type { Page } from "@playwright/test";

export const MOCK_VIDEO = {
  id: "dQw4w9WgXcQ",
  title: "Sample Video Title",
  webpageUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  uploader: "Sample Channel",
  duration: 213,
  thumbnail: "",
  isLive: false,
  formats: [
    {
      formatId: "137",
      ext: "mp4",
      height: 1080,
      width: 1920,
      fps: 30,
      vcodec: "avc1",
      acodec: "none",
      quality: "1080p",
      kind: "video",
    },
  ],
  subtitles: [],
};

export interface MockDownload {
  id: string;
  url: string;
  title?: string;
  status: string;
  outputPath?: string;
  createdAt?: string;
  updatedAt?: string;
  playlistIndex?: number;
  playlistTitle?: string;
  queuePriority?: number;
  uploader?: string;
  progress?: number;
  duration?: number;
  thumbnail?: string;
  error?: string;
  rawLog?: string;
}

/**
 * The app talks to the Rust backend through `window.__TAURI_INTERNALS__`.
 * Installing a fake bridge before any app script runs lets Playwright drive
 * the real UI in a plain browser: no Tauri window needed.
 */
export async function installTauriMock(
  page: Page,
  options: {
    completed?: number;
    audio?: number;
    queued?: number;
    playlist?: number;
    queuedPlaylist?: number;
    interrupted?: number;
    failed?: number;
  } = {},
): Promise<void> {
  await page.addInitScript(
    ({
      video,
      completed,
      audio,
      queued,
      playlist,
      queuedPlaylist,
      interrupted,
      failed,
    }) => {
      const downloads: MockDownload[] = [];
      const callbacks = new Map<number, (event: unknown) => void>();
      const eventListeners = new Map<number, (event: unknown) => void>();
      let nextId = 1;

      const settings = {
        downloadDir: "C:\\Users\\test\\Downloads",
        filenamePattern: "{uploader}/{title}",
        playlistFilenamePattern: "{uploader}/{playlist}/{index} - {title}",
        playlistIndexPrefix: true,
        concurrency: 3,
        bandwidthLimit: "",
        proxy: "",
        cookiesFile: "",
        cookiesBrowser: "",
        defaultFormat: {
          kind: "video",
          quality: "best",
          container: "mp4",
          audioFormat: "mp3",
          audioQuality: "best",
          writeSubtitles: false,
          subtitleLangs: [],
          writeThumbnail: false,
          embedMetadata: true,
          sponsorblock: false,
        },
        createM3u8: true,
        theme: "system",
        language: "en",
        closeToTray: false,
        resumeOnLaunch: true,
        autoCheckUpdates: true,
        notifyOnComplete: true,
        notifyOnFailed: true,
      };

      for (let index = 0; index < completed; index += 1) {
        downloads.push({
          id: `seed-${index}`,
          url: "https://www.youtube.com/watch?v=seed",
          title: `Video ${index + 1}`,
          uploader: "Seed Channel",
          duration: 60,
          status: "completed",
          progress: 100,
          totalSize: 1_000_000,
          downloadedSize: 1_000_000,
          format:
            index < audio
              ? { ...settings.defaultFormat, kind: "audio" }
              : settings.defaultFormat,
          outputPath: `C:\\Downloads\\Video ${index + 1}.mp4`,
          createdAt: new Date(
            Date.UTC(2026, 0, 1, 0, 0, completed - index),
          ).toISOString(),
          updatedAt: new Date(
            Date.UTC(2026, 0, 1, 0, 0, completed - index),
          ).toISOString(),
          rawLog: "",
        } as unknown as MockDownload);
      }

      for (let index = 0; index < playlist; index += 1) {
        downloads.push({
          id: `playlist-${index}`,
          url: "https://www.youtube.com/watch?v=playlist",
          title: `Track ${index + 1}`,
          uploader: "Seed Channel",
          duration: 60,
          status: "completed",
          progress: 100,
          totalSize: 2_000_000,
          downloadedSize: 2_000_000,
          format: settings.defaultFormat,
          playlistId: "pl-seed",
          playlistTitle: "Seed Playlist",
          playlistIndex: index + 1,
          outputPath: `C:\\Downloads\\Seed Playlist\\${index + 1}.mp4`,
          createdAt: new Date(
            Date.UTC(2026, 0, 2, 0, 0, playlist - index),
          ).toISOString(),
          updatedAt: new Date(
            Date.UTC(2026, 0, 2, 0, 0, playlist - index),
          ).toISOString(),
          rawLog: "",
        } as unknown as MockDownload);
      }

      for (let index = 0; index < queuedPlaylist; index += 1) {
        downloads.push({
          id: `queued-playlist-${index}`,
          url: "https://www.youtube.com/watch?v=queued-playlist",
          title: `Queued Track ${index + 1}`,
          uploader: "Seed Channel",
          duration: 60,
          status: "queued",
          progress: 0,
          totalSize: 2_000_000,
          downloadedSize: 0,
          format: settings.defaultFormat,
          playlistId: "pl-queued",
          playlistTitle: "Queued Playlist",
          playlistIndex: index + 1,
          createdAt: new Date(
            Date.UTC(2026, 0, 3, 0, 0, index + 1),
          ).toISOString(),
          updatedAt: new Date(
            Date.UTC(2026, 0, 3, 0, 0, index + 1),
          ).toISOString(),
          rawLog: "",
        } as unknown as MockDownload);
      }

      for (let index = 0; index < interrupted; index += 1) {
        downloads.push({
          id: `interrupted-${index}`,
          url: "https://www.youtube.com/watch?v=interrupted",
          title: `Resumed ${index + 1}`,
          uploader: "Seed Channel",
          duration: 60,
          status: "queued",
          progress: 42,
          totalSize: 1_000_000,
          downloadedSize: 420_000,
          format: settings.defaultFormat,
          interrupted: true,
          createdAt: new Date(
            Date.UTC(2026, 0, 4, 0, 0, index + 1),
          ).toISOString(),
          updatedAt: new Date(
            Date.UTC(2026, 0, 4, 0, 0, index + 1),
          ).toISOString(),
          rawLog: "",
        } as unknown as MockDownload);
      }

      for (let index = 0; index < failed; index += 1) {
        const error =
          "ERROR: [youtube] failed: Video unavailable. This video is not available";
        downloads.push({
          id: `failed-${index}`,
          url: "https://www.youtube.com/watch?v=failed",
          title: `Failed ${index + 1}`,
          uploader: "Seed Channel",
          duration: 60,
          status: "failed",
          progress: 0,
          totalSize: 1_000_000,
          downloadedSize: 0,
          format: settings.defaultFormat,
          error,
          rawLog: error,
          createdAt: new Date(
            Date.UTC(2026, 0, 5, 0, 0, failed - index),
          ).toISOString(),
          updatedAt: new Date(
            Date.UTC(2026, 0, 5, 0, 0, failed - index),
          ).toISOString(),
        } as unknown as MockDownload);
      }

      for (let index = 0; index < queued; index += 1) {
        downloads.push({
          id: `queued-${index}`,
          url: "https://www.youtube.com/watch?v=queued",
          title: `Queued ${index + 1}`,
          uploader: "Seed Channel",
          duration: 60,
          status: "queued",
          progress: 0,
          totalSize: 1_000_000,
          downloadedSize: 0,
          format: settings.defaultFormat,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          rawLog: "",
        } as unknown as MockDownload);
      }

      const setStatus = (id: string, status: string) => {
        const item = downloads.find((entry) => entry.id === id);
        if (!item) return;
        item.status = status;
        window.__emit({ type: "status", data: { id, status } });
      };

      const bulkStatus = (
        args: Record<string, unknown> | undefined,
        from: string[],
        to: string,
      ) => {
        for (const id of (args?.ids as string[] | undefined) ?? []) {
          const item = downloads.find((entry) => entry.id === id);
          if (item && from.includes(item.status)) setStatus(id, to);
        }
        return null;
      };

      const responses: Record<
        string,
        (args?: Record<string, unknown>) => unknown
      > = {
        // The real backend lists rows newest first; mirror that here so
        // ordering bugs show up in tests.
        get_downloads: () =>
          [...downloads].sort((a, b) =>
            String(b.createdAt).localeCompare(String(a.createdAt)),
          ),
        get_settings: () => settings,
        save_settings: (args) => {
          (
            window as unknown as { __lastSavedSettings?: unknown }
          ).__lastSavedSettings = args?.value;
          return null;
        },
        diagnostics: () => "# Media Downloader diagnostics\n\n- App: 0.4.0\n",
        test_cookie_source: (args) => {
          const state = window as unknown as {
            __mockCookieCheck?: unknown;
            __lastCookieTest?: unknown;
          };
          state.__lastCookieTest = args;
          return (
            state.__mockCookieCheck ?? {
              status: "locked",
              source: "browser",
              detail:
                "ERROR: Could not copy Chrome cookie database. See https://github.com/yt-dlp/yt-dlp/issues/7271",
            }
          );
        },
        engine_status: () => {
          const state = window as unknown as { __mockNoFfmpeg?: boolean };
          return {
            ytDlp: "C:\\bin\\yt-dlp.exe",
            ffmpeg: state.__mockNoFfmpeg ? undefined : "C:\\bin\\ffmpeg.exe",
            jsRuntime: "C:\\Program Files\\nodejs\\node.exe",
            jsRuntimeName: "node",
            ytDlpVersion: "2026.10.26",
            ffmpegVersion: state.__mockNoFfmpeg ? undefined : "9.1",
            jsRuntimeVersion: "v24.0.0",
          };
        },
        update_ytdlp: () => ({
          version: "2026.11.27",
          message: "yt-dlp is up to date (2026.11.27)",
        }),
        install_ffmpeg: () => ({
          ytDlp: "C:\\bin\\yt-dlp.exe",
          ffmpeg: "C:\\bin\\ffmpeg.exe",
          jsRuntime: "C:\\Program Files\\nodejs\\node.exe",
          jsRuntimeName: "node",
          ytDlpVersion: "2026.10.26",
          ffmpegVersion: "6.1.1",
          jsRuntimeVersion: "v24.0.0",
        }),
        // Updates are opt-in in tests: a spec sets window.__mockUpdate before
        // the app loads to make a release available.
        check: () => {
          const state = window as unknown as {
            __mockUpdate?: unknown;
            __mockUpdateError?: boolean;
          };
          if (state.__mockUpdateError) throw new Error("network is down");
          return state.__mockUpdate ?? null;
        },
        download: () => 1,
        install: () => {
          (
            window as unknown as { __updateInstalled?: boolean }
          ).__updateInstalled = true;
          return null;
        },
        restart: () => null,
        fetch_metadata: () => ({ video }),
        cancel_fetch_metadata: () => null,
        open_path: (args) => {
          const state = window as unknown as { __openedPaths?: string[] };
          state.__openedPaths = [
            ...(state.__openedPaths ?? []),
            String(args?.path ?? ""),
          ];
          return null;
        },
        reveal_path: () => null,
        open_releases_page: () => {
          (
            window as unknown as { __openedReleasesPage?: boolean }
          ).__openedReleasesPage = true;
          return null;
        },
        queue_download: (args) => {
          const request = (args?.request ?? {}) as {
            url?: string;
            title?: string;
            thumbnail?: string;
            uploader?: string;
            duration?: number;
            format?: typeof settings.defaultFormat;
            playlistId?: string;
            playlistIndex?: number;
            playlistTitle?: string;
          };
          const state = window as unknown as { __queueRequests?: unknown[] };
          state.__queueRequests = [...(state.__queueRequests ?? []), request];
          const item: MockDownload = {
            id: `item-${nextId}`,
            url: request.url ?? video.webpageUrl,
            title: request.title ?? video.title,
            thumbnail: request.thumbnail ?? "",
            uploader: request.uploader ?? video.uploader,
            duration: request.duration ?? video.duration,
            status: "queued",
            progress: 0,
            totalSize: 1_000_000,
            downloadedSize: 0,
            format: request.format ?? settings.defaultFormat,
            interrupted: false,
            playlistId: request.playlistId,
            playlistIndex: request.playlistIndex,
            playlistTitle: request.playlistTitle,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            rawLog: "",
          } as unknown as MockDownload;
          nextId += 1;
          downloads.push(item);
          return item;
        },
        queue_playlist: (args) => {
          const request = (args?.request ?? {}) as {
            playlistId?: string;
            playlistTitle?: string;
            format?: typeof settings.defaultFormat;
            items?: Array<{
              url?: string;
              title?: string;
              thumbnail?: string;
              uploader?: string;
              duration?: number;
              index?: number;
            }>;
          };
          const state = window as unknown as {
            __queuePlaylistRequests?: unknown[];
          };
          state.__queuePlaylistRequests = [
            ...(state.__queuePlaylistRequests ?? []),
            request,
          ];
          return (request.items ?? []).map((entry) => {
            const item: MockDownload = {
              id: `item-${nextId}`,
              url: entry.url ?? "",
              title: entry.title,
              uploader: entry.uploader,
              status: "queued",
              progress: 0,
              format: request.format ?? settings.defaultFormat,
              playlistId: request.playlistId,
              playlistTitle: request.playlistTitle,
              playlistIndex: entry.index,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              rawLog: "",
            } as unknown as MockDownload;
            nextId += 1;
            downloads.push(item);
            return item;
          });
        },
        preview_playlist_sync: async (args) => {
          const state = window as unknown as {
            __syncPreviewRequests?: Array<{
              playlistId?: string;
              sourceUrl?: string | null;
            }>;
            __mockSyncConfig?: {
              requiresSourceUrl?: boolean;
              suggestedUrl?: string | null;
              preview?: Record<string, unknown>;
              previewError?: string;
              previewDelayMs?: number;
            };
          };
          state.__syncPreviewRequests = [
            ...(state.__syncPreviewRequests ?? []),
            {
              playlistId: args?.playlistId as string | undefined,
              sourceUrl: (args?.sourceUrl as string | null | undefined) ?? null,
            },
          ];
          const config = state.__mockSyncConfig;
          if (config?.previewDelayMs) {
            await new Promise((resolve) =>
              setTimeout(resolve, config.previewDelayMs),
            );
          }
          if (config?.previewError) throw new Error(config.previewError);
          if (config?.requiresSourceUrl && !args?.sourceUrl) {
            return {
              status: "needsSourceUrl",
              playlistId: String(args?.playlistId ?? "pl-seed"),
              suggestedUrl: config.suggestedUrl ?? null,
            };
          }
          return {
            status: "ready",
            preview: config?.preview ?? {
              token: "mock-sync-token",
              playlistId: String(args?.playlistId ?? "pl-seed"),
              playlistTitle: "Seed Playlist",
              profiles: [],
              counts: {
                additions: 0,
                restorations: 0,
                renames: 0,
                removals: 0,
              },
              upToDate: true,
            },
          };
        },
        apply_playlist_sync: (args) => {
          const state = window as unknown as {
            __syncApplyTokens?: string[];
            __mockSyncConfig?: {
              apply?: Record<string, unknown>;
              applyError?: string;
            };
          };
          state.__syncApplyTokens = [
            ...(state.__syncApplyTokens ?? []),
            String(args?.token ?? ""),
          ];
          const config = state.__mockSyncConfig;
          if (config?.applyError) throw new Error(config.applyError);
          return (
            config?.apply ?? {
              playlistTitle: "Seed Playlist",
              moved: 0,
              trashed: 0,
              queued: 0,
              warnings: [],
            }
          );
        },
        pause_download: () => null,
        resume_download: (args) => {
          const item = downloads.find((entry) => entry.id === args?.id);
          if (item && ["paused", "failed", "cancelled"].includes(item.status)) {
            item.status = "queued";
            item.error = undefined;
            item.rawLog = "";
          }
          return item ?? null;
        },
        prioritize_download: (args) => {
          const state = window as unknown as {
            __mockPrioritizeError?: boolean;
          };
          if (state.__mockPrioritizeError) {
            throw new Error("Only queued downloads can be moved next");
          }
          const item = downloads.find((entry) => entry.id === args?.id);
          if (!item) throw new Error("download not found");
          if (item.status !== "queued") {
            throw new Error("only queued downloads can be moved next");
          }
          const highest = downloads
            .filter((entry) => entry.status === "queued")
            .reduce((max, entry) => Math.max(max, entry.queuePriority ?? 0), 0);
          item.queuePriority = highest + 1;
          return item;
        },
        reorder_queue: (args) => {
          const state = window as unknown as {
            __mockReorderError?: boolean;
            __reorderRequests?: string[][];
          };
          const ids = (args?.ids as string[] | undefined) ?? [];
          state.__reorderRequests = [
            ...(state.__reorderRequests ?? []),
            [...ids],
          ];
          if (state.__mockReorderError) {
            throw new Error("Could not reorder the queue");
          }
          const seen = new Set<string>();
          for (const id of ids) {
            if (seen.has(id)) {
              throw new Error("duplicate download id in queue order");
            }
            seen.add(id);
            const item = downloads.find((entry) => entry.id === id);
            if (!item) throw new Error("download not found");
            if (item.status !== "queued") {
              throw new Error("only queued downloads can be reordered");
            }
          }
          const byPriority = (a: MockDownload, b: MockDownload) => {
            const priority = (b.queuePriority ?? 0) - (a.queuePriority ?? 0);
            if (priority !== 0) return priority;
            const created = String(a.createdAt ?? "").localeCompare(
              String(b.createdAt ?? ""),
            );
            if (created !== 0) return created;
            return (
              Number(a.playlistIndex ?? Number.MAX_SAFE_INTEGER) -
              Number(b.playlistIndex ?? Number.MAX_SAFE_INTEGER)
            );
          };
          const requested = ids.map((id) =>
            downloads.find((entry) => entry.id === id),
          ) as MockDownload[];
          const remaining = downloads
            .filter((entry) => entry.status === "queued" && !seen.has(entry.id))
            .sort(byPriority);
          const order = [...requested, ...remaining];
          const total = order.length;
          const changed: MockDownload[] = [];
          for (const [index, item] of order.entries()) {
            const nextPriority = total - index;
            if ((item.queuePriority ?? 0) !== nextPriority) {
              item.queuePriority = nextPriority;
              item.updatedAt = new Date().toISOString();
              changed.push({ ...item });
            }
          }
          return changed;
        },
        cancel_download: () => null,
        pause_downloads: (args) =>
          bulkStatus(args, ["queued", "downloading"], "paused"),
        resume_downloads: (args) =>
          bulkStatus(args, ["paused", "failed", "cancelled"], "queued"),
        cancel_downloads: (args) =>
          bulkStatus(args, ["queued", "downloading", "paused"], "cancelled"),
        // plugin-dialog's confirm() sends a "message" command and compares
        // the clicked label with the Ok label.
        message: (args) => {
          const state = window as unknown as {
            __lastMessage?: { message?: string; title?: string };
            __mockMessageResponse?: string;
          };
          state.__lastMessage = args as { message?: string; title?: string };
          return state.__mockMessageResponse ?? "Ok";
        },
        // plugin-notification asks before showing a desktop notification.
        is_permission_granted: () => true,
        request_permission: () => "granted",
        remove_download: (args) => {
          const index = downloads.findIndex((item) => item.id === args?.id);
          if (index >= 0) downloads.splice(index, 1);
          return null;
        },
        missing_downloads: () => {
          const state = window as unknown as { __missingDownloads?: string[] };
          return state.__missingDownloads ?? [];
        },
        clear_finished: (args) => {
          // Honour ids when given; otherwise clear every finished row.
          const ids = args?.ids as string[] | undefined;
          for (let index = downloads.length - 1; index >= 0; index -= 1) {
            const status = downloads[index].status;
            const finished =
              status === "completed" ||
              status === "failed" ||
              status === "cancelled";
            if (finished && (!ids || ids.includes(downloads[index].id))) {
              downloads.splice(index, 1);
            }
          }
          return null;
        },
      };

      // Test-only handles; see tests/e2e/global.d.ts.
      window.__downloads = downloads;
      window.__emit = (payload: unknown) => {
        for (const handler of eventListeners.values()) {
          handler({ payload });
        }
      };

      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "plugin:event|listen") {
            const id = nextId;
            nextId += 1;
            const handler = callbacks.get((args?.handler as number) ?? -1);
            if (handler) {
              eventListeners.set(id, handler);
            }
            return id;
          }
          if (cmd === "plugin:event|unlisten") {
            return null;
          }
          const key = cmd.replace(/^plugin:[a-z-]+\|/, "");
          const handler = responses[key];
          if (!handler) {
            throw new Error(`unmocked command: ${key}`);
          }
          return handler(args);
        },
        transformCallback: (callback: (event: unknown) => void) => {
          const id = nextId;
          nextId += 1;
          callbacks.set(id, callback);
          return id;
        },
        unregisterCallback: (id: number) => {
          callbacks.delete(id);
        },
        convertFileSrc: (path: string) => path,
      };

      // @tauri-apps/api/event registers and removes handlers through this
      // separate global, not through __TAURI_INTERNALS__.
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: (_event: string, id: number) => {
          eventListeners.delete(id);
        },
      };
    },
    {
      video: MOCK_VIDEO,
      completed: options.completed ?? 0,
      audio: options.audio ?? 0,
      queued: options.queued ?? 0,
      playlist: options.playlist ?? 0,
      queuedPlaylist: options.queuedPlaylist ?? 0,
      interrupted: options.interrupted ?? 0,
      failed: options.failed ?? 0,
    },
  );
}

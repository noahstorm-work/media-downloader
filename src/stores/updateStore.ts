import { create } from "zustand";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "current"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "error";

export type UpdateErrorStage = "check" | "download" | "install";

export interface AvailableRelease {
  version: string;
  currentVersion: string;
  notes: string | null;
  date: string | null;
}

interface UpdateState {
  status: UpdateStatus;
  release: AvailableRelease | null;
  /** Download completion, 0-100. Null when the server sends no length. */
  progress: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  error: string | null;
  /** Which action failed, so Retry repeats the right step. */
  errorStage: UpdateErrorStage | null;
  checkedAt: number | null;
  /** Set when the user closes the startup banner for this release. */
  dismissed: boolean;
  check: (options?: { silent?: boolean }) => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  retry: () => Promise<void>;
  dismiss: () => void;
  reset: () => void;
}

// The plugin hands out a resource handle, so the pending release lives outside
// the store. React state only mirrors what the UI needs to render.
let pending: Update | null = null;
let inflight: Promise<void> | null = null;

function messageOf(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

export const useUpdateStore = create<UpdateState>()((set, get) => ({
  status: "idle",
  release: null,
  progress: null,
  downloadedBytes: 0,
  totalBytes: null,
  error: null,
  errorStage: null,
  checkedAt: null,
  dismissed: false,

  check: async ({ silent = false } = {}) => {
    if (inflight) return inflight;
    // Never throw away an update that is already downloaded.
    const status = get().status;
    if (
      status === "downloading" ||
      status === "ready" ||
      status === "installing"
    ) {
      return;
    }

    inflight = (async () => {
      set({
        status: "checking",
        error: null,
        errorStage: null,
        dismissed: false,
      });
      try {
        await pending?.close().catch(() => undefined);
        pending = null;
        const update = await check({ timeout: 15_000 });
        if (update) {
          pending = update;
          set({
            status: "available",
            release: {
              version: update.version,
              currentVersion: update.currentVersion,
              notes: update.body ?? null,
              date: update.date ?? null,
            },
            progress: null,
            downloadedBytes: 0,
            totalBytes: null,
            checkedAt: Date.now(),
          });
        } else {
          set({ status: "current", release: null, checkedAt: Date.now() });
        }
      } catch (error) {
        // A failed background check is silent: being offline at launch should
        // not greet the user with an error. A manual check reports it.
        set({
          status: silent ? "idle" : "error",
          error: messageOf(error),
          errorStage: "check",
          checkedAt: Date.now(),
        });
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  },

  download: async () => {
    if (!pending) return;
    const update = pending;
    set({
      status: "downloading",
      progress: null,
      downloadedBytes: 0,
      totalBytes: null,
      error: null,
      errorStage: null,
    });
    try {
      await update.download((event) => {
        if (event.event === "Started") {
          const total = event.data.contentLength ?? null;
          set({ totalBytes: total, progress: total ? 0 : null });
        } else if (event.event === "Progress") {
          const { downloadedBytes, totalBytes } = get();
          const next = downloadedBytes + event.data.chunkLength;
          set({
            downloadedBytes: next,
            progress:
              totalBytes && totalBytes > 0
                ? Math.min(100, Math.round((next / totalBytes) * 100))
                : null,
          });
        }
      });
      set({ status: "ready", progress: 100, errorStage: null });
    } catch (error) {
      set({
        status: "error",
        error: messageOf(error),
        errorStage: "download",
      });
    }
  },

  install: async () => {
    if (!pending) return;
    set({ status: "installing", error: null, errorStage: null });
    try {
      // Windows launches the installer and exits the app. macOS and Linux
      // replace the bundle in place, so the app has to restart itself.
      await pending.install();
      await relaunch();
    } catch (error) {
      set({
        status: "error",
        error: messageOf(error),
        errorStage: "install",
      });
    }
  },

  retry: async () => {
    const stage = get().errorStage;
    if (stage === "download") return get().download();
    if (stage === "install") return get().install();
    return get().check();
  },

  dismiss: () => set({ dismissed: true }),

  reset: () => {
    pending = null;
    inflight = null;
    set({
      status: "idle",
      release: null,
      progress: null,
      downloadedBytes: 0,
      totalBytes: null,
      error: null,
      errorStage: null,
      checkedAt: null,
      dismissed: false,
    });
  },
}));

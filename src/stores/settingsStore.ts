import { create } from "zustand";
import { toast } from "sonner";
import { api } from "@/lib/tauri";
import i18n from "@/lib/i18n";
import {
  DEFAULT_FILENAME_PATTERN,
  DEFAULT_PLAYLIST_FILENAME_PATTERN,
} from "@/lib/paths";
import { DEFAULT_FORMAT, type AppSettings } from "@/lib/types";

export const FALLBACK_SETTINGS: AppSettings = {
  downloadDir: "",
  filenamePattern: DEFAULT_FILENAME_PATTERN,
  playlistFilenamePattern: DEFAULT_PLAYLIST_FILENAME_PATTERN,
  playlistIndexPrefix: true,
  concurrency: 3,
  bandwidthLimit: "",
  proxy: "",
  cookiesFile: "",
  cookiesBrowser: "",
  defaultFormat: DEFAULT_FORMAT,
  createM3u8: true,
  theme: "system",
  language: "en",
  closeToTray: false,
  resumeOnLaunch: true,
  autoCheckUpdates: true,
  notifyOnComplete: true,
  notifyOnFailed: true,
};

let inflight: Promise<AppSettings> | null = null;

/** Settings are small and flat, so a serialized comparison is enough. */
const signature = (settings: AppSettings) => JSON.stringify(settings);

interface SettingsState {
  settings: AppSettings;
  /** Last persisted values, used to show whether there are unsaved edits. */
  saved: AppSettings;
  dirty: boolean;
  loaded: boolean;
  load: () => Promise<AppSettings>;
  update: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
  save: (options?: {
    action?: { label: string; onClick: () => void };
  }) => Promise<boolean>;
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  settings: FALLBACK_SETTINGS,
  saved: FALLBACK_SETTINGS,
  dirty: false,
  loaded: false,

  load: async () => {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const settings = await api.getSettings();
        set({ settings, saved: settings, dirty: false, loaded: true });
        return settings;
      } catch {
        // Keep the fallback values; the caller decides whether to show a toast.
        set({ loaded: true });
        inflight = null;
        return get().settings;
      }
    })();
    return inflight;
  },

  update: (key, value) => {
    set((state) => {
      const settings = { ...state.settings, [key]: value };
      return {
        settings,
        dirty: signature(settings) !== signature(state.saved),
      };
    });
  },

  save: async (options) => {
    const next = get().settings;
    try {
      await api.saveSettings(next);
      // "system" means "let the language detector decide", which i18next
      // expresses as an undefined language.
      await i18n.changeLanguage(
        next.language === "system" ? undefined : next.language,
      );
      // A field may have changed while the save was in flight; only clear the
      // indicator when the current values are the ones that were persisted.
      set({
        saved: next,
        dirty: signature(get().settings) !== signature(next),
      });
      toast.success(
        i18n.t("settings.toasts.saved"),
        options?.action ? { action: options.action } : undefined,
      );
      return true;
    } catch (error) {
      toast.error(i18n.t("settings.toasts.saveFailed"), {
        description: String(error),
      });
      return false;
    }
  },
}));

/** Load the persisted settings once, shared by every consumer. */
export async function loadAppSettings(): Promise<AppSettings> {
  return useSettingsStore.getState().load();
}

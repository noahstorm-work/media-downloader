import { create } from "zustand";
import { toast } from "sonner";
import { api } from "@/lib/tauri";
import i18n from "@/lib/i18n";
import { DEFAULT_FORMAT, type AppSettings } from "@/lib/types";

export const FALLBACK_SETTINGS: AppSettings = {
  downloadDir: "",
  filenamePattern: "{uploader}/{title}",
  playlistFilenamePattern: "{uploader}/{playlist}/{index} - {title}",
  playlistIndexPrefix: true,
  concurrency: 3,
  bandwidthLimit: "",
  proxy: "",
  defaultFormat: DEFAULT_FORMAT,
  createM3u8: true,
  theme: "system",
  language: "en",
};

let inflight: Promise<AppSettings> | null = null;

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  load: () => Promise<AppSettings>;
  update: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
  save: () => Promise<boolean>;
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  settings: FALLBACK_SETTINGS,
  loaded: false,

  load: async () => {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const settings = await api.getSettings();
        set({ settings, loaded: true });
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
    set((state) => ({ settings: { ...state.settings, [key]: value } }));
  },

  save: async () => {
    const next = get().settings;
    try {
      await api.saveSettings(next);
      await i18n.changeLanguage(next.language);
      toast.success("Settings saved.");
      return true;
    } catch (error) {
      toast.error("Could not save settings.", { description: String(error) });
      return false;
    }
  },
}));

/** Load the persisted settings once, shared by every consumer. */
export async function loadAppSettings(): Promise<AppSettings> {
  return useSettingsStore.getState().load();
}

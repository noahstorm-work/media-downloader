import { create } from "zustand";
import {
  loadFormatPreference,
  saveFormatPreference,
} from "@/lib/formatPreference";
import i18n from "@/lib/i18n";
import { api } from "@/lib/tauri";
import {
  DEFAULT_FORMAT,
  type FormatSelection,
  type MetadataResult,
} from "@/lib/types";

interface MetadataState {
  url: string;
  loading: boolean;
  result: MetadataResult | null;
  error: string | null;
  format: FormatSelection;
  selected: Set<number>;
  setUrl: (url: string) => void;
  setFormat: (format: FormatSelection) => void;
  setSelected: (
    selected: Set<number> | ((current: Set<number>) => Set<number>),
  ) => void;
  fetch: (input?: string) => Promise<void>;
  cancel: () => Promise<void>;
  reset: () => void;
}

// A newer lookup (or a cancel) bumps this so a late response from the old one
// can never overwrite the current state.
let requestSeq = 0;

export const useMetadataStore = create<MetadataState>()((set, get) => ({
  url: "",
  loading: false,
  result: null,
  error: null,
  // Start from the last video/audio choice so a favourite bitrate sticks.
  format: { ...DEFAULT_FORMAT, ...loadFormatPreference() },
  selected: new Set<number>(),

  setUrl: (url) => set({ url, error: null }),
  setFormat: (format) => {
    saveFormatPreference(format);
    set({ format });
  },
  setSelected: (selected) =>
    set((state) => ({
      selected:
        typeof selected === "function" ? selected(state.selected) : selected,
    })),

  fetch: async (input) => {
    const url = (input ?? get().url).trim();
    if (!url) {
      set({ error: i18n.t("home.errors.emptyUrl") });
      return;
    }

    // Stop any lookup that is still running for the previous link so two
    // yt-dlp processes never compete for the same tab.
    try {
      await api.cancelFetchMetadata();
    } catch {
      // No lookup was in flight.
    }

    const seq = ++requestSeq;
    set({ url, loading: true, error: null, result: null });

    try {
      const result = await api.fetchMetadata(url);
      if (seq !== requestSeq) return;
      set({
        result,
        loading: false,
        selected:
          "playlist" in result
            ? new Set(result.playlist.items.map((item) => item.index))
            : new Set<number>(),
      });
    } catch (error) {
      if (seq !== requestSeq) return;
      set({ loading: false, error: String(error) });
    }
  },

  cancel: async () => {
    requestSeq += 1;
    set({ loading: false, result: null, selected: new Set<number>() });
    try {
      await api.cancelFetchMetadata();
    } catch {
      // The lookup may have finished just before the click; nothing to do.
    }
  },

  reset: () => {
    requestSeq += 1;
    set({
      url: "",
      loading: false,
      result: null,
      error: null,
      selected: new Set<number>(),
    });
  },
}));

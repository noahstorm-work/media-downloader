import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * Library favorites are a local convenience, not part of the download record:
 * they live in localStorage so starring a file never touches the database or
 * the engine.
 */
export const FAVORITES_STORAGE_KEY = "media-downloader:favorites";

interface FavoritesState {
  ids: string[];
  toggle: (id: string) => void;
}

export const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set) => ({
      ids: [],
      toggle: (id) =>
        set((state) => ({
          ids: state.ids.includes(id)
            ? state.ids.filter((current) => current !== id)
            : [...state.ids, id],
        })),
    }),
    { name: FAVORITES_STORAGE_KEY, version: 1 },
  ),
);

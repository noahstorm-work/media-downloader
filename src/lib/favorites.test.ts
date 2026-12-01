import { beforeEach, describe, expect, it } from "vitest";
import { FAVORITES_STORAGE_KEY, useFavoritesStore } from "./favorites";

const ids = () => useFavoritesStore.getState().ids;

describe("favorites store", () => {
  beforeEach(() => {
    localStorage.clear();
    useFavoritesStore.setState({ ids: [] });
  });

  it("adds a favorite on the first toggle and removes it on the next", () => {
    const { toggle } = useFavoritesStore.getState();

    toggle("video-1");
    expect(ids()).toEqual(["video-1"]);

    toggle("video-2");
    expect(ids()).toEqual(["video-1", "video-2"]);

    toggle("video-1");
    expect(ids()).toEqual(["video-2"]);
  });

  it("writes the list to localStorage so favorites survive a restart", () => {
    useFavoritesStore.getState().toggle("video-7");

    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? "{}").state.ids).toEqual(["video-7"]);
  });
});

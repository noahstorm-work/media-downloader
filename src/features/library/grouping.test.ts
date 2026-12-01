import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type DownloadItem } from "@/lib/types";
import { groupPlaylistItems, sortPlaylistGroups } from "./grouping";

let sequence = 0;

const item = (overrides: Partial<DownloadItem> = {}): DownloadItem => {
  sequence += 1;
  const stamp = new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString();
  return {
    id: `item-${sequence}`,
    url: `https://example.com/watch?v=${sequence}`,
    title: `Item ${sequence}`,
    status: "completed",
    progress: 100,
    totalSize: 1_000,
    format: DEFAULT_FORMAT,
    createdAt: stamp,
    updatedAt: stamp,
    interrupted: false,
    rawLog: "",
    ...overrides,
  };
};

const track = (index: number, overrides: Partial<DownloadItem> = {}) =>
  item({
    title: `Track ${index}`,
    playlistId: "pl-1",
    playlistTitle: "Road trip",
    playlistIndex: index,
    ...overrides,
  });

describe("groupPlaylistItems", () => {
  it("folds a playlist into one folder in playlist order", () => {
    const { playlists, singles } = groupPlaylistItems([
      track(3),
      track(1),
      track(2),
    ]);

    expect(singles).toEqual([]);
    expect(playlists).toHaveLength(1);
    expect(playlists[0].title).toBe("Road trip");
    expect(playlists[0].items.map((entry) => entry.title)).toEqual([
      "Track 1",
      "Track 2",
      "Track 3",
    ]);
  });

  it("keeps loose files out of the folders", () => {
    const loose = item({ title: "Single video" });

    const { playlists, singles } = groupPlaylistItems([loose, track(1)]);

    expect(singles).toEqual([loose]);
    expect(playlists).toHaveLength(1);
    expect(playlists[0].totalSize).toBe(1_000);
  });

  it("does not merge two playlists with the same title", () => {
    const first = track(1);
    const second = track(1, { playlistId: "pl-2" });

    const { playlists } = groupPlaylistItems([first, second]);

    expect(playlists).toHaveLength(2);
  });

  it("falls back to the playlist title when the id is missing", () => {
    const legacy = item({
      title: "Old track",
      playlistId: undefined,
      playlistTitle: "Old playlist",
    });

    const { playlists, singles } = groupPlaylistItems([legacy]);

    expect(singles).toEqual([]);
    expect(playlists[0].title).toBe("Old playlist");
  });

  it("uses the first available thumbnail for the folder", () => {
    const withThumb = track(2, { thumbnail: "https://img/2.jpg" });
    const noThumb = track(1, { thumbnail: undefined });

    const { playlists } = groupPlaylistItems([noThumb, withThumb]);

    expect(playlists[0].thumbnail).toBe("https://img/2.jpg");
  });
});

describe("sortPlaylistGroups", () => {
  const groups = groupPlaylistItems([
    track(1, { playlistId: "pl-a", playlistTitle: "Alpha", totalSize: 1 }),
    track(1, { playlistId: "pl-b", playlistTitle: "Beta", totalSize: 3 }),
    track(1, { playlistId: "pl-c", playlistTitle: "Gamma", totalSize: 2 }),
  ]).playlists;

  it("sorts folders by name", () => {
    expect(sortPlaylistGroups(groups, "name").map((g) => g.title)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);
  });

  it("sorts folders by size, largest first", () => {
    expect(sortPlaylistGroups(groups, "size").map((g) => g.title)).toEqual([
      "Beta",
      "Gamma",
      "Alpha",
    ]);
  });
});

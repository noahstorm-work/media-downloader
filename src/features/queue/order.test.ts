import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type DownloadItem } from "@/lib/types";
import {
  moveQueuedId,
  moveQueuedItem,
  moveQueuedItemTo,
  orderActive,
  orderFinished,
  queuedIdsInOrder,
} from "./order";

let sequence = 0;

const item = (overrides: Partial<DownloadItem> = {}): DownloadItem => {
  sequence += 1;
  return {
    id: `item-${sequence}`,
    url: `https://example.com/watch?v=${sequence}`,
    status: "queued",
    progress: 0,
    format: DEFAULT_FORMAT,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
    interrupted: false,
    rawLog: "",
    ...overrides,
  };
};

const playlist = (index: number, overrides: Partial<DownloadItem> = {}) =>
  item({
    title: `Track ${index}`,
    playlistId: "pl-1",
    playlistTitle: "A playlist",
    playlistIndex: index,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    ...overrides,
  });

const titles = (items: DownloadItem[]) => items.map((entry) => entry.title);

describe("orderActive", () => {
  it("keeps a playlist in queue order even when it arrives newest first", () => {
    // The backend lists rows newest first, which used to invert playlists.
    const stored = [playlist(3), playlist(2), playlist(1)];

    expect(titles(orderActive(stored))).toEqual([
      "Track 1",
      "Track 2",
      "Track 3",
    ]);
  });

  it("puts the downloading item above queued and paused ones", () => {
    const stored = [
      playlist(1, { status: "paused" }),
      playlist(2, { status: "queued" }),
      playlist(3, { status: "downloading" }),
    ];

    expect(titles(orderActive(stored))).toEqual([
      "Track 3",
      "Track 2",
      "Track 1",
    ]);
  });

  it("ignores finished rows", () => {
    const stored = [
      playlist(1, { status: "completed" }),
      playlist(2, { status: "queued" }),
    ];

    expect(titles(orderActive(stored))).toEqual(["Track 2"]);
  });

  it("puts prioritized queued rows first and keeps equal priorities oldest first", () => {
    const stored = [
      playlist(1),
      playlist(2, { queuePriority: 2 }),
      playlist(3, { queuePriority: 1 }),
      playlist(4, { queuePriority: 2 }),
    ];

    expect(titles(orderActive(stored))).toEqual([
      "Track 2",
      "Track 4",
      "Track 3",
      "Track 1",
    ]);
  });

  it("keeps a running download above prioritized queued rows", () => {
    const stored = [
      playlist(1, { queuePriority: 9 }),
      playlist(2, { status: "downloading" }),
    ];

    expect(titles(orderActive(stored))).toEqual(["Track 2", "Track 1"]);
  });

  it("ignores priority for paused rows", () => {
    const stored = [
      playlist(1, { status: "paused", queuePriority: 0 }),
      playlist(2, { status: "paused", queuePriority: 8 }),
      playlist(3, { queuePriority: 1 }),
      playlist(4, { queuePriority: 2 }),
    ];

    expect(titles(orderActive(stored))).toEqual([
      "Track 4",
      "Track 3",
      "Track 1",
      "Track 2",
    ]);
  });
});

describe("queue reordering", () => {
  it("lists only queued rows in scheduler order", () => {
    const stored = [
      playlist(4, { status: "downloading" }),
      playlist(3, { queuePriority: 1 }),
      playlist(2, { queuePriority: 5 }),
      playlist(1, { status: "paused" }),
    ];
    expect(queuedIdsInOrder(stored)).toEqual([stored[2].id, stored[1].id]);
  });

  it("moves queued ids up and down and ignores no-op moves", () => {
    expect(moveQueuedId(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveQueuedId(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(moveQueuedId(["a", "b"], "a", -5)).toBeNull();
    expect(moveQueuedId(["a", "b"], "a", 1)).toEqual(["b", "a"]);
    expect(moveQueuedId(["a", "b"], "missing", 0)).toBeNull();
  });

  it("moves an item one row and relative to a drop target", () => {
    const stored = [playlist(1), playlist(2), playlist(3)];
    expect(moveQueuedItem(stored, stored[1].id, "up")).toEqual([
      stored[1].id,
      stored[0].id,
      stored[2].id,
    ]);
    expect(moveQueuedItem(stored, stored[0].id, "down")).toEqual([
      stored[1].id,
      stored[0].id,
      stored[2].id,
    ]);
    expect(moveQueuedItem(stored, stored[0].id, "up")).toBeNull();
    expect(moveQueuedItem(stored, stored[2].id, "down")).toBeNull();
    expect(moveQueuedItemTo(stored, stored[0].id, stored[2].id)).toEqual([
      stored[1].id,
      stored[2].id,
      stored[0].id,
    ]);
    expect(moveQueuedItemTo(stored, stored[0].id, "missing")).toBeNull();
    // Paused rows are not part of the queued order.
    const paused = playlist(4, { status: "paused" });
    expect(
      moveQueuedItemTo([...stored, paused], stored[0].id, paused.id),
    ).toBeNull();
    expect(moveQueuedItem([...stored, paused], paused.id, "up")).toBeNull();
  });
});

describe("orderFinished", () => {
  it("keeps playlist history in playlist order", () => {
    const stored = [
      playlist(3, { status: "completed" }),
      playlist(1, { status: "completed" }),
      playlist(2, { status: "completed" }),
    ];

    expect(titles(orderFinished(stored))).toEqual([
      "Track 1",
      "Track 2",
      "Track 3",
    ]);
  });

  it("shows the most recently finished playlist above older rows", () => {
    const older = playlist(1, {
      status: "completed",
      updatedAt: "2026-01-01T10:00:00Z",
    });
    const newer = item({
      title: "Fresh single",
      status: "completed",
      updatedAt: "2026-01-01T12:00:00Z",
    });

    expect(titles(orderFinished([older, newer]))).toEqual([
      "Fresh single",
      "Track 1",
    ]);
  });

  it("does not mix rows from different playlists", () => {
    const first = playlist(1, { status: "completed" });
    const second = item({
      title: "Other track",
      status: "completed",
      playlistId: "pl-2",
      playlistTitle: "Other playlist",
      playlistIndex: 1,
    });

    expect(orderFinished([first, second])).toHaveLength(2);
    expect(orderFinished([first, second])).toEqual(
      expect.arrayContaining([first, second]),
    );
  });
});

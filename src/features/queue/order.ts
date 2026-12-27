import type { DownloadItem, DownloadStatus } from "@/lib/types";

const ACTIVE_STATUSES: readonly DownloadStatus[] = [
  "downloading",
  "queued",
  "paused",
];

export const isActiveItem = (item: DownloadItem): boolean =>
  ACTIVE_STATUSES.includes(item.status);

/** Running downloads first, then waiting ones, then paused ones. */
const statusRank = (status: DownloadStatus): number => {
  if (status === "downloading") return 0;
  if (status === "queued") return 1;
  if (status === "paused") return 2;
  return 3;
};

const time = (value: string): number => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

/** The order the playlist was queued in: 1, 2, 3... */
const comparePlaylistOrder = (a: DownloadItem, b: DownloadItem): number => {
  const left = a.playlistIndex ?? Number.MAX_SAFE_INTEGER;
  const right = b.playlistIndex ?? Number.MAX_SAFE_INTEGER;
  if (left !== right) return left - right;
  return time(a.createdAt) - time(b.createdAt);
};

/**
 * Rows still waiting or running. The item that is downloading right now sits
 * on top; queued rows marked "Download next" come first, highest priority
 * first, and the rest keep the order they were queued in, so a playlist
 * reads from the first video to the last instead of backwards.
 */
export function orderActive(items: DownloadItem[]): DownloadItem[] {
  return items.filter(isActiveItem).sort((a, b) => {
    const rank = statusRank(a.status) - statusRank(b.status);
    if (rank !== 0) return rank;
    if (a.status === "queued" && b.status === "queued") {
      const priority = (b.queuePriority ?? 0) - (a.queuePriority ?? 0);
      if (priority !== 0) return priority;
    }
    const queued = time(a.createdAt) - time(b.createdAt);
    if (queued !== 0) return queued;
    return comparePlaylistOrder(a, b);
  });
}

/** Queued rows in the order the scheduler will start them. */
export function queuedIdsInOrder(items: readonly DownloadItem[]): string[] {
  return orderActive([...items])
    .filter((item) => item.status === "queued")
    .map((item) => item.id);
}

/**
 * Moves one queued id to a target index (front is 0). Returns null when the
 * id is unknown or the move would keep the same order.
 */
export function moveQueuedId(
  ids: readonly string[],
  id: string,
  targetIndex: number,
): string[] | null {
  const from = ids.indexOf(id);
  if (from < 0) return null;
  const to = Math.max(0, Math.min(ids.length - 1, targetIndex));
  if (to === from) return null;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/** Moves a queued row one step up or down in the scheduler order. */
export function moveQueuedItem(
  items: readonly DownloadItem[],
  id: string,
  direction: "up" | "down",
): string[] | null {
  const ids = queuedIdsInOrder(items);
  const from = ids.indexOf(id);
  if (from < 0) return null;
  return moveQueuedId(ids, id, from + (direction === "up" ? -1 : 1));
}

/** Moves a queued row to where another queued row currently sits. */
export function moveQueuedItemTo(
  items: readonly DownloadItem[],
  id: string,
  targetId: string,
): string[] | null {
  const ids = queuedIdsInOrder(items);
  const target = ids.indexOf(targetId);
  if (target < 0) return null;
  return moveQueuedId(ids, id, target);
}

/**
 * Finished rows, newest activity first. Items from the same playlist stay
 * together and in playlist order, so history never reads backwards.
 */
export function orderFinished(items: DownloadItem[]): DownloadItem[] {
  const groups = new Map<string, DownloadItem[]>();
  for (const item of items) {
    if (isActiveItem(item)) continue;
    const key = item.playlistId
      ? `playlist:${item.playlistId}`
      : `item:${item.id}`;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }

  return [...groups.values()]
    .map((group) => ({
      items: [...group].sort(comparePlaylistOrder),
      latest: Math.max(...group.map((item) => time(item.updatedAt))),
    }))
    .sort((a, b) => b.latest - a.latest)
    .flatMap((group) => group.items);
}

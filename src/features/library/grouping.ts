import type { DownloadItem } from "@/lib/types";

export type LibrarySort = "recent" | "name" | "size";

export interface PlaylistGroup {
  id: string;
  /** The live playlist this folder mirrors, when known. */
  playlistId?: string;
  title: string;
  items: DownloadItem[];
  totalSize: number;
  thumbnail?: string;
}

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

const latest = (group: PlaylistGroup): number =>
  Math.max(...group.items.map((item) => time(item.updatedAt)));

/**
 * Split the library into playlist folders and loose files. Items from the
 * same playlist stay together, in playlist order, so a folder reads 1, 2, 3.
 */
export function groupPlaylistItems(items: DownloadItem[]): {
  playlists: PlaylistGroup[];
  singles: DownloadItem[];
} {
  const groups = new Map<string, PlaylistGroup>();
  const singles: DownloadItem[] = [];

  for (const item of items) {
    const key = item.playlistId
      ? `id:${item.playlistId}`
      : item.playlistTitle
        ? `title:${item.playlistTitle}`
        : undefined;
    if (!key) {
      singles.push(item);
      continue;
    }

    let group = groups.get(key);
    if (!group) {
      group = {
        id: key,
        playlistId: item.playlistId,
        title: item.playlistTitle ?? item.playlistId ?? "Playlist",
        items: [],
        totalSize: 0,
        thumbnail: item.thumbnail,
      };
      groups.set(key, group);
    }
    group.items.push(item);
    group.totalSize += item.totalSize ?? 0;
    if (!group.thumbnail) group.thumbnail = item.thumbnail;
  }

  const playlists = [...groups.values()].map((group) => ({
    ...group,
    items: [...group.items].sort(comparePlaylistOrder),
  }));

  return { playlists, singles };
}

/** Order the folder cards; the files inside always keep playlist order. */
export function sortPlaylistGroups(
  groups: PlaylistGroup[],
  sort: LibrarySort,
): PlaylistGroup[] {
  const sorted = [...groups];
  if (sort === "name") {
    return sorted.sort((a, b) => a.title.localeCompare(b.title));
  }
  if (sort === "size") {
    return sorted.sort((a, b) => b.totalSize - a.totalSize);
  }
  return sorted.sort((a, b) => latest(b) - latest(a));
}

import type { DownloadItem, DownloadStatus } from "@/lib/types";

/** Statuses that mean the user already has this link on the go or saved. */
export const DUPLICATE_STATUSES: readonly DownloadStatus[] = [
  "queued",
  "downloading",
  "paused",
  "completed",
];

/**
 * Mirrors the backend playlist-sync `canonical_url` rules so duplicate checks
 * agree with the URL fallback used for playlist links.
 */
export function canonicalUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed.replace(/\/+$/, "").toLowerCase();
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const path = parsed.pathname.replace(/\/+$/, "");
  const ignored = new Set(["si", "feature", "pp", "fbclid", "gclid"]);
  const pairs: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key.startsWith("utm_") || ignored.has(key)) continue;
    pairs.push([key, value]);
  }

  if (host === "youtu.be") {
    const id = path.replace(/^\/+/, "").split("/")[0] ?? "";
    if (id) return `youtube.com/watch?v=${id}`;
  }
  if (host.endsWith("youtube.com")) {
    let video: string | undefined;
    if (path === "/watch") {
      video = pairs.find(([key]) => key === "v")?.[1];
    } else if (path.startsWith("/shorts/")) {
      video = path.slice("/shorts/".length).split("/")[0] ?? "";
    } else if (path.startsWith("/embed/")) {
      video = path.slice("/embed/".length).split("/")[0] ?? "";
    }
    if (video !== undefined) return `youtube.com/watch?v=${video}`;
  }

  pairs.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    return 0;
  });
  const query = pairs.length
    ? `?${pairs.map(([key, value]) => `${key}=${value}`).join("&")}`
    : "";
  const normalizedPath = path === "" ? "/" : path;
  return `${host}${normalizedPath}${query}`;
}

export interface FindDuplicateOptions {
  /** Rows to leave out, e.g. the Library card the user clicked Download again on. */
  ignoreIds?: ReadonlySet<string>;
  /** Restrict matching to these statuses. Defaults to queue activity + Library. */
  statuses?: readonly DownloadStatus[];
}

/** Returns the existing download that already has this URL, if any. */
export function findDuplicate(
  url: string,
  items: readonly DownloadItem[],
  options: FindDuplicateOptions = {},
): DownloadItem | undefined {
  const target = canonicalUrl(url);
  const statuses = options.statuses ?? DUPLICATE_STATUSES;
  return items.find((item) => {
    if (options.ignoreIds?.has(item.id)) return false;
    if (!statuses.includes(item.status)) return false;
    return canonicalUrl(item.url) === target;
  });
}

import type { DownloadEvent, DownloadItem } from "@/lib/types";

/**
 * Fold one event into a single item. Pure so it can be tested without a Tauri
 * runtime, and so the retry/resume rules live in one place: retrying a failure
 * starts from a clean row, while resuming a pause keeps its partial progress
 * and log.
 */
function applyEventToItem(
  item: DownloadItem,
  event: DownloadEvent,
): DownloadItem {
  switch (event.type) {
    case "started":
      return {
        ...item,
        totalSize: event.data.totalSize ?? item.totalSize,
      };
    case "progress": {
      const data = event.data;
      return {
        ...item,
        progress: data.fraction,
        speed: data.speed,
        eta: data.eta,
        downloadedSize: data.downloaded,
        totalSize: data.total,
      };
    }
    case "status": {
      const { status } = event.data;
      // Mirrors DownloadManager::resume: retrying a failure starts from a
      // clean row, while resuming a pause keeps the partial progress and log
      // so the user can see where it stopped.
      const retrying = status === "queued" && item.status === "failed";
      return {
        ...item,
        status,
        error: undefined,
        // The backend clears the resume marker when an item is stopped;
        // starting or pausing a resumed item keeps it.
        interrupted: status === "cancelled" ? false : item.interrupted,
        ...(retrying
          ? {
              progress: 0,
              speed: undefined,
              eta: undefined,
              downloadedSize: undefined,
              rawLog: "",
            }
          : {}),
      };
    }
    case "completed":
      return {
        ...item,
        status: "completed",
        progress: 100,
        outputPath: event.data.outputPath,
        error: undefined,
        interrupted: false,
      };
    case "failed":
      return {
        ...item,
        status: "failed",
        error: event.data.error,
        rawLog: event.data.rawLog,
        interrupted: false,
      };
    case "log": {
      const rawLog = `${item.rawLog}${event.data.line}\n`;
      return {
        ...item,
        rawLog: rawLog.length > 200_000 ? rawLog.slice(-200_000) : rawLog,
      };
    }
    default:
      return item;
  }
}

/**
 * Fold one backend event into the queue.
 */
export function applyEvent(
  items: DownloadItem[],
  event: DownloadEvent,
): DownloadItem[] {
  let changed = false;
  const next = items.map((item) => {
    if (item.id !== event.data.id) return item;
    const updated = applyEventToItem(item, event);
    if (updated !== item) changed = true;
    return updated;
  });
  return changed ? next : items;
}

/**
 * Fold a batch of events in one pass. Applying them one at a time copied the
 * whole queue per event, so a bulk action on a large queue was quadratic.
 * Events for one item keep their arrival order.
 */
export function applyEvents(
  items: DownloadItem[],
  events: DownloadEvent[],
): DownloadItem[] {
  if (events.length === 0) return items;
  const byId = new Map<string, DownloadEvent[]>();
  for (const event of events) {
    const id = event.data.id;
    const queued = byId.get(id);
    if (queued) queued.push(event);
    else byId.set(id, [event]);
  }
  let changed = false;
  const next = items.map((item) => {
    const queued = byId.get(item.id);
    if (!queued) return item;
    changed = true;
    return queued.reduce(applyEventToItem, item);
  });
  return changed ? next : items;
}

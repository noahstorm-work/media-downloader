import type { DownloadEvent, DownloadItem } from "@/lib/types";

/**
 * Fold one backend event into the queue.
 *
 * Pure so it can be tested without a Tauri runtime, and so the retry/resume
 * rules live in one place: retrying a failure starts from a clean row, while
 * resuming a pause keeps its partial progress and log.
 */
export function applyEvent(
  items: DownloadItem[],
  event: DownloadEvent,
): DownloadItem[] {
  switch (event.type) {
    case "started":
      return items.map((item) =>
        item.id === event.data.id
          ? { ...item, totalSize: event.data.totalSize ?? item.totalSize }
          : item,
      );
    case "progress": {
      const data = event.data;
      return items.map((item) =>
        item.id === data.id
          ? {
              ...item,
              progress: data.fraction,
              speed: data.speed,
              eta: data.eta,
              downloadedSize: data.downloaded,
              totalSize: data.total,
            }
          : item,
      );
    }
    case "status": {
      const { id, status } = event.data;
      return items.map((item) => {
        if (item.id !== id) return item;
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
      });
    }
    case "completed":
      return items.map((item) =>
        item.id === event.data.id
          ? {
              ...item,
              status: "completed",
              progress: 100,
              outputPath: event.data.outputPath,
              error: undefined,
              interrupted: false,
            }
          : item,
      );
    case "failed":
      return items.map((item) =>
        item.id === event.data.id
          ? {
              ...item,
              status: "failed",
              error: event.data.error,
              rawLog: event.data.rawLog,
              interrupted: false,
            }
          : item,
      );
    case "log":
      return items.map((item) => {
        if (item.id !== event.data.id) return item;
        const rawLog = `${item.rawLog}${event.data.line}\n`;
        return {
          ...item,
          rawLog: rawLog.length > 200_000 ? rawLog.slice(-200_000) : rawLog,
        };
      });
    default:
      return items;
  }
}

import { getCurrentWindow, ProgressBarStatus } from "@tauri-apps/api/window";
import type { DownloadItem } from "./types";

/** How often the native taskbar/dock progress may be updated. */
const MIN_INTERVAL_MS = 250;

let lastPercent = -1;
let lastStatus: ProgressBarStatus | null = null;
let lastSentAt = 0;
let pending: { percent: number; status: ProgressBarStatus } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * The Tauri window API reads `__TAURI_INTERNALS__.metadata`, which does not
 * exist when the UI is opened in a plain browser (e.g. Playwright). Return
 * null there instead of throwing on every progress event.
 */
function currentWindow() {
  try {
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__?: { metadata?: { currentWindow?: unknown } };
      }
    ).__TAURI_INTERNALS__;
    if (!internals?.metadata?.currentWindow) return null;
    return getCurrentWindow();
  } catch {
    return null;
  }
}

function flush() {
  timer = null;
  if (!pending) return;
  const { percent, status } = pending;
  pending = null;
  if (percent === lastPercent && status === lastStatus) return;
  lastPercent = percent;
  lastStatus = status;
  lastSentAt = Date.now();
  const windowRef = currentWindow();
  if (!windowRef) return;
  void windowRef.setProgressBar({ progress: percent, status }).catch(() => {
    // Taskbar progress is cosmetic; never let it affect the queue.
  });
}

/**
 * Overall completion of one download run.
 *
 * Completed files count as 100, active and paused files contribute their own
 * progress, and queued or failed files count as 0. That makes a ten-file batch
 * climb once instead of resetting for every file. Returns null when nothing in
 * the run is downloading, which hides the bar.
 */
function progressOf(item: DownloadItem): number {
  if (item.status === "completed") return 100;
  if (item.status === "downloading" || item.status === "paused") {
    return Math.min(100, Math.max(0, item.progress));
  }
  return 0;
}

export function runCompletion(
  items: DownloadItem[],
  runIds?: ReadonlySet<string>,
): number | null {
  const scope = (
    runIds ? items.filter((item) => runIds.has(item.id)) : items
  ).filter((item) => item.status !== "cancelled");
  if (scope.length === 0) return null;

  const total = scope.reduce((sum, item) => sum + progressOf(item), 0);
  return total / scope.length;
}

export function aggregateProgress(
  items: DownloadItem[],
  runIds?: ReadonlySet<string>,
): number | null {
  const scope = (
    runIds ? items.filter((item) => runIds.has(item.id)) : items
  ).filter((item) => item.status !== "cancelled");
  const active = scope.some((item) => item.status === "downloading");
  if (!active) return null;

  const completion = runCompletion(scope);
  return completion === null ? null : Math.round(completion);
}

/**
 * Keep a run set pointed at one batch. Finished ids stay while any queued,
 * downloading or paused id remains, so the denominator does not shrink file
 * by file. Rows that no longer exist are dropped; an idle run clears itself.
 */
export function settleRun(runIds: Set<string>, items: DownloadItem[]): void {
  const liveIds = new Set(items.map((item) => item.id));
  for (const id of runIds) {
    if (!liveIds.has(id)) runIds.delete(id);
  }
  // Unfinished work always belongs to the current run, even when this queue
  // was loaded from disk after a restart instead of being queued this session.
  let pending = false;
  for (const item of items) {
    if (
      item.status === "queued" ||
      item.status === "downloading" ||
      item.status === "paused"
    ) {
      runIds.add(item.id);
      pending = true;
    }
  }
  if (!pending) runIds.clear();
}

/** Reflect the combined progress of the current run on the taskbar/dock. */
export function syncTaskbarProgress(
  items: DownloadItem[],
  runIds?: ReadonlySet<string>,
): void {
  const aggregate = aggregateProgress(items, runIds);
  const percent = aggregate ?? 0;
  const status =
    aggregate === null ? ProgressBarStatus.None : ProgressBarStatus.Normal;

  if (percent === lastPercent && status === lastStatus) return;
  pending = { percent, status };

  const wait = Math.max(0, MIN_INTERVAL_MS - (Date.now() - lastSentAt));
  if (wait === 0) {
    flush();
  } else if (!timer) {
    timer = setTimeout(flush, wait);
  }
}

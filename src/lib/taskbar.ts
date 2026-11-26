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

/** Reflect the combined progress of active downloads on the taskbar/dock. */
export function syncTaskbarProgress(items: DownloadItem[]): void {
  const active = items.filter((item) => item.status === "downloading");
  const percent =
    active.length === 0
      ? 0
      : Math.round(
          active.reduce(
            (sum, item) => sum + Math.min(100, Math.max(0, item.progress)),
            0,
          ) / active.length,
        );
  const status =
    active.length === 0 ? ProgressBarStatus.None : ProgressBarStatus.Normal;

  if (percent === lastPercent && status === lastStatus) return;
  pending = { percent, status };

  const wait = Math.max(0, MIN_INTERVAL_MS - (Date.now() - lastSentAt));
  if (wait === 0) {
    flush();
  } else if (!timer) {
    timer = setTimeout(flush, wait);
  }
}

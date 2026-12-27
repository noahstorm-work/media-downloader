/**
 * Live-region progress text is throttled separately from the progressbar's
 * aria-valuenow: screen readers get a new value at most once per second and
 * only after a meaningful step, instead of one announcement per chunk.
 */
export const UPDATE_PROGRESS_STEP = 5;
export const UPDATE_PROGRESS_INTERVAL_MS = 1000;

/**
 * Whether a new download progress value should be announced. `undefined`
 * means nothing has been announced yet; `null` means the total size is unknown.
 */
export function shouldAnnounceUpdateProgress(
  announced: number | null | undefined,
  next: number | null,
  elapsedMs: number,
): boolean {
  if (announced === next) return false;
  if (announced === undefined) return true;
  if (next === null) return false;
  if (announced === null) return true;
  if (next < announced) return true;
  if (next >= 100) return true;
  if (announced >= 100) return false;
  return (
    next - announced >= UPDATE_PROGRESS_STEP &&
    elapsedMs >= UPDATE_PROGRESS_INTERVAL_MS
  );
}

/**
 * How a failed download can be handled by the queue's bulk retry:
 * - `retryable`: retrying now can plausibly succeed (rate limit, network blip).
 * - `needs_action`: the user must change cookies, settings, or access first.
 * - `permanent`: the source no longer serves the video; retrying cannot help.
 */
export type FailureKind = "retryable" | "needs_action" | "permanent";

const PERMANENT_PATTERNS = [
  "video unavailable",
  "video is unavailable",
  "video is not available",
  "video isn't available",
  "video is no longer available",
  "video has been removed",
  "video has been deleted",
  "video not found",
  "track not found",
  "clip not found",
  "no longer available",
  "removed for violating",
  "removed by the uploader",
  "copyright removal",
  "blocked due to the claimed content",
  "account associated with this video has been terminated",
  "http error 404",
  "no video formats found",
  "list index out of range",
];

const RETRYABLE_PATTERNS = [
  "rate-limited by youtube",
  "current session has been rate-limited",
  "sign in to confirm you're not a bot",
  "sign in to confirm you are not a bot",
  "http error 429",
  "too many requests",
  "timed out",
  "timeout",
  "connection reset",
  "connection aborted",
  "connection refused",
  "temporary failure",
  "service unavailable",
  "bad gateway",
  "gateway timeout",
  "http error 50",
  "incompleteread",
  "giving up after",
  "network is unreachable",
  "network is down",
  "no route to host",
];

const NEEDS_ACTION_PATTERNS = [
  "sign in to confirm your age",
  "private video",
  "members-only",
  "join this channel",
  "use --cookies-from-browser",
  "cookies file",
  "does not look like a netscape",
  "could not copy",
  "unsupported browser",
  "failed to decrypt",
  "not available in your country",
  "available in your country",
  "geo-restricted",
  "geo restricted",
  "ip address is blocked",
  "login required",
  "sign in",
  "po token",
  "proof of origin",
  "no supported javascript runtime",
  "signature solving failed",
  "n challenge solving failed",
  "some formats may be missing",
  "requested format is not available",
  "unsupported url",
  "no suitable extractor",
  "unable to extract video info",
];

function matchesAny(text: string, patterns: string[]) {
  return patterns.some((pattern) => text.includes(pattern));
}

/**
 * Classify a failed row from its error and raw log. Unknown errors default to
 * retryable so a new kind of temporary failure is never silently written off.
 */
export function classifyFailure(
  error: string | undefined,
  rawLog: string | undefined,
): FailureKind {
  const text = `${error ?? ""}\n${rawLog ?? ""}`.toLowerCase();
  if (matchesAny(text, PERMANENT_PATTERNS)) return "permanent";
  if (matchesAny(text, RETRYABLE_PATTERNS)) return "retryable";
  if (matchesAny(text, NEEDS_ACTION_PATTERNS)) return "needs_action";
  return "retryable";
}

export function isRecoverableFailure(
  error: string | undefined,
  rawLog: string | undefined,
): boolean {
  return classifyFailure(error, rawLog) === "retryable";
}

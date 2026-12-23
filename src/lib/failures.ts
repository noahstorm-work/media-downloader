import { diagnose } from "./doctor";

/**
 * How a failed download can be handled by the queue's bulk retry:
 * - `retryable`: retrying now can plausibly succeed (rate limit, network blip).
 * - `needs_action`: the user must change cookies, settings, or access first.
 * - `permanent`: the source no longer serves the video; retrying cannot help.
 */
export type FailureKind = "retryable" | "needs_action" | "permanent";

/**
 * Classify a failed row from its error and raw log. The Download Doctor is
 * the source of truth for errors it recognises; anything it cannot name
 * (network blips, unknown failures) stays retryable so a new temporary
 * failure is never silently written off. Only errors that clearly mean the
 * source is gone are treated as permanent.
 */
export function classifyFailure(
  error: string | undefined,
  rawLog: string | undefined,
): FailureKind {
  const diagnosis = diagnose(`${error ?? ""}\n${rawLog ?? ""}`);
  if (!diagnosis) return "retryable";
  switch (diagnosis.code) {
    case "rate_limited":
    case "bot_check":
      return "retryable";
    case "unavailable":
    case "unsupported":
      return "permanent";
    default:
      return "needs_action";
  }
}

export function isRecoverableFailure(
  error: string | undefined,
  rawLog: string | undefined,
): boolean {
  return classifyFailure(error, rawLog) === "retryable";
}

import { describe, expect, it } from "vitest";
import type { DownloadItem } from "./types";
import { buildFailureReport } from "./failureReport";

function item(overrides: Partial<DownloadItem>): DownloadItem {
  return {
    id: "item",
    url: "https://example.com/item",
    status: "failed",
    progress: 0,
    rawLog: "",
    createdAt: "2026-12-24T10:00:00Z",
    updatedAt: "2026-12-24T10:00:00Z",
    ...overrides,
  } as DownloadItem;
}

describe("buildFailureReport", () => {
  it("groups failed downloads by what the user can do next", () => {
    const report = buildFailureReport([
      item({
        id: "removed",
        title: "Removed video",
        url: "https://example.com/removed",
        error: "ERROR: Video unavailable. This video is not available",
        updatedAt: "2026-12-24T10:04:00Z",
      }),
      item({
        id: "rate",
        title: "Rate limited video",
        url: "https://example.com/rate",
        error:
          "ERROR: The current session has been rate-limited by YouTube for up to an hour.",
        updatedAt: "2026-12-24T10:02:00Z",
      }),
      item({
        id: "private",
        title: "Private video",
        url: "https://example.com/private",
        error: "ERROR: Private video. Sign in if you've been granted access",
        updatedAt: "2026-12-24T10:03:00Z",
      }),
      item({
        id: "timeout",
        title: "Read timed out",
        url: "https://example.com/timeout",
        error: "ERROR: read timed out",
        updatedAt: "2026-12-24T10:01:00Z",
      }),
      item({
        id: "done",
        title: "Completed video",
        status: "completed",
        updatedAt: "2026-12-24T10:05:00Z",
      }),
    ]);

    expect(report).toBe(`# Media Downloader failed downloads

- Total: 4 (recoverable: 2, needs action: 1, unavailable or removed: 1)

## Recoverable (2)

1. Rate limited video
   - URL: https://example.com/rate
   - Diagnosis: rate_limited
   - Error: ERROR: The current session has been rate-limited by YouTube for up to an hour.

2. Read timed out
   - URL: https://example.com/timeout
   - Diagnosis: unrecognized
   - Error: ERROR: read timed out

## Needs cookies or settings (1)

1. Private video
   - URL: https://example.com/private
   - Diagnosis: private
   - Error: ERROR: Private video. Sign in if you've been granted access

## Unavailable or removed (1)

1. Removed video
   - URL: https://example.com/removed
   - Diagnosis: unavailable
   - Error: ERROR: Video unavailable. This video is not available

_Review before sharing: titles, links and error messages can contain personal data._
`);
  });

  it("uses the last raw-log line when the error field is empty", () => {
    const report = buildFailureReport([
      item({
        title: "Clip without an error line",
        error: "",
        rawLog:
          "[youtube] Extracting URL\nWARNING: retrying\nERROR: HTTP Error 503: Service Unavailable\n\n",
      }),
    ]);

    expect(report).toContain(
      "   - Error: ERROR: HTTP Error 503: Service Unavailable\n",
    );
  });

  it("reports an empty queue without category sections", () => {
    const report = buildFailureReport([]);

    expect(report).toBe(`# Media Downloader failed downloads

- Total: 0 (recoverable: 0, needs action: 0, unavailable or removed: 0)

_Review before sharing: titles, links and error messages can contain personal data._
`);
  });
});

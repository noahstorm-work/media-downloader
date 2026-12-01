import { describe, expect, it } from "vitest";
import {
  DEFAULT_FORMAT,
  type DownloadEvent,
  type DownloadItem,
} from "@/lib/types";
import { applyEvent } from "./downloadEvents";

const item = (overrides: Partial<DownloadItem> = {}): DownloadItem => ({
  id: "a",
  url: "https://example.com/watch?v=a",
  status: "failed",
  progress: 0,
  interrupted: false,
  format: DEFAULT_FORMAT,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  rawLog: "",
  ...overrides,
});

const apply = (entry: DownloadItem, event: DownloadEvent): DownloadItem => {
  const [next] = applyEvent([entry], event);
  if (!next) throw new Error("event did not match the item");
  return next;
};

describe("applyEvent", () => {
  it("clears the old error and log when a failure is retried", () => {
    const failed = item({
      error: "failed reading yt-dlp output: invalid utf-8 sequence",
      rawLog: "[youtube] old run\n",
      progress: 42,
      speed: 1024,
    });

    const next = apply(failed, {
      type: "status",
      data: { id: "a", status: "queued" },
    });

    expect(next.status).toBe("queued");
    expect(next.error).toBeUndefined();
    expect(next.rawLog).toBe("");
    expect(next.progress).toBe(0);
    expect(next.speed).toBeUndefined();
  });

  it("keeps the partial log when a paused download resumes", () => {
    const paused = item({
      status: "paused",
      progress: 40,
      rawLog: "[download] 40%\n",
    });

    const next = apply(paused, {
      type: "status",
      data: { id: "a", status: "queued" },
    });

    expect(next.error).toBeUndefined();
    expect(next.rawLog).toBe("[download] 40%\n");
    expect(next.progress).toBe(40);
  });

  it("clears a stale error once the retry completes", () => {
    const retrying = item({ status: "downloading", error: "old failure" });

    const next = apply(retrying, {
      type: "completed",
      data: { id: "a", outputPath: "C:/out.mp3" },
    });

    expect(next.status).toBe("completed");
    expect(next.progress).toBe(100);
    expect(next.error).toBeUndefined();
  });
});

describe("resume markers", () => {
  it("keeps the marker while a resumed download runs", () => {
    const resumed = item({
      status: "downloading",
      progress: 63,
      interrupted: true,
    });

    const paused = apply(resumed, {
      type: "status",
      data: { id: "a", status: "paused" },
    });

    expect(paused.interrupted).toBe(true);
  });

  it("drops the marker once the download finishes", () => {
    const resumed = item({
      status: "downloading",
      progress: 63,
      interrupted: true,
    });

    const done = apply(resumed, {
      type: "completed",
      data: { id: "a", outputPath: "C:/Downloads/a.mp4" },
    });

    expect(done.interrupted).toBe(false);
  });

  it("drops the marker when the user stops the download", () => {
    const resumed = item({
      status: "downloading",
      progress: 63,
      interrupted: true,
    });

    const stopped = apply(resumed, {
      type: "status",
      data: { id: "a", status: "cancelled" },
    });

    expect(stopped.interrupted).toBe(false);
  });
});

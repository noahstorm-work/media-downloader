import { describe, expect, it } from "vitest";
import { aggregateProgress } from "./taskbar";
import type { DownloadItem, DownloadStatus } from "./types";

function item(
  id: string,
  status: DownloadStatus,
  progress: number,
): DownloadItem {
  return { id, status, progress } as unknown as DownloadItem;
}

describe("aggregateProgress", () => {
  it("counts the whole batch, not just the files downloading now", () => {
    const items = [
      item("done-1", "completed", 100),
      item("done-2", "completed", 100),
      item("done-3", "completed", 100),
      item("live-1", "downloading", 50),
      item("live-2", "downloading", 50),
      ...Array.from({ length: 5 }, (_, index) =>
        item(`queued-${index}`, "queued", 0),
      ),
    ];

    // (3 * 100 + 2 * 50 + 5 * 0) / 10 = 40
    expect(aggregateProgress(items)).toBe(40);
  });

  it("ignores finished downloads from earlier runs", () => {
    const history = Array.from({ length: 20 }, (_, index) =>
      item(`old-${index}`, "completed", 100),
    );
    const run = [
      item("new-done", "completed", 100),
      item("new-live", "downloading", 50),
      item("new-queued", "queued", 0),
    ];
    const runIds = new Set(run.map((entry) => entry.id));

    // (100 + 50 + 0) / 3 = 50, not pulled up by the 20 old files.
    expect(aggregateProgress([...history, ...run], runIds)).toBe(50);
  });

  it("keeps paused progress in the denominator", () => {
    const items = [
      item("paused", "paused", 40),
      item("live", "downloading", 60),
    ];
    expect(aggregateProgress(items)).toBe(50);
  });

  it("counts failures as zero and clamps bad percentages", () => {
    const items = [
      item("live", "downloading", 150),
      item("failed", "failed", 80),
    ];
    expect(aggregateProgress(items)).toBe(50);
  });

  it("hides the bar when nothing is downloading", () => {
    expect(
      aggregateProgress([
        item("done", "completed", 100),
        item("queued", "queued", 0),
        item("paused", "paused", 30),
      ]),
    ).toBeNull();
  });

  it("returns null for an empty run", () => {
    expect(aggregateProgress([item("done", "completed", 100)], new Set())).toBe(
      null,
    );
  });
});

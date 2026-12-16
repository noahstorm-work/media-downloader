import { describe, expect, it } from "vitest";
import { aggregateProgress, runCompletion, settleRun } from "./taskbar";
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

  it("keeps a decimal completion for the in-app bar", () => {
    const items = [
      item("done", "completed", 100),
      item("live-1", "downloading", 50),
      item("live-2", "downloading", 25),
      item("waiting", "queued", 0),
    ];
    // (100 + 50 + 25 + 0) / 4 = 43.75
    expect(runCompletion(items)).toBeCloseTo(43.75);
    expect(aggregateProgress(items)).toBe(44);
  });
});

describe("settleRun", () => {
  it("keeps finished ids while the batch still has work", () => {
    const run = new Set(["done", "live", "waiting"]);
    settleRun(run, [
      item("done", "completed", 100),
      item("live", "downloading", 50),
      item("waiting", "queued", 0),
    ]);

    expect([...run].sort()).toEqual(["done", "live", "waiting"]);
  });

  it("clears the run when only finished or failed rows remain", () => {
    const run = new Set(["done", "failed", "paused"]);
    settleRun(run, [
      item("done", "completed", 100),
      item("failed", "failed", 0),
      item("paused", "paused", 40),
    ]);

    // A paused row is still live, so the bar stays put for a resumable batch.
    expect(run.size).toBe(3);

    settleRun(run, [
      item("done", "completed", 100),
      item("failed", "failed", 0),
      item("paused", "cancelled", 40),
    ]);
    expect(run.size).toBe(0);
  });

  it("drops ids whose rows were removed and extends with new work", () => {
    const run = new Set(["gone", "live"]);
    settleRun(run, [item("live", "downloading", 10)]);
    expect([...run]).toEqual(["live"]);

    run.add("added");
    settleRun(run, [
      item("live", "downloading", 10),
      item("added", "queued", 0),
    ]);
    expect([...run].sort()).toEqual(["added", "live"]);
  });

  it("starts empty and stays empty when nothing is pending", () => {
    const run = new Set<string>();
    settleRun(run, [item("old", "completed", 100)]);
    expect(run.size).toBe(0);
  });

  it("adopts unfinished work loaded without a tracked run", () => {
    const run = new Set<string>();
    settleRun(run, [
      item("history", "completed", 100),
      item("live", "downloading", 20),
      item("waiting", "queued", 0),
    ]);

    // A queue restored after a restart still reports whole-run progress, while
    // completed history from earlier runs stays out of the denominator.
    expect([...run].sort()).toEqual(["live", "waiting"]);
  });
});

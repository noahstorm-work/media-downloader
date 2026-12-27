import { describe, expect, it } from "vitest";
import {
  shouldAnnounceUpdateProgress,
  UPDATE_PROGRESS_INTERVAL_MS,
  UPDATE_PROGRESS_STEP,
} from "./updateProgress";

describe("shouldAnnounceUpdateProgress", () => {
  it("announces the first value, including unknown totals and zero", () => {
    expect(shouldAnnounceUpdateProgress(undefined, null, 0)).toBe(true);
    expect(shouldAnnounceUpdateProgress(undefined, 0, 0)).toBe(true);
  });

  it("ignores repeated values and drops back to unknown only once", () => {
    expect(shouldAnnounceUpdateProgress(40, 40, 5000)).toBe(false);
    expect(shouldAnnounceUpdateProgress(40, null, 5000)).toBe(false);
    expect(shouldAnnounceUpdateProgress(null, 5, 0)).toBe(true);
    expect(shouldAnnounceUpdateProgress(null, null, 5000)).toBe(false);
  });

  it("requires both a step and the time window", () => {
    expect(
      shouldAnnounceUpdateProgress(
        10,
        10 + UPDATE_PROGRESS_STEP - 1,
        UPDATE_PROGRESS_INTERVAL_MS * 5,
      ),
    ).toBe(false);
    expect(
      shouldAnnounceUpdateProgress(
        10,
        10 + UPDATE_PROGRESS_STEP,
        UPDATE_PROGRESS_INTERVAL_MS - 1,
      ),
    ).toBe(false);
    expect(
      shouldAnnounceUpdateProgress(
        10,
        10 + UPDATE_PROGRESS_STEP,
        UPDATE_PROGRESS_INTERVAL_MS,
      ),
    ).toBe(true);
  });

  it("announces completion immediately and never repeats it", () => {
    expect(shouldAnnounceUpdateProgress(95, 100, 0)).toBe(true);
    expect(shouldAnnounceUpdateProgress(100, 100, 5000)).toBe(false);
    expect(shouldAnnounceUpdateProgress(100, 99, 5000)).toBe(true);
  });
});

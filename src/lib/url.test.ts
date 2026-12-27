import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type DownloadItem } from "@/lib/types";
import { canonicalUrl, findDuplicate } from "./url";

let sequence = 0;
const item = (overrides: Partial<DownloadItem> = {}): DownloadItem => {
  sequence += 1;
  return {
    id: `item-${sequence}`,
    url: "https://www.youtube.com/watch?v=abc123",
    title: "A video",
    status: "queued",
    progress: 0,
    format: DEFAULT_FORMAT,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    interrupted: false,
    rawLog: "",
    ...overrides,
  };
};

describe("canonicalUrl", () => {
  it("unifies YouTube spellings like the backend matcher", () => {
    expect(canonicalUrl("https://youtu.be/abc123?si=tracking")).toBe(
      "youtube.com/watch?v=abc123",
    );
    expect(canonicalUrl("https://www.youtube.com/shorts/abc123/")).toBe(
      "youtube.com/watch?v=abc123",
    );
    expect(
      canonicalUrl("https://www.youtube.com/watch?v=abc123&utm_source=x"),
    ).toBe("youtube.com/watch?v=abc123");
    expect(canonicalUrl("https://m.youtube.com/embed/abc123")).toBe(
      "youtube.com/watch?v=abc123",
    );
  });

  it("drops tracking parameters and sorts what remains", () => {
    expect(
      canonicalUrl(
        "https://www.example.com/Video/?b=2&si=abc&a=1&fbclid=x&gclid=y&feature=share&pp=z",
      ),
    ).toBe("example.com/Video?a=1&b=2");
  });

  it("normalizes empty paths, trailing slashes, hosts and scheme fallbacks", () => {
    expect(canonicalUrl("https://WWW.Example.COM")).toBe("example.com/");
    expect(canonicalUrl("https://example.com/a///")).toBe("example.com/a");
    expect(canonicalUrl("Not A URL/")).toBe("not a url");
  });

  it("keeps repeated query parameters", () => {
    expect(canonicalUrl("https://example.com/watch?tag=b&tag=a")).toBe(
      "example.com/watch?tag=a&tag=b",
    );
  });
});

describe("findDuplicate", () => {
  it("matches queued, downloading, paused and completed rows using canonical URLs", () => {
    const rows = [
      item({
        id: "queued",
        url: "https://www.youtube.com/watch?v=abc123&si=share",
        status: "queued",
      }),
      item({
        id: "running",
        url: "https://youtu.be/running1",
        status: "downloading",
      }),
      item({
        id: "paused",
        url: "https://www.youtube.com/shorts/paused1",
        status: "paused",
      }),
      item({
        id: "done",
        url: "https://www.youtube.com/watch?v=done1",
        status: "completed",
      }),
      item({
        id: "failed",
        url: "https://www.youtube.com/watch?v=failed1",
        status: "failed",
      }),
    ];

    expect(findDuplicate("https://youtu.be/abc123", rows)?.id).toBe("queued");
    expect(
      findDuplicate("https://www.youtube.com/watch?v=running1", rows)?.id,
    ).toBe("running");
    expect(
      findDuplicate("https://www.youtube.com/shorts/paused1?si=x", rows)?.id,
    ).toBe("paused");
    expect(findDuplicate("https://youtu.be/done1", rows)?.id).toBe("done");
    expect(
      findDuplicate("https://www.youtube.com/watch?v=failed1", rows),
    ).toBeUndefined();
    expect(
      findDuplicate("https://www.youtube.com/watch?v=unknown", rows),
    ).toBeUndefined();
  });

  it("can ignore ids and limit the statuses checked", () => {
    const rows = [
      item({ id: "self", url: "https://example.com/v", status: "completed" }),
      item({
        id: "active",
        url: "https://www.youtube.com/watch?v=active",
        status: "queued",
      }),
    ];
    expect(
      findDuplicate("https://example.com/v", rows, {
        ignoreIds: new Set(["self"]),
      }),
    ).toBeUndefined();
    expect(
      findDuplicate("https://www.youtube.com/watch?v=active", rows, {
        statuses: ["completed"],
      }),
    ).toBeUndefined();
  });
});

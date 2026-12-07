import { describe, expect, it } from "vitest";
import {
  cookieCheckMessageKey,
  cookieCheckShowsDetail,
  cookieCheckSucceeded,
} from "./cookies";

describe("cookieCheckMessageKey", () => {
  it("uses the file-specific success message", () => {
    expect(
      cookieCheckMessageKey({
        status: "ok",
        source: "file",
        cookieCount: 12,
      }),
    ).toBe("settings.cookiesTest.results.okFile");
  });

  it("includes the cookie count for a browser success", () => {
    expect(
      cookieCheckMessageKey({
        status: "ok",
        source: "browser",
        cookieCount: 89,
      }),
    ).toBe("settings.cookiesTest.results.okBrowser");
    expect(cookieCheckMessageKey({ status: "ok", source: "browser" })).toBe(
      "settings.cookiesTest.results.okBrowserUnknown",
    );
  });

  it("maps every failure code to its own message", () => {
    for (const status of [
      "empty",
      "none",
      "locked",
      "decrypt",
      "unsupported_browser",
      "unsupported_platform",
      "unavailable",
      "missing",
      "invalid",
      "failed",
    ] as const) {
      expect(cookieCheckMessageKey({ status, source: "browser" })).toBe(
        `settings.cookiesTest.results.${status}`,
      );
    }
  });
});

describe("cookieCheck presentation", () => {
  it("treats only a successful read as success", () => {
    expect(cookieCheckSucceeded({ status: "ok", source: "file" })).toBe(true);
    expect(cookieCheckSucceeded({ status: "empty", source: "browser" })).toBe(
      false,
    );
  });

  it("shows yt-dlp's detail only when it names a path or failure", () => {
    expect(
      cookieCheckShowsDetail({
        status: "unavailable",
        source: "browser",
        detail: "could not find brave cookies database",
      }),
    ).toBe(true);
    expect(
      cookieCheckShowsDetail({
        status: "locked",
        source: "browser",
        detail: "Could not copy Chrome cookie database",
      }),
    ).toBe(false);
    expect(cookieCheckShowsDetail({ status: "ok", source: "file" })).toBe(
      false,
    );
  });
});

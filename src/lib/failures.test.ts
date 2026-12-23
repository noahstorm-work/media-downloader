import { describe, expect, it } from "vitest";
import { classifyFailure, isRecoverableFailure } from "./failures";

describe("classifyFailure", () => {
  it("treats YouTube rate limits and network blips as retryable", () => {
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour.",
        "",
      ),
    ).toBe("retryable");
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: Sign in to confirm you're not a bot",
        "",
      ),
    ).toBe("retryable");
    expect(
      classifyFailure("ERROR: HTTP Error 503: Service Unavailable", ""),
    ).toBe("retryable");
    expect(classifyFailure("ERROR: read timed out", "")).toBe("retryable");
  });

  it("keeps private, age-restricted and cookie failures for user action", () => {
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: Private video. If the owner of this video has granted you access, please sign in.",
        "",
      ),
    ).toBe("needs_action");
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users.",
        "",
      ),
    ).toBe("needs_action");
    expect(
      classifyFailure(
        "ERROR: 'C:\\\\Users\\\\me\\\\cookies.txt' does not look like a Netscape format cookies file",
        "",
      ),
    ).toBe("needs_action");
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: The uploader has not made this video available in your country",
        "",
      ),
    ).toBe("needs_action");
  });

  it("recognises removed, terminated and copyright-blocked videos as permanent", () => {
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: Video unavailable. This video is not available",
        "",
      ),
    ).toBe("permanent");
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: Video unavailable. This video is no longer available because the YouTube account associated with this video has been terminated.",
        "",
      ),
    ).toBe("permanent");
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: Video unavailable. It was removed following a copyright removal request by SME",
        "",
      ),
    ).toBe("permanent");
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: This video has been removed for violating YouTube's Community Guidelines",
        "",
      ),
    ).toBe("permanent");
    expect(
      classifyFailure(
        "ERROR: [youtube] abc: Video unavailable. This video has been removed by the uploader",
        "",
      ),
    ).toBe("permanent");
  });

  it("only treats retryable failures as recoverable in bulk actions", () => {
    expect(
      isRecoverableFailure("The current session has been rate-limited", ""),
    ).toBe(true);
    expect(isRecoverableFailure("Private video", "")).toBe(false);
    expect(isRecoverableFailure("Video unavailable", "")).toBe(false);
  });

  it("defaults unknown failures to retryable", () => {
    expect(classifyFailure("ERROR: something unexpected happened", "")).toBe(
      "retryable",
    );
    expect(classifyFailure(undefined, undefined)).toBe("retryable");
  });

  it("uses the raw log when the error line is empty", () => {
    expect(
      classifyFailure(
        "",
        "[youtube] Extracting URL: https://example.com\nERROR: [youtube] abc: Video unavailable. This video is not available\n",
      ),
    ).toBe("permanent");
  });
});

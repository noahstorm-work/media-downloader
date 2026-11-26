import { beforeEach, describe, expect, it } from "vitest";
import { loadFormatPreference, saveFormatPreference } from "./formatPreference";
import { DEFAULT_FORMAT } from "./types";

const KEY = "media-downloader:format";

describe("format preference", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("returns the defaults when nothing was saved", () => {
    expect(loadFormatPreference()).toEqual({
      kind: DEFAULT_FORMAT.kind,
      quality: DEFAULT_FORMAT.quality,
      container: DEFAULT_FORMAT.container,
      audioFormat: DEFAULT_FORMAT.audioFormat,
      audioQuality: DEFAULT_FORMAT.audioQuality,
    });
  });

  it("round-trips the common video and audio choices", () => {
    saveFormatPreference({
      ...DEFAULT_FORMAT,
      kind: "audio",
      audioFormat: "opus",
      audioQuality: "192",
      quality: "1080",
      container: "mkv",
    });

    expect(loadFormatPreference()).toMatchObject({
      kind: "audio",
      audioFormat: "opus",
      audioQuality: "192",
      quality: "1080",
      container: "mkv",
    });
  });

  it("ignores advanced options and unknown values", () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        kind: "video",
        quality: "9999",
        container: "avi",
        audioFormat: "exe",
        audioQuality: "320",
        customFormat: "bestvideo",
        clipStart: "00:10",
      }),
    );

    expect(loadFormatPreference()).toEqual({
      kind: "video",
      quality: DEFAULT_FORMAT.quality,
      container: DEFAULT_FORMAT.container,
      audioFormat: DEFAULT_FORMAT.audioFormat,
      audioQuality: "320",
    });
  });

  it("survives corrupted storage", () => {
    window.localStorage.setItem(KEY, "{not json");

    expect(loadFormatPreference().kind).toBe(DEFAULT_FORMAT.kind);
  });
});

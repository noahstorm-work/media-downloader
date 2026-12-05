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
      videoCodec: DEFAULT_FORMAT.videoCodec,
      videoFps: DEFAULT_FORMAT.videoFps,
      audioSampleRate: DEFAULT_FORMAT.audioSampleRate,
      audioChannels: DEFAULT_FORMAT.audioChannels,
    });
  });

  it("round-trips the common video and audio choices", () => {
    saveFormatPreference({
      ...DEFAULT_FORMAT,
      kind: "audio",
      audioFormat: "vorbis",
      audioQuality: "192",
      audioSampleRate: "48000",
      audioChannels: "mono",
      quality: "1080",
      container: "mkv",
      videoCodec: "av1",
      videoFps: "60",
    });

    expect(loadFormatPreference()).toMatchObject({
      kind: "audio",
      audioFormat: "vorbis",
      audioQuality: "192",
      audioSampleRate: "48000",
      audioChannels: "mono",
      quality: "1080",
      container: "mkv",
      videoCodec: "av1",
      videoFps: "60",
    });
  });

  it("accepts the expanded containers and formats", () => {
    saveFormatPreference({
      ...DEFAULT_FORMAT,
      container: "avi",
      videoCodec: "h265",
    });

    expect(loadFormatPreference()).toMatchObject({
      container: "avi",
      videoCodec: "h265",
    });
  });

  it("ignores advanced options and unknown values", () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        kind: "video",
        quality: "9999",
        container: "exe",
        audioFormat: "exe",
        audioQuality: "320",
        videoCodec: "theora",
        videoFps: "144",
        audioSampleRate: "1234",
        audioChannels: "5.1",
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
      videoCodec: DEFAULT_FORMAT.videoCodec,
      videoFps: DEFAULT_FORMAT.videoFps,
      audioSampleRate: DEFAULT_FORMAT.audioSampleRate,
      audioChannels: DEFAULT_FORMAT.audioChannels,
    });
  });

  it("survives corrupted storage", () => {
    window.localStorage.setItem(KEY, "{not json");

    expect(loadFormatPreference().kind).toBe(DEFAULT_FORMAT.kind);
  });
});

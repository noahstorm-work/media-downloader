import { describe, expect, it } from "vitest";
import { hasVideoFormats, type MediaInfo } from "./types";

function media(vcodec: string): MediaInfo {
  return {
    id: "id",
    title: "Title",
    webpageUrl: "https://example.com/watch",
    isLive: false,
    subtitles: [],
    formats: [
      {
        formatId: "f",
        ext: "m4a",
        vcodec,
        acodec: "mp4a",
        quality: "160 kbps",
        kind: vcodec === "none" ? "audio" : "video",
      },
    ],
  };
}

describe("hasVideoFormats", () => {
  it("recognises a video stream", () => {
    expect(hasVideoFormats(media("avc1"))).toBe(true);
  });

  it("recognises an audio-only source", () => {
    expect(hasVideoFormats(media("none"))).toBe(false);
  });

  it("treats an unreported codec as video-capable", () => {
    expect(hasVideoFormats(media(""))).toBe(true);
    expect(hasVideoFormats({ ...media("none"), formats: [] })).toBe(true);
  });

  it("leaves flat playlists video-capable", () => {
    expect(hasVideoFormats(undefined)).toBe(true);
  });
});

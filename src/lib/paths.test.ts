import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILENAME_PATTERN,
  DEFAULT_PLAYLIST_FILENAME_PATTERN,
  previewPath,
} from "./paths";

describe("previewPath", () => {
  it("shows the kind and collection folders for a single video", () => {
    expect(previewPath("C:\\Downloads", DEFAULT_FILENAME_PATTERN, false)).toBe(
      "C:\\Downloads\\Media Downloader\\Video\\Single\\Channel Name\\Video title.mp4",
    );
  });

  it("uses the playlist folder and index for playlists", () => {
    expect(
      previewPath("C:\\Downloads", DEFAULT_PLAYLIST_FILENAME_PATTERN, true),
    ).toBe(
      "C:\\Downloads\\Media Downloader\\Video\\Playlist\\Playlist name\\01 - Video title.mp4",
    );
  });

  it("falls back to a Downloads folder when none is set", () => {
    expect(previewPath("", "{title}", false, "mp3")).toBe(
      "Downloads/Video title.mp3",
    );
  });
});

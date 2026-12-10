import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  AUDIO_SELECTOR,
  VIDEO_SELECTOR,
  classifyFailure,
  describeMetadata,
  engineCandidates,
  entryUrl,
  findBinary,
  formatCanaryRow,
  formatTableRow,
  namingCheck,
  normalizeUrl,
  pickVideoStream,
  renderEvidence,
  readableSlugTitle,
  slugLooksLikeId,
  slugify,
  titleFromUrl,
} from "../../scripts/probe-site.mjs";

const tempDirs = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "md-probe-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("normalizeUrl", () => {
  it("accepts http and https and rejects everything else", () => {
    assert.equal(normalizeUrl(" https://example.com "), "https://example.com/");
    assert.throws(() => normalizeUrl("ftp://example.com"), /http/);
    assert.throws(() => normalizeUrl("not a url"), /valid URL/);
  });
});

describe("describeMetadata", () => {
  it("counts a missing codec as video, like the app does", () => {
    const meta = describeMetadata({
      _type: "video",
      title: "Clip",
      duration: 37,
      formats: [
        { vcodec: "none", acodec: "mp3" },
        { vcodec: "h264", acodec: "aac" },
        { acodec: "aac" },
      ],
    });
    assert.equal(meta.type, "video");
    assert.equal(meta.formatCount, 3);
    assert.equal(meta.audioOnlyFormatCount, 1);
    assert.equal(meta.videoFormatCount, 2);
    assert.equal(meta.unknownCodecFormatCount, 1);
    assert.equal(meta.duration, 37);
  });

  it("flags signed media URLs and counts slug-named entries separately", () => {
    const meta = describeMetadata({
      _type: "playlist",
      title: "Show",
      entries: [
        { title: "One", url: "https://site.test/one" },
        { url: "https://cdn.test/two.m3u8?expire=123" },
        { title: "Three", url: "https://site.test/three" },
        { id: "7" },
      ],
    });
    assert.equal(meta.entryCount, 4);
    assert.equal(meta.entryUrlCount, 3);
    assert.deepEqual(meta.mediaEntryUrls, [
      "https://cdn.test/two.m3u8?expire=123",
    ]);
    // The app names the second entry "Two.m3u8" from its URL, so only the
    // entry with no URL at all keeps a bare id.
    assert.equal(meta.slugEntryTitles, 1);
    assert.equal(meta.missingEntryTitles, 1);
  });
});

describe("entry titles match the app", () => {
  it("derives the same readable name as parse_playlist() does", () => {
    // The first two cases are the fixture in
    // flat_entries_without_titles_fall_back_to_the_page_slug() in ytdlp.rs.
    assert.equal(
      titleFromUrl("https://soundcloud.com/forss/city-ports"),
      "City ports",
    );
    assert.equal(
      titleFromUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
      null,
    );
    assert.equal(titleFromUrl("https://site.test/track/2024"), null);
    assert.equal(titleFromUrl("/"), null);
    assert.equal(titleFromUrl("https://site.test/a-b_c/?utm=1"), "A b c");
    assert.equal(
      titleFromUrl("https://cdn.test/two.m3u8?expire=123"),
      "Two.m3u8",
    );
    assert.equal(titleFromUrl(""), null);
  });

  it("keeps the probe rule sourced from the Rust engine", () => {
    const rust = fs.readFileSync(
      path.resolve("src-tauri/src/engine/ytdlp.rs"),
      "utf8",
    );
    assert.ok(
      rust.includes("fn title_from_url("),
      "title_from_url() disappeared from ytdlp.rs",
    );
    assert.ok(
      rust.includes("flat_entries_without_titles_fall_back_to_the_page_slug"),
      "the Rust slug-title fixture is gone",
    );
  });

  it("prefers the page URL over a signed media URL, like entry_url()", () => {
    assert.equal(
      entryUrl({
        webpage_url: "https://site.test/show/one",
        url: "https://cdn.test/one.m3u8?expire=1",
      }),
      "https://site.test/show/one",
    );
    assert.equal(
      entryUrl({ id: "dQw4w9WgXcQ", ie_key: "Youtube" }),
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );
    assert.equal(entryUrl({ id: "290" }), null);
  });

  it("treats an id-shaped slug as missing, not readable", () => {
    const meta = describeMetadata({
      _type: "playlist",
      entries: [
        { url: "https://www.dailymotion.com/video/x7tgad0" },
        { url: "https://www.nicovideo.jp/watch/sm9" },
        { url: "https://soundcloud.com/forss/city-ports" },
      ],
    });
    assert.equal(meta.slugEntryTitles, 1);
    assert.equal(meta.missingEntryTitles, 2);
  });
});

describe("slugLooksLikeId", () => {
  it("separates title slugs from extractor ids", () => {
    assert.equal(slugLooksLikeId("city-ports"), false);
    assert.equal(slugLooksLikeId("tim_urban_mind"), false);
    assert.equal(slugLooksLikeId("two.m3u8"), false);
    assert.equal(slugLooksLikeId("beans"), false);
    assert.equal(slugLooksLikeId("x7tgad0"), true);
    assert.equal(slugLooksLikeId("sm9"), true);
    assert.equal(slugLooksLikeId("dQw4w9WgXcQ"), true);
    assert.equal(slugLooksLikeId(""), true);
  });

  it("judges the slug the app would print", () => {
    assert.equal(
      readableSlugTitle("https://www.dailymotion.com/video/x7tgad0"),
      false,
    );
    assert.equal(
      readableSlugTitle("https://www.nicovideo.jp/watch/sm9"),
      false,
    );
    assert.equal(
      readableSlugTitle(
        "https://www.ted.com/talks/tim_urban_inside_the_mind_of_a_master",
      ),
      true,
    );
  });
});

describe("namingCheck", () => {
  it("accepts a long collection with a few id-named entries", () => {
    assert.equal(
      namingCheck("entries", {
        entryCount: 2678,
        missingEntryTitles: 7,
        slugEntryTitles: 0,
      }).ok,
      true,
    );
  });

  it("counts page-slug names as readable, because the app shows them", () => {
    assert.equal(
      namingCheck("entries", {
        entryCount: 48,
        missingEntryTitles: 0,
        slugEntryTitles: 48,
      }).ok,
      true,
    );
  });

  it("fails a collection where most entries would show a bare id", () => {
    const check = namingCheck("entries", {
      entryCount: 11,
      missingEntryTitles: 6,
      slugEntryTitles: 5,
    });
    assert.equal(check.ok, false);
    assert.match(check.detail, /6 would show an id/);
  });
});

describe("pickVideoStream", () => {
  it("finds the picture when the audio stream is listed first", () => {
    const stream = pickVideoStream([
      { codec_type: "audio", codec_name: "aac" },
      { codec_type: "video", codec_name: "h264", width: 1920, height: 1080 },
    ]);
    assert.equal(stream.width, 1920);
    assert.equal(stream.height, 1080);
  });

  it("falls back to the first stream for audio-only files", () => {
    const stream = pickVideoStream([
      { codec_type: "audio", codec_name: "mp3", width: 0, height: 0 },
    ]);
    assert.equal(stream.codec_name, "mp3");
    assert.equal(stream.width, 0);
  });
});

describe("classifyFailure", () => {
  it("separates runner blocks from real extractor failures", () => {
    assert.equal(
      classifyFailure("Sign in to confirm you are not a bot"),
      "blocked",
    );
    assert.equal(
      classifyFailure(
        "ERROR: [TikTok] 123: Your IP address is blocked from accessing this post",
      ),
      "blocked",
    );
    assert.equal(
      classifyFailure("ERROR: [mixcloud] Track not found"),
      "unavailable",
    );
    assert.equal(
      classifyFailure(
        "ERROR: [BiliBili] 1GJ: This video may be deleted or geo-restricted",
      ),
      "blocked",
    );
    assert.equal(
      classifyFailure(
        "ERROR: Unable to download webpage: HTTP Error 410: Gone",
      ),
      "unavailable",
    );
    assert.equal(
      classifyFailure("ERROR: [jamendo] 999999999: list index out of range"),
      "unavailable",
    );
    assert.equal(
      classifyFailure("ERROR: [loom] abc: No video formats found!"),
      "unavailable",
    );
    assert.equal(
      classifyFailure(
        "ERROR: Unsupported URL: https://odysee.com/@Odysee:8/deleted-video:3",
      ),
      "unsupported",
    );
    assert.equal(
      classifyFailure(
        "ERROR: [wikimedia.org] File:Example.jpg: Unable to extract video info",
      ),
      "unsupported",
    );
    assert.equal(
      classifyFailure("ERROR: unable to extract player data"),
      "unknown",
    );
  });
});

describe("formatting", () => {
  it("slugifies a name", () => {
    assert.equal(slugify("PeerTube playlist"), "peertube-playlist");
    assert.equal(slugify("  Twitch: clips!  "), "twitch-clips");
  });

  it("renders a canary matrix entry", () => {
    assert.equal(
      formatCanaryRow({
        name: "Twitch clip",
        slug: "twitch-clip",
        url: "https://www.twitch.tv/x/clip/y",
        expect: "video",
      }),
      [
        "          - name: Twitch clip",
        "            slug: twitch-clip",
        "            url: https://www.twitch.tv/x/clip/y",
        "            expect: video",
      ].join("\n"),
    );
  });

  it("renders a site table row", () => {
    assert.equal(
      formatTableRow({
        site: "TikTok profile",
        url: "https://www.tiktok.com/@tiktok",
        expected: "Playlist with entries",
      }),
      "| TikTok profile | `https://www.tiktok.com/@tiktok` | Playlist with entries |",
    );
  });

  it("renders evidence with the measured numbers", () => {
    const text = renderEvidence({
      url: "https://site.test/a",
      meta: { type: "video", formatCount: 8, entryCount: 0 },
      download: {
        kind: "video",
        bytes: 7911773,
        codecs: ["hevc", "aac"],
        width: 1080,
        height: 1920,
        duration: 39.552,
      },
      collection: {
        url: "https://site.test/profile",
        meta: { entryCount: 1487, mediaEntryUrls: [] },
      },
      failure: { message: "Track not found", classification: "unavailable" },
    });
    assert.match(text, /"video"/);
    assert.match(text, /7,911,773-byte/);
    assert.match(text, /1080x1920/);
    assert.match(text, /39\.55 s/);
    assert.match(text, /1,487-entry playlist/);
    assert.match(text, /Track not found/);
    assert.match(
      renderEvidence({
        url: "https://site.test/one",
        meta: { type: "video", formatCount: 1, entryCount: 0 },
      }),
      /with 1 format\b/,
    );
  });
});

describe("engine discovery", () => {
  it("prefers the app data directory on Windows", () => {
    const dirs = engineCandidates({
      platform: "win32",
      env: { APPDATA: "C:/Users/x/AppData/Roaming" },
      repoRoot: "C:/repo",
    });
    assert.equal(
      dirs[0],
      path.normalize("C:/Users/x/AppData/Roaming/media-downloader/bin"),
    );
    assert.equal(dirs[1], path.normalize("C:/repo/src-tauri/binaries"));
  });

  it("uses the platform data directory on macOS and Linux", () => {
    assert.deepEqual(
      engineCandidates({
        platform: "darwin",
        env: { HOME: "/Users/x" },
        repoRoot: "/repo",
      })[0],
      path.normalize(
        "/Users/x/Library/Application Support/media-downloader/bin",
      ),
    );
    assert.deepEqual(
      engineCandidates({
        platform: "linux",
        env: { HOME: "/home/x", XDG_DATA_HOME: "/data" },
        repoRoot: "/repo",
      })[0],
      path.normalize("/data/media-downloader/bin"),
    );
  });

  it("finds both installed and pinned binary names", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, "yt-dlp.exe"), "");
    fs.writeFileSync(path.join(dir, "yt-dlp-x86_64-unknown-linux-gnu"), "");
    assert.equal(
      findBinary(dir, "yt-dlp", "win32"),
      path.join(dir, "yt-dlp.exe"),
    );
    assert.equal(
      findBinary(dir, "yt-dlp", "linux"),
      path.join(dir, "yt-dlp-x86_64-unknown-linux-gnu"),
    );
  });
});

describe("selectors", () => {
  it("keeps the audio selector in step with the Rust engine", () => {
    const rust = fs.readFileSync(
      path.resolve("src-tauri/src/engine/ytdlp.rs"),
      "utf8",
    );
    assert.ok(
      rust.includes(AUDIO_SELECTOR),
      "audio selector drifted from ytdlp.rs",
    );
  });

  it("keeps the video probe in step with the default MP4 path", () => {
    assert.equal(VIDEO_SELECTOR, "bv*[vcodec^=avc1]+ba[acodec^=mp4a]/bv*+ba/b");
  });
});

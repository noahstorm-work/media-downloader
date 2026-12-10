#!/usr/bin/env node
// Probe a candidate site with the bundled engines before adding it to the
// tested list. The probe runs the same checks the release process needs:
// metadata shape, collection enumeration, a real download through the app's
// selectors, and the failure text the Download Doctor must explain.
//
// Usage:
//   pnpm probe:site <url> --expect video --download
//   pnpm probe:site <url> --expect playlist --name "Site playlist" --slug site-playlist
//   pnpm probe:site <url> --collection <playlist-url> --error-url <removed-url>
//
// Output is a human report plus ready-to-paste canary, site-table and evidence
// snippets. `--json <file>` writes the measurements for docs/TESTING.md.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Mirror video_selector("best", Some("mp4"), None, None) in ytdlp.rs: prefer
// H.264/AAC, then merge any video and audio, then take the best combined file.
export const VIDEO_SELECTOR = "bv*[vcodec^=avc1]+ba[acodec^=mp4a]/bv*+ba/b";
// Keep this in step with the audio branch in src-tauri/src/engine/ytdlp.rs:
// lossy outputs must not pull a lossless source only to re-encode it.
export const AUDIO_SELECTOR =
  "ba[acodec!*=pcm][acodec!*=alac][acodec!*=flac][acodec!*=wav][acodec!*=aiff]/ba/b";

const BLOCKED =
  /sign in|log ?in|private|not available in your country|geo-restricted|geo restricted|rate limit|too many requests|429|timed out|connection reset|temporary failure|ip address is blocked/i;
const UNAVAILABLE =
  /video unavailable|video is unavailable|not found|track not found|no longer available|http error 40[34]|http error 410|does not exist|list index out of range|no video formats found/i;
// The Download Doctor also translates "Unsupported URL" into an actionable
// card, which is what a deleted Odysee claim returns.
const UNSUPPORTED =
  /unsupported url|no suitable extractor|unable to extract video info/i;

const MEDIA_EXTENSIONS =
  /\.(m3u8|mpd|mp4|m4a|m4v|webm|mp3|ogg|opus|flac|wav|aiff|mov)(\?|$)/i;
const SIGNED_PARAMS = /(^|[?&])(expire|expires|signature|sig|token|hdnts)=/i;

/** Accept only absolute HTTP(S) URLs; everything else is a typo. */
export function normalizeUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value).trim());
  } catch {
    throw new Error(`Not a valid URL: ${value}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Only http and https URLs are supported: ${value}`);
  }
  return parsed.toString();
}

/**
 * Where the app keeps its engines, newest convention first. The repo copy is a
 * fallback for CI and for a fresh checkout before the app has run once.
 */
export function engineCandidates({ platform, env, repoRoot }) {
  const dirs = [];
  if (env.MD_ENGINE_DIR) dirs.push(env.MD_ENGINE_DIR);
  if (platform === "win32") {
    const appData =
      env.APPDATA || path.join(env.USERPROFILE || "", "AppData", "Roaming");
    if (appData) dirs.push(path.join(appData, "media-downloader", "bin"));
  } else if (platform === "darwin") {
    if (env.HOME) {
      dirs.push(
        path.join(
          env.HOME,
          "Library",
          "Application Support",
          "media-downloader",
          "bin",
        ),
      );
    }
  } else if (env.HOME) {
    const data = env.XDG_DATA_HOME || path.join(env.HOME, ".local", "share");
    dirs.push(path.join(data, "media-downloader", "bin"));
  }
  if (repoRoot) dirs.push(path.join(repoRoot, "src-tauri", "binaries"));
  return [...new Set(dirs)];
}

/** Find a runnable binary, honoring both the installed and repo names. */
export function findBinary(dir, name, platform) {
  const ext = platform === "win32" ? ".exe" : "";
  const candidates = [
    path.join(dir, `${name}${ext}`),
    ...fs
      .readdirSync(dir)
      .filter(
        (file) => file.startsWith(`${name}-`) || file.startsWith(`${name}.`),
      )
      .map((file) => path.join(dir, file)),
  ];
  return candidates.find((file) => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

const isMediaUrl = (url) =>
  MEDIA_EXTENSIONS.test(url) || SIGNED_PARAMS.test(url);

const isHttpUrl = (url) =>
  url.startsWith("http://") || url.startsWith("https://");

const hasEntryTitle = (entry) =>
  typeof entry.title === "string" && entry.title.trim() !== "";

/**
 * Which URL identifies an entry, mirroring entry_url() in ytdlp.rs: a page URL
 * wins over a signed CDN "url", and flat YouTube entries may carry only an id.
 */
export function entryUrl(entry) {
  const value = entry || {};
  for (const key of ["webpage_url", "original_url", "url"]) {
    if (typeof value[key] === "string" && isHttpUrl(value[key])) {
      return value[key];
    }
  }
  const id = typeof value.id === "string" && value.id ? value.id : null;
  if (!id) return null;
  const ieKey = String(value.ie_key || "").toLowerCase();
  return ieKey.includes("youtube")
    ? `https://www.youtube.com/watch?v=${id}`
    : null;
}

/** The last path segment of a page URL, which is what names an entry. */
export function slugOf(url) {
  if (!url) return "";
  const page = String(url).split(/[?#]/)[0].replace(/[/]+$/, "");
  return page.split("/").pop() || "";
}

/**
 * Mirror of title_from_url() in ytdlp.rs. Flat listings from some extractors
 * carry no per-entry title, so the app names those entries from the page slug;
 * the probe has to judge titles by the same rule or it fails entries the app
 * displays correctly.
 */
export function titleFromUrl(url) {
  const slug = slugOf(url);
  if (!slug || slug === "watch" || /^[0-9]+$/.test(slug)) return null;
  const words = slug.replace(/[_-]/g, " ").trim();
  if (!words) return null;
  const [first, ...rest] = [...words];
  return first.toUpperCase() + rest.join("");
}

/**
 * A single-token slug with digits or capitals reads as an extractor id, not a
 * name: "x7tgad0", "sm9", "dQw4w9WgXcQ". Title slugs separate words with "-" or
 * "_" and media filenames carry a dot, so those stay readable. The check is
 * deliberately conservative: a false positive only keeps a collection out of
 * the support table, while a false negative promises a queue nobody can read.
 */
export function slugLooksLikeId(slug) {
  if (!slug || slug === "watch") return true;
  if (/[._-]/.test(slug)) return false;
  return /[0-9A-Z]/.test(slug);
}

/** Whether the app's page-slug fallback produces a name and not an id. */
export function readableSlugTitle(url) {
  const slug = slugOf(url);
  if (!slug || slug === "watch" || /^[0-9]+$/.test(slug)) return false;
  return !slugLooksLikeId(slug);
}

/** Turn `--dump-single-json` output into the facts a support claim needs. */
export function describeMetadata(json) {
  const formats = Array.isArray(json.formats) ? json.formats : [];
  const entries = Array.isArray(json.entries) ? json.entries : [];
  const entryUrls = entries.map((entry) => entryUrl(entry) || "");
  // Mirrors parse_playlist() in ytdlp.rs: an entry without a title is named
  // from its page slug. A slug that is really an extractor id (Dailymotion's
  // "x7tgad0", Niconico's "sm9") gives the queue an id-shaped name, which is
  // no better than a bare id, so it counts as missing.
  const slugFallbacks = entries.map(
    (entry, index) =>
      !hasEntryTitle(entry) && readableSlugTitle(entryUrls[index]),
  );
  return {
    type: json._type || "unknown",
    title: json.title || null,
    formatCount: formats.length,
    // A missing vcodec means "not reported", not "no video stream"; only an
    // explicit "none" is audio-only. This matches hasVideoFormats() in the app.
    videoFormatCount: formats.filter((format) => format.vcodec !== "none")
      .length,
    audioOnlyFormatCount: formats.filter((format) => format.vcodec === "none")
      .length,
    unknownCodecFormatCount: formats.filter((format) => !format.vcodec).length,
    entryCount: entries.length,
    entryUrlCount: entryUrls.filter(Boolean).length,
    mediaEntryUrls: entryUrls.filter((url) => url && isMediaUrl(url)),
    slugEntryTitles: slugFallbacks.filter(Boolean).length,
    missingEntryTitles: entries.filter(
      (entry, index) => !hasEntryTitle(entry) && !slugFallbacks[index],
    ).length,
    duration: typeof json.duration === "number" ? json.duration : null,
  };
}

/** Explain a failed probe the same way the canary does. */
export function classifyFailure(stderr) {
  const text = String(stderr || "");
  if (BLOCKED.test(text)) return "blocked";
  if (UNSUPPORTED.test(text)) return "unsupported";
  if (UNAVAILABLE.test(text)) return "unavailable";
  return "unknown";
}

/**
 * The queue names an entry from its title, then from a readable page slug, then
 * from the extractor id. "Readable" excludes id-shaped slugs: the app would
 * print "X7tgad0" for a Dailymotion entry, which is an id with a capital
 * letter, not a name. A long tail of id-named entries (TikTok lists a couple of
 * pinned posts that way) is normal extractor behaviour; a collection where most
 * entries have no name is not a usable queue.
 */
export function namingCheck(label, meta) {
  const bare = meta.missingEntryTitles;
  const mostlyBare = meta.entryCount > 0 && bare > meta.entryCount / 2;
  const parts = [];
  if (bare) parts.push(`${bare} would show an id, not a name`);
  if (meta.slugEntryTitles) {
    parts.push(`${meta.slugEntryTitles} use the page slug, as the app does`);
  }
  return {
    name: `${label} carry readable names`,
    ok: !mostlyBare,
    detail: parts.length ? parts.join(", ") : undefined,
  };
}

export function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function formatCanaryRow({ name, slug, url, expect }) {
  return [
    `          - name: ${name}`,
    `            slug: ${slug}`,
    `            url: ${url}`,
    `            expect: ${expect}`,
  ].join("\n");
}

export function formatTableRow({ site, url, expected }) {
  return `| ${site} | \`${url}\` | ${expected} |`;
}

/** One paragraph that can go straight into docs/TESTING.md. */
export function renderEvidence({ url, meta, download, collection, failure }) {
  const parts = [];
  parts.push(`\`${url}\` returned \`_type: "${meta.type}"\``);
  if (meta.formatCount > 0) {
    parts.push(
      `with ${meta.formatCount} ${meta.formatCount === 1 ? "format" : "formats"}`,
    );
  }
  if (meta.entryCount > 0) {
    parts.push(
      `with ${meta.entryCount} ${meta.entryCount === 1 ? "entry" : "entries"}`,
    );
  }
  let text = parts.join(" ") + ".";
  if (download) {
    text += ` The app's ${download.kind} path produced a ${download.bytes.toLocaleString("en-US")}-byte`;
    text += ` ${download.codecs.join("/")} file`;
    if (download.width && download.height)
      text += ` at ${download.width}x${download.height}`;
    text += ` with a duration of ${download.duration?.toFixed(2)} s.`;
  }
  if (collection) {
    text += ` \`${collection.url}\` returned a ${collection.meta.entryCount.toLocaleString("en-US")}-entry playlist`;
    text += collection.meta.mediaEntryUrls.length
      ? `, and ${collection.meta.mediaEntryUrls.length} entries pointed at a media URL instead of a page.`
      : ` with page URLs.`;
    if (collection.meta.slugEntryTitles) {
      text += ` ${collection.meta.slugEntryTitles} entries carry no title and use the app's page-slug fallback.`;
    }
  }
  if (failure) {
    text += ` A failing URL produced \`${failure.message}\`, classified as ${failure.classification}.`;
  }
  return text;
}

function run(command, args, { cwd, timeoutMs } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status ?? (result.error ? 1 : 0),
    stdout: result.stdout || "",
    stderr: result.stderr || (result.error ? String(result.error.message) : ""),
  };
}

function parseJson(text, what) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} did not return JSON`);
  }
}

function probeMetadata(ytdlp, url, timeoutSeconds) {
  return run(
    ytdlp,
    [
      "--ignore-config",
      "--flat-playlist",
      "--simulate",
      "--no-warnings",
      "--socket-timeout",
      String(timeoutSeconds),
      "--retries",
      "2",
      "--dump-single-json",
      url,
    ],
    { timeoutMs: (timeoutSeconds + 30) * 1000 },
  );
}

function lastErrorLines(stderr) {
  return String(stderr)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3)
    .join("\n");
}

/** ffprobe does not promise stream order; audio is often listed first. */
export function pickVideoStream(streams) {
  const list = Array.isArray(streams) ? streams : [];
  return list.find((entry) => entry.width && entry.height) || list[0] || {};
}

function probeDownload({
  ytdlp,
  ffmpeg,
  ffprobe,
  url,
  kind,
  timeoutSeconds,
  dir,
}) {
  const selector = kind === "audio" ? AUDIO_SELECTOR : VIDEO_SELECTOR;
  const args = [
    "--ignore-config",
    "--no-playlist",
    "--no-warnings",
    "--socket-timeout",
    String(timeoutSeconds),
    "--retries",
    "2",
    "--ffmpeg-location",
    path.dirname(ffmpeg),
    "-f",
    selector,
    "-o",
    path.join(dir, "probe.%(ext)s"),
    url,
  ];
  if (kind === "audio") args.push("-x", "--audio-format", "mp3");
  else args.push("--merge-output-format", "mp4");

  const started = Date.now();
  const result = run(ytdlp, args, { timeoutMs: (timeoutSeconds + 900) * 1000 });
  if (result.status !== 0) {
    return {
      ok: false,
      error: lastErrorLines(result.stderr) || "download failed",
    };
  }
  const file = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith("probe."))
    .map((name) => path.join(dir, name))
    .find((candidate) => fs.statSync(candidate).isFile());
  if (!file)
    return { ok: false, error: "yt-dlp reported success but wrote no file" };

  const probe = run(
    ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration,size,bit_rate",
      "-show_entries",
      "stream=codec_name,width,height",
      "-of",
      "json",
      file,
    ],
    { timeoutMs: 120_000 },
  );
  if (probe.status !== 0)
    return { ok: false, error: `ffprobe: ${probe.stderr.trim()}` };
  const info = parseJson(probe.stdout, "ffprobe");
  const streams = info.streams || [];
  const stream = pickVideoStream(streams);
  return {
    ok: true,
    kind,
    path: file,
    bytes: fs.statSync(file).size,
    duration: Number(info.format?.duration) || null,
    bitRate: Number(info.format?.bit_rate) || null,
    codecs: streams.map((entry) => entry.codec_name).filter(Boolean),
    width: stream.width || null,
    height: stream.height || null,
    seconds: Math.round((Date.now() - started) / 1000),
  };
}

function parseArgs(argv) {
  const options = {
    expect: "video",
    download: null,
    keep: false,
    timeout: 20,
    json: null,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--expect":
        options.expect = argv[++i];
        break;
      case "--name":
        options.name = argv[++i];
        break;
      case "--slug":
        options.slug = argv[++i];
        break;
      case "--collection":
        options.collection = argv[++i];
        break;
      case "--error-url":
        options.errorUrl = argv[++i];
        break;
      case "--engines":
        options.engines = argv[++i];
        break;
      case "--json":
        options.json = argv[++i];
        break;
      case "--download": {
        const next = argv[i + 1];
        options.download =
          next && !next.startsWith("--") ? (i++, next) : "video";
        break;
      }
      case "--keep":
        options.keep = true;
        break;
      case "--timeout":
        options.timeout = Number(argv[++i]);
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        if (arg.startsWith("--")) throw new Error(`Unknown option: ${arg}`);
        positional.push(arg);
    }
  }
  if (!options.help && positional.length !== 1) {
    throw new Error("Pass exactly one URL (or --help).");
  }
  options.url = positional[0];
  return options;
}

const HELP = `Probe a site before adding it to the tested list.

  pnpm probe:site <url> [options]

  --expect video|playlist   Shape the URL must return (default: video)
  --name "Site name"        Canary row name
  --slug site-slug          Canary row slug
  --collection <url>        Also probe a playlist/channel URL
  --download [video|audio]  Download with the app's selector and ffprobe it
  --error-url <url>         Probe a removed/private URL for the Doctor text
  --engines <dir>           Directory holding yt-dlp, ffmpeg and ffprobe
  --json <file>             Write the measurements as JSON
  --keep                    Keep the downloaded file
  --timeout <seconds>       Socket timeout (default: 20)

Exit codes: 0 all checks passed, 1 candidate does not meet the bar,
2 engine or network failure worth reading, 3 the site blocked this IP.`;

export function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  if (!["video", "playlist"].includes(options.expect)) {
    throw new Error("--expect must be video or playlist");
  }
  if (options.download && !["video", "audio"].includes(options.download)) {
    throw new Error("--download must be video or audio");
  }
  const url = normalizeUrl(options.url);
  const collectionUrl = options.collection
    ? normalizeUrl(options.collection)
    : null;
  const errorUrl = options.errorUrl ? normalizeUrl(options.errorUrl) : null;

  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  );
  const platform = process.platform;
  const dirs = options.engines
    ? [options.engines]
    : engineCandidates({ platform, env: process.env, repoRoot });
  const engineDir = dirs.find((dir) => {
    try {
      return fs.existsSync(dir) && Boolean(findBinary(dir, "yt-dlp", platform));
    } catch {
      return false;
    }
  });
  if (!engineDir) {
    throw new Error(`No yt-dlp found. Tried: ${dirs.join(", ")}`);
  }
  const ytdlp = findBinary(engineDir, "yt-dlp", platform);
  const ffmpeg = findBinary(engineDir, "ffmpeg", platform);
  const ffprobe = findBinary(engineDir, "ffprobe", platform);

  console.log(`Engines: ${engineDir}`);
  const version = run(ytdlp, ["--version"], { timeoutMs: 60_000 });
  console.log(`yt-dlp: ${version.stdout.trim() || "unknown"}`);
  console.log(`Probing: ${url}\n`);

  const checks = [];
  const metadataRun = probeMetadata(ytdlp, url, options.timeout);
  if (metadataRun.status !== 0) {
    const message = lastErrorLines(metadataRun.stderr);
    const classification = classifyFailure(metadataRun.stderr);
    console.error(`Metadata failed (${classification}):\n${message}`);
    return classification === "blocked" ? 3 : 2;
  }
  const meta = describeMetadata(parseJson(metadataRun.stdout, "yt-dlp"));
  console.log(
    `Metadata: _type=${meta.type} title=${JSON.stringify(meta.title)} formats=${meta.formatCount} ` +
      `(video=${meta.videoFormatCount}, audio-only=${meta.audioOnlyFormatCount}) entries=${meta.entryCount}`,
  );
  const shapeOk =
    options.expect === "playlist"
      ? meta.type === "playlist" && meta.entryCount > 0
      : meta.type === "video" && meta.formatCount > 0;
  checks.push({ name: `metadata is ${options.expect}`, ok: shapeOk });
  if (meta.entryUrlCount > 0) {
    checks.push({
      name: "collection entries carry URLs",
      ok: meta.entryUrlCount === meta.entryCount,
      detail: `${meta.entryUrlCount}/${meta.entryCount}`,
    });
    checks.push({
      name: "entries are page URLs, not signed media URLs",
      ok: meta.mediaEntryUrls.length === 0,
      detail: meta.mediaEntryUrls.length
        ? `${meta.mediaEntryUrls.length} media URLs, e.g. ${meta.mediaEntryUrls[0]}`
        : undefined,
    });
    checks.push(namingCheck("entries", meta));
  }

  let collection = null;
  if (collectionUrl) {
    console.log(`\nProbing collection: ${collectionUrl}`);
    const result = probeMetadata(ytdlp, collectionUrl, options.timeout);
    if (result.status !== 0) {
      console.error(`Collection failed:\n${lastErrorLines(result.stderr)}`);
      checks.push({ name: "collection extracts", ok: false });
    } else {
      const collectionMeta = describeMetadata(
        parseJson(result.stdout, "yt-dlp"),
      );
      collection = { url: collectionUrl, meta: collectionMeta };
      console.log(
        `Collection: _type=${collectionMeta.type} entries=${collectionMeta.entryCount} ` +
          `mediaUrls=${collectionMeta.mediaEntryUrls.length}`,
      );
      checks.push({
        name: "collection is a playlist with entries",
        ok: collectionMeta.type === "playlist" && collectionMeta.entryCount > 0,
      });
      checks.push({
        name: "collection entries are page URLs",
        ok: collectionMeta.mediaEntryUrls.length === 0,
      });
      checks.push(namingCheck("collection entries", collectionMeta));
    }
  }

  let download = null;
  if (options.download) {
    if (!ffmpeg || !ffprobe) {
      throw new Error("--download needs ffmpeg and ffprobe next to yt-dlp");
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "md-probe-"));
    console.log(`\nDownloading (${options.download}) into ${dir}`);
    try {
      const result = probeDownload({
        ytdlp,
        ffmpeg,
        ffprobe,
        url,
        kind: options.download,
        timeoutSeconds: options.timeout,
        dir,
      });
      if (!result.ok) {
        console.error(`Download failed: ${result.error}`);
        checks.push({ name: "download produces a playable file", ok: false });
      } else {
        download = result;
        console.log(
          `Download: ${result.bytes.toLocaleString("en-US")} bytes, ${result.codecs.join("/")}, ` +
            `${result.width || "?"}x${result.height || "?"}, ${result.duration?.toFixed(2)} s ` +
            `(${result.seconds}s wall)`,
        );
        checks.push({
          name: "download produces a playable file",
          ok: Boolean(
            result.duration && result.duration > 0 && result.bytes > 0,
          ),
        });
        const wantsAudio = options.download === "audio";
        checks.push({
          name: wantsAudio
            ? "audio output has no video stream"
            : "video output has a picture",
          ok: wantsAudio
            ? !result.width
            : Boolean(result.width && result.height),
          detail: result.width
            ? `${result.width}x${result.height}`
            : "no video stream",
        });
      }
    } finally {
      if (!options.keep) fs.rmSync(dir, { recursive: true, force: true });
      else console.log(`Kept: ${dir}`);
    }
  }

  let failure = null;
  if (errorUrl) {
    console.log(`\nProbing failure path: ${errorUrl}`);
    const result = probeMetadata(ytdlp, errorUrl, options.timeout);
    if (result.status === 0) {
      console.error(
        "The error URL extracted successfully; pick a removed or private item.",
      );
      checks.push({ name: "failure URL fails as expected", ok: false });
    } else {
      const message = lastErrorLines(result.stderr);
      const classification = classifyFailure(result.stderr);
      failure = { url: errorUrl, message, classification };
      console.log(`Doctor path: ${classification}\n${message}`);
      checks.push({
        name: "failure text maps to a Doctor diagnosis",
        ok: classification !== "unknown",
      });
    }
  }

  const name = options.name || meta.title || new URL(url).hostname;
  const slug = options.slug || slugify(name);
  const expected =
    options.expect === "playlist"
      ? "Playlist with entries"
      : "One video with formats";

  console.log("\n--- canary.yml ---");
  console.log(formatCanaryRow({ name, slug, url, expect: options.expect }));
  console.log("\n--- site table ---");
  console.log(formatTableRow({ site: name, url, expected }));
  console.log("\n--- evidence ---");
  console.log(renderEvidence({ url, meta, download, collection, failure }));

  const json = {
    url,
    expect: options.expect,
    engines: { dir: engineDir, ytdlp },
    metadata: meta,
    collection,
    download,
    failure,
    checks,
  };
  if (options.json) {
    fs.writeFileSync(options.json, `${JSON.stringify(json, null, 2)}\n`);
    console.log(`\nWrote ${options.json}`);
  }

  const failed = checks.filter((check) => !check.ok);
  console.log("\n--- checks ---");
  for (const check of checks) {
    console.log(
      `${check.ok ? "PASS" : "FAIL"}  ${check.name}${check.detail ? ` (${check.detail})` : ""}`,
    );
  }
  if (failed.length > 0) {
    console.error(
      `\nCandidate does not meet the bar: ${failed.length} check(s) failed.`,
    );
    return 1;
  }
  console.log("\nAll requested checks passed.");
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}

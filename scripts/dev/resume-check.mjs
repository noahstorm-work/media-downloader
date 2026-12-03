// Manual crash-and-resume rehearsal for the packaged app.
//
// It drives the real UI through the WebView2 DevTools protocol, force-kills
// the whole process tree once the transfer is underway, relaunches the app and
// waits for the interrupted item to finish. The interesting evidence is the
// yt-dlp log line "Resuming download at byte N" stored on the finished row.
//
// Safety: point Settings -> Download folder at a scratch directory and pass
// the same directory as MD_DOWNLOAD_DIR. The script refuses to run when the
// configured folder differs, and when the queue has work in flight.
//
//   $env:MD_APP_EXE = "C:\path\to\media_downloader.exe"
//   $env:MD_DB = "$env:APPDATA\io.github.noahstorm-work.media-downloader\media-downloader.db"
//   $env:MD_DOWNLOAD_DIR = "C:\scratch\media-downloader-resume"
//   node scripts/dev/resume-check.mjs https://www.youtube.com/watch?v=...
//
// A bandwidth limit (Settings -> Bandwidth, e.g. 200K) is required so the
// transfer is still running when the kill lands. Set MD_VIDEO=1 to force a
// video download instead of the app's remembered format. See docs/TESTING.md.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "@playwright/test";

const APP = process.env.MD_APP_EXE;
const DB = process.env.MD_DB;
const DOWNLOAD_DIR = process.env.MD_DOWNLOAD_DIR;
const URL_ = process.argv[2];
const CDP = "http://127.0.0.1:9222";
const KILL_BYTES = Number(process.env.MD_KILL_BYTES ?? 800_000);
const VIDEO = process.env.MD_VIDEO === "1";
const QUALITY = process.env.MD_QUALITY ?? "144";
let child = null;

if (process.platform !== "win32") {
  console.error(
    "this driver uses WebView2 and taskkill; follow the manual steps in docs/TESTING.md instead",
  );
  process.exit(2);
}

if (!APP || !DB || !DOWNLOAD_DIR || !URL_) {
  console.error(
    "set MD_APP_EXE, MD_DB and MD_DOWNLOAD_DIR, then pass a YouTube URL",
  );
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function rows(sql, ...params) {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path));
    else out.push({ path, size: statSync(path).size });
  }
  return out;
}

async function waitFor(fn, timeoutMs, label) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function cdpReady() {
  try {
    const response = await fetch(`${CDP}/json/version`);
    return response.ok;
  } catch {
    return false;
  }
}

function appIsRunning() {
  const processes =
    spawnSync(
      "tasklist",
      ["/FI", "IMAGENAME eq media_downloader.exe", "/FO", "CSV", "/NH"],
      { encoding: "utf8" },
    ).stdout ?? "";
  return processes.includes("media_downloader.exe");
}

function assertSafeToRun() {
  if (appIsRunning()) {
    throw new Error("close the running Media Downloader first");
  }
  const savedRow = rows("SELECT value FROM settings WHERE key = 'app'")[0];
  if (!savedRow) {
    throw new Error(
      "open Settings once so the app writes its profile, then retry",
    );
  }
  const saved = JSON.parse(savedRow.value);
  if (resolve(saved.downloadDir) !== resolve(DOWNLOAD_DIR)) {
    throw new Error(
      `Settings -> Download folder is ${saved.downloadDir}; point it at ${DOWNLOAD_DIR} first`,
    );
  }
  if (!saved.bandwidthLimit) {
    throw new Error(
      "set a bandwidth limit first, or the transfer finishes before the kill",
    );
  }
  const active = rows(
    "SELECT COUNT(*) AS c FROM downloads WHERE status IN ('queued', 'downloading')",
  )[0].c;
  if (active > 0) {
    throw new Error(`${active} queued or running item(s) would be disturbed`);
  }
}

async function launch() {
  child = spawn(APP, [], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222",
    },
    stdio: "ignore",
  });
  await waitFor(cdpReady, 60_000, "the WebView2 debugging port");
}

async function page() {
  const browser = await chromium.connectOverCDP(CDP);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    for (const context of browser.contexts()) {
      for (const candidate of context.pages()) {
        if (candidate.url().startsWith("http://tauri.localhost")) {
          return { browser, page: candidate };
        }
      }
    }
    await sleep(500);
  }
  throw new Error("no WebView2 page found");
}

function killTree() {
  if (!child) return;
  spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
    stdio: "ignore",
  });
  child = null;
}

try {
  console.log("0/6 checking the profile is safe to use");
  assertSafeToRun();

  console.log("1/6 launching the app");
  await launch();
  const { page: ui } = await page();
  const origin = new URL(ui.url()).origin;

  if (VIDEO) {
    await ui.evaluate((quality) => {
      localStorage.setItem(
        "media-downloader:format",
        JSON.stringify({
          kind: "video",
          quality,
          container: "mp4",
          audioFormat: "mp3",
          audioQuality: "best",
        }),
      );
    }, QUALITY);
  }

  // Remember when the queue was empty for us. Rows are ordered by rowid, so
  // anything newer than this is the item we just added.
  const beforeMax = rows(
    "SELECT COALESCE(MAX(rowid), 0) AS m FROM downloads",
  )[0].m;

  console.log("2/6 queueing the URL through the UI");
  await ui.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  await ui.fill("#url-input", URL_);
  await ui.press("#url-input", "Enter");
  const add = ui.getByRole("button", { name: /add to queue/i });
  await add.waitFor({ timeout: 90_000 });
  await add.click();

  const rowid = await waitFor(
    () => {
      const row = rows(
        "SELECT rowid, status FROM downloads WHERE rowid > ? ORDER BY rowid DESC LIMIT 1",
        beforeMax,
      )[0];
      return row && row.status !== "queued" ? row.rowid : null;
    },
    30_000,
    "the queued row to start",
  );

  console.log("3/6 waiting for real progress before killing the process tree");
  const before = await waitFor(
    () => {
      const row = rows(
        "SELECT rowid, id, status, progress, downloaded_size, total_size, interrupted, raw_log FROM downloads WHERE rowid = ?",
        rowid,
      )[0];
      return row && row.downloaded_size >= KILL_BYTES ? row : null;
    },
    180_000,
    "the transfer to pass the kill threshold",
  );
  const partsBefore = walk(DOWNLOAD_DIR).filter((file) =>
    file.path.endsWith(".part"),
  );
  const bytesBefore = partsBefore.reduce((sum, file) => sum + file.size, 0);
  console.log(
    `    row ${before.id}: ${before.downloaded_size} bytes, ${partsBefore.length} partial file(s), ${bytesBefore} bytes on disk`,
  );

  console.log("4/6 force-killing the whole tree");
  killTree();
  await sleep(1500);

  const crashed = rows(
    "SELECT rowid, id, status, progress, downloaded_size, total_size, interrupted, raw_log FROM downloads WHERE rowid = ?",
    rowid,
  )[0];
  if (crashed.status !== "downloading") {
    throw new Error(
      `expected the crashed row to still say downloading, got ${crashed.status}`,
    );
  }
  if (!crashed.downloaded_size || crashed.downloaded_size <= 0) {
    throw new Error("the crashed row lost its saved progress");
  }

  console.log("5/6 relaunching and letting it resume");
  await launch();
  const resumed = await waitFor(
    () => {
      const row = rows(
        "SELECT rowid, id, status, progress, downloaded_size, total_size, interrupted, raw_log FROM downloads WHERE rowid = ?",
        rowid,
      )[0];
      return row && ["completed", "failed", "cancelled"].includes(row.status)
        ? row
        : null;
    },
    600_000,
    "the resumed download to finish",
  );

  console.log("6/6 checking the evidence");
  const log = resumed.raw_log || "";
  const resumeLine =
    log
      .split(/\r?\n/)
      .find((line) => /Resuming download at byte/i.test(line)) || "";
  console.log(`    final status: ${resumed.status}`);
  console.log(`    final progress: ${resumed.progress}`);
  console.log(
    `    final size: ${resumed.downloaded_size}/${resumed.total_size}`,
  );
  console.log(`    resume evidence: ${resumeLine || "NONE"}`);
  if (resumed.status !== "completed") {
    throw new Error(`download ended as ${resumed.status}: ${log.slice(-800)}`);
  }
  if (!resumeLine) {
    throw new Error("yt-dlp never reported resuming the partial file");
  }

  console.log("\nRESUME REHEARSAL PASSED");
} finally {
  killTree();
  await sleep(500);
}

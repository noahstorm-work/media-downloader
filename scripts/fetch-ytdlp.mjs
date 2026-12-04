#!/usr/bin/env node
// Downloads the yt-dlp binary for the current target into the location Tauri
// expects for an external binary: src-tauri/binaries/yt-dlp-<target-triple>[.exe].
//
// yt-dlp is bundled so a fresh install can download without the user finding
// and installing the engine first. The per-user copy can still update itself.
//
// Usage: node scripts/fetch-ytdlp.mjs [--force]
// Set YTDLP_VERSION or YTDLP_TARGET to override the pinned version or the
// target triple (useful when cross-compiling).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const YTDLP_VERSION = process.env.YTDLP_VERSION || "2026.11.23";
const RELEASE_URL = `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}`;

const FALLBACK_TRIPLES = {
  "win32-x64": "x86_64-pc-windows-msvc",
  "win32-arm64": "aarch64-pc-windows-msvc",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
};

const projectRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const binariesDir = path.join(projectRoot, "src-tauri", "binaries");
const force = process.argv.includes("--force");

function targetTriple() {
  const override = process.env.YTDLP_TARGET;
  if (override) {
    return override;
  }
  try {
    const triple = execFileSync("rustc", ["--print", "host-tuple"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (triple) {
      return triple;
    }
  } catch {
    // rustc may be missing or too old for --print host-tuple; use the mapping.
  }
  const triple = FALLBACK_TRIPLES[`${process.platform}-${process.arch}`];
  if (!triple) {
    throw new Error(
      `Unsupported platform ${process.platform}-${process.arch}. ` +
        "Set YTDLP_TARGET to a yt-dlp release target triple.",
    );
  }
  return triple;
}

function assetFor(triple) {
  if (triple.includes("windows")) {
    if (triple.startsWith("aarch64")) return "yt-dlp_arm64.exe";
    if (triple.startsWith("i686")) return "yt-dlp_x86.exe";
    return "yt-dlp.exe";
  }
  if (triple.includes("apple-darwin")) {
    return "yt-dlp_macos";
  }
  if (triple.includes("linux")) {
    if (triple.includes("musl")) {
      return triple.startsWith("aarch64")
        ? "yt-dlp_musllinux_aarch64"
        : "yt-dlp_musllinux";
    }
    if (triple.startsWith("aarch64")) return "yt-dlp_linux_aarch64";
    if (triple.startsWith("armv7")) {
      throw new Error(
        "yt-dlp only publishes an armv7 Linux zip; set YTDLP_TARGET to a " +
          "target with a direct binary or install yt-dlp another way.",
      );
    }
    return "yt-dlp_linux";
  }
  throw new Error(`Unsupported target triple ${triple}`);
}

async function download(url) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(
      `GET ${url} failed: ${response.status} ${response.statusText}`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

function checksumFor(checksums, asset) {
  for (const line of checksums.split(/\r?\n/)) {
    const match = line.match(/^([0-9a-f]{64})\s+\*?(.+?)\s*$/i);
    if (match && match[2] === asset) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

async function main() {
  const triple = targetTriple();
  const extension = triple.includes("windows") ? ".exe" : "";
  const asset = assetFor(triple);
  const destination = path.join(binariesDir, `yt-dlp-${triple}${extension}`);

  if (!force && fs.existsSync(destination)) {
    console.log(
      `yt-dlp sidecar already present: ${path.relative(projectRoot, destination)}`,
    );
    return;
  }

  const url = `${RELEASE_URL}/${asset}`;
  console.log(`Downloading yt-dlp ${YTDLP_VERSION} for ${triple}...`);

  const checksums = (await download(`${RELEASE_URL}/SHA2-256SUMS`)).toString(
    "utf8",
  );
  const expected = checksumFor(checksums, asset);
  if (!expected) {
    throw new Error(`No SHA-256 checksum found for ${asset}`);
  }

  // A CDN edge can occasionally serve a truncated binary. Retry with a fresh
  // download rather than failing the whole build on one bad response.
  const attempts = 3;
  let binary;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const candidate = await download(url);
    const actual = createHash("sha256").update(candidate).digest("hex");
    if (expected === actual) {
      binary = candidate;
      break;
    }
    console.warn(
      `Checksum mismatch for ${asset} (attempt ${attempt}/${attempts}, ` +
        `${candidate.length} bytes): expected ${expected}, got ${actual}`,
    );
    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
  if (!binary) {
    throw new Error(
      `Checksum mismatch for ${asset} after ${attempts} attempts`,
    );
  }

  await fsp.mkdir(binariesDir, { recursive: true });
  const temporary = `${destination}.tmp`;
  await fsp.writeFile(temporary, binary);
  await fsp.rename(temporary, destination);
  if (!extension) {
    await fsp.chmod(destination, 0o755);
  }
  console.log(
    `Saved ${path.relative(projectRoot, destination)} ` +
      `(${Math.round(binary.length / 1024 / 1024)} MB)`,
  );
}

main().catch((error) => {
  console.error(`fetch-ytdlp: ${error.message}`);
  process.exitCode = 1;
});

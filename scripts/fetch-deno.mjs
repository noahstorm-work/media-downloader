#!/usr/bin/env node
// Downloads the Deno binary for the current target into the location Tauri
// expects for an external binary: src-tauri/binaries/deno-<target-triple>[.exe].
//
// Deno is bundled with the app so yt-dlp can solve YouTube's signature
// challenge without the user installing Node.js or Deno themselves.
//
// Usage: node scripts/fetch-deno.mjs [--force]
// Set DENO_VERSION or DENO_TARGET to override the pinned version or the target
// triple (useful when cross-compiling).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const DENO_VERSION = process.env.DENO_VERSION ?? "v2.9.8";
const RELEASE_URL = `https://github.com/denoland/deno/releases/download/${DENO_VERSION}`;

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
  if (process.env.DENO_TARGET) {
    return process.env.DENO_TARGET;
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
        "Set DENO_TARGET to a Deno release target triple.",
    );
  }
  return triple;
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

function findEndOfCentralDirectory(zip) {
  const earliest = Math.max(0, zip.length - 0xffff - 22);
  for (let offset = zip.length - 22; offset >= earliest; offset -= 1) {
    if (zip.readUInt32LE(offset) === 0x06054b50) {
      return offset;
    }
  }
  throw new Error("Corrupt zip: end of central directory not found");
}

// Deno ships a zip with a single executable, so read that one entry and skip
// the rest. This avoids depending on unzip/PowerShell being available.
function readZipEntry(zip) {
  const eocd = findEndOfCentralDirectory(zip);
  const entryCount = zip.readUInt16LE(eocd + 10);
  let offset = zip.readUInt32LE(eocd + 16);

  for (let entry = 0; entry < entryCount; entry += 1) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("Corrupt zip: bad central directory entry");
    }
    const method = zip.readUInt16LE(offset + 10);
    const compressedSize = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const localOffset = zip.readUInt32LE(offset + 42);
    const name = zip.toString("utf8", offset + 46, offset + 46 + nameLength);

    if (!name.endsWith("/")) {
      const localNameLength = zip.readUInt16LE(localOffset + 26);
      const localExtraLength = zip.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const data = zip.subarray(start, start + compressedSize);
      if (method === 0) {
        return data;
      }
      if (method === 8) {
        return zlib.inflateRawSync(data);
      }
      throw new Error(`Unsupported zip compression method ${method}`);
    }

    offset += 46 + nameLength + extraLength + commentLength;
  }

  throw new Error("Corrupt zip: no file entry");
}

async function main() {
  const triple = targetTriple();
  const extension = triple.includes("windows") ? ".exe" : "";
  const asset = `deno-${triple}.zip`;
  const destination = path.join(binariesDir, `deno-${triple}${extension}`);

  if (!force && fs.existsSync(destination)) {
    console.log(
      `Deno sidecar already present: ${path.relative(projectRoot, destination)}`,
    );
    return;
  }

  const url = `${RELEASE_URL}/${asset}`;
  console.log(`Downloading Deno ${DENO_VERSION} for ${triple}...`);

  // A CDN edge can occasionally serve a truncated or stale zip. Retry with a
  // fresh download rather than failing the whole build on one bad response.
  const attempts = 3;
  let zip;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const candidate = await download(url);
    // Deno publishes the checksum either as `<hash>  <file>` or as a
    // certutil-style listing ("Hash : <HASH>"), so pick the first SHA-256 token.
    const checksumFile = (await download(`${url}.sha256sum`)).toString("utf8");
    const expected = checksumFile
      .match(/\b[0-9a-f]{64}\b/i)?.[0]
      ?.toLowerCase();
    if (!expected) {
      throw new Error(`No SHA-256 checksum found for ${asset}`);
    }
    const actual = createHash("sha256").update(candidate).digest("hex");
    if (expected === actual) {
      zip = candidate;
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
  if (!zip) {
    throw new Error(
      `Checksum mismatch for ${asset} after ${attempts} attempts`,
    );
  }

  const binary = readZipEntry(zip);
  await fsp.mkdir(binariesDir, { recursive: true });
  await fsp.writeFile(destination, binary);
  if (!extension) {
    await fsp.chmod(destination, 0o755);
  }
  console.log(
    `Saved ${path.relative(projectRoot, destination)} ` +
      `(${Math.round(binary.length / 1024 / 1024)} MB)`,
  );
}

main().catch((error) => {
  console.error(`fetch-deno: ${error.message}`);
  process.exitCode = 1;
});

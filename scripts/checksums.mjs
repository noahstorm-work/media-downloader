#!/usr/bin/env node
// Writes `<sha256>  <file name>` lines for every installer or archive under a
// bundle directory, the same format `sha256sum -c` reads.
//
// Usage: node scripts/checksums.mjs <bundle-dir> [--out SHA256SUMS.txt]

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Files a user actually downloads. Signatures, metadata and the macOS updater
 * archive are excluded. tauri-action renames the updater archive per
 * architecture when it uploads it, so hashing the local basename would produce
 * two lines with the same name that match neither release asset. The updater
 * verifies those archives with their .sig files instead.
 */
export const RELEASE_EXTENSIONS = [
  ".exe",
  ".msi",
  ".dmg",
  ".AppImage",
  ".deb",
  ".rpm",
];

export function isReleaseAsset(name) {
  return RELEASE_EXTENSIONS.some((extension) => name.endsWith(extension));
}

/** Walk a bundle directory, skipping .app bundles and non-installer files. */
export function findReleaseFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.endsWith(".app")) continue;
      files.push(...findReleaseFiles(full));
    } else if (entry.isFile() && isReleaseAsset(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

/** One line per file, sorted by name so the output is stable. */
export function checksumLines(files) {
  const seen = new Set();
  const lines = [];
  const sorted = [...files].sort((a, b) =>
    path.basename(a).localeCompare(path.basename(b)),
  );
  for (const file of sorted) {
    const name = path.basename(file);
    if (seen.has(name)) continue;
    seen.add(name);
    const hash = createHash("sha256")
      .update(fs.readFileSync(file))
      .digest("hex");
    lines.push(`${hash}  ${name}`);
  }
  return lines;
}

function parseArgs(argv) {
  const options = { dir: null, out: null };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--out") {
      options.out = argv[index + 1];
      index += 1;
    } else if (!options.dir) {
      options.dir = argv[index];
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  if (!options.dir) {
    console.error(
      "usage: node scripts/checksums.mjs <bundle-dir> [--out file]",
    );
    process.exit(2);
  }

  const lines = checksumLines(findReleaseFiles(options.dir));
  if (lines.length === 0) {
    console.error(`No installers found under ${options.dir}`);
    process.exit(1);
  }

  const output = `${lines.join("\n")}\n`;
  if (options.out) {
    fs.writeFileSync(options.out, output);
    console.log(`Wrote ${lines.length} checksums to ${options.out}`);
  } else {
    process.stdout.write(output);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2));
}

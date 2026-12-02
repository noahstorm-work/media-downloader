#!/usr/bin/env node
// Writes `<sha256>  <file name>` lines, the same format `sha256sum -c` reads.
//
// Usage:
//   node scripts/checksums.mjs --releases releases.json --tag v1.2.3 [--out SHA256SUMS.txt]
//   node scripts/checksums.mjs --assets release-assets.json [--out SHA256SUMS.txt]
//   node scripts/checksums.mjs <bundle-dir> [--out SHA256SUMS.txt]
//
// The first form is what releases use: GitHub reports a SHA-256 digest for every
// uploaded asset, so the sums always describe the exact bytes and names on the
// release page, even when the upload renames a file.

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

/**
 * The name GitHub gives the asset. Uploads replace spaces with dots, so
 * "Media Downloader_0.3.0_x64-setup.exe" appears on the release page as
 * "Media.Downloader_0.3.0_x64-setup.exe". Checksums must use that name or
 * "sha256sum -c" can never match the downloaded file.
 */
export function releaseAssetName(name) {
  return name.replaceAll(" ", ".");
}

const DIGEST = /^sha256:([0-9a-f]{64})$/;

/**
 * Checksum lines for the assets GitHub actually stores. Fails instead of
 * guessing when a digest is missing or a download type was not uploaded.
 */
export function sumsFromAssets(assets) {
  const sums = new Map();
  for (const asset of assets ?? []) {
    if (!asset || typeof asset.name !== "string") continue;
    if (!isReleaseAsset(asset.name)) continue;
    const match = DIGEST.exec(asset.digest ?? "");
    if (!match) {
      throw new Error(`GitHub reported no SHA-256 digest for ${asset.name}`);
    }
    sums.set(asset.name, match[1]);
  }

  const missing = RELEASE_EXTENSIONS.filter(
    (extension) => ![...sums.keys()].some((name) => name.endsWith(extension)),
  );
  if (missing.length > 0) {
    throw new Error(`No release asset for ${missing.join(", ")}`);
  }

  return [...sums.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, hash]) => `${hash}  ${name}`);
}

/** The assets of one release, from the releases list GitHub returns. */
export function releaseAssets(releases, tag) {
  const release = (releases ?? []).find(
    (candidate) => candidate && candidate.tag_name === tag,
  );
  if (!release) throw new Error(`No release found for ${tag}`);
  return release.assets ?? [];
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
  const hashes = new Map();
  for (const file of files) {
    const name = releaseAssetName(path.basename(file));
    if (hashes.has(name)) {
      throw new Error(
        `Two files would be uploaded as ${name}; their checksums cannot be told apart.`,
      );
    }
    hashes.set(
      name,
      createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
    );
  }
  return [...hashes.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, hash]) => `${hash}  ${name}`);
}

function parseArgs(argv) {
  const options = {
    dir: null,
    assets: null,
    releases: null,
    tag: null,
    out: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--out") {
      options.out = argv[index + 1];
      index += 1;
    } else if (flag === "--assets") {
      options.assets = argv[index + 1];
      index += 1;
    } else if (flag === "--releases") {
      options.releases = argv[index + 1];
      index += 1;
    } else if (flag === "--tag") {
      options.tag = argv[index + 1];
      index += 1;
    } else if (!options.dir) {
      options.dir = flag;
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  if (!options.dir && !options.assets && !(options.releases && options.tag)) {
    console.error(
      "usage: node scripts/checksums.mjs --releases <file> --tag <tag> [--out file]",
    );
    console.error(
      "   or: node scripts/checksums.mjs --assets <file> [--out file]",
    );
    console.error(
      "   or: node scripts/checksums.mjs <bundle-dir> [--out file]",
    );
    process.exit(2);
  }

  let lines;
  if (options.releases) {
    const releases = JSON.parse(fs.readFileSync(options.releases, "utf8"));
    lines = sumsFromAssets(releaseAssets(releases, options.tag));
  } else if (options.assets) {
    lines = sumsFromAssets(
      JSON.parse(fs.readFileSync(options.assets, "utf8")).assets,
    );
  } else {
    lines = checksumLines(findReleaseFiles(options.dir));
  }
  if (lines.length === 0) {
    console.error(`No installers found under ${options.dir ?? options.assets}`);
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

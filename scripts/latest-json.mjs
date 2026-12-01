#!/usr/bin/env node
// Merges the per-platform latest.json files that tauri-action writes in each
// release job into the single manifest the updater downloads, and refuses to
// publish a manifest that is missing a platform this project ships.
//
// Usage: node scripts/latest-json.mjs <dir> [--out latest.json] [--expect-version 0.3.0]

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Primary updater keys for every platform this project ships. */
export const REQUIRED_PLATFORMS = [
  "windows-x86_64",
  "darwin-aarch64",
  "darwin-x86_64",
  "linux-x86_64",
];

/**
 * Combine manifests. The first manifest that has a version or a platform entry
 * wins, which keeps the result stable no matter what order the jobs finished
 * in.
 */
export function mergeManifests(manifests) {
  const platforms = {};
  let version = null;
  let notes = null;
  let pubDate = null;

  for (const manifest of manifests) {
    if (!manifest || typeof manifest !== "object") continue;
    if (!version && typeof manifest.version === "string") {
      version = manifest.version;
    }
    if (!notes && typeof manifest.notes === "string" && manifest.notes.trim()) {
      notes = manifest.notes;
    }
    if (!pubDate && typeof manifest.pub_date === "string") {
      pubDate = manifest.pub_date;
    }
    for (const [key, entry] of Object.entries(manifest.platforms ?? {})) {
      if (
        !platforms[key] &&
        entry &&
        typeof entry.url === "string" &&
        typeof entry.signature === "string"
      ) {
        platforms[key] = entry;
      }
    }
  }

  return {
    version,
    notes: notes ?? "",
    pub_date: pubDate ?? new Date().toISOString(),
    platforms,
  };
}

/** Returns a list of human-readable problems; an empty list means valid. */
export function validateManifest(
  manifest,
  { expectedVersion, required = REQUIRED_PLATFORMS } = {},
) {
  if (!manifest || typeof manifest !== "object") {
    return ["manifest is not an object"];
  }

  const problems = [];
  if (expectedVersion && manifest.version !== expectedVersion) {
    problems.push(
      `version is ${JSON.stringify(manifest.version)}, expected ${expectedVersion}`,
    );
  }
  for (const key of required) {
    const entry = manifest.platforms?.[key];
    if (!entry) {
      problems.push(`missing platform ${key}`);
      continue;
    }
    if (typeof entry.url !== "string" || !entry.url.startsWith("https://")) {
      problems.push(`${key} has no https download url`);
    }
    if (typeof entry.signature !== "string" || entry.signature.trim() === "") {
      problems.push(`${key} has no signature`);
    }
  }
  return problems;
}

export function readManifests(dir, outPath) {
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => path.join(dir, name))
    .filter((file) => path.resolve(file) !== path.resolve(outPath))
    .map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
}

function parseArgs(argv) {
  const options = { dir: null, out: "latest.json", expectVersion: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") {
      options.out = argv[index + 1];
      index += 1;
    } else if (arg === "--expect-version") {
      options.expectVersion = argv[index + 1];
      index += 1;
    } else if (!options.dir) {
      options.dir = arg;
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  if (!options.dir) {
    console.error("usage: node scripts/latest-json.mjs <dir> [--out file]");
    process.exit(2);
  }

  const manifests = readManifests(options.dir, options.out);
  if (manifests.length === 0) {
    console.error(`No latest.json files found in ${options.dir}`);
    process.exit(1);
  }

  const merged = mergeManifests(manifests);
  const problems = validateManifest(merged, {
    expectedVersion: options.expectVersion,
  });
  if (problems.length > 0) {
    console.error("Refusing to publish an incomplete update manifest:");
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  fs.writeFileSync(options.out, `${JSON.stringify(merged, null, 2)}\n`);
  console.log(
    `latest.json ${merged.version}: ${Object.keys(merged.platforms)
      .sort()
      .join(", ")}`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2));
}

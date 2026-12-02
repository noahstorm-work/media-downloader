#!/usr/bin/env node
// Verifies a published release the way the app's updater sees it: the manifest
// on GitHub, the signatures inside it, and the checksum file users download.
//
// Usage: node scripts/verify-release.mjs [--tag v0.3.1] [--repo owner/name]
//
// Run it after publishing a release. It exits non-zero and lists every problem
// instead of stopping at the first one.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { sumsFromAssets } from "./checksums.mjs";
import { validateManifest } from "./latest-json.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REPO = "noahstorm-work/media-downloader";

function argValue(argv, name) {
  const index = argv.indexOf(name);
  return index === -1 ? null : argv[index + 1];
}

/** Key id from a Tauri minisign public key (base64 of the .pub file). */
export function keyIdOfPublicKey(pubkeyBase64) {
  const text = Buffer.from(String(pubkeyBase64).trim(), "base64").toString(
    "utf8",
  );
  const blob = Buffer.from(text.split(/\r?\n/)[1] ?? "", "base64");
  if (blob.length < 10)
    throw new Error("public key is not a Tauri minisign key");
  return blob.subarray(2, 10).toString("hex");
}

/** Key id from the signature stored in latest.json (base64 of the .sig file). */
export function decodeSignatureKeyId(signatureBase64) {
  const text = Buffer.from(String(signatureBase64).trim(), "base64").toString(
    "utf8",
  );
  const blob = Buffer.from(text.split(/\r?\n/)[1] ?? "", "base64");
  if (blob.length < 10) throw new Error("update signature is malformed");
  return blob.subarray(2, 10).toString("hex");
}

/** Parse SHA256SUMS.txt, rejecting anything sha256sum -c would not read. */
export function parseSums(text) {
  const sums = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (!match) throw new Error(`Malformed checksum line: ${line}`);
    sums.set(match[2], match[1]);
  }
  return sums;
}

/** True when the checksum file describes exactly the installer assets. */
export function validateChecksums(text, assets) {
  const expected = sumsFromAssets(assets).map((line) => {
    const [hash, name] = line.split("  ");
    return { hash, name };
  });
  const actual = parseSums(text);
  const problems = [];

  for (const { hash, name } of expected) {
    if (!actual.has(name)) problems.push(`SHA256SUMS.txt is missing ${name}`);
    else if (actual.get(name) !== hash) {
      problems.push(`SHA256SUMS.txt has the wrong hash for ${name}`);
    }
  }
  for (const name of actual.keys()) {
    if (!expected.some((entry) => entry.name === name)) {
      problems.push(`SHA256SUMS.txt lists ${name}, which is not an installer`);
    }
  }
  return problems;
}

/** All the checks, in one place so tests can drive them without the network. */
export function verifyRelease({
  release,
  manifest,
  sumsText,
  pubkey,
  repo,
  tag,
  version,
}) {
  const problems = [];

  if (!release || typeof release !== "object") return ["no release data"];
  if (release.draft) problems.push("release is still a draft");
  if (release.prerelease) problems.push("release is marked as a prerelease");
  if (release.tag_name !== tag) {
    problems.push(`release tag is ${release.tag_name}, expected ${tag}`);
  }
  if (!manifest || manifest.version !== version) {
    problems.push(
      `manifest version is ${manifest?.version}, expected ${version}`,
    );
  } else {
    problems.push(...validateManifest(manifest, { expectedVersion: version }));
  }

  // The macOS updater uses the .app.tar.gz archive, so it counts as an artifact
  // even though it is not one of the files a user downloads by hand.
  const DOWNLOAD = /\.(exe|msi|dmg|app\.tar\.gz|AppImage|deb|rpm)$/;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const assetNames = new Set(assets.map((asset) => asset.name));
  const prefix = `https://github.com/${repo}/releases/download/${tag}/`;
  const expectedKeyId = keyIdOfPublicKey(pubkey);

  for (const [platform, entry] of Object.entries(manifest?.platforms ?? {})) {
    try {
      if (decodeSignatureKeyId(entry.signature) !== expectedKeyId) {
        problems.push(`${platform} is signed by a different key`);
      }
    } catch (error) {
      problems.push(`${platform}: ${error.message}`);
    }

    if (!entry.url.startsWith(prefix)) {
      problems.push(`${platform} does not point at this release: ${entry.url}`);
      continue;
    }
    const name = decodeURIComponent(entry.url.slice(prefix.length));
    if (!assetNames.has(name))
      problems.push(`${platform} points at missing ${name}`);
    else if (!DOWNLOAD.test(name))
      problems.push(`${platform} points at ${name}`);
  }

  try {
    const sums = assets.find((asset) => asset.name === "SHA256SUMS.txt");
    if (!sums) problems.push("release has no SHA256SUMS.txt");
    else if (typeof sumsText !== "string")
      problems.push("SHA256SUMS.txt is missing");
    else problems.push(...validateChecksums(sumsText, assets));
  } catch (error) {
    problems.push(error.message);
  }

  return problems;
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "media-downloader-release-check",
    },
  });
  if (!response.ok) throw new Error(`${url} responded ${response.status}`);
  return response.json();
}

async function getText(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": "media-downloader-release-check" },
  });
  if (!response.ok) throw new Error(`${url} responded ${response.status}`);
  return response.text();
}

async function main() {
  const args = process.argv.slice(2);
  const pkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
  );
  const tag = argValue(args, "--tag") ?? `v${pkg.version}`;
  const repo = argValue(args, "--repo") ?? DEFAULT_REPO;
  const version = tag.replace(/^v/, "");

  const release = await getJson(
    `https://api.github.com/repos/${repo}/releases/tags/${tag}`,
  );
  const asset = (name) =>
    (release.assets ?? []).find((item) => item.name === name);
  if (!asset("latest.json")) throw new Error("release has no latest.json");

  const manifest = JSON.parse(
    await getText(asset("latest.json").browser_download_url),
  );
  const sumsAsset = asset("SHA256SUMS.txt");
  const sumsText = sumsAsset
    ? await getText(sumsAsset.browser_download_url)
    : null;
  const pubkey = JSON.parse(
    fs.readFileSync(path.join(ROOT, "src-tauri", "tauri.conf.json"), "utf8"),
  ).plugins.updater.pubkey;

  const problems = verifyRelease({
    release,
    manifest,
    sumsText,
    pubkey,
    repo,
    tag,
    version,
  });
  if (problems.length > 0) {
    console.error(`${problems.length} problem(s) with ${repo} ${tag}:`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  console.log(`${repo} ${tag} is a valid release:`);
  console.log(
    `  ${Object.keys(manifest.platforms).length} platform entries, signed by ${keyIdOfPublicKey(pubkey)}`,
  );
  console.log(
    `  ${sumsFromAssets(release.assets).length} checksums match the uploaded installers`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

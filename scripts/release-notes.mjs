#!/usr/bin/env node
// Builds the GitHub release body and the in-app update notes from CHANGELOG.md.
//
// Usage:
//   node scripts/release-notes.mjs --tag v0.3.2 --body release-body.md --update-manifest latest.json
//
// `--body` writes Markdown for the release page. `--update-manifest` rewrites
// `notes` in the merged latest.json so the in-app update card matches. With no
// output flags, the body is printed to stdout.

import fs from "node:fs";
import { pathToFileURL } from "node:url";

const REPO = process.env.GITHUB_REPOSITORY || "noahstorm-work/media-downloader";

const FOOTER = `## Downloads

- **Windows** — \`.msi\` or \`.exe\` (NSIS)
- **macOS** — \`.dmg\` (Apple Silicon and Intel)
- **Linux** — \`.AppImage\`, \`.deb\` or \`.rpm\`

Already installed? Open **Settings → Updates** to download and install from
inside the app.

The builds are unsigned, so the first launch shows a SmartScreen or Gatekeeper
prompt; [INSTALL.md](https://github.com/${REPO}/blob/master/INSTALL.md) covers
the one-time steps and checksum verification.

yt-dlp and Deno ship with the app. If ffmpeg is missing, **Settings → Engine →
Install ffmpeg** downloads and verifies it in one click; manual PATH or \`bin\`
installs still work.`;

/** Turn `v0.3.2` into `0.3.2` so tags and changelog headings agree. */
export function normalizeVersion(tag) {
  return String(tag).trim().replace(/^v/i, "");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Return the Markdown inside the `## [version]` section, or null when the
 * changelog has no such section. Headings may be bracketed and may carry a
 * date, as in `## [0.3.2] - 2026-12-03`.
 */
export function extractSection(markdown, version) {
  const lines = String(markdown).split(/\r?\n/);
  const wanted = normalizeVersion(version);
  const heading = new RegExp(
    `^##\\s+\\[?${escapeRegExp(wanted)}\\]?(?:\\s*[-–—]\\s*.*)?\\s*$`,
    "i",
  );
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return null;

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/.test(lines[index])) {
      end = index;
      break;
    }
  }

  return lines
    .slice(start + 1, end)
    .join("\n")
    .trim();
}

function stripInline(value) {
  return value
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) =>
      label === url ? label : `${label} (${url})`,
    )
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

/**
 * Convert a changelog section to the plain text the update card renders.
 * Headings become `Title:` lines, inline markup is removed, and bullets stay.
 */
export function toPlainText(markdown) {
  return String(markdown)
    .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1")
    .split(/\r?\n/)
    .map((line) => {
      const heading = line.match(/^#{1,6}\s+(.*)$/);
      if (heading) {
        const title = stripInline(heading[1]).trim();
        return title.endsWith(":") ? title : `${title}:`;
      }
      return stripInline(line);
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Release page body: the changelog section plus stable download instructions. */
export function renderBody(version, section) {
  return `${section.trim()}\n\n${FOOTER}\n`;
}

/**
 * Replace `notes` in a merged updater manifest, refusing to touch a manifest
 * for a different version.
 */
export function applyNotes(manifestPath, version, notes) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const wanted = normalizeVersion(version);
  if (manifest.version !== wanted) {
    throw new Error(
      `manifest version is ${JSON.stringify(manifest.version)}, expected ${JSON.stringify(wanted)}`,
    );
  }
  manifest.notes = notes;
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function parseArgs(argv) {
  const options = {
    tag: null,
    changelog: "CHANGELOG.md",
    body: null,
    updateManifest: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--tag") {
      options.tag = argv[index + 1];
      index += 1;
    } else if (arg === "--changelog") {
      options.changelog = argv[index + 1];
      index += 1;
    } else if (arg === "--body") {
      options.body = argv[index + 1];
      index += 1;
    } else if (arg === "--update-manifest") {
      options.updateManifest = argv[index + 1];
      index += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  if (!options.tag) {
    console.error(
      "usage: node scripts/release-notes.mjs --tag <tag> [--body <file>] [--update-manifest <file>] [--changelog <file>]",
    );
    process.exit(2);
  }

  const markdown = fs.readFileSync(options.changelog, "utf8");
  const section = extractSection(markdown, options.tag);
  if (!section) {
    console.error(`No ${options.changelog} section found for ${options.tag}.`);
    const versions = [...markdown.matchAll(/^##\s+\[?([^\]\s]+)\]?/gm)]
      .map((match) => match[1])
      .filter((value) => value.toLowerCase() !== "unreleased");
    if (versions.length > 0) console.error(`Available: ${versions.join(", ")}`);
    process.exit(1);
  }

  const body = renderBody(options.tag, section);
  const notes = toPlainText(section);

  if (options.body) {
    fs.writeFileSync(options.body, body);
    console.log(`wrote ${options.body}`);
  }
  if (options.updateManifest) {
    applyNotes(options.updateManifest, options.tag, notes);
    console.log(`updated ${options.updateManifest}`);
  }
  if (!options.body && !options.updateManifest) {
    process.stdout.write(body);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2));
}

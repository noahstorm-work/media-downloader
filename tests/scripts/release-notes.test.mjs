import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, it } from "node:test";
import {
  applyNotes,
  extractSection,
  normalizeVersion,
  renderBody,
  toPlainText,
} from "../../scripts/release-notes.mjs";

const tempDirs = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "md-notes-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const changelog = `# Changelog

## [Unreleased]

## [0.3.2] - 2026-12-03

Security release; no behavior changed.

### Security

- Updated **SQLite** for \`CVE-2026-119375\`.

## [0.3.1] - 2026-12-02

### Fixed

- Found engines.
`;

describe("normalizeVersion", () => {
  it("accepts tags with and without a v prefix", () => {
    assert.equal(normalizeVersion("v0.3.2"), "0.3.2");
    assert.equal(normalizeVersion(" 0.3.2 "), "0.3.2");
  });
});

describe("extractSection", () => {
  it("returns only the requested release section", () => {
    const section = extractSection(changelog, "v0.3.2");
    assert.match(section, /Security release/);
    assert.match(section, /CVE-2026-119375/);
    assert.doesNotMatch(section, /Found engines/);
  });

  it("returns null for a version that is not in the changelog", () => {
    assert.equal(extractSection(changelog, "0.4.0"), null);
  });
});

describe("toPlainText", () => {
  it("turns headings into labels and removes inline markup", () => {
    const text = toPlainText(extractSection(changelog, "0.3.2"));
    assert.match(text, /^Security release/m);
    assert.match(text, /^Security:$/m);
    assert.match(text, /Updated SQLite for CVE-2026-119375\./);
    assert.doesNotMatch(text, /###|\*\*|`/);
  });
});

describe("renderBody", () => {
  it("keeps the changelog and appends the download instructions", () => {
    const body = renderBody("0.3.2", extractSection(changelog, "0.3.2"));
    assert.match(body, /CVE-2026-119375/);
    assert.match(body, /## Downloads/);
    assert.match(body, /Settings → Updates/);
  });
});

describe("the repository changelog", () => {
  it("has a section for the current package version", () => {
    const root = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../..",
    );
    const pkg = JSON.parse(
      fs.readFileSync(path.join(root, "package.json"), "utf8"),
    );
    const changelog = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");

    assert.ok(
      extractSection(changelog, pkg.version),
      `CHANGELOG.md is missing a section for ${pkg.version}`,
    );
  });
});

describe("applyNotes", () => {
  it("updates the manifest notes and keeps the rest of the file", () => {
    const dir = tempDir();
    const file = path.join(dir, "latest.json");
    fs.writeFileSync(
      file,
      `${JSON.stringify(
        {
          version: "0.3.2",
          notes: "old notes",
          pub_date: "2026-12-03T00:00:00Z",
          platforms: { "windows-x86_64": { url: "u", signature: "s" } },
        },
        null,
        2,
      )}\n`,
    );

    applyNotes(file, "v0.3.2", "new notes");

    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(manifest.notes, "new notes");
    assert.equal(manifest.version, "0.3.2");
    assert.deepEqual(Object.keys(manifest.platforms), ["windows-x86_64"]);
  });

  it("refuses to update a manifest for another version", () => {
    const dir = tempDir();
    const file = path.join(dir, "latest.json");
    fs.writeFileSync(
      file,
      `${JSON.stringify({ version: "0.3.1", notes: "", platforms: {} })}\n`,
    );

    assert.throws(
      () => applyNotes(file, "0.3.2", "notes"),
      /expected "0\.3\.2"/,
    );
  });
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  mergeManifests,
  readManifests,
  validateManifest,
} from "../../scripts/latest-json.mjs";
import {
  checksumLines,
  findReleaseFiles,
  isReleaseAsset,
  releaseAssetName,
  releaseAssets,
  sumsFromAssets,
} from "../../scripts/checksums.mjs";

const tempDirs = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "md-release-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function platform(name) {
  return {
    url: `https://github.com/owner/repo/releases/download/v1/${name}`,
    signature: `signature-${name}`,
  };
}

const completeManifest = {
  version: "0.3.0",
  notes: "Notes",
  pub_date: "2026-12-01T00:00:00Z",
  platforms: {
    "windows-x86_64": platform("setup.exe"),
    "darwin-aarch64": platform("arm.app.tar.gz"),
    "darwin-x86_64": platform("intel.app.tar.gz"),
    "linux-x86_64": platform("app.AppImage"),
  },
};

describe("mergeManifests", () => {
  it("unions the platforms every job contributed", () => {
    const merged = mergeManifests([
      {
        version: "0.3.0",
        notes: "Notes",
        pub_date: "2026-12-01T00:00:00Z",
        platforms: { "windows-x86_64": platform("setup.exe") },
      },
      {
        version: "0.3.0",
        notes: "",
        platforms: { "linux-x86_64": platform("app.AppImage") },
      },
    ]);

    assert.equal(merged.version, "0.3.0");
    assert.equal(merged.notes, "Notes");
    assert.deepEqual(Object.keys(merged.platforms).sort(), [
      "linux-x86_64",
      "windows-x86_64",
    ]);
  });

  it("keeps the first entry and ignores malformed ones", () => {
    const merged = mergeManifests([
      { version: "0.3.0", platforms: { "linux-x86_64": platform("a") } },
      { version: "0.3.0", platforms: { "linux-x86_64": platform("b") } },
      { version: "0.3.0", platforms: { "darwin-x86_64": { url: 1 } } },
    ]);

    assert.equal(merged.platforms["linux-x86_64"].url, platform("a").url);
    assert.equal(merged.platforms["darwin-x86_64"], undefined);
  });
});

describe("validateManifest", () => {
  it("accepts a complete manifest", () => {
    assert.deepEqual(
      validateManifest(completeManifest, { expectedVersion: "0.3.0" }),
      [],
    );
  });

  it("names every missing platform", () => {
    const problems = validateManifest({
      version: "0.3.0",
      platforms: { "windows-x86_64": platform("setup.exe") },
    });

    assert.equal(problems.length, 3);
    assert.ok(problems.some((problem) => problem.includes("darwin-aarch64")));
  });

  it("rejects an unsigned or insecure entry", () => {
    const problems = validateManifest({
      version: "0.3.0",
      platforms: {
        "windows-x86_64": { url: "http://example.com/a.exe", signature: " " },
        "darwin-aarch64": platform("a"),
        "darwin-x86_64": platform("b"),
        "linux-x86_64": platform("c"),
      },
    });

    assert.ok(problems.some((problem) => problem.includes("https")));
    assert.ok(problems.some((problem) => problem.includes("signature")));
  });

  it("rejects a manifest for another version", () => {
    const problems = validateManifest(completeManifest, {
      expectedVersion: "0.3.1",
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /0\.3\.0/);
  });
});

describe("sumsFromAssets", () => {
  const digest = (fill) => `sha256:${fill.repeat(64)}`;

  function assets() {
    return [
      { name: "Media.Downloader_0.3.0_x64-setup.exe", digest: digest("a") },
      { name: "Media.Downloader_0.3.0_x64_en-US.msi", digest: digest("b") },
      { name: "Media.Downloader_0.3.0_aarch64.dmg", digest: digest("c") },
      { name: "Media.Downloader_0.3.0_amd64.AppImage", digest: digest("d") },
      { name: "Media.Downloader_0.3.0_amd64.deb", digest: digest("e") },
      { name: "Media.Downloader-0.3.0-1.x86_64.rpm", digest: digest("f") },
      { name: "Media.Downloader_0.3.0_x64-setup.exe.sig", digest: digest("1") },
      { name: "Media.Downloader_x64.app.tar.gz", digest: digest("2") },
      { name: "latest.json", digest: digest("3") },
      { name: "SHA256SUMS.txt", digest: digest("4") },
    ];
  }

  it("picks the release by tag, including a draft", () => {
    const releases = [
      { tag_name: "v0.2.1", assets: [] },
      { tag_name: "v0.3.0", draft: true, assets: assets() },
    ];
    assert.equal(releaseAssets(releases, "v0.3.0").length, assets().length);
    assert.throws(() => releaseAssets(releases, "v9"), /No release found/);
  });

  it("describes only the downloads with GitHub's own digests", () => {
    const lines = sumsFromAssets(assets());
    assert.equal(lines.length, 6);
    assert.deepEqual(
      lines.map((line) => line.split("  ")[1]),
      [
        "Media.Downloader-0.3.0-1.x86_64.rpm",
        "Media.Downloader_0.3.0_aarch64.dmg",
        "Media.Downloader_0.3.0_amd64.AppImage",
        "Media.Downloader_0.3.0_amd64.deb",
        "Media.Downloader_0.3.0_x64-setup.exe",
        "Media.Downloader_0.3.0_x64_en-US.msi",
      ].sort(),
    );
    assert.ok(lines[0].startsWith(`${"f".repeat(64)}  `));
  });

  it("refuses an asset without a digest", () => {
    const broken = assets();
    delete broken[0].digest;
    assert.throws(() => sumsFromAssets(broken), /no SHA-256 digest/);
  });

  it("refuses a platform that was never uploaded", () => {
    const partial = assets().filter((asset) => !asset.name.endsWith(".rpm"));
    assert.throws(() => sumsFromAssets(partial), /.rpm/);
  });
});

describe("readManifests", () => {
  it("reads json files but never the output file", () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, "latest.json"),
      JSON.stringify({ version: "1" }),
    );
    fs.writeFileSync(path.join(dir, "checksums-linux.txt"), "hash  file\n");

    const manifests = readManifests(dir, path.join(dir, "latest.json"));
    assert.equal(manifests.length, 0);

    const all = readManifests(dir, path.join(dir, "out.json"));
    assert.equal(all.length, 1);
  });
});

describe("checksums", () => {
  it("knows which files a user downloads", () => {
    assert.ok(isReleaseAsset("Media.Downloader_0.3.0_x64-setup.exe"));
    // The updater archive is renamed per architecture on upload, so it has no
    // stable file name to check against here.
    assert.ok(!isReleaseAsset("Media.Downloader_x64.app.tar.gz"));
    assert.ok(isReleaseAsset("Media.Downloader_0.3.0_amd64.AppImage"));
    assert.ok(!isReleaseAsset("Media.Downloader_0.3.0_x64-setup.exe.sig"));
    assert.ok(!isReleaseAsset("latest.json"));
  });

  it("uses the name GitHub gives the uploaded asset", () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, "Media Downloader_0.3.0_x64-setup.exe"),
      "installer",
    );

    const lines = checksumLines(findReleaseFiles(dir));
    assert.equal(
      lines[0],
      `${createHash("sha256").update("installer").digest("hex")}  Media.Downloader_0.3.0_x64-setup.exe`,
    );
    assert.equal(
      releaseAssetName("Media Downloader_0.3.0_x64_en-US.msi"),
      "Media.Downloader_0.3.0_x64_en-US.msi",
    );
  });

  it("refuses two files that would share an asset name", () => {
    const dir = tempDir();
    const file = path.join(dir, "Media Downloader.app.tar.gz");
    fs.writeFileSync(file, "arm");
    assert.throws(() => checksumLines([file, file]), /would be uploaded as/);
  });

  it("hashes installers in a stable order and skips .app bundles", () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, "nsis"));
    fs.mkdirSync(path.join(dir, "macos", "Media Downloader.app"), {
      recursive: true,
    });
    fs.writeFileSync(path.join(dir, "nsis", "b.exe"), "bravo");
    fs.writeFileSync(path.join(dir, "nsis", "a.msi"), "alpha");
    fs.writeFileSync(
      path.join(dir, "macos", "Media Downloader.app", "binary.exe"),
      "nope",
    );

    const files = findReleaseFiles(dir);
    assert.equal(files.length, 2);

    const lines = checksumLines(files);
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^[0-9a-f]{64} {2}a\.msi$/);
    assert.equal(
      lines[1],
      `${createHash("sha256").update("bravo").digest("hex")}  b.exe`,
    );
  });
});

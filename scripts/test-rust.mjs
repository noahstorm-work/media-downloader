#!/usr/bin/env node
// Runs the Rust test suite with the Windows manifest the lib unit-test harness
// needs. Cargo cannot pass link arguments to that harness directly, so the
// build script adds them only when this flag is set and only the lib test is
// built. Binaries and integration tests already get tauri-build's resource
// library, and a second manifest would fail the linker.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = resolve(root, "src-tauri/Cargo.toml");
const testsDir = resolve(root, "src-tauri/tests");

const base = ["test", "--manifest-path", manifestPath, "--locked"];

function run(args, withManifest) {
  const env = { ...process.env };
  if (withManifest && process.platform === "win32") {
    env.MD_TEST_MANIFEST = "1";
  }
  const result = spawnSync("cargo", args, {
    cwd: root,
    stdio: "inherit",
    env,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run([...base, "--lib"], true);

const integration = existsSync(testsDir)
  ? readdirSync(testsDir)
      .filter((file) => file.endsWith(".rs"))
      .map((file) => file.slice(0, -3))
  : [];

if (integration.length > 0) {
  run([...base, ...integration.flatMap((name) => ["--test", name])], false);
}

run([...base, "--bins"], false);

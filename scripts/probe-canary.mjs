#!/usr/bin/env node
// Runs every canary matrix row through scripts/probe-site.mjs, so a release
// checks the support table's bar (shape, page URLs, readable names) and not
// just "extraction succeeded". Rows that opt into a 403 refusal pass as
// inconclusive when the site refuses this network.
//
// Usage: node scripts/probe-canary.mjs [--timeout <seconds>] [--only <slug>]

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const workflow = path.join(repoRoot, ".github/workflows/canary.yml");

export function parseRows(yaml) {
  const rows = [];
  const pattern =
    /^ {10}- name: (.+)\r?\n {12}slug: (.+)\r?\n {12}url: (.+)\r?\n {12}expect: (.+)\r?\n(?: {12}refusal: (.+)\r?\n)?/gm;
  let match;
  while ((match = pattern.exec(yaml))) {
    rows.push({
      name: match[1].trim(),
      slug: match[2].trim(),
      url: match[3].trim().replace(/^["']|["']$/g, ""),
      expect: match[4].trim(),
      refusal: match[5]?.trim(),
    });
  }
  return rows;
}

function parseArgs(argv) {
  const options = { timeout: "120", only: null };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === "--timeout") options.timeout = argv[++i];
    else if (argv[i] === "--only") options.only = argv[++i];
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  return options;
}

/** A dropped connection or DNS failure says nothing about the extractor. */
export function isTransportFailure(output) {
  return /Connection aborted|RemoteDisconnected|Remote end closed connection|Connection reset|timed out|Temporary failure in name resolution|Name or service not known|getaddrinfo|ECONNRESET|ETIMEDOUT/i.test(
    String(output || ""),
  );
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function main() {
  const options = parseArgs(process.argv);
  const rows = parseRows(fs.readFileSync(workflow, "utf8")).filter(
    (row) => !options.only || row.slug === options.only,
  );
  if (rows.length === 0) throw new Error("No canary rows matched");

  const failures = [];
  const inconclusive = [];
  for (const row of rows) {
    const started = Date.now();
    let attempt = 0;
    let run;
    let output = "";
    // A dropped connection is the route, not a broken extractor. Retry once so
    // the gate does not fail on a network blip; a real failure repeats.
    do {
      attempt += 1;
      run = spawnSync(
        process.execPath,
        [
          path.join(repoRoot, "scripts/probe-site.mjs"),
          row.url,
          "--expect",
          row.expect,
          "--timeout",
          options.timeout,
        ],
        { cwd: repoRoot, encoding: "utf8", timeout: 600_000 },
      );
      output = `${run.stdout || ""}${run.stderr || ""}`;
      if (run.status === 0 || !isTransportFailure(output)) break;
      if (attempt < 2) {
        console.log(`RETRY ${row.slug} transport error, attempt ${attempt}`);
        sleep(5_000);
      }
    } while (attempt < 2);
    const seconds = Math.round((Date.now() - started) / 1000);
    const refused = row.refusal === "403" && /HTTP Error 403/i.test(output);
    if (run.status === 0) {
      console.log(
        `PASS  ${row.slug} (${row.expect}) ${seconds}s` +
          (attempt > 1 ? ` after ${attempt} attempts` : ""),
      );
    } else if (refused) {
      inconclusive.push(row.slug);
      console.log(`SKIP  ${row.slug} treated a 403 as a refusal ${seconds}s`);
    } else {
      failures.push(row.slug);
      console.log(
        `FAIL  ${row.slug} (${row.expect}) exit=${run.status} ${seconds}s`,
      );
      const detail = output
        .split(/\r?\n/)
        .filter((line) => /^FAIL|ERROR:|Metadata failed|^\s+- /.test(line))
        .slice(0, 6)
        .join("\n");
      if (detail) console.log(detail);
    }
  }

  const passed = rows.length - failures.length - inconclusive.length;
  console.log(
    `\n${passed}/${rows.length} rows passed` +
      (inconclusive.length
        ? `, ${inconclusive.length} refused this network (${inconclusive.join(", ")})`
        : ""),
  );
  process.exitCode = failures.length ? 1 : 0;
}

const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main();

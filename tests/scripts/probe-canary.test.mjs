import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { isTransportFailure, parseRows } from "../../scripts/probe-canary.mjs";

describe("parseRows", () => {
  it("reads name, slug, url, expect and the optional refusal", () => {
    const rows = parseRows(`        include:
          - name: Alpha
            slug: alpha
            url: https://site.test/a
            expect: video
          - name: Beta
            slug: beta
            url: "https://site.test/b's"
            expect: playlist
            refusal: 403
`);
    assert.deepEqual(rows, [
      {
        name: "Alpha",
        slug: "alpha",
        url: "https://site.test/a",
        expect: "video",
        refusal: undefined,
      },
      {
        name: "Beta",
        slug: "beta",
        url: "https://site.test/b's",
        expect: "playlist",
        refusal: "403",
      },
    ]);
  });

  it("keeps every canary URL in the support table", () => {
    const yaml = fs.readFileSync(
      path.resolve(".github/workflows/canary.yml"),
      "utf8",
    );
    const sites = fs.readFileSync(path.resolve("docs/SITES.md"), "utf8");
    for (const row of parseRows(yaml)) {
      assert.ok(
        sites.includes(row.url),
        `${row.slug} is missing from docs/SITES.md`,
      );
    }
  });

  it("covers every row in the real workflow", () => {
    const yaml = fs.readFileSync(
      path.resolve(".github/workflows/canary.yml"),
      "utf8",
    );
    const rows = parseRows(yaml);
    const names = yaml.match(/^ {10}- name: /gm) || [];
    assert.equal(rows.length, names.length);
    assert.ok(rows.every((row) => row.url.startsWith("https://")));
    assert.ok(rows.every((row) => ["video", "playlist"].includes(row.expect)));
  });
});

describe("isTransportFailure", () => {
  it("recognises dropped connections but not metadata failures", () => {
    assert.equal(
      isTransportFailure("RemoteDisconnected: Remote end closed connection"),
      true,
    );
    assert.equal(isTransportFailure("Connection aborted."), true);
    assert.equal(isTransportFailure("HTTP Error 403: Forbidden"), false);
    assert.equal(isTransportFailure("ERROR: Unsupported URL"), false);
    assert.equal(isTransportFailure(""), false);
  });
});

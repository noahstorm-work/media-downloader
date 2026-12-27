/// <reference types="node" />
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./fixtures";

const require = createRequire(import.meta.url);
const axePath = require.resolve("axe-core/axe.min.js");

interface AxeNode {
  target: string[];
  html: string;
  failureSummary?: string;
}

interface AxeViolation {
  id: string;
  impact?: string | null;
  help: string;
  helpUrl: string;
  nodes: AxeNode[];
}

async function runAxe(page: Page): Promise<AxeViolation[]> {
  await page.addScriptTag({ path: axePath });
  return page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: {
          run: (
            context: Document,
            options: unknown,
          ) => Promise<{ violations: unknown[] }>;
        };
      }
    ).axe;
    const results = await axe.run(document, {
      runOnly: {
        type: "tag",
        values: [
          "wcag2a",
          "wcag2aa",
          "wcag21a",
          "wcag21aa",
          "wcag22aa",
          "best-practice",
        ],
      },
    });
    return results.violations as never;
  });
}

async function expectNoAxeViolations(page: Page, state: string) {
  const violations = await runAxe(page);
  expect(
    violations,
    `${state}:\n${JSON.stringify(violations, null, 2)}`,
  ).toEqual([]);
}

const HOME_OPTIONS = {
  completed: 3,
  playlist: 2,
  queuedPlaylist: 3,
  failed: 1,
  queued: 1,
} as const;

test("home states pass axe", async ({ page }) => {
  test.setTimeout(120_000);
  await installTauriMock(page, HOME_OPTIONS);
  await page.goto("/");
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();
  await expectNoAxeViolations(page, "home empty");

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
  await expectNoAxeViolations(page, "home result");

  await page.goto("/");
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData(
      "text/plain",
      "https://www.youtube.com/watch?v=one https://www.youtube.com/watch?v=two",
    );
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.body.dispatchEvent(event);
  });
  await expect(
    page.getByRole("region", { name: "Several links pasted" }),
  ).toBeVisible();
  await expectNoAxeViolations(page, "home multi-link");

  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        throw new Error(
          "ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot",
        );
      }
      return original(cmd, args);
    };
  });
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByText("YouTube is limiting this network"),
  ).toBeVisible();
  await expectNoAxeViolations(page, "home error");
});

test("queue states pass axe", async ({ page }) => {
  test.setTimeout(120_000);
  await installTauriMock(page, HOME_OPTIONS);
  await page.goto("/queue");
  await expect(page.locator('[data-testid="queue-row"]').first()).toBeVisible();
  await page.evaluate(() => {
    const id = window.__downloads.find((item) => item.title === "Queued 1")?.id;
    if (!id) return;
    window.__emit({ type: "status", data: { id, status: "downloading" } });
    window.__emit({
      type: "progress",
      data: {
        id,
        fraction: 0.4,
        speed: 500000,
        eta: 30,
        downloaded: 400000,
        total: 1000000,
      },
    });
  });
  await expectNoAxeViolations(page, "queue populated");

  await page.getByTestId("queue-row").first().click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await expectNoAxeViolations(page, "queue context menu");
  await page.keyboard.press("Escape");

  await page
    .getByRole("button", { name: /^More actions for / })
    .first()
    .click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expectNoAxeViolations(page, "queue row menu");
  await page.keyboard.press("Escape");
});

test("library states pass axe", async ({ page }) => {
  test.setTimeout(120_000);
  await installTauriMock(page, HOME_OPTIONS);
  await page.goto("/library");
  await page.getByText("Seed Playlist").first().click();
  await expectNoAxeViolations(page, "library populated");

  await page.evaluate(() => {
    window.__mockSyncConfig = {
      requiresSourceUrl: true,
      suggestedUrl: "https://www.youtube.com/playlist?list=pl-seed",
    };
  });
  await page
    .getByRole("button", { name: "Sync Seed Playlist with the live playlist" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expectNoAxeViolations(page, "library sync source");

  await dialog.getByRole("button", { name: "Preview changes" }).click();
  await expect(
    dialog.getByText("This folder already matches the playlist."),
  ).toBeVisible();
  await expectNoAxeViolations(page, "library sync up to date");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("settings states pass axe", async ({ page }) => {
  test.setTimeout(120_000);
  await installTauriMock(page, {});
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expectNoAxeViolations(page, "settings default");

  await page.addInitScript(() => {
    window.__mockUpdate = {
      rid: 7,
      currentVersion: "0.22.10",
      version: "0.23.0",
      body: "Notes",
      date: "2026-12-01T00:00:00Z",
    };
  });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Check for updates" }).click();
  await expect(
    page.getByText("Version 0.23.0 is available", { exact: true }),
  ).toBeVisible();
  await expectNoAxeViolations(page, "settings update available");
});

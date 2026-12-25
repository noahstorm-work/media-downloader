import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./fixtures";

async function expectDialogTouchTargets(page: Page) {
  const small = await page.evaluate(() => {
    const controls = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="dialog"] button, [role="dialog"] input',
      ),
    );
    const failures: string[] = [];
    for (const control of controls) {
      const rect = control.getBoundingClientRect();
      const style = getComputedStyle(control);
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        style.visibility === "hidden" ||
        style.display === "none"
      ) {
        continue;
      }
      if (rect.width < 44 || rect.height < 44) {
        failures.push(
          `${control.tagName.toLowerCase()} "${control.getAttribute("aria-label") || control.textContent?.trim() || ""}" ${Math.round(rect.width)}x${Math.round(rect.height)}`,
        );
      }
    }
    return failures;
  });
  expect(small).toEqual([]);
}

test("previews and applies a playlist sync, asking for a legacy URL once", async ({
  page,
}) => {
  await installTauriMock(page, { playlist: 3 });
  await page.goto("/library");

  const preview = {
    token: "tok-1",
    playlistId: "pl-seed",
    playlistTitle: "Seed Playlist",
    profiles: [
      {
        mediaKind: "video",
        additions: [
          {
            itemId: "new-item",
            title: "New Track",
            index: 4,
            url: "https://www.youtube.com/watch?v=new",
          },
        ],
        restorations: [
          {
            itemId: "restore-item",
            title: "Restored Track",
            index: 2,
            url: "https://www.youtube.com/watch?v=restore",
          },
        ],
        renames: [
          {
            downloadId: "playlist-0",
            title: "Track 1",
            from: "C:\\Downloads\\Old\\1.mp4",
            to: "C:\\Downloads\\New\\1.mp4",
          },
        ],
        removals: [
          {
            downloadId: "playlist-2",
            title: "Removed Track",
            path: "C:\\Downloads\\Seed Playlist\\3.mp4",
            fileExists: true,
          },
        ],
      },
    ],
    counts: {
      additions: 1,
      restorations: 1,
      renames: 1,
      removals: 1,
    },
    upToDate: false,
  };

  await page.evaluate(
    (value) => {
      window.__mockSyncConfig = value;
    },
    {
      requiresSourceUrl: true,
      suggestedUrl: "https://www.youtube.com/playlist?list=pl-seed",
      preview,
      apply: {
        playlistTitle: "Seed Playlist",
        moved: 1,
        trashed: 1,
        queued: 2,
        warnings: [],
      },
    },
  );

  await page
    .getByRole("button", {
      name: "Sync Seed Playlist with the live playlist",
    })
    .click();
  await expect(
    page.getByRole("heading", { name: "Find the live playlist" }),
  ).toBeVisible();
  const urlInput = page.getByLabel("Playlist URL");
  await expect(urlInput).toHaveValue(
    "https://www.youtube.com/playlist?list=pl-seed",
  );
  await expectDialogTouchTargets(page);

  await page.getByRole("button", { name: "Preview changes" }).click();
  await expect(
    page.getByRole("heading", { name: "Changes for “Seed Playlist”" }),
  ).toBeVisible();
  await expect(page.getByText("4 changes to review")).toBeVisible();
  await expect(page.getByText("New Track", { exact: true })).toBeVisible();
  await expect(page.getByText("Restored Track", { exact: true })).toBeVisible();
  await expect(page.getByText("1 new video to download")).toBeVisible();
  await expect(
    page.getByText("1 missing file to download again"),
  ).toBeVisible();
  await expect(page.getByText("1 rename")).toBeVisible();
  await expect(
    page.getByText("C:\\Downloads\\Old\\1.mp4 → C:\\Downloads\\New\\1.mp4"),
  ).toBeVisible();
  await expect(page.getByText("Removed Track", { exact: true })).toBeVisible();
  await expect(page.getByText("1 file to move to the Trash")).toBeVisible();
  await expect(page.getByText(/Recycle Bin or Trash/)).toBeVisible();
  await expectDialogTouchTargets(page);

  const requests = await page.evaluate(() => window.__syncPreviewRequests);
  expect(requests).toEqual([
    { playlistId: "pl-seed", sourceUrl: null },
    {
      playlistId: "pl-seed",
      sourceUrl: "https://www.youtube.com/playlist?list=pl-seed",
    },
  ]);

  await page.getByRole("button", { name: "Apply sync" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.__syncApplyTokens))
    .toEqual(["tok-1"]);
});

test("reports an up-to-date playlist without offering to apply", async ({
  page,
}) => {
  await installTauriMock(page, { playlist: 1 });
  await page.goto("/library");

  await page
    .getByRole("button", {
      name: "Sync Seed Playlist with the live playlist",
    })
    .click();
  await expect(
    page.getByText("This folder already matches the playlist."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply sync" })).toHaveCount(0);
  await expectDialogTouchTargets(page);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close" })
    .last()
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("shows a failed preview and lets the user retry", async ({ page }) => {
  await installTauriMock(page, { playlist: 1 });
  await page.goto("/library");

  await page.evaluate(() => {
    window.__mockSyncConfig = {
      previewError: "Could not load the playlist: network is down",
    };
  });
  await page
    .getByRole("button", {
      name: "Sync Seed Playlist with the live playlist",
    })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Could not load the playlist: network is down",
  );
  await expectDialogTouchTargets(page);

  await page.evaluate(() => {
    window.__mockSyncConfig = {};
  });
  await page.getByRole("button", { name: "Run Sync again" }).click();
  await expect(
    page.getByText("This folder already matches the playlist."),
  ).toBeVisible();
});

test("shows progress, file count and elapsed time while checking the playlist", async ({
  page,
}) => {
  await installTauriMock(page, { playlist: 12 });
  await page.goto("/library");
  await page.evaluate(() => {
    window.__mockSyncConfig = { previewDelayMs: 3200 };
  });

  await page
    .getByRole("button", {
      name: "Sync Seed Playlist with the live playlist",
    })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("progressbar", { name: "Checking the playlist" }),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      "Fetching the live playlist and comparing it with your library…",
    ),
  ).toBeVisible();
  await expect(dialog.getByText("12 files", { exact: true })).toBeVisible();
  await expect(
    dialog.getByText("Large playlists can take a minute or two."),
  ).toBeVisible();
  await expect(
    dialog.getByText("Nothing changes until you click Apply sync."),
  ).toBeVisible();
  await expect(dialog.getByText(/0:0[1-9] elapsed/)).toBeVisible();
  await expect(
    dialog.getByText("This folder already matches the playlist."),
  ).toBeVisible({ timeout: 5000 });
});

test("explains a still-running check after 20 seconds", async ({ page }) => {
  await page.clock.install();
  await installTauriMock(page, { playlist: 1 });
  await page.goto("/library");
  await page.evaluate(() => {
    window.__mockSyncConfig = { previewDelayMs: 60_000 };
  });

  await page
    .getByRole("button", {
      name: "Sync Seed Playlist with the live playlist",
    })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Large playlists can take a minute or two."),
  ).toBeVisible();
  await page.clock.fastForward(21_000);
  await expect(dialog.getByText(/Still checking —/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

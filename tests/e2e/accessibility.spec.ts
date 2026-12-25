import { expect, test } from "@playwright/test";
import { installTauriMock } from "./fixtures";

test("settings fields expose clean labels and descriptions", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  const folder = page.getByRole("textbox", {
    name: "Download folder",
    exact: true,
  });
  await expect(folder).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Browse…", exact: true }),
  ).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Open folder", exact: true }),
  ).toBeVisible();

  const singlePattern = page.getByRole("textbox", {
    name: "Single video pattern",
    exact: true,
  });
  await expect(singlePattern).toHaveAccessibleDescription(
    "Tokens: {title}, {uploader}, {kind} (Video/Audio), {collection} (Single/Playlist)",
  );
  await expect(
    page.getByRole("textbox", { name: "Playlist pattern", exact: true }),
  ).toHaveAccessibleDescription(
    "Tokens: {title}, {uploader}, {playlist}, {index}, {kind}, {collection}",
  );
  await expect(
    page.getByRole("spinbutton", { name: "Concurrent downloads", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", {
      name: "Bandwidth limit (optional)",
      exact: true,
    }),
  ).toHaveAccessibleDescription("Examples: 500K, 4M, 20M");
  await expect(
    page.getByRole("textbox", { name: "Proxy (optional)", exact: true }),
  ).toHaveAccessibleDescription("Applies to metadata lookups and downloads.");

  const cookieBrowser = page.getByRole("combobox", {
    name: "Read cookies from a browser (optional)",
    exact: true,
  });
  await expect(cookieBrowser).toBeVisible();
  await expect(cookieBrowser).toHaveAccessibleDescription(
    /Adds --cookies-from-browser/,
  );

  const cookieFile = page.getByRole("textbox", {
    name: "Or pick a cookie file (optional)",
    exact: true,
  });
  await expect(cookieFile).toBeVisible();
  await expect(cookieFile).toHaveAccessibleDescription(
    /A cookies\.txt file exported from your browser/,
  );

  const multiControlLabels = await page.evaluate(() =>
    Array.from(document.querySelectorAll("label"))
      .filter(
        (label) =>
          label.querySelectorAll("input, select, textarea, button").length > 1,
      )
      .map((label) => label.textContent?.trim()),
  );
  expect(multiControlLabels).toEqual([]);
});

test("settings section navigation moves focus into the chosen section", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Settings sections" });
  await nav.getByRole("button", { name: "Notifications" }).click();

  await expect(page).toHaveURL(/\/settings#settings-notifications$/);
  const heading = page.getByRole("heading", {
    name: "Notifications",
    exact: true,
  });
  await expect(heading).toBeInViewport();
  await expect(heading).toBeFocused();
  await expect(
    nav.getByRole("button", { name: "Notifications" }),
  ).toHaveAttribute("aria-current", "true");

  await page.keyboard.press("Tab");
  await expect(
    page.getByLabel("Notify when a download finishes"),
  ).toBeFocused();
});

test("clearing the cookie file keeps focus on the field", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/settings?focus=cookies");
  const file = page.getByRole("textbox", {
    name: "Or pick a cookie file (optional)",
    exact: true,
  });
  await file.fill("C:\\Users\\test\\cookies.txt");
  await page.getByRole("button", { name: "Clear cookie file" }).click();
  await expect(file).toHaveValue("");
  await expect(file).toBeFocused();
});

test("home multi-link paste focuses and announces the review region", async ({
  page,
}) => {
  await installTauriMock(page);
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

  const region = page.getByRole("region", { name: "Several links pasted" });
  await expect(region).toBeVisible();
  await expect(region).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "2 links pasted" }),
  ).toHaveCount(1);

  await page.keyboard.press("Tab");
  const queueAll = region.getByRole("button", { name: "Queue all" });
  await expect(queueAll).toBeFocused();

  await region.getByRole("button", { name: "Dismiss" }).click();
  await expect(region).toHaveCount(0);
  await expect(page.getByLabel("Video, track or playlist URL")).toBeFocused();
});

test("home cancel and clear result restore focus to the URL field", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/");
  const input = page.getByLabel("Video, track or playlist URL");

  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      return original(cmd, args);
    };
  });

  await input.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByText("Fetching formats… Large playlists can take a minute."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();
  await expect(input).toBeFocused();

  await page.reload();
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();
  const freshInput = page.getByLabel("Video, track or playlist URL");
  await expect(freshInput).toHaveValue("");
  await expect(freshInput).toBeFocused();
});

test("home failed lookup focuses the alert and retry lands on the result", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    let calls = 0;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        calls += 1;
        if (calls === 1) throw new Error("network exploded");
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();

  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("Could not fetch this link");
  await expect(alert).toBeFocused();

  await alert.getByRole("button", { name: "Try again" }).click();
  const loading = page
    .getByRole("status")
    .filter({ hasText: "Fetching formats…" });
  await expect(loading).toBeVisible();
  await expect(loading).toBeFocused();

  const heading = page.getByRole("heading", {
    name: "Sample Video Title",
    level: 2,
  });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
});

test("library search clear and reset return focus to the search field", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 4 });
  await page.goto("/library?q=Video");
  const search = page.getByRole("textbox", {
    name: "Search title or channel",
    exact: true,
  });
  await expect(search).toHaveValue("Video");

  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();

  await search.fill("zzz");
  await expect(page.getByText("No matching downloads")).toBeVisible();
  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
});

test("removing missing files returns focus to the library search", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 3 });
  await page.addInitScript(() => {
    window.__missingDownloads = ["seed-0", "seed-1"];
  });
  await page.goto("/library");
  await expect(page.getByText("2 files are missing")).toBeVisible();
  await page.getByRole("button", { name: "Remove missing" }).click();
  await expect(page.getByText("Removed 2 missing downloads.")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Search title or channel" }),
  ).toBeFocused();
});

test("playlist folder sync names the playlist it syncs", async ({ page }) => {
  await installTauriMock(page, { playlist: 2 });
  await page.goto("/library");
  await expect(
    page.getByRole("button", {
      name: "Sync Seed Playlist with the live playlist",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sync", exact: true }),
  ).toHaveCount(0);
});

test("playlist sync dialog keeps focus across loading and closing", async ({
  page,
}) => {
  await installTauriMock(page, { playlist: 2 });
  await page.goto("/library");
  await page.evaluate(() => {
    window.__mockSyncConfig = {
      requiresSourceUrl: true,
      suggestedUrl: "https://www.youtube.com/playlist?list=pl-seed",
      previewDelayMs: 200,
      preview: {
        token: "tok",
        playlistId: "pl-seed",
        playlistTitle: "Seed Playlist",
        profiles: [],
        counts: { additions: 0, restorations: 0, renames: 0, removals: 0 },
        upToDate: true,
      },
    };
  });

  const trigger = page.getByRole("button", {
    name: "Sync Seed Playlist with the live playlist",
  });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const url = dialog.getByLabel("Playlist URL");
  await expect(url).toBeFocused();
  await expect(url).toHaveValue(
    "https://www.youtube.com/playlist?list=pl-seed",
  );

  await dialog.getByRole("button", { name: "Preview changes" }).click();
  await expect(dialog).toBeFocused();
  await expect(
    dialog.getByText("This folder already matches the playlist."),
  ).toBeVisible();
  await expect(dialog).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("playlist sync error retry keeps focus inside the dialog", async ({
  page,
}) => {
  await installTauriMock(page, { playlist: 1 });
  await page.goto("/library");
  await page.evaluate(() => {
    window.__mockSyncConfig = { previewError: "network is down" };
  });

  await page
    .getByRole("button", {
      name: "Sync Seed Playlist with the live playlist",
    })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("network is down");
  await expect(dialog).toBeFocused();

  await page.evaluate(() => {
    window.__mockSyncConfig = {};
  });
  await dialog.getByRole("button", { name: "Run Sync again" }).click();
  await expect(
    dialog.getByText("This folder already matches the playlist."),
  ).toBeVisible();
  await expect(dialog).toBeFocused();
});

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

  await expect(
    page.getByRole("checkbox", { name: "Notify when a download finishes" }),
  ).toHaveAccessibleDescription(
    "A short desktop notification with the file title.",
  );
  await expect(
    page.getByRole("checkbox", { name: "Notify when a download fails" }),
  ).toHaveAccessibleDescription(
    "Useful when a long queue runs in the background.",
  );
  await expect(
    page.getByRole("checkbox", {
      name: "Resume unfinished downloads when the app starts",
    }),
  ).toHaveAccessibleDescription(
    "Downloads cut off by a quit or crash pick up where they left off. Turn this off to leave them paused until you resume them.",
  );
  await expect(
    page.getByRole("checkbox", {
      name: "Keep running in the tray when the window is closed",
    }),
  ).toHaveAccessibleDescription(
    "The tray icon can reopen the window or quit the app. Takes effect after saving.",
  );
  await expect(
    page.getByRole("checkbox", {
      name: "Write an .m3u8 playlist file next to the downloads",
    }),
  ).toHaveAccessibleDescription(
    "Playlist order is also written into the track metadata, so audio files stay in order in other players.",
  );
  await expect(
    page.getByRole("checkbox", { name: "Check for updates automatically" }),
  ).toHaveAccessibleDescription(
    "Checks once at launch. Nothing is downloaded until you ask.",
  );

  const danglingDescriptions = await page.evaluate(() =>
    Array.from(document.querySelectorAll("[aria-describedby]"))
      .filter((element) =>
        (element.getAttribute("aria-describedby") ?? "")
          .split(/\s+/)
          .some((id) => id && !document.getElementById(id)),
      )
      .map((element) => element.outerHTML.slice(0, 120)),
  );
  expect(danglingDescriptions).toEqual([]);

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
  const missingStatus = page
    .getByRole("status")
    .filter({ hasText: "2 files are missing" });
  await expect(missingStatus).toBeVisible();
  await expect(missingStatus.getByRole("button")).toHaveCount(0);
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

test("playlist sync dialog makes the app root inert and traps focus", async ({
  page,
}) => {
  await installTauriMock(page, { playlist: 1 });
  await page.goto("/library");
  await page.evaluate(() => {
    window.__mockSyncConfig = {
      requiresSourceUrl: true,
      suggestedUrl: "https://www.youtube.com/playlist?list=pl-seed",
    };
  });

  const trigger = page.getByRole("button", {
    name: "Sync Seed Playlist with the live playlist",
  });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Playlist sync for Seed Playlist" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => {
      const root = document.getElementById("root");
      const modal = document.querySelector('[role="dialog"]');
      return {
        inert: root?.hasAttribute("inert") ?? false,
        insideRoot: root?.contains(modal) ?? true,
        region: modal?.closest('[role="region"]')?.getAttribute("aria-label"),
      };
    }),
  ).toEqual({
    inert: true,
    insideRoot: false,
    region: "Playlist sync for Seed Playlist",
  });

  const url = dialog.getByLabel("Playlist URL");
  await expect(url).toBeFocused();
  await dialog.getByRole("button", { name: "Preview changes" }).focus();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Close", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Preview changes" }),
  ).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.getElementById("root")?.hasAttribute("inert") ?? true,
    ),
  ).toBe(false);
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

test("saving settings announces the dirty state and lands focus on the heading", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/settings");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();

  const unsaved = page
    .getByRole("status")
    .filter({ hasText: "Unsaved changes" });
  await expect(unsaved).toHaveCount(0);

  const notify = page.getByRole("checkbox", {
    name: "Notify when a download finishes",
  });
  await notify.click();
  await expect(unsaved).toHaveCount(1);
  await expect(unsaved).toHaveText("Unsaved changes");
  await expect(notify).toBeFocused();

  await page
    .getByRole("button", { name: "Save settings", exact: true })
    .click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await expect(unsaved).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeFocused();
});

test("library cards open their context menu from the keyboard", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 1 });
  await page.goto("/library");
  const card = page.locator("article", { hasText: "Video 1" });
  const open = card.getByRole("button", { name: "Open", exact: true });
  await open.focus();

  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "More actions for Video 1" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(open).toBeFocused();

  await page.evaluate(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ContextMenu",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(menu).toBeVisible();
  await page.keyboard.press("End");
  const favorite = menu.getByRole("menuitem", { name: "Add to favorites" });
  await expect(favorite).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(
    card.getByRole("button", { name: "Remove from favorites" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(open).toBeFocused();
});

test("queue rows open their context menu from the keyboard", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 1 });
  await page.goto("/queue");
  const trigger = page.getByRole("button", {
    name: "More actions for Video 1",
  });
  await trigger.focus();

  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", {
    name: "More actions for Video 1",
  });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await page.evaluate(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ContextMenu",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("removing a queue row from its context menu returns focus to the heading", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 1 });
  await page.goto("/queue");
  const trigger = page.getByRole("button", {
    name: "More actions for Video 1",
  });
  await trigger.focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", {
    name: "More actions for Video 1",
  });
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem", { name: "Remove" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("queue-row")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Queue", exact: true }),
  ).toBeFocused();
});

test("download doctor keeps its actions outside the diagnosed status", async ({
  page,
}) => {
  await installTauriMock(page, { failed: 1 });
  await page.addInitScript(() => {
    const item = window.__downloads.find((entry) => entry.title === "Failed 1");
    if (!item) return;
    item.error =
      "ERROR: [youtube] failed: Video unavailable. This video has been removed by the uploader";
    item.rawLog = "";
  });
  await page.goto("/queue");
  await page.getByRole("button", { name: "Failed", exact: true }).click();

  const status = page
    .getByRole("status")
    .filter({ hasText: "Video unavailable" });
  await expect(status).toBeVisible();
  await expect(status.getByRole("button")).toHaveCount(0);

  await page
    .getByRole("button", { name: "Open settings", exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings\?focus=cookies$/);
  await expect(
    page.getByLabel("Read cookies from a browser (optional)"),
  ).toBeFocused();
});

test("download doctor opens settings at the proxy for a bot check", async ({
  page,
}) => {
  await installTauriMock(page);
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
  await page
    .getByRole("button", { name: "Open settings", exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings\?focus=proxy$/);
  await expect(
    page.getByRole("textbox", { name: "Proxy (optional)", exact: true }),
  ).toBeFocused();
});

test("download doctor opens settings at the engine heading", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        throw new Error(
          "ERROR: yt-dlp needs no supported JavaScript runtime for YouTube",
        );
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(page.getByText("JavaScript runtime missing")).toBeVisible();
  await page
    .getByRole("button", { name: "Open settings", exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings\?focus=engine$/);
  await expect(
    page.getByRole("heading", { name: "Engine", exact: true }),
  ).toBeFocused();
});

test("format picker links hints to its controls and works from the keyboard", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/");
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();

  const kindGroup = page.getByRole("group", { name: "Format type" });
  expect(await kindGroup.getAttribute("aria-describedby")).toBeNull();
  await expect(
    page.getByRole("combobox", { name: "Codec", exact: true }),
  ).toHaveAccessibleDescription(
    "MP4, MOV and AVI prefer H.264/AAC for maximum compatibility. MKV/WebM keep AV1/VP9 + Opus. Pick a codec to force one, or leave Auto.",
  );

  const summary = page.getByText("Advanced options", { exact: true });
  await summary.focus();
  await page.keyboard.press("Enter");
  const embedMetadata = page.getByRole("checkbox", {
    name: "Embed metadata",
  });
  await expect(embedMetadata).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(embedMetadata).toBeFocused();
  const wasChecked = await embedMetadata.isChecked();
  await page.keyboard.press("Space");
  await expect(embedMetadata).toBeChecked({ checked: !wasChecked });

  await page.getByRole("button", { name: "Audio only" }).click();
  await expect(
    page.getByRole("combobox", { name: "Bitrate", exact: true }),
  ).toHaveAccessibleDescription(
    "192 kbps is a good balance. 320 kbps makes the largest MP3/M4A files; the source is usually 128–160 kbps.",
  );
});

test("audio-only format pickers describe why video is unavailable", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        return {
          video: {
            id: "flickermood",
            title: "Flickermood",
            webpageUrl: "https://soundcloud.com/forss/flickermood",
            uploader: "Forss",
            duration: 214,
            thumbnail: "",
            isLive: false,
            formats: [
              {
                formatId: "aac_160k",
                ext: "m4a",
                vcodec: "none",
                acodec: "mp4a",
                abr: 160,
                quality: "160 kbps",
                kind: "audio",
              },
            ],
            subtitles: [],
          },
        };
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://soundcloud.com/forss/flickermood");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByRole("group", { name: "Format type" }),
  ).toHaveAccessibleDescription(
    "This source has no video stream, so it will be saved as audio.",
  );
  await expect(
    page.getByRole("button", { name: "Video", exact: true }),
  ).toBeDisabled();
});

test("navigation moves focus into the page and announces route and theme changes", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 2 });
  await page.goto("/library");
  await expect(
    page.getByRole("heading", { name: "Library", exact: true }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Queue", exact: true }).click();
  await expect(page).toHaveURL(/\/queue$/);
  await expect(page.locator("#main-scroll")).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "Queue page" }),
  ).toHaveCount(1);

  await page.keyboard.press("Control+3");
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.locator("#main-scroll")).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "Library page" }),
  ).toHaveCount(1);

  await page.keyboard.press("Control+4");
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator("#main-scroll")).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "Settings page" }),
  ).toHaveCount(1);

  await page.keyboard.press("Control+2");
  await expect(page).toHaveURL(/\/queue$/);
  await expect(page.locator("#main-scroll")).toBeFocused();

  await page.keyboard.press("Control+1");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Video, track or playlist URL")).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "Download page" }),
  ).toHaveCount(1);

  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.locator("#main-scroll")).toBeFocused();

  await page.keyboard.press("Control+l");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Video, track or playlist URL")).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "Download page" }),
  ).toHaveCount(1);

  const themeButton = page.getByRole("button", { name: /^Theme:/ });
  const initialLabel = await themeButton.getAttribute("aria-label");
  await themeButton.click();
  await expect(themeButton).not.toHaveAttribute(
    "aria-label",
    initialLabel ?? "",
  );
  await expect(
    page.getByRole("status").filter({ hasText: "Theme changed to" }),
  ).toHaveText("Theme changed to Light.");
});

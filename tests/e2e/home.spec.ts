import { expect, test } from "@playwright/test";
import { installTauriMock } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
});

test("fetches metadata, queues a video and lands on the queue", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Download" })).toBeVisible();

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();

  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
  await expect(page.getByText("1 format available")).toBeVisible();

  await page.getByRole("button", { name: "Add to queue" }).click();

  await expect(page).toHaveURL(/\/queue$/);
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
  await expect(page.getByText(/1 active[\s\S]*0 finished/)).toBeVisible();
});

test("keeps the lookup and the link when switching tabs", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      return original(cmd, args);
    };
  });

  const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  await page.getByLabel("Video, track or playlist URL").fill(url);
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByText("Fetching formats... Large playlists can take a minute."),
  ).toBeVisible();

  await page.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await page.waitForTimeout(800);
  await page.getByRole("link", { name: "Home" }).click();

  await expect(page.getByLabel("Video, track or playlist URL")).toHaveValue(
    url,
  );
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
});

test("cancels an in-flight lookup", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByText("Fetching formats... Large playlists can take a minute."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();

  // A late response from the cancelled lookup must not replace the empty state.
  await page.waitForTimeout(1200);
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toHaveCount(0);
});

test("switches to audio-only before queueing", async ({ page }) => {
  await page.goto("/");
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();

  await page.getByRole("button", { name: "Audio only" }).click();
  await expect(
    page.getByRole("combobox", { name: "Format", exact: true }),
  ).toHaveValue("mp3");

  // Common bitrates are always offered, independent of the source codec.
  const bitrate = page.getByRole("combobox", { name: "Bitrate", exact: true });
  await expect(bitrate).toHaveValue("best");
  await expect(bitrate.getByRole("option", { name: "320 kbps" })).toHaveCount(
    1,
  );
  await bitrate.selectOption("192");
  await expect(bitrate).toHaveValue("192");

  // Lossless containers do not use a bitrate.
  await page
    .getByRole("combobox", { name: "Format", exact: true })
    .selectOption("flac");
  await expect(page.getByText("Lossless (bitrate not used)")).toBeVisible();

  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect(page).toHaveURL(/\/queue$/);
});

test("treats a track page as audio-only", async ({ page }) => {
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
      if (cmd === "queue_download") {
        (
          window as unknown as { __lastQueueRequest?: unknown }
        ).__lastQueueRequest = args?.request;
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://soundcloud.com/forss/flickermood");
  await page.getByRole("button", { name: "Fetch" }).click();

  await expect(page.getByRole("button", { name: "Video" })).toBeDisabled();
  await expect(
    page.getByText(
      "This source has no video stream, so it will be saved as audio.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Format", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect(page).toHaveURL(/\/queue$/);

  const queued = await page.evaluate(
    () =>
      (
        window as unknown as {
          __lastQueueRequest?: { format: { kind: string } };
        }
      ).__lastQueueRequest,
  );
  expect(queued?.format.kind).toBe("audio");
});

test("fills the URL from a dropped link", async ({ page }) => {
  await page.goto("/");

  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.setData(
      "text/uri-list",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );
    return data;
  });
  await page
    .getByLabel("Video, track or playlist URL")
    .dispatchEvent("drop", { dataTransfer });

  await expect(page.getByLabel("Video, track or playlist URL")).toHaveValue(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
});

test("remembers the last audio format and bitrate", async ({ page }) => {
  await page.goto("/");
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await page.getByRole("button", { name: "Audio only" }).click();
  await page
    .getByRole("combobox", { name: "Format", exact: true })
    .selectOption("opus");
  await page
    .getByRole("combobox", { name: "Bitrate", exact: true })
    .selectOption("320");

  await page.reload();
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();

  await expect(
    page.getByRole("combobox", { name: "Format", exact: true }),
  ).toHaveValue("opus");
  await expect(
    page.getByRole("combobox", { name: "Bitrate", exact: true }),
  ).toHaveValue("320");
});

test("clears the link with the inline button", async ({ page }) => {
  await page.goto("/");

  const input = page.getByLabel("Video, track or playlist URL");
  await input.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Clear link" }).click();

  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
});

test("explains a video that YouTube will not serve", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        throw new Error(
          "ERROR: [youtube] Z4ToN6emnFk: Video unavailable. This video is not available",
        );
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=Z4ToN6emnFk");
  await page.getByRole("button", { name: "Fetch" }).click();

  await expect(
    page.getByText("Video unavailable", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open in browser" }),
  ).toBeVisible();
  await expect(page.getByText("Technical details")).toBeVisible();
});

test("offers a skip link to keyboard users", async ({ page }) => {
  // Home autofocuses the URL field, so test the first tab stop on a page
  // that does not move focus into the content.
  await page.goto("/library");

  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeVisible();

  await page.keyboard.press("Enter");
  await expect(page.locator("#main-scroll")).toBeFocused();
});

test("leads from a bot check to cookie setup", async ({ page }) => {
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
  await page.getByRole("button", { name: "Set up cookies" }).click();

  await expect(page).toHaveURL(/\/settings\?focus=cookies/);
  await expect(
    page.getByLabel("Read cookies from a browser (optional)"),
  ).toBeFocused();
});

test("opens the export guide when the browser store is locked", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        throw new Error("ERROR: Could not copy Chrome cookie database");
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await page.getByRole("button", { name: "Set up cookies" }).click();

  await expect(page).toHaveURL(/\/settings\?focus=cookies&help=1/);
  await expect(
    page.getByText(/Install the open-source export extension/),
  ).toBeVisible();
});

test("pastes a link from anywhere on the page", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Video, track or playlist URL").blur();

  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.body.dispatchEvent(event);
  });

  const input = page.getByLabel("Video, track or playlist URL");
  await expect(input).toHaveValue(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
  await expect(input).toBeFocused();
});

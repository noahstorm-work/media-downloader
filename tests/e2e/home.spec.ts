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
    .getByLabel("YouTube video or playlist URL")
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
  await page.getByLabel("YouTube video or playlist URL").fill(url);
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByText("Fetching formats from YouTube..."),
  ).toBeVisible();

  await page.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await page.waitForTimeout(800);
  await page.getByRole("link", { name: "Home" }).click();

  await expect(page.getByLabel("YouTube video or playlist URL")).toHaveValue(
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
    .getByLabel("YouTube video or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByText("Fetching formats from YouTube..."),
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
    .getByLabel("YouTube video or playlist URL")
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
    .getByLabel("YouTube video or playlist URL")
    .dispatchEvent("drop", { dataTransfer });

  await expect(page.getByLabel("YouTube video or playlist URL")).toHaveValue(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
});

test("remembers the last audio format and bitrate", async ({ page }) => {
  await page.goto("/");
  await page
    .getByLabel("YouTube video or playlist URL")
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
    .getByLabel("YouTube video or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();

  await expect(
    page.getByRole("combobox", { name: "Format", exact: true }),
  ).toHaveValue("opus");
  await expect(
    page.getByRole("combobox", { name: "Bitrate", exact: true }),
  ).toHaveValue("320");
});

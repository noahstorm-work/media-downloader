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

  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect(page).toHaveURL(/\/queue$/);
});

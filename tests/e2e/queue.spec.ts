import { expect, test } from "@playwright/test";
import { installTauriMock } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
});

test("shows an empty state when nothing is queued", async ({ page }) => {
  await page.goto("/queue");
  await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible();
  await expect(page.getByText(/No downloads yet/)).toBeVisible();
});

test("emits a completion event and lists the file in the library", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByLabel("YouTube video or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect(page).toHaveURL(/\/queue$/);

  const itemId = await page.evaluate(() => window.__downloads[0]?.id);
  await page.evaluate((id) => {
    window.__emit({
      type: "completed",
      data: { id, outputPath: "C:\\Downloads\\Sample.mp4" },
    });
  }, itemId);

  await expect(page.getByText("Completed")).toBeVisible();

  await page.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
  await expect(page.getByText(/1 downloaded file/)).toBeVisible();
});

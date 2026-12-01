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

test("leads from the empty state to the download form", async ({ page }) => {
  await page.goto("/queue");

  await page.getByRole("button", { name: "Add a download" }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Download" })).toBeVisible();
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

test("pauses, resumes and stops every download at once", async ({ page }) => {
  await installTauriMock(page, { queued: 3 });
  await page.goto("/queue");

  await expect(page.getByText("3 active · 0 finished")).toBeVisible();
  await expect(page.getByText("Queued", { exact: true })).toHaveCount(3);

  await page.getByRole("button", { name: "Pause all" }).click();
  await expect(page.getByText("Paused", { exact: true })).toHaveCount(3);

  await page.getByRole("button", { name: "Resume all" }).click();
  await expect(page.getByText("Queued", { exact: true })).toHaveCount(3);

  await page.getByRole("button", { name: "Stop all" }).click();
  await expect(page.getByText("Cancelled", { exact: true })).toHaveCount(3);
  await expect(page.getByText("0 active · 3 finished")).toBeVisible();
});

test("pauses only the selected downloads", async ({ page }) => {
  await installTauriMock(page, { queued: 3 });
  await page.goto("/queue");

  await page.getByLabel("Select Queued 1").check();
  await page.getByLabel("Select Queued 2").check();
  await expect(page.getByText("2 selected")).toBeVisible();

  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByText("Paused", { exact: true })).toHaveCount(2);
  await expect(page.getByText("Queued", { exact: true })).toHaveCount(1);
});

test("keeps playlist order and puts the active download on top", async ({
  page,
}) => {
  await installTauriMock(page, { queuedPlaylist: 3 });
  await page.goto("/queue");

  const titles = page.locator('[data-testid="queue-row"] h3');
  await expect(titles).toHaveText([
    "Queued Track 1",
    "Queued Track 2",
    "Queued Track 3",
  ]);

  const id = await page.evaluate(
    () =>
      window.__downloads.find((item) => item.title === "Queued Track 2")?.id,
  );
  await page.evaluate(
    (itemId) =>
      window.__emit({
        type: "status",
        data: { id: itemId, status: "downloading" },
      }),
    id,
  );

  await expect(titles).toHaveText([
    "Queued Track 2",
    "Queued Track 1",
    "Queued Track 3",
  ]);
});

test("keeps a long history light by mounting only visible rows", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 300, queued: 2 });
  await page.goto("/queue");

  await expect(page.getByText(/300 finished/)).toBeVisible();
  // Virtualizing is what keeps this small; without it every finished file is
  // a card in the DOM and the page blocks for most of a second.
  const mounted = await page.locator('[data-testid="queue-row"]').count();
  expect(mounted).toBeGreaterThan(0);
  expect(mounted).toBeLessThan(40);

  // The end of the history is still reachable by scrolling.
  const scroller = page.locator("#main-scroll");
  await scroller.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(
    page.getByRole("heading", { name: "Video 300", exact: true }),
  ).toBeVisible();
});

test("marks downloads that were interrupted by the last session", async ({
  page,
}) => {
  await installTauriMock(page, { interrupted: 2 });
  await page.goto("/queue");

  await expect(page.getByText("Interrupted", { exact: true })).toHaveCount(2);
  // The saved position is shown instead of a reset 0%.
  await expect(page.getByText("42%")).toHaveCount(2);
});

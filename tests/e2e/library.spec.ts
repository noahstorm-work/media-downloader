import { expect, test } from "@playwright/test";
import { installTauriMock } from "./fixtures";

test("virtualizes a large library without rendering every card", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 200 });
  await page.goto("/library");

  await expect(page.getByRole("heading", { name: "Library" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Video 1", exact: true }),
  ).toBeVisible();

  // Only the visible rows (plus overscan) exist in the DOM.
  const cards = await page.locator("article").count();
  expect(cards).toBeGreaterThan(0);
  expect(cards).toBeLessThan(80);

  await page
    .locator("#main-scroll")
    .evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(
    page.getByRole("heading", { name: "Video 200", exact: true }),
  ).toBeVisible();
});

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

test("folds playlist downloads into an expandable folder", async ({ page }) => {
  await installTauriMock(page, { playlist: 3 });
  await page.goto("/library");

  const folder = page.getByRole("button", { name: /Seed Playlist/ });
  await expect(folder).toBeVisible();
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.getByRole("heading", { name: "Track 1", exact: true }),
  ).toHaveCount(0);

  await folder.click();
  await expect(folder).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("heading", { name: "Track 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Track 3", exact: true }),
  ).toBeVisible();
});

test("clears a search that has no matches", async ({ page }) => {
  await installTauriMock(page, { completed: 3 });
  await page.goto("/library");

  const search = page.getByLabel("Search title or channel");
  await search.fill("zzzz");
  await expect(page.getByText("No matching downloads")).toBeVisible();

  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(search).toHaveValue("");
  await expect(
    page.getByRole("heading", { name: "Video 1", exact: true }),
  ).toBeVisible();
});

test("stars downloads and keeps favorites across reloads", async ({ page }) => {
  await installTauriMock(page, { completed: 3 });
  await page.goto("/library");

  const first = page.locator("article", { hasText: "Video 1" });
  await first.getByRole("button", { name: "Add to favorites" }).click();
  await expect(
    first.getByRole("button", { name: "Remove from favorites" }),
  ).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Favorites", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Video 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Video 2", exact: true }),
  ).toHaveCount(0);

  // Favorites live in localStorage, so a reload keeps the star.
  await page.reload();
  await page.getByRole("button", { name: "Favorites", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Video 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Video 2", exact: true }),
  ).toHaveCount(0);
});

test("explains the favorites filter when nothing is starred", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 3 });
  await page.goto("/library");

  await page.getByRole("button", { name: "Favorites", exact: true }).click();
  await expect(page.getByText("No favorites yet")).toBeVisible();

  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(
    page.getByRole("heading", { name: "Video 1", exact: true }),
  ).toBeVisible();
});

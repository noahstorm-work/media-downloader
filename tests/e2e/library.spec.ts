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

  const folder = page.getByRole("button", {
    name: /^Seed Playlist \d+ files/,
  });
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

  // Favorites live in localStorage and the filter lives in the URL, so a
  // reload keeps both the star and the filtered view.
  await page.reload();
  await expect(page).toHaveURL(/\/library\?favorites=1$/);
  await expect(
    page.getByRole("button", { name: "Favorites", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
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

test("keeps search, type and sort filters in the URL", async ({ page }) => {
  await installTauriMock(page, { completed: 2, audio: 1 });
  await page.goto("/library");

  const search = page.getByLabel("Search title or channel");
  await search.fill("Video 1");
  await page.getByRole("button", { name: "Audio" }).click();
  await expect(page).toHaveURL(/kind=audio/);
  await expect(page).toHaveURL(/q=Video/);
  await expect(
    page.getByRole("heading", { name: "Video 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Video 2", exact: true }),
  ).toHaveCount(0);

  await page.getByLabel("Sort").selectOption("name");
  await expect(page).toHaveURL(/sort=name/);
  await page.reload();
  await expect(search).toHaveValue("Video 1");
  await expect(page.getByRole("button", { name: "Audio" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByLabel("Sort")).toHaveValue("name");
  await expect(page.getByRole("option", { name: "Name (A–Z)" })).toHaveCount(1);
  await expect(
    page.getByRole("heading", { name: "Video 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Video 2", exact: true }),
  ).toHaveCount(0);

  await page.getByRole("heading", { name: "Library" }).click();
  await page.keyboard.press("Control+f");
  await expect(search).toBeFocused();
});

test("flags missing files and removes them after confirmation", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 3 });
  await page.addInitScript(() => {
    window.__missingDownloads = ["seed-0", "seed-1"];
  });
  await page.goto("/library");

  await expect(page.getByText("2 files are missing")).toBeVisible();
  await expect(page.getByText("Missing", { exact: true })).toHaveCount(2);
  const missingCard = page.locator("article", { hasText: "Video 1" });
  await expect(missingCard.getByRole("button", { name: "Open" })).toHaveCount(
    0,
  );
  await expect(missingCard.getByRole("button", { name: "Folder" })).toHaveCount(
    0,
  );
  await expect(
    missingCard.getByRole("button", { name: "Download again" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Remove missing" }).click();
  const prompt = await page.evaluate(() => window.__lastMessage);
  expect(prompt?.message).toBe(
    "Remove 2 missing downloads from the library? The files stay on disk if they turn up again.",
  );
  await expect(page.getByText("Removed 2 missing downloads.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Video 1", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Video 2", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Video 3", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.__downloads.map((item) => item.id)),
  ).toEqual(["seed-2"]);
});

test("requeues a library card and offers context actions", async ({ page }) => {
  await installTauriMock(page, { completed: 2 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          window.__copied = text;
        },
      },
    });
  });
  await page.goto("/library");
  const card = page.locator("article", { hasText: "Video 1" });

  await card.getByRole("button", { name: "Download again" }).click();
  await expect(page.getByText("Queued “Video 1” again.")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__downloads.length))
    .toBe(3);
  const queued = await page.evaluate(() => ({
    request: window.__queueRequests?.[0],
    item: window.__downloads.find((entry) => entry.status === "queued"),
  }));
  expect(queued.request?.url).toBe("https://www.youtube.com/watch?v=seed");
  expect(queued.item?.url).toBe("https://www.youtube.com/watch?v=seed");

  await card.click({ button: "right" });
  const menu = page.getByRole("menu", {
    name: "More actions for Video 1",
  });
  await expect(menu.getByRole("menuitem", { name: "Open" })).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "Download again" }),
  ).toBeVisible();
  await menu.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByText("Copied to clipboard.")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__copied))
    .toBe("https://www.youtube.com/watch?v=seed");

  await card.click({ button: "right" });
  await page
    .getByRole("menu", { name: "More actions for Video 1" })
    .getByRole("menuitem", { name: "Add to favorites" })
    .click();
  await expect(
    card.getByRole("button", { name: "Remove from favorites" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("warns when Download again would duplicate an active queue item", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 2 });
  await page.goto("/library");
  const card = page.locator("article", { hasText: "Video 1" });

  await card.getByRole("button", { name: "Download again" }).click();
  await expect(
    page.getByText("Queued \u201cVideo 1\u201d again."),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__downloads.length))
    .toBe(3);

  await page.evaluate(() => {
    window.__mockMessageResponse = "Cancel";
  });
  await card.getByRole("button", { name: "Download again" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__lastMessage?.message))
    .toBe("This link is already in your queue. Queue it again?");
  const prompt = await page.evaluate(() => window.__lastMessage);
  expect(prompt?.title).toBe("Already in your queue");
  expect(prompt?.kind).toBe("warning");
  expect(prompt?.buttons).toEqual({
    OkCancelCustom: ["Queue anyway", "Cancel"],
  });
  await expect
    .poll(() => page.evaluate(() => window.__queueRequests?.length ?? 0))
    .toBe(1);
  expect(await page.evaluate(() => window.__downloads.length)).toBe(3);

  await page.evaluate(() => {
    window.__mockMessageResponse = "Queue anyway";
  });
  await card.getByRole("button", { name: "Download again" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__queueRequests?.length ?? 0))
    .toBe(2);
  await expect
    .poll(() => page.evaluate(() => window.__downloads.length))
    .toBe(4);
});

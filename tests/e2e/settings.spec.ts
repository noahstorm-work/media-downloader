import { expect, test } from "@playwright/test";
import { installTauriMock } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
});

test("shows engine binaries and saved preferences", async ({ page }) => {
  await page.goto("/settings");

  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByText("yt-dlp", { exact: true })).toBeVisible();
  await expect(page.getByText("2026.10.26")).toBeVisible();
  await expect(page.getByText(/JS runtime \(node\)/)).toBeVisible();
});

test("updates yt-dlp from the engine section", async ({ page }) => {
  await page.goto("/settings");

  await expect(page.getByText("2026.10.26")).toBeVisible();
  await page.getByRole("button", { name: "Update yt-dlp" }).click();

  await expect(page.getByText("yt-dlp is ready.")).toBeVisible();
  await expect(page.getByText("2026.11.27", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Keep running in the tray when the window is closed"),
  ).toBeVisible();
});

test("warns about unsaved changes and saves with Ctrl+S", async ({ page }) => {
  await page.goto("/settings");

  await page.getByLabel("Download folder").fill("C:\\Users\\test\\Videos");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  await page.keyboard.press("Control+s");
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
});

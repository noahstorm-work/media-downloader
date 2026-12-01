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

test("saves browser cookies and keeps one source at a time", async ({
  page,
}) => {
  await page.goto("/settings?focus=cookies");

  const browser = page.getByLabel("Read cookies from a browser (optional)");
  await expect(browser).toBeFocused();

  const file = page.getByLabel("Or pick a cookie file (optional)");
  await file.fill("C:\\Users\\test\\cookies.txt");
  await browser.fill("firefox");
  await expect(file).toHaveValue("");

  await page.keyboard.press("Control+s");
  await expect(page.getByText("Settings saved.")).toBeVisible();

  const saved = await page.evaluate(
    () =>
      (
        window as unknown as {
          __lastSavedSettings?: {
            cookiesBrowser?: string;
            cookiesFile?: string;
          };
        }
      ).__lastSavedSettings,
  );
  expect(saved?.cookiesBrowser).toBe("firefox");
  expect(saved?.cookiesFile).toBe("");
});

test("walks through exporting cookies when the browser store is locked", async ({
  page,
}) => {
  await page.goto("/settings?focus=cookies&help=1");

  await expect(
    page.getByText(/Install the open-source export extension/),
  ).toBeVisible();
  await expect(page.getByText(/Open youtube.com/)).toBeVisible();

  await page.getByRole("button", { name: "Chrome Web Store" }).click();
  const opened = await page.evaluate(
    () =>
      (window as unknown as { __openedPaths?: string[] }).__openedPaths ?? [],
  );
  expect(opened[opened.length - 1]).toContain("chromewebstore.google.com");
});

test("saves the resume-on-launch preference", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/settings");

  const toggle = page.getByLabel(
    "Resume unfinished downloads when the app starts",
  );
  await expect(toggle).toBeChecked();

  await toggle.uncheck();
  await page.getByRole("button", { name: "Save settings" }).click();

  const saved = await page.evaluate(
    () =>
      (
        window as unknown as {
          __lastSavedSettings?: { resumeOnLaunch?: boolean };
        }
      ).__lastSavedSettings,
  );
  expect(saved?.resumeOnLaunch).toBe(false);
});

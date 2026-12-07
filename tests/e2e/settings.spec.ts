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
});

test("installs ffmpeg from the engine section", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __mockNoFfmpeg?: boolean }).__mockNoFfmpeg = true;
  });
  await page.goto("/settings");

  await expect(page.getByText("Not found")).toBeVisible();
  await page.getByRole("button", { name: "Install ffmpeg" }).click();

  await expect(page.getByText("ffmpeg is ready.")).toBeVisible();
  await expect(
    page.locator("dl").getByText("6.1.1", { exact: true }),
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

test("tests the browser source before a download needs it", async ({
  page,
}) => {
  await page.goto("/settings?focus=cookies");

  await page.getByLabel("Read cookies from a browser (optional)").fill("brave");
  await page.getByRole("button", { name: "Test cookies" }).click();

  const result = page.locator("#cookies-settings").getByRole("status");
  await expect(result).toContainText("Quit brave completely");
  await expect(result).toContainText("tray icon");

  // The test must use what the field shows, not only what was last saved.
  const tested = await page.evaluate(
    () =>
      (
        window as unknown as {
          __lastCookieTest?: {
            cookiesBrowser?: string | null;
            cookiesFile?: string | null;
          };
        }
      ).__lastCookieTest,
  );
  expect(tested?.cookiesBrowser).toBe("brave");
  expect(tested?.cookiesFile).toBeNull();
});

test("reports how many browser cookies loaded", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __mockCookieCheck?: unknown }).__mockCookieCheck = {
      status: "ok",
      source: "browser",
      cookieCount: 89,
    };
  });
  await page.goto("/settings?focus=cookies");

  await page
    .getByLabel("Read cookies from a browser (optional)")
    .fill("firefox");
  await page.getByRole("button", { name: "Test cookies" }).click();

  await expect(
    page.locator("#cookies-settings").getByRole("status"),
  ).toHaveText("Loaded 89 cookies from firefox.");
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

test("announces an update at launch and opens the update section", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__mockUpdate = {
      rid: 7,
      currentVersion: "0.3.0",
      version: "0.3.1",
      body: "Fixes and polish.",
      date: "2026-12-01T00:00:00Z",
    };
  });

  await page.goto("/");

  const banner = page.getByText("Version 0.3.1 is available.", {
    exact: true,
  });
  await expect(banner).toBeVisible();

  await page.getByRole("button", { name: "Review update" }).click();
  await expect(page).toHaveURL(/\/settings#updates$/);
  await expect(page.getByRole("heading", { name: "Updates" })).toBeVisible();

  await page.getByRole("button", { name: "Dismiss update notice" }).click();
  await expect(banner).toHaveCount(0);
});

test("downloads and installs an available update", async ({ page }) => {
  await page.addInitScript(() => {
    window.__mockUpdate = {
      rid: 7,
      currentVersion: "0.3.0",
      version: "0.3.1",
      body: "Fixes and polish.",
      date: "2026-12-01T00:00:00Z",
    };
  });

  await page.goto("/settings");

  await expect(
    page.getByText("Version 0.3.1 is available", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Fixes and polish.")).toBeVisible();

  await page.getByRole("button", { name: "Download update" }).click();
  await expect(
    page.getByText("Version 0.3.1 is ready to install"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Install and restart" }).click();
  await expect(
    page.getByText("Installing... the app will restart."),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__updateInstalled)).toBe(true);
});

test("offers the release page when an update check fails", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __mockUpdateError?: boolean }).__mockUpdateError =
      true;
  });

  await page.goto("/settings");
  await page.getByRole("button", { name: "Check for updates" }).click();

  await expect(page.getByRole("alert")).toContainText(
    "Could not check for updates.",
  );
  await page
    .getByRole("button", { name: "Get the installer from the releases page" })
    .click();

  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __openedReleasesPage?: boolean })
          .__openedReleasesPage,
    ),
  ).toBe(true);
});

test("copies a diagnostics report for a bug report", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (
            window as unknown as { __copiedDiagnostics?: string }
          ).__copiedDiagnostics = text;
        },
      },
    });
  });

  await page.goto("/settings");
  await page.getByRole("button", { name: "Copy diagnostics" }).click();

  await expect(
    page.getByText("Diagnostics copied. Review before sharing."),
  ).toBeVisible();
  await expect(
    page.getByText("# Media Downloader diagnostics", { exact: false }),
  ).toBeVisible();

  const copied = await page.evaluate(
    () =>
      (window as unknown as { __copiedDiagnostics?: string })
        .__copiedDiagnostics,
  );
  expect(copied).toContain("# Media Downloader diagnostics");
});

/**
 * Startup and interaction budget checks for the production bundle.
 *
 * These are measurements, not assertions: run them before and after a
 * performance change and compare the printed medians (`--repeat-each=3`).
 * They need a preview server on port 4173:
 *
 *   pnpm build
 *   pnpm exec vite preview --port 4173 --strictPort
 *   pnpm exec playwright test --config playwright.perf.config.ts --repeat-each=3
 *
 * See PERF.md for the numbers these produced.
 */
import { test } from "@playwright/test";
import { installTauriMock } from "../e2e/fixtures";

const BASE = "http://localhost:4173";

async function instrument(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __longTasks: number[] };
    w.__longTasks = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.__longTasks.push(entry.duration);
    }).observe({ type: "longtask", buffered: true });
  });
}

async function report(page: import("@playwright/test").Page, label: string) {
  const data = await page.evaluate(() => {
    const w = window as unknown as { __longTasks: number[] };
    const nav = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined;
    const tasks = w.__longTasks;
    return {
      dcl: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      fcp: Math.round(
        performance.getEntriesByName("first-contentful-paint")[0]?.startTime ??
          0,
      ),
      longTasks: tasks.length,
      longTaskTotal: Math.round(tasks.reduce((a, b) => a + b, 0)),
      worstTask: Math.round(Math.max(0, ...tasks)),
      jsFiles: performance
        .getEntriesByType("resource")
        .filter((entry) => entry.name.endsWith(".js")).length,
      domNodes: document.querySelectorAll("*").length,
      queueRows: document.querySelectorAll('[data-testid="queue-row"]').length,
    };
  });
  console.log(`${label} ${JSON.stringify(data)}`);
}

test("home cold load", async ({ page }) => {
  await instrument(page);
  await installTauriMock(page);
  await page.goto(`${BASE}/`, { waitUntil: "load" });
  await page.waitForSelector("text=Paste a link to begin.");
  await page.waitForTimeout(1200);
  await report(page, "HOME");
});

test("library with 300 files", async ({ page }) => {
  await instrument(page);
  await installTauriMock(page, { completed: 300 });
  await page.goto(`${BASE}/library`, { waitUntil: "load" });
  await page.waitForSelector("text=Video 1");
  await page.waitForTimeout(1000);
  await report(page, "LIBRARY");
});

for (const count of [0, 300, 3000]) {
  test(`queue with ${count} finished rows`, async ({ page }) => {
    await instrument(page);
    await installTauriMock(page, { completed: count, queued: 3 });
    const started = Date.now();
    await page.goto(`${BASE}/queue`, { waitUntil: "load" });
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="queue-row"]') !== null ||
        document.body.textContent?.includes("No downloads yet"),
    );
    console.log(`QUEUE-${count} paint ${Date.now() - started}ms`);
    await page.waitForTimeout(1000);
    await report(page, `QUEUE-${count}`);
  });
}

test("select all and scroll a 3000-row queue", async ({ page }) => {
  await instrument(page);
  await installTauriMock(page, { completed: 3000, queued: 3 });
  await page.goto(`${BASE}/queue`, { waitUntil: "load" });
  await page.waitForSelector('[data-testid="queue-row"]');
  await page.waitForTimeout(800);

  const before = await page.evaluate(
    () => (window as unknown as { __longTasks: number[] }).__longTasks.length,
  );
  await page.getByLabel("Select all").check();
  await page.waitForTimeout(400);
  const scroller = page.locator("#main-scroll");
  for (let step = 1; step <= 10; step += 1) {
    await scroller.evaluate((element, y) => {
      element.scrollTop = y;
    }, step * 1200);
    await page.waitForTimeout(60);
  }
  const tasks = await page.evaluate(
    (mark) =>
      (window as unknown as { __longTasks: number[] }).__longTasks
        .slice(mark)
        .map(Math.round),
    before,
  );
  console.log(`INTERACTION tasks=${JSON.stringify(tasks)}`);
});

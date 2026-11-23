import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "html",
  // The first page load transforms the whole app in the Vite dev server, which
  // can take a while on a cold cache; keep individual tests generous.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: "http://localhost:1420",
    trace: "on-first-retry",
  },
  // The UI talks to Tauri through a mocked IPC bridge (see fixtures.ts), so the
  // Vite dev server is all the suite needs.
  webServer: {
    command: "pnpm dev",
    url: "http://localhost:1420",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

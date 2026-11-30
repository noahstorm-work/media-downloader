import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/perf",
  fullyParallel: false,
  workers: 1,
  repeatEach: 3,
  timeout: 120_000,
  reporter: "list",
  use: { trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

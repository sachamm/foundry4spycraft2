import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  // Every spec in the directory runs; tools/test-playwright-specs.mjs fails when a file there is left out.
  testMatch: "**/*.spec.mjs",
  fullyParallel: true,
  workers: 2,
  reporter: "list",
  use: { browserName: "chromium", headless: true, viewport: { width: 1100, height: 1000 } }
});

import { defineConfig } from "@playwright/test";

// Keep the real local demo separate from the E2E matrix and its release gates.
export default defineConfig({
  testDir: "./tests/demo",
  testMatch: "**/*.spec.mjs",
  outputDir: "test-results/demo",
  workers: 1, // The recovery case restarts the isolated API.
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: {
    browserName: "chromium",
    launchOptions: { slowMo: process.env.DEVFLOW_DEMO_UI === "1" ? 180 : 0 },
    trace: "off",
    video: "off",
    screenshot: "off",
  },
});

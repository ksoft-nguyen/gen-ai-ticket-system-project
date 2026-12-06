import { defineConfig, devices } from "@playwright/test";

const ui = process.env.E2E_ENVIRONMENT === "ui-mocked";
const startWeb = process.env.E2E_START_WEB === "true";
const baseURL =
  process.env.E2E_BASE_URL ?? process.env.BASE_URL ?? "http://127.0.0.1:4173";
if (process.env.E2E_CAPTURE_SENSITIVE === "true")
  throw Error(
    "Raw integrated recordings are disabled; use an owner-reviewed sanitized capture workflow",
  );
if (startWeb && !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname))
  throw Error("Local webServer must use a loopback target");
const integration = { testIgnore: ["**/ui-contract/**", "**/legacy/**"] };
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 180000,
  expect: { timeout: 10000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: Number(process.env.E2E_WORKERS ?? "1"),
  fullyParallel: false,
  outputDir: "test-results/artifacts",
  reporter: [
    ["./tests/reporters/matrix-reporter.ts"],
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
    ["junit", { outputFile: "test-results/playwright-junit.xml" }],
  ],
  use: {
    baseURL,
    serviceWorkers: "block",
    actionTimeout: 12000,
    navigationTimeout: 30000,
    locale: process.env.E2E_LOCALE ?? "en-US",
    trace: ui ? "retain-on-failure" : "off",
    screenshot: ui ? "only-on-failure" : "off",
    video: "off",
  },
  projects: [
    { name: "chromium", ...integration, use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", ...integration, use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", ...integration, use: { ...devices["Desktop Safari"] } },
    {
      name: "ui-chromium",
      testMatch: "**/ui-contract/**/*.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "ui-firefox",
      testMatch: "**/ui-contract/**/*.spec.ts",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "ui-webkit",
      testMatch: "**/ui-contract/**/*.spec.ts",
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "legacy",
      testMatch: "**/legacy/**/*.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  ...(startWeb
    ? {
        webServer: {
          command: "pnpm dev --host 127.0.0.1 --port 4173 --strictPort",
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 120000,
        },
      }
    : {}),
});

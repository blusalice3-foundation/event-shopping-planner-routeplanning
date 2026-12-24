import { defineConfig, devices } from "@playwright/test";
import { resolvePerformanceBrowserLaunchOptions } from "./scripts/lib/performance-browser-launch.mjs";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:4173";
const { args: performanceBrowserArgs, ...performanceBrowserOptions } =
  resolvePerformanceBrowserLaunchOptions(process.env);

// The command line wins over this file. The general functional run passes
// --workers=4 (npm run test:browser:functional / :pr, and the evidence runner,
// which reads ESP_FUNCTIONAL_WORKERS). The performance groups pass their own
// --workers (always 1). The value below only applies to a Playwright
// call that passes no --workers.
const requestedWorkers = process.env.ESP_FUNCTIONAL_WORKERS;
if (requestedWorkers !== undefined && !/^[1-9]\d?$/.test(requestedWorkers))
  throw new Error("ESP_FUNCTIONAL_WORKERS must be an integer from 1 to 99");
const functionalWorkers =
  requestedWorkers === undefined ? undefined : Number(requestedWorkers);

export default defineConfig({
  testDir: "./tests/browser",
  outputDir: "./artifacts/playwright",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: functionalWorkers ?? (process.env.CI ? 1 : undefined),
  reporter: process.env.CI
    ? [
        ["line"],
        [
          "html",
          { open: "never", outputFolder: "artifacts/playwright-report" },
        ],
      ]
    : "list",
  use: {
    baseURL,
    // The tour summary is a dialog that covers the screen when a day is
    // switched to execute or focus mode. The browser tests start with its
    // automatic display turned off, so that the dialog does not stand between
    // a mode switch and the next step of a test. The tests of the summary
    // itself turn it on (tests/browser/tour-summary.spec.ts).
    storageState: {
      cookies: [],
      origins: [
        {
          origin: new URL(baseURL).origin,
          localStorage: [{ name: "tourSummaryAutoShow", value: "false" }],
        },
      ],
    },
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    serviceWorkers: "allow",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        userAgent: undefined,
        ...performanceBrowserOptions,
        ...(performanceBrowserArgs
          ? { launchOptions: { args: performanceBrowserArgs } }
          : {}),
      },
    },
  ],
  webServer:
    process.env.PLAYWRIGHT_BASE_URL === undefined
      ? {
          command:
            "node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4173",
          url: baseURL,
          reuseExistingServer: false,
          timeout: 30_000,
        }
      : undefined,
});

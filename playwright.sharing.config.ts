import { defineConfig, devices } from "@playwright/test";

// The browser tests of sharing (`npm run test:sharing-browser`). They need a
// build that connects to the emulators and the emulators themselves, so they
// live outside `tests/browser` and are not part of the general browser run.
// scripts/sharing/run-sharing-browser-tests.mjs prepares both.

const baseURL = "http://127.0.0.1:4174";

export default defineConfig({
  testDir: "./tests/sharing-browser",
  outputDir: "./artifacts/playwright/sharing",
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL,
    // The preview serves the production CSP, which does not allow the
    // emulators' addresses. The CSP is checked by the general browser run and
    // by the login check on the HTTPS host, not here.
    bypassCSP: true,
    // As in playwright.config.ts: the tests start with the automatic display
    // of the tour summary turned off (it also reaches the contexts that
    // tests/sharing-browser/sharingDevices.ts opens for each device).
    storageState: {
      cookies: [],
      origins: [
        {
          origin: baseURL,
          localStorage: [{ name: "tourSummaryAutoShow", value: "false" }],
        },
      ],
    },
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command:
      "node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4174 --strictPort",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});

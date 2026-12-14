import { defineConfig, devices } from "@playwright/test";

// The check of an app update through the real service worker (M6). The spec
// starts its own server on 4174, the port of the sharing browser tests, so the
// two must not run at the same time. Run with `node run.mjs` (see README.md).

export default defineConfig({
  testDir: ".",
  outputDir: "../../playwright/sharing-pwa-update",
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "last-run-report.json" }]],
  use: {
    baseURL: "http://127.0.0.1:4174",
    // The spec's server sends no CSP: the emulators' addresses are not in the
    // production CSP. The CSP is checked by the general browser run.
    serviceWorkers: "allow",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

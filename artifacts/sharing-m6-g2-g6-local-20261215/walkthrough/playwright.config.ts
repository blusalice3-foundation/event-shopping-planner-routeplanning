import { defineConfig, devices } from "@playwright/test";

// The local walk through the sharing screens (M6, gates G4 and G5): narrow
// widths, the keyboard alone, and two tabs. It serves a build that was made
// beforehand for the emulators (ESP_WALKTHROUGH_BUILD) on 4174, the port of
// the sharing browser tests, so the two must not run at the same time. Run
// with `node run.mjs` (see ../README.md). Nothing here reaches a real
// Firebase project or Google.

const build = process.env.ESP_WALKTHROUGH_BUILD;
if (!build) throw new Error("ESP_WALKTHROUGH_BUILD must name a build.");

export default defineConfig({
  testDir: ".",
  outputDir: "../../playwright/sharing-m6-walkthrough",
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "last-run-report.json" }]],
  use: {
    baseURL: "http://127.0.0.1:4174",
    // The preview serves the production CSP, which does not allow the
    // emulators' addresses (as in playwright.sharing.config.ts).
    bypassCSP: true,
    serviceWorkers: "block",
    // A control that is not there ends the test, instead of waiting for the
    // test's own time limit.
    actionTimeout: 30_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4174 --strictPort --outDir "${build}"`,
    // run.mjs starts Playwright at the root of the work tree.
    cwd: process.cwd(),
    url: "http://127.0.0.1:4174",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});

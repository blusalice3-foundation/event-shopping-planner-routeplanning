import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// The diagnosis of the start-up time-outs (startup-loop.spec.ts). It serves a
// finished build (ESP_STARTUP_DIAG_BUILD) with the same preview server the
// general browser tests use, on a port of its own, so that 4173 stays free.

const build = path.resolve(process.env.ESP_STARTUP_DIAG_BUILD ?? "dist");
// Run it from the root of the worktree (the preview server is started there).
const root = process.cwd();
const PORT = 4176;

export default defineConfig({
  testDir: ".",
  testMatch: "startup-loop.spec.ts",
  outputDir: "../../playwright/startup-loop-output",
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port ${PORT} --strictPort --outDir "${build}"`,
    cwd: root,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

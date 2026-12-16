#!/usr/bin/env node

// Runs sharing-app-update.spec.ts against the Authentication and Firestore
// emulators. The two builds are made beforehand (README.md) and named by
// ESP_PWA_UPDATE_BUILD_A and ESP_PWA_UPDATE_BUILD_B. Nothing here reaches a
// real Firebase project.

import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");

for (const name of ["ESP_PWA_UPDATE_BUILD_A", "ESP_PWA_UPDATE_BUILD_B"])
  if (!process.env[name]) {
    process.stderr.write(`${name} must name a build directory.\n`);
    process.exit(1);
  }

const result = spawnSync(
  process.execPath,
  [
    path.join(root, "scripts", "sharing", "run-firestore-emulator.mjs"),
    "--with-auth",
    "--",
    "node",
    "node_modules/@playwright/test/cli.js",
    "test",
    "--config",
    path.relative(root, path.join(here, "playwright.config.ts")),
    ...process.argv.slice(2),
  ],
  {
    cwd: root,
    // The pages are controlled by the service worker, which passes every
    // request on. Playwright routes such requests (the test cuts the ones to
    // the emulators) only with this switch.
    env: { ...process.env, PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS: "1" },
    stdio: "inherit",
  },
);
if (result.error !== undefined) throw result.error;
process.exit(result.status ?? 1);

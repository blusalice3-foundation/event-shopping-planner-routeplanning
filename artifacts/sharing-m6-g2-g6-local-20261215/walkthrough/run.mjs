#!/usr/bin/env node

// Runs local-walkthrough.spec.ts against the Authentication and Firestore
// emulators. The build is made beforehand for the emulators and named by
// ESP_WALKTHROUGH_BUILD (../README.md). Nothing here reaches a real Firebase
// project.

import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");

if (!process.env.ESP_WALKTHROUGH_BUILD) {
  process.stderr.write("ESP_WALKTHROUGH_BUILD must name a build directory.\n");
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
  { cwd: root, env: process.env, stdio: "inherit" },
);
if (result.error !== undefined) throw result.error;
process.exit(result.status ?? 1);

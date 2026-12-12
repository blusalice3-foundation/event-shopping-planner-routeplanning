#!/usr/bin/env node

// The browser tests of sharing: two or more browsers against the
// Authentication and Firestore emulators (`npm run test:sharing-browser`).
//
// 1. Builds the app with sharing on and connected to the emulators. The
//    connection settings below are made up; the project ID starts with
//    `demo-`, which never resolves to a real project.
// 2. Starts the emulators and runs Playwright with
//    playwright.sharing.config.ts.
// 3. Removes `dist`, so that a build that talks to the emulators is not left
//    where the next preview or check would pick it up.
//
// Nothing here reaches a real Firebase project or Google: the tests answer
// the Google login page themselves.

import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const run = (label, argumentsList, environment) => {
  process.stdout.write(`\n[test:sharing-browser] ${label}\n`);
  const result = spawnSync(process.execPath, argumentsList, {
    cwd: root,
    env: environment,
    stdio: "inherit",
  });
  if (result.error !== undefined) throw result.error;
  return result.status ?? 1;
};

const buildEnvironment = {
  ...process.env,
  VITE_SHARING_ENABLED: "true",
  VITE_SHARING_EMULATOR: "true",
  VITE_FIREBASE_API_KEY: "demo-api-key-for-the-emulators",
  VITE_FIREBASE_AUTH_DOMAIN: "demo-esp-sharing.firebaseapp.com",
  VITE_FIREBASE_PROJECT_ID: "demo-esp-sharing",
  VITE_FIREBASE_APP_ID: "1:1234567890:web:0123456789abcdef",
  VITE_SHARING_GOOGLE_CLIENT_ID:
    "1234567890-emulatorclient.apps.googleusercontent.com",
};

let status = 1;
try {
  status = run(
    "build (sharing on, emulators)",
    [path.join(root, "scripts", "build-release-vite.mjs")],
    buildEnvironment,
  );
  if (status === 0) {
    status = run(
      "emulators and Playwright",
      [
        path.join(root, "scripts", "sharing", "run-firestore-emulator.mjs"),
        "--with-auth",
        "--",
        "node",
        "node_modules/@playwright/test/cli.js",
        "test",
        "--config",
        "playwright.sharing.config.ts",
        ...process.argv.slice(2),
      ],
      process.env,
    );
  }
} finally {
  rmSync(path.join(root, "dist"), { recursive: true, force: true });
  process.stdout.write(
    "\n[test:sharing-browser] removed dist (it held the build for the emulators).\n",
  );
}
process.exit(status);

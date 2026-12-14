#!/usr/bin/env node

// Looks through a build for what must not be in it (verification 14): keys of
// a service account, the code and addresses of the emulators, source maps,
// and, in a build with sharing off, the addresses sharing talks to.
//
//   node scan-dist.mjs <dist directory> <label> [--sharing-off]
//
// Prints one JSON object. It reads files only.

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const [directory, label] = process.argv.slice(2);
const sharingOff = process.argv.includes("--sharing-off");
if (!directory || !label) {
  process.stderr.write(
    "usage: scan-dist.mjs <dist directory> <label> [--sharing-off]\n",
  );
  process.exit(2);
}

const TEXT = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".webmanifest",
  ".txt",
  ".map",
  ".svg",
]);

/** What no build may contain. */
const FORBIDDEN = {
  "private key block": /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  "service account document": /"type"\s*:\s*"service_account"/,
  "service account address": /[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com/,
  "private_key field": /"private_key(_id)?"\s*:/,
  "emulator runtime chunk": /firebaseEmulatorRuntime/,
  "Firestore emulator address": /127\.0\.0\.1:8085|localhost:8085/,
  "Authentication emulator address": /127\.0\.0\.1:9099|localhost:9099/,
  "emulator build constant": /VITE_SHARING_EMULATOR/,
  "source map reference": /\/\/[#@]\s*sourceMappingURL=/,
};

/** What a build with sharing on talks to; a build with sharing off must not. */
const SHARING = {
  "Firestore address": /firestore\.googleapis\.com/,
  "Authentication address": /identitytoolkit\.googleapis\.com/,
  "token address": /securetoken\.googleapis\.com/,
  "Firebase SDK marker": /@firebase\/|firebase-js-sdk|FirebaseError/,
};

/**
 * Reported, never a failure. The address of Google's login page is a constant
 * of the sharing code that every build carries (domain/signInHandoff.ts); a
 * build with sharing off never uses it.
 */
const NOTED = {
  "Google login address": /accounts\.google\.com/,
};

const files = [];
const walk = (current) => {
  for (const name of readdirSync(current)) {
    const full = path.join(current, name);
    if (statSync(full).isDirectory()) walk(full);
    else files.push(full);
  }
};
walk(directory);

const hits = (patterns) => {
  const found = {};
  for (const name of Object.keys(patterns)) found[name] = [];
  for (const file of files) {
    if (!TEXT.has(path.extname(file).toLowerCase())) continue;
    const text = readFileSync(file, "utf8");
    for (const [name, pattern] of Object.entries(patterns))
      if (pattern.test(text))
        found[name].push(path.relative(directory, file).replaceAll("\\", "/"));
  }
  return found;
};

const forbidden = hits(FORBIDDEN);
const sharing = hits(SHARING);
const noted = hits(NOTED);
const maps = files
  .filter((file) => file.toLowerCase().endsWith(".map"))
  .map((file) => path.relative(directory, file).replaceAll("\\", "/"));

const forbiddenCount = Object.values(forbidden).reduce(
  (sum, list) => sum + list.length,
  maps.length,
);
const sharingCount = Object.values(sharing).reduce(
  (sum, list) => sum + list.length,
  0,
);
const passed = forbiddenCount === 0 && (!sharingOff || sharingCount === 0);

process.stdout.write(
  `${JSON.stringify(
    {
      label,
      expectation: sharingOff ? "sharing off" : "sharing on",
      fileCount: files.length,
      totalBytes: files.reduce((sum, file) => sum + statSync(file).size, 0),
      sourceMapFiles: maps,
      forbidden,
      sharingAddresses: sharing,
      noted,
      passed,
    },
    null,
    2,
  )}\n`,
);
process.exit(passed ? 0 : 1);

// Serves a build of the app on an HTTPS host for the login check of M3
// (docs/sharing-feature-verification.md 12.1): a preview channel of Firebase
// Hosting in the test project. The live site of the project is not touched,
// and nothing is written to Firestore.
//
//   node artifacts/sharing-m3-https-check-20261212/hosting-cli.mjs config
//   node artifacts/sharing-m3-https-check-20261212/hosting-cli.mjs status
//   node artifacts/sharing-m3-https-check-20261212/hosting-cli.mjs deploy <directory that holds dist> [--sharing-off] [--host-default-cache]
//   node artifacts/sharing-m3-https-check-20261212/hosting-cli.mjs delete
//
// The project ID is read from the settings file outside the repository and is
// replaced by `<project>` in everything this script prints. The address of the
// channel contains the project ID, so it is written to a file outside the
// repository instead of being printed.
//
// The CLI must be logged in already (`firebase login`, done by the user).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const CHANNEL = "m3-login-check";
const EXPIRES = "7d";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const firebaseEntry = join(root, "node_modules", "firebase-tools", "lib", "bin", "firebase.js");
const configPath =
  process.env.ESP_SHARING_TEST_CONFIG ?? join(homedir(), "esp-sharing-test-firebase.env");
const addressPath = join(homedir(), "esp-sharing-m3-https-url.txt");

function projectId() {
  if (!existsSync(configPath)) throw new Error("the settings file of the test project is missing");
  const text = readFileSync(configPath, "utf8").replace(/^﻿/, "");
  for (const rawLine of text.split(/\r?\n/)) {
    const match = /^\s*VITE_FIREBASE_PROJECT_ID\s*=\s*["']?([a-z0-9-]+)["']?\s*$/.exec(rawLine);
    if (match) return match[1];
  }
  throw new Error("VITE_FIREBASE_PROJECT_ID is not in the settings file");
}

const project = projectId();
const redact = (text) =>
  text
    .replaceAll(project, "<project>")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<account>");

function firebase(args, { cwd = root, print = true } = {}) {
  const result = spawnSync(process.execPath, [firebaseEntry, ...args, "--project", project], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true" },
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (print) process.stdout.write(redact(output));
  return { status: result.status ?? 1, stdout: result.stdout ?? "" };
}

/**
 * The Hosting configuration: the same response headers as the real delivery
 * (vercel.json), and the same fallback to index.html. `/api` does not exist on
 * this host, so the address CSP reports go to answers 404.
 */
function hostingConfig({ hostDefaultCache = false } = {}) {
  const vercel = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));
  const headersOf = (source) => {
    const entry = vercel.headers.find((candidate) => candidate.source === source);
    if (!entry) throw new Error(`vercel.json has no headers for ${source}`);
    return entry.headers.map(({ key, value }) => ({ key, value }));
  };
  return {
    hosting: {
      public: "dist",
      ignore: ["**/.*"],
      headers: [
        {
          source: "**",
          headers: [
            ...headersOf("/(.*)"),
            // M6 (stop rehearsal, 2026-12-15): Firebase Hosting answers with
            // max-age=3600 by default. A browser then hands a new service
            // worker the index.html of the build before, out of its HTTP
            // cache, and the app stops at "active-worker-identity-mismatch".
            // The real delivery sets no Cache-Control for the page, and its
            // host is expected to have the page checked again each time.
            //
            // `--host-default-cache` leaves this header out, so the host
            // answers with max-age=3600 again: the condition in which the
            // failure happened, used to check the fix of the service worker
            // (it fetches its precache past the HTTP cache) on a real host.
            ...(hostDefaultCache
              ? []
              : [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate" }]),
          ],
        },
        { source: "/sw.js", headers: headersOf("/sw.js") },
        { source: "/release-identity.json", headers: headersOf("/release-identity.json") },
      ],
      rewrites: [{ source: "!/api/**", destination: "/index.html" }],
    },
  };
}

/** The channel commands want a configuration file even when they deploy nothing. */
function configOutsideTheRepository() {
  const directory = join(tmpdir(), "esp-sharing-m3-hosting");
  mkdirSync(directory, { recursive: true });
  const config = join(directory, "firebase.json");
  writeFileSync(config, `${JSON.stringify(hostingConfig(), null, 2)}\n`, "utf8");
  return config;
}

const [command, target] = process.argv.slice(2);
let status = 2;
if (command === "config") {
  process.stdout.write(`${JSON.stringify(hostingConfig(), null, 2)}\n`);
  status = 0;
} else if (command === "status") {
  status = firebase(["hosting:sites:list"]).status;
  if (status === 0)
    status = firebase([
      "hosting:channel:list",
      "--site",
      project,
      "--config",
      configOutsideTheRepository(),
    ]).status;
} else if (command === "deploy" && typeof target === "string" && target !== "") {
  const buildRoot = resolve(target);
  const assets = join(buildRoot, "dist", "assets");
  if (!existsSync(assets)) throw new Error("the directory holds no dist/assets");
  const chunks = readdirSync(assets);
  // M6 (stop rehearsal): `--sharing-off` puts a build with the client gate off
  // on the channel, and refuses a build that has sharing on.
  const sharingOff = process.argv.slice(4).includes("--sharing-off");
  const hostDefaultCache = process.argv.slice(4).includes("--host-default-cache");
  const hasSharing = chunks.some((name) => name.startsWith("firebaseRuntime"));
  if (sharingOff && hasSharing) throw new Error("the build has sharing on");
  if (!sharingOff && !hasSharing)
    throw new Error("the build does not have sharing on");
  if (chunks.some((name) => name.startsWith("firebaseEmulatorRuntime")))
    throw new Error("the build connects to the emulators");
  const config = join(buildRoot, "firebase.hosting.json");
  writeFileSync(
    config,
    `${JSON.stringify(hostingConfig({ hostDefaultCache }), null, 2)}\n`,
    "utf8",
  );
  const result = firebase(
    ["hosting:channel:deploy", CHANNEL, "--expires", EXPIRES, "--config", config, "--json"],
    { cwd: buildRoot, print: false },
  );
  status = result.status;
  let address = null;
  try {
    const parsed = JSON.parse(result.stdout);
    const sites = parsed?.result ?? {};
    address = Object.values(sites).find((site) => typeof site?.url === "string")?.url ?? null;
    process.stdout.write(redact(`${JSON.stringify(parsed, null, 2)}\n`));
  } catch {
    process.stdout.write(redact(result.stdout));
  }
  if (status === 0 && address !== null) {
    writeFileSync(addressPath, `${address}/\n`, "utf8");
    process.stdout.write(`The address of the channel is in ${addressPath}\n`);
  } else if (status === 0) {
    process.stdout.write("Deployed, but the address was not found in the output.\n");
    status = 1;
  }
} else if (command === "delete") {
  status = firebase([
    "hosting:channel:delete",
    CHANNEL,
    "--site",
    project,
    "--config",
    configOutsideTheRepository(),
    "--force",
  ]).status;
} else {
  process.stderr.write(
    "usage: hosting-cli.mjs config | status | deploy <directory that holds dist> [--sharing-off] [--host-default-cache] | delete\n",
  );
}
process.exit(status);

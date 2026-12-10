// Runs the Firebase CLI against the test project for the M2 check. The project
// ID is read from the settings file outside the repository and is replaced by
// `<project>` in everything this script prints.
//
//   node artifacts/sharing-m2-real-check-20261211/project-cli.mjs deploy-rules
//   node artifacts/sharing-m2-real-check-20261211/project-cli.mjs deploy-deny-all
//   node artifacts/sharing-m2-real-check-20261211/project-cli.mjs delete <document or collection path>
//   node artifacts/sharing-m2-real-check-20261211/project-cli.mjs whoami
//
// The CLI must be logged in already (`firebase login`, done by the user).

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const firebaseEntry = join(root, "node_modules", "firebase-tools", "lib", "bin", "firebase.js");
const configPath =
  process.env.ESP_SHARING_TEST_CONFIG ?? join(homedir(), "esp-sharing-test-firebase.env");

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

function firebase(args) {
  const result = spawnSync(process.execPath, [firebaseEntry, ...args, "--project", project], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true" },
  });
  process.stdout.write(redact(`${result.stdout ?? ""}${result.stderr ?? ""}`));
  return result.status ?? 1;
}

const [command, target] = process.argv.slice(2);
let status = 2;
if (command === "deploy-rules") {
  status = firebase([
    "deploy",
    "--only",
    "firestore:rules,firestore:indexes",
    "--config",
    join(root, "firebase", "firebase.json"),
    "--non-interactive",
  ]);
} else if (command === "deploy-deny-all") {
  const directory = join(tmpdir(), "esp-sharing-m2-deny-all");
  mkdirSync(directory, { recursive: true });
  copyFileSync(
    join(root, "artifacts", "sharing-m0-login-spike-20261210", "deny-all.rules"),
    join(directory, "firestore.rules"),
  );
  writeFileSync(
    join(directory, "firebase.json"),
    `${JSON.stringify({ firestore: { rules: "firestore.rules" } }, null, 2)}\n`,
    "utf8",
  );
  status = firebase([
    "deploy",
    "--only",
    "firestore:rules",
    "--config",
    join(directory, "firebase.json"),
    "--non-interactive",
  ]);
} else if (command === "delete" && typeof target === "string" && target !== "") {
  status = firebase(["firestore:delete", target, "--recursive", "--force"]);
} else if (command === "whoami") {
  const result = spawnSync(process.execPath, [firebaseEntry, "login:list"], {
    cwd: root,
    encoding: "utf8",
  });
  process.stdout.write(redact(`${result.stdout ?? ""}${result.stderr ?? ""}`));
  status = result.status ?? 1;
} else {
  process.stderr.write("usage: project-cli.mjs deploy-rules | deploy-deny-all | delete <path> | whoami\n");
}
process.exit(status);

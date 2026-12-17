// Deploys the rules of one side of the switch to the test project, for the
// rehearsal of the switch to sharing-fs-v2 (operations plan, chapter 14).
//
//   node artifacts/sharing-v2-switch-rehearsal-20261217/rules-cli.mjs deploy-v1
//   node artifacts/sharing-v2-switch-rehearsal-20261217/rules-cli.mjs deploy-v2
//
// deploy-v1 takes firebase/firestore.rules of origin/main (sharing-fs-v1),
// deploy-v2 the file of this working tree (sharing-fs-v2). Either is copied to
// a temporary folder and deployed from there: only the rules, not the indexes
// (the index definitions are the same on both sides). The repository is not
// changed. Going back to "everything refused" is the existing command:
//   node artifacts/sharing-m2-real-check-20261211/project-cli.mjs deploy-deny-all
//
// The project comes from %USERPROFILE%\esp-sharing-test-firebase.env and is
// replaced by `<project>` in everything this script prints. The CLI must be
// logged in already (`firebase login`, done by the user).
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const firebaseEntry = join(
  root,
  "node_modules",
  "firebase-tools",
  "lib",
  "bin",
  "firebase.js",
);
const configPath =
  process.env.ESP_SHARING_TEST_CONFIG ??
  join(homedir(), "esp-sharing-test-firebase.env");

function projectId() {
  if (!existsSync(configPath))
    throw new Error("the settings file of the test project is missing");
  const text = readFileSync(configPath, "utf8").replace(/^﻿/, "");
  for (const rawLine of text.split(/\r?\n/)) {
    const match =
      /^\s*VITE_FIREBASE_PROJECT_ID\s*=\s*["']?([a-z0-9-]+)["']?\s*$/.exec(
        rawLine,
      );
    if (match) return match[1];
  }
  throw new Error("VITE_FIREBASE_PROJECT_ID is not in the settings file");
}

const project = projectId();
const redact = (text) =>
  text
    .replaceAll(project, "<project>")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<account>");

function rulesOf(side) {
  if (side === "v2")
    return readFileSync(join(root, "firebase", "firestore.rules"), "utf8");
  return execFileSync(
    "git",
    [
      "-c",
      "core.longpaths=true",
      "show",
      "origin/main:firebase/firestore.rules",
    ],
    { cwd: root, encoding: "utf8" },
  );
}

const [command] = process.argv.slice(2);
let status = 2;
if (command === "deploy-v1" || command === "deploy-v2") {
  const side = command === "deploy-v1" ? "v1" : "v2";
  const rules = rulesOf(side);
  // The two sides must be what they are called.
  const hasHostState = rules.includes("match /hostState/");
  if ((side === "v2") !== hasHostState)
    throw new Error(`the rules found are not the ${side} rules`);
  const directory = join(tmpdir(), `esp-sharing-v2-rehearsal-${side}`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "firestore.rules"), rules, "utf8");
  writeFileSync(
    join(directory, "firebase.json"),
    `${JSON.stringify({ firestore: { rules: "firestore.rules" } }, null, 2)}\n`,
    "utf8",
  );
  process.stdout.write(
    `${side} rules: ${rules.split("\n").length} lines, sha256 ${createHash("sha256").update(rules).digest("hex").slice(0, 12)}\n`,
  );
  const result = spawnSync(
    process.execPath,
    [
      firebaseEntry,
      "deploy",
      "--only",
      "firestore:rules",
      "--config",
      join(directory, "firebase.json"),
      "--non-interactive",
      "--project",
      project,
    ],
    {
      cwd: directory,
      encoding: "utf8",
      env: { ...process.env, FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true" },
    },
  );
  process.stdout.write(redact(`${result.stdout ?? ""}${result.stderr ?? ""}`));
  status = result.status ?? 1;
} else {
  process.stderr.write("usage: rules-cli.mjs deploy-v1 | deploy-v2\n");
}
process.exit(status);

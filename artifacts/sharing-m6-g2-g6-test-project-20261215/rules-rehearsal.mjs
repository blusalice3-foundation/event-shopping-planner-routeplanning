// A rehearsal of "deploy a corrected ruleset, then go back to the previous one"
// on the test project. It never changes firebase/firestore.rules in the repository:
// it copies that file to a temporary folder, changes one statement there (new invites
// are refused) and deploys only the rules from that folder.
//
//   node artifacts/sharing-m6-g2-g6-test-project-20261215/rules-rehearsal.mjs prepare
//   node artifacts/sharing-m6-g2-g6-test-project-20261215/rules-rehearsal.mjs deploy
//
// Going back is the existing command (the rules of the repository):
//   node artifacts/sharing-m2-real-check-20261211/project-cli.mjs deploy-rules
//
// The project comes from %USERPROFILE%\esp-sharing-test-firebase.env and is not printed.
import { spawnSync } from "node:child_process";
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
const directory = join(tmpdir(), "esp-sharing-m6-rules-rehearsal");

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

function prepare() {
  const original = readFileSync(
    join(root, "firebase", "firestore.rules"),
    "utf8",
  );
  const start = original.indexOf("match /sharingInvites/{inviteId} {");
  if (start < 0) throw new Error("the invite block is not in the rules");
  const createStart = original.indexOf("allow create:", start);
  const createEnd = original.indexOf(";", createStart);
  const nextMatch = original.indexOf("match /", start + 10);
  if (
    createStart < 0 ||
    createEnd < 0 ||
    (nextMatch >= 0 && createStart > nextMatch)
  ) {
    throw new Error("the create statement of the invite block was not found");
  }
  const changed = `${original.slice(0, createStart)}allow create: if false; // rehearsal: new invites are refused${original.slice(createEnd + 1)}`;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "firestore.rules"), changed, "utf8");
  writeFileSync(
    join(directory, "firebase.json"),
    `${JSON.stringify({ firestore: { rules: "firestore.rules" } }, null, 2)}\n`,
    "utf8",
  );
  const before = original.split("\n");
  const after = changed.split("\n");
  const removed = before.filter((line) => !after.includes(line));
  const added = after.filter((line) => !before.includes(line));
  process.stdout.write(
    `${JSON.stringify(
      {
        linesBefore: before.length,
        linesAfter: after.length,
        removed: removed.map((line) => line.trim()),
        added: added.map((line) => line.trim()),
      },
      null,
      2,
    )}\n`,
  );
}

const [command] = process.argv.slice(2);
let status = 2;
if (command === "prepare") {
  prepare();
  status = 0;
} else if (command === "deploy") {
  prepare();
  const project = projectId();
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
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true" },
    },
  );
  process.stdout.write(
    `${result.stdout ?? ""}${result.stderr ?? ""}`
      .replaceAll(project, "<project>")
      .replace(/https?:\/\/\S+/g, "<address>")
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<account>"),
  );
  status = result.status ?? 1;
} else {
  process.stderr.write("usage: rules-rehearsal.mjs prepare | deploy\n");
}
process.exit(status);

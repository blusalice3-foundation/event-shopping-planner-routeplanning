// Runs the Firebase CLI against the PRODUCTION project of the sharing feature
// for the switch from `sharing-fs-v1` to `sharing-fs-v2` (operations document,
// chapter 14).
//
//   node artifacts/sharing-v2-switch-production-20261217/production-v2-cli.mjs check
//   node artifacts/sharing-v2-switch-production-20261217/production-v2-cli.mjs whoami
//   node artifacts/sharing-v2-switch-production-20261217/production-v2-cli.mjs deploy-rules --confirm production
//   node artifacts/sharing-v2-switch-production-20261217/production-v2-cli.mjs deploy-v1-rules --confirm production
//   node artifacts/sharing-v2-switch-production-20261217/production-v2-cli.mjs deploy-deny-all --confirm production
//
// `check` reads local files only. `whoami` reads the CLI's own login list.
// The three deploy commands change the project and need `--confirm production`.
// `deploy-v1-rules` is the way back of 14.3 (the rules of the commit that is
// in production now). `deploy-deny-all` refuses everything.
//
// It follows the script of 2026-12-16
// (artifacts/sharing-production-prep-20261216/production-cli.mjs), which stops
// when `firebase/` is not the `sharing-fs-v1` contract. The same limits apply:
// - The project ID is read only from the production settings file outside the
//   repository. No option points the script at another file.
// - It stops when that project ID is the one in the test settings file.
// - It has no command that deletes documents.
// - It prints neither the project ID, the project number nor an account.
// - It deploys only from a work tree without uncommitted changes whose
//   `firebase/` directory equals the commit named below.
//
// The CLI must be logged in already (`firebase login`, done by the user).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ENVIRONMENT = "production";
// The commit that moved the server contract to `sharing-fs-v2`.
const V2_RULES_COMMIT = "f5227f3";
// The commit whose rules are in production before the switch.
const V1_RULES_COMMIT = "19abf29";
const PRODUCTION_SETTINGS = "esp-sharing-production-firebase.env";
const TEST_SETTINGS = "esp-sharing-test-firebase.env";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const require = createRequire(join(root, "package.json"));

const fail = (message) => {
  process.stderr.write(`STOPPED: ${message}\n`);
  process.exit(2);
};

function readSetting(fileName, name) {
  const path = join(homedir(), fileName);
  if (!existsSync(path)) return null;
  const text = readFileSync(path, "utf8").replace(/^﻿/, "");
  for (const rawLine of text.split(/\r?\n/)) {
    const match = new RegExp(
      `^\\s*${name}\\s*=\\s*["']?([^"'\\s]+)["']?\\s*$`,
    ).exec(rawLine);
    if (match) return match[1];
  }
  return null;
}

const project = readSetting(PRODUCTION_SETTINGS, "VITE_FIREBASE_PROJECT_ID");
if (project === null)
  fail(`the project ID is not in %USERPROFILE%\\${PRODUCTION_SETTINGS}`);
if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project))
  fail("the project ID has an unexpected form");
const testProject = readSetting(TEST_SETTINGS, "VITE_FIREBASE_PROJECT_ID");
if (testProject !== null && testProject === project) {
  fail("the production settings file holds the project ID of the test project");
}
const projectNumber =
  /^1:(\d+):web:/.exec(
    readSetting(PRODUCTION_SETTINGS, "VITE_FIREBASE_APP_ID") ?? "",
  )?.[1] ?? null;

const redact = (text) => {
  let result = text.replaceAll(project, "<project>");
  if (testProject !== null)
    result = result.replaceAll(testProject, "<test-project>");
  if (projectNumber !== null)
    result = result.replaceAll(projectNumber, "<number>");
  return result.replace(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    "<account>",
  );
};
const print = (text) => process.stdout.write(redact(text));

// `core.longpaths` is needed in a work tree under a long path; without it git
// reports files with long names as changed.
const gitRaw = (...args) =>
  spawnSync("git", ["-c", "core.longpaths=true", ...args], { cwd: root });
const git = (...args) => {
  const result = gitRaw(...args);
  return {
    status: result.status ?? 1,
    stdout: (result.stdout ?? "").toString("utf8").trim(),
  };
};
const sha256 = (content) => createHash("sha256").update(content).digest("hex");
const lineCount = (content) =>
  content.toString("utf8").replace(/\n$/, "").split("\n").length;

const rulesPath = join(root, "firebase", "firestore.rules");
const indexesPath = join(root, "firebase", "firestore.indexes.json");
const denyAllPath = join(
  root,
  "artifacts",
  "sharing-m0-login-spike-20261210",
  "deny-all.rules",
);

let firebaseEntry = null;
let cliVersion = null;
try {
  const packagePath = require.resolve("firebase-tools/package.json");
  cliVersion = JSON.parse(readFileSync(packagePath, "utf8")).version;
  firebaseEntry = join(dirname(packagePath), "lib", "bin", "firebase.js");
} catch {
  // Reported by the check below.
}
const pinnedCliVersion =
  JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
    .devDependencies?.["firebase-tools"] ?? null;

// Local facts only. Returns the list of reasons not to deploy.
function check() {
  const head = git("rev-parse", "HEAD").stdout;
  const changed = git("status", "--porcelain", "--untracked-files=no").stdout;
  const sameAsV2Commit =
    gitRaw("diff", "--quiet", V2_RULES_COMMIT, "HEAD", "--", "firebase")
      .status === 0;
  // The index definitions and the CLI configuration did not change with v2.
  const indexesUnchanged =
    gitRaw(
      "diff",
      "--quiet",
      V1_RULES_COMMIT,
      "HEAD",
      "--",
      "firebase/firestore.indexes.json",
      "firebase/firebase.json",
    ).status === 0;
  const rules = readFileSync(rulesPath);
  const rulesText = rules.toString("utf8");
  const namesV2 =
    rulesText.split("\n")[2]?.includes("protocol `sharing-fs-v2`") ?? false;
  const hasHostState = rulesText.includes("match /hostState/");
  const blockers = [];
  if (changed !== "")
    blockers.push("the work tree has uncommitted changes to tracked files");
  if (!sameAsV2Commit)
    blockers.push(`firebase/ differs from ${V2_RULES_COMMIT}`);
  if (!indexesUnchanged)
    blockers.push(`index definitions differ from ${V1_RULES_COMMIT}`);
  if (!namesV2)
    blockers.push("line 3 of the rules does not name sharing-fs-v2");
  if (!hasHostState) blockers.push("the rules have no hostState match");
  if (firebaseEntry === null) blockers.push("firebase-tools is not installed");
  else if (cliVersion !== pinnedCliVersion) {
    blockers.push(
      `firebase-tools is ${cliVersion}, package.json pins ${pinnedCliVersion}`,
    );
  }
  print(
    [
      `environment: ${ENVIRONMENT}`,
      `settings file: %USERPROFILE%\\${PRODUCTION_SETTINGS}`,
      "project: <project> (read from the settings file; not printed)",
      `differs from the test project: ${testProject === null ? "the test settings file is missing" : "yes"}`,
      `commit: ${head}`,
      `tracked files without uncommitted changes: ${changed === "" ? "yes" : "NO"}`,
      `firebase/ equals ${V2_RULES_COMMIT}: ${sameAsV2Commit ? "yes" : "NO"}`,
      `index definitions equal ${V1_RULES_COMMIT}: ${indexesUnchanged ? "yes" : "NO"}`,
      `firestore.rules: ${lineCount(rules)} lines, names sharing-fs-v2: ${namesV2 ? "yes" : "NO"}, hostState: ${hasHostState ? "yes" : "NO"}`,
      `firestore.rules sha256: ${sha256(rules)}`,
      `firestore.indexes.json sha256: ${sha256(readFileSync(indexesPath))}`,
      `firebase-tools: ${cliVersion ?? "missing"} (pinned ${pinnedCliVersion})`,
      `blockers: ${blockers.length === 0 ? "none" : blockers.join("; ")}`,
      "",
    ].join("\n"),
  );
  return blockers;
}

function firebase(args) {
  // No input is offered, so the CLI cannot wait for an answer; a time limit
  // ends a call that does not return.
  const result = spawnSync(process.execPath, [firebaseEntry, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true" },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 300_000,
  });
  if (result.error) print(`the CLI did not finish: ${result.error.message}\n`);
  print(`${result.stdout ?? ""}${result.stderr ?? ""}`);
  return result.status ?? 1;
}

function requireConfirmation(argv) {
  const index = argv.indexOf("--confirm");
  if (index === -1 || argv[index + 1] !== ENVIRONMENT) {
    fail(
      `this command changes the ${ENVIRONMENT} project; add --confirm ${ENVIRONMENT}`,
    );
  }
}

// Deploys one rules file from a folder outside the repository. The index
// definitions in the project stay as they are.
function deployRulesOnly(name, content) {
  const directory = join(tmpdir(), `esp-sharing-production-${name}`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "firestore.rules"), content);
  writeFileSync(
    join(directory, "firebase.json"),
    `${JSON.stringify({ firestore: { rules: "firestore.rules" } }, null, 2)}\n`,
    "utf8",
  );
  return firebase([
    "deploy",
    "--only",
    "firestore:rules",
    "--project",
    project,
    "--config",
    join(directory, "firebase.json"),
    "--non-interactive",
  ]);
}

const [command, ...argv] = process.argv.slice(2);
const started = new Date();
print(`started: ${started.toISOString()}  command: ${command ?? "(none)"}\n`);
let status = 2;

if (command === "check") {
  status = check().length === 0 ? 0 : 1;
} else if (command === "whoami") {
  if (firebaseEntry === null) fail("firebase-tools is not installed");
  status = firebase(["login:list"]);
} else if (command === "deploy-rules") {
  // The same command as 13.4. The index definitions are the ones already in
  // the project.
  requireConfirmation(argv);
  const blockers = check();
  if (blockers.length > 0) fail(blockers.join("; "));
  status = firebase([
    "deploy",
    "--only",
    "firestore:rules,firestore:indexes",
    "--project",
    project,
    "--config",
    join(root, "firebase", "firebase.json"),
    "--non-interactive",
  ]);
} else if (command === "deploy-v1-rules") {
  // The way back of 14.3: the rules that were in production before the switch.
  requireConfirmation(argv);
  if (firebaseEntry === null) fail("firebase-tools is not installed");
  const shown = gitRaw("show", `${V1_RULES_COMMIT}:firebase/firestore.rules`);
  if ((shown.status ?? 1) !== 0)
    fail(`cannot read the rules of ${V1_RULES_COMMIT}`);
  const text = shown.stdout.toString("utf8");
  if (!(text.split("\n")[2]?.includes("protocol `sharing-fs-v1`") ?? false)) {
    fail("line 3 of those rules does not name sharing-fs-v1");
  }
  if (text.includes("match /hostState/"))
    fail("those rules have a hostState match");
  print(
    `environment: ${ENVIRONMENT}\nrules of ${V1_RULES_COMMIT}: ${lineCount(shown.stdout)} lines, sha256: ${sha256(shown.stdout)}\n`,
  );
  status = deployRulesOnly("v1-rules", shown.stdout);
} else if (command === "deploy-deny-all") {
  requireConfirmation(argv);
  if (firebaseEntry === null) fail("firebase-tools is not installed");
  if (!existsSync(denyAllPath)) fail("the deny-all rules file is missing");
  const content = readFileSync(denyAllPath);
  print(
    `environment: ${ENVIRONMENT}\ndeny-all rules sha256: ${sha256(content)}\n`,
  );
  status = deployRulesOnly("deny-all", content);
} else {
  process.stderr.write(
    "usage: production-v2-cli.mjs check | whoami | deploy-rules --confirm production | deploy-v1-rules --confirm production | deploy-deny-all --confirm production\n",
  );
}

const finished = new Date();
print(
  `finished: ${finished.toISOString()}  seconds: ${((finished - started) / 1000).toFixed(1)}  exit: ${status}\n`,
);
process.exitCode = status;

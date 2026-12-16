// Runs the Firebase CLI against the PRODUCTION project of the sharing feature.
//
//   node artifacts/sharing-production-prep-20261216/production-cli.mjs check
//   node artifacts/sharing-production-prep-20261216/production-cli.mjs whoami
//   node artifacts/sharing-production-prep-20261216/production-cli.mjs access
//   node artifacts/sharing-production-prep-20261216/production-cli.mjs read-indexes
//   node artifacts/sharing-production-prep-20261216/production-cli.mjs deploy-rules --confirm production
//   node artifacts/sharing-production-prep-20261216/production-cli.mjs deploy-deny-all --confirm production
//
// `check` reads local files only. `whoami` reads the CLI's own login list.
// `access` and `read-indexes` read from the project. The two deploy commands
// change the project and need `--confirm production`.
//
// What this script will not do:
// - It reads the project ID only from the production settings file outside
//   the repository. There is no option that points it at another file.
// - It stops when that project ID is the one in the test settings file.
// - It has no command that deletes documents.
// - It prints neither the project ID, the project number nor an account.
// - It deploys only from a work tree without uncommitted changes whose
//   `firebase/` directory equals the release candidate.
//
// The CLI must be logged in already (`firebase login`, done by the user).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ENVIRONMENT = "production";
const RELEASE_CANDIDATE = "19abf29";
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
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  for (const rawLine of text.split(/\r?\n/)) {
    const match = new RegExp(`^\\s*${name}\\s*=\\s*["']?([^"'\\s]+)["']?\\s*$`).exec(rawLine);
    if (match) return match[1];
  }
  return null;
}

const project = readSetting(PRODUCTION_SETTINGS, "VITE_FIREBASE_PROJECT_ID");
if (project === null) fail(`the project ID is not in %USERPROFILE%\\${PRODUCTION_SETTINGS}`);
if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) fail("the project ID has an unexpected form");
const testProject = readSetting(TEST_SETTINGS, "VITE_FIREBASE_PROJECT_ID");
if (testProject !== null && testProject === project) {
  fail("the production settings file holds the project ID of the test project");
}
const projectNumber =
  /^1:(\d+):web:/.exec(readSetting(PRODUCTION_SETTINGS, "VITE_FIREBASE_APP_ID") ?? "")?.[1] ?? null;

const redact = (text) => {
  let result = text.replaceAll(project, "<project>");
  if (testProject !== null) result = result.replaceAll(testProject, "<test-project>");
  if (projectNumber !== null) result = result.replaceAll(projectNumber, "<number>");
  return result.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<account>");
};
const print = (text) => process.stdout.write(redact(text));

const git = (...args) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return { status: result.status ?? 1, stdout: (result.stdout ?? "").trim() };
};
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

const rulesPath = join(root, "firebase", "firestore.rules");
const indexesPath = join(root, "firebase", "firestore.indexes.json");
const denyAllPath = join(root, "artifacts", "sharing-m0-login-spike-20261210", "deny-all.rules");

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
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")).devDependencies?.[
    "firebase-tools"
  ] ?? null;

// Local facts only. Returns the list of reasons not to deploy.
function check() {
  const head = git("rev-parse", "HEAD").stdout;
  const changed = git("status", "--porcelain", "--untracked-files=no").stdout;
  const sameAsCandidate =
    git("diff", "--quiet", RELEASE_CANDIDATE, "HEAD", "--", "firebase").status === 0;
  const blockers = [];
  if (changed !== "") blockers.push("the work tree has uncommitted changes to tracked files");
  if (!sameAsCandidate) blockers.push(`firebase/ differs from ${RELEASE_CANDIDATE}`);
  if (firebaseEntry === null) blockers.push("firebase-tools is not installed");
  else if (cliVersion !== pinnedCliVersion) {
    blockers.push(`firebase-tools is ${cliVersion}, package.json pins ${pinnedCliVersion}`);
  }
  print(
    [
      `environment: ${ENVIRONMENT}`,
      `settings file: %USERPROFILE%\\${PRODUCTION_SETTINGS}`,
      "project: <project> (read from the settings file; not printed)",
      `differs from the test project: ${testProject === null ? "the test settings file is missing" : "yes"}`,
      `commit: ${head}`,
      `tracked files without uncommitted changes: ${changed === "" ? "yes" : "NO"}`,
      `firebase/ equals ${RELEASE_CANDIDATE}: ${sameAsCandidate ? "yes" : "NO"}`,
      `firestore.rules sha256: ${sha256(rulesPath)}`,
      `firestore.indexes.json sha256: ${sha256(indexesPath)}`,
      `firebase-tools: ${cliVersion ?? "missing"} (pinned ${pinnedCliVersion})`,
      `blockers: ${blockers.length === 0 ? "none" : blockers.join("; ")}`,
      "",
    ].join("\n"),
  );
  return blockers;
}

function firebase(args, { capture = false } = {}) {
  // No input is offered, so the CLI cannot wait for an answer; a time limit
  // ends a call that does not return.
  const result = spawnSync(process.execPath, [firebaseEntry, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true" },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 300_000,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.error) print(`the CLI did not finish: ${result.error.message}\n`);
  if (!capture) print(output);
  return { status: result.status ?? 1, stdout: result.stdout ?? "", output };
}

function requireConfirmation(argv) {
  const index = argv.indexOf("--confirm");
  if (index === -1 || argv[index + 1] !== ENVIRONMENT) {
    fail(`this command changes the ${ENVIRONMENT} project; add --confirm ${ENVIRONMENT}`);
  }
}

// Order-independent form of the index definitions, for a comparison.
const normalize = (value) => {
  if (Array.isArray(value)) {
    return value.map(normalize).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalize(value[key])]),
    );
  }
  return value;
};

const [command, ...argv] = process.argv.slice(2);
const started = new Date();
print(`started: ${started.toISOString()}  command: ${command ?? "(none)"}\n`);
let status = 2;

if (command === "check") {
  status = check().length === 0 ? 0 : 1;
} else if (command === "whoami") {
  if (firebaseEntry === null) fail("firebase-tools is not installed");
  status = firebase(["login:list"]).status;
} else if (command === "access") {
  if (firebaseEntry === null) fail("firebase-tools is not installed");
  status = firebase(["firestore:databases:list", "--project", project, "--non-interactive"]).status;
  if (status === 0) {
    status = firebase([
      "firestore:databases:get",
      "(default)",
      "--project",
      project,
      "--non-interactive",
    ]).status;
  }
} else if (command === "read-indexes") {
  if (firebaseEntry === null) fail("firebase-tools is not installed");
  const result = firebase(["firestore:indexes", "--project", project, "--non-interactive"], {
    capture: true,
  });
  status = result.status;
  if (status === 0) {
    let deployed = null;
    try {
      deployed = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
    } catch {
      print(result.output);
      fail("the index definitions read from the project are not JSON");
    }
    const local = JSON.parse(readFileSync(indexesPath, "utf8"));
    // The project returns `ttl: false` on a field override that does not set
    // it. Both sides get that default before the comparison.
    for (const definitions of [deployed, local]) {
      definitions.fieldOverrides = (definitions.fieldOverrides ?? []).map((entry) => ({
        ...entry,
        ttl: entry.ttl ?? false,
      }));
      definitions.indexes ??= [];
    }
    const same = JSON.stringify(normalize(deployed)) === JSON.stringify(normalize(local));
    print(`index definitions in the project equal firebase/firestore.indexes.json: ${same}\n`);
    if (!same) {
      print(`in the project:\n${JSON.stringify(normalize(deployed), null, 2)}\n`);
      print(`in the repository:\n${JSON.stringify(normalize(local), null, 2)}\n`);
      status = 1;
    }
  } else {
    print(result.output);
  }
} else if (command === "deploy-rules") {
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
  ]).status;
} else if (command === "deploy-deny-all") {
  // The way back: rules that refuse everything. Index definitions stay.
  requireConfirmation(argv);
  if (firebaseEntry === null) fail("firebase-tools is not installed");
  if (!existsSync(denyAllPath)) fail("the deny-all rules file is missing");
  const directory = join(tmpdir(), "esp-sharing-production-deny-all");
  mkdirSync(directory, { recursive: true });
  copyFileSync(denyAllPath, join(directory, "firestore.rules"));
  writeFileSync(
    join(directory, "firebase.json"),
    `${JSON.stringify({ firestore: { rules: "firestore.rules" } }, null, 2)}\n`,
    "utf8",
  );
  print(`environment: ${ENVIRONMENT}\ndeny-all rules sha256: ${sha256(denyAllPath)}\n`);
  status = firebase([
    "deploy",
    "--only",
    "firestore:rules",
    "--project",
    project,
    "--config",
    join(directory, "firebase.json"),
    "--non-interactive",
  ]).status;
} else {
  process.stderr.write(
    "usage: production-cli.mjs check | whoami | access | read-indexes | deploy-rules --confirm production | deploy-deny-all --confirm production\n",
  );
}

const finished = new Date();
print(
  `finished: ${finished.toISOString()}  seconds: ${((finished - started) / 1000).toFixed(1)}  exit: ${status}\n`,
);
process.exit(status);

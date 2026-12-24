// Runs the Firebase CLI against the PRODUCTION project of the sharing feature
// for the switch from `sharing-fs-v3` to `sharing-fs-v4` (operations document,
// chapter 16; steps of 16.7).
//
//   node artifacts/sharing-v4-switch-production-20261224/production-v4-cli.mjs check
//   node artifacts/sharing-v4-switch-production-20261224/production-v4-cli.mjs whoami
//   node artifacts/sharing-v4-switch-production-20261224/production-v4-cli.mjs deploy-rules --confirm production
//   node artifacts/sharing-v4-switch-production-20261224/production-v4-cli.mjs deploy-v3-rules --confirm production
//   node artifacts/sharing-v4-switch-production-20261224/production-v4-cli.mjs deploy-deny-all --confirm production
//
// `check` reads local files only. `whoami` reads the CLI's own login list.
// The three deploy commands change the project and need `--confirm production`.
// `deploy-v3-rules` is the way back of 16.8 (the rules that are in production
// before the switch). `deploy-deny-all` refuses everything.
//
// It follows the script of 2026-12-20
// (artifacts/sharing-v3-switch-production-20261220/production-v3-cli.mjs),
// which stops when `firebase/` is not the `sharing-fs-v3` contract. That
// script is left as it is, because the record of the switch to v3 points at
// it. The same limits apply:
// - The project ID is read only from the production settings file outside the
//   repository. No option points the script at another file.
// - It stops when that project ID is the one in the test settings file.
// - It has no command that deletes documents.
// - It prints neither the project ID, the project number nor an account.
// - It deploys only from a work tree without uncommitted changes whose rules,
//   index definitions and CLI configuration equal the commit named below.
//
// Every deploy command places the rules only, from a folder outside the
// repository. The index definitions did not change with `sharing-fs-v4`; the
// ones in the project stay as they are.
//
// The CLI must be logged in already (`firebase login`, done by the user).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ENVIRONMENT = "production";
// The last commit that changed the rules of `sharing-fs-v4`: the one that
// lets whoever holds an item change its content (2026-12-24; operations
// document 16.12). Until then it was `c340115` (a pause mark tells who took
// it off, 2026-12-23).
const V4_RULES_COMMIT = "b91a3cb";
// The commit whose rules are in production before the switch (placed on
// 2026-12-21; operations document 15.8), and the start of their SHA-256 as
// recorded then. The rules of main at `1259967` equal the ones of this commit.
const V3_RULES_COMMIT = "2478fdd";
const V3_RULES_SHA256_START = "a621be98";
// The commit of the index definitions that are in production.
const INDEXES_COMMIT = "19abf29";
const PRODUCTION_SETTINGS = "esp-sharing-production-firebase.env";
const TEST_SETTINGS = "esp-sharing-test-firebase.env";
// The three files a deploy from `firebase/` reads.
const DEPLOYED_FILES = [
  "firebase/firestore.rules",
  "firebase/firestore.indexes.json",
  "firebase/firebase.json",
];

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
const names = (text, version) =>
  text.split("\n")[2]?.includes(`protocol \`${version}\``) ?? false;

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

// The rules that are in production before the switch, read from their commit.
// Returns the content, or the reason it must not be deployed.
function v3Rules() {
  const shown = gitRaw("show", `${V3_RULES_COMMIT}:firebase/firestore.rules`);
  if ((shown.status ?? 1) !== 0)
    return { reason: `cannot read the rules of ${V3_RULES_COMMIT}` };
  const text = shown.stdout.toString("utf8");
  if (!names(text, "sharing-fs-v3"))
    return { reason: "line 3 of those rules does not name sharing-fs-v3" };
  if (!text.includes("match /hostState/"))
    return { reason: "those rules have no hostState match" };
  if (!text.includes("match /handoffs/"))
    return { reason: "those rules have no handoffs match" };
  if (text.includes("match /pauses/"))
    return { reason: "those rules have a pauses match" };
  if (!sha256(shown.stdout).startsWith(V3_RULES_SHA256_START)) {
    return {
      reason: `those rules are not the ones recorded on 2026-12-21 (sha256 ${V3_RULES_SHA256_START}…)`,
    };
  }
  return { content: shown.stdout };
}

// Local facts only. Returns the list of reasons not to deploy.
function check() {
  const head = git("rev-parse", "HEAD").stdout;
  const changed = git("status", "--porcelain", "--untracked-files=no").stdout;
  const sameAsV4Commit =
    gitRaw("diff", "--quiet", V4_RULES_COMMIT, "HEAD", "--", ...DEPLOYED_FILES)
      .status === 0;
  // The index definitions and the CLI configuration did not change with v4.
  const indexesUnchanged =
    gitRaw(
      "diff",
      "--quiet",
      INDEXES_COMMIT,
      "HEAD",
      "--",
      "firebase/firestore.indexes.json",
      "firebase/firebase.json",
    ).status === 0;
  // Information, not a blocker: whether the commit is already in main. The
  // client that is delivered in step 6 of 16.7 is a commit of main.
  const onMain =
    gitRaw("merge-base", "--is-ancestor", "HEAD", "origin/main").status === 0;
  const rules = readFileSync(rulesPath);
  const rulesText = rules.toString("utf8");
  const namesV4 = names(rulesText, "sharing-fs-v4");
  const hasHostState = rulesText.includes("match /hostState/");
  const hasHandoffs = rulesText.includes("match /handoffs/");
  const hasPauses = rulesText.includes("match /pauses/");
  const hasAdds =
    rulesText.includes("addedItemIds") && rulesText.includes("createdByUid");
  const hasTakeovers =
    rulesText.includes("takeover") && rulesText.includes("holderKept");
  // The rules of `c340115` have neither word: they would be the v4 rules
  // without the edits of held items.
  const hasHolderEdits =
    rulesText.includes("heldFromUid") &&
    rulesText.includes("holderContentUpdate");
  const back = v3Rules();
  const blockers = [];
  if (changed !== "")
    blockers.push("the work tree has uncommitted changes to tracked files");
  if (!sameAsV4Commit)
    blockers.push(
      `rules, indexes or firebase.json differ from ${V4_RULES_COMMIT}`,
    );
  if (!indexesUnchanged)
    blockers.push(`index definitions differ from ${INDEXES_COMMIT}`);
  if (!namesV4)
    blockers.push("line 3 of the rules does not name sharing-fs-v4");
  if (!hasHostState) blockers.push("the rules have no hostState match");
  if (!hasHandoffs) blockers.push("the rules have no handoffs match");
  if (!hasPauses) blockers.push("the rules have no pauses match");
  if (!hasAdds)
    blockers.push("the rules do not name addedItemIds and createdByUid");
  if (!hasTakeovers)
    blockers.push("the rules do not name takeover and holderKept");
  if (!hasHolderEdits)
    blockers.push("the rules do not name heldFromUid and holderContentUpdate");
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
      `commit is in origin/main (as last fetched): ${onMain ? "yes" : "no"}`,
      `tracked files without uncommitted changes: ${changed === "" ? "yes" : "NO"}`,
      `rules, indexes and firebase.json equal ${V4_RULES_COMMIT}: ${sameAsV4Commit ? "yes" : "NO"}`,
      `index definitions equal ${INDEXES_COMMIT}: ${indexesUnchanged ? "yes" : "NO"}`,
      `firestore.rules: ${lineCount(rules)} lines, names sharing-fs-v4: ${namesV4 ? "yes" : "NO"}, hostState: ${hasHostState ? "yes" : "NO"}, handoffs: ${hasHandoffs ? "yes" : "NO"}, pauses: ${hasPauses ? "yes" : "NO"}, addedItemIds and createdByUid: ${hasAdds ? "yes" : "NO"}, takeover and holderKept: ${hasTakeovers ? "yes" : "NO"}, heldFromUid and holderContentUpdate: ${hasHolderEdits ? "yes" : "NO"}`,
      `firestore.rules sha256: ${sha256(rules)}`,
      `firestore.indexes.json sha256: ${sha256(readFileSync(indexesPath))}`,
      `way back (rules of ${V3_RULES_COMMIT}): ${back.content === undefined ? `NOT USABLE: ${back.reason}` : `${lineCount(back.content)} lines, sha256: ${sha256(back.content)}`}`,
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
  // Step 4 of 16.7: the rules of `sharing-fs-v4`, from this work tree.
  requireConfirmation(argv);
  const blockers = check();
  if (blockers.length > 0) fail(blockers.join("; "));
  status = deployRulesOnly("v4-rules", readFileSync(rulesPath));
} else if (command === "deploy-v3-rules") {
  // The way back of 16.8: the rules that were in production before the switch.
  requireConfirmation(argv);
  if (firebaseEntry === null) fail("firebase-tools is not installed");
  const back = v3Rules();
  if (back.content === undefined) fail(back.reason);
  print(
    `environment: ${ENVIRONMENT}\nrules of ${V3_RULES_COMMIT}: ${lineCount(back.content)} lines, sha256: ${sha256(back.content)}\n`,
  );
  status = deployRulesOnly("v3-rules", back.content);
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
    "usage: production-v4-cli.mjs check | whoami | deploy-rules --confirm production | deploy-v3-rules --confirm production | deploy-deny-all --confirm production\n",
  );
}

const finished = new Date();
print(
  `finished: ${finished.toISOString()}  seconds: ${((finished - started) / 1000).toFixed(1)}  exit: ${status}\n`,
);
process.exitCode = status;

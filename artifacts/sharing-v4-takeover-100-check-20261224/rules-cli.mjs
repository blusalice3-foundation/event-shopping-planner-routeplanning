// Deploys the rules of `sharing-fs-v4` to the TEST project, for the check of
// a takeover of 100 items (operations document 16.10, step T-2; SHR-DEC-250).
//
//   node artifacts/sharing-v4-takeover-100-check-20261224/rules-cli.mjs check
//   node artifacts/sharing-v4-takeover-100-check-20261224/rules-cli.mjs deploy-v4
//
// It follows the script of the rehearsal of 2026-12-20
// (artifacts/sharing-v3-switch-rehearsal-20261220/rules-cli.mjs). deploy-v4
// takes firebase/firestore.rules of this working tree, copies it to a
// temporary folder and deploys it from there: only the rules, not the indexes
// (the index definitions did not change with v4; `check` says so). The
// repository is not changed. `check` reads local files only and connects to
// nothing. Going back to "everything refused" (step T-7) is the existing
// command:
//   node artifacts/sharing-m2-real-check-20261211/project-cli.mjs deploy-deny-all
//
// The project comes from %USERPROFILE%\esp-sharing-test-firebase.env and is
// replaced by `<project>` in everything this script prints. The script stops
// when that project is the one of the production settings file. The CLI must
// be logged in already (`firebase login`, done by the user).
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// The last commit that changed the rules of `sharing-fs-v4` (whoever holds
// an item changes its content, 2026-12-24; it was `c340115` until then), and
// the commit of the index definitions that are in both projects.
const V4_RULES_COMMIT = "b91a3cb";
const INDEXES_COMMIT = "19abf29";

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
const productionConfigPath = join(
  homedir(),
  "esp-sharing-production-firebase.env",
);

function projectIdOf(path) {
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  for (const rawLine of text.split(/\r?\n/)) {
    const match =
      /^\s*VITE_FIREBASE_PROJECT_ID\s*=\s*["']?([a-z0-9-]+)["']?\s*$/.exec(
        rawLine,
      );
    if (match) return match[1];
  }
  throw new Error("VITE_FIREBASE_PROJECT_ID is not in the settings file");
}

if (!existsSync(configPath))
  throw new Error("the settings file of the test project is missing");
const project = projectIdOf(configPath);
// Never the production project, whatever the settings file was pointed at.
if (
  existsSync(productionConfigPath) &&
  projectIdOf(productionConfigPath) === project
)
  throw new Error(
    "the project of the test settings file is the production project",
  );
const redact = (text) =>
  text
    .replaceAll(project, "<project>")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<account>");

const git = (...args) =>
  execFileSync("git", ["-c", "core.longpaths=true", ...args], {
    cwd: root,
    encoding: "utf8",
  });
const same = (commit, ...paths) =>
  spawnSync(
    "git",
    [
      "-c",
      "core.longpaths=true",
      "diff",
      "--quiet",
      commit,
      "HEAD",
      "--",
      ...paths,
    ],
    { cwd: root },
  ).status === 0;
const rulesBytes = () => readFileSync(join(root, "firebase/firestore.rules"));

/** What is wrong with the rules of this working tree; empty when nothing is. */
function problems() {
  const rules = rulesBytes().toString("utf8");
  const found = [];
  if (!(rules.split("\n")[2]?.includes("protocol `sharing-fs-v4`") ?? false))
    found.push("line 3 does not name sharing-fs-v4");
  for (const name of ["hostState", "handoffs", "pauses"])
    if (!rules.includes(`match /${name}/`)) found.push(`no match for ${name}`);
  for (const word of [
    "addedItemIds",
    "createdByUid",
    "takeover",
    "holderKept",
    "heldFromUid",
    "holderContentUpdate",
  ])
    if (!rules.includes(word)) found.push(`the rules do not name ${word}`);
  if (git("status", "--porcelain", "--", "firebase").trim() !== "")
    found.push("there are uncommitted changes under firebase/");
  if (
    !same(
      V4_RULES_COMMIT,
      "firebase/firestore.rules",
      "firebase/firestore.indexes.json",
      "firebase/firebase.json",
    )
  )
    found.push(
      `rules, indexes or firebase.json differ from ${V4_RULES_COMMIT}`,
    );
  if (
    !same(
      INDEXES_COMMIT,
      "firebase/firestore.indexes.json",
      "firebase/firebase.json",
    )
  )
    found.push(`index definitions differ from ${INDEXES_COMMIT}`);
  if (!existsSync(firebaseEntry)) found.push("firebase-tools is not installed");
  return found;
}

const describe = () => {
  const bytes = rulesBytes();
  const lines = bytes.toString("utf8").replace(/\n$/, "").split("\n").length;
  return `v4 rules: ${lines} lines, sha256 ${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}`;
};

const [command] = process.argv.slice(2);
let status = 2;
if (command === "check") {
  const found = problems();
  process.stdout.write(
    `${describe()}${found.length ? ` — NOT USABLE: ${found.join("; ")}` : ""}\n`,
  );
  process.stdout.write(
    `working tree: ${git("rev-parse", "--short", "HEAD").trim()}, origin/main: ${git("rev-parse", "--short", "origin/main").trim()}\n`,
  );
  process.stdout.write("project: <project> (not the production project)\n");
  status = found.length ? 1 : 0;
} else if (command === "deploy-v4") {
  const found = problems();
  if (found.length)
    throw new Error(`the rules are not deployed: ${found.join("; ")}`);
  const directory = join(tmpdir(), "esp-sharing-v4-takeover-100-check");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "firestore.rules"), rulesBytes());
  writeFileSync(
    join(directory, "firebase.json"),
    `${JSON.stringify({ firestore: { rules: "firestore.rules" } }, null, 2)}\n`,
    "utf8",
  );
  process.stdout.write(`${describe()}\n`);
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
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 300_000,
    },
  );
  process.stdout.write(redact(`${result.stdout ?? ""}${result.stderr ?? ""}`));
  status = result.status ?? 1;
} else {
  process.stderr.write("usage: rules-cli.mjs check | deploy-v4\n");
}
process.exit(status);

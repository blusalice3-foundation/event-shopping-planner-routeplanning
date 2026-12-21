// Deploys the rules of one side of the switch to the test project, for the
// rehearsal of the switch from sharing-fs-v2 to sharing-fs-v3 (operations
// plan, chapter 15).
//
//   node artifacts/sharing-v3-switch-rehearsal-20261220/rules-cli.mjs check
//   node artifacts/sharing-v3-switch-rehearsal-20261220/rules-cli.mjs deploy-v2
//   node artifacts/sharing-v3-switch-rehearsal-20261220/rules-cli.mjs deploy-v3
//
// deploy-v2 takes firebase/firestore.rules of origin/main (sharing-fs-v2),
// deploy-v3 the file of this working tree (sharing-fs-v3). Either is copied to
// a temporary folder and deployed from there: only the rules, not the indexes
// (the index definitions are the same on both sides; `check` says so). The
// repository is not changed. `check` reads local files only and connects to
// nothing. Going back to "everything refused" is the existing command:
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
const fromMain = (path) => git("show", `origin/main:${path}`);
const fromTree = (path) => readFileSync(join(root, path), "utf8");

function rulesOf(side) {
  return side === "v3"
    ? fromTree("firebase/firestore.rules")
    : fromMain("firebase/firestore.rules");
}

/** What is wrong with the rules found for a side; empty when nothing is. */
function problemsOf(side, rules) {
  const problems = [];
  const named =
    rules.split("\n")[2]?.includes(`protocol \`sharing-fs-${side}\``) ?? false;
  if (!named) problems.push(`line 3 does not name sharing-fs-${side}`);
  // Both sides have the host's own document; only v3 has the handoffs.
  if (!rules.includes("match /hostState/"))
    problems.push("no match for hostState");
  if ((side === "v3") !== rules.includes("match /handoffs/"))
    problems.push(
      side === "v3" ? "no match for handoffs" : "has a match for handoffs",
    );
  return problems;
}

const describe = (side, rules) =>
  `${side} rules: ${rules.split("\n").length} lines, sha256 ${createHash("sha256").update(rules).digest("hex").slice(0, 12)}`;

const [command] = process.argv.slice(2);
let status = 2;
if (command === "check") {
  status = 0;
  for (const side of ["v2", "v3"]) {
    const rules = rulesOf(side);
    const problems = problemsOf(side, rules);
    process.stdout.write(
      `${describe(side, rules)}${problems.length ? ` — NOT USABLE: ${problems.join("; ")}` : ""}\n`,
    );
    if (problems.length) status = 1;
  }
  const sameIndexes =
    fromMain("firebase/firestore.indexes.json") ===
    fromTree("firebase/firestore.indexes.json");
  process.stdout.write(
    `index definitions the same on both sides: ${sameIndexes ? "yes" : "NO"}\n`,
  );
  if (!sameIndexes) status = 1;
  const dirty = git("status", "--porcelain", "--", "firebase").trim();
  process.stdout.write(
    `uncommitted changes under firebase/: ${dirty ? "YES" : "none"}\n`,
  );
  if (dirty) status = 1;
  process.stdout.write(
    `origin/main: ${git("rev-parse", "--short", "origin/main").trim()}, working tree: ${git("rev-parse", "--short", "HEAD").trim()}\n`,
  );
  process.stdout.write("project: <project> (not the production project)\n");
} else if (command === "deploy-v2" || command === "deploy-v3") {
  const side = command === "deploy-v2" ? "v2" : "v3";
  const rules = rulesOf(side);
  // The two sides must be what they are called.
  const problems = problemsOf(side, rules);
  if (problems.length)
    throw new Error(
      `the rules found are not the ${side} rules: ${problems.join("; ")}`,
    );
  if (
    side === "v3" &&
    git("status", "--porcelain", "--", "firebase").trim() !== ""
  )
    throw new Error("there are uncommitted changes under firebase/");
  const directory = join(tmpdir(), `esp-sharing-v3-rehearsal-${side}`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "firestore.rules"), rules, "utf8");
  writeFileSync(
    join(directory, "firebase.json"),
    `${JSON.stringify({ firestore: { rules: "firestore.rules" } }, null, 2)}\n`,
    "utf8",
  );
  process.stdout.write(`${describe(side, rules)}\n`);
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
  process.stderr.write("usage: rules-cli.mjs check | deploy-v2 | deploy-v3\n");
}
process.exit(status);

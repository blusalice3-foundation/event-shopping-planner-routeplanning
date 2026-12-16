#!/usr/bin/env node

// Starts the Firestore emulator with the rules in `firebase/`, runs one
// command against it, and stops it. Nothing here reaches a real project: the
// project ID starts with `demo-`, which the Firebase CLI never resolves to a
// real one, and no login is used.
//
//   node scripts/sharing/run-firestore-emulator.mjs -- node --test firebase/tests/a.test.mjs
//
// The emulator needs a JDK of the version below or newer. The JDK is taken
// from ESP_SHARING_JAVA_HOME, then JAVA_HOME, then `java` on PATH.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const EMULATOR_PROJECT_ID = "demo-esp-sharing";
const REQUIRED_JAVA_MAJOR = 21;

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const firebaseEntry = path.join(
  root,
  "node_modules",
  "firebase-tools",
  "lib",
  "bin",
  "firebase.js",
);
const firebaseConfig = path.join(root, "firebase", "firebase.json");

const javaExecutable = process.platform === "win32" ? "java.exe" : "java";

/** The major version in the output of `java -version`, or null. */
const parseJavaMajor = (versionOutput) => {
  const match = /version "(\d+)(?:\.(\d+))?/.exec(versionOutput);
  if (match === null) return null;
  const first = Number(match[1]);
  // Java 8 and older report themselves as 1.8, 1.7, ...
  return first === 1 && match[2] !== undefined ? Number(match[2]) : first;
};

const javaMajorOf = (executable) => {
  const result = spawnSync(executable, ["-version"], { encoding: "utf8" });
  if (result.error !== undefined || result.status !== 0) return null;
  return parseJavaMajor(`${result.stderr}\n${result.stdout}`);
};

const findJava = () => {
  const candidates = [];
  for (const name of ["ESP_SHARING_JAVA_HOME", "JAVA_HOME"]) {
    const home = process.env[name];
    if (typeof home !== "string" || home.length === 0) continue;
    const executable = path.join(home, "bin", javaExecutable);
    if (existsSync(executable))
      candidates.push({ source: name, home, executable });
  }
  candidates.push({ source: "PATH", home: null, executable: "java" });
  const seen = [];
  for (const candidate of candidates) {
    const major = javaMajorOf(candidate.executable);
    seen.push(
      `${candidate.source}: ${major === null ? "not usable" : `Java ${major}`}`,
    );
    if (major !== null && major >= REQUIRED_JAVA_MAJOR)
      return { ...candidate, major };
  }
  return { seen };
};

const separator = process.argv.indexOf("--");
const command = separator < 0 ? [] : process.argv.slice(separator + 1);
// `--with-auth` before the separator also starts the Authentication emulator
// (the browser tests of sharing log in against it).
const options = process.argv.slice(2, separator < 0 ? undefined : separator);
const withAuth = options.includes("--with-auth");
if (
  command.length === 0 ||
  options.some((option) => option !== "--with-auth")
) {
  process.stderr.write(
    "usage: node scripts/sharing/run-firestore-emulator.mjs [--with-auth] -- <command> [arguments]\n",
  );
  process.exit(2);
}
if (!existsSync(firebaseEntry)) {
  process.stderr.write(
    "firebase-tools is not installed. Run `npm ci` first.\n",
  );
  process.exit(2);
}

const java = findJava();
if (java.executable === undefined) {
  process.stderr.write(
    `The Firestore emulator needs JDK ${REQUIRED_JAVA_MAJOR} or newer.\n` +
      `Found: ${java.seen.join("; ")}.\n` +
      "Set ESP_SHARING_JAVA_HOME (or JAVA_HOME) to such a JDK.\n",
  );
  process.exit(2);
}

const environment = { ...process.env };
if (java.home !== null) {
  // The Firebase CLI starts `java` from PATH.
  const pathKey =
    Object.keys(environment).find((key) => key.toUpperCase() === "PATH") ??
    "PATH";
  environment[pathKey] =
    path.join(java.home, "bin") + path.delimiter + (environment[pathKey] ?? "");
  environment.JAVA_HOME = java.home;
}
// The CLI must not ask questions, look for updates, or report usage.
environment.CI = "true";
environment.FIREBASE_CLI_DISABLE_UPDATE_CHECK = "true";
environment.NO_UPDATE_NOTIFIER = "1";

const quote = (argument) =>
  /^[A-Za-z0-9_./:=@\\-]+$/.test(argument)
    ? argument
    : `"${argument.replaceAll('"', '\\"')}"`;

const cliArguments = [
  "emulators:exec",
  "--only",
  withAuth ? "firestore,auth" : "firestore",
  "--project",
  EMULATOR_PROJECT_ID,
  "--config",
  firebaseConfig,
  command.map(quote).join(" "),
];
const result = spawnSync(process.execPath, [firebaseEntry, ...cliArguments], {
  cwd: root,
  env: environment,
  stdio: "inherit",
});
if (result.error !== undefined) throw result.error;
process.exit(result.status ?? 1);

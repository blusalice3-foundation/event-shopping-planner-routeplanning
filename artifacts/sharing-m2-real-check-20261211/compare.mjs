// Compares the outcome of every case on the emulator with the outcome on the
// test project.
//
//   node artifacts/sharing-m2-real-check-20261211/compare.mjs <results-real.json>

import { readFileSync } from "node:fs";
import process from "node:process";

const realPath = process.argv[2];
if (realPath === undefined) {
  process.stderr.write("usage: node compare.mjs <results-real.json>\n");
  process.exit(2);
}
const emulator = JSON.parse(
  readFileSync(new URL("./results-emulator.json", import.meta.url), "utf8"),
);
const real = JSON.parse(readFileSync(realPath, "utf8"));

// The page keeps every run; the last finished run of each phase counts.
const lastRuns = new Map();
for (const run of real.runs ?? []) lastRuns.set(run.phase, run);

let compared = 0;
let different = 0;
let missing = 0;
for (const phase of emulator.phases) {
  const run = lastRuns.get(phase.phase);
  process.stdout.write(`${phase.phase}${run === undefined ? "  (not run on the test project)" : ""}\n`);
  if (run === undefined) {
    missing += phase.results.length;
    continue;
  }
  const byName = new Map(run.results.map((result) => [result.name, result]));
  for (const expected of phase.results) {
    const actual = byName.get(expected.name);
    if (actual === undefined) {
      missing += 1;
      process.stdout.write(`  --   (no result)  ${expected.name}\n`);
      continue;
    }
    compared += 1;
    const same =
      actual.outcome === expected.outcome && String(actual.detail) === String(expected.detail);
    if (!same) different += 1;
    process.stdout.write(
      `  ${same ? "ok " : "NG "} emulator ${expected.outcome}${expected.detail === undefined ? "" : ` (${expected.detail})`}, ` +
        `test project ${actual.outcome}${actual.code ? ` [${actual.code}]` : ""}${actual.detail === undefined ? "" : ` (${actual.detail})`} ` +
        `${actual.milliseconds} ms  ${expected.name}\n`,
    );
  }
  for (const actual of run.results)
    if (!phase.results.some((expected) => expected.name === actual.name))
      process.stdout.write(`  ++   only on the test project: ${actual.outcome}  ${actual.name}\n`);
}
process.stdout.write(`compared ${compared}, different ${different}, without a result ${missing}\n`);
process.exit(different === 0 && missing === 0 ? 0 : 1);

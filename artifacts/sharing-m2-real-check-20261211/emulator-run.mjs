// Runs the cases of cases.mjs against the Firestore emulator with the
// repository's rules, and writes what happened next to this file.
//
//   node scripts/sharing/run-firestore-emulator.mjs -- node artifacts/sharing-m2-real-check-20261211/emulator-run.mjs

import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, setDoc, setLogLevel, Timestamp } from "firebase/firestore";
import {
  gateClosedPhase,
  hostFirstPhase,
  hostSecondPhase,
  memberPhase,
  PROTOCOL,
} from "./cases.mjs";

setLogLevel("silent");

const env = await initializeTestEnvironment({
  projectId: process.env.GCLOUD_PROJECT ?? "demo-esp-sharing",
  firestore: {
    rules: readFileSync(new URL("../../firebase/firestore.rules", import.meta.url), "utf8"),
  },
});
const initial = JSON.parse(
  readFileSync(new URL("../../firebase/sharing-runtime.initial.json", import.meta.url), "utf8"),
);
const setRuntime = (fields) =>
  env.withSecurityRulesDisabled((context) =>
    setDoc(doc(context.firestore(), "sharingConfig/runtime"), {
      ...fields,
      updatedAt: Timestamp.now(),
    }),
  );

const phases = [];
const run = async (phase, work, uid) => {
  const results = [];
  await work({
    db: env.authenticatedContext(uid).firestore(),
    uid,
    roomId: "m2check-emulator",
    inviteId: "invite-emulator-0123456789abcdef",
    report: (result) => results.push(result),
  });
  phases.push({ phase, results });
};

try {
  await env.clearFirestore();
  await setRuntime(initial.fields);
  await run("A: gates closed", gateClosedPhase, "host-account");
  await setRuntime({
    protocolVersions: [PROTOCOL],
    createEnabled: true,
    joinEnabled: true,
    writesEnabled: true,
    reason: "M2 check",
  });
  await run("B: host, first half", hostFirstPhase, "host-account");
  await run("C: member", memberPhase, "member-account");
  await run("D: host, second half and clean-up", hostSecondPhase, "host-account");
} finally {
  await env.cleanup();
}

const all = phases.flatMap((phase) => phase.results);
const mismatches = all.filter((result) => !result.matches);
writeFileSync(
  new URL("./results-emulator.json", import.meta.url),
  `${JSON.stringify({ environment: "Firestore emulator", generatedAt: new Date().toISOString(), phases }, null, 2)}\n`,
  "utf8",
);
for (const phase of phases) {
  process.stdout.write(`${phase.phase}\n`);
  for (const result of phase.results)
    process.stdout.write(
      `  ${result.matches ? "ok " : "NG "} ${result.outcome}${result.code ? ` (${result.code})` : ""} ${result.milliseconds} ms  ${result.name}${result.detail === undefined ? "" : ` -> ${result.detail}`}\n`,
    );
}
process.stdout.write(`cases ${all.length}, not as expected ${mismatches.length}\n`);
process.exit(mismatches.length === 0 ? 0 : 1);

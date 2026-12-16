// Reduces the per-run reports of update-check.mjs to one file.
// Usage: node summarize.mjs <output dir of update-check.mjs> <result file>

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const [outDir, resultPath] = process.argv.slice(2);
const read = async (label) =>
  JSON.parse(await readFile(path.join(outDir, `${label}.json`), "utf8"));

const stores = (state) => state.databases.EventShoppingPlannerDB.stores;
const differing = (before, after) =>
  Object.keys({ ...stores(before), ...stores(after) })
    .filter((name) => stores(before)[name]?.sha256 !== stores(after)[name]?.sha256)
    .sort();
const brief = (state) => ({
  buildId: state.buildId,
  controlled: state.controller !== null,
  worker: state.worker,
  precache: state.precacheNames,
  otherCaches: state.otherCacheNames,
  recoveryDiagnosticCode: state.recoveryDiagnosticCode,
  databases: Object.fromEntries(
    Object.entries(state.databases).map(([name, { version, stores: all }]) => [
      name,
      {
        version,
        records: Object.fromEntries(
          Object.entries(all).map(([store, { records }]) => [store, records]),
        ),
      },
    ]),
  ),
  cspViolations: state.cspViolations.length,
});
const problems = (report) => ({
  error: report.error ?? null,
  consoleErrors: report.consoleErrors.length,
  pageErrors: report.pageErrors.length,
  failedRequests: report.failedRequests.length,
  cspReports: report.cspReports.length,
  apiRequestsAnswered404: report.apiRequestsAnswered404 ?? null,
});

const a3 = await read("a3-restore");
const a4 = await read("a4-reopen-control");
const b1 = await read("b1-first-open-after-swap");
const b2 = await read("b2-reopen-after-close");
const b4 = await read("b4-edit");
const b5 = await read("b5-reopen-after-edit");
const c2 = await read("c2-restore");
const c3 = await read("c3-swap-save");
const c4 = await read("c4-reopen");

const result = {
  date: "2026-12-16",
  origin: a3.origin,
  buildA: `${a3.servedSourceSha} (sharing off)`,
  buildB: `${b1.servedSourceSha} (sharing off)`,
  variantId: { a: a3.servedVariantId, b: b1.servedVariantId },
  round1: {
    path: "close without using the update notice, then reopen",
    "A after the restore": brief(a3.afterReload),
    "A reopened: stores that differ from the restore": differing(
      a3.afterReload,
      a4.afterStart,
    ),
    "B served, first open (A still runs, B waits)": brief(b1.afterWait),
    "first open: stores that differ from A": differing(a4.afterStart, b1.afterWait),
    "B after closing and reopening": brief(b2.afterStart),
    "reopened: stores that differ from A": differing(a4.afterStart, b2.afterStart),
    "after one status change on B: stores that changed": differing(
      b4.afterStart,
      b4.afterActions,
    ),
    "reopened after the change: stores that differ from right after it":
      differing(b4.afterActions, b5.afterStart),
    problems: Object.fromEntries(
      [a3, a4, b1, b2, b4, b5].map((report) => [report.label, problems(report)]),
    ),
  },
  round2: {
    path: "new profile; save from the update notice, close, then reopen",
    "A after the restore": brief(c2.afterReload),
    "notice before and after saving": [c3.noticeBeforeSave, c3.noticeAfterSave],
    "B waits after saving": brief(c3.afterSave),
    "after saving: stores that differ from A": differing(c2.afterReload, c3.afterSave),
    "B after closing and reopening": brief(c4.afterStart),
    "reopened: stores that differ from A": differing(c2.afterReload, c4.afterStart),
    problems: Object.fromEntries(
      [c2, c3, c4].map((report) => [report.label, problems(report)]),
    ),
  },
};
await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
console.log(JSON.stringify(result, null, 2));

// Worker counts per performance group (2026-12-04). Only transfer has several
// spec files, so only transfer collects with two workers. One worker stays
// valid for transfer so that the records collected before this date still
// verify. This is kept apart from the acceptance contract, whose bytes are
// pinned by the policy-transition proofs.
export const performanceWorkersByGroup = Object.freeze({
  shopping: 1,
  range: 1,
  drag: 1,
  transfer: 2,
});
const allowedWorkersByGroup = Object.freeze({
  shopping: Object.freeze([1]),
  range: Object.freeze([1]),
  drag: Object.freeze([1]),
  transfer: Object.freeze([1, 2]),
});
// The general functional run uses four workers (2026-12-04). The environment
// variable ESP_FUNCTIONAL_WORKERS (1 to 99) replaces that number for one run.
export const functionalWorkersDefault = 4;
export function functionalWorkers(env = {}) {
  const requested = env.ESP_FUNCTIONAL_WORKERS;
  if (requested === undefined) return functionalWorkersDefault;
  if (!/^[1-9]\d?$/.test(requested))
    throw new Error("ESP_FUNCTIONAL_WORKERS must be an integer from 1 to 99");
  return Number(requested);
}
export function performanceWorkersForGroup(group) {
  if (!Object.hasOwn(performanceWorkersByGroup, group))
    throw new Error(`Unknown performance group: ${String(group)}`);
  return performanceWorkersByGroup[group];
}
export function allowedPerformanceWorkers(group) {
  if (!Object.hasOwn(allowedWorkersByGroup, group))
    throw new Error(`Unknown performance group: ${String(group)}`);
  return allowedWorkersByGroup[group];
}

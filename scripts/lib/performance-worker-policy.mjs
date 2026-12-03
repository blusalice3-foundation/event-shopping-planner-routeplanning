// Worker counts per performance group. Every group collects with one worker.
// Transfer used two workers for one manual run on 2026-12-04; that run failed
// one p95 budget and transfer went back to one worker the same day, so a
// two-worker record is not accepted as evidence. This is kept apart from the
// acceptance contract, whose bytes are pinned by the policy-transition proofs.
export const performanceWorkersByGroup = Object.freeze({
  shopping: 1,
  range: 1,
  drag: 1,
  transfer: 1,
});
const allowedWorkersByGroup = Object.freeze({
  shopping: Object.freeze([1]),
  range: Object.freeze([1]),
  drag: Object.freeze([1]),
  transfer: Object.freeze([1]),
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

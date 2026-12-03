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

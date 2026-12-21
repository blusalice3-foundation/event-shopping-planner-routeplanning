// Sampling profiles for the browser performance measurement.
// The acceptance contract (shopping-performance-evidence-contract.mjs) is pinned
// byte for byte by the policy-transition proofs, so the profile added on
// 2026-12-08 lives here. `pr` and `completion` are answered by the contract
// itself; only `short` is defined in this file.
// `short` takes five samples per operation and metric. Since the user's second
// decision of 2026-12-08 it is the standard completion measurement, so a short
// pass is completion evidence. A record taken while `completionEligible` was
// still false (commit 194d994) does not validate here and is not promoted.
// Short records are never mixed with or compared against ten-sample records.
// Budgets, fixtures and endpoints are the contract's own. The cases (which
// item counts and conditions are measured) are those of
// shopping-performance-case-inventory.mjs since 2026-12-21; the names
// re-exported from it below take the place of the contract's.
import * as contract from "./shopping-performance-evidence-contract.mjs";
import * as inventory from "./shopping-performance-case-inventory.mjs";
export * from "./shopping-performance-evidence-contract.mjs";
export {
  expectedPerformanceCases,
  expectedPerformanceConditions,
  performanceCaseInventoryDate,
  performanceItemCountByGroup,
  shoppingAcceptanceItemCounts,
  shoppingPerformanceTestTag,
} from "./shopping-performance-case-inventory.mjs";

export const shortPerformanceProfileId = "short";
const shortSamplingProfile = Object.freeze({
  id: shortPerformanceProfileId,
  sampleCount: 5,
  policyDate: "2026-12-08",
  completionEligible: true,
});
const isShort = (profile) => profile === shortPerformanceProfileId;

export function performanceSamplingProfile(profile = "completion") {
  return isShort(profile)
    ? shortSamplingProfile
    : contract.performanceSamplingProfile(profile);
}
// Same resolution rules as the contract, with `short` accepted as well.
export function resolvePerformanceProfile(profile, env = {}) {
  const entries = Object.entries(env).filter(
    ([name, value]) =>
      name.toUpperCase() === "ESP_PERFORMANCE_PROFILE" && value !== undefined,
  );
  const values = new Set(entries.map(([, value]) => value));
  if (values.size > 1)
    throw new Error(
      "Ambiguous case-insensitive ESP_PERFORMANCE_PROFILE values",
    );
  const environmentProfile = entries[0]?.[1];
  if (profile !== undefined) performanceSamplingProfile(profile);
  if (environmentProfile !== undefined)
    performanceSamplingProfile(environmentProfile);
  if (
    profile !== undefined &&
    environmentProfile !== undefined &&
    profile !== environmentProfile
  )
    throw new Error(
      "Explicit performance profile conflicts with ESP_PERFORMANCE_PROFILE",
    );
  return profile ?? environmentProfile ?? "completion";
}
export function performanceProfileEnvironment(env = {}, profile) {
  const selected = resolvePerformanceProfile(profile, env),
    child = { ...env };
  for (const name of Object.keys(child))
    if (name.toUpperCase() === "ESP_PERFORMANCE_PROFILE") delete child[name];
  child.ESP_PERFORMANCE_PROFILE = selected;
  return child;
}
export function performanceSamplingMetadata(profile = "completion") {
  return isShort(profile)
    ? {
        samplingPolicyId: contract.performanceSamplingPolicyId,
        samplingProfile: shortSamplingProfile,
      }
    : contract.performanceSamplingMetadata(profile);
}
export function validatePerformanceSamplingMetadata(
  value,
  profile = "completion",
) {
  if (!isShort(profile))
    return contract.validatePerformanceSamplingMetadata(value, profile);
  const expected = performanceSamplingMetadata(profile);
  if (
    value?.samplingPolicyId !== expected.samplingPolicyId ||
    !value?.samplingProfile ||
    JSON.stringify(Object.keys(value.samplingProfile).sort()) !==
      JSON.stringify(Object.keys(expected.samplingProfile).sort()) ||
    Object.entries(expected.samplingProfile).some(
      ([key, entry]) => value.samplingProfile[key] !== entry,
    )
  )
    throw new Error(
      `Invalid or mixed ${profile} performance sampling metadata`,
    );
}
// The short table is the completion table with only the repetition count and
// the sampling profile replaced.
const shortCriteriaTable = Object.freeze(
  Object.fromEntries(
    Object.entries(
      contract.performanceAcceptanceCriteriaByGroupForProfile("completion"),
    ).map(([group, criteria]) => [
      group,
      Object.freeze({
        ...criteria,
        acceptanceThresholds: Object.freeze({
          ...criteria.acceptanceThresholds,
          minimumCount: shortSamplingProfile.sampleCount,
        }),
        ...performanceSamplingMetadata(shortPerformanceProfileId),
      }),
    ]),
  ),
);
export function performanceAcceptanceCriteriaByGroupForProfile(
  profile = "completion",
) {
  return isShort(profile)
    ? shortCriteriaTable
    : contract.performanceAcceptanceCriteriaByGroupForProfile(profile);
}
export function performanceAcceptanceCriteriaForGroup(
  group,
  profile = "completion",
) {
  if (!isShort(profile))
    return contract.performanceAcceptanceCriteriaForGroup(group, profile);
  if (typeof group !== "string" || !Object.hasOwn(shortCriteriaTable, group))
    throw new Error(`Unknown performance criteria group: ${String(group)}`);
  return shortCriteriaTable[group];
}
export function shoppingCollectionMetadataForCount(
  count,
  profile = "completion",
) {
  if (!isShort(profile))
    return inventory.shoppingCollectionMetadataForCount(count, profile);
  const collection = inventory.shoppingCollectionMetadataForCount(count);
  return collection.diagnosticOnly
    ? Object.freeze({
        ...collection,
        referenceAcceptanceCriteria: shortCriteriaTable.shopping,
      })
    : collection;
}
export function validateAcceptanceCriteriaMetadata(value, group, options = {}) {
  if (!isShort(options.profile))
    return contract.validateAcceptanceCriteriaMetadata(value, group, options);
  const { required = true, profile } = options;
  const expected = performanceAcceptanceCriteriaForGroup(group, profile);
  if (
    !required &&
    value?.acceptanceScope === undefined &&
    value?.acceptanceCriteriaId === undefined
  )
    return;
  for (const field of [
    "acceptanceScope",
    "acceptanceCriteriaId",
    "acceptanceCriteriaDate",
  ])
    if (value?.[field] !== expected[field])
      throw new Error(`${group}: invalid ${field} metadata`);
  const thresholds = value?.acceptanceThresholds;
  if (
    !thresholds ||
    JSON.stringify(Object.keys(thresholds).sort()) !==
      JSON.stringify(Object.keys(expected.acceptanceThresholds).sort()) ||
    Object.entries(expected.acceptanceThresholds).some(
      ([key, number]) => thresholds[key] !== number,
    )
  )
    throw new Error(`${group}: invalid acceptanceThresholds metadata`);
  validatePerformanceSamplingMetadata(value, profile);
}
export function validateRunAcceptanceCriteriaMetadata(value, options = {}) {
  if (!isShort(options.profile))
    return contract.validateRunAcceptanceCriteriaMetadata(value, options);
  const { profile, required = false } = options;
  if (required) validatePerformanceSamplingMetadata(value, profile);
  if (value.acceptanceCriteriaByGroup === undefined) {
    if (required) throw new Error("Missing acceptanceCriteriaByGroup metadata");
    return;
  }
  const table = value.acceptanceCriteriaByGroup;
  if (
    !table ||
    JSON.stringify(Object.keys(table).sort()) !==
      JSON.stringify(Object.keys(shortCriteriaTable).sort())
  )
    throw new Error("Invalid acceptanceCriteriaByGroup metadata");
  for (const group of Object.keys(shortCriteriaTable))
    validateAcceptanceCriteriaMetadata(table[group], group, { profile });
}

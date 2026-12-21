// Which cases the browser performance measurement collects.
// The acceptance contract (shopping-performance-evidence-contract.mjs) is pinned
// byte for byte by the policy-transition proofs, and it still lists the 144
// cases of 150 and 500 items. The cases in force since the user's decision of
// 2026-12-21 therefore live here: shopping, range and drag measure 50 items,
// transfer measures 100 (AGENTS.md, 「性能4群のアイテム数を固定する」).
// Time budgets, criteria ids, operations, metric names, condition keys and
// endpoints stay the contract's own. A record of the earlier 144 cases does
// not match this inventory and is never read as a record of it.
import * as contract from "./shopping-performance-evidence-contract.mjs";

export const performanceCaseInventoryDate = "2026-12-21";
export const performanceItemCountByGroup = Object.freeze({
  shopping: 50,
  range: 50,
  drag: 50,
  transfer: 100,
});
export const shoppingAcceptanceItemCounts = Object.freeze([
  performanceItemCountByGroup.shopping,
]);

const transferDirections = ["candidate-to-execute", "execute-to-candidate"];

export function expectedPerformanceConditions(group) {
  const rows = [];
  const count = performanceItemCountByGroup[group];
  if (group === "shopping")
    for (const concentrated of [false, true])
      for (const mapVisible of [false, true])
        for (const layout of ["pc", "smartphone"])
          rows.push({ count, concentrated, mapVisible, layout });
  // The single-column TanStack list (`virtual`) starts at 80 rows, so a
  // 50-item list never uses it; it left the measurement with this decision.
  if (group === "range")
    for (const renderer of ["auto", "full"])
      for (const layout of ["pc", "smartphone"])
        for (const rangeLength of ["short", "long"])
          rows.push({ count, layout, renderer, rangeLength });
  if (group === "drag")
    for (const input of ["native", "touch"])
      for (const grouped of [false, true]) rows.push({ count, input, grouped });
  if (group === "transfer") {
    for (const load of ["light", "practical"])
      for (const input of ["native", "touch"])
        for (const grouped of [false, true])
          for (const direction of transferDirections)
            rows.push({ count, input, grouped, load, direction });
    for (const scenario of contract.acceptedTransferScenarios)
      for (const input of ["range", "collapsed"].includes(scenario)
        ? ["native", "touch"]
        : ["native"])
        for (const direction of transferDirections)
          rows.push({
            count,
            input,
            grouped: true,
            load: "light",
            direction,
            scenario,
          });
    for (const scenario of ["noop", "reject", "cancel", "same-column"])
      for (const input of ["native", "touch"])
        rows.push({
          count,
          input,
          grouped: false,
          load: "light",
          direction:
            scenario === "reject"
              ? "candidate-to-execute"
              : "execute-to-execute",
          scenario,
        });
  }
  if (!rows.length) throw new Error(`Unknown performance group: ${group}`);
  return rows;
}

// Same rule as the contract's, over the conditions above.
export function expectedPerformanceCases(group) {
  return expectedPerformanceConditions(group).flatMap((condition) => {
    const kinds =
      group !== "transfer" || ["reject", "cancel"].includes(condition.scenario)
        ? ["response"]
        : ["response", "frame"];
    const spec =
      group !== "transfer"
        ? contract.performanceGroupSpecs[group][0]
        : !condition.scenario || condition.scenario === "single"
          ? contract.performanceGroupSpecs.transfer[0]
          : contract.acceptedTransferScenarios.includes(condition.scenario)
            ? contract.performanceGroupSpecs.transfer[1]
            : contract.performanceGroupSpecs.transfer[2];
    return kinds.map((measurementKind) => ({
      condition,
      measurementKind,
      spec,
      key: `${measurementKind}:${contract.performanceConditionKey(condition, group)}`,
    }));
  });
}

const shoppingAcceptanceCollection = Object.freeze({
  diagnosticOnly: false,
  acceptanceMeasurement: true,
});
// 1,500 items stay the optional diagnostic of 2026-10-25; 150 and 500 items are
// no longer a shopping measurement of any kind.
export function shoppingCollectionMetadataForCount(
  count,
  profile = "completion",
) {
  contract.performanceSamplingProfile(profile);
  if (shoppingAcceptanceItemCounts.includes(count))
    return shoppingAcceptanceCollection;
  if (count === 1500) {
    const diagnostic = contract.shoppingCollectionMetadataForCount(
      count,
      profile,
    );
    return Object.freeze({
      ...diagnostic,
      acceptanceExclusion: Object.freeze({
        ...diagnostic.acceptanceExclusion,
        mandatoryItemCounts: shoppingAcceptanceItemCounts,
      }),
    });
  }
  throw new Error(`Unknown shopping item count: ${String(count)}`);
}
export function shoppingPerformanceTestTag(count) {
  return shoppingCollectionMetadataForCount(count).diagnosticOnly
    ? contract.shoppingLargeListDiagnosticTag
    : "@shopping-performance";
}

import assert from "node:assert/strict";
import test from "node:test";
import * as contract from "./shopping-performance-evidence-contract.mjs";
import * as inventory from "./shopping-performance-case-inventory.mjs";
import * as profiles from "./shopping-performance-sampling-profiles.mjs";
import {
  dragPerformanceItemCount,
  rangePerformanceItemCount,
  shoppingPerformanceItemCount,
  transferPerformanceItemCount,
} from "../tests/browser/performance-item-counts.ts";

const groups = ["shopping", "range", "drag", "transfer"];

test("shopping, range and drag measure 50 items and transfer 100 (user decision, 2026-12-21)", () => {
  assert.deepEqual(inventory.performanceItemCountByGroup, {
    shopping: 50,
    range: 50,
    drag: 50,
    transfer: 100,
  });
  assert.ok(Object.isFrozen(inventory.performanceItemCountByGroup));
  assert.deepEqual(inventory.shoppingAcceptanceItemCounts, [50]);
  assert.equal(inventory.performanceCaseInventoryDate, "2026-12-21");
  for (const group of groups)
    for (const condition of inventory.expectedPerformanceConditions(group))
      assert.equal(
        condition.count,
        inventory.performanceItemCountByGroup[group],
      );
});

test("the specs and the verification read the same item counts", () => {
  assert.deepEqual(
    {
      shopping: shoppingPerformanceItemCount,
      range: rangePerformanceItemCount,
      drag: dragPerformanceItemCount,
      transfer: transferPerformanceItemCount,
    },
    { ...inventory.performanceItemCountByGroup },
  );
});

test("the inventory has 104 cases: shopping 8, range 8, drag 4, transfer 84", () => {
  const counts = Object.fromEntries(
    groups.map((group) => [
      group,
      inventory.expectedPerformanceCases(group).length,
    ]),
  );
  assert.deepEqual(counts, { shopping: 8, range: 8, drag: 4, transfer: 84 });
  for (const group of groups) {
    const keys = inventory
      .expectedPerformanceCases(group)
      .map(({ key }) => key);
    assert.equal(new Set(keys).size, keys.length, `${group}: duplicate case`);
  }
  assert.throws(
    () => inventory.expectedPerformanceConditions("other"),
    /Unknown performance group: other/,
  );
});

test("every case is the contract's case of the same conditions with only the item count replaced", () => {
  for (const group of groups) {
    const largest = Math.max(
      ...contract
        .expectedPerformanceConditions(group)
        .map(({ count }) => count),
    );
    const fromContract = contract
      .expectedPerformanceCases(group)
      .filter(
        ({ condition }) =>
          condition.count === largest &&
          // The single-column TanStack list needs 80 rows; 50 never reach it.
          condition.renderer !== "virtual",
      )
      .map(({ condition, measurementKind, spec }) => ({
        condition: {
          ...condition,
          count: inventory.performanceItemCountByGroup[group],
        },
        measurementKind,
        spec,
      }));
    const current = inventory
      .expectedPerformanceCases(group)
      .map(({ condition, measurementKind, spec }) => ({
        condition,
        measurementKind,
        spec,
      }));
    const order = (rows) =>
      rows.map((row) => JSON.stringify(row)).sort((a, b) => (a < b ? -1 : 1));
    assert.deepEqual(order(current), order(fromContract), group);
  }
  assert.ok(
    inventory
      .expectedPerformanceConditions("range")
      .every(({ renderer }) => ["auto", "full"].includes(renderer)),
  );
});

test("the profiles answer with this inventory, and the pinned contract keeps its 144 cases", () => {
  for (const name of [
    "expectedPerformanceCases",
    "expectedPerformanceConditions",
    "performanceCaseInventoryDate",
    "performanceItemCountByGroup",
    "shoppingAcceptanceItemCounts",
    "shoppingPerformanceTestTag",
  ])
    assert.equal(profiles[name], inventory[name], name);
  assert.equal(
    groups.reduce(
      (sum, group) => sum + contract.expectedPerformanceCases(group).length,
      0,
    ),
    144,
  );
  assert.deepEqual(contract.shoppingAcceptanceItemCounts, [150, 500]);
});

test("50 items are the shopping measurement, 1,500 the optional diagnostic, and 150 / 500 nothing", () => {
  assert.deepEqual(inventory.shoppingCollectionMetadataForCount(50), {
    diagnosticOnly: false,
    acceptanceMeasurement: true,
  });
  assert.equal(
    inventory.shoppingPerformanceTestTag(50),
    "@shopping-performance",
  );
  const diagnostic = inventory.shoppingCollectionMetadataForCount(1500);
  assert.equal(diagnostic.diagnosticOnly, true);
  assert.equal(diagnostic.acceptanceMeasurement, false);
  assert.deepEqual(diagnostic.acceptanceExclusion.mandatoryItemCounts, [50]);
  assert.equal(
    inventory.shoppingPerformanceTestTag(1500),
    contract.shoppingLargeListDiagnosticTag,
  );
  for (const count of [150, 500, 49, "50", undefined]) {
    assert.throws(
      () => inventory.shoppingCollectionMetadataForCount(count),
      /Unknown shopping item count/,
    );
    assert.throws(
      () => inventory.shoppingPerformanceTestTag(count),
      /Unknown shopping item count/,
    );
  }
  assert.throws(
    () => inventory.shoppingCollectionMetadataForCount(50, "other"),
    /Unknown performance sampling profile/,
  );
});

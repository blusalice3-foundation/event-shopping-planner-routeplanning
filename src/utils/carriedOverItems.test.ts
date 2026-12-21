import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../types/item";
import {
  carriedOverRemaining,
  isCarriedOverToBuy,
  NO_CARRIED_OVER_ITEMS,
} from "./carriedOverItems";
import { createExecutionVisitIndex } from "./executionVisitIndex";
import { registerItemChanges } from "./itemIndex";

const item = (id: string, patch: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  circle: "サークル",
  title: `タイトル${id}`,
  block: "A",
  number: `${id}a`,
  eventDate: "1日目",
  price: 500,
  quantity: 5,
  purchaseStatus: "None",
  remarks: "",
  protectionLevel: "none",
  source: "app",
  ...patch,
});

const part = (id: string, bought: number | undefined, quantity = 5) =>
  item(id, {
    purchaseStatus: "LimitedPurchase",
    limitedPurchasedQuantity: bought,
    quantity,
  });

function update(
  items: ShoppingItem[],
  index: number,
  changes: Partial<ShoppingItem>,
) {
  const next = items.slice();
  next[index] = { ...items[index], ...changes };
  registerItemChanges(items, next, [index]);
  return next;
}

describe("carried-over items (SHR-HAND-014)", () => {
  it("counts what is left of a carried-over item bought in part", () => {
    const ids = new Set(["1"]);
    expect(carriedOverRemaining(part("1", 2), ids)).toBe(3);
    expect(isCarriedOverToBuy(part("1", 2), ids)).toBe(true);
    expect(carriedOverRemaining(part("1", 4), ids)).toBe(1);
  });

  it("leaves every other item as it was", () => {
    const ids = new Set(["1"]);
    // Not in the set.
    expect(carriedOverRemaining(part("2", 2), ids)).toBe(0);
    expect(carriedOverRemaining(part("1", 2), NO_CARRIED_OVER_ITEMS)).toBe(0);
    // In the set, but not bought in part.
    for (const purchaseStatus of [
      "None",
      "Purchased",
      "SoldOut",
      "Absent",
      "Postpone",
      "Late",
    ] as const)
      expect(carriedOverRemaining(item("1", { purchaseStatus }), ids)).toBe(0);
    // Bought in part, but the number bought is not known or not usable: it
    // stays "限数未入力".
    expect(carriedOverRemaining(part("1", undefined), ids)).toBe(0);
    expect(carriedOverRemaining(part("1", 0), ids)).toBe(0);
    expect(carriedOverRemaining(part("1", 5), ids)).toBe(0);
    expect(carriedOverRemaining(part("1", 1.5), ids)).toBe(0);
    expect(isCarriedOverToBuy(part("1", undefined), ids)).toBe(false);
    // Without an ID nothing can be in the set.
    expect(
      carriedOverRemaining(
        { purchaseStatus: "LimitedPurchase", quantity: 5 },
        ids,
      ),
    ).toBe(0);
  });
});

describe("the visit index with carried-over items (SHR-HAND-014)", () => {
  const items = () => [
    item("1"),
    part("2", 2),
    item("3", { purchaseStatus: "Purchased" }),
  ];

  it("counts as before without them", () => {
    const list = items();
    const plain = createExecutionVisitIndex()(list);
    // "1" is still to buy (500 × 5); "2" and "3" count as bought.
    expect(plain.remainingCost).toBe(2500);
    expect(plain.purchasedCount).toBe(2);
    const empty = createExecutionVisitIndex()(list, NO_CARRIED_OVER_ITEMS);
    expect(empty.remainingCost).toBe(2500);
    expect(empty.purchasedCount).toBe(2);
    // An item of the set that is not bought in part changes nothing.
    const other = createExecutionVisitIndex()(list, new Set(["1", "3"]));
    expect(other.remainingCost).toBe(2500);
    expect(other.purchasedCount).toBe(2);
  });

  it("counts a carried-over item bought in part as still to buy", () => {
    const index = createExecutionVisitIndex()(items(), new Set(["2"]));
    // What is left of "2": 500 × (5 − 2).
    expect(index.remainingCost).toBe(2500 + 1500);
    expect(index.purchasedCount).toBe(1);
  });

  it("follows the purchases of such an item", () => {
    const project = createExecutionVisitIndex();
    const ids = new Set(["2"]);
    let list = items();
    const first = project(list, ids);

    list = update(list, 1, { limitedPurchasedQuantity: 3 });
    const more = project(list, ids);
    expect(more.remainingCost).toBe(2500 + 1000);
    expect(more.purchasedCount).toBe(1);
    expect(more.updatedVisitCount).toBe(1);
    // The other visits are the same objects.
    expect(more.visits[0]).toBe(first.visits[0]);
    expect(more.visits[2]).toBe(first.visits[2]);

    list = update(list, 1, {
      purchaseStatus: "Purchased",
      limitedPurchasedQuantity: undefined,
    });
    const done = project(list, ids);
    expect(done.remainingCost).toBe(2500);
    expect(done.purchasedCount).toBe(2);
  });

  it("works the sums out again when the set changes, and keeps the visits", () => {
    const project = createExecutionVisitIndex();
    const list = items();
    const plain = project(list);
    expect(project(list)).toBe(plain);

    const ids = new Set(["2"]);
    const held = project(list, ids);
    expect(held).not.toBe(plain);
    expect(held.visits).toBe(plain.visits);
    expect(held.itemMembership).toBe(plain.itemMembership);
    expect(held.remainingCost).toBe(4000);
    expect(held.purchasedCount).toBe(1);
    expect(held.updatedVisitCount).toBe(0);
    // The same set again: nothing is worked out.
    expect(project(list, ids)).toBe(held);

    // The trust ended: as before.
    const after = project(list, NO_CARRIED_OVER_ITEMS);
    expect(after.visits).toBe(plain.visits);
    expect(after.remainingCost).toBe(2500);
    expect(after.purchasedCount).toBe(2);
  });

  it("is right when the items and the set change together", () => {
    const project = createExecutionVisitIndex();
    let list = items();
    project(list);
    list = update(list, 0, { purchaseStatus: "Purchased" });
    const index = project(list, new Set(["2"]));
    expect(index.remainingCost).toBe(1500);
    expect(index.purchasedCount).toBe(2);
    // A set that changes nothing of the sums leaves the value alone.
    expect(project(list, new Set(["2"]))).toBe(index);
  });
});

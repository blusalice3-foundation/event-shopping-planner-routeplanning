import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../types/item";
import type { DayMapData } from "../types/map";
import {
  applyVisitKeyOrder,
  createWalkOrderedItemsProjector,
  planDeferredPhaseVisitOrder,
  planExecuteDeferredWalkOrder,
} from "./deferredPhaseWalkOrder";
import { changedItemPositions } from "./itemIndex";
import { buildExecutionVisitProjectionKey } from "./visitProjection";

const makeItem = (overrides: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id: "item-1",
  circle: "Circle",
  eventDate: "Day1",
  block: "A",
  number: "1a",
  title: "",
  price: 0,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  url: "",
  priorityLevel: "none",
  ...overrides,
});

// どのセルも歩ける地図（歩く距離は、縦と横の差の合計）。
// A-1 (2,2)  A-2 (2,6)  A-3 (2,10)
// B-1 (12,2)            B-2 (12,10)
const makeMap = (): DayMapData => ({
  sheetName: "Day1",
  rows: 20,
  cols: 20,
  maxRow: 20,
  maxCol: 20,
  cells: [],
  mergedCells: [],
  blocks: [
    {
      name: "A",
      startRow: 1,
      startCol: 1,
      endRow: 5,
      endCol: 12,
      numberCells: [
        { row: 2, col: 2, value: 1 },
        { row: 2, col: 6, value: 2 },
        { row: 2, col: 10, value: 3 },
      ],
    },
    {
      name: "B",
      startRow: 10,
      startCol: 1,
      endRow: 15,
      endCol: 12,
      numberCells: [
        { row: 12, col: 2, value: 1 },
        { row: 12, col: 10, value: 2 },
      ],
    },
  ],
});

const a1 = makeItem({ id: "a1", block: "A", number: "1a" });
const a2 = makeItem({ id: "a2", block: "A", number: "2a" });
const a3 = makeItem({ id: "a3", block: "A", number: "3a" });
const b1 = makeItem({ id: "b1", block: "B", number: "1a" });
const b2 = makeItem({ id: "b2", block: "B", number: "2a" });
const nowhere = makeItem({ id: "z1", block: "Z", number: "1a" });
const keyOf = buildExecutionVisitProjectionKey;
const stop = (item: ShoppingItem) => ({ key: keyOf(item), item });

describe("planDeferredPhaseVisitOrder", () => {
  it("orders the stops by the way from the start, across the blocks", () => {
    // B-2 から：B-1 まで 8、A-3 まで 10、A-1 まで 18。
    const order = planDeferredPhaseVisitOrder({
      mapData: makeMap(),
      stops: [stop(a1), stop(a3), stop(b1)],
      startItem: b2,
    });

    expect(order).toEqual([keyOf(b1), keyOf(a1), keyOf(a3)]);
  });

  it("keeps the stops the map has no place for behind, in their order", () => {
    const other = makeItem({ id: "z2", block: "Y", number: "1a" });
    const order = planDeferredPhaseVisitOrder({
      mapData: makeMap(),
      stops: [stop(nowhere), stop(a3), stop(other), stop(a1)],
      startItem: a2,
    });

    expect(order?.slice(-2)).toEqual([keyOf(nowhere), keyOf(other)]);
    expect(new Set(order?.slice(0, 2))).toEqual(
      new Set([keyOf(a1), keyOf(a3)]),
    );
  });

  it("begins at the first stop when the start is not known", () => {
    const order = planDeferredPhaseVisitOrder({
      mapData: makeMap(),
      stops: [stop(a3), stop(b1), stop(a1)],
      startItem: null,
    });

    // A-3 から：A-1 まで 8、B-1 まで 18。
    expect(order).toEqual([keyOf(a3), keyOf(a1), keyOf(b1)]);
  });

  it("gives no order without a map, without stops, or without a place", () => {
    expect(
      planDeferredPhaseVisitOrder({ mapData: null, stops: [stop(a1)] }),
    ).toBeNull();
    expect(
      planDeferredPhaseVisitOrder({ mapData: makeMap(), stops: [] }),
    ).toBeNull();
    expect(
      planDeferredPhaseVisitOrder({
        mapData: makeMap(),
        stops: [stop(nowhere)],
        startItem: a1,
      }),
    ).toBeNull();
  });
});

describe("planExecuteDeferredWalkOrder", () => {
  const postponed = (item: ShoppingItem): ShoppingItem => ({
    ...item,
    purchaseStatus: "Postpone",
  });
  const bought = (item: ShoppingItem): ShoppingItem => ({
    ...item,
    purchaseStatus: "Purchased",
  });

  it("takes the visits of the status and starts at the item changed last", () => {
    const items = [
      postponed(a1),
      bought(a2),
      postponed(a3),
      postponed(b1),
      bought(b2),
    ];

    expect(
      planExecuteDeferredWalkOrder({
        items,
        status: "Postpone",
        mapData: makeMap(),
        lastChangedItemId: "b2",
      }),
    ).toEqual([keyOf(b1), keyOf(a1), keyOf(a3)]);
    // A-2 から：A-1 と A-3 は同じ 4。先にある A-1 → A-3（8）→ B-1（18）は 30、
    // A-3 → A-1（8）→ B-1（10）は 22。
    expect(
      planExecuteDeferredWalkOrder({
        items,
        status: "Postpone",
        mapData: makeMap(),
        lastChangedItemId: "a2",
      }),
    ).toEqual([keyOf(a3), keyOf(a1), keyOf(b1)]);
  });

  it("starts at the last finished item when the last change is not known", () => {
    const items = [postponed(a1), postponed(a3), postponed(b1), bought(b2)];

    expect(
      planExecuteDeferredWalkOrder({
        items,
        status: "Postpone",
        mapData: makeMap(),
        lastChangedItemId: "gone",
      }),
    ).toEqual([keyOf(b1), keyOf(a1), keyOf(a3)]);
  });

  it("leaves out the visits without an item of the status", () => {
    const late: ShoppingItem = { ...b1, purchaseStatus: "Late" };
    const items = [postponed(a1), a2, late, bought(b2)];

    expect(
      planExecuteDeferredWalkOrder({
        items,
        status: "Late",
        mapData: makeMap(),
      }),
    ).toEqual([keyOf(b1)]);
  });

  it("gives no order without a map or without a visit of the status", () => {
    expect(
      planExecuteDeferredWalkOrder({
        items: [postponed(a1)],
        status: "Postpone",
        mapData: null,
      }),
    ).toBeNull();
    expect(
      planExecuteDeferredWalkOrder({
        items: [bought(a1), a2],
        status: "Postpone",
        mapData: makeMap(),
      }),
    ).toBeNull();
  });
});

describe("applyVisitKeyOrder", () => {
  const key = (entry: { key: string }) => entry.key;
  const entries = ["p", "q", "r", "s"].map((name) => ({ key: name }));

  it("returns the same list when there is no order or nothing moves", () => {
    expect(applyVisitKeyOrder(entries, null, key)).toBe(entries);
    expect(applyVisitKeyOrder(entries, undefined, key)).toBe(entries);
    expect(applyVisitKeyOrder(entries, [], key)).toBe(entries);
    expect(applyVisitKeyOrder(entries, ["p", "q", "r", "s"], key)).toBe(
      entries,
    );
    expect(applyVisitKeyOrder(entries, ["x"], key)).toBe(entries);
  });

  it("puts the keys of the order first and the others behind as they were", () => {
    expect(
      applyVisitKeyOrder(entries, ["r", "gone", "p"], key).map(key),
    ).toEqual(["r", "p", "q", "s"]);
  });

  it("keeps the entries of one key together in their order", () => {
    const items = [
      { key: "p", id: 1 },
      { key: "q", id: 2 },
      { key: "p", id: 3 },
      { key: "r", id: 4 },
    ];

    expect(
      applyVisitKeyOrder(items, ["r", "p"], key).map((item) => item.id),
    ).toEqual([4, 1, 3, 2]);
  });
});

describe("createWalkOrderedItemsProjector", () => {
  it("returns the same list for the same input and tells what changed", () => {
    const project = createWalkOrderedItemsProjector();
    const order = [keyOf(b1), keyOf(a1)];
    const items = [a1, a2, b1];

    const first = project(items, order);
    expect(first.map((item) => item.id)).toEqual(["b1", "a1", "a2"]);
    expect(project(items, order)).toBe(first);

    const changed: ShoppingItem = { ...a1, purchaseStatus: "Purchased" };
    const second = project([changed, a2, b1], order);
    expect(second.map((item) => item.id)).toEqual(["b1", "a1", "a2"]);
    expect(second[1]).toBe(changed);
    expect(changedItemPositions(first, second)).toEqual([1]);
  });
});

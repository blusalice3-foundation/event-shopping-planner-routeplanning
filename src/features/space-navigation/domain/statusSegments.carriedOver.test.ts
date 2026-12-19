import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../../types/item";
import { NO_CARRIED_OVER_ITEMS } from "../../../utils/carriedOverItems";
import { registerItemChanges } from "../../../utils/itemIndex";
import {
  createFocusCellDisplayProjector,
  summarizeFocusCell,
} from "../../map/domain/focusCellState";
import type { NavigatorItem } from "../types";
import { buildNavigatorEntries } from "./buildNavigatorEntries";
import {
  createFocusNavigatorEntriesProjector,
  createNavigatorEntriesProjector,
} from "./navigatorEntriesProjector";
import {
  buildStatusSegments,
  countNavigatorStatuses,
  getNavigatorStatusKind,
} from "./statusSegments";

const item = (
  id: string,
  purchaseStatus: NavigatorItem["purchaseStatus"],
  overrides: Partial<NavigatorItem> = {},
): NavigatorItem => ({
  id,
  circle: `サークル${id}`,
  block: "A",
  number: `0${id}`,
  priorityLevel: "none",
  purchaseStatus,
  price: 500,
  quantity: 5,
  ...overrides,
});

const part = (id: string, bought?: number) =>
  item(id, "LimitedPurchase", { limitedPurchasedQuantity: bought });

const HELD = new Set(["2"]);

describe("the kinds of the statuses with carried-over items (SHR-HAND-014)", () => {
  it("shows a carried-over item bought in part as not bought", () => {
    expect(getNavigatorStatusKind(part("2", 2))).toBe("completed");
    expect(getNavigatorStatusKind(part("2", 2), NO_CARRIED_OVER_ITEMS)).toBe(
      "completed",
    );
    expect(getNavigatorStatusKind(part("2", 2), HELD)).toBe("unvisited");
    // Another item bought in part stays done.
    expect(getNavigatorStatusKind(part("3", 2), HELD)).toBe("completed");
    // Its number bought is missing: "限数未入力", as before.
    expect(getNavigatorStatusKind(part("2"), HELD)).toBe("limited");
    // In the set, in another state: as before.
    expect(getNavigatorStatusKind(item("2", "Purchased"), HELD)).toBe(
      "completed",
    );
    expect(getNavigatorStatusKind(item("2", "SoldOut"), HELD)).toBe(
      "completed",
    );
    expect(getNavigatorStatusKind(item("2", "Postpone"), HELD)).toBe(
      "postponed",
    );
  });

  it("counts it with the items not bought", () => {
    const items = [item("1", "Purchased"), part("2", 2), part("3", 1)];
    expect(countNavigatorStatuses(items)).toMatchObject({
      unvisited: 0,
      completed: 3,
    });
    expect(countNavigatorStatuses(items, HELD)).toMatchObject({
      unvisited: 1,
      completed: 2,
    });
    expect(buildStatusSegments(items).map((segment) => segment.kind)).toEqual([
      "completed",
    ]);
    expect(
      buildStatusSegments(items, HELD).map((segment) => [
        segment.kind,
        segment.count,
      ]),
    ).toEqual([
      ["unvisited", 1],
      ["completed", 2],
    ]);
  });

  it("builds the entries of the list of the spaces with it", () => {
    const sources = [item("1", "Purchased"), part("2", 2)];
    const plain = buildNavigatorEntries(sources);
    expect(plain[1].statusCounts).toMatchObject({ unvisited: 0, completed: 1 });
    const held = buildNavigatorEntries(sources, { carriedOver: HELD });
    expect(held[1].statusCounts).toMatchObject({ unvisited: 1, completed: 0 });
    expect(held[1].statusSegments.map((segment) => segment.kind)).toEqual([
      "unvisited",
    ]);
    expect(held[0].statusCounts).toEqual(plain[0].statusCounts);
  });
});

describe("the entries of the spaces when the carried-over items change", () => {
  it("rebuilds the entries for another set, and nothing for the same one", () => {
    const project = createNavigatorEntriesProjector();
    const sources = [item("1", "Purchased"), part("2", 2)];
    const plain = project(sources);
    expect(project(sources)).toBe(plain);
    expect(project(sources, NO_CARRIED_OVER_ITEMS)).toBe(plain);

    const held = project(sources, HELD);
    expect(held).not.toBe(plain);
    expect(held.map((entry) => entry.id)).toEqual(
      plain.map((entry) => entry.id),
    );
    expect(held[1].statusCounts.unvisited).toBe(1);
    expect(project(sources, HELD)).toBe(held);

    // A purchase of the item: only its entry is built again.
    const next = sources.slice();
    next[1] = { ...sources[1], limitedPurchasedQuantity: 3 };
    registerItemChanges(sources, next, [1]);
    const more = project(next, HELD);
    expect(more[0]).toBe(held[0]);
    expect(more[1]).not.toBe(held[1]);
    expect(more[1].statusCounts.unvisited).toBe(1);

    // The trust ended: done, as before.
    const after = project(next, NO_CARRIED_OVER_ITEMS);
    expect(after[1].statusCounts).toMatchObject({ unvisited: 0, completed: 1 });
  });

  it("passes the set to every phase of the focus mode", () => {
    const project = createFocusNavigatorEntriesProjector();
    const sources = {
      normal: [item("1", "Purchased"), part("2", 2)],
      postponed: [item("3", "Postpone")],
      late: [],
    };
    const plain = project(sources);
    expect(plain[1].statusCounts.completed).toBe(1);
    const held = project(sources, HELD);
    expect(held[1].statusCounts).toMatchObject({ unvisited: 1, completed: 0 });
    expect(held[2].statusCounts.postponed).toBe(1);
    expect(project(sources, HELD)).toBe(held);
  });
});

describe("the cells of the focus map with carried-over items", () => {
  const shoppingItem = (
    id: string,
    patch: Partial<ShoppingItem> = {},
  ): ShoppingItem => ({
    id,
    circle: id,
    title: "",
    eventDate: "1日目",
    block: "A",
    number: "01a",
    price: 500,
    quantity: 5,
    purchaseStatus: "None",
    remarks: "",
    ...patch,
  });
  const bought = shoppingItem("1", { purchaseStatus: "Purchased" });
  const held = shoppingItem("2", {
    purchaseStatus: "LimitedPurchase",
    limitedPurchasedQuantity: 2,
  });

  it("does not show a cell with such an item as done", () => {
    expect(summarizeFocusCell([bought, held])).toMatchObject({
      isVisited: true,
      allProcessed: true,
      statusLabel: "済",
    });
    expect(summarizeFocusCell([bought, held], HELD)).toMatchObject({
      isVisited: false,
      allProcessed: false,
      allNone: false,
      statusLabel: "未1・済1",
    });
    expect(summarizeFocusCell([held], HELD)).toMatchObject({
      isVisited: false,
      statusLabel: "未",
    });
  });

  it("works the cells out again when the set changes", () => {
    const project = createFocusCellDisplayProjector(() => "visit");
    const members = new Map([["2-2", [bought, held]]]);
    const position = { officialVisitKey: null, temporaryVisitKey: null };
    const plain = project(members, position, null, null, "normal", 0);
    expect(plain.labels.get("2-2")?.text).toBe("済");
    expect(project(members, position, null, null, "normal", 0).states).toBe(
      plain.states,
    );

    const withHeld = project(members, position, null, null, "normal", 0, HELD);
    expect(withHeld.states.get("2-2")?.isVisited).toBe(false);
    expect(withHeld.labels.get("2-2")?.text).toBe("未1・済1");
    expect(
      project(members, position, null, null, "normal", 0, HELD).states,
    ).toBe(withHeld.states);

    const after = project(members, position, null, null, "normal", 0);
    expect(after.labels.get("2-2")?.text).toBe("済");
  });
});

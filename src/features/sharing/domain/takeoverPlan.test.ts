import { describe, expect, it } from "vitest";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import {
  arrangeTakeoverGroups,
  buildTakeoverOrderInput,
  describeTakeoverGroups,
  estimateTakeoverStart,
  moveTakeoverGroup,
  readTakeoverMethod,
  TAKEOVER_METHOD_STORAGE_KEY,
  writeTakeoverMethod,
} from "./takeoverPlan";

type Places = Pick<ExternalRoutePlaces, "visits" | "keys">;

/** `space@group`: one visit; the items are named after their space. */
const places = (
  visits: Array<[key: string, group: string, itemIds: string[]]>,
  others: Array<[itemId: string, key: string, group: string]> = [],
): Places => ({
  visits: visits.map(([key, group, itemIds]) => ({
    key,
    group,
    focusKey: `focus:${key}`,
    space: key,
    itemIds,
  })),
  keys: new Map([
    ...visits.flatMap(([key, group, itemIds]) =>
      itemIds.map((itemId) => [itemId, { visit: key, group }] as const),
    ),
    ...others.map(
      ([itemId, key, group]) => [itemId, { visit: key, group }] as const,
    ),
  ]),
});
const list = places(
  [
    ["A", "east", ["a1", "a2"]],
    ["B", "east", ["b1"]],
    ["S", "south", ["s1"]],
  ],
  [
    ["a3", "A", "east"],
    ["x1", "X", "east"],
    ["x2", "X", "east"],
    ["w1", "W", "west"],
    ["n1", "N", "north"],
  ],
);
const cells: Record<string, { row: number; col: number }> = {
  a1: { row: 1, col: 1 },
  b1: { row: 1, col: 2 },
  x2: { row: 1, col: 3 },
  w1: { row: 1, col: 4 },
};
const cellOf = (itemId: string) => cells[itemId] ?? null;

describe("the groups of a takeover", () => {
  it("tells the list's own groups from the ones the chosen items bring in", () => {
    expect(describeTakeoverGroups(list, ["n1", "x1", "w1", "a3"])).toEqual({
      own: ["east", "south"],
      fresh: ["north", "west"],
    });
    expect(describeTakeoverGroups(list, ["gone"])).toEqual({
      own: ["east", "south"],
      fresh: [],
    });
  });

  it("puts a new group last, or at the turn the user gave it", () => {
    const groups = { own: ["east", "south"], fresh: ["north", "west"] };
    expect(arrangeTakeoverGroups(groups, new Map())).toEqual([
      "east",
      "south",
      "north",
      "west",
    ]);
    expect(
      arrangeTakeoverGroups(
        groups,
        new Map([
          ["north", 0],
          ["west", 2],
        ]),
      ),
    ).toEqual(["north", "east", "west", "south"]);
    // Past the end: last.
    expect(arrangeTakeoverGroups(groups, new Map([["north", 9]]))).toEqual([
      "east",
      "south",
      "north",
      "west",
    ]);
  });
});

describe("moveTakeoverGroup", () => {
  const groups = { own: ["east", "south"], fresh: ["north", "west"] };
  const after = (arranged: string[], group: string, by: -1 | 1): string[] =>
    arrangeTakeoverGroups(
      groups,
      moveTakeoverGroup(groups, arranged, group, by),
    );
  const start = ["east", "south", "north", "west"];

  it("moves a new group by one turn, past a group of the list or another new one", () => {
    expect(after(start, "north", -1)).toEqual([
      "east",
      "north",
      "south",
      "west",
    ]);
    expect(after(start, "west", -1)).toEqual([
      "east",
      "south",
      "west",
      "north",
    ]);
    expect(after(["east", "north", "south", "west"], "north", -1)).toEqual([
      "north",
      "east",
      "south",
      "west",
    ]);
    expect(after(["north", "east", "west", "south"], "north", 1)).toEqual([
      "east",
      "north",
      "west",
      "south",
    ]);
  });

  it("leaves the order at its ends, and never moves a group of the list", () => {
    expect(after(start, "west", 1)).toEqual(start);
    expect(after(["north", "east", "south", "west"], "north", -1)).toEqual([
      "north",
      "east",
      "south",
      "west",
    ]);
    expect(after(start, "east", 1)).toEqual(start);
    expect(after(start, "gone", -1)).toEqual(start);
  });
});

describe("buildTakeoverOrderInput", () => {
  const build = (chosen: string[], settledIds: string[] = []) =>
    buildTakeoverOrderInput({
      places: list,
      chosen,
      groups: ["east", "south", "west"],
      cellOf,
      settled: (itemId) => settledIds.includes(itemId),
      start: { row: 2, col: 1 },
    });

  it("adds a chosen item to the visit of its space, and makes visits of the rest", () => {
    const input = build(["x1", "a3", "w1", "x2"]);
    expect(input.groups).toEqual(["east", "south", "west"]);
    expect(input.start).toEqual({ row: 2, col: 1 });
    expect(input.own).toEqual([
      {
        key: "A",
        group: "east",
        cell: cells.a1,
        done: false,
        taken: false,
        itemIds: ["a1", "a2", "a3"],
      },
      {
        key: "B",
        group: "east",
        cell: cells.b1,
        done: false,
        taken: false,
        itemIds: ["b1"],
      },
      {
        key: "S",
        group: "south",
        cell: null,
        done: false,
        taken: false,
        itemIds: ["s1"],
      },
    ]);
    // In the order of the paused member's list; the cell of any of its items.
    expect(input.taken).toEqual([
      {
        key: "X",
        group: "east",
        cell: cells.x2,
        done: false,
        taken: true,
        itemIds: ["x1", "x2"],
      },
      {
        key: "W",
        group: "west",
        cell: cells.w1,
        done: false,
        taken: true,
        itemIds: ["w1"],
      },
    ]);
  });

  it("tells a visit that is dealt with, until an item to buy joins it", () => {
    const done = build([], ["a1", "a2", "b1"]);
    expect(done.own.map((visit) => visit.done)).toEqual([true, true, false]);
    const joined = build(["a3"], ["a1", "a2", "b1"]);
    expect(joined.own.map((visit) => visit.done)).toEqual([false, true, false]);
  });

  it("passes over a chosen item the list holds already, and one it cannot place", () => {
    const input = build(["a1", "gone"]);
    expect(input.own[0]!.itemIds).toEqual(["a1", "a2"]);
    expect(input.taken).toEqual([]);
  });
});

describe("estimateTakeoverStart", () => {
  const estimate = (
    lastChangedItemId: string | null,
    lastChangedFocusKey: string | null,
    settledIds: string[] = [],
  ) =>
    estimateTakeoverStart({
      places: list,
      lastChangedItemId,
      lastChangedFocusKey,
      cellOf,
      settled: (itemId) => settledIds.includes(itemId),
    });

  it("is the space of the item whose purchase was changed last", () => {
    expect(estimate("b1", "focus:A")).toEqual({
      cell: cells.b1,
      itemId: "b1",
      source: "last",
    });
  });

  it("is the visit focus mode recorded otherwise", () => {
    expect(estimate(null, "focus:A")).toEqual({
      cell: cells.a1,
      itemId: "a1",
      source: "last",
    });
    // The item changed last has no place on the map.
    expect(estimate("s1", "focus:B")?.itemId).toBe("b1");
  });

  it("is the first visit that is still to be gone to otherwise", () => {
    expect(estimate(null, null)).toEqual({
      cell: cells.a1,
      itemId: "a1",
      source: "first",
    });
    expect(estimate(null, null, ["a1", "a2"])?.itemId).toBe("b1");
    expect(estimate(null, "focus:gone", ["a1", "a2"])?.itemId).toBe("b1");
  });

  it("is not known when none of them is on the map", () => {
    expect(estimate("s1", "focus:S", ["a1", "a2", "b1"])).toBeNull();
  });
});

describe("the method chosen last", () => {
  const storage = (initial: string | null = null) => {
    let value = initial;
    return {
      getItem: (key: string) =>
        key === TAKEOVER_METHOD_STORAGE_KEY ? value : null,
      setItem: (key: string, next: string) => {
        if (key === TAKEOVER_METHOD_STORAGE_KEY) value = next;
      },
    };
  };

  it("is kept on the device, and read again", () => {
    const store = storage();
    expect(readTakeoverMethod(store)).toBe("keep");
    expect(writeTakeoverMethod("reorder", store)).toBe(true);
    expect(readTakeoverMethod(store)).toBe("reorder");
  });

  it("is method A where nothing readable is kept", () => {
    expect(readTakeoverMethod(null)).toBe("keep");
    expect(readTakeoverMethod(storage("{"))).toBe("keep");
    expect(readTakeoverMethod(storage('{"version":2,"value":"reorder"}'))).toBe(
      "keep",
    );
    expect(readTakeoverMethod(storage('{"version":1,"value":"other"}'))).toBe(
      "keep",
    );
    expect(
      readTakeoverMethod({
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {},
      }),
    ).toBe("keep");
  });

  it("says when it could not be kept", () => {
    expect(writeTakeoverMethod("keep", null)).toBe(false);
    expect(
      writeTakeoverMethod("keep", {
        getItem: () => null,
        setItem: () => {
          throw new Error("full");
        },
      }),
    ).toBe(false);
  });
});

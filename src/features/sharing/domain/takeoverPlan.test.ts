import { describe, expect, it } from "vitest";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import type { WalkCell, WalkGrid } from "./takeoverDistances";
import { describeTakeoverShifts, planTakeoverOrders } from "./takeoverOrder";
import {
  arrangeTakeoverGroups,
  buildTakeoverOrderInput,
  describeTakeoverGroups,
  estimateTakeoverStart,
  moveTakeoverGroup,
  readTakeoverLater,
  readTakeoverMethod,
  TAKEOVER_LATER_STORAGE_KEY,
  TAKEOVER_METHOD_STORAGE_KEY,
  takeoverPhaseOf,
  takeoverTurnsBefore,
  takeoverTurnVisits,
  writeTakeoverLater,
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

describe("the phases of a takeover (SHR-DEC-226 to 228)", () => {
  const phases: Record<string, "postponed" | "late"> = {
    a2: "postponed",
    b1: "postponed",
    x1: "late",
    x2: "late",
  };
  const phaseOf = (itemId: string) => phases[itemId] ?? "normal";
  const build = (later: "free" | "grouped" | undefined, settledIds: string[]) =>
    buildTakeoverOrderInput({
      places: list,
      chosen: ["x1", "x2", "w1"],
      groups: ["east", "south", "west"],
      cellOf,
      settled: (itemId) => settledIds.includes(itemId),
      start: null,
      later,
      phaseOf,
    });
  const phasesByKey = (input: ReturnType<typeof build>) =>
    Object.fromEntries(
      [...input.own, ...input.taken].map((visit) => [visit.key, visit.phases]),
    );

  it("names the phases of the items of a visit that are still to be bought", () => {
    const input = build("free", []);
    expect(input.later).toBe("free");
    expect(phasesByKey(input)).toEqual({
      A: ["normal", "postponed"],
      B: ["postponed"],
      S: ["normal"],
      X: ["late"],
      W: ["normal"],
    });
    // A dealt-with item no longer counts: A is left with its postponed one.
    expect(phasesByKey(build("grouped", ["a1", "x1", "x2"]))).toMatchObject({
      A: ["postponed"],
      X: [],
    });
  });

  it("leaves the phases out where they are not followed", () => {
    const input = build(undefined, []);
    expect(input.later).toBeUndefined();
    expect(input.own.every((visit) => visit.phases === undefined)).toBe(true);
  });

  it("reads the phase of an item from its purchase state", () => {
    expect(takeoverPhaseOf("Postpone")).toBe("postponed");
    expect(takeoverPhaseOf("Late")).toBe("late");
    expect(takeoverPhaseOf("None")).toBe("normal");
    expect(takeoverPhaseOf("LimitedPurchase")).toBe("normal");
  });

  it("counts the turns in the order of the phases", () => {
    const settled = (itemId: string) => itemId === "s1";
    expect(
      takeoverTurnsBefore(list.visits, settled).map((visit) => visit.key),
    ).toEqual(["A", "B"]);
    const visits = [
      { key: "P", itemIds: ["b1"] },
      { key: "L", itemIds: ["x1"] },
      { key: "N", itemIds: ["a1", "a2"] },
    ];
    expect(
      takeoverTurnsBefore(visits, () => false, phaseOf).map(
        (visit) => visit.key,
      ),
    ).toEqual(["N", "P", "L"]);

    const visit = (key: string, done = false) => ({
      key,
      group: "g",
      cell: null,
      done,
      taken: false,
      itemIds: [key],
    });
    const [a, b, c, d] = [visit("a"), visit("b"), visit("c"), visit("d", true)];
    const plan = { visits: [a!, b!, c!, d!], walk: [c!, a!, c!] };
    // The order of the list where the phases are not followed.
    expect(takeoverTurnVisits(plan)).toEqual([a, b, c, d]);
    // The way first, each visit once; then those it does not go through.
    expect(
      takeoverTurnVisits({
        ...plan,
        legs: { normal: 0, postponed: 0, late: 0 },
      }),
    ).toEqual([c, a, b]);
  });

  it("counts a visit without a place behind the others of its phase, before and after alike", () => {
    const visits = [
      { key: "N1", itemIds: ["a1"] },
      { key: "U", itemIds: ["s1"] },
      { key: "N2", itemIds: ["w1"] },
      { key: "PU", itemIds: ["b1"] },
      { key: "P", itemIds: ["a2"] },
      { key: "L", itemIds: ["x1"] },
    ];
    const loose = (entry: { key: string }) => entry.key.endsWith("U");
    expect(
      takeoverTurnsBefore(
        visits,
        () => false,
        phaseOf,
        (entry) => !loose(entry),
      ).map((entry) => entry.key),
    ).toEqual(["N1", "N2", "U", "P", "PU", "L"]);
    // Where the phases are not followed, the order of the list as it is.
    expect(
      takeoverTurnsBefore(
        visits,
        () => false,
        undefined,
        (entry) => !loose(entry),
      ).map((entry) => entry.key),
    ).toEqual(["N1", "U", "N2", "PU", "P", "L"]);

    const visit = (
      key: string,
      phases: Array<"normal" | "postponed" | "late">,
      done = false,
    ) => ({
      key,
      group: "g",
      cell: null,
      done,
      taken: false,
      itemIds: [key],
      phases,
    });
    const n = visit("n", ["normal", "postponed"]);
    const u = visit("u", ["normal"]);
    const p = visit("p", ["postponed"]);
    const pu = visit("pu", ["postponed"]);
    const l = visit("l", ["late"]);
    const lu = visit("lu", ["late"]);
    const d = visit("d", [], true);
    const plan = {
      visits: [n, u, d, pu, p, lu, l],
      // `n` is gone to in both of its phases; it counts at its first turn.
      walk: [n, p, n, l],
    };
    expect(
      takeoverTurnVisits({
        ...plan,
        legs: { normal: 0, postponed: 0, late: 0 },
      }),
    ).toEqual([n, u, p, pu, l, lu]);
    expect(takeoverTurnVisits(plan)).toEqual(plan.visits);
  });

  it("keeps whether the phases are followed on this device, yes at first", () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    };
    expect(readTakeoverLater(storage)).toBe(true);
    expect(writeTakeoverLater(false, storage)).toBe(true);
    expect(JSON.parse(kept.get(TAKEOVER_LATER_STORAGE_KEY)!)).toEqual({
      version: 1,
      value: false,
    });
    expect(readTakeoverLater(storage)).toBe(false);
    kept.set(TAKEOVER_LATER_STORAGE_KEY, "{broken");
    expect(readTakeoverLater(storage)).toBe(true);
    expect(readTakeoverLater(null)).toBe(true);
    expect(writeTakeoverLater(true, null)).toBe(false);
  });
});

describe("the turn of a visit the map has no place for (RTO-DEC-48)", () => {
  // One row of spaces above one aisle.
  const COLS = 8;
  const grid: WalkGrid = {
    maxRow: 2,
    maxCol: COLS,
    passable: new Uint8Array(2 * COLS).fill(1).fill(0, 0, COLS),
  };
  // The list: A, U (marked 優先; the map has no place for it), B, and P, which
  // is postponed. X and Y can be taken over.
  const own = places(
    [
      ["A", "g", ["a"]],
      ["U", "g", ["u"]],
      ["B", "g", ["b"]],
      ["P", "g", ["p"]],
    ],
    [
      ["x", "X", "g"],
      ["y", "Y", "g"],
    ],
  );
  const at: Record<string, WalkCell> = {
    a: { row: 1, col: 2 },
    b: { row: 1, col: 4 },
    p: { row: 1, col: 6 },
    x: { row: 1, col: 7 },
    y: { row: 1, col: 3 },
  };
  const phaseOf = (itemId: string) =>
    itemId === "p" || itemId === "x" ? "postponed" : "normal";
  const settled = () => false;
  /** As the screen of the second step counts them. */
  const turns = (chosen: string[], later: "free" | "grouped" | undefined) => {
    const input = buildTakeoverOrderInput({
      places: own,
      chosen,
      groups: ["g"],
      cellOf: (itemId) => at[itemId] ?? null,
      settled,
      start: { row: 2, col: 1 },
      later,
      phaseOf,
    });
    const plans = planTakeoverOrders(input, grid);
    const placed = new Set(
      input.own
        .filter((visit) => visit.cell !== null)
        .map((visit) => visit.key),
    );
    const before = takeoverTurnsBefore(
      own.visits,
      settled,
      later === undefined ? undefined : phaseOf,
      (visit) => placed.has(visit.key),
    );
    const of = (method: "keep" | "reorder") => {
      const after = takeoverTurnVisits(plans[method]);
      return {
        list: plans[method].visits.map((visit) => visit.key).join(" "),
        after: after
          .filter((visit) => !visit.done)
          .map((visit) => visit.key)
          .join(" "),
        shifts: describeTakeoverShifts({
          before,
          after,
          tagsOf: (itemId) => (itemId === "u" ? ["優先"] : []),
        }),
      };
    };
    return {
      before: before.map((visit) => visit.key).join(" "),
      keep: of("keep"),
      reorder: of("reorder"),
    };
  };

  it.each(["free", "grouped"] as const)(
    "does not change where the visit does not move (the later phases %s)",
    (later) => {
      // A postponed visit comes in: it is gone to after U on both sides.
      const counted = turns(["x"], later);
      expect(counted.before).toBe("A B U P");
      for (const method of ["keep", "reorder"] as const) {
        const { after, shifts } = counted[method];
        expect(after.startsWith("A B U ")).toBe(true);
        expect(shifts.entries).toEqual([
          { itemId: "u", tag: "優先", before: 3, after: 3 },
        ]);
        expect(shifts.summaries).toEqual([
          { tag: "優先", count: 1, later: 0, earlier: 0, most: 0, entering: 0 },
        ]);
      }
      // In the list itself U stays behind the visit it followed (method A).
      expect(counted.keep.list.startsWith("A U B ")).toBe(true);
    },
  );

  it("comes later by the visits of its phase that are taken over", () => {
    // Y is not postponed: it is gone to before U, which the map cannot place.
    const counted = turns(["y"], "free");
    expect(counted.before).toBe("A B U P");
    expect(counted.keep.after).toBe("A Y B U P");
    expect(counted.keep.shifts.entries).toEqual([
      { itemId: "u", tag: "優先", before: 3, after: 4 },
    ]);
  });

  it("is counted in the order of the list where the phases are not followed", () => {
    const counted = turns(["x"], undefined);
    expect(counted.before).toBe("A U B P");
    expect(counted.keep.after.startsWith("A U B ")).toBe(true);
    expect(counted.keep.shifts.entries).toEqual([
      { itemId: "u", tag: "優先", before: 2, after: 2 },
    ]);
  });
});

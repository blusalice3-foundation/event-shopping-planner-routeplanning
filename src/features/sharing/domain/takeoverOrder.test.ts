import { describe, expect, it } from "vitest";
import type { WalkCell, WalkGrid } from "./takeoverDistances";
import {
  describeTakeoverShifts,
  planTakeoverOrders,
  takeoverOrderItemIds,
  takeoverTagsOf,
  type TakeoverOrderInput,
  type TakeoverOrderPlan,
  type TakeoverOrderVisit,
} from "./takeoverOrder";

/**
 * A hall of one row of spaces above one aisle: from the space of column x to
 * the space of column y it is |x - y| + 2 steps (down, along, up), and 1 step
 * between two spaces side by side. From the aisle of column x to the space of
 * column y it is |x - y| + 1.
 */
const COLS = 14;
const hall: WalkGrid = {
  maxRow: 2,
  maxCol: COLS,
  passable: new Uint8Array(2 * COLS).fill(1).fill(0, 0, COLS),
};
const space = (col: number): WalkCell => ({ row: 1, col });
const aisle = (col: number): WalkCell => ({ row: 2, col });
const visit = (
  key: string,
  col: number | null,
  patch: Partial<TakeoverOrderVisit> = {},
): TakeoverOrderVisit => ({
  key,
  group: "g",
  cell: col === null ? null : space(col),
  done: false,
  taken: false,
  itemIds: [key],
  ...patch,
});
const taken = (
  key: string,
  col: number | null,
  patch: Partial<TakeoverOrderVisit> = {},
): TakeoverOrderVisit => visit(key, col, { taken: true, ...patch });
const input = (patch: Partial<TakeoverOrderInput>): TakeoverOrderInput => ({
  groups: ["g"],
  own: [],
  taken: [],
  start: aisle(1),
  ...patch,
});
const keys = (plan: TakeoverOrderPlan): string =>
  plan.visits.map((entry) => entry.key).join(" ");
const plans = (patch: Partial<TakeoverOrderInput>) =>
  planTakeoverOrders(input(patch), hall);

describe("planTakeoverOrders: keep (method A)", () => {
  it("puts each taken visit where the way grows least", () => {
    const { keep } = plans({
      own: [visit("A", 2), visit("B", 6), visit("C", 10)],
      taken: [taken("X", 4), taken("Y", 8)],
    });
    expect(keys(keep)).toBe("A X B Y C");
    // 2 from the aisle to A, then 4 for each of the four legs.
    expect(keep.steps).toBe(18);
    expect(keep.unreached).toBe(0);
    expect(keep.settled).toBe(true);
  });

  it("keeps the order of the list, also where another would be shorter", () => {
    const { keep } = plans({
      own: [visit("C", 10), visit("B", 6), visit("A", 2)],
      taken: [taken("X", 4)],
      start: aisle(12),
    });
    expect(keys(keep)).toBe("C B X A");
  });

  it("keeps the order the paused member had the taken visits in", () => {
    const { keep } = plans({
      own: [visit("A", 2), visit("B", 6), visit("C", 10)],
      taken: [taken("Y", 8), taken("X", 4)],
    });
    const order = keep.visits.map((entry) => entry.key);
    expect(order.filter((key) => "ABC".includes(key)).join("")).toBe("ABC");
    expect(order.indexOf("Y")).toBeLessThan(order.indexOf("X"));
    // The shortest of the orders that keep both: 24 steps.
    expect(keep.steps).toBe(24);
  });

  it("finds the shortest mix where one visit at a time would not", () => {
    // X alone is cheapest at the end; with Y after it, both belong up front.
    const { keep } = plans({
      own: [visit("A", 7), visit("B", 8)],
      taken: [taken("X", 3), taken("Y", 4)],
      start: aisle(1),
    });
    expect(keys(keep)).toBe("X Y A B");
    expect(keep.steps).toBe(3 + 1 + 5 + 1);
  });

  it("takes an empty list and a takeover of nothing", () => {
    expect(keys(plans({ taken: [taken("Y", 8), taken("X", 4)] }).keep)).toBe(
      "Y X",
    );
    const none = plans({ own: [visit("A", 2), visit("B", 6)] }).keep;
    expect(keys(none)).toBe("A B");
    expect(none.steps).toBe(2 + 6);
  });
});

describe("planTakeoverOrders: reorder (method B)", () => {
  it("puts the visits of the list and the taken ones into a short way", () => {
    const { keep, reorder } = plans({
      own: [visit("C", 10), visit("B", 6), visit("A", 2)],
      taken: [taken("Y", 8), taken("X", 4)],
    });
    expect(keys(reorder)).toBe("A X B Y C");
    expect(reorder.steps).toBe(18);
    expect(reorder.steps).toBeLessThan(keep.steps);
    expect(reorder.settled).toBe(true);
  });

  it("exchanges where the nearest first is not the shortest", () => {
    // Nearest first: P, Q, R (2 + 5 + 11 = 18). Shorter: Q, P, R (16).
    const { reorder } = plans({
      own: [visit("P", 6), visit("R", 12)],
      taken: [taken("Q", 3)],
      start: aisle(5),
    });
    expect(keys(reorder)).toBe("Q P R");
    expect(reorder.steps).toBe(16);
  });

  it("stops at the time it is given, with every visit in the order", () => {
    let time = 0;
    const { reorder } = planTakeoverOrders(
      input({
        own: [visit("P", 6), visit("R", 12)],
        taken: [taken("Q", 3)],
        start: aisle(5),
      }),
      hall,
      // The clock is past the time at the first look.
      { now: () => (time += 10), budgetMs: 5 },
    );
    expect(reorder.settled).toBe(false);
    expect(keys(reorder)).toBe("P Q R");
  });
});

describe("planTakeoverOrders: both", () => {
  it("leaves a visit that is dealt with at its place", () => {
    const list = {
      own: [
        visit("D1", 12, { done: true }),
        visit("B", 6),
        visit("D2", 13, { done: true }),
        visit("A", 2),
      ],
      taken: [taken("X", 4)],
    };
    expect(keys(plans({ ...list, start: aisle(8) }).keep)).toBe("D1 B D2 X A");
    const { reorder } = plans(list);
    expect(keys(reorder)).toBe("D1 A D2 X B");
    // Not walked to: 2 + 4 + 4 from the aisle.
    expect(reorder.steps).toBe(10);
  });

  it("puts the taken visit first where two orders are as short", () => {
    const { keep } = plans({
      own: [visit("B", 6), visit("A", 2)],
      taken: [taken("X", 4)],
    });
    // X B A and B X A are 14 steps both.
    expect(keys(keep)).toBe("X B A");
    expect(keep.steps).toBe(14);
  });

  it("puts a taken visit without a place last in its group", () => {
    const result = plans({
      own: [visit("A", 2), visit("B", 6)],
      taken: [taken("N", null), taken("X", 4)],
    });
    expect(keys(result.keep)).toBe("A X B N");
    expect(keys(result.reorder)).toBe("A X B N");
    expect(result.keep.steps).toBe(10);
  });

  it("handles a visit of the list without a place", () => {
    const result = plans({
      own: [visit("B", 6), visit("N", null), visit("A", 2)],
      taken: [taken("X", 4)],
      start: aisle(8),
    });
    // Kept: behind the visit it followed. Reordered: after the measured ones.
    expect(keys(result.keep)).toBe("B N X A");
    expect(keys(result.reorder)).toBe("B X A N");
  });

  it("goes through the groups in the order given, each from the end of the last", () => {
    const own = [
      visit("A", 2, { group: "east" }),
      visit("B", 12, { group: "east" }),
    ];
    const west = [
      taken("X", 3, { group: "west" }),
      taken("Y", 10, { group: "west" }),
    ];
    const last = plans({ groups: ["east", "west"], own, taken: west });
    // East ends at B (column 12): the west begins with Y, which is near it.
    expect(keys(last.reorder)).toBe("A B Y X");
    expect(last.reorder.steps).toBe(2 + 12 + 4 + 9);
    // The paused member's order is kept all the same (method A).
    expect(keys(last.keep)).toBe("A B X Y");
    const first = plans({ groups: ["west", "east"], own, taken: west });
    expect(keys(first.reorder)).toBe("X Y B A");
    expect(keys(first.keep)).toBe("X Y A B");
  });

  it("adds a group that is not named after the named ones", () => {
    const result = plans({
      groups: ["east"],
      own: [visit("A", 2, { group: "east" })],
      taken: [taken("X", 4, { group: "west" })],
    });
    expect(keys(result.keep)).toBe("A X");
  });

  it("begins at the first visit when no start is known", () => {
    const result = plans({
      own: [visit("B", 6), visit("A", 2)],
      taken: [taken("X", 4)],
      start: null,
    });
    // The first leg is free: B first, then X and A on the way down.
    expect(keys(result.reorder)).toBe("B X A");
    expect(result.reorder.steps).toBe(8);
    expect(keys(result.keep)).toBe("B X A");
  });

  it("counts a leg without a way apart", () => {
    const walled: WalkGrid = {
      maxRow: 2,
      maxCol: 5,
      // Column 3 is a wall from top to bottom.
      passable: Uint8Array.from([0, 0, 0, 0, 0, 1, 1, 0, 1, 1]),
    };
    const result = planTakeoverOrders(
      input({
        own: [visit("A", 1), visit("B", 2)],
        taken: [taken("X", 5)],
        start: aisle(1),
      }),
      walled,
    );
    expect(keys(result.keep)).toBe("A B X");
    expect(result.keep.unreached).toBe(1);
    expect(result.keep.steps).toBe(1 + 1);
  });

  it("names the items in the order of the list after the takeover", () => {
    const { keep } = plans({
      own: [
        visit("A", 2, { itemIds: ["a1", "a2", "t9"] }),
        visit("B", 6, { itemIds: ["b1"] }),
      ],
      taken: [taken("X", 4, { itemIds: ["t1", "t2"] })],
    });
    expect(takeoverOrderItemIds(keep)).toEqual([
      "a1",
      "a2",
      "t9",
      "t1",
      "t2",
      "b1",
    ]);
  });

  it("orders a list of a hundred visits within its time", () => {
    const wide: WalkGrid = {
      maxRow: 2,
      maxCol: 220,
      passable: new Uint8Array(440).fill(1).fill(0, 0, 220),
    };
    // The list goes down the hall, the taken visits lie between its spaces.
    const own = Array.from({ length: 50 }, (_, i) =>
      visit(`o${i}`, 200 - i * 4),
    );
    const brought = Array.from({ length: 50 }, (_, i) =>
      taken(`t${i}`, 2 + i * 4),
    );
    const started = Date.now();
    const result = planTakeoverOrders(
      input({ own, taken: brought, start: aisle(1) }),
      wide,
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result.reorder.settled).toBe(true);
    expect(new Set(result.reorder.visits.map((entry) => entry.key)).size).toBe(
      100,
    );
    expect(result.keep.visits).toHaveLength(100);
    expect(result.reorder.steps).toBeLessThan(result.keep.steps);
  });
});

describe("the tags of an item's remarks", () => {
  it("reads 優先 and 委託無 as the lists' labels do", () => {
    expect(takeoverTagsOf("優先")).toEqual(["優先"]);
    expect(takeoverTagsOf("新刊 委託無 最優先")).toEqual(["優先", "委託無"]);
    expect(takeoverTagsOf("委託あり")).toEqual([]);
    expect(takeoverTagsOf(undefined)).toEqual([]);
  });
});

describe("describeTakeoverShifts", () => {
  const tags: Record<string, readonly ("優先" | "委託無")[]> = {
    a: ["優先"],
    c: ["優先", "委託無"],
    d: ["優先"],
    t: ["委託無"],
  };
  const shifts = (after: Array<{ done?: boolean; itemIds: string[] }>) =>
    describeTakeoverShifts({
      before: [
        { itemIds: ["a"] },
        { itemIds: ["b"] },
        { itemIds: ["c", "c2"] },
        { itemIds: ["d"] },
      ],
      after: after.map((entry) => ({ done: false, ...entry })),
      tagsOf: (itemId) => tags[itemId] ?? [],
    });

  it("counts the turns in visits that are still to be gone to", () => {
    const result = shifts([
      { itemIds: ["z"], done: true },
      { itemIds: ["a"] },
      { itemIds: ["x"] },
      { itemIds: ["t"] },
      { itemIds: ["b"] },
      { itemIds: ["d"] },
      { itemIds: ["c", "c2"] },
    ]);
    expect(result.entries).toEqual([
      { itemId: "a", tag: "優先", before: 1, after: 1 },
      { itemId: "t", tag: "委託無", before: null, after: 3 },
      { itemId: "d", tag: "優先", before: 4, after: 5 },
      { itemId: "c", tag: "優先", before: 3, after: 6 },
      { itemId: "c", tag: "委託無", before: 3, after: 6 },
    ]);
    expect(result.summaries).toEqual([
      { tag: "優先", count: 3, later: 2, earlier: 0, most: 3, entering: 0 },
      { tag: "委託無", count: 1, later: 1, earlier: 0, most: 3, entering: 1 },
    ]);
  });

  it("tells an item that comes earlier, and leaves out a tag nobody has", () => {
    const result = shifts([
      { itemIds: ["d"] },
      { itemIds: ["a"] },
      { itemIds: ["b"] },
    ]);
    expect(result.summaries).toEqual([
      { tag: "優先", count: 2, later: 1, earlier: 1, most: 1, entering: 0 },
    ]);
    expect(shifts([{ itemIds: ["b"] }]).summaries).toEqual([]);
  });
});

describe("planTakeoverOrders: the postponed and the late phase (SHR-DEC-226)", () => {
  const postponed = { phases: ["postponed"] as const };
  const late = { phases: ["late"] as const };
  const walked = (plan: TakeoverOrderPlan): string =>
    plan.walk.map((entry) => entry.key).join(" ");

  it("goes to the postponed visits after the others, then to the late ones", () => {
    const { keep, reorder } = plans({
      own: [visit("A", 2), visit("P", 4, postponed), visit("B", 6)],
      taken: [taken("X", 8), taken("Q", 10, postponed), taken("L", 12, late)],
      later: "free",
    });
    for (const plan of [keep, reorder]) {
      // The postponed and the late ones close the group, the list's own too.
      expect(keys(plan)).toBe("A B X Q P L");
      expect(walked(plan)).toBe("A B X Q P L");
      // 2 + 6 + 4; from X: 4 to Q, 8 on to P; from P: 10 to L.
      expect(plan.legs).toEqual({ normal: 12, postponed: 12, late: 10 });
      expect(plan.steps).toBe(34);
    }
  });

  it("does not look at the phases without `later`", () => {
    const { keep } = plans({
      own: [visit("A", 2), visit("P", 4, postponed), visit("B", 6)],
    });
    expect(keys(keep)).toBe("A P B");
    expect(walked(keep)).toBe("A P B");
    expect(keep.legs).toBeUndefined();
  });

  it("goes through a later phase across the groups (`free`) or group by group (`grouped`)", () => {
    const list = {
      groups: ["g1", "g2"],
      own: [
        visit("A", 2, { group: "g1" }),
        visit("P", 3, { group: "g1", ...postponed }),
        visit("B", 10, { group: "g2" }),
        visit("R", 12, { group: "g2", ...postponed }),
      ],
    };
    const free = plans({ ...list, later: "free" }).reorder;
    // In the list, a visit stays in its group either way.
    expect(keys(free)).toBe("A P B R");
    // From B: 4 to R, then 11 back to P.
    expect(walked(free)).toBe("A B R P");
    expect(free.legs).toEqual({ normal: 12, postponed: 15, late: 0 });
    // How many visits each phase goes to: none is late.
    expect(free.stops).toEqual({ normal: 2, postponed: 2, late: 0 });

    const grouped = plans({ ...list, later: "grouped" }).reorder;
    expect(keys(grouped)).toBe("A P B R");
    // From B: 9 back to P, then 11 to R.
    expect(walked(grouped)).toBe("A B P R");
    expect(grouped.legs).toEqual({ normal: 12, postponed: 20, late: 0 });
  });

  it("walks to a visit with items of two phases in each of them", () => {
    const { reorder } = plans({
      own: [
        visit("M", 4, { phases: ["normal", "postponed"] }),
        visit("A", 8),
        visit("P", 11, postponed),
      ],
      later: "free",
    });
    // It stands with the first of its phases.
    expect(keys(reorder)).toBe("M A P");
    expect(walked(reorder)).toBe("M A P M");
    // 4 + 6; from A: 5 to P, 9 back to M.
    expect(reorder.legs).toEqual({ normal: 10, postponed: 14, late: 0 });
  });

  it("passes a visit of an earlier phase where the list has it (`grouped`)", () => {
    const { keep } = plans({
      own: [
        visit("M", 4, { phases: ["normal", "postponed"] }),
        visit("A", 8),
        visit("P", 11, postponed),
      ],
      later: "grouped",
    });
    expect(walked(keep)).toBe("M A M P");
    // 4 + 6; from A: 6 back to M, 9 on to P.
    expect(keep.legs).toEqual({ normal: 10, postponed: 15, late: 0 });
  });

  it("leaves a visit that is dealt with in its place", () => {
    const { keep } = plans({
      own: [
        visit("A", 2),
        visit("D", 4, { done: true }),
        visit("P", 6, postponed),
        visit("B", 8),
      ],
      later: "free",
    });
    expect(keys(keep)).toBe("A D B P");
    expect(walked(keep)).toBe("A B P");
  });

  it("puts a visit without a place last in the block of its phase", () => {
    const { keep, reorder } = plans({
      own: [visit("A", 2)],
      taken: [
        taken("U", null, postponed),
        taken("Q", 6, postponed),
        taken("L", 9, late),
      ],
      later: "free",
    });
    for (const plan of [keep, reorder]) {
      expect(keys(plan)).toBe("A Q U L");
      expect(walked(plan)).toBe("A Q L");
    }
  });
});

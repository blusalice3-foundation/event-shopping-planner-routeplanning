import { describe, expect, it } from "vitest";
import type { WalkCell, WalkGrid } from "./walkDistances";
import { orderStopsByWalk, shortenWalk } from "./walkOrder";

/**
 * One row of spaces above one aisle: from the space of column x to the space
 * of column y it is |x - y| + 2 steps, and 1 step between two spaces side by
 * side. From the aisle of column x to the space of column y it is
 * |x - y| + 1.
 */
const COLS = 14;
const grid: WalkGrid = {
  maxRow: 2,
  maxCol: COLS,
  passable: new Uint8Array(2 * COLS).fill(1).fill(0, 0, COLS),
};
const space = (col: number): WalkCell => ({ row: 1, col });
const aisle = (col: number): WalkCell => ({ row: 2, col });
const stop = (key: string, col: number | null) => ({
  key,
  cell: col === null ? null : space(col),
});

describe("shortenWalk", () => {
  const line = (from: number, to: number) => Math.abs(from - to);

  it("goes to the nearest first, then turns stretches round while that is shorter", () => {
    // Nearest first from 5 gives 6 4 3 9 (1 + 2 + 1 + 6); 3 4 6 9 is 8.
    const { route, settled } = shortenWalk([9, 3, 6, 4], 5, (at) => at, line);
    expect(route).toEqual([3, 4, 6, 9]);
    expect(settled).toBe(true);
  });

  it("gives what it has when the time is up", () => {
    const { route, settled } = shortenWalk(
      [9, 3, 6, 4],
      5,
      (at) => at,
      line,
      () => true,
    );
    expect(route).toEqual([6, 4, 3, 9]);
    expect(settled).toBe(false);
  });

  it("takes nothing, and one stop", () => {
    expect(shortenWalk([], 0, (at: number) => at, line)).toEqual({
      route: [],
      settled: true,
    });
    expect(shortenWalk([7], 0, (at) => at, line).route).toEqual([7]);
  });
});

describe("orderStopsByWalk", () => {
  it("orders the stops by the way from where the user is", () => {
    const stops = [stop("P", 3), stop("Q", 5), stop("R", 12)];
    expect(orderStopsByWalk({ grid, start: aisle(13), stops })).toEqual({
      keys: ["R", "Q", "P"],
      settled: true,
    });
    expect(orderStopsByWalk({ grid, start: aisle(1), stops }).keys).toEqual([
      "P",
      "Q",
      "R",
    ]);
  });

  it("puts the stops the map has no place for behind, in the order given", () => {
    expect(
      orderStopsByWalk({
        grid,
        start: aisle(13),
        stops: [stop("U", null), stop("P", 3), stop("V", null), stop("R", 12)],
      }).keys,
    ).toEqual(["R", "P", "U", "V"]);
  });

  it("starts wherever the way is short where no start is known, and names a stop once", () => {
    expect(
      orderStopsByWalk({
        grid,
        start: null,
        stops: [stop("Q", 5), stop("R", 12), stop("Q", 5), stop("P", 3)],
      }).keys,
    ).toEqual(["P", "Q", "R"]);
    expect(orderStopsByWalk({ grid, start: null, stops: [] })).toEqual({
      keys: [],
      settled: true,
    });
  });

  it("says when the time ran out", () => {
    let time = 0;
    const result = orderStopsByWalk({
      grid,
      start: aisle(6),
      stops: [stop("A", 10), stop("B", 4), stop("C", 7), stop("D", 5)],
      now: () => time++,
      budgetMs: 1,
    });
    expect(result.settled).toBe(false);
    expect([...result.keys].sort()).toEqual(["A", "B", "C", "D"]);
  });
});

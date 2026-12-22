import { describe, expect, it } from "vitest";
import type { CellData, DayMapData } from "../../../types/map";
import {
  buildWalkGrid,
  measureWalkDistances,
  type WalkCell,
  type WalkGrid,
} from "./takeoverDistances";

/**
 * A map drawn in text: `.` can be walked on, `#` is a wall, a letter is a
 * space (which cannot be crossed).
 */
const drawn = (
  rows: string[],
): { grid: WalkGrid; at: (letter: string) => WalkCell } => {
  const maxRow = rows.length;
  const maxCol = rows[0]!.length;
  const passable = new Uint8Array(maxRow * maxCol);
  const letters = new Map<string, WalkCell>();
  rows.forEach((line, r) =>
    [...line].forEach((char, c) => {
      passable[r * maxCol + c] = char === "." ? 1 : 0;
      if (char !== "." && char !== "#")
        letters.set(char, { row: r + 1, col: c + 1 });
    }),
  );
  return { grid: { maxRow, maxCol, passable }, at: (l) => letters.get(l)! };
};
const between = (rows: string[], from: string, to: string): number | null => {
  const { grid, at } = drawn(rows);
  return measureWalkDistances(grid, [at(from), at(to)]).between(0, 1);
};

describe("measureWalkDistances", () => {
  it("counts the steps from a space to a space", () => {
    expect(between(["a...b"], "a", "b")).toBe(4);
    expect(between(["ab"], "a", "b")).toBe(1);
    expect(between(["a", ".", "b"], "a", "b")).toBe(2);
  });

  it("goes round a wall", () => {
    expect(between(["a.#.b", "....."], "a", "b")).toBe(6);
  });

  it("does not cross a space", () => {
    expect(between(["a.c.b"], "a", "b")).toBeNull();
    expect(between(["a.c.b"], "a", "c")).toBe(2);
    expect(between(["a.c.b", "....."], "a", "b")).toBe(6);
  });

  it("finds no way through a wall, and none to a cell off the map", () => {
    expect(between(["a.#.b"], "a", "b")).toBeNull();
    const { grid, at } = drawn(["a..."]);
    const distances = measureWalkDistances(grid, [
      at("a"),
      { row: 9, col: 9 },
      { row: 0, col: 1 },
    ]);
    expect(distances.between(0, 1)).toBeNull();
    expect(distances.between(2, 0)).toBeNull();
    expect(distances.between(0, 7)).toBeNull();
  });

  it("measures the same in both directions, and nothing to itself", () => {
    const { grid, at } = drawn(["a.#b.", "..#..", ".....", "c...."]);
    const distances = measureWalkDistances(grid, [at("a"), at("b"), at("c")]);
    for (const [from, to] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const)
      expect(distances.between(from, to)).toBe(distances.between(to, from));
    expect(distances.between(0, 1)).toBe(7);
    expect(distances.between(0, 2)).toBe(3);
    expect(distances.between(1, 1)).toBe(0);
  });

  it("starts from a free cell as well", () => {
    const { grid, at } = drawn(["#a#", "..."]);
    const distances = measureWalkDistances(grid, [{ row: 2, col: 3 }, at("a")]);
    expect(distances.between(0, 1)).toBe(2);
  });

  it("stands a long distance in where there is no way", () => {
    const { grid, at } = drawn(["a.#.b", "..#.."]);
    const distances = measureWalkDistances(grid, [at("a"), at("b")]);
    expect(distances.between(0, 1)).toBeNull();
    // Longer than any way of a map of this size.
    expect(distances.cost(0, 1)).toBeGreaterThan(2 * 5);
    expect(distances.cost(0, 0)).toBe(0);
  });
});

describe("buildWalkGrid", () => {
  const cell = (
    row: number,
    col: number,
    value: CellData["value"],
    backgroundColor: string | null = null,
  ): CellData => ({
    row,
    col,
    value,
    backgroundColor,
    borders: { top: null, right: null, bottom: null, left: null },
  });
  const map = (cells: CellData[]): DayMapData => ({
    maxRow: 2,
    maxCol: 3,
    blocks: [],
    mergedCells: [],
    cells,
  });

  it("reads the cells as the routes of the map do", () => {
    const grid = buildWalkGrid(
      map([
        cell(1, 1, 12),
        cell(1, 2, "34"),
        cell(1, 3, "通路"),
        cell(2, 1, null, "#000000"),
        cell(2, 2, null, "#FFFFFF"),
        // Off the map: left out.
        cell(5, 5, 1),
      ]),
    );
    expect(grid.maxRow).toBe(2);
    expect(grid.maxCol).toBe(3);
    // A number is a space, a filled cell a wall; a cell without an entry is
    // free.
    expect([...grid.passable]).toEqual([0, 0, 1, 0, 1, 1]);
  });

  it("measures on the map it read", () => {
    const grid = buildWalkGrid(map([cell(1, 1, 1), cell(1, 3, 2)]));
    const distances = measureWalkDistances(grid, [
      { row: 1, col: 1 },
      { row: 1, col: 3 },
    ]);
    expect(distances.between(0, 1)).toBe(2);
  });
});

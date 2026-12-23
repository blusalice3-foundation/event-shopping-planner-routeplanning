/**
 * How far it is to walk between the spaces of a map: for the order in which
 * taken-over items are put into an execute list (design 20.6), and for the
 * order of the visits of the postponed and the late phase.
 *
 * The same cells can be walked on as for the routes the map draws
 * (`isPassableCellData`): a space (a cell with a number) and a filled cell
 * cannot be crossed, a space can only be the start or the end of a way. The
 * distance is the number of steps from cell to cell, up, down, left or right.
 * The routes the map draws also weigh turns and the room beside a wall, so
 * that their lines look right; a distance does not need that, and one flood
 * from a space gives the distances to every other space at once.
 */
import type { DayMapData } from "../types/map";
import { isPassableCellData } from "./pathfinding";

export interface WalkCell {
  row: number;
  col: number;
}

/** The cells of a map that can be walked on. Plain data: it goes to a worker. */
export interface WalkGrid {
  maxRow: number;
  maxCol: number;
  /** By cell, row by row (`(row - 1) * maxCol + col - 1`): 1 can be walked on. */
  passable: Uint8Array;
}

export function buildWalkGrid(mapData: DayMapData): WalkGrid {
  const maxRow = Math.max(0, Math.floor(mapData.maxRow));
  const maxCol = Math.max(0, Math.floor(mapData.maxCol));
  // A cell the sheet does not name is free, as for the routes of the map.
  const passable = new Uint8Array(maxRow * maxCol).fill(1);
  for (const cell of mapData.cells) {
    if (cell.row < 1 || cell.col < 1 || cell.row > maxRow || cell.col > maxCol)
      continue;
    passable[(cell.row - 1) * maxCol + cell.col - 1] = isPassableCellData(cell)
      ? 1
      : 0;
  }
  return { maxRow, maxCol, passable };
}

const inside = (grid: WalkGrid, cell: WalkCell): boolean =>
  cell.row >= 1 &&
  cell.col >= 1 &&
  cell.row <= grid.maxRow &&
  cell.col <= grid.maxCol;

/** The distances between cells, by their index in the list they were given in. */
export interface WalkDistances {
  /** In steps. Null: there is no way, or a cell is not on the map. */
  between(from: number, to: number): number | null;
  /**
   * In steps, for comparing orders: where there is no way, a distance longer
   * than any way of the map stands in, so that such a pair comes last.
   */
  cost(from: number, to: number): number;
}

/**
 * The distances between every two of `cells`: one flood from each of them.
 * A cell that cannot be walked on is reached from a free cell beside it, or
 * from the cell it starts from when the two touch.
 */
export function measureWalkDistances(
  grid: WalkGrid,
  cells: readonly WalkCell[],
): WalkDistances {
  const count = cells.length;
  const { maxRow, maxCol, passable } = grid;
  const size = maxRow * maxCol;
  const table = new Int32Array(count * count).fill(-1);
  const steps = new Int32Array(size);
  const queue = new Int32Array(size);
  const indexOf = (cell: WalkCell): number =>
    inside(grid, cell) ? (cell.row - 1) * maxCol + cell.col - 1 : -1;
  const targets = cells.map(indexOf);

  for (let from = 0; from < count; from++) {
    const source = targets[from]!;
    if (source < 0) continue;
    steps.fill(-1);
    steps[source] = 0;
    let head = 0;
    let tail = 0;
    queue[tail++] = source;
    while (head < tail) {
      const at = queue[head++]!;
      const next = steps[at]! + 1;
      const col = at % maxCol;
      // Up, down, left, right.
      if (at >= maxCol) {
        const to = at - maxCol;
        if (steps[to] === -1 && passable[to] === 1) {
          steps[to] = next;
          queue[tail++] = to;
        }
      }
      if (at + maxCol < size) {
        const to = at + maxCol;
        if (steps[to] === -1 && passable[to] === 1) {
          steps[to] = next;
          queue[tail++] = to;
        }
      }
      if (col > 0) {
        const to = at - 1;
        if (steps[to] === -1 && passable[to] === 1) {
          steps[to] = next;
          queue[tail++] = to;
        }
      }
      if (col < maxCol - 1) {
        const to = at + 1;
        if (steps[to] === -1 && passable[to] === 1) {
          steps[to] = next;
          queue[tail++] = to;
        }
      }
    }
    for (let to = 0; to < count; to++) {
      const target = targets[to]!;
      if (target < 0) continue;
      if (steps[target]! >= 0) {
        table[from * count + to] = steps[target]!;
        continue;
      }
      // A cell that cannot be walked on: the last step goes into it.
      let best = -1;
      const col = target % maxCol;
      const consider = (beside: number): void => {
        const reached = steps[beside]!;
        if (reached >= 0 && (best < 0 || reached + 1 < best))
          best = reached + 1;
      };
      if (target >= maxCol) consider(target - maxCol);
      if (target + maxCol < size) consider(target + maxCol);
      if (col > 0) consider(target - 1);
      if (col < maxCol - 1) consider(target + 1);
      table[from * count + to] = best;
    }
  }

  const far = (maxRow + maxCol) * 2 + 1;
  const between = (from: number, to: number): number | null => {
    if (from < 0 || to < 0 || from >= count || to >= count) return null;
    // The same way in both directions: the shorter of the two floods (they
    // differ only where a start cannot be walked on and its way out is not
    // the way in).
    const there = table[from * count + to]!;
    const back = table[to * count + from]!;
    if (there < 0) return back < 0 ? null : back;
    return back < 0 ? there : Math.min(there, back);
  };
  return {
    between,
    cost: (from, to) => between(from, to) ?? far,
  };
}

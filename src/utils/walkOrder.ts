/**
 * An order with a short way through places that are still to be gone to:
 * nearest first, then stretches of the order are turned round while that
 * makes the way shorter. Not always the shortest order there is.
 *
 * Used for the order a takeover brings into an execute list (method B,
 * design 20.6) and for the order of the visits of the postponed and the late
 * phase. Pure functions of plain data.
 */
import {
  measureWalkDistances,
  type WalkCell,
  type WalkGrid,
} from "./walkDistances";

/**
 * `stops` in an order with a short way from `from`.
 *
 * `at` gives the index of a stop for `cost`; `from` is the index the way
 * starts at. `expired` is asked between the passes of the exchanges: once it
 * says yes, the order reached so far is the answer, and `settled` is false.
 */
export function shortenWalk<T>(
  stops: readonly T[],
  from: number,
  at: (stop: T) => number,
  cost: (from: number, to: number) => number,
  expired: () => boolean = () => false,
): { route: T[]; settled: boolean } {
  const rest = [...stops];
  const route: T[] = [];
  let here = from;
  while (rest.length) {
    let pick = 0;
    let nearest = Infinity;
    rest.forEach((stop, index) => {
      const far = cost(here, at(stop));
      if (far < nearest) {
        nearest = far;
        pick = index;
      }
    });
    const [next] = rest.splice(pick, 1);
    route.push(next!);
    here = at(next!);
  }
  const count = route.length;
  const index = (position: number): number =>
    position < 0 ? from : at(route[position]!);
  let improved = count > 2 || (count === 2 && from >= 0);
  while (improved) {
    improved = false;
    for (let i = 0; i < count - 1; i++) {
      if (expired()) return { route, settled: false };
      for (let j = i + 1; j < count; j++) {
        // The stops from i to j are gone through the other way round.
        const head = index(i - 1);
        const tail = j + 1 < count;
        const was =
          cost(head, index(i)) + (tail ? cost(index(j), index(j + 1)) : 0);
        const would =
          cost(head, index(j)) + (tail ? cost(index(i), index(j + 1)) : 0);
        if (would < was) {
          for (let a = i, b = j; a < b; a++, b--)
            [route[a], route[b]] = [route[b]!, route[a]!];
          improved = true;
        }
      }
    }
  }
  return { route, settled: true };
}

export interface WalkStop {
  key: string;
  /** Its space on the map; null when the map has no place for it. */
  cell: WalkCell | null;
}

/** The longest the exchanges go on when a phase is put in order. */
export const WALK_ORDER_BUDGET_MS = 300;

/**
 * The keys of `stops` in the order they are gone to from `start`: those the
 * map has a place for in an order with a short way, the others behind them in
 * the order they were given in. Without a start, the way begins at whichever
 * stop comes first.
 */
export function orderStopsByWalk(input: {
  grid: WalkGrid;
  start: WalkCell | null;
  stops: readonly WalkStop[];
  now?: () => number;
  budgetMs?: number;
}): { keys: string[]; settled: boolean } {
  const now = input.now ?? (() => Date.now());
  const deadline = now() + (input.budgetMs ?? WALK_ORDER_BUDGET_MS);
  const cells: WalkCell[] = [];
  const start = input.start ? cells.push(input.start) - 1 : -1;
  const indexByKey = new Map<string, number>();
  const measured: WalkStop[] = [];
  const loose: WalkStop[] = [];
  for (const stop of input.stops) {
    if (indexByKey.has(stop.key)) continue;
    if (!stop.cell) {
      indexByKey.set(stop.key, -1);
      loose.push(stop);
      continue;
    }
    indexByKey.set(stop.key, cells.push(stop.cell) - 1);
    measured.push(stop);
  }
  const distances = measureWalkDistances(input.grid, cells);
  const { route, settled } = shortenWalk(
    measured,
    start,
    (stop) => indexByKey.get(stop.key)!,
    // From nowhere (no start is known), every first step is free.
    (from, to) => (from < 0 ? 0 : distances.cost(from, to)),
    () => now() >= deadline,
  );
  return {
    keys: [...route, ...loose].map((stop) => stop.key),
    settled,
  };
}

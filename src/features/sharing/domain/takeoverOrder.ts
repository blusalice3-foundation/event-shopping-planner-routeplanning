/**
 * The order in which the visits taken over from a paused member come into an
 * execute list (design 20.6; SHR-DEC-182, 193, 194, 208 to 211, 218).
 *
 * A visit is the items of one space. The list is gone through group by group
 * (hall and priority), and a visit never leaves its group. Two orders are
 * worked out:
 *
 * - `keep` (method A): the visits of the list keep their order, and the
 *   taken visits keep the order the paused member had them in. Of all the
 *   ways of mixing the two, the one with the shortest way to walk is taken.
 * - `reorder` (method B): the visits that are still to be gone to, the list's
 *   own and the taken ones, are put into an order with a short way: nearest
 *   first, then exchanged while an exchange makes the way shorter. Not always
 *   the shortest order there is.
 *
 * A visit all of whose items are dealt with keeps its place in the list, and
 * is not walked to. A visit the map has no place for is not measured: one of
 * the list stays where the order of the list has it (`keep`) or follows the
 * measured ones (`reorder`), a taken one comes last in its group.
 *
 * Pure functions of plain data: they run in a worker.
 */
import {
  measureWalkDistances,
  type WalkCell,
  type WalkGrid,
} from "./takeoverDistances";

export type TakeoverMethod = "keep" | "reorder";

export interface TakeoverOrderVisit {
  /** Tells the visits apart (hall, priority and space). */
  key: string;
  /** Hall and priority. */
  group: string;
  /** Its space on the map of the day; null when the map has no place for it. */
  cell: WalkCell | null;
  /** All of its items are dealt with (after the takeover). */
  done: boolean;
  /** Not in the list before the takeover. */
  taken: boolean;
  itemIds: readonly string[];
}

export interface TakeoverOrderInput {
  /** The groups in the order they are gone through after the takeover. */
  groups: readonly string[];
  /**
   * The visits of the list in the order the list shows them, each with the
   * taken items of its space.
   */
  own: readonly TakeoverOrderVisit[];
  /**
   * The visits the takeover brings into the list, in the order of the paused
   * member's list.
   */
  taken: readonly TakeoverOrderVisit[];
  /** Where the user is; null when that is not known. */
  start: WalkCell | null;
}

export interface TakeoverOrderPlan {
  method: TakeoverMethod;
  /** Every visit of the list after the takeover, in its order. */
  visits: TakeoverOrderVisit[];
  /**
   * The steps from the start through the visits that are still to be gone
   * to, in their order (those the map has a place for).
   */
  steps: number;
  /** The legs of that way no way was found for; `steps` leaves them out. */
  unreached: number;
  /** False: the time ran out while exchanges still made the way shorter. */
  settled: boolean;
}

export interface TakeoverOrderPlans {
  keep: TakeoverOrderPlan;
  reorder: TakeoverOrderPlan;
}

/** The longest the exchanges of `reorder` go on (design 20.6). */
export const TAKEOVER_REORDER_BUDGET_MS = 2000;

export interface TakeoverOrderOptions {
  now?: () => number;
  budgetMs?: number;
}

/** Both orders for one takeover. */
export function planTakeoverOrders(
  input: TakeoverOrderInput,
  grid: WalkGrid,
  options: TakeoverOrderOptions = {},
): TakeoverOrderPlans {
  const now = options.now ?? (() => Date.now());
  const deadline = now() + (options.budgetMs ?? TAKEOVER_REORDER_BUDGET_MS);

  // The cells that are measured: the start, then each visit to walk to.
  const cells: WalkCell[] = [];
  const indexByKey = new Map<string, number>();
  const start = input.start ? cells.push(input.start) - 1 : -1;
  for (const visit of [...input.own, ...input.taken])
    if (visit.cell && !visit.done && !indexByKey.has(visit.key))
      indexByKey.set(visit.key, cells.push(visit.cell) - 1);
  const distances = measureWalkDistances(grid, cells);
  const at = (visit: TakeoverOrderVisit): number =>
    visit.done ? -1 : (indexByKey.get(visit.key) ?? -1);
  /** From nowhere (no start is known), every first step is free. */
  const cost = (from: number, to: number): number =>
    from < 0 ? 0 : distances.cost(from, to);

  const groups = [...input.groups];
  for (const visit of [...input.own, ...input.taken])
    if (!groups.includes(visit.group)) groups.push(visit.group);
  const ofGroup = (
    visits: readonly TakeoverOrderVisit[],
    group: string,
  ): TakeoverOrderVisit[] => visits.filter((visit) => visit.group === group);

  /**
   * Method A: the two orders mixed, each kept, with the shortest way. By how
   * many visits of each are placed, and which of the two the last one is.
   */
  const mix = (
    own: readonly TakeoverOrderVisit[],
    taken: readonly TakeoverOrderVisit[],
    from: number,
  ): TakeoverOrderVisit[] => {
    const n = own.length;
    const k = taken.length;
    const width = k + 1;
    // [0]: the last placed is of the list; [1]: it is a taken one.
    const best = [0, 1].map(() =>
      new Float64Array((n + 1) * width).fill(Infinity),
    );
    const cameFrom = [0, 1].map(() => new Int8Array((n + 1) * width).fill(-1));
    best[0]![0] = 0;
    const last = (i: number, j: number, which: number): number =>
      which === 0 ? (i > 0 ? at(own[i - 1]!) : from) : at(taken[j - 1]!);
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= k; j++)
        for (let which = 0; which < 2; which++) {
          const so = best[which]![i * width + j]!;
          if (so === Infinity) continue;
          const here = last(i, j, which);
          if (i < n) {
            const next = so + cost(here, at(own[i]!));
            const cell = (i + 1) * width + j;
            if (next < best[0]![cell]!) {
              best[0]![cell] = next;
              cameFrom[0]![cell] = which;
            }
          }
          if (j < k) {
            const next = so + cost(here, at(taken[j]!));
            const cell = i * width + j + 1;
            if (next < best[1]![cell]!) {
              best[1]![cell] = next;
              cameFrom[1]![cell] = which;
            }
          }
        }
    const result: TakeoverOrderVisit[] = [];
    let i = n;
    let j = k;
    const end = n * width + k;
    // A tie ends with the list's own visit: the taken ones go in earlier.
    let which = best[1]![end]! < best[0]![end]! ? 1 : 0;
    if (n === 0) which = 1;
    if (k === 0) which = 0;
    while (i > 0 || j > 0) {
      const before = cameFrom[which]![i * width + j]!;
      if (which === 0) result.push(own[--i]!);
      else result.push(taken[--j]!);
      which = before;
    }
    return result.reverse();
  };

  let settled = true;
  /** Method B: nearest first, then exchanges while they shorten the way. */
  const shorten = (
    visits: readonly TakeoverOrderVisit[],
    from: number,
  ): TakeoverOrderVisit[] => {
    const rest = [...visits];
    const route: TakeoverOrderVisit[] = [];
    let here = from;
    while (rest.length) {
      let pick = 0;
      let nearest = Infinity;
      rest.forEach((visit, index) => {
        const far = cost(here, at(visit));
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
        if (now() >= deadline) {
          settled = false;
          return route;
        }
        for (let j = i + 1; j < count; j++) {
          // The visits from i to j are gone through the other way round.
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
    return route;
  };

  const plan = (method: TakeoverMethod): TakeoverOrderPlan => {
    settled = true;
    let here = start;
    let steps = 0;
    let unreached = 0;
    const visits: TakeoverOrderVisit[] = [];
    for (const group of groups) {
      const own = ofGroup(input.own, group);
      const taken = ofGroup(input.taken, group);
      const open = own.filter((visit) => !visit.done);
      const measured = open.filter((visit) => at(visit) >= 0);
      const placed = taken.filter((visit) => at(visit) >= 0);
      let sequence: TakeoverOrderVisit[];
      if (method === "keep") {
        sequence = mix(measured, placed, here);
        // A visit of the list without a place stays behind the visit it
        // followed.
        let anchor: TakeoverOrderVisit | null = null;
        let behind = 0;
        for (const visit of open) {
          if (at(visit) >= 0) {
            anchor = visit;
            behind = 0;
            continue;
          }
          const base = anchor ? sequence.indexOf(anchor) + 1 : 0;
          sequence.splice(base + behind, 0, visit);
          behind++;
        }
      } else {
        sequence = [
          ...shorten([...measured, ...placed], here),
          ...open.filter((visit) => at(visit) < 0),
        ];
      }
      sequence.push(...taken.filter((visit) => at(visit) < 0));

      // A visit that is dealt with keeps its place; the others fill the
      // places between, in their new order.
      const waiting = [...sequence];
      for (const visit of own)
        visits.push(visit.done ? visit : waiting.shift()!);
      visits.push(...waiting);

      for (const visit of sequence) {
        const to = at(visit);
        if (to < 0) continue;
        if (here >= 0) {
          const far = distances.between(here, to);
          if (far === null) unreached++;
          else steps += far;
        }
        here = to;
      }
    }
    return { method, visits, steps, unreached, settled };
  };

  return { keep: plan("keep"), reorder: plan("reorder") };
}

/** The item IDs of a plan, in the order of the list after the takeover. */
export const takeoverOrderItemIds = (
  plan: Pick<TakeoverOrderPlan, "visits">,
): string[] => plan.visits.flatMap((visit) => [...visit.itemIds]);

/** The remarks that mark an item as one to go to early (SHR-DEC-195). */
export const TAKEOVER_TAGS = ["優先", "委託無"] as const;
export type TakeoverTag = (typeof TAKEOVER_TAGS)[number];

/** The tags in an item's remarks: the same reading as the lists' labels. */
export const takeoverTagsOf = (remarks: string | undefined): TakeoverTag[] =>
  TAKEOVER_TAGS.filter((tag) => (remarks ?? "").includes(tag));

export interface TakeoverShiftEntry {
  itemId: string;
  tag: TakeoverTag;
  /**
   * Its turn before the takeover among the visits still to be gone to, from
   * 1. Null: the item comes in with the takeover, or its visit was dealt
   * with.
   */
  before: number | null;
  /** Its turn after the takeover, counted the same way. */
  after: number;
}

export interface TakeoverShiftSummary {
  tag: TakeoverTag;
  /** The items of the list with the tag. */
  count: number;
  later: number;
  earlier: number;
  /** The most turns one of them comes later by. */
  most: number;
  /** The items with the tag that come in with the takeover. */
  entering: number;
}

/**
 * How the turns of the items with a tag change with an order (SHR-DEC-183,
 * 195, 211): counted in visits, over the visits that are still to be gone to.
 */
export function describeTakeoverShifts(input: {
  /** The list before the takeover: its visits that are not dealt with. */
  before: ReadonlyArray<{ itemIds: readonly string[] }>;
  after: readonly Pick<TakeoverOrderVisit, "done" | "itemIds">[];
  /** The tags of an item that is still to be bought; none otherwise. */
  tagsOf(itemId: string): readonly TakeoverTag[];
}): { entries: TakeoverShiftEntry[]; summaries: TakeoverShiftSummary[] } {
  const turnBefore = new Map<string, number>();
  input.before.forEach((visit, index) => {
    for (const itemId of visit.itemIds) turnBefore.set(itemId, index + 1);
  });
  const entries: TakeoverShiftEntry[] = [];
  let turn = 0;
  for (const visit of input.after) {
    if (visit.done) continue;
    turn++;
    for (const itemId of visit.itemIds)
      for (const tag of input.tagsOf(itemId))
        entries.push({
          itemId,
          tag,
          before: turnBefore.get(itemId) ?? null,
          after: turn,
        });
  }
  const summaries = TAKEOVER_TAGS.flatMap((tag): TakeoverShiftSummary[] => {
    const tagged = entries.filter((entry) => entry.tag === tag);
    if (tagged.length === 0) return [];
    const moved = tagged.flatMap((entry) =>
      entry.before === null ? [] : [entry.after - entry.before],
    );
    return [
      {
        tag,
        count: moved.length,
        later: moved.filter((by) => by > 0).length,
        earlier: moved.filter((by) => by < 0).length,
        most: Math.max(0, ...moved),
        entering: tagged.length - moved.length,
      },
    ];
  });
  return { entries, summaries };
}

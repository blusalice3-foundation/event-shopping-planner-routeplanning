/**
 * The order in which the visits taken over from a paused member come into an
 * execute list (design 20.6; SHR-DEC-182, 193, 194, 208 to 211, 218, 226 to
 * 231).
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
 * With `later` set, the way follows the phases of the app: first every visit
 * with an item that is neither postponed nor late (group by group), then the
 * visits with a postponed item, then those with a late one. In its group a
 * visit stands with the first phase it has an item in, so that the postponed
 * and the late ones close the group; a visit with items of two phases is
 * walked to in each. `later` says how the later phases are gone through:
 * `free` in an order with a short way across the groups (what the app does
 * when it puts a phase in order as the phase begins), `grouped` group by
 * group in the order of the list.
 *
 * Pure functions of plain data: they run in a worker.
 */
import { shortenWalk } from "../../../utils/walkOrder";
import {
  measureWalkDistances,
  type WalkCell,
  type WalkGrid,
} from "./takeoverDistances";

export type TakeoverMethod = "keep" | "reorder";

/** The phases the app goes through a list in. */
export type TakeoverPhase = "normal" | "postponed" | "late";
export const TAKEOVER_PHASES: readonly TakeoverPhase[] = [
  "normal",
  "postponed",
  "late",
];
/** How the postponed and the late phase are gone through. */
export type TakeoverLaterPhases = "free" | "grouped";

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
  /**
   * The phases its items that are still to be bought are gone to in, in the
   * order of the phases. Left out: `normal`.
   */
  phases?: readonly TakeoverPhase[];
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
  /**
   * Set: the postponed and the late visits are gone to after the others
   * (SHR-DEC-226). Left out: the phases are not looked at.
   */
  later?: TakeoverLaterPhases;
}

export interface TakeoverOrderPlan {
  method: TakeoverMethod;
  /** Every visit of the list after the takeover, in its order. */
  visits: TakeoverOrderVisit[];
  /**
   * The visits the way goes through, in the order it does (those the map has
   * a place for). With `later`, a visit with items of two phases comes twice.
   */
  walk: TakeoverOrderVisit[];
  /**
   * The steps from the start through the visits that are still to be gone
   * to, in their order (those the map has a place for).
   */
  steps: number;
  /** With `later`: the steps of each phase; they add up to `steps`. */
  legs?: Record<TakeoverPhase, number>;
  /** With `later`: how many visits the way goes to in each phase. */
  stops?: Record<TakeoverPhase, number>;
  /** The legs of that way no way was found for; `steps` leaves them out. */
  unreached: number;
  /** False: the time ran out while exchanges still made the way shorter. */
  settled: boolean;
}

export interface TakeoverOrderPlans {
  keep: TakeoverOrderPlan;
  reorder: TakeoverOrderPlan;
}

/**
 * What works both orders out for a screen (`data/takeoverOrderClient.ts`
 * makes one). Named here so that the screens need not import `data`.
 */
export interface TakeoverOrderCalculator {
  calculate(
    input: TakeoverOrderInput,
    grid: WalkGrid,
  ): Promise<TakeoverOrderPlans>;
  /** Gives up what is running. */
  stop(): void;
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

  const later = input.later;
  const phasesOf = (visit: TakeoverOrderVisit): readonly TakeoverPhase[] =>
    later === undefined || !visit.phases?.length ? ["normal"] : visit.phases;
  /** The phase a visit stands with in its group. */
  const firstPhase = (visit: TakeoverOrderVisit): TakeoverPhase =>
    TAKEOVER_PHASES.find((phase) => phasesOf(visit).includes(phase))!;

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
    const result = shortenWalk(visits, from, at, cost, () => now() >= deadline);
    if (!result.settled) settled = false;
    return result.route;
  };

  /**
   * The visits of one group (and, with `later`, of one phase) in their order
   * from `from`: `own` are those of the list that are not dealt with, in the
   * order of the list; `taken` those the takeover brings.
   */
  const arrange = (
    method: TakeoverMethod,
    own: readonly TakeoverOrderVisit[],
    taken: readonly TakeoverOrderVisit[],
    from: number,
  ): TakeoverOrderVisit[] => {
    const measured = own.filter((visit) => at(visit) >= 0);
    const placed = taken.filter((visit) => at(visit) >= 0);
    let sequence: TakeoverOrderVisit[];
    if (method === "keep") {
      sequence = mix(measured, placed, from);
      // A visit of the list without a place stays behind the visit it
      // followed.
      let anchor: TakeoverOrderVisit | null = null;
      let behind = 0;
      for (const visit of own) {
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
        ...shorten([...measured, ...placed], from),
        ...own.filter((visit) => at(visit) < 0),
      ];
    }
    sequence.push(...taken.filter((visit) => at(visit) < 0));
    return sequence;
  };

  const plan = (method: TakeoverMethod): TakeoverOrderPlan => {
    settled = true;
    let here = start;
    let steps = 0;
    let unreached = 0;
    const legs: Record<TakeoverPhase, number> = {
      normal: 0,
      postponed: 0,
      late: 0,
    };
    const stops: Record<TakeoverPhase, number> = {
      normal: 0,
      postponed: 0,
      late: 0,
    };
    const walk: TakeoverOrderVisit[] = [];
    const go = (visit: TakeoverOrderVisit, phase: TakeoverPhase): void => {
      const to = at(visit);
      if (to < 0) return;
      stops[phase]++;
      if (here >= 0) {
        const far = distances.between(here, to);
        if (far === null) unreached++;
        else {
          steps += far;
          legs[phase] += far;
        }
      }
      here = to;
      walk.push(visit);
    };
    const open = (
      visits: readonly TakeoverOrderVisit[],
      group: string,
      phase: TakeoverPhase,
      taken: boolean,
    ): TakeoverOrderVisit[] =>
      visits.filter(
        (visit) =>
          visit.group === group &&
          // A taken visit that is dealt with still comes into the list.
          (taken || !visit.done) &&
          firstPhase(visit) === phase,
      );

    // By group and phase: the visits that stand there, in their order.
    const blocks = new Map<string, TakeoverOrderVisit[]>();
    const block = (group: string, phase: TakeoverPhase): TakeoverOrderVisit[] =>
      blocks.get(`${phase}\n${group}`) ?? [];
    for (const group of groups) {
      const sequence = arrange(
        method,
        open(input.own, group, "normal", false),
        open(input.taken, group, "normal", true),
        here,
      );
      blocks.set(`normal\n${group}`, sequence);
      for (const visit of sequence) go(visit, "normal");
    }
    if (later !== undefined)
      for (const phase of ["postponed", "late"] as const) {
        const earlier = TAKEOVER_PHASES.slice(
          0,
          TAKEOVER_PHASES.indexOf(phase),
        );
        if (later === "free") {
          // Every visit with an item of the phase, across the groups.
          const stops = [...input.own, ...input.taken].filter(
            (visit) => at(visit) >= 0 && phasesOf(visit).includes(phase),
          );
          const route = shorten(stops, here);
          for (const visit of route) go(visit, phase);
          for (const group of groups) {
            const own = open(input.own, group, phase, false);
            const taken = open(input.taken, group, phase, true);
            blocks.set(`${phase}\n${group}`, [
              ...route.filter(
                (visit) => own.includes(visit) || taken.includes(visit),
              ),
              ...own.filter((visit) => at(visit) < 0),
              ...taken.filter((visit) => at(visit) < 0),
            ]);
          }
          continue;
        }
        for (const group of groups) {
          // The visits of an earlier phase with an item of this one are
          // passed where the list has them.
          for (const before of earlier)
            for (const visit of block(group, before))
              if (phasesOf(visit).includes(phase)) go(visit, phase);
          const sequence = arrange(
            method,
            open(input.own, group, phase, false),
            open(input.taken, group, phase, true),
            here,
          );
          blocks.set(`${phase}\n${group}`, sequence);
          for (const visit of sequence) go(visit, phase);
        }
      }

    const visits: TakeoverOrderVisit[] = [];
    for (const group of groups) {
      // A visit that is dealt with keeps its place; the others fill the
      // places between, in their new order.
      const waiting = TAKEOVER_PHASES.flatMap((phase) => block(group, phase));
      for (const visit of input.own) {
        if (visit.group !== group) continue;
        visits.push(visit.done ? visit : waiting.shift()!);
      }
      visits.push(...waiting);
    }
    return {
      method,
      visits,
      walk,
      steps,
      ...(later === undefined ? {} : { legs, stops }),
      unreached,
      settled,
    };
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

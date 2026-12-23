/**
 * What the screen that takes a list over hands to the calculation of the
 * order (design 20.6), from this device's execute list of the day and the
 * items that were chosen: the visits, the groups (hall and priority) in the
 * order they are gone through, and the place the way starts at.
 */
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import type { WalkCell } from "./takeoverDistances";
import {
  TAKEOVER_PHASES,
  type TakeoverLaterPhases,
  type TakeoverMethod,
  type TakeoverOrderInput,
  type TakeoverOrderPlan,
  type TakeoverOrderVisit,
  type TakeoverPhase,
} from "./takeoverOrder";

type Places = Pick<ExternalRoutePlaces, "visits" | "keys">;

/**
 * The groups of the list in the order the list goes through them, and the
 * groups the chosen items bring in (in the order of the paused member's
 * list): those come last until the user says otherwise (SHR-DEC-218).
 */
export function describeTakeoverGroups(
  places: Places,
  chosen: readonly string[],
): { own: string[]; fresh: string[] } {
  const own: string[] = [];
  for (const visit of places.visits)
    if (!own.includes(visit.group)) own.push(visit.group);
  const fresh: string[] = [];
  for (const itemId of chosen) {
    const group = places.keys.get(itemId)?.group;
    if (group !== undefined && !own.includes(group) && !fresh.includes(group))
      fresh.push(group);
  }
  return { own, fresh };
}

/**
 * The order of the groups after the takeover: the list's own in their order,
 * each new one at the place the user gave it (`turns`: by group, the number
 * of groups that are gone through before it), otherwise last.
 */
export function arrangeTakeoverGroups(
  groups: { own: readonly string[]; fresh: readonly string[] },
  turns: ReadonlyMap<string, number>,
): string[] {
  const result = [...groups.own];
  for (const group of groups.fresh) {
    const turn = turns.get(group);
    result.splice(
      turn === undefined
        ? result.length
        : Math.max(0, Math.min(result.length, turn)),
      0,
      group,
    );
  }
  return result;
}

/**
 * A new group goes one turn earlier (`by` -1) or later (+1) in `arranged`;
 * the answer is what `arrangeTakeoverGroups` is told to make that order. The
 * list's own groups keep their order among themselves: only a new group is
 * moved.
 */
export function moveTakeoverGroup(
  groups: { own: readonly string[]; fresh: readonly string[] },
  arranged: readonly string[],
  group: string,
  by: -1 | 1,
): Map<string, number> {
  const next = [...arranged];
  const from = next.indexOf(group);
  const to = from + by;
  if (groups.fresh.includes(group) && from >= 0 && to >= 0 && to < next.length)
    [next[from], next[to]] = [next[to]!, next[from]!];
  const turns = new Map<string, number>();
  groups.fresh.forEach((entry, index) => {
    const at = next.indexOf(entry);
    if (at < 0) return;
    // What stands in the order by the time `entry` is put in.
    const there = new Set([...groups.own, ...groups.fresh.slice(0, index)]);
    turns.set(entry, next.slice(0, at).filter((one) => there.has(one)).length);
  });
  return turns;
}

/** The visits of the list and of the takeover, for the calculation. */
export function buildTakeoverOrderInput(input: {
  places: Places;
  /** The chosen items, in the order of the paused member's list. */
  chosen: readonly string[];
  groups: readonly string[];
  cellOf(itemId: string): WalkCell | null;
  /** Whether nothing of the item is left to buy. */
  settled(itemId: string): boolean;
  start: WalkCell | null;
  /**
   * Set: the postponed and the late visits are gone to after the others
   * (SHR-DEC-226); `phaseOf` then names the phase an item is gone to in.
   */
  later?: TakeoverLaterPhases;
  phaseOf?(itemId: string): TakeoverPhase;
}): TakeoverOrderInput {
  const { places, chosen, cellOf, settled } = input;
  const phased = input.later !== undefined && input.phaseOf !== undefined;
  /** The phases of the items that are still to be bought. */
  const phasesOf = (
    itemIds: readonly string[],
  ): { phases?: TakeoverPhase[] } => {
    if (!phased) return {};
    const found = new Set(
      itemIds
        .filter((itemId) => !settled(itemId))
        .map((itemId) => input.phaseOf!(itemId)),
    );
    return { phases: TAKEOVER_PHASES.filter((phase) => found.has(phase)) };
  };
  const cellOfVisit = (itemIds: readonly string[]): WalkCell | null => {
    for (const itemId of itemIds) {
      const cell = cellOf(itemId);
      if (cell) return cell;
    }
    return null;
  };
  const joining = new Map<string, string[]>();
  const brought = new Map<string, { group: string; itemIds: string[] }>();
  const ownKeys = new Set(places.visits.map((visit) => visit.key));
  const held = new Set(places.visits.flatMap((visit) => visit.itemIds));
  for (const itemId of chosen) {
    // The list holds it already (the user was going for it as well).
    if (held.has(itemId)) continue;
    const keys = places.keys.get(itemId);
    if (!keys) continue;
    if (ownKeys.has(keys.visit)) {
      joining.set(keys.visit, [...(joining.get(keys.visit) ?? []), itemId]);
      continue;
    }
    const visit = brought.get(keys.visit) ?? { group: keys.group, itemIds: [] };
    visit.itemIds.push(itemId);
    brought.set(keys.visit, visit);
  }
  const own = places.visits.map((visit): TakeoverOrderVisit => {
    const itemIds = [...visit.itemIds, ...(joining.get(visit.key) ?? [])];
    return {
      key: visit.key,
      group: visit.group,
      cell: cellOfVisit(itemIds),
      done: itemIds.every(settled),
      taken: false,
      itemIds,
      ...phasesOf(itemIds),
    };
  });
  const taken = [...brought].map(
    ([key, visit]): TakeoverOrderVisit => ({
      key,
      group: visit.group,
      cell: cellOfVisit(visit.itemIds),
      done: visit.itemIds.every(settled),
      taken: true,
      itemIds: visit.itemIds,
      ...phasesOf(visit.itemIds),
    }),
  );
  return {
    groups: input.groups,
    own,
    taken,
    start: input.start,
    ...(phased ? { later: input.later } : {}),
  };
}

/** The phase an item of a purchase state is gone to in. */
export const takeoverPhaseOf = (purchaseStatus: string): TakeoverPhase =>
  purchaseStatus === "Postpone"
    ? "postponed"
    : purchaseStatus === "Late"
      ? "late"
      : "normal";

/**
 * The visits in the order their turns are counted in (SHR-DEC-183): the order
 * of the list, or, where the phases are followed, phase by phase: the order
 * the way goes through the visits of the phase (each visit at its first
 * turn), then those of the phase the map has no place for, in the order of
 * the list. `takeoverTurnsBefore` counts the same way, so that a visit that
 * does not move keeps its turn.
 */
export function takeoverTurnVisits(
  plan: Pick<TakeoverOrderPlan, "visits" | "walk" | "legs">,
): TakeoverOrderVisit[] {
  if (!plan.legs) return plan.visits;
  const keys = new Set<string>();
  const walked = plan.walk.filter(
    (visit) => !keys.has(visit.key) && !!keys.add(visit.key),
  );
  const loose = plan.visits.filter(
    (visit) => !visit.done && !keys.has(visit.key),
  );
  /** The phase a visit is first gone to in: that of its first open item. */
  const first = (visit: TakeoverOrderVisit): TakeoverPhase =>
    visit.phases?.[0] ?? "normal";
  return TAKEOVER_PHASES.flatMap((phase) => [
    ...walked.filter((visit) => first(visit) === phase),
    ...loose.filter((visit) => first(visit) === phase),
  ]);
}

/**
 * The visits of the list before the takeover that are still to be gone to,
 * in the order their turns are counted in: the order of the list, or, where
 * the phases are followed, the visits of an earlier phase first. `placed`
 * (looked at where the phases are followed) says whether the map has a place
 * for a visit: in each phase those without one come after the others, as
 * `takeoverTurnVisits` has them. Left out: every visit has a place.
 */
export function takeoverTurnsBefore<T extends { itemIds: readonly string[] }>(
  visits: readonly T[],
  settled: (itemId: string) => boolean,
  phaseOf?: (itemId: string) => TakeoverPhase,
  placed: (visit: T) => boolean = () => true,
): T[] {
  const open = visits.filter((visit) => !visit.itemIds.every(settled));
  if (!phaseOf) return open;
  const first = (visit: T): number =>
    Math.min(
      ...visit.itemIds
        .filter((itemId) => !settled(itemId))
        .map((itemId) => TAKEOVER_PHASES.indexOf(phaseOf(itemId))),
    );
  return TAKEOVER_PHASES.flatMap((_, phase) => {
    const ofPhase = open.filter((visit) => first(visit) === phase);
    return [
      ...ofPhase.filter((visit) => placed(visit)),
      ...ofPhase.filter((visit) => !placed(visit)),
    ];
  });
}

/** Where the way starts, and how the screen came to it. */
export interface TakeoverStart {
  cell: WalkCell;
  /** The item whose space it is; null for a cell chosen on the map. */
  itemId: string | null;
  /**
   * `last`: where the user last changed a purchase (SHR-DEC-114); `first`:
   * the first visit that is still to be gone to; `picked`: chosen on the map.
   */
  source: "last" | "first" | "picked";
}

/**
 * The place the user is at, as far as the device can tell (SHR-DEC-209):
 * the space of the item whose purchase the user changed last, otherwise the
 * visit focus mode last recorded, otherwise the first visit of the list that
 * is still to be gone to. Null: none of them is on the map.
 */
export function estimateTakeoverStart(input: {
  places: Pick<ExternalRoutePlaces, "visits">;
  lastChangedItemId: string | null;
  lastChangedFocusKey: string | null;
  cellOf(itemId: string): WalkCell | null;
  settled(itemId: string): boolean;
}): TakeoverStart | null {
  const { places, cellOf } = input;
  const at = (
    itemIds: readonly string[],
    source: TakeoverStart["source"],
  ): TakeoverStart | null => {
    for (const itemId of itemIds) {
      const cell = cellOf(itemId);
      if (cell) return { cell, itemId, source };
    }
    return null;
  };
  if (input.lastChangedItemId !== null) {
    const found = at([input.lastChangedItemId], "last");
    if (found) return found;
  }
  if (input.lastChangedFocusKey !== null) {
    const visit = places.visits.find(
      (entry) => entry.focusKey === input.lastChangedFocusKey,
    );
    const found = visit ? at(visit.itemIds, "last") : null;
    if (found) return found;
  }
  for (const visit of places.visits) {
    if (visit.itemIds.every(input.settled)) continue;
    const found = at(visit.itemIds, "first");
    if (found) return found;
  }
  return null;
}

/** The method the user chose last on this device (RTO-ASM-13). */
export const TAKEOVER_METHOD_STORAGE_KEY =
  "__esp_internal__:sharing-takeover-method:v1";
export const DEFAULT_TAKEOVER_METHOD: TakeoverMethod = "keep";

/**
 * Where the two choices of the takeover screen are kept on a device. The
 * device's own store is handed in by `data/takeoverChoiceStorage.ts`; null
 * where there is none.
 */
export interface TakeoverChoiceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Whether the postponed and the late visits are gone to after the others,
 * as the user chose last on this device (SHR-DEC-228): yes where nothing
 * readable is kept.
 */
export const TAKEOVER_LATER_STORAGE_KEY =
  "__esp_internal__:sharing-takeover-later:v1";
export const DEFAULT_TAKEOVER_LATER = true;

export function readTakeoverLater(
  storage: TakeoverChoiceStorage | null,
): boolean {
  try {
    const raw = storage?.getItem(TAKEOVER_LATER_STORAGE_KEY) ?? null;
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { version?: unknown }).version === 1
    ) {
      const { value } = parsed as { value?: unknown };
      if (typeof value === "boolean") return value;
    }
  } catch {
    // Unreadable: as if nothing was kept.
  }
  return DEFAULT_TAKEOVER_LATER;
}

/** False when it could not be kept; the screen goes on all the same. */
export function writeTakeoverLater(
  value: boolean,
  storage: TakeoverChoiceStorage | null,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(
      TAKEOVER_LATER_STORAGE_KEY,
      JSON.stringify({ version: 1, value }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Method A where nothing readable is kept. */
export function readTakeoverMethod(
  storage: TakeoverChoiceStorage | null,
): TakeoverMethod {
  try {
    const raw = storage?.getItem(TAKEOVER_METHOD_STORAGE_KEY) ?? null;
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { version?: unknown }).version === 1
    ) {
      const { value } = parsed as { value?: unknown };
      if (value === "keep" || value === "reorder") return value;
    }
  } catch {
    // Unreadable: as if nothing was kept.
  }
  return DEFAULT_TAKEOVER_METHOD;
}

/** False when it could not be kept; the screen goes on all the same. */
export function writeTakeoverMethod(
  value: TakeoverMethod,
  storage: TakeoverChoiceStorage | null,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(
      TAKEOVER_METHOD_STORAGE_KEY,
      JSON.stringify({ version: 1, value }),
    );
    return true;
  } catch {
    return false;
  }
}

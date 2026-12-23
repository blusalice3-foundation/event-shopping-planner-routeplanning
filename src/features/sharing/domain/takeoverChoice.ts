/**
 * What the screen that takes a paused member's execute list over shows and
 * lets the user choose (SHR-TAKE-009, 010, 017): the items that are left,
 * hall by hall, which of them can be taken now, and which the user chose.
 * Pure functions of what `describeRemaining` (`takeovers.ts`) worked out.
 */
import { takeableItems, type MemberRemaining } from "./takeovers";

/**
 * `free`: can be taken now. `taken`: somebody has it already. `offered`: an
 * offer of the parties is open, and a takeover leaves the item out.
 */
export type TakeoverRowState = "free" | "taken" | "offered";

export interface TakeoverRow {
  itemId: string;
  state: TakeoverRowState;
  /** Who has the item; null unless `state` is `taken`. */
  takerUid: string | null;
}

/** The items of one hall that are left, in the order of the member's list. */
export interface TakeoverHall {
  /** Tells the halls apart; "" for the items without a hall. */
  key: string;
  name: string;
  rows: readonly TakeoverRow[];
  /** Of the rows: the items that can be taken now. */
  free: readonly string[];
  /** How many of the rows somebody has taken already. */
  taken: number;
}

export interface TakeoverChoice {
  /** In the order the member's list first comes to each hall. */
  halls: readonly TakeoverHall[];
  /** Every item that can be taken now, in the order of the member's list. */
  free: readonly string[];
}

/** The hall of an item, as the screen names it. */
export type TakeoverHallOf = (itemId: string) => { key: string; name: string };

/**
 * What is left of a member's list as the screen shows it to `uid`: hall by
 * hall, each item with whether `uid` can take it.
 */
export function describeTakeoverChoice(
  remaining: MemberRemaining,
  uid: string,
  hallOf: TakeoverHallOf,
): TakeoverChoice {
  const free = takeableItems(remaining, uid);
  const takeable = new Set(free);
  const halls = new Map<
    string,
    { key: string; name: string; rows: TakeoverRow[]; free: string[] }
  >();
  for (const itemId of remaining.left) {
    const { key, name } = hallOf(itemId);
    let hall = halls.get(key);
    if (!hall) {
      hall = { key, name, rows: [], free: [] };
      halls.set(key, hall);
    }
    const takerUid = remaining.takenBy.get(itemId) ?? null;
    const state: TakeoverRowState =
      takerUid !== null ? "taken" : takeable.has(itemId) ? "free" : "offered";
    hall.rows.push({ itemId, state, takerUid });
    if (state === "free") hall.free.push(itemId);
  }
  return {
    halls: [...halls.values()].map((hall) => ({
      ...hall,
      taken: hall.rows.filter((row) => row.state === "taken").length,
    })),
    free,
  };
}

/**
 * The items the user chose, in the order of the member's list. `selected` is
 * null until the user changes the choice: everything that can be taken is
 * chosen then. What can be taken no longer is not chosen, whatever was
 * selected.
 */
export const chosenTakeoverItems = (
  choice: Pick<TakeoverChoice, "free">,
  selected: ReadonlySet<string> | null,
): string[] =>
  selected === null
    ? [...choice.free]
    : choice.free.filter((itemId) => selected.has(itemId));

/** How much of `itemIds` is chosen: for a box that stands for several items. */
export function takeoverCheckState(
  itemIds: readonly string[],
  chosen: ReadonlySet<string>,
): "all" | "some" | "none" {
  const count = itemIds.filter((itemId) => chosen.has(itemId)).length;
  return count === 0 ? "none" : count === itemIds.length ? "all" : "some";
}

/**
 * The selection after a press on what stands for `itemIds` (one item, the
 * items of a hall or of a space on the map, or all of them): chosen as a
 * whole already, they are taken out; otherwise all of them are chosen. The
 * items that cannot be taken are left out.
 */
export function toggleTakeoverItems(
  choice: Pick<TakeoverChoice, "free">,
  selected: ReadonlySet<string> | null,
  itemIds: readonly string[],
): Set<string> {
  const next = new Set(chosenTakeoverItems(choice, selected));
  const takeable = new Set(choice.free);
  const pressed = itemIds.filter((itemId) => takeable.has(itemId));
  if (pressed.length === 0) return next;
  if (pressed.every((itemId) => next.has(itemId)))
    for (const itemId of pressed) next.delete(itemId);
  else for (const itemId of pressed) next.add(itemId);
  return next;
}

/**
 * What "元に戻す" depends on (SHR-DEC-222): the order of this device's execute
 * list of the day without the taken items, and the purchase states of the
 * list and of the taken items. While it reads the same as right after the
 * takeover, giving the taken items back leaves the list as it was before.
 */
export function takeoverUndoKey(
  routeItemIds: readonly string[],
  takenItemIds: readonly string[],
  purchaseStatus: (itemId: string) => string | null,
): string {
  const taken = new Set(takenItemIds);
  const state = (itemId: string): string =>
    `${itemId}=${purchaseStatus(itemId) ?? ""}`;
  return JSON.stringify([
    routeItemIds.filter((itemId) => !taken.has(itemId)).map(state),
    takenItemIds.map(state),
  ]);
}

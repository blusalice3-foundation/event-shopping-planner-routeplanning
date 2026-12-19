/**
 * Where a received item may be placed in the execute list of its day
 * (SHR-HAND-007, SHR-HAND-008; design 19.5). Pure: worked out from the list
 * as its visits, as the application tells them.
 *
 * An item is placed among the visits of its own hall and priority only
 * (SHR-DEC-086, kept by SHR-DEC-101): the lists and the smart insertion of
 * the map have the same rule.
 */

/** One visit of the list: the items of one space. */
export interface PlaceVisit {
  key: string;
  /** Hall and priority. */
  group: string;
  /** The key focus mode names the visit by. */
  focusKey: string;
  space: string;
  itemIds: readonly string[];
}

/** A visit of the list as the screen shows it, without the item to place. */
export interface PlaceRow extends PlaceVisit {
  /** The item may be placed next to this visit. */
  allowed: boolean;
}

/** A place the item can be put into. */
export interface PlaceSlot {
  /** The slot is in front of this row; `rows.length`: at the end. */
  beforeRow: number;
  /** What `changeRouteItems` (kind `place`) is asked for. */
  referenceItemId: string;
  position: "before" | "after";
}

export interface PlaceModel {
  /**
   * `absent`: the list does not hold the item (yet). `joined`: the list
   * holds other items of its space, so it is visited with them. `free`: the
   * item is a visit of its own, and its place can be chosen.
   */
  state: "absent" | "joined" | "free";
  rows: PlaceRow[];
  /** In the order of the list. Empty unless `free`. */
  slots: PlaceSlot[];
  /** The slot the item is in now; null when it is in none of them. */
  current: number | null;
  /** `joined`: the row of the visit the item belongs to. */
  joinedRow: number | null;
}

export function describePlace(
  visits: readonly PlaceVisit[],
  keys: ReadonlyMap<string, { visit: string; group: string }>,
  itemId: string,
): PlaceModel {
  const own = keys.get(itemId);
  const at = visits.findIndex((visit) => visit.itemIds.includes(itemId));
  const rows: PlaceRow[] = visits.flatMap((visit) => {
    const itemIds = visit.itemIds.filter((id) => id !== itemId);
    return itemIds.length
      ? [{ ...visit, itemIds, allowed: !!own && visit.group === own.group }]
      : [];
  });
  const none = { rows, slots: [], current: null, joinedRow: null };
  if (!own || at < 0) return { ...none, state: "absent" };
  const joinedRow = rows.findIndex((row) => row.key === visits[at]!.key);
  if (joinedRow >= 0) return { ...none, state: "joined", joinedRow };

  const slots: PlaceSlot[] = [];
  rows.forEach((row, index) => {
    if (!row.allowed) return;
    // In front of the first visit of a run of the group.
    if (index === 0 || !rows[index - 1]!.allowed)
      slots.push({
        beforeRow: index,
        referenceItemId: row.itemIds[0]!,
        position: "before",
      });
    slots.push({
      beforeRow: index + 1,
      referenceItemId: row.itemIds[row.itemIds.length - 1]!,
      position: "after",
    });
  });
  // The item's own visit is no row: it stood in front of the row that took
  // its number.
  const current = slots.findIndex((slot) => slot.beforeRow === at);
  return {
    state: "free",
    rows,
    slots,
    current: current >= 0 ? current : null,
    joinedRow: null,
  };
}

/**
 * The row the screen shows first, as the place the user last was at
 * (SHR-DEC-114): the visit of the item whose purchase record the account
 * changed last, in whatever mode of the lists; or else the visit focus mode
 * recorded; or else the first visit with an item that has not been dealt
 * with; the first row when there is none of them.
 */
export function firstShownRow(
  rows: readonly PlaceRow[],
  lastChangedItemId: string | null,
  lastChangedFocusKey: string | null,
  isOpen: (itemId: string) => boolean,
): number {
  if (lastChangedItemId !== null) {
    const last = rows.findIndex((row) =>
      row.itemIds.includes(lastChangedItemId),
    );
    if (last >= 0) return last;
  }
  if (lastChangedFocusKey !== null) {
    const last = rows.findIndex((row) => row.focusKey === lastChangedFocusKey);
    if (last >= 0) return last;
  }
  const open = rows.findIndex((row) => row.itemIds.some(isOpen));
  return open >= 0 ? open : 0;
}

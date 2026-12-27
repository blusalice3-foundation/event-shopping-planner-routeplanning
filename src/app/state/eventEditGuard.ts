import type { ShoppingItem } from "../../types/item";
import { recordEntry } from "../../utils/ownRecord";
import type { EventEditGuardPort } from "../ports/EventEditGuardPort";

/**
 * View state of this device (which view is open, how the map is turned and
 * scrolled). It is not event content, so a read-only event keeps it.
 */
const VIEW_STATE_STORES: ReadonlySet<string> = new Set([
  "dayModes",
  "mapRotationSettings",
  "mapViewportSettings",
]);

export interface BlockedEdit {
  eventName: string;
  reason: string;
}

const blocked = (
  guard: EventEditGuardPort,
  eventName: string,
): BlockedEdit => ({ eventName, reason: guard.blockedReason(eventName) });

/** The first of the named events that is read-only in this tab, or null. */
export function findBlockedEvent(
  guard: EventEditGuardPort | undefined,
  eventNames: Iterable<string | null | undefined>,
): BlockedEdit | null {
  if (!guard) return null;
  const names = guard.blockedEventNames();
  if (!names.size) return null;
  for (const name of eventNames)
    if (typeof name === "string" && names.has(name))
      return blocked(guard, name);
  return null;
}

/**
 * The first of the named events that cannot be replaced as a whole (a backup
 * restored over it), or null.
 */
export function findBlockedEventReplace(
  guard: EventEditGuardPort | undefined,
  eventNames: Iterable<string | null | undefined> | undefined,
): BlockedEdit | null {
  if (!guard?.eventReplaceBlockedReason || !eventNames) return null;
  for (const name of eventNames) {
    if (typeof name !== "string") continue;
    const reason = guard.eventReplaceBlockedReason(name);
    if (reason !== null) return { eventName: name, reason };
  }
  return null;
}

/** The first of the named events that cannot be deleted, or null. */
export function findBlockedEventDelete(
  guard: EventEditGuardPort | undefined,
  eventNames: Iterable<string | null | undefined> | undefined,
): BlockedEdit | null {
  if (!guard?.eventDeleteBlockedReason || !eventNames) return null;
  for (const name of eventNames) {
    if (typeof name !== "string") continue;
    const reason = guard.eventDeleteBlockedReason(name);
    if (reason !== null) return { eventName: name, reason };
  }
  return null;
}

/**
 * The read-only event whose content differs between two values of one store,
 * or null. Other events and view state are never reported.
 */
export function findBlockedStoreChange(
  guard: EventEditGuardPort | undefined,
  store: string,
  previous: unknown,
  next: unknown,
  equal: (left: unknown, right: unknown) => boolean,
): BlockedEdit | null {
  if (!guard || VIEW_STATE_STORES.has(store)) return null;
  const names = guard.blockedEventNames();
  if (!names.size || previous === next) return null;
  for (const name of names) {
    const before = recordEntry(previous as Record<string, unknown>, name);
    const after = recordEntry(next as Record<string, unknown>, name);
    if (before !== after && !equal(before, after)) return blocked(guard, name);
  }
  return null;
}

/** The checked events among the named ones. Empty in the ordinary case. */
export function checkedEvents(
  guard: EventEditGuardPort | undefined,
  eventNames: Iterable<string | null | undefined>,
): string[] {
  const names = guard?.checkedEventNames?.();
  if (!names?.size) return [];
  return [...new Set(eventNames)].filter(
    (name): name is string => typeof name === "string" && names.has(name),
  );
}

/**
 * The first change of an item of a checked event that the guard refuses, or
 * null. An event that is created or removed as a whole is not looked at.
 */
export function findBlockedItemChange(
  guard: EventEditGuardPort | undefined,
  eventName: string,
  previous: readonly ShoppingItem[] | undefined,
  next: readonly ShoppingItem[] | undefined,
): BlockedEdit | null {
  if (!guard?.itemChangeBlockedReason || !previous || !next) return null;
  if (previous === next) return null;
  const before = new Map(previous.map((item) => [item.id, item]));
  const added: ShoppingItem[] = [];
  for (const item of next) {
    const old = before.get(item.id) ?? null;
    before.delete(item.id);
    if (old === item) continue;
    const reason = guard.itemChangeBlockedReason(eventName, old, item);
    if (reason !== null) return { eventName, reason };
    if (old === null) added.push(item);
  }
  for (const old of before.values()) {
    const reason = guard.itemChangeBlockedReason(eventName, old, null);
    if (reason !== null) return { eventName, reason };
  }
  // Asked last: a save that passes here is not refused for this event.
  if (added.length && guard.itemAdditionsBlockedReason) {
    const reason = guard.itemAdditionsBlockedReason(eventName, added);
    if (reason !== null) return { eventName, reason };
  }
  return null;
}

/** The same for two values of the item store. */
export function findBlockedItemStoreChange(
  guard: EventEditGuardPort | undefined,
  previous: unknown,
  next: unknown,
): BlockedEdit | null {
  const names = guard?.checkedEventNames?.();
  if (!names?.size || previous === next) return null;
  for (const name of names) {
    const found = findBlockedItemChange(
      guard,
      name,
      recordEntry(previous as Record<string, ShoppingItem[]>, name),
      recordEntry(next as Record<string, ShoppingItem[]>, name),
    );
    if (found) return found;
  }
  return null;
}

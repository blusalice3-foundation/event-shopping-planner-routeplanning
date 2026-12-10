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

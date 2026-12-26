/**
 * Which local event a room may be linked to on this device (SHR-JOIN-006,
 * SHR-ID-004). The only evidence is the item IDs: an event with the same
 * name and no item of the room is a different event and is never merged.
 */
import type { RoomLinkRecord } from "../types";
import {
  ongoingRoomEventNames,
  type LocalEventItemIds,
  type RoomLinkCandidate,
} from "./roomLink";

/**
 * The local events that hold at least one item of the room and are not
 * linked to a room that goes on. An event whose room is over for this
 * device is offered: the same event is shared again in a new room. Sorted by
 * the number of matching items, then by name. None is chosen for the user.
 */
export function findAttachCandidates(
  roomItemIds: readonly string[],
  events: LocalEventItemIds,
  links: readonly RoomLinkRecord[],
): RoomLinkCandidate[] {
  const room = new Set(roomItemIds);
  const taken = ongoingRoomEventNames(links);
  return Object.keys(events)
    .filter((name) => !taken.has(name))
    .map((eventName) => ({
      eventName,
      matchedItemCount: new Set(
        (events[eventName] ?? []).filter((id) => room.has(id)),
      ).size,
    }))
    .filter((candidate) => candidate.matchedItemCount > 0)
    .sort(
      (a, b) =>
        b.matchedItemCount - a.matchedItemCount ||
        a.eventName.localeCompare(b.eventName),
    );
}

/** A name for a new local event that no existing event has. */
export function uniqueEventName(
  label: string,
  existing: readonly string[],
): string {
  const taken = new Set(existing);
  if (!taken.has(label)) return label;
  for (let index = 1; ; index += 1) {
    const name = `${label}（共有${index === 1 ? "" : index}）`;
    if (!taken.has(name)) return name;
  }
}

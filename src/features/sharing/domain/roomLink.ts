import {
  SHARING_RECORD_SCHEMA_VERSION,
  type LocalEventIdentityChange,
  type RoomLinkRecord,
  type SharingTabLockState,
} from "../types";

/** A local event that holds items of the room's server replica. */
export interface RoomLinkCandidate {
  eventName: string;
  matchedItemCount: number;
}

export type RoomLinkStopCause =
  /** The linked event was deleted on this device. */
  | "event-deleted"
  /** No event has the linked name (renamed while sharing was not running). */
  | "event-not-found"
  /** An event has the linked name but none of the replica's items. */
  | "identity-mismatch";

export type RoomLinkResolution =
  | { status: "linked"; roomId: string; eventName: string }
  | {
      status: "stopped";
      roomId: string;
      eventName: string;
      cause: RoomLinkStopCause;
      /** Sorted by name. None is linked without the user choosing it. */
      candidates: RoomLinkCandidate[];
    };

/** The item IDs of every local event, by event name. */
export type LocalEventItemIds = Readonly<Record<string, readonly string[]>>;

const hasEvent = (events: LocalEventItemIds, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(events, name);

const countMatches = (
  itemIds: readonly string[],
  replica: ReadonlySet<string>,
): number => {
  let count = 0;
  for (const id of new Set(itemIds)) if (replica.has(id)) count += 1;
  return count;
};

/** The names that hold a live room link. */
export function linkedEventNames(
  links: readonly RoomLinkRecord[],
): ReadonlySet<string> {
  return new Set(
    links
      .filter((link) => link.state === "linked")
      .map((link) => link.eventName),
  );
}

/**
 * Decides whether a room link still points at its event (SHR-ID-007).
 *
 * The link is kept by event name. When that name is gone, or names an event
 * with none of the replica's items, sending and receiving stop and the
 * events that do hold replica items are listed. Nothing here relinks: with
 * exactly one candidate the user may confirm it, with none or several the
 * user must choose.
 */
export function resolveRoomLink(
  link: RoomLinkRecord,
  replicaItemIds: readonly string[],
  events: LocalEventItemIds,
  links: readonly RoomLinkRecord[],
): RoomLinkResolution {
  const replica = new Set(replicaItemIds);
  const named = hasEvent(events, link.eventName);
  let cause: RoomLinkStopCause | null = null;
  if (link.state === "event-deleted") cause = "event-deleted";
  else if (link.state === "event-missing" || !named) cause = "event-not-found";
  else if (
    replica.size > 0 &&
    countMatches(events[link.eventName] ?? [], replica) === 0
  )
    cause = "identity-mismatch";
  if (cause === null)
    return { status: "linked", roomId: link.roomId, eventName: link.eventName };

  const takenByOtherRoom = new Set(
    links
      .filter((other) => other.roomId !== link.roomId)
      .filter((other) => other.state === "linked")
      .map((other) => other.eventName),
  );
  const candidates = Object.keys(events)
    .filter((name) => !takenByOtherRoom.has(name))
    // The mismatching event itself is what the link already points at.
    .filter((name) => cause !== "identity-mismatch" || name !== link.eventName)
    .map((eventName) => ({
      eventName,
      matchedItemCount: countMatches(events[eventName] ?? [], replica),
    }))
    .filter((candidate) => candidate.matchedItemCount > 0)
    .sort((a, b) => a.eventName.localeCompare(b.eventName));
  return {
    status: "stopped",
    roomId: link.roomId,
    eventName: link.eventName,
    cause,
    candidates,
  };
}

/** The single event the user may be asked to confirm, or null. */
export function singleRelinkCandidate(
  resolution: RoomLinkResolution,
): RoomLinkCandidate | null {
  return resolution.status === "stopped" && resolution.candidates.length === 1
    ? (resolution.candidates[0] ?? null)
    : null;
}

/**
 * The events this tab must not edit: every shared event while another tab
 * holds the sharing lock. Other events are never listed.
 */
export function editBlockedEventNames(
  links: readonly RoomLinkRecord[],
  lock: SharingTabLockState,
): ReadonlySet<string> {
  return lock.role === "follower" ? linkedEventNames(links) : new Set<string>();
}

/** The room link after a committed rename or delete, or null if untouched. */
export function applyEventIdentityChange(
  link: RoomLinkRecord,
  change: LocalEventIdentityChange,
  now: number,
): RoomLinkRecord | null {
  if (link.state !== "linked") return null;
  if (change.kind === "rename") {
    if (link.eventName === change.previousName)
      return { ...link, eventName: change.nextName, updatedAt: now };
    // A rename succeeds only onto a free name, so a link that already names
    // the new name was pointing at no event. It must not adopt this one.
    return link.eventName === change.nextName
      ? { ...link, state: "event-missing", updatedAt: now }
      : null;
  }
  return link.eventName === change.name
    ? { ...link, state: "event-deleted", updatedAt: now }
    : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Reads a stored room link; null when the record is not a known shape. */
export function parseRoomLinkRecord(value: unknown): RoomLinkRecord | null {
  if (!isRecord(value)) return null;
  const { schemaVersion, roomId, eventName, state, uid, role } = value;
  const { linkedAt, updatedAt, ended } = value;
  if (schemaVersion !== SHARING_RECORD_SCHEMA_VERSION) return null;
  if (typeof roomId !== "string" || roomId === "") return null;
  if (typeof eventName !== "string" || eventName === "") return null;
  if (
    state !== "linked" &&
    state !== "event-deleted" &&
    state !== "event-missing"
  )
    return null;
  if (uid !== null && typeof uid !== "string") return null;
  if (role !== null && role !== "host" && role !== "member") return null;
  if (typeof linkedAt !== "number" || !Number.isFinite(linkedAt)) return null;
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
  return {
    schemaVersion,
    roomId,
    eventName,
    state,
    uid,
    role,
    linkedAt,
    updatedAt,
    ...(ended === true ? { ended: true as const } : {}),
  };
}

/**
 * Whether the room of the link limits what is entered in its event: it
 * follows the event, and it is not over for this device. An event whose
 * room is over is edited as one that is not shared.
 */
export const roomLinkLimitsEdits = (
  link: Pick<RoomLinkRecord, "state" | "ended">,
): boolean => link.state === "linked" && link.ended !== true;

/**
 * The names whose event another room cannot be linked to: a room follows the
 * event, and it is not over for this device. An event whose room is over can
 * be linked again; its old link is taken off the device then
 * (`endedRoomLinksOf`).
 */
export function ongoingRoomEventNames(
  links: readonly RoomLinkRecord[],
): ReadonlySet<string> {
  return new Set(
    links.filter(roomLinkLimitsEdits).map((link) => link.eventName),
  );
}

/**
 * The links of the event to rooms that are over for this device. They are
 * taken off the device before another room is linked to the event: the
 * device keeps one linked room for an event.
 */
export const endedRoomLinksOf = (
  links: readonly RoomLinkRecord[],
  eventName: string,
): RoomLinkRecord[] =>
  links.filter(
    (link) =>
      link.state === "linked" &&
      link.ended === true &&
      link.eventName === eventName,
  );

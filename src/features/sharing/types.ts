/**
 * Records of the sharing database. Every record carries `schemaVersion`; a
 * record this code does not recognise is never repaired or guessed at.
 */
import type { HostStateMark } from "./domain/hostState";

export const SHARING_RECORD_SCHEMA_VERSION = 1;

export type SharingRole = "host" | "member";

/**
 * `linked`: the room follows the local event named `eventName`.
 * `event-deleted`: that event was deleted on this device; sending and
 * receiving stay stopped until the user decides what to do with the room.
 * `event-missing`: the linked name was known to name no event (another event
 * was renamed to it), so the link must not be read as pointing at that one.
 */
export type RoomLinkState = "linked" | "event-deleted" | "event-missing";

/** One room and the local event it is linked to (store `sharingRoomLinks`). */
export interface RoomLinkRecord {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  roomId: string;
  eventName: string;
  state: RoomLinkState;
  /** Set once the user has signed in (M3). Never a token or a secret. */
  uid: string | null;
  role: SharingRole | null;
  linkedAt: number;
  updatedAt: number;
  /**
   * Set once the server said that the room is over for this device (closed,
   * expired, not found, or this member was taken out). The event is then
   * edited as one that is not shared, also after a restart and without a
   * connection. Taken away again if the room is ever seen live.
   */
  ended?: true;
}

export interface NewRoomLink {
  roomId: string;
  eventName: string;
  uid?: string | null;
  role?: SharingRole | null;
  /**
   * True when this device makes the room from the event: the room's maps,
   * halls and per-day settings come from here (`MAPS_SEEDED_STATE_ID`). A
   * device that takes a room in leaves it out.
   */
  mapsSeeded?: boolean;
}

/**
 * A server-confirmed state of one item (store `sharingReplicas`): the last
 * one the local event was brought in line with. `item` holds the shared
 * fields as the server confirmed them. M3 stores a record at creation and
 * at joining; the sync session (M4) stores one each time the local item and
 * the server's item agree, so a difference between this record and the
 * local item after a restart is a change of this device that was not sent.
 *
 * The fields after `item` are absent on a record that M3 stored.
 */
export interface ReplicaRecord {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  roomId: string;
  itemId: string;
  rowVersion: number;
  item: unknown;
  /** True for an item the host deleted (the server keeps a tombstone). */
  deleted?: boolean;
  /** The server's time of this version; the receive cursor is their latest. */
  updatedAt?: { seconds: number; nanoseconds: number } | null;
  /** Who last changed the purchase record, and when (milliseconds). */
  purchaseUpdatedByUid?: string | null;
  purchaseUpdatedAt?: number | null;
  /**
   * Who added the item to the room (`sharing-fs-v3`). Absent on a record
   * from before it, and on one a host stored for the items it registered
   * itself: the item then counts as one this device's account did not add.
   */
  createdByUid?: string | null;
}

/**
 * What this device did with one map of a room (store `sharingMapState`):
 * the version of the body a member last put into its event (for the host:
 * last sent), or the version it refused, so that a refused body is not
 * fetched again and again.
 */
export interface MapStateRecord {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  roomId: string;
  mapId: string;
  mapKey: string;
  contentVersion: number;
  contentHash: string;
  state: "applied" | "rejected";
  /** Why the body was refused (a `MapCodecFailure`). */
  failure?: string;
}

/**
 * The `mapId` of the record, in the same store, that says the event of this
 * device and the room's maps, halls and per-day settings were brought in
 * line once: the device made the room from its event, or it took the room's
 * in after it was linked. Until then the device of a host sends none of
 * them: a device that took the room in would otherwise remove the room's
 * maps and write its own (empty) settings over the room's. No map has this
 * ID: a Firestore document ID cannot have this form.
 */
export const MAPS_SEEDED_STATE_ID = "__seeded__";

export const mapsSeededRecord = (roomId: string): MapStateRecord => ({
  schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
  roomId,
  mapId: MAPS_SEEDED_STATE_ID,
  mapKey: "",
  contentVersion: 1,
  contentHash: "",
  state: "applied",
});

/**
 * The `mapId` of the record, in the same store, that keeps what the room
 * held of maps, halls and per-day settings when a device of the host was
 * last in line with it: the versions of the catalogs and of the settings, as
 * one text in `contentHash`. A device of the host that finds another text on
 * the server knows that another device of the host has written since, and
 * asks before it writes its own state over that. No map has this ID.
 */
export const MAPS_SERVER_MARK_STATE_ID = "__server__";

export const mapsServerMarkRecord = (
  roomId: string,
  mark: string,
): MapStateRecord => ({
  schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
  roomId,
  mapId: MAPS_SERVER_MARK_STATE_ID,
  mapKey: "",
  contentVersion: 1,
  contentHash: mark,
  state: "applied",
});

/**
 * This account's route of one day as the server last took it (store
 * `sharingRouteState`): its version, its content as ordered JSON, and
 * whether the device holds a newer one that has not been sent.
 */
export interface RouteStateRecord {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  roomId: string;
  dayKey: string;
  /** 0: the server holds no route of the day. */
  rowVersion: number;
  sent: string | null;
  unsent: boolean;
}

/**
 * Where a change of this device stands that the server has not confirmed
 * (protocol 4.3). The states an operation ends in (`confirmed`, `conflict`,
 * `failed`, `discarded`) are not stored: the record is deleted then.
 */
export type OutboxState =
  /** Not sent yet. */
  | "queued"
  /** A request carrying it is on its way. */
  | "sending"
  /** Sent, and no answer came: the server may or may not hold it. */
  | "outcome_unknown"
  /** Not sent while the room is stopped (see `blockedCode`). */
  | "blocked";

/**
 * One change of a purchase record this device made and the server has not
 * confirmed (store `sharingOutbox`). Only purchase records are kept here
 * (SHR-OFF-001). The operation is sent again with the same `operationId`
 * and the same `fields`, by the account that made it and no other.
 */
export interface OutboxRecord {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  operationId: string;
  roomId: string;
  /** The account that made the change. */
  uid: string;
  itemId: string;
  kind: "purchase";
  /** The four fields of the purchase record after the change. */
  fields: unknown;
  /**
   * The change also raises the protection of the item from "none" to
   * "deletable" (SHR-DEV-003). Absent: it does not.
   */
  raise?: true;
  /** The `rowVersion` the change was made on. */
  expectedVersion: number;
  state: OutboxState;
  /** Why it is blocked: an error code of the protocol, or "link". */
  blockedCode: string | null;
  createdAt: number;
  /** How many requests have carried it. */
  attempts: number;
  lastAttemptAt: number | null;
}

/**
 * The key of this device's settings in the store `sharingRoomState`. A room
 * ID is a Firestore document ID, which cannot contain "/", so no room has it.
 */
export const SHARING_DEVICE_SETTINGS_KEY = "device/settings";

/** What the user chose for sharing on this device, whatever the room. */
export interface SharingDeviceSettings {
  /** Notices of what the other members did are not shown. */
  noticesMuted: boolean;
}

export const DEFAULT_SHARING_DEVICE_SETTINGS: SharingDeviceSettings = {
  noticesMuted: false,
};

/** The stored form of the settings (store `sharingRoomState`). */
export interface DeviceSettingsRecord extends SharingDeviceSettings {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  roomId: typeof SHARING_DEVICE_SETTINGS_KEY;
  updatedAt: number;
}

/**
 * The key, in the store `sharingRoomState`, of the copy this device keeps of
 * the routes it last received from the other members of a room (SHR-DEC-034).
 * A room ID cannot contain "/", so no room has such a key.
 */
export const placementSnapshotKey = (roomId: string): string =>
  `placements/${roomId}`;

/** The stored form of that copy (store `sharingRoomState`). */
export interface PlacementSnapshotRecord {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  /** The key (`placementSnapshotKey`), not the room's ID. */
  roomId: string;
  room: string;
  /** A `PlacementSnapshot`; read with `parsePlacementSnapshot`. */
  snapshot: unknown;
  updatedAt: number;
}

/**
 * The key, in the store `sharingRoomState`, of what a host's device recorded
 * about the room's document of the event's sheet (protocol 3.12, 5.10). A
 * room ID cannot contain "/", so no room has such a key.
 */
export const hostStateMarkKey = (roomId: string): string =>
  `hostState/${roomId}`;

/** The stored form of that record (store `sharingRoomState`). */
export interface HostStateMarkRecord extends HostStateMark {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  /** The key (`hostStateMarkKey`), not the room's ID. */
  roomId: string;
  room: string;
  updatedAt: number;
}

/**
 * The key, in the store `sharingRoomState`, of the items a member's device
 * added one at a time and the room has not confirmed yet (SHR-ADD-007,
 * SHR-DEC-066). With it such an item is still told from the extra items of an
 * event that was linked to the room (SHR-ADD-011) after the tab was reopened.
 * A room ID cannot contain "/", so no room has such a key.
 */
export const memberAddsKey = (roomId: string): string => `memberAdds/${roomId}`;

/** How many IDs the record keeps; a member adds at most 50 items to a room. */
export const MEMBER_ADDS_RECORD_LIMIT = 50;

/** The stored form of that list (store `sharingRoomState`). */
export interface MemberAddsRecord {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  /** The key (`memberAddsKey`), not the room's ID. */
  roomId: string;
  room: string;
  /** The account that added them; another account's list is not used. */
  uid: string;
  itemIds: string[];
  updatedAt: number;
}

/**
 * The key, in the store `sharingRoomState`, of what a device keeps about the
 * handoffs of a room (`sharing-fs-v3`, SHR-DEC-063; design 5.2): the handoffs
 * it last received, and up to which version of each it has changed its own
 * execute list. A room ID cannot contain "/", so no room has such a key.
 */
export const handoffRecordKey = (roomId: string): string =>
  `handoffs/${roomId}`;

/** The stored form of that record (store `sharingRoomState`). */
export interface HandoffStateRecord {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  /** The key (`handoffRecordKey`), not the room's ID. */
  roomId: string;
  room: string;
  /** A `HandoffDeviceRecord`; read with `parseHandoffDeviceRecord`. */
  record: unknown;
  updatedAt: number;
}

/**
 * The key of the rooms whose candidate list hides the items other members
 * hold, as the user chose on this device (store `sharingRoomState`).
 */
export const SHARING_PLACEMENT_FILTER_KEY = "device/placement-filter";

/** How many rooms the choice is remembered for; the oldest are forgotten. */
export const PLACEMENT_FILTER_ROOM_LIMIT = 20;

/** The stored form of that choice. A room that is not listed hides nothing. */
export interface PlacementFilterRecord {
  schemaVersion: typeof SHARING_RECORD_SCHEMA_VERSION;
  roomId: typeof SHARING_PLACEMENT_FILTER_KEY;
  hiddenRoomIds: string[];
  updatedAt: number;
}

/** Which tab may send and receive. */
export type SharingTabRole =
  /** The lock request has not been answered yet. */
  | "pending"
  /** This tab holds the lock. */
  | "owner"
  /** Another tab holds the lock; shared events are read-only here. */
  | "follower"
  /** The browser has no safe lock; no sharing session starts. */
  | "unsupported";

export interface SharingTabLockState {
  role: SharingTabRole;
  /** True when this tab was a follower and took the lock over later. */
  takenOver: boolean;
  /** True when this tab held the lock and another tab took it. */
  movedAway?: boolean;
}

export type SharingDatabaseStatus = "opening" | "ready" | "unavailable";

/** What this tab knows about sharing on this device. */
export interface SharingRuntimeState {
  database: SharingDatabaseStatus;
  /** Why the database is unavailable, for display. */
  databaseMessage: string | null;
  lock: SharingTabLockState;
  links: readonly RoomLinkRecord[];
  /** The item IDs of each room's server replica, by room ID. */
  replicaItemIds: Readonly<Record<string, readonly string[]>>;
}

/** A committed change of a local event's identity. */
export type LocalEventIdentityChange =
  | { kind: "rename"; previousName: string; nextName: string }
  | { kind: "delete"; name: string };

/**
 * The local half of sharing in one tab: the sharing database, the room links
 * and the tab lock. It performs no network communication and does not load
 * the Firebase SDK (that is the sharing client's part). It runs only while the feature gate is open.
 */
export interface SharingRuntime {
  getState(): SharingRuntimeState;
  subscribe(listener: (state: SharingRuntimeState) => void): () => void;
  /** Settles when the first read of the database has finished or failed. */
  whenStarted(): Promise<void>;
  /**
   * Links a room to an event. The room's server replica, when given, is
   * stored in the same transaction, so a link never exists without it.
   */
  saveRoomLink(
    link: NewRoomLink,
    replicas?: readonly ReplicaRecord[],
  ): Promise<RoomLinkRecord>;
  /** Stores the server-confirmed state of items of a linked room. */
  putReplicas(records: readonly ReplicaRecord[]): Promise<void>;
  /**
   * Records on the room link whether the room is over for this device
   * (`RoomLinkRecord.ended`). Nothing is written when it says so already.
   */
  setRoomEnded(roomId: string, ended: boolean): Promise<void>;
  /** Every stored record of one room. */
  listReplicas(roomId: string): Promise<ReplicaRecord[]>;
  /**
   * Stores records while a room is being followed. Unlike `putReplicas` it
   * neither reads the room links again nor tells the other tabs: only the
   * tab in charge follows a room, and it does so many times a minute.
   */
  storeReplicas(records: readonly ReplicaRecord[]): Promise<void>;
  /** What this device recorded about the maps and its routes of one room. */
  listMapStates(roomId: string): Promise<MapStateRecord[]>;
  storeMapStates(
    records: readonly MapStateRecord[],
    removedMapIds?: readonly { roomId: string; mapId: string }[],
  ): Promise<void>;
  listRouteStates(roomId: string): Promise<RouteStateRecord[]>;
  storeRouteStates(records: readonly RouteStateRecord[]): Promise<void>;
  /**
   * The changes of one room the server has not confirmed, as stored. A
   * record this version cannot read is returned as it is: the caller leaves
   * it alone and never sends it (see `readOutboxRecord`).
   */
  listOutbox(roomId: string): Promise<unknown[]>;
  /** Stores `records` and deletes those of `removedOperationIds`, in one step. */
  storeOutbox(
    records: readonly OutboxRecord[],
    removedOperationIds?: readonly string[],
  ): Promise<void>;
  /** The settings of this device; the defaults when none were stored. */
  readDeviceSettings(): Promise<SharingDeviceSettings>;
  storeDeviceSettings(settings: SharingDeviceSettings): Promise<void>;
  /**
   * The copy this device keeps of the routes it last received from the
   * other members of a room, as stored (a `PlacementSnapshot`, to be read
   * with `parsePlacementSnapshot`); null when there is none.
   */
  readPlacementSnapshot(roomId: string): Promise<unknown>;
  /** Stores the copy; null deletes it. */
  storePlacementSnapshot(roomId: string, snapshot: unknown): Promise<void>;
  /** The rooms whose candidate list hides the items other members hold. */
  readPlacementFilterRooms(): Promise<string[]>;
  storePlacementFilterRoom(roomId: string, hidden: boolean): Promise<void>;
  /**
   * What this device, as the host's, recorded about the room's document of
   * the event's sheet; null when there is none.
   */
  readHostStateMark(roomId: string): Promise<HostStateMark | null>;
  /** Stores the record; null deletes it. */
  storeHostStateMark(roomId: string, mark: HostStateMark | null): Promise<void>;
  /**
   * The items the account added one at a time on this device, as a member,
   * and the room has not confirmed yet; empty when none are recorded, the
   * record is another account's or it cannot be read.
   */
  readMemberAdds(roomId: string, uid: string): Promise<string[]>;
  /** Stores the list; an empty one deletes the record. */
  storeMemberAdds(
    roomId: string,
    uid: string,
    itemIds: readonly string[],
  ): Promise<void>;
  /**
   * What this device keeps about the handoffs of a room, as stored (a
   * `HandoffDeviceRecord`, to be read with `parseHandoffDeviceRecord`); null
   * when there is none.
   */
  readHandoffRecord(roomId: string): Promise<unknown>;
  /** Stores the record; null deletes it. */
  storeHandoffRecord(roomId: string, record: unknown): Promise<void>;
  applyEventIdentityChange(change: LocalEventIdentityChange): Promise<void>;
  relinkRoom(roomId: string, eventName: string): Promise<void>;
  removeRoom(roomId: string): Promise<void>;
  /** Reads the room links again, reopening the database if it was lost. */
  refresh(): Promise<void>;
  /**
   * Takes the sharing lock from the tab that holds it. Does nothing unless
   * this tab is a follower.
   */
  takeOverLock(): void;
  stop(): void;
}

/** What the sharing panel was opened for. Null: nothing in particular. */
export type SharingPanelIntent = {
  /** The event whose "share" entry was used. */
  readonly eventName: string;
} | null;

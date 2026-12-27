import { SharingError } from "../domain/errors";
import {
  applyEventIdentityChange,
  parseRoomLinkRecord,
} from "../domain/roomLink";
import type { HostStateMark } from "../domain/hostState";
import {
  DEFAULT_SHARING_DEVICE_SETTINGS,
  PLACEMENT_FILTER_ROOM_LIMIT,
  SHARING_DEVICE_SETTINGS_KEY,
  SHARING_PLACEMENT_FILTER_KEY,
  SHARING_RECORD_SCHEMA_VERSION,
  MEMBER_ADDS_RECORD_LIMIT,
  handoffRecordKey,
  hostStateMarkKey,
  mapsSeededRecord,
  memberAddsKey,
  placementSnapshotKey,
  type DeviceSettingsRecord,
  type HandoffStateRecord,
  type HostStateMarkRecord,
  type LocalEventIdentityChange,
  type MapStateRecord,
  type MemberAddsRecord,
  type NewRoomLink,
  type OutboxRecord,
  type PlacementFilterRecord,
  type PlacementSnapshotRecord,
  type ReplicaRecord,
  type RoomLinkRecord,
  type RouteStateRecord,
  type SharingDeviceSettings,
} from "../types";
import {
  SHARING_ROOM_INDEX,
  SHARING_STORES,
  runSharingTransaction,
  sharingRequest,
} from "./sharingDb";

/**
 * The only data access boundary of sharing. Every write is one transaction,
 * so a room link is never left half changed, and tabs that write at the
 * same time are ordered by the database.
 */
export interface SharingRepository {
  listRoomLinks(): Promise<RoomLinkRecord[]>;
  /** Links a room to an event. An event holds one live room link at most. */
  saveRoomLink(
    link: NewRoomLink,
    replicas?: readonly ReplicaRecord[],
  ): Promise<RoomLinkRecord>;
  /** Follows a committed rename or delete. Returns the changed links. */
  applyEventIdentityChange(
    change: LocalEventIdentityChange,
  ): Promise<RoomLinkRecord[]>;
  /** Points a room at another event after the user confirmed it. */
  relinkRoom(roomId: string, eventName: string): Promise<RoomLinkRecord>;
  /**
   * Records whether the room is over for this device. Returns whether the
   * link was changed: false when it says so already, or is not there.
   */
  setRoomEnded(roomId: string, ended: boolean): Promise<boolean>;
  /** Removes a room link and everything stored for that room. */
  removeRoom(roomId: string): Promise<void>;
  putReplicas(records: readonly ReplicaRecord[]): Promise<void>;
  listReplicaItemIds(roomId: string): Promise<string[]>;
  listReplicas(roomId: string): Promise<ReplicaRecord[]>;
  /** Records this version cannot read are left out: they are only hints. */
  listMapStates(roomId: string): Promise<MapStateRecord[]>;
  putMapStates(
    records: readonly MapStateRecord[],
    removed?: readonly { roomId: string; mapId: string }[],
  ): Promise<void>;
  listRouteStates(roomId: string): Promise<RouteStateRecord[]>;
  putRouteStates(records: readonly RouteStateRecord[]): Promise<void>;
  /**
   * The outbox of one room as stored. Nothing is left out and nothing is
   * checked here: a record this version cannot read must stay where it is.
   */
  listOutbox(roomId: string): Promise<unknown[]>;
  putOutbox(
    records: readonly OutboxRecord[],
    removedOperationIds?: readonly string[],
  ): Promise<void>;
  /** The settings of this device; the defaults when none can be read. */
  readDeviceSettings(): Promise<SharingDeviceSettings>;
  /**
   * Stores the settings of this device. A stored record this version cannot
   * read is left as it is, and nothing is stored.
   */
  saveDeviceSettings(settings: SharingDeviceSettings): Promise<void>;
  /**
   * The copy of the routes last received from the other members of a room
   * (SHR-DEC-034), as stored; null when there is none or this version cannot
   * read the record. It is a convenience: sharing works without it.
   */
  readPlacementSnapshot(roomId: string): Promise<unknown>;
  /** Stores the copy; null deletes it. */
  savePlacementSnapshot(roomId: string, snapshot: unknown): Promise<void>;
  /** The rooms whose candidate list hides the items other members hold. */
  readPlacementFilterRooms(): Promise<string[]>;
  /**
   * Remembers the user's choice for one room. A stored record this version
   * cannot read is left as it is, and nothing is stored.
   */
  savePlacementFilterRoom(roomId: string, hidden: boolean): Promise<void>;
  /**
   * What a host's device recorded about the room's document of the event's
   * sheet (protocol 5.10); null when there is none or this version cannot
   * read the record. Without it the device asks the server first.
   */
  readHostStateMark(roomId: string): Promise<HostStateMark | null>;
  /** Stores the record; null deletes it. */
  saveHostStateMark(roomId: string, mark: HostStateMark | null): Promise<void>;
  /**
   * The items a member's device added one at a time and the room has not
   * confirmed yet (SHR-DEC-066); empty when there is no record or this
   * version cannot read it. Without it such an item is shown after a reload
   * like the extra item of a linked event, and cannot be sent.
   */
  readMemberAdds(roomId: string, uid: string): Promise<string[]>;
  /** Stores the list; an empty one deletes the record. */
  saveMemberAdds(
    roomId: string,
    uid: string,
    itemIds: readonly string[],
  ): Promise<void>;
  /**
   * What the device keeps about the handoffs of a room (SHR-DEC-063): the
   * handoffs it last received, and up to which version of each it changed
   * its own execute list. As stored; null when there is none or this version
   * cannot read the record. Without it the device shows no handoff until the
   * server has answered.
   */
  readHandoffRecord(roomId: string): Promise<unknown>;
  /** Stores the record; null deletes it. */
  saveHandoffRecord(roomId: string, record: unknown): Promise<void>;
}

const isHandoffStateRecord = (
  value: unknown,
  roomId: string,
): value is HandoffStateRecord => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Partial<HandoffStateRecord>;
  return (
    record.schemaVersion === SHARING_RECORD_SCHEMA_VERSION &&
    record.roomId === handoffRecordKey(roomId) &&
    record.room === roomId
  );
};

const isMemberAddsRecord = (
  value: unknown,
  roomId: string,
): value is MemberAddsRecord => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Partial<MemberAddsRecord>;
  return (
    record.schemaVersion === SHARING_RECORD_SCHEMA_VERSION &&
    record.roomId === memberAddsKey(roomId) &&
    record.room === roomId &&
    typeof record.uid === "string" &&
    Array.isArray(record.itemIds) &&
    record.itemIds.length <= MEMBER_ADDS_RECORD_LIMIT &&
    record.itemIds.every(
      (itemId) => typeof itemId === "string" && itemId.length > 0,
    )
  );
};

const isHostStateMarkRecord = (
  value: unknown,
  roomId: string,
): value is HostStateMarkRecord => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Partial<HostStateMarkRecord>;
  return (
    record.schemaVersion === SHARING_RECORD_SCHEMA_VERSION &&
    record.roomId === hostStateMarkKey(roomId) &&
    record.room === roomId &&
    typeof record.rowVersion === "number" &&
    Number.isInteger(record.rowVersion) &&
    record.rowVersion >= 1 &&
    typeof record.sent === "string"
  );
};

const isPlacementSnapshotRecord = (
  value: unknown,
  roomId: string,
): value is PlacementSnapshotRecord => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Partial<PlacementSnapshotRecord>;
  return (
    record.schemaVersion === SHARING_RECORD_SCHEMA_VERSION &&
    record.roomId === placementSnapshotKey(roomId) &&
    record.room === roomId
  );
};

const isPlacementFilterRecord = (
  value: unknown,
): value is PlacementFilterRecord => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Partial<PlacementFilterRecord>;
  return (
    record.schemaVersion === SHARING_RECORD_SCHEMA_VERSION &&
    record.roomId === SHARING_PLACEMENT_FILTER_KEY &&
    Array.isArray(record.hiddenRoomIds) &&
    record.hiddenRoomIds.every((roomId) => typeof roomId === "string")
  );
};

const isDeviceSettingsRecord = (
  value: unknown,
): value is DeviceSettingsRecord => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Partial<DeviceSettingsRecord>;
  return (
    record.schemaVersion === SHARING_RECORD_SCHEMA_VERSION &&
    record.roomId === SHARING_DEVICE_SETTINGS_KEY &&
    typeof record.noticesMuted === "boolean"
  );
};

const isReplicaRecord = (value: unknown, roomId: string): boolean => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Partial<ReplicaRecord>;
  return (
    record.schemaVersion === SHARING_RECORD_SCHEMA_VERSION &&
    record.roomId === roomId &&
    typeof record.itemId === "string" &&
    typeof record.rowVersion === "number" &&
    Number.isInteger(record.rowVersion) &&
    record.rowVersion >= 1
  );
};

const isVersion = (value: unknown, min: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min;

const isMapStateRecord = (
  value: unknown,
  roomId: string,
): value is MapStateRecord => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Partial<MapStateRecord>;
  return (
    record.schemaVersion === SHARING_RECORD_SCHEMA_VERSION &&
    record.roomId === roomId &&
    typeof record.mapId === "string" &&
    typeof record.mapKey === "string" &&
    isVersion(record.contentVersion, 1) &&
    typeof record.contentHash === "string" &&
    (record.state === "applied" || record.state === "rejected")
  );
};

const isRouteStateRecord = (
  value: unknown,
  roomId: string,
): value is RouteStateRecord => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Partial<RouteStateRecord>;
  return (
    record.schemaVersion === SHARING_RECORD_SCHEMA_VERSION &&
    record.roomId === roomId &&
    typeof record.dayKey === "string" &&
    isVersion(record.rowVersion, 0) &&
    (record.sent === null || typeof record.sent === "string") &&
    typeof record.unsent === "boolean"
  );
};

const unknownRecord = (): SharingError =>
  new SharingError(
    "sharing-database-unavailable",
    "共有用の保存領域に、この版で読めない記録があります。",
  );

const conflict = (eventName: string): SharingError =>
  new SharingError(
    "room-link-conflict",
    `「${eventName}」は既に別の共有ルームに結び付いています。`,
  );

async function readRoomLinks(
  transaction: IDBTransaction,
): Promise<RoomLinkRecord[]> {
  const stored: unknown[] = await sharingRequest(
    transaction.objectStore(SHARING_STORES.roomLinks).getAll(),
  );
  return stored.map((value) => {
    const link = parseRoomLinkRecord(value);
    // An unknown record is neither dropped nor guessed at.
    if (!link) throw unknownRecord();
    return link;
  });
}

const assertEventFree = (
  links: readonly RoomLinkRecord[],
  roomId: string,
  eventName: string,
): void => {
  if (
    links.some(
      (link) =>
        link.roomId !== roomId &&
        link.state === "linked" &&
        link.eventName === eventName,
    )
  )
    throw conflict(eventName);
};

export function createSharingRepository(
  db: IDBDatabase,
  now: () => number = Date.now,
): SharingRepository {
  const roomStores = [
    SHARING_STORES.replicas,
    SHARING_STORES.outbox,
    SHARING_STORES.mapState,
    SHARING_STORES.routeState,
  ] as const;
  return {
    listRoomLinks: () =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomLinks],
        "readonly",
        readRoomLinks,
      ),

    saveRoomLink: (input, replicas = []) =>
      runSharingTransaction(
        db,
        [
          SHARING_STORES.roomLinks,
          SHARING_STORES.replicas,
          SHARING_STORES.mapState,
        ],
        "readwrite",
        async (transaction) => {
          const links = await readRoomLinks(transaction);
          if (links.some((link) => link.roomId === input.roomId))
            throw new SharingError(
              "room-link-conflict",
              "この共有ルームは既にイベントへ結び付いています。",
            );
          assertEventFree(links, input.roomId, input.eventName);
          const time = now();
          const record: RoomLinkRecord = {
            schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
            roomId: input.roomId,
            eventName: input.eventName,
            state: "linked",
            uid: input.uid ?? null,
            role: input.role ?? null,
            linkedAt: time,
            updatedAt: time,
          };
          await sharingRequest(
            transaction.objectStore(SHARING_STORES.roomLinks).add(record),
          );
          const replicaStore = transaction.objectStore(SHARING_STORES.replicas);
          for (const replica of replicas) {
            if (replica.roomId !== input.roomId) throw unknownRecord();
            await sharingRequest(replicaStore.put(replica));
          }
          // With the link, so a device that made the room is never taken for
          // one that took it in (it would wait for maps it has itself).
          if (input.mapsSeeded)
            await sharingRequest(
              transaction
                .objectStore(SHARING_STORES.mapState)
                .put(mapsSeededRecord(input.roomId)),
            );
          return record;
        },
      ),

    applyEventIdentityChange: (change) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomLinks],
        "readwrite",
        async (transaction) => {
          const links = await readRoomLinks(transaction);
          const time = now();
          const changed: RoomLinkRecord[] = [];
          for (const link of links) {
            const next = applyEventIdentityChange(link, change, time);
            if (!next) continue;
            await sharingRequest(
              transaction.objectStore(SHARING_STORES.roomLinks).put(next),
            );
            changed.push(next);
          }
          return changed;
        },
      ),

    relinkRoom: (roomId, eventName) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomLinks],
        "readwrite",
        async (transaction) => {
          const links = await readRoomLinks(transaction);
          const current = links.find((link) => link.roomId === roomId);
          if (!current)
            throw new SharingError(
              "room-link-conflict",
              "結び直す共有ルームが見つかりません。",
            );
          assertEventFree(links, roomId, eventName);
          const next: RoomLinkRecord = {
            ...current,
            eventName,
            state: "linked",
            updatedAt: now(),
          };
          await sharingRequest(
            transaction.objectStore(SHARING_STORES.roomLinks).put(next),
          );
          return next;
        },
      ),

    setRoomEnded: (roomId, ended) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomLinks],
        "readwrite",
        async (transaction) => {
          const links = await readRoomLinks(transaction);
          const current = links.find((link) => link.roomId === roomId);
          if (!current || (current.ended === true) === ended) return false;
          const { ended: _was, ...rest } = current;
          const next: RoomLinkRecord = {
            ...rest,
            ...(ended ? { ended: true as const } : {}),
            updatedAt: now(),
          };
          await sharingRequest(
            transaction.objectStore(SHARING_STORES.roomLinks).put(next),
          );
          return true;
        },
      ),

    removeRoom: (roomId) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomLinks, SHARING_STORES.roomState, ...roomStores],
        "readwrite",
        async (transaction) => {
          for (const name of roomStores) {
            const store = transaction.objectStore(name);
            const keys = await sharingRequest(
              store.index(SHARING_ROOM_INDEX).getAllKeys(roomId),
            );
            for (const key of keys) await sharingRequest(store.delete(key));
          }
          const roomState = transaction.objectStore(SHARING_STORES.roomState);
          await sharingRequest(roomState.delete(roomId));
          // The copy of the other members' routes goes with the room. The
          // user's choice of the filter stays: it is this device's own, and
          // holds again when the device comes back to the room.
          await sharingRequest(roomState.delete(placementSnapshotKey(roomId)));
          // A device that takes the room in again asks the server first.
          await sharingRequest(roomState.delete(hostStateMarkKey(roomId)));
          await sharingRequest(roomState.delete(memberAddsKey(roomId)));
          // What the device kept about the room's handoffs goes with it.
          await sharingRequest(roomState.delete(handoffRecordKey(roomId)));
          await sharingRequest(
            transaction.objectStore(SHARING_STORES.roomLinks).delete(roomId),
          );
        },
      ),

    putReplicas: (records) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.replicas],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.replicas);
          for (const record of records) await sharingRequest(store.put(record));
        },
      ),

    listReplicaItemIds: (roomId) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.replicas],
        "readonly",
        async (transaction) => {
          const keys = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.replicas)
              .index(SHARING_ROOM_INDEX)
              .getAllKeys(roomId),
          );
          return keys.map((key) => {
            const itemId = Array.isArray(key) ? key[1] : undefined;
            if (typeof itemId !== "string") throw unknownRecord();
            return itemId;
          });
        },
      ),

    listReplicas: (roomId) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.replicas],
        "readonly",
        async (transaction) => {
          const stored: unknown[] = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.replicas)
              .index(SHARING_ROOM_INDEX)
              .getAll(roomId),
          );
          return stored.map((value) => {
            // An unknown record is neither dropped nor guessed at.
            if (!isReplicaRecord(value, roomId)) throw unknownRecord();
            return value as ReplicaRecord;
          });
        },
      ),

    listMapStates: (roomId) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.mapState],
        "readonly",
        async (transaction) => {
          const stored: unknown[] = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.mapState)
              .index(SHARING_ROOM_INDEX)
              .getAll(roomId),
          );
          return stored.filter((value): value is MapStateRecord =>
            isMapStateRecord(value, roomId),
          );
        },
      ),

    putMapStates: (records, removed = []) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.mapState],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.mapState);
          for (const key of removed)
            await sharingRequest(store.delete([key.roomId, key.mapId]));
          for (const record of records) await sharingRequest(store.put(record));
        },
      ),

    listRouteStates: (roomId) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.routeState],
        "readonly",
        async (transaction) => {
          const stored: unknown[] = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.routeState)
              .index(SHARING_ROOM_INDEX)
              .getAll(roomId),
          );
          return stored.filter((value): value is RouteStateRecord =>
            isRouteStateRecord(value, roomId),
          );
        },
      ),

    putRouteStates: (records) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.routeState],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.routeState);
          for (const record of records) await sharingRequest(store.put(record));
        },
      ),

    listOutbox: (roomId) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.outbox],
        "readonly",
        (transaction) =>
          sharingRequest<unknown[]>(
            transaction
              .objectStore(SHARING_STORES.outbox)
              .index(SHARING_ROOM_INDEX)
              .getAll(roomId),
          ),
      ),

    putOutbox: (records, removedOperationIds = []) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.outbox],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.outbox);
          for (const operationId of removedOperationIds)
            await sharingRequest(store.delete(operationId));
          for (const record of records) await sharingRequest(store.put(record));
        },
      ),

    // A setting is a convenience: one this version cannot read counts as not
    // chosen, and does not make sharing unavailable.
    readDeviceSettings: () =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readonly",
        async (transaction) => {
          const stored: unknown = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.roomState)
              .get(SHARING_DEVICE_SETTINGS_KEY),
          );
          return isDeviceSettingsRecord(stored)
            ? { noticesMuted: stored.noticesMuted }
            : { ...DEFAULT_SHARING_DEVICE_SETTINGS };
        },
      ),

    saveDeviceSettings: (settings) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.roomState);
          const stored: unknown = await sharingRequest(
            store.get(SHARING_DEVICE_SETTINGS_KEY),
          );
          if (stored !== undefined && !isDeviceSettingsRecord(stored)) return;
          const record: DeviceSettingsRecord = {
            schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
            roomId: SHARING_DEVICE_SETTINGS_KEY,
            noticesMuted: settings.noticesMuted,
            updatedAt: now(),
          };
          await sharingRequest(store.put(record));
        },
      ),

    readPlacementSnapshot: (roomId) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readonly",
        async (transaction) => {
          const stored: unknown = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.roomState)
              .get(placementSnapshotKey(roomId)),
          );
          return isPlacementSnapshotRecord(stored, roomId)
            ? stored.snapshot
            : null;
        },
      ),

    savePlacementSnapshot: (roomId, snapshot) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.roomState);
          const key = placementSnapshotKey(roomId);
          if (snapshot === null || snapshot === undefined) {
            await sharingRequest(store.delete(key));
            return;
          }
          const record: PlacementSnapshotRecord = {
            schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
            roomId: key,
            room: roomId,
            snapshot,
            updatedAt: now(),
          };
          await sharingRequest(store.put(record));
        },
      ),

    readPlacementFilterRooms: () =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readonly",
        async (transaction) => {
          const stored: unknown = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.roomState)
              .get(SHARING_PLACEMENT_FILTER_KEY),
          );
          return isPlacementFilterRecord(stored)
            ? [...stored.hiddenRoomIds]
            : [];
        },
      ),

    savePlacementFilterRoom: (roomId, hidden) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.roomState);
          const stored: unknown = await sharingRequest(
            store.get(SHARING_PLACEMENT_FILTER_KEY),
          );
          if (stored !== undefined && !isPlacementFilterRecord(stored)) return;
          const others = (stored?.hiddenRoomIds ?? []).filter(
            (entry) => entry !== roomId,
          );
          // The latest choice last: the oldest rooms are forgotten first.
          const hiddenRoomIds = (hidden ? [...others, roomId] : others).slice(
            -PLACEMENT_FILTER_ROOM_LIMIT,
          );
          const record: PlacementFilterRecord = {
            schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
            roomId: SHARING_PLACEMENT_FILTER_KEY,
            hiddenRoomIds,
            updatedAt: now(),
          };
          await sharingRequest(store.put(record));
        },
      ),

    readHostStateMark: (roomId) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readonly",
        async (transaction) => {
          const stored: unknown = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.roomState)
              .get(hostStateMarkKey(roomId)),
          );
          return isHostStateMarkRecord(stored, roomId)
            ? { rowVersion: stored.rowVersion, sent: stored.sent }
            : null;
        },
      ),

    saveHostStateMark: (roomId, mark) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.roomState);
          const key = hostStateMarkKey(roomId);
          if (!mark) {
            await sharingRequest(store.delete(key));
            return;
          }
          const record: HostStateMarkRecord = {
            schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
            roomId: key,
            room: roomId,
            rowVersion: mark.rowVersion,
            sent: mark.sent,
            updatedAt: now(),
          };
          await sharingRequest(store.put(record));
        },
      ),

    readMemberAdds: (roomId, uid) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readonly",
        async (transaction) => {
          const stored: unknown = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.roomState)
              .get(memberAddsKey(roomId)),
          );
          return isMemberAddsRecord(stored, roomId) && stored.uid === uid
            ? [...stored.itemIds]
            : [];
        },
      ),

    saveMemberAdds: (roomId, uid, itemIds) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.roomState);
          const key = memberAddsKey(roomId);
          if (!itemIds.length) {
            await sharingRequest(store.delete(key));
            return;
          }
          const record: MemberAddsRecord = {
            schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
            roomId: key,
            room: roomId,
            uid,
            itemIds: itemIds.slice(-MEMBER_ADDS_RECORD_LIMIT),
            updatedAt: now(),
          };
          await sharingRequest(store.put(record));
        },
      ),

    readHandoffRecord: (roomId) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readonly",
        async (transaction) => {
          const stored: unknown = await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.roomState)
              .get(handoffRecordKey(roomId)),
          );
          return isHandoffStateRecord(stored, roomId) ? stored.record : null;
        },
      ),

    saveHandoffRecord: (roomId, value) =>
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readwrite",
        async (transaction) => {
          const store = transaction.objectStore(SHARING_STORES.roomState);
          const key = handoffRecordKey(roomId);
          if (value === null || value === undefined) {
            await sharingRequest(store.delete(key));
            return;
          }
          const record: HandoffStateRecord = {
            schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
            roomId: key,
            room: roomId,
            record: value,
            updatedAt: now(),
          };
          await sharingRequest(store.put(record));
        },
      ),
  };
}

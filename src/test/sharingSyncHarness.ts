import type {
  ExternalItemChangePort,
  ExternalItemChanges,
} from "../app/ports/ExternalItemChangePort";
import type {
  ExternalEventMapSource,
  ExternalMapLayoutChanges,
  ExternalMapLayoutPort,
} from "../app/ports/ExternalMapLayoutPort";
import type { ExternalEventSheetSource } from "../app/ports/ExternalEventSheetSourcePort";
import type { ExternalRouteChange } from "../app/ports/ExternalRoutePort";
import type { PersistenceSnapshot } from "../app/ports/PersistenceCommandPort";
import {
  planExternalEventSheetSource,
  readExternalEventSheetSource,
} from "../features/consistency/domain/externalEventSheetSource";
import {
  planExternalMapLayout,
  readExternalEventMapSource,
} from "../features/consistency/domain/externalMapLayout";
import {
  planExternalRouteItems,
  planExternalRoutes,
} from "../features/consistency/domain/externalRoutes";
import type { HandoffMoveOutcome } from "../features/sharing/data/sharingHandoffSync";
import {
  createSharingSync,
  type ConnectivityHint,
  type SharingSync,
} from "../features/sharing/data/sharingSync";
import type { HostStateMark } from "../features/sharing/domain/hostState";
import {
  inPlaceMapCodec,
  type MapCodec,
} from "../features/sharing/domain/mapCodec";
import { MEMBER_COLORS } from "../features/sharing/domain/roomDocuments";
import {
  toSharedItemFields,
  type ServerItemRecord,
  type SharedItemFields,
} from "../features/sharing/domain/sharedItem";
import type {
  MemberAddState,
  RoomSyncView,
} from "../features/sharing/domain/syncState";
import {
  MAPS_SEEDED_STATE_ID,
  MAPS_SERVER_MARK_STATE_ID,
  mapsSeededRecord,
  type MapStateRecord,
  type OutboxRecord,
  type ReplicaRecord,
  type RoomLinkRecord,
  type RouteStateRecord,
  type SharingDeviceSettings,
  type SharingRole,
  type SharingRuntimeState,
} from "../features/sharing/types";
import type { EventConsistencyV1 } from "../types/consistency";
import type { EventMetadata, ShoppingItem } from "../types/item";
import type { DayMapData, HallDefinition } from "../types/map";
import { reuseEqualReferences } from "../utils/semanticEquality";
import type { FakeSharingWorld } from "./sharingFakeServer";

/** Timers the test moves. Nothing runs by the clock of the machine. */
export function createManualClock(start = 1_800_000_000_000) {
  let time = start;
  let tasks: Array<{ at: number; work: () => void }> = [];
  const turn = async (): Promise<void> => {
    for (let index = 0; index < 30; index += 1) await Promise.resolve();
  };
  // Work the machine does outside the timers (hashing, compressing).
  const real = new Set<Promise<unknown>>();
  return {
    now: () => time,
    /**
     * `settle` waits for `work` as well: it takes no time on this clock, but
     * it does not end within the turns `settle` gives.
     */
    track<T>(work: Promise<T>): Promise<T> {
      const done = work.then(
        () => {},
        () => {},
      );
      real.add(done);
      void done.then(() => real.delete(done));
      return work;
    },
    schedule(work: () => void, ms: number): () => void {
      const task = { at: time + ms, work };
      tasks.push(task);
      return () => {
        tasks = tasks.filter((entry) => entry !== task);
      };
    },
    /** Runs everything that is due within `ms`, and what that starts. */
    async settle(ms = 0): Promise<void> {
      const target = time + ms;
      for (let round = 0; round < 2000; round += 1) {
        await turn();
        if (real.size) {
          await Promise.all([...real]);
          continue;
        }
        const due = tasks
          .filter((task) => task.at <= target)
          .sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        tasks = tasks.filter((task) => task !== due);
        time = Math.max(time, due.at);
        due.work();
      }
      time = target;
      await turn();
    },
  };
}
export type ManualClock = ReturnType<typeof createManualClock>;

/**
 * Makes `clock.settle` wait for every hash the machine calculates (the ID of
 * a route's day is one). Returns the function that undoes it.
 */
export function trackDigests(clock: ManualClock): () => void {
  const subtle = globalThis.crypto.subtle;
  const digest = subtle.digest.bind(subtle);
  Object.defineProperty(subtle, "digest", {
    configurable: true,
    value: (...parameters: Parameters<SubtleCrypto["digest"]>) =>
      clock.track(digest(...parameters)),
  });
  return () => {
    delete (subtle as { digest?: unknown }).digest;
  };
}

export const ROOM_ID = "room-1";
export const EVENT_NAME = "即売会";

/** An open room with a host and members, written into the fake server. */
export function seedRoom(
  world: FakeSharingWorld,
  items: readonly ShoppingItem[],
  memberUids: readonly string[] = ["member"],
  now = 1_800_000_000_000,
): void {
  world.rooms.set(ROOM_ID, {
    roomId: ROOM_ID,
    protocolVersion: "sharing-fs-v4",
    eventLabel: EVENT_NAME,
    hostUid: "host",
    status: "open",
    memberUids: ["host", ...memberUids],
    maxMembers: 4,
    acceptingMembers: true,
    itemCount: items.length,
    mapIds: [],
    createdAt: now,
    expiresAt: now + 3 * 24 * 60 * 60_000,
    closedAt: null,
  });
  world.members.set(
    ROOM_ID,
    new Map(
      ["host", ...memberUids].map((uid, index) => [
        uid,
        {
          uid,
          nickname: uid === "host" ? "ホスト" : `メンバー${index}`,
          color: MEMBER_COLORS[index % MEMBER_COLORS.length],
          role: uid === "host" ? ("host" as const) : ("member" as const),
          joinedAt: now,
          lastSeenAt: now,
          addedItemIds: [],
        },
      ]),
    ),
  );
  world.items.set(
    ROOM_ID,
    new Map(
      items.map((item): [string, ServerItemRecord] => [
        item.id,
        {
          itemId: item.id,
          rowVersion: 1,
          deleted: false,
          fields: toSharedItemFields(item),
          updatedAt: { seconds: Math.floor(now / 1000) - 60, nanoseconds: 0 },
          updatedByUid: "host",
          purchaseUpdatedByUid: null,
          purchaseUpdatedAt: null,
          lastOperationId: `create-${item.id}`,
          lastOperationKind: "create",
          // The host registered the items the room was opened with.
          createdByUid: "host",
        },
      ]),
    ),
  );
}

/** The records a device holds after creating or joining the room (M3). */
export const replicasOf = (
  items: readonly ShoppingItem[],
  roomId = ROOM_ID,
): ReplicaRecord[] =>
  items.map((item) => ({
    schemaVersion: 1,
    roomId,
    itemId: item.id,
    rowVersion: 1,
    item: toSharedItemFields(item),
  }));

function applyChanges(
  items: readonly ShoppingItem[],
  changes: ExternalItemChanges,
): ShoppingItem[] {
  const updates = new Map(
    changes.updates.map((update) => [update.itemId, update.fields]),
  );
  const removals = new Set(changes.removals);
  const next = items
    .filter((item) => !removals.has(item.id))
    .map((item) => {
      const fields = updates.get(item.id);
      if (!fields) return item;
      const {
        limitedPurchasedQuantity,
        url,
        protectionLevel,
        source,
        sheetIdentityFingerprint,
        ...rest
      } = fields;
      const updated: ShoppingItem = { ...item, ...rest };
      if (limitedPurchasedQuantity === null)
        delete updated.limitedPurchasedQuantity;
      else updated.limitedPurchasedQuantity = limitedPurchasedQuantity;
      // "" and null remove the field, as the application does.
      if (url) updated.url = url;
      else if (url === "") delete updated.url;
      if (protectionLevel) updated.protectionLevel = protectionLevel;
      else if (protectionLevel === null) delete updated.protectionLevel;
      if (source) updated.source = source;
      else if (source === null) delete updated.source;
      if (sheetIdentityFingerprint)
        updated.sheetIdentityFingerprint = sheetIdentityFingerprint;
      else if (sheetIdentityFingerprint === null)
        delete updated.sheetIdentityFingerprint;
      return updated;
    });
  return [...next, ...changes.additions];
}

/** The settings the sharing database of one device holds. */
export interface DeviceSettingsStore {
  stored: SharingDeviceSettings;
  /** While true the database refuses to store the settings. */
  refuseStore: boolean;
}

export const createDeviceSettingsStore = (
  stored: SharingDeviceSettings = { noticesMuted: false },
): DeviceSettingsStore => ({ stored, refuseStore: false });

export interface SyncDevice {
  sync: SharingSync;
  settings: DeviceSettingsStore;
  /** The saved items of the event, as the application holds them. */
  items(): readonly ShoppingItem[];
  item(itemId: string): ShoppingItem | undefined;
  fields(itemId: string): SharedItemFields | null;
  /** A change the user made on this device, already saved. */
  edit(itemId: string, patch: Partial<ShoppingItem>): void;
  editMany(patches: Readonly<Record<string, Partial<ShoppingItem>>>): void;
  /**
   * The app's add of one item. On a device that is not the host's, the check
   * before saving puts the item to the sync session first, as the bridge
   * does (`admitMemberAdd`): what it answered is returned, and with any
   * answer but "open" nothing is saved. The host's device saves and returns
   * "open".
   */
  add(item: ShoppingItem): MemberAddState;
  remove(itemId: string): void;
  /**
   * The event is saved with other items in one step, as a restore from a
   * backup does: nothing is put to the check before saving. Null: the event
   * is gone from the device.
   */
  replace(items: readonly ShoppingItem[] | null): void;
  /**
   * The list of the sharing database with the adds of this account the room
   * has not confirmed, by room. Handed to a second device, it is the same
   * database after a reload.
   */
  memberAdds: Map<string, { uid: string; itemIds: string[] }>;
  /** Every change the sync session brought into the event. */
  applied: ExternalItemChanges[];
  /** While true the application refuses changes from outside. */
  refuseApply: boolean;
  stored(): ReplicaRecord[];
  /** The outbox store of the sharing database, as it is now. */
  outbox(): OutboxRecord[];
  /** The store itself, to hand to the device that stands for a reload. */
  outboxStore: Map<string, unknown>;
  /** What the browser tells about the connection and the screen. */
  hint(hint: ConnectivityHint): void;
  room(): RoomSyncView;
  setSession(uid: string | null): void;
  setLinks(links: RoomLinkRecord[]): void;
  /** The tab's role changes, as when another tab takes the lock. */
  setLock(lock: SharingRuntimeState["lock"]): void;
  /** Everything the application has saved on this device. */
  snapshot(): PersistenceSnapshot;
  /** The maps, halls, settings and execute lists of the event. */
  source(): ExternalEventMapSource;
  /**
   * A change of maps, halls, settings or execute lists the user made on
   * this device, already saved. What it leaves equal keeps its identity, as
   * the application's own save does.
   */
  save(change: (draft: PersistenceSnapshot) => void): void;
  /** Every set of maps, halls and settings the sync session brought in. */
  layouts: ExternalMapLayoutChanges[];
  /** While true the application refuses maps and settings from outside. */
  refuseLayout: boolean;
  /** Every set of routes the sync session wrote into the event. */
  routesTaken: Array<readonly ExternalRouteChange[]>;
  /** While true the application refuses routes from outside. */
  refuseRoutes: boolean;
  /** What the device recorded about the room's maps, without the mark below. */
  mapStates(): MapStateRecord[];
  /** The mark that the event and the room's maps were brought in line once. */
  mapsSeeded(): boolean;
  routeStates(): RouteStateRecord[];
  /** The stores themselves, to hand to the device that stands for a reload. */
  sharedStates: SharedStateStores;
  /** Where the sheet of the event is on this device; null without the event. */
  sheetSource(): ExternalEventSheetSource | null;
  /** What the device recorded about the host's document, by room. */
  hostStateMarks: Map<string, HostStateMark>;
  /**
   * What the sharing database keeps about the handoffs, by room. Handed to a
   * second device, it is the same database after a reload.
   */
  handoffRecords: Map<string, unknown>;
  /** Every change a handoff made to an execute list of this device. */
  handoffMoves: Array<{ dayKey: string; itemId: string; move: string }>;
  /** While set, the application answers every such change with it. */
  moveAnswer: HandoffMoveOutcome | null;
  /** The user is in the middle of an operation on the lists. */
  operating: boolean;
}

/** The maps, halls, per-day settings and execute lists of a device's event. */
export interface SharedStores {
  maps?: Record<string, DayMapData>;
  hallDefinitions?: Record<string, HallDefinition[]>;
  consistency?: EventConsistencyV1;
  executeModeItems?: Record<string, string[]>;
  /** Where each map is shown on this device, by map name. */
  viewports?: Record<string, unknown>;
  rotations?: Record<string, unknown>;
  /** Default: the codec that works in place, without a worker. */
  codec?: MapCodec;
}

/** The stores of the sharing database for maps and own routes. */
export interface SharedStateStores {
  maps: Map<string, MapStateRecord>;
  routes: Map<string, RouteStateRecord>;
}

/**
 * What the sharing database holds for the marks of the other members'
 * execute lists: the kept copies by room, and the rooms whose candidate list
 * hides what other members hold.
 */
export interface PlacementStores {
  snapshots: Map<string, unknown>;
  hiddenRooms: Set<string>;
}

export const createPlacementStores = (): PlacementStores => ({
  snapshots: new Map(),
  hiddenRooms: new Set(),
});

export interface SyncDeviceOptions {
  uid: string;
  role: SharingRole;
  items: readonly ShoppingItem[];
  /**
   * With it the device shares maps, halls, per-day settings and routes, and
   * takes received ones in through the application's own plan. Without it
   * the device shares its items only.
   */
  shared?: SharedStores;
  /** What the sharing database holds; default: the records of `items`. */
  replicas?: ReplicaRecord[];
  signedIn?: boolean;
  /** What the sharing database holds as settings; default: none chosen. */
  settings?: DeviceSettingsStore;
  /**
   * The outbox store of the sharing database, by operation ID. Handed to a
   * second device, it is the same database after a reload. Default: empty.
   */
  outbox?: Map<string, unknown>;
  /** While true the outbox store refuses writes. */
  refuseOutbox?: () => boolean;
  /**
   * The list of the sharing database with the adds of this account the room
   * has not confirmed, by room. Handed to a second device, it is the same
   * database after a reload. Default: empty.
   */
  memberAdds?: Map<string, { uid: string; itemIds: string[] }>;
  /**
   * What the sharing database holds about the maps and the own routes.
   * Handed to a second device, it is the same database after a reload.
   */
  sharedStates?: SharedStateStores;
  /**
   * Whether the device holds the mark that its event and the room's maps
   * were brought in line once. Default: a host with fresh stores holds it
   * (the device that made the room); false makes a device that took the
   * room in.
   */
  mapsSeeded?: boolean;
  /**
   * With it (and `shared`) the device follows the routes of every other
   * member and works out the marks of their execute lists. Handed to a
   * second device, it is the same database after a reload.
   */
  placements?: PlacementStores;
  /**
   * With it the device keeps the room's document of the event's sheet when
   * it is the host's (SHR-DEV-004). `source`: where the sheet of the event
   * is on this device (default: the event was not made from a sheet).
   * `marks`: what the sharing database recorded, by room; handed to a second
   * device, it is the same database after a reload.
   */
  sheet?: {
    source?: EventMetadata;
    marks?: Map<string, HostStateMark>;
  };
  /**
   * With it (and `shared`) the device follows the handoffs of the room.
   * `records`: what the sharing database keeps about them, by room.
   * `moves: false`: the application offers no way to change an execute list
   * for a handoff (default: it does, through a stand-in that edits the list
   * of the day).
   */
  handoffs?: { records?: Map<string, unknown>; moves?: boolean };
  /**
   * Where in its range (0 to 1) a wait before a retry falls. Default: the
   * middle, so a wait is as long as its base.
   */
  random?: () => number;
  /** Whether the app is on screen. Default: it is. */
  visible?: () => boolean;
  /** Default: the room and the event of `seedRoom`. */
  roomId?: string;
  eventName?: string;
  /**
   * The room link says that the room is over for this device
   * (`RoomLinkRecord.ended`): an earlier session saw it stop for good.
   */
  ended?: boolean;
}

/** One device: its saved event, its sharing database and its sync session. */
export function createSyncDevice(
  world: Pick<FakeSharingWorld, "serverFor">,
  clock: Pick<ManualClock, "now" | "schedule"> &
    Partial<Pick<ManualClock, "track">>,
  options: SyncDeviceOptions,
): SyncDevice {
  // A clock of the machine needs no telling what the machine is doing.
  const track = <T>(work: Promise<T>): Promise<T> =>
    clock.track ? clock.track(work) : work;
  const roomId = options.roomId ?? ROOM_ID;
  const eventName = options.eventName ?? EVENT_NAME;
  let lists: Record<string, readonly ShoppingItem[]> = {
    [eventName]: [...options.items],
  };
  const replicas = new Map(
    (options.replicas ?? replicasOf(options.items, roomId)).map((record) => [
      record.itemId,
      record,
    ]),
  );
  let state: SharingRuntimeState = {
    database: "ready",
    databaseMessage: null,
    lock: { role: "owner", takenOver: false },
    links: [
      {
        schemaVersion: 1,
        roomId,
        eventName,
        state: "linked",
        uid: options.uid,
        role: options.role,
        linkedAt: 1,
        updatedAt: 1,
        ...(options.ended ? { ended: true as const } : {}),
      },
    ],
    replicaItemIds: {},
  };
  const runtimeListeners = new Set<(state: SharingRuntimeState) => void>();
  const sessionListeners = new Set<() => void>();
  let uid: string | null = options.signedIn === false ? null : options.uid;
  // A device that stands for a reload goes on after the IDs its outbox
  // already holds (the real IDs are random and never repeat).
  let operationCount = 0;
  for (const operationId of options.outbox?.keys() ?? []) {
    const stored = new RegExp(`^${options.uid}-op-(\\d+)$`).exec(operationId);
    if (stored) operationCount = Math.max(operationCount, Number(stored[1]));
  }
  const settings = options.settings ?? createDeviceSettingsStore();
  const stores = options.shared;
  const codec = stores?.codec ?? inPlaceMapCodec;
  const ofEvent = <T>(value: T | undefined): Record<string, T> =>
    value === undefined ? {} : { [eventName]: value };
  // Everything but the items, which `lists` holds.
  let saved: PersistenceSnapshot = {
    eventLists: {},
    eventMetadata: ofEvent(options.sheet?.source),
    executeModeItems: ofEvent(stores?.executeModeItems),
    dayModes: {},
    mapData: ofEvent(stores?.maps),
    mapRotationSettings: ofEvent(stores?.rotations),
    mapViewportSettings: ofEvent(stores?.viewports),
    routeSettings: {},
    hallDefinitions: ofEvent(stores?.hallDefinitions),
    hallRouteSettings: {},
    eventConsistency: ofEvent(stores?.consistency),
  };
  const mapStates =
    options.sharedStates?.maps ?? new Map<string, MapStateRecord>();
  // The device that made the room holds the mark from the start.
  if (options.mapsSeeded ?? (options.role === "host" && !options.sharedStates))
    mapStates.set(MAPS_SEEDED_STATE_ID, mapsSeededRecord(roomId));
  const routeStates =
    options.sharedStates?.routes ?? new Map<string, RouteStateRecord>();
  const outbox = options.outbox ?? new Map<string, unknown>();
  const memberAdds =
    options.memberAdds ?? new Map<string, { uid: string; itemIds: string[] }>();
  const hostStateMarks =
    options.sheet?.marks ?? new Map<string, HostStateMark>();
  const handoffRecords =
    options.handoffs?.records ?? new Map<string, unknown>();
  const hintListeners = new Set<(hint: ConnectivityHint) => void>();
  const device: SyncDevice = {
    sync: null as unknown as SharingSync,
    settings,
    items: () => lists[eventName] ?? [],
    item: (itemId) => device.items().find((item) => item.id === itemId),
    fields(itemId) {
      const item = device.item(itemId);
      return item ? toSharedItemFields(item) : null;
    },
    edit: (itemId, patch) => device.editMany({ [itemId]: patch }),
    editMany(patches) {
      commit(
        device.items().map((item) => {
          const patch = patches[item.id];
          return patch ? { ...item, ...patch } : item;
        }),
      );
    },
    add(item) {
      const answer =
        options.role === "host"
          ? "open"
          : device.sync.admitMemberAdd(eventName, item.id);
      if (answer === "open") commit([...device.items(), item]);
      return answer;
    },
    memberAdds,
    remove: (itemId) =>
      commit(device.items().filter((item) => item.id !== itemId)),
    replace(items) {
      if (items) {
        commit([...items]);
        return;
      }
      const { [eventName]: _gone, ...rest } = lists;
      lists = rest;
      device.sync.notifyCommitted(lists);
    },
    applied: [],
    refuseApply: false,
    stored: () => [...replicas.values()],
    outbox: () => [...outbox.values()] as OutboxRecord[],
    outboxStore: outbox,
    hint(hint) {
      for (const listener of [...hintListeners]) listener(hint);
    },
    room() {
      const view = device.sync
        .getState()
        .rooms.find((room) => room.roomId === roomId);
      if (!view) throw new Error("the room is not followed");
      return view;
    },
    setSession(next) {
      uid = next;
      for (const listener of [...sessionListeners]) listener();
    },
    setLinks(links) {
      state = { ...state, links };
      for (const listener of [...runtimeListeners]) listener(state);
    },
    setLock(lock) {
      state = { ...state, lock };
      for (const listener of [...runtimeListeners]) listener(state);
    },
    snapshot: () => ({
      ...saved,
      eventLists: lists as Record<string, unknown[]>,
    }),
    source() {
      const source = readExternalEventMapSource(device.snapshot(), eventName);
      if (!source) throw new Error("the event is gone");
      return source;
    },
    save(change) {
      const draft = structuredClone(device.snapshot());
      change(draft);
      adopt(draft);
    },
    layouts: [],
    refuseLayout: false,
    routesTaken: [],
    refuseRoutes: false,
    mapStates: () =>
      [...mapStates.values()].filter(
        (record) =>
          record.mapId !== MAPS_SEEDED_STATE_ID &&
          record.mapId !== MAPS_SERVER_MARK_STATE_ID,
      ),
    mapsSeeded: () => mapStates.has(MAPS_SEEDED_STATE_ID),
    routeStates: () => [...routeStates.values()],
    sharedStates: { maps: mapStates, routes: routeStates },
    sheetSource: () =>
      readExternalEventSheetSource(device.snapshot(), eventName),
    hostStateMarks,
    handoffRecords,
    handoffMoves: [],
    moveAnswer: null,
    operating: false,
  };
  const commit = (next: readonly ShoppingItem[]): void => {
    lists = { ...lists, [eventName]: next };
    device.sync.notifyCommitted(lists);
  };
  /** A saved state replaces the present one; equal parts keep their identity. */
  function adopt(next: PersistenceSnapshot): void {
    const merged = reuseEqualReferences(device.snapshot(), next);
    saved = merged;
    lists = merged.eventLists as Record<string, readonly ShoppingItem[]>;
    device.sync.notifyCommitted(lists);
  }
  const mapApplication: ExternalMapLayoutPort = {
    readEventMaps: (name) =>
      readExternalEventMapSource(device.snapshot(), name),
    async applyMapLayout(name, compute) {
      if (device.refuseLayout) throw new Error("refused");
      const draft = structuredClone(device.snapshot());
      const current = readExternalEventMapSource(draft, name);
      const changes = current ? compute(current) : null;
      if (!changes) return;
      device.layouts.push(changes);
      const plan = planExternalMapLayout(draft, name, changes);
      if (!plan.skipCommit) adopt(plan.snapshot);
    },
  };
  const application: ExternalItemChangePort = {
    readItems: (eventName) => lists[eventName] ?? null,
    async applyItemChanges(eventName, compute) {
      if (device.refuseApply) throw new Error("refused");
      const current = lists[eventName];
      const changes = current ? compute(current) : null;
      if (!current || !changes) return;
      device.applied.push(changes);
      commit(applyChanges(current, changes));
    },
  };
  device.sync = createSharingSync({
    runtime: {
      getState: () => state,
      subscribe(listener) {
        runtimeListeners.add(listener);
        return () => runtimeListeners.delete(listener);
      },
      listReplicas: async () => [...replicas.values()],
      storeReplicas: async (records) => {
        for (const record of records) replicas.set(record.itemId, record);
      },
      listOutbox: async (room) =>
        [...outbox.values()].filter(
          (record) => (record as { roomId?: unknown }).roomId === room,
        ),
      storeOutbox: async (records, removed = []) => {
        if (options.refuseOutbox?.()) throw new Error("refused");
        for (const operationId of removed) outbox.delete(operationId);
        for (const record of records)
          outbox.set(record.operationId, structuredClone(record));
      },
      readDeviceSettings: async () => ({ ...settings.stored }),
      storeDeviceSettings: async (next) => {
        if (settings.refuseStore) throw new Error("refused");
        settings.stored = { ...next };
      },
      readMemberAdds: async (room, account) => {
        const record = memberAdds.get(room);
        return record?.uid === account ? [...record.itemIds] : [];
      },
      storeMemberAdds: async (room, account, itemIds) => {
        if (itemIds.length)
          memberAdds.set(room, { uid: account, itemIds: [...itemIds] });
        else memberAdds.delete(room);
      },
    },
    session: () =>
      uid === null ? null : { uid, server: world.serverFor(uid) },
    subscribeSession(listener) {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    },
    application,
    ...(stores
      ? {
          shared: {
            application: mapApplication,
            routes: {
              async applyRoutes(name, compute) {
                if (device.refuseRoutes) throw new Error("refused");
                const draft = structuredClone(device.snapshot());
                const current = readExternalEventMapSource(draft, name);
                const changes = current ? compute(current) : null;
                if (!changes) return;
                device.routesTaken.push(changes);
                const plan = planExternalRoutes(draft, name, changes);
                if (!plan.skipCommit) adopt(plan.snapshot);
              },
            },
            codec: {
              digest: (map) => track(codec.digest(map)),
              pack: (map) => track(codec.pack(map)),
              unpack: (claim, parts) => track(codec.unpack(claim, parts)),
            },
            store: {
              listMapStates: async () => [...mapStates.values()],
              storeMapStates: async (records, removed = []) => {
                for (const record of records)
                  mapStates.set(record.mapId, record);
                for (const { mapId } of removed) mapStates.delete(mapId);
              },
              listRouteStates: async () => [...routeStates.values()],
              storeRouteStates: async (records) => {
                for (const record of records)
                  routeStates.set(record.dayKey, record);
              },
            },
          },
        }
      : {}),
    ...(options.placements
      ? {
          placements: {
            readPlacementSnapshot: async (room) =>
              structuredClone(options.placements?.snapshots.get(room) ?? null),
            storePlacementSnapshot: async (room, snapshot) => {
              if (snapshot === null || snapshot === undefined)
                options.placements?.snapshots.delete(room);
              else
                options.placements?.snapshots.set(
                  room,
                  structuredClone(snapshot),
                );
            },
            readPlacementFilterRooms: async () => [
              ...(options.placements?.hiddenRooms ?? []),
            ],
            storePlacementFilterRoom: async (room, hidden) => {
              if (hidden) options.placements?.hiddenRooms.add(room);
              else options.placements?.hiddenRooms.delete(room);
            },
          },
        }
      : {}),
    ...(options.sheet
      ? {
          hostState: {
            application: {
              readEventSheetSource: (name) =>
                readExternalEventSheetSource(device.snapshot(), name),
              async applyEventSheetSource(name, compute) {
                const draft = structuredClone(device.snapshot());
                const current = readExternalEventSheetSource(draft, name);
                const next = current ? compute(current) : null;
                if (!next) return;
                const plan = planExternalEventSheetSource(draft, name, next);
                if (!plan.skipCommit) adopt(plan.snapshot);
              },
            },
            store: {
              readHostStateMark: async (room) => {
                const mark = hostStateMarks.get(room);
                return mark ? { ...mark } : null;
              },
              storeHostStateMark: async (room, mark) => {
                if (mark) hostStateMarks.set(room, { ...mark });
                else hostStateMarks.delete(room);
              },
            },
          },
        }
      : {}),
    ...(options.handoffs
      ? {
          handoffs: {
            store: {
              readHandoffRecord: async (room) =>
                structuredClone(handoffRecords.get(room) ?? null),
              storeHandoffRecord: async (room, record) => {
                if (record === null || record === undefined)
                  handoffRecords.delete(room);
                else handoffRecords.set(room, structuredClone(record));
              },
            },
            ...(options.handoffs.moves === false
              ? {}
              : {
                  routes: {
                    userIsOperating: () => device.operating,
                    // The application's own planner, on the device's data.
                    async changeRouteItems(name, dayKey, changes) {
                      if (device.moveAnswer)
                        return changes.map(() => device.moveAnswer!);
                      const planned = planExternalRouteItems(
                        structuredClone(device.snapshot()),
                        name,
                        dayKey,
                        changes,
                      );
                      changes.forEach((change, index) => {
                        if (
                          change.kind !== "order" &&
                          planned.outcomes[index] === "moved"
                        )
                          device.handoffMoves.push({
                            dayKey,
                            itemId: change.itemId,
                            move: change.kind,
                          });
                      });
                      if (!planned.plan.skipCommit)
                        adopt(planned.plan.snapshot);
                      return planned.outcomes;
                    },
                  },
                }),
          },
        }
      : {}),
    now: clock.now,
    newId: () => `${options.uid}-op-${++operationCount}`,
    schedule: clock.schedule,
    visible: options.visible ?? (() => true),
    random: options.random ?? (() => 0.5),
    connectivity(listener) {
      hintListeners.add(listener);
      return () => hintListeners.delete(listener);
    },
  });
  return device;
}

/** The shared fields the server holds for an item; null when deleted or absent. */
export function serverFields(
  world: FakeSharingWorld,
  itemId: string,
): SharedItemFields | null {
  const record = world.items.get(ROOM_ID)?.get(itemId);
  return record && !record.deleted ? record.fields : null;
}

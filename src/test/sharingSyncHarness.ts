import type {
  ExternalItemChangePort,
  ExternalItemChanges,
} from "../app/ports/ExternalItemChangePort";
import {
  createSharingSync,
  type SharingSync,
} from "../features/sharing/data/sharingSync";
import { MEMBER_COLORS } from "../features/sharing/domain/roomDocuments";
import {
  toSharedItemFields,
  type ServerItemRecord,
  type SharedItemFields,
} from "../features/sharing/domain/sharedItem";
import type { RoomSyncView } from "../features/sharing/domain/syncState";
import type {
  ReplicaRecord,
  RoomLinkRecord,
  SharingDeviceSettings,
  SharingRole,
  SharingRuntimeState,
} from "../features/sharing/types";
import type { ShoppingItem } from "../types/item";
import type { FakeSharingWorld } from "./sharingFakeServer";

/** Timers the test moves. Nothing runs by the clock of the machine. */
export function createManualClock(start = 1_800_000_000_000) {
  let time = start;
  let tasks: Array<{ at: number; work: () => void }> = [];
  const turn = async (): Promise<void> => {
    for (let index = 0; index < 30; index += 1) await Promise.resolve();
  };
  return {
    now: () => time,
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
    protocolVersion: "sharing-fs-v1",
    eventLabel: EVENT_NAME,
    hostUid: "host",
    status: "open",
    memberUids: ["host", ...memberUids],
    maxMembers: 4,
    acceptingMembers: true,
    itemCount: items.length,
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
      const { limitedPurchasedQuantity, ...rest } = fields;
      const updated: ShoppingItem = { ...item, ...rest };
      if (limitedPurchasedQuantity === null)
        delete updated.limitedPurchasedQuantity;
      else updated.limitedPurchasedQuantity = limitedPurchasedQuantity;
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
  add(item: ShoppingItem): void;
  remove(itemId: string): void;
  /**
   * The event is saved with other items in one step, as a restore from a
   * backup does. Null: the event is gone from the device.
   */
  replace(items: readonly ShoppingItem[] | null): void;
  /** Every change the sync session brought into the event. */
  applied: ExternalItemChanges[];
  /** While true the application refuses changes from outside. */
  refuseApply: boolean;
  stored(): ReplicaRecord[];
  room(): RoomSyncView;
  setSession(uid: string | null): void;
  setLinks(links: RoomLinkRecord[]): void;
  /** The tab's role changes, as when another tab takes the lock. */
  setLock(lock: SharingRuntimeState["lock"]): void;
}

export interface SyncDeviceOptions {
  uid: string;
  role: SharingRole;
  items: readonly ShoppingItem[];
  /** What the sharing database holds; default: the records of `items`. */
  replicas?: ReplicaRecord[];
  signedIn?: boolean;
  /** What the sharing database holds as settings; default: none chosen. */
  settings?: DeviceSettingsStore;
  /** Default: the room and the event of `seedRoom`. */
  roomId?: string;
  eventName?: string;
}

/** One device: its saved event, its sharing database and its sync session. */
export function createSyncDevice(
  world: Pick<FakeSharingWorld, "serverFor">,
  clock: Pick<ManualClock, "now" | "schedule">,
  options: SyncDeviceOptions,
): SyncDevice {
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
      },
    ],
    replicaItemIds: {},
  };
  const runtimeListeners = new Set<(state: SharingRuntimeState) => void>();
  const sessionListeners = new Set<() => void>();
  let uid: string | null = options.signedIn === false ? null : options.uid;
  let operationCount = 0;
  const settings = options.settings ?? createDeviceSettingsStore();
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
    add: (item) => commit([...device.items(), item]),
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
  };
  const commit = (next: readonly ShoppingItem[]): void => {
    lists = { ...lists, [eventName]: next };
    device.sync.notifyCommitted(lists);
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
      readDeviceSettings: async () => ({ ...settings.stored }),
      storeDeviceSettings: async (next) => {
        if (settings.refuseStore) throw new Error("refused");
        settings.stored = { ...next };
      },
    },
    session: () =>
      uid === null ? null : { uid, server: world.serverFor(uid) },
    subscribeSession(listener) {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    },
    application,
    now: clock.now,
    newId: () => `${options.uid}-op-${++operationCount}`,
    schedule: clock.schedule,
    visible: () => true,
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

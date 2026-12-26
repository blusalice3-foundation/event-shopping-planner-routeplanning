import { SharingError, isSharingError } from "../domain/errors";
import type { SharingRuntime, SharingRuntimeState } from "../types";
import { openSharingDatabase } from "./sharingDb";
import {
  createSharingRepository,
  type SharingRepository,
} from "./sharingRepository";
import {
  browserLockManager,
  startSharingTabLock,
  type SharingLockManager,
} from "./sharingTabLock";

/** Tells the other tabs that the room links changed. Carries no content. */
export const SHARING_CHANNEL_NAME = "esp-sharing-local-v1";

export interface SharingChannel {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface SharingRuntimeDependencies {
  openDatabase?(options: { onClosed(): void }): Promise<IDBDatabase>;
  locks?: SharingLockManager | null;
  createChannel?(): SharingChannel | null;
  now?(): number;
}

const defaultChannel = (): SharingChannel | null =>
  typeof BroadcastChannel === "function"
    ? (new BroadcastChannel(SHARING_CHANNEL_NAME) as unknown as SharingChannel)
    : null;

export function startSharingRuntime(
  dependencies: SharingRuntimeDependencies = {},
): SharingRuntime {
  const openDatabase =
    dependencies.openDatabase ??
    ((options: { onClosed(): void }) => openSharingDatabase(options));
  const now = dependencies.now ?? Date.now;
  const lock = startSharingTabLock(
    dependencies.locks === undefined
      ? browserLockManager()
      : dependencies.locks,
  );
  const listeners = new Set<(state: SharingRuntimeState) => void>();
  let state: SharingRuntimeState = {
    database: "opening",
    databaseMessage: null,
    lock: lock.getState(),
    links: [],
    replicaItemIds: {},
  };
  let stopped = false;
  let connection: Promise<{
    db: IDBDatabase;
    repository: SharingRepository;
  }> | null = null;
  let readSequence = 0;

  const set = (patch: Partial<SharingRuntimeState>): void => {
    if (stopped) return;
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener(state);
  };
  const markUnavailable = (error: unknown): void => {
    connection = null;
    set({
      database: "unavailable",
      databaseMessage:
        error instanceof Error
          ? error.message
          : "共有用の保存領域を利用できません。",
      // Nothing is known about the links any more; none is assumed.
      links: [],
      replicaItemIds: {},
    });
  };
  const connect = (): Promise<{
    db: IDBDatabase;
    repository: SharingRepository;
  }> => {
    if (stopped)
      return Promise.reject(
        new SharingError("sharing-disabled", "共有機能は停止しています。"),
      );
    if (connection) return connection;
    const opening = openDatabase({
      onClosed: () => {
        if (connection === opening)
          markUnavailable(
            new SharingError(
              "sharing-database-unavailable",
              "共有用の保存領域が閉じられました。",
            ),
          );
      },
    }).then((db) => {
      if (stopped) db.close();
      return { db, repository: createSharingRepository(db, now) };
    });
    connection = opening;
    opening.catch((error: unknown) => {
      if (connection === opening) markUnavailable(error);
    });
    return opening;
  };
  /** Runs one repository call; a storage failure turns sharing off here. */
  const withRepository = async <T>(
    call: (repository: SharingRepository) => Promise<T>,
  ): Promise<T> => {
    const current = connect();
    try {
      return await call((await current).repository);
    } catch (error) {
      if (
        isSharingError(error, "sharing-database-unavailable") &&
        connection === current
      )
        markUnavailable(error);
      throw error;
    }
  };
  const read = async (): Promise<void> => {
    const sequence = ++readSequence;
    const result = await withRepository(async (repository) => {
      const links = await repository.listRoomLinks();
      const replicaItemIds: Record<string, readonly string[]> = {};
      for (const link of links)
        replicaItemIds[link.roomId] = await repository.listReplicaItemIds(
          link.roomId,
        );
      return { links, replicaItemIds };
    });
    // A later read has newer content.
    if (sequence !== readSequence) return;
    set({ database: "ready", databaseMessage: null, ...result });
  };

  const channel = (dependencies.createChannel ?? defaultChannel)();
  if (channel)
    channel.onmessage = () => {
      void read().catch(() => {});
    };
  const announce = (): void => {
    try {
      channel?.postMessage({ type: "room-links-changed" });
    } catch {
      // The other tabs read the links again when they next start.
    }
  };
  const write = async <T>(
    call: (repository: SharingRepository) => Promise<T>,
  ): Promise<T> => {
    const result = await withRepository(call);
    await read();
    announce();
    return result;
  };

  lock.subscribe((next) => set({ lock: next }));
  const started = read().catch(() => {});

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    whenStarted: () => started,
    saveRoomLink: (link, replicas) =>
      write((repository) => repository.saveRoomLink(link, replicas)),
    putReplicas: (records) =>
      write((repository) => repository.putReplicas(records)),
    setRoomEnded: async (roomId, ended) => {
      // The links are read again, and the other tabs told, only for a change.
      const changed = await withRepository((repository) =>
        repository.setRoomEnded(roomId, ended),
      );
      if (!changed) return;
      await read();
      announce();
    },
    listReplicas: (roomId) =>
      withRepository((repository) => repository.listReplicas(roomId)),
    storeReplicas: async (records) => {
      await withRepository((repository) => repository.putReplicas(records));
      // The state lists the item IDs of each room: add the new ones here,
      // without reading the database again.
      let replicaItemIds = state.replicaItemIds;
      for (const record of records) {
        const known = replicaItemIds[record.roomId];
        if (!known || known.includes(record.itemId)) continue;
        replicaItemIds = {
          ...replicaItemIds,
          [record.roomId]: [...known, record.itemId],
        };
      }
      if (replicaItemIds !== state.replicaItemIds) set({ replicaItemIds });
    },
    listMapStates: (roomId) =>
      withRepository((repository) => repository.listMapStates(roomId)),
    storeMapStates: (records, removed) =>
      withRepository((repository) => repository.putMapStates(records, removed)),
    listRouteStates: (roomId) =>
      withRepository((repository) => repository.listRouteStates(roomId)),
    storeRouteStates: (records) =>
      withRepository((repository) => repository.putRouteStates(records)),
    listOutbox: (roomId) =>
      withRepository((repository) => repository.listOutbox(roomId)),
    storeOutbox: (records, removedOperationIds) =>
      withRepository((repository) =>
        repository.putOutbox(records, removedOperationIds),
      ),
    readDeviceSettings: () =>
      withRepository((repository) => repository.readDeviceSettings()),
    storeDeviceSettings: (settings) =>
      withRepository((repository) => repository.saveDeviceSettings(settings)),
    readPlacementSnapshot: (roomId) =>
      withRepository((repository) => repository.readPlacementSnapshot(roomId)),
    storePlacementSnapshot: (roomId, snapshot) =>
      withRepository((repository) =>
        repository.savePlacementSnapshot(roomId, snapshot),
      ),
    readPlacementFilterRooms: () =>
      withRepository((repository) => repository.readPlacementFilterRooms()),
    storePlacementFilterRoom: (roomId, hidden) =>
      withRepository((repository) =>
        repository.savePlacementFilterRoom(roomId, hidden),
      ),
    readHostStateMark: (roomId) =>
      withRepository((repository) => repository.readHostStateMark(roomId)),
    storeHostStateMark: (roomId, mark) =>
      withRepository((repository) =>
        repository.saveHostStateMark(roomId, mark),
      ),
    readMemberAdds: (roomId, uid) =>
      withRepository((repository) => repository.readMemberAdds(roomId, uid)),
    storeMemberAdds: (roomId, uid, itemIds) =>
      withRepository((repository) =>
        repository.saveMemberAdds(roomId, uid, itemIds),
      ),
    readHandoffRecord: (roomId) =>
      withRepository((repository) => repository.readHandoffRecord(roomId)),
    storeHandoffRecord: (roomId, record) =>
      withRepository((repository) =>
        repository.saveHandoffRecord(roomId, record),
      ),
    applyEventIdentityChange: async (change) => {
      const changed = await withRepository((repository) =>
        repository.applyEventIdentityChange(change),
      );
      if (!changed.length) return;
      await read();
      announce();
    },
    relinkRoom: async (roomId, eventName) => {
      await write((repository) => repository.relinkRoom(roomId, eventName));
    },
    removeRoom: (roomId) =>
      write((repository) => repository.removeRoom(roomId)),
    refresh: read,
    takeOverLock: () => lock.takeOver(),
    stop() {
      if (stopped) return;
      stopped = true;
      listeners.clear();
      lock.release();
      if (channel) {
        channel.onmessage = null;
        channel.close();
      }
      const current = connection;
      connection = null;
      void current?.then(
        ({ db }) => db.close(),
        () => {},
      );
    },
  };
}

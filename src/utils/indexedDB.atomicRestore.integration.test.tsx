import { createEventConsistency } from "../types/consistency";
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DayMapData } from "../types/map";
import { db, type AppData } from "./indexedDB";
import * as mapPersistence from "./mapDataPersistence";
import { openDatabase } from "../persistence/db/openDatabase";
import {
  createNextPersistenceCheckpoint,
  prepareMetadataForPayload,
} from "../persistence/internal/persistenceCore";
import {
  createPersistenceMetadataKey,
  createPersistenceCheckpointKey,
} from "./persistenceResilience";

const RESTORE_STORE_NAMES = [
  db.STORES.EVENT_CONSISTENCY,
  db.STORES.EVENT_LISTS,
  db.STORES.EVENT_METADATA,
  db.STORES.EXECUTE_MODE_ITEMS,
  db.STORES.DAY_MODES,
  db.STORES.MAP_DATA,
  db.STORES.MAP_ROTATION_SETTINGS,
  db.STORES.ROUTE_SETTINGS,
  db.STORES.HALL_DEFINITIONS,
  db.STORES.HALL_ROUTE_SETTINGS,
  db.STORES.MAP_VIEWPORT_SETTINGS,
] as const;

const ORDINARY_STORE_NAMES = RESTORE_STORE_NAMES.filter(
  (storeName) => storeName !== db.STORES.MAP_DATA,
);

const FALLBACK_KEYS = [
  "eventShoppingLists",
  "eventMetadata",
  "executeModeItems",
  "dayModes",
  "mapData",
  "mapRotationSettings",
  "routeSettings",
  "hallDefinitions",
  "hallRouteSettings",
  "mapViewportSettings",
] as const;

function makeDayMap(marker: string): DayMapData {
  return {
    sheetName: `${marker}シート`,
    maxRow: 1,
    maxCol: 1,
    cells: [
      {
        row: 1,
        col: 1,
        value: marker,
        backgroundColor: null,
        fontColor: null,
        borders: {
          top: null,
          right: null,
          bottom: null,
          left: null,
        },
        isMerged: false,
        isVerticalText: false,
      },
    ],
    mergedCells: [],
    blocks: [],
  };
}

function makeAppData(marker: string): AppData {
  const eventName = `${marker}イベント`;

  return {
    eventConsistency: { [eventName]: createEventConsistency() },
    eventLists: {
      [eventName]: [{ id: `${marker}-item`, title: `${marker}頒布物` }],
    },
    eventMetadata: {
      [eventName]: { source: marker },
    },
    executeModeItems: {
      [eventName]: { "1日目": [`${marker}-item`] },
    },
    dayModes: {
      [eventName]: { "1日目": `${marker}モード` },
    },
    mapData: {
      [eventName]: {
        "1日目マップ": makeDayMap(`${marker}-day-1`),
        "2日目マップ": makeDayMap(`${marker}-day-2`),
      },
    },
    mapRotationSettings: {
      [eventName]: { "1日目マップ": { rotation: marker.length } },
    },
    routeSettings: {
      [eventName]: { "1日目マップ": { route: marker } },
    },
    hallDefinitions: {
      [eventName]: { "1日目マップ": [{ id: `${marker}-hall` }] },
    },
    hallRouteSettings: {
      [eventName]: { "1日目マップ": { order: [`${marker}-hall`] } },
    },
    mapViewportSettings: {
      [eventName]: { "1日目マップ": { scale: marker.length } },
    },
  };
}

async function readRawRestoreStores(): Promise<Record<string, unknown>> {
  return Object.fromEntries(
    await Promise.all(
      RESTORE_STORE_NAMES.map(async (storeName) => [
        storeName,
        await db.getAllData(storeName),
      ]),
    ),
  );
}

function setFallbackMarkers(marker: string): void {
  FALLBACK_KEYS.forEach((key) => {
    localStorage.setItem(key, `${marker}:${key}`);
  });
}

function expectFallbackMarkers(marker: string): void {
  FALLBACK_KEYS.forEach((key) => {
    expect(localStorage.getItem(key)).toBe(`${marker}:${key}`);
  });
}

describe("db.restoreAppDataAtomically", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("replaces all ten app-data stores and leaves the sync queue untouched", async () => {
    const restoredData = makeAppData("成功");
    const syncQueue = [{ id: "keep-sync-queue" }];
    localStorage.clear();
    setFallbackMarkers("成功前");
    await db.saveSyncQueue(syncQueue);

    await expect(
      db.restoreAppDataAtomically(restoredData),
    ).resolves.toBeUndefined();

    expect(await db.getAllAppData()).toEqual(restoredData);
    const rawStores = await readRawRestoreStores();
    ORDINARY_STORE_NAMES.forEach((storeName) => {
      expect(Object.keys(rawStores[storeName] as object)).toEqual(["data"]);
    });
    expect(Object.keys(rawStores[db.STORES.MAP_DATA] as object).sort()).toEqual(
      [
        'mapData:["成功イベント","1日目マップ"]',
        'mapData:["成功イベント","2日目マップ"]',
      ],
    );
    expect(await db.loadSyncQueue()).toMatchObject({
      status: "ok",
      data: syncQueue,
    });
    expectFallbackMarkers("成功前");
  });

  it("normalizes an empty map event during atomic restore without leaving a split record", async () => {
    const restoredData = {
      ...makeAppData("空map復元"),
      mapData: { 空map復元イベント: {} },
    };
    localStorage.clear();

    await expect(
      db.restoreAppDataAtomically(restoredData),
    ).resolves.toBeUndefined();

    expect(await db.loadMapData()).toMatchObject({
      status: "missing",
      data: null,
    });
    expect(await db.getAllKeys(db.STORES.MAP_DATA)).toEqual([]);
  });

  it("updates only added, changed, and removed map records", async () => {
    const initialData = makeAppData("差分");
    const eventName = "差分イベント";
    initialData.mapData[eventName]["削除対象マップ"] =
      makeDayMap("removed-map");
    await db.restoreAppDataAtomically(initialData);

    const restoredData: AppData = {
      ...initialData,
      mapData: {
        [eventName]: {
          "1日目マップ": initialData.mapData[eventName]["1日目マップ"],
          "2日目マップ": makeDayMap("changed-map"),
          追加対象マップ: makeDayMap("added-map"),
        },
      },
    };
    const putSpy = vi.spyOn(IDBObjectStore.prototype, "put");
    const deleteSpy = vi.spyOn(IDBObjectStore.prototype, "delete");

    await db.restoreAppDataAtomically(restoredData);

    const mapPutKeys = putSpy.mock.calls.flatMap((args, index) =>
      (putSpy.mock.contexts[index] as IDBObjectStore).name ===
      db.STORES.MAP_DATA
        ? [String(args[1])]
        : [],
    );
    const mapDeleteKeys = deleteSpy.mock.calls.flatMap((args, index) =>
      (deleteSpy.mock.contexts[index] as IDBObjectStore).name ===
      db.STORES.MAP_DATA
        ? [String(args[0])]
        : [],
    );

    expect(mapPutKeys.sort()).toEqual(
      [
        `mapData:${JSON.stringify([eventName, "2日目マップ"])}`,
        `mapData:${JSON.stringify([eventName, "追加対象マップ"])}`,
      ].sort(),
    );
    expect(mapDeleteKeys).toEqual([
      `mapData:${JSON.stringify([eventName, "削除対象マップ"])}`,
    ]);
    expect(await db.getAllAppData()).toEqual(restoredData);
  });

  it("rolls back a mid-restore DataCloneError and succeeds on retry", async () => {
    const initialData = makeAppData("復元前");
    const retryData = makeAppData("再成功");
    const syncQueue = [{ id: "still-in-sync-queue" }];
    localStorage.clear();
    await db.saveSyncQueue(syncQueue);
    await db.restoreAppDataAtomically(initialData);
    const beforeFailure = await readRawRestoreStores();
    setFallbackMarkers("失敗前");

    const failingData: AppData = {
      ...makeAppData("失敗候補"),
      routeSettings: {
        失敗候補イベント: {
          "1日目マップ": {
            uncloneable: () => "DataCloneError",
          },
        },
      },
    };

    await expect(
      db.restoreAppDataAtomically(failingData),
    ).rejects.toMatchObject({
      name: "DataCloneError",
    });

    expect(await readRawRestoreStores()).toEqual(beforeFailure);
    expect(await db.getAllAppData()).toEqual(initialData);
    expect(await db.loadSyncQueue()).toMatchObject({
      status: "ok",
      data: syncQueue,
    });
    expectFallbackMarkers("失敗前");

    await expect(
      db.restoreAppDataAtomically(retryData),
    ).resolves.toBeUndefined();

    expect(await db.getAllAppData()).toEqual(retryData);
    expect(await db.loadSyncQueue()).toMatchObject({
      status: "ok",
      data: syncQueue,
    });
    expectFallbackMarkers("失敗前");
  });

  it("does not touch legacy sources while restoring", async () => {
    const restoredData = makeAppData("後片付け失敗");
    localStorage.clear();
    setFallbackMarkers("削除前");
    const cleanupError = new Error("localStorage is locked");
    vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => {
      throw cleanupError;
    });

    await expect(
      db.restoreAppDataAtomically(restoredData),
    ).resolves.toBeUndefined();

    expect(await db.getAllAppData()).toEqual(restoredData);
    expectFallbackMarkers("削除前");
    expect(Storage.prototype.removeItem).not.toHaveBeenCalled();
  });
});
it("writes only changed stores while checking every durable root", async () => {
  await db.restoreAppDataAtomically(makeAppData("差分保存"));
  const before = await db.readApplicationSnapshot();
  const next = {
    ...before.snapshot,
    dayModes: { 差分保存イベント: { "1日目": "execute" } },
  };
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  try {
    await db.commitApplicationSnapshotAtomically(next, {
      expectedRoots: before.expectedRoots,
      changedStoresOnly: true,
    });
    expect(
      [
        ...new Set(
          put.mock.instances.map((store) => (store as IDBObjectStore).name),
        ),
      ].sort(),
    ).toEqual([db.STORES.DAY_MODES, db.STORES.SYNC_QUEUE].sort());
    expect(await db.getAllAppData()).toEqual(next);
    const after = await db.readApplicationSnapshot();
    const roots = (read: typeof before) =>
      (read.expectedRoots as { roots: Map<string, unknown> }).roots;
    for (const store of RESTORE_STORE_NAMES) {
      if (store === db.STORES.DAY_MODES)
        expect(roots(after).get(store)).not.toEqual(roots(before).get(store));
      else expect(roots(after).get(store)).toEqual(roots(before).get(store));
    }
    put.mockClear();
    await db.commitApplicationSnapshotAtomically(after.snapshot, {
      expectedRoots: after.expectedRoots,
      changedStoresOnly: true,
    });
    expect(
      [
        ...new Set(
          put.mock.instances.map((store) => (store as IDBObjectStore).name),
        ),
      ].sort(),
    ).toEqual([db.STORES.DAY_MODES, db.STORES.SYNC_QUEUE].sort());
  } finally {
    put.mockRestore();
  }
});

it("writes only changed stores when the observed snapshot is privately frozen", async () => {
  await db.restoreAppDataAtomically(makeAppData("凍結差分"));
  // The worker's full read shares one deep-frozen snapshot; the main thread
  // submits an unfrozen structured clone of it with its own changes.
  const before = await db.readApplicationSnapshot({ shareVerified: true });
  expect(Object.isFrozen(before.snapshot.mapData)).toBe(true);
  const next = structuredClone(before.snapshot);
  next.dayModes = { 凍結差分イベント: { "1日目": "execute" } };
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  const normalize = vi.spyOn(mapPersistence, "normalizeMapDataForPersistence");
  try {
    await db.commitApplicationSnapshotAtomically(next, {
      expectedRoots: before.expectedRoots,
      changedStoresOnly: true,
    });
    expect(
      [
        ...new Set(
          put.mock.instances.map((store) => (store as IDBObjectStore).name),
        ),
      ].sort(),
    ).toEqual([db.STORES.DAY_MODES, db.STORES.SYNC_QUEUE].sort());
    expect(normalize).not.toHaveBeenCalled();
  } finally {
    put.mockRestore();
    normalize.mockRestore();
  }
  expect(await db.getAllAppData()).toEqual(next);
  const after = await db.readApplicationSnapshot();
  const roots = (read: typeof before) =>
    (read.expectedRoots as { roots: Map<string, unknown> }).roots;
  for (const store of RESTORE_STORE_NAMES) {
    if (store === db.STORES.DAY_MODES)
      expect(roots(after).get(store)).not.toEqual(roots(before).get(store));
    else expect(roots(after).get(store)).toEqual(roots(before).get(store));
  }
});

it("reuses the verified cache for the worker's full read until a durable head changes", async () => {
  await db.restoreAppDataAtomically(makeAppData("読直省略"));
  const options = { shareVerified: true, prepareScopedCommands: true };
  const first = await db.readApplicationSnapshot(options);
  const readStores = async (read: () => Promise<unknown>) => {
    const get = vi.spyOn(IDBObjectStore.prototype, "get");
    const cursor = vi.spyOn(IDBObjectStore.prototype, "openCursor");
    try {
      await read();
      return [
        ...new Set(
          [...get.mock.instances, ...cursor.mock.instances].map(
            (store) => (store as IDBObjectStore).name,
          ),
        ),
      ].sort();
    } finally {
      get.mockRestore();
      cursor.mockRestore();
    }
  };
  let second!: typeof first;
  expect(
    await readStores(async () => {
      second = await db.readApplicationSnapshot(options);
    }),
  ).toEqual([db.STORES.SYNC_QUEUE]);
  expect(second.snapshot).toBe(first.snapshot);
  expect(second.expectedRoots).not.toBe(first.expectedRoots);

  // A save from the cached read still writes only what changed and keeps the cache usable.
  const next = structuredClone(second.snapshot);
  next.dayModes = { 読直省略イベント: { "1日目": "execute" } };
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  try {
    await db.commitApplicationSnapshotAtomically(next, {
      expectedRoots: second.expectedRoots,
      changedStoresOnly: true,
    });
    expect(
      [
        ...new Set(
          put.mock.instances.map((store) => (store as IDBObjectStore).name),
        ),
      ].sort(),
    ).toEqual([db.STORES.DAY_MODES, db.STORES.SYNC_QUEUE].sort());
  } finally {
    put.mockRestore();
  }
  let third!: typeof first;
  expect(
    await readStores(async () => {
      third = await db.readApplicationSnapshot(options);
    }),
  ).toEqual([db.STORES.SYNC_QUEUE]);
  expect(third.snapshot).toEqual(next);

  // Another writer moves a durable head: the cache is refused and every store is read again.
  const remoteModes = { 読直省略イベント: { "1日目": "focus" } };
  await db.saveDayModes(remoteModes);
  let fourth!: typeof first;
  expect(
    (
      await readStores(async () => {
        fourth = await db.readApplicationSnapshot(options);
      })
    ).length,
  ).toBeGreaterThan(1);
  expect(fourth.snapshot).not.toBe(third.snapshot);
  expect(fourth.snapshot.dayModes).toEqual(remoteModes);
  expect(await db.getAllAppData()).toEqual(fourth.snapshot);
});

it("rejects a save from the cached full read when a payload changed under an unchanged head", async () => {
  await db.restoreAppDataAtomically(makeAppData("読直改変"));
  const options = { shareVerified: true, prepareScopedCommands: true };
  await db.readApplicationSnapshot(options);
  const entries = await db.getAllData(db.STORES.MAP_DATA);
  const key = Object.keys(entries)[0];
  const original = entries[key];
  const value = structuredClone(original) as DayMapData;
  value.cells[0].value = "他の書き込み";
  const database = await openDatabase();
  const putMap = (entry: unknown) =>
    new Promise<void>((resolve, reject) => {
      const tx = database.transaction(db.STORES.MAP_DATA, "readwrite");
      tx.objectStore(db.STORES.MAP_DATA).put(entry, key);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  await putMap(value);
  try {
    // The head still matches, so the read is served from the cache...
    const cached = await db.readApplicationSnapshot(options);
    const next = structuredClone(cached.snapshot);
    next.eventMetadata = { 読直改変イベント: { source: "local" } };
    // ...and the save's own transaction detects the changed payload.
    await expect(
      db.commitApplicationSnapshotAtomically(next, {
        expectedRoots: cached.expectedRoots,
        changedStoresOnly: true,
      }),
    ).rejects.toMatchObject({ name: "PersistenceConflict" });
    expect(await db.getAllData(db.STORES.EVENT_METADATA)).toEqual({
      data: cached.snapshot.eventMetadata,
    });
  } finally {
    // Leave the shared test database valid for subsequent restore tests.
    await putMap(original);
  }
});

it("rejects a changed unrelated store during an optimized atomic save", async () => {
  await db.restoreAppDataAtomically(makeAppData("全領域競合"));
  const before = await db.readApplicationSnapshot();
  const remoteModes = { 全領域競合イベント: { "1日目": "focus" } };
  await db.saveDayModes(remoteModes);
  await expect(
    db.commitApplicationSnapshotAtomically(
      {
        ...before.snapshot,
        eventMetadata: { 全領域競合イベント: { source: "local" } },
      },
      { expectedRoots: before.expectedRoots, changedStoresOnly: true },
    ),
  ).rejects.toMatchObject({ name: "PersistenceConflict" });
  const after = await db.getAllAppData();
  expect(after.dayModes).toEqual(remoteModes);
  expect(after.eventMetadata).toEqual(before.snapshot.eventMetadata);
});

it("reuses only a private unchanged map and captures caller edits before awaiting", async () => {
  await db.restoreAppDataAtomically(makeAppData("準備省略"));
  const before = await db.readApplicationSnapshot();
  const expectedMap = structuredClone(before.snapshot.mapData);
  const next = {
    ...before.snapshot,
    dayModes: { 準備省略イベント: { "1日目": "execute" } },
  };
  // Diagnostic roots are detached from the actual observed CAS baseline.
  (before.expectedRoots as { roots: Map<string, unknown> }).roots.clear();
  const normalize = vi.spyOn(mapPersistence, "normalizeMapDataForPersistence");
  const clone = vi.spyOn(globalThis, "structuredClone");
  try {
    const saving = db.commitApplicationSnapshotAtomically(next, {
      expectedRoots: before.expectedRoots,
      changedStoresOnly: true,
    });
    next.mapData.準備省略イベント["1日目マップ"] = makeDayMap("後から変更");
    next.dayModes.準備省略イベント["1日目"] = "focus";
    await saving;
    expect(normalize).not.toHaveBeenCalled();
    expect(
      clone.mock.calls.some(
        ([value]) => value === next || value === next.mapData,
      ),
    ).toBe(false);
  } finally {
    normalize.mockRestore();
    clone.mockRestore();
  }
  const saved = await db.getAllAppData();
  expect(saved.mapData).toEqual(expectedMap);
  expect(saved.dayModes).toEqual({ 準備省略イベント: { "1日目": "execute" } });
});

it("fully prepares changed maps and full restores even when observed roots exist", async () => {
  await db.restoreAppDataAtomically(makeAppData("全面準備"));
  const before = await db.readApplicationSnapshot();
  before.snapshot.mapData.全面準備イベント["1日目マップ"] =
    makeDayMap("変更されたマップ");
  const normalize = vi.spyOn(mapPersistence, "normalizeMapDataForPersistence");
  try {
    await db.commitApplicationSnapshotAtomically(before.snapshot, {
      expectedRoots: before.expectedRoots,
      changedStoresOnly: true,
    });
    expect(normalize).toHaveBeenCalledTimes(1);
    const after = await db.readApplicationSnapshot();
    normalize.mockClear();
    await db.restoreAppDataAtomically(after.snapshot, {
      expectedRoots: after.expectedRoots,
    });
    expect(normalize).toHaveBeenCalledTimes(1);
  } finally {
    normalize.mockRestore();
  }
  expect((await db.getAllAppData()).mapData).toEqual(before.snapshot.mapData);
});

it("rejects raw map tampering during a save that skips unchanged-map preparation", async () => {
  await db.restoreAppDataAtomically(makeAppData("map競合"));
  const before = await db.readApplicationSnapshot();
  const entries = await db.getAllData(db.STORES.MAP_DATA);
  const key = Object.keys(entries)[0];
  const value = structuredClone(entries[key]) as DayMapData;
  value.cells[0].value = "他の書き込み";
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(db.STORES.MAP_DATA, "readwrite");
    tx.objectStore(db.STORES.MAP_DATA).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  const normalize = vi.spyOn(mapPersistence, "normalizeMapDataForPersistence");
  try {
    await expect(
      db.commitApplicationSnapshotAtomically(
        {
          ...before.snapshot,
          eventMetadata: { map競合イベント: { source: "local" } },
        },
        { expectedRoots: before.expectedRoots, changedStoresOnly: true },
      ),
    ).rejects.toMatchObject({ name: "PersistenceConflict" });
    expect(normalize).not.toHaveBeenCalled();
  } finally {
    normalize.mockRestore();
  }
  expect(await db.getAllData(db.STORES.EVENT_METADATA)).toEqual({
    data: before.snapshot.eventMetadata,
  });
  expect((await db.getAllData(db.STORES.MAP_DATA))[key]).toEqual(value);
  // Leave the shared test database valid for subsequent restore tests.
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(db.STORES.MAP_DATA, "readwrite");
    tx.objectStore(db.STORES.MAP_DATA).put(entries[key], key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
});

it("retains rollback and retry behavior when unchanged-map preparation is skipped", async () => {
  await db.restoreAppDataAtomically(makeAppData("軽量再試行"));
  const before = await db.readApplicationSnapshot();
  const next = {
    ...before.snapshot,
    eventMetadata: { 軽量再試行イベント: { source: "retry" } },
  };
  const originalPut = IDBObjectStore.prototype.put;
  const put = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === db.STORES.EVENT_METADATA)
        throw new DOMException("simulated save failure", "DataCloneError");
      return originalPut.call(this, value, key);
    });
  try {
    await expect(
      db.commitApplicationSnapshotAtomically(next, {
        expectedRoots: before.expectedRoots,
        changedStoresOnly: true,
      }),
    ).rejects.toMatchObject({ name: "DataCloneError" });
  } finally {
    put.mockRestore();
  }
  expect(await db.getAllAppData()).toEqual(before.snapshot);
  await db.commitApplicationSnapshotAtomically(next, {
    expectedRoots: before.expectedRoots,
    changedStoresOnly: true,
  });
  expect(await db.getAllAppData()).toEqual(next);
});

it("keeps legacy map normalization even when a caller leaves the map unchanged", async () => {
  await db.restoreAppDataAtomically(makeAppData("旧形式準備"));
  const initial = await db.readApplicationSnapshot();
  const legacyMap = structuredClone(initial.snapshot.mapData);
  const day = legacyMap.旧形式準備イベント["1日目マップ"] as DayMapData;
  day.cells[0].backgroundColor = "#FFFFFF";
  const metadata = await prepareMetadataForPayload(
    db.STORES.MAP_DATA,
    "data",
    legacyMap,
    null,
  );
  const checkpoint = createNextPersistenceCheckpoint(
    db.STORES.MAP_DATA,
    "data",
    metadata,
    null,
    [],
  );
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(
      [db.STORES.MAP_DATA, db.STORES.SYNC_QUEUE],
      "readwrite",
    );
    for (const [event, maps] of Object.entries(legacyMap))
      for (const [name, map] of Object.entries(maps)) {
        tx.objectStore(db.STORES.MAP_DATA).put(
          map,
          `mapData:${JSON.stringify([event, name])}`,
        );
      }
    tx.objectStore(db.STORES.SYNC_QUEUE).put(
      metadata,
      createPersistenceMetadataKey(db.STORES.MAP_DATA, "data"),
    );
    tx.objectStore(db.STORES.SYNC_QUEUE).put(
      checkpoint,
      createPersistenceCheckpointKey(db.STORES.MAP_DATA, "data"),
    );
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  const before = await db.readApplicationSnapshot();
  const normalize = vi.spyOn(mapPersistence, "normalizeMapDataForPersistence");
  try {
    await db.commitApplicationSnapshotAtomically(
      {
        ...before.snapshot,
        dayModes: { 旧形式準備イベント: { "1日目": "execute" } },
      },
      { expectedRoots: before.expectedRoots, changedStoresOnly: true },
    );
    expect(normalize).toHaveBeenCalledTimes(1);
  } finally {
    normalize.mockRestore();
  }
  const saved = await db.getAllAppData();
  expect(
    (saved.mapData.旧形式準備イベント["1日目マップ"] as DayMapData).cells[0]
      .backgroundColor,
  ).toBeNull();
  expect(saved.dayModes).toEqual({
    旧形式準備イベント: { "1日目": "execute" },
  });
});

// 2026-12-08: an item command planned on the worker's verified snapshot does
// not read the stored map entries inside its write transaction. It compares
// the map's revision head and checkpoint, as day commands do.
describe("db.commitItemCommandSnapshot", () => {
  const verifiedRead = { shareVerified: true, prepareScopedCommands: true };
  /** The object stores a transaction of `run` reads from (get and cursor). */
  const storesRead = async (run: () => Promise<unknown>) => {
    const get = vi.spyOn(IDBObjectStore.prototype, "get");
    const cursor = vi.spyOn(IDBObjectStore.prototype, "openCursor");
    try {
      await run();
      return [
        ...new Set(
          [...get.mock.instances, ...cursor.mock.instances].map(
            (store) => (store as IDBObjectStore).name,
          ),
        ),
      ].sort();
    } finally {
      get.mockRestore();
      cursor.mockRestore();
    }
  };
  const editedItems = (marker: string) => ({
    [`${marker}イベント`]: [{ id: `${marker}-item`, title: "編集した頒布物" }],
  });
  const putRawMapEntry = async (key: string, entry: unknown) => {
    const database = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(db.STORES.MAP_DATA, "readwrite");
      tx.objectStore(db.STORES.MAP_DATA).put(entry, key);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  };
  const roots = (read: { expectedRoots: object }) =>
    (read.expectedRoots as { roots: Map<string, unknown> }).roots;

  it("saves what the complete save saves without reading the stored map entries", async () => {
    // Reference: the same edit through the complete save.
    await db.restoreAppDataAtomically(makeAppData("品目基準"));
    const reference = await db.readApplicationSnapshot(verifiedRead);
    const referencePut = vi.spyOn(IDBObjectStore.prototype, "put");
    let referenceStores: string[];
    let referenceRead: string[];
    try {
      referenceRead = await storesRead(() =>
        db.commitApplicationSnapshotAtomically(
          { ...reference.snapshot, eventLists: editedItems("品目基準") },
          { expectedRoots: reference.expectedRoots, changedStoresOnly: true },
        ),
      );
      referenceStores = referencePut.mock.instances.map(
        (store) => (store as IDBObjectStore).name,
      );
    } finally {
      referencePut.mockRestore();
    }
    expect(referenceRead).toContain(db.STORES.MAP_DATA);
    const referenceSaved = await db.getAllAppData();

    await db.restoreAppDataAtomically(makeAppData("品目基準"));
    const before = await db.readApplicationSnapshot(verifiedRead);
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    let stores: string[];
    let read: string[];
    try {
      read = await storesRead(() =>
        db.commitItemCommandSnapshot(
          { ...before.snapshot, eventLists: editedItems("品目基準") },
          before.expectedRoots,
        ),
      );
      stores = put.mock.instances.map(
        (store) => (store as IDBObjectStore).name,
      );
    } finally {
      put.mockRestore();
    }
    // Every other store is still read and compared in the transaction.
    expect(read).toEqual(
      referenceRead.filter((store) => store !== db.STORES.MAP_DATA),
    );
    expect(stores).toEqual(referenceStores);
    // The next verified read is served from the cache and keeps the map object.
    expect(
      await storesRead(async () => {
        const next = await db.readApplicationSnapshot(verifiedRead);
        expect(next.snapshot.mapData).toBe(before.snapshot.mapData);
        expect(next.snapshot.eventLists).toEqual(editedItems("品目基準"));
      }),
    ).toEqual([db.STORES.SYNC_QUEUE]);
    expect(await db.getAllAppData()).toEqual(referenceSaved);
    const after = await db.readApplicationSnapshot();
    expect(after.snapshot).toEqual(referenceSaved);
    for (const store of RESTORE_STORE_NAMES) {
      if (store === db.STORES.EVENT_LISTS)
        expect(roots(after).get(store)).not.toEqual(roots(before).get(store));
      else expect(roots(after).get(store)).toEqual(roots(before).get(store));
    }
  });

  it("rejects the save when the map's revision head or checkpoint moved", async () => {
    await db.restoreAppDataAtomically(makeAppData("品目地図競合"));
    const before = await db.readApplicationSnapshot(verifiedRead);
    // Another writer saves a changed map: its head and checkpoint move.
    const remote = await db.readApplicationSnapshot();
    remote.snapshot.mapData.品目地図競合イベント["1日目マップ"] =
      makeDayMap("他の書き込み");
    await db.commitApplicationSnapshotAtomically(remote.snapshot, {
      expectedRoots: remote.expectedRoots,
      changedStoresOnly: true,
    });
    const stored = await readRawRestoreStores();
    await expect(
      db.commitItemCommandSnapshot(
        { ...before.snapshot, eventLists: editedItems("品目地図競合") },
        before.expectedRoots,
      ),
    ).rejects.toMatchObject({ name: "PersistenceConflict" });
    expect(await readRawRestoreStores()).toEqual(stored);
  });

  it("rejects the save when another store changed under an unchanged head", async () => {
    await db.restoreAppDataAtomically(makeAppData("品目他領域"));
    const before = await db.readApplicationSnapshot(verifiedRead);
    const database = await openDatabase();
    const putMetadata = (payload: unknown) =>
      new Promise<void>((resolve, reject) => {
        const tx = database.transaction(db.STORES.EVENT_METADATA, "readwrite");
        tx.objectStore(db.STORES.EVENT_METADATA).put(payload, "data");
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    await putMetadata({ 品目他領域イベント: { source: "他の書き込み" } });
    try {
      const stored = await readRawRestoreStores();
      await expect(
        db.commitItemCommandSnapshot(
          { ...before.snapshot, eventLists: editedItems("品目他領域") },
          before.expectedRoots,
        ),
      ).rejects.toMatchObject({ name: "PersistenceConflict" });
      expect(await readRawRestoreStores()).toEqual(stored);
    } finally {
      await putMetadata(before.snapshot.eventMetadata);
    }
  });

  it("reads and compares the stored map entries when the saved map is not the verified object", async () => {
    await db.restoreAppDataAtomically(makeAppData("品目別地図"));
    const before = await db.readApplicationSnapshot(verifiedRead);
    const entries = await db.getAllData(db.STORES.MAP_DATA);
    const key = Object.keys(entries)[0];
    const tampered = structuredClone(entries[key]) as DayMapData;
    tampered.cells[0].value = "他の書き込み";
    await putRawMapEntry(key, tampered);
    try {
      // An equal copy of the verified map is not that object.
      const copy = structuredClone(before.snapshot);
      copy.eventLists = editedItems("品目別地図");
      expect(
        await storesRead(() =>
          expect(
            db.commitItemCommandSnapshot(copy, before.expectedRoots),
          ).rejects.toMatchObject({ name: "PersistenceConflict" }),
        ),
      ).toContain(db.STORES.MAP_DATA);
      // A complete read that is not shared returns a copy as well.
      await putRawMapEntry(key, entries[key]);
      const complete = await db.readApplicationSnapshot();
      await putRawMapEntry(key, tampered);
      await expect(
        db.commitItemCommandSnapshot(
          { ...complete.snapshot, eventLists: editedItems("品目別地図") },
          complete.expectedRoots,
        ),
      ).rejects.toMatchObject({ name: "PersistenceConflict" });
      expect((await db.getAllData(db.STORES.EVENT_LISTS)).data).not.toEqual(
        editedItems("品目別地図"),
      );
    } finally {
      await putRawMapEntry(key, entries[key]);
    }
  });

  it("does not notice changed map entries under an unchanged head; the next complete read does", async () => {
    await db.restoreAppDataAtomically(makeAppData("品目地図改変"));
    const before = await db.readApplicationSnapshot(verifiedRead);
    const entries = await db.getAllData(db.STORES.MAP_DATA);
    const key = Object.keys(entries)[0];
    const tampered = structuredClone(entries[key]) as DayMapData;
    tampered.cells[0].value = "他の書き込み";
    await putRawMapEntry(key, tampered);
    try {
      // The complete save notices it, as before ...
      await expect(
        db.commitApplicationSnapshotAtomically(
          { ...before.snapshot, eventLists: editedItems("品目地図改変") },
          { expectedRoots: before.expectedRoots, changedStoresOnly: true },
        ),
      ).rejects.toMatchObject({ name: "PersistenceConflict" });
      // ... the item command does not: it saves the items and leaves the map
      // store as it found it.
      const again = await db.readApplicationSnapshot(verifiedRead);
      await db.commitItemCommandSnapshot(
        { ...again.snapshot, eventLists: editedItems("品目地図改変") },
        again.expectedRoots,
      );
      expect((await db.getAllData(db.STORES.MAP_DATA))[key]).toEqual(tampered);
      // The next complete read (start-up) finds the damage.
      await expect(db.readApplicationSnapshot()).rejects.toBeInstanceOf(Error);
    } finally {
      await putRawMapEntry(key, entries[key]);
    }
    const repaired = await db.readApplicationSnapshot();
    expect(repaired.snapshot.eventLists).toEqual(editedItems("品目地図改変"));
    expect(repaired.snapshot.mapData).toEqual(before.snapshot.mapData);
  });
});

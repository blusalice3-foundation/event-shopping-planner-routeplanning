// @vitest-environment jsdom
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventConsistency } from "../../types/consistency";
import type { PersistenceSnapshot } from "../../app/ports/PersistenceCommandPort";
import type { CellBorders, DayMapData } from "../../types/map";
import { createPersistenceMetadataKey } from "../../utils/persistenceResilience";
import { DATA_KEY, STORES } from "./constants";

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const borders: CellBorders = {
  top: null,
  right: null,
  bottom: null,
  left: null,
};
const dayMap = (value: string): DayMapData => ({
  sheetName: value,
  maxRow: 2,
  maxCol: 2,
  cells: [
    {
      row: 1,
      col: 1,
      value,
      backgroundColor: null,
      fontColor: null,
      borders,
      isMerged: false,
      isVerticalText: false,
    },
  ],
  mergedCells: [],
  blocks: [],
});
const source = (withMaps: boolean): PersistenceSnapshot => ({
  eventLists: { event: [] },
  eventMetadata: {},
  executeModeItems: {},
  dayModes: {},
  mapData: withMaps
    ? { event: { "1日目": dayMap("A"), "2日目": dayMap("B") } }
    : {},
  mapRotationSettings: {},
  mapViewportSettings: {},
  routeSettings: {},
  hallDefinitions: {},
  hallRouteSettings: {},
  eventConsistency: { event: createEventConsistency() },
});

/** Store a migrated application state, then forget every module, as a reload does. */
async function storeMigrated(withMaps = true) {
  const { readApplicationSnapshot, commitApplicationSnapshotAtomically } =
    await import("./atomicRestoreTransaction");
  const before = await readApplicationSnapshot();
  const value = source(withMaps);
  const { eventConsistency: _consistency, ...legacy } = value;
  await commitApplicationSnapshotAtomically(value, {
    expectedRoots: before.expectedRoots,
    migration: { source: legacy, blockDetectionSettingsRaw: null },
  });
  vi.resetModules();
}

async function rawPut(store: string, key: string, value: unknown) {
  const { openDatabase } = await import("./openDatabase");
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(store, "readwrite");
    transaction.objectStore(store).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}
async function rawGet(store: string, key: string) {
  const { openDatabase } = await import("./openDatabase");
  const database = await openDatabase();
  return await new Promise<unknown>((resolve, reject) => {
    const transaction = database.transaction(store, "readonly");
    const request = transaction.objectStore(store).get(key);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}
async function rawMapKeys() {
  const { openDatabase } = await import("./openDatabase");
  const database = await openDatabase();
  return await new Promise<IDBValidKey[]>((resolve, reject) => {
    const transaction = database.transaction(STORES.MAP_DATA, "readonly");
    const request = transaction.objectStore(STORES.MAP_DATA).getAllKeys();
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

/** How many times every stored map was read. */
function countMapReads() {
  const original = IDBObjectStore.prototype.openCursor;
  let reads = 0;
  vi.spyOn(IDBObjectStore.prototype, "openCursor").mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<typeof original>
  ) {
    if (this.name === STORES.MAP_DATA) reads += 1;
    return original.apply(this, args);
  });
  return () => reads;
}

/** The load metrics counted so far (they are kept across module resets). */
async function loadCounts() {
  const { getPersistenceReleaseAMetricsSnapshot } =
    await import("../../utils/persistenceReleaseAMetrics");
  return { ...getPersistenceReleaseAMetricsSnapshot().counters.load };
}
/** What a load leaves behind for later writes and for the metrics. */
async function loadEffects(before: Awaited<ReturnType<typeof loadCounts>>) {
  const {
    expectedRevisionRoots,
    expectedPersistenceCheckpoints,
    getObservedRootKey,
  } = await import("../internal/persistenceCore");
  const key = getObservedRootKey(STORES.MAP_DATA, DATA_KEY);
  const after = await loadCounts();
  return {
    root: expectedRevisionRoots.get(key),
    checkpoint: expectedPersistenceCheckpoints.get(key),
    counted: Object.fromEntries(
      Object.entries(after).map(([outcome, count]) => [
        outcome,
        count - before[outcome as keyof typeof before],
      ]),
    ),
  };
}

describe("start-up reuse of the verified stored maps", () => {
  it.each([true, false])(
    "reports the same status and leaves the same state as the full load, maps=%s",
    async (withMaps) => {
      await storeMigrated(withMaps);
      // Reference: the procedure before 2026-12-08 loads the maps again.
      const reference = await import("../facade/indexedDbPersistence");
      await expect(
        reference.db.migrateFromLocalStorage(),
      ).resolves.toMatchObject({ status: "cleanup-pending" });
      const beforeFull = await loadCounts();
      const full = await reference.db.loadMapData();
      const fullEffects = await loadEffects(beforeFull);
      expect(fullEffects.counted).toEqual({
        conflict: 0,
        failed: 0,
        missing: withMaps ? 0 : 1,
        succeeded: withMaps ? 1 : 0,
      });
      expect(full.status).toBe(withMaps ? "ok" : "missing");
      expect(full.data).toEqual(withMaps ? source(true).mapData : null);

      vi.resetModules();
      const { db } = await import("../facade/indexedDbPersistence");
      await expect(db.migrateFromLocalStorage()).resolves.toMatchObject({
        status: "cleanup-pending",
        dataMigrationStatus: "not-needed",
        cleanupStatus: "deferred",
      });
      const mapReads = countMapReads();
      const beforeReused = await loadCounts();
      const reused = await db.loadMapData({ reuseStartupVerification: true });
      expect(mapReads()).toBe(0);
      expect(reused).toEqual({ status: full.status, data: null });
      expect(await loadEffects(beforeReused)).toEqual(fullEffects);
    },
  );

  it("validates the stored maps once during a migrated start-up", async () => {
    await storeMigrated();
    const { db } = await import("../facade/indexedDbPersistence");
    const mapReads = countMapReads();
    await db.migrateFromLocalStorage();
    expect(mapReads()).toBe(1);
    await db.loadMapData({ reuseStartupVerification: true });
    expect(mapReads()).toBe(1);
  });

  it("reuses the verification once; the next load reads the maps", async () => {
    await storeMigrated();
    const { db } = await import("../facade/indexedDbPersistence");
    await db.migrateFromLocalStorage();
    await db.loadMapData({ reuseStartupVerification: true });
    const mapReads = countMapReads();
    const again = await db.loadMapData({ reuseStartupVerification: true });
    expect(mapReads()).toBe(1);
    expect(again).toEqual({ status: "ok", data: source(true).mapData });
  });

  it("reads the maps when start-up did not verify them or when not asked to reuse", async () => {
    await storeMigrated();
    const { db } = await import("../facade/indexedDbPersistence");
    const mapReads = countMapReads();
    // No verification ran in this context.
    expect(await db.loadMapData({ reuseStartupVerification: true })).toEqual({
      status: "ok",
      data: source(true).mapData,
    });
    expect(mapReads()).toBe(1);
    await db.migrateFromLocalStorage();
    expect(mapReads()).toBe(2);
    // A caller that does not ask for the reuse gets the maps, as before.
    expect(await db.loadMapData()).toEqual({
      status: "ok",
      data: source(true).mapData,
    });
    expect(mapReads()).toBe(3);
  });

  it("reads the maps when a later write replaced the verified state", async () => {
    await storeMigrated();
    const { db } = await import("../facade/indexedDbPersistence");
    await db.migrateFromLocalStorage();
    const read = await db.readApplicationSnapshot();
    read.snapshot.mapData.event["3日目"] = dayMap("C");
    await db.commitApplicationSnapshotAtomically(read.snapshot, {
      expectedRoots: read.expectedRoots,
    });
    const mapReads = countMapReads();
    const loaded = await db.loadMapData({ reuseStartupVerification: true });
    expect(mapReads()).toBe(1);
    expect(loaded.status).toBe("ok");
    expect(Object.keys(loaded.data?.event ?? {})).toEqual([
      "1日目",
      "2日目",
      "3日目",
    ]);
  });

  it("falls back to the full load, with its result, when a stored head changed after the verification", async () => {
    const metadataKey = createPersistenceMetadataKey(STORES.MAP_DATA, DATA_KEY);
    const tamper = async () => {
      const metadata = (await rawGet(STORES.SYNC_QUEUE, metadataKey)) as {
        revision: string;
      };
      await rawPut(STORES.SYNC_QUEUE, metadataKey, {
        ...metadata,
        revision: metadata.revision + "-changed",
      });
    };
    await storeMigrated();
    const reference = await import("../facade/indexedDbPersistence");
    await reference.db.migrateFromLocalStorage();
    await tamper();
    const full = await reference.db.loadMapData();

    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.resetModules();
    await storeMigrated();
    const { db } = await import("../facade/indexedDbPersistence");
    await db.migrateFromLocalStorage();
    await tamper();
    const mapReads = countMapReads();
    const loaded = await db.loadMapData({ reuseStartupVerification: true });
    expect(mapReads()).toBe(1);
    expect(loaded.status).toBe(full.status);
    expect(loaded.data).toEqual(full.data);
    expect(loaded.recoveryBundle?.issues).toEqual(full.recoveryBundle?.issues);
  });

  it("stops a start-up on damaged stored maps before any load, as before", async () => {
    await storeMigrated();
    const [firstKey] = await rawMapKeys();
    const stored = (await rawGet(STORES.MAP_DATA, String(firstKey))) as object;
    await rawPut(STORES.MAP_DATA, String(firstKey), {
      ...stored,
      damaged: true,
    });
    const { db } = await import("../facade/indexedDbPersistence");
    const result = await db.migrateFromLocalStorage();
    expect(result.status).toBe("recovery-required");
    // Nothing was verified, so nothing is reused: the load reports the damage itself.
    const mapReads = countMapReads();
    const loaded = await db.loadMapData({ reuseStartupVerification: true });
    expect(mapReads()).toBe(1);
    expect(loaded.status).toBe("conflict");
    expect(loaded.data).toBeNull();
  });
});

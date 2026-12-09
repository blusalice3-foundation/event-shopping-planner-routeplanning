import {
  decodeDayRecords,
  patchDayRecordStore,
  patchEventListRecordStore,
  adoptDayRecordWrite,
  partitionDayRecordStore,
  prepareDayRecord,
} from "../db/dayRecordStorage";
import { projectConsistencySnapshot } from "../../features/consistency/domain/projection";
import * as snapshotDeltas from "./snapshotDelta";
import * as shoppingPlanner from "../../app/commands/shoppingMoveMutation";
import { CONSISTENCY_MIGRATION_KEY } from "../db/constants";
import { RUNTIME_FALLBACK_NAMESPACE } from "../../utils/persistenceResilience";
import {
  planShoppingMove,
  shoppingMoveVisitBaseline,
} from "../../app/commands/shoppingMoveMutation";
import { createWorkerPersistenceCommandAdapter } from "../adapters/workerPersistenceCommandAdapter";
import { IDBFactory, IDBObjectStore, IDBKeyRange } from "fake-indexeddb";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../facade/indexedDbPersistence";
import {
  expectedRevisionRoots,
  expectedPersistenceCheckpoints,
  getObservedRootKey,
} from "../internal/persistenceCore";
import { resetDatabaseConnection, openDatabase } from "../db/openDatabase";
import { createPersistenceWorkerServer } from "./persistenceWorkerServer";
import { createApplicationMutationCoordinator } from "../../app/commands/applicationMutationCoordinator";
import { createEventConsistency } from "../../types/consistency";
import { planItemContentMutation } from "../../app/state/itemFieldMutation";
import { registerItemGuardGenerations } from "../../utils/itemContentGuard";
import {
  validateSnapshotReferences,
  validateSnapshotStructure,
} from "../../utils/appBackup";
import type {
  ItemContentEdit,
  PersistenceSnapshot,
} from "../../app/ports/PersistenceCommandPort";
const item = {
  id: "1",
  circle: "ユーザー登録",
  title: "新刊",
  eventDate: "1日目",
  block: "A",
  number: "1",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "",
  source: "spreadsheet",
  protectionLevel: "none",
};
const seed = (): PersistenceSnapshot => ({
  eventLists: { event: [item] },
  eventConsistency: { event: createEventConsistency() },
  eventMetadata: {},
  executeModeItems: { event: { "1日目": [] } },
  dayModes: { event: { "1日目": "execute" } },
  mapData: {},
  mapRotationSettings: {},
  mapViewportSettings: {},
  routeSettings: {},
  hallDefinitions: {},
  hallRouteSettings: {},
});
const edit = (
  field: string,
  value: unknown,
  baseline = item,
): ItemContentEdit => ({
  eventName: "event",
  itemId: "1",
  baseline,
  fields: { [field]: { present: true, value } },
});
beforeEach(() => {
  resetDatabaseConnection();
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return storage.size;
    },
    key: (index: number) => [...storage.keys()][index] ?? null,
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});
afterEach(() => {
  resetDatabaseConnection();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function setup() {
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(seed(), {
    expectedRoots: initial.expectedRoots,
  });
  const commit = vi.fn(db.commitApplicationSnapshotAtomically);
  const read = vi.fn(db.readApplicationSnapshot);
  const server = createPersistenceWorkerServer({
    readApplicationSnapshot: read,
    commitApplicationSnapshotAtomically: commit,
  });
  await server.read();
  read.mockClear();
  return { server, commit, read };
}
/** Every stored record of every object store, as written. */
async function storedRecords() {
  const database = await openDatabase();
  const names = [...database.objectStoreNames];
  const transaction = database.transaction(names, "readonly");
  const records: Record<string, unknown> = {};
  await Promise.all(
    names.map(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const store = transaction.objectStore(name);
          const keys = store.getAllKeys();
          const values = store.getAll();
          values.onsuccess = () => {
            records[name] = keys.result.map((key, index) => [
              key,
              values.result[index],
            ]);
            resolve();
          };
          values.onerror = () => reject(values.error);
        }),
    ),
  );
  return records;
}
const verifiedRead = [{ shareVerified: true, prepareScopedCommands: true }];
const completeRead: unknown[] = [];
describe("storage worker transactions", () => {
  it("commits ordered field edits once and returns only the resulting fields", async () => {
    const { server, commit } = await setup();
    const result = await server.items(
      [edit("quantity", 2), edit("quantity", 7, { ...item, quantity: 2 })],
      ["1", "2"],
      {},
    );
    expect(result.status).toBe("committed");
    expect(commit).toHaveBeenCalledOnce();
    if (result.status !== "committed") throw new Error("not committed");
    expect(result.read.delta.full).toBeUndefined();
    expect(result.read.delta.stores?.eventLists).toBeUndefined();
    expect(result.read.delta.items?.[0].fields.quantity.value).toBe(7);
    const durable = await db.readApplicationSnapshot();
    expect(durable.snapshot.eventLists.event[0]).toMatchObject({
      quantity: 7,
      protectionLevel: "deletable",
    });
  });
  it("writes nothing across a conflict or a deleted target", async () => {
    const { server, commit } = await setup();
    const remote = await db.readApplicationSnapshot();
    (remote.snapshot.eventLists.event[0] as typeof item).remarks = "他タブ";
    await db.commitApplicationSnapshotAtomically(remote.snapshot, {
      expectedRoots: remote.expectedRoots,
    });
    expect(
      await server.items(
        [edit("price", 900), edit("remarks", "今回")],
        ["1", "2"],
        {},
      ),
    ).toEqual({ status: "review-required" });
    expect(commit).not.toHaveBeenCalled();
    expect(
      await server.items(
        [{ ...edit("price", 900), itemId: "missing" }],
        ["3"],
        {},
      ),
    ).toEqual({ status: "review-required" });
  });
  it("retains all-store tamper checks even for a one-item edit", async () => {
    const { server, commit, read } = await setup();
    const database = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction("eventMetadata", "readwrite");
      tx.objectStore("eventMetadata").put(
        { event: { unexpected: true } },
        "data",
      );
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    const before = await storedRecords();
    const failure = await server.items([edit("price", 900)], ["1"], {}).then(
      () => undefined,
      (error: unknown) => error as Error,
    );
    expect(failure).toBeInstanceOf(Error);
    // 2026-12-08: the first attempt plans on the worker's verified snapshot.
    // Its write transaction finds the tampered payload and writes nothing;
    // the retry's complete read then reports the damage as it did before.
    expect(commit).toHaveBeenCalledTimes(1);
    expect(read.mock.calls).toEqual([verifiedRead, completeRead]);
    expect(await storedRecords()).toEqual(before);
    const complete = await db.readApplicationSnapshot().then(
      () => undefined,
      (error: unknown) => error as Error,
    );
    expect(complete).toBeInstanceOf(Error);
    expect([failure?.name, failure?.message]).toEqual([
      complete?.name,
      complete?.message,
    ]);
  });
  it("plans a one-item edit on the verified snapshot and decides a rejection on a complete read", async () => {
    const { server, commit, read } = await setup();
    expect((await server.items([edit("quantity", 3)], ["1"], {})).status).toBe(
      "committed",
    );
    expect(read.mock.calls).toEqual([verifiedRead]);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(
      (await db.readApplicationSnapshot()).snapshot.eventLists.event[0],
    ).toMatchObject({ quantity: 3 });
    read.mockClear();
    commit.mockClear();
    // A missing target, a stale baseline and a stale generation are rejections.
    expect(
      await server.items(
        [{ ...edit("price", 900), itemId: "missing" }],
        ["2"],
        {},
      ),
    ).toEqual({ status: "review-required" });
    expect(read.mock.calls).toEqual([verifiedRead, completeRead]);
    read.mockClear();
    expect(
      await server.items([edit("price", 900)], ["3"], { event: 1 }),
    ).toEqual({ status: "review-required" });
    expect(read.mock.calls).toEqual([verifiedRead, completeRead]);
    expect(commit).not.toHaveBeenCalled();
    // The next edit is planned on the verified snapshot again.
    read.mockClear();
    expect(
      (
        await server.items(
          [edit("quantity", 4, { ...item, quantity: 3 })],
          ["4"],
          {},
        )
      ).status,
    ).toBe("committed");
    expect(read.mock.calls).toEqual([verifiedRead]);
    expect(
      (await db.readApplicationSnapshot()).snapshot.eventLists.event[0],
    ).toMatchObject({ quantity: 4 });
  });
  it("saves the same data for item edits as the complete read did", async () => {
    const edits = [
      edit("quantity", 2),
      edit("purchaseStatus", "Purchased", { ...item, quantity: 2 }),
      edit("remarks", "メモ", {
        ...item,
        quantity: 2,
        purchaseStatus: "Purchased",
      }),
    ];
    // Reference: the procedure before 2026-12-08, on a complete read.
    await setup();
    const complete = await db.readApplicationSnapshot();
    registerItemGuardGenerations(
      complete.snapshot,
      complete.eventGenerations ?? {},
    );
    await db.commitApplicationSnapshotAtomically(
      planItemContentMutation(complete.snapshot, edits).snapshot,
      { expectedRoots: complete.expectedRoots, changedStoresOnly: true },
    );
    const reference = await db.readApplicationSnapshot();
    resetDatabaseConnection();
    vi.stubGlobal("indexedDB", new IDBFactory());
    const { server, read } = await setup();
    expect((await server.items(edits, ["1", "2", "3"], {})).status).toBe(
      "committed",
    );
    expect(read.mock.calls).toEqual([verifiedRead]);
    const saved = await db.readApplicationSnapshot();
    expect(saved.snapshot).toEqual(reference.snapshot);
    expect(saved.eventGenerations).toEqual(reference.eventGenerations);
    expect(saved.consistencyMissing).toBe(reference.consistencyMissing);
  });
  it("rolls back a failed write and accepts the same pending fields on retry", async () => {
    const { server } = await setup();
    const original = IDBObjectStore.prototype.put;
    const fault = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<typeof original>
      ) {
        if (this.name === "eventLists")
          throw new DOMException("quota", "QuotaExceededError");
        return original.apply(this, args);
      });
    await expect(
      server.items([edit("quantity", 7)], ["1"], {}),
    ).rejects.toThrow();
    fault.mockRestore();
    expect(
      (await db.readApplicationSnapshot()).snapshot.eventLists.event[0],
    ).toMatchObject({ quantity: 1 });
    expect((await server.items([edit("quantity", 7)], ["1"], {})).status).toBe(
      "committed",
    );
  });
});

it("limits mode work and acknowledgements to the target day after verified cache warmup", async () => {
  const data = seed();
  data.eventLists.past = Array.from({ length: 10000 }, (_, index) => ({
    ...item,
    id: `past-${index}`,
  }));
  data.eventConsistency.past = createEventConsistency();
  data.dayModes.event["2日目"] = "focus";
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const server = createPersistenceWorkerServer(db);
  await server.read();
  await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "edit" },
    "warm",
    {},
  );
  const get = vi.spyOn(IDBObjectStore.prototype, "get");
  const cursor = vi.spyOn(IDBObjectStore.prototype, "openCursor");
  const result = await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
    "measured",
    {},
  );
  expect(result.status).toBe("committed");
  expect(get.mock.calls.every(([key]) => key !== "data")).toBe(true);
  expect(cursor).not.toHaveBeenCalled();
  if (result.status !== "committed") throw new Error("not committed");
  expect(JSON.stringify(result.read.delta).length).toBeLessThan(500);
  const saved = await db.readApplicationSnapshot();
  expect(saved.snapshot.dayModes.event).toEqual({
    "1日目": "focus",
    "2日目": "focus",
  });
  expect(saved.snapshot.eventLists.past).toEqual(data.eventLists.past);
});
it("invalidates the verified cache after another tab changes a revision and preserves its edits", async () => {
  const { server } = await setup();
  const fast = createPersistenceWorkerServer(db);
  await fast.read();
  await fast.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "edit" },
    "warm",
    {},
  );
  const remote = await db.readApplicationSnapshot();
  (remote.snapshot.eventLists.event[0] as typeof item).remarks =
    "他タブのユーザー登録";
  await db.commitApplicationSnapshotAtomically(remote.snapshot, {
    expectedRoots: remote.expectedRoots,
    changedStoresOnly: true,
  });
  expect(
    (
      await fast.day(
        { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
        "next",
        {},
      )
    ).status,
  ).toBe("committed");
  expect(
    (await db.readApplicationSnapshot()).snapshot.eventLists.event[0],
  ).toMatchObject({ remarks: "他タブのユーザー登録" });
  void server;
});
it("does not bypass duplicate-day confirmation", async () => {
  const data = seed();
  data.dayModes.event[" 1日目　"] = "focus";
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const server = createPersistenceWorkerServer(db);
  expect(
    await server.day(
      { kind: "mode", eventName: "event", day: "1日目" },
      "review",
      {},
    ),
  ).toEqual({ status: "review-required" });
  expect((await db.readApplicationSnapshot()).snapshot.dayModes).toEqual(
    data.dayModes,
  );
});

it("adds and removes visits atomically without changing another event or day", async () => {
  const data = seed();
  data.eventLists.event.push({ ...item, id: "other-day", eventDate: "2日目" });
  data.executeModeItems.event = { "1日目": [], "2日目": ["other-day"] };
  data.dayModes.event["2日目"] = "focus";
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const server = createPersistenceWorkerServer(db);
  await server.read();
  for (const ids of [["1"], []]) {
    const before = (await db.readApplicationSnapshot()).snapshot
      .executeModeItems.event["1日目"];
    expect(
      (
        await server.day(
          {
            kind: "patch",
            eventName: "event",
            day: "1日目",
            baseline: { executeModeItems: { event: { "1日目": before } } },
            desired: { executeModeItems: { event: { "1日目": ids } } },
          },
          `visit-${ids.length}`,
          {},
        )
      ).status,
    ).toBe("committed");
    const saved = await db.readApplicationSnapshot();
    expect(saved.snapshot.executeModeItems.event).toEqual({
      "1日目": ids,
      "2日目": ["other-day"],
    });
    expect(saved.snapshot.dayModes.event["2日目"]).toBe("focus");
    expect(saved.snapshot.eventLists).toEqual(data.eventLists);
  }
});
it("rolls back a day command and keeps it retryable after a transaction write fails", async () => {
  await setup();
  const server = createPersistenceWorkerServer(db);
  await server.read();
  const original = IDBObjectStore.prototype.put;
  const fault = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof original>
    ) {
      if (this.name === "dayModes")
        throw new DOMException("quota", "QuotaExceededError");
      return original.apply(this, args);
    });
  const command = {
    kind: "mode" as const,
    eventName: "event",
    day: "1日目",
    mode: "focus" as const,
  };
  await expect(server.day(command, "retry", {})).rejects.toThrow();
  fault.mockRestore();
  expect(
    (await db.readApplicationSnapshot()).snapshot.dayModes.event["1日目"],
  ).toBe("execute");
  expect((await server.day(command, "retry", {})).status).toBe("committed");
});
it("exports unsaved Japanese text in the backup worker and supports storage read failure", async () => {
  const { buildWorkerBackup } = await import("./backupWorkerServer");
  const { parseAppBackup } = await import("../../utils/appBackup");
  await setup();
  const baseline = seed().eventLists.event;
  const desired = baseline.map((value) => ({
    ...(value as typeof item),
    remarks: "未保存のユーザー登録・エラーが発生しました",
  }));
  const result = await buildWorkerBackup(db.readApplicationSnapshot, {
    changes: [{ store: "eventLists", eventName: "event", baseline, desired }],
  });
  if (!("file" in result)) throw new Error("missing backup");
  const parsed = parseAppBackup(await result.file.blob.text());
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error("invalid backup");
  expect(parsed.data.eventLists.event[0]).toMatchObject({
    remarks: "未保存のユーザー登録・エラーが発生しました",
  });
  expect(
    (await db.readApplicationSnapshot()).snapshot.eventLists.event[0],
  ).toMatchObject({ remarks: "" });
  const fail = async (): Promise<never> => {
    throw new Error("unavailable");
  };
  expect(await buildWorkerBackup(fail, { changes: [] })).toEqual({
    needsSnapshot: true,
  });
  expect(
    await buildWorkerBackup(fail, { changes: [], snapshot: seed() }),
  ).toHaveProperty("file.blob");
});

it("requires review for competing visit edits and for a replaced event generation", async () => {
  await setup();
  const base = await db.readApplicationSnapshot();
  base.snapshot.eventLists.event.push({ ...item, id: "2", number: "2" });
  base.snapshot.executeModeItems.event = { "1日目": ["1"] };
  await db.commitApplicationSnapshotAtomically(base.snapshot, {
    expectedRoots: base.expectedRoots,
  });
  const server = createPersistenceWorkerServer(db);
  await server.read();
  const remote = await db.readApplicationSnapshot();
  remote.snapshot.executeModeItems.event = { "1日目": [] };
  await db.commitApplicationSnapshotAtomically(remote.snapshot, {
    expectedRoots: remote.expectedRoots,
    changedStoresOnly: true,
  });
  const command = {
    kind: "patch" as const,
    eventName: "event",
    day: "1日目",
    baseline: { executeModeItems: { event: { "1日目": ["1"] } } },
    desired: { executeModeItems: { event: { "1日目": ["1", "2"] } } },
  };
  expect(await server.day(command, "conflict", {})).toEqual({
    status: "review-required",
  });
  expect(
    (await db.readApplicationSnapshot()).snapshot.executeModeItems.event[
      "1日目"
    ],
  ).toEqual([]);
  expect(
    await server.day(
      { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
      "generation",
      { event: 9 },
    ),
  ).toEqual({ status: "review-required" });
});

it("writes only the requested event/date records and bounded headers with 10000 historical visits", async () => {
  const { DAY_RECORD_PREFIX } = await import("../db/dayRecordStorage");
  const data = seed();
  data.eventLists.past = Array.from({ length: 10000 }, (_, index) => ({
    ...item,
    id: `past-${index}`,
  }));
  data.eventConsistency.past = createEventConsistency();
  data.executeModeItems.past = {
    "1日目": data.eventLists.past.map(
      (value: unknown) => (value as { id: string }).id,
    ),
  };
  data.dayModes.past = { "1日目": "execute" };
  data.dayModes.event["2日目"] = "focus";
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const server = createPersistenceWorkerServer(db);
  await server.read();
  await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "edit" },
    "mode-warm",
    {},
  );
  await server.day(
    {
      kind: "patch",
      eventName: "event",
      day: "1日目",
      baseline: { executeModeItems: { event: { "1日目": [] } } },
      desired: { executeModeItems: { event: { "1日目": ["1"] } } },
    },
    "visit-warm",
    {},
  );
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  const get = vi.spyOn(IDBObjectStore.prototype, "get");
  const cursor = vi.spyOn(IDBObjectStore.prototype, "openCursor");
  await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
    "mode-next",
    {},
  );
  await server.day(
    {
      kind: "patch",
      eventName: "event",
      day: "1日目",
      baseline: { executeModeItems: { event: { "1日目": ["1"] } } },
      desired: { executeModeItems: { event: { "1日目": [] } } },
    },
    "visit-next",
    {},
  );
  expect(get.mock.calls.every(([key]) => key !== "data")).toBe(true);
  expect(cursor).not.toHaveBeenCalled();
  const records = put.mock.calls.filter(([, key]) =>
    String(key).startsWith(DAY_RECORD_PREFIX),
  );
  expect(records.length).toBeGreaterThan(0);
  expect(
    records.every(
      ([value]) =>
        value.eventName === "event" &&
        (value.path.length === 0 || value.path.at(-1) === "1日目"),
    ),
  ).toBe(true);
  const headers = put.mock.calls.filter(([, key]) => key === "data");
  expect(headers.length).toBeGreaterThan(0);
  expect(
    headers.every(
      ([value]) =>
        value.kind === "event-shopping-planner-day-records" &&
        JSON.stringify(value).length < 250,
    ),
  ).toBe(true);
  expect(
    put.mock.instances.every(
      (store) =>
        !["eventLists", "mapData"].includes((store as IDBObjectStore).name),
    ),
  ).toBe(true);
  const loaded = await db.readApplicationSnapshot();
  expect(loaded.snapshot.executeModeItems.past).toEqual(
    data.executeModeItems.past,
  );
  expect(loaded.snapshot.dayModes.event["2日目"]).toBe("focus");
  expect((await db.loadDayModes()).data).toEqual(loaded.snapshot.dayModes);
  expect((await db.loadExecuteModeItems()).data).toEqual(
    loaded.snapshot.executeModeItems,
  );
  expect(await db.getAllKeys("executeModeItems")).toEqual(["data"]);
  expect(await db.getAllData("executeModeItems")).toEqual({
    data: loaded.snapshot.executeModeItems,
  });
});

it.each(["altered", "missing"])(
  "detects %s date records on reload and preserves corruption evidence",
  async (damage) => {
    const { dayRecordKey } = await import("../db/dayRecordStorage");
    await setup();
    const server = createPersistenceWorkerServer(db);
    await server.read();
    await server.day(
      { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
      "warm",
      {},
    );
    const database = await openDatabase();
    const transaction = database.transaction("dayModes", "readwrite");
    if (damage === "altered")
      transaction
        .objectStore("dayModes")
        .put({ corrupt: "ユーザー登録" }, dayRecordKey("event", ["1日目"]));
    else
      transaction
        .objectStore("dayModes")
        .delete(dayRecordKey("event", ["1日目"]));
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    await expect(db.readApplicationSnapshot()).rejects.toThrow();
    const loaded = await db.loadDayModes();
    expect(loaded.status).toBe("conflict");
    expect(loaded.recoveryBundle).toBeDefined();
    if (damage === "altered")
      expect(JSON.stringify(loaded.recoveryBundle)).toContain("ユーザー登録");
  },
);

it.each([false, true])(
  "rejects writes outside a date command before any persistence, partitioned=%s",
  async (partitioned) => {
    await setup();
    if (partitioned) {
      const server = createPersistenceWorkerServer(db);
      await server.day(
        { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
        "warm",
        {},
      );
    }
    const read = await db.readDayCommandSnapshot();
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    const changes = [
      {
        ...read.snapshot,
        dayModes: {
          ...read.snapshot.dayModes,
          other: { "1日目": "focus" as const },
        },
      },
      {
        ...read.snapshot,
        dayModes: {
          ...read.snapshot.dayModes,
          event: { ...read.snapshot.dayModes.event, "2日目": "focus" as const },
        },
      },
      { ...read.snapshot, eventMetadata: { event: { name: "outside" } } },
    ];
    for (const changed of changes)
      await expect(
        db.commitDayCommandSnapshot(changed, read.expectedRoots, {
          eventName: "event",
          day: "1日目",
        }),
      ).rejects.toThrow("Day commands cannot modify");
    expect(put).not.toHaveBeenCalled();
    expect((await db.loadDayModes()).data).toEqual(read.snapshot.dayModes);
  },
);

it("rejects physical date-record changes during a full save and through the compatibility API", async () => {
  const { dayRecordKey } = await import("../db/dayRecordStorage");
  await setup();
  const server = createPersistenceWorkerServer(db);
  await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
    "warm",
    {},
  );
  const read = await db.readApplicationSnapshot();
  const database = await openDatabase();
  const transaction = database.transaction("dayModes", "readwrite");
  transaction
    .objectStore("dayModes")
    .put({ corrupt: "ユーザー登録" }, dayRecordKey("event", ["1日目"]));
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  await expect(
    db.commitApplicationSnapshotAtomically(read.snapshot, {
      expectedRoots: read.expectedRoots,
    }),
  ).rejects.toThrow("日付レコードが計算後に変更");
  await expect(
    db.saveDayModes({ event: { "1日目": "edit" } }),
  ).rejects.toThrow();
  expect((await db.loadDayModes()).status).toBe("conflict");
});

it("retains shard state after a failed visit write and a retry, then survives a full-store API save", async () => {
  await setup();
  const server = createPersistenceWorkerServer(db);
  await server.read();
  await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "edit" },
    "mode-warm",
    {},
  );
  await server.day(
    {
      kind: "patch",
      eventName: "event",
      day: "1日目",
      baseline: { executeModeItems: { event: { "1日目": [] } } },
      desired: { executeModeItems: { event: { "1日目": ["1"] } } },
    },
    "warm",
    {},
  );
  const original = IDBObjectStore.prototype.put;
  const fault = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof original>
    ) {
      if (this.name === "executeModeItems")
        throw new DOMException("quota", "QuotaExceededError");
      return original.apply(this, args);
    });
  const command = {
    kind: "patch" as const,
    eventName: "event",
    day: "1日目",
    baseline: { executeModeItems: { event: { "1日目": ["1"] } } },
    desired: { executeModeItems: { event: { "1日目": [] } } },
  };
  await expect(server.day(command, "retry", {})).rejects.toThrow();
  fault.mockRestore();
  expect(
    (await db.readApplicationSnapshot()).snapshot.executeModeItems.event[
      "1日目"
    ],
  ).toEqual(["1"]);
  expect((await server.day(command, "retry", {})).status).toBe("committed");
  expect((await db.loadExecuteModeItems()).data).toEqual({
    event: { "1日目": [] },
  });
  await db.saveExecuteModeItems({ event: { "1日目": ["1"] } });
  expect(
    (await db.readApplicationSnapshot()).snapshot.executeModeItems.event[
      "1日目"
    ],
  ).toEqual(["1"]);
  expect((await server.day(command, "after-full-save", {})).status).toBe(
    "committed",
  );
  expect(
    (await db.readApplicationSnapshot()).snapshot.executeModeItems.event[
      "1日目"
    ],
  ).toEqual([]);
});

it("preserves and explicitly adopts valid date-record data when its root metadata is damaged", async () => {
  const { createPersistenceMetadataKey } =
    await import("../../utils/persistenceResilience");
  await setup();
  const server = createPersistenceWorkerServer(db);
  await server.read();
  await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
    "warm",
    {},
  );
  const database = await openDatabase();
  const transaction = database.transaction("syncQueue", "readwrite");
  transaction
    .objectStore("syncQueue")
    .put({ corrupt: true }, createPersistenceMetadataKey("dayModes", "data"));
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  const loaded = await db.loadDayModes();
  expect(loaded.status).toBe("conflict");
  const candidate = loaded.recoveryBundle?.candidates.find(
    (value) => value.storeName === "dayModes" && value.adoptable,
  );
  expect(candidate).toBeDefined();
  expect(JSON.stringify(loaded.recoveryBundle)).toContain(
    "event-shopping-planner-day-record",
  );
  await db.adoptRecoveryCandidate(candidate!);
  expect((await db.loadDayModes()).data).toEqual({
    event: { "1日目": "focus" },
  });
});

it("creates the first visit through a date command and exports the partitioned state without losing Japanese text", async () => {
  const { collectDayMutation } =
    await import("../../features/consistency/domain/dayMutation");
  const { buildWorkerBackup } = await import("./backupWorkerServer");
  const { parseAppBackup } = await import("../../utils/appBackup");
  const data = seed();
  data.executeModeItems = {};
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const server = createPersistenceWorkerServer(db);
  await server.read();
  const command = collectDayMutation(
    data,
    { ...data, executeModeItems: { event: { "1日目": ["1"] } } },
    "event",
    "1日目",
  );
  expect(command).toBeDefined();
  expect((await server.day(command!, "first-visit", {})).status).toBe(
    "committed",
  );
  const result = await buildWorkerBackup(db.readApplicationSnapshot, {
    changes: [],
  });
  if (!("file" in result)) throw new Error("missing backup");
  const parsed = parseAppBackup(await result.file.blob.text());
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error("invalid backup");
  expect(parsed.data.executeModeItems.event["1日目"]).toEqual(["1"]);
  expect(parsed.data.eventLists.event[0]).toMatchObject({
    circle: "ユーザー登録",
  });
});

it.each([0, 10000])(
  "reads only target records without a cache, history=%i",
  async (history) => {
    const data = seed();
    data.eventLists.past = Array.from({ length: history }, (_, index) => ({
      ...item,
      id: "past-" + index,
    }));
    data.eventConsistency.past = createEventConsistency();
    data.dayModes.event["2日目"] = "focus";
    const initial = await db.readApplicationSnapshot();
    await db.commitApplicationSnapshotAtomically(data, {
      expectedRoots: initial.expectedRoots,
    });
    resetDatabaseConnection();
    const server = createPersistenceWorkerServer(db);
    const get = vi.spyOn(IDBObjectStore.prototype, "get");
    const cursor = vi.spyOn(IDBObjectStore.prototype, "openCursor");
    const result = await server.day(
      { kind: "mode", eventName: "event", day: "1日目", mode: "edit" },
      "cold",
      {},
    );
    expect(result.status).toBe("committed");
    expect(cursor).not.toHaveBeenCalled();
    expect(get.mock.calls.some(([key]) => String(key).includes("past"))).toBe(
      false,
    );
    expect(get.mock.calls.filter(([key]) => key === "data")).toHaveLength(7);
    expect(
      get.mock.instances
        .filter((store, index) => get.mock.calls[index][0] === "data")
        .every(
          (store) =>
            !["eventLists", "mapData"].includes((store as IDBObjectStore).name),
        ),
    ).toBe(true);
    if (result.status !== "committed") throw new Error("not committed");
    expect(result.read.delta.scope?.target).toEqual({
      eventName: "event",
      day: "1日目",
    });
    expect(result.read.delta.scope?.snapshot.eventLists.past).toBeUndefined();
    cursor.mockRestore();
    get.mockRestore();
    const saved = await db.readApplicationSnapshot();
    expect(saved.snapshot.eventLists.past).toEqual(data.eventLists.past);
    expect(saved.snapshot.dayModes.event).toEqual({
      "1日目": "edit",
      "2日目": "focus",
    });
  },
);
it("invalidates a cache after a repository save without reloading historical payloads", async () => {
  await setup();
  const server = createPersistenceWorkerServer(db);
  await server.read();
  await db.saveEventLists({ event: [{ ...item, remarks: "他タブ更新" }] });
  const cursor = vi.spyOn(IDBObjectStore.prototype, "openCursor");
  const result = await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
    "remote",
    {},
  );
  expect(result.status).toBe("committed");
  expect(cursor).not.toHaveBeenCalled();
  if (result.status !== "committed") throw new Error("not committed");
  expect(
    (
      result.read.delta.branches?.find(
        (branch) => branch.store === "eventLists",
      )?.value as unknown[] | undefined
    )?.[0],
  ).toMatchObject({
    remarks: "他タブ更新",
  });
});
it("keeps date merge review and its confirmed commit scoped, including concurrent changes", async () => {
  const data = seed();
  data.dayModes.event[" 1日目　"] = "focus";
  data.dayModes.event["2日目"] = "execute";
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const server = createPersistenceWorkerServer(db);
  await server.read();
  const { scopeDaySnapshot, adoptScopedDaySnapshot } =
    await import("../../features/consistency/domain/dayMutation");
  const { planDayModeToggle } =
    await import("../../features/consistency/domain/dayMode");
  const cursor = vi.spyOn(IDBObjectStore.prototype, "openCursor");
  const read = await server.readDay({ eventName: "event", day: "1日目" });
  const scoped = adoptScopedDaySnapshot(data, read.delta.scope!.snapshot, {
    eventName: "event",
    day: "1日目",
  });
  expect(scoped.mapData.event).toBeUndefined();
  const plan = planDayModeToggle(
    scopeDaySnapshot(scoped, "event", "1日目"),
    "event",
    "1日目",
    { mode: "edit" },
  );
  expect(plan.confirmation).toBeDefined();
  const committed = await server.commitDay(plan.snapshot, read.observationId, {
    eventName: "event",
    day: "1日目",
  });
  expect(
    committed.delta.branches?.find(
      (branch) => branch.store === "dayModes" && branch.path.at(-1) === "1日目",
    )?.value,
  ).toBe("edit");
  expect(cursor).not.toHaveBeenCalled();
  cursor.mockRestore();
  const saved = await db.readApplicationSnapshot();
  expect(saved.snapshot.dayModes.event).toEqual({
    "1日目": "edit",
    "2日目": "execute",
  });
});
it("rejects modified target records after a cache reset instead of adopting their payload", async () => {
  await setup();
  const { dayRecordKey } = await import("../db/dayRecordStorage");
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction("dayModes", "readwrite");
    const store = tx.objectStore("dayModes");
    const request = store.get(dayRecordKey("event", ["1日目"]));
    request.onsuccess = () =>
      store.put(
        { ...request.result, value: "focus" },
        dayRecordKey("event", ["1日目"]),
      );
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  resetDatabaseConnection();
  await expect(
    createPersistenceWorkerServer(db).day(
      { kind: "mode", eventName: "event", day: "1日目", mode: "edit" },
      "tamper",
      {},
    ),
  ).rejects.toMatchObject({ name: "PersistenceConflict" });
});

it("keeps acknowledgements small after an independently verified cache miss", async () => {
  await setup();
  resetDatabaseConnection();
  const server = createPersistenceWorkerServer(db);
  await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "edit" },
    "first",
    {},
  );
  const result = await server.day(
    { kind: "mode", eventName: "event", day: "1日目", mode: "focus" },
    "second",
    {},
  );
  expect(result.status).toBe("committed");
  if (result.status !== "committed") throw new Error("not committed");
  expect(result.read.delta.scope).toBeUndefined();
  expect(result.read.delta.full).toBeUndefined();
  expect(JSON.stringify(result.read.delta).length).toBeLessThan(1000);
  expect(
    result.read.delta.branches?.every((branch) => branch.eventName === "event"),
  ).toBe(true);
});

it("prepares valid legacy map records before accepting scoped commands after restart", async () => {
  const { scopeReadyKey } = await import("../db/scopedDayStorage");
  const data = seed();
  data.mapData.event = {
    "1日目マップ": {
      sheetName: "ユーザー登録",
      maxRow: 1,
      maxCol: 1,
      cells: [],
      mergedCells: [],
      blocks: [],
    },
  };
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const saved = (await db.readApplicationSnapshot()).snapshot;
  const database = await openDatabase();
  const transaction = database.transaction(
    ["mapData", "syncQueue"],
    "readwrite",
  );
  const mapStore = transaction.objectStore("mapData");
  mapStore.clear();
  mapStore.put(saved.mapData, "data");
  transaction.objectStore("syncQueue").delete(scopeReadyKey("mapData"));
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  resetDatabaseConnection();
  const server = createPersistenceWorkerServer(db);
  await server.read();
  resetDatabaseConnection();
  const cursor = vi.spyOn(IDBObjectStore.prototype, "openCursor");
  const scoped = await server.readDay({ eventName: "event", day: "1日目" });
  expect(cursor).not.toHaveBeenCalled();
  expect(scoped.delta.scope?.snapshot.mapData.event).toEqual(
    saved.mapData.event,
  );
});

it.each([0, 10000])(
  "guards limited input on the existing whole-snapshot item path, history=%i",
  async (history) => {
    const { createItemContentGuard } =
      await import("../../utils/itemContentGuard");
    const { dayRecordKey } = await import("../db/dayRecordStorage");
    const data = seed();
    const target = { ...item, quantity: 5 };
    data.eventLists.event = [
      target,
      { ...item, id: "day2", eventDate: "2日目", remarks: "別日の記録" },
    ];
    data.executeModeItems.event["1日目"] = ["1"];
    data.eventLists.past = Array.from({ length: history }, (_, index) => ({
      ...item,
      id: "past-" + index,
    }));
    data.eventConsistency.past = createEventConsistency();
    const initial = await db.readApplicationSnapshot();
    await db.commitApplicationSnapshotAtomically(data, {
      expectedRoots: initial.expectedRoots,
    });
    const server = createPersistenceWorkerServer(db);
    await server.read();
    const guard = createItemContentGuard(
      data,
      "event",
      target as import("../../types/item").ShoppingItem,
      "limited-focus",
      0,
    );
    const get = vi.spyOn(IDBObjectStore.prototype, "get");
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    const read = vi.spyOn(db, "readApplicationSnapshot");
    const result = await server.items(
      [
        {
          eventName: "event",
          itemId: "1",
          baseline: target,
          operationKind: "limited-input",
          guard,
          fields: {
            purchaseStatus: { present: true, value: "LimitedPurchase" },
            limitedPurchasedQuantity: { present: true, value: 1 },
          },
        },
      ],
      ["guarded"],
      {},
    );
    expect(result.status).toBe("committed");
    expect(read).toHaveBeenCalledTimes(1);
    // DB 11 deliberately reads the shared payload and writes that same payload.
    expect(get.mock.calls.some(([key]) => key === "data")).toBe(true);
    const writes = put.mock.calls.map((args, index) => [
      (put.mock.contexts[index] as IDBObjectStore).name,
      args[1],
    ]);
    expect(writes).toContainEqual(["eventLists", "data"]);
    expect(writes).toContainEqual(["eventLists", dayRecordKey("event", [])]);
    expect(writes).not.toContainEqual(["eventLists", dayRecordKey("past", [])]);
    expect(
      writes.every(
        ([store]) => store === "eventLists" || store === "syncQueue",
      ),
    ).toBe(true);
    const durable = (await db.readApplicationSnapshot()).snapshot;
    expect(durable.eventLists.event[0]).toMatchObject({
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 1,
      quantity: 5,
    });
    expect(durable.eventLists.event[1]).toEqual(data.eventLists.event[1]);
    expect(durable.eventLists.past).toEqual(data.eventLists.past);
    expect(durable.eventConsistency).toEqual(data.eventConsistency);
    expect(durable.executeModeItems).toEqual(data.executeModeItems);
  },
);

it("writes none of a mixed item batch before review when one guarded target leaves execution", async () => {
  const { createItemContentGuard } =
    await import("../../utils/itemContentGuard");
  const { server } = await setup();
  const guarded: ItemContentEdit = {
    ...edit("limitedPurchasedQuantity", 1),
    operationKind: "limited-input",
    guard: createItemContentGuard(
      seed(),
      "event",
      item as import("../../types/item").ShoppingItem,
      "limited-focus",
      0,
    ),
  };
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  expect(
    (
      await server.items(
        [guarded, edit("remarks", "正常なメモ")],
        ["mixed"],
        {},
      )
    ).status,
  ).toBe("review-required");
  expect(put).not.toHaveBeenCalled();
});

it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  "rejects unguarded limited intent before any worker write, operationKind=%s, fields=%s",
  async (withOperationKind, withFields) => {
    const { server, commit } = await setup();
    const remote = await db.readApplicationSnapshot();
    Object.assign(remote.snapshot.eventLists.event[0]!, {
      eventDate: "2日目",
      quantity: 5,
      remarks: "他タブのメモ",
    });
    await db.commitApplicationSnapshotAtomically(remote.snapshot, {
      expectedRoots: remote.expectedRoots,
      changedStoresOnly: true,
    });
    const before = (await db.readApplicationSnapshot()).snapshot;
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    const request: ItemContentEdit = {
      ...edit("purchaseStatus", "LimitedPurchase"),
      operationKind: withOperationKind ? "limited-input" : undefined,
      limitedPurchase: {
        kind: "limited",
        actual: 1,
        planned: 5,
        plannedEdited: false,
      },
      fields: withFields
        ? {
            purchaseStatus: { present: true, value: "LimitedPurchase" },
            limitedPurchasedQuantity: { present: true, value: 1 },
          }
        : {},
    };
    expect(
      await server.items(
        structuredClone([
          request,
          edit("remarks", "正常なメモ", { ...item, remarks: "他タブのメモ" }),
        ]),
        ["missing-guard"],
        {},
      ),
    ).toEqual({ status: "review-required" });
    expect(commit).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect((await db.readApplicationSnapshot()).snapshot).toEqual(before);
  },
);

it("requires a current accepted snapshot for a backup with unmarked limited intent", async () => {
  const { buildWorkerBackup } = await import("./backupWorkerServer");
  await setup();
  const read = vi.fn(db.readApplicationSnapshot);
  expect(
    await buildWorkerBackup(read, {
      changes: [
        {
          store: "eventLists",
          eventName: "event",
          baseline: [item],
          desired: [
            {
              ...item,
              quantity: 5,
              purchaseStatus: "LimitedPurchase",
              limitedPurchasedQuantity: 1,
            },
          ],
        },
      ],
      guardedItemEdits: [
        {
          ...edit("purchaseStatus", "LimitedPurchase"),
          limitedPurchase: {
            kind: "limited",
            actual: 1,
            planned: 5,
            plannedEdited: false,
          },
        },
      ],
    }),
  ).toEqual({ needsSnapshot: true });
  expect(read).not.toHaveBeenCalled();
});

it("requests a freshly guarded accepted snapshot for worker backup instead of replaying a whole-item delta", async () => {
  const { buildWorkerBackup } = await import("./backupWorkerServer");
  const { createItemContentGuard } =
    await import("../../utils/itemContentGuard");
  const read = vi.fn(db.readApplicationSnapshot);
  const result = await buildWorkerBackup(read, {
    changes: [
      {
        store: "eventLists",
        eventName: "event",
        baseline: [item],
        desired: [{ ...item, limitedPurchasedQuantity: 1 }],
      },
    ],
    guardedItemEdits: [
      {
        ...edit("limitedPurchasedQuantity", 1),
        operationKind: "limited-input",
        guard: createItemContentGuard(
          seed(),
          "event",
          item as import("../../types/item").ShoppingItem,
          "limited-focus",
          0,
        ),
      },
    ],
  });
  expect(result).toEqual({ needsSnapshot: true });
  expect(read).not.toHaveBeenCalled();
});

it.each(["constructor", "__proto__", "toString", "hasOwnProperty"])(
  "saves guarded input for the literal event name %s without inherited generation values",
  async (name) => {
    const { createItemContentGuard } =
      await import("../../utils/itemContentGuard");
    const data = seed();
    const target = {
      ...item,
      quantity: 5,
    } as import("../../types/item").ShoppingItem;
    data.eventLists = { [name]: [target] };
    data.dayModes = { [name]: { "1日目": "execute" } };
    data.eventConsistency = { [name]: createEventConsistency() };
    data.executeModeItems = { [name]: { "1日目": [target.id] } };
    const initial = await db.readApplicationSnapshot();
    await db.commitApplicationSnapshotAtomically(data, {
      expectedRoots: initial.expectedRoots,
    });
    const server = createPersistenceWorkerServer(db);
    await server.read();
    const guard = createItemContentGuard(
      data,
      name,
      target,
      "limited-focus",
      0,
    );
    const result = await server.items(
      [
        {
          eventName: name,
          itemId: target.id,
          baseline: { ...target },
          operationKind: "limited-input",
          guard,
          fields: {
            purchaseStatus: { present: true, value: "LimitedPurchase" },
            limitedPurchasedQuantity: { present: true, value: 1 },
          },
        },
      ],
      ["reserved"],
      {},
    );
    expect(result.status).toBe("committed");
    const current = (await db.readApplicationSnapshot()).snapshot;
    expect(current.eventLists[name][0]).toMatchObject({
      quantity: 5,
      limitedPurchasedQuantity: 1,
    });
    expect(Object.getPrototypeOf(current.eventLists)).toBe(Object.prototype);
  },
);

it.each([false, true])(
  "rechecks purchase quantities on the worker path, CAS retry=%s",
  async (retry) => {
    const { createItemContentGuard } =
      await import("../../utils/itemContentGuard");
    const { server } = await setup();
    const before = await db.readApplicationSnapshot();
    Object.assign(before.snapshot.eventLists.event[0]!, { quantity: 5 });
    await db.commitApplicationSnapshotAtomically(before.snapshot, {
      expectedRoots: before.expectedRoots,
      changedStoresOnly: true,
    });
    const target = { ...item, quantity: 5 };
    const intent: ItemContentEdit = {
      ...edit("purchaseStatus", "Purchased", target),
      operationKind: "limited-input",
      guard: createItemContentGuard(
        before.snapshot,
        "event",
        target as import("../../types/item").ShoppingItem,
        "limited-single",
        0,
      ),
      limitedPurchase: {
        kind: "purchased",
        actual: 5,
        planned: 5,
        plannedEdited: false,
        observedPlanned: 5,
      },
    };
    const changeQuantity = async () => {
      const remote = await db.readApplicationSnapshot();
      Object.assign(remote.snapshot.eventLists.event[0]!, {
        quantity: 9,
        remarks: "他タブのメモ",
      });
      await db.commitApplicationSnapshotAtomically(remote.snapshot, {
        expectedRoots: remote.expectedRoots,
        changedStoresOnly: true,
      });
    };
    let injected = false;
    const commit = vi.fn(
      async (
        ...args: Parameters<typeof db.commitApplicationSnapshotAtomically>
      ) => {
        if (retry && !injected) {
          injected = true;
          await changeQuantity();
        }
        return db.commitApplicationSnapshotAtomically(...args);
      },
    );
    if (!retry) await changeQuantity();
    const worker = retry
      ? createPersistenceWorkerServer({
          readApplicationSnapshot: db.readApplicationSnapshot,
          commitApplicationSnapshotAtomically: commit,
        })
      : server;
    const request = structuredClone(intent);
    expect(await worker.items([request], ["quantity-review"], {})).toEqual({
      status: "review-required",
    });
    expect(commit).toHaveBeenCalledTimes(retry ? 1 : 0);
    expect(
      (await db.readApplicationSnapshot()).snapshot.eventLists.event[0],
    ).toMatchObject({
      quantity: 9,
      purchaseStatus: "None",
      remarks: "他タブのメモ",
    });
    expect(request.limitedPurchase).toMatchObject({ actual: 5 });
  },
);

it.each(["commit", "items", "day", "commitDay"])(
  "reports post-commit %s failure as terminal while preserving the DB commit",
  async (boundary) => {
    const initial = await db.readApplicationSnapshot();
    await db.commitApplicationSnapshotAtomically(seed(), {
      expectedRoots: initial.expectedRoots,
    });
    let committed = false;
    const commits = vi.fn(
      async (
        snapshot: PersistenceSnapshot,
        options?: Parameters<typeof db.commitApplicationSnapshotAtomically>[1],
      ) => {
        await db.commitApplicationSnapshotAtomically(snapshot, options);
        committed = true;
        if (boundary === "day" || boundary === "commitDay") {
          Object.defineProperty(snapshot.dayModes, "event", {
            enumerable: true,
            configurable: true,
            get: () => {
              throw new Error("publish failed after commit");
            },
          });
        }
      },
    );
    const server = createPersistenceWorkerServer({
      readApplicationSnapshot: db.readApplicationSnapshot,
      readDayCommandSnapshot: async () => {
        if (committed && (boundary === "commit" || boundary === "items"))
          throw new Error("post-commit read failed");
        return db.readApplicationSnapshot();
      },
      commitApplicationSnapshotAtomically: commits,
      commitDayCommandSnapshot: (snapshot, expectedRoots) =>
        commits(snapshot, { expectedRoots, changedStoresOnly: true }),
    });
    const observed = await server.read();
    const next = seed();
    next.dayModes.event["1日目"] = "edit";
    const result =
      boundary === "commit"
        ? server.commit(next, { observationId: observed.observationId })
        : boundary === "items"
          ? server.items([edit("quantity", 9)], ["item"], {})
          : boundary === "day"
            ? server.day(
                {
                  kind: "mode",
                  eventName: "event",
                  day: "1日目",
                  mode: "edit",
                },
                "day",
                {},
              )
            : server.commitDay(next, observed.observationId, {
                eventName: "event",
                day: "1日目",
              });
    await expect(result).rejects.toMatchObject({
      name: "PersistenceOutcomeUnknownError",
    });
    expect(commits).toHaveBeenCalledOnce();
    const durable = (await db.readApplicationSnapshot()).snapshot;
    if (boundary === "items")
      expect(durable.eventLists.event[0]).toMatchObject({ quantity: 9 });
    else expect(durable.dayModes.event["1日目"]).toBe("edit");
  },
);

function shoppingCommand() {
  return {
    version: 1 as const,
    eventName: "event",
    day: "1日目",
    sourceColumn: "execute" as const,
    targetColumn: "candidate" as const,
    requestedIds: ["1"],
    effectiveIds: ["1"],
    hoverId: "__END_OF_LIST__",
    baselineVisits: shoppingMoveVisitBaseline(
      {
        ...seed(),
        eventLists: { event: [item, { ...item, id: "2", number: "2" }] },
      },
      "event",
      "1日目",
    ),
    baselineItemIds: ["1", "2", "other-day"],
    itemIds: ["2", "1", "other-day"],
    baselineExecuteIds: ["1"],
    executeIds: [],
  };
}
async function setupShopping(historyCount = 1, prepare = true) {
  const data = seed();
  data.eventLists.event = [
    item,
    {
      ...item,
      id: "2",
      number: "2",
      quantity: 7,
      remarks: "後発メモ",
      customField: { keep: true },
    },
    { ...item, id: "other-day", eventDate: "2日目" },
  ];
  data.eventLists.past = Array.from({ length: historyCount }, (_, index) => ({
    ...item,
    id: historyCount === 1 ? "past" : `past-${index}`,
    quantity: 9,
  }));
  data.eventConsistency.past = createEventConsistency();
  data.executeModeItems.event["1日目"] = ["1"];
  data.executeModeItems.event["2日目"] = ["other-day"];
  data.dayModes.event["1日目"] = "edit";
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const commit = vi.fn(db.commitShoppingCommandSnapshot);
  const read = vi.fn(db.readApplicationSnapshot);
  const shoppingRead = vi.fn(db.readShoppingCommandSnapshot);
  const cachedRead = vi.fn(db.readCachedShoppingCommandSnapshot);
  const server = createPersistenceWorkerServer({
    ...db,
    readApplicationSnapshot: read,
    readShoppingCommandSnapshot: shoppingRead,
    readCachedShoppingCommandSnapshot: cachedRead,
    commitShoppingCommandSnapshot: commit,
  });
  const baseline = prepare ? await server.read() : await server.readFull();
  read.mockClear();
  return { server, baseline, commit, read, shoppingRead, cachedRead };
}
it("atomically commits shopping order and references without full reads or item payload deltas", async () => {
  const h = await setupShopping();
  const database = await openDatabase();
  const transactions = vi.spyOn(database, "transaction");
  const result = await h.server.shopping(shoppingCommand(), "move:1", {});
  expect(result.status).toBe("committed");
  expect(h.commit).toHaveBeenCalledOnce();
  expect(h.read).not.toHaveBeenCalled();
  expect(h.shoppingRead).not.toHaveBeenCalled();
  expect(h.cachedRead).toHaveBeenCalledOnce();
  expect(transactions.mock.calls.map(([, mode]) => mode)).toEqual([
    "readwrite",
  ]);
  transactions.mockRestore();
  if (result.status !== "committed" || !result.read)
    throw new Error("not committed");
  expect(result.read.delta.shoppingOrder).toMatchObject({
    version: 1,
    itemIds: ["2", "1", "other-day"],
    baseObservationId: h.baseline.observationId,
  });
  expect(result.read.delta.full).toBeUndefined();
  expect(result.read.delta.stores).toEqual({});
  expect(
    result.read.delta.branches?.some((branch) => branch.store === "eventLists"),
  ).toBe(false);
  const receipt = await h.commit.mock.results[0].value;
  const durable = (await db.readApplicationSnapshot()).snapshot;
  expect(receipt.snapshot).toEqual(durable);
  expect(receipt.eventGenerations).toEqual(h.baseline.eventGenerations);
  expect(receipt.scopeTarget).toBeUndefined();
  const receiptRoots = (
    receipt.expectedRoots as { roots: Map<string, unknown> }
  ).roots;
  const physical = await physicalShoppingRecords();
  for (const store of ["eventLists", "executeModeItems", "eventConsistency"]) {
    expect(receiptRoots.get(store)).toEqual(
      [...physical.syncQueue.values()].find(
        (value) =>
          value &&
          typeof value === "object" &&
          "storeName" in value &&
          value.storeName === store &&
          "revision" in value &&
          "payloadDigest" in value,
      ),
    );
  }
  expect(Object.isFrozen(receipt.snapshot.eventLists.event)).toBe(true);
  expect(
    durable.eventLists.event.map((item) => (item as { id: string }).id),
  ).toEqual(["2", "1", "other-day"]);
  expect(durable.eventLists.event[0]).toMatchObject({
    quantity: 7,
    remarks: "後発メモ",
    customField: { keep: true },
  });
  expect(durable.executeModeItems.event).toEqual({
    "1日目": [],
    "2日目": ["other-day"],
  });
  expect(durable.eventLists.past[0]).toMatchObject({ quantity: 9 });
  // A cold scoped read authenticates the persisted event sidecar, root and checkpoints.
  resetDatabaseConnection();
  const cold = await db.readDayCommandSnapshot({
    eventName: "event",
    day: "1日目",
  });
  expect(
    cold.snapshot.eventLists.event.map((item) => (item as { id: string }).id),
  ).toEqual(["2", "1", "other-day"]);
  expect(cold.snapshot.eventLists.event[0]).toMatchObject({
    quantity: 7,
    customField: { keep: true },
  });
  expect(cold.snapshot.executeModeItems.event["1日目"]).toEqual([]);
});
it("rolls all shopping stores back on abort and falls back before writing stale order", async () => {
  const h = await setupShopping();
  const rootsBefore = new Map(expectedRevisionRoots);
  const checkpointsBefore = new Map(expectedPersistenceCheckpoints);
  const original = IDBObjectStore.prototype.put;
  const fault = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof original>
    ) {
      if (this.name === "executeModeItems")
        throw new DOMException("quota", "QuotaExceededError");
      return original.apply(this, args);
    });
  await expect(
    h.server.shopping(shoppingCommand(), "move:1", {}),
  ).rejects.toThrow();
  fault.mockRestore();
  expect(expectedRevisionRoots).toEqual(rootsBefore);
  expect(expectedPersistenceCheckpoints).toEqual(checkpointsBefore);
  const durable = (await db.readApplicationSnapshot()).snapshot;
  expect(
    durable.eventLists.event.map((item) => (item as { id: string }).id),
  ).toEqual(["1", "2", "other-day"]);
  expect(durable.executeModeItems.event["1日目"]).toEqual(["1"]);
  expect(
    await h.server.shopping(
      { ...shoppingCommand(), baselineItemIds: ["2", "1", "other-day"] },
      "move:2",
      {},
    ),
  ).toEqual({ status: "review-required" });
  expect(h.commit).toHaveBeenCalledOnce();
  const read = await db.readShoppingCommandSnapshot({
    eventName: "event",
    day: "1日目",
  });
  const changedItems = structuredClone(read!.snapshot.eventLists);
  Object.assign(changedItems.event[1] as object, { remarks: "中断後メモ" });
  await db.commitApplicationSnapshotAtomically(
    { ...read!.snapshot, eventLists: changedItems },
    { expectedRoots: read!.expectedRoots, changedStoresOnly: true },
  );
  expect(
    (await h.server.shopping(shoppingCommand(), "move:retry", {})).status,
  ).toBe("committed");
  expect(
    (await db.readApplicationSnapshot()).snapshot.eventLists.event[0],
  ).toMatchObject({
    id: "2",
    remarks: "中断後メモ",
    quantity: 7,
  });
});
it("full recovery is baseline-independent, validates all stores and never prepares writes", async () => {
  const h = await setupShopping();
  await h.server.shopping(shoppingCommand(), "move:1", {});
  const writes = vi.spyOn(IDBObjectStore.prototype, "put");
  const full = await h.server.readFull();
  expect(
    full.delta.full?.eventLists.event.map(
      (item) => (item as { id: string }).id,
    ),
  ).toEqual(["2", "1", "other-day"]);
  expect(full.delta.full?.eventLists.past).toHaveLength(1);
  expect(h.read).toHaveBeenCalledWith({
    shareVerified: true,
    prepareScopedCommands: false,
  });
  expect(writes).not.toHaveBeenCalled();
  const next = await h.server.read();
  expect(next.delta.full).toBeUndefined();
  expect(next.delta.stores).toEqual({});
});

it.each(["none", "duplicate", "missing", "revision", "other-day"])(
  "recovers one known shopping commit from %s order delta with a full read and resumes normal deltas",
  async (corruption) => {
    const h = await setupShopping();
    const methods: string[] = [];
    const recoveryWrites: string[] = [];
    class StorageWorker {
      onmessage?: (event: MessageEvent) => void;
      onerror?: () => void;
      postMessage(request: { id: number; method: string; args: unknown[] }) {
        methods.push(request.method);
        void (async () => {
          let result: unknown;
          try {
            if (request.method === "read") result = h.baseline;
            else if (request.method === "shopping") {
              const committed = await h.server.shopping(
                request.args[0] as ReturnType<typeof shoppingCommand>,
                request.args[1] as string,
                {},
              );
              if (committed.status !== "committed" || !committed.read)
                throw new Error("missing shopping commit");
              const read = structuredClone(committed.read);
              if (corruption === "revision")
                read.delta.shoppingOrder!.baseObservationId = -1;
              else if (corruption === "duplicate" || corruption === "missing")
                read.delta.shoppingOrder!.itemIds =
                  corruption === "duplicate" ? ["1", "1", "other-day"] : ["1"];
              // Include an invalid branch: no prefix may become the adapter baseline.
              if (corruption !== "none")
                read.delta.branches = [
                  {
                    store: "dayModes",
                    eventName: "event",
                    path: [corruption === "other-day" ? "2日目" : "1日目"],
                    present: true,
                    value: "broken",
                  },
                ];
              result = { status: "committed", read };
            } else if (request.method === "readFull") {
              const puts = vi.spyOn(IDBObjectStore.prototype, "put");
              result = await h.server.readFull();
              recoveryWrites.push(...puts.mock.calls.map(() => "put"));
              puts.mockRestore();
            } else if (request.method === "day")
              result = await h.server.day(
                request.args[0] as Parameters<typeof h.server.day>[0],
                request.args[1] as string,
                {},
              );
            else throw new Error("Unexpected protocol method");
            this.onmessage?.({
              data: { id: request.id, result },
            } as MessageEvent);
          } catch (error) {
            const value = error as Error;
            this.onmessage?.({
              data: {
                id: request.id,
                error: { name: value.name, message: value.message },
              },
            } as MessageEvent);
          }
        })();
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", StorageWorker);
    const port = createWorkerPersistenceCommandAdapter();
    await port.readApplicationSnapshot();
    const result = await port.commitShoppingMove!(
      shoppingCommand(),
      "move:1",
      {},
    );
    expect(result.status).toBe("committed");
    if (result.status !== "committed") throw new Error("not committed");
    expect(
      result.read.snapshot.eventLists.event.map(
        (item) => (item as { id: string }).id,
      ),
    ).toEqual(["2", "1", "other-day"]);
    expect(result.read.snapshot.eventLists.event[0]).toMatchObject({
      quantity: 7,
      remarks: "後発メモ",
      customField: { keep: true },
    });
    expect(result.read.snapshot.dayModes.event["1日目"]).toBe("edit");
    expect(result.read.snapshot.eventLists.past).toHaveLength(1);
    expect(h.commit).toHaveBeenCalledOnce();
    expect(methods).toEqual(
      corruption === "none"
        ? ["read", "shopping"]
        : ["read", "shopping", "readFull"],
    );
    expect(recoveryWrites).toEqual([]);
    const next = await port.commitDayMutation!(
      { kind: "mode", eventName: "event", day: "1日目", mode: "execute" },
      "mode:2",
      {},
    );
    expect(next.status).toBe("committed");
    if (next.status !== "committed") throw new Error("not committed");
    expect(next.read.snapshot.dayModes.event["1日目"]).toBe("execute");
    expect(next.read.snapshot.eventLists.event[0]).toMatchObject({
      id: "2",
      quantity: 7,
    });
    expect(port.getWriteStopReason!()).toBeUndefined();
  },
);

it("returns a known commit when delta construction fails after advancing the worker baseline", async () => {
  const h = await setupShopping();
  const fault = vi
    .spyOn(snapshotDeltas, "daySnapshotDelta")
    .mockImplementationOnce(() => {
      throw new Error("delta construction failed");
    });
  expect(await h.server.shopping(shoppingCommand(), "move:1", {})).toEqual({
    status: "committed",
    deltaError: true,
  });
  fault.mockRestore();
  expect(h.commit).toHaveBeenCalledOnce();
  const full = await h.server.readFull();
  expect(
    full.delta.full?.eventLists.event.map(
      (item) => (item as { id: string }).id,
    ),
  ).toEqual(["2", "1", "other-day"]);
  expect((await h.server.read()).delta.stores).toEqual({});
});
it("preserves later quantities but refuses stale source identity and reviews changed target visits", async () => {
  const h = await setupShopping();
  const snapshot = h.baseline.delta.full!;
  const command = {
    ...shoppingCommand(),
    baselineVisits: shoppingMoveVisitBaseline(snapshot, "event", "1日目"),
  };
  const quantity = structuredClone(snapshot);
  Object.assign(quantity.eventLists.event[0] as object, {
    quantity: 9,
    remarks: "latest",
  });
  expect(
    planShoppingMove(quantity, command).snapshot.eventLists.event[1],
  ).toMatchObject({ id: "1", quantity: 9, remarks: "latest" });
  const changedSource = structuredClone(snapshot);
  Object.assign(changedSource.eventLists.event[0] as object, {
    eventDate: "2日目",
  });
  expect(() => planShoppingMove(changedSource, command)).toThrow("編集対象");
  const changedVisit = structuredClone(snapshot);
  Object.assign(changedVisit.eventLists.event[0] as object, { number: "9" });
  expect(() => planShoppingMove(changedVisit, command)).toThrow("編集対象");
  const changedTarget = structuredClone(snapshot);
  Object.assign(changedTarget.eventLists.event[1] as object, { number: "8" });
  expect(planShoppingMove(changedTarget, command).confirmation).toBeDefined();
  expect(h.commit).not.toHaveBeenCalled();
});

it("constructs recovery full snapshots without consulting the normal previous-based delta function", async () => {
  const h = await setupShopping();
  const delta = vi
    .spyOn(snapshotDeltas, "snapshotDelta")
    .mockImplementation(() => {
      throw new Error("previous-based delta is unavailable");
    });
  const full = await h.server.readFull();
  expect(full.delta.full?.eventLists.event).toHaveLength(3);
  expect(delta).not.toHaveBeenCalled();
});

it("keeps virtual hall assignments during repeated forward, reverse and candidate order commits", async () => {
  const h = await setupShopping();
  const initial = await db.readApplicationSnapshot();
  initial.snapshot.hallDefinitions = {
    event: {
      "__mapless__:1日目": [
        { id: "hall-a", name: "Aホール", vertices: [], blockNames: ["A"] },
      ],
    },
  };
  initial.snapshot.eventConsistency.event.days["1日目"] = {
    selectedMapKey: null,
    maps: {},
    mapless: {
      assignments: {
        "2": { kind: "simple", dayKey: "1日目", hallId: "hall-a" },
      },
      hallOrder: [],
      hallVisitLists: [],
      route: null,
    },
  };
  await db.commitApplicationSnapshotAtomically(initial.snapshot, {
    expectedRoots: initial.expectedRoots,
    changedStoresOnly: true,
  });
  await h.server.read();
  let current = (await db.readApplicationSnapshot()).snapshot;
  const transitions = [
    {
      sourceColumn: "candidate" as const,
      targetColumn: "execute" as const,
      effectiveIds: ["2"],
      itemIds: ["1", "2", "other-day"],
      executeIds: ["1", "2"],
    },
    {
      sourceColumn: "execute" as const,
      targetColumn: "candidate" as const,
      effectiveIds: ["1", "2"],
      itemIds: ["2", "1", "other-day"],
      executeIds: [],
    },
    {
      sourceColumn: "candidate" as const,
      targetColumn: "candidate" as const,
      effectiveIds: ["2"],
      itemIds: ["1", "2", "other-day"],
      executeIds: [],
    },
  ];
  for (const [index, transition] of transitions.entries()) {
    const projected = projectConsistencySnapshot(current, "event", "1日目");
    expect(projected.eventLists.event[0]).toHaveProperty("manualHallId");
    const command = {
      ...shoppingCommand(),
      ...transition,
      requestedIds: transition.effectiveIds,
      baselineItemIds: current.eventLists.event.map(
        (item) => (item as { id: string }).id,
      ),
      baselineExecuteIds: current.executeModeItems.event["1日目"],
      baselineVisits: shoppingMoveVisitBaseline(current, "event", "1日目"),
    };
    const plan = planShoppingMove(current, command);
    expect(plan.confirmation).toBeUndefined();
    expect(
      plan.snapshot.eventLists.event.every(
        (item) => !Object.prototype.hasOwnProperty.call(item, "manualHallId"),
      ),
    ).toBe(true);
    const committed = await h.server.shopping(
      command,
      `projected-move:${index}`,
      {},
    );
    expect(committed.status).toBe("committed");
    current = (await db.readApplicationSnapshot()).snapshot;
    expect(
      current.eventLists.event.map((item) => (item as { id: string }).id),
    ).toEqual(transition.itemIds);
    expect(current.executeModeItems.event["1日目"]).toEqual(
      transition.executeIds,
    );
    expect(
      current.eventLists.event.find(
        (item) => (item as { id: string }).id === "2",
      ),
    ).toMatchObject({
      quantity: 7,
      remarks: "後発メモ",
      customField: { keep: true },
    });
    expect(
      current.eventLists.event.every(
        (item) => !Object.prototype.hasOwnProperty.call(item, "manualHallId"),
      ),
    ).toBe(true);
    expect(current.executeModeItems.event["2日目"]).toEqual(["other-day"]);
    expect(
      current.eventConsistency.event.days["1日目"].mapless?.assignments["2"],
    ).toEqual({ kind: "simple", dayKey: "1日目", hallId: "hall-a" });
  }
});

async function physicalShoppingRecords() {
  const database = await openDatabase();
  const names = [
    "eventLists",
    "executeModeItems",
    "eventConsistency",
    "syncQueue",
  ];
  const transaction = database.transaction(names, "readonly");
  return Object.fromEntries(
    await Promise.all(
      names.map(async (name) => {
        const store = transaction.objectStore(name);
        const keys = store.getAllKeys(),
          values = store.getAll();
        const result = await Promise.all(
          [keys, values].map(
            (request) =>
              new Promise<unknown[]>((resolve, reject) => {
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              }),
          ),
        );
        return [
          name,
          new Map(
            result[0].map((key, index) => [String(key), result[1][index]]),
          ),
        ] as const;
      }),
    ),
  );
}
function nextShoppingOrder(snapshot: PersistenceSnapshot, reverse = false) {
  return {
    ...shoppingCommand(),
    sourceColumn: "candidate" as const,
    targetColumn: "candidate" as const,
    baselineVisits: shoppingMoveVisitBaseline(snapshot, "event", "1日目"),
    baselineItemIds: snapshot.eventLists.event.map(
      (value) => (value as { id: string }).id,
    ),
    itemIds: reverse ? ["2", "1", "other-day"] : ["1", "2", "other-day"],
    baselineExecuteIds: snapshot.executeModeItems.event["1日目"],
    executeIds: snapshot.executeModeItems.event["1日目"],
  };
}
it("keeps authenticated event roots bounded across warm order, quantity/memo, direct save and warm order", async () => {
  const h = await setupShopping(10000);
  await h.server.shopping(shoppingCommand(), "head:convert", {});
  const converted = await physicalShoppingRecords();
  expect(converted.eventLists.get("data")).toMatchObject({
    kind: "event-shopping-planner-day-records",
    version: 1,
    storeName: "eventLists",
    count: 2,
    authenticatedRoots: true,
  });
  const historyKey = '__esp_internal__:day-record:v1:["past",[]]';
  const historyRoot = converted.eventLists.get(historyKey);
  const originalPut = IDBObjectStore.prototype.put;
  const written: Array<{ store: string; key: unknown; value: unknown }> = [];
  const puts = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof originalPut>
    ) {
      written.push({ store: this.name, key: args[1], value: args[0] });
      return originalPut.apply(this, args);
    });
  let current = (await db.readDayCommandSnapshot()).snapshot;
  const clone = vi.spyOn(globalThis, "structuredClone");
  expect(
    (await h.server.shopping(nextShoppingOrder(current), "head:warm1", {}))
      .status,
  ).toBe("committed");
  expect(
    clone.mock.calls.some(
      ([value]) =>
        value &&
        typeof value === "object" &&
        "event" in value &&
        "past" in value,
    ),
  ).toBe(false);
  clone.mockRestore();
  current = (await db.readDayCommandSnapshot()).snapshot;
  const edited = current.eventLists.event.find(
    (value) => (value as { id: string }).id === "2",
  )!;
  expect(
    (
      await h.server.items(
        [
          {
            eventName: "event",
            itemId: "2",
            baseline: edited as ItemContentEdit["baseline"],
            fields: {
              quantity: { present: true, value: 11 },
              remarks: { present: true, value: "更新メモ" },
            },
          },
        ],
        ["head:content"],
        {},
      )
    ).status,
  ).toBe("committed");
  current = (await db.readDayCommandSnapshot()).snapshot;
  expect(
    (
      await h.server.shopping(
        nextShoppingOrder(current, true),
        "head:warm2",
        {},
      )
    ).status,
  ).toBe("committed");
  current = (await db.readDayCommandSnapshot()).snapshot;
  const direct = structuredClone(current.eventLists);
  Object.assign(direct.event[0] as object, { remarks: "直接保存メモ" });
  await db.saveEventLists(direct);
  await h.server.read();
  current = (await db.readDayCommandSnapshot()).snapshot;
  expect(
    (await h.server.shopping(nextShoppingOrder(current), "head:warm3", {}))
      .status,
  ).toBe("committed");
  puts.mockRestore();
  const itemWrites = written.filter((entry) => entry.store === "eventLists");
  expect(itemWrites.length).toBeGreaterThan(0);
  expect(
    itemWrites.every(
      (entry) =>
        entry.key === "data" ||
        entry.key === '__esp_internal__:day-record:v1:["event",[]]',
    ),
  ).toBe(true);
  expect(
    itemWrites
      .filter((entry) => entry.key === "data")
      .every(
        (entry) =>
          (entry.value as { kind?: string }).kind ===
          "event-shopping-planner-day-records",
      ),
  ).toBe(true);
  const durable = await physicalShoppingRecords();
  expect(durable.eventLists.get(historyKey)).toEqual(historyRoot);
  resetDatabaseConnection();
  const readOnly = vi.spyOn(IDBObjectStore.prototype, "put");
  const full = (await db.readApplicationSnapshot()).snapshot;
  expect(readOnly).not.toHaveBeenCalled();
  readOnly.mockRestore();
  expect(full.eventLists.past).toHaveLength(10000);
  expect(full.eventLists.past[9999]).toMatchObject({
    id: "past-9999",
    quantity: 9,
  });
  expect(
    full.eventLists.event.map((value) => (value as { id: string }).id),
  ).toEqual(["1", "2", "other-day"]);
  expect(
    full.eventLists.event.find((value) => (value as { id: string }).id === "2"),
  ).toMatchObject({
    quantity: 11,
    remarks: "直接保存メモ",
    customField: { keep: true },
  });
  expect((await db.getAllData("eventLists")).data).toEqual(full.eventLists);
  const day = await db.readDayCommandSnapshot({
    eventName: "event",
    day: "1日目",
  });
  const invalid = {
    ...day.snapshot,
    eventLists: {
      ...day.snapshot.eventLists,
      event: [...day.snapshot.eventLists.event].reverse(),
    },
  };
  await expect(
    db.commitDayCommandSnapshot(invalid, day.expectedRoots, {
      eventName: "event",
      day: "1日目",
    }),
  ).rejects.toThrow("Day commands cannot modify");
});
it("rolls an existing event head, roots, execute IDs and checkpoints back together", async () => {
  const h = await setupShopping();
  await h.server.shopping(shoppingCommand(), "head:convert", {});
  const before = await physicalShoppingRecords();
  const current = (await db.readDayCommandSnapshot()).snapshot;
  const original = IDBObjectStore.prototype.put;
  const fault = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof original>
    ) {
      if (
        this.name === "syncQueue" &&
        String(args[1]).includes("meta:v1") &&
        String(args[1]).includes("eventLists")
      )
        throw new DOMException("quota", "QuotaExceededError");
      return original.apply(this, args);
    });
  await expect(
    h.server.shopping(
      {
        ...nextShoppingOrder(current),
        targetColumn: "execute",
        executeIds: ["1"],
      },
      "head:abort",
      {},
    ),
  ).rejects.toThrow();
  fault.mockRestore();
  expect(await physicalShoppingRecords()).toEqual(before);
});
it.each(["history-root", "metadata", "checkpoint"])(
  "rejects a corrupt %s on a cold authenticated item reload",
  async (corruption) => {
    const h = await setupShopping();
    await h.server.shopping(shoppingCommand(), "head:convert", {});
    const all = await physicalShoppingRecords();
    const store = corruption === "history-root" ? "eventLists" : "syncQueue";
    const key =
      corruption === "history-root"
        ? '__esp_internal__:day-record:v1:["past",[]]'
        : [...all.syncQueue.keys()].find(
            (key) =>
              key.includes("eventLists") &&
              key.includes(
                corruption === "metadata" ? "meta:v1" : "checkpoint:v1",
              ),
          )!;
    const value = structuredClone(all[store].get(key)) as Record<
      string,
      unknown
    >;
    if (corruption === "history-root")
      (value.value as Array<{ quantity: number }>)[0].quantity = 999;
    else if (corruption === "metadata") value.revision = "tampered-root";
    else
      (value.committedRoot as { revision: string }).revision =
        "tampered-checkpoint";
    const database = await openDatabase();
    const transaction = database.transaction(store, "readwrite");
    transaction.objectStore(store).put(value, key);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    resetDatabaseConnection();
    await expect(db.readApplicationSnapshot()).rejects.toThrow();
  },
);

it.each(["unauthenticated", "object-root", "child-path", "children"])(
  "rejects the unsupported %s item-head shape without changing ordinary day formats",
  async (shape) => {
    const partition = await partitionDayRecordStore("eventLists", {
      event: [item],
    });
    const original = [...partition.state.records.values()][0];
    const [key, entry] = await prepareDayRecord(
      "eventLists",
      "event",
      shape === "child-path" ? ["1日目"] : [],
      shape === "object-root" ? { invalid: true } : [item],
      shape === "children"
        ? [{ path: ["1日目"], digest: original.digest }]
        : [],
    );
    const head = {
      ...partition.state.head,
      checksum: entry.digest.value,
      ...(shape === "unauthenticated" ? { authenticatedRoots: undefined } : {}),
    };
    await expect(
      decodeDayRecords("eventLists", head, new Map([[key, entry]])),
    ).rejects.toThrow();
    const ordinary = await partitionDayRecordStore("executeModeItems", {
      event: { "1日目": ["1"] },
    });
    const compatible = {
      ...ordinary.state.head,
      authenticatedRoots: undefined,
    };
    expect(
      (
        await decodeDayRecords(
          "executeModeItems",
          compatible,
          ordinary.state.records,
        )
      ).data,
    ).toEqual({ event: { "1日目": ["1"] } });
  },
);

it("keeps legacy recovery read-only and declines dedicated writes until explicit startup preparation", async () => {
  const h = await setupShopping(10000, false);
  const legacy = await physicalShoppingRecords();
  expect(legacy.eventLists.get("data")).not.toHaveProperty("kind");
  const writes = vi.spyOn(IDBObjectStore.prototype, "put");
  const full = await h.server.readFull();
  expect(full.delta.full?.eventLists.past).toHaveLength(10000);
  expect(writes).not.toHaveBeenCalled();
  expect(
    await h.server.shopping(shoppingCommand(), "cold:unprepared", {}),
  ).toEqual({ status: "review-required" });
  expect(h.commit).not.toHaveBeenCalled();
  expect(writes).not.toHaveBeenCalled();
  const cold = await db.readDayCommandSnapshot();
  const plan = planShoppingMove(cold.snapshot, shoppingCommand());
  await expect(
    db.commitShoppingCommandSnapshot(plan.snapshot, cold.expectedRoots, {
      eventName: "event",
      day: "1日目",
    }),
  ).rejects.toThrow("authoritative item root");
  expect(writes).not.toHaveBeenCalled();
  const started = await h.server.read();
  expect(started.eventGenerations).toEqual(h.baseline.eventGenerations);
  expect(
    (await physicalShoppingRecords()).eventLists.get("data"),
  ).toMatchObject({
    kind: "event-shopping-planner-day-records",
    storeName: "eventLists",
    count: 2,
  });
  expect(h.read).toHaveBeenCalledWith({
    shareVerified: true,
    prepareScopedCommands: true,
  });
  writes.mockClear();
  const clone = vi.spyOn(globalThis, "structuredClone");
  expect(
    (await h.server.shopping(shoppingCommand(), "cold:first-prepared", {}))
      .status,
  ).toBe("committed");
  expect(h.commit).toHaveBeenCalledOnce();
  expect(
    clone.mock.calls.some(
      ([value]) =>
        value &&
        typeof value === "object" &&
        "event" in value &&
        "past" in value,
    ),
  ).toBe(false);
  clone.mockRestore();
  expect(
    writes.mock.calls.filter(([, key]) => String(key).includes('["past",[]]')),
  ).toEqual([]);
  writes.mockRestore();
  expect(
    (await db.readApplicationSnapshot()).snapshot.eventLists.past,
  ).toHaveLength(10000);
});
it.each(["restore", "new-event"])(
  "prepares item roots inside the existing %s transaction before its first move",
  async (kind) => {
    const h = await setupShopping(1, false);
    const snapshot = structuredClone(h.baseline.delta.full!);
    if (kind === "new-event") {
      snapshot.eventLists.new = [{ ...item, id: "new-item" }];
      snapshot.eventConsistency.new = createEventConsistency();
    } else
      Object.assign(snapshot.eventLists.event[1] as object, {
        remarks: "復元後メモ",
      });
    await h.server.commit(snapshot, {
      observationId: h.baseline.observationId,
      invalidatedEvents: kind === "new-event" ? ["new"] : ["event"],
      changedStoresOnly: true,
    });
    const physical = await physicalShoppingRecords();
    expect(physical.eventLists.get("data")).toMatchObject({
      kind: "event-shopping-planner-day-records",
      storeName: "eventLists",
      count: kind === "new-event" ? 3 : 2,
    });
    const writes = vi.spyOn(IDBObjectStore.prototype, "put");
    expect(
      (
        await h.server.shopping(
          shoppingCommand(),
          `first:${kind}`,
          kind === "restore" ? { event: 1 } : {},
        )
      ).status,
    ).toBe("committed");
    expect(h.commit).toHaveBeenCalledOnce();
    expect(
      writes.mock.calls.filter(([, key]) =>
        String(key).includes('["past",[]]'),
      ),
    ).toEqual([]);
    writes.mockRestore();
    expect(
      (await db.readApplicationSnapshot()).snapshot.eventLists.event.find(
        (value) => (value as { id: string }).id === "2",
      ),
    ).toMatchObject({
      remarks: kind === "restore" ? "復元後メモ" : "後発メモ",
      quantity: 7,
    });
  },
);

it("prepares one changed item root once and retains mixed root/child authentication", async () => {
  const items = Array.from({ length: 500 }, (_, index) => ({
    ...item,
    id: `item-${index}`,
  }));
  const before = { event: items };
  const initial = await partitionDayRecordStore("eventLists", before);
  const after = { event: [...items].reverse() };
  const clone = vi.spyOn(globalThis, "structuredClone");
  const write = await patchEventListRecordStore(initial.state, before, after);
  expect(
    clone.mock.calls.filter(([value]) => value === after.event),
  ).toHaveLength(1);
  clone.mockRestore();
  const adopted = adoptDayRecordWrite(write);
  expect(
    (await decodeDayRecords("eventLists", adopted.head, adopted.records)).data,
  ).toEqual(after);
  const days = await partitionDayRecordStore("executeModeItems", {
    event: { "1日目": ["1"], "2日目": ["other"] },
  });
  const mixed = adoptDayRecordWrite(
    await patchDayRecordStore("executeModeItems", days.state, "event", [
      { path: [], present: true, value: {} },
      { path: ["1日目"], present: true, value: ["2"] },
    ]),
  );
  expect(
    (await decodeDayRecords("executeModeItems", mixed.head, mixed.records))
      .data,
  ).toEqual({ event: { "1日目": ["2"], "2日目": ["other"] } });
});

it.each(["clone", "handle"])(
  "keeps receipt %s failures before writes without publishing new expected roots",
  async (failure) => {
    await setupShopping();
    const initial = await db.readApplicationSnapshot();
    await db.commitApplicationSnapshotAtomically(initial.snapshot, {
      expectedRoots: initial.expectedRoots,
      changedStoresOnly: true,
      invalidatedEvents: ["event"],
    });
    const target = { eventName: "event", day: "1日目" };
    const read = (await db.readShoppingCommandSnapshot(target))!;
    const plan = planShoppingMove(read.snapshot, shoppingCommand());
    const rootsBefore = new Map(expectedRevisionRoots);
    const checkpointsBefore = new Map(expectedPersistenceCheckpoints);
    const physicalBefore = await physicalShoppingRecords();
    const revision = expectedRevisionRoots.get(
      getObservedRootKey("eventLists", "data"),
    )!.revision;
    const isFutureRoots = (value: unknown) =>
      value instanceof Map &&
      value.has("eventLists") &&
      value.get("eventLists").revision !== revision;
    const clone = globalThis.structuredClone;
    const set = WeakMap.prototype.set;
    const fault =
      failure === "clone"
        ? vi
            .spyOn(globalThis, "structuredClone")
            .mockImplementation((value, options) => {
              if (isFutureRoots(value)) throw new Error("receipt clone failed");
              return clone(value, options);
            })
        : vi.spyOn(WeakMap.prototype, "set").mockImplementation(function (
            this: WeakMap<object, unknown>,
            key: object,
            value: unknown,
          ) {
            if (key && "roots" in key && isFutureRoots(key.roots))
              throw new Error("receipt handle failed");
            return set.call(this, key, value);
          });
    const writes = vi.spyOn(IDBObjectStore.prototype, "put");
    await expect(
      db.commitShoppingCommandSnapshot(
        plan.snapshot,
        read.expectedRoots,
        target,
      ),
    ).rejects.toThrow(`receipt ${failure} failed`);
    expect(writes).not.toHaveBeenCalled();
    writes.mockRestore();
    fault.mockRestore();
    expect(expectedRevisionRoots).toEqual(rootsBefore);
    expect(expectedPersistenceCheckpoints).toEqual(checkpointsBefore);
    expect(await physicalShoppingRecords()).toEqual(physicalBefore);
    // The original handle still authorizes the unchanged durable state.
    const receipt = await db.commitShoppingCommandSnapshot(
      plan.snapshot,
      read.expectedRoots,
      target,
    );
    expect(receipt.eventGenerations).toEqual({ event: 1 });
    const next = structuredClone(receipt.snapshot);
    Object.assign(next.eventLists.event[0] as object, { quantity: 8 });
    await db.commitApplicationSnapshotAtomically(next, {
      expectedRoots: receipt.expectedRoots,
      changedStoresOnly: true,
    });
    expect(
      (await db.readApplicationSnapshot()).snapshot.eventLists.event[0],
    ).toMatchObject({ id: "2", quantity: 8 });
  },
);

it("retains postcommit read fallback for shopping delegates that return void", async () => {
  await setupShopping();
  const read = vi.fn(db.readShoppingCommandSnapshot);
  const commit = vi.fn(
    async (...args: Parameters<typeof db.commitShoppingCommandSnapshot>) => {
      await db.commitShoppingCommandSnapshot(...args);
    },
  );
  const server = createPersistenceWorkerServer({
    ...db,
    readCachedShoppingCommandSnapshot: undefined,
    readShoppingCommandSnapshot: read,
    commitShoppingCommandSnapshot: commit,
  });
  await server.read();
  expect(
    (await server.shopping(shoppingCommand(), "void:move", {})).status,
  ).toBe("committed");
  expect(commit).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledTimes(2);
});

function shoppingStoragePort(h: Awaited<ReturnType<typeof setupShopping>>) {
  const methods: string[] = [];
  class StorageWorker {
    onmessage?: (event: MessageEvent) => void;
    postMessage(request: { id: number; method: string; args: unknown[] }) {
      methods.push(request.method);
      void (async () => {
        try {
          const result =
            request.method === "read"
              ? h.baseline
              : request.method === "shopping"
                ? await h.server.shopping(
                    request.args[0] as ReturnType<typeof shoppingCommand>,
                    request.args[1] as string,
                    {},
                  )
                : request.method === "readFull"
                  ? await h.server.readFull()
                  : request.method === "items"
                    ? await h.server.items(
                        request.args[0] as ItemContentEdit[],
                        request.args[1] as string[],
                        request.args[2] as Record<string, number>,
                      )
                    : (() => {
                        throw new Error("Unexpected protocol method");
                      })();
          this.onmessage?.({
            data: { id: request.id, result },
          } as MessageEvent);
        } catch (error) {
          const value = error as Error;
          this.onmessage?.({
            data: {
              id: request.id,
              error: { name: value.name, message: value.message },
            },
          } as MessageEvent);
        }
      })();
    }
    terminate() {}
  }
  vi.stubGlobal("Worker", StorageWorker);
  return { methods, port: createWorkerPersistenceCommandAdapter() };
}

it.each([false, true])(
  "uses the published quantity/memo baseline for moves, recovering only a corrupt delta (%s)",
  async (corruptDelta) => {
    const h = await setupShopping();
    const { port, methods } = shoppingStoragePort(h);
    const initial = await port.readApplicationSnapshot();
    const edited = await port.commitItemContentEdits!(
      [
        edit(
          "quantity",
          9,
          initial.snapshot.eventLists.event[0] as typeof item,
        ),
        edit("remarks", "移動前に保存したメモ", {
          ...(initial.snapshot.eventLists.event[0] as typeof item),
          quantity: 9,
        }),
      ],
      ["edit:quantity", "edit:memo"],
      {},
    );
    expect(edited.status).toBe("committed");
    if (edited.status !== "committed") throw new Error("edit not committed");
    expect(edited.read.snapshot.eventLists.event[0]).toMatchObject({
      quantity: 9,
      remarks: "移動前に保存したメモ",
    });
    h.read.mockClear();
    const fault = corruptDelta
      ? vi
          .spyOn(snapshotDeltas, "daySnapshotDelta")
          .mockImplementationOnce(() => {
            throw new Error("edited move delta build failed");
          })
      : undefined;
    const moved = await port.commitShoppingMove!(
      shoppingCommand(),
      "edited:move",
      {},
    );
    fault?.mockRestore();
    expect(moved.status).toBe("committed");
    if (moved.status !== "committed") throw new Error("move not committed");
    expect(methods).toEqual(
      corruptDelta
        ? ["read", "items", "shopping", "readFull"]
        : ["read", "items", "shopping"],
    );
    expect(h.read).toHaveBeenCalledTimes(corruptDelta ? 1 : 0);
    expect(h.commit).toHaveBeenCalledOnce();
    expect(moved.read.snapshot.eventLists.event[1]).toMatchObject({
      id: "1",
      quantity: 9,
      remarks: "移動前に保存したメモ",
    });
    expect(moved.read.snapshot.eventLists.past[0]).toMatchObject({
      quantity: 9,
    });
    expect(moved.read.snapshot.executeModeItems.event["2日目"]).toEqual([
      "other-day",
    ]);
    // Both the normal acknowledgement and one-time recovery become a warm baseline.
    const next = await port.commitShoppingMove!(
      nextShoppingOrder(moved.read.snapshot),
      "edited:next-move",
      {},
    );
    expect(next.status).toBe("committed");
    expect(methods.filter((method) => method === "readFull")).toHaveLength(
      corruptDelta ? 1 : 0,
    );
    expect(h.commit).toHaveBeenCalledTimes(2);
    expect(port.getWriteStopReason!()).toBeUndefined();
    if (next.status !== "committed") throw new Error("next move not committed");
    expect(next.read.snapshot).toEqual(
      (await db.readApplicationSnapshot()).snapshot,
    );
  },
);
it("recovers a native receipt delta failure once without resending or postcommit command reads", async () => {
  const h = await setupShopping();
  const { port, methods } = shoppingStoragePort(h);
  await port.readApplicationSnapshot();
  const fault = vi
    .spyOn(snapshotDeltas, "daySnapshotDelta")
    .mockImplementationOnce(() => {
      throw new Error("delta build failed");
    });
  const result = await port.commitShoppingMove!(
    shoppingCommand(),
    "receipt:delta",
    {},
  );
  fault.mockRestore();
  expect(result.status).toBe("committed");
  expect(methods).toEqual(["read", "shopping", "readFull"]);
  expect(h.commit).toHaveBeenCalledOnce();
  expect(h.shoppingRead).not.toHaveBeenCalled();
  expect(h.cachedRead).toHaveBeenCalledOnce();
  expect(h.read).toHaveBeenCalledOnce();
  expect(h.read).toHaveBeenCalledWith({
    shareVerified: true,
    prepareScopedCommands: false,
  });
  expect(port.getWriteStopReason!()).toBeUndefined();
});

it("stops after a native durable cache-adoption failure without exposing a receipt or recovering automatically", async () => {
  const h = await setupShopping();
  const { port, methods } = shoppingStoragePort(h);
  await port.readApplicationSnapshot();
  const key = getObservedRootKey("eventLists", "data");
  const revision = expectedRevisionRoots.get(key)!.revision;
  const set = expectedRevisionRoots.set;
  const fault = vi
    .spyOn(expectedRevisionRoots, "set")
    .mockImplementation(function (entryKey, value) {
      if (entryKey === key && value.revision !== revision)
        throw new Error("durable cache adoption failed");
      return set.call(expectedRevisionRoots, entryKey, value);
    });
  await expect(
    port.commitShoppingMove!(shoppingCommand(), "receipt:unknown", {}),
  ).rejects.toMatchObject({ name: "PersistenceOutcomeUnknownError" });
  fault.mockRestore();
  expect(methods).toEqual(["read", "shopping"]);
  expect(h.commit).toHaveBeenCalledOnce();
  expect(h.shoppingRead).not.toHaveBeenCalled();
  expect(h.cachedRead).toHaveBeenCalledOnce();
  expect(h.read).not.toHaveBeenCalled();
  expect(port.getWriteStopReason!()).toMatchObject({
    name: "PersistenceOutcomeUnknownError",
  });
  expect(
    (await db.readApplicationSnapshot()).snapshot.eventLists.event.map(
      (entry) => (entry as { id: string }).id,
    ),
  ).toEqual(["2", "1", "other-day"]);
});

it.each(["remove", "add"])(
  "persists own undefined field %s in an item root without rewriting equal frozen history",
  async (change) => {
    const withFields = {
      ...item,
      url: undefined,
      assignedTo: undefined,
      customField: { optional: undefined },
    };
    const withoutFields = { ...item, customField: {} };
    const before = {
      event: [change === "remove" ? withFields : withoutFields],
      past: [Object.freeze({ ...item, id: "past" })],
    };
    const initial = await partitionDayRecordStore("eventLists", before);
    const historyKey = [...initial.state.records.keys()].find((key) =>
      key.includes('["past",[]]'),
    )!;
    const history = initial.state.records.get(historyKey);
    const after = {
      event: [change === "remove" ? withoutFields : withFields],
      past: [{ ...item, id: "past" }],
    };
    const write = await patchEventListRecordStore(initial.state, before, after);
    expect([...write.puts.keys()]).toHaveLength(1);
    expect(write.puts.has(historyKey)).toBe(false);
    const adopted = adoptDayRecordWrite(write);
    expect(adopted.records.get(historyKey)).toBe(history);
    const data = (
      await decodeDayRecords("eventLists", adopted.head, adopted.records)
    ).data as typeof after;
    expect(data).toEqual(after);
    expect(Object.prototype.hasOwnProperty.call(data.event[0], "url")).toBe(
      change === "add",
    );
    expect(
      Object.prototype.hasOwnProperty.call(data.event[0], "assignedTo"),
    ).toBe(change === "add");
    expect(
      Object.prototype.hasOwnProperty.call(
        data.event[0].customField,
        "optional",
      ),
    ).toBe(change === "add");
  },
);

it("uses only the current complete private shopping cache and never accepts a changed database or fallback key", async () => {
  await setupShopping();
  const target = { eventName: "event", day: "1日目" };
  const database = await openDatabase();
  const transactions = vi.spyOn(database, "transaction");
  expect(await db.readCachedShoppingCommandSnapshot(target)).toBeDefined();
  expect(transactions).not.toHaveBeenCalled();
  localStorage.setItem(`${RUNTIME_FALLBACK_NAMESPACE}:changed`, "new fallback");
  expect(await db.readCachedShoppingCommandSnapshot(target)).toBeUndefined();
  localStorage.removeItem(`${RUNTIME_FALLBACK_NAMESPACE}:changed`);
  transactions.mockRestore();
  resetDatabaseConnection();
  vi.stubGlobal("indexedDB", new IDBFactory());
  expect(await db.readCachedShoppingCommandSnapshot(target)).toBeUndefined();
});

it.each(["eligibility", "planner-exception"])(
  "freshly rechecks a cached %s result before deciding a shopping outcome",
  async (failure) => {
    const h = await setupShopping();
    if (failure === "eligibility") {
      h.cachedRead.mockImplementationOnce(async (target) => {
        const cached = (await db.readCachedShoppingCommandSnapshot(target))!;
        return { ...cached, eventGenerations: { event: 1 } };
      });
    }
    const fault =
      failure === "planner-exception"
        ? vi
            .spyOn(shoppingPlanner, "planShoppingMove")
            .mockImplementationOnce(() => {
              throw new Error("stale cached plan");
            })
        : undefined;
    const { port, methods } = shoppingStoragePort(h);
    await port.readApplicationSnapshot();
    const result = await port.commitShoppingMove!(
      shoppingCommand(),
      "cached:recheck",
      {},
    );
    fault?.mockRestore();
    expect(result.status).toBe("committed");
    expect(h.cachedRead).toHaveBeenCalledOnce();
    expect(h.shoppingRead).toHaveBeenCalledExactlyOnceWith(
      { eventName: "event", day: "1日目" },
      { freshComplete: true },
    );
    expect(h.commit).toHaveBeenCalledOnce();
    expect(methods).toEqual(["read", "shopping", "readFull"]);
    expect(h.read).toHaveBeenCalledOnce();
    if (result.status !== "committed") throw new Error("not committed");
    expect(result.read.snapshot).toEqual(
      (await db.readApplicationSnapshot()).snapshot,
    );
  },
);

function trackShoppingWriteTransactions(database: IDBDatabase) {
  const rows: Array<{ puts: number; outcome: string }> = [];
  const observed = new WeakMap<IDBTransaction, (typeof rows)[number]>();
  let enabled = false;
  const transaction = database.transaction;
  const txSpy = vi.spyOn(database, "transaction").mockImplementation(function (
    ...args: Parameters<typeof transaction>
  ) {
    const tx = transaction.apply(database, args);
    if (enabled && args[1] === "readwrite") {
      const row = { puts: 0, outcome: "pending" };
      rows.push(row);
      observed.set(tx, row);
      tx.addEventListener("complete", () => {
        row.outcome = "complete";
      });
      tx.addEventListener("abort", () => {
        row.outcome = "abort";
      });
    }
    return tx;
  });
  const put = IDBObjectStore.prototype.put;
  const putSpy = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof put>
    ) {
      const row = observed.get(this.transaction);
      if (row) row.puts++;
      return put.apply(this, args);
    });
  return {
    rows,
    begin: () => {
      enabled = true;
    },
    stop: () => {
      txSpy.mockRestore();
      putSpy.mockRestore();
    },
  };
}

async function changeShoppingStateAfterBaseline(change: string) {
  if (change === "control" || change === "checkpoint") {
    const database = await openDatabase();
    const physical = await physicalShoppingRecords();
    const checkpointKey = [...physical.syncQueue.keys()].find(
      (key) =>
        key.includes("checkpoint:v1") && key.includes("hallRouteSettings"),
    )!;
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("syncQueue", "readwrite");
      const store = transaction.objectStore("syncQueue");
      if (change === "control")
        store.put({ unexpected: true }, CONSISTENCY_MIGRATION_KEY);
      else
        store.put(
          {
            ...(physical.syncQueue.get(checkpointKey) as object),
            updatedAt: "2026-10-21T13:00:00.000Z",
          },
          checkpointKey,
        );
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    return;
  }
  const read = await db.readApplicationSnapshot();
  const next = read.snapshot;
  if (change === "content")
    Object.assign(next.eventLists.event[1] as object, {
      quantity: 13,
      remarks: "基準取得後メモ",
      url: "https://example.com/latest",
      customField: { latest: true },
    });
  else if (change === "other-day") {
    Object.assign(next.eventLists.event[2] as object, {
      remarks: "別日の最新メモ",
    });
    next.dayModes.event["2日目"] = "execute";
  } else if (change === "other-event")
    Object.assign(next.eventLists.past[0] as object, {
      remarks: "過去イベントの最新メモ",
    });
  else if (change === "membership") next.executeModeItems.event["1日目"] = [];
  await db.commitApplicationSnapshotAtomically(next, {
    expectedRoots: read.expectedRoots,
    changedStoresOnly: true,
    ...(change === "generation" ? { invalidatedEvents: ["event"] } : {}),
  });
}

it.each([
  "content",
  "other-day",
  "other-event",
  "membership",
  "generation",
  "control",
  "checkpoint",
])(
  "checks every shopping CAS before puts and freshly replans a stale %s cache",
  async (change) => {
    const h = await setupShopping();
    const tracked = trackShoppingWriteTransactions(await openDatabase());
    h.cachedRead.mockImplementationOnce(async (target) => {
      const old = (await db.readCachedShoppingCommandSnapshot(target))!;
      expect(old).toBeDefined();
      await changeShoppingStateAfterBaseline(change);
      tracked.begin();
      return old;
    });
    const { port, methods } = shoppingStoragePort(h);
    await port.readApplicationSnapshot();
    const result = await port.commitShoppingMove!(
      shoppingCommand(),
      `cached:${change}`,
      {},
    );
    expect(h.cachedRead).toHaveBeenCalledOnce();
    expect(h.shoppingRead).toHaveBeenCalledExactlyOnceWith(
      { eventName: "event", day: "1日目" },
      { freshComplete: true },
    );
    expect(tracked.rows[0]).toEqual({ puts: 0, outcome: "abort" });
    const blocked = ["membership", "generation", "control"].includes(change);
    if (blocked) {
      expect(result).toEqual({ status: "review-required" });
      expect(h.commit).toHaveBeenCalledOnce();
      expect(tracked.rows).toHaveLength(1);
      expect(methods).toEqual(["read", "shopping"]);
    } else {
      expect(result.status).toBe("committed");
      expect(h.commit).toHaveBeenCalledTimes(2);
      expect(tracked.rows).toHaveLength(2);
      expect(tracked.rows[1].outcome).toBe("complete");
      expect(tracked.rows[1].puts).toBeGreaterThan(0);
      expect(methods).toEqual(["read", "shopping", "readFull"]);
      expect(h.read).toHaveBeenCalledOnce();
      if (result.status !== "committed") throw new Error("not committed");
      const durable = (await db.readApplicationSnapshot()).snapshot;
      expect(result.read.snapshot).toEqual(durable);
      expect(
        durable.eventLists.event.map((entry) => (entry as { id: string }).id),
      ).toEqual(["2", "1", "other-day"]);
      if (change === "content")
        expect(result.read.snapshot.eventLists.event[0]).toMatchObject({
          quantity: 13,
          remarks: "基準取得後メモ",
          url: "https://example.com/latest",
          customField: { latest: true },
        });
      if (change === "other-day")
        expect(result.read.snapshot.eventLists.event[2]).toMatchObject({
          remarks: "別日の最新メモ",
        });
      if (change === "other-event")
        expect(result.read.snapshot.eventLists.past[0]).toMatchObject({
          remarks: "過去イベントの最新メモ",
        });
    }
    expect(port.getWriteStopReason!()).toBeUndefined();
    tracked.stop();
  },
);

it("does not hide a newer same-screen cached snapshot behind an order-only acknowledgement", async () => {
  const h = await setupShopping();
  const { port, methods } = shoppingStoragePort(h);
  await port.readApplicationSnapshot();
  await changeShoppingStateAfterBaseline("content");
  const result = await port.commitShoppingMove!(
    shoppingCommand(),
    "cached:latest-before-plan",
    {},
  );
  expect(result.status).toBe("committed");
  expect(h.commit).toHaveBeenCalledOnce();
  expect(h.shoppingRead).not.toHaveBeenCalled();
  expect(methods).toEqual(["read", "shopping", "readFull"]);
  if (result.status !== "committed") throw new Error("not committed");
  expect(result.read.snapshot.eventLists.event[0]).toMatchObject({
    quantity: 13,
    remarks: "基準取得後メモ",
    customField: { latest: true },
  });
  expect(result.read.snapshot).toEqual(
    (await db.readApplicationSnapshot()).snapshot,
  );
});

it("publishes the native receipt as the next warm baseline and captures caller order before awaits", async () => {
  const h = await setupShopping();
  const first = await h.server.shopping(shoppingCommand(), "cached:first", {});
  expect(first.status).toBe("committed");
  if (first.status !== "committed" || !first.read)
    throw new Error("missing order delta");
  const read = (await db.readCachedShoppingCommandSnapshot({
    eventName: "event",
    day: "1日目",
  }))!;
  const second = await h.server.shopping(
    nextShoppingOrder(read.snapshot),
    "cached:second",
    {},
  );
  expect(second.status).toBe("committed");
  if (second.status !== "committed" || !second.read)
    throw new Error("missing second order delta");
  expect(second.read.delta.shoppingOrder).toBeDefined();
  expect(h.shoppingRead).not.toHaveBeenCalled();
  const current = (await db.readCachedShoppingCommandSnapshot({
    eventName: "event",
    day: "1日目",
  }))!;
  const plan = planShoppingMove(
    current.snapshot,
    nextShoppingOrder(current.snapshot, true),
  );
  const caller = {
    ...plan.snapshot,
    executeModeItems: {
      ...plan.snapshot.executeModeItems,
      event: {
        ...plan.snapshot.executeModeItems.event,
        "1日目": [] as string[],
      },
    },
  };
  const pending = db.commitShoppingCommandSnapshot(
    caller,
    current.expectedRoots,
    { eventName: "event", day: "1日目" },
  );
  plan.snapshot.eventLists.event.reverse();
  caller.executeModeItems.event["1日目"] = ["2"];
  const receipt = await pending;
  expect(
    receipt.snapshot.eventLists.event.map(
      (entry) => (entry as { id: string }).id,
    ),
  ).toEqual(["2", "1", "other-day"]);
  expect(receipt.snapshot.executeModeItems.event["1日目"]).toEqual([]);
  expect(receipt.snapshot).toEqual(
    (await db.readApplicationSnapshot()).snapshot,
  );
});

async function preparedCaptureOrder(prototypeId = false) {
  await setupShopping();
  const initial = await db.readApplicationSnapshot();
  initial.snapshot.eventLists.event = Array.from(
    { length: 500 },
    (_, index) => ({
      ...item,
      id: prototypeId && index === 499 ? "__proto__" : String(index + 1),
      number: String(index + 1),
      customField: { nested: { keep: true }, optional: undefined },
    }),
  );
  initial.snapshot.executeModeItems.event = { "1日目": ["1"] };
  await db.commitApplicationSnapshotAtomically(initial.snapshot, {
    expectedRoots: initial.expectedRoots,
    changedStoresOnly: true,
  });
  await db.readApplicationSnapshot({
    shareVerified: true,
    prepareScopedCommands: false,
  });
  const target = { eventName: "event", day: "1日目" };
  const read = (await db.readCachedShoppingCommandSnapshot(target))!;
  const ids = read.snapshot.eventLists.event.map(
    (entry) => (entry as { id: string }).id,
  );
  const command = {
    ...shoppingCommand(),
    baselineItemIds: ids,
    itemIds: [ids[1], ids[0], ...ids.slice(2)],
    baselineVisits: shoppingMoveVisitBaseline(read.snapshot, "event", "1日目"),
  };
  return { read, target, plan: planShoppingMove(read.snapshot, command), ids };
}
function observeItemCaptureClones(incoming: unknown[]) {
  const clone = globalThis.structuredClone;
  const rows: Array<{ incoming: boolean; count: number }> = [];
  const spy = vi
    .spyOn(globalThis, "structuredClone")
    .mockImplementation((value, options) => {
      if (
        Array.isArray(value) &&
        value.length === 500 &&
        value.every(
          (entry) => entry && typeof entry === "object" && "id" in entry,
        )
      )
        rows.push({ incoming: value === incoming, count: value.length });
      return clone(value, options);
    });
  return { rows, stop: () => spy.mockRestore() };
}

it("captures a private frozen 500-item permutation without cloning its contents and retains the physical root clone", async () => {
  const h = await preparedCaptureOrder();
  const incoming = h.plan.snapshot.eventLists.event;
  const baselineById = new Map(
    h.read.snapshot.eventLists.event.map((entry) => [
      (entry as { id: string }).id,
      entry,
    ]),
  );
  for (const entry of incoming)
    expect(entry).toBe(baselineById.get((entry as { id: string }).id));
  const nested = (incoming[0] as { customField: { nested: { keep: boolean } } })
    .customField.nested;
  expect(Object.isFrozen(nested)).toBe(true);
  expect(Reflect.set(nested, "keep", false)).toBe(false);
  const clones = observeItemCaptureClones(incoming);
  const pending = db.commitShoppingCommandSnapshot(
    h.plan.snapshot,
    h.read.expectedRoots,
    h.target,
  );
  incoming.reverse();
  const receipt = await pending;
  clones.stop();
  expect(clones.rows).toEqual([{ incoming: false, count: 500 }]);
  expect(
    receipt.snapshot.eventLists.event.map(
      (entry) => (entry as { id: string }).id,
    ),
  ).toEqual([h.ids[1], h.ids[0], ...h.ids.slice(2)]);
  expect(receipt.snapshot.eventLists.event).not.toBe(incoming);
  expect(receipt.snapshot.eventLists.event[0]).toBe(baselineById.get("2"));
  expect(receipt.snapshot.eventLists.event[0]).toMatchObject({
    quantity: 1,
    customField: { nested: { keep: true } },
  });
  expect(receipt.snapshot).toEqual(
    (await db.readApplicationSnapshot()).snapshot,
  );
});

it("deep-captures equal caller item clones and isolates later optional/content mutations", async () => {
  const h = await preparedCaptureOrder();
  const incoming = structuredClone(h.plan.snapshot.eventLists.event);
  const caller = {
    ...h.plan.snapshot,
    eventLists: { ...h.plan.snapshot.eventLists, event: incoming },
  };
  const clones = observeItemCaptureClones(incoming);
  const pending = db.commitShoppingCommandSnapshot(
    caller,
    h.read.expectedRoots,
    h.target,
  );
  Object.assign(incoming[0] as object, {
    quantity: 42,
    remarks: "呼び出し後のメモ",
  });
  (
    incoming[0] as { customField: { nested: { keep: boolean } } }
  ).customField.nested.keep = false;
  incoming.reverse();
  const receipt = await pending;
  clones.stop();
  expect(clones.rows).toEqual([
    { incoming: true, count: 500 },
    { incoming: false, count: 500 },
  ]);
  expect(receipt.snapshot.eventLists.event[0]).toMatchObject({
    id: "2",
    quantity: 1,
    remarks: "",
    customField: { nested: { keep: true } },
  });
  expect(receipt.snapshot.eventLists.event[0]).not.toBe(
    h.read.snapshot.eventLists.event[1],
  );
  expect(receipt.snapshot).toEqual(
    (await db.readApplicationSnapshot()).snapshot,
  );
});

it("keeps general application saves on the original complete capture path", async () => {
  const h = await preparedCaptureOrder();
  const caller = h.plan.snapshot;
  const clone = globalThis.structuredClone;
  let completeCaptures = 0;
  const spy = vi
    .spyOn(globalThis, "structuredClone")
    .mockImplementation((value, options) => {
      if (
        value &&
        typeof value === "object" &&
        "eventLists" in value &&
        value.eventLists === caller.eventLists
      )
        completeCaptures++;
      return clone(value, options);
    });
  const pending = db.commitApplicationSnapshotAtomically(caller, {
    expectedRoots: h.read.expectedRoots,
    changedStoresOnly: true,
  });
  caller.eventLists.event.reverse();
  await pending;
  spy.mockRestore();
  expect(completeCaptures).toBe(1);
  const durable = (await db.readApplicationSnapshot()).snapshot;
  expect(
    durable.eventLists.event.map((entry) => (entry as { id: string }).id),
  ).toEqual([h.ids[1], h.ids[0], ...h.ids.slice(2)]);
});

it.each(["duplicate", "hole"])(
  "keeps %s item order arrays on the ordinary deep-capture failure path before writes",
  async (kind) => {
    const h = await preparedCaptureOrder();
    const incoming = h.plan.snapshot.eventLists.event;
    if (kind === "duplicate") incoming[5] = incoming[4];
    else delete incoming[5];
    const roots = new Map(expectedRevisionRoots);
    const clone = globalThis.structuredClone;
    let captured = 0;
    const spy = vi
      .spyOn(globalThis, "structuredClone")
      .mockImplementation((value, options) => {
        if (value === incoming) {
          captured++;
          throw new Error("ordinary item capture failed");
        }
        return clone(value, options);
      });
    const puts = vi.spyOn(IDBObjectStore.prototype, "put");
    // Exercise the private shopping flag at the atomic boundary without persisting invalid input.
    await expect(
      db.commitApplicationSnapshotAtomically(
        h.plan.snapshot,
        { expectedRoots: h.read.expectedRoots, changedStoresOnly: true },
        h.target,
        true,
      ),
    ).rejects.toThrow("ordinary item capture failed");
    expect(captured).toBe(1);
    expect(puts).not.toHaveBeenCalled();
    expect(expectedRevisionRoots).toEqual(roots);
    puts.mockRestore();
    spy.mockRestore();
    expect(
      (await db.readApplicationSnapshot()).snapshot.eventLists.event.map(
        (entry) => (entry as { id: string }).id,
      ),
    ).toEqual(h.ids);
  },
);

it("deep-captures prototype-like item IDs while preserving the valid saved order", async () => {
  const h = await preparedCaptureOrder(true);
  const incoming = h.plan.snapshot.eventLists.event;
  const clones = observeItemCaptureClones(incoming);
  const receipt = await db.commitShoppingCommandSnapshot(
    h.plan.snapshot,
    h.read.expectedRoots,
    h.target,
  );
  clones.stop();
  expect(clones.rows).toEqual([
    { incoming: true, count: 500 },
    { incoming: false, count: 500 },
  ]);
  expect(
    receipt.snapshot.eventLists.event.map(
      (entry) => (entry as { id: string }).id,
    ),
  ).toEqual([h.ids[1], h.ids[0], ...h.ids.slice(2)]);
  expect((receipt.snapshot.eventLists.event[499] as { id: string }).id).toBe(
    "__proto__",
  );
});

it("keeps current-version generic moves, cold export/restore and atomic abort usable with every shopping capability disabled", async () => {
  const { buildWorkerBackup } = await import("./backupWorkerServer");
  const { parseAppBackup } = await import("../../utils/appBackup");
  await setupShopping(1000);
  const prepared = await physicalShoppingRecords();
  expect(prepared.eventLists.get("data")).toMatchObject({
    kind: "event-shopping-planner-day-records",
    authenticatedRoots: true,
  });
  const cached = vi.spyOn(db, "readCachedShoppingCommandSnapshot");
  const shopping = vi.spyOn(db, "readShoppingCommandSnapshot");
  const dedicated = vi.spyOn(db, "commitShoppingCommandSnapshot");
  const initial = await db.readApplicationSnapshot();
  let current = initial.snapshot;
  const applied = vi.fn((snapshot: PersistenceSnapshot) => {
    current = snapshot;
  });
  const genericCommit = vi.fn(
    async (
      snapshot: PersistenceSnapshot,
      expectedRoots: object,
      _base: PersistenceSnapshot,
      invalidatedEvents?: readonly string[],
    ) => {
      await db.commitApplicationSnapshotAtomically(snapshot, {
        expectedRoots,
        changedStoresOnly: true,
        invalidatedEvents,
      });
    },
  );
  const makeCoordinator = () =>
    createApplicationMutationCoordinator({
      readCurrent: () => current,
      drain: async () => {},
      readDurable: () => db.readApplicationSnapshot(),
      commit: genericCommit,
      apply: applied,
      // No shopping/item/day command, scoped-read, or scoped-commit capability.
    });
  const coordinator = makeCoordinator();
  coordinator.initializeEventGenerations(initial);
  const moved = await coordinator.request({
    id: "rollback:generic-move",
    events: ["event"],
    shoppingMove: shoppingCommand(),
    plan: (snapshot) => planShoppingMove(snapshot, shoppingCommand()),
  });
  expect(moved.status).toBe("committed");
  expect(genericCommit).toHaveBeenCalledOnce();
  expect(applied).toHaveBeenCalledOnce();
  expect(
    current.eventLists.event.map((entry) => (entry as { id: string }).id),
  ).toEqual(["2", "1", "other-day"]);
  expect(current.executeModeItems.event).toEqual({
    "1日目": [],
    "2日目": ["other-day"],
  });
  expect(current.eventLists.event[0]).toMatchObject({
    quantity: 7,
    remarks: "後発メモ",
    customField: { keep: true },
  });
  expect(current.eventLists.past).toHaveLength(1000);
  expect(
    (await physicalShoppingRecords()).eventLists.get("data"),
  ).toMatchObject({
    kind: "event-shopping-planner-day-records",
    authenticatedRoots: true,
  });

  resetDatabaseConnection();
  const readOnlyPuts = vi.spyOn(IDBObjectStore.prototype, "put");
  const cold = await db.readApplicationSnapshot({
    prepareScopedCommands: false,
  });
  expect(cold.snapshot).toEqual(current);
  expect((await db.getAllData("eventLists")).data).toEqual(current.eventLists);
  const backup = await buildWorkerBackup(db.readApplicationSnapshot, {
    changes: [],
  });
  expect(readOnlyPuts).not.toHaveBeenCalled();
  readOnlyPuts.mockRestore();
  if (!("file" in backup)) throw new Error("missing logical backup");
  const parsed = parseAppBackup(await backup.file.blob.text());
  if (!parsed.ok) throw new Error("invalid logical backup");
  expect(parsed.data).toEqual(current);
  expect(parsed.data.eventLists).not.toHaveProperty("kind");

  const changed = structuredClone(cold.snapshot.eventLists);
  Object.assign(changed.event[0] as object, {
    quantity: 99,
    remarks: "復元前の変更",
  });
  await db.saveEventLists(changed);
  const beforeRestore = await db.readApplicationSnapshot();
  expect(beforeRestore.snapshot.eventLists.event[0]).toMatchObject({
    quantity: 99,
  });
  await db.restoreAppDataAtomically(parsed.data, {
    expectedRoots: beforeRestore.expectedRoots,
    invalidatedEvents: ["event", "past"],
  });
  resetDatabaseConnection();
  const restored = await db.readApplicationSnapshot({
    prepareScopedCommands: false,
  });
  expect(restored.snapshot).toEqual(parsed.data);
  expect(restored.eventGenerations).toMatchObject({ event: 1, past: 1 });
  expect(
    (await physicalShoppingRecords()).eventLists.get("data"),
  ).toMatchObject({
    kind: "event-shopping-planner-day-records",
    authenticatedRoots: true,
  });
  current = restored.snapshot;
  applied.mockClear();
  genericCommit.mockClear();
  const rollback = makeCoordinator();
  rollback.initializeEventGenerations(restored);
  const beforeAbort = await physicalShoppingRecords();
  const command = nextShoppingOrder(restored.snapshot);
  const put = IDBObjectStore.prototype.put;
  let faultReached = false;
  const fault = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof put>
    ) {
      if (
        this.name === "syncQueue" &&
        String(args[1]).includes("meta:v1") &&
        String(args[1]).includes("eventLists")
      ) {
        faultReached = true;
        throw new DOMException("rollback quota fault", "QuotaExceededError");
      }
      return put.apply(this, args);
    });
  await expect(
    rollback.request({
      id: "rollback:abort",
      events: ["event"],
      shoppingMove: command,
      plan: (snapshot) => planShoppingMove(snapshot, command),
    }),
  ).rejects.toThrow("rollback quota fault");
  fault.mockRestore();
  expect(faultReached).toBe(true);
  expect(genericCommit).toHaveBeenCalledOnce();
  expect(applied).not.toHaveBeenCalled();
  expect(current).toBe(restored.snapshot);
  expect(await physicalShoppingRecords()).toEqual(beforeAbort);
  resetDatabaseConnection();
  expect(
    (await db.readApplicationSnapshot({ prepareScopedCommands: false }))
      .snapshot,
  ).toEqual(parsed.data);
  expect(cached).not.toHaveBeenCalled();
  expect(shopping).not.toHaveBeenCalled();
  expect(dedicated).not.toHaveBeenCalled();
});

it("rejects the real worker save when IndexedDB and the browser fallback both fail", async () => {
  await db.readApplicationSnapshot();
  await db.saveDayModes({ event: { "1日目": "execute" } });
  const browserStorage = localStorage;
  const bridgeWorkers: BridgeWorker[] = [];
  const context: {
    onmessage?: (event: MessageEvent) => void;
    postMessage(data: unknown): void;
  } = {
    postMessage(data) {
      // The actual worker uses its own in-memory storage shim. Restore the browser
      // storage at the message boundary, where the adapter must make it durable.
      vi.stubGlobal("localStorage", browserStorage);
      bridgeWorkers[0].onmessage?.({ data } as MessageEvent);
    },
  };
  class BridgeWorker {
    onmessage?: (event: MessageEvent) => void;
    postMessage(data: unknown) {
      context.onmessage!({ data } as MessageEvent);
    }
    constructor() {
      bridgeWorkers.push(this);
    }
  }
  vi.stubGlobal("self", context);
  await import("./persistence.worker");
  vi.stubGlobal("Worker", BridgeWorker);
  const put = IDBObjectStore.prototype.put;
  const idbFault = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === "dayModes")
        throw new DOMException("IndexedDB quota fault", "QuotaExceededError");
      return put.call(this, value, key);
    });
  const fallbackFault = vi
    .spyOn(browserStorage, "setItem")
    .mockImplementation(() => {
      throw new DOMException(
        "browser storage quota fault",
        "QuotaExceededError",
      );
    });
  const port = createWorkerPersistenceCommandAdapter();
  await expect(
    port.saveDayModes({ event: { "1日目": "edit" } }),
  ).rejects.toMatchObject({ name: "PersistenceOutcomeUnknownError" });
  expect(idbFault).toHaveBeenCalled();
  expect(fallbackFault).toHaveBeenCalledOnce();
  expect(port.getWriteStopReason!()).toMatchObject({
    name: "PersistenceOutcomeUnknownError",
  });
  idbFault.mockRestore();
  fallbackFault.mockRestore();
  expect(localStorage).toBe(browserStorage);
  expect(localStorage.length).toBe(0);
  resetDatabaseConnection();
  expect(await db.loadDayModes()).toMatchObject({
    status: "ok",
    data: { event: { "1日目": "execute" } },
  });
});

it("restores stores the client did not transfer from the observed snapshot", async () => {
  const { server, commit } = await setup();
  const read = await server.read();
  const observed = (await db.readApplicationSnapshot()).snapshot;
  const unchangedStores = (
    Object.keys(observed) as Array<keyof PersistenceSnapshot>
  ).filter((store) => store !== "dayModes");
  commit.mockClear();
  await server.commit(
    {
      dayModes: { event: { "1日目": "edit" } },
    } as unknown as PersistenceSnapshot,
    {
      observationId: read.observationId,
      changedStoresOnly: true,
      unchangedStores,
    },
  );
  // The save still receives and validates one complete snapshot.
  const [saved, options] = commit.mock.calls[0];
  expect(Object.keys(saved).sort()).toEqual(Object.keys(observed).sort());
  expect(saved.eventLists).toEqual(observed.eventLists);
  expect(saved.dayModes).toEqual({ event: { "1日目": "edit" } });
  expect(options).not.toHaveProperty("unchangedStores");
  const durable = (await db.readApplicationSnapshot()).snapshot;
  expect(durable.dayModes).toEqual({ event: { "1日目": "edit" } });
  expect(durable.eventLists).toEqual(observed.eventLists);
  expect(durable.executeModeItems).toEqual(observed.executeModeItems);
});

it("rejects an incomplete or stale save that omits unchanged stores", async () => {
  const { server, commit } = await setup();
  const read = await server.read();
  const before = (await db.readApplicationSnapshot()).snapshot;
  const unchangedStores = (
    Object.keys(before) as Array<keyof PersistenceSnapshot>
  ).filter((store) => store !== "dayModes");
  const submitted = {
    dayModes: { event: { "1日目": "edit" } },
  } as unknown as PersistenceSnapshot;
  commit.mockClear();
  // Unknown observation: there is nothing to restore the stores from.
  await expect(
    server.commit(submitted, {
      observationId: read.observationId + 100,
      changedStoresOnly: true,
      unchangedStores,
    }),
  ).rejects.toMatchObject({ name: "PersistenceConflict" });
  // A store may not be both transferred and declared unchanged.
  await expect(
    server.commit(submitted, {
      observationId: read.observationId,
      changedStoresOnly: true,
      unchangedStores: [...unchangedStores, "dayModes"],
    }),
  ).rejects.toThrow("保存の計算基準が不正です。");
  // A store that is neither transferred nor declared fails validation.
  await expect(
    server.commit(submitted, {
      observationId: read.observationId,
      changedStoresOnly: true,
      unchangedStores: unchangedStores.filter((store) => store !== "mapData"),
    }),
  ).rejects.toThrow();
  expect(commit).not.toHaveBeenCalled();
  // Another writer advanced a store after the observation: the restored
  // values are stale, and the save's own revision check rejects them.
  await db.saveExecuteModeItems({ event: { "1日目": ["1"] } });
  await expect(
    server.commit(submitted, {
      observationId: read.observationId,
      changedStoresOnly: true,
      unchangedStores,
    }),
  ).rejects.toMatchObject({
    name: expect.stringMatching(/^PersistenceConflict/),
  });
  const durable = (await db.readApplicationSnapshot()).snapshot;
  expect(durable.dayModes).toEqual(before.dayModes);
  expect(durable.executeModeItems).toEqual({ event: { "1日目": ["1"] } });
});

it("validates a transferred map in full and keeps an untransferred map usable", async () => {
  const data = seed();
  data.mapData.event = {
    "1日目マップ": {
      sheetName: "ユーザー登録",
      maxRow: 1,
      maxCol: 1,
      cells: [],
      mergedCells: [],
      blocks: [],
    },
  };
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const commit = vi.fn(db.commitApplicationSnapshotAtomically);
  const server = createPersistenceWorkerServer({
    readApplicationSnapshot: db.readApplicationSnapshot,
    commitApplicationSnapshotAtomically: commit,
  });
  const read = await server.read();
  const observed = (await db.readApplicationSnapshot()).snapshot;
  const stores = Object.keys(observed) as Array<keyof PersistenceSnapshot>;
  // A map the client changed is still validated: an invalid one is refused.
  await expect(
    server.commit(
      {
        mapData: { event: { "1日目マップ": { maxRow: 1, maxCol: 1 } } },
      } as unknown as PersistenceSnapshot,
      {
        observationId: read.observationId,
        changedStoresOnly: true,
        unchangedStores: stores.filter((store) => store !== "mapData"),
      },
    ),
  ).rejects.toThrow("data.mapData.event.1日目マップ");
  expect(commit).not.toHaveBeenCalled();
  // The untransferred map is restored from the read and saved unchanged.
  await server.commit(
    {
      dayModes: { event: { "1日目": "edit" } },
    } as unknown as PersistenceSnapshot,
    {
      observationId: read.observationId,
      changedStoresOnly: true,
      unchangedStores: stores.filter((store) => store !== "dayModes"),
    },
  );
  expect(commit.mock.calls[0][0].mapData).toEqual(observed.mapData);
  const durable = (await db.readApplicationSnapshot()).snapshot;
  expect(durable.dayModes).toEqual({ event: { "1日目": "edit" } });
  expect(durable.mapData).toEqual(observed.mapData);
});

// 2026-12-08: the worker's save check walks the data once instead of twice.
it.each(["structure", "reference", "both"])(
  "refuses a save with the same ordered %s errors as the two separate checks",
  async (kind) => {
    const { server, commit } = await setup();
    const read = await server.read();
    commit.mockClear();
    const broken = seed();
    // The reference error is in an earlier store than the structure error.
    if (kind !== "structure")
      broken.executeModeItems = { event: { "1日目": ["missing"] } };
    if (kind !== "reference")
      (broken.dayModes.event as Record<string, string>)["1日目"] = "unknown";
    const structure = validateSnapshotStructure(broken, true);
    const references = validateSnapshotReferences(broken);
    expect(structure.length > 0).toBe(kind !== "reference");
    expect(references.length > 0).toBe(kind !== "structure");
    const failure = await server
      .commit(broken, { observationId: read.observationId })
      .then(
        () => undefined,
        (error: unknown) => error as Error,
      );
    expect(failure?.message).toBe([...structure, ...references].join("\n"));
    expect(commit).not.toHaveBeenCalled();
    // Valid data still passes the same check.
    await server.commit(seed(), { observationId: read.observationId });
    expect(commit).toHaveBeenCalledOnce();
  },
);

// 2026-12-08: an item save planned on the worker's verified snapshot does not
// walk the cells of the maps of that snapshot again.
const dayMap = () => ({
  sheetName: "ユーザー登録",
  maxRow: 1,
  maxCol: 1,
  cells: [],
  mergedCells: [],
  blocks: [],
});
it("checks a map of the worker's verified read by its bounds on an item save, and a map of a complete read in full", async () => {
  const data = seed();
  // Stored maps are verified when they are read. This one would not pass the
  // cell-by-cell check, so the test can tell whether that check ran.
  data.mapData.event = {
    "1日目マップ": { ...dayMap(), cells: "not walked again" },
  } as unknown as PersistenceSnapshot["mapData"][string];
  expect(validateSnapshotStructure(data, true).join("\n")).toContain(
    "data.mapData.event.1日目マップ",
  );
  const reads: unknown[] = [];
  const commit = vi.fn(async (snapshot: PersistenceSnapshot) => {
    void snapshot;
  });
  const server = createPersistenceWorkerServer({
    readApplicationSnapshot: async (options) => {
      reads.push(options);
      return {
        // As the storage layer does: the verified read shares its snapshot,
        // a complete read returns a copy.
        snapshot: options?.shareVerified ? data : structuredClone(data),
        expectedRoots: {},
        consistencyMissing: false,
        eventGenerations: {},
      };
    },
    commitApplicationSnapshotAtomically: commit,
  });
  expect((await server.items([edit("quantity", 2)], ["1"], {})).status).toBe(
    "committed",
  );
  expect(reads).toEqual(verifiedRead);
  // The saved map is the very object the worker read.
  expect(commit.mock.calls[0][0].mapData.event["1日目マップ"]).toBe(
    data.mapData.event["1日目マップ"],
  );
  expect(commit.mock.calls[0][0].eventLists.event[0]).toMatchObject({
    quantity: 2,
  });
  // After a conflict the complete read is checked as before: every cell.
  reads.length = 0;
  commit.mockClear();
  commit.mockRejectedValueOnce(
    Object.assign(new Error("conflict"), { name: "PersistenceConflict" }),
  );
  await expect(server.items([edit("quantity", 3)], ["2"], {})).rejects.toThrow(
    "data.mapData.event.1日目マップ",
  );
  expect(reads).toEqual([...verifiedRead, undefined]);
  expect(commit).toHaveBeenCalledTimes(1);
});

it("still refuses an item save whose planned data is invalid outside the verified maps", async () => {
  const data = seed();
  data.mapData.event = {
    "1日目マップ": dayMap(),
  } as unknown as PersistenceSnapshot["mapData"][string];
  // A reference that does not exist: found with the maps marked as verified.
  data.executeModeItems = { event: { "1日目": ["missing"] } };
  const expected = [
    ...validateSnapshotStructure(data, true),
    ...validateSnapshotReferences(data),
  ];
  expect(expected.length).toBeGreaterThan(0);
  const commit = vi.fn(async () => undefined);
  const server = createPersistenceWorkerServer({
    readApplicationSnapshot: async (options) => ({
      snapshot: options?.shareVerified ? data : structuredClone(data),
      expectedRoots: {},
      consistencyMissing: false,
      eventGenerations: {},
    }),
    commitApplicationSnapshotAtomically: commit,
  });
  const failure = await server.items([edit("quantity", 2)], ["1"], {}).then(
    () => undefined,
    (error: unknown) => error as Error,
  );
  // The verified snapshot proposes; the complete read and check decide.
  expect(failure?.message).toBe(expected.join("\n"));
  expect(commit).not.toHaveBeenCalled();
});

it("hands the stored map objects of the worker's read to an item save unchanged", async () => {
  const data = seed();
  data.mapData.event = {
    "1日目マップ": dayMap(),
  } as unknown as PersistenceSnapshot["mapData"][string];
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(data, {
    expectedRoots: initial.expectedRoots,
  });
  const commit = vi.fn(db.commitApplicationSnapshotAtomically);
  const server = createPersistenceWorkerServer({
    readApplicationSnapshot: db.readApplicationSnapshot,
    commitApplicationSnapshotAtomically: commit,
  });
  await server.read();
  const verified = await db.readApplicationSnapshot(verifiedRead[0]);
  expect((await server.items([edit("quantity", 2)], ["1"], {})).status).toBe(
    "committed",
  );
  expect(commit.mock.calls[0][0].mapData).toBe(verified.snapshot.mapData);
  expect(commit.mock.calls[0][0].mapData.event["1日目マップ"]).toBe(
    verified.snapshot.mapData.event["1日目マップ"],
  );
  const durable = (await db.readApplicationSnapshot()).snapshot;
  expect(durable.mapData).toEqual(data.mapData);
  expect(durable.eventLists.event[0]).toMatchObject({ quantity: 2 });
});

// 2026-12-08: an item save planned on the worker's verified snapshot is
// written through commitItemCommandSnapshot. Its transaction compares the
// unchanged map store by revision head and checkpoint instead of reading
// every stored map entry; every other store is compared as before.
describe("item saves through the item-command commit", () => {
  const second = { ...item, id: "2", eventDate: "2日目" };
  const foreign = { ...item, id: "9" };
  /** Two events with maps; items on two days. */
  const stored = (): PersistenceSnapshot => ({
    ...seed(),
    eventLists: { event: [item, second], other: [foreign] },
    eventConsistency: {
      event: createEventConsistency(),
      other: createEventConsistency(),
    },
    mapData: {
      event: { "1日目マップ": dayMap(), "2日目マップ": dayMap() },
      other: { "1日目マップ": dayMap() },
    } as unknown as PersistenceSnapshot["mapData"],
  });
  const store = async (data: PersistenceSnapshot) => {
    const initial = await db.readApplicationSnapshot();
    await db.commitApplicationSnapshotAtomically(data, {
      expectedRoots: initial.expectedRoots,
    });
  };
  /** The object stores read (get or cursor) while `run` runs. */
  const storesRead = async (run: () => Promise<unknown>) => {
    const get = vi.spyOn(IDBObjectStore.prototype, "get");
    const cursor = vi.spyOn(IDBObjectStore.prototype, "openCursor");
    try {
      await run();
      return [
        ...new Set(
          [...get.mock.instances, ...cursor.mock.instances].map(
            (accessed) => (accessed as IDBObjectStore).name,
          ),
        ),
      ].sort();
    } finally {
      get.mockRestore();
      cursor.mockRestore();
    }
  };
  const conflict = () =>
    Object.assign(new Error("conflict"), { name: "PersistenceConflict" });
  const putRaw = async (name: string, key: string, value: unknown) => {
    const database = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(name, "readwrite");
      tx.objectStore(name).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  };
  const failureOf = (run: Promise<unknown>) =>
    run.then(
      () => undefined,
      (error: unknown) => error as Error,
    );

  it("saves one batch across two events and two days as the complete save did, without reading the stored maps", async () => {
    const edits: ItemContentEdit[] = [
      edit("quantity", 2),
      {
        eventName: "event",
        itemId: "2",
        baseline: second,
        fields: { remarks: { present: true, value: "2日目のメモ" } },
      },
      {
        eventName: "other",
        itemId: "9",
        baseline: foreign,
        fields: { purchaseStatus: { present: true, value: "Purchased" } },
      },
    ];
    // Reference: the procedure before 2026-12-08, on a complete read and
    // through the complete save.
    await store(stored());
    const complete = await db.readApplicationSnapshot();
    registerItemGuardGenerations(
      complete.snapshot,
      complete.eventGenerations ?? {},
    );
    const referencePut = vi.spyOn(IDBObjectStore.prototype, "put");
    let referenceRead: string[];
    try {
      referenceRead = await storesRead(() =>
        db.commitApplicationSnapshotAtomically(
          planItemContentMutation(complete.snapshot, edits).snapshot,
          { expectedRoots: complete.expectedRoots, changedStoresOnly: true },
        ),
      );
    } finally {
      referencePut.mockRestore();
    }
    const referenceStores = referencePut.mock.instances.map(
      (written) => (written as IDBObjectStore).name,
    );
    expect(referenceRead).toContain(db.STORES.MAP_DATA);
    const reference = await db.readApplicationSnapshot();

    resetDatabaseConnection();
    vi.stubGlobal("indexedDB", new IDBFactory());
    await store(stored());
    const itemCommit = vi.spyOn(db, "commitItemCommandSnapshot");
    const completeCommit = vi.spyOn(db, "commitApplicationSnapshotAtomically");
    const server = createPersistenceWorkerServer(db);
    await server.read();
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    let read: string[];
    try {
      read = await storesRead(async () => {
        expect((await server.items(edits, ["1", "2", "3"], {})).status).toBe(
          "committed",
        );
      });
    } finally {
      put.mockRestore();
    }
    expect(itemCommit).toHaveBeenCalledOnce();
    expect(completeCommit).not.toHaveBeenCalled();
    // The maps are not read; every other store is, as in the complete save.
    expect(read).toEqual(
      referenceRead.filter((name) => name !== db.STORES.MAP_DATA),
    );
    expect(
      put.mock.instances.map((written) => (written as IDBObjectStore).name),
    ).toEqual(referenceStores);
    const saved = await db.readApplicationSnapshot();
    expect(saved.snapshot).toEqual(reference.snapshot);
    expect(saved.eventGenerations).toEqual(reference.eventGenerations);
    expect(saved.consistencyMissing).toBe(reference.consistencyMissing);
    expect(saved.snapshot.eventLists.event[0]).toMatchObject({ quantity: 2 });
    expect(saved.snapshot.eventLists.event[1]).toMatchObject({
      remarks: "2日目のメモ",
    });
    expect(saved.snapshot.eventLists.other[0]).toMatchObject({
      purchaseStatus: "Purchased",
    });
  });

  it("retains all-store tamper checks for every store but the maps", async () => {
    await store(stored());
    const itemCommit = vi.spyOn(db, "commitItemCommandSnapshot");
    const completeCommit = vi.spyOn(db, "commitApplicationSnapshotAtomically");
    const server = createPersistenceWorkerServer(db);
    await server.read();
    await putRaw("eventMetadata", "data", { event: { unexpected: true } });
    const before = await storedRecords();
    const failure = await failureOf(
      server.items([edit("price", 900)], ["1"], {}),
    );
    expect(failure).toBeInstanceOf(Error);
    // One write attempt, stopped inside its transaction; nothing is written
    // and the complete read reports the damage, as before.
    expect(itemCommit).toHaveBeenCalledOnce();
    expect(completeCommit).not.toHaveBeenCalled();
    expect(await storedRecords()).toEqual(before);
    const complete = await failureOf(db.readApplicationSnapshot());
    expect(complete).toBeInstanceOf(Error);
    expect([failure?.name, failure?.message]).toEqual([
      complete?.name,
      complete?.message,
    ]);
  });

  it("does not notice changed map entries under an unchanged head on an item save; a complete read does", async () => {
    await store(stored());
    // The procedure without the item-command commit, for comparison.
    const legacy = createPersistenceWorkerServer({
      readApplicationSnapshot: db.readApplicationSnapshot,
      commitApplicationSnapshotAtomically:
        db.commitApplicationSnapshotAtomically,
    });
    await legacy.read();
    const entries = (await db.getAllData(db.STORES.MAP_DATA)) as Record<
      string,
      { sheetName: string }
    >;
    const key = Object.keys(entries)[0];
    const tampered = { ...entries[key], sheetName: "他の書き込み" };
    await putRaw(db.STORES.MAP_DATA, key, tampered);
    const damage = await failureOf(db.readApplicationSnapshot());
    expect(damage).toBeInstanceOf(Error);
    const before = await storedRecords();
    const refused = await failureOf(
      legacy.items([edit("quantity", 2)], ["1"], {}),
    );
    expect([refused?.name, refused?.message]).toEqual([
      damage?.name,
      damage?.message,
    ]);
    expect(await storedRecords()).toEqual(before);
    // 2026-12-08, decided by the user: the item save no longer reads the
    // maps, so it saves the items and leaves the map store as it found it.
    const server = createPersistenceWorkerServer(db);
    await server.read();
    expect((await server.items([edit("quantity", 2)], ["1"], {})).status).toBe(
      "committed",
    );
    expect((await db.getAllData(db.STORES.MAP_DATA))[key]).toEqual(tampered);
    // The next complete read (start-up) still finds the damage.
    const later = await failureOf(db.readApplicationSnapshot());
    expect([later?.name, later?.message]).toEqual([
      damage?.name,
      damage?.message,
    ]);
    await putRaw(db.STORES.MAP_DATA, key, entries[key]);
    const repaired = (await db.readApplicationSnapshot()).snapshot;
    expect(repaired.eventLists.event[0]).toMatchObject({ quantity: 2 });
    expect(repaired.mapData).toEqual(stored().mapData);
  });

  it("retries a conflict on a complete read through the complete save, three attempts at most", async () => {
    await store(stored());
    const read = vi.fn(db.readApplicationSnapshot);
    const itemCommit = vi.fn(db.commitItemCommandSnapshot);
    const completeCommit = vi.fn(db.commitApplicationSnapshotAtomically);
    const server = createPersistenceWorkerServer({
      ...db,
      readApplicationSnapshot: read,
      commitItemCommandSnapshot: itemCommit,
      commitApplicationSnapshotAtomically: completeCommit,
    });
    await server.read();
    read.mockClear();
    itemCommit.mockRejectedValueOnce(conflict());
    let retryRead: string[] = [];
    completeCommit.mockImplementationOnce(async (...args) => {
      retryRead = await storesRead(() =>
        db.commitApplicationSnapshotAtomically(...args),
      );
    });
    expect((await server.items([edit("quantity", 5)], ["1"], {})).status).toBe(
      "committed",
    );
    expect(read.mock.calls).toEqual([verifiedRead, completeRead]);
    expect(itemCommit).toHaveBeenCalledTimes(1);
    expect(completeCommit).toHaveBeenCalledTimes(1);
    expect(completeCommit.mock.calls[0][1]).toEqual({
      expectedRoots: expect.anything(),
      changedStoresOnly: true,
    });
    // The retry's transaction reads the stored maps again, as before.
    expect(retryRead).toContain(db.STORES.MAP_DATA);
    expect(
      (await db.readApplicationSnapshot()).snapshot.eventLists.event[0],
    ).toMatchObject({ quantity: 5 });
    // Three conflicts in a row end with the same message as before.
    read.mockClear();
    itemCommit.mockClear();
    completeCommit.mockClear();
    itemCommit.mockRejectedValueOnce(conflict());
    completeCommit
      .mockRejectedValueOnce(conflict())
      .mockRejectedValueOnce(conflict());
    const exhausted = await failureOf(
      server.items([edit("quantity", 6, { ...item, quantity: 5 })], ["2"], {}),
    );
    expect([exhausted?.name, exhausted?.message]).toEqual([
      "MutationConflict",
      "保存の競合が続いています。最新の内容を確認して再試行してください。",
    ]);
    expect(read.mock.calls).toEqual([verifiedRead, completeRead, completeRead]);
    expect(itemCommit).toHaveBeenCalledTimes(1);
    expect(completeCommit).toHaveBeenCalledTimes(2);
  });

  it("decides a rejection on a complete read and writes nothing", async () => {
    await store(stored());
    const read = vi.fn(db.readApplicationSnapshot);
    const itemCommit = vi.fn(db.commitItemCommandSnapshot);
    const completeCommit = vi.fn(db.commitApplicationSnapshotAtomically);
    const server = createPersistenceWorkerServer({
      ...db,
      readApplicationSnapshot: read,
      commitItemCommandSnapshot: itemCommit,
      commitApplicationSnapshotAtomically: completeCommit,
    });
    await server.read();
    read.mockClear();
    const before = await storedRecords();
    expect(
      await server.items(
        [{ ...edit("price", 900), itemId: "missing" }],
        ["1"],
        {},
      ),
    ).toEqual({ status: "review-required" });
    expect(
      await server.items([edit("price", 900)], ["2"], { event: 1 }),
    ).toEqual({ status: "review-required" });
    expect(read.mock.calls).toEqual([
      verifiedRead,
      completeRead,
      verifiedRead,
      completeRead,
    ]);
    expect(itemCommit).not.toHaveBeenCalled();
    expect(completeCommit).not.toHaveBeenCalled();
    expect(await storedRecords()).toEqual(before);
  });
});

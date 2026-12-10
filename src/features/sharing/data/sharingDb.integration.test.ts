// @vitest-environment jsdom
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DB_NAME, DB_VERSION, STORES } from "../../../persistence/db/constants";
import {
  openDatabase,
  resetDatabaseConnection,
} from "../../../persistence/db/openDatabase";
import { isSharingError } from "../domain/errors";
import {
  SHARING_DB_NAME,
  SHARING_DB_VERSION,
  SHARING_ROOM_INDEX,
  SHARING_STORES,
  SHARING_STORE_SHAPES,
  openSharingDatabase,
  runSharingTransaction,
  sharingRequest,
} from "./sharingDb";
import { createSharingRepository } from "./sharingRepository";

let factory: IDBFactory;

beforeEach(() => {
  resetDatabaseConnection();
  factory = new IDBFactory();
  vi.stubGlobal("indexedDB", factory);
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  resetDatabaseConnection();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const request = <T>(source: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    source.onsuccess = () => resolve(source.result);
    source.onerror = () => reject(source.error);
  });

/** Everything observable about one database: version, stores and content. */
async function describeDatabase(name: string) {
  const db = await request(factory.open(name));
  try {
    const names = [...db.objectStoreNames].sort();
    const stores: Record<string, unknown> = {};
    if (names.length) {
      const transaction = db.transaction(names, "readonly");
      for (const storeName of names) {
        const store = transaction.objectStore(storeName);
        stores[storeName] = {
          keyPath: store.keyPath,
          autoIncrement: store.autoIncrement,
          indexes: [...store.indexNames].sort(),
          keys: await request(store.getAllKeys()),
          values: await request(store.getAll()),
        };
      }
    }
    return { version: db.version, stores };
  } finally {
    db.close();
  }
}

/** Creates the application database as the app does, with one record. */
async function seedApplicationDatabase() {
  const db = await openDatabase();
  const transaction = db.transaction([STORES.EVENT_LISTS], "readwrite");
  transaction
    .objectStore(STORES.EVENT_LISTS)
    .put({ 即売会: [{ id: "item-1", remarks: "ユーザー登録" }] }, "seed");
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  resetDatabaseConnection();
  return describeDatabase(DB_NAME);
}

const expectUnavailable = async (opening: Promise<unknown>) => {
  const error: unknown = await opening.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(isSharingError(error, "sharing-database-unavailable")).toBe(true);
};

/** Opens a database of the sharing name in a shape this code does not make. */
async function createForeignSharingDatabase(
  version: number,
  storeNames: readonly string[],
) {
  const open = factory.open(SHARING_DB_NAME, version);
  open.onupgradeneeded = () => {
    for (const name of storeNames)
      open.result.createObjectStore(name, { keyPath: "roomId" });
    open.transaction
      ?.objectStore(storeNames[0] as string)
      .put({ roomId: "kept", note: "エラーが発生しました" });
  };
  (await request(open)).close();
  return describeDatabase(SHARING_DB_NAME);
}

describe("the sharing database", () => {
  it("is a database of its own with the six stores", async () => {
    const db = await openSharingDatabase();
    expect(db.name).toBe(SHARING_DB_NAME);
    expect(db.name).not.toBe(DB_NAME);
    expect(db.version).toBe(SHARING_DB_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual(
      Object.values(SHARING_STORES).sort(),
    );
    const transaction = db.transaction([...db.objectStoreNames], "readonly");
    for (const [name, shape] of Object.entries(SHARING_STORE_SHAPES)) {
      const store = transaction.objectStore(name);
      expect(store.keyPath).toEqual(shape.keyPath);
      expect(store.indexNames.contains(SHARING_ROOM_INDEX)).toBe(
        shape.roomIndex,
      );
    }
    db.close();
  });

  // 完了条件：共有専用databaseを追加する前後で、既存databaseのstoreとversionが変わらない。
  it("leaves the application database exactly as it was", async () => {
    const before = await seedApplicationDatabase();
    expect(before.version).toBe(DB_VERSION);
    expect(Object.keys(before.stores).sort()).toEqual(
      Object.values(STORES).sort(),
    );

    const db = await openSharingDatabase();
    const repository = createSharingRepository(db, () => 10);
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.putReplicas([
      {
        schemaVersion: 1,
        roomId: "room",
        itemId: "item-1",
        rowVersion: 1,
        item: null,
      },
    ]);
    await repository.applyEventIdentityChange({
      kind: "rename",
      previousName: "即売会",
      nextName: "冬の即売会",
    });
    await repository.removeRoom("room");
    db.close();

    expect(await describeDatabase(DB_NAME)).toEqual(before);
    const names = (await factory.databases()).map((entry) => entry.name);
    expect(names.sort()).toEqual([DB_NAME, SHARING_DB_NAME].sort());
  });

  it("opens the same stores again without an upgrade", async () => {
    (await openSharingDatabase()).close();
    const upgrade = vi.spyOn(IDBFactory.prototype, "open");
    const db = await openSharingDatabase();
    expect(db.version).toBe(SHARING_DB_VERSION);
    expect(upgrade).toHaveBeenCalledWith(SHARING_DB_NAME, SHARING_DB_VERSION);
    db.close();
  });
});

describe("a sharing database that cannot be used", () => {
  // 完了条件：共有databaseが開けないとき、共有だけを無効にする。既存のstoreを初期化しない。
  // 別の保存先（Web Storage）へも逃がさない。
  it("fails without touching the application database or any other storage", async () => {
    const before = await seedApplicationDatabase();
    const realOpen = factory.open.bind(factory);
    vi.spyOn(factory, "open").mockImplementation((name, version) => {
      if (name === SHARING_DB_NAME)
        throw new DOMException("denied", "SecurityError");
      return realOpen(name, version);
    });
    const deleteDatabase = vi.spyOn(factory, "deleteDatabase");
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    await expectUnavailable(openSharingDatabase());

    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    vi.mocked(factory.open).mockRestore();
    expect(await describeDatabase(DB_NAME)).toEqual(before);
    expect((await factory.databases()).map((entry) => entry.name)).toEqual([
      DB_NAME,
    ]);
  });

  it("is unavailable where the browser has no IndexedDB", async () => {
    await expectUnavailable(openSharingDatabase({ factory: null }));
    vi.stubGlobal("indexedDB", undefined);
    await expectUnavailable(openSharingDatabase());
  });

  it("does not downgrade or delete a database written by a newer version", async () => {
    const before = await createForeignSharingDatabase(
      SHARING_DB_VERSION + 1,
      Object.values(SHARING_STORES),
    );
    const deleteDatabase = vi.spyOn(factory, "deleteDatabase");

    await expectUnavailable(openSharingDatabase());

    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(await describeDatabase(SHARING_DB_NAME)).toEqual(before);
  });

  it("does not repair a database in an unknown shape", async () => {
    const before = await createForeignSharingDatabase(SHARING_DB_VERSION, [
      SHARING_STORES.roomLinks,
    ]);
    const deleteDatabase = vi.spyOn(factory, "deleteDatabase");

    await expectUnavailable(openSharingDatabase());

    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(await describeDatabase(SHARING_DB_NAME)).toEqual(before);
  });

  it("gives up when the open request never settles", async () => {
    vi.spyOn(factory, "open").mockReturnValue({} as IDBOpenDBRequest);
    await expectUnavailable(openSharingDatabase({ timeoutMs: 5 }));
  });

  it("can be opened again after a failure", async () => {
    const realOpen = factory.open.bind(factory);
    vi.spyOn(factory, "open").mockImplementationOnce(() => {
      throw new DOMException("busy", "UnknownError");
    });
    await expectUnavailable(openSharingDatabase());
    vi.mocked(factory.open).mockImplementation(realOpen);
    const db = await openSharingDatabase();
    expect(db.objectStoreNames.length).toBe(6);
    db.close();
  });

  it("closes and reports when another connection needs the database", async () => {
    const onClosed = vi.fn();
    const db = await openSharingDatabase({ onClosed });
    const upgrade = factory.open(SHARING_DB_NAME, SHARING_DB_VERSION + 1);
    (await request(upgrade)).close();
    expect(onClosed).toHaveBeenCalled();
    await expectUnavailable(
      runSharingTransaction(db, [SHARING_STORES.roomLinks], "readonly", () =>
        Promise.resolve(null),
      ),
    );
  });
});

describe("runSharingTransaction", () => {
  it("keeps nothing when the body fails part way", async () => {
    const db = await openSharingDatabase();
    const failure = new Error("stop");
    await expect(
      runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readwrite",
        async (transaction) => {
          await sharingRequest(
            transaction
              .objectStore(SHARING_STORES.roomState)
              .put({ roomId: "room" }),
          );
          throw failure;
        },
      ),
    ).rejects.toMatchObject({ code: "sharing-database-unavailable" });
    expect(
      await runSharingTransaction(
        db,
        [SHARING_STORES.roomState],
        "readonly",
        (transaction) =>
          sharingRequest(
            transaction.objectStore(SHARING_STORES.roomState).getAll(),
          ),
      ),
    ).toEqual([]);
    db.close();
  });
});

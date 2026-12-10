import { SharingError } from "../domain/errors";

/**
 * The sharing database is separate from the application database
 * (SHR-LOC-001). Nothing here opens, upgrades, clears or deletes any other
 * database, and nothing falls back to another kind of storage: when this
 * database cannot be used, only sharing is unavailable.
 */
export const SHARING_DB_NAME = "EventShoppingPlannerSharingDB";
export const SHARING_DB_VERSION = 1;

export const SHARING_STORES = {
  roomLinks: "sharingRoomLinks",
  replicas: "sharingReplicas",
  roomState: "sharingRoomState",
  outbox: "sharingOutbox",
  mapState: "sharingMapState",
  routeState: "sharingRouteState",
} as const;

export type SharingStoreName =
  (typeof SHARING_STORES)[keyof typeof SHARING_STORES];

/** The index that lists the records of one room in a compound-key store. */
export const SHARING_ROOM_INDEX = "byRoom";

interface StoreShape {
  readonly keyPath: string | readonly string[];
  readonly roomIndex: boolean;
}

/**
 * The compound keys are arrays (`[roomId, itemId]`) rather than joined
 * strings, so an ID that contains the separator cannot collide.
 */
export const SHARING_STORE_SHAPES: Readonly<
  Record<SharingStoreName, StoreShape>
> = {
  sharingRoomLinks: { keyPath: "roomId", roomIndex: false },
  sharingReplicas: { keyPath: ["roomId", "itemId"], roomIndex: true },
  sharingRoomState: { keyPath: "roomId", roomIndex: false },
  sharingOutbox: { keyPath: "operationId", roomIndex: true },
  sharingMapState: { keyPath: ["roomId", "mapId"], roomIndex: true },
  sharingRouteState: { keyPath: ["roomId", "dayKey"], roomIndex: true },
};

const DEFAULT_OPEN_TIMEOUT_MS = 10_000;

const unavailable = (message: string, cause?: unknown): SharingError =>
  new SharingError("sharing-database-unavailable", message, cause);

const sameKeyPath = (
  actual: string | string[] | null,
  expected: string | readonly string[],
): boolean =>
  typeof expected === "string"
    ? actual === expected
    : Array.isArray(actual) &&
      actual.length === expected.length &&
      actual.every((part, index) => part === expected[index]);

/** Returns the first difference from the expected shape, or null. */
export function describeSharingSchemaMismatch(db: IDBDatabase): string | null {
  if (db.version !== SHARING_DB_VERSION)
    return `version ${db.version} is not ${SHARING_DB_VERSION}`;
  const names = Object.keys(SHARING_STORE_SHAPES) as SharingStoreName[];
  const missing = names.filter((name) => !db.objectStoreNames.contains(name));
  if (missing.length) return `missing store ${missing.join(", ")}`;
  const transaction = db.transaction(names, "readonly");
  try {
    for (const name of names) {
      const store = transaction.objectStore(name);
      const shape = SHARING_STORE_SHAPES[name];
      if (!sameKeyPath(store.keyPath, shape.keyPath))
        return `store ${name} has an unexpected key`;
      if (shape.roomIndex && !store.indexNames.contains(SHARING_ROOM_INDEX))
        return `store ${name} has no room index`;
    }
    return null;
  } finally {
    transaction.abort();
  }
}

function createStores(db: IDBDatabase): void {
  for (const [name, shape] of Object.entries(SHARING_STORE_SHAPES)) {
    const store = db.createObjectStore(name, {
      keyPath:
        typeof shape.keyPath === "string" ? shape.keyPath : [...shape.keyPath],
    });
    if (shape.roomIndex) store.createIndex(SHARING_ROOM_INDEX, "roomId");
  }
}

export interface OpenSharingDatabaseOptions {
  /** The IndexedDB factory; defaults to the browser's own. */
  factory?: IDBFactory | null;
  timeoutMs?: number;
  /** Called when the connection is closed from outside this code. */
  onClosed?(): void;
}

/**
 * Opens the sharing database, creating it on first use. Rejects with
 * `sharing-database-unavailable` when it cannot be opened, is blocked, was
 * written by a newer version, or does not have the expected stores. A failed
 * open leaves the stored data as it is.
 */
export function openSharingDatabase(
  options: OpenSharingDatabaseOptions = {},
): Promise<IDBDatabase> {
  const factory =
    options.factory === undefined
      ? (globalThis as { indexedDB?: IDBFactory }).indexedDB
      : options.factory;
  if (!factory)
    return Promise.reject(
      unavailable("このブラウザでは共有用の保存領域を利用できません。"),
    );
  return new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    const fail = (message: string, cause?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(unavailable(message, cause));
    };
    const timer = setTimeout(
      () => fail("共有用の保存領域を開けませんでした（時間切れ）。"),
      options.timeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS,
    );
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(SHARING_DB_NAME, SHARING_DB_VERSION);
    } catch (error) {
      fail("共有用の保存領域を開けませんでした。", error);
      return;
    }
    request.onupgradeneeded = (event) => {
      // Version 1 is the first version: an upgrade from anything else is a
      // layout this code does not know, so it is refused and left untouched.
      if (event.oldVersion !== 0) {
        request.transaction?.abort();
        return;
      }
      createStores(request.result);
    };
    request.onblocked = () =>
      fail("共有用の保存領域を別のタブが使用中のため開けませんでした。");
    request.onerror = () =>
      fail("共有用の保存領域を開けませんでした。", request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (settled) {
        db.close();
        return;
      }
      let mismatch: string | null;
      try {
        mismatch = describeSharingSchemaMismatch(db);
      } catch (error) {
        db.close();
        fail("共有用の保存領域の形式を確認できませんでした。", error);
        return;
      }
      if (mismatch) {
        db.close();
        fail(`共有用の保存領域の形式が想定と異なります（${mismatch}）。`);
        return;
      }
      db.onversionchange = () => {
        db.close();
        options.onClosed?.();
      };
      db.onclose = () => options.onClosed?.();
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
  });
}

/** Runs one transaction and maps every storage failure to a SharingError. */
export function runSharingTransaction<T>(
  db: IDBDatabase,
  stores: readonly SharingStoreName[],
  mode: IDBTransactionMode,
  body: (transaction: IDBTransaction) => Promise<T> | T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = db.transaction([...stores], mode);
    } catch (error) {
      reject(unavailable("共有用の保存領域を利用できません。", error));
      return;
    }
    let outcome: { value: T } | null = null;
    let failure: unknown = null;
    transaction.oncomplete = () => {
      if (failure !== null) reject(failure);
      else if (outcome) resolve(outcome.value);
      else reject(unavailable("共有用の保存領域の処理が完了しませんでした。"));
    };
    const failed = () =>
      reject(
        failure instanceof SharingError
          ? failure
          : unavailable(
              "共有用の保存領域への保存に失敗しました。",
              failure ?? transaction.error,
            ),
      );
    transaction.onabort = failed;
    transaction.onerror = (event) => event.preventDefault();
    const abort = (error: unknown) => {
      failure = error ?? unavailable("共有用の保存領域の処理に失敗しました。");
      try {
        transaction.abort();
      } catch {
        // Already finished: `oncomplete` reports the failure.
      }
    };
    // The body starts in the same task, while the transaction is active.
    let running: Promise<T> | T;
    try {
      running = body(transaction);
    } catch (error) {
      abort(error);
      return;
    }
    Promise.resolve(running).then((value) => {
      outcome = { value };
    }, abort);
  });
}

/** Wraps one request in a promise. */
export function sharingRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

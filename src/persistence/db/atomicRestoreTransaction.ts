import { createPrivateSnapshotFreezer } from "../internal/privateSnapshotFreeze";
import { recordEntry, setOwnValue } from "../../utils/ownRecord";
import {
  dayScopeDays,
  matchesScopeDay,
  sameDayScope,
} from "../../features/consistency/domain/dayScope";
import {
  observeScopedDay,
  prepareMapScopeRoots,
  enqueueMapScopeRoots,
  prepareSidecarRecords,
  enqueueSidecarRecords,
  scopeReadyKey,
  type DayStorageTarget,
} from "./scopedDayStorage";
import { RUNTIME_FALLBACK_NAMESPACE } from "../../utils/persistenceResilience";
import {
  sameDay,
  normalizeMapDay,
} from "../../features/consistency/domain/context";
import { MAPLESS_HALL_KEY } from "../../types/map";
import { semanticEqual } from "../../utils/semanticEquality";
import {
  readDayRecordPayload,
  dayRecordStores,
  partitionDayRecordStore,
  patchDayRecordStore,
  patchEventListRecordStore,
  enqueueDayRecordWrite,
  enqueueDayRootDigests,
  sidecarRecordStores,
  adoptDayRecordWrite,
  assertDayRecordsUnchanged,
  DAY_RECORD_PREFIX,
  hasDayRecordHead,
  type DayRecordState,
  type DayRecordWrite,
} from "./dayRecordStorage";
import { assertEventConsistency } from "../../types/consistencyValidation";
/**
 * Atomic full-application restore transaction.
 *
 * Observation, CAS validation, writes, metadata, checkpoints, and fallback
 * cleanup are committed as one operation without exposing partial state.
 */

import {
  isPersistenceWriteStopReason,
  PersistenceOutcomeUnknownError,
  type AppData,
  type ApplicationSnapshotRead,
  type AtomicSnapshotOptions,
} from "../../app/ports/PersistenceCommandPort";
import type { MapDataStore } from "../../types/map";
import {
  isExpandedMapDataNormalizedForPersistence,
  normalizeMapDataForPersistence,
} from "../../utils/mapDataPersistence";
import {
  createPersistenceCheckpointKey,
  createPersistenceDigest,
  verifyPersistenceDigest,
  isPersistenceDigestDescriptor,
  createPersistenceMetadataKey,
  reconcileRuntimeFallbackCandidates,
  type PersistenceCheckpoint,
} from "../../utils/persistenceResilience";
import {
  CONSISTENCY_ARCHIVE_KEY,
  EVENT_GENERATIONS_KEY,
  CONSISTENCY_MIGRATION_KEY,
  DATA_KEY,
  STORES,
  type StoreName,
} from "./constants";
import { PersistenceConflictError } from "./errors";
import { ensureStoreExists, openDatabase as openDB } from "./openDatabase";
import {
  openCoordinatedTransaction,
  requestResult,
  transactionFinished,
} from "./transactionCoordinator";
import {
  createConflictLoadResult,
  createRecoveryCandidate,
  assertCurrentCheckpointMatchesExpected,
  assertCurrentSnapshotMatchesExpected,
  cleanupRuntimeCandidateSnapshots,
  createNextPersistenceCheckpoint,
  expectedPersistenceCheckpoints,
  expectedRevisionRoots,
  getObservedRootKey,
  partitionRuntimeCandidateSnapshots,
  prepareMetadataForPayload,
  readRuntimeCandidateSnapshots,
  validatePersistenceSnapshot,
  isStoredPersistenceMetadata,
  immutableObservedRootFieldsMatch,
  type ObservedRevisionRoot,
  type RuntimeCandidateSnapshot,
  type StoredPersistenceMetadata,
} from "../internal/persistenceCore";
import {
  assertCurrentMapMatchesExpected,
  buildMapDataPuts,
  readMapEntriesFromStore,
  validateMapSnapshot,
} from "../repositories/mapRepository";

export const APPLICATION_SNAPSHOT_STORE_NAMES = [
  STORES.EVENT_LISTS,
  STORES.EVENT_CONSISTENCY,
  STORES.EVENT_METADATA,
  STORES.EXECUTE_MODE_ITEMS,
  STORES.DAY_MODES,
  STORES.MAP_DATA,
  STORES.MAP_ROTATION_SETTINGS,
  STORES.ROUTE_SETTINGS,
  STORES.HALL_DEFINITIONS,
  STORES.HALL_ROUTE_SETTINGS,
  STORES.MAP_VIEWPORT_SETTINGS,
] as const;

interface AppDataRestoreObservation {
  roots: Map<StoreName, ObservedRevisionRoot>;
  snapshot: AppData;
  consistencyMissing: boolean;
  mapDataNormalized: boolean;
  journal: unknown;
  archive: unknown;
  eventGenerations: Record<string, number>;
  checkpoints: Map<StoreName, PersistenceCheckpoint | null>;
  runtimeCandidates: RuntimeCandidateSnapshot<unknown>[];
  dayRecords: Map<StoreName, DayRecordState>;
  scopeReady: Map<StoreName, unknown>;
  scopeTarget?: DayStorageTarget;
}

// Opaque read handles keep the verified baseline private. Caller snapshots and
// diagnostic roots can be changed without mutating the data reused at commit.
const applicationSnapshotObservations = new WeakMap<
  object,
  AppDataRestoreObservation
>();

async function validateConsistencyMigrationEvidence(
  journal: unknown,
  archive: unknown,
  consistencyMissing: boolean,
): Promise<void> {
  if (journal === undefined && archive === undefined) return;
  const record = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const valid =
    !consistencyMissing &&
    record(journal) &&
    record(archive) &&
    journal.kind === "event-shopping-planner-consistency-migration" &&
    journal.version === 1 &&
    archive.kind === "event-shopping-planner-consistency-archive" &&
    archive.version === 1 &&
    typeof journal.targetRevision === "string" &&
    journal.targetRevision.length > 0 &&
    isPersistenceDigestDescriptor(journal.sourceDigest) &&
    isPersistenceDigestDescriptor(archive.sourceDigest) &&
    JSON.stringify(journal.sourceDigest) ===
      JSON.stringify(archive.sourceDigest) &&
    (await verifyPersistenceDigest(
      {
        source: archive.source,
        blockDetectionSettingsRaw: archive.blockDetectionSettingsRaw,
      },
      archive.sourceDigest,
    ));
  if (valid) return;
  const conflict = createConflictLoadResult(
    "関連設定の移行記録または保全データが一致しません。元のデータを保全して復旧してください。",
    STORES.EVENT_CONSISTENCY,
    [
      createRecoveryCandidate(
        "indexedDB",
        STORES.SYNC_QUEUE,
        CONSISTENCY_MIGRATION_KEY,
        null,
        journal,
      ),
      createRecoveryCandidate(
        "indexedDB",
        STORES.SYNC_QUEUE,
        CONSISTENCY_ARCHIVE_KEY,
        null,
        archive,
      ),
    ],
  );
  throw Object.assign(
    new PersistenceConflictError("関連設定の移行記録を検証できません。"),
    { recoveryBundle: conflict.recoveryBundle },
  );
}

/**
 * Strict structural equality of two stored values.
 *
 * `ignoreFreeze` skips only the writable/configurable property attributes.
 * A shared observation is privately deep-frozen, while a snapshot submitted
 * across the worker boundary is an unfrozen structured clone, so those two
 * attributes always differ even when nothing changed. IndexedDB stores a
 * structured clone, which does not keep either attribute, so they cannot
 * change what is written. Keys, key order, prototypes, enumerability and
 * accessor identity are still compared.
 */
function storedValuesEqual(
  left: unknown,
  right: unknown,
  ignoreFreeze = false,
): boolean {
  const pending: Array<[unknown, unknown]> = [[left, right]];
  const leftToRight = new WeakMap<object, object>();
  const rightToLeft = new WeakMap<object, object>();

  while (pending.length > 0) {
    const [currentLeft, currentRight] = pending.pop()!;
    if (Object.is(currentLeft, currentRight)) continue;
    if (
      typeof currentLeft !== "object" ||
      currentLeft === null ||
      typeof currentRight !== "object" ||
      currentRight === null
    ) {
      return false;
    }

    const mappedRight = leftToRight.get(currentLeft);
    const mappedLeft = rightToLeft.get(currentRight);
    if (mappedRight !== undefined || mappedLeft !== undefined) {
      if (mappedRight !== currentRight || mappedLeft !== currentLeft) {
        return false;
      }
      continue;
    }
    leftToRight.set(currentLeft, currentRight);
    rightToLeft.set(currentRight, currentLeft);

    if (
      Array.isArray(currentLeft) !== Array.isArray(currentRight) ||
      Object.getPrototypeOf(currentLeft) !== Object.getPrototypeOf(currentRight)
    ) {
      return false;
    }

    const leftKeys = Reflect.ownKeys(currentLeft);
    const rightKeys = Reflect.ownKeys(currentRight);
    if (
      leftKeys.length !== rightKeys.length ||
      leftKeys.some((key, index) => key !== rightKeys[index])
    ) {
      return false;
    }

    for (const key of leftKeys) {
      const leftDescriptor = Object.getOwnPropertyDescriptor(currentLeft, key);
      const rightDescriptor = Object.getOwnPropertyDescriptor(
        currentRight,
        key,
      );
      if (
        !leftDescriptor ||
        !rightDescriptor ||
        leftDescriptor.enumerable !== rightDescriptor.enumerable ||
        (!ignoreFreeze &&
          leftDescriptor.configurable !== rightDescriptor.configurable) ||
        "value" in leftDescriptor !== "value" in rightDescriptor
      ) {
        return false;
      }
      if ("value" in leftDescriptor && "value" in rightDescriptor) {
        if (
          !ignoreFreeze &&
          leftDescriptor.writable !== rightDescriptor.writable
        )
          return false;
        pending.push([leftDescriptor.value, rightDescriptor.value]);
      } else if (
        leftDescriptor.get !== rightDescriptor.get ||
        leftDescriptor.set !== rightDescriptor.set
      ) {
        return false;
      }
    }
  }

  return true;
}

function readEventGenerations(value: unknown): Record<string, number> {
  if (value === undefined) return {};
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.values(value).some(
      (generation) => !Number.isSafeInteger(generation) || generation < 0,
    )
  )
    throw new PersistenceConflictError("イベントの操作世代を検証できません。");
  return value as Record<string, number>;
}

async function observeAppDataRestoreState(): Promise<AppDataRestoreObservation> {
  const database = await openDB();
  const transaction = openCoordinatedTransaction(
    database,
    [...APPLICATION_SNAPSHOT_STORE_NAMES, STORES.SYNC_QUEUE],
    "readonly",
  );
  const finished = transactionFinished(transaction);
  const raw = new Map<
    StoreName,
    {
      payload: unknown;
      metadata: unknown;
      checkpoint: unknown;
      dayRecords?: Map<string, unknown>;
    }
  >();
  const scopeReadyRequests = [...sidecarRecordStores, STORES.MAP_DATA].map(
    async (store) =>
      [
        store,
        await requestResult(
          transaction.objectStore(STORES.SYNC_QUEUE).get(scopeReadyKey(store)),
        ),
      ] as const,
  );
  const journalRequest = requestResult(
    transaction.objectStore(STORES.SYNC_QUEUE).get(CONSISTENCY_MIGRATION_KEY),
  );
  const archiveRequest = requestResult(
    transaction.objectStore(STORES.SYNC_QUEUE).get(CONSISTENCY_ARCHIVE_KEY),
  );
  const generationsRequest = requestResult(
    transaction.objectStore(STORES.SYNC_QUEUE).get(EVENT_GENERATIONS_KEY),
  );
  const reads = APPLICATION_SNAPSHOT_STORE_NAMES.map(async (storeName) => {
    const payloadPromise =
      storeName === STORES.MAP_DATA
        ? readMapEntriesFromStore(transaction.objectStore(storeName)).then(
            (payload) => ({ payload }),
          )
        : readDayRecordPayload(transaction.objectStore(storeName));
    const metadataPromise = requestResult(
      transaction
        .objectStore(STORES.SYNC_QUEUE)
        .get(createPersistenceMetadataKey(storeName, DATA_KEY)),
    );
    const checkpointPromise = requestResult(
      transaction
        .objectStore(STORES.SYNC_QUEUE)
        .get(createPersistenceCheckpointKey(storeName, DATA_KEY)),
    );
    const [payload, metadata, checkpoint] = await Promise.all([
      payloadPromise,
      metadataPromise,
      checkpointPromise,
    ]);
    raw.set(storeName, { ...payload, metadata, checkpoint });
  });
  await Promise.all([...reads, finished]);
  const [journal, archive, rawGenerations] = await Promise.all([
    journalRequest,
    archiveRequest,
    generationsRequest,
  ]);
  const eventGenerations = readEventGenerations(rawGenerations);
  const consistencyMissing =
    raw.get(STORES.EVENT_CONSISTENCY)?.payload === undefined;
  await validateConsistencyMigrationEvidence(
    journal,
    archive,
    consistencyMissing,
  );
  const snapshot = {} as AppData;
  const roots = new Map<StoreName, ObservedRevisionRoot>();
  const checkpoints = new Map<StoreName, PersistenceCheckpoint | null>();
  const runtimeCandidates: RuntimeCandidateSnapshot<unknown>[] = [];
  const dayRecords = new Map<StoreName, DayRecordState>();

  await Promise.all(
    APPLICATION_SNAPSHOT_STORE_NAMES.map(async (storeName) => {
      if (storeName === STORES.MAP_DATA) {
        const validation = await validateMapSnapshot({
          entries: raw.get(storeName)!.payload as Record<string, unknown>,
          metadata: raw.get(storeName)!.metadata,
          checkpoint: raw.get(storeName)!.checkpoint,
        });
        if ("conflict" in validation) {
          throw (
            validation.conflict.error ??
            new PersistenceConflictError(
              "mapData is inconsistent before atomic restore.",
            )
          );
        }
        snapshot.mapData = validation.validated.data ?? {};
        Object.assign(snapshot, {
          [storeName]: validation.validated.data ?? {},
        });
        roots.set(storeName, validation.validated.root);
        checkpoints.set(storeName, validation.validated.checkpoint);
        return;
      }

      const rawSnapshot = raw.get(storeName)!;
      const candidateScan = await readRuntimeCandidateSnapshots<unknown>(
        storeName,
        DATA_KEY,
      );
      const validation = await validatePersistenceSnapshot<unknown>(
        storeName,
        DATA_KEY,
        rawSnapshot,
      );
      if ("conflict" in validation) {
        throw (
          validation.conflict.error ??
          new PersistenceConflictError(
            `${storeName} is inconsistent before atomic restore.`,
          )
        );
      }
      if (candidateScan.status === "conflict") {
        throw (
          candidateScan.result.error ??
          new PersistenceConflictError(
            `${storeName} has an invalid runtime fallback before restore.`,
          )
        );
      }
      const partitioned = partitionRuntimeCandidateSnapshots(
        validation.validated.checkpoint,
        candidateScan.snapshots,
      );
      const reconciliation = reconcileRuntimeFallbackCandidates(
        {
          revision: validation.validated.root.missing
            ? null
            : validation.validated.root.revision,
          baseRevision: validation.validated.root.missing
            ? null
            : validation.validated.root.baseRevision,
          digest: validation.validated.root.missing
            ? undefined
            : validation.validated.root.payloadDigest,
          writerId: validation.validated.root.missing
            ? undefined
            : validation.validated.root.writerId,
          createdAt: validation.validated.root.missing
            ? undefined
            : validation.validated.root.committedAt,
        },
        partitioned.active.map(({ candidate }) => candidate),
        validation.validated.checkpoint?.absorbedCandidates ?? [],
      );
      if (reconciliation.status === "conflict" || reconciliation.head) {
        throw new PersistenceConflictError(
          `${storeName} has an unresolved runtime fallback before restore.`,
        );
      }
      Object.assign(snapshot, { [storeName]: validation.validated.data ?? {} });
      roots.set(storeName, validation.validated.root);
      checkpoints.set(storeName, validation.validated.checkpoint);
      runtimeCandidates.push(...candidateScan.snapshots);
      if (validation.validated.dayRecordState)
        dayRecords.set(storeName, validation.validated.dayRecordState);
    }),
  );

  return {
    roots,
    checkpoints,
    runtimeCandidates,
    snapshot,
    mapDataNormalized: isExpandedMapDataNormalizedForPersistence(
      snapshot.mapData as MapDataStore,
    ),
    consistencyMissing,
    journal,
    archive,
    eventGenerations,
    dayRecords,
    scopeReady: new Map(await Promise.all(scopeReadyRequests)),
  };
}

let verifiedCommandCache:
  | {
      database: IDBDatabase;
      observation: AppDataRestoreObservation;
      fallbackKey: string;
    }
  | undefined;
const dayCommandObservations = new WeakSet<object>();
const frozenCommandValues = createPrivateSnapshotFreezer();
/** Only privately deep-frozen item objects can be shared by an incoming order array. */
function captureFrozenItemOrder(
  before: unknown,
  after: unknown,
): unknown[] | undefined {
  if (
    !Array.isArray(before) ||
    !Array.isArray(after) ||
    before.length !== after.length ||
    Object.getPrototypeOf(before) !== Array.prototype ||
    Object.getPrototypeOf(after) !== Array.prototype ||
    !frozenCommandValues.has(before) ||
    !Object.isFrozen(before) ||
    Reflect.ownKeys(before).length !== before.length + 1 ||
    Reflect.ownKeys(after).length !== after.length + 1
  )
    return undefined;
  const byId = new Map<string, object>();
  for (let index = 0; index < before.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(before, String(index));
    const item = descriptor?.value;
    if (
      !descriptor ||
      !("value" in descriptor) ||
      !item ||
      typeof item !== "object" ||
      Array.isArray(item) ||
      !frozenCommandValues.has(item) ||
      !Object.isFrozen(item) ||
      !Object.prototype.hasOwnProperty.call(item, "id") ||
      typeof item.id !== "string" ||
      !item.id ||
      item.id === "prototype" ||
      item.id in Object.prototype ||
      byId.has(item.id)
    )
      return undefined;
    byId.set(item.id, item);
  }
  for (let index = 0; index < after.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(after, String(index));
    const item = descriptor?.value;
    if (
      !descriptor ||
      !("value" in descriptor) ||
      !item ||
      typeof item !== "object" ||
      byId.get(item.id) !== item
    )
      return undefined;
    byId.delete(item.id);
  }
  // Capture the mutable incoming ordering before the first await. Item content is private/frozen.
  return after.slice();
}
function captureCommandChanges(
  before: unknown,
  after: unknown,
  shoppingItems?: { before: unknown; after: unknown },
): unknown {
  if (before === after) return before;
  if (
    shoppingItems &&
    before === shoppingItems.before &&
    after === shoppingItems.after
  ) {
    const captured = captureFrozenItemOrder(before, after);
    if (captured) return captured;
  }
  if (
    before &&
    after &&
    typeof before === "object" &&
    typeof after === "object" &&
    !Array.isArray(before) &&
    !Array.isArray(after)
  ) {
    return Object.fromEntries(
      Object.entries(after).map(([key, value]) => [
        key,
        captureCommandChanges(
          (before as Record<string, unknown>)[key],
          value,
          shoppingItems,
        ),
      ]),
    );
  }
  return structuredClone(after);
}
function runtimeFallbackKey(): string {
  if (typeof localStorage === "undefined") return "";
  const entries: Array<[string, string | null]> = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (key?.startsWith(RUNTIME_FALLBACK_NAMESPACE))
      entries.push([key, localStorage.getItem(key)]);
  }
  return JSON.stringify(entries.sort(([a], [b]) => a.localeCompare(b)));
}
/** Prepare private handles without publishing revision/checkpoint expectations. */
function prepareObservationRead(
  observation: AppDataRestoreObservation,
  share = false,
): ApplicationSnapshotRead {
  const expectedRoots = { roots: structuredClone(observation.roots) };
  applicationSnapshotObservations.set(expectedRoots, observation);
  if (share) {
    frozenCommandValues.freeze(observation.snapshot);
    dayCommandObservations.add(expectedRoots);
  }
  return {
    snapshot: share
      ? observation.snapshot
      : structuredClone(observation.snapshot),
    expectedRoots,
    consistencyMissing: observation.consistencyMissing,
    eventGenerations: { ...observation.eventGenerations },
    ...(observation.scopeTarget
      ? { scopeTarget: observation.scopeTarget }
      : {}),
  };
}

function rememberObservedRoots(observation: AppDataRestoreObservation): void {
  observation.roots.forEach((root, store) =>
    expectedRevisionRoots.set(getObservedRootKey(store, DATA_KEY), root),
  );
  observation.checkpoints.forEach((checkpoint, store) =>
    expectedPersistenceCheckpoints.set(
      getObservedRootKey(store, DATA_KEY),
      checkpoint,
    ),
  );
}

function rememberObservation(
  observation: AppDataRestoreObservation,
  share = false,
): ApplicationSnapshotRead {
  rememberObservedRoots(observation);
  return prepareObservationRead(observation, share);
}

interface ShoppingCommitReceiptOutput {
  read?: ApplicationSnapshotRead;
}

/**
 * Returns the worker-owned cache only while every durable revision/checkpoint
 * head and the migration/generation records still match it.
 */
async function currentVerifiedCommandCache(
  database: IDBDatabase,
  target: DayStorageTarget | undefined,
  fallbackKey: string,
): Promise<NonNullable<typeof verifiedCommandCache> | undefined> {
  const cached = verifiedCommandCache;
  if (
    !(
      cached?.database === database &&
      (!cached.observation.scopeTarget ||
        (target && sameDayScope(cached.observation.scopeTarget, target))) &&
      (!target ||
        dayRecordStores.every(
          (store) =>
            cached.observation.dayRecords.get(store)?.head.authenticatedRoots,
        )) &&
      cached.fallbackKey === fallbackKey &&
      cached.observation.runtimeCandidates.length === 0 &&
      !cached.observation.consistencyMissing &&
      APPLICATION_SNAPSHOT_STORE_NAMES.every(
        (store) =>
          !cached.observation.roots.get(store)?.synthetic &&
          cached.observation.checkpoints.get(store) != null,
      )
    )
  )
    return undefined;
  const transaction = openCoordinatedTransaction(
    database,
    [STORES.SYNC_QUEUE],
    "readonly",
  );
  const finished = transactionFinished(transaction);
  const control = transaction.objectStore(STORES.SYNC_QUEUE);
  const reads = APPLICATION_SNAPSHOT_STORE_NAMES.map(async (store) => {
    const [metadata, checkpoint] = await Promise.all([
      requestResult(control.get(createPersistenceMetadataKey(store, DATA_KEY))),
      requestResult(
        control.get(createPersistenceCheckpointKey(store, DATA_KEY)),
      ),
    ]);
    const root = cached.observation.roots.get(store)!;
    if (
      !isStoredPersistenceMetadata(metadata, store, DATA_KEY) ||
      !immutableObservedRootFieldsMatch(metadata, root)
    )
      return false;
    try {
      assertCurrentCheckpointMatchesExpected(
        store,
        DATA_KEY,
        checkpoint,
        cached.observation.checkpoints.get(store)!,
      );
    } catch {
      return false;
    }
    return true;
  });
  const journal = requestResult(control.get(CONSISTENCY_MIGRATION_KEY));
  const archive = requestResult(control.get(CONSISTENCY_ARCHIVE_KEY));
  const generations = requestResult(control.get(EVENT_GENERATIONS_KEY));
  const heads = await Promise.all(reads);
  const evidence = await Promise.all([journal, archive, generations, finished]);
  return heads.every(Boolean) &&
    storedValuesEqual(evidence[0], cached.observation.journal) &&
    storedValuesEqual(evidence[1], cached.observation.archive) &&
    storedValuesEqual(
      readEventGenerations(evidence[2]),
      cached.observation.eventGenerations,
    )
    ? cached
    : undefined;
}
/** Worker-owned immutable cache. Every transaction still checks all revision/checkpoint heads. */
export async function readDayCommandSnapshot(
  target?: DayStorageTarget,
): Promise<ApplicationSnapshotRead> {
  const database = await openDB();
  const cached = verifiedCommandCache;
  const fallbackKey = runtimeFallbackKey();
  if (
    target &&
    fallbackKey !== "" &&
    fallbackKey !== "[]" &&
    !(
      cached?.fallbackKey === fallbackKey &&
      cached.observation.runtimeCandidates.length === 0
    )
  )
    throw new PersistenceConflictError(
      "未確定の復旧候補があります。最新の保存状態を確認してから再試行してください。",
    );
  const hit = await currentVerifiedCommandCache(database, target, fallbackKey);
  if (hit) return rememberObservation(hit.observation, true);
  verifiedCommandCache = undefined;
  let observation: AppDataRestoreObservation;
  if (target) {
    const scoped = await observeScopedDay(database, target);
    await validateConsistencyMigrationEvidence(
      scoped.journal,
      scoped.archive,
      false,
    );
    observation = {
      ...scoped,
      eventGenerations: readEventGenerations(scoped.rawGenerations),
      consistencyMissing: false,
      mapDataNormalized: true,
      runtimeCandidates: [],
      scopeTarget: target,
    };
  } else observation = await observeAppDataRestoreState();
  verifiedCommandCache = {
    database,
    observation,
    fallbackKey: runtimeFallbackKey(),
  };
  return rememberObservation(
    observation,
    APPLICATION_SNAPSHOT_STORE_NAMES.every(
      (store) =>
        !observation.roots.get(store)?.synthetic &&
        observation.checkpoints.get(store) != null,
    ),
  );
}
export async function commitDayCommandSnapshot(
  data: AppData,
  expectedRoots: object,
  target: DayStorageTarget,
): Promise<void> {
  await commitApplicationSnapshotAtomically(
    data,
    {
      expectedRoots,
      changedStoresOnly: true,
    },
    target,
  );
}
/**
 * An item-content save planned on the worker's verified complete snapshot.
 * It is the ordinary complete save: every other store is read and compared
 * with the observation inside the write transaction, as before. Only the map
 * store is checked as day commands check it, by its revision head and
 * checkpoint, and only while the saved map is the private map object of that
 * verified read (item commands never change a map). Otherwise the stored map
 * entries are read and compared as before.
 */
export async function commitItemCommandSnapshot(
  data: AppData,
  expectedRoots: object,
): Promise<void> {
  await commitApplicationSnapshotAtomically(
    data,
    { expectedRoots, changedStoresOnly: true },
    undefined,
    false,
    false,
    undefined,
    true,
  );
}
/** Optimistic shopping plans use private complete state; the write transaction validates every head. */
export async function readCachedShoppingCommandSnapshot(
  target: DayStorageTarget,
): Promise<ApplicationSnapshotRead | undefined> {
  const cached = verifiedCommandCache;
  if (
    !cached ||
    cached.database !== (await openDB()) ||
    cached.fallbackKey !== runtimeFallbackKey() ||
    cached.observation.scopeTarget ||
    cached.observation.consistencyMissing ||
    cached.observation.runtimeCandidates.length ||
    !recordEntry(cached.observation.snapshot.eventLists, target.eventName) ||
    ![STORES.EVENT_LISTS, ...dayRecordStores].every(
      (store) =>
        cached.observation.dayRecords.get(store)?.head.authenticatedRoots,
    ) ||
    !APPLICATION_SNAPSHOT_STORE_NAMES.every(
      (store) =>
        !cached.observation.roots.get(store)?.synthetic &&
        cached.observation.checkpoints.get(store) != null,
    )
  )
    return undefined;
  return prepareObservationRead(cached.observation, true);
}
/** Shopping moves require the complete verified item root; never synthesize it from a day. */
export async function readShoppingCommandSnapshot(
  target: DayStorageTarget,
  options: { freshComplete?: boolean } = {},
): Promise<ApplicationSnapshotRead | undefined> {
  const read = options.freshComplete
    ? await readApplicationSnapshot({
        shareVerified: true,
        prepareScopedCommands: false,
      })
    : await readDayCommandSnapshot(target);
  const observation = applicationSnapshotObservations.get(read.expectedRoots);
  return read.scopeTarget ||
    !observation?.dayRecords.get(STORES.EVENT_LISTS)?.head.authenticatedRoots
    ? undefined
    : read;
}
/** Separate capability: ordinary day commands still cannot modify item order. */
export async function commitShoppingCommandSnapshot(
  data: AppData,
  expectedRoots: object,
  target: DayStorageTarget,
): Promise<ApplicationSnapshotRead> {
  const observation = applicationSnapshotObservations.get(expectedRoots);
  if (
    !observation ||
    observation.scopeTarget ||
    !observation.dayRecords.get(STORES.EVENT_LISTS)?.head.authenticatedRoots ||
    !dayCommandObservations.has(expectedRoots)
  )
    throw new PersistenceConflictError(
      "Shopping move requires a verified complete authoritative item root.",
    );
  const before = observation.snapshot.eventLists[target.eventName] as Array<
    Record<string, unknown>
  >;
  const after = data.eventLists[target.eventName] as Array<
    Record<string, unknown>
  >;
  const byId = new Map(before.map((item) => [item.id, item]));
  if (
    byId.size !== before.length ||
    after.length !== before.length ||
    new Set(after.map((item) => item.id)).size !== after.length ||
    after.some(
      (item) => !byId.has(item.id) || !semanticEqual(byId.get(item.id), item),
    )
  )
    throw new Error("Shopping move cannot change item content or membership.");
  const receipt: ShoppingCommitReceiptOutput = {};
  try {
    await commitApplicationSnapshotAtomically(
      data,
      { expectedRoots, changedStoresOnly: true },
      target,
      true,
      false,
      receipt,
    );
  } catch (error) {
    if (error instanceof PersistenceConflictError)
      verifiedCommandCache = undefined;
    throw error;
  }
  return receipt.read!;
}
/** True while a full write must first prepare the roots scoped commands rely on. */
function needsScopedCommandPreparation(
  observation: AppDataRestoreObservation,
): boolean {
  return (
    !observation.dayRecords.get(STORES.EVENT_LISTS)?.head.authenticatedRoots ||
    dayRecordStores.some(
      (store) => !observation.dayRecords.get(store)?.head.authenticatedRoots,
    ) ||
    [...sidecarRecordStores, STORES.MAP_DATA].some(
      (store) =>
        observation.scopeReady.get(store) !==
        observation.roots.get(store)?.revision,
    )
  );
}
export async function readApplicationSnapshot(
  options: { shareVerified?: boolean; prepareScopedCommands?: boolean } = {},
): Promise<ApplicationSnapshotRead> {
  if (options.shareVerified && options.prepareScopedCommands) {
    // The worker's full read reuses its verified complete snapshot while every
    // durable head still matches it, instead of reading and validating every
    // store again. The following commit still compares the current payloads,
    // map entries and day records with this observation in its own transaction.
    const hit = await currentVerifiedCommandCache(
      await openDB(),
      undefined,
      runtimeFallbackKey(),
    );
    if (hit && !needsScopedCommandPreparation(hit.observation))
      return rememberObservation(hit.observation, true);
  }
  let observation = await observeAppDataRestoreState();
  if (
    options.prepareScopedCommands &&
    !observation.consistencyMissing &&
    !observation.runtimeCandidates.length &&
    needsScopedCommandPreparation(observation)
  ) {
    const captured = rememberObservation(observation);
    await commitApplicationSnapshotAtomically(
      captured.snapshot,
      {
        expectedRoots: captured.expectedRoots,
        changedStoresOnly: true,
      },
      undefined,
      false,
      true,
    );
    observation = verifiedCommandCache!.observation;
  }
  verifiedCommandCache = {
    database: await openDB(),
    observation,
    fallbackKey: runtimeFallbackKey(),
  };
  return rememberObservation(observation, options.shareVerified === true);
}
/** What verifyApplicationSnapshot() has just validated, until it is used once. */
let startupVerifiedObservation: AppDataRestoreObservation | undefined;

/**
 * Startup: read and validate every store exactly as readApplicationSnapshot()
 * does, for a caller that needs only the verdict. The snapshot is not copied.
 */
export async function verifyApplicationSnapshot(): Promise<void> {
  startupVerifiedObservation = undefined;
  const observation = await observeAppDataRestoreState();
  verifiedCommandCache = {
    database: await openDB(),
    observation,
    fallbackKey: runtimeFallbackKey(),
  };
  rememberObservedRoots(observation);
  startupVerifiedObservation = observation;
}

/**
 * Startup, once: the load status of the stored maps as
 * verifyApplicationSnapshot() has just validated them, while every durable
 * revision/checkpoint head and the migration/generation records still match
 * that observation. Undefined: the caller must read and validate the maps.
 */
export async function takeStartupVerifiedMapStatus(): Promise<
  "ok" | "missing" | undefined
> {
  const verified = startupVerifiedObservation;
  startupVerifiedObservation = undefined;
  if (!verified || verifiedCommandCache?.observation !== verified)
    return undefined;
  let current: Awaited<ReturnType<typeof currentVerifiedCommandCache>>;
  try {
    current = await currentVerifiedCommandCache(
      await openDB(),
      undefined,
      runtimeFallbackKey(),
    );
  } catch {
    return undefined;
  }
  const root = verified.roots.get(STORES.MAP_DATA);
  if (current?.observation !== verified || !root) return undefined;
  const observedKey = getObservedRootKey(STORES.MAP_DATA, DATA_KEY);
  expectedRevisionRoots.set(observedKey, root);
  expectedPersistenceCheckpoints.set(
    observedKey,
    verified.checkpoints.get(STORES.MAP_DATA) ?? null,
  );
  return root.missing ? "missing" : "ok";
}
/** Event-keyed sidecars a day command may change for its own event and dates. */
const daySidecarStores: readonly StoreName[] = [STORES.MAP_ROTATION_SETTINGS];
const isRecordValue = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Read the complete small sidecar payload and prove it is the observed revision. */
async function readVerifiedSidecarPayload(
  database: IDBDatabase,
  storeName: StoreName,
  observation: AppDataRestoreObservation,
): Promise<Record<string, unknown>> {
  const observed = observation.roots.get(storeName);
  const expectedCheckpoint = observation.checkpoints.get(storeName) ?? null;
  if (!observed || observed.synthetic || !expectedCheckpoint)
    throw new PersistenceConflictError(
      `${storeName} has no verified revision for a scoped write.`,
    );
  const transaction = openCoordinatedTransaction(
    database,
    [storeName, STORES.SYNC_QUEUE],
    "readonly",
  );
  const finished = transactionFinished(transaction);
  const control = transaction.objectStore(STORES.SYNC_QUEUE);
  const [payload, metadata, checkpoint, scopeReady] = await Promise.all([
    requestResult(transaction.objectStore(storeName).get(DATA_KEY)),
    requestResult(
      control.get(createPersistenceMetadataKey(storeName, DATA_KEY)),
    ),
    requestResult(
      control.get(createPersistenceCheckpointKey(storeName, DATA_KEY)),
    ),
    requestResult(control.get(scopeReadyKey(storeName))),
  ]);
  await finished;
  if (
    hasDayRecordHead(payload) ||
    !isStoredPersistenceMetadata(metadata, storeName, DATA_KEY) ||
    !immutableObservedRootFieldsMatch(metadata, observed) ||
    scopeReady !== observed.revision
  )
    throw new PersistenceConflictError(
      `${storeName} changed after the scoped command read.`,
    );
  assertCurrentCheckpointMatchesExpected(
    storeName,
    DATA_KEY,
    checkpoint,
    expectedCheckpoint,
  );
  const validation = await validatePersistenceSnapshot<unknown>(
    storeName,
    DATA_KEY,
    { payload, metadata, checkpoint },
  );
  if (
    "conflict" in validation ||
    validation.validated.status !== "ok" ||
    !isRecordValue(validation.validated.data)
  )
    throw new PersistenceConflictError(
      `${storeName} could not be verified for a scoped write.`,
    );
  return validation.validated.data;
}

/** Apply only the target event's changed date keys to the complete sidecar payload. */
function patchDaySidecarPayload(
  complete: Record<string, unknown>,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  target: DayStorageTarget,
): Record<string, unknown> {
  const previous = recordEntry(before, target.eventName) as unknown;
  const next = recordEntry(after, target.eventName) as unknown;
  if (previous !== undefined && next === undefined)
    throw new Error("Day commands cannot remove event-wide settings.");
  if (
    (previous !== undefined && !isRecordValue(previous)) ||
    (next !== undefined && !isRecordValue(next))
  )
    throw new Error("Day command settings must be keyed by map.");
  if (next === undefined) return complete;
  const current = recordEntry(complete, target.eventName) as unknown;
  if (current !== undefined && !isRecordValue(current))
    throw new Error("Day command settings must be keyed by map.");
  const branch: Record<string, unknown> = { ...current };
  const old = (previous ?? {}) as Record<string, unknown>;
  for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
    if (semanticEqual(old[key], next[key])) continue;
    const inTarget = dayScopeDays(target).some((targetDay) =>
      key.startsWith(MAPLESS_HALL_KEY + ":")
        ? sameDay(key.slice(MAPLESS_HALL_KEY.length + 1), targetDay)
        : normalizeMapDay(key) === normalizeMapDay(targetDay),
    );
    if (!inTarget) throw new Error("Day commands cannot modify another date.");
    if (Object.prototype.hasOwnProperty.call(next, key))
      setOwnValue(branch, key, next[key]);
    else delete branch[key];
  }
  const result = { ...complete };
  setOwnValue(result, target.eventName, branch);
  return result;
}

export async function commitApplicationSnapshotAtomically(
  data: AppData,
  options: AtomicSnapshotOptions = {},
  dayTarget?: DayStorageTarget,
  shoppingMove = false,
  prepareEventListRoots = false,
  shoppingReceipt?: ShoppingCommitReceiptOutput,
  verifiedMapHeadOnly = false,
): Promise<void> {
  const verifiedCommand =
    !!dayTarget &&
    !!options.expectedRoots &&
    dayCommandObservations.has(options.expectedRoots);
  if (!verifiedCommand) assertEventConsistency(data.eventConsistency);
  const ownedObservation = options.expectedRoots
    ? applicationSnapshotObservations.get(options.expectedRoots)
    : undefined;
  if (
    shoppingMove &&
    !ownedObservation?.dayRecords.get(STORES.EVENT_LISTS)?.head
      .authenticatedRoots
  )
    throw new PersistenceConflictError(
      "Shopping move requires prepared authoritative item roots.",
    );
  // Legacy conversion belongs to explicit startup preparation or an existing
  // structural restore/import/migration write, never an interactive shopping write.
  const prepareItemRoots =
    !dayTarget &&
    (prepareEventListRoots ||
      options.migration !== undefined ||
      !!options.invalidatedEvents?.length);
  const mapDescriptor = Object.getOwnPropertyDescriptor(data, "mapData");
  const reuseUnchangedMap =
    options.changedStoresOnly &&
    !options.migration &&
    ownedObservation !== undefined &&
    ownedObservation.mapDataNormalized &&
    !ownedObservation.roots.get(STORES.MAP_DATA)?.synthetic &&
    ownedObservation.checkpoints.get(STORES.MAP_DATA) != null &&
    mapDescriptor?.enumerable === true &&
    "value" in mapDescriptor &&
    (verifiedCommand
      ? mapDescriptor.value === ownedObservation.snapshot.mapData
      : storedValuesEqual(
          mapDescriptor.value,
          ownedObservation.snapshot.mapData,
          true,
        ));
  // Capture all mutable caller data before awaiting. Only a private, previously
  // validated and unchanged map may bypass full restore preparation.
  const stableData: AppData =
    verifiedCommand && ownedObservation
      ? (captureCommandChanges(
          ownedObservation.snapshot,
          data,
          shoppingMove && dayTarget
            ? {
                before: recordEntry(
                  ownedObservation.snapshot.eventLists,
                  dayTarget.eventName,
                ),
                after: recordEntry(data.eventLists, dayTarget.eventName),
              }
            : undefined,
        ) as AppData)
      : reuseUnchangedMap
        ? {
            ...structuredClone({ ...data, mapData: {} }),
            mapData: ownedObservation.snapshot.mapData,
          }
        : structuredClone(data);
  const stableMapData = reuseUnchangedMap
    ? (stableData.mapData as MapDataStore)
    : normalizeMapDataForPersistence(stableData.mapData as MapDataStore);
  stableData.mapData = stableMapData;
  const rememberedRoots = new Map(expectedRevisionRoots);
  const observation =
    ownedObservation ??
    (options.expectedRoots
      ? (options.expectedRoots as AppDataRestoreObservation)
      : await observeAppDataRestoreState());
  if (
    !(observation.roots instanceof Map) ||
    !(observation.checkpoints instanceof Map)
  )
    throw new Error("保存の計算基準が不正です。");
  if (!options.expectedRoots)
    for (const [store, root] of observation.roots) {
      const previous = rememberedRoots.get(getObservedRootKey(store, DATA_KEY));
      if (
        previous &&
        (previous.revision !== root.revision ||
          previous.missing !== root.missing)
      )
        throw new PersistenceConflictError(
          "計算後に保存データが変更されました。",
        );
    }
  if (
    options.migration &&
    (!observation.consistencyMissing ||
      observation.journal !== undefined ||
      observation.archive !== undefined)
  )
    throw new PersistenceConflictError(
      "移行済みの保全記録は上書きできません。",
    );
  const migrationDigest = options.migration
    ? await createPersistenceDigest(options.migration)
    : null;
  const database = await openDB();
  APPLICATION_SNAPSHOT_STORE_NAMES.forEach((storeName) => {
    ensureStoreExists(database, storeName);
  });
  ensureStoreExists(database, STORES.SYNC_QUEUE);

  const restorePayloads = new Map<StoreName, unknown>([
    [STORES.EVENT_LISTS, stableData.eventLists],
    [STORES.EVENT_CONSISTENCY, stableData.eventConsistency],
    [STORES.EVENT_METADATA, stableData.eventMetadata],
    [STORES.EXECUTE_MODE_ITEMS, stableData.executeModeItems],
    [STORES.DAY_MODES, stableData.dayModes],
    [STORES.MAP_DATA, stableMapData],
    [STORES.MAP_ROTATION_SETTINGS, stableData.mapRotationSettings],
    [STORES.ROUTE_SETTINGS, stableData.routeSettings],
    [STORES.HALL_DEFINITIONS, stableData.hallDefinitions],
    [STORES.HALL_ROUTE_SETTINGS, stableData.hallRouteSettings],
    [STORES.MAP_VIEWPORT_SETTINGS, stableData.mapViewportSettings],
  ]);
  const changedStores = new Set(
    APPLICATION_SNAPSHOT_STORE_NAMES.filter(
      (storeName) =>
        !options.changedStoresOnly ||
        options.migration ||
        (prepareItemRoots &&
          storeName === STORES.EVENT_LISTS &&
          !observation.dayRecords.get(storeName)?.head.authenticatedRoots) ||
        (!dayTarget &&
          dayRecordStores.includes(storeName) &&
          !observation.dayRecords.get(storeName)?.head.authenticatedRoots) ||
        (!dayTarget &&
          storeName === STORES.MAP_DATA &&
          observation.scopeReady.get(storeName) !==
            observation.roots.get(storeName)?.revision) ||
        observation.roots.get(storeName)?.synthetic ||
        !observation.checkpoints.get(storeName) ||
        !(verifiedCommand
          ? semanticEqual(
              observation.snapshot[storeName],
              restorePayloads.get(storeName),
            )
          : storedValuesEqual(
              observation.snapshot[storeName],
              restorePayloads.get(storeName),
              true,
            )),
    ),
  );
  // A confirmed save remains a real write even when its values already match.
  // Keep failure/retry behavior without rewriting large unchanged lists or maps.
  if (changedStores.size === 0) changedStores.add(STORES.DAY_MODES);
  const dayRecordWrites = new Map<StoreName, DayRecordWrite>();
  // Day commands may rewrite one event's sidecar branch; the full payload stays authoritative.
  const daySidecarPayloads = new Map<
    StoreName,
    { before: Record<string, unknown>; after: Record<string, unknown> }
  >();
  for (const storeName of changedStores) {
    if (dayTarget) {
      const before = observation.snapshot[storeName];
      const after = stableData[storeName];
      if (
        !dayRecordStores.includes(storeName) &&
        !(shoppingMove && storeName === STORES.EVENT_LISTS) &&
        !(!shoppingMove && daySidecarStores.includes(storeName)) &&
        !semanticEqual(before, after)
      )
        throw new Error("Day commands cannot modify this store.");
      for (const eventName of new Set([
        ...Object.keys(before),
        ...Object.keys(after),
      ]))
        if (
          eventName !== dayTarget.eventName &&
          !semanticEqual(before[eventName], after[eventName])
        )
          throw new Error("Day commands cannot modify another event.");
      if (!shoppingMove && daySidecarStores.includes(storeName)) {
        // A scoped read holds only target-date children of this sidecar. Reload the
        // complete payload at the same verified revision and patch only those keys.
        const complete = observation.scopeTarget
          ? await readVerifiedSidecarPayload(database, storeName, observation)
          : (observation.snapshot[storeName] as Record<string, unknown>);
        const patched = patchDaySidecarPayload(
          complete,
          before as Record<string, unknown>,
          after as Record<string, unknown>,
          dayTarget,
        );
        if (
          !observation.scopeTarget &&
          !semanticEqual(patched, stableData[storeName])
        )
          throw new Error("Day commands cannot modify another date.");
        daySidecarPayloads.set(storeName, { before: complete, after: patched });
        restorePayloads.set(storeName, patched);
        continue;
      }
    }
    if (
      storeName === STORES.EVENT_LISTS &&
      (prepareItemRoots || observation.dayRecords.has(storeName))
    ) {
      const previous = observation.dayRecords.get(storeName);
      const write = previous
        ? await patchEventListRecordStore(
            previous,
            observation.snapshot.eventLists,
            stableData.eventLists,
          )
        : await partitionDayRecordStore(storeName, stableData.eventLists);
      dayRecordWrites.set(storeName, write);
      restorePayloads.set(storeName, write.state.head);
      continue;
    }
    if (!dayRecordStores.includes(storeName)) continue;
    const state = observation.dayRecords.get(storeName);

    let write: DayRecordWrite;
    if (dayTarget) {
      const eventName = dayTarget.eventName;
      const previous = observation.snapshot[storeName][eventName] as
        | Record<string, unknown>
        | undefined;
      const next = stableData[storeName][eventName] as
        | Record<string, unknown>
        | undefined;
      const consistency = storeName === STORES.EVENT_CONSISTENCY;
      const before = consistency
        ? (previous?.days as Record<string, unknown> | undefined)
        : previous;
      const after = consistency
        ? (next?.days as Record<string, unknown> | undefined)
        : next;
      const changes: Array<{
        path: string[];
        present: boolean;
        value?: unknown;
      }> = [];
      if (!previous && next)
        changes.push({
          path: [],
          present: true,
          value: consistency ? { ...next, days: {} } : {},
        });
      if (previous && !next) changes.push({ path: [], present: false });
      for (const key of new Set([
        ...Object.keys(before ?? {}),
        ...Object.keys(after ?? {}),
      ])) {
        if (semanticEqual(before?.[key], after?.[key])) continue;
        const inTarget = dayScopeDays(dayTarget).some((targetDay) =>
          consistency ||
          storeName === STORES.DAY_MODES ||
          storeName === STORES.EXECUTE_MODE_ITEMS
            ? sameDay(key, targetDay)
            : key.startsWith(MAPLESS_HALL_KEY + ":")
              ? sameDay(key.slice(MAPLESS_HALL_KEY.length + 1), targetDay)
              : normalizeMapDay(key) === normalizeMapDay(targetDay),
        );
        if (!inTarget)
          throw new Error("Day commands cannot modify another date.");
        changes.push({
          path: consistency ? ["days", key] : [key],
          present: Object.prototype.hasOwnProperty.call(after ?? {}, key),
          value: after?.[key],
        });
      }
      if (consistency && previous && next) {
        const outside = (value: Record<string, unknown>) => ({
          ...value,
          days: undefined,
          legacyPending: (
            value.legacyPending as Array<{ sourceDayKey: string | null }>
          ).filter(
            (entry) =>
              entry.sourceDayKey !== null &&
              !matchesScopeDay(dayTarget, entry.sourceDayKey),
          ),
        });
        if (!semanticEqual(outside(previous), outside(next)))
          throw new Error(
            "Day commands cannot modify event-wide consistency settings.",
          );
        if (
          !semanticEqual(
            { ...previous, days: undefined },
            { ...next, days: undefined },
          )
        )
          changes.push({
            path: [],
            present: true,
            value: { ...next, days: {} },
          });
      }
      write = state
        ? await patchDayRecordStore(storeName, state, eventName, changes)
        : await partitionDayRecordStore(
            storeName,
            stableData[storeName] as Record<string, unknown>,
          );
    } else {
      write = await partitionDayRecordStore(
        storeName,
        stableData[storeName] as Record<string, unknown>,
      );
    }
    dayRecordWrites.set(storeName, write);
    restorePayloads.set(storeName, write.state.head);
  }
  const preparedMetadata = new Map<StoreName, StoredPersistenceMetadata>();
  const preparedCheckpoints = new Map<StoreName, PersistenceCheckpoint>();
  await Promise.all(
    APPLICATION_SNAPSHOT_STORE_NAMES.filter((storeName) =>
      changedStores.has(storeName),
    ).map(async (storeName) => {
      const observed = observation.roots.get(storeName);
      if (!observed) {
        throw new Error(`Missing restore observation for ${storeName}.`);
      }
      const metadata = await prepareMetadataForPayload(
        storeName,
        DATA_KEY,
        restorePayloads.get(storeName),
        observed.missing ? null : observed.revision,
      );
      preparedMetadata.set(storeName, metadata);
      preparedCheckpoints.set(
        storeName,
        createNextPersistenceCheckpoint(
          storeName,
          DATA_KEY,
          metadata,
          observation.checkpoints.get(storeName) ?? null,
          observation.runtimeCandidates.filter(
            ({ candidate }) =>
              candidate.storeName === storeName && candidate.key === DATA_KEY,
          ),
        ),
      );
    }),
  );
  const mapPuts = changedStores.has(STORES.MAP_DATA)
    ? buildMapDataPuts(stableMapData)
    : [];
  const mapPutKeys = new Set(mapPuts.map(({ key }) => key));
  const sidecars = new Map<
    StoreName,
    Awaited<ReturnType<typeof prepareSidecarRecords>>
  >();
  // Only the target event's root and children are rebuilt, from the complete payload,
  // so other maps of the same event keep their authenticated records.
  for (const [store, payloads] of daySidecarPayloads)
    sidecars.set(
      store,
      await prepareSidecarRecords(
        store,
        payloads.after,
        observation.scopeReady.get(store) ===
          observation.roots.get(store)?.revision
          ? payloads.before
          : undefined,
      ),
    );
  if (!dayTarget || shoppingMove)
    for (const store of sidecarRecordStores) {
      if (dayRecordWrites.has(store)) continue;
      if (shoppingMove && !changedStores.has(store)) continue;
      if (
        changedStores.has(store) ||
        observation.scopeReady.get(store) !==
          observation.roots.get(store)?.revision
      ) {
        sidecars.set(
          store,
          await prepareSidecarRecords(
            store,
            stableData[store] as Record<string, unknown>,
            observation.scopeReady.get(store) ===
              observation.roots.get(store)?.revision
              ? (observation.snapshot[store] as Record<string, unknown>)
              : undefined,
          ),
        );
      }
    }
  const mapRevision =
    preparedMetadata.get(STORES.MAP_DATA)?.revision ??
    observation.roots.get(STORES.MAP_DATA)!.revision;
  const mapScopeRoots =
    !dayTarget &&
    (changedStores.has(STORES.MAP_DATA) ||
      observation.scopeReady.get(STORES.MAP_DATA) !== mapRevision)
      ? await prepareMapScopeRoots(stableMapData, mapRevision)
      : undefined;
  // An item command saves the map it was planned on. While that map is the
  // private object of a verified complete read of this worker and nothing of
  // the map store is written, the transaction compares the map's revision
  // head and checkpoint, as day commands do, instead of reading every entry.
  const mapHeadOnly =
    verifiedMapHeadOnly &&
    !dayTarget &&
    !!reuseUnchangedMap &&
    !!options.expectedRoots &&
    dayCommandObservations.has(options.expectedRoots) &&
    !!ownedObservation &&
    !ownedObservation.scopeTarget &&
    mapDescriptor?.value === ownedObservation.snapshot.mapData &&
    !changedStores.has(STORES.MAP_DATA) &&
    !mapScopeRoots;

  const nextObservation = (
    nextDayRecords: Map<StoreName, DayRecordState>,
  ): AppDataRestoreObservation => {
    const roots = new Map(observation.roots),
      checkpoints = new Map(observation.checkpoints);
    preparedMetadata.forEach((metadata, store) => {
      // Same root shape as a fresh read, so a cached observation can stand in for one.
      roots.set(
        store,
        store === STORES.MAP_DATA
          ? { ...metadata, missing: Object.keys(stableMapData).length === 0 }
          : metadata,
      );
      checkpoints.set(store, preparedCheckpoints.get(store)!);
    });
    return {
      ...observation,
      roots,
      checkpoints,
      snapshot: stableData,
      scopeReady: new Map([
        ...observation.scopeReady,
        ...[...sidecars.keys()].map(
          (store) =>
            [
              store,
              preparedMetadata.get(store)?.revision ??
                observation.roots.get(store)!.revision,
            ] as const,
        ),
        ...(dayRecordWrites.has(STORES.EVENT_LISTS)
          ? [
              [
                STORES.EVENT_LISTS,
                preparedMetadata.get(STORES.EVENT_LISTS)!.revision,
              ] as const,
            ]
          : []),
        ...(mapScopeRoots ? [[STORES.MAP_DATA, mapRevision] as const] : []),
      ]),
      dayRecords: nextDayRecords,
      consistencyMissing: false,
      mapDataNormalized: true,
      eventGenerations: Object.fromEntries(
        [
          ...new Set([
            ...Object.keys(observation.eventGenerations),
            ...(options.invalidatedEvents ?? []),
          ]),
        ].map((event) => [
          event,
          (recordEntry(observation.eventGenerations, event) ?? 0) +
            (options.invalidatedEvents?.includes(event) ? 1 : 0),
        ]),
      ),
      runtimeCandidates: [],
    };
  };
  // Shopping changes no generation/control records. Its exact durable receipt is
  // prepared before opening a write transaction and remains private until adoption.
  let preparedShoppingRead: ApplicationSnapshotRead | undefined;
  let preparedShoppingObservation: AppDataRestoreObservation | undefined;
  if (shoppingReceipt) {
    if (!shoppingMove || options.migration || options.invalidatedEvents?.length)
      throw new Error(
        "Shopping receipt requires unchanged generation/control records.",
      );
    const nextDayRecords = new Map(observation.dayRecords);
    dayRecordWrites.forEach((write, store) =>
      nextDayRecords.set(store, write.state),
    );
    preparedShoppingObservation = nextObservation(nextDayRecords);
    preparedShoppingRead = prepareObservationRead(
      preparedShoppingObservation,
      true,
    );
  }

  await new Promise<void>((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = openCoordinatedTransaction(
        database,
        [...APPLICATION_SNAPSHOT_STORE_NAMES, STORES.SYNC_QUEUE],
        "readwrite",
      );
    } catch (error) {
      reject(error);
      return;
    }

    let failure: unknown = null;
    const currentPayloads = new Map<StoreName, unknown>();
    const currentMetadata = new Map<StoreName, unknown>();
    const currentCheckpoints = new Map<StoreName, unknown>();
    let currentMapEntries: Record<string, unknown> | null = null;
    const currentDayRecords = new Map<StoreName, Map<string, unknown>>();
    let remainingReads =
      APPLICATION_SNAPSHOT_STORE_NAMES.length * (verifiedCommand ? 2 : 3) +
      3 +
      (verifiedCommand ? 0 : observation.dayRecords.size) -
      (mapHeadOnly ? 1 : 0);
    let currentEventGenerations: unknown;
    let currentJournal: unknown;
    let currentArchive: unknown;
    let writesQueued = false;

    const trackRequest = (request: IDBRequest): void => {
      request.onerror = () => {
        failure =
          failure ??
          request.error ??
          new Error("IndexedDB atomic restore request failed.");
      };
    };

    const abortWith = (error: unknown): void => {
      failure = error;
      try {
        transaction.abort();
      } catch {
        reject(error);
      }
    };

    transaction.oncomplete = () => {
      resolve();
    };

    transaction.onerror = () => {
      failure = failure ?? transaction.error;
    };

    transaction.onabort = () => {
      reject(
        failure ??
          transaction.error ??
          new Error("IndexedDB atomic restore transaction was aborted."),
      );
    };

    const commitIfReady = (): void => {
      remainingReads -= 1;
      if (remainingReads !== 0 || writesQueued) return;
      writesQueued = true;

      try {
        const controlStore = transaction.objectStore(STORES.SYNC_QUEUE);
        if (
          !storedValuesEqual(currentJournal, observation.journal) ||
          !storedValuesEqual(currentArchive, observation.archive)
        )
          throw new PersistenceConflictError(
            "計算後に移行記録が変更されました。",
          );
        if (
          !storedValuesEqual(
            readEventGenerations(currentEventGenerations),
            observation.eventGenerations,
          )
        )
          throw new PersistenceConflictError(
            "計算後にイベントの操作世代が変更されました。",
          );
        if (shoppingMove && verifiedCommand) {
          // Optimistic shopping reads defer all head checks to this transaction.
          // Validate every store before even queueing a sidecar/root/payload put.
          for (const storeName of APPLICATION_SNAPSHOT_STORE_NAMES) {
            const observed = observation.roots.get(storeName);
            const metadata = currentMetadata.get(storeName);
            if (
              !observed ||
              !isStoredPersistenceMetadata(metadata, storeName, DATA_KEY) ||
              !immutableObservedRootFieldsMatch(metadata, observed)
            )
              throw new PersistenceConflictError(
                `${storeName} changed after the cached shopping read.`,
              );
            assertCurrentCheckpointMatchesExpected(
              storeName,
              DATA_KEY,
              currentCheckpoints.get(storeName),
              observation.checkpoints.get(storeName) ?? null,
            );
          }
        }
        if (options.invalidatedEvents?.length) {
          const generations = { ...observation.eventGenerations };
          for (const event of new Set(options.invalidatedEvents)) {
            const generation =
              (Object.prototype.hasOwnProperty.call(generations, event)
                ? generations[event]
                : 0) + 1;
            if (!Number.isSafeInteger(generation))
              throw new Error("イベントの操作世代が上限に達しました。");
            Object.defineProperty(generations, event, {
              value: generation,
              enumerable: true,
              configurable: true,
              writable: true,
            });
          }
          trackRequest(controlStore.put(generations, EVENT_GENERATIONS_KEY));
        }
        if (options.migration) {
          trackRequest(
            controlStore.put(
              {
                kind: "event-shopping-planner-consistency-archive",
                version: 1,
                ...options.migration,
                sourceDigest: migrationDigest,
              },
              CONSISTENCY_ARCHIVE_KEY,
            ),
          );
          trackRequest(
            controlStore.put(
              {
                kind: "event-shopping-planner-consistency-migration",
                version: 1,
                sourceDigest: migrationDigest,
                targetRevision: preparedMetadata.get(STORES.EVENT_CONSISTENCY)!
                  .revision,
              },
              CONSISTENCY_MIGRATION_KEY,
            ),
          );
        }
        for (const [store, sidecar] of sidecars) {
          enqueueSidecarRecords(
            transaction.objectStore(store),
            controlStore,
            store,
            sidecar,
            preparedMetadata.get(store)?.revision ??
              observation.roots.get(store)!.revision,
            trackRequest,
          );
        }
        if (mapScopeRoots)
          enqueueMapScopeRoots(
            controlStore,
            mapScopeRoots,
            mapRevision,
            Object.keys(observation.snapshot.mapData),
            trackRequest,
          );
        for (const [store, write] of dayRecordWrites)
          enqueueDayRootDigests(
            controlStore,
            store,
            write,
            observation.dayRecords.get(store)?.records,
            trackRequest,
          );
        if (dayRecordWrites.has(STORES.EVENT_LISTS))
          trackRequest(
            controlStore.put(
              preparedMetadata.get(STORES.EVENT_LISTS)!.revision,
              scopeReadyKey(STORES.EVENT_LISTS),
            ),
          );
        APPLICATION_SNAPSHOT_STORE_NAMES.forEach((storeName) => {
          const observed = observation.roots.get(storeName);
          if (!observed)
            throw new Error(`Missing restore state for ${storeName}.`);
          const changed = changedStores.has(storeName);
          if (!verifiedCommand && observation.dayRecords.has(storeName))
            assertDayRecordsUnchanged(
              observation.dayRecords.get(storeName)!.records,
              currentDayRecords.get(storeName)!,
            );
          if (verifiedCommand) {
            const metadata = currentMetadata.get(storeName);
            if (
              !shoppingMove &&
              (!isStoredPersistenceMetadata(metadata, storeName, DATA_KEY) ||
                !immutableObservedRootFieldsMatch(metadata, observed))
            )
              throw new PersistenceConflictError(
                `${storeName} changed after the verified command read.`,
              );
            if (changed) {
              if (storeName === STORES.MAP_DATA)
                throw new Error("Day commands cannot modify map geometry.");
              const dayWrite = dayRecordWrites.get(storeName);
              if (dayWrite)
                enqueueDayRecordWrite(
                  transaction.objectStore(storeName),
                  dayWrite,
                  trackRequest,
                );
              else
                trackRequest(
                  transaction
                    .objectStore(storeName)
                    .put(restorePayloads.get(storeName), DATA_KEY),
                );
            }
          } else if (storeName === STORES.MAP_DATA && mapHeadOnly) {
            const metadata = currentMetadata.get(storeName);
            if (
              !isStoredPersistenceMetadata(metadata, storeName, DATA_KEY) ||
              !immutableObservedRootFieldsMatch(metadata, observed)
            )
              throw new PersistenceConflictError(
                "mapData changed after it was last observed.",
              );
          } else if (storeName === STORES.MAP_DATA) {
            const currentEntries = currentMapEntries;
            if (currentEntries === null)
              throw new Error("Missing mapData restore CAS snapshot.");
            const knownKeys = assertCurrentMapMatchesExpected(
              currentEntries,
              currentMetadata.get(storeName),
              observed,
            );
            if (changed) {
              const mapStore = transaction.objectStore(storeName);
              knownKeys.forEach((storageKey) => {
                if (!mapPutKeys.has(storageKey))
                  trackRequest(mapStore.delete(storageKey));
              });
              mapPuts.forEach(({ key, value }) => {
                if (
                  !Object.prototype.hasOwnProperty.call(currentEntries, key) ||
                  !storedValuesEqual(currentEntries[key], value)
                )
                  trackRequest(mapStore.put(value, key));
              });
            }
          } else {
            assertCurrentSnapshotMatchesExpected(
              storeName,
              DATA_KEY,
              currentPayloads.get(storeName),
              currentMetadata.get(storeName),
              observed,
            );
            if (changed) {
              const dayWrite = dayRecordWrites.get(storeName);
              if (dayWrite)
                enqueueDayRecordWrite(
                  transaction.objectStore(storeName),
                  dayWrite,
                  trackRequest,
                );
              else
                trackRequest(
                  transaction
                    .objectStore(storeName)
                    .put(restorePayloads.get(storeName), DATA_KEY),
                );
            }
          }
          if (!(shoppingMove && verifiedCommand))
            assertCurrentCheckpointMatchesExpected(
              storeName,
              DATA_KEY,
              currentCheckpoints.get(storeName),
              observation.checkpoints.get(storeName) ?? null,
            );
          // Unchanged stores are still observed and checked inside this same transaction.
          if (!changed) return;
          const metadata = preparedMetadata.get(storeName);
          const checkpoint = preparedCheckpoints.get(storeName);
          if (!metadata || !checkpoint)
            throw new Error(`Missing prepared state for ${storeName}.`);
          trackRequest(
            controlStore.put(
              metadata,
              createPersistenceMetadataKey(storeName, DATA_KEY),
            ),
          );
          trackRequest(
            controlStore.put(
              checkpoint,
              createPersistenceCheckpointKey(storeName, DATA_KEY),
            ),
          );
        });
      } catch (error) {
        abortWith(error);
      }
    };

    try {
      const controlStore = transaction.objectStore(STORES.SYNC_QUEUE);
      const generationsRead = controlStore.get(EVENT_GENERATIONS_KEY);
      generationsRead.onerror = () => {
        failure = generationsRead.error;
      };
      generationsRead.onsuccess = () => {
        currentEventGenerations = generationsRead.result;
        commitIfReady();
      };
      const journalRead = controlStore.get(CONSISTENCY_MIGRATION_KEY);
      journalRead.onerror = () => {
        failure = journalRead.error;
      };
      journalRead.onsuccess = () => {
        currentJournal = journalRead.result;
        commitIfReady();
      };
      const archiveRead = controlStore.get(CONSISTENCY_ARCHIVE_KEY);
      archiveRead.onerror = () => {
        failure = archiveRead.error;
      };
      archiveRead.onsuccess = () => {
        currentArchive = archiveRead.result;
        commitIfReady();
      };
      APPLICATION_SNAPSHOT_STORE_NAMES.forEach((storeName) => {
        const metadataRequest = controlStore.get(
          createPersistenceMetadataKey(storeName, DATA_KEY),
        );
        metadataRequest.onerror = () => {
          failure = failure ?? metadataRequest.error;
        };
        metadataRequest.onsuccess = () => {
          currentMetadata.set(storeName, metadataRequest.result);
          commitIfReady();
        };
        const checkpointRequest = controlStore.get(
          createPersistenceCheckpointKey(storeName, DATA_KEY),
        );
        checkpointRequest.onerror = () => {
          failure = failure ?? checkpointRequest.error;
        };
        checkpointRequest.onsuccess = () => {
          currentCheckpoints.set(storeName, checkpointRequest.result);
          commitIfReady();
        };

        if (verifiedCommand) return;
        if (observation.dayRecords.has(storeName)) {
          const rows = new Map<string, unknown>();
          const cursorRequest = transaction
            .objectStore(storeName)
            .openCursor(
              IDBKeyRange.bound(
                DAY_RECORD_PREFIX,
                DAY_RECORD_PREFIX + "\uffff",
              ),
            );
          cursorRequest.onerror = () => {
            failure = failure ?? cursorRequest.error;
          };
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (cursor) {
              rows.set(String(cursor.key), cursor.value);
              cursor.continue();
            } else {
              currentDayRecords.set(storeName, rows);
              commitIfReady();
            }
          };
        }
        if (storeName === STORES.MAP_DATA) {
          if (mapHeadOnly) return;
          const mapEntries: Record<string, unknown> = {};
          const mapCursor = transaction.objectStore(storeName).openCursor();
          mapCursor.onerror = () => {
            failure =
              failure ??
              mapCursor.error ??
              new Error("Failed to enumerate mapData during atomic restore.");
          };
          mapCursor.onsuccess = () => {
            const cursor = mapCursor.result;
            if (cursor) {
              mapEntries[String(cursor.key)] = cursor.value;
              cursor.continue();
              return;
            }
            currentMapEntries = mapEntries;
            commitIfReady();
          };
        } else {
          const payloadRequest = transaction
            .objectStore(storeName)
            .get(DATA_KEY);
          payloadRequest.onerror = () => {
            failure = failure ?? payloadRequest.error;
          };
          payloadRequest.onsuccess = () => {
            currentPayloads.set(storeName, payloadRequest.result);
            commitIfReady();
          };
        }
      });
    } catch (error) {
      abortWith(error);
    }
  });

  // The transaction is durable; later failures must never permit a resend.
  try {
    const nextDayRecords = new Map(observation.dayRecords);
    dayRecordWrites.forEach((write, store) =>
      nextDayRecords.set(store, adoptDayRecordWrite(write)),
    );
    preparedMetadata.forEach((metadata, storeName) => {
      const checkpoint = preparedCheckpoints.get(storeName);
      if (!checkpoint) {
        throw new Error(
          `Missing committed restore checkpoint for ${storeName}.`,
        );
      }
      expectedRevisionRoots.set(
        getObservedRootKey(storeName, DATA_KEY),
        storeName === STORES.MAP_DATA
          ? {
              ...metadata,
              missing: Object.keys(stableMapData).length === 0,
            }
          : metadata,
      );
      expectedPersistenceCheckpoints.set(
        getObservedRootKey(storeName, DATA_KEY),
        checkpoint,
      );
    });
    cleanupRuntimeCandidateSnapshots(observation.runtimeCandidates);
    if (!options.migration) {
      verifiedCommandCache = {
        database,
        observation:
          preparedShoppingObservation ?? nextObservation(nextDayRecords),
        fallbackKey: runtimeFallbackKey(),
      };
    } else verifiedCommandCache = undefined;
    if (shoppingReceipt) shoppingReceipt.read = preparedShoppingRead;
  } catch (error) {
    verifiedCommandCache = undefined;
    if (isPersistenceWriteStopReason(error)) throw error;
    throw new PersistenceOutcomeUnknownError(error);
  }
}

/** Compatibility entry point for backup restore callers. */
export const restoreAppDataAtomically = commitApplicationSnapshotAtomically;

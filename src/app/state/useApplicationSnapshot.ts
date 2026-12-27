import type { ShoppingItem } from "../../types/item";
import {
  sameDay,
  existingDayKey,
} from "../../features/consistency/domain/context";
import {
  planShoppingMove,
  shoppingItemIds,
  shoppingExecuteIds,
  shoppingMoveVisitBaseline,
  shoppingMovePlacementBaseline,
  shoppingMoveInitialDayMergeSignature,
  ShoppingPlacementChangedError,
  SHOPPING_PLACEMENT_CHANGED_REASON,
} from "../commands/shoppingMoveMutation";
import type {
  QueueShoppingMovePatch,
  ShoppingMoveCompletion,
} from "../commands/ApplicationSnapshotCommitPort";
import type { ApplicationShoppingMove } from "../ports/PersistenceCommandPort";
import type {
  EventEditGuardPort,
  EventIdentityChange,
} from "../ports/EventEditGuardPort";
import {
  checkedEvents,
  findBlockedEvent,
  findBlockedEventDelete,
  findBlockedEventReplace,
  findBlockedItemChange,
  findBlockedItemStoreChange,
  findBlockedStoreChange,
  type BlockedEdit,
} from "./eventEditGuard";
import {
  isPersistenceWriteStopReason,
  type PersistenceWriteStopReason,
} from "../ports/PersistenceCommandPort";
import { normalizeSnapshotItemOptionalFields } from "../../utils/itemOptionalFields";
import { recordEntry, setOwnValue } from "../../utils/ownRecord";
import {
  registerItemGuardGenerations,
  inheritItemGuardGenerations,
  requiresItemContentGuard,
} from "../../utils/itemContentGuard";
import {
  semanticEqual,
  jsonEqual,
  reuseEqualReferences,
  reuseEqualItemLists,
} from "../../utils/semanticEquality";
import type {
  ApplicationSnapshotCommitContext,
  ApplicationSnapshotGuard,
} from "../commands/ApplicationSnapshotCommitPort";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  startTransition,
  type SetStateAction,
} from "react";
import type {
  PersistenceCommandPort,
  PersistenceSnapshot,
} from "../ports/PersistenceCommandPort";
import type {
  PersistedStateSetters,
  PersistedStateValues,
} from "../../hooks/useIndexedDbPersistence";
import {
  createApplicationMutationCoordinator,
  clonePlanningInput,
  semanticSignature,
  MutationConflictError,
  MutationTargetMissingError,
  CommittedStateApplyError,
  type MutationPlan,
  type MutationChoices,
  type ConfirmationToken,
  type MutationConfirmation,
  type MutationIntent,
  type MutationResult,
} from "../commands/applicationMutationCoordinator";
import {
  applyChangedFields,
  changedFieldConflicts,
  confirmChangedFieldConflicts,
  planProjectedMutation,
  type MutationContext,
} from "../../features/consistency/domain/mutations";
import {
  projectConsistencySnapshot,
  createConsistencySnapshotProjector,
  canReuseProjectedItem,
  inheritProjectedMembership,
} from "../../features/consistency/domain/projection";
import { createEventConsistency } from "../../types/consistency";
import {
  validateSnapshotStructure,
  validateSnapshotReferences,
  createAppBackupFile,
} from "../../utils/appBackup";
import type { BlockDetectionSettings } from "../../types/map";
import {
  applyItemContentEdits,
  collectItemContentEdits,
  isMemoOnlyItemContentEdit,
  type ItemContentEdit,
} from "./itemContentEdits";

import {
  planItemContentMutation,
  type UpdateItemFieldsInput,
} from "./itemFieldMutation";

import {
  collectDayMutation,
  dayMutationStores,
} from "../../features/consistency/domain/dayMutation";
import {
  measureShoppingOperation,
  recordAcceptedShoppingMove,
  recordShoppingMoveUiApply,
} from "../../utils/shoppingPerformance";

import {
  createUnsavedChangesWriter,
  createUnsavedComparisonBudget,
  MAX_UNSAVED_JOURNAL_OPERATIONS,
  canResumeUnsavedSnapshotChanges,
  describeUnsavedSnapshotChanges,
  unsavedSnapshotChanges,
  UNSAVED_JOURNAL_DELAY_MS,
  type UnsavedChangesRecord,
} from "../../utils/unsavedChangesJournal";

export const MEMO_SAVE_DELAY_MS = 300;
export const MEMO_SAVE_MAX_WAIT_MS = 1000;

export const emptyApplicationSnapshot = (): PersistedStateValues => ({
  eventLists: {},
  eventMetadata: {},
  executeModeItems: {},
  dayModes: {},
  mapData: {},
  mapRotationSettings: {},
  mapViewportSettings: {},
  routeSettings: {},
  hallDefinitions: {},
  hallRouteSettings: {},
  eventConsistency: {},
});
const keys = Object.keys(emptyApplicationSnapshot()) as Array<
  keyof PersistedStateValues
>;
function itemContentSignature(lists: PersistenceSnapshot["eventLists"]) {
  return semanticSignature(
    Object.fromEntries(
      Object.entries(lists).map(([event, items]) => [
        event,
        items.map(semanticSignature).sort(),
      ]),
    ),
  );
}
type Batch = {
  id: string;
  context: MutationContext;
  base: PersistenceSnapshot;
  draft: PersistenceSnapshot;
  retainOnConflict?: boolean;
  retryOnFailure?: boolean;
  recoveryReview?: boolean;
  acceptedBase?: PersistenceSnapshot;
  acceptedDraft?: PersistenceSnapshot;
  itemContentEdits?: readonly ItemContentEdit[];
  acceptedItemContentEdits?: readonly ItemContentEdit[];
  blockedItemOperations?: ReadonlySet<string>;
  assertCurrent?: ApplicationSnapshotGuard;
  inputItemIds?: readonly string[];
  shoppingMoves?: readonly ApplicationShoppingMove[];
  shoppingOnly?: boolean;
  shoppingMoveCompletions?: readonly ((
    result: ShoppingMoveCompletion,
  ) => void)[];
  abortedShoppingMoves?: Set<number>;
};
function settleShoppingMoves(
  batch: Batch | undefined,
  result: ShoppingMoveCompletion = {
    status: "aborted",
    reason: SHOPPING_PLACEMENT_CHANGED_REASON,
  },
): void {
  batch?.shoppingMoveCompletions?.forEach((resolve, index) => {
    resolve(
      result.status === "committed" && batch.abortedShoppingMoves?.has(index)
        ? { status: "aborted", reason: SHOPPING_PLACEMENT_CHANGED_REASON }
        : result,
    );
  });
}
function changedSnapshotStores(
  base: PersistenceSnapshot,
  snapshot: PersistenceSnapshot,
) {
  return keys.filter((key) => !jsonEqual(base[key], snapshot[key]));
}
function shouldRetainSetterBatch(
  batch: Batch,
  latest: PersistenceSnapshot,
  plan: MutationPlan,
): boolean {
  // These setters accept ordinary user edits. Definitions, membership and
  // route settings remain proposed operations even within one physical store.
  const acceptedKeys: Array<keyof PersistenceSnapshot> = [
    "eventLists",
    "eventMetadata",
    "executeModeItems",
    "dayModes",
    "mapRotationSettings",
    "mapViewportSettings",
  ];
  return (
    !plan.confirmation?.choices?.some((choice) =>
      choice.id.startsWith("dayMerge:"),
    ) &&
    changedSnapshotStores(batch.base, batch.draft).every((key) =>
      acceptedKeys.includes(key),
    ) &&
    changedSnapshotStores(latest, plan.snapshot).length <= 1
  );
}
function planBatch(
  batch: Batch,
  latest: PersistenceSnapshot,
  choices: MutationChoices = {},
): MutationPlan {
  batch.assertCurrent?.(latest);
  if (batch.shoppingOnly && batch.shoppingMoves?.length) {
    let snapshot = latest;
    let accepted = 0;
    const initialReviews: MutationConfirmation[] = [];
    const invalidatedEvents = new Set<string>();
    batch.shoppingMoves.forEach((move, index) => {
      if (batch.abortedShoppingMoves?.has(index)) return;
      try {
        const planned = planShoppingMove(snapshot, move, choices);
        if (planned.confirmation) initialReviews.push(planned.confirmation);
        snapshot = planned.snapshot;
        planned.invalidatedEvents?.forEach((event) =>
          invalidatedEvents.add(event),
        );
        accepted++;
      } catch (error) {
        if (!(error instanceof ShoppingPlacementChangedError)) throw error;
        batch.abortedShoppingMoves ??= new Set();
        batch.abortedShoppingMoves.add(index);
        batch.shoppingMoveCompletions?.[index]?.({
          status: "aborted",
          reason: error.message,
        });
      }
    });
    if (!accepted && batch.abortedShoppingMoves?.size)
      throw new ShoppingPlacementChangedError();
    batch.acceptedBase = latest;
    batch.acceptedDraft = snapshot;
    return {
      snapshot,
      ...(initialReviews.length
        ? {
            confirmation:
              initialReviews.length === 1
                ? initialReviews[0]
                : {
                    ...initialReviews[0],
                    details: initialReviews.flatMap((review) => review.details),
                    choices: initialReviews.flatMap(
                      (review) => review.choices ?? [],
                    ),
                    comparison: initialReviews.map(
                      (review) => review.comparison,
                    ),
                  },
          }
        : {}),
      invalidatedEvents: [...invalidatedEvents],
      ...(accepted ? {} : { skipCommit: true }),
    };
  }
  if (batch.itemContentEdits)
    return planItemContentMutation(latest, batch.itemContentEdits);
  let shoppingReview: MutationConfirmation | undefined;
  let moveValidation = latest;
  for (const move of batch.shoppingMoves ?? []) {
    const checked = planShoppingMove(moveValidation, move, choices);
    moveValidation = checked.snapshot;
    if (checked.confirmation)
      shoppingReview = shoppingReview
        ? {
            ...shoppingReview,
            details: [
              ...shoppingReview.details,
              ...checked.confirmation.details,
            ],
            comparison: [
              shoppingReview.comparison,
              checked.confirmation.comparison,
            ],
          }
        : checked.confirmation;
  }
  const projected = projectConsistencySnapshot(
    latest,
    batch.context.eventName,
    batch.context.day,
  );
  const changed: Partial<PersistenceSnapshot> = {};
  const mapStores: Array<keyof PersistenceSnapshot> = [
    "mapData",
    "hallDefinitions",
    "hallRouteSettings",
    "routeSettings",
    "mapRotationSettings",
    "mapViewportSettings",
  ];
  for (const key of keys)
    if (!jsonEqual(batch.base[key], batch.draft[key])) {
      for (const event of new Set([
        ...Object.keys(batch.base[key]),
        ...Object.keys(batch.draft[key]),
      ])) {
        if (
          semanticEqual(
            recordEntry(batch.base[key], event),
            recordEntry(batch.draft[key], event),
          )
        )
          continue;
        if (
          recordEntry(batch.base.eventLists, event) !== undefined &&
          recordEntry(batch.draft.eventLists, event) !== undefined &&
          recordEntry(latest.eventLists, event) === undefined
        )
          throw new MutationTargetMissingError();
        if (mapStores.includes(key)) {
          const old = recordEntry(batch.base[key], event) as
            | Record<string, unknown>
            | undefined;
          const desired = recordEntry(batch.draft[key], event) as
            | Record<string, unknown>
            | undefined;
          for (const mapKey of Object.keys(
            recordEntry(batch.base.mapData, event) ?? {},
          ))
            // The existence check comes first: it is cheap, and a map that
            // still exists never needs its whole content compared here.
            if (
              desired?.[mapKey] !== undefined &&
              recordEntry(latest.mapData, event)?.[mapKey] === undefined &&
              semanticSignature(old?.[mapKey]) !==
                semanticSignature(desired[mapKey])
            )
              throw new MutationTargetMissingError();
        }
      }
      Object.assign(changed, {
        [key]: applyChangedFields(
          batch.base[key],
          batch.draft[key],
          projected[key],
          { requireExistingTargets: true },
        ),
      });
    }
  const normalized = normalizeSnapshotItemOptionalFields(
    { ...projected, ...changed },
    projected,
  );
  if (normalized.eventLists !== projected.eventLists)
    changed.eventLists = normalized.eventLists;
  const result = confirmChangedFieldConflicts(
    planProjectedMutation(
      latest,
      changed,
      batch.context,
      choices,
      projected,
      true,
    ),
    changedFieldConflicts(batch.base, batch.draft, projected),
  );
  if (shoppingReview)
    return {
      ...result,
      confirmation: result.confirmation
        ? {
            ...result.confirmation,
            details: [
              ...result.confirmation.details,
              ...shoppingReview.details,
            ],
            comparison: [
              result.confirmation.comparison,
              shoppingReview.comparison,
            ],
          }
        : shoppingReview,
    };
  return result;
}
function acceptedBatchEdits(
  batch: Batch,
): readonly ItemContentEdit[] | undefined {
  const edits = batch.acceptedItemContentEdits ?? batch.itemContentEdits;
  return batch.blockedItemOperations?.size
    ? edits?.filter(
        (edit) =>
          !edit.guard ||
          !batch.blockedItemOperations!.has(edit.guard.operationId),
      )
    : edits;
}
function applyAcceptedBatches(
  source: PersistenceSnapshot,
  batches: Batch[],
  retainedIds: ReadonlySet<string>,
): PersistenceSnapshot {
  let snapshot = source;
  for (const batch of batches) {
    if (!retainedIds.has(batch.id)) continue;
    const itemContentEdits = acceptedBatchEdits(batch);
    const previous = snapshot;
    snapshot = planBatch(
      {
        ...batch,
        itemContentEdits,
        base: batch.acceptedBase ?? batch.base,
        draft: batch.acceptedDraft ?? batch.draft,
      },
      snapshot,
    ).snapshot;
    inheritItemGuardGenerations(previous, snapshot);
  }
  return snapshot;
}
export class MutationCancelledError extends Error {
  constructor() {
    super("操作を取り消しました。");
    this.name = "MutationCancelled";
  }
}
/**
 * The event is read-only in this tab. Nothing was queued or saved, so callers
 * treat it as a cancelled operation; the reason is shown by the edit guard.
 */
export class EventEditBlockedError extends MutationCancelledError {
  constructor(
    readonly eventName: string,
    readonly reason: string,
  ) {
    super();
    this.message = reason;
  }
}
export interface ApplicationSnapshotOptions {
  /** Makes some events read-only in this tab. Read on every edit. */
  editGuard?: EventEditGuardPort;
  /** An event was renamed or deleted and the change is saved. */
  onEventIdentityCommitted?(change: EventIdentityChange): void;
  /**
   * The saved state changed (a save was confirmed, or the stored data was
   * read at start-up). Called inside the save path: it must return at once.
   */
  onSnapshotApplied?(snapshot: PersistenceSnapshot): void;
}

/** Committed state stays separate from accepted edits retained after a save failure. */
export function useApplicationSnapshot(
  persistence: PersistenceCommandPort,
  eventName: string | null,
  day: string,
  options?: ApplicationSnapshotOptions,
) {
  const [raw, setRaw] = useState(emptyApplicationSnapshot);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  // Counts refused edits. A screen that showed the input before it was refused
  // reads the accepted values again when this changes.
  const [refusedEditRevision, setRefusedEditRevision] = useState(0);
  /** Reports a refused edit and returns the error callers may throw. */
  const refuseEdit = useCallback((edit: BlockedEdit): EventEditBlockedError => {
    setRefusedEditRevision((revision) => revision + 1);
    try {
      optionsRef.current?.editGuard?.onEditBlocked?.(
        edit.eventName,
        edit.reason,
      );
    } catch {
      // The edit stays refused even if the notice cannot be shown.
    }
    return new EventEditBlockedError(edit.eventName, edit.reason);
  }, []);
  const projectForDisplay = useMemo(createConsistencySnapshotProjector, []);
  const rawRef = useRef(raw);
  const readGuardGenerations = useRef<() => Readonly<Record<string, number>>>(
    () => ({}),
  );
  const contextRef = useRef<MutationContext>({ eventName, day });
  contextRef.current = { eventName, day };
  const handlers = useRef<{
    drain(): Promise<void>;
    stopWrites?(reason: PersistenceWriteStopReason): void;
    observeSnapshot?(
      snapshot: PersistedStateValues,
      base: PersistedStateValues,
      options?: { immediate?: boolean },
    ): Promise<void>;
    applied(snapshot: PersistedStateValues, events: string[]): void;
  }>({
    drain: async () => {},
    applied: (_snapshot: PersistedStateValues, _events: string[]) => {},
  });
  const writeStopReason = useRef<PersistenceWriteStopReason>();
  const terminalCleanupRef = useRef<
    (reason: PersistenceWriteStopReason) => void
  >(() => {});
  const confirmationWork = useRef(0);
  const pendingMutationListeners = useRef(new Map<string, Set<() => void>>());
  const notifyPendingMutationState = useCallback((id?: string) => {
    if (!pendingMutationListeners.current.size) return;
    const notify = (listener: () => void) => {
      try {
        listener();
      } catch (error) {
        console.error("Mutation pending-state subscriber failed.", error);
      }
    };
    if (id !== undefined) {
      const listeners = pendingMutationListeners.current.get(id);
      if (listeners) for (const listener of listeners) notify(listener);
    } else {
      for (const listeners of pendingMutationListeners.current.values())
        for (const listener of listeners) notify(listener);
    }
  }, []);
  const subscribePendingMutationState = useCallback(
    (id: string, listener: () => void): (() => void) => {
      const listeners = pendingMutationListeners.current.get(id) ?? new Set();
      listeners.add(listener);
      pendingMutationListeners.current.set(id, listeners);
      return () => {
        listeners.delete(listener);
        if (
          !listeners.size &&
          pendingMutationListeners.current.get(id) === listeners
        )
          pendingMutationListeners.current.delete(id);
      };
    },
    [],
  );
  const [requiresReload, setRequiresReload] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingChoices, setPendingChoices] = useState(0);
  const [pendingConfirmations, setPendingConfirmations] = useState(0);
  const [confirmations, setConfirmations] = useState<
    Array<{ token: ConfirmationToken; confirmation: MutationConfirmation }>
  >([]);
  const resolvers = useRef(
    new Map<
      string,
      {
        resolve(snapshot: PersistenceSnapshot): void;
        reject(error: unknown): void;
      }
    >(),
  );
  const sequence = useRef(0);
  const unsavedJournal = useMemo(
    () => createUnsavedChangesWriter("application"),
    [],
  );
  const [unsavedJournalFailed, setUnsavedJournalFailed] = useState(false);
  const plannedRecoveries = useRef(
    new Map<
      string,
      { base: PersistenceSnapshot; draft: PersistenceSnapshot }
    >(),
  );
  const renderedGenerations = useRef<Record<string, number>>({});
  const draft = useRef<Batch | null>(null);
  const flushDraftRef = useRef(() => {});
  const submitted = useRef<Batch[]>([]);
  const memoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const memoMaxWaitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [itemDraftRevision, setItemDraftRevision] = useState(0);
  const previewRef = useRef<PersistenceSnapshot>(raw);
  const suspended = useRef(new Set<string>());
  const retained = useRef(new Set<string>());
  const [retainedOperationIds, setRetainedOperationIds] = useState<string[]>(
    [],
  );
  const [retryableFailures, setRetryableFailures] = useState<string[]>([]);
  const precedingBatches = useCallback((id: string) => {
    const index = submitted.current.findIndex((batch) => batch.id === id);
    return index < 0 ? submitted.current : submitted.current.slice(0, index);
  }, []);
  const itemContentOverlayCache = useRef<{
    source: PersistenceSnapshot;
    edits: readonly (readonly ItemContentEdit[])[];
    generations: Readonly<Record<string, number>>;
    value: PersistenceSnapshot;
  }>();
  const overlayPendingItemContent = useCallback(
    (snapshot: PersistenceSnapshot) => {
      registerItemGuardGenerations(snapshot, readGuardGenerations.current());
      const edits = [
        ...submitted.current,
        ...(draft.current ? [draft.current] : []),
      ]
        .filter(
          (batch) =>
            !retained.current.has(batch.id) && !suspended.current.has(batch.id),
        )
        .flatMap((batch) =>
          acceptedBatchEdits(batch)?.length ? [acceptedBatchEdits(batch)!] : [],
        );
      const cached = itemContentOverlayCache.current;
      if (
        cached?.source === snapshot &&
        cached.generations === readGuardGenerations.current() &&
        cached.edits.length === edits.length &&
        edits.every((edit, index) => edit === cached.edits[index])
      )
        return cached.value;
      const value = applyItemContentEdits(snapshot, edits.flat());
      itemContentOverlayCache.current = {
        source: snapshot,
        edits,
        value,
        generations: readGuardGenerations.current(),
      };
      return value;
    },
    [],
  );
  const readAcceptedSnapshot = useCallback(
    () =>
      overlayPendingItemContent(
        applyAcceptedBatches(
          rawRef.current,
          submitted.current,
          retained.current,
        ),
      ),
    [overlayPendingItemContent],
  );
  const releasePending = useCallback((id: string) => {
    if (suspended.current.delete(id))
      setRetryableFailures([...suspended.current]);
    if (retained.current.delete(id))
      setRetainedOperationIds([...retained.current]);
  }, []);
  const coordinator = useMemo(
    () =>
      createApplicationMutationCoordinator({
        onPendingStateChanged: notifyPendingMutationState,
        onApplyLifecycle: recordShoppingMoveUiApply,
        readCurrent: () => rawRef.current,
        readExportCurrent: readAcceptedSnapshot,
        readMutationCurrent: (snapshot, id) =>
          applyAcceptedBatches(
            snapshot,
            precedingBatches(id),
            retained.current,
          ),
        hasPendingAcceptedChanges: (id) =>
          precedingBatches(id).some((batch) => retained.current.has(batch.id)),
        drain: () => handlers.current.drain(),
        readDurable: () => persistence.readApplicationSnapshot(),
        readDayDurable: persistence.readDayApplicationSnapshot,
        commitDaySnapshot: persistence.commitDayApplicationSnapshot,
        commitItemContentEdits: persistence.commitItemContentEdits,
        commitDayMutation: persistence.commitDayMutation,
        commitShoppingMove: persistence.commitShoppingMove,
        createBackupFile: async (base, accepted) => {
          if (!persistence.createBackupFile) {
            if (writeStopReason.current) throw writeStopReason.current;
            return createAppBackupFile(accepted);
          }
          const changes = keys.flatMap((store) => {
            if (base[store] === accepted[store]) return [];
            return [
              ...new Set([
                ...Object.keys(base[store]),
                ...Object.keys(accepted[store]),
              ]),
            ]
              .filter(
                (eventName) =>
                  !semanticEqual(
                    recordEntry(base[store], eventName),
                    recordEntry(accepted[store], eventName),
                  ),
              )
              .map((eventName) => ({
                store,
                eventName,
                baseline: recordEntry(base[store], eventName),
                desired: recordEntry(accepted[store], eventName),
              }));
          });
          const guardedItemEdits = [
            ...submitted.current,
            ...(draft.current ? [draft.current] : []),
          ]
            .flatMap(
              (batch) =>
                batch.acceptedItemContentEdits ?? batch.itemContentEdits ?? [],
            )
            .filter(requiresItemContentGuard);
          return persistence.createBackupFile(
            changes,
            () => (guardedItemEdits.length ? readAcceptedSnapshot() : accepted),
            guardedItemEdits,
          );
        },
        commit: async (snapshot, expectedRoots, base, invalidatedEvents) => {
          const errors = persistence.commitItemContentEdits
            ? []
            : [
                ...validateSnapshotStructure(snapshot),
                ...validateSnapshotReferences(snapshot),
              ];
          if (errors.length) throw new Error(errors.join("\n"));
          const changedStores = changedSnapshotStores(base, snapshot);
          // Decide after reference repair: saved visit lists/routes make an
          // execution reorder a multi-store mutation, even with one setter.
          if (
            !invalidatedEvents?.length &&
            changedStores.length === 1 &&
            (changedStores[0] === "executeModeItems" ||
              (changedStores[0] === "eventLists" &&
                itemContentSignature(base.eventLists) ===
                  itemContentSignature(snapshot.eventLists))) &&
            handlers.current.observeSnapshot
          ) {
            await handlers.current.observeSnapshot(
              snapshot as unknown as PersistedStateValues,
              base as unknown as PersistedStateValues,
              // Sorting only reorders the list: save it without the debounce
              // wait. Visit-list reorders keep their existing timing.
              { immediate: changedStores[0] === "eventLists" },
            );
            // Other stores may have changed in another tab during debounce.
            // Adopt their latest durable values without writing them back.
            try {
              Object.assign(
                snapshot,
                (await persistence.readApplicationSnapshot()).snapshot,
              );
            } catch (error) {
              throw new CommittedStateApplyError(error);
            }
          } else
            await persistence.commitApplicationSnapshotAtomically(snapshot, {
              expectedRoots,
              changedStoresOnly: true,
              // `base` is the snapshot read with `expectedRoots`; unchanged
              // stores (usually the large map) need not cross the worker.
              unchangedStores: keys.filter(
                (key) => !changedStores.includes(key),
              ),
              ...(invalidatedEvents?.length ? { invalidatedEvents } : {}),
            });
        },
        apply: (snapshot, events) => {
          rawRef.current = reuseEqualReferences(
            rawRef.current,
            snapshot as unknown as PersistedStateValues,
          );
          registerItemGuardGenerations(
            rawRef.current,
            readGuardGenerations.current(),
          );
          persistence.adoptCommittedSnapshot?.(rawRef.current);
          setRaw(rawRef.current);
          handlers.current.applied(rawRef.current, events);
          try {
            optionsRef.current?.onSnapshotApplied?.(
              rawRef.current as unknown as PersistenceSnapshot,
            );
          } catch {
            // The save is complete whatever the observer does.
          }
        },
        onApplyFailure: (error) => {
          if (writeStopReason.current) return;
          writeStopReason.current = error;
          // Register every writer before React can render or any request is cleaned up.
          persistence.stopWrites?.(error);
          handlers.current.stopWrites?.(error);
          setRequiresReload(true);
          setFailure(error.message);
          terminalCleanupRef.current(error);
        },
        onEventIdentityCommitted: (change) =>
          optionsRef.current?.onEventIdentityCommitted?.(change),
        onExpired: (ids) => {
          const expired = new Set(ids);
          submitted.current
            .filter((batch) => expired.has(batch.id))
            .forEach((batch) => settleShoppingMoves(batch));
          submitted.current = submitted.current.filter(
            (batch) => !expired.has(batch.id),
          );
          for (const id of ids) {
            plannedRecoveries.current.delete(id);
            releasePending(id);
            resolvers.current.get(id)?.reject(new MutationCancelledError());
            resolvers.current.delete(id);
          }
          setConfirmations((current) =>
            current.filter((entry) => !expired.has(entry.token.operationId)),
          );
          setPendingCount(resolvers.current.size);
        },
      }),
    [
      persistence,
      precedingBatches,
      readAcceptedSnapshot,
      releasePending,
      notifyPendingMutationState,
    ],
  );
  readGuardGenerations.current = coordinator.durableEventGenerations;
  registerItemGuardGenerations(rawRef.current, readGuardGenerations.current());
  renderedGenerations.current = Object.fromEntries(
    [
      ...Object.keys(renderedGenerations.current),
      ...Object.keys(raw.eventLists),
      ...(eventName ? [eventName] : []),
    ].map((name) => [name, coordinator.generation(name)]),
  );
  const previewInputs = useRef<{
    raw: PersistenceSnapshot;
    eventName: string | null;
    day: string;
  }>();
  const rebuildPreview = useCallback(
    (force = true) => {
      const context = contextRef.current;
      if (
        !force &&
        previewInputs.current?.raw === rawRef.current &&
        previewInputs.current.eventName === context.eventName &&
        previewInputs.current.day === context.day
      )
        return;
      let next = projectForDisplay(
        rawRef.current,
        contextRef.current.eventName,
        contextRef.current.day,
      );
      for (const batch of [
        ...submitted.current,
        ...(draft.current ? [draft.current] : []),
      ]) {
        if (suspended.current.has(batch.id) && !retained.current.has(batch.id))
          continue;
        next = batch.itemContentEdits
          ? applyItemContentEdits(next, acceptedBatchEdits(batch) ?? [])
          : (applyChangedFields(
              batch.acceptedBase ?? batch.base,
              batch.acceptedDraft ?? batch.draft,
              next,
            ) as PersistenceSnapshot);
        if (!batch.itemContentEdits) {
          const prepared = batch.acceptedDraft ?? batch.draft;
          for (const [eventName, eventItems] of Object.entries(
            next.eventLists,
          )) {
            if (eventItems === recordEntry(prepared.eventLists, eventName))
              continue;
            // A quantity/priority/order overlay does not change hall resolution.
            // Never carry metadata across a map, definition or assignment edit.
            if (
              recordEntry(next.mapData, eventName) !==
                recordEntry(prepared.mapData, eventName) ||
              recordEntry(next.hallDefinitions, eventName) !==
                recordEntry(prepared.hallDefinitions, eventName) ||
              recordEntry(next.eventConsistency, eventName) !==
                recordEntry(prepared.eventConsistency, eventName)
            )
              continue;
            const preparedById = new Map(
              (
                (recordEntry(prepared.eventLists, eventName) ??
                  []) as ShoppingItem[]
              ).map((item) => [item.id, item]),
            );
            for (const item of eventItems as ShoppingItem[]) {
              const before = preparedById.get(item.id);
              if (before) inheritProjectedMembership(before, item);
            }
          }
        }
      }
      previewRef.current = next;
      previewInputs.current = { raw: rawRef.current, ...context };
    },
    [projectForDisplay],
  );
  // Do not replace a synchronously accepted draft with an older render.
  rebuildPreview(false);
  const handleResult = useCallback(
    (id: string, result: MutationResult) => {
      if (!resolvers.current.has(id)) return;
      if (result.status === "confirmation-required") {
        setConfirmations((current) => [
          ...current.filter((entry) => entry.token.operationId !== id),
          { token: result.token, confirmation: result.confirmation },
        ]);
        return;
      }
      setConfirmations((current) =>
        current.filter((entry) => entry.token.operationId !== id),
      );
      if (result.status === "committed") {
        const index = submitted.current.findIndex((batch) => batch.id === id);
        const committed = submitted.current[index];
        if (committed) {
          // A newer saved edit wins in the display. Keep the original intent
          // unchanged so retry still compares it with the latest durable values.
          for (const earlier of submitted.current.slice(0, index)) {
            if (!retained.current.has(earlier.id)) continue;
            if (earlier.itemContentEdits && committed.itemContentEdits) {
              earlier.acceptedItemContentEdits = (
                earlier.acceptedItemContentEdits ?? earlier.itemContentEdits
              ).flatMap((edit) => {
                const overwritten = new Set(
                  committed
                    .itemContentEdits!.filter(
                      (next) =>
                        next.eventName === edit.eventName &&
                        next.itemId === edit.itemId,
                    )
                    .flatMap((next) => Object.keys(next.fields)),
                );
                const fields = Object.fromEntries(
                  Object.entries(edit.fields).filter(
                    ([key]) => !overwritten.has(key),
                  ),
                );
                const limitedPurchase = [
                  "quantity",
                  "purchaseStatus",
                  "limitedPurchasedQuantity",
                ].some((key) => overwritten.has(key))
                  ? undefined
                  : edit.limitedPurchase;
                return Object.keys(fields).length || limitedPurchase
                  ? [{ ...edit, fields, limitedPurchase }]
                  : [];
              });
            }
            earlier.acceptedBase = applyChangedFields(
              committed.base,
              committed.draft,
              earlier.acceptedBase ?? earlier.base,
            ) as PersistenceSnapshot;
            earlier.acceptedDraft = applyChangedFields(
              committed.base,
              committed.draft,
              earlier.acceptedDraft ?? earlier.draft,
            ) as PersistenceSnapshot;
          }
          if (retained.current.size)
            setRetainedOperationIds([...retained.current]);
        }
      }
      settleShoppingMoves(
        submitted.current.find((batch) => batch.id === id),
        result.status === "committed"
          ? { status: "committed" }
          : result.status === "cancelled"
            ? { status: "cancelled" }
            : {
                status: "aborted",
                reason:
                  "確認が無効になったため移動を中止しました。現在の内容を確認してやり直してください。",
              },
      );
      plannedRecoveries.current.delete(id);
      releasePending(id);
      submitted.current = submitted.current.filter((batch) => batch.id !== id);
      rebuildPreview();
      const resolver = resolvers.current.get(id);
      resolvers.current.delete(id);
      if (result.status === "committed") resolver?.resolve(result.snapshot);
      else resolver?.reject(new MutationCancelledError());
      setPendingCount(resolvers.current.size);
    },
    [rebuildPreview, releasePending],
  );
  terminalCleanupRef.current = (reason) => {
    if (memoSaveTimer.current !== null) clearTimeout(memoSaveTimer.current);
    if (memoMaxWaitTimer.current !== null)
      clearTimeout(memoMaxWaitTimer.current);
    memoSaveTimer.current = null;
    memoMaxWaitTimer.current = null;
    const batches = [
      ...submitted.current,
      ...(draft.current ? [draft.current] : []),
    ];
    draft.current = null;
    submitted.current = batches.filter((batch) => {
      if (batch.retryOnFailure && batch.retainOnConflict === undefined) {
        try {
          batch.retainOnConflict = shouldRetainSetterBatch(
            batch,
            rawRef.current,
            planBatch(batch, rawRef.current),
          );
        } catch {
          batch.retainOnConflict = false;
        }
      }
      const accepted = !!batch.itemContentEdits || !!batch.retainOnConflict;
      if (accepted) retained.current.add(batch.id);
      else retained.current.delete(batch.id);
      return accepted;
    });
    suspended.current.clear();
    batches.forEach((batch) =>
      settleShoppingMoves(batch, { status: "aborted", reason: reason.message }),
    );
    for (const resolver of resolvers.current.values()) resolver.reject(reason);
    resolvers.current.clear();
    setConfirmations([]);
    setPendingCount(0);
    setPendingChoices(0);
    setPendingConfirmations(0);
    setRetryableFailures([]);
    setRetainedOperationIds([...retained.current]);
    rebuildPreview();
    setItemDraftRevision((revision) => revision + 1);
  };
  const stopWrites = useCallback(
    (reason: PersistenceWriteStopReason) => {
      coordinator.stopWrites(reason);
    },
    [coordinator],
  );
  useEffect(() => {
    const release = persistence.onWritesStopped?.(stopWrites);
    const reason = persistence.getWriteStopReason?.();
    if (reason) stopWrites(reason);
    return release;
  }, [persistence, stopWrites]);
  const fail = useCallback(
    (id: string, error: unknown) => {
      if (isPersistenceWriteStopReason(error)) {
        stopWrites(error);
        return;
      }
      if (!resolvers.current.has(id)) return;
      const batch = submitted.current.find((entry) => entry.id === id);
      if (batch?.retryOnFailure && batch.retainOnConflict === undefined) {
        // A failed drain can precede planning. Preserve accepted single-store
        // edits, but keep a related operation's proposed values out of exports.
        try {
          batch.retainOnConflict = shouldRetainSetterBatch(
            batch,
            rawRef.current,
            planBatch(batch, rawRef.current),
          );
        } catch {
          batch.retainOnConflict = false;
        }
      }
      if (
        error instanceof MutationConflictError ||
        ((batch?.retainOnConflict || batch?.retryOnFailure) &&
          !(error instanceof MutationCancelledError) &&
          !(error instanceof MutationTargetMissingError) &&
          !(error instanceof ShoppingPlacementChangedError) &&
          !(error instanceof CommittedStateApplyError))
      ) {
        suspended.current.add(id);

        if (batch?.retainOnConflict && !retained.current.has(id)) {
          retained.current.add(id);
          setRetainedOperationIds([...retained.current]);
        }
        setRetryableFailures([...suspended.current]);
        if (!(error instanceof MutationConflictError))
          setFailure(
            error instanceof Error ? error.message : "保存に失敗しました。",
          );
        setConfirmations((current) =>
          current.filter((entry) => entry.token.operationId !== id),
        );
        rebuildPreview();
        return;
      }
      settleShoppingMoves(batch, {
        status: "aborted",
        reason:
          error instanceof Error
            ? error.message
            : SHOPPING_PLACEMENT_CHANGED_REASON,
      });
      coordinator.discard(id);
      plannedRecoveries.current.delete(id);
      releasePending(id);
      submitted.current = submitted.current.filter((batch) => batch.id !== id);
      setConfirmations((current) =>
        current.filter((entry) => entry.token.operationId !== id),
      );
      rebuildPreview();
      resolvers.current.get(id)?.reject(error);
      resolvers.current.delete(id);
      setPendingCount(resolvers.current.size);
      if (
        !(error instanceof MutationCancelledError) &&
        !(error instanceof ShoppingPlacementChangedError)
      )
        setFailure(
          error instanceof Error ? error.message : "保存に失敗しました。",
        );
    },
    [coordinator, rebuildPreview, releasePending, stopWrites],
  );
  const requestAccepted = useCallback(
    (
      intent: Omit<MutationIntent, "id"> & { id?: string },
    ): Promise<PersistenceSnapshot> => {
      if (writeStopReason.current)
        return Promise.reject(writeStopReason.current);
      // A setter accepted in this turn must enter the queue before this command.
      flushDraftRef.current();
      const id = intent.id ?? `application:${++sequence.current}`;
      const acceptedContext = { ...contextRef.current };
      const finishSave = measureShoppingOperation("item-command", "save");
      const result = new Promise<PersistenceSnapshot>((resolve, reject) => {
        resolvers.current.set(id, { resolve, reject });
      });
      setPendingCount(resolvers.current.size);
      void coordinator
        .request({
          ...intent,
          id,
          plan: (snapshot, choices) => {
            // The retained overlay keeps its own copy of everything the
            // planner may modify in place. Day maps are immutable geometry
            // (planners replace one, never write into one), so both copies
            // share them with the read instead of copying every cell.
            const base = intent.retainOnConflict
              ? projectConsistencySnapshot(
                  clonePlanningInput(snapshot),
                  acceptedContext.eventName,
                  acceptedContext.day,
                )
              : null;
            const plan = intent.plan(snapshot, choices);
            plannedRecoveries.current.set(id, {
              base: rawRef.current,
              draft: plan.snapshot,
            });
            if (
              base &&
              !plan.confirmation?.choices?.some((choice) =>
                choice.id.startsWith("dayMerge:"),
              ) &&
              !submitted.current.some((batch) => batch.id === id)
            ) {
              submitted.current.push({
                id,
                context: acceptedContext,
                base,
                draft: projectConsistencySnapshot(
                  clonePlanningInput(plan.snapshot),
                  acceptedContext.eventName,
                  acceptedContext.day,
                ),
                retainOnConflict: true,
              });
              rebuildPreview();
            }
            return plan;
          },
          expectedGenerations:
            intent.expectedGenerations ??
            Object.fromEntries(
              intent.events.map((name) => [
                name,
                recordEntry(renderedGenerations.current, name) ?? 0,
              ]),
            ),
        })
        .then(
          (result) => {
            if (result.status === "committed") finishSave();
            handleResult(id, result);
          },
          (error) => fail(id, error),
        );
      return result;
    },
    [coordinator, handleResult, fail, rebuildPreview],
  );
  /**
   * Commands enter here. A command that names a read-only event, or that
   * replaces or deletes an event the guard does not let be replaced as a whole
   * or deleted, is refused
   * before anything is queued. Setter batches are checked where the edit is
   * made (per store) and go to `requestAccepted` directly.
   */
  const request = useCallback(
    (
      intent: Omit<MutationIntent, "id"> & { id?: string },
    ): Promise<PersistenceSnapshot> => {
      const guard = optionsRef.current?.editGuard;
      const blocked =
        findBlockedEvent(guard, intent.events) ??
        findBlockedEventReplace(guard, intent.replacesEvents) ??
        findBlockedEventDelete(guard, intent.deletesEvents);
      if (blocked) return Promise.reject(refuseEdit(blocked));
      // Empty unless an event limits the changes of its items (sharing).
      const checked = checkedEvents(guard, intent.events);
      if (!checked.length) return requestAccepted(intent);
      return requestAccepted({
        ...intent,
        plan: (snapshot, choices) => {
          // The planner may write into its input: the items are kept aside.
          const before = checked.map(
            (name) =>
              [
                name,
                structuredClone(recordEntry(snapshot.eventLists, name)),
              ] as const,
          );
          const plan = intent.plan(snapshot, choices);
          for (const [name, items] of before) {
            const refused = findBlockedItemChange(
              guard,
              name,
              items as ShoppingItem[] | undefined,
              recordEntry(plan.snapshot.eventLists, name) as
                | ShoppingItem[]
                | undefined,
            );
            if (refused) throw refuseEdit(refused);
          }
          return plan;
        },
      });
    },
    [refuseEdit, requestAccepted],
  );
  /**
   * A change that did not come from the user (`ExternalItemChangePort`). It
   * takes the same queue as every other change and nothing else of a user's
   * command: no pending count, no failure notice, no confirmation.
   */
  const externalSequence = useRef(0);
  const requestExternal = useCallback(
    async (
      events: readonly string[],
      plan: (snapshot: PersistenceSnapshot) => MutationPlan,
    ): Promise<void> => {
      if (writeStopReason.current) throw writeStopReason.current;
      const id = `external:${++externalSequence.current}`;
      let skipped = false;
      const result = await coordinator.request({
        id,
        events: [...events],
        plan: (snapshot) => {
          const planned = plan(snapshot);
          skipped = planned.skipCommit === true;
          return planned;
        },
      });
      if (result.status === "committed" || skipped) return;
      if (result.status === "confirmation-required") coordinator.discard(id);
      throw new MutationCancelledError();
    },
    [coordinator],
  );
  const submitBatch = useCallback(
    (batch: Batch) => {
      if (batch.itemContentEdits) batch.retainOnConflict = true;
      submitted.current.push(batch);
      const events =
        batch.shoppingOnly && batch.shoppingMoves?.length === 1
          ? [batch.shoppingMoves[0].eventName]
          : batch.itemContentEdits
            ? [...new Set(batch.itemContentEdits.map((edit) => edit.eventName))]
            : [
                ...new Set(
                  keys.flatMap((key) => [
                    ...Object.keys(batch.base[key]),
                    ...Object.keys(batch.draft[key]),
                  ]),
                ),
              ].filter((name) =>
                keys.some(
                  (key) =>
                    !jsonEqual(
                      recordEntry(batch.base[key], name),
                      recordEntry(batch.draft[key], name),
                    ),
                ),
              );
      return requestAccepted({
        id: batch.id,
        events,
        itemContentEdits: batch.itemContentEdits,
        shoppingMove:
          batch.shoppingOnly && batch.shoppingMoves?.length === 1
            ? batch.shoppingMoves[0]
            : undefined,
        // Snapshot guards must run in the planner, including on CAS retries.
        dayMutation:
          batch.recoveryReview ||
          batch.assertCurrent ||
          batch.shoppingMoves?.length
            ? undefined
            : collectDayMutation(
                batch.base,
                batch.draft,
                batch.context.eventName,
                batch.context.day,
                batch.context.routeDays,
              ),
        plan: (latest, choices) => {
          const plan = planBatch(batch, latest, choices);
          if (batch.recoveryReview && !plan.confirmation) {
            plan.confirmation = {
              title: "未保存操作の再開を確認",
              details: [
                "離脱前の変更を現在の保存データと照合しました。内容を確認してから保存してください。",
                ...describeUnsavedSnapshotChanges(
                  unsavedSnapshotChanges(latest, plan.snapshot),
                ),
              ],
              comparison: unsavedSnapshotChanges(latest, plan.snapshot),
            };
          }
          if (batch.itemContentEdits) {
            const blocked = new Set(
              plan.invalidItemContentEdits?.flatMap((edit) =>
                edit.guard ? [edit.guard.operationId] : [],
              ),
            );
            if (
              JSON.stringify([...(batch.blockedItemOperations ?? [])]) !==
              JSON.stringify([...blocked])
            ) {
              batch.blockedItemOperations = blocked;
              rebuildPreview();
              setItemDraftRevision((revision) => revision + 1);
            }
          }
          // Reference repair can turn one setter into a multi-store operation.
          // Only standalone setter edits are accepted before a successful save.
          if (batch.retryOnFailure && !batch.itemContentEdits)
            batch.retainOnConflict = shouldRetainSetterBatch(
              batch,
              latest,
              plan,
            );
          return plan;
        },
      });
    },
    [requestAccepted, rebuildPreview],
  );
  const flushDraft = useCallback(() => {
    if (writeStopReason.current) return;
    if (memoSaveTimer.current !== null) clearTimeout(memoSaveTimer.current);
    if (memoMaxWaitTimer.current !== null)
      clearTimeout(memoMaxWaitTimer.current);
    memoSaveTimer.current = null;
    memoMaxWaitTimer.current = null;
    const batch = draft.current;
    if (!batch) return;
    draft.current = null;
    void submitBatch(batch).catch(() => {});
  }, [submitBatch]);
  flushDraftRef.current = flushDraft;
  const setters = useMemo(
    () =>
      Object.fromEntries(
        keys.map((key) => [
          `set${key[0].toUpperCase()}${key.slice(1)}`,
          (action: SetStateAction<PersistedStateValues[typeof key]>) => {
            if (writeStopReason.current) return;
            if (draft.current?.shoppingOnly) flushDraft();
            const previous = (draft.current?.draft ?? previewRef.current)[key];
            // React state updaters are immutable. Preserve all untouched date branches
            // for day commands instead of cloning historical visits and route settings.
            // Map geometry is immutable as well: an updater replaces a day map
            // (or its blocks) and keeps the untouched cells by reference, so the
            // later comparisons do not walk every cell.
            const current =
              key === "mapData" ||
              (dayMutationStores as readonly string[]).includes(key)
                ? previous
                : structuredClone(previous);
            const next =
              typeof action === "function"
                ? (action as (value: typeof current) => typeof current)(current)
                : action;
            const blocked = findBlockedStoreChange(
              optionsRef.current?.editGuard,
              key,
              previous,
              next,
              semanticEqual,
            );
            const refused =
              blocked ??
              (key === "eventLists"
                ? findBlockedItemStoreChange(
                    optionsRef.current?.editGuard,
                    previous,
                    next,
                  )
                : null);
            if (refused) {
              refuseEdit(refused);
              return previous;
            }
            // Submit accepted memo input before combining it with a structural proposal.
            if (
              draft.current &&
              isMemoOnlyItemContentEdit(draft.current.itemContentEdits) &&
              collectItemContentEdits(draft.current.base, {
                ...draft.current.draft,
                [key]: next,
              }) === undefined
            ) {
              flushDraft();
            }
            if (!draft.current) {
              const base = previewRef.current;
              draft.current = {
                id: `application:${++sequence.current}`,
                context: { ...contextRef.current },
                base,
                draft: { ...base },
                retryOnFailure: true,
              };
            }

            draft.current.shoppingOnly = false;
            Object.assign(draft.current.draft, { [key]: next });
            draft.current.itemContentEdits = collectItemContentEdits(
              draft.current.base,
              draft.current.draft,
            );
            rebuildPreview();
            if (isMemoOnlyItemContentEdit(draft.current.itemContentEdits)) {
              // Keep the input urgent while the shared list catches up.
              startTransition(() =>
                setItemDraftRevision((revision) => revision + 1),
              );
              if (memoSaveTimer.current !== null)
                clearTimeout(memoSaveTimer.current);
              memoSaveTimer.current = setTimeout(
                flushDraft,
                MEMO_SAVE_DELAY_MS,
              );
              memoMaxWaitTimer.current ??= setTimeout(
                flushDraft,
                MEMO_SAVE_MAX_WAIT_MS,
              );
            } else {
              queueMicrotask(flushDraft);
            }
            return next;
          },
        ]),
      ) as unknown as PersistedStateSetters,
    [flushDraft, rebuildPreview, refuseEdit],
  );
  const queueShoppingMovePatch = useCallback<QueueShoppingMovePatch>(
    (input) => {
      const stopped = writeStopReason.current;
      if (stopped) return { status: "blocked", reason: stopped.message };
      const readOnly = findBlockedEvent(optionsRef.current?.editGuard, [
        input.eventName,
      ]);
      if (readOnly) {
        refuseEdit(readOnly);
        return { status: "blocked", reason: readOnly.reason };
      }
      const context = contextRef.current;
      if (
        input.eventName !== context.eventName ||
        input.day !== context.day ||
        (input.eventGeneration !== undefined &&
          input.eventGeneration !== coordinator.generation(input.eventName))
      )
        return {
          status: "blocked",
          reason: "移動対象のイベントまたは日付が変わりました。",
        };
      if (retained.current.size || suspended.current.size)
        return {
          status: "blocked",
          reason: "保留中の操作を再試行または取り消してください。",
        };
      try {
        const latest = draft.current?.draft ?? previewRef.current;
        const items = recordEntry(latest.eventLists, input.eventName);
        if (!items)
          return {
            status: "blocked",
            reason: "移動対象のイベントがありません。",
          };
        const baselineItemIds = shoppingItemIds(items);
        const itemIds = input.eventListItems
          ? shoppingItemIds(input.eventListItems)
          : baselineItemIds;
        const baselineExecuteIds = shoppingExecuteIds(
          latest,
          input.eventName,
          input.day,
        );
        if (
          !semanticEqual(input.baselineItemIds, baselineItemIds) ||
          !semanticEqual(input.baselineExecuteIds, baselineExecuteIds)
        )
          return {
            status: "blocked",
            reason:
              "移動の計算後にアイテムの順序が変わりました。もう一度移動してください。",
          };
        const requestedDays =
          input.executeModeItems ??
          recordEntry(latest.executeModeItems, input.eventName) ??
          {};
        const nextForIds = {
          ...latest,
          executeModeItems: {
            ...latest.executeModeItems,
            [input.eventName]: requestedDays,
          },
        };
        const executeIds = [
          ...shoppingExecuteIds(nextForIds, input.eventName, input.day),
        ];
        const command: ApplicationShoppingMove = {
          version: 1,
          eventName: input.eventName,
          day: input.day,
          sourceColumn: input.sourceColumn,
          targetColumn: input.targetColumn,
          requestedIds: [...input.requestedIds],
          effectiveIds: [...input.effectiveIds],
          hoverId: input.hoverId,
          candidateSortMode: input.candidateSortMode,
          ...(input.reorderWithinVisit ? { reorderWithinVisit: true } : {}),
          ...(input.placeNewGroupsByRule ? { placeNewGroupsByRule: true } : {}),
          baselineItemIds,
          itemIds,
          baselineExecuteIds,
          executeIds,
          baselineVisits: shoppingMoveVisitBaseline(
            latest,
            input.eventName,
            input.day,
          ),
        };
        command.initialDayMergeSignature = shoppingMoveInitialDayMergeSignature(
          rawRef.current,
          input.eventName,
          input.day,
        );
        command.placementBaseline = shoppingMovePlacementBaseline(
          latest,
          command,
          true,
        );
        // Validate and prepare every patch before touching the accepted draft.
        const index = new Map(
          items.map((item) => [(item as { id: string }).id, item]),
        );
        if (
          index.size !== items.length ||
          new Set(itemIds).size !== itemIds.length ||
          itemIds.length !== items.length ||
          itemIds.some((id) => !index.has(id)) ||
          executeIds.some((id) => !index.has(id))
        )
          return { status: "blocked", reason: "移動対象が変更されています。" };
        if (
          Object.entries(requestedDays).some(
            ([key, ids]) =>
              !sameDay(key, input.day) &&
              !semanticEqual(
                ids,
                recordEntry(latest.executeModeItems, input.eventName)?.[key],
              ),
          )
        )
          return {
            status: "blocked",
            reason: "移動対象外の日付は変更できません。",
          };
        const sourceIds = new Set(baselineExecuteIds);
        const targetIds = new Set(executeIds);
        const effectiveIds = new Set(input.effectiveIds);
        const crossColumn = input.sourceColumn !== input.targetColumn;
        if (
          !input.effectiveIds.length ||
          effectiveIds.size !== input.effectiveIds.length ||
          targetIds.size !== executeIds.length ||
          input.requestedIds.some((id) => !effectiveIds.has(id)) ||
          input.effectiveIds.some(
            (id) =>
              !index.has(id) ||
              !sameDay(
                (index.get(id) as { eventDate: string }).eventDate,
                input.day,
              ) ||
              sourceIds.has(id) !== (input.sourceColumn === "execute"),
          ) ||
          baselineItemIds.some(
            (id) =>
              sourceIds.has(id) !== targetIds.has(id) &&
              (!crossColumn || !effectiveIds.has(id)),
          ) ||
          (crossColumn &&
            input.effectiveIds.some(
              (id) => targetIds.has(id) !== (input.targetColumn === "execute"),
            ))
        )
          return {
            status: "blocked",
            reason: "移動元のアイテムが変更されています。",
          };
        const orderChanged = !semanticEqual(itemIds, baselineItemIds);
        const executeChanged = !semanticEqual(executeIds, baselineExecuteIds);
        if (!orderChanged && !executeChanged)
          return crossColumn
            ? { status: "blocked", reason: "列間の移動対象がありません。" }
            : { status: "noop", reason: "same-order" };
        const latestDays =
          recordEntry(latest.executeModeItems, input.eventName) ?? {};
        const dayKey = existingDayKey(latestDays, input.day) ?? input.day;
        const next: PersistenceSnapshot = {
          ...latest,
          ...(orderChanged
            ? {
                eventLists: {
                  ...latest.eventLists,
                  [input.eventName]: itemIds.map((id) => index.get(id)!),
                },
              }
            : {}),
          ...(executeChanged
            ? {
                executeModeItems: {
                  ...latest.executeModeItems,
                  [input.eventName]: { ...latestDays, [dayKey]: executeIds },
                },
              }
            : {}),
        };
        // Keep content edits on their original accepted/retry path before a structural proposal.
        const boundary =
          draft.current &&
          (!draft.current.shoppingOnly ||
            draft.current.itemContentEdits ||
            draft.current.context.eventName !== input.eventName ||
            draft.current.context.day !== input.day);
        const previousBatch = boundary ? null : draft.current;
        const id = previousBatch?.id ?? `application:${sequence.current + 1}`;
        const shoppingMoves = [
          ...(previousBatch?.shoppingMoves ?? []),
          command,
        ];
        let resolveCompletion!: (result: ShoppingMoveCompletion) => void;
        const completion = new Promise<ShoppingMoveCompletion>((resolve) => {
          resolveCompletion = resolve;
        });
        const shoppingMoveCompletions = [
          ...(previousBatch?.shoppingMoveCompletions ?? []),
          resolveCompletion,
        ];
        const batch: Batch = previousBatch
          ? {
              ...previousBatch,
              draft: next,
              shoppingMoves,
              shoppingOnly: true,
              shoppingMoveCompletions,
            }
          : {
              id,
              context: { ...context },
              base: latest,
              draft: next,
              retryOnFailure: true,
              shoppingMoves,
              shoppingOnly: true,
              shoppingMoveCompletions,
            };
        const moveId = `${id}:move:${shoppingMoves.length}`;
        // Preparation can throw without changing the existing accepted draft.
        queueMicrotask(flushDraft);
        if (boundary) flushDraft();
        if (!previousBatch) sequence.current++;
        draft.current = batch;
        previewRef.current = next;
        previewInputs.current = { raw: rawRef.current, ...context };
        recordAcceptedShoppingMove(id, moveId);
        return { status: "accepted", operationId: id, moveId, completion };
      } catch (error) {
        return {
          status: "blocked",
          reason:
            error instanceof Error
              ? error.message
              : "移動を受け付けられませんでした。",
        };
      }
    },
    [coordinator, flushDraft, refuseEdit],
  );
  const updateItemFields = useCallback(
    (
      inputOrInputs: UpdateItemFieldsInput | readonly UpdateItemFieldsInput[],
    ) => {
      if (writeStopReason.current) return;
      const finishInput = measureShoppingOperation("item-command");
      const inputs: readonly UpdateItemFieldsInput[] = Array.isArray(
        inputOrInputs,
      )
        ? inputOrInputs
        : [inputOrInputs as UpdateItemFieldsInput];
      const readOnly = findBlockedEvent(
        optionsRef.current?.editGuard,
        inputs.map((input) => input.eventName),
      );
      if (readOnly) {
        refuseEdit(readOnly);
        return;
      }
      if (draft.current && !draft.current.itemContentEdits) flushDraft();
      const source = previewRef.current;
      registerItemGuardGenerations(source, readGuardGenerations.current());
      const proposedEdits: ItemContentEdit[] = inputs.flatMap((input) => {
        const fields = Object.fromEntries(
          Object.entries(input.changes).map(([key, value]) => [
            key,
            { present: value !== undefined, value },
          ]),
        );
        return Object.keys(fields).length || input.limitedPurchase
          ? [
              {
                eventName: input.eventName,
                itemId: input.itemId,
                fields,
                limitedPurchase: input.limitedPurchase,
                baseline: input.baseline as unknown as Record<string, unknown>,
                ...(input.guard || input.limitedPurchase
                  ? {
                      guard: input.guard,
                      operationKind: "limited-input" as const,
                    }
                  : {}),
              },
            ]
          : [];
      });
      if (!proposedEdits.length) {
        if (inputs.some((input) => input.saveImmediately)) flushDraft();
        finishInput();
        return;
      }
      const accepted = planItemContentMutation(source, proposedEdits);
      const next = accepted.snapshot;
      const refused =
        next === source
          ? null
          : findBlockedItemStoreChange(
              optionsRef.current?.editGuard,
              source.eventLists,
              next.eventLists,
            );
      if (refused) {
        refuseEdit(refused);
        finishInput();
        return;
      }
      if (
        next === source &&
        !proposedEdits.some((edit) => edit.limitedPurchase)
      ) {
        if (inputs.some((input) => input.saveImmediately)) flushDraft();
        finishInput();
        return;
      }
      if (!draft.current) {
        draft.current = {
          id: `application:${++sequence.current}`,
          context: { ...contextRef.current },
          base: source,
          draft: next,
          retryOnFailure: true,
          itemContentEdits: [],
          inputItemIds: [],
        };
      }
      const mergedEdits = [...(draft.current.itemContentEdits ?? [])];
      for (const edit of accepted.itemContentEdits) {
        const previous = mergedEdits.at(-1);
        // Merge only adjacent operations. Moving an earlier field edit across a
        // guarded edit can reverse the user's final choice for the same item.
        if (
          previous &&
          !previous.limitedPurchase &&
          !edit.limitedPurchase &&
          previous.eventName === edit.eventName &&
          previous.itemId === edit.itemId &&
          JSON.stringify(previous.guard ?? null) ===
            JSON.stringify(edit.guard ?? null)
        ) {
          mergedEdits[mergedEdits.length - 1] = {
            ...edit,
            baseline: Object.fromEntries(
              [
                ...new Set([
                  ...Object.keys(previous.fields),
                  ...Object.keys(edit.fields),
                ]),
              ].map((field) => [
                field,
                Object.prototype.hasOwnProperty.call(previous.fields, field)
                  ? previous.baseline?.[field]
                  : edit.baseline?.[field],
              ]),
            ),
            fields: { ...previous.fields, ...edit.fields },
          };
        } else mergedEdits.push(edit);
      }
      draft.current.inputItemIds = [
        ...new Set([
          ...(draft.current.inputItemIds ?? []),
          ...inputs.map((input) => input.itemId),
        ]),
      ];
      draft.current.shoppingOnly = false;
      draft.current.draft = next;
      draft.current.itemContentEdits = mergedEdits;
      previewRef.current = next;
      if (inputs.some((input) => input.saveImmediately)) {
        setItemDraftRevision((revision) => revision + 1);
        flushDraft();
      } else if (isMemoOnlyItemContentEdit(draft.current.itemContentEdits)) {
        startTransition(() => setItemDraftRevision((revision) => revision + 1));
        if (memoSaveTimer.current !== null) clearTimeout(memoSaveTimer.current);
        memoSaveTimer.current = setTimeout(flushDraft, MEMO_SAVE_DELAY_MS);
        memoMaxWaitTimer.current ??= setTimeout(
          flushDraft,
          MEMO_SAVE_MAX_WAIT_MS,
        );
      } else {
        setItemDraftRevision((revision) => revision + 1);
        queueMicrotask(flushDraft);
      }
      finishInput();
    },
    [flushDraft, refuseEdit],
  );
  const hydrationSetters = useMemo(
    () =>
      Object.fromEntries(
        keys.map((key) => [
          `set${key[0].toUpperCase()}${key.slice(1)}`,
          (action: SetStateAction<PersistedStateValues[typeof key]>) => {
            if (writeStopReason.current) return;
            const current = rawRef.current[key];
            const value =
              typeof action === "function"
                ? (action as (value: typeof current) => typeof current)(current)
                : action;
            rawRef.current = { ...rawRef.current, [key]: value };
            registerItemGuardGenerations(
              rawRef.current,
              readGuardGenerations.current(),
            );
            persistence.adoptCommittedSnapshot?.(rawRef.current);
            setRaw(rawRef.current);
            rebuildPreview();
            if (key === "eventLists")
              try {
                optionsRef.current?.onSnapshotApplied?.(
                  rawRef.current as unknown as PersistenceSnapshot,
                );
              } catch {
                // The stored data is adopted whatever the observer does.
              }
          },
        ]),
      ) as unknown as PersistedStateSetters,
    [rebuildPreview, persistence],
  );
  const retainedSnapshot = useMemo(
    () =>
      applyAcceptedBatches(
        raw,
        submitted.current,
        new Set(retainedOperationIds),
      ),
    [raw, retainedOperationIds],
  );
  const displayRef = useRef<PersistedStateValues>();
  const projectedValues = projectForDisplay(
    overlayPendingItemContent(retainedSnapshot),
    eventName,
    day,
  ) as unknown as PersistedStateValues;
  // Save acknowledgements carry cloned durable objects. Keep accepted item
  // references when their content is identical; foreign changes still replace them.
  const values = useMemo(
    () =>
      displayRef.current
        ? {
            ...projectedValues,
            eventLists: reuseEqualItemLists(
              displayRef.current.eventLists,
              projectedValues.eventLists,
              canReuseProjectedItem,
            ),
          }
        : projectedValues,
    [projectedValues],
  );
  displayRef.current = values;
  const commitPatch = useCallback(
    async (
      patch: Partial<PersistenceSnapshot>,
      settings?: { eventName: string; settings: BlockDetectionSettings | null },
      context?: ApplicationSnapshotCommitContext,
      assertCurrent?: ApplicationSnapshotGuard,
    ) => {
      flushDraft();
      // The submitted patch was computed from this render, not the pending preview.
      // Capture only its changes; queued plans apply them to the latest snapshot.
      const base = values;
      const guard = optionsRef.current?.editGuard;
      const readOnly =
        findBlockedEvent(guard, [settings?.eventName]) ??
        Object.entries(patch)
          .map(([store, value]) =>
            findBlockedStoreChange(
              guard,
              store,
              base[store as keyof typeof base],
              value,
              semanticEqual,
            ),
          )
          .find((entry) => entry !== null) ??
        (patch.eventLists
          ? findBlockedItemStoreChange(guard, base.eventLists, patch.eventLists)
          : null);
      if (readOnly) throw refuseEdit(readOnly);
      const next = { ...base, ...patch };
      if (settings) {
        next.eventConsistency = structuredClone(next.eventConsistency);
        if (!recordEntry(next.eventConsistency, settings.eventName))
          setOwnValue(
            next.eventConsistency,
            settings.eventName,
            createEventConsistency(),
          );
        recordEntry(
          next.eventConsistency,
          settings.eventName,
        ).blockDetectionSettings = settings.settings;
      }
      await submitBatch({
        id: `application:${++sequence.current}`,
        base,
        draft: next,
        context: { eventName, day, ...structuredClone(context) },
        assertCurrent,
      });
    },
    [day, eventName, flushDraft, refuseEdit, submitBatch, values],
  );
  useEffect(
    () =>
      persistence.bindApplicationSettings({
        read: () => rawRef.current,
        save: async (name, settings) => {
          await request({
            events: [name],
            plan: (snapshot) => {
              if (!recordEntry(snapshot.eventLists, name))
                throw new Error("イベントが見つかりません。");
              if (!recordEntry(snapshot.eventConsistency, name))
                setOwnValue(
                  snapshot.eventConsistency,
                  name,
                  createEventConsistency(),
                );
              recordEntry(
                snapshot.eventConsistency,
                name,
              ).blockDetectionSettings = structuredClone(settings);
              return { snapshot };
            },
          });
        },
      }),
    [persistence, request],
  );
  const choose = useCallback(
    (token: ConfirmationToken, choiceId: string, value: string) => {
      if (writeStopReason.current) return;
      confirmationWork.current++;
      notifyPendingMutationState();
      setPendingChoices((count) => count + 1);
      void coordinator
        .choose(token, choiceId, value)
        .then(
          (result) => handleResult(token.operationId, result),
          (error) => fail(token.operationId, error),
        )
        .finally(() => {
          confirmationWork.current--;
          notifyPendingMutationState();
          setPendingChoices((count) => Math.max(0, count - 1));
        });
    },
    [coordinator, handleResult, fail, notifyPendingMutationState],
  );
  const confirm = useCallback(
    (token: ConfirmationToken) => {
      if (writeStopReason.current) return;
      confirmationWork.current++;
      notifyPendingMutationState();
      setPendingConfirmations((count) => count + 1);
      void coordinator
        .confirm(token)
        .then(
          (result) => handleResult(token.operationId, result),
          (error) => fail(token.operationId, error),
        )
        .finally(() => {
          confirmationWork.current--;
          notifyPendingMutationState();
          setPendingConfirmations((count) => Math.max(0, count - 1));
        });
    },
    [coordinator, handleResult, fail, notifyPendingMutationState],
  );
  const cancel = useCallback(
    (token: ConfirmationToken) => {
      if (coordinator.cancel(token))
        handleResult(token.operationId, { status: "cancelled" });
    },
    [coordinator, handleResult],
  );
  const getPendingMutationState = useCallback(
    (id: string) => {
      const state = coordinator.getPendingState(id);
      const requestPending = resolvers.current.has(id) && state.requestPending;
      return {
        requestPending,
        confirmationPending: state.confirmationPending,
        canCancel:
          requestPending &&
          state.canCancel &&
          confirmationWork.current === 0 &&
          !writeStopReason.current,
      };
    },
    [coordinator],
  );
  const cancelPendingMutation = useCallback(
    (id: string): boolean => {
      if (!getPendingMutationState(id).canCancel || !coordinator.discard(id))
        return false;
      handleResult(id, { status: "cancelled" });
      return true;
    },
    [coordinator, getPendingMutationState, handleResult],
  );
  const retryPending = useCallback(() => {
    if (writeStopReason.current) return;
    const ids = [...suspended.current];
    setFailure(null);
    suspended.current.clear();
    setRetryableFailures([]);
    for (const id of ids)
      void coordinator.retry(id).then(
        (result) => handleResult(id, result),
        (error) => fail(id, error),
      );
  }, [coordinator, handleResult, fail]);
  const discardPending = useCallback(() => {
    for (const id of [...suspended.current]) {
      if (coordinator.discard(id)) handleResult(id, { status: "cancelled" });
    }
  }, [coordinator, handleResult]);
  const isPending = useCallback(
    () => draft.current !== null || resolvers.current.size > 0,
    [],
  );
  const checkpointUnsavedChanges = useCallback(() => {
    if (
      submitted.current.length + (draft.current ? 1 : 0) >
        MAX_UNSAVED_JOURNAL_OPERATIONS ||
      coordinator.pendingOperationCount() > MAX_UNSAVED_JOURNAL_OPERATIONS
    ) {
      setUnsavedJournalFailed(true);
      return;
    }
    const batches = [
      ...submitted.current,
      ...(draft.current ? [draft.current] : []),
    ];
    const reviews = coordinator.readPendingRecovery();
    const ids = new Set([
      ...batches.map((batch) => batch.id),
      ...reviews.map((review) => review.id),
    ]);
    if (ids.size > MAX_UNSAVED_JOURNAL_OPERATIONS) {
      setUnsavedJournalFailed(true);
      return;
    }
    const equal = createUnsavedComparisonBudget();
    const batchById = new Map(batches.map((batch) => [batch.id, batch]));
    const reviewById = new Map(reviews.map((review) => [review.id, review]));
    for (const id of plannedRecoveries.current.keys())
      if (!ids.has(id)) plannedRecoveries.current.delete(id);
    const operations = [...ids].map((id) => {
      const batch = batchById.get(id);
      const planned = plannedRecoveries.current.get(id);
      const review = reviewById.get(id);
      const changes = batch
        ? unsavedSnapshotChanges(batch.base, batch.draft, equal)
        : planned
          ? unsavedSnapshotChanges(planned.base, planned.draft, equal)
          : [];
      return {
        id,
        context: batch?.context,
        changes,
        review,
        input: batch?.itemContentEdits,
        inputUnavailable:
          !batch &&
          !planned &&
          !review?.itemContentEdits &&
          !review?.dayMutation &&
          !review?.shoppingMove,
        canResume:
          !!batch &&
          canResumeUnsavedSnapshotChanges(changes) &&
          !batch.assertCurrent &&
          !batch.shoppingMoves?.length &&
          !batch.context.routeDays?.length &&
          !batch.itemContentEdits?.some(requiresItemContentGuard),
      };
    });
    const written = unsavedJournal.write(operations);
    setUnsavedJournalFailed(
      !written || operations.some((operation) => operation.inputUnavailable),
    );
  }, [coordinator, unsavedJournal]);
  const resumeUnsavedChanges = useCallback(
    async (record: UnsavedChangesRecord) => {
      if (
        !record.operations.length ||
        record.operations.some(
          (operation) =>
            !operation.canResume ||
            !canResumeUnsavedSnapshotChanges(operation.changes) ||
            !operation.context ||
            typeof operation.context.day !== "string" ||
            (operation.context.eventName !== null &&
              typeof operation.context.eventName !== "string"),
        )
      )
        throw new Error(
          "この記録は自動再開できません。JSON救済記録を確認して操作をやり直してください。",
        );
      const refuse = (): never => {
        throw new Error(
          "救済記録の内容を安全に再開できません。JSON救済記録を保存してください。",
        );
      };
      const recoveries = record.operations.map((operation): Batch => {
        // The record holds the values in the form the screens edit (a hall
        // is named with the "@hall:" mark), as the base and the draft of an
        // ordinary operation do. So the batch is put together in that form:
        // the saved data as the operation's event and day show it.
        const shown = projectConsistencySnapshot(
          rawRef.current,
          operation.context!.eventName,
          operation.context!.day,
        );
        const base = { ...shown };
        const desired = { ...shown };
        for (const change of operation.changes) {
          base[change.store] = { ...base[change.store] } as never;
          desired[change.store] = { ...desired[change.store] } as never;
          if (change.baseline === undefined)
            delete base[change.store][change.eventName];
          else
            setOwnValue(
              base[change.store] as Record<string, unknown>,
              change.eventName,
              change.baseline,
            );
          if (change.desired === undefined)
            delete desired[change.store][change.eventName];
          else
            setOwnValue(
              desired[change.store] as Record<string, unknown>,
              change.eventName,
              change.desired,
            );
        }
        const batch: Batch = {
          id: `application:recovered:${++sequence.current}`,
          context: operation.context!,
          base,
          draft: desired,
          retryOnFailure: true,
          recoveryReview: true,
        };
        // The record is checked before anything is asked: its shape as it
        // stands, and its references on what the batch would save. The
        // references are of the saved form, and the values of the record
        // are in the screens' form, which never passes that check where an
        // event has halls.
        if (validateSnapshotStructure(desired).length) refuse();
        let planned: PersistenceSnapshot | null = null;
        try {
          planned = planBatch(batch, rawRef.current).snapshot;
        } catch {
          // The saved data has moved on, or the change needs something
          // first: the save itself says so, in its own words.
        }
        if (
          planned &&
          (validateSnapshotStructure(planned).length ||
            validateSnapshotReferences(planned).length)
        )
          refuse();
        return batch;
      });
      for (const batch of recoveries) {
        // The previous confirmation is never reused: replan against durable values.
        await submitBatch(batch);
      }
    },
    [submitBatch],
  );
  const flush = useCallback(async () => {
    flushDraft();
    await coordinator.enqueue(() => undefined);
    if (suspended.current.size)
      throw new Error("未保存で保留中の操作を再試行または取り消してください。");
    if (isPending()) throw new Error("保存前の確認を完了してください。");
  }, [coordinator, flushDraft, isPending]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!isPending()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const flushMemo = () => {
      if (memoSaveTimer.current !== null) flushDraft();
    };
    const checkpointAndFlush = () => {
      checkpointUnsavedChanges();
      flushMemo();
    };
    const visibilityChange = () => {
      if (document.visibilityState === "hidden") checkpointAndFlush();
    };
    document.addEventListener("focusout", flushMemo);
    document.addEventListener("visibilitychange", visibilityChange);
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("pagehide", checkpointAndFlush);
    return () => {
      document.removeEventListener("focusout", flushMemo);
      document.removeEventListener("visibilitychange", visibilityChange);
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("pagehide", checkpointAndFlush);
      if (memoSaveTimer.current !== null) clearTimeout(memoSaveTimer.current);
      if (memoMaxWaitTimer.current !== null)
        clearTimeout(memoMaxWaitTimer.current);
    };
  }, [isPending, flushDraft, checkpointUnsavedChanges]);
  useEffect(() => {
    if (!isPending() && !retainedOperationIds.length) {
      checkpointUnsavedChanges();
      return;
    }
    // Avoid synchronous storage writes on shopping input and its next frame.
    const timeout = setTimeout(
      checkpointUnsavedChanges,
      UNSAVED_JOURNAL_DELAY_MS,
    );
    return () => clearTimeout(timeout);
  }, [
    pendingCount,
    itemDraftRevision,
    retainedOperationIds,
    confirmations,
    retryableFailures,
    isPending,
    checkpointUnsavedChanges,
  ]);
  return {
    raw,
    rawRef,
    previewRef,
    values,
    setters,
    updateItemFields,
    refusedEditRevision,
    pendingItemIds: [
      ...new Set(
        [
          ...submitted.current,
          ...(draft.current ? [draft.current] : []),
        ].flatMap(
          (batch) =>
            batch.inputItemIds?.filter((id) =>
              batch.itemContentEdits?.some(
                (edit) => edit.itemId === id && edit.eventName === eventName,
              ),
            ) ?? [],
        ),
      ),
    ],
    hydrationSetters,
    handlers,
    request,
    requestExternal,
    commitPatch,
    queueShoppingMovePatch,
    coordinator,
    stopWrites,
    getWriteStopReason: () => writeStopReason.current,
    cancelPendingMutation,
    getPendingMutationState,
    subscribePendingMutationState,
    flushDraft,
    flush,
    isPending,
    confirmations,
    choose,
    confirm,
    cancel,
    pendingCount: pendingCount + (draft.current ? 1 : 0),
    isUpdatingChoices: pendingChoices > 0,
    isConfirmationBusy: pendingChoices > 0 || pendingConfirmations > 0,
    retryableFailures,
    retryPending,
    discardPending,
    requiresReload,
    unsavedJournalFailed,
    resumeUnsavedChanges,
    failure,
    clearFailure: () => setFailure(null),
  };
}

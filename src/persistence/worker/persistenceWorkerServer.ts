import {
  planShoppingMove,
  shoppingMoveMatchesBaseline,
  shoppingItemIds,
} from "../../app/commands/shoppingMoveMutation";
import {
  PersistenceOutcomeUnknownError,
  isPersistenceWriteStopReason,
} from "../../app/ports/PersistenceCommandPort";
import { recordEntry } from "../../utils/ownRecord";
import { registerItemGuardGenerations } from "../../utils/itemContentGuard";
import {
  dayMutationScope,
  matchesScopeDay,
} from "../../features/consistency/domain/dayScope";
import type {
  ApplicationSnapshotRead,
  ApplicationDayMutation,
  ApplicationShoppingMove,
  ApplicationDayScope,
  AtomicSnapshotOptions,
  ItemContentEdit,
  PersistenceSnapshot,
} from "../../app/ports/PersistenceCommandPort";
import { MutationTargetMissingError } from "../../app/commands/applicationMutationCoordinator";
import { planItemContentMutation } from "../../app/state/itemFieldMutation";
import {
  validateSnapshotReferences,
  validateSnapshot,
  validateSnapshotStructure,
  validateSnapshotStructureThenReferences,
} from "../../utils/appBackup";
import {
  snapshotDelta,
  daySnapshotDelta,
  type WorkerSnapshotRead,
} from "./snapshotDelta";

import {
  planDayMutation,
  scopeDaySnapshot,
  adoptScopedDaySnapshot,
  mergeDaySnapshot,
} from "../../features/consistency/domain/dayMutation";
import { duplicateEventDays } from "../../features/consistency/domain/dayMerge";

export interface PersistenceWorkerDelegate {
  readCachedShoppingCommandSnapshot?(
    target: ApplicationDayScope,
  ): Promise<ApplicationSnapshotRead | undefined>;
  readShoppingCommandSnapshot?(
    target: ApplicationDayScope,
    options?: { freshComplete?: boolean },
  ): Promise<ApplicationSnapshotRead | undefined>;
  commitShoppingCommandSnapshot?(
    snapshot: PersistenceSnapshot,
    expectedRoots: object,
    target: ApplicationDayScope,
  ): Promise<ApplicationSnapshotRead | void>;
  readDayCommandSnapshot?(
    target?: ApplicationDayScope,
  ): Promise<ApplicationSnapshotRead>;
  commitDayCommandSnapshot?(
    snapshot: PersistenceSnapshot,
    expectedRoots: object,
    target: ApplicationDayScope,
  ): Promise<void>;
  /**
   * Saves an item command planned on this worker's verified snapshot. The
   * unchanged map store is checked by its revision head and checkpoint; every
   * other store is compared in the write transaction as a complete save does.
   */
  commitItemCommandSnapshot?(
    snapshot: PersistenceSnapshot,
    expectedRoots: object,
  ): Promise<void>;
  readApplicationSnapshot(options?: {
    shareVerified?: boolean;
    prepareScopedCommands?: boolean;
  }): Promise<ApplicationSnapshotRead>;
  commitApplicationSnapshotAtomically(
    snapshot: PersistenceSnapshot,
    options?: AtomicSnapshotOptions,
  ): Promise<void>;
}
export function createPersistenceWorkerServer(
  delegate: PersistenceWorkerDelegate,
) {
  let previous: PersistenceSnapshot | undefined;
  let sequence = 0;
  const observations = new Map<number, object>();
  const observedSnapshots = new Map<number, PersistenceSnapshot>();
  const publish = (
    read: ApplicationSnapshotRead,
    retainObservation = true,
    dayEvent?: string,
    forceFull = false,
  ): WorkerSnapshotRead => {
    const observationId = ++sequence;
    if (retainObservation) {
      observations.set(observationId, read.expectedRoots);
      observedSnapshots.set(observationId, read.snapshot);
    }
    if (observations.size > 8) {
      const expired = observations.keys().next().value!;
      observations.delete(expired);
      observedSnapshots.delete(expired);
    }
    const next = read.scopeTarget
      ? adoptScopedDaySnapshot(previous, read.snapshot, read.scopeTarget)
      : read.snapshot;
    const delta = forceFull
      ? { full: next }
      : read.scopeTarget && (!previous || retainObservation)
        ? { scope: { target: read.scopeTarget, snapshot: read.snapshot } }
        : dayEvent || read.scopeTarget
          ? daySnapshotDelta(
              previous,
              next,
              dayEvent ?? read.scopeTarget!.eventName,
            )
          : snapshotDelta(previous, next);
    previous = next;
    return {
      delta,
      observationId,
      consistencyMissing: read.consistencyMissing,
      eventGenerations: read.eventGenerations,
    };
  };
  const validate = (
    snapshot: PersistenceSnapshot,
    validatedMaps?: WeakSet<object>,
  ) => {
    // Structure errors first, then reference errors, from one traversal.
    const errors = validateSnapshotStructureThenReferences(
      snapshot,
      validatedMaps,
    );
    if (errors.length) throw new Error(errors.join("\n"));
  };
  /** The day map objects of a snapshot this worker read and validated itself. */
  const dayMapsOf = (snapshot: PersistenceSnapshot) => {
    const dayMaps = new WeakSet<object>();
    for (const maps of Object.values(snapshot.mapData ?? {}))
      for (const map of Object.values(maps ?? {}))
        if (map && typeof map === "object") dayMaps.add(map);
    return dayMaps;
  };
  return {
    async read() {
      return publish(
        await delegate.readApplicationSnapshot({
          shareVerified: true,
          prepareScopedCommands: true,
        }),
      );
    },
    async readFull() {
      // Never run scoped preparation writes while recovering a known commit.
      const read = await delegate.readApplicationSnapshot({
        shareVerified: true,
        prepareScopedCommands: false,
      });
      if (read.consistencyMissing || read.scopeTarget)
        throw new Error(
          "Recovery requires verified complete persistent state.",
        );
      validate(read.snapshot);
      return publish(read, true, undefined, true);
    },
    async shopping(
      command: ApplicationShoppingMove,
      operationId: string,
      expectedGenerations: Readonly<Record<string, number>>,
    ) {
      if (!operationId) throw new Error("Missing operation sequence.");
      if (
        !previous ||
        !delegate.readShoppingCommandSnapshot ||
        !delegate.commitShoppingCommandSnapshot
      )
        return { status: "review-required" as const };
      const target = { eventName: command.eventName, day: command.day };
      const freshRead = async (complete: boolean) => {
        try {
          return complete
            ? await delegate.readShoppingCommandSnapshot!(target, {
                freshComplete: true,
              })
            : await delegate.readShoppingCommandSnapshot!(target);
        } catch (error) {
          if (
            error instanceof Error &&
            ["PersistenceConflict", "PersistenceConflictError"].includes(
              error.name,
            )
          )
            return undefined;
          throw error;
        }
      };
      let requireFreshComplete = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        let read: ApplicationSnapshotRead | undefined;
        let usingCached = false;
        if (attempt === 0 && delegate.readCachedShoppingCommandSnapshot) {
          try {
            read = await delegate.readCachedShoppingCommandSnapshot(target);
            usingCached = !!read;
          } catch (error) {
            if (isPersistenceWriteStopReason(error)) throw error;
            requireFreshComplete = true;
          }
        }
        read ??= await freshRead(requireFreshComplete);
        let plan: ReturnType<typeof planShoppingMove>;
        for (;;) {
          try {
            if (
              !read ||
              (recordEntry(read.eventGenerations, command.eventName) ?? 0) !==
                (recordEntry(expectedGenerations, command.eventName) ?? 0) ||
              recordEntry(read.snapshot.eventConsistency, command.eventName)
                ?.legacyPending.length ||
              duplicateEventDays(read.snapshot, command.eventName).some((day) =>
                matchesScopeDay(target, day),
              ) ||
              !shoppingMoveMatchesBaseline(read.snapshot, command)
            ) {
              if (!usingCached) return { status: "review-required" as const };
            } else {
              const candidate = planShoppingMove(read.snapshot, command);
              if (candidate.confirmation) {
                if (!usingCached) return { status: "review-required" as const };
              } else {
                const scoped = scopeDaySnapshot(
                  candidate.snapshot,
                  command.eventName,
                  command.day,
                );
                const maps = new WeakSet<object>(
                  Object.values(
                    recordEntry(scoped.mapData, command.eventName) ?? {},
                  ).filter(
                    (value): value is object =>
                      !!value && typeof value === "object",
                  ),
                );
                const errors = validateSnapshot(scoped, maps);
                if (errors.length) throw new Error(errors.join("\n"));
                plan = candidate;
                break;
              }
            }
          } catch (error) {
            if (!usingCached || isPersistenceWriteStopReason(error))
              throw error;
          }
          // Cached state can propose a write, never decide a rejection on its own.
          read = await freshRead(true);
          usingCached = false;
        }
        // Non-retained publications still advance the client baseline (e.g. item edits).
        // Scoped observations retain their complete backing snapshot separately.
        // Fresh/conflict reads may contain content, other-day or other-event changes.
        const requiresCompleteBaseline =
          read!.snapshot !== previous &&
          read!.snapshot !== observedSnapshots.get(sequence);
        let committedReceipt: ApplicationSnapshotRead | void;
        try {
          committedReceipt = await delegate.commitShoppingCommandSnapshot(
            plan.snapshot,
            read!.expectedRoots,
            target,
          );
        } catch (error) {
          if (
            error instanceof Error &&
            ["PersistenceConflict", "PersistenceConflictError"].includes(
              error.name,
            )
          ) {
            requireFreshComplete = true;
            continue;
          }
          throw error;
        }
        // The write is known durable. Delta construction may fail, but never resend it.
        const base = previous;
        const baseObservationId = sequence;
        previous = plan.snapshot;
        const observationId = ++sequence;
        try {
          const committedRead =
            committedReceipt ??
            (await delegate.readShoppingCommandSnapshot(target));
          if (!committedRead)
            throw new Error("Committed shopping roots unavailable.");
          observations.set(observationId, committedRead.expectedRoots);
          observedSnapshots.set(observationId, committedRead.snapshot);
          previous = committedRead.snapshot;
          while (observations.size > 8) {
            const expired = observations.keys().next().value!;
            observations.delete(expired);
            observedSnapshots.delete(expired);
          }
          if (requiresCompleteBaseline)
            throw new Error(
              "Shopping retry requires a fresh complete client baseline.",
            );
          const delta = daySnapshotDelta(
            base,
            { ...plan.snapshot, eventLists: base.eventLists },
            command.eventName,
          );
          if (
            Object.keys(delta.stores ?? {}).length ||
            delta.full ||
            delta.scope ||
            delta.items?.length
          )
            throw new Error("Shopping order requires a new complete baseline.");
          delta.shoppingOrder = {
            version: 1,
            eventName: command.eventName,
            day: command.day,
            baseObservationId,
            baselineItemIds: shoppingItemIds(
              recordEntry(base.eventLists, command.eventName) ?? [],
            ),
            itemIds: shoppingItemIds(
              recordEntry(plan.snapshot.eventLists, command.eventName) ?? [],
            ),
          };
          return {
            status: "committed" as const,
            read: {
              delta,
              observationId,
              consistencyMissing: false,
              eventGenerations: read!.eventGenerations,
            },
          };
        } catch {
          return { status: "committed" as const, deltaError: true as const };
        }
      }
      const error = new Error("Shopping move conflicts exhausted.");
      error.name = "MutationConflict";
      throw error;
    },
    async readDay(target: ApplicationDayScope) {
      const read = await (delegate.readDayCommandSnapshot?.(target) ??
        delegate.readApplicationSnapshot());
      const scoped = scopeDaySnapshot(
        read.snapshot,
        target.eventName,
        target.day,
        target.additionalDays,
      );
      // Items are event records; keep all dates for adoption into the UI mirror.
      scoped.eventLists = recordEntry(
        read.snapshot.eventLists,
        target.eventName,
      )
        ? {
            [target.eventName]: recordEntry(
              read.snapshot.eventLists,
              target.eventName,
            ),
          }
        : {};
      if (recordEntry(scoped.eventConsistency, target.eventName))
        recordEntry(scoped.eventConsistency, target.eventName).legacyPending =
          recordEntry(
            read.snapshot.eventConsistency,
            target.eventName,
          ).legacyPending;
      const result = publish({
        ...read,
        snapshot: scoped,
        scopeTarget: target,
      });
      observedSnapshots.set(result.observationId, read.snapshot);
      return result;
    },
    async commitDay(
      submitted: PersistenceSnapshot,
      observationId: number,
      target: ApplicationDayScope,
    ) {
      const expectedRoots = observations.get(observationId);
      const base = observedSnapshots.get(observationId);
      if (!expectedRoots || !base || !delegate.commitDayCommandSnapshot) {
        const error = new Error("Persistence observation expired.");
        error.name = "PersistenceConflict";
        throw error;
      }
      validate(submitted);
      const next = mergeDaySnapshot(
        base,
        scopeDaySnapshot(
          base,
          target.eventName,
          target.day,
          target.additionalDays,
        ),
        submitted,
        target.eventName,
        target.day,
        target.additionalDays,
      );
      await delegate.commitDayCommandSnapshot(next, expectedRoots, target);
      try {
        const scoped = scopeDaySnapshot(
          next,
          target.eventName,
          target.day,
          target.additionalDays,
        );
        scoped.eventLists = {
          [target.eventName]: recordEntry(next.eventLists, target.eventName),
        };
        if (recordEntry(scoped.eventConsistency, target.eventName))
          recordEntry(scoped.eventConsistency, target.eventName).legacyPending =
            recordEntry(next.eventConsistency, target.eventName).legacyPending;
        return publish(
          {
            snapshot: scoped,
            expectedRoots,
            consistencyMissing: false,
            scopeTarget: target,
          },
          false,
        );
      } catch (error) {
        throw new PersistenceOutcomeUnknownError(error);
      }
    },
    async commit(
      submitted: PersistenceSnapshot,
      options: AtomicSnapshotOptions & { observationId?: number } = {},
    ) {
      const expectedRoots =
        options.observationId === undefined
          ? undefined
          : observations.get(options.observationId);
      const observed =
        options.observationId === undefined
          ? undefined
          : observedSnapshots.get(options.observationId);
      const { unchangedStores = [], ...commitOptions } = options;
      if (
        (options.observationId !== undefined && !expectedRoots) ||
        (unchangedStores.length > 0 && !observed)
      ) {
        const error = new Error("Persistence observation expired.");
        error.name = "PersistenceConflict";
        throw error;
      }
      // Stores the client did not change since this observation were not
      // transferred. Restore them from the observed snapshot, so the save
      // validates and compares one complete snapshot as before.
      const snapshot = { ...submitted };
      for (const store of unchangedStores) {
        if (
          !observed ||
          !Object.prototype.hasOwnProperty.call(observed, store) ||
          Object.prototype.hasOwnProperty.call(submitted, store)
        )
          throw new Error("保存の計算基準が不正です。");
        Object.assign(snapshot, { [store]: observed[store] });
      }
      // Day maps restored from this worker's own read are not validated cell
      // by cell again; their bounds still take part in the reference checks.
      // A map the client transferred is validated in full.
      const observedMaps =
        observed && unchangedStores.includes("mapData")
          ? dayMapsOf(observed)
          : new WeakSet<object>();
      validate(snapshot, observedMaps);
      await delegate.commitApplicationSnapshotAtomically(snapshot, {
        ...commitOptions,
        expectedRoots,
      });
      // The caller adopts its submitted snapshot when this commit resolves.
      try {
        previous =
          (await delegate.readDayCommandSnapshot?.())?.snapshot ?? snapshot;
      } catch (error) {
        throw new PersistenceOutcomeUnknownError(error);
      }
    },
    async day(
      command: ApplicationDayMutation,
      operationId: string,
      expectedGenerations: Readonly<Record<string, number>>,
    ) {
      if (!operationId) throw new Error("Missing operation sequence.");
      const target = dayMutationScope(command);
      for (let attempt = 0; attempt < 3; attempt++) {
        const read = await (delegate.readDayCommandSnapshot?.(target) ??
          delegate.readApplicationSnapshot());
        if (
          (recordEntry(read.eventGenerations, command.eventName) ?? 0) !==
          (recordEntry(expectedGenerations, command.eventName) ?? 0)
        )
          return { status: "review-required" as const };
        if (
          duplicateEventDays(read.snapshot, command.eventName).some((day) =>
            matchesScopeDay(target, day),
          )
        )
          return { status: "review-required" as const };
        if (
          recordEntry(read.snapshot.eventConsistency, command.eventName)
            ?.legacyPending.length
        )
          return { status: "review-required" as const };
        let plan;
        try {
          plan = planDayMutation(read.snapshot, command);
        } catch (error) {
          if (error instanceof MutationTargetMissingError)
            return { status: "review-required" as const };
          throw error;
        }
        if (plan.confirmation) return { status: "review-required" as const };
        const scoped = scopeDaySnapshot(
          plan.snapshot,
          command.eventName,
          command.day,
          target.additionalDays,
        );
        const maps = new WeakSet<object>(
          Object.values(
            recordEntry(scoped.mapData, command.eventName) ?? {},
          ).filter(
            (value): value is object => !!value && typeof value === "object",
          ),
        );
        const errors = [
          ...validateSnapshotStructure(scoped, true, maps),
          ...validateSnapshotReferences(scoped, maps),
        ];
        if (errors.length) throw new Error(errors.join("\n"));
        let committed = false;
        try {
          if (delegate.commitDayCommandSnapshot)
            await delegate.commitDayCommandSnapshot(
              plan.snapshot,
              read.expectedRoots,
              target,
            );
          else
            await delegate.commitApplicationSnapshotAtomically(plan.snapshot, {
              expectedRoots: read.expectedRoots,
              changedStoresOnly: true,
            });
          committed = true;
          return {
            status: "committed" as const,
            read: publish(
              { ...read, snapshot: plan.snapshot },
              false,
              command.eventName,
            ),
          };
        } catch (error) {
          if (committed) throw new PersistenceOutcomeUnknownError(error);
          if (
            !(error instanceof Error) ||
            !["PersistenceConflict", "PersistenceConflictError"].includes(
              error.name,
            )
          )
            throw error;
        }
      }
      const error = new Error(
        "保存の競合が続いています。最新の内容を確認して再試行してください。",
      );
      error.name = "MutationConflict";
      throw error;
    },
    async items(
      edits: readonly ItemContentEdit[],
      operationIds: readonly string[],
      expectedGenerations: Readonly<Record<string, number>>,
    ) {
      if (!operationIds.length) throw new Error("Missing operation sequence.");
      /**
       * The validated plan for this read, or undefined when a review is required.
       * `verifiedMaps` are the day maps of this worker's own verified read: a
       * planned snapshot that still holds one of those objects does not have it
       * validated cell by cell again; its bounds still take part in the
       * reference checks. Any other map object is validated in full.
       */
      const planOn = (
        read: ApplicationSnapshotRead,
        verifiedMaps?: WeakSet<object>,
      ) => {
        const generations = read.eventGenerations ?? {};
        if (
          [
            ...new Set([
              ...Object.keys(generations),
              ...Object.keys(expectedGenerations),
            ]),
          ].some(
            (event) =>
              (recordEntry(generations, event) ?? 0) !==
              (recordEntry(expectedGenerations, event) ?? 0),
          )
        )
          return undefined;
        let plan;
        try {
          registerItemGuardGenerations(read.snapshot, generations);
          plan = planItemContentMutation(read.snapshot, edits);
        } catch (error) {
          if (error instanceof MutationTargetMissingError) return undefined;
          throw error;
        }
        // A review is a hard boundary: no part of this group is written before it.
        if (plan.confirmation) return undefined;
        validate(plan.snapshot, verifiedMaps);
        return plan;
      };
      for (let attempt = 0; attempt < 3; attempt++) {
        // The first attempt plans on this worker's verified snapshot, as read()
        // does, instead of reading and hashing every store again. The write
        // transaction still compares every stored payload and day record with
        // that snapshot before it writes anything; the unchanged maps of that
        // snapshot are compared by their revision head and checkpoint.
        let read = await (attempt === 0
          ? delegate.readApplicationSnapshot({
              shareVerified: true,
              prepareScopedCommands: true,
            })
          : delegate.readApplicationSnapshot());
        let plan: ReturnType<typeof planOn>;
        let plannedOnVerified = attempt === 0;
        if (attempt === 0) {
          try {
            plan = planOn(read, dayMapsOf(read.snapshot));
          } catch (error) {
            if (isPersistenceWriteStopReason(error)) throw error;
            plan = undefined;
          }
          if (!plan) {
            // The verified snapshot can propose a write, never decide a
            // rejection on its own: a complete read and check decides it.
            read = await delegate.readApplicationSnapshot();
            plan = planOn(read);
            plannedOnVerified = false;
          }
        } else plan = planOn(read);
        if (!plan) return { status: "review-required" as const };
        let committed = false;
        try {
          // A plan on a complete read is saved as before: the transaction
          // reads and compares the stored maps as well.
          if (plannedOnVerified && delegate.commitItemCommandSnapshot)
            await delegate.commitItemCommandSnapshot(
              plan.snapshot,
              read.expectedRoots,
            );
          else
            await delegate.commitApplicationSnapshotAtomically(plan.snapshot, {
              expectedRoots: read.expectedRoots,
              changedStoresOnly: true,
            });
          committed = true;
          return {
            status: "committed" as const,
            read: publish(
              {
                ...read,
                snapshot:
                  (await delegate.readDayCommandSnapshot?.())?.snapshot ??
                  plan.snapshot,
              },
              false,
            ),
          };
        } catch (error) {
          if (committed) throw new PersistenceOutcomeUnknownError(error);
          if (
            !(error instanceof Error) ||
            !["PersistenceConflict", "PersistenceConflictError"].includes(
              error.name,
            )
          )
            throw error;
          // The retry reads and checks everything again, so durable damage is
          // reported by that complete read, as it was before.
        }
      }
      const error = new Error(
        "保存の競合が続いています。最新の内容を確認して再試行してください。",
      );
      error.name = "MutationConflict";
      throw error;
    },
  };
}

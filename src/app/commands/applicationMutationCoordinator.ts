import {
  isPersistenceWriteStopReason,
  type PersistenceWriteStopReason,
} from "../ports/PersistenceCommandPort";
import type { EventIdentityChange } from "../ports/EventEditGuardPort";
import { registerItemGuardGenerations } from "../../utils/itemContentGuard";
import { dayMutationScope } from "../../features/consistency/domain/dayScope";
import { scopeDaySnapshot } from "../../features/consistency/domain/dayMutation";
import type {
  ApplicationSnapshotRead,
  ApplicationDayMutation,
  ApplicationShoppingMove,
  ApplicationDayScope,
  ApplicationBackupFile,
  PersistenceSnapshot,
  ItemContentEdit,
  ApplicationItemEditsResult,
} from "../ports/PersistenceCommandPort";

/** Arrays at least this long are copied once per call and reused by identity. */
const SHARED_ARRAY_LENGTH = 64;
/**
 * A string that is equal for semantically equal values (object key order is
 * ignored): JSON of a copy whose object keys are sorted. Confirmations compare
 * it between the review and the approval, so a whole day map can pass through
 * here twice per save.
 */
export function semanticSignature(value: unknown): string {
  // The same array (a day map's cells, before and after an edit that keeps
  // them) is common inside one comparison. Nothing is remembered across calls.
  const shared = new Map<unknown[], unknown[]>();
  const canonical = (entry: unknown): unknown => {
    if (entry === null || typeof entry !== "object") return entry;
    if (Array.isArray(entry)) {
      const reusable = entry.length >= SHARED_ARRAY_LENGTH;
      const known = reusable ? shared.get(entry) : undefined;
      if (known) return known;
      const copy = entry.map((nested) => canonical(nested));
      if (reusable) shared.set(entry, copy);
      return copy;
    }
    const source = entry as Record<string, unknown>;
    const keys = Object.keys(source);
    for (let index = 1; index < keys.length; index++)
      if (keys[index - 1] > keys[index]) {
        keys.sort();
        break;
      }
    const copy: Record<string, unknown> = {};
    for (const key of keys) {
      const nested = canonical(source[key]);
      // Plain assignment would call the prototype setter for this one key.
      if (key === "__proto__")
        Object.defineProperty(copy, key, {
          value: nested,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      else copy[key] = nested;
    }
    return copy;
  };
  return JSON.stringify(canonical(value));
}
export type MutationChoices = Readonly<Record<string, string>>;
export interface MutationChoice {
  id: string;
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
}
export interface MutationConfirmation {
  choices?: MutationChoice[];
  title: string;
  details: string[];
  comparison: unknown;
}
export interface MutationPlan {
  skipCommit?: boolean;
  invalidItemContentEdits?: readonly ItemContentEdit[];
  snapshot: PersistenceSnapshot;
  confirmation?: MutationConfirmation;
  invalidatedEvents?: string[];
  /** Set by the rename and delete planners; reported once the save commits. */
  eventIdentityChange?: EventIdentityChange;
}
// Test runs freeze every shared day map, so a planner that writes into one
// fails there instead of silently changing the read it was planned from.
const freezeSharedMapInTests = (value: unknown): void => {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) freezeSharedMapInTests(child);
}; /**
 * Planners may modify their input in place, except map geometry: they replace
 * a day map and never write into one (the state layer owns immutable
 * geometry). The copy handed to them therefore shares each day map with the
 * read and copies everything else, the map records included.
 */
export function clonePlanningInput(
  source: PersistenceSnapshot,
): PersistenceSnapshot {
  const maps: unknown = source.mapData;
  if (!maps || typeof maps !== "object") return structuredClone(source);
  const current = structuredClone({ ...source, mapData: {} });
  current.mapData = Object.fromEntries(
    Object.entries(maps as PersistenceSnapshot["mapData"]).map(
      ([eventName, eventMaps]) => {
        if (!eventMaps || typeof eventMaps !== "object")
          return [eventName, structuredClone(eventMaps)];
        const shared = Object.fromEntries(Object.entries(eventMaps));
        if (import.meta.env.MODE === "test")
          for (const map of Object.values(shared)) freezeSharedMapInTests(map);
        return [eventName, shared];
      },
    ),
  );
  return current;
}
export interface MutationIntent {
  id: string;
  events: string[];
  /**
   * The events whose whole content this change replaces with other content
   * (a backup restored over an event). The edit guard is asked about them
   * before the change is queued (`eventReplaceBlockedReason`).
   */
  replacesEvents?: readonly string[];
  /**
   * The events this change deletes. The edit guard is asked about them
   * before the change is queued (`eventDeleteBlockedReason`).
   */
  deletesEvents?: readonly string[];
  expectedGenerations?: Record<string, number>;
  itemContentEdits?: readonly ItemContentEdit[];
  dayMutation?: ApplicationDayMutation;
  shoppingMove?: ApplicationShoppingMove;
  /** Check ephemeral UI sessions before taking a worker fast path or retrying a review. */
  assertApplicable?(): void;
  /** Keep ordinary accepted edits visible after persistence failures or exhausted CAS retries. */
  retainOnConflict?: boolean;
  plan(snapshot: PersistenceSnapshot, choices?: MutationChoices): MutationPlan;
}
export interface ConfirmationToken {
  readonly operationId: string;
  readonly generation: string;
  readonly signature: string;
  readonly sequence: number;
}
export type MutationResult =
  | { status: "committed"; snapshot: PersistenceSnapshot }
  | {
      status: "confirmation-required";
      token: ConfirmationToken;
      confirmation: MutationConfirmation;
    }
  | { status: "cancelled" | "expired" };
export class MutationConflictError extends Error {
  constructor() {
    super("保存の競合が続いています。最新の内容を確認して再試行してください。");
    this.name = "MutationConflict";
  }
}
export class MutationTargetMissingError extends Error {
  constructor() {
    super(
      "編集対象が削除されています。最新のイベント・マップを選び直して編集を開き直してください。",
    );
    this.name = "MutationTargetMissing";
  }
}
export class PendingAcceptedMutationError extends Error {
  constructor() {
    super("未保存で保留中の操作を再試行または取り消してから保存してください。");
    this.name = "PendingAcceptedMutation";
  }
}
export class CommittedStateApplyError extends Error {
  constructor(readonly cause: unknown) {
    super(
      "保存は完了しましたが画面の更新に失敗しました。再読み込みしてください。",
    );
    this.name = "CommittedStateApplyError";
  }
}
export interface MutationCoordinatorPorts {
  readCurrent(): PersistenceSnapshot;
  readExportCurrent?(): PersistenceSnapshot;
  /** Overlay accepted, unsaved edits for planning; durable roots remain unchanged. */
  readMutationCurrent?(
    durable: PersistenceSnapshot,
    operationId: string,
  ): PersistenceSnapshot;
  hasPendingAcceptedChanges?(operationId: string): boolean;
  drain(): Promise<void>;
  readDurable(): Promise<ApplicationSnapshotRead>;
  readDayDurable?(
    target: ApplicationDayScope,
  ): Promise<ApplicationSnapshotRead>;
  commitDaySnapshot?(
    snapshot: PersistenceSnapshot,
    expectedRoots: object,
    target: ApplicationDayScope,
  ): Promise<ApplicationSnapshotRead>;
  commitItemContentEdits?(
    edits: readonly ItemContentEdit[],
    operationIds: readonly string[],
    expectedEventGenerations: Readonly<Record<string, number>>,
  ): Promise<ApplicationItemEditsResult>;
  createBackupFile?(
    base: PersistenceSnapshot,
    accepted: PersistenceSnapshot,
  ): Promise<ApplicationBackupFile>;
  commitShoppingMove?(
    command: ApplicationShoppingMove,
    operationId: string,
    expectedEventGenerations: Readonly<Record<string, number>>,
  ): Promise<ApplicationItemEditsResult>;
  commitDayMutation?(
    command: ApplicationDayMutation,
    operationId: string,
    expectedEventGenerations: Readonly<Record<string, number>>,
  ): Promise<ApplicationItemEditsResult>;
  commit(
    snapshot: PersistenceSnapshot,
    expectedRoots: object,
    base: PersistenceSnapshot,
    invalidatedEvents?: readonly string[],
  ): Promise<void>;
  apply(snapshot: PersistenceSnapshot, invalidatedEvents: string[]): void;
  /** Optional diagnostics; success is apply-port return, not React commit. */
  onApplyLifecycle?(
    operationId: string,
    phase: "start" | "success" | "failure",
  ): void;
  onApplyFailure?(error: PersistenceWriteStopReason): void;
  /** An event was renamed or deleted and the change is saved. */
  onEventIdentityCommitted?(change: EventIdentityChange): void;
  onExpired?(operationIds: string[]): void;
  onPendingStateChanged?(operationId: string): void;
}
function clearedConfirmation(
  previous: MutationConfirmation,
  before: PersistenceSnapshot,
  after: PersistenceSnapshot,
): MutationConfirmation {
  const changes: Array<{ path: string[]; before: unknown; after: unknown }> =
    [];
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const compare = (base: unknown, next: unknown, path: string[]) => {
    if (semanticSignature(base) === semanticSignature(next)) return;
    if (isRecord(base) && isRecord(next)) {
      for (const key of [
        ...new Set([...Object.keys(base), ...Object.keys(next)]),
      ].sort())
        compare(base[key], next[key], [...path, key]);
    } else changes.push({ path, before: base, after: next });
  };
  compare(before, after, []);
  const labels: Record<keyof PersistenceSnapshot, string> = {
    eventLists: "購入アイテム",
    eventConsistency: "所属・巡回設定",
    eventMetadata: "イベント設定",
    executeModeItems: "実行列",
    dayModes: "表示モード",
    mapData: "マップ",
    mapRotationSettings: "マップの回転",
    mapViewportSettings: "マップの表示位置",
    routeSettings: "経路設定",
    hallDefinitions: "ホール定義",
    hallRouteSettings: "ホール巡回設定",
  };
  return {
    title: previous.title,
    details: [
      "最新の状態では前回の確認対象が解消しています。以下の変更内容を改めて確認してください。",
      ...changes.map(
        (change) =>
          `${change.path.map((key, index) => (index === 0 ? labels[key as keyof PersistenceSnapshot] : key)).join(" / ")}: ${JSON.stringify(change.before) ?? "未設定"} → ${JSON.stringify(change.after) ?? "未設定"}`,
      ),
      ...(changes.length ? [] : ["保存する変更はありません。"]),
    ],
    comparison: { confirmationCleared: true, changes },
  };
}
/** One queue owns calculation, CAS, persistence, and successful state application. */
export function createApplicationMutationCoordinator(
  ports: MutationCoordinatorPorts,
) {
  let tail: Promise<unknown> = Promise.resolve();
  let sequence = 0;
  let stopped: PersistenceWriteStopReason | undefined;
  function notifyApplyLifecycle(
    operationId: string,
    phase: "start" | "success" | "failure",
  ): void {
    try {
      ports.onApplyLifecycle?.(operationId, phase);
    } catch {
      // A diagnostic observer cannot skip apply or change the persistence result.
    }
  }
  function notifyPendingStateChanged(id: string): void {
    try {
      ports.onPendingStateChanged?.(id);
    } catch (error) {
      // Read-model observers cannot change a persistence result or skip apply.
      console.error("Mutation pending-state notification failed.", error);
    }
  }
  function stopWrites(reason: PersistenceWriteStopReason) {
    if (stopped) return;
    stopped = reason;
    try {
      ports.onApplyFailure?.(reason);
    } finally {
      const ids = [...pending.keys()];
      pending.clear();
      for (const id of ids) notifyPendingStateChanged(id);
    }
  }
  const generations = new Map<string, number>();
  let durableGenerations: Readonly<Record<string, number>> = {};
  const durableGeneration = (
    values: Readonly<Record<string, number>>,
    event: string,
  ) =>
    Object.prototype.hasOwnProperty.call(values, event) ? values[event] : 0;
  const pending = new Map<
    string,
    {
      intent: MutationIntent;
      generation: string;
      token?: ConfirmationToken;
      choices: Record<string, string>;
      confirmation?: MutationConfirmation;
      committing?: boolean;
    }
  >();
  function deletePending(id: string): boolean {
    const removed = pending.delete(id);
    if (removed) notifyPendingStateChanged(id);
    return removed;
  }
  function setCommitting(
    operation: NonNullable<ReturnType<typeof pending.get>>,
    committing: boolean,
  ): void {
    if (operation.committing === committing) return;
    operation.committing = committing;
    if (pending.get(operation.intent.id) === operation)
      notifyPendingStateChanged(operation.intent.id);
  }
  const completed = new Set<string>();
  let openItemBatch: {
    ids: string[];
    resolvers: Map<
      string,
      { resolve(result: MutationResult): void; reject(error: unknown): void }
    >;
  } | null = null;
  const generation = (events: string[]) =>
    semanticSignature(
      events.map((event) => [event, generations.get(event) ?? 0]),
    );
  function enqueue<T>(task: () => Promise<T> | T): Promise<T> {
    openItemBatch = null;
    const result = tail
      .then(() => {
        if (stopped) throw stopped;
        return task();
      })
      .catch((error) => {
        if (isPersistenceWriteStopReason(error)) stopWrites(error);
        throw stopped ?? error;
      });
    tail = result.catch(() => undefined);
    return result;
  }
  function invalidate(events: string[]): void {
    for (const event of events)
      generations.set(event, (generations.get(event) ?? 0) + 1);
  }
  function expirePending(): void {
    const expired = [...pending]
      .filter(
        ([, value]) => value.generation !== generation(value.intent.events),
      )
      .map(([operationId]) => operationId);
    for (const operationId of expired) deletePending(operationId);
    if (expired.length) ports.onExpired?.(expired);
  }
  async function execute(
    id: string,
    confirmation?: ConfirmationToken,
  ): Promise<MutationResult> {
    if (completed.has(id))
      return { status: "committed", snapshot: ports.readCurrent() };
    const operation = pending.get(id);
    if (
      !operation ||
      operation.generation !== generation(operation.intent.events)
    ) {
      deletePending(id);
      return { status: "expired" };
    }
    if (confirmation && operation.token !== confirmation)
      return { status: "expired" };
    const validity = (): MutationResult | undefined => {
      if (stopped) throw stopped;
      if (pending.get(id) !== operation) return { status: "cancelled" };
      if (
        operation.generation !== generation(operation.intent.events) ||
        (confirmation && operation.token !== confirmation)
      )
        return { status: "expired" };
      operation.intent.assertApplicable?.();
      return undefined;
    };
    // Confirmation never keeps a transaction or this queue occupied.
    await ports.drain();
    const afterDrain = validity();
    if (afterDrain) return afterDrain;
    if (
      (operation.intent.shoppingMove || operation.intent.dayMutation) &&
      (operation.intent.shoppingMove
        ? ports.commitShoppingMove
        : ports.commitDayMutation) &&
      !operation.confirmation &&
      !confirmation &&
      !ports.hasPendingAcceptedChanges?.(id)
    ) {
      setCommitting(operation, true);
      try {
        const result = operation.intent.shoppingMove
          ? await ports.commitShoppingMove!(
              operation.intent.shoppingMove,
              id,
              durableGenerations,
            )
          : await ports.commitDayMutation!(
              operation.intent.dayMutation!,
              id,
              durableGenerations,
            );
        if (result.status === "committed") {
          const nextGenerations =
            result.read.eventGenerations ?? durableGenerations;
          const invalidated = [
            ...new Set([
              ...Object.keys(durableGenerations),
              ...Object.keys(nextGenerations),
            ]),
          ].filter(
            (event) =>
              durableGeneration(durableGenerations, event) !==
              durableGeneration(nextGenerations, event),
          );
          durableGenerations = { ...nextGenerations };
          completed.add(id);
          deletePending(id);
          invalidate(invalidated);
          try {
            notifyApplyLifecycle(id, "start");
            ports.apply(result.read.snapshot, invalidated);
            notifyApplyLifecycle(id, "success");
          } catch (error) {
            notifyApplyLifecycle(id, "failure");
            const failure = new CommittedStateApplyError(error);
            stopWrites(failure);
            throw failure;
          }
          expirePending();
          return { status: "committed", snapshot: result.read.snapshot };
        }
      } finally {
        setCommitting(operation, false);
      }
      const afterCommand = validity();
      if (afterCommand) return afterCommand;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const beforeRead = validity();
      if (beforeRead) return beforeRead;
      const target = operation.intent.dayMutation
        ? dayMutationScope(operation.intent.dayMutation)
        : undefined;
      const scopedOperation =
        target && ports.readDayDurable && ports.commitDaySnapshot;
      const read = await (scopedOperation
        ? ports.readDayDurable!(target)
        : ports.readDurable());
      const nextGenerations = read.eventGenerations ?? durableGenerations;
      const externallyInvalidated = [
        ...new Set([
          ...Object.keys(durableGenerations),
          ...Object.keys(nextGenerations),
        ]),
      ].filter(
        (event) =>
          durableGeneration(durableGenerations, event) !==
          durableGeneration(nextGenerations, event),
      );
      durableGenerations = { ...nextGenerations };
      if (externallyInvalidated.length) {
        invalidate(externallyInvalidated);
        expirePending();
        try {
          ports.apply(
            scopedOperation ? read.snapshot : structuredClone(read.snapshot),
            externallyInvalidated,
          );
        } catch (error) {
          const failure = new CommittedStateApplyError(error);
          stopWrites(failure);
          throw failure;
        }
      }
      if (operation.generation !== generation(operation.intent.events))
        return { status: "expired" };
      const afterRead = validity();
      if (afterRead) return afterRead;
      // Planning includes retained edits as well as the latest other-tab values.
      // They may be previewed, but must be saved or discarded before this commit.
      const current = clonePlanningInput(
        scopedOperation
          ? scopeDaySnapshot(
              read.snapshot,
              target.eventName,
              target.day,
              target.additionalDays,
            )
          : read.snapshot,
      );
      registerItemGuardGenerations(current, durableGenerations);
      const planning = ports.readMutationCurrent?.(current, id) ?? current;
      registerItemGuardGenerations(planning, durableGenerations);
      // A previous review remains mandatory even if its original cause clears.
      // Capture the input before planners can mutate it in place.
      const before = operation.confirmation
        ? clonePlanningInput(planning)
        : undefined;
      let plan: MutationPlan;
      try {
        plan = operation.intent.plan(planning, operation.choices);
      } catch (error) {
        if (error instanceof MutationTargetMissingError) {
          // The other tab's removal is durable. End stale sessions and adopt
          // that snapshot without writing any part of this proposed edit.
          deletePending(id);
          invalidate(operation.intent.events);
          expirePending();
          ports.apply(
            scopedOperation ? read.snapshot : structuredClone(read.snapshot),
            operation.intent.events,
          );
        }
        throw error;
      }
      const review =
        plan.confirmation ??
        (operation.confirmation && before
          ? clearedConfirmation(operation.confirmation, before, plan.snapshot)
          : undefined);
      const afterPlan = validity();
      if (afterPlan) return afterPlan;
      if (review) {
        const signature = semanticSignature(review.comparison);
        if (!confirmation || confirmation.signature !== signature) {
          const token: ConfirmationToken = {
            operationId: id,
            generation: operation.generation,
            signature,
            sequence: ++sequence,
          };
          operation.token = token;
          operation.confirmation = review;
          notifyPendingStateChanged(id);
          return {
            status: "confirmation-required",
            token,
            confirmation: review,
          };
        }
      }
      if (plan.skipCommit) {
        deletePending(id);
        return { status: "expired" };
      }
      if (ports.hasPendingAcceptedChanges?.(id))
        throw new PendingAcceptedMutationError();
      const beforeCommit = validity();
      if (beforeCommit) return beforeCommit;
      try {
        setCommitting(operation, true);
        if (scopedOperation) {
          const committed = await ports.commitDaySnapshot!(
            plan.snapshot,
            read.expectedRoots,
            target,
          );
          plan.snapshot = committed.snapshot;
        } else
          await ports.commit(
            plan.snapshot,
            read.expectedRoots,
            read.snapshot,
            plan.invalidatedEvents,
          );
      } catch (error) {
        setCommitting(operation, false);
        if (isPersistenceWriteStopReason(error)) {
          stopWrites(error);
          throw error;
        }
        const afterFailure = validity();
        if (afterFailure) return afterFailure;
        if (
          error instanceof Error &&
          (error.name === "PersistenceConflict" ||
            error.name === "PersistenceConflictError")
        )
          continue;
        throw error;
      }
      durableGenerations = Object.fromEntries([
        ...Object.entries(durableGenerations),
        ...[...new Set(plan.invalidatedEvents ?? [])].map((event) => [
          event,
          durableGeneration(durableGenerations, event) + 1,
        ]),
      ]);
      invalidate(plan.invalidatedEvents ?? []);
      const result: MutationResult = {
        status: "committed",
        snapshot: plan.snapshot,
      };
      completed.add(id);
      deletePending(id);
      if (plan.eventIdentityChange) {
        try {
          ports.onEventIdentityCommitted?.(plan.eventIdentityChange);
        } catch {
          // An observer cannot change the result of a save that is committed.
        }
      }
      try {
        notifyApplyLifecycle(id, "start");
        ports.apply(plan.snapshot, plan.invalidatedEvents ?? []);
        notifyApplyLifecycle(id, "success");
      } catch (error) {
        notifyApplyLifecycle(id, "failure");
        const failure = new CommittedStateApplyError(error);
        stopWrites(failure);
        throw failure;
      }
      expirePending();
      return result;
    }
    throw new MutationConflictError();
  }
  async function executeItemBatch(batch: NonNullable<typeof openItemBatch>) {
    if (openItemBatch === batch) openItemBatch = null;
    const ids = batch.ids.filter((id) => pending.has(id) && !completed.has(id));
    try {
      await ports.drain();
      if (stopped) throw stopped;
      const operations = ids.map((id) => pending.get(id)!);
      if (!operations.length) return;
      if (
        operations.some(
          (operation) =>
            operation.generation !== generation(operation.intent.events) ||
            ports.hasPendingAcceptedChanges?.(operation.intent.id),
        )
      ) {
        for (const id of ids)
          batch.resolvers.get(id)?.resolve(await execute(id));
        return;
      }
      for (const operation of operations) setCommitting(operation, true);
      const result = await ports.commitItemContentEdits!(
        operations.flatMap(
          (operation) => operation.intent.itemContentEdits ?? [],
        ),
        ids,
        durableGenerations,
      );
      if (result.status === "review-required") {
        for (const operation of operations) setCommitting(operation, false);
        for (const id of ids)
          batch.resolvers.get(id)?.resolve(await execute(id));
        return;
      }
      durableGenerations = { ...result.read.eventGenerations };
      for (const id of ids) {
        completed.add(id);
        deletePending(id);
      }
      try {
        ports.apply(result.read.snapshot, []);
      } catch (error) {
        const failure = new CommittedStateApplyError(error);
        stopWrites(failure);
        throw failure;
      }
      for (const id of ids)
        batch.resolvers
          .get(id)
          ?.resolve({ status: "committed", snapshot: result.read.snapshot });
    } catch (error) {
      if (isPersistenceWriteStopReason(error)) stopWrites(error);
      for (const id of ids) {
        const operation = pending.get(id);
        if (operation) setCommitting(operation, false);
        batch.resolvers.get(id)?.reject(stopped ?? error);
      }
    } finally {
      for (const id of batch.ids) {
        if (!ids.includes(id))
          batch.resolvers.get(id)?.resolve({ status: "expired" });
      }
    }
  }
  return {
    enqueue,
    stopWrites,
    getWriteStopReason: () => stopped,
    pendingOperationCount: () => pending.size,
    readPendingRecovery() {
      return [...pending.values()].map((operation) => ({
        id: operation.intent.id,
        events: operation.intent.events,
        choices: operation.choices,
        confirmation: operation.confirmation,
        itemContentEdits: operation.intent.itemContentEdits,
        dayMutation: operation.intent.dayMutation,
        shoppingMove: operation.intent.shoppingMove,
      }));
    },
    getPendingState(id: string) {
      const operation = pending.get(id);
      return {
        requestPending: !!operation,
        canCancel: !!operation && !operation.committing && !stopped,
        confirmationPending: !!operation?.confirmation,
      };
    },
    request(intent: MutationIntent): Promise<MutationResult> {
      if (stopped) return Promise.reject(stopped);
      if (completed.has(intent.id))
        return Promise.resolve({
          status: "committed",
          snapshot: ports.readCurrent(),
        });
      if (openItemBatch?.resolvers.has(intent.id))
        return enqueue(() => execute(intent.id));
      if (
        intent.expectedGenerations &&
        Object.entries(intent.expectedGenerations).some(
          ([event, expected]) => (generations.get(event) ?? 0) !== expected,
        )
      )
        return Promise.resolve({ status: "expired" });
      if (!pending.has(intent.id) && !completed.has(intent.id))
        pending.set(intent.id, {
          intent,
          choices: {},
          generation: generation(intent.events),
        });
      notifyPendingStateChanged(intent.id);
      if (
        intent.itemContentEdits &&
        ports.commitItemContentEdits &&
        !pending.get(intent.id)?.confirmation
      ) {
        if (!openItemBatch) {
          const batch = {
            ids: [] as string[],
            resolvers: new Map<
              string,
              {
                resolve(result: MutationResult): void;
                reject(error: unknown): void;
              }
            >(),
          };
          openItemBatch = batch;
          void enqueue(() => executeItemBatch(batch)).catch((error) => {
            for (const resolver of batch.resolvers.values())
              resolver.reject(error);
          });
          openItemBatch = batch;
        }
        const batch = openItemBatch;
        batch.ids.push(intent.id);
        return new Promise<MutationResult>((resolve, reject) =>
          batch.resolvers.set(intent.id, { resolve, reject }),
        );
      }
      openItemBatch = null;
      return enqueue(() => execute(intent.id));
    },
    retry(operationId: string): Promise<MutationResult> {
      return enqueue(() => execute(operationId));
    },
    discard(operationId: string): boolean {
      if (pending.get(operationId)?.committing) return false;
      return deletePending(operationId);
    },
    choose(
      token: ConfirmationToken,
      choiceId: string,
      value: string,
    ): Promise<MutationResult> {
      return enqueue(() => {
        const operation = pending.get(token.operationId);
        if (
          !operation ||
          operation.generation !== generation(operation.intent.events)
        )
          return { status: "expired" };
        const choice = operation.confirmation?.choices?.find(
          (entry) => entry.id === choiceId,
        );
        if (
          token.generation !== operation.generation ||
          !choice?.options.some((option) => option.value === value)
        ) {
          return operation.token && operation.confirmation
            ? {
                status: "confirmation-required",
                token: operation.token,
                confirmation: operation.confirmation,
              }
            : { status: "expired" };
        }
        operation.choices = { ...operation.choices, [choiceId]: value };
        // Rapid choices may come from the previous preview of this same operation.
        // Apply the selection to the latest data and renew the token; never write.
        return execute(token.operationId);
      });
    },
    confirm(token: ConfirmationToken): Promise<MutationResult> {
      return enqueue(() => execute(token.operationId, token));
    },
    cancel(token: ConfirmationToken): boolean {
      const operation = pending.get(token.operationId);
      if (operation?.token !== token || operation.committing) return false;
      return deletePending(token.operationId);
    },
    initializeEventGenerations(read: ApplicationSnapshotRead): void {
      durableGenerations = { ...read.eventGenerations };
    },
    invalidate,
    generation: (event: string): number => generations.get(event) ?? 0,
    durableGeneration: (event: string): number =>
      durableGeneration(durableGenerations, event),
    durableEventGenerations: (): Readonly<Record<string, number>> =>
      durableGenerations,
    createBackupFile: async (): Promise<ApplicationBackupFile> => {
      if (!ports.createBackupFile)
        throw new Error("Backup worker is unavailable.");
      openItemBatch = null;
      const captured = await tail.then(() => ({
        base: ports.readCurrent(),
        accepted: (ports.readExportCurrent ?? ports.readCurrent)(),
      }));
      return ports.createBackupFile(captured.base, captured.accepted);
    },
    // Wait for earlier mutations, then preserve the accepted in-memory values.
    // Export is read-only and must remain available when persistence fails.
    readExportSnapshot: (): Promise<PersistenceSnapshot> =>
      enqueue(() =>
        structuredClone((ports.readExportCurrent ?? ports.readCurrent)()),
      ),
    // The export options keep this read while they are open. A day map is
    // replaced and never written into, so the read shares each day map and
    // copies everything else: a later map replacement does not reach it.
    readExportOptionsSnapshot: (): Promise<PersistenceSnapshot> =>
      enqueue(() =>
        clonePlanningInput((ports.readExportCurrent ?? ports.readCurrent)()),
      ),
  };
}

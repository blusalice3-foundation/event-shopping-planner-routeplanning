import { ownValue } from "../../../utils/ownRecord";
import { recordEntry, setOwnValue } from "../../../utils/ownRecord";
import {
  semanticEqual,
  semanticEqualOnce,
  semanticEqualRecordsOnce,
  type SemanticEqualPairs,
} from "../../../utils/semanticEquality";
import type { ApplicationSnapshotCommitContext } from "../../../app/commands/ApplicationSnapshotCommitPort";
import { interpretLegacyGroup } from "./context";
import { preserveDayBucketKeys } from "./dayBuckets";
import { resolveSimpleKey } from "./context";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import type { MutationPlan } from "../../../app/commands/applicationMutationCoordinator";
import { MutationTargetMissingError } from "../../../app/commands/applicationMutationCoordinator";
import type { ShoppingItem } from "../../../types/item";
import type {
  DayMapData,
  HallDefinition,
  HallRouteSettings,
  RouteSettings,
} from "../../../types/map";
import { getMaplessKey, MAPLESS_HALL_KEY } from "../../../types/map";
import type {
  HallGroupRef,
  HallRef,
  HallSelectionIntent,
} from "../../../types/consistency";
import { createEventConsistency } from "../../../types/consistency";
import { newHallGroupIndex } from "./hallOrderPlacement";
import {
  existingDayKey,
  collectEventDays,
  dayMapDependencies,
  ensureDayConsistency,
  ensureVisitContext,
  getContextHalls,
  getDayConsistency,
  hallGroupKey,
  resolveDayMap,
  sameDay,
  sameHall,
} from "./context";
import {
  applyMembershipIntent,
  createMembershipIndex,
  createMembershipResolver,
  resolveLocation,
  resolveMembership,
  removeResolvedManualHallPending,
  type MembershipIndex,
} from "./membership";
import {
  decodeHallGroup,
  decodeHallRef,
  encodeHallRef,
  encodeHallGroup,
  projectConsistencySnapshot,
} from "./projection";
import { mapContextEntries } from "./migration";
import { reconcileConsistencyReferences } from "./references";
import {
  normalizeExecutionVisitDay,
  projectItemsToExecutionVisits,
} from "../../../utils/visitProjection";

import {
  dayMergeChoicePrefix,
  planWithDayMerges,
  type MutationDay,
} from "./dayMergeMutation";
import { duplicateEventDays } from "./dayMerge";
import type { MutationChoices } from "../../../app/commands/applicationMutationCoordinator";

/** Replace one map's polygon slots without borrowing another day's simple refs. */
function replaceMapHallEntries<T>(
  previous: readonly T[],
  incoming: readonly T[],
  mapKey: string,
  hallFor: (entry: T) => HallRef | null,
): T[] {
  const belongs = (entry: T) => {
    const hall = hallFor(entry);
    return hall?.kind === "map" && hall.mapKey === mapKey;
  };
  const replacement = incoming.filter(belongs);
  const result: T[] = [];
  let inserted = false;
  for (const entry of previous) {
    if (belongs(entry)) {
      if (!inserted) result.push(...replacement);
      inserted = true;
    } else result.push(entry);
  }
  if (!inserted) result.push(...replacement);
  return result;
}
const equal = semanticEqual;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
/**
 * Copies a patched map store for a plan. A branch that already is the
 * source's own object (an untouched day map, or its untouched cells) is
 * immutable geometry and is kept by reference; everything else is copied.
 */
function clonePatchedMapData(value: unknown, source: unknown): unknown {
  if (value === source || value === null || typeof value !== "object")
    return value;
  if (
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    !isRecord(source)
  )
    return structuredClone(value);
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value))
    Object.defineProperty(result, key, {
      value: clonePatchedMapData(
        ownValue(value as Record<string, unknown>, key),
        ownValue(source, key),
      ),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return result;
}
/** Captures changed fields instead of carrying an old whole snapshot into the queue. */
export function applyChangedFields(
  base: unknown,
  desired: unknown,
  latest: unknown,
  options: { requireExistingTargets?: boolean } = {},
): unknown {
  if (equal(base, desired)) return latest;
  if (
    latest === undefined &&
    desired !== undefined &&
    (isRecord(base) || Array.isArray(base))
  ) {
    if (options.requireExistingTargets) throw new MutationTargetMissingError();
    return latest;
  }
  if (isRecord(base) && isRecord(desired) && isRecord(latest)) {
    const result = { ...latest };
    for (const key of new Set([
      ...Object.keys(base),
      ...Object.keys(desired),
    ])) {
      if (equal(ownValue(base, key), ownValue(desired, key))) continue;
      const value = Object.prototype.hasOwnProperty.call(desired, key)
        ? applyChangedFields(
            ownValue(base, key),
            ownValue(desired, key),
            ownValue(latest, key),
            options,
          )
        : undefined;
      if (value === undefined) delete result[key];
      else
        Object.defineProperty(result, key, {
          value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
    }
    return result;
  }
  const identifiable = (
    value: unknown,
  ): value is Array<Record<string, unknown> & { id: string }> =>
    Array.isArray(value) &&
    value.every((entry) => isRecord(entry) && typeof entry.id === "string");
  if (identifiable(base) && identifiable(desired) && identifiable(latest)) {
    const baseById = new Map(base.map((entry) => [entry.id, entry]));
    const desiredById = new Map(desired.map((entry) => [entry.id, entry]));
    const latestById = new Map(latest.map((entry) => [entry.id, entry]));
    const surviving = latest.filter(
      (entry) => !baseById.has(entry.id) || desiredById.has(entry.id),
    );
    const orderedKnown = desired
      .filter((entry) => latestById.has(entry.id) || !baseById.has(entry.id))
      .map((entry) => entry.id);
    let index = 0;
    const orderChanged = !equal(
      base.map((entry) => entry.id),
      desired.map((entry) => entry.id),
    );
    const order = surviving.map((entry) =>
      orderChanged && desiredById.has(entry.id)
        ? orderedKnown[index++]
        : entry.id,
    );
    if (!orderChanged) index = orderedKnown.length;
    order.push(...orderedKnown.slice(index));
    return [...new Set(order)].map((id) => {
      const desiredItem = desiredById.get(id),
        old = baseById.get(id),
        current = latestById.get(id);
      return desiredItem
        ? current && old
          ? applyChangedFields(old, desiredItem, current, options)
          : structuredClone(desiredItem)
        : current;
    });
  }
  if (
    Array.isArray(base) &&
    Array.isArray(desired) &&
    Array.isArray(latest) &&
    [...base, ...desired, ...latest].every((value) => typeof value === "string")
  ) {
    const old = new Set(base as string[]);
    const wanted = new Set(desired as string[]);
    const current = new Set(latest as string[]);
    const ordered = [...new Set(desired as string[])].filter(
      (id) => current.has(id) || !old.has(id),
    );
    const survivors = [...new Set(latest as string[])].filter(
      (id) => !old.has(id) || wanted.has(id),
    );
    let index = 0;
    const result = survivors.map((id) =>
      wanted.has(id) ? ordered[index++] : id,
    );
    return [...new Set([...result, ...ordered.slice(index)])];
  }
  return structuredClone(desired);
}
export interface ChangedFieldConflict {
  path: string[];
  baseline: unknown;
  current: unknown;
  desired: unknown;
}
/** Only fields changed by both writers to different values need approval. */
export function changedFieldConflicts(
  base: unknown,
  desired: unknown,
  latest: unknown,
  path: string[] = [],
): ChangedFieldConflict[] {
  if (equal(base, desired) || equal(base, latest) || equal(desired, latest))
    return [];
  if (isRecord(base) && isRecord(desired) && isRecord(latest))
    return [
      ...new Set([...Object.keys(base), ...Object.keys(desired)]),
    ].flatMap((key) =>
      changedFieldConflicts(
        ownValue(base, key),
        ownValue(desired, key),
        ownValue(latest, key),
        [...path, key],
      ),
    );
  const identifiable = (
    value: unknown,
  ): value is Array<Record<string, unknown> & { id: string }> =>
    Array.isArray(value) &&
    value.every((entry) => isRecord(entry) && typeof entry.id === "string");
  if (identifiable(base) && identifiable(desired) && identifiable(latest)) {
    const old = new Map(base.map((entry) => [entry.id, entry]));
    const wanted = new Map(desired.map((entry) => [entry.id, entry]));
    const current = new Map(latest.map((entry) => [entry.id, entry]));
    return [...new Set([...old.keys(), ...wanted.keys()])].flatMap((id) =>
      // A remotely removed item is not resurrected by applyChangedFields.
      old.has(id) && wanted.has(id) && !current.has(id)
        ? []
        : changedFieldConflicts(old.get(id), wanted.get(id), current.get(id), [
            ...path,
            id,
          ]),
    );
  }
  return [{ path, baseline: base, current: latest, desired }];
}
export function confirmChangedFieldConflicts(
  plan: MutationPlan,
  conflicts: ChangedFieldConflict[],
): MutationPlan {
  if (!conflicts.length) return plan;
  const labels: Record<string, string> = {
    remarks: "メモ",
    title: "アイテム名",
    circle: "サークル",
    price: "金額",
    quantity: "数量",
    purchaseStatus: "購入状態",
    eventDate: "日付",
    block: "ブロック",
    number: "番号",
    priorityLevel: "優先度",
    eventLists: "アイテム",
    eventMetadata: "イベント情報",
    dayModes: "日付別モード",
    executeModeItems: "実行列",
    hallDefinitions: "ホール定義",
    eventConsistency: "関連設定",
    mapData: "マップ",
    routeSettings: "経路設定",
  };
  const display = (value: unknown) =>
    value === undefined ? "（未設定）" : JSON.stringify(value);
  return {
    ...plan,
    confirmation: {
      ...plan.confirmation,
      title: "競合する更新を確認",
      details: [
        ...conflicts.map(
          (conflict) =>
            `${conflict.path.map((key) => labels[key] ?? key).join(" / ")}: 編集開始時 ${display(conflict.baseline)} → 現在 ${display(conflict.current)}。今回 ${display(conflict.desired)} に変更します。`,
        ),
        ...(plan.confirmation?.details ?? []),
      ],
      comparison: { conflicts, related: plan.confirmation?.comparison ?? null },
    },
  };
}
export interface MutationContext extends ApplicationSnapshotCommitContext {
  eventName: string | null;
  day: string;
  mapKey?: string | null;
  selection?: { itemId: string; intent: HallSelectionIntent };
  confirm?: boolean;
  mergeDuplicateDays?: boolean;
  /**
   * この保存で、ボタンによって候補列から実行列へ入った品目。これらだけで出来た
   * 新しい優先のグループは、ホール順の、同じホールの通常のグループの直前へ入れる。
   */
  enteredByButton?: readonly string[];
}
function projectedMutationDays(
  source: PersistenceSnapshot,
  patch: Partial<PersistenceSnapshot>,
  input: MutationContext,
  projected: PersistenceSnapshot,
): MutationDay[] {
  if (input.mergeDuplicateDays === false) return [];
  const targets: MutationDay[] = [];
  const add = (eventName: string, day: string) =>
    targets.push({ eventName, day });
  if (input.eventName) add(input.eventName, input.day);

  for (const [eventName, items] of Object.entries(patch.eventLists ?? {})) {
    const old = (recordEntry(projected.eventLists, eventName) ??
      []) as ShoppingItem[];
    const next = items as ShoppingItem[];
    const oldById = new Map(
      old.map((item, index) => [item.id, { item, index }]),
    );
    const newById = new Map(
      next.map((item, index) => [item.id, { item, index }]),
    );
    for (const id of new Set([...oldById.keys(), ...newById.keys()])) {
      const before = oldById.get(id),
        after = newById.get(id);
      if (!equal(before, after)) {
        if (before) add(eventName, before.item.eventDate);
        if (after) add(eventName, after.item.eventDate);
      }
    }
  }
  for (const store of ["executeModeItems", "dayModes"] as const)
    for (const [eventName, days] of Object.entries(patch[store] ?? {}))
      for (const day of new Set([
        ...Object.keys(days),
        ...Object.keys(recordEntry(projected[store], eventName) ?? {}),
      ]))
        if (!equal(days[day], recordEntry(projected[store], eventName)?.[day]))
          add(eventName, day);
  for (const [eventName, routes] of Object.entries(input.routeDays ?? {}))
    for (const days of Object.values(routes))
      for (const day of days) add(eventName, day);
  for (const eventName of new Set([
    ...Object.keys(patch.hallDefinitions ?? {}),
    ...Object.keys(patch.mapData ?? {}),
  ])) {
    const maps = (recordEntry(patch.mapData, eventName) ??
      recordEntry(source.mapData, eventName)) as Record<string, DayMapData>;
    const changedMaps = new Set<string>();
    for (const store of ["hallDefinitions", "mapData"] as const) {
      if (!recordEntry(patch[store], eventName)) continue;
      for (const key of new Set([
        ...Object.keys(recordEntry(source[store], eventName) ?? {}),
        ...Object.keys(recordEntry(patch[store], eventName)),
      ])) {
        if (
          equal(
            recordEntry(source[store], eventName)?.[key],
            recordEntry(patch[store], eventName)[key],
          )
        )
          continue;
        if (key.startsWith(`${MAPLESS_HALL_KEY}:`))
          add(eventName, key.slice(MAPLESS_HALL_KEY.length + 1));
        else changedMaps.add(key);
      }
    }
    for (const day of collectEventDays(
      (recordEntry(source.eventLists, eventName) as ShoppingItem[]) ?? [],
      recordEntry(source.executeModeItems, eventName),
      recordEntry(source.dayModes, eventName),
      recordEntry(source.eventConsistency, eventName)?.days,
    )) {
      if (
        dayMapDependencies(
          maps,
          recordEntry(source.eventConsistency, eventName),
          day,
        ).some((key) => changedMaps.has(key))
      )
        add(eventName, day);
    }
  }
  return targets;
}

function remapProjectedHalls(
  value: Partial<PersistenceSnapshot>,
  merged: PersistenceSnapshot,
  remapHall: (eventName: string, hall: HallRef) => HallRef,
): Partial<PersistenceSnapshot> {
  const result = { ...value };
  const refId = (id: string, name: string) => {
    const ref = decodeHallRef(id);
    return ref ? encodeHallRef(remapHall(name, ref)) : id;
  };
  const groupId = (id: string, name: string) => {
    const group = decodeHallGroup(id);
    return group
      ? encodeHallGroup({
          ...group,
          hall: group.hall ? remapHall(name, group.hall) : null,
        })
      : id;
  };
  if (value.eventLists)
    result.eventLists = Object.fromEntries(
      Object.entries(value.eventLists).map(([name, items]) => [
        name,
        (items as ShoppingItem[]).map((item) =>
          item.manualHallId
            ? { ...item, manualHallId: refId(item.manualHallId, name) }
            : item,
        ),
      ]),
    );
  if (value.hallDefinitions)
    result.hallDefinitions = Object.fromEntries(
      Object.entries(value.hallDefinitions).map(([name, sources]) => {
        const definitions: Record<string, HallDefinition[]> = {};
        for (const [key, halls] of Object.entries(sources)) {
          const simple = key.startsWith(`${MAPLESS_HALL_KEY}:`)
            ? resolveSimpleKey(
                recordEntry(merged.hallDefinitions, name),
                key.slice(MAPLESS_HALL_KEY.length + 1),
              )
            : undefined;
          const target =
            simple?.status === "resolved"
              ? getMaplessKey(
                  normalizeExecutionVisitDay(
                    simple.key.slice(MAPLESS_HALL_KEY.length + 1),
                  ),
                )
              : key;
          const mapped = (halls as HallDefinition[]).map((hall) => ({
            ...hall,
            id: refId(hall.id, name),
          }));
          definitions[target] = [
            ...new Map(
              [...(definitions[target] ?? []), ...mapped].map((hall) => [
                hall.id,
                hall,
              ]),
            ).values(),
          ];
        }
        return [name, definitions];
      }),
    );
  if (value.hallRouteSettings)
    result.hallRouteSettings = Object.fromEntries(
      Object.entries(value.hallRouteSettings).map(([name, sources]) => [
        name,
        Object.fromEntries(
          Object.entries(sources).map(([key, raw]) => {
            const settings = raw as HallRouteSettings;
            return [
              key,
              {
                ...settings,
                hallOrder: settings.hallOrder.map((id) => groupId(id, name)),
                hallVisitLists: settings.hallVisitLists.map((list) => ({
                  ...list,
                  hallId: groupId(list.hallId, name),
                })),
              },
            ];
          }),
        ),
      ]),
    );
  return result;
}

export function planProjectedMutation(
  source: PersistenceSnapshot,
  patch: Partial<PersistenceSnapshot>,
  input: MutationContext,
  choices: MutationChoices = {},
  currentProjection?: PersistenceSnapshot,
  reuseUnchangedMapData = false,
  // The patched map store is the caller's own fresh copy: use it as it is.
  ownsPatchedMapData = false,
): MutationPlan {
  return planProjectedMutationWithOwnership(
    source,
    patch,
    input,
    choices,
    currentProjection,
    reuseUnchangedMapData,
    false,
    false,
    ownsPatchedMapData,
  );
}

/** Only order/membership proposals own the reference stores built before repair. */
export function planShoppingOrderMutation(
  source: PersistenceSnapshot,
  patch: Partial<PersistenceSnapshot>,
  input: Pick<MutationContext, "eventName" | "day" | "enteredByButton">,
  choices: MutationChoices,
  currentProjection: PersistenceSnapshot,
  reuseReadonlyItems = false,
): MutationPlan {
  if (
    Object.keys(patch).some(
      (key) => key !== "eventLists" && key !== "executeModeItems",
    )
  )
    throw new Error("Shopping order patches cannot change other stores.");
  return planProjectedMutationWithOwnership(
    source,
    patch,
    input,
    choices,
    currentProjection,
    true,
    true,
    reuseReadonlyItems,
  );
}

function planProjectedMutationWithOwnership(
  source: PersistenceSnapshot,
  patch: Partial<PersistenceSnapshot>,
  input: MutationContext,
  choices: MutationChoices = {},
  currentProjection?: PersistenceSnapshot,
  reuseUnchangedMapData = false,
  ownShoppingRepairInput = false,
  reuseReadonlyItems = false,
  ownsPatchedMapData = false,
): MutationPlan {
  // All stages read the same unmodified source until a day merge replaces it.
  const projection =
    currentProjection ??
    projectConsistencySnapshot(source, input.eventName, input.day);
  const targets = projectedMutationDays(source, patch, input, projection);
  const reviewedPatch = { ...patch };
  // Retain an explicit reviewed mode if another writer has already resolved
  // the duplicate buckets before this operation is recalculated.
  for (const { eventName, day } of targets) {
    const mode = choices[`${dayMergeChoicePrefix(eventName, day)}mode`];
    if (mode !== "edit" && mode !== "execute" && mode !== "focus") continue;
    reviewedPatch.dayModes = {
      ...(reviewedPatch.dayModes ?? projection.dayModes),
      [eventName]: {
        ...(recordEntry(reviewedPatch.dayModes, eventName) ??
          recordEntry(projection.dayModes, eventName)),
        [normalizeExecutionVisitDay(day)]: mode,
      },
    };
  }
  const defaults: Record<string, string> = {};
  for (const { eventName, day } of targets) {
    const mode = Object.entries(
      recordEntry(patch.dayModes, eventName) ?? {},
    ).find(
      ([key, value]) =>
        sameDay(key, day) &&
        !equal(recordEntry(projection.dayModes, eventName)?.[key], value),
    )?.[1];
    if (mode !== undefined)
      defaults[`${dayMergeChoicePrefix(eventName, day)}mode`] = mode;
  }
  return planWithDayMerges(
    source,
    targets,
    choices,
    (merged, remapHall) => {
      if (merged === source)
        return planProjectedMutationAfterMerge(
          source,
          reviewedPatch,
          input,
          projection,
          reuseUnchangedMapData,
          ownShoppingRepairInput,
          reuseReadonlyItems,
          ownsPatchedMapData,
        );
      const before = remapProjectedHalls(projection, merged, remapHall);
      const after = projectConsistencySnapshot(
        merged,
        input.eventName,
        input.day,
      );
      const rebased = Object.fromEntries(
        Object.entries(
          remapProjectedHalls(reviewedPatch, merged, remapHall),
        ).map(([key, desired]) => [
          key,
          applyChangedFields(
            before[key as keyof PersistenceSnapshot],
            desired,
            after[key as keyof PersistenceSnapshot],
          ),
        ]),
      ) as Partial<PersistenceSnapshot>;
      // The merge's final mode already includes the requested change as its
      // default. Reapplying the original patch would overwrite the reviewed choice.
      if (rebased.dayModes)
        for (const { eventName, day } of targets) {
          if (
            !duplicateEventDays(source, eventName).includes(
              normalizeExecutionVisitDay(day),
            )
          )
            continue;
          const key = normalizeExecutionVisitDay(day);
          const mode = recordEntry(after.dayModes, eventName)?.[key];
          if (mode === undefined) continue;
          setOwnValue(rebased.dayModes, eventName, {
            ...Object.fromEntries(
              Object.entries(
                recordEntry(rebased.dayModes, eventName) ?? {},
              ).filter(([candidate]) => !sameDay(candidate, day)),
            ),
            [key]: mode,
          });
        }
      return planProjectedMutationAfterMerge(merged, rebased, {
        ...input,
        selection:
          input.selection?.intent.kind === "select"
            ? {
                ...input.selection,
                intent: {
                  ...input.selection.intent,
                  hall: remapHall(
                    input.eventName ?? "",
                    input.selection.intent.hall,
                  ),
                },
              }
            : input.selection,
      });
    },
    defaults,
  );
}

function planProjectedMutationAfterMerge(
  source: PersistenceSnapshot,
  patch: Partial<PersistenceSnapshot>,
  input: MutationContext,
  beforeProjection = projectConsistencySnapshot(
    source,
    input.eventName,
    input.day,
  ),
  reuseUnchangedMapData = false,
  ownShoppingRepairInput = false,
  reuseReadonlyItems = false,
  ownsPatchedMapData = false,
): MutationPlan {
  const proposed = { ...beforeProjection, ...patch };
  // Day maps do not change while this plan runs; each pair is compared once.
  const comparedMaps: SemanticEqualPairs = new Map();
  // The state layer owns immutable geometry. Map edits and public callers
  // retain the original copy isolation; other UI edits do not copy all cells.
  const keepMapData = reuseUnchangedMapData && patch.mapData === undefined;
  // A patched map store replaces the source's below; do not copy that first.
  const cloneSource =
    keepMapData || patch.mapData !== undefined
      ? { ...source, mapData: {} }
      : source;
  // Only planShoppingMove discards these read-only planner items at its boundary.
  // Public planners and the day-merge path retain their original copy isolation.
  const shareItems = reuseReadonlyItems && ownShoppingRepairInput;
  const next = structuredClone(
    shareItems ? { ...cloneSource, eventLists: {} } : cloneSource,
  );
  if (keepMapData) next.mapData = source.mapData;
  if (shareItems) next.eventLists = source.eventLists;
  const details: string[] = [];
  const comparisons: unknown[] = [];
  const affectedContexts: Array<{
    eventName: string;
    day: string;
    mapKey: string | null;
  }> = [];
  const standard = [
    "eventMetadata",
    "mapData",
    "mapRotationSettings",
    "mapViewportSettings",
    "eventConsistency",
  ] as const;
  for (const key of standard)
    if (patch[key] !== undefined)
      Object.assign(next, {
        [key]:
          key === "mapData"
            ? ownsPatchedMapData
              ? patch.mapData
              : clonePatchedMapData(patch.mapData, source.mapData)
            : structuredClone(patch[key]),
      });
  for (const key of ["executeModeItems", "dayModes"] as const)
    if (patch[key])
      Object.assign(next, {
        [key]: Object.fromEntries(
          Object.entries(patch[key]).map(([name, days]) => [
            name,
            equal(days, recordEntry(beforeProjection[key], name))
              ? recordEntry(
                  ownShoppingRepairInput ? next[key] : source[key],
                  name,
                )
              : preserveDayBucketKeys(
                  recordEntry(source[key], name) as
                    | Record<string, unknown>
                    | undefined,
                  ownShoppingRepairInput ? structuredClone(days) : days,
                ),
          ]),
        ),
      });
  for (const eventName of Object.keys(next.eventLists))
    if (!recordEntry(next.eventConsistency, eventName))
      setOwnValue(next.eventConsistency, eventName, createEventConsistency());
  if (patch.hallDefinitions) {
    next.hallDefinitions = Object.fromEntries(
      Object.entries(patch.hallDefinitions).map(([eventName, sources]) => [
        eventName,
        Object.fromEntries(
          Object.entries(sources).map(([key, raw]) => [
            key.startsWith(`${MAPLESS_HALL_KEY}:`)
              ? (() => {
                  const found = resolveSimpleKey(
                    recordEntry(source.hallDefinitions, eventName),
                    key.slice(MAPLESS_HALL_KEY.length + 1),
                  );
                  if (found.status === "ambiguous")
                    throw new Error("日付別ホールの統合を確認してください。");
                  return found.status === "resolved" ? found.key : key;
                })()
              : key,
            (raw as HallDefinition[]).map((hall) => ({
              ...hall,
              id: decodeHallRef(hall.id)?.hallId ?? hall.id,
            })),
          ]),
        ),
      ]),
    );
  }
  if (patch.eventLists) {
    next.eventLists = Object.fromEntries(
      Object.entries(patch.eventLists).map(([eventName, raw]) => [
        eventName,
        (raw as ShoppingItem[]).map((item) => {
          const canonical = { ...item };
          delete canonical.manualHallId;
          return canonical;
        }),
      ]),
    );

    for (const eventName of Object.keys(next.eventLists))
      if (!recordEntry(next.eventConsistency, eventName))
        setOwnValue(next.eventConsistency, eventName, createEventConsistency());
  }
  // Route updates carry an explicit day; a map name is never a day bucket.
  for (const eventName of new Set([
    ...(patch.hallRouteSettings
      ? [
          ...Object.keys(patch.hallRouteSettings),
          ...Object.keys(beforeProjection.hallRouteSettings),
        ]
      : []),
    ...(patch.routeSettings
      ? [
          ...Object.keys(patch.routeSettings),
          ...Object.keys(beforeProjection.routeSettings),
        ]
      : []),
  ])) {
    const event = recordEntry(next.eventConsistency, eventName);
    if (!event) continue;
    const changedRoutes =
      !equal(
        patch.hallRouteSettings
          ? recordEntry(patch.hallRouteSettings, eventName)
          : recordEntry(beforeProjection.hallRouteSettings, eventName),
        recordEntry(beforeProjection.hallRouteSettings, eventName),
      ) ||
      !equal(
        patch.routeSettings
          ? recordEntry(patch.routeSettings, eventName)
          : recordEntry(beforeProjection.routeSettings, eventName),
        recordEntry(beforeProjection.routeSettings, eventName),
      );
    if (!changedRoutes) continue;
    const routeDays = (key: string) =>
      input.routeDays?.[eventName]?.[key] ?? [input.day];
    const routeDay = (day: string) =>
      ensureDayConsistency(event, day, [
        recordEntry(next.executeModeItems, eventName),
        recordEntry(next.dayModes, eventName),
      ]);
    for (const [key, raw] of Object.entries(
      recordEntry(patch.hallRouteSettings, eventName) ?? {},
    )) {
      if (
        equal(
          raw,
          recordEntry(beforeProjection.hallRouteSettings, eventName)?.[key],
        )
      )
        continue;
      for (const day of routeDays(key)) {
        const targetDay = routeDay(day);
        const mapKey = key.startsWith(`${MAPLESS_HALL_KEY}:`) ? null : key;
        const target = ensureVisitContext(targetDay, mapKey);
        const settings = raw as HallRouteSettings;
        const sharesSourceMap =
          !!input.polygonHallSyncTargetDays?.[eventName]?.[key]?.includes(day);
        const polygonSync =
          mapKey !== null &&
          (sharesSourceMap ||
            !!input.polygonHallSyncTargets?.[eventName]?.includes(key));
        const decodeGroup = (id: string) => {
          const decoded = decodeHallGroup(id);
          if (decoded) return decoded;
          const candidates = interpretLegacyGroup(
            id,
            getContextHalls(
              recordEntry(next.hallDefinitions, eventName) as Record<
                string,
                HallDefinition[]
              >,
              sharesSourceMap ? input.day : day,
              mapKey,
            ),
          );
          return candidates.length === 1 ? candidates[0] : null;
        };
        const previousOrder = target.hallOrder;
        const nextOrder = settings.hallOrder.map((id) => {
          const group = decodeGroup(id);
          if (!group) throw new Error("巡回先の保存元を確認してください。");
          return group;
        });
        target.hallOrder = polygonSync
          ? replaceMapHallEntries(
              previousOrder,
              nextOrder,
              mapKey!,
              (group) => group.hall,
            )
          : nextOrder;
        const previousLists = target.hallVisitLists;
        const decodedLists = settings.hallVisitLists.map((list) => {
          const group = decodeGroup(list.hallId);
          if (!group) throw new Error("訪問先の保存元を確認してください。");
          return { group, itemIds: [...list.itemIds] };
        });
        // Reserve unchanged lists first, including lists moved within one group.
        // Match remaining split lists in group order; never reuse another list's metadata.
        const used = new Set<number>();
        const matches = decodedLists.map((list) => {
          const index = previousLists.findIndex(
            (old, index) =>
              !used.has(index) &&
              hallGroupKey(old.group) === hallGroupKey(list.group) &&
              equal(old.itemIds, list.itemIds),
          );
          if (index >= 0) used.add(index);
          return index;
        });
        target.hallVisitLists = decodedLists.map((list, index) => {
          const oldIndex =
            matches[index] >= 0
              ? matches[index]
              : previousLists.findIndex(
                  (old, index) =>
                    !used.has(index) &&
                    hallGroupKey(old.group) === hallGroupKey(list.group),
                );
          if (oldIndex >= 0) used.add(oldIndex);
          const old = previousLists[oldIndex];
          return {
            ...list,
            ...(old?.legacyHallId !== undefined
              ? { legacyHallId: old.legacyHallId }
              : {}),
          };
        });
        if (polygonSync)
          target.hallVisitLists = replaceMapHallEntries(
            previousLists,
            target.hallVisitLists,
            mapKey!,
            (list) => list.group.hall,
          );
      }
    }
    if (patch.hallRouteSettings) {
      for (const key of Object.keys(
        recordEntry(beforeProjection.hallRouteSettings, eventName) ?? {},
      ))
        if (
          !Object.prototype.hasOwnProperty.call(
            recordEntry(patch.hallRouteSettings, eventName) ?? {},
            key,
          )
        ) {
          for (const day of routeDays(key)) {
            const context = ensureVisitContext(
              routeDay(day),
              key.startsWith(`${MAPLESS_HALL_KEY}:`) ? null : key,
            );
            context.hallOrder = [];
            context.hallVisitLists = [];
          }
        }
    }
    if (patch.routeSettings) {
      for (const key of Object.keys(
        recordEntry(beforeProjection.routeSettings, eventName) ?? {},
      ))
        if (
          !Object.prototype.hasOwnProperty.call(
            recordEntry(patch.routeSettings, eventName) ?? {},
            key,
          )
        )
          for (const day of routeDays(key))
            ensureVisitContext(routeDay(day), key).route = null;
    }
    for (const [mapKey, raw] of Object.entries(
      recordEntry(patch.routeSettings, eventName) ?? {},
    )) {
      if (
        !equal(
          raw,
          recordEntry(beforeProjection.routeSettings, eventName)?.[mapKey],
        )
      )
        for (const day of routeDays(mapKey))
          ensureVisitContext(routeDay(day), mapKey).route = structuredClone(
            raw as RouteSettings,
          );
    }
  }
  for (const [eventName, rawItems] of Object.entries(next.eventLists)) {
    const items = rawItems as ShoppingItem[];
    const currentById = new Map(items.map((item) => [item.id, item]));
    const previous = new Map(
      (
        (recordEntry(source.eventLists, eventName) as
          | ShoppingItem[]
          | undefined) ?? []
      ).map((item) => [item.id, item]),
    );
    const oldDisplayed = new Map(
      (
        (recordEntry(beforeProjection.eventLists, eventName) as
          | ShoppingItem[]
          | undefined) ?? []
      ).map((item) => [item.id, item]),
    );
    const newDisplayed = new Map(
      (
        (recordEntry(proposed.eventLists, eventName) as
          | ShoppingItem[]
          | undefined) ?? []
      ).map((item) => [item.id, item]),
    );
    const maps = (recordEntry(next.mapData, eventName) ?? {}) as Record<
      string,
      DayMapData
    >;
    const definitions = (recordEntry(next.hallDefinitions, eventName) ??
      {}) as Record<string, HallDefinition[]>;
    const event = recordEntry(next.eventConsistency, eventName);
    const definitionChanged =
      !equal(
        recordEntry(source.hallDefinitions, eventName),
        recordEntry(next.hallDefinitions, eventName),
      ) ||
      !semanticEqualRecordsOnce(
        recordEntry(source.mapData, eventName),
        recordEntry(next.mapData, eventName),
        comparedMaps,
      );
    const changedDefinitionKeys = new Set(
      [
        ...Object.keys(recordEntry(source.hallDefinitions, eventName) ?? {}),
        ...Object.keys(definitions),
      ].filter(
        (key) =>
          !equal(
            recordEntry(source.hallDefinitions, eventName)?.[key],
            definitions[key],
          ),
      ),
    );
    const changedMapKeys = new Set(
      [
        ...Object.keys(recordEntry(source.mapData, eventName) ?? {}),
        ...Object.keys(maps),
      ].filter(
        (key) =>
          !semanticEqualOnce(
            recordEntry(source.mapData, eventName)?.[key],
            maps[key],
            comparedMaps,
          ),
      ),
    );
    const affectedDays = new Set<string>();
    const affect = (day: string) =>
      affectedDays.add(day.replace(/\u3000/g, " ").trim());
    for (const old of previous.values()) {
      const current = currentById.get(old.id);
      if (
        !current ||
        !sameDay(old.eventDate, current.eventDate) ||
        old.block !== current.block ||
        old.number !== current.number ||
        old.priorityLevel !== current.priorityLevel
      ) {
        affect(old.eventDate);
        if (current) affect(current.eventDate);
      }
    }
    for (const [day, ids] of Object.entries(
      recordEntry(next.executeModeItems, eventName) ?? {},
    ))
      if (!equal(ids, recordEntry(source.executeModeItems, eventName)?.[day]))
        affect(day);
    if (definitionChanged)
      for (const dayKey of new Set(items.map((item) => item.eventDate))) {
        const candidateMaps = new Set(dayMapDependencies(maps, event, dayKey));
        const simpleChanged = [...changedDefinitionKeys].some(
          (key) =>
            key.startsWith(MAPLESS_HALL_KEY + ":") &&
            sameDay(key.slice(MAPLESS_HALL_KEY.length + 1), dayKey),
        );
        if (
          !simpleChanged &&
          ![...candidateMaps].some(
            (key) => changedDefinitionKeys.has(key) || changedMapKeys.has(key),
          )
        )
          continue;
        const day = ensureDayConsistency(event, dayKey, [
          recordEntry(next.executeModeItems, eventName),
          recordEntry(next.dayModes, eventName),
        ]);
        const selected = resolveDayMap(maps, dayKey, day.selectedMapKey);
        for (const key of candidateMaps)
          if (changedDefinitionKeys.has(key) || changedMapKeys.has(key))
            ensureVisitContext(day, key);
        if (
          selected.status === "none" &&
          [...changedDefinitionKeys].some(
            (key) =>
              key.startsWith(MAPLESS_HALL_KEY + ":") &&
              sameDay(key.slice(MAPLESS_HALL_KEY.length + 1), dayKey),
          )
        )
          ensureVisitContext(day, null);
      }
    // Locations and shared-space groups depend only on this event's items, the
    // day and the map, none of which change in this loop. Build them once per
    // day and map instead of once per item.
    const membershipIndexes = new Map<string, MembershipIndex>();
    // Item identity/explicit choice changes use the destination's latest members.
    for (const item of items) {
      const old = previous.get(item.id);
      const identityChanged =
        !old ||
        !sameDay(old.eventDate, item.eventDate) ||
        old.block !== item.block ||
        old.number !== item.number;
      const editingItem =
        eventName === input.eventName && input.selection?.itemId === item.id;
      const requiresMap =
        identityChanged ||
        old?.priorityLevel !== item.priorityLevel ||
        oldDisplayed.get(item.id)?.manualHallId !==
          newDisplayed.get(item.id)?.manualHallId ||
        editingItem;
      if (requiresMap) {
        const selectedDay = getDayConsistency(event, item.eventDate);
        if (
          resolveDayMap(maps, item.eventDate, selectedDay?.selectedMapKey)
            .status === "selection-required"
        )
          throw new Error(
            "利用するマップを選択してから編集を保存してください。",
          );
      }
      if (
        !identityChanged &&
        oldDisplayed.get(item.id)?.manualHallId ===
          newDisplayed.get(item.id)?.manualHallId &&
        (!editingItem || input.selection?.intent.kind === "unchanged")
      )
        continue;
      if (identityChanged) affect(item.eventDate);
      const day = ensureDayConsistency(event, item.eventDate, [
        recordEntry(next.executeModeItems, eventName),
        recordEntry(next.dayModes, eventName),
      ]);
      const selected = resolveDayMap(maps, item.eventDate, day.selectedMapKey);
      const mapKeys = identityChanged
        ? [...new Set([...selected.candidates, ...Object.keys(day.maps)])]
        : selected.status === "resolved"
          ? [selected.key]
          : [];
      const allContexts: Array<string | null> =
        selected.status === "none" ? [null, ...mapKeys] : mapKeys;
      const contexts = allContexts;
      for (const mapKey of contexts) {
        if (mapKey !== null && !maps[mapKey]) continue;
        const map =
          mapKey === null
            ? { status: "none" as const, candidates: [] as [] }
            : {
                status: "resolved" as const,
                key: mapKey,
                data: maps[mapKey],
                candidates: [mapKey],
              };
        const halls = getContextHalls(definitions, item.eventDate, mapKey);
        let context = ensureVisitContext(day, mapKey);
        // Carry this item's source choice across dates only when it remains valid.
        if (identityChanged && old && !context.assignments[item.id]) {
          const oldDayKey = existingDayKey(event.days, old.eventDate);
          const oldDay = oldDayKey ? event.days[oldDayKey] : undefined;
          const oldContext =
            mapKey === null ? oldDay?.mapless : oldDay?.maps[mapKey];
          if (oldContext?.assignments[item.id])
            context.assignments[item.id] = oldContext.assignments[item.id];
        }
        let intent: HallSelectionIntent = { kind: "unchanged" };
        const currentMap = selected.status === "resolved" ? selected.key : null;
        if (mapKey === currentMap && eventName === input.eventName) {
          if (input.selection?.itemId === item.id)
            intent = input.selection.intent;
          else if (
            oldDisplayed.get(item.id)?.manualHallId !==
            newDisplayed.get(item.id)?.manualHallId
          ) {
            const encoded = newDisplayed.get(item.id)?.manualHallId;
            const hall = encoded ? decodeHallRef(encoded) : null;
            intent = hall ? { kind: "select", hall } : { kind: "automatic" };
          }
        }
        const before = structuredClone(context.assignments);
        const indexKey = JSON.stringify([item.eventDate, mapKey]);
        let membershipIndex = membershipIndexes.get(indexKey);
        if (!membershipIndex) {
          membershipIndex = createMembershipIndex({
            items,
            day: item.eventDate,
            map,
          });
          membershipIndexes.set(indexKey, membershipIndex);
        }
        context = applyMembershipIntent(
          item,
          old,
          intent,
          {
            items,
            day: item.eventDate,
            map,
            halls,
            context,
          },
          membershipIndex,
        );
        // A definition edit can invalidate a choice even if the item did not move.
        const resolveUpdated = createMembershipResolver(
          {
            items,
            day: item.eventDate,
            map,
            halls,
            context,
          },
          membershipIndex,
        );
        for (const member of membershipIndex.dayMembers) {
          const hall = context.assignments[member.id];
          if (
            hall &&
            !resolveUpdated(member).candidates.some((candidate) =>
              sameHall(candidate, hall),
            )
          )
            delete context.assignments[member.id];
        }
        if (mapKey === null) day.mapless = context;
        else day.maps[mapKey] = context;
        const resolution = resolveMembership(
          item,
          {
            items,
            day: item.eventDate,
            map,
            halls,
            context,
          },
          membershipIndex,
        );
        const beforePending = event.legacyPending;
        if (intent.kind !== "unchanged")
          event.legacyPending = removeResolvedManualHallPending(
            beforePending,
            resolution.memberIds,
            item.eventDate,
            mapKey,
          );
        const resolvedPending = beforePending.filter(
          (entry) => !event.legacyPending.includes(entry),
        );
        if (resolvedPending.length)
          details.push(
            `旧所属指定の確認待ち ${resolvedPending.length} 件も処理します。`,
          );
        if (
          !equal(before, context.assignments) ||
          identityChanged ||
          intent.kind !== "unchanged"
        ) {
          const label = resolution.hall
            ? (halls.find((hall) => sameHall(hall.ref, resolution.hall))
                ?.definition.name ?? "未割当")
            : resolution.status === "confirmation-required"
              ? "所属確認が必要"
              : "未割当";
          details.push(
            `${item.eventDate} / ${mapKey ?? "マップなし"}: ${item.circle}・${item.title} → ${label}（共有 ${resolution.memberIds.length} 件）`,
          );
          comparisons.push({
            eventName,
            day: item.eventDate,
            mapKey,
            itemId: item.id,
            identity: [item.block, item.number, item.priorityLevel],
            before,
            after: context.assignments,
            resolution,
            resolvedPending,
            definitions: halls,
          });
        }
      }
    }
    for (const { day, mapKey, context } of mapContextEntries(event)) {
      const oldContext =
        mapKey === null
          ? recordEntry(source.eventConsistency, eventName)?.days[day]?.mapless
          : recordEntry(source.eventConsistency, eventName)?.days[day]?.maps[
              mapKey
            ];
      const definitionAffected =
        (mapKey !== null &&
          (changedMapKeys.has(mapKey) || changedDefinitionKeys.has(mapKey))) ||
        [...changedDefinitionKeys].some(
          (key) =>
            key.startsWith(`${MAPLESS_HALL_KEY}:`) &&
            sameDay(key.slice(MAPLESS_HALL_KEY.length + 1), day),
        );
      if (
        !affectedDays.has(day.replace(/\u3000/g, " ").trim()) &&
        !definitionAffected &&
        equal(context, oldContext)
      )
        continue;
      const executeKey = existingDayKey(
        recordEntry(next.executeModeItems, eventName),
        day,
      );
      const ids = executeKey
        ? recordEntry(next.executeModeItems, eventName)[executeKey]
        : [];
      const byId = new Map(items.map((item) => [item.id, item]));
      const ordered = projectItemsToExecutionVisits(
        ids
          .map((id) => byId.get(id))
          .filter(
            (item): item is ShoppingItem =>
              !!item && sameDay(item.eventDate, day),
          ),
      ).flatMap((visit) => visit.items);
      const map =
        mapKey !== null && maps[mapKey]
          ? {
              status: "resolved" as const,
              key: mapKey,
              data: maps[mapKey],
              candidates: [mapKey],
            }
          : { status: "none" as const, candidates: [] as [] };
      const halls = getContextHalls(definitions, day, mapKey);
      if (
        affectedDays.has(day.replace(/\u3000/g, " ").trim()) ||
        definitionAffected ||
        !equal(context.assignments, oldContext?.assignments)
      )
        affectedContexts.push({ eventName, day, mapKey });
      if (definitionAffected) {
        const beforeAssignments = structuredClone(context.assignments);
        const candidates = createMembershipResolver({
          items,
          day,
          map,
          halls,
          context,
        });
        const dayItems = items.filter((item) => sameDay(item.eventDate, day));
        for (const item of dayItems) {
          const assigned = context.assignments[item.id];
          if (
            assigned &&
            !candidates(item).candidates.some((hall) =>
              sameHall(hall, assigned),
            )
          )
            delete context.assignments[item.id];
        }
        const resolveAfter = createMembershipResolver({
          items,
          day,
          map,
          halls,
          context,
        });
        const units = new Map<string | null, ReturnType<typeof resolveAfter>>();
        for (const item of dayItems) {
          const resolution = resolveAfter(item);
          if (!units.has(resolution.sharedKey))
            units.set(resolution.sharedKey, resolution);
        }
        // 確認文では、品目を内部の ID ではなく配置番号とサークル名で示す。
        const dayItemById = new Map(dayItems.map((item) => [item.id, item]));
        const describeMembers = (memberIds: readonly string[]): string => {
          const labels = [
            ...new Set(
              memberIds.map((id) => {
                const member = dayItemById.get(id);
                if (!member) return id;
                const space = `${member.block}-${member.number}`;
                return member.circle ? `${space} ${member.circle}` : space;
              }),
            ),
          ];
          const shown = labels.slice(0, 3).join("、");
          return labels.length > 3
            ? `${shown} ほか ${labels.length - 3} 件`
            : shown;
        };
        for (const resolution of units.values()) {
          const label = resolution.hall
            ? (halls.find((hall) => sameHall(hall.ref, resolution.hall))
                ?.definition.name ?? "未割当")
            : resolution.status === "confirmation-required"
              ? "所属確認が必要"
              : "未割当";
          details.push(
            `${day} / ${mapKey ?? "マップなし"}: ${describeMembers(resolution.memberIds)} → ${label}`,
          );
        }
        comparisons.push({
          eventName,
          day,
          mapKey,
          before: beforeAssignments,
          after: context.assignments,
          units: [...units.values()],
        });
      }
      const resolve = createMembershipResolver({
        items,
        day,
        map,
        halls,
        context,
      });
      const groupFor = (item: ShoppingItem) => ({
        hall: resolve(item).hall,
        priority: item.priorityLevel ?? "none",
      });
      for (const list of context.hallVisitLists) {
        const memberIds = new Set(list.itemIds);
        list.itemIds = ordered
          .filter(
            (item) =>
              memberIds.has(item.id) &&
              hallGroupKey(groupFor(item)) === hallGroupKey(list.group),
          )
          .map((item) => item.id);
      }
      const listed = new Set(
        context.hallVisitLists.flatMap((list) => list.itemIds),
      );
      // この保存の前からホール順にあるグループ。この保存で優先度を付けて出来た
      // 優先のグループは、これを基準に、同じホールの通常のグループより先へ入れる
      // （訪問リストの優先度の変更と同じ規則）。
      const knownGroups = new Set(context.hallOrder.map(hallGroupKey));
      const knownIndex = (group: HallGroupRef): number => {
        const key = hallGroupKey(group);
        return knownGroups.has(key)
          ? context.hallOrder.findIndex((entry) => hallGroupKey(entry) === key)
          : -1;
      };
      // その規則を使うのは、この保存で優先度を変えた品目だけで出来たグループと、
      // この保存で、ボタンによって実行列へ入った品目だけで出来たグループに限る。
      // ホール順に載っていなくても、前から実行列にあったグループ（復元・古い
      // データ）と、ドラッグで実行列へ入れて出来たグループ（落とした位置＝最後）
      // は、今までどおり、実行列の順に最後へ足す（見えていた回る順を並べ替えない）。
      const previousExecute = recordEntry(source.executeModeItems, eventName);
      const previousExecuteKey = previousExecute
        ? existingDayKey(previousExecute, day)
        : undefined;
      const previousIds = new Set(
        previousExecute && previousExecuteKey
          ? previousExecute[previousExecuteKey]
          : [],
      );
      const heldBefore = new Set<string>();
      const madeByPriorityChange = new Set<string>();
      for (const item of ordered) {
        const earlier = previous.get(item.id);
        if (
          !earlier ||
          !previousIds.has(item.id) ||
          !sameDay(earlier.eventDate, day)
        )
          continue;
        const key = hallGroupKey(groupFor(item));
        if (
          (earlier.priorityLevel ?? "none") !== (item.priorityLevel ?? "none")
        )
          madeByPriorityChange.add(key);
        else if (
          earlier.block === item.block &&
          earlier.number === item.number &&
          equal(oldContext?.assignments[item.id], context.assignments[item.id])
        )
          heldBefore.add(key);
      }
      // ボタンで実行列へ入った品目だけで出来たグループ。前から実行列にある品目が
      // 1つでもあるグループは、含めない（そのグループは、動かさない）。
      const enteredByButton = new Set(
        input.eventName === eventName ? (input.enteredByButton ?? []) : [],
      );
      const madeByButtonMove = new Map<string, boolean>();
      if (enteredByButton.size)
        for (const item of ordered) {
          const key = hallGroupKey(groupFor(item));
          const entered =
            enteredByButton.has(item.id) && !previousIds.has(item.id);
          madeByButtonMove.set(
            key,
            entered && madeByButtonMove.get(key) !== false,
          );
        }
      for (const item of ordered) {
        const group = groupFor(item);
        const groupKey = hallGroupKey(group);
        if (
          !context.hallOrder.some((entry) => hallGroupKey(entry) === groupKey)
        )
          context.hallOrder.splice(
            (madeByPriorityChange.has(groupKey) && !heldBefore.has(groupKey)) ||
              madeByButtonMove.get(groupKey) === true
              ? newHallGroupIndex({
                  length: context.hallOrder.length,
                  priority: group.priority,
                  baseIndex: knownIndex({ hall: group.hall, priority: "none" }),
                  priorityIndex: knownIndex({
                    hall: group.hall,
                    priority: "priority",
                  }),
                })
              : context.hallOrder.length,
            0,
            group,
          );
        if (listed.has(item.id)) continue;
        let list = context.hallVisitLists.find(
          (entry) => hallGroupKey(entry.group) === hallGroupKey(group),
        );
        if (!list) {
          list = { group, itemIds: [] };
          context.hallVisitLists.push(list);
        }
        list.itemIds.push(item.id);
      }
      for (const list of context.hallVisitLists) {
        const memberIds = new Set(list.itemIds);
        list.itemIds = ordered
          .filter(
            (item) =>
              memberIds.has(item.id) &&
              hallGroupKey(groupFor(item)) === hallGroupKey(list.group),
          )
          .map((item) => item.id);
      }
      // Visibility-only route edits retain the saved path. Membership/order edits
      // rebuild from the current day and the full mixed hall order.
      const rebuildRoute =
        affectedDays.has(day.replace(/\u3000/g, " ").trim()) ||
        definitionAffected ||
        !equal(context.assignments, oldContext?.assignments) ||
        !equal(context.hallOrder, oldContext?.hallOrder) ||
        !equal(context.hallVisitLists, oldContext?.hallVisitLists);
      if (rebuildRoute && context.route && map.status === "resolved") {
        const points: RouteSettings["visitOrder"] = [];
        const order = new Map(
          context.hallOrder.map((group, index) => [hallGroupKey(group), index]),
        );
        const routeItems = [...ordered].sort(
          (a, b) =>
            (order.get(hallGroupKey(groupFor(a))) ?? order.size) -
            (order.get(hallGroupKey(groupFor(b))) ?? order.size),
        );
        const groupedPoints = new Map<
          string,
          RouteSettings["visitOrder"][number]
        >();
        for (const item of routeItems) {
          const location = resolveLocation(map.data, item);
          if (location.status !== "resolved") continue;
          const pointKey = JSON.stringify([
            hallGroupKey(groupFor(item)),
            location.location.cell.row,
            location.location.cell.col,
          ]);
          const found = groupedPoints.get(pointKey);
          if (found) found.itemIds.push(item.id);
          else {
            const point = {
              row: location.location.cell.row,
              col: location.location.cell.col,
              blockName: item.block,
              number: location.location.numberValue,
              order: points.length,
              itemIds: [item.id],
            };
            points.push(point);
            groupedPoints.set(pointKey, point);
          }
        }
        context.route.visitOrder = points;
      }
    }
  }
  // General patches can retain caller-owned references. Shopping order patches
  // own their writable consistency/execution stores; day merges use the general path.
  // Repair reads item content, definitions and map geometry without modifying them.
  const referenceInput = ownShoppingRepairInput
    ? next
    : structuredClone({ ...next, mapData: {} });
  referenceInput.mapData = next.mapData;
  const repaired = reconcileConsistencyReferences(referenceInput, false);
  // Compare source values and final repaired results across all affected days and maps.
  // Purchase records and unrelated contexts do not participate in this approval.
  const describeAffectedContexts =
    details.length > 0 ||
    patch.hallDefinitions !== undefined ||
    patch.mapData !== undefined;
  for (const { eventName, day, mapKey } of affectedContexts) {
    const beforeDay = recordEntry(source.eventConsistency, eventName)?.days[
      day
    ];
    const afterDay = recordEntry(repaired.data.eventConsistency, eventName)
      ?.days[day];
    const before =
      mapKey === null ? beforeDay?.mapless : beforeDay?.maps[mapKey];
    const after = mapKey === null ? afterDay?.mapless : afterDay?.maps[mapKey];
    comparisons.push({
      eventName,
      day,
      mapKey,
      previousSelectedMapKey: beforeDay?.selectedMapKey ?? null,
      selectedMapKey: afterDay?.selectedMapKey ?? null,
      before: before ?? null,
      after: after ?? null,
    });
    if (!after || !describeAffectedContexts) continue;
    const halls = getContextHalls(
      recordEntry(repaired.data.hallDefinitions, eventName) as Record<
        string,
        HallDefinition[]
      >,
      day,
      mapKey,
    );
    const groupLabel = (group: (typeof after.hallOrder)[number]) => {
      const name = group.hall
        ? (halls.find((hall) => sameHall(hall.ref, group.hall))?.definition
            .name ?? "未割当")
        : "未割当";
      const priority =
        group.priority === "highest"
          ? "最優先"
          : group.priority === "priority"
            ? "優先"
            : "通常";
      return `${name}（${priority}）`;
    };
    const itemNames = new Map(
      (recordEntry(repaired.data.eventLists, eventName) as ShoppingItem[]).map(
        (item) => [
          item.id,
          `${item.circle}・${item.title}（${item.block}-${item.number}）`,
        ],
      ),
    );
    const itemLabel = (id: string) => itemNames.get(id) ?? "削除済みのアイテム";
    const scope = `${day} / ${mapKey ?? "マップなし"}`;
    const beforeHalls = getContextHalls(
      recordEntry(source.hallDefinitions, eventName) as Record<
        string,
        HallDefinition[]
      >,
      day,
      mapKey,
    );
    const assignmentLabel = (hall: HallRef | undefined, previous: boolean) =>
      hall
        ? ((previous ? beforeHalls : halls).find((entry) =>
            sameHall(entry.ref, hall),
          )?.definition.name ?? "未割当")
        : previous
          ? "指定なし"
          : "指定解除";
    for (const id of new Set([
      ...Object.keys(before?.assignments ?? {}),
      ...Object.keys(after.assignments),
    ])) {
      const oldHall = before?.assignments[id];
      const newHall = after.assignments[id];
      if (!equal(oldHall, newHall))
        details.push(
          `${scope}: ${itemLabel(id)}: ${assignmentLabel(oldHall, true)} → ${assignmentLabel(newHall, false)}`,
        );
    }
    details.push(
      `${scope}: 巡回順: ${after.hallOrder.map(groupLabel).join(" → ") || "なし"}`,
    );
    details.push(
      `${scope}: 訪問リスト: ${after.hallVisitLists.map((list) => `${groupLabel(list.group)}: ${list.itemIds.map(itemLabel).join(" → ") || "空"}`).join(" / ") || "なし"}`,
    );
    if (after.route)
      details.push(
        `${scope}: 経路: ${after.route.visitOrder.map((point) => point.itemIds.map(itemLabel).join("・")).join(" → ") || "なし"}`,
      );
  }
  if (patch.hallDefinitions || patch.mapData) {
    comparisons.push({
      previousDefinitions: Object.fromEntries(
        Object.keys(patch.hallDefinitions ?? {})
          .filter(
            (name) =>
              !equal(
                recordEntry(source.hallDefinitions, name),
                recordEntry(next.hallDefinitions, name),
              ),
          )
          .map((name) => [name, recordEntry(source.hallDefinitions, name)]),
      ),
      previousMaps: Object.fromEntries(
        Object.keys(patch.mapData ?? {})
          .filter(
            (name) =>
              !semanticEqualRecordsOnce(
                recordEntry(source.mapData, name),
                recordEntry(next.mapData, name),
                comparedMaps,
              ),
          )
          .map((name) => [name, recordEntry(source.mapData, name)]),
      ),
      definitions: Object.fromEntries(
        Object.keys(patch.hallDefinitions ?? {})
          .filter(
            (name) =>
              !equal(
                recordEntry(source.hallDefinitions, name),
                recordEntry(next.hallDefinitions, name),
              ),
          )
          .map((name) => [name, recordEntry(next.hallDefinitions, name)]),
      ),
      maps: Object.fromEntries(
        Object.keys(patch.mapData ?? {})
          .filter(
            (name) =>
              !semanticEqualRecordsOnce(
                recordEntry(source.mapData, name),
                recordEntry(next.mapData, name),
                comparedMaps,
              ),
          )
          .map((name) => [name, recordEntry(next.mapData, name)]),
      ),
    });
    if (details.length === 0)
      details.push("マップ・ホール定義と関連する所属・巡回情報を保存します。");
  }
  return {
    snapshot: repaired.data,
    ...(details.length && input.confirm !== false
      ? {
          confirmation: {
            title: "所属・配置の変更を確認",
            details: [
              ...new Set([
                ...details,
                ...repaired.changes.map((change) => change.message),
              ]),
            ],
            comparison: comparisons,
          },
        }
      : {}),
  };
}

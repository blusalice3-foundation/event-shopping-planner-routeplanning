import type { MutationPlan } from "../../../app/commands/applicationMutationCoordinator";
import type { ExternalHallRef } from "../../../app/ports/ExternalMapLayoutPort";
import type {
  ExternalHallGroup,
  ExternalRouteChange,
  ExternalRouteItemChange,
  ExternalRouteItemOutcome,
} from "../../../app/ports/ExternalRoutePort";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import {
  createEventConsistency,
  type EventConsistencyV1,
  type HallGroupRef,
  type HallRef,
} from "../../../types/consistency";
import type { ExecuteModeItems, ShoppingItem } from "../../../types/item";
import {
  getMaplessKey,
  MAPLESS_HALL_KEY,
  type DayMapData,
  type HallDefinition,
  type HallRouteSettings,
} from "../../../types/map";
import {
  buildExecutionPlacementGroupKey,
  buildExecutionPlacementHallOrderId,
  buildExecutionPlacementVisitKey,
  findExecutionPlacementGroupTailAnchor,
  isSameExecutionPlacementGroup,
  projectExecutionPlacementVisits,
  type ExecutionPlacementContext,
} from "../../../utils/executionPlacement";
import { recordEntry, setOwnValue } from "../../../utils/ownRecord";
import { getSpaceKey } from "../../../utils/spaceGrouping";
import {
  buildExecutionVisitProjectionKey,
  normalizeExecutionVisitDay,
  removeExecutionVisitMemberPreservingBasePosition,
} from "../../../utils/visitProjection";
import { computeInsertIntoExecuteAtPosition } from "../../events/itemOps";
import {
  ensureDayConsistency,
  ensureVisitContext,
  existingDayKey,
  getDayConsistency,
  resolveDayMap,
  resolveSimpleKey,
  sameDay,
} from "./context";
import { duplicateEventDays } from "./dayMerge";
import { planProjectedMutation } from "./mutations";
import { projectConsistencySnapshot } from "./projection";
import { reconcileConsistencyReferences } from "./references";

const withEntry = <T>(
  record: Record<string, T>,
  key: string,
  value: T,
): Record<string, T> => {
  const copy = { ...record };
  setOwnValue(copy, key, value);
  return copy;
};

/**
 * The plan that brings routes into one event (sharing: the user's own route
 * of a day, kept by a room, on another device of the same account). For each
 * day it replaces the execute list, and the order of the halls and of the
 * visits in the context the day uses now (its map, or no map). The mode of
 * the day is not touched, and nothing asks for a confirmation.
 *
 * Items the event does not hold and items of another day are left out, and
 * so are halls this device does not have. The app's own rules then bring the
 * lists in line, as after an edit: the order inside a hall follows the
 * execute list, and an item of the execute list that no list names is added
 * to the list of its hall.
 *
 * `snapshot` is the planner's own copy and may be changed in place.
 */
export function planExternalRoutes(
  snapshot: PersistenceSnapshot,
  eventName: string,
  changes: readonly ExternalRouteChange[],
): MutationPlan {
  const items = recordEntry(snapshot.eventLists, eventName) as
    | ShoppingItem[]
    | undefined;
  if (!items || !changes.length) return { snapshot, skipCommit: true };
  const itemDays = new Map(items.map((item) => [item.id, item.eventDate]));
  const maps = recordEntry(snapshot.mapData, eventName) as
    | Record<string, DayMapData>
    | undefined;
  const definitions = (recordEntry(snapshot.hallDefinitions, eventName) ??
    {}) as Record<string, HallDefinition[]>;
  const beforeEvent = recordEntry(snapshot.eventConsistency, eventName);
  const beforeExecute: ExecuteModeItems =
    recordEntry(snapshot.executeModeItems, eventName) ?? {};
  const event: EventConsistencyV1 = beforeEvent
    ? structuredClone(beforeEvent)
    : createEventConsistency();
  const execute: ExecuteModeItems = { ...beforeExecute };

  let firstDay: string | null = null;
  for (const change of changes) {
    const ofDay = (itemIds: readonly string[]): string[] => [
      ...new Set(
        itemIds.filter((itemId) => {
          const day = itemDays.get(itemId);
          return day !== undefined && sameDay(day, change.day);
        }),
      ),
    ];
    let dayKey: string;
    let day;
    try {
      // A day stored twice is left as it is until the user merges it.
      dayKey =
        existingDayKey(beforeExecute, change.day) ??
        normalizeExecutionVisitDay(change.day);
      day = ensureDayConsistency(event, change.day, [
        beforeExecute,
        recordEntry(snapshot.dayModes, eventName),
      ]);
    } catch {
      continue;
    }
    firstDay ??= change.day;
    setOwnValue(execute, dayKey, ofDay(change.executeItemIds));

    const active = resolveDayMap(maps, change.day, day.selectedMapKey);
    // The map of the day has to be chosen first: only the list is brought in.
    if (active.status === "selection-required") continue;
    const simple = resolveSimpleKey(definitions, change.day);
    const simpleKey =
      simple.status === "resolved"
        ? simple.key
        : getMaplessKey(normalizeExecutionVisitDay(change.day));
    const held = (ref: ExternalHallRef): boolean =>
      recordEntry(
        definitions,
        ref.kind === "map" ? ref.mapKey : simpleKey,
      )?.some((hall) => hall.id === ref.hallId) ?? false;
    const toLocal = (ref: ExternalHallRef): HallRef =>
      ref.kind === "map"
        ? { kind: "map", mapKey: ref.mapKey, hallId: ref.hallId }
        : {
            kind: "simple",
            dayKey: simpleKey.slice(MAPLESS_HALL_KEY.length + 1),
            hallId: ref.hallId,
          };
    /** Null: a hall this device does not have. */
    const group = (value: ExternalHallGroup): HallGroupRef | null =>
      value.hall === null
        ? { hall: null, priority: value.priority }
        : held(value.hall)
          ? { hall: toLocal(value.hall), priority: value.priority }
          : null;
    const context = ensureVisitContext(
      day,
      active.status === "resolved" ? active.key : null,
    );
    context.hallOrder = change.hallOrder.flatMap((value) => {
      const local = group(value);
      return local ? [local] : [];
    });
    context.hallVisitLists = change.hallVisitLists.flatMap((list) => {
      const local = group(list.group);
      const itemIds = ofDay(list.itemIds);
      return local && itemIds.length ? [{ group: local, itemIds }] : [];
    });
  }
  if (firstDay === null) return { snapshot, skipCommit: true };

  const executeChanged =
    JSON.stringify(execute) !== JSON.stringify(beforeExecute);
  const eventChanged =
    JSON.stringify(event) !==
    JSON.stringify(beforeEvent ?? createEventConsistency());
  if (!executeChanged && !eventChanged) return { snapshot, skipCommit: true };

  try {
    const plan = planProjectedMutation(
      snapshot,
      {
        ...(executeChanged
          ? {
              executeModeItems: withEntry(
                snapshot.executeModeItems,
                eventName,
                execute,
              ),
            }
          : {}),
        ...(eventChanged
          ? {
              eventConsistency: withEntry(
                snapshot.eventConsistency,
                eventName,
                event,
              ),
            }
          : {}),
      },
      {
        eventName,
        day: firstDay,
        // Nobody is asked: the user already chose to bring the route in.
        confirm: false,
        mergeDuplicateDays: false,
      },
      {},
      undefined,
      true,
    );
    return { snapshot: plan.snapshot };
  } catch {
    // The rules of an edit cannot be applied (a map that has to be chosen
    // first, for example). What was received is written as it is, and
    // references to halls and items that do not exist are removed.
    if (executeChanged)
      setOwnValue(snapshot.executeModeItems, eventName, execute);
    if (eventChanged) setOwnValue(snapshot.eventConsistency, eventName, event);
    return { snapshot: reconcileConsistencyReferences(snapshot, false).data };
  }
}

/**
 * The plan that puts items into, takes them out of, or moves them inside the
 * execute list of one day of an event, by their IDs (sharing: an item handed
 * over between the members of a room), and what became of each change.
 *
 * An item goes in where one added from the map goes: with the items of its
 * space when the list holds that space, otherwise after the last item of its
 * hall and priority, in the order of the halls. Taking an item out leaves the
 * place of its space to the items that stay. Only the named item moves: the
 * other items of its space are not taken along. The mode of the day is not
 * touched, and nothing asks for a confirmation.
 *
 * `snapshot` is the planner's own copy and may be changed in place.
 */
/**
 * What the place of an item in the execute list of a day is worked out from.
 * Null: the day's key cannot be told (a day that is stored twice).
 */
function routeItemContext(
  snapshot: PersistenceSnapshot,
  eventName: string,
  day: string,
) {
  // The items as the lists of the app see them: each with its hall.
  const projection = projectConsistencySnapshot(snapshot, eventName, day);
  const items = (recordEntry(projection.eventLists, eventName) ??
    []) as ShoppingItem[];
  const byId = new Map(items.map((item) => [item.id, item]));
  const days: ExecuteModeItems =
    recordEntry(projection.executeModeItems, eventName) ?? {};
  let dayKey: string;
  try {
    dayKey = existingDayKey(days, day) ?? normalizeExecutionVisitDay(day);
  } catch {
    return null;
  }
  const active = resolveDayMap(
    recordEntry(snapshot.mapData, eventName) as
      | Record<string, DayMapData>
      | undefined,
    day,
    getDayConsistency(recordEntry(snapshot.eventConsistency, eventName), day)
      ?.selectedMapKey,
  );
  // While the map of the day has to be chosen, no order of halls applies.
  const contextKey =
    active.status === "resolved"
      ? active.key
      : active.status === "none"
        ? getMaplessKey(normalizeExecutionVisitDay(day))
        : null;
  const placement: ExecutionPlacementContext = {
    mapData: active.status === "resolved" ? active.data : null,
    hallDefinitions:
      (contextKey !== null
        ? (recordEntry(projection.hallDefinitions, eventName)?.[contextKey] as
            | HallDefinition[]
            | undefined)
        : undefined) ?? [],
    allItems: items,
  };
  const hallOrder =
    (contextKey !== null
      ? (
          recordEntry(projection.hallRouteSettings, eventName) as
            | Record<string, HallRouteSettings>
            | undefined
        )?.[contextKey]?.hallOrder
      : undefined) ?? [];
  return {
    projection,
    items,
    byId,
    days,
    dayKey,
    placement,
    hallOrder,
    contextKey,
    mapKey: active.status === "resolved" ? active.key : null,
  };
}

/** One visit of the execute list of a day: the items of one space. */
export interface ExternalRoutePlaceVisit {
  /** Tells the visits of the list apart (hall, priority and space). */
  key: string;
  /**
   * Hall and priority. An item is placed among the visits of its own group
   * only (`changeRouteItems`, kind `place`).
   */
  group: string;
  /** The key focus mode names the visit by. */
  focusKey: string;
  /** The space, as the lists name it ("A-01a"). */
  space: string;
  /** The items of the visit that the list holds, in its order. */
  itemIds: string[];
}

/** The execute list of one day, as the screen that places an item needs it. */
export interface ExternalRoutePlaces {
  dayKey: string;
  /** The items of the day, each with its hall. */
  items: ShoppingItem[];
  /** The execute list of the day, in the order it is stored in. */
  itemIds: string[];
  /**
   * The visits in the order the lists and the map show them: hall by hall
   * and priority by priority, as the order of the halls of the day says.
   */
  visits: ExternalRoutePlaceVisit[];
  /** By item of the day: its visit key and its group. */
  keys: ReadonlyMap<string, { visit: string; group: string }>;
  /** The map of the day, where it has one that is chosen. */
  mapData: DayMapData | null;
  mapName: string | null;
  halls: HallDefinition[];
  hallOrder: string[];
}

/**
 * The execute list of a day as its visits, with what tells where an item may
 * be placed. Reads only. Null: the event is not there, or the day cannot be
 * told (stored twice).
 */
export function readExternalRoutePlaces(
  snapshot: PersistenceSnapshot,
  eventName: string,
  day: string,
): ExternalRoutePlaces | null {
  if (!recordEntry(snapshot.eventLists, eventName)) return null;
  if (duplicateEventDays(snapshot, eventName).some((key) => sameDay(key, day)))
    return null;
  const context = routeItemContext(snapshot, eventName, day);
  if (!context) return null;
  const { byId, days, dayKey, placement, hallOrder, mapKey } = context;
  const items = context.items.filter((item) => sameDay(item.eventDate, day));
  const keys = new Map(
    items.map((item) => [
      item.id,
      {
        visit: buildExecutionPlacementVisitKey(item, placement),
        group: buildExecutionPlacementGroupKey(item, placement),
      },
    ]),
  );
  const itemIds = (recordEntry(days, dayKey) ?? []).filter((id) =>
    keys.has(id),
  );
  // The stored order may mix the groups; the lists, the map and the numbers
  // they show follow the projection, and so do the visits here.
  const visits = projectExecutionPlacementVisits(
    itemIds.map((id) => byId.get(id)!),
    placement,
    hallOrder,
  ).map((visit): ExternalRoutePlaceVisit => {
    const first = visit.items[0]!;
    return {
      key: visit.key,
      group: keys.get(first.id)!.group,
      focusKey: buildExecutionVisitProjectionKey(first),
      space: getSpaceKey(first.block, first.number),
      itemIds: [...visit.itemIds],
    };
  });
  return {
    dayKey,
    items,
    itemIds,
    visits,
    keys,
    mapData: placement.mapData ?? null,
    mapName: mapKey,
    halls: [...(placement.hallDefinitions ?? [])],
    hallOrder: [...hallOrder],
  };
}

export function planExternalRouteItems(
  snapshot: PersistenceSnapshot,
  eventName: string,
  day: string,
  changes: readonly ExternalRouteItemChange[],
): { plan: MutationPlan; outcomes: ExternalRouteItemOutcome[] } {
  const all = (outcome: ExternalRouteItemOutcome) => ({
    plan: { snapshot, skipCommit: true },
    outcomes: changes.map(() => outcome),
  });
  if (!recordEntry(snapshot.eventLists, eventName) || !changes.length)
    return all("refused");
  // A day stored twice is left as it is until the user merges it.
  if (duplicateEventDays(snapshot, eventName).some((key) => sameDay(key, day)))
    return all("later");

  const context = routeItemContext(snapshot, eventName, day);
  if (!context) return all("later");
  const {
    projection,
    items,
    byId,
    days,
    dayKey,
    placement,
    hallOrder,
    contextKey,
  } = context;
  const visitKey = (item: ShoppingItem): string =>
    buildExecutionPlacementVisitKey(item, placement);
  const ofDay = (itemId: string): ShoppingItem | null => {
    const item = byId.get(itemId);
    return item && sameDay(item.eventDate, day) ? item : null;
  };

  const before = [...(recordEntry(days, dayKey) ?? [])];
  let list = [...before];
  const without = (item: ShoppingItem): string[] =>
    removeExecutionVisitMemberPreservingBasePosition(
      list,
      item,
      items,
      visitKey,
    );
  /** Not null: the order of the halls a change of kind `order` asks for. */
  let nextHallOrder: string[] | null = null;
  const outcomes = changes.map((change): ExternalRouteItemOutcome => {
    if (change.kind === "order") {
      const inList = new Set(list);
      const named = [...new Set(change.itemIds)].filter((id) => inList.has(id));
      const moving = new Set(named);
      let at = 0;
      const ordered = list.map((id) => (moving.has(id) ? named[at++]! : id));
      const listChanged = JSON.stringify(ordered) !== JSON.stringify(list);
      list = ordered;
      let hallsChanged = false;
      if (change.groupItemIds && contextKey !== null) {
        const groups: string[] = [];
        for (const itemId of change.groupItemIds) {
          const item = ofDay(itemId);
          const group = item
            ? buildExecutionPlacementHallOrderId(item, placement)
            : null;
          if (group !== null && !groups.includes(group)) groups.push(group);
        }
        const current = nextHallOrder ?? hallOrder;
        // A group the order does not hold yet comes at its end, as when an
        // item of a new hall is added.
        const full = [
          ...current,
          ...groups.filter((group) => !current.includes(group)),
        ];
        const placing = new Set(groups);
        let next = 0;
        const wanted = full.map((group) =>
          placing.has(group) ? groups[next++]! : group,
        );
        if (JSON.stringify(wanted) !== JSON.stringify(current)) {
          nextHallOrder = wanted;
          hallsChanged = true;
        }
      }
      return listChanged || hallsChanged ? "moved" : "unchanged";
    }
    const held = list.includes(change.itemId);
    if (change.kind === "remove") {
      if (!held) return "unchanged";
      const item = byId.get(change.itemId);
      list = item ? without(item) : list.filter((id) => id !== change.itemId);
      return "moved";
    }
    const item = ofDay(change.itemId);
    if (!item) return "refused";
    if (change.kind === "add") {
      if (held) return "unchanged";
      const key = visitKey(item);
      let last = -1;
      list.forEach((id, index) => {
        const member = byId.get(id);
        if (member && visitKey(member) === key) last = index;
      });
      if (last >= 0) {
        // The list holds the space already: the item joins it.
        list.splice(last + 1, 0, item.id);
        return "moved";
      }
      const anchor = findExecutionPlacementGroupTailAnchor(
        item,
        list.flatMap((id) => byId.get(id) ?? []),
        placement,
        hallOrder,
      );
      const index = list.indexOf(anchor);
      list.splice(index >= 0 ? index : list.length, 0, item.id);
      return "moved";
    }
    // To another place of the list the item is in.
    if (
      !held ||
      change.referenceItemId === change.itemId ||
      !list.includes(change.referenceItemId)
    )
      return "refused";
    const placed = computeInsertIntoExecuteAtPosition(
      [item.id],
      change.referenceItemId,
      change.position,
      { [dayKey]: without(item) },
      dayKey,
      items,
      {
        expandSiblings: false,
        canInsertWithReference: (insertedId, referenceId) => {
          const inserted = byId.get(insertedId);
          const reference = byId.get(referenceId);
          return (
            !!inserted &&
            !!reference &&
            isSameExecutionPlacementGroup(inserted, reference, placement)
          );
        },
      },
    );
    if (!placed.accepted) return "refused";
    const next = recordEntry(placed.executeModeItems, dayKey) ?? [];
    if (JSON.stringify(next) === JSON.stringify(list)) return "unchanged";
    list = [...next];
    return "moved";
  });
  const listChanged = JSON.stringify(list) !== JSON.stringify(before);
  if (!listChanged && nextHallOrder === null)
    return { plan: { snapshot, skipCommit: true }, outcomes };

  try {
    const settings = (recordEntry(projection.hallRouteSettings, eventName) ??
      {}) as Record<string, HallRouteSettings>;
    const plan = planProjectedMutation(
      snapshot,
      {
        ...(listChanged
          ? {
              executeModeItems: withEntry(
                projection.executeModeItems,
                eventName,
                withEntry(days, dayKey, list),
              ),
            }
          : {}),
        ...(nextHallOrder !== null && contextKey !== null
          ? {
              hallRouteSettings: withEntry(
                projection.hallRouteSettings as Record<
                  string,
                  Record<string, HallRouteSettings>
                >,
                eventName,
                withEntry(settings, contextKey, {
                  hallOrder: nextHallOrder,
                  hallVisitLists:
                    recordEntry(settings, contextKey)?.hallVisitLists ?? [],
                }),
              ),
            }
          : {}),
      },
      { eventName, day, confirm: false, mergeDuplicateDays: false },
      {},
      projection,
      true,
    );
    return { plan: { snapshot: plan.snapshot }, outcomes };
  } catch {
    // As in `planExternalRoutes`: the list is written as it is. The order of
    // the halls is left: it is only written through the rules of an edit.
    const stored: ExecuteModeItems =
      recordEntry(snapshot.executeModeItems, eventName) ?? {};
    setOwnValue(
      snapshot.executeModeItems,
      eventName,
      withEntry(stored, existingDayKey(stored, day) ?? dayKey, list),
    );
    return {
      plan: { snapshot: reconcileConsistencyReferences(snapshot, false).data },
      outcomes,
    };
  }
}

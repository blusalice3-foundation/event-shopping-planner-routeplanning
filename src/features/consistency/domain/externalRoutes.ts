import type { MutationPlan } from "../../../app/commands/applicationMutationCoordinator";
import type { ExternalHallRef } from "../../../app/ports/ExternalMapLayoutPort";
import type {
  ExternalHallGroup,
  ExternalRouteChange,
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
} from "../../../types/map";
import { recordEntry, setOwnValue } from "../../../utils/ownRecord";
import { normalizeExecutionVisitDay } from "../../../utils/visitProjection";
import {
  ensureDayConsistency,
  ensureVisitContext,
  existingDayKey,
  resolveDayMap,
  resolveSimpleKey,
  sameDay,
} from "./context";
import { planProjectedMutation } from "./mutations";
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

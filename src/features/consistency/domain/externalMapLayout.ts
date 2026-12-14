import type { MutationPlan } from "../../../app/commands/applicationMutationCoordinator";
import type {
  ExternalEventMapSource,
  ExternalMapLayoutChanges,
} from "../../../app/ports/ExternalMapLayoutPort";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import {
  createEventConsistency,
  type EventConsistencyV1,
  type HallRef,
} from "../../../types/consistency";
import type { ShoppingItem } from "../../../types/item";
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
  resolveDayMap,
  resolveSimpleKey,
  sameDay,
} from "./context";
import { planProjectedMutation } from "./mutations";
import { reconcileConsistencyReferences } from "./references";

/** The map-related data of one event of a snapshot; null without the event. */
export function readExternalEventMapSource(
  snapshot: Pick<
    PersistenceSnapshot,
    | "eventLists"
    | "mapData"
    | "hallDefinitions"
    | "eventConsistency"
    | "executeModeItems"
  >,
  eventName: string,
): ExternalEventMapSource | null {
  const items = recordEntry(snapshot.eventLists, eventName) as
    | ShoppingItem[]
    | undefined;
  if (!items) return null;
  // An event without one of these gets the same empty object every time: a
  // reader that compares what it was given before sees no change.
  return {
    items,
    maps: (recordEntry(snapshot.mapData, eventName) ?? NO_MAPS) as Record<
      string,
      DayMapData
    >,
    hallDefinitions: (recordEntry(snapshot.hallDefinitions, eventName) ??
      NO_HALLS) as Record<string, HallDefinition[]>,
    consistency: recordEntry(snapshot.eventConsistency, eventName),
    executeModeItems:
      recordEntry(snapshot.executeModeItems, eventName) ?? NO_EXECUTE_ITEMS,
  };
}
const NO_MAPS: Readonly<Record<string, DayMapData>> = Object.freeze({});
const NO_HALLS: Readonly<Record<string, HallDefinition[]>> = Object.freeze({});
const NO_EXECUTE_ITEMS: Readonly<Record<string, string[]>> = Object.freeze({});

const withEntry = <T>(
  record: Record<string, T>,
  key: string,
  value: T,
): Record<string, T> => {
  const copy = { ...record };
  setOwnValue(copy, key, value);
  return copy;
};
const copyOf = <T>(record: Record<string, T> | undefined): Record<string, T> =>
  Object.assign(Object.create(null) as Record<string, T>, record);

/**
 * The plan that brings received maps, halls and per-day settings into one
 * event (sharing: what the host of a room distributes). It is not a map
 * re-import: the halls arrive with their IDs and replace the stored ones,
 * the rotation of a map is kept, and its display position is kept unless
 * the range of its cells changed. Of a day's settings only the map of the
 * day, the simple halls and the hall chosen for an item are replaced; the
 * order of the halls and of the visits stays this device's own and is
 * brought in line by the rules that follow every other change of a map
 * or a hall. Nothing asks for a confirmation.
 */
export function planExternalMapLayout(
  snapshot: PersistenceSnapshot,
  eventName: string,
  changes: ExternalMapLayoutChanges,
): MutationPlan {
  const items = recordEntry(snapshot.eventLists, eventName) as
    | ShoppingItem[]
    | undefined;
  if (!items) return { snapshot, skipCommit: true };
  const beforeDefinitions = (recordEntry(snapshot.hallDefinitions, eventName) ??
    {}) as Record<string, HallDefinition[]>;
  const beforeEvent = recordEntry(snapshot.eventConsistency, eventName);
  const maps = copyOf(
    recordEntry(snapshot.mapData, eventName) as
      | Record<string, DayMapData>
      | undefined,
  );
  const definitions = copyOf(beforeDefinitions);
  const viewports = copyOf(
    recordEntry(snapshot.mapViewportSettings, eventName),
  );
  let mapsChanged = false;
  let viewportsChanged = false;
  const putHalls = (key: string, halls: readonly HallDefinition[]): void => {
    if (halls.length || Object.prototype.hasOwnProperty.call(definitions, key))
      setOwnValue(
        definitions,
        key,
        halls.map((hall) => structuredClone(hall)),
      );
  };

  for (const map of changes.maps) {
    const current = recordEntry(maps, map.mapKey);
    if (map.data) {
      if (
        current &&
        (current.maxRow !== map.data.maxRow ||
          current.maxCol !== map.data.maxCol) &&
        Object.prototype.hasOwnProperty.call(viewports, map.mapKey)
      ) {
        // Another range of cells: the stored position no longer fits it.
        delete viewports[map.mapKey];
        viewportsChanged = true;
      }
      setOwnValue(maps, map.mapKey, map.data);
      mapsChanged = true;
    } else if (!current) continue;
    putHalls(map.mapKey, map.halls);
  }

  const event: EventConsistencyV1 = beforeEvent
    ? structuredClone(beforeEvent)
    : createEventConsistency();
  const itemDays = new Map(items.map((item) => [item.id, item.eventDate]));
  for (const change of changes.days ?? []) {
    const simple = resolveSimpleKey(definitions, change.day);
    // Two stored days for one day: left as it is until the user merges them.
    if (simple.status === "ambiguous") continue;
    let day;
    try {
      day = ensureDayConsistency(event, change.day, [
        recordEntry(snapshot.executeModeItems, eventName),
        recordEntry(snapshot.dayModes, eventName),
      ]);
    } catch {
      continue;
    }
    const simpleKey =
      simple.status === "resolved"
        ? simple.key
        : getMaplessKey(normalizeExecutionVisitDay(change.day));
    putHalls(simpleKey, change.simpleHalls);
    day.selectedMapKey =
      change.selectedMapKey !== null &&
      resolveDayMap(maps, change.day, change.selectedMapKey).status ===
        "resolved"
        ? change.selectedMapKey
        : null;
    const active = resolveDayMap(maps, change.day, day.selectedMapKey);
    if (active.status === "selection-required") continue;
    const context = ensureVisitContext(
      day,
      active.status === "resolved" ? active.key : null,
    );
    const assignments: Record<string, HallRef> = {};
    for (const { itemId, hall } of change.assignments) {
      const itemDay = itemDays.get(itemId);
      if (itemDay === undefined || !sameDay(itemDay, change.day)) continue;
      // A hall this device does not hold cannot be chosen for an item.
      const halls = recordEntry(
        definitions,
        hall.kind === "map" ? hall.mapKey : simpleKey,
      );
      if (!halls?.some((held) => held.id === hall.hallId)) continue;
      setOwnValue(
        assignments,
        itemId,
        hall.kind === "map"
          ? { kind: "map", mapKey: hall.mapKey, hallId: hall.hallId }
          : {
              kind: "simple",
              dayKey: simpleKey.slice(MAPLESS_HALL_KEY.length + 1),
              hallId: hall.hallId,
            },
      );
    }
    context.assignments = assignments;
  }

  const definitionsChanged =
    JSON.stringify(definitions) !== JSON.stringify(beforeDefinitions);
  const eventChanged =
    JSON.stringify(event) !==
    JSON.stringify(beforeEvent ?? createEventConsistency());
  if (!mapsChanged && !viewportsChanged && !definitionsChanged && !eventChanged)
    return { snapshot, skipCommit: true };

  const plainDefinitions = { ...definitions };
  const plainMaps = { ...maps };
  const plainViewports = { ...viewports };
  try {
    const plan = planProjectedMutation(
      snapshot,
      {
        ...(mapsChanged
          ? { mapData: withEntry(snapshot.mapData, eventName, plainMaps) }
          : {}),
        ...(viewportsChanged
          ? {
              mapViewportSettings: withEntry(
                snapshot.mapViewportSettings,
                eventName,
                plainViewports,
              ),
            }
          : {}),
        ...(definitionsChanged
          ? {
              hallDefinitions: withEntry(
                snapshot.hallDefinitions,
                eventName,
                plainDefinitions,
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
        day: changes.days?.[0]?.day ?? items[0]?.eventDate ?? "",
        // Nobody is asked: the change is already a fact for the room.
        confirm: false,
        mergeDuplicateDays: false,
      },
      {},
      undefined,
      true,
      // The map store above is a fresh record around the received maps.
      true,
    );
    return { snapshot: plan.snapshot };
  } catch {
    // The rules of an edit cannot be applied (a day stored twice, for
    // example). What was received is written as it is, and references to
    // halls and items that do not exist are removed.
    if (mapsChanged) setOwnValue(snapshot.mapData, eventName, plainMaps);
    if (viewportsChanged)
      setOwnValue(snapshot.mapViewportSettings, eventName, plainViewports);
    setOwnValue(snapshot.hallDefinitions, eventName, plainDefinitions);
    setOwnValue(snapshot.eventConsistency, eventName, event);
    return { snapshot: reconcileConsistencyReferences(snapshot, false).data };
  }
}

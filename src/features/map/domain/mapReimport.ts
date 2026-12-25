import { recordEntry, setOwnValue } from "../../../utils/ownRecord";
import type {
  DayMapData,
  HallDefinitionsStore,
  HallRouteSettingsStore,
  MapDataStore,
  MapRotationSettingsStore,
  MapViewportSettingsStore,
  RouteSettingsStore,
} from "../../../types/map";
import type { ExecuteModeItems, ShoppingItem } from "../../../types/item";
import { getMaplessKey } from "../../../types/map";
import type {
  EventConsistencyStore,
  EventConsistencyV1,
} from "../../../types/consistency";
import { sameDay } from "../../consistency/domain/context";
import { normalizeRotationAngle } from "../canvas/useCanvasViewport";

export interface MapReimportState {
  eventLists: Record<string, ShoppingItem[]>;
  executeModeItems: Record<string, ExecuteModeItems>;
  mapData: MapDataStore;
  mapRotationSettings: MapRotationSettingsStore;
  routeSettings: RouteSettingsStore;
  hallDefinitions: HallDefinitionsStore;
  hallRouteSettings: HallRouteSettingsStore;
  mapViewportSettings: MapViewportSettingsStore;
  /**
   * 保存している所属と巡回順。アプリが渡す上の値は、画面用に組み立てた値である：所属が
   * 決まった品目には、自動で決まったものにも manualHallId が付き、訪問地点と巡回順は、
   * 表示中の1日分しか無い。これがあるときは、確認の画面の件数を、ここから数える。
   */
  eventConsistency?: EventConsistencyStore;
}

export interface MapReimportTarget {
  eventDate: string;
  mapTabName: string;
  mapData: DayMapData;
  initialAngle: number;
  targetCandidates?: string[];
  targetChoiceRequired?: boolean;
}

export interface MapReimportImpact {
  targetDayCount: number;
  visitPointCount: number;
  mapHallDefinitionCount: number;
  manualAssignmentCount: number;
  hallRouteDayCount: number;
  viewportDayCount: number;
  rotationDayCount: number;
  maplessHallDefinitionCount: number;
  maplessManualAssignmentCount: number;
  maplessHallRouteDayCount: number;
}

interface PlannedMapReimportTarget extends MapReimportTarget {
  maplessKey: string;
  oldMapHallIds: string[];
  oldMaplessHallIds: string[];
  requiresConfirmation: boolean;
}

export interface MapReimportPlan {
  eventName: string;
  targets: PlannedMapReimportTarget[];
  impact: MapReimportImpact;
  requiresConfirmation: boolean;
}

export interface MapReimportOptions {
  preserveMaplessHalls: boolean;
  targetMapKeys?: Record<string, string>;
  skipImpactConfirmation?: boolean;
}

const clonePlainValue = <T>(value: T): T => {
  if (Array.isArray(value)) {
    return value.map((entry) => clonePlainValue(entry)) as T;
  }
  if (value !== null && typeof value === "object") {
    const clone: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([key, entry]) => {
      setOwnValue(clone, key, clonePlainValue(entry));
    });
    return clone as T;
  }
  return value;
};

const unique = (values: readonly string[]): string[] =>
  Array.from(new Set(values));

const hasOwnDayKey = <T>(
  store: { [eventName: string]: { [dayKey: string]: T } },
  eventName: string,
  dayKey: string,
): boolean =>
  Object.prototype.hasOwnProperty.call(
    recordEntry(store, eventName) || {},
    dayKey,
  );

const countManualAssignments = ({
  items,
  eventDate,
  retainedHallIds,
}: {
  items: readonly ShoppingItem[];
  eventDate: string;
  retainedHallIds?: ReadonlySet<string>;
}): number => {
  return items.filter(
    (item) =>
      item.eventDate.trim() === eventDate &&
      !!item.manualHallId &&
      !retainedHallIds?.has(item.manualHallId),
  ).length;
};

/**
 * 保存している内容から数える、1つの取込先の件数。手で割り当てたものだけを数え、訪問地点と
 * 巡回順は、このマップを使う全部の日を数える。
 */
const countSavedImpact = ({
  event,
  items,
  eventDate,
  mapTabName,
}: {
  event: EventConsistencyV1;
  items: readonly ShoppingItem[];
  eventDate: string;
  mapTabName: string;
}) => {
  const itemIds = new Set(items.map((item) => item.id));
  const mapAssigned = new Set<string>();
  const maplessAssigned = new Set<string>();
  let visitPointCount = 0;
  let hallRouteDayCount = 0;
  let maplessHallRouteDayCount = 0;
  for (const [dayKey, day] of Object.entries(event.days)) {
    const contexts = [
      ...Object.entries(day.maps).map(([mapKey, context]) => ({
        mapKey: mapKey as string | null,
        context,
      })),
      ...(day.mapless ? [{ mapKey: null, context: day.mapless }] : []),
    ];
    for (const { mapKey, context } of contexts) {
      for (const [itemId, hall] of Object.entries(context.assignments)) {
        if (!itemIds.has(itemId)) continue;
        if (hall.kind === "map") {
          if (hall.mapKey === mapTabName) mapAssigned.add(itemId);
        } else if (sameDay(hall.dayKey, eventDate)) maplessAssigned.add(itemId);
      }
      if (mapKey === mapTabName) {
        visitPointCount += context.route?.visitOrder?.length ?? 0;
        hallRouteDayCount += 1;
      } else if (mapKey === null && sameDay(dayKey, eventDate))
        maplessHallRouteDayCount = 1;
    }
  }
  return {
    manualAssignmentCount: mapAssigned.size,
    maplessManualAssignmentCount: maplessAssigned.size,
    visitPointCount,
    hallRouteDayCount,
    maplessHallRouteDayCount,
  };
};

const validateTargets = (
  eventName: string,
  targets: readonly MapReimportTarget[],
): void => {
  if (!eventName.trim()) {
    throw new Error("取り込み先のイベント名が指定されていません。");
  }
  if (targets.length === 0) {
    throw new Error("取り込めるマップがありません。");
  }

  const mapTabs = new Set<string>();
  const eventDates = new Set<string>();
  targets.forEach((target) => {
    const eventDate = target.eventDate.trim();
    const mapTabName = target.mapTabName;
    if (!eventDate || !mapTabName) {
      throw new Error("取り込み先の日付またはマップ名が空です。");
    }
    if (mapTabs.has(mapTabName) || eventDates.has(eventDate)) {
      throw new Error(
        `「${eventDate}」の取り込み先が重複しています。マップは1日につき1件にしてください。`,
      );
    }
    if (
      !Array.isArray(target.mapData.blocks) ||
      target.mapData.blocks.length === 0
    ) {
      throw new Error(
        `「${mapTabName}」には有効なブロックがないため取り込めません。`,
      );
    }
    if (!Number.isFinite(target.initialAngle)) {
      throw new Error(`「${mapTabName}」の回転角度が不正です。`);
    }
    mapTabs.add(mapTabName);
    eventDates.add(eventDate);
  });
};

export const buildMapReimportPlan = ({
  state,
  eventName,
  targets,
  shareTargetMaps = false,
}: {
  state: MapReimportState;
  eventName: string;
  targets: readonly MapReimportTarget[];
  /**
   * Keep each target's parsed map as the plan's map instead of copying it.
   * Only for a caller whose parsed maps are never written into afterwards;
   * whoever saves the plan copies the map again.
   */
  shareTargetMaps?: boolean;
}): MapReimportPlan => {
  validateTargets(eventName, targets);
  if (!Object.prototype.hasOwnProperty.call(state.eventLists, eventName)) {
    throw new Error(`取り込み先のイベント「${eventName}」が見つかりません。`);
  }

  const eventItems = recordEntry(state.eventLists, eventName);
  const savedEvent = state.eventConsistency
    ? recordEntry(state.eventConsistency, eventName)
    : undefined;
  const plannedTargets = targets.map((target): PlannedMapReimportTarget => {
    const eventDate = target.eventDate.trim();
    const mapTabName = target.mapTabName;
    const maplessKey = getMaplessKey(eventDate);
    const oldMapHallIds = unique(
      (recordEntry(state.hallDefinitions, eventName)?.[mapTabName] || []).map(
        (hall) => hall.id,
      ),
    );
    const oldMaplessHallIds = unique(
      (recordEntry(state.hallDefinitions, eventName)?.[maplessKey] || []).map(
        (hall) => hall.id,
      ),
    );
    const removableManualAssignmentCount = savedEvent
      ? countSavedImpact({
          event: savedEvent,
          items: eventItems,
          eventDate,
          mapTabName,
        }).manualAssignmentCount
      : countManualAssignments({
          items: eventItems,
          eventDate,
          retainedHallIds: new Set(oldMaplessHallIds),
        });
    return {
      eventDate,
      mapTabName,
      targetCandidates: target.targetCandidates,
      targetChoiceRequired: target.targetChoiceRequired,
      mapData: shareTargetMaps
        ? target.mapData
        : clonePlainValue(target.mapData),
      initialAngle: normalizeRotationAngle(target.initialAngle),
      maplessKey,
      oldMapHallIds,
      oldMaplessHallIds,
      requiresConfirmation:
        target.targetChoiceRequired === true ||
        hasOwnDayKey(state.mapData, eventName, mapTabName) ||
        hasOwnDayKey(state.mapRotationSettings, eventName, mapTabName) ||
        hasOwnDayKey(state.routeSettings, eventName, mapTabName) ||
        hasOwnDayKey(state.hallDefinitions, eventName, mapTabName) ||
        hasOwnDayKey(state.hallRouteSettings, eventName, mapTabName) ||
        hasOwnDayKey(state.mapViewportSettings, eventName, mapTabName) ||
        removableManualAssignmentCount > 0,
    };
  });

  const impact = plannedTargets.reduce<MapReimportImpact>(
    (summary, target) => {
      const maplessHallIds = new Set(target.oldMaplessHallIds);
      const baseManualCount = countManualAssignments({
        items: eventItems,
        eventDate: target.eventDate,
        retainedHallIds: maplessHallIds,
      });
      const allManualCount = countManualAssignments({
        items: eventItems,
        eventDate: target.eventDate,
      });
      const currentRoute = recordEntry(state.routeSettings, eventName)?.[
        target.mapTabName
      ];

      const saved = savedEvent
        ? countSavedImpact({
            event: savedEvent,
            items: eventItems,
            eventDate: target.eventDate,
            mapTabName: target.mapTabName,
          })
        : null;

      summary.targetDayCount += 1;
      summary.visitPointCount += saved
        ? saved.visitPointCount
        : currentRoute?.visitOrder?.length || 0;
      summary.mapHallDefinitionCount += target.oldMapHallIds.length;
      summary.manualAssignmentCount += saved
        ? saved.manualAssignmentCount
        : baseManualCount;
      summary.hallRouteDayCount += saved
        ? saved.hallRouteDayCount
        : hasOwnDayKey(state.hallRouteSettings, eventName, target.mapTabName)
          ? 1
          : 0;
      summary.viewportDayCount += hasOwnDayKey(
        state.mapViewportSettings,
        eventName,
        target.mapTabName,
      )
        ? 1
        : 0;
      summary.rotationDayCount += hasOwnDayKey(
        state.mapRotationSettings,
        eventName,
        target.mapTabName,
      )
        ? 1
        : 0;
      summary.maplessHallDefinitionCount += target.oldMaplessHallIds.length;
      summary.maplessManualAssignmentCount += saved
        ? saved.maplessManualAssignmentCount
        : allManualCount - baseManualCount;
      summary.maplessHallRouteDayCount += saved
        ? saved.maplessHallRouteDayCount
        : recordEntry(state.hallRouteSettings, eventName)?.[target.maplessKey]
          ? 1
          : 0;
      return summary;
    },
    {
      targetDayCount: 0,
      visitPointCount: 0,
      mapHallDefinitionCount: 0,
      manualAssignmentCount: 0,
      hallRouteDayCount: 0,
      viewportDayCount: 0,
      rotationDayCount: 0,
      maplessHallDefinitionCount: 0,
      maplessManualAssignmentCount: 0,
      maplessHallRouteDayCount: 0,
    },
  );

  return {
    eventName,
    targets: plannedTargets,
    impact,
    requiresConfirmation: plannedTargets.some(
      (target) => target.requiresConfirmation,
    ),
  };
};

const removeEventKeys = <T>(
  store: Record<string, Record<string, T>>,
  eventName: string,
  keys: ReadonlySet<string>,
): Record<string, Record<string, T>> => {
  const currentEvent = recordEntry(store, eventName);
  if (!currentEvent || !Array.from(keys).some((key) => key in currentEvent)) {
    return store;
  }
  const nextEvent = { ...currentEvent };
  keys.forEach((key) => {
    delete nextEvent[key];
  });
  return {
    ...store,
    [eventName]: nextEvent,
  };
};

export const applyMapReimportPlan = <TState extends MapReimportState>(
  state: TState,
  plan: MapReimportPlan,
  options: MapReimportOptions,
): TState => {
  const mapTabKeys = new Set(plan.targets.map((target) => target.mapTabName));
  const maplessKeys = new Set(plan.targets.map((target) => target.maplessKey));
  const hallKeysToRemove = options.preserveMaplessHalls
    ? mapTabKeys
    : new Set([...mapTabKeys, ...maplessKeys]);

  const nextEventMapData = {
    ...(recordEntry(state.mapData, plan.eventName) || {}),
  };
  plan.targets.forEach((target) => {
    nextEventMapData[target.mapTabName] = clonePlainValue(target.mapData);
  });

  let nextRouteSettings = state.routeSettings;
  const currentEventRoutes = recordEntry(state.routeSettings, plan.eventName);
  if (
    currentEventRoutes &&
    plan.targets.some((target) => currentEventRoutes[target.mapTabName])
  ) {
    const nextEventRoutes = { ...currentEventRoutes };
    plan.targets.forEach((target) => {
      const current = currentEventRoutes[target.mapTabName];
      if (current) {
        nextEventRoutes[target.mapTabName] = {
          ...current,
          isRouteVisible: current.isRouteVisible,
          visitOrder: [],
        };
      }
    });
    nextRouteSettings = {
      ...state.routeSettings,
      [plan.eventName]: nextEventRoutes,
    };
  }

  const currentItems = recordEntry(state.eventLists, plan.eventName) || [];
  let itemsChanged = false;
  const nextItems = currentItems.map((item) => {
    const target = plan.targets.find(
      (candidate) => item.eventDate.trim() === candidate.eventDate,
    );
    if (!target || !item.manualHallId) return item;

    const retainedMaplessIds = new Set(target.oldMaplessHallIds);
    if (
      options.preserveMaplessHalls &&
      retainedMaplessIds.has(item.manualHallId)
    ) {
      return item;
    }

    itemsChanged = true;
    const { manualHallId: _removed, ...itemWithoutManualHall } = item;
    return itemWithoutManualHall;
  });

  const nextRotationForEvent = {
    ...(recordEntry(state.mapRotationSettings, plan.eventName) || {}),
  };
  plan.targets.forEach((target) => {
    nextRotationForEvent[target.mapTabName] = {
      initialAngle: target.initialAngle,
      mapTabAngle: target.initialAngle,
      focusModeAngle: target.initialAngle,
    };
  });

  return {
    ...state,
    eventLists: itemsChanged
      ? {
          ...state.eventLists,
          [plan.eventName]: nextItems,
        }
      : state.eventLists,
    mapData: {
      ...state.mapData,
      [plan.eventName]: nextEventMapData,
    },
    mapRotationSettings: {
      ...state.mapRotationSettings,
      [plan.eventName]: nextRotationForEvent,
    },
    routeSettings: nextRouteSettings,
    hallDefinitions: removeEventKeys(
      state.hallDefinitions,
      plan.eventName,
      hallKeysToRemove,
    ),
    hallRouteSettings: removeEventKeys(
      state.hallRouteSettings,
      plan.eventName,
      hallKeysToRemove,
    ),
    mapViewportSettings: removeEventKeys(
      state.mapViewportSettings,
      plan.eventName,
      mapTabKeys,
    ),
  };
};

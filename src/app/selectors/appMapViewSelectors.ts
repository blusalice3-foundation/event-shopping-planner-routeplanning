import { recordEntry } from "../../utils/ownRecord";
import { buildFocusSessionKey } from "../../utils/focusSessionKey";
export { buildFocusSessionKey } from "../../utils/focusSessionKey";
import type { FocusModeSessionState } from "../../types/focus";
import type { DayModeState, ShoppingItem, ViewMode } from "../../types/item";
import type {
  DayMapData,
  DayMapRotationState,
  HallDefinition,
  MapRotationSettingsStore,
  MapViewportSettingsStore,
  MapViewportState,
} from "../../types/map";
import { normalizeExecutionVisitDay } from "../../utils/visitProjection";
import type { LayoutMode } from "../../features/app-shell/types";
import type { UIVisibilitySettings } from "../../hooks/useUIVisibilitySettings";
import { extractEventDates } from "../../utils/eventDates";
import { getHallIdForItem } from "../../utils/hallGrouping";
import { resolveDayKey } from "../../features/consistency/domain/context";
import {
  isSameExecutionPlacementGroup,
  isSameExecutionPlacementVisit,
} from "../../utils/executionPlacement";

export type AppDayModeStore = Readonly<Record<string, DayModeState>>;
export type FocusModeSessionStore = Readonly<
  Record<string, FocusModeSessionState>
>;

export interface HallCountSelectorInput {
  readonly hallId: string;
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly isMapTab: boolean;
  readonly currentMapData: DayMapData | null;
  readonly currentHalls: readonly HallDefinition[];
  readonly items: readonly ShoppingItem[];
  readonly executeModeItems: Readonly<
    Record<string, Readonly<Record<string, readonly string[]>>>
  >;
}

const isItemInsideHall = (
  item: ShoppingItem,
  hallId: string,
  mapData: DayMapData,
  halls: readonly HallDefinition[],
  allItems: readonly ShoppingItem[],
): boolean =>
  getHallIdForItem(item, mapData, [...halls], [...allItems]) === hallId;

export const selectHallExecuteCount = (
  input: HallCountSelectorInput,
): number => {
  if (
    !input.activeEventName ||
    !input.isMapTab ||
    !input.currentMapData ||
    !input.activeEventDate
  ) {
    return 0;
  }

  const days = recordEntry(input.executeModeItems, input.activeEventName);
  const day = resolveDayKey(days, input.activeEventDate);
  const executeIds = [
    ...new Set(day.status === "resolved" ? days[day.key] : []),
  ];

  return executeIds.filter((itemId) => {
    const item = input.items.find((candidate) => candidate.id === itemId);
    return (
      item != null &&
      isItemInsideHall(
        item,
        input.hallId,
        input.currentMapData!,
        input.currentHalls,
        input.items,
      )
    );
  }).length;
};

export const selectHallTotalItemCount = (
  input: HallCountSelectorInput,
): number => {
  if (
    !input.activeEventName ||
    !input.isMapTab ||
    !input.currentMapData ||
    !input.activeEventDate
  ) {
    return 0;
  }

  return input.items.filter(
    (item) =>
      normalizeExecutionVisitDay(item.eventDate) ===
        normalizeExecutionVisitDay(input.activeEventDate) &&
      isItemInsideHall(
        item,
        input.hallId,
        input.currentMapData!,
        input.currentHalls,
        input.items,
      ),
  ).length;
};

export interface ItemHallSelectorInput {
  readonly item: ShoppingItem;
  readonly halls: readonly HallDefinition[];
  readonly mapData: DayMapData | null;
  readonly allItems?: readonly ShoppingItem[];
}

export const selectItemHallId = (
  input: ItemHallSelectorInput,
): string | null => {
  return getHallIdForItem(
    input.item,
    input.mapData,
    [...input.halls],
    input.allItems ? [...input.allItems] : undefined,
  );
};

export interface HallRelationshipSelectorInput {
  readonly firstItemId: string;
  readonly secondItemId: string;
  readonly items: readonly ShoppingItem[];
  readonly halls: readonly HallDefinition[];
  readonly mapData: DayMapData | null;
}

const selectHallRelationship = (
  input: HallRelationshipSelectorInput,
  includeSpace: boolean,
): boolean => {
  const firstItem = input.items.find((item) => item.id === input.firstItemId);
  const secondItem = input.items.find((item) => item.id === input.secondItemId);
  if (!firstItem || !secondItem) return false;
  const context = {
    mapData: input.mapData,
    hallDefinitions: input.halls,
    allItems: input.items,
  };
  return includeSpace
    ? isSameExecutionPlacementVisit(firstItem, secondItem, context)
    : isSameExecutionPlacementGroup(firstItem, secondItem, context);
};

export const selectItemsInSameHallVisit = (
  input: HallRelationshipSelectorInput,
): boolean => selectHallRelationship(input, true);

export const selectItemsInSameHallGroup = (
  input: HallRelationshipSelectorInput,
): boolean => selectHallRelationship(input, false);

export interface CurrentModeSelectorInput {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly dayModes: AppDayModeStore;
}

export const selectCurrentMode = (
  input: CurrentModeSelectorInput,
): ViewMode => {
  if (!input.activeEventName) return "execute";
  const modes = recordEntry(input.dayModes, input.activeEventName);
  if (!modes || !input.activeEventDate) return "edit";
  return modes[input.activeEventDate] ?? "edit";
};

export interface CurrentFocusSessionSelectorInput {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly focusModeSessions: FocusModeSessionStore;
}

export interface CurrentFocusSessionSelection {
  readonly sessionKey: string | null;
  readonly resumeState: FocusModeSessionState | null;
  readonly mapName: string;
}

export const selectCurrentFocusSession = (
  input: CurrentFocusSessionSelectorInput,
): CurrentFocusSessionSelection => {
  const sessionKey =
    input.activeEventName && input.activeEventDate
      ? buildFocusSessionKey(input.activeEventName, input.activeEventDate)
      : null;
  return {
    sessionKey,
    resumeState: sessionKey
      ? (input.focusModeSessions[sessionKey] ?? null)
      : null,
    mapName: input.activeEventDate ? `${input.activeEventDate}マップ` : "",
  };
};

export interface ValidFocusSessionKeysSelectorInput {
  readonly eventLists: Readonly<Record<string, ShoppingItem[]>>;
}

// Published event arrays are immutable. Cache dates only: event ownership and
// deletion always come from the current map, and old arrays remain collectible.
const focusSessionDatesByItems = new WeakMap<
  ShoppingItem[],
  readonly string[]
>();

export const selectValidFocusSessionKeys = (
  input: ValidFocusSessionKeysSelectorInput,
): ReadonlySet<string> => {
  const keys = new Set<string>();
  Object.entries(input.eventLists).forEach(([eventName, eventItems]) => {
    let eventDates = focusSessionDatesByItems.get(eventItems);
    if (!eventDates) {
      eventDates = extractEventDates(eventItems);
      focusSessionDatesByItems.set(eventItems, eventDates);
    }
    eventDates.forEach((eventDate) => {
      keys.add(buildFocusSessionKey(eventName, eventDate));
    });
  });
  return keys;
};

const areStringArraysEqual = (
  first: readonly string[],
  second: readonly string[],
): boolean =>
  first.length === second.length &&
  first.every((value, index) => value === second[index]);

const areOptionalStringArraysEqual = (
  first: readonly string[] | undefined,
  second: readonly string[] | undefined,
): boolean =>
  first === second ||
  (first !== undefined &&
    second !== undefined &&
    areStringArraysEqual(first, second));

export const areFocusModeSessionStatesEqual = (
  first: FocusModeSessionState | undefined,
  second: FocusModeSessionState,
): boolean => {
  if (!first) return false;
  if (
    first.phase !== second.phase ||
    first.phaseIndex !== second.phaseIndex ||
    first.isCompleted !== second.isCompleted ||
    first.savedPhaseIndices.normal !== second.savedPhaseIndices.normal ||
    first.savedPhaseIndices.postponed !== second.savedPhaseIndices.postponed ||
    first.savedPhaseIndices.late !== second.savedPhaseIndices.late ||
    !areStringArraysEqual(first.postponedItemIds, second.postponedItemIds) ||
    !areStringArraysEqual(first.lateItemIds, second.lateItemIds) ||
    !areOptionalStringArraysEqual(
      first.phaseVisitKeys,
      second.phaseVisitKeys,
    ) ||
    (["normal", "postponed", "late"] as const).some(
      (phase) =>
        !areOptionalStringArraysEqual(
          first.savedPhaseVisitKeys?.[phase],
          second.savedPhaseVisitKeys?.[phase],
        ),
    ) ||
    (["postponed", "late"] as const).some(
      (phase) =>
        !areOptionalStringArraysEqual(
          first.phaseVisitOrder?.[phase],
          second.phaseVisitOrder?.[phase],
        ),
    )
  ) {
    return false;
  }

  const firstChange = first.lastPurchaseChangeAt ?? null;
  const secondChange = second.lastPurchaseChangeAt ?? null;
  if ((firstChange === null) !== (secondChange === null)) return false;
  return !(
    firstChange &&
    secondChange &&
    (firstChange.phase !== secondChange.phase ||
      firstChange.phaseIndex !== secondChange.phaseIndex ||
      firstChange.visitKey !== secondChange.visitKey)
  );
};

export const normalizeRotationAngle = (angle: number): number => {
  const normalized = Math.round(angle) % 360;
  return normalized < 0 ? normalized + 360 : normalized;
};

export const resolveDayMapRotationState = (
  state:
    | {
        readonly initialAngle?: number;
        readonly mapTabAngle?: number;
        readonly focusModeAngle?: number;
      }
    | undefined,
): DayMapRotationState => {
  const initialAngle = normalizeRotationAngle(state?.initialAngle ?? 0);
  return {
    initialAngle,
    mapTabAngle: normalizeRotationAngle(state?.mapTabAngle ?? initialAngle),
    focusModeAngle: normalizeRotationAngle(
      state?.focusModeAngle ?? initialAngle,
    ),
  };
};

export interface MapRotationSelectorInput {
  readonly activeEventName: string | null;
  readonly isMapTab: boolean;
  readonly currentMapTabName: string | null;
  readonly currentFocusMapName: string;
  readonly mapRotationSettings: MapRotationSettingsStore;
}

export interface MapRotationSelection {
  readonly mapTab: DayMapRotationState;
  readonly focus: DayMapRotationState;
}

export const selectCurrentMapRotations = (
  input: MapRotationSelectorInput,
): MapRotationSelection => {
  const mapTab =
    input.activeEventName && input.isMapTab && input.currentMapTabName
      ? recordEntry(input.mapRotationSettings, input.activeEventName)?.[
          input.currentMapTabName
        ]
      : undefined;
  const focus =
    input.activeEventName && input.currentFocusMapName
      ? recordEntry(input.mapRotationSettings, input.activeEventName)?.[
          input.currentFocusMapName
        ]
      : undefined;
  return {
    mapTab: resolveDayMapRotationState(mapTab),
    focus: resolveDayMapRotationState(focus),
  };
};

export interface MapViewportSelectorInput {
  readonly activeEventName: string | null;
  readonly isMapTab: boolean;
  readonly currentMapTabName: string | null;
  readonly mapViewportSettings: MapViewportSettingsStore;
}

export const selectCurrentMapViewport = (
  input: MapViewportSelectorInput,
): MapViewportState | undefined => {
  if (!input.activeEventName || !input.isMapTab || !input.currentMapTabName) {
    return undefined;
  }
  return recordEntry(input.mapViewportSettings, input.activeEventName)?.[
    input.currentMapTabName
  ];
};

export interface AppChromeVisibilitySelectorInput {
  readonly activeEventName: string | null;
  readonly currentMode: ViewMode;
  readonly layoutMode: LayoutMode;
  readonly focusModeMapVisible: boolean;
  readonly uiVisibilitySettings: UIVisibilitySettings;
  readonly uiVisibilityOverride: boolean;
  readonly uiSettingsPanelOpen: boolean;
}

export interface AppChromeVisibilitySelection {
  readonly showHeaderBar: boolean;
  readonly showTabBar: boolean;
  readonly rawHideSomething: boolean;
}

export const selectAppChromeVisibility = (
  input: AppChromeVisibilitySelectorInput,
): AppChromeVisibilitySelection => {
  if (!input.activeEventName) {
    return { showHeaderBar: true, showTabBar: true, rawHideSomething: false };
  }

  const layout = input.layoutMode === "smartphone" ? "sp" : "pc";
  let rawHeader = true;
  let rawTabBar = true;

  if (input.currentMode === "focus") {
    const key = `focus_${layout}_${
      input.focusModeMapVisible ? "mapOn" : "mapOff"
    }` as const;
    const config = input.uiVisibilitySettings[key];
    rawHeader = config.header;
    rawTabBar = config.tabBar;
  } else if (input.currentMode === "execute") {
    const config = input.uiVisibilitySettings[`execute_${layout}`];
    rawHeader = config.header;
    rawTabBar = config.tabBar;
  }

  const rawHideSomething = !rawHeader || !rawTabBar;
  if (input.uiVisibilityOverride || input.uiSettingsPanelOpen) {
    return { showHeaderBar: true, showTabBar: true, rawHideSomething };
  }
  return {
    showHeaderBar: rawHeader,
    showTabBar: rawTabBar,
    rawHideSomething,
  };
};

import { recordEntry } from "../../utils/ownRecord";
import { MutationCancelledError } from "../state/useApplicationSnapshot";
import { planDayMutation } from "../../features/consistency/domain/dayMutation";
import { normalizeMapDay } from "../../features/consistency/domain/context";
import type {
  ApplicationDayMutation,
  PersistenceSnapshot,
} from "../ports/PersistenceCommandPort";
import type { MutationIntent } from "./applicationMutationCoordinator";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ExecuteModeItems, ShoppingItem } from "../../types/item";
import {
  getMaplessKey,
  type DayMapRotationState,
  type HallDefinitionsStore,
  type HallRouteSettings,
  type HallRouteSettingsStore,
  type MapDataStore,
  type MapRotationSettingsStore,
  type MapViewportSettingsStore,
  type MapViewportState,
} from "../../types/map";
import {
  normalizeRotationAngle,
  resolveDayMapRotationState,
  selectCurrentMapRotations,
  selectCurrentMapViewport,
} from "../selectors/appMapViewSelectors";
import {
  getCombinedHallRouteSettingsForDate,
  reorderExecuteIdsByHallOrder,
} from "../../features/map/domain/hallOperations";
import { buildMergedHallRouteSettings } from "../../utils/mergedHallRouteSettings";

type StateUpdater<T> = (current: T) => T;
type ExecuteModeItemsStore = Record<string, ExecuteModeItems>;
type RotationScreen = "mapTab" | "focusMode";

/** Continuous rotation input is shown at once and saved after this pause. */
export const MAP_ROTATION_SAVE_DELAY_MS = 300;

interface RotationDraft {
  readonly eventName: string;
  readonly mapKey: string;
  readonly screen: RotationScreen;
  readonly cells: unknown;
  angle: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** Handed to the persisted setter; the overlay waits for that save to settle. */
  submitted: boolean;
  sawPendingSave: boolean;
  /** Increments per scoped save request so only the latest one releases the overlay. */
  submission: number;
}

/** Prefer the shown date so scoped reads are shared; a map key also selects itself. */
const rotationCommandDay = (mapKey: string, activeEventDate: string) => {
  const mapDay = normalizeMapDay(mapKey);
  if (activeEventDate && normalizeMapDay(activeEventDate) === mapDay)
    return activeEventDate;
  return mapDay && normalizeMapDay(mapDay) === mapDay ? mapDay : mapKey;
};

const rotationDraftKey = (
  eventName: string,
  mapKey: string,
  screen: RotationScreen,
) => JSON.stringify([eventName, mapKey, screen]);

const persistedRotationAngle = (
  store: MapRotationSettingsStore,
  eventName: string,
  mapKey: string,
  screen: RotationScreen,
) => {
  const state = resolveDayMapRotationState(
    recordEntry(recordEntry(store, eventName) ?? {}, mapKey),
  );
  return screen === "mapTab" ? state.mapTabAngle : state.focusModeAngle;
};

export interface MapRouteStatePort {
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly eventGeneration: number;
  readonly isMapTab: boolean;
  readonly currentMapTabName: string | null;
  readonly currentFocusMapName: string;
  readonly routeVisible: boolean;
  readonly mapRotationSettings: MapRotationSettingsStore;
  readonly mapViewportSettings: MapViewportSettingsStore;
  readonly mapData: MapDataStore;
  readonly hallDefinitions: HallDefinitionsStore;
  readonly hallRouteSettings: HallRouteSettingsStore;
  readonly executeModeItems: ExecuteModeItemsStore;
  readonly items: ShoppingItem[];
  /**
   * Number of unsettled persisted saves. When provided, rotation input is shown
   * immediately and handed to the persisted setter once per pause.
   */
  readonly pendingSaveCount?: number;
}

export interface MapRouteActionPort {
  setRouteVisible(value: boolean): void;
  setMapRotationSettings(updater: StateUpdater<MapRotationSettingsStore>): void;
  setMapViewportSettings(updater: StateUpdater<MapViewportSettingsStore>): void;
  setHallRouteSettings(updater: StateUpdater<HallRouteSettingsStore>): void;
  updateExecuteModeItems(updater: StateUpdater<ExecuteModeItemsStore>): void;
}

export interface MapRouteSelectorPort {
  getMapTabForDate(eventDate: string): string | null;
}

export interface MapRouteCommandPorts {
  readonly state: MapRouteStatePort;
  readonly actions: MapRouteActionPort;
  readonly selectors: MapRouteSelectorPort;
  requestMutation?(
    intent: Omit<MutationIntent, "id">,
  ): Promise<PersistenceSnapshot>;
}

export interface MapRouteSelection {
  readonly currentMapTabRotation: DayMapRotationState;
  readonly currentFocusMapRotation: DayMapRotationState;
  readonly currentMapTabViewport: MapViewportState | undefined;
  readonly globalMapTabName: string | null;
  readonly globalHallRouteSettings: HallRouteSettings;
}

export interface MapRouteCommands {
  setRouteVisibility(visible: boolean): void;
  toggleRouteVisibility(): void;
  updateMapTabRotation(angle: number): void;
  updateFocusMapRotation(angle: number): void;
  updateMapViewport(viewport: MapViewportState): void;
  updateCurrentHallRouteSettings(settings: HallRouteSettings): void;
  updateGlobalHallRouteSettings(settings: HallRouteSettings): void;
  reorderExecuteListByHallOrder(hallOrder: string[]): void;
}

export interface MapRouteController
  extends MapRouteSelection, MapRouteCommands {}

export const useMapRouteCommands = ({
  state,
  actions,
  selectors,
  requestMutation,
}: MapRouteCommandPorts): MapRouteController => {
  const {
    activeEventName,
    activeEventDate,
    eventGeneration,
    isMapTab,
    currentMapTabName,
    currentFocusMapName,
    routeVisible,
    mapRotationSettings,
    mapViewportSettings,
    mapData,
    hallDefinitions,
    hallRouteSettings,
    executeModeItems,
    items,
    pendingSaveCount,
  } = state;
  const {
    setRouteVisible,
    setMapRotationSettings,
    setMapViewportSettings,
    setHallRouteSettings,
    updateExecuteModeItems,
  } = actions;
  const { getMapTabForDate } = selectors;
  const liveStateRef = useRef(state);
  liveStateRef.current = state;
  // Unsaved rotation input is displayed over the durable value until its save settles.
  const rotationDrafts = useRef(new Map<string, RotationDraft>());
  const [rotationOverlay, setRotationOverlay] = useState<
    Readonly<Record<string, number>>
  >({});
  const setRotationOverlayAngle = useCallback(
    (key: string, angle: number | undefined) =>
      setRotationOverlay((current) => {
        if (angle === undefined) {
          if (!Object.prototype.hasOwnProperty.call(current, key))
            return current;
          const next = { ...current };
          delete next[key];
          return next;
        }
        return recordEntry(current, key) === angle
          ? current
          : { ...current, [key]: angle };
      }),
    [],
  );

  const rotations = useMemo(() => {
    const persisted = selectCurrentMapRotations({
      activeEventName,
      isMapTab,
      currentMapTabName,
      currentFocusMapName,
      mapRotationSettings,
    });
    const overlay = (mapKey: string | null, screen: RotationScreen) =>
      activeEventName && mapKey
        ? recordEntry(
            rotationOverlay,
            rotationDraftKey(activeEventName, mapKey, screen),
          )
        : undefined;
    const mapTabAngle = isMapTab
      ? overlay(currentMapTabName, "mapTab")
      : undefined;
    const focusModeAngle = overlay(currentFocusMapName, "focusMode");
    return {
      mapTab:
        mapTabAngle === undefined
          ? persisted.mapTab
          : { ...persisted.mapTab, mapTabAngle },
      focus:
        focusModeAngle === undefined
          ? persisted.focus
          : { ...persisted.focus, focusModeAngle },
    };
  }, [
    activeEventName,
    currentFocusMapName,
    currentMapTabName,
    isMapTab,
    mapRotationSettings,
    rotationOverlay,
  ]);
  const currentMapTabViewport = useMemo(
    () =>
      selectCurrentMapViewport({
        activeEventName,
        isMapTab,
        currentMapTabName,
        mapViewportSettings,
      }),
    [activeEventName, currentMapTabName, isMapTab, mapViewportSettings],
  );
  const globalMapTabName = useMemo(
    () => (activeEventDate ? getMapTabForDate(activeEventDate) : null),
    [activeEventDate, getMapTabForDate],
  );
  const globalHallRouteSettings = useMemo(() => {
    const executeIds =
      activeEventName && activeEventDate
        ? recordEntry(executeModeItems, activeEventName)?.[activeEventDate] ||
          []
        : [];
    return buildMergedHallRouteSettings({
      eventName: activeEventName,
      dayName: activeEventDate,
      mapTabName: globalMapTabName,
      hallDefinitionsStore: hallDefinitions,
      hallRouteSettingsStore: hallRouteSettings,
      executeIds,
      items,
      mapDataStore: mapData,
    }).mergedSettings;
  }, [
    activeEventDate,
    activeEventName,
    executeModeItems,
    globalMapTabName,
    hallDefinitions,
    hallRouteSettings,
    items,
    mapData,
  ]);

  const setRouteVisibility = useCallback(
    (visible: boolean) => setRouteVisible(visible),
    [setRouteVisible],
  );
  const toggleRouteVisibility = useCallback(
    () => setRouteVisible(!routeVisible),
    [routeVisible, setRouteVisible],
  );

  const saveRotation = useCallback(
    (
      eventName: string,
      mapName: string,
      screen: RotationScreen,
      normalizedAngle: number,
    ) =>
      setMapRotationSettings((current) => {
        const eventSettings = recordEntry(current, eventName) || {};
        const currentState = resolveDayMapRotationState(eventSettings[mapName]);
        const nextState =
          screen === "mapTab"
            ? { ...currentState, mapTabAngle: normalizedAngle }
            : { ...currentState, focusModeAngle: normalizedAngle };
        if (
          currentState.initialAngle === nextState.initialAngle &&
          currentState.mapTabAngle === nextState.mapTabAngle &&
          currentState.focusModeAngle === nextState.focusModeAngle
        ) {
          return current;
        }
        return {
          ...current,
          [eventName]: {
            ...eventSettings,
            [mapName]: nextState,
          },
        };
      }),
    [setMapRotationSettings],
  );
  const releaseRotationDraft = useCallback(
    (key: string) => {
      const draft = rotationDrafts.current.get(key);
      if (draft?.timer != null) clearTimeout(draft.timer);
      rotationDrafts.current.delete(key);
      setRotationOverlayAngle(key, undefined);
    },
    [setRotationOverlayAngle],
  );
  const flushRotationDraft = useCallback(
    (key: string) => {
      const draft = rotationDrafts.current.get(key);
      if (!draft || draft.timer === null) return;
      clearTimeout(draft.timer);
      draft.timer = null;
      const latest = liveStateRef.current;
      // A replaced drawing never receives input accepted for the old one.
      if (
        recordEntry(latest.mapData, draft.eventName)?.[draft.mapKey]?.cells !==
        draft.cells
      ) {
        releaseRotationDraft(key);
        return;
      }
      if (
        persistedRotationAngle(
          latest.mapRotationSettings,
          draft.eventName,
          draft.mapKey,
          draft.screen,
        ) === draft.angle &&
        !draft.submitted
      ) {
        releaseRotationDraft(key);
        return;
      }
      draft.submitted = true;
      draft.sawPendingSave = false;
      if (!requestMutation) {
        saveRotation(draft.eventName, draft.mapKey, draft.screen, draft.angle);
        return;
      }
      // Scoped command: writes only this event's rotation sidecar, not a full snapshot.
      const submission = ++draft.submission;
      const command: ApplicationDayMutation = {
        kind: "map-rotation",
        eventName: draft.eventName,
        day: rotationCommandDay(draft.mapKey, latest.activeEventDate),
        mapKey: draft.mapKey,
        screen: draft.screen,
        angle: draft.angle,
      };
      const settle = () => {
        // The committed angle is applied before this settles; a failure shows the durable one.
        if (
          rotationDrafts.current.get(key) === draft &&
          draft.timer === null &&
          draft.submission === submission
        )
          releaseRotationDraft(key);
      };
      void requestMutation({
        events: [draft.eventName],
        assertApplicable: () => {
          if (
            recordEntry(liveStateRef.current.mapData, draft.eventName)?.[
              draft.mapKey
            ]?.cells !== draft.cells
          )
            throw new MutationCancelledError();
        },
        dayMutation: command,
        plan: (snapshot) => planDayMutation(snapshot, command),
      }).then(settle, settle);
    },
    [releaseRotationDraft, requestMutation, saveRotation],
  );
  // The durable value replaces the overlay once saves have settled: it then shows
  // this angle, or a cancelled save falls back to the durable angle.
  useEffect(() => {
    for (const [key, draft] of rotationDrafts.current) {
      if (draft.timer !== null || !draft.submitted) continue;
      if ((pendingSaveCount ?? 0) > 0) {
        draft.sawPendingSave = true;
        continue;
      }
      if (
        draft.sawPendingSave ||
        persistedRotationAngle(
          mapRotationSettings,
          draft.eventName,
          draft.mapKey,
          draft.screen,
        ) === draft.angle
      )
        releaseRotationDraft(key);
    }
  }, [
    mapRotationSettings,
    pendingSaveCount,
    releaseRotationDraft,
    rotationOverlay,
  ]);
  const flushAllRotationDrafts = useCallback(() => {
    for (const key of [...rotationDrafts.current.keys()])
      flushRotationDraft(key);
  }, [flushRotationDraft]);
  useEffect(() => {
    // Mobile browsers may suspend a backgrounded page before a pending timer fires.
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") flushAllRotationDrafts();
    };
    window.addEventListener("pagehide", flushAllRotationDrafts);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", flushAllRotationDrafts);
      document.removeEventListener("visibilitychange", flushWhenHidden);
    };
  }, [flushAllRotationDrafts]);
  const flushAllRotationDraftsRef = useRef(flushAllRotationDrafts);
  flushAllRotationDraftsRef.current = flushAllRotationDrafts;
  useEffect(() => () => flushAllRotationDraftsRef.current(), []);

  const updateRotation = useCallback(
    (
      eventName: string,
      mapName: string,
      screen: "mapTab" | "focusMode",
      angle: number,
    ) => {
      const normalizedAngle = normalizeRotationAngle(angle);
      const live = liveStateRef.current;
      const map = recordEntry(live.mapData, eventName)?.[mapName];
      if (live.pendingSaveCount === undefined || !map) {
        saveRotation(eventName, mapName, screen, normalizedAngle);
        return;
      }
      const key = rotationDraftKey(eventName, mapName, screen);
      let draft = rotationDrafts.current.get(key);
      if (draft && draft.cells !== map.cells) {
        releaseRotationDraft(key);
        draft = undefined;
      }
      if (!draft) {
        if (
          persistedRotationAngle(
            live.mapRotationSettings,
            eventName,
            mapName,
            screen,
          ) === normalizedAngle
        )
          return;
        draft = {
          eventName,
          mapKey: mapName,
          screen,
          cells: map.cells,
          angle: normalizedAngle,
          timer: null,
          submitted: false,
          sawPendingSave: false,
          submission: 0,
        };
        rotationDrafts.current.set(key, draft);
      }
      draft.angle = normalizedAngle;
      setRotationOverlayAngle(key, normalizedAngle);
      if (draft.timer !== null) clearTimeout(draft.timer);
      draft.timer = setTimeout(
        () => flushRotationDraft(key),
        MAP_ROTATION_SAVE_DELAY_MS,
      );
    },
    [
      flushRotationDraft,
      releaseRotationDraft,
      saveRotation,
      setRotationOverlayAngle,
    ],
  );

  const updateMapTabRotation = useCallback(
    (angle: number) => {
      if (!activeEventName || !isMapTab || !currentMapTabName) return;
      updateRotation(activeEventName, currentMapTabName, "mapTab", angle);
    },
    [activeEventName, currentMapTabName, isMapTab, updateRotation],
  );
  const updateFocusMapRotation = useCallback(
    (angle: number) => {
      if (!activeEventName || !currentFocusMapName) return;
      updateRotation(activeEventName, currentFocusMapName, "focusMode", angle);
    },
    [activeEventName, currentFocusMapName, updateRotation],
  );
  const updateMapViewport = useCallback(
    (viewport: MapViewportState) => {
      if (!activeEventName || !isMapTab || !currentMapTabName) return;
      const sourceMap = recordEntry(mapData, activeEventName)?.[
        currentMapTabName
      ];
      const sourceViewport = recordEntry(
        mapViewportSettings,
        activeEventName,
      )?.[currentMapTabName];
      const stillOwnsViewport = () => {
        const latest = liveStateRef.current;
        const latestMap = recordEntry(latest.mapData, activeEventName)?.[
          currentMapTabName
        ];
        return (
          sourceMap !== undefined &&
          latestMap !== undefined &&
          // Editing block definitions retains the same drawing and viewport.
          latestMap.cells === sourceMap.cells &&
          latestMap.mergedCells === sourceMap.mergedCells &&
          latestMap.maxRow === sourceMap.maxRow &&
          latestMap.maxCol === sourceMap.maxCol &&
          (latest.activeEventName !== activeEventName ||
            latest.eventGeneration === eventGeneration) &&
          (sourceViewport === undefined ||
            recordEntry(latest.mapViewportSettings, activeEventName)?.[
              currentMapTabName
            ] !== undefined)
        );
      };
      if (!stillOwnsViewport()) return;
      if (requestMutation) {
        const previous = recordEntry(
          liveStateRef.current.mapViewportSettings,
          activeEventName,
        )?.[currentMapTabName];
        if (
          previous &&
          previous.zoomLevel === viewport.zoomLevel &&
          previous.offsetX === viewport.offsetX &&
          previous.offsetY === viewport.offsetY
        )
          return;
        const command: ApplicationDayMutation = {
          kind: "map-viewport",
          eventName: activeEventName,
          day: activeEventDate,
          mapKey: currentMapTabName,
          viewport: { ...viewport },
        };
        void requestMutation({
          events: [activeEventName],
          expectedGenerations: { [activeEventName]: eventGeneration },
          assertApplicable: () => {
            if (!stillOwnsViewport()) throw new MutationCancelledError();
          },
          dayMutation: command,
          plan: (snapshot) => planDayMutation(snapshot, command),
        }).catch(() => {});
        return;
      }
      setMapViewportSettings((current) => {
        const eventSettings = recordEntry(current, activeEventName) || {};
        const currentViewport = eventSettings[currentMapTabName];
        if (
          currentViewport &&
          currentViewport.zoomLevel === viewport.zoomLevel &&
          currentViewport.offsetX === viewport.offsetX &&
          currentViewport.offsetY === viewport.offsetY
        ) {
          return current;
        }
        return {
          ...current,
          [activeEventName]: {
            ...eventSettings,
            [currentMapTabName]: viewport,
          },
        };
      });
    },
    [
      activeEventName,
      activeEventDate,
      eventGeneration,
      currentMapTabName,
      isMapTab,
      mapData,
      mapViewportSettings,
      setMapViewportSettings,
      requestMutation,
    ],
  );

  const updateCurrentHallRouteSettings = useCallback(
    (settings: HallRouteSettings) => {
      if (!activeEventName || !isMapTab || !currentMapTabName) return;
      setHallRouteSettings((current) => ({
        ...current,
        [activeEventName]: {
          ...recordEntry(current, activeEventName),
          [currentMapTabName]: settings,
        },
      }));
    },
    [activeEventName, currentMapTabName, isMapTab, setHallRouteSettings],
  );

  const updateGlobalHallRouteSettings = useCallback(
    (settings: HallRouteSettings) => {
      if (!activeEventName) return;
      const key =
        globalMapTabName ??
        (activeEventDate ? getMaplessKey(activeEventDate) : null);
      if (!key) return;
      setHallRouteSettings((current) => ({
        ...current,
        [activeEventName]: {
          ...recordEntry(current, activeEventName),
          [key]: settings,
        },
      }));
    },
    [activeEventDate, activeEventName, globalMapTabName, setHallRouteSettings],
  );

  const reorderExecuteListByHallOrder = useCallback(
    (hallOrder: string[]) => {
      if (!activeEventName || !activeEventDate) return;
      const dayName = activeEventDate;
      const mapTabName = getMapTabForDate(dayName);
      const currentMapData = mapTabName
        ? recordEntry(mapData, activeEventName)?.[mapTabName]
        : undefined;
      const mapHalls = mapTabName
        ? recordEntry(hallDefinitions, activeEventName)?.[mapTabName] || []
        : [];
      const maplessHalls =
        recordEntry(hallDefinitions, activeEventName)?.[
          getMaplessKey(dayName)
        ] || [];
      const halls = [...mapHalls, ...maplessHalls];
      const currentHallRouteSettings = getCombinedHallRouteSettingsForDate({
        eventName: activeEventName,
        dayName,
        mapTabName,
        hallRouteSettings,
      });

      updateExecuteModeItems((current) => {
        const eventItems = recordEntry(current, activeEventName) || {};
        const dayItems = [...(eventItems[dayName] || [])];
        if (dayItems.length === 0) return current;
        return {
          ...current,
          [activeEventName]: {
            ...eventItems,
            [dayName]: reorderExecuteIdsByHallOrder({
              hallOrder,
              dayItems,
              items,
              halls,
              mapData: currentMapData,
              hallRouteSettings: currentHallRouteSettings,
            }),
          },
        };
      });
    },
    [
      activeEventDate,
      activeEventName,
      getMapTabForDate,
      hallDefinitions,
      hallRouteSettings,
      items,
      mapData,
      updateExecuteModeItems,
    ],
  );

  return {
    currentMapTabRotation: rotations.mapTab,
    currentFocusMapRotation: rotations.focus,
    currentMapTabViewport,
    globalMapTabName,
    globalHallRouteSettings,
    setRouteVisibility,
    toggleRouteVisibility,
    updateMapTabRotation,
    updateFocusMapRotation,
    updateMapViewport,
    updateCurrentHallRouteSettings,
    updateGlobalHallRouteSettings,
    reorderExecuteListByHallOrder,
  };
};

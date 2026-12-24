import { recordEntry } from "../../../utils/ownRecord";
import {
  resolveDayKey,
  resolveDayMap,
  resolveSimpleKey,
} from "../../consistency/domain/context";
import React, { useEffect, useMemo, useRef } from "react";
import FocusMode from "../../../components/FocusMode";
import { buildMergedHallRouteSettings } from "../../../utils/mergedHallRouteSettings";
import { createRoutingItemsProjector } from "../../../utils/executionVisitIndex";
import { buildItemRoutingSignature } from "../../../utils/hallGrouping";
import { getMapVisitLookupRenderingSignature } from "../canvas/mapRenderingSnapshot";
import {
  buildActiveHallDefinitionsStore,
  buildActiveHallRouteSettingsStore,
  buildHallDefinitionsStoreRoutingSignature,
  buildHallRouteSettingsStoreRoutingSignature,
} from "../../../utils/hallRoutingSignature";
import type {
  ExecuteModeItems,
  PurchaseStatus,
  PurchaseStatusControlMode,
  ShoppingItem,
} from "../../../types/item";
import type {
  FocusModeAddItemOptions,
  FocusModeAddItemReturn,
  FocusModeSessionState,
} from "../../../types/focus";
import type {
  HallDefinition,
  HallDefinitionsStore,
  HallRouteSettingsStore,
  MapDataStore,
  NumberCellOutlineStyle,
  HallRouteSettings,
} from "../../../types/map";
import { getMaplessKey } from "../../../types/map";

type FocusModeContainerProps = {
  activeEventName: string | null;
  activeTab: string;
  eventDates: string[];
  items: ShoppingItem[];
  executeModeItems: Record<string, ExecuteModeItems>;
  mapData: MapDataStore;
  resolvedMapKey?: string | null;
  hallDefinitions: HallDefinitionsStore;
  hallRouteSettings: HallRouteSettingsStore;
  onUpdateItem: (item: ShoppingItem) => void;
  onModeChange: (mode: "edit" | "execute", lastItemId?: string) => void;
  layoutMode: "pc" | "smartphone";
  onLayoutModeChange: (mode: "pc" | "smartphone") => void;
  onMapVisibilityChange?: (isMapVisible: boolean) => void;
  onAddItem?: (
    item: Omit<ShoppingItem, "id"> & { purchaseStatus?: PurchaseStatus },
    options?: FocusModeAddItemOptions,
  ) => FocusModeAddItemReturn;
  onEditRequest?: (item: ShoppingItem) => void;
  onDeleteRequest?: (item: ShoppingItem) => void;
  retainedItemIds?: readonly string[];
  appZoomLevel?: number;
  resumeState?: FocusModeSessionState | null;
  onSessionStateChange?: (state: FocusModeSessionState) => void;
  mapRotationAngle?: number;
  mapInitialRotationAngle?: number;
  onMapRotationAngleChange?: (angle: number) => void;
  numberCellOutlineStyle?: NumberCellOutlineStyle;
  disablePriceUndefinedCheck?: boolean;
  disableLimitedPurchaseQuantityCheck?: boolean;
  skipLimitedPurchaseForSingleQuantity: boolean;
  purchaseStatusControlMode?: PurchaseStatusControlMode;
  postEventDistributionCheckEnabled?: boolean;
  /** 後回し・遅参のフェーズを、歩く距離が短くなる順に並べる（設定）。 */
  deferredPhaseWalkOrder?: boolean;
};

const FocusModeContainer: React.FC<FocusModeContainerProps> = ({
  activeEventName,
  activeTab,
  eventDates,
  items,
  executeModeItems,
  mapData,
  resolvedMapKey,
  hallDefinitions,
  hallRouteSettings,
  onUpdateItem,
  onModeChange,
  layoutMode,
  onLayoutModeChange,
  onMapVisibilityChange,
  onAddItem,
  onEditRequest,
  onDeleteRequest,
  retainedItemIds,
  appZoomLevel,
  resumeState,
  onSessionStateChange,
  mapRotationAngle,
  mapInitialRotationAngle,
  onMapRotationAngleChange,
  numberCellOutlineStyle,
  disablePriceUndefinedCheck,
  disableLimitedPurchaseQuantityCheck,
  skipLimitedPurchaseForSingleQuantity,
  purchaseStatusControlMode = "cycle",
  postEventDistributionCheckEnabled = true,
  deferredPhaseWalkOrder = false,
}) => {
  // 現在表示中の日付（タブ名が日付と一致すればそれ、そうでなければ先頭日）
  const currentDay = useMemo(
    () => (eventDates.includes(activeTab) ? activeTab : eventDates[0] || ""),
    [activeTab, eventDates],
  );

  // 実行列に含まれるアイテムID
  const executeModeItemIds = useMemo(() => {
    if (!activeEventName) return [];
    const record = recordEntry(executeModeItems, activeEventName);
    const day = resolveDayKey(record, currentDay);
    return day.status === "resolved" ? record[day.key] : [];
  }, [executeModeItems, activeEventName, currentDay]);

  const executeModeItemIdsSignature = useMemo(() => {
    return JSON.stringify(executeModeItemIds);
  }, [executeModeItemIds]);

  const stableExecuteModeItemIdsRef = useRef<{
    signature: string;
    ids: string[];
  } | null>(null);

  const stableExecuteModeItemIds = useMemo(() => {
    if (
      stableExecuteModeItemIdsRef.current?.signature ===
      executeModeItemIdsSignature
    ) {
      return stableExecuteModeItemIdsRef.current.ids;
    }

    stableExecuteModeItemIdsRef.current = {
      signature: executeModeItemIdsSignature,
      ids: executeModeItemIds,
    };

    return executeModeItemIds;
  }, [executeModeItemIds, executeModeItemIdsSignature]);

  const projectRoutingItems = useMemo(createRoutingItemsProjector, []);
  const routingItems = projectRoutingItems(items);
  const focusRouteItemsSignature = useMemo(() => {
    return buildItemRoutingSignature(routingItems, stableExecuteModeItemIds);
  }, [routingItems, stableExecuteModeItemIds]);

  const focusRouteRelevantItemsRef = useRef<{
    signature: string;
    items: ShoppingItem[];
  } | null>(null);

  const focusRouteRelevantItems = useMemo(() => {
    if (
      focusRouteRelevantItemsRef.current?.signature === focusRouteItemsSignature
    ) {
      return focusRouteRelevantItemsRef.current.items;
    }

    const itemsById = new Map(items.map((item) => [item.id, item]));
    const relevantItems = stableExecuteModeItemIds
      .map((id) => itemsById.get(id))
      .filter((item): item is ShoppingItem => item !== undefined);

    focusRouteRelevantItemsRef.current = {
      signature: focusRouteItemsSignature,
      items: relevantItems,
    };

    return relevantItems;
  }, [focusRouteItemsSignature, items, stableExecuteModeItemIds]);

  const mapTabName = useMemo(() => {
    if (resolvedMapKey !== undefined) return resolvedMapKey;
    const result = resolveDayMap(
      activeEventName ? recordEntry(mapData, activeEventName) : undefined,
      currentDay,
    );
    return result.status === "resolved" ? result.key : null;
  }, [resolvedMapKey, activeEventName, mapData, currentDay]);

  // 当該マップが存在するか
  const hasMapTab = useMemo(() => {
    if (!activeEventName || !mapTabName) return false;
    return !!recordEntry(mapData, activeEventName)?.[mapTabName];
  }, [activeEventName, mapTabName, mapData]);

  const activeEventMapData = useMemo(() => {
    if (!activeEventName) return undefined;
    return recordEntry(mapData, activeEventName) || undefined;
  }, [activeEventName, mapData]);

  const activeDayMapData = useMemo(() => {
    if (!activeEventMapData || !mapTabName || !hasMapTab) return null;
    return activeEventMapData[mapTabName] || null;
  }, [activeEventMapData, mapTabName, hasMapTab]);

  const activeDayMapVisitLookupSignature = useMemo(() => {
    return getMapVisitLookupRenderingSignature(activeDayMapData);
  }, [activeDayMapData]);

  const focusMapDataStoreRef = useRef<{
    signature: string;
    store: MapDataStore;
  } | null>(null);

  const focusMapDataStore = useMemo(() => {
    const activeMapTabName = hasMapTab ? mapTabName : null;
    const signature = JSON.stringify([
      activeEventName || "",
      activeMapTabName || "",
      activeDayMapVisitLookupSignature,
    ]);

    if (focusMapDataStoreRef.current?.signature === signature) {
      return focusMapDataStoreRef.current.store;
    }

    const store: MapDataStore =
      activeEventName && activeMapTabName && activeDayMapData
        ? { [activeEventName]: { [activeMapTabName]: activeDayMapData } }
        : activeEventName
          ? { [activeEventName]: {} }
          : {};

    focusMapDataStoreRef.current = { signature, store };
    return store;
  }, [
    activeEventName,
    hasMapTab,
    mapTabName,
    activeDayMapData,
    activeDayMapVisitLookupSignature,
  ]);

  const maplessKey = useMemo(() => {
    const result = resolveSimpleKey(
      activeEventName
        ? recordEntry(hallDefinitions, activeEventName)
        : undefined,
      currentDay,
    );
    return result.status === "resolved"
      ? result.key
      : result.status === "missing" && currentDay
        ? getMaplessKey(currentDay)
        : null;
  }, [currentDay, activeEventName, hallDefinitions]);

  // マップ定義 + mapless ホール定義を統合した情報
  const activeHallDefinitionsStoreRef = useRef<{
    signature: string;
    store: HallDefinitionsStore;
  } | null>(null);

  const activeHallDefinitionsStore = useMemo(() => {
    const activeMapTabName = hasMapTab ? mapTabName : null;
    const activeMapHalls: HallDefinition[] =
      activeEventName && activeMapTabName
        ? recordEntry(hallDefinitions, activeEventName)?.[activeMapTabName] ||
          []
        : [];
    const activeMaplessHalls: HallDefinition[] =
      activeEventName && maplessKey
        ? recordEntry(hallDefinitions, activeEventName)?.[maplessKey] || []
        : [];

    const signature = buildHallDefinitionsStoreRoutingSignature({
      activeEventName,
      activeMapTabName,
      maplessKey,
      activeMapHalls,
      activeMaplessHalls,
    });

    if (activeHallDefinitionsStoreRef.current?.signature === signature) {
      return activeHallDefinitionsStoreRef.current.store;
    }

    const store = buildActiveHallDefinitionsStore({
      activeEventName,
      activeMapTabName,
      maplessKey,
      activeMapHalls,
      activeMaplessHalls,
    });

    activeHallDefinitionsStoreRef.current = { signature, store };
    return store;
  }, [activeEventName, hasMapTab, mapTabName, maplessKey, hallDefinitions]);

  const activeHallRouteSettingsStoreRef = useRef<{
    signature: string;
    store: HallRouteSettingsStore;
  } | null>(null);

  const activeHallRouteSettingsStore = useMemo(() => {
    const activeMapTabName = hasMapTab ? mapTabName : null;
    const activeMapSettings: HallRouteSettings | undefined =
      activeEventName && activeMapTabName
        ? recordEntry(hallRouteSettings, activeEventName)?.[activeMapTabName]
        : undefined;
    const activeMaplessSettings: HallRouteSettings | undefined =
      activeEventName && maplessKey
        ? recordEntry(hallRouteSettings, activeEventName)?.[maplessKey]
        : undefined;

    const signature = buildHallRouteSettingsStoreRoutingSignature({
      activeEventName,
      activeMapTabName,
      maplessKey,
      activeMapSettings,
      activeMaplessSettings,
    });

    if (activeHallRouteSettingsStoreRef.current?.signature === signature) {
      return activeHallRouteSettingsStoreRef.current.store;
    }

    const store = buildActiveHallRouteSettingsStore({
      activeEventName,
      activeMapTabName,
      maplessKey,
      activeMapSettings,
      activeMaplessSettings,
    });

    activeHallRouteSettingsStoreRef.current = { signature, store };
    return store;
  }, [activeEventName, hasMapTab, mapTabName, maplessKey, hallRouteSettings]);

  const focusDisplayMergedHalls = useMemo(() => {
    if (!activeEventName) return [];

    const activeMapTabName = hasMapTab ? mapTabName : null;
    const activeMapHalls = activeMapTabName
      ? recordEntry(hallDefinitions, activeEventName)?.[activeMapTabName] || []
      : [];
    const activeMaplessHalls = maplessKey
      ? recordEntry(hallDefinitions, activeEventName)?.[maplessKey] || []
      : [];

    return [...activeMapHalls, ...activeMaplessHalls];
  }, [activeEventName, hasMapTab, mapTabName, maplessKey, hallDefinitions]);

  const { mergedSettings: focusMergedSettings } = useMemo(
    () =>
      buildMergedHallRouteSettings({
        eventName: activeEventName,
        dayName: currentDay,
        mapTabName: hasMapTab ? mapTabName : null,
        hallDefinitionsStore: activeHallDefinitionsStore,
        hallRouteSettingsStore: activeHallRouteSettingsStore,
        executeIds: stableExecuteModeItemIds,
        items: focusRouteRelevantItems,
        mapDataStore: focusMapDataStore,
      }),
    [
      activeEventName,
      currentDay,
      hasMapTab,
      mapTabName,
      activeHallDefinitionsStore,
      activeHallRouteSettingsStore,
      stableExecuteModeItemIds,
      focusRouteRelevantItems,
      focusMapDataStore,
    ],
  );

  // FocusMode に渡す mapData（イベント別の分岐を吸収）
  const focusMapData = useMemo(() => {
    return mapTabName && activeDayMapData
      ? { [mapTabName]: activeDayMapData }
      : {};
  }, [mapTabName, activeDayMapData]);

  useEffect(() => {
    onMapVisibilityChange?.(false);
  }, [onMapVisibilityChange]);

  if (!activeEventName) return null;

  return (
    <FocusMode
      items={items}
      executeModeItemIds={executeModeItemIds}
      onUpdateItem={onUpdateItem}
      onModeChange={onModeChange}
      layoutMode={layoutMode}
      onLayoutModeChange={onLayoutModeChange}
      mapData={focusMapData}
      hallDefinitions={focusDisplayMergedHalls}
      hallOrder={focusMergedSettings.hallOrder}
      onMapVisibilityChange={onMapVisibilityChange}
      onAddItem={onAddItem}
      onEditRequest={onEditRequest}
      onDeleteRequest={onDeleteRequest}
      retainedItemIds={retainedItemIds}
      appZoomLevel={appZoomLevel}
      resumeState={resumeState}
      onSessionStateChange={onSessionStateChange}
      mapRotationAngle={mapRotationAngle}
      mapInitialRotationAngle={mapInitialRotationAngle}
      onMapRotationAngleChange={onMapRotationAngleChange}
      numberCellOutlineStyle={numberCellOutlineStyle}
      disablePriceUndefinedCheck={disablePriceUndefinedCheck}
      disableLimitedPurchaseQuantityCheck={disableLimitedPurchaseQuantityCheck}
      skipLimitedPurchaseForSingleQuantity={
        skipLimitedPurchaseForSingleQuantity
      }
      purchaseStatusControlMode={purchaseStatusControlMode}
      postEventDistributionCheckEnabled={postEventDistributionCheckEnabled}
      deferredPhaseWalkOrder={deferredPhaseWalkOrder}
    />
  );
};

export default FocusModeContainer;

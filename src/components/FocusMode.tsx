import { useCarriedOverItemIds } from "../app/state/carriedOverItems";
import { flattenExecutionPlacementItems } from "../utils/executionPlacement";
import { recordEntry } from "../utils/ownRecord";
import { ItemGuardContext } from "../features/shopping-list/renderers/ViewportRowState";
import {
  entryPriceAccepted,
  entryRefused,
  useItemEntryRules,
} from "../app/state/itemEntryRules";
import type { ItemContentGuard } from "../app/ports/PersistenceCommandPort";
import {
  rememberItemUpdateGuard,
  sameItemGuardTarget,
} from "../utils/itemContentGuard";
import {
  buildExecutionVisitProjectionKey as limitedVisitKey,
  normalizeExecutionVisitDay as limitedDay,
} from "../utils/visitProjection";
import { buildLimitedPurchaseDialogUpdate } from "../utils/limitedPurchaseIntent";
import {
  resolveSpaceAdditionPriority,
  type SpaceAdditionPriority,
} from "../utils/spaceAdditionPriority";
import { navigatorEntryIndex } from "../features/space-navigation/domain/navigatorEntryIndex";
import { useContext } from "react";
import {
  AcceptedItemContext,
  ItemCommandContext,
} from "../features/shopping-list/renderers/ViewportRowState";
import { createRouteEntriesProjector } from "../features/space-navigation/domain/navigatorEntriesProjector";
import { indexedItem, indexedItems } from "../utils/itemIndex";
import { createOrderedItemsProjector } from "../utils/incrementalItems";
import { createFocusVisitDisplayItemsProjector } from "./focus/focusVisitDisplayItems";
import {
  createExecutionVisitIndex,
  createPhaseVisitProjector,
  createRoutingItemsProjector,
} from "../utils/executionVisitIndex";
import {
  applyVisitKeyOrder,
  planDeferredPhaseVisitOrder,
} from "../utils/deferredPhaseWalkOrder";
import { useStableCallback } from "../hooks/useStableCallback";
import { measureShoppingOperation } from "../utils/shoppingPerformance";
import { resolveDayMap } from "../features/consistency/domain/context";

import React, {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import {
  ShoppingItem,
  PurchaseStatus,
  PurchaseStatusControlMode,
} from "../types/item";
import {
  DayMapData,
  HallDefinition,
  NumberCellOutlineStyle,
} from "../types/map";
import {
  DeferredFocusPhase,
  FocusModeSessionState,
  FocusModeAddItemOptions,
  FocusModeAddItemReturn,
  FocusPhase,
  FocusMapCenteringMode,
  FocusMapViewportRestoreRequest,
  FocusMapViewportSnapshot,
} from "../types/focus";
import FocusModeMapCanvas from "./FocusModeMapCanvas";
import type {
  CanvasCamera,
  CanvasZoomPublication,
} from "../features/map/canvas/useCanvasViewport";
import {
  AddItemDialogView,
  CellItemPopup,
  PhaseChangeDialogView,
  TemporaryPhaseChoiceDialog,
  TemporaryRemainingSpacesDialog,
  type CellTemporaryTarget,
  type TemporaryPhaseChoice,
  type TemporaryRemainingSection,
} from "./focus/FocusModeDialogs";
import {
  FocusModeHeader,
  FocusModeItemList,
  FocusModeMapControls,
} from "./focus/FocusModePanels";
import { FocusModeFooterPortal } from "./focus/FocusModeFooterPortal";
import LimitedPurchaseDialog from "./LimitedPurchaseDialog";
import type {
  BulkLimitedMessageState,
  LimitedBulkDialogContext,
  LimitedBulkNotificationOwner,
  LimitedPurchaseDialogResult,
} from "../types/limitedPurchase";
import { LimitedPurchaseMissingListView } from "./focus/LimitedPurchaseMissingListView";
import {
  AutoAdvancingStateView,
  CompletionStateView,
  EmptyVisitStateView,
  ResumeChoiceDialogView,
  TemporaryTourEndStateView,
} from "./focus/FocusModeStateViews";
import {
  resolveResumeChoice,
  resolveSavedVisitIndex,
} from "./focus/resumeChoice";
import { planPhaseEnd } from "./focus/phaseEndPlan";
import { useAutoSkipEmptyVisit } from "./focus/hooks/useAutoSkipEmptyVisit";
import { useFocusSessionState } from "./focus/hooks/useFocusSessionState";
import { useResumeFlow } from "./focus/hooks/useResumeFlow";
import {
  buildItemRoutingSignature,
  getHallIdForItem,
} from "../utils/hallGrouping";
import {
  getMapPathfindingRenderingSignature,
  getMapVisitLookupRenderingSignature,
  getMapRenderingSnapshot,
} from "../features/map/canvas/mapRenderingSnapshot";
import { buildHallDefinitionsRoutingSignature } from "../utils/hallRoutingSignature";
import { useRouteCalculation } from "../features/map/routing/useRouteCalculation";
import { buildRouteDiagnostics } from "../utils/routeDiagnostics";
import { acquireBodyScrollLock } from "../utils/bodyScrollLock";
import {
  clearLimitedPurchase,
  getActualPurchasedQuantity,
  getChargeableQuantity,
  getLimitedBulkInputTargetDecision,
  getLimitedBulkInputTargets,
  getPlannedBudgetQuantity,
  getPlannedQuantity,
  getSafePriceForCalculation,
  hasMissingLimitedPurchaseQuantity,
  isPriceRequiredStatus,
  isUndefinedPrice,
} from "../utils/purchaseQuantity";
import {
  computeLimitedBulkCancelDecision,
  computeLimitedBulkSubmitDecision,
} from "../utils/limitedBulkFlow";
import PostEventDistributionCheckDialog, {
  type PostEventDistributionCheckMode,
} from "./PostEventDistributionCheckDialog";
import { postEventHandOverFor } from "./postEventHandOver";
import {
  type PostEventDistributionAnswer,
  upsertPostEventDistributionRemark,
} from "../utils/postEventDistributionCheck";
import {
  POST_EVENT_CHECK_CLOSED_NOTICE,
  postEventCheckSkippedNotice,
  usePostEventCheckStaleTargets,
} from "../hooks/usePostEventCheckStaleTargets";
import {
  useFocusSpaceNavigator,
  type FocusSpaceAggregateNavigationPayload,
} from "../features/space-navigation/hooks/useFocusSpaceNavigator";
import type {
  NavigationGuardResult,
  NavigatorEntry,
} from "../features/space-navigation/types";
import {
  buildSpaceKey,
  normalizeBaseSpaceNumber,
  normalizeSpaceBlock,
} from "../features/space-navigation/domain/visitIdentity";
import {
  buildExecutionVisitProjectionKey,
  buildPhaseVisitProjectionKey,
  EXECUTION_VISIT_MERGE_NOTICE,
  normalizeExecutionVisitDay,
} from "../utils/visitProjection";
import {
  aggregateNavigatorSpace,
  groupCellItemsBySpace,
} from "../features/space-navigation/domain/opportunisticNavigation";
import { useOptionalSpaceNavigator } from "../features/space-navigation/SpaceNavigatorContext";
import { useOptionalTourSummary } from "../features/tour-summary/TourSummaryContext";
import { SPACE_NAVIGATOR_RAIL_WIDTH_PX } from "../features/space-navigation/components/SpaceNavigatorRail";
// フェーズの定義
interface FocusModeProps {
  items: ShoppingItem[];
  executeModeItemIds: string[];
  onUpdateItem: (
    item: ShoppingItem,
    baseline?: ShoppingItem,
    options?: { saveImmediately?: boolean },
  ) => void;
  onModeChange: (mode: "edit" | "execute", lastItemId?: string) => void;
  layoutMode: "pc" | "smartphone";
  onLayoutModeChange: (mode: "pc" | "smartphone") => void;
  // マップ関連の追加props
  mapData?: { [dayMapName: string]: DayMapData };
  hallDefinitions?: HallDefinition[];
  hallOrder?: string[];
  onMapVisibilityChange?: (isMapVisible: boolean) => void;
  // 新規アイテム追加（purchaseStatusを含めることが可能）
  onAddItem?: (
    item: Omit<ShoppingItem, "id"> & { purchaseStatus?: PurchaseStatus },
    options?: FocusModeAddItemOptions,
  ) => FocusModeAddItemReturn;
  // アイテム編集・削除
  onEditRequest?: (item: ShoppingItem) => void;
  onDeleteRequest?: (item: ShoppingItem) => void;
  retainedItemIds?: readonly string[];
  // アプリ全体の表示倍率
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
  /**
   * 後回し・遅参のフェーズへ入るときに、訪問先を、ホールと優先度をまたいで、
   * 歩く距離が短くなる順に並べる（設定）。false のときは、今までの順のまま。
   */
  deferredPhaseWalkOrder?: boolean;
}
type PostEventDistributionCheckContext = {
  mode: PostEventDistributionCheckMode;
  targets: ShoppingItem[];
};
// スワイプ判定の閾値
const SWIPE_THRESHOLD = 50;
const FOOTER_HEIGHT_SP = 56;
const FOOTER_HEIGHT_PC = 64;
const FOOTER_OVERLAP_GUARD_PX = 1;
const getVisitKey = (item: ShoppingItem): string =>
  buildExecutionVisitProjectionKey(item);
const getMapVisitKey = (item: ShoppingItem): string =>
  `${normalizeExecutionVisitDay(item.eventDate)}-${buildSpaceKey(item.block, item.number)}`;
const resolveFocusDayMapKey = (
  maps: { [dayMapName: string]: DayMapData } | undefined,
  eventDate: string,
): string | null => {
  const result = resolveDayMap(maps, eventDate);
  return result.status === "resolved" ? result.key : null;
};
const resolveFocusDayMapData = (
  maps: { [dayMapName: string]: DayMapData } | undefined,
  eventDate: string,
): DayMapData | null => {
  const mapKey = resolveFocusDayMapKey(maps, eventDate);
  return mapKey ? maps?.[mapKey] || null : null;
};
const getSpaceDisplayLabel = (item: ShoppingItem): string => {
  return `${normalizeSpaceBlock(item.block)}-${normalizeBaseSpaceNumber(item.number).toUpperCase()}`;
};

const visitKeyOf = (visit: { key: string }): string => visit.key;

const preserveEqualItemIds = (previous: Set<string>, next: Set<string>) => {
  if (previous === next) return previous;
  if (previous.size !== next.size) return next;
  for (const id of next) if (!previous.has(id)) return next;
  return previous;
};

const FocusMode: React.FC<FocusModeProps> = ({
  items,
  executeModeItemIds,
  onUpdateItem,
  onModeChange,
  layoutMode,
  onLayoutModeChange,
  mapData,
  hallDefinitions,
  hallOrder = [],
  onMapVisibilityChange,
  onAddItem,
  onEditRequest,
  onDeleteRequest,
  retainedItemIds,
  appZoomLevel = 100,
  resumeState = null,
  onSessionStateChange,
  mapRotationAngle = 0,
  mapInitialRotationAngle = 0,
  onMapRotationAngleChange,
  numberCellOutlineStyle = "rounded",
  disablePriceUndefinedCheck = false,
  disableLimitedPurchaseQuantityCheck = false,
  skipLimitedPurchaseForSingleQuantity,
  purchaseStatusControlMode = "cycle",
  postEventDistributionCheckEnabled = true,
  deferredPhaseWalkOrder = false,
}) => {
  const spaceNavigator = useOptionalSpaceNavigator();
  const noopRotationHandler = useCallback(() => {}, []);
  const stableMapRotationHandler =
    onMapRotationAngleChange || noopRotationHandler;
  const {
    currentPhase,
    setCurrentPhase,
    currentPhaseIndex: sessionPhaseIndex,
    setCurrentPhaseIndex,
    lastInteractedItemId,
    setLastInteractedItemId,
    isNextButtonBlinking,
    setIsNextButtonBlinking,
    blinkingPriceItemIds,
    setBlinkingPriceItemIds: setBlinkingPriceItemIdsState,
    notification,
    setNotification,
    isCompleted,
    setIsCompleted,
    postponedPhaseItemIds,
    setPostponedPhaseItemIds,
    latePhaseItemIds,
    setLatePhaseItemIds,
    phaseChangeDialog,
    setPhaseChangeDialog,
    lastPurchaseChangeAt,
    setLastPurchaseChangeAt,
    savedPhaseIndices,
    setSavedPhaseIndices,
    phaseVisitOrder,
    setPhaseVisitOrder,
  } = useFocusSessionState(resumeState);
  const [notificationRevision, setNotificationRevision] = useState(0);
  const clearAutoAdvanceTimer = useCallback(() => {}, []);
  const [blinkingLimitedMissingItemIds, setBlinkingLimitedMissingItemIdsState] =
    useState<Set<string>>(new Set());
  const setBlinkingPriceItemIds = useCallback(
    (next: Set<string>) =>
      setBlinkingPriceItemIdsState((previous) =>
        preserveEqualItemIds(previous, next),
      ),
    [setBlinkingPriceItemIdsState],
  );
  const setBlinkingLimitedMissingItemIds = useCallback((next: Set<string>) => {
    setBlinkingLimitedMissingItemIdsState((previous) =>
      preserveEqualItemIds(previous, next),
    );
  }, []);
  const [
    deferredLimitedItemIdsByVisitKey,
    setDeferredLimitedItemIdsByVisitKey,
  ] = useState<Map<string, Set<string>>>(() => new Map());
  const [limitedBulkDialogContext, setLimitedBulkDialogContext] =
    useState<LimitedBulkDialogContext | null>(null);
  const [bulkLimitedMessage, setBulkLimitedMessage] =
    useState<BulkLimitedMessageState | null>(null);
  const [
    postEventDistributionCheckContext,
    setPostEventDistributionCheckContext,
  ] = useState<PostEventDistributionCheckContext | null>(null);
  const activeLimitedBulkFlowTokenRef = useRef<symbol | null>(null);
  const limitedBulkPostEventTargetsRef = useRef<{
    flowToken: symbol;
    targets: ShoppingItem[];
  } | null>(null);
  const limitedBulkNotificationOwnerRef =
    useRef<LimitedBulkNotificationOwner | null>(null);
  const [completionSubView, setCompletionSubView] = useState<
    "summary" | "limitedMissingList"
  >("summary");
  // ナビゲーションボタンの位置オフセット
  const [navButtonOffset, setNavButtonOffset] = useState({ left: 0, right: 0 });
  // アイテムリストのref
  const itemListRef = useRef<HTMLDivElement>(null);
  // スワイプ関連のref
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const isSwipingRef = useRef(false);
  // スワイプコンテナのref
  const swipeContainerRef = useRef<HTMLDivElement>(null);
  const [isMapVisible, setIsMapVisible] = useState(false);
  const [mapZoomState, setMapZoomState] = useState<{
    zoom: number;
    publication: CanvasZoomPublication;
  }>({ zoom: 100, publication: { camera: null } });
  const { zoom: mapZoomLevel, publication: mapZoomPublication } = mapZoomState;
  const mapViewportSnapshotRef = useRef<FocusMapViewportSnapshot | null>(null);
  const mapViewportRestoreRevisionRef = useRef(0);
  const [mapViewportRestoreRequest, setMapViewportRestoreRequest] =
    useState<FocusMapViewportRestoreRequest | null>(null);
  const handleMapViewportSnapshotChange = useCallback(
    (snapshot: FocusMapViewportSnapshot) => {
      mapViewportSnapshotRef.current = snapshot;
    },
    [],
  );
  const getMapViewportSnapshot = useCallback(
    () => mapViewportSnapshotRef.current ?? undefined,
    [],
  );
  const restoreMapViewportSnapshot = useCallback(
    (snapshot: FocusMapViewportSnapshot) => {
      setMapZoomState({
        zoom: snapshot.zoomLevel,
        publication: { camera: null },
      });
      stableMapRotationHandler(snapshot.rotationAngle);
      mapViewportRestoreRevisionRef.current += 1;
      setMapViewportRestoreRequest({
        snapshot,
        revision: mapViewportRestoreRevisionRef.current,
      });
    },
    [stableMapRotationHandler],
  );
  const handleMapViewportRestoreApplied = useCallback((revision: number) => {
    setMapViewportRestoreRequest((current) =>
      current?.revision === revision ? null : current,
    );
  }, []);
  const selectedHallId: string | "follow" = "follow";
  const [mapCenteringMode, setMapCenteringMode] =
    useState<FocusMapCenteringMode>("prevToCurrent");
  const [splitRatio, setSplitRatio] = useState(50);
  const splitDragRef = useRef<{ startY: number; startRatio: number } | null>(
    null,
  );
  const [measuredFooterHeight, setMeasuredFooterHeight] =
    useState<number>(FOOTER_HEIGHT_SP);
  const [cellPopupState, setCellPopupState] = useState<{
    isOpen: boolean;
    blockName: string;
    number: number;
    items: ShoppingItem[];
  }>({ isOpen: false, blockName: "", number: 0, items: [] });
  const [addItemDialog, setAddItemDialog] = useState<{
    isOpen: boolean;
    eventDate: string;
    block: string;
    number: string;
    /**
     * 開いたときの足す先と、そのスペースの優先度（品目がそろっていないときは空）。入力の画面で
     * 参加日・ブロック・ナンバーを変えたときは、別のスペースなので、引き継がない。
     */
    inherited?: {
      eventDate: string;
      block: string;
      number: string;
      priorityLevel: SpaceAdditionPriority | "";
    };
  }>({ isOpen: false, eventDate: "", block: "", number: "" });
  const [newItemForm, setNewItemForm] = useState({
    circle: "",
    title: "",
    price: "",
    quantity: "1",
    remarks: "",
    url: "",
    purchaseStatus: "Purchased" as "Purchased" | "Postpone" | "Late",
    // 「実行リストへ入れる」。開くたびに、チェックを外した状態から始める。
    addToExecuteList: false,
  });
  const headerContainerClass = useMemo(
    () =>
      layoutMode === "smartphone"
        ? "px-2 py-1 mb-1 mx-2"
        : "px-4 py-1 mb-1 mx-16",
    [layoutMode],
  );
  const itemListContainerClass = useMemo(
    () =>
      `${layoutMode === "smartphone" ? "space-y-2" : "space-y-4"} pb-24 ${
        layoutMode === "smartphone" ? "mx-2" : "mx-16"
      }`,
    [layoutMode],
  );
  useEffect(() => {
    const fallbackHeight =
      layoutMode === "smartphone" ? FOOTER_HEIGHT_SP : FOOTER_HEIGHT_PC;
    setMeasuredFooterHeight(fallbackHeight);
  }, [layoutMode]);
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined")
      return;
    if (isCompleted) return;
    const footer = document.getElementById("focus-mode-footer");
    if (!footer) return;
    const updateHeight = () => {
      const nextHeight = footer.getBoundingClientRect().height;
      if (!Number.isFinite(nextHeight) || nextHeight <= 0) return;
      setMeasuredFooterHeight((prev) =>
        Math.abs(prev - nextHeight) > 0.5 ? nextHeight : prev,
      );
    };
    updateHeight();
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => updateHeight());
      resizeObserver.observe(footer);
    }
    window.addEventListener("resize", updateHeight);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateHeight);
    };
  }, [layoutMode, isCompleted]);
  const itemsById = indexedItems(items);

  const routingItemsProjector = useMemo(createRoutingItemsProjector, []);
  const routingItems = routingItemsProjector(items);
  const executeItemsRoutingSignature = useMemo(() => {
    return buildItemRoutingSignature(routingItems, executeModeItemIds);
  }, [routingItems, executeModeItemIds]);
  const captureItemGuard = useContext(ItemGuardContext);
  const limitedTargetsRef = useRef(
    new Map<string, { item: ShoppingItem; guard?: ItemContentGuard }>(),
  );
  const isCurrentLimitedTarget = useStableCallback((item: ShoppingItem) => {
    const target = limitedTargetsRef.current.get(item.id);
    if (
      !target ||
      limitedDay(target.item.eventDate) !== limitedDay(item.eventDate) ||
      limitedVisitKey(target.item) !== limitedVisitKey(item)
    )
      return false;
    if (
      target.guard &&
      captureItemGuard &&
      !sameItemGuardTarget(
        target.guard,
        captureItemGuard(item, target.guard.kind),
      )
    )
      return false;
    if (!executeModeItemIdSet.has(item.id)) return false;
    return true;
  });
  const readAcceptedItem = useContext(AcceptedItemContext);
  const commitItemCommands = useContext(ItemCommandContext);
  const getLatestItemById = useStableCallback(
    (itemId: string): ShoppingItem | undefined =>
      readAcceptedItem ? readAcceptedItem(itemId) : indexedItem(items, itemId),
  );

  const hallDefinitionsRoutingSignature = useMemo(() => {
    return buildHallDefinitionsRoutingSignature(hallDefinitions);
  }, [hallDefinitions]);

  const hallOrderRoutingSignature = useMemo(() => {
    return JSON.stringify(hallOrder);
  }, [hallOrder]);

  const routeDayMapData = useMemo(() => {
    const firstItem = executeModeItemIds
      .map((id) => itemsById.get(id))
      .find((item): item is ShoppingItem => item !== undefined);

    if (!firstItem || !mapData) return null;
    return resolveFocusDayMapData(mapData, firstItem.eventDate);
  }, [executeModeItemIds, itemsById, mapData]);

  const routeVisitLookupMapSignature = useMemo(() => {
    return getMapVisitLookupRenderingSignature(routeDayMapData);
  }, [routeDayMapData]);

  const routePositionSignature = useMemo(() => {
    return JSON.stringify([
      executeItemsRoutingSignature,
      hallDefinitionsRoutingSignature,
      hallOrderRoutingSignature,
      routeVisitLookupMapSignature,
    ]);
  }, [
    executeItemsRoutingSignature,
    hallDefinitionsRoutingSignature,
    hallOrderRoutingSignature,
    routeVisitLookupMapSignature,
  ]);

  const executeOrderingSignature = useMemo(
    () => JSON.stringify([routePositionSignature, executeModeItemIds]),
    [routePositionSignature, executeModeItemIds],
  );
  const executeOrderingRef = useRef<{
    signature: string;
    ids: string[];
  } | null>(null);

  const projectExecuteItems = useMemo(createOrderedItemsProjector, []);
  const executeItems = useMemo(() => {
    if (executeOrderingRef.current?.signature !== executeOrderingSignature) {
      const rawItems = executeModeItemIds
        .map((id) => itemsById.get(id))
        .filter((item): item is ShoppingItem => item !== undefined);
      const firstItem = rawItems[0];
      const sorted = firstItem
        ? flattenExecutionPlacementItems(
            rawItems,
            {
              mapData: resolveFocusDayMapData(mapData, firstItem.eventDate),
              hallDefinitions: hallDefinitions || [],
              allItems: items,
            },
            hallOrder,
          )
        : rawItems;
      executeOrderingRef.current = {
        signature: executeOrderingSignature,
        ids: sorted.map((item) => item.id),
      };
    }
    return projectExecuteItems(items, executeOrderingRef.current.ids);
  }, [
    itemsById,
    executeModeItemIds,
    hallDefinitions,
    hallOrder,
    mapData,
    executeOrderingSignature,
    items,
    projectExecuteItems,
  ]);

  const executeItemsById = indexedItems(executeItems);
  const executeModeItemIdSet = useMemo(() => {
    return new Set(executeModeItemIds);
  }, [executeModeItemIds]);

  const routePositionItemsRef = useRef<{
    signature: string;
    items: ShoppingItem[];
  } | null>(null);

  const routePositionItems = useMemo(() => {
    if (routePositionItemsRef.current?.signature === routePositionSignature) {
      return routePositionItemsRef.current.items;
    }

    const sortedItems = executeItems;

    routePositionItemsRef.current = {
      signature: routePositionSignature,
      items: sortedItems,
    };
    return sortedItems;
  }, [routePositionSignature, executeItems]);
  // 全訪問先リストを実行列順序で生成
  const projectVisitIndex = useMemo(createExecutionVisitIndex, []);
  // 引継ぎ中の限数のアイテムは、購入済みに数えず、残りの分を「残りの合計」に足す
  // （共有していないイベントでは、空の集合）。
  const carriedOver = useCarriedOverItemIds();
  const visitIndex = projectVisitIndex(executeItems, carriedOver);
  const allVisits = visitIndex.visits;
  const currentPostponedItemIds = visitIndex.postponedItemIds;
  const currentLateItemIds = visitIndex.lateItemIds;
  const projectPostponedVisits = useMemo(
    () => createPhaseVisitProjector(false),
    [],
  );
  const projectLateVisits = useMemo(() => createPhaseVisitProjector(false), []);
  // 後回し・遅参のフェーズへ入った時点で決めた順（設定が OFF のとき、決めていない
  // ときは、今の順のまま：下の並べ替えは、受け取った配列をそのまま返す）。
  const postponedVisitOrder = deferredPhaseWalkOrder
    ? phaseVisitOrder.postponed
    : undefined;
  const lateVisitOrder = deferredPhaseWalkOrder
    ? phaseVisitOrder.late
    : undefined;
  const placedPostponedVisits = projectPostponedVisits(
    allVisits,
    currentPhase === "normal" ? currentPostponedItemIds : postponedPhaseItemIds,
  );
  const placedLateVisits = projectLateVisits(
    allVisits,
    currentPhase === "late" ? latePhaseItemIds : currentLateItemIds,
  );
  const postponedVisits = useMemo(
    () =>
      applyVisitKeyOrder(
        placedPostponedVisits,
        postponedVisitOrder,
        visitKeyOf,
      ),
    [placedPostponedVisits, postponedVisitOrder],
  );
  const lateVisits = useMemo(
    () => applyVisitKeyOrder(placedLateVisits, lateVisitOrder, visitKeyOf),
    [placedLateVisits, lateVisitOrder],
  );
  const visitsByPhase = useMemo(
    () => ({ normal: allVisits, postponed: postponedVisits, late: lateVisits }),
    [allVisits, postponedVisits, lateVisits],
  );
  const formalPhaseVisits = useMemo(
    () => visitsByPhase[currentPhase],
    [visitsByPhase, currentPhase],
  );
  // 位置を訪問先で特定するためのキーの並び。内容が同じ間は同じ配列を返す。
  const formalPhaseVisitKeysRef = useRef<string[]>([]);
  const formalPhaseVisitKeys = useMemo(() => {
    const previous = formalPhaseVisitKeysRef.current;
    if (
      previous.length === formalPhaseVisits.length &&
      formalPhaseVisits.every((visit, index) => visit.key === previous[index])
    ) {
      return previous;
    }
    const next = formalPhaseVisits.map((visit) => visit.key);
    formalPhaseVisitKeysRef.current = next;
    return next;
  }, [formalPhaseVisits]);
  const currentPhaseIndex =
    formalPhaseVisits.length > 0
      ? Math.min(sessionPhaseIndex, formalPhaseVisits.length - 1)
      : sessionPhaseIndex;
  const formalCurrentVisit = useMemo(() => {
    if (formalPhaseVisits.length === 0) return null;
    return formalPhaseVisits[currentPhaseIndex] || null;
  }, [formalPhaseVisits, currentPhaseIndex]);
  const formalCurrentVisitDisplayItems = useMemo(() => {
    if (!formalCurrentVisit) return [];
    if (currentPhase === "normal") return formalCurrentVisit.items;
    const phaseIds =
      currentPhase === "postponed" ? postponedPhaseItemIds : latePhaseItemIds;
    return formalCurrentVisit.items.filter((item) => phaseIds.has(item.id));
  }, [
    currentPhase,
    formalCurrentVisit,
    latePhaseItemIds,
    postponedPhaseItemIds,
  ]);

  // 後回し・遅参のフェーズへ入る時点で、そのフェーズの訪問先の順を決める（1回だけ）。
  // 歩き始めは、今いる訪問先（無ければ、最後に購入状態を変えた訪問先）。
  // 地図が無い・地図に場所のある訪問先が無いときは、順を持たず、今の順のままにする。
  const planPhaseVisitOrder = useStableCallback(
    (phase: DeferredFocusPhase, phaseItemIds: ReadonlySet<string>) => {
      if (!deferredPhaseWalkOrder) return;
      const startVisit =
        formalCurrentVisit ??
        (lastPurchaseChangeAt
          ? visitIndex.visitsByKey.get(lastPurchaseChangeAt.visitKey)
          : undefined);
      const order = planDeferredPhaseVisitOrder({
        mapData: routeDayMapData,
        stops: allVisits
          .filter((visit) =>
            visit.items.some((item) => phaseItemIds.has(item.id)),
          )
          .map((visit) => ({ key: visit.key, item: visit.items[0] })),
        startItem: startVisit?.items[0] ?? null,
      });
      setPhaseVisitOrder((previous) => {
        if (order) return { ...previous, [phase]: order };
        if (!(phase in previous)) return previous;
        const next = { ...previous };
        delete next[phase];
        return next;
      });
    },
  );

  const effectivePostponedItemIds =
    currentPhase === "normal" ? currentPostponedItemIds : postponedPhaseItemIds;
  const effectiveLateItemIds =
    currentPhase === "late" ? latePhaseItemIds : currentLateItemIds;
  const projectPostponedSources = useMemo(
    () => createPhaseVisitProjector(),
    [],
  );
  const projectLateSources = useMemo(() => createPhaseVisitProjector(), []);
  const placedPostponedSources = projectPostponedSources(
    allVisits,
    effectivePostponedItemIds,
  );
  const placedLateSources = projectLateSources(allVisits, effectiveLateItemIds);
  // スペースナビの並びも、フェーズの訪問先と同じ順にする（添字が同じ訪問先を指すように）。
  const postponedSources = useMemo(
    () =>
      applyVisitKeyOrder(
        placedPostponedSources,
        postponedVisitOrder,
        visitKeyOf,
      ),
    [placedPostponedSources, postponedVisitOrder],
  );
  const lateSources = useMemo(
    () => applyVisitKeyOrder(placedLateSources, lateVisitOrder, visitKeyOf),
    [placedLateSources, lateVisitOrder],
  );
  const navigatorSourcesByPhase = useMemo(
    () => ({
      normal: allVisits,
      postponed: postponedSources,
      late: lateSources,
    }),
    [allVisits, postponedSources, lateSources],
  );

  const {
    resumeChoiceDialog,
    setResumeChoiceDialog,
    isResumeTransitioning,
    isResumeInitResolved,
  } = useResumeFlow({
    resumeState,
    currentPhase,
    visitsByPhase,
    currentPostponedItemIds,
    currentLateItemIds,
    clearAutoAdvanceTimer,
    setPostponedPhaseItemIds,
    setLatePhaseItemIds,
    setCurrentPhaseIndex,
  });
  const tourSummaryOpen = useOptionalTourSummary()?.isOpen ?? false;
  const formalTransitionReady =
    isResumeInitResolved &&
    !isResumeTransitioning &&
    !resumeChoiceDialog?.isOpen;
  useEffect(() => {
    if (
      formalTransitionReady &&
      !isCompleted &&
      formalPhaseVisits.length > 0 &&
      sessionPhaseIndex !== currentPhaseIndex
    ) {
      setCurrentPhaseIndex(currentPhaseIndex);
    }
  }, [
    formalTransitionReady,
    isCompleted,
    formalPhaseVisits.length,
    sessionPhaseIndex,
    currentPhaseIndex,
    setCurrentPhaseIndex,
  ]);
  const closeNavigatorEditableSurfaces = useCallback(() => {
    clearAutoAdvanceTimer();
    activeLimitedBulkFlowTokenRef.current = null;
    limitedBulkPostEventTargetsRef.current = null;
    setBulkLimitedMessage(null);
    setPhaseChangeDialog({
      isOpen: false,
      targetPhase: null,
      hasSavedIndex: false,
      savedIndex: 0,
    });
    setCellPopupState((previous) =>
      previous.isOpen ? { ...previous, isOpen: false } : previous,
    );
    setAddItemDialog((previous) =>
      previous.isOpen ? { ...previous, isOpen: false } : previous,
    );
    setLimitedBulkDialogContext(null);
    setPostEventDistributionCheckContext(null);
  }, [clearAutoAdvanceTimer, setPhaseChangeDialog]);

  const commitNavigatorOfficialPosition = useCallback(
    (entry: NavigatorEntry) => {
      const targetPhase = entry.phase ?? "normal";
      setSavedPhaseIndices((previous) => ({
        ...previous,
        [currentPhase]: currentPhaseIndex,
      }));
      if (
        currentPhase === "normal" &&
        (targetPhase === "postponed" || targetPhase === "late")
      ) {
        setPostponedPhaseItemIds(new Set(currentPostponedItemIds));
        setLatePhaseItemIds(new Set(currentLateItemIds));
      } else if (currentPhase === "postponed" && targetPhase === "late") {
        const mergedLateIds = new Set(latePhaseItemIds);
        currentLateItemIds.forEach((itemId) => mergedLateIds.add(itemId));
        setLatePhaseItemIds(mergedLateIds);
      }
      setCurrentPhase(targetPhase);
      setCurrentPhaseIndex(entry.phaseIndex);
      setIsCompleted(false);
      setIsNextButtonBlinking(false);
      clearAutoAdvanceTimer();
    },
    [
      clearAutoAdvanceTimer,
      currentLateItemIds,
      currentPhase,
      currentPhaseIndex,
      currentPostponedItemIds,
      latePhaseItemIds,
      setCurrentPhase,
      setCurrentPhaseIndex,
      setIsCompleted,
      setIsNextButtonBlinking,
      setLatePhaseItemIds,
      setPostponedPhaseItemIds,
      setSavedPhaseIndices,
    ],
  );
  const handleNavigatorGuardResult = useCallback(
    (result: NavigationGuardResult) => {
      setBlinkingPriceItemIds(new Set(result.priceWarningItemIds));
      setBlinkingLimitedMissingItemIds(
        result.blockingReasons.includes("limited")
          ? new Set(result.limitedWarningItemIds)
          : new Set(),
      );
    },
    [setBlinkingPriceItemIds, setBlinkingLimitedMissingItemIds],
  );
  const getNavigatorDeferredLimitedItemIds = useCallback(
    (entry: NavigatorEntry) => {
      const deferredIds = new Set<string>();
      entry.items.forEach((item) => {
        const itemDeferredIds = deferredLimitedItemIdsByVisitKey.get(
          getVisitKey(item as ShoppingItem),
        );
        itemDeferredIds?.forEach((itemId) => deferredIds.add(itemId));
      });
      return deferredIds.size > 0 ? deferredIds : undefined;
    },
    [deferredLimitedItemIdsByVisitKey],
  );
  const focusNavigatorRegistrationId = useMemo(
    () => `focus:${executeItems[0]?.eventDate ?? "empty"}`,
    [executeItems],
  );
  const {
    entries: navigatorEntries,
    baseEntries: baseNavigatorEntries,
    currentIndex: displayNavigatorIndex,
    formalRouteIndex,
    displayEntry,
    displayPhase,
    displayPhaseIndex,
    displayItemIds,
    isTemporaryActive,
    isInspecting,
    interactionActive: isNavigatorInteractionActive,
    pickerOpen: isNavigatorPickerOpen,
    recenterRevision,
    moveTemporaryBy,
    isSpaceAggregate,
    movementBasisPhase,
    temporarySubview,
    movementPhaseSelectionOpen,
    movementDirection,
    initialPhaseCandidates,
    aggregatePhasePresence,
    selectMovementPhase,
    cancelMovementPhaseSelection,
    remainingSpaceLists,
    selectRemainingSpace,
    showTemporaryEnd,
    showRemainingSpaces,
    closeRemainingSpaces,
    promotionPhaseChoiceOpen,
    promotionPhasePresence,
    cancelPromotionPhaseSelection,
    confirmPromotionPhase,
  } = useFocusSpaceNavigator({
    registrationId: focusNavigatorRegistrationId,
    enabled:
      allVisits.length > 0 &&
      !isCompleted &&
      isResumeInitResolved &&
      !resumeChoiceDialog?.isOpen,
    layoutMode,
    sourcesByPhase: navigatorSourcesByPhase,
    officialPhase: currentPhase,
    officialPhaseIndex: currentPhaseIndex,
    latestItemsById: executeItemsById,
    disablePriceUndefinedCheck,
    disableLimitedPurchaseQuantityCheck,
    getDeferredLimitedItemIds: getNavigatorDeferredLimitedItemIds,
    onCommitOfficial: commitNavigatorOfficialPosition,
    onGuardResult: handleNavigatorGuardResult,
    onInteractionStart: closeNavigatorEditableSurfaces,
    getMapViewportSnapshot,
    restoreMapViewportSnapshot,
  });
  const projectRouteEntries = useMemo(createRouteEntriesProjector, []);
  const routeNavigatorEntries = projectRouteEntries(baseNavigatorEntries);
  const routePositionItemsById = useMemo(
    () => new Map(routePositionItems.map((item) => [item.id, item])),
    [routePositionItems],
  );
  const activeNavigatorRailSide =
    spaceNavigator?.settings.railVisible &&
    spaceNavigator.registration?.id === focusNavigatorRegistrationId
      ? spaceNavigator.settings.side
      : null;
  const safeAppScale = Math.max(0.01, appZoomLevel / 100);
  const railClearance = activeNavigatorRailSide
    ? SPACE_NAVIGATOR_RAIL_WIDTH_PX / safeAppScale
    : 0;
  // FocusMode lives inside the app-level scale transform, while the rail is a
  // body portal. Convert its physical hit width back to FocusMode units.
  const navPrevLeftPx =
    16 +
    navButtonOffset.left +
    (activeNavigatorRailSide === "left" ? railClearance : 0);
  const navNextRightPx =
    16 +
    navButtonOffset.right +
    (activeNavigatorRailSide === "right" ? railClearance : 0);
  const splitMapNextRightPx =
    16 + (activeNavigatorRailSide === "right" ? railClearance : 0);
  const completionPrevLeftPx =
    16 + (activeNavigatorRailSide === "left" ? railClearance : 0);
  const focusViewportHeight = `calc((100dvh - ${measuredFooterHeight + FOOTER_OVERLAP_GUARD_PX}px - var(--app-header-height) - var(--app-main-content-padding)) / ${safeAppScale})`;
  useEffect(() => {
    closeNavigatorEditableSurfaces();
  }, [closeNavigatorEditableSurfaces, focusNavigatorRegistrationId]);

  useEffect(() => {
    if (!isInspecting) return;
    closeNavigatorEditableSurfaces();
  }, [closeNavigatorEditableSurfaces, isInspecting]);

  const resolveNavigatorEntryVisit = useCallback(
    (entry: NavigatorEntry | undefined) => {
      if (!entry) return null;
      const firstItem = entry.itemIds
        .map((itemId) => itemsById.get(itemId))
        .find((item): item is ShoppingItem => item !== undefined);
      if (!firstItem) return null;
      const visitKey = getVisitKey(firstItem);
      if (entry.id.startsWith("space-aggregate:")) {
        return {
          key: visitKey,
          items: entry.itemIds
            .map((itemId) => itemsById.get(itemId))
            .filter((item): item is ShoppingItem => item !== undefined),
        };
      }
      return (
        visitIndex.visitsByKey.get(visitKey) ?? {
          key: visitKey,
          items: entry.itemIds
            .map((itemId) => itemsById.get(itemId))
            .filter((item): item is ShoppingItem => item !== undefined),
        }
      );
    },
    [visitIndex.visitsByKey, itemsById],
  );
  const currentVisit = useMemo(
    () => resolveNavigatorEntryVisit(displayEntry ?? undefined),
    [displayEntry, resolveNavigatorEntryVisit],
  );
  const nextVisit = useMemo(
    () =>
      resolveNavigatorEntryVisit(navigatorEntries[displayNavigatorIndex + 1]),
    [displayNavigatorIndex, navigatorEntries, resolveNavigatorEntryVisit],
  );
  const projectDisplayItems = useMemo(
    createFocusVisitDisplayItemsProjector,
    [],
  );
  const currentVisitDisplayItems = projectDisplayItems(items, displayItemIds);
  const prewarmedNavigatorEntry = navigatorEntries[displayNavigatorIndex + 1];
  const prewarmedVisitItems = useMemo(
    () =>
      !isTemporaryActive && !isInspecting
        ? ((prewarmedNavigatorEntry?.items.slice(0, 2) as
            | ShoppingItem[]
            | undefined) ?? [])
        : [],
    [prewarmedNavigatorEntry, isTemporaryActive, isInspecting],
  );
  const formalPhaseEntriesLength = useMemo(
    () =>
      navigatorEntryIndex(baseNavigatorEntries).byPhase.get(currentPhase)
        ?.length ?? 0,
    [baseNavigatorEntries, currentPhase],
  );
  const nextAllVisitKeys = useMemo(
    () =>
      routeNavigatorEntries
        .map((entry) => {
          const firstItem = entry.itemIds
            .map((itemId) => routePositionItemsById.get(itemId))
            .find((item): item is ShoppingItem => item !== undefined);
          return firstItem
            ? buildPhaseVisitProjectionKey(firstItem, entry.phase || "normal")
            : null;
        })
        .filter((visitKey): visitKey is string => visitKey !== null),
    [routeNavigatorEntries, routePositionItemsById],
  );
  const allVisitKeysSignature = useMemo(
    () => JSON.stringify(nextAllVisitKeys),
    [nextAllVisitKeys],
  );
  const allVisitKeysRef = useRef<{ signature: string; keys: string[] } | null>(
    null,
  );
  const allVisitKeys = useMemo(() => {
    if (allVisitKeysRef.current?.signature === allVisitKeysSignature) {
      return allVisitKeysRef.current.keys;
    }
    allVisitKeysRef.current = {
      signature: allVisitKeysSignature,
      keys: nextAllVisitKeys,
    };
    return nextAllVisitKeys;
  }, [allVisitKeysSignature, nextAllVisitKeys]);
  const currentVisitUndefinedPriceItems = useMemo(
    () =>
      currentVisitDisplayItems.filter(
        (item) => isPriceRequiredStatus(item) && isUndefinedPrice(item.price),
      ),
    [currentVisitDisplayItems],
  );
  const currentVisitUndefinedPriceItemIds = useMemo(
    () => new Set(currentVisitUndefinedPriceItems.map((item) => item.id)),
    [currentVisitUndefinedPriceItems],
  );
  const blockedByPrice = useMemo(
    () =>
      !disablePriceUndefinedCheck && currentVisitUndefinedPriceItems.length > 0,
    [disablePriceUndefinedCheck, currentVisitUndefinedPriceItems],
  );
  const currentVisitLimitedMissingItems = useMemo(
    () => currentVisitDisplayItems.filter(hasMissingLimitedPurchaseQuantity),
    [currentVisitDisplayItems],
  );
  const isCurrentVisitLimitedCheckDeferred = useMemo(() => {
    if (currentVisitLimitedMissingItems.length === 0) return false;
    return currentVisitLimitedMissingItems.every((item) =>
      deferredLimitedItemIdsByVisitKey.get(getVisitKey(item))?.has(item.id),
    );
  }, [currentVisitLimitedMissingItems, deferredLimitedItemIdsByVisitKey]);
  const isLimitedPurchaseQuantityCheckDisabledForCurrentVisit =
    disableLimitedPurchaseQuantityCheck || isCurrentVisitLimitedCheckDeferred;
  const blockedByLimited = useMemo(
    () =>
      !isLimitedPurchaseQuantityCheckDisabledForCurrentVisit &&
      currentVisitLimitedMissingItems.length > 0,
    [
      isLimitedPurchaseQuantityCheckDisabledForCurrentVisit,
      currentVisitLimitedMissingItems,
    ],
  );
  const nextButtonBlockTone =
    blockedByPrice && blockedByLimited
      ? "both"
      : blockedByPrice
        ? "price"
        : blockedByLimited
          ? "limited"
          : "none";
  // フェーズ名の日本語表示
  const phaseDisplayName = useMemo(() => {
    switch (currentPhase) {
      case "normal":
        return "通常";
      case "postponed":
        return "後回し";
      case "late":
        return "遅参";
    }
  }, [currentPhase]);
  const totalVisits = baseNavigatorEntries.length;
  const currentVisitNumber = formalRouteIndex + 1;
  const remainingCost = visitIndex.remainingCost;
  const purchasedCount = visitIndex.purchasedCount;
  const currentVisitCheckedCount = useMemo(() => {
    return currentVisitDisplayItems.filter(
      (item) => item.purchaseStatus !== "None",
    ).length;
  }, [currentVisitDisplayItems]);
  // 現在の訪問先のアイテム総数
  const currentVisitTotalCount = useMemo(() => {
    return currentVisitDisplayItems.length;
  }, [currentVisitDisplayItems]);
  // 現在の訪問先のアイテム総額情報
  const currentVisitPriceInfo = useMemo(() => {
    let chargeableTotal = 0;
    let plannedTotal = 0;
    currentVisitDisplayItems.forEach((item) => {
      if (currentVisitUndefinedPriceItemIds.has(item.id)) return;
      const price = getSafePriceForCalculation(item.price);
      chargeableTotal += price * getChargeableQuantity(item);
      plannedTotal += price * getPlannedBudgetQuantity(item);
    });
    return {
      chargeableTotal,
      plannedTotal,
      priceMissingItemCount: currentVisitUndefinedPriceItems.length,
    };
  }, [
    currentVisitDisplayItems,
    currentVisitUndefinedPriceItemIds,
    currentVisitUndefinedPriceItems,
  ]);
  const markLimitedPurchaseQuantityDeferred = useCallback(
    (visitKey: string, itemId: string) => {
      setDeferredLimitedItemIdsByVisitKey((previous) => {
        const next = new Map(previous);
        const itemIds = new Set(next.get(visitKey) ?? []);
        itemIds.add(itemId);
        next.set(visitKey, itemIds);
        return next;
      });
    },
    [],
  );
  const clearLimitedPurchaseQuantityDeferredForItem = useCallback(
    (itemId: string) => {
      setDeferredLimitedItemIdsByVisitKey((previous) => {
        let mutated = false;
        const next = new Map<string, Set<string>>();
        previous.forEach((itemIds, visitKey) => {
          if (!itemIds.has(itemId)) {
            next.set(visitKey, itemIds);
            return;
          }
          mutated = true;
          const updated = new Set(itemIds);
          updated.delete(itemId);
          if (updated.size > 0) {
            next.set(visitKey, updated);
          }
        });
        return mutated ? next : previous;
      });
    },
    [],
  );
  const handleLimitedPurchaseDefer = useCallback(
    (item: ShoppingItem) => {
      if (isInspecting) return;
      markLimitedPurchaseQuantityDeferred(getVisitKey(item), item.id);
    },
    [isInspecting, markLimitedPurchaseQuantityDeferred],
  );
  const updateItemWithDeferredCleanup = useCallback(
    (updatedItem: ShoppingItem, saveImmediately = false) => {
      if (isInspecting) {
        setNotification("内容確認中は編集できません");
        return;
      }
      const shouldClearDefer =
        updatedItem.purchaseStatus !== "LimitedPurchase" ||
        !hasMissingLimitedPurchaseQuantity(updatedItem);
      if (shouldClearDefer) {
        clearLimitedPurchaseQuantityDeferredForItem(updatedItem.id);
      }
      if (saveImmediately)
        onUpdateItem(updatedItem, undefined, { saveImmediately: true });
      else onUpdateItem(updatedItem);
    },
    [
      clearLimitedPurchaseQuantityDeferredForItem,
      isInspecting,
      onUpdateItem,
      setNotification,
    ],
  );
  const updateItemsWithDeferredCleanup = useCallback(
    (updates: readonly ShoppingItem[], saveImmediately = false) => {
      if (isInspecting) return;
      if (!commitItemCommands) {
        updates.forEach((item) =>
          updateItemWithDeferredCleanup(item, saveImmediately),
        );
        return;
      }
      updates.forEach((item) => {
        if (
          item.purchaseStatus !== "LimitedPurchase" ||
          !hasMissingLimitedPurchaseQuantity(item)
        )
          clearLimitedPurchaseQuantityDeferredForItem(item.id);
      });
      commitItemCommands(updates, { saveImmediately });
    },
    [
      isInspecting,
      commitItemCommands,
      updateItemWithDeferredCleanup,
      clearLimitedPurchaseQuantityDeferredForItem,
    ],
  );
  const openPostEventDistributionCheck = useCallback(
    (mode: PostEventDistributionCheckMode, targets: ShoppingItem[]) => {
      if (
        isInspecting ||
        !postEventDistributionCheckEnabled ||
        targets.length === 0
      ) {
        return;
      }
      clearAutoAdvanceTimer();
      setPostEventDistributionCheckContext({ mode, targets });
    },
    [clearAutoAdvanceTimer, isInspecting, postEventDistributionCheckEnabled],
  );
  // Another member's change of a shared event can take the status the
  // question was asked for away while the question is open.
  const isStalePostEventTarget = usePostEventCheckStaleTargets(
    postEventDistributionCheckContext?.targets ?? null,
    items,
    () => {
      setPostEventDistributionCheckContext(null);
      setNotification(POST_EVENT_CHECK_CLOSED_NOTICE);
    },
  );
  const handlePostEventDistributionCheckApply = useCallback(
    (answers: { itemId: string; answer: PostEventDistributionAnswer }[]) => {
      if (!postEventDistributionCheckEnabled) {
        setPostEventDistributionCheckContext(null);
        return;
      }
      if (isInspecting) {
        setPostEventDistributionCheckContext(null);
        setNotification("内容確認中は事後通販・頒布可否を記録できません");
        return;
      }
      let skipped = 0;
      const updates = answers.flatMap(({ itemId, answer }) => {
        const latestItem = getLatestItemById(itemId);
        if (latestItem && isStalePostEventTarget(itemId, latestItem)) {
          skipped += 1;
          return [];
        }
        return latestItem
          ? [
              {
                ...latestItem,
                remarks: upsertPostEventDistributionRemark(
                  latestItem.remarks,
                  answer,
                ),
              },
            ]
          : [];
      });
      updateItemsWithDeferredCleanup(updates, true);
      setPostEventDistributionCheckContext(null);
      if (skipped > 0) setNotification(postEventCheckSkippedNotice(skipped));
    },
    [
      isInspecting,
      getLatestItemById,
      isStalePostEventTarget,
      postEventDistributionCheckEnabled,
      setNotification,
      updateItemsWithDeferredCleanup,
    ],
  );
  useEffect(() => {
    if (postEventDistributionCheckEnabled) return;
    limitedBulkPostEventTargetsRef.current = null;
    setPostEventDistributionCheckContext(null);
  }, [postEventDistributionCheckEnabled]);

  const handlePostEventDistributionCheckCancel = useCallback(() => {
    setPostEventDistributionCheckContext(null);
  }, []);
  useEffect(() => {
    setDeferredLimitedItemIdsByVisitKey((previous) => {
      if (previous.size === 0) return previous;

      let mutated = false;
      const next = new Map<string, Set<string>>();
      previous.forEach((itemIds, visitKey) => {
        const retainedIds = new Set<string>();
        itemIds.forEach((itemId) => {
          const latest = itemsById.get(itemId);
          const isInExecuteScope =
            executeModeItemIdSet.has(itemId) || executeItemsById.has(itemId);
          if (
            latest &&
            isInExecuteScope &&
            latest.purchaseStatus === "LimitedPurchase" &&
            hasMissingLimitedPurchaseQuantity(latest) &&
            getVisitKey(latest) === visitKey
          ) {
            retainedIds.add(itemId);
          } else {
            mutated = true;
          }
        });
        if (retainedIds.size > 0) {
          next.set(visitKey, retainedIds);
        } else if (itemIds.size > 0) {
          mutated = true;
        }
      });

      return mutated ? next : previous;
    });
  }, [executeItemsById, executeModeItemIdSet, itemsById]);
  // 次の訪問先情報
  const nextVisitInfo = useMemo(() => {
    if (!nextVisit) return { spaceInfo: "最終", circleName: "" };
    const item = nextVisit.items[0];
    if (!item) return { spaceInfo: "最終", circleName: "" };
    return {
      spaceInfo: getSpaceDisplayLabel(item),
      circleName: item.circle || "",
    };
  }, [nextVisit]);
  // 現在のマップ名
  const currentMapName = useMemo(() => {
    if (!currentVisit || currentVisit.items.length === 0) return null;
    return resolveFocusDayMapKey(mapData, currentVisit.items[0].eventDate);
  }, [currentVisit, mapData]);
  // 現在のマップデータ
  const currentMapData = useMemo(() => {
    if (!currentMapName || !mapData) return null;
    return recordEntry(mapData, currentMapName) || null;
  }, [currentMapName, mapData]);

  const currentVisitLookupMapSignature = useMemo(() => {
    return JSON.stringify([
      currentMapName || "",
      getMapVisitLookupRenderingSignature(currentMapData),
    ]);
  }, [currentMapName, currentMapData]);

  const currentVisitLookupMapDataRef = useRef<{
    signature: string;
    mapData: DayMapData | null;
  } | null>(null);

  const currentVisitLookupMapData = useMemo(() => {
    if (!currentMapName || !currentMapData) return null;

    if (
      currentVisitLookupMapDataRef.current?.signature ===
      currentVisitLookupMapSignature
    ) {
      return currentVisitLookupMapDataRef.current.mapData;
    }

    currentVisitLookupMapDataRef.current = {
      signature: currentVisitLookupMapSignature,
      mapData: currentMapData,
    };

    return currentMapData;
  }, [currentMapData, currentMapName, currentVisitLookupMapSignature]);

  const currentRouteMapDataSignature = useMemo(() => {
    return JSON.stringify([
      currentMapName || "",
      getMapPathfindingRenderingSignature(currentMapData),
    ]);
  }, [currentMapName, currentMapData]);

  const currentRouteMapDataRef = useRef<{
    signature: string;
    mapData: DayMapData | null;
  } | null>(null);

  const currentRouteMapData = useMemo(() => {
    if (!currentMapName || !currentMapData) return null;

    if (
      currentRouteMapDataRef.current?.signature === currentRouteMapDataSignature
    ) {
      return currentRouteMapDataRef.current.mapData;
    }

    currentRouteMapDataRef.current = {
      signature: currentRouteMapDataSignature,
      mapData: currentMapData,
    };

    return currentMapData;
  }, [currentMapData, currentMapName, currentRouteMapDataSignature]);

  const mapDayName = normalizeExecutionVisitDay(
    currentVisit?.items[0]?.eventDate ?? "",
  );
  const currentMapLocationResolver = useMemo(
    () =>
      currentVisitLookupMapData
        ? getMapRenderingSnapshot(currentVisitLookupMapData).resolveLocation
        : null,
    [currentVisitLookupMapData],
  );
  const executionVisitCellMap = useMemo(() => {
    const map = new Map<string, { row: number; col: number; key: string }>();
    if (!mapDayName || !currentVisitLookupMapData) return map;
    routePositionItems.forEach((item) => {
      const itemEventDate = normalizeExecutionVisitDay(item.eventDate || "");
      if (itemEventDate !== mapDayName) return;
      const location = currentMapLocationResolver!(item);
      if (location.status !== "resolved") return;
      const cell = location.location.cell;
      const visitKey = getVisitKey(item);
      if (!map.has(visitKey)) {
        map.set(visitKey, {
          row: cell.row,
          col: cell.col,
          key: `${cell.row}-${cell.col}`,
        });
      }
    });
    return map;
  }, [
    routePositionItems,
    currentVisitLookupMapData,
    currentMapLocationResolver,
    mapDayName,
  ]);
  const visitKeyCellMap = useMemo(() => {
    const map = new Map<string, { row: number; col: number; key: string }>();
    routeNavigatorEntries.forEach((entry) => {
      const firstItem = entry.itemIds
        .map((itemId) => routePositionItemsById.get(itemId))
        .find((item): item is ShoppingItem => item !== undefined);
      if (!firstItem) return;
      const coord = executionVisitCellMap.get(getVisitKey(firstItem));
      if (!coord) return;
      const phase = entry.phase || "normal";
      map.set(buildPhaseVisitProjectionKey(firstItem, phase), coord);

      // FocusModeMapCanvas の従来キー契約も残す。ルート計算は phase を含む
      // PhaseVisitIdentity を使い、互換キーは既存の表示位置参照だけに供する。
      const legacyExecutionVisitKey = `${getMapVisitKey(firstItem)}-${firstItem.priorityLevel || "none"}`;
      if (!map.has(legacyExecutionVisitKey)) {
        map.set(legacyExecutionVisitKey, coord);
      }
    });
    return map;
  }, [routeNavigatorEntries, executionVisitCellMap, routePositionItemsById]);
  const routeCoordsSignature = useMemo(() => {
    return JSON.stringify(
      allVisitKeys.map((visitKey) => {
        const coord = visitKeyCellMap.get(visitKey);
        return coord
          ? [visitKey, coord.row, coord.col, coord.key]
          : [visitKey, "missing"];
      }),
    );
  }, [allVisitKeys, visitKeyCellMap]);

  const precomputedAllVisitCellCoordsRef = useRef<{
    signature: string;
    coords: { row: number; col: number; key: string }[];
  } | null>(null);

  const precomputedAllVisitCellCoords = useMemo(() => {
    if (
      precomputedAllVisitCellCoordsRef.current?.signature ===
      routeCoordsSignature
    ) {
      return precomputedAllVisitCellCoordsRef.current.coords;
    }

    const coords: { row: number; col: number; key: string }[] = [];
    for (const visitKey of allVisitKeys) {
      const coord = visitKeyCellMap.get(visitKey);
      if (coord) {
        coords.push(coord);
      }
    }

    precomputedAllVisitCellCoordsRef.current = {
      signature: routeCoordsSignature,
      coords,
    };

    return coords;
  }, [allVisitKeys, visitKeyCellMap, routeCoordsSignature]);
  const { result: precomputedRouteCalculation } = useRouteCalculation({
    kind: "focus",
    enabled: isMapVisible,
    mapData: currentRouteMapData,
    visitKeys: allVisitKeys,
    cells: visitKeyCellMap,
  });
  const precomputedRouteSegments = precomputedRouteCalculation.segments;
  const missingRouteVisitKeys = useMemo(
    () => new Set(precomputedRouteCalculation.missingVisitKeys),
    [precomputedRouteCalculation.missingVisitKeys],
  );
  const missingRouteItemIds = useMemo(() => {
    const missingIds = new Set<string>();
    routeNavigatorEntries.forEach((entry) => {
      const firstItem = entry.itemIds
        .map((itemId) => routePositionItemsById.get(itemId))
        .find((item): item is ShoppingItem => item !== undefined);
      if (
        firstItem &&
        missingRouteVisitKeys.has(
          buildPhaseVisitProjectionKey(firstItem, entry.phase || "normal"),
        )
      ) {
        entry.itemIds.forEach((itemId) => missingIds.add(itemId));
      }
    });
    return Array.from(missingIds);
  }, [routeNavigatorEntries, routePositionItemsById, missingRouteVisitKeys]);
  const routeDiagnostics = useMemo(
    () =>
      buildRouteDiagnostics({
        missingItemIds: missingRouteItemIds,
        items: routePositionItems,
        validLocationCount: precomputedRouteCalculation.validLocationCount,
        routeUnreachable: precomputedRouteCalculation.unreachable,
      }),
    [missingRouteItemIds, precomputedRouteCalculation, routePositionItems],
  );
  const followHall = useMemo(() => {
    const currentItem = currentVisit?.items[0];
    if (!hallDefinitions || !currentItem) return null;
    const hallId = getHallIdForItem(
      currentItem,
      currentMapData,
      hallDefinitions,
      items,
    );
    return hallDefinitions.find((hall) => hall.id === hallId) ?? null;
  }, [hallDefinitions, currentVisit, currentMapData, items]);
  // 選択されたホール
  const selectedHall = useMemo(() => {
    if (selectedHallId === "follow") {
      return followHall;
    }
    return hallDefinitions?.find((h) => h.id === selectedHallId) || null;
  }, [selectedHallId, followHall, hallDefinitions]);
  useEffect(() => {
    setSavedPhaseIndices((prev) => ({
      ...prev,
      [currentPhase]: currentPhaseIndex,
    }));
  }, [currentPhase, currentPhaseIndex, setSavedPhaseIndices]);
  // savedPhaseIndices と対になる訪問先キーの並び。フェーズを離れたときの並びが残る。
  const savedPhaseVisitKeysRef = useRef<Partial<Record<FocusPhase, string[]>>>(
    resumeState?.savedPhaseVisitKeys ?? {},
  );
  useEffect(() => {
    savedPhaseVisitKeysRef.current = {
      ...savedPhaseVisitKeysRef.current,
      [currentPhase]: formalPhaseVisitKeys,
    };
  }, [currentPhase, formalPhaseVisitKeys]);
  useEffect(() => {
    if (!onSessionStateChange) return;
    if (isResumeTransitioning) return;
    if (!isResumeInitResolved) return;
    if (resumeChoiceDialog?.isOpen) return;
    onSessionStateChange({
      phase: currentPhase,
      phaseIndex: currentPhaseIndex,
      phaseVisitKeys: formalPhaseVisitKeys,
      savedPhaseIndices: {
        normal: savedPhaseIndices.normal,
        postponed: savedPhaseIndices.postponed,
        late: savedPhaseIndices.late,
      },
      savedPhaseVisitKeys: {
        ...savedPhaseVisitKeysRef.current,
        [currentPhase]: formalPhaseVisitKeys,
      },
      // 順を決めたフェーズがあるときだけ持つ（無いときは、項目そのものを置かない）。
      ...(phaseVisitOrder.postponed || phaseVisitOrder.late
        ? { phaseVisitOrder }
        : {}),
      postponedItemIds: Array.from(postponedPhaseItemIds),
      lateItemIds: Array.from(latePhaseItemIds),
      lastPurchaseChangeAt,
      isCompleted,
    });
  }, [
    onSessionStateChange,
    isResumeTransitioning,
    isResumeInitResolved,
    resumeChoiceDialog?.isOpen,
    currentPhase,
    currentPhaseIndex,
    formalPhaseVisitKeys,
    savedPhaseIndices.normal,
    savedPhaseIndices.postponed,
    savedPhaseIndices.late,
    postponedPhaseItemIds,
    latePhaseItemIds,
    lastPurchaseChangeAt,
    isCompleted,
    phaseVisitOrder,
  ]);
  const handlePhaseChangeRequest = useCallback(
    (targetPhase: FocusPhase) => {
      if (isTemporaryActive) {
        setNotification(
          isInspecting
            ? "内容確認中はフェーズを変更できません"
            : "一時移動中は前後ボタンまたはスペースナビを使用してください",
        );
        return;
      }
      if (targetPhase === currentPhase) return;
      const targetVisits = visitsByPhase[targetPhase];
      if (targetVisits.length === 0) {
        setNotification(
          `${targetPhase === "normal" ? "通常" : targetPhase === "postponed" ? "後回し" : "遅参"}フェーズに該当するアイテムがありません`,
        );
        return;
      }
      // 保存されたインデックスがあるかチェック（離れたときの訪問先で位置を特定する）
      const savedIndex = resolveSavedVisitIndex(
        savedPhaseIndices[targetPhase],
        savedPhaseVisitKeysRef.current[targetPhase],
        targetVisits,
      );
      const hasSavedIndex = savedIndex > 0 && savedIndex < targetVisits.length;
      setPhaseChangeDialog({
        isOpen: true,
        targetPhase,
        hasSavedIndex,
        savedIndex: hasSavedIndex ? savedIndex : 0,
      });
    },
    [
      currentPhase,
      isInspecting,
      isTemporaryActive,
      savedPhaseIndices,
      setNotification,
      setPhaseChangeDialog,
      visitsByPhase,
    ],
  );
  const executePhaseChangeFromStart = useCallback(() => {
    if (isInspecting) {
      setPhaseChangeDialog({
        isOpen: false,
        targetPhase: null,
        hasSavedIndex: false,
        savedIndex: 0,
      });
      setNotification("内容確認中はフェーズを変更できません");
      return;
    }
    const { targetPhase } = phaseChangeDialog;
    if (!targetPhase) return;
    setSavedPhaseIndices((prev) => ({
      ...prev,
      [currentPhase]: currentPhaseIndex,
    }));
    // フェーズ切り替え前に必要なデータを準備
    if (
      currentPhase === "normal" &&
      (targetPhase === "postponed" || targetPhase === "late")
    ) {
      // 通常フェーズから後回し・遅参へ: 現在の後回し・遅参アイテムを記憶
      const postponedIds = new Set(
        executeItems
          .filter((item) => item.purchaseStatus === "Postpone")
          .map((item) => item.id),
      );
      setPostponedPhaseItemIds(postponedIds);
      const lateIds = new Set(
        executeItems
          .filter((item) => item.purchaseStatus === "Late")
          .map((item) => item.id),
      );
      setLatePhaseItemIds(lateIds);
      // 最初から始めるときは、今いる訪問先からの順を決め直す。
      planPhaseVisitOrder(
        targetPhase,
        targetPhase === "postponed" ? postponedIds : lateIds,
      );
    } else if (currentPhase === "postponed" && targetPhase === "late") {
      // 後回しフェーズから遅参へ：遅参アイテムを更新
      const currentLateIds = new Set(latePhaseItemIds);
      executeItems.forEach((item) => {
        if (item.purchaseStatus === "Late") {
          currentLateIds.add(item.id);
        }
      });
      setLatePhaseItemIds(currentLateIds);
      planPhaseVisitOrder("late", currentLateIds);
    } else if (currentPhase === "late" && targetPhase === "postponed") {
      // 遅参フェーズから後回しへ：表示するアイテムは変えず、今いる訪問先からの順を決め直す。
      planPhaseVisitOrder("postponed", postponedPhaseItemIds);
    }
    setCurrentPhase(targetPhase);
    setCurrentPhaseIndex(0);
    setIsNextButtonBlinking(false);
    setIsCompleted(false);
    clearAutoAdvanceTimer();
    const phaseName =
      targetPhase === "normal"
        ? "通常"
        : targetPhase === "postponed"
          ? "後回し"
          : "遅参";
    setNotification(`${phaseName}フェーズを最初から開始します`);
    setPhaseChangeDialog({
      isOpen: false,
      targetPhase: null,
      hasSavedIndex: false,
      savedIndex: 0,
    });
  }, [
    phaseChangeDialog,
    currentPhase,
    currentPhaseIndex,
    executeItems,
    isInspecting,
    latePhaseItemIds,
    postponedPhaseItemIds,
    clearAutoAdvanceTimer,
    planPhaseVisitOrder,
    setCurrentPhase,
    setCurrentPhaseIndex,
    setIsCompleted,
    setIsNextButtonBlinking,
    setLatePhaseItemIds,
    setNotification,
    setPhaseChangeDialog,
    setPostponedPhaseItemIds,
    setSavedPhaseIndices,
  ]);
  const executePhaseChangeFromSaved = useCallback(() => {
    if (isInspecting) {
      setPhaseChangeDialog({
        isOpen: false,
        targetPhase: null,
        hasSavedIndex: false,
        savedIndex: 0,
      });
      setNotification("内容確認中はフェーズを変更できません");
      return;
    }
    const { targetPhase, savedIndex } = phaseChangeDialog;
    if (!targetPhase) return;
    setSavedPhaseIndices((prev) => ({
      ...prev,
      [currentPhase]: currentPhaseIndex,
    }));
    // フェーズ切り替え前に必要なデータを準備
    if (
      currentPhase === "normal" &&
      (targetPhase === "postponed" || targetPhase === "late")
    ) {
      const postponedIds = new Set(
        executeItems
          .filter((item) => item.purchaseStatus === "Postpone")
          .map((item) => item.id),
      );
      setPostponedPhaseItemIds(postponedIds);
      const lateIds = new Set(
        executeItems
          .filter((item) => item.purchaseStatus === "Late")
          .map((item) => item.id),
      );
      setLatePhaseItemIds(lateIds);
    } else if (currentPhase === "postponed" && targetPhase === "late") {
      const currentLateIds = new Set(latePhaseItemIds);
      executeItems.forEach((item) => {
        if (item.purchaseStatus === "Late") {
          currentLateIds.add(item.id);
        }
      });
      setLatePhaseItemIds(currentLateIds);
    }
    setCurrentPhase(targetPhase);
    setCurrentPhaseIndex(savedIndex);
    setIsNextButtonBlinking(false);
    setIsCompleted(false);
    clearAutoAdvanceTimer();
    const phaseName =
      targetPhase === "normal"
        ? "通常"
        : targetPhase === "postponed"
          ? "後回し"
          : "遅参";
    setNotification(`${phaseName}フェーズを途中から再開します`);
    setPhaseChangeDialog({
      isOpen: false,
      targetPhase: null,
      hasSavedIndex: false,
      savedIndex: 0,
    });
  }, [
    phaseChangeDialog,
    currentPhase,
    currentPhaseIndex,
    executeItems,
    isInspecting,
    latePhaseItemIds,
    clearAutoAdvanceTimer,
    setCurrentPhase,
    setCurrentPhaseIndex,
    setIsCompleted,
    setIsNextButtonBlinking,
    setLatePhaseItemIds,
    setNotification,
    setPhaseChangeDialog,
    setPostponedPhaseItemIds,
    setSavedPhaseIndices,
  ]);
  // フェーズ切り替えダイアログをキャンセル
  const cancelPhaseChange = useCallback(() => {
    setPhaseChangeDialog({
      isOpen: false,
      targetPhase: null,
      hasSavedIndex: false,
      savedIndex: 0,
    });
  }, [setPhaseChangeDialog]);
  // 次へボタンの点滅を更新
  useEffect(() => {
    if (currentVisitDisplayItems.length === 0) {
      setBlinkingPriceItemIds(new Set<string>());
      setBlinkingLimitedMissingItemIds(new Set<string>());
      setIsNextButtonBlinking(false);
      return;
    }

    const hasBlockingIssue = blockedByPrice || blockedByLimited;
    setBlinkingPriceItemIds(
      new Set(currentVisitUndefinedPriceItems.map((item) => item.id)),
    );
    setBlinkingLimitedMissingItemIds(
      blockedByLimited
        ? new Set(currentVisitLimitedMissingItems.map((item) => item.id))
        : new Set(),
    );

    if (hasBlockingIssue) {
      setIsNextButtonBlinking(false);
      return;
    }

    const hasUnprocessed = currentVisitDisplayItems.some(
      (item) => item.purchaseStatus === "None",
    );
    setIsNextButtonBlinking(
      !hasUnprocessed && currentVisitDisplayItems.length > 0,
    );
  }, [
    blockedByLimited,
    blockedByPrice,
    currentVisitDisplayItems,
    currentVisitLimitedMissingItems,
    currentVisitUndefinedPriceItems,
    setBlinkingPriceItemIds,
    setBlinkingLimitedMissingItemIds,
    setIsNextButtonBlinking,
  ]);
  // 通知を自動で消す
  useEffect(() => {
    if (notification) {
      const timer = setTimeout(() => setNotification(null), 2000);
      return () => clearTimeout(timer);
    }
  }, [notification, notificationRevision, setNotification]);

  useEffect(() => {
    if (!bulkLimitedMessage) return;
    const owner = limitedBulkNotificationOwnerRef.current;
    const timer = setTimeout(() => {
      if (limitedBulkNotificationOwnerRef.current === owner) {
        limitedBulkNotificationOwnerRef.current = null;
        setBulkLimitedMessage(null);
      }
    }, 2500);
    return () => clearTimeout(timer);
  }, [bulkLimitedMessage]);

  const clearLimitedBulkMessage = useCallback((flowToken?: symbol) => {
    if (
      flowToken !== undefined &&
      limitedBulkNotificationOwnerRef.current?.flowToken !== flowToken
    ) {
      return;
    }
    limitedBulkNotificationOwnerRef.current = null;
    setBulkLimitedMessage(null);
  }, []);

  const showLimitedBulkMessage = useCallback(
    (message: string, flowToken: symbol) => {
      limitedBulkNotificationOwnerRef.current = { flowToken, message };
      setBulkLimitedMessage((current) => ({
        message,
        nonce: (current?.nonce ?? 0) + 1,
      }));
    },
    [],
  );
  // マップ表示状態の通知
  useEffect(() => {
    if (onMapVisibilityChange) {
      onMapVisibilityChange(isMapVisible);
    }
  }, [isMapVisible, onMapVisibilityChange]);
  // ナビゲーションボタンの位置を調整
  useEffect(() => {
    const checkOverlap = () => {
      if (!itemListRef.current) return;
      const buttonSize = 56; // w-14 = 56px
      const buttonMargin = 16; // left-4/right-4 = 16px
      const viewportHeight = window.innerHeight;
      const buttonCenterY = viewportHeight / 2;
      const interactiveElements = itemListRef.current.querySelectorAll(
        'button, select, [role="button"]',
      );
      let leftOffset = 0;
      let rightOffset = 0;
      interactiveElements.forEach((element) => {
        const rect = element.getBoundingClientRect();
        // ボタンの上下範囲
        const buttonTop = buttonCenterY - buttonSize / 2;
        const buttonBottom = buttonCenterY + buttonSize / 2;
        const yOverlap = !(rect.bottom < buttonTop || rect.top > buttonBottom);
        if (yOverlap) {
          // 左ボタンとの重なりチェック
          const leftButtonRight = buttonMargin + buttonSize;
          if (rect.left < leftButtonRight) {
            leftOffset = Math.max(leftOffset, leftButtonRight - rect.left + 8);
          }
          // 右ボタンとの重なりチェック
          const rightButtonLeft = window.innerWidth - buttonMargin - buttonSize;
          if (rect.right > rightButtonLeft) {
            rightOffset = Math.max(
              rightOffset,
              rect.right - rightButtonLeft + 8,
            );
          }
        }
      });
      setNavButtonOffset({ left: leftOffset, right: rightOffset });
    };
    // 初回チェックと再チェック
    const timer = setTimeout(checkOverlap, 100);
    window.addEventListener("resize", checkOverlap);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", checkOverlap);
    };
  }, [currentVisitDisplayItems, displayNavigatorIndex, displayPhase]);
  // 手動進行と空フェーズ回復は同じ末尾処理を通す。
  const finishFormalPhase = useCallback(() => {
    if (!formalTransitionReady) return;
    clearAutoAdvanceTimer();
    const next = planPhaseEnd(
      currentPhase,
      executeItems,
      postponedPhaseItemIds,
      latePhaseItemIds,
    );
    setPostponedPhaseItemIds(next.postponed);
    setLatePhaseItemIds(next.late);
    if (next.nextPhase) {
      planPhaseVisitOrder(
        next.nextPhase,
        next.nextPhase === "postponed" ? next.postponed : next.late,
      );
      setNotification(
        next.nextPhase === "postponed"
          ? "後回しアイテムの巡回を開始します"
          : "遅参アイテムの巡回を開始します",
      );
      setCurrentPhase(next.nextPhase);
      setCurrentPhaseIndex(0);
      setIsNextButtonBlinking(false);
    } else {
      setIsCompleted(true);
    }
  }, [
    formalTransitionReady,
    clearAutoAdvanceTimer,
    currentPhase,
    executeItems,
    postponedPhaseItemIds,
    latePhaseItemIds,
    planPhaseVisitOrder,
    setPostponedPhaseItemIds,
    setLatePhaseItemIds,
    setNotification,
    setCurrentPhase,
    setCurrentPhaseIndex,
    setIsNextButtonBlinking,
    setIsCompleted,
  ]);
  const moveToNext = useCallback(() => {
    if (!formalTransitionReady) return;
    clearAutoAdvanceTimer();
    const nextIndex = currentPhaseIndex + 1;
    if (nextIndex < formalPhaseVisits.length) {
      setCurrentPhaseIndex(nextIndex);
      setIsNextButtonBlinking(false);
    } else {
      finishFormalPhase();
    }
  }, [
    formalTransitionReady,
    clearAutoAdvanceTimer,
    currentPhaseIndex,
    formalPhaseVisits.length,
    setCurrentPhaseIndex,
    setIsNextButtonBlinking,
    finishFormalPhase,
  ]);
  const handleNext = useCallback(() => {
    const finishNavigation = measureShoppingOperation("focus-next");
    if (isInspecting) {
      setNotification("内容確認中は前後移動できません");
      return;
    }
    if (isTemporaryActive) {
      const result = moveTemporaryBy(1);
      if (!result.ok && result.message) {
        setNotification(result.message, result.tone);
      }
      return;
    }
    if (!formalTransitionReady) return;
    const latestVisitItems = currentVisitDisplayItems.flatMap((item) => {
      const latest = getLatestItemById(item.id);
      return latest ? [latest] : [];
    });
    const latestUndefinedPriceItems = latestVisitItems.filter(
      (item) => isPriceRequiredStatus(item) && isUndefinedPrice(item.price),
    );
    const latestLimitedMissingItems = latestVisitItems.filter(
      hasMissingLimitedPurchaseQuantity,
    );
    const latestBlockedByPrice =
      !disablePriceUndefinedCheck && latestUndefinedPriceItems.length > 0;
    const latestBlockedByLimited =
      !disableLimitedPurchaseQuantityCheck &&
      latestLimitedMissingItems.some(
        (item) =>
          !deferredLimitedItemIdsByVisitKey
            .get(getVisitKey(item))
            ?.has(item.id),
      );
    setBlinkingPriceItemIds(
      new Set(latestUndefinedPriceItems.map((item) => item.id)),
    );
    setBlinkingLimitedMissingItemIds(
      latestBlockedByLimited
        ? new Set(latestLimitedMissingItems.map((item) => item.id))
        : new Set(),
    );

    if (latestBlockedByPrice && latestBlockedByLimited) {
      setNotification("価格と限数の実購入数を入力してください", "warning");
      return;
    }
    if (latestBlockedByPrice) {
      setNotification(
        "価格未定のアイテムがあります。価格を入力してください。",
        "warning",
      );
      return;
    }
    if (latestBlockedByLimited) {
      setNotification(
        "限数未入力があります。実購入数を入力してください",
        "warning",
      );
      return;
    }
    const hasUncheckedItems = latestVisitItems.some(
      (item) => item.purchaseStatus === "None",
    );
    clearAutoAdvanceTimer();
    moveToNext();
    finishNavigation();
    // チェック漏れがある場合は通知を表示
    if (hasUncheckedItems) {
      setTimeout(() => {
        setNotification("前のサークルでチェック漏れがあります", "warning");
      }, 100);
    }
  }, [
    getLatestItemById,
    disablePriceUndefinedCheck,
    disableLimitedPurchaseQuantityCheck,
    deferredLimitedItemIdsByVisitKey,
    currentVisitDisplayItems,
    clearAutoAdvanceTimer,
    isInspecting,
    isTemporaryActive,
    moveTemporaryBy,
    moveToNext,
    formalTransitionReady,
    setBlinkingPriceItemIds,
    setBlinkingLimitedMissingItemIds,
    setNotification,
  ]);
  // 前の訪問先へ
  const handlePrev = useCallback(() => {
    clearAutoAdvanceTimer();
    if (isInspecting) {
      setNotification("内容確認中は前後移動できません");
      return;
    }
    if (isTemporaryActive) {
      const result = moveTemporaryBy(-1);
      if (!result.ok && result.message) {
        setNotification(result.message, result.tone);
      }
      return;
    }
    if (isCompleted) {
      setIsCompleted(false);
      if (latePhaseItemIds.size > 0) {
        setCurrentPhase("late");
        setCurrentPhaseIndex(visitsByPhase.late.length - 1);
      } else if (postponedPhaseItemIds.size > 0) {
        setCurrentPhase("postponed");
        setCurrentPhaseIndex(visitsByPhase.postponed.length - 1);
      } else if (visitsByPhase.normal.length > 0) {
        setCurrentPhase("normal");
        setCurrentPhaseIndex(visitsByPhase.normal.length - 1);
      }
      return;
    }
    if (currentPhaseIndex > 0) {
      setCurrentPhaseIndex(currentPhaseIndex - 1);
      setIsNextButtonBlinking(false);
    } else {
      // フェーズの最初 - 前のフェーズへ
      if (currentPhase === "postponed" && visitsByPhase.normal.length > 0) {
        setCurrentPhase("normal");
        setCurrentPhaseIndex(visitsByPhase.normal.length - 1);
        setIsNextButtonBlinking(false);
      } else if (currentPhase === "late") {
        if (postponedPhaseItemIds.size > 0) {
          setCurrentPhase("postponed");
          setCurrentPhaseIndex(visitsByPhase.postponed.length - 1);
          setIsNextButtonBlinking(false);
        } else if (visitsByPhase.normal.length > 0) {
          setCurrentPhase("normal");
          setCurrentPhaseIndex(visitsByPhase.normal.length - 1);
          setIsNextButtonBlinking(false);
        } else {
          setNotification("最初の訪問サークル・スペースです");
        }
      } else {
        setNotification("最初の訪問サークル・スペースです");
      }
    }
  }, [
    currentPhaseIndex,
    currentPhase,
    visitsByPhase,
    clearAutoAdvanceTimer,
    isInspecting,
    isTemporaryActive,
    isCompleted,
    postponedPhaseItemIds,
    latePhaseItemIds,
    moveTemporaryBy,
    setCurrentPhase,
    setCurrentPhaseIndex,
    setIsCompleted,
    setIsNextButtonBlinking,
    setNotification,
  ]);
  // アイテム更新ハンドラ
  const handleUpdateItem = useCallback(
    (updatedItem: ShoppingItem) => {
      if (isInspecting) {
        setNotification("内容確認中は編集できません");
        return;
      }
      setLastInteractedItemId(updatedItem.id);
      // まずアイテムを更新
      updateItemWithDeferredCleanup(updatedItem);
      // 購入状態が変更されたかチェック
      const originalItem = indexedItem(
        currentVisitDisplayItems,
        updatedItem.id,
      );
      if (!originalItem) {
        clearAutoAdvanceTimer();
        return;
      }
      const purchaseStatusChanged =
        originalItem.purchaseStatus !== updatedItem.purchaseStatus;

      if (!purchaseStatusChanged) {
        clearAutoAdvanceTimer();
        return;
      }

      if (!isTemporaryActive) {
        setLastPurchaseChangeAt({
          phase: currentPhase,
          phaseIndex: currentPhaseIndex,
          visitKey: getVisitKey(originalItem),
        });
      }
      clearAutoAdvanceTimer();
    },
    [
      updateItemWithDeferredCleanup,
      currentVisitDisplayItems,
      clearAutoAdvanceTimer,
      currentPhase,
      currentPhaseIndex,
      isInspecting,
      isTemporaryActive,
      setLastInteractedItemId,
      setLastPurchaseChangeAt,
      setNotification,
    ],
  );

  const handleCardUpdateItem = useStableCallback(handleUpdateItem);
  const handleCardEditRequest = useStableCallback((item: ShoppingItem) =>
    onEditRequest?.(item),
  );
  const handleCardDeleteRequest = useStableCallback((item: ShoppingItem) =>
    onDeleteRequest?.(item),
  );
  const handleCardPostEventCheck = useStableCallback((item: ShoppingItem) =>
    openPostEventDistributionCheck("single", [item]),
  );
  const retainedFocusItemIds = useMemo(
    () =>
      new Set([
        ...(retainedItemIds ?? []),
        ...(limitedBulkDialogContext
          ? [limitedBulkDialogContext.itemSnapshot.id]
          : []),
        ...(postEventDistributionCheckContext?.targets.map((item) => item.id) ??
          []),
      ]),
    [
      limitedBulkDialogContext,
      postEventDistributionCheckContext,
      retainedItemIds,
    ],
  );
  const isLimitedBulkInputTarget = useCallback(
    (item: ShoppingItem): boolean =>
      getLimitedBulkInputTargetDecision(item, {
        skipLimitedPurchaseForSingleQuantity,
      }).isTarget,
    [skipLimitedPurchaseForSingleQuantity],
  );

  const isActiveLimitedBulkFlow = useCallback(
    (flowToken: symbol): boolean =>
      activeLimitedBulkFlowTokenRef.current === flowToken,
    [],
  );

  const finishLimitedBulkFlow = useCallback(
    (
      skipped: number,
      options: { flowToken?: symbol; preserveStartNotification?: boolean } = {},
    ) => {
      const activeFlowToken = activeLimitedBulkFlowTokenRef.current;
      if (
        options.flowToken !== undefined &&
        options.flowToken !== activeFlowToken
      )
        return;
      const pending = limitedBulkPostEventTargetsRef.current;
      const postEventTargets =
        pending?.flowToken === activeFlowToken
          ? pending.targets.filter(isCurrentLimitedTarget)
          : [];
      setLimitedBulkDialogContext((current) =>
        options.flowToken !== undefined &&
        current?.flowToken !== options.flowToken
          ? current
          : null,
      );
      if (
        options.flowToken === undefined ||
        activeLimitedBulkFlowTokenRef.current === options.flowToken
      ) {
        activeLimitedBulkFlowTokenRef.current = null;
        limitedBulkPostEventTargetsRef.current = null;
      }
      openPostEventDistributionCheck("bulk", postEventTargets);
      if (skipped > 0) {
        showLimitedBulkMessage(
          `対象外になったアイテムを${skipped}件スキップしました`,
          options.flowToken ?? Symbol("limited-bulk-flow"),
        );
        return;
      }
      if (!options.preserveStartNotification) {
        clearLimitedBulkMessage(options.flowToken);
      }
    },
    [
      clearLimitedBulkMessage,
      isCurrentLimitedTarget,
      openPostEventDistributionCheck,
      showLimitedBulkMessage,
    ],
  );

  const advanceLimitedBulkToNextTarget = useCallback(
    (
      queueIds: string[],
      startIndex: number,
      skippedSoFar: number,
      preserveStartNotification: boolean,
      flowToken: symbol,
    ) => {
      if (isInspecting) {
        activeLimitedBulkFlowTokenRef.current = null;
        limitedBulkPostEventTargetsRef.current = null;
        setLimitedBulkDialogContext(null);
        return;
      }
      let skipped = 0;
      for (let index = startIndex; index < queueIds.length; index += 1) {
        const latestItem = getLatestItemById(queueIds[index]);
        if (
          latestItem !== undefined &&
          isCurrentLimitedTarget(latestItem) &&
          isLimitedBulkInputTarget(latestItem)
        ) {
          setLimitedBulkDialogContext({
            itemSnapshot: latestItem,
            queueIds,
            index,
            skippedCount: skippedSoFar + skipped,
            preserveStartNotification,
            flowToken,
          });
          return;
        }
        skipped += 1;
      }
      finishLimitedBulkFlow(skippedSoFar + skipped, {
        flowToken,
        preserveStartNotification,
      });
    },
    [
      finishLimitedBulkFlow,
      getLatestItemById,
      isInspecting,
      isLimitedBulkInputTarget,
      isCurrentLimitedTarget,
    ],
  );

  const commitLimitedDialogResult = useStableCallback(
    (baseItem: ShoppingItem, result: LimitedPurchaseDialogResult) => {
      if (isInspecting) return false;
      const updated = buildLimitedPurchaseDialogUpdate(baseItem, result);
      if (!updated) {
        setNotification(
          "購入予定量が変わりました。入力を確認して保存してください。",
        );
        return false;
      }

      const guard = limitedTargetsRef.current.get(baseItem.id)?.guard;
      if (guard) rememberItemUpdateGuard(updated, guard);
      updateItemWithDeferredCleanup(updated);
      const pending = limitedBulkPostEventTargetsRef.current;
      if (
        postEventDistributionCheckEnabled &&
        baseItem.purchaseStatus !== "LimitedPurchase" &&
        updated.purchaseStatus === "LimitedPurchase" &&
        pending?.flowToken === activeLimitedBulkFlowTokenRef.current
      ) {
        pending.targets.push(updated);
      }
      return true;
    },
  );

  const startLimitedBulkFlow = useCallback(
    (targetItems: ShoppingItem[]) => {
      if (isInspecting) {
        setLimitedBulkDialogContext(null);
        setNotification("内容確認中は限数を変更できません");
        return;
      }
      limitedTargetsRef.current = new Map(
        targetItems.map((item) => [
          item.id,
          { item, guard: captureItemGuard?.(item, "limited-focus") },
        ]),
      );
      const allAlreadyLimited =
        targetItems.length > 0 &&
        targetItems.every((item) => item.purchaseStatus === "LimitedPurchase");
      const flowToken = Symbol("limited-bulk-flow");
      activeLimitedBulkFlowTokenRef.current = flowToken;
      limitedBulkPostEventTargetsRef.current = { flowToken, targets: [] };

      if (allAlreadyLimited) {
        setLimitedBulkDialogContext(null);
        const missing = targetItems.filter(hasMissingLimitedPurchaseQuantity);
        if (missing.length === 0) {
          showLimitedBulkMessage("解除対象の限数未入力はありません", flowToken);
          activeLimitedBulkFlowTokenRef.current = null;
          limitedBulkPostEventTargetsRef.current = null;
          return;
        }
        if (
          !window.confirm(
            "実購入数が未入力の限数だけ未購入に戻します。よろしいですか？",
          )
        ) {
          activeLimitedBulkFlowTokenRef.current = null;
          limitedBulkPostEventTargetsRef.current = null;
          return;
        }
        clearLimitedBulkMessage();
        missing.forEach((item) => {
          updateItemWithDeferredCleanup(
            clearLimitedPurchase({ ...item, purchaseStatus: "None" }),
          );
        });
        activeLimitedBulkFlowTokenRef.current = null;
        limitedBulkPostEventTargetsRef.current = null;
        return;
      }

      const { targets, singleQuantitySkippedCount, baseTargetCount } =
        getLimitedBulkInputTargets(targetItems, {
          skipLimitedPurchaseForSingleQuantity,
        });
      const queueIds = targets.map((item) => item.id);
      if (queueIds.length === 0) {
        setLimitedBulkDialogContext(null);
        clearLimitedBulkMessage();
        if (baseTargetCount > 0 && singleQuantitySkippedCount > 0) {
          showLimitedBulkMessage(
            `数量1のアイテム${singleQuantitySkippedCount}件を除外したため、変更対象はありません`,
            flowToken,
          );
          activeLimitedBulkFlowTokenRef.current = null;
          limitedBulkPostEventTargetsRef.current = null;
          return;
        }
        showLimitedBulkMessage("変更対象のアイテムはありません", flowToken);
        activeLimitedBulkFlowTokenRef.current = null;
        limitedBulkPostEventTargetsRef.current = null;
        return;
      }
      if (singleQuantitySkippedCount > 0) {
        showLimitedBulkMessage(
          `数量1のアイテムを${singleQuantitySkippedCount}件スキップしました`,
          flowToken,
        );
      } else {
        clearLimitedBulkMessage();
      }
      advanceLimitedBulkToNextTarget(
        queueIds,
        0,
        0,
        singleQuantitySkippedCount > 0,
        flowToken,
      );
    },
    [
      advanceLimitedBulkToNextTarget,
      captureItemGuard,
      clearLimitedBulkMessage,
      isInspecting,
      setNotification,
      showLimitedBulkMessage,
      skipLimitedPurchaseForSingleQuantity,
      updateItemWithDeferredCleanup,
    ],
  );

  const handleLimitedBulkSubmit = useCallback(
    (result: LimitedPurchaseDialogResult) => {
      if (isInspecting) {
        activeLimitedBulkFlowTokenRef.current = null;
        limitedBulkPostEventTargetsRef.current = null;
        setLimitedBulkDialogContext(null);
        setNotification("内容確認中は限数を保存できません");
        return;
      }
      if (limitedBulkDialogContext === null) return;

      const candidate = getLatestItemById(
        limitedBulkDialogContext.itemSnapshot.id,
      );
      const latestItem =
        candidate && isCurrentLimitedTarget(candidate) ? candidate : undefined;
      const isActiveFlow = isActiveLimitedBulkFlow(
        limitedBulkDialogContext.flowToken,
      );
      const submitDecision =
        latestItem === undefined
          ? computeLimitedBulkSubmitDecision({
              context: limitedBulkDialogContext,
              latestItem: undefined,
              isActiveFlow,
            })
          : computeLimitedBulkSubmitDecision({
              context: limitedBulkDialogContext,
              latestItem,
              decision: getLimitedBulkInputTargetDecision(latestItem, {
                skipLimitedPurchaseForSingleQuantity,
              }),
              isActiveFlow,
            });

      switch (submitDecision.kind) {
        case "stale":
          setLimitedBulkDialogContext((current) =>
            current?.flowToken === submitDecision.flowToken ? null : current,
          );
          return;

        case "notFound":
        case "notTarget":
          setLimitedBulkDialogContext(null);
          advanceLimitedBulkToNextTarget(
            limitedBulkDialogContext.queueIds,
            submitDecision.nextIndex,
            submitDecision.nextSkippedCount,
            limitedBulkDialogContext.preserveStartNotification,
            submitDecision.flowToken,
          );
          return;

        case "commit":
          if (result.kind === "defer") {
            markLimitedPurchaseQuantityDeferred(
              getVisitKey(submitDecision.baseItem),
              submitDecision.baseItem.id,
            );
          }
          if (!commitLimitedDialogResult(submitDecision.baseItem, result))
            return;
          setLimitedBulkDialogContext(null);
          advanceLimitedBulkToNextTarget(
            limitedBulkDialogContext.queueIds,
            submitDecision.nextIndex,
            submitDecision.nextSkippedCount,
            limitedBulkDialogContext.preserveStartNotification,
            submitDecision.flowToken,
          );
          return;

        default: {
          const _exhaustive: never = submitDecision;
          void _exhaustive;
        }
      }
    },
    [
      advanceLimitedBulkToNextTarget,
      commitLimitedDialogResult,
      isCurrentLimitedTarget,
      getLatestItemById,
      isActiveLimitedBulkFlow,
      isInspecting,
      limitedBulkDialogContext,
      markLimitedPurchaseQuantityDeferred,
      setNotification,
      skipLimitedPurchaseForSingleQuantity,
    ],
  );

  const handleLimitedBulkCancel = useCallback(() => {
    if (limitedBulkDialogContext === null) return;

    const cancelDecision = computeLimitedBulkCancelDecision({
      context: limitedBulkDialogContext,
      isActiveFlow: isActiveLimitedBulkFlow(limitedBulkDialogContext.flowToken),
    });

    switch (cancelDecision.kind) {
      case "stale":
        setLimitedBulkDialogContext((current) =>
          current?.flowToken === cancelDecision.flowToken ? null : current,
        );
        return;

      case "finish":
        finishLimitedBulkFlow(cancelDecision.skippedCount, {
          flowToken: cancelDecision.flowToken,
          preserveStartNotification: cancelDecision.preserveStartNotification,
        });
        return;

      default: {
        const _exhaustive: never = cancelDecision;
        void _exhaustive;
      }
    }
  }, [
    finishLimitedBulkFlow,
    isActiveLimitedBulkFlow,
    limitedBulkDialogContext,
  ]);

  const limitedBulkDialogItemSnapshot = limitedBulkDialogContext?.itemSnapshot;

  const handleBulkStatusChange = useCallback(
    (targetStatus: PurchaseStatus) => {
      if (isInspecting) {
        setNotification("内容確認中は一括変更できません");
        return;
      }
      if (!currentVisit || currentVisitDisplayItems.length === 0) {
        clearAutoAdvanceTimer();
        return;
      }

      if (targetStatus === "LimitedPurchase") {
        startLimitedBulkFlow(currentVisitDisplayItems);
        clearAutoAdvanceTimer();
        return;
      }

      const allAlready = currentVisitDisplayItems.every(
        (item) => item.purchaseStatus === targetStatus,
      );
      const newStatus: PurchaseStatus = allAlready ? "None" : targetStatus;
      const targets = isSpaceAggregate
        ? currentVisitDisplayItems
        : currentVisitDisplayItems.filter(
            (item) => item.purchaseStatus !== "LimitedPurchase",
          );
      const changedItems = targets.filter(
        (item) => item.purchaseStatus !== newStatus,
      );

      if (changedItems.length === 0) {
        setNotification("変更対象のアイテムはありません");
        clearAutoAdvanceTimer();
        return;
      }

      setLastInteractedItemId(changedItems[changedItems.length - 1].id);
      if (!isTemporaryActive) {
        setLastPurchaseChangeAt({
          phase: currentPhase,
          phaseIndex: currentPhaseIndex,
          visitKey: currentVisit.key,
        });
      }

      updateItemsWithDeferredCleanup(
        changedItems.map((item) =>
          clearLimitedPurchase({ ...item, purchaseStatus: newStatus }),
        ),
      );

      if (targetStatus === "SoldOut" && newStatus === "SoldOut") {
        openPostEventDistributionCheck("bulk", targets);
      }

      clearAutoAdvanceTimer();
    },
    [
      currentVisit,
      currentVisitDisplayItems,
      currentPhase,
      currentPhaseIndex,
      clearAutoAdvanceTimer,
      isSpaceAggregate,
      isTemporaryActive,
      isInspecting,
      setLastInteractedItemId,
      setLastPurchaseChangeAt,
      setNotification,
      startLimitedBulkFlow,
      updateItemsWithDeferredCleanup,
      openPostEventDistributionCheck,
    ],
  );
  const resetDialogTouchGesture = useCallback((event: React.SyntheticEvent) => {
    const target = event.target;
    if (
      event.type !== "touchcancel" &&
      !(target instanceof Element && target.closest('[role="dialog"]'))
    )
      return;
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    isSwipingRef.current = false;
  }, []);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (
        layoutMode !== "smartphone" ||
        isNavigatorPickerOpen ||
        isInspecting
      ) {
        touchStartXRef.current = null;
        touchStartYRef.current = null;
        isSwipingRef.current = false;
        return;
      }
      const touch = e.touches[0];
      touchStartXRef.current = touch.clientX;
      touchStartYRef.current = touch.clientY;
      isSwipingRef.current = false;
    },
    [isInspecting, isNavigatorPickerOpen, layoutMode],
  );
  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (
        layoutMode !== "smartphone" ||
        isNavigatorPickerOpen ||
        isInspecting ||
        touchStartXRef.current === null ||
        touchStartYRef.current === null
      )
        return;
      const touch = e.touches[0];
      const deltaX = touch.clientX - touchStartXRef.current;
      const deltaY = touch.clientY - touchStartYRef.current;
      if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 10) {
        isSwipingRef.current = true;
      }
    },
    [isInspecting, isNavigatorPickerOpen, layoutMode],
  );
  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      if (
        layoutMode !== "smartphone" ||
        isNavigatorPickerOpen ||
        isInspecting ||
        touchStartXRef.current === null
      ) {
        touchStartXRef.current = null;
        touchStartYRef.current = null;
        isSwipingRef.current = false;
        return;
      }
      const touch = e.changedTouches[0];
      const deltaX = touch.clientX - touchStartXRef.current;
      const deltaY = touch.clientY - (touchStartYRef.current || 0);
      if (
        Math.abs(deltaX) > Math.abs(deltaY) &&
        Math.abs(deltaX) > SWIPE_THRESHOLD
      ) {
        if (deltaX > 0) {
          // 右スワイプ → 前へ
          handlePrev();
        } else {
          // 左スワイプ → 次へ
          handleNext();
        }
      }
      touchStartXRef.current = null;
      touchStartYRef.current = null;
      isSwipingRef.current = false;
    },
    [handleNext, handlePrev, isInspecting, isNavigatorPickerOpen, layoutMode],
  );
  const handleModeChangeInternal = useCallback(
    (mode: "edit" | "execute") => {
      onModeChange(mode, lastInteractedItemId || undefined);
    },
    [onModeChange, lastInteractedItemId],
  );
  // マップ表示トグル
  const toggleMapVisibility = useCallback(() => {
    setIsMapVisible(!isMapVisible);
  }, [isMapVisible]);
  // スプリットドラッグ関連
  const handleSplitDragStart = useCallback(
    (e: React.TouchEvent | React.MouseEvent) => {
      const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;
      splitDragRef.current = { startY: clientY, startRatio: splitRatio };
    },
    [splitRatio],
  );
  const handleSplitDragMove = useCallback(
    (e: React.TouchEvent | React.MouseEvent) => {
      if (!splitDragRef.current) return;
      const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;
      const deltaY = clientY - splitDragRef.current.startY;
      const viewportHeight = window.innerHeight;
      const deltaRatio = (deltaY / viewportHeight) * 100;
      const newRatio = Math.max(
        20,
        Math.min(80, splitDragRef.current.startRatio + deltaRatio),
      );
      setSplitRatio(newRatio);
    },
    [],
  );
  const handleSplitDragEnd = useCallback(() => {
    splitDragRef.current = null;
  }, []);
  // マップズームレベル変更
  const handleMapZoomChange = useCallback(
    (newZoom: number, publication?: CanvasCamera) => {
      setMapZoomState((current) =>
        publication && current.zoom === newZoom
          ? current
          : { zoom: newZoom, publication: { camera: publication ?? null } },
      );
    },
    [],
  );
  const isAutoAdvancing = useAutoSkipEmptyVisit({
    paused: isNavigatorInteractionActive || !formalTransitionReady,
    finishPhase: finishFormalPhase,
    isCompleted,
    allVisitsLength: allVisits.length,
    currentVisitDisplayItemsLength: formalCurrentVisitDisplayItems.length,
    currentPhaseVisits: formalPhaseVisits,
    currentPhaseIndex,
    currentPhase,
    postponedPhaseItemIds,
    latePhaseItemIds,
    executeItems,
    isResumeChoiceOpen: Boolean(resumeChoiceDialog?.isOpen),
    clearAutoAdvanceTimer,
    setPostponedPhaseItemIds,
    setLatePhaseItemIds,
    setNotification,
    setCurrentPhase,
    setCurrentPhaseIndex,
    setIsCompleted,
  });
  // ===== 以下のフックを早期returnの前に移動 =====
  // マップのセルクリックハンドラ
  const handleMapCellClick = useCallback(
    (blockName: string, number: number, matchingItems: ShoppingItem[]) => {
      if (isInspecting) return;
      const seenItemIds = new Set<string>();
      const scopedItems = matchingItems.filter((item) => {
        if (
          !executeModeItemIdSet.has(item.id) ||
          normalizeExecutionVisitDay(item.eventDate) !==
            normalizeExecutionVisitDay(mapDayName) ||
          seenItemIds.has(item.id)
        ) {
          return false;
        }
        seenItemIds.add(item.id);
        return true;
      });
      setCellPopupState({
        isOpen: true,
        blockName,
        number,
        items: scopedItems,
      });
    },
    [executeModeItemIdSet, isInspecting, mapDayName],
  );
  const cellTemporaryTargets = useMemo<CellTemporaryTarget[]>(() => {
    return groupCellItemsBySpace(cellPopupState.items).flatMap((group) => {
      const aggregate = aggregateNavigatorSpace(
        baseNavigatorEntries,
        group.spaceKey,
        { latestItemsById: itemsById },
      );
      if (!aggregate) return [];
      const target: CellTemporaryTarget = {
        visitId: aggregate.representativeVisitId,
        spaceKey: group.spaceKey,
        displayLabel: group.displayLabel,
        itemIds: [...aggregate.itemIds],
        itemCount: aggregate.itemIds.length,
        disabled: displayEntry?.spaceKey === group.spaceKey,
      };
      return [target];
    });
  }, [
    baseNavigatorEntries,
    cellPopupState.items,
    displayEntry?.spaceKey,
    itemsById,
  ]);
  const handleCellTemporaryMove = useCallback(
    async (target: CellTemporaryTarget): Promise<boolean> => {
      if (
        isInspecting ||
        !spaceNavigator ||
        spaceNavigator.registration?.id !== focusNavigatorRegistrationId
      ) {
        setNotification("一時移動を開始できませんでした");
        return false;
      }
      clearAutoAdvanceTimer();
      const payload: FocusSpaceAggregateNavigationPayload = {
        kind: "space-aggregate",
        spaceKey: target.spaceKey,
        representativeVisitId: target.visitId,
        displayLabel: target.displayLabel,
      };
      const result = await spaceNavigator.navigateByVisitId(
        target.visitId,
        "temporary",
        {
          confirmed: true,
          source: "map-cell",
          payload,
          expectedRegistrationId: focusNavigatorRegistrationId,
        },
      );
      if (!result.ok && result.message) {
        setNotification(result.message, result.tone);
      }
      return result.ok;
    },
    [
      clearAutoAdvanceTimer,
      focusNavigatorRegistrationId,
      isInspecting,
      setNotification,
      spaceNavigator,
    ],
  );
  // セルポップアップを閉じる
  const closeCellPopup = useCallback(() => {
    setCellPopupState((prev) => ({ ...prev, isOpen: false }));
  }, []);
  // 開いているイベントの入力の規則（共有中のイベントだけにある。通常は null）。
  const entryScope = useItemEntryRules();
  const openAddItemDialog = useCallback(() => {
    if (!currentVisit || isInspecting) return;
    // 品目を追加できない端末では、入力の画面を開かずに理由を出す。
    if (entryRefused(entryScope, "add")) return;
    const firstItem = currentVisit.items[0];
    setAddItemDialog({
      isOpen: true,
      eventDate: firstItem?.eventDate || "",
      block: cellPopupState.blockName,
      number: String(cellPopupState.number),
      inherited: {
        eventDate: firstItem?.eventDate || "",
        block: cellPopupState.blockName,
        number: String(cellPopupState.number),
        priorityLevel: resolveSpaceAdditionPriority(cellPopupState.items),
      },
    });
    setNewItemForm({
      circle: "",
      title: "",
      price: "",
      quantity: "1",
      remarks: "",
      url: "",
      purchaseStatus: "Purchased",
      addToExecuteList: false,
    });
    closeCellPopup();
  }, [currentVisit, cellPopupState, closeCellPopup, entryScope, isInspecting]);
  const openAddItemDialogFromList = useCallback(() => {
    if (!currentVisit || isInspecting) return;
    if (entryRefused(entryScope, "add")) return;
    const firstItem = currentVisit.items[0];
    const uniqueCircles = [
      ...new Set(currentVisit.items.map((item) => item.circle).filter(Boolean)),
    ];
    const defaultCircle = uniqueCircles.length === 1 ? uniqueCircles[0] : "";
    setAddItemDialog({
      isOpen: true,
      eventDate: firstItem?.eventDate || "",
      block: firstItem?.block || "",
      number: firstItem?.number || "",
      inherited: {
        eventDate: firstItem?.eventDate || "",
        block: firstItem?.block || "",
        number: firstItem?.number || "",
        priorityLevel: resolveSpaceAdditionPriority(currentVisit.items),
      },
    });
    setNewItemForm({
      circle: defaultCircle,
      title: "",
      price: "",
      quantity: "1",
      remarks: "",
      url: "",
      purchaseStatus: "Purchased",
      addToExecuteList: false,
    });
  }, [currentVisit, entryScope, isInspecting]);
  // アイテム追加ダイアログを閉じる
  const closeAddItemDialog = useCallback(() => {
    setAddItemDialog((prev) => ({ ...prev, isOpen: false }));
  }, []);
  // アイテムを追加
  const handleAddNewItem = useCallback(() => {
    if (!onAddItem || isInspecting) return;
    const price =
      newItemForm.price === "" ? null : parseInt(newItemForm.price, 10) || 0;
    const { inherited } = addItemDialog;
    const inheritedPriority =
      inherited &&
      inherited.eventDate === addItemDialog.eventDate &&
      inherited.block === addItemDialog.block &&
      inherited.number === addItemDialog.number
        ? inherited.priorityLevel
        : "";
    const newItem = {
      eventDate: addItemDialog.eventDate,
      block: addItemDialog.block,
      number: addItemDialog.number,
      circle: newItemForm.circle,
      title: newItemForm.title,
      price,
      quantity: parseInt(newItemForm.quantity, 10) || 1,
      remarks: newItemForm.remarks,
      url: newItemForm.url || undefined,
      purchaseStatus: newItemForm.purchaseStatus,
      // 訪問先は「日・スペース・優先度」で決まる。一覧の「＋」と同じく、足す先の優先度を
      // 引き継ぎ、今ある訪問先へ合流させる。優先度の無いスペースでは、これまでと同じ形で渡す。
      ...(inheritedPriority === "priority" || inheritedPriority === "highest"
        ? { priorityLevel: inheritedPriority }
        : {}),
    } satisfies Omit<ShoppingItem, "id"> & {
      purchaseStatus?: PurchaseStatus;
    };
    // 「実行リストへ入れる」は、品目には持たせず、追加の指定として渡す。チェックが無いときは、
    // これまでと同じ呼び方にする。
    const addResult = newItemForm.addToExecuteList
      ? onAddItem(newItem, { addToExecuteList: true })
      : onAddItem(newItem);
    // 入力の規則があるイベント（共有中）では、追加が断られると結果が返らない。断った理由は
    // 別に表示されるので、「追加しました」は出さず、入力した内容を残す。
    if (entryScope && addResult === undefined) return;
    const newItemId =
      typeof addResult === "string" ? addResult : addResult?.newItemId;
    if (newItemId && newItemForm.purchaseStatus === "Postpone") {
      setPostponedPhaseItemIds((previous) => new Set(previous).add(newItemId));
    } else if (newItemId && newItemForm.purchaseStatus === "Late") {
      setLatePhaseItemIds((previous) => new Set(previous).add(newItemId));
    }
    // 購入状態に応じたメッセージ（「購入済」は、チェックを付けたときだけ実行リストへ入る）
    const statusText =
      newItemForm.purchaseStatus === "Purchased"
        ? newItemForm.addToExecuteList
          ? "実行リスト"
          : "候補リスト"
        : newItemForm.purchaseStatus === "Postpone"
          ? "後回しフェーズ"
          : "遅参フェーズ";
    const isMergedResult =
      typeof addResult !== "string" &&
      addResult?.placement === "merged-into-existing-visit";
    setNotification(
      isMergedResult
        ? EXECUTION_VISIT_MERGE_NOTICE
        : `${addItemDialog.block}-${addItemDialog.number} を${statusText}に追加しました`,
    );
    setNotificationRevision((previous) => previous + 1);
    closeAddItemDialog();
  }, [
    onAddItem,
    addItemDialog,
    newItemForm,
    closeAddItemDialog,
    entryScope,
    isInspecting,
    setLatePhaseItemIds,
    setNotification,
    setPostponedPhaseItemIds,
  ]);
  // 価格のクイック選択オプション
  const priceOptions = useMemo(() => {
    const options: number[] = [0];
    for (let i = 100; i <= 15000; i += 100) {
      options.push(i);
    }
    return options;
  }, []);
  // 価格入力ハンドラ
  const handlePriceInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (isInspecting) return;
      const value = e.target.value.replace(/[^0-9]/g, "");
      if (!entryPriceAccepted(entryScope, value)) return;
      setNewItemForm((prev) => ({ ...prev, price: value }));
    },
    [entryScope, isInspecting],
  );
  // 価格選択ハンドラ
  const handlePriceSelectChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      if (isInspecting) return;
      setNewItemForm((prev) => ({ ...prev, price: e.target.value }));
    },
    [isInspecting],
  );
  // ===== フックの移動ここまで =====
  const applyResumeChoice = useCallback(
    (choice: "lastChange" | "pointer" | "phaseStart" | "normalStart") => {
      if (!resumeChoiceDialog) return;
      const result = resolveResumeChoice(choice, resumeChoiceDialog);
      const nextPhase = result.phase ?? currentPhase;
      if (result.phase !== undefined) {
        setCurrentPhase(result.phase);
      }
      if (result.phaseIndex !== undefined) {
        const visits = visitsByPhase[nextPhase];
        const safeIndex =
          visits.length === 0
            ? 0
            : Math.min(Math.max(0, result.phaseIndex), visits.length - 1);
        setCurrentPhaseIndex(safeIndex);
      }
      if (result.isCompleted === true) {
        setIsCompleted(true);
      } else {
        setIsCompleted(false);
        setLastPurchaseChangeAt(null);
      }
      setResumeChoiceDialog(null);
      clearAutoAdvanceTimer();
      setIsNextButtonBlinking(false);
    },
    [
      resumeChoiceDialog,
      currentPhase,
      visitsByPhase,
      setResumeChoiceDialog,
      clearAutoAdvanceTimer,
      setCurrentPhase,
      setCurrentPhaseIndex,
      setIsCompleted,
      setIsNextButtonBlinking,
      setLastPurchaseChangeAt,
    ],
  );
  const temporaryMovementPhaseChoices = useMemo<TemporaryPhaseChoice[]>(() => {
    const phaseLabels: Record<FocusPhase, string> = {
      normal: "通常",
      postponed: "後回し",
      late: "遅参",
    };
    return (["normal", "postponed", "late"] as const).map((phase) => {
      const candidate = initialPhaseCandidates[phase];
      const aggregate = candidate
        ? aggregateNavigatorSpace(baseNavigatorEntries, candidate.spaceKey, {
            latestItemsById: itemsById,
          })
        : null;
      const circleText = aggregate?.circles.slice(0, 2).join("・") || "";
      const extraCircleCount = Math.max(
        0,
        (aggregate?.circles.length ?? 0) - 2,
      );
      const targetText = aggregate
        ? `${aggregate.label}${circleText ? ` ${circleText}` : ""}${
            extraCircleCount > 0 ? ` ほか${extraCircleCount}件` : ""
          }（${aggregate.itemIds.length}件）`
        : aggregatePhasePresence[phase] && movementDirection === "next"
          ? "次のスペースはありません（残り一覧へ）"
          : "移動先なし";
      return {
        phase,
        label: phaseLabels[phase],
        detail: targetText,
        disabled:
          !aggregatePhasePresence[phase] ||
          (movementDirection === "previous" && !candidate),
      };
    });
  }, [
    aggregatePhasePresence,
    baseNavigatorEntries,
    initialPhaseCandidates,
    itemsById,
    movementDirection,
  ]);
  const temporaryPromotionPhaseChoices = useMemo<TemporaryPhaseChoice[]>(() => {
    const phaseLabels: Record<FocusPhase, string> = {
      normal: "通常",
      postponed: "後回し",
      late: "遅参",
    };
    const currentLabel =
      currentVisitDisplayItems[0] !== undefined
        ? getSpaceDisplayLabel(currentVisitDisplayItems[0])
        : "表示中のスペース";
    return (["normal", "postponed", "late"] as const).map((phase) => ({
      phase,
      label: phaseLabels[phase],
      detail: promotionPhasePresence[phase]
        ? `${currentLabel}を現在地にする`
        : "対象なし",
      disabled: !promotionPhasePresence[phase],
    }));
  }, [currentVisitDisplayItems, promotionPhasePresence]);
  const temporaryRemainingSections = useMemo<
    TemporaryRemainingSection[]
  >(() => {
    const configs: {
      phase: FocusPhase;
      label: string;
    }[] = [
      { phase: "normal", label: "通常の未購入" },
      { phase: "postponed", label: "後回し" },
      { phase: "late", label: "遅参" },
    ];
    return configs.map(({ phase, label }) => ({
      phase,
      label,
      entries: remainingSpaceLists[phase].map((entry) => ({
        visitId: entry.representativeVisitId,
        spaceKey: entry.spaceKey,
        label: entry.label,
        circles: [...entry.circles],
        itemCount: entry.itemIds.length,
        disabled: entry.isCurrent,
      })),
    }));
  }, [remainingSpaceLists]);
  const handleTemporaryMovementPhaseSelect = useCallback(
    (phase: FocusPhase) => {
      const result = selectMovementPhase(phase);
      if (!result.ok && result.message) {
        setNotification(result.message, result.tone);
      }
    },
    [selectMovementPhase, setNotification],
  );
  const handleTemporaryRemainingSelect = useCallback(
    (phase: FocusPhase, visitId: string) => {
      const result = selectRemainingSpace(phase, visitId);
      if (!result.ok && result.message) {
        setNotification(result.message, result.tone);
      }
    },
    [selectRemainingSpace, setNotification],
  );
  const handleTemporaryPromotionPhaseSelect = useCallback(
    (phase: FocusPhase) => {
      void confirmPromotionPhase(phase).then((result) => {
        if (!result.ok && result.message) {
          setNotification(result.message, result.tone);
        }
      });
    },
    [confirmPromotionPhase, setNotification],
  );
  const handleTemporaryReturn = useCallback(() => {
    void spaceNavigator?.returnToPrevious();
  }, [spaceNavigator]);
  const handleTemporaryPromoteRequest = useCallback(() => {
    void spaceNavigator?.promoteTemporary();
  }, [spaceNavigator]);
  const usesStickyFocusHeader =
    allVisits.length > 0 &&
    !(isSpaceAggregate && temporarySubview === "ended") &&
    !isCompleted &&
    !isAutoAdvancing;
  useEffect(() => {
    if (!usesStickyFocusHeader) return;
    const previousScrollPosition = { x: window.scrollX, y: window.scrollY };
    const shouldRestoreWindowScroll =
      previousScrollPosition.x !== 0 || previousScrollPosition.y !== 0;
    if (shouldRestoreWindowScroll) window.scrollTo(0, 0);
    const releaseBodyScrollLock = acquireBodyScrollLock({
      lockOverscroll: true,
    });
    return () => {
      releaseBodyScrollLock();
      if (shouldRestoreWindowScroll) {
        window.scrollTo(previousScrollPosition.x, previousScrollPosition.y);
      }
    };
  }, [usesStickyFocusHeader]);
  // 巡回のサマリーが出ている間は、再開の選択を描かない（サマリーを閉じてから出す）。
  const resumeChoiceDialogJSX =
    resumeChoiceDialog?.isOpen && !tourSummaryOpen ? (
      <ResumeChoiceDialogView
        dialog={resumeChoiceDialog}
        onChoice={applyResumeChoice}
      />
    ) : null;
  const limitedPurchaseDialogJSX = (
    <LimitedPurchaseDialog
      isOpen={limitedBulkDialogContext !== null}
      itemId={limitedBulkDialogItemSnapshot?.id}
      itemTitle={
        limitedBulkDialogItemSnapshot?.title ||
        limitedBulkDialogItemSnapshot?.circle
      }
      initialActual={
        limitedBulkDialogItemSnapshot
          ? getActualPurchasedQuantity(limitedBulkDialogItemSnapshot)
          : undefined
      }
      initialPlanned={
        limitedBulkDialogItemSnapshot
          ? getPlannedQuantity(
              getLatestItemById(limitedBulkDialogItemSnapshot.id) ??
                limitedBulkDialogItemSnapshot,
            )
          : 1
      }
      showDeferButton
      onSubmit={handleLimitedBulkSubmit}
      onCancel={handleLimitedBulkCancel}
    />
  );
  const postEventDistributionCheckDialogJSX = (
    <PostEventDistributionCheckDialog
      open={
        postEventDistributionCheckEnabled &&
        postEventDistributionCheckContext !== null
      }
      mode={postEventDistributionCheckContext?.mode ?? "single"}
      targets={postEventDistributionCheckContext?.targets ?? []}
      onCancel={handlePostEventDistributionCheckCancel}
      onApply={handlePostEventDistributionCheckApply}
      extraAction={postEventHandOverFor(getLatestItemById)}
    />
  );
  if (allVisits.length === 0) {
    return (
      <>
        <EmptyVisitStateView onEdit={() => handleModeChangeInternal("edit")} />
        {resumeChoiceDialogJSX}
      </>
    );
  }
  if (isSpaceAggregate && temporarySubview === "ended") {
    return (
      <>
        <TemporaryTourEndStateView
          executeItems={executeItems}
          onReturn={handleTemporaryReturn}
          onPromote={handleTemporaryPromoteRequest}
          onBackToRemaining={showRemainingSpaces}
        />
        <TemporaryPhaseChoiceDialog
          isOpen={promotionPhaseChoiceOpen}
          title="現在地にするフェーズを選択"
          description="全フェーズまとめ表示には単独のフェーズがないため、正式な巡回位置を選んでください。"
          choices={temporaryPromotionPhaseChoices}
          onSelect={handleTemporaryPromotionPhaseSelect}
          onCancel={cancelPromotionPhaseSelection}
        />
        {resumeChoiceDialogJSX}
      </>
    );
  }
  if (isCompleted) {
    return (
      <>
        {completionSubView === "limitedMissingList" ? (
          <LimitedPurchaseMissingListView
            items={executeItems}
            onUpdateItem={updateItemWithDeferredCleanup}
            onBack={() => setCompletionSubView("summary")}
          />
        ) : (
          <CompletionStateView
            executeItems={executeItems}
            layoutMode={layoutMode}
            onPrev={handlePrev}
            onModeChange={handleModeChangeInternal}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onLimitedMissingClick={() =>
              setCompletionSubView("limitedMissingList")
            }
            prevButtonLeft={`${completionPrevLeftPx}px`}
          />
        )}
        {resumeChoiceDialogJSX}
      </>
    );
  }
  if (isAutoAdvancing) {
    return (
      <>
        <AutoAdvancingStateView />
        {resumeChoiceDialogJSX}
      </>
    );
  }
  const currentCircleNames = Array.from(
    new Set(
      currentVisitDisplayItems
        .map((item) => item.circle.trim())
        .filter((circle) => circle.length > 0),
    ),
  );
  const circleName =
    currentCircleNames.length > 2
      ? `${currentCircleNames.slice(0, 2).join("・")} ほか${currentCircleNames.length - 2}件`
      : currentCircleNames.join("・");
  const spaceInfo = currentVisitDisplayItems[0]
    ? getSpaceDisplayLabel(currentVisitDisplayItems[0])
    : "";
  const currentVisitKey = currentVisitDisplayItems[0]
    ? getMapVisitKey(currentVisitDisplayItems[0])
    : null;
  const formalMapEntry = baseNavigatorEntries[formalRouteIndex];
  const formalMapItem = formalMapEntry?.itemIds
    .map((itemId) => itemsById.get(itemId))
    .find((item): item is ShoppingItem => item !== undefined);
  const formalCurrentVisitKey = formalMapItem
    ? getMapVisitKey(formalMapItem)
    : null;
  const formalNextMapEntry = baseNavigatorEntries[formalRouteIndex + 1];
  const formalNextMapItem = formalNextMapEntry?.itemIds
    .map((itemId) => itemsById.get(itemId))
    .find((item): item is ShoppingItem => item !== undefined);
  const nextVisitKey = formalNextMapItem
    ? getMapVisitKey(formalNextMapItem)
    : null;
  const formalPrevMapEntry = baseNavigatorEntries[formalRouteIndex - 1];
  const formalPrevMapItem = formalPrevMapEntry?.itemIds
    .map((itemId) => itemsById.get(itemId))
    .find((item): item is ShoppingItem => item !== undefined);
  const prevVisitKey = formalPrevMapItem
    ? getMapVisitKey(formalPrevMapItem)
    : null;
  // App.tsx側で scale されるため、高さは逆補正して実表示高さを安定させる
  const visibleNotification = bulkLimitedMessage
    ? { message: bulkLimitedMessage.message, tone: "info" as const }
    : notification;
  const visibleNotificationColorClass =
    visibleNotification?.tone === "warning"
      ? "bg-red-600 attention-outline-red"
      : "bg-blue-600 attention-outline-blue";
  const visibleNotificationJSX = visibleNotification
    ? createPortal(
        <div
          className={`fixed left-1/2 z-50 -translate-x-1/2 rounded-lg px-6 py-3 text-white shadow-lg animate-attention-outline ${
            layoutMode === "smartphone" ? "top-4" : "top-20"
          } ${visibleNotificationColorClass}`}
        >
          {visibleNotification.message}
        </div>,
        document.body,
      )
    : null;
  // フェーズ切り替え確認ダイアログ
  const phaseChangeDialogJSX = (
    <PhaseChangeDialogView
      dialog={phaseChangeDialog}
      visitsByPhase={visitsByPhase}
      onStart={executePhaseChangeFromStart}
      onSaved={executePhaseChangeFromSaved}
      onCancel={cancelPhaseChange}
    />
  );
  const temporaryMovementPhaseDialogJSX = (
    <TemporaryPhaseChoiceDialog
      isOpen={movementPhaseSelectionOpen}
      title={`${movementDirection === "previous" ? "前" : "次"}へ進む基準フェーズを選択`}
      description="選択後は、そのフェーズを基準に前後移動します。表示する商品は引き続き全フェーズ分です。"
      choices={temporaryMovementPhaseChoices}
      onSelect={handleTemporaryMovementPhaseSelect}
      onCancel={cancelMovementPhaseSelection}
    />
  );
  const temporaryRemainingSpacesDialogJSX = (
    <TemporaryRemainingSpacesDialog
      isOpen={isSpaceAggregate && temporarySubview === "remaining"}
      sections={temporaryRemainingSections}
      onSelect={handleTemporaryRemainingSelect}
      onEnd={showTemporaryEnd}
      onCancel={closeRemainingSpaces}
    />
  );
  const temporaryPromotionPhaseDialogJSX = (
    <TemporaryPhaseChoiceDialog
      isOpen={promotionPhaseChoiceOpen}
      title="現在地にするフェーズを選択"
      description="選択したフェーズ内で、このスペースの最も早い訪問候補を正式な現在地にします。"
      choices={temporaryPromotionPhaseChoices}
      onSelect={handleTemporaryPromotionPhaseSelect}
      onCancel={cancelPromotionPhaseSelection}
    />
  );
  const cellItemPopupJSX = (
    <CellItemPopup
      state={cellPopupState}
      canAddItem={Boolean(onAddItem) && !isInspecting}
      temporaryTargets={cellTemporaryTargets}
      onAddItem={openAddItemDialog}
      onTemporaryMove={handleCellTemporaryMove}
      onClose={closeCellPopup}
    />
  );
  const addItemDialogJSX = (
    <AddItemDialogView
      dialog={addItemDialog}
      form={newItemForm}
      setDialog={setAddItemDialog}
      setForm={setNewItemForm}
      currentVisit={currentVisit ?? undefined}
      priceOptions={priceOptions}
      onPriceInputChange={handlePriceInputChange}
      onPriceSelectChange={handlePriceSelectChange}
      onClose={closeAddItemDialog}
      onSubmit={handleAddNewItem}
    />
  );
  if (
    layoutMode === "smartphone" &&
    isMapVisible &&
    currentMapData &&
    !isCompleted
  ) {
    return (
      <div
        data-layout-height={focusViewportHeight}
        className="esp-layout-height relative flex flex-col"
        data-focus-inspecting={isInspecting || undefined}
        onFocusCapture={resetDialogTouchGesture}
        onTouchStartCapture={resetDialogTouchGesture}
        onTouchEndCapture={resetDialogTouchGesture}
        onTouchCancelCapture={resetDialogTouchGesture}
      >
        {visibleNotificationJSX}
        <div
          data-layout-height={`${splitRatio}%`}
          className="esp-layout-height relative flex min-h-0 flex-col"
        >
          <FocusModeMapControls
            compact
            mapZoomLevel={mapZoomLevel}
            mapRotationAngle={mapRotationAngle}
            mapInitialRotationAngle={mapInitialRotationAngle}
            onMapRotationAngleChange={stableMapRotationHandler}
            mapCenteringMode={mapCenteringMode}
            onMapCenteringModeChange={setMapCenteringMode}
          />
          <div className="flex-grow relative overflow-hidden">
            <FocusModeMapCanvas
              mapData={currentMapData}
              mapName={currentMapName || ""}
              viewportScope={mapDayName}
              items={items}
              executeModeItemIds={executeModeItemIds}
              zoomLevel={mapZoomLevel}
              zoomPublication={mapZoomPublication}
              selectedHall={selectedHall}
              currentVisitKey={currentVisitKey}
              formalCurrentVisitKey={formalCurrentVisitKey}
              temporaryVisitKey={isTemporaryActive ? currentVisitKey : null}
              nextVisitKey={nextVisitKey}
              prevVisitKey={prevVisitKey}
              currentPhase={displayPhase}
              formalCurrentPhase={currentPhase}
              selectedHallMode={selectedHallId}
              onZoomChange={handleMapZoomChange}
              onCellClick={handleMapCellClick}
              appZoomLevel={appZoomLevel}
              hallDefinitions={hallDefinitions}
              rotationAngle={mapRotationAngle}
              onRotationAngleChange={onMapRotationAngleChange}
              allVisitKeys={allVisitKeys}
              currentPhaseIndex={displayPhaseIndex}
              formalCurrentPhaseIndex={currentPhaseIndex}
              currentRouteIndex={displayNavigatorIndex}
              formalCurrentRouteIndex={formalRouteIndex}
              recenterRevision={recenterRevision}
              onViewportSnapshotChange={handleMapViewportSnapshotChange}
              viewportRestoreRequest={mapViewportRestoreRequest}
              onViewportRestoreApplied={handleMapViewportRestoreApplied}
              numberCellOutlineStyle={numberCellOutlineStyle}
              mapCenteringMode={mapCenteringMode}
              precomputedVisitKeyCellMap={visitKeyCellMap}
              precomputedAllVisitCellCoords={precomputedAllVisitCellCoords}
              precomputedRouteSegments={precomputedRouteSegments}
              routeDiagnostics={routeDiagnostics}
            />
          </div>
        </div>
        <div
          className="h-3 bg-slate-300 dark:bg-slate-600 cursor-row-resize flex items-center justify-center touch-none flex-shrink-0"
          onTouchStart={handleSplitDragStart}
          onTouchMove={handleSplitDragMove}
          onTouchEnd={handleSplitDragEnd}
          onMouseDown={handleSplitDragStart}
          onMouseMove={handleSplitDragMove}
          onMouseUp={handleSplitDragEnd}
          onMouseLeave={handleSplitDragEnd}
        >
          <div className="w-12 h-1 bg-slate-500 dark:bg-slate-400 rounded-full" />
        </div>
        <div
          data-layout-height={`${100 - splitRatio}%`}
          data-testid="focus-mode-scroll-region"
          className="esp-layout-height min-h-0 overflow-y-auto overscroll-contain"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <FocusModeHeader
            layoutMode={layoutMode}
            isMapVisible={isMapVisible}
            spaceInfo={spaceInfo}
            circleName={circleName}
            currentVisitCheckedCount={currentVisitCheckedCount}
            currentVisitTotalCount={currentVisitTotalCount}
            currentVisitPriceInfo={currentVisitPriceInfo}
            currentPhase={displayPhase}
            isSpaceAggregate={isSpaceAggregate}
            movementBasisPhase={movementBasisPhase}
            onPhaseChangeRequest={handlePhaseChangeRequest}
            currentVisitItems={currentVisitDisplayItems}
            onBulkStatusChange={handleBulkStatusChange}
            readOnly={isInspecting}
            nextVisitInfo={nextVisitInfo}
          />
          <FocusModeItemList
            itemListRef={itemListRef}
            layoutMode={layoutMode}
            isMapVisible={isMapVisible}
            currentVisitDisplayItems={currentVisitDisplayItems}
            prewarmedItems={prewarmedVisitItems}
            visitId={displayEntry?.id}
            prewarmedVisitId={prewarmedNavigatorEntry?.id}
            cachePreviousVisit={!isTemporaryActive && !isInspecting}
            blinkingPriceItemIds={blinkingPriceItemIds}
            blinkingLimitedMissingItemIds={blinkingLimitedMissingItemIds}
            onUpdateItem={handleCardUpdateItem}
            retainedItemIds={retainedFocusItemIds}
            onEditRequest={
              isInspecting
                ? undefined
                : onEditRequest
                  ? handleCardEditRequest
                  : undefined
            }
            onDeleteRequest={
              isInspecting
                ? undefined
                : onDeleteRequest
                  ? handleCardDeleteRequest
                  : undefined
            }
            onAddItem={
              onAddItem && !isInspecting ? openAddItemDialogFromList : undefined
            }
            getLatestItemById={getLatestItemById}
            onNotify={setNotification}
            purchaseStatusControlMode={purchaseStatusControlMode}
            skipLimitedPurchaseForSingleQuantity={
              skipLimitedPurchaseForSingleQuantity
            }
            readOnly={isInspecting}
            onLimitedPurchaseDefer={handleLimitedPurchaseDefer}
            onPostEventDistributionCheckRequest={handleCardPostEventCheck}
          />
        </div>
        <FocusModeFooterPortal
          compact
          layoutMode={layoutMode}
          phaseDisplayName={phaseDisplayName}
          currentPhaseIndex={currentPhaseIndex}
          currentPhaseVisitsLength={formalPhaseEntriesLength}
          currentVisitNumber={currentVisitNumber}
          totalVisits={totalVisits}
          purchasedCount={purchasedCount}
          executeItemsLength={executeItems.length}
          remainingCost={remainingCost}
          hasMapData={Boolean(currentMapData)}
          isMapVisible={isMapVisible}
          onToggleMapVisibility={toggleMapVisibility}
          onLayoutModeChange={onLayoutModeChange}
        />
        {phaseChangeDialogJSX}
        {temporaryMovementPhaseDialogJSX}
        {temporaryRemainingSpacesDialogJSX}
        {temporaryPromotionPhaseDialogJSX}
        {cellItemPopupJSX}
        {addItemDialogJSX}
        {limitedPurchaseDialogJSX}
        {postEventDistributionCheckDialogJSX}
        {resumeChoiceDialogJSX}
      </div>
    );
  }
  if (layoutMode === "pc" && isMapVisible && currentMapData && !isCompleted) {
    return (
      <div
        data-layout-height={focusViewportHeight}
        className="esp-layout-height relative flex"
        data-focus-inspecting={isInspecting || undefined}
        onFocusCapture={resetDialogTouchGesture}
        onTouchStartCapture={resetDialogTouchGesture}
        onTouchEndCapture={resetDialogTouchGesture}
        onTouchCancelCapture={resetDialogTouchGesture}
      >
        {visibleNotificationJSX}
        <div className="w-1/2 flex flex-col border-r border-slate-200 dark:border-slate-700">
          <FocusModeMapControls
            mapZoomLevel={mapZoomLevel}
            mapRotationAngle={mapRotationAngle}
            mapInitialRotationAngle={mapInitialRotationAngle}
            onMapRotationAngleChange={stableMapRotationHandler}
            mapCenteringMode={mapCenteringMode}
            onMapCenteringModeChange={setMapCenteringMode}
          />
          <div className="flex-grow relative overflow-hidden">
            <FocusModeMapCanvas
              mapData={currentMapData}
              mapName={currentMapName || ""}
              viewportScope={mapDayName}
              items={items}
              executeModeItemIds={executeModeItemIds}
              zoomLevel={mapZoomLevel}
              zoomPublication={mapZoomPublication}
              selectedHall={selectedHall}
              currentVisitKey={currentVisitKey}
              formalCurrentVisitKey={formalCurrentVisitKey}
              temporaryVisitKey={isTemporaryActive ? currentVisitKey : null}
              nextVisitKey={nextVisitKey}
              prevVisitKey={prevVisitKey}
              currentPhase={displayPhase}
              formalCurrentPhase={currentPhase}
              selectedHallMode={selectedHallId}
              onZoomChange={handleMapZoomChange}
              onCellClick={handleMapCellClick}
              appZoomLevel={appZoomLevel}
              hallDefinitions={hallDefinitions}
              rotationAngle={mapRotationAngle}
              onRotationAngleChange={onMapRotationAngleChange}
              allVisitKeys={allVisitKeys}
              currentPhaseIndex={displayPhaseIndex}
              formalCurrentPhaseIndex={currentPhaseIndex}
              currentRouteIndex={displayNavigatorIndex}
              formalCurrentRouteIndex={formalRouteIndex}
              recenterRevision={recenterRevision}
              onViewportSnapshotChange={handleMapViewportSnapshotChange}
              viewportRestoreRequest={mapViewportRestoreRequest}
              onViewportRestoreApplied={handleMapViewportRestoreApplied}
              numberCellOutlineStyle={numberCellOutlineStyle}
              mapCenteringMode={mapCenteringMode}
              precomputedVisitKeyCellMap={visitKeyCellMap}
              precomputedAllVisitCellCoords={precomputedAllVisitCellCoords}
              precomputedRouteSegments={precomputedRouteSegments}
              routeDiagnostics={routeDiagnostics}
            />
          </div>
        </div>
        <div
          className="w-1/2 flex flex-col overflow-y-auto overscroll-contain pb-20"
          data-testid="focus-mode-scroll-region"
        >
          <FocusModeHeader
            layoutMode={layoutMode}
            isMapVisible={isMapVisible}
            spaceInfo={spaceInfo}
            circleName={circleName}
            currentVisitCheckedCount={currentVisitCheckedCount}
            currentVisitTotalCount={currentVisitTotalCount}
            currentVisitPriceInfo={currentVisitPriceInfo}
            currentPhase={displayPhase}
            isSpaceAggregate={isSpaceAggregate}
            movementBasisPhase={movementBasisPhase}
            onPhaseChangeRequest={handlePhaseChangeRequest}
            currentVisitItems={currentVisitDisplayItems}
            onBulkStatusChange={handleBulkStatusChange}
            readOnly={isInspecting}
            nextVisitInfo={nextVisitInfo}
          />
          <FocusModeItemList
            itemListRef={itemListRef}
            layoutMode={layoutMode}
            isMapVisible={isMapVisible}
            currentVisitDisplayItems={currentVisitDisplayItems}
            prewarmedItems={prewarmedVisitItems}
            visitId={displayEntry?.id}
            prewarmedVisitId={prewarmedNavigatorEntry?.id}
            cachePreviousVisit={!isTemporaryActive && !isInspecting}
            blinkingPriceItemIds={blinkingPriceItemIds}
            blinkingLimitedMissingItemIds={blinkingLimitedMissingItemIds}
            onUpdateItem={handleCardUpdateItem}
            retainedItemIds={retainedFocusItemIds}
            onEditRequest={
              isInspecting
                ? undefined
                : onEditRequest
                  ? handleCardEditRequest
                  : undefined
            }
            onDeleteRequest={
              isInspecting
                ? undefined
                : onDeleteRequest
                  ? handleCardDeleteRequest
                  : undefined
            }
            onAddItem={
              onAddItem && !isInspecting ? openAddItemDialogFromList : undefined
            }
            getLatestItemById={getLatestItemById}
            onNotify={setNotification}
            purchaseStatusControlMode={purchaseStatusControlMode}
            skipLimitedPurchaseForSingleQuantity={
              skipLimitedPurchaseForSingleQuantity
            }
            readOnly={isInspecting}
            onLimitedPurchaseDefer={handleLimitedPurchaseDefer}
            onPostEventDistributionCheckRequest={handleCardPostEventCheck}
          />
        </div>
        <button
          onClick={handlePrev}
          className="fixed right-[calc(50%+16px)] top-1/2 transform -translate-y-1/2 w-12 h-12 bg-slate-600 hover:bg-slate-700 text-white rounded-full shadow-lg flex items-center justify-center text-xl z-40"
          title="前の訪問先"
          aria-label="前の訪問先へ移動"
        >
          ◀
        </button>
        <button
          onClick={handleNext}
          data-nav-right={`${splitMapNextRightPx}px`}
          className={`esp-layout-nav-right fixed top-1/2 h-12 w-12 -translate-y-1/2 transform rounded-full text-xl shadow-lg transition-[right] duration-200 ease-out flex items-center justify-center z-40 ${
            nextButtonBlockTone === "both" || nextButtonBlockTone === "price"
              ? "bg-red-700 hover:bg-red-800 text-white"
              : nextButtonBlockTone === "limited"
                ? "bg-orange-700 hover:bg-orange-800 text-white"
                : isNextButtonBlinking
                  ? "bg-green-700 hover:bg-green-800 text-white animate-attention-outline attention-outline-green"
                  : "bg-blue-600 hover:bg-blue-700 text-white"
          }`}
          title="次の訪問先"
          aria-label="次の訪問先へ移動"
        >
          ▶
        </button>
        <FocusModeFooterPortal
          layoutMode={layoutMode}
          phaseDisplayName={phaseDisplayName}
          currentPhaseIndex={currentPhaseIndex}
          currentPhaseVisitsLength={formalPhaseEntriesLength}
          currentVisitNumber={currentVisitNumber}
          totalVisits={totalVisits}
          purchasedCount={purchasedCount}
          executeItemsLength={executeItems.length}
          remainingCost={remainingCost}
          hasMapData={Boolean(currentMapData)}
          isMapVisible={isMapVisible}
          onToggleMapVisibility={toggleMapVisibility}
          onLayoutModeChange={onLayoutModeChange}
        />
        {phaseChangeDialogJSX}
        {temporaryMovementPhaseDialogJSX}
        {temporaryRemainingSpacesDialogJSX}
        {temporaryPromotionPhaseDialogJSX}
        {cellItemPopupJSX}
        {addItemDialogJSX}
        {limitedPurchaseDialogJSX}
        {postEventDistributionCheckDialogJSX}
      </div>
    );
  }
  return (
    <div
      ref={swipeContainerRef}
      data-layout-height={focusViewportHeight}
      data-testid="focus-mode-scroll-region"
      className="esp-layout-height relative min-h-0 overflow-y-auto overscroll-contain pb-20"
      data-focus-inspecting={isInspecting || undefined}
      onFocusCapture={resetDialogTouchGesture}
      onTouchStartCapture={resetDialogTouchGesture}
      onTouchEndCapture={resetDialogTouchGesture}
      onTouchCancelCapture={resetDialogTouchGesture}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {visibleNotificationJSX}
      <FocusModeHeader
        layoutMode={layoutMode}
        isMapVisible={isMapVisible}
        containerClassName={headerContainerClass}
        size="expanded"
        spaceInfo={spaceInfo}
        circleName={circleName}
        currentVisitCheckedCount={currentVisitCheckedCount}
        currentVisitTotalCount={currentVisitTotalCount}
        currentVisitPriceInfo={currentVisitPriceInfo}
        currentPhase={displayPhase}
        isSpaceAggregate={isSpaceAggregate}
        movementBasisPhase={movementBasisPhase}
        onPhaseChangeRequest={handlePhaseChangeRequest}
        currentVisitItems={currentVisitDisplayItems}
        onBulkStatusChange={handleBulkStatusChange}
        readOnly={isInspecting}
        nextVisitInfo={nextVisitInfo}
      />
      <FocusModeItemList
        itemListRef={itemListRef}
        layoutMode={layoutMode}
        isMapVisible={isMapVisible}
        containerClassName={itemListContainerClass}
        currentVisitDisplayItems={currentVisitDisplayItems}
        prewarmedItems={prewarmedVisitItems}
        visitId={displayEntry?.id}
        prewarmedVisitId={prewarmedNavigatorEntry?.id}
        cachePreviousVisit={!isTemporaryActive && !isInspecting}
        blinkingPriceItemIds={blinkingPriceItemIds}
        blinkingLimitedMissingItemIds={blinkingLimitedMissingItemIds}
        onUpdateItem={handleCardUpdateItem}
        retainedItemIds={retainedFocusItemIds}
        onEditRequest={
          isInspecting
            ? undefined
            : onEditRequest
              ? handleCardEditRequest
              : undefined
        }
        onDeleteRequest={
          isInspecting
            ? undefined
            : onDeleteRequest
              ? handleCardDeleteRequest
              : undefined
        }
        onAddItem={
          onAddItem && !isInspecting ? openAddItemDialogFromList : undefined
        }
        getLatestItemById={getLatestItemById}
        onNotify={setNotification}
        purchaseStatusControlMode={purchaseStatusControlMode}
        skipLimitedPurchaseForSingleQuantity={
          skipLimitedPurchaseForSingleQuantity
        }
        readOnly={isInspecting}
        onLimitedPurchaseDefer={handleLimitedPurchaseDefer}
        onPostEventDistributionCheckRequest={handleCardPostEventCheck}
      />
      {layoutMode === "pc" && (
        <>
          <button
            onClick={handlePrev}
            data-nav-left={`${navPrevLeftPx}px`}
            className="esp-layout-nav-left fixed top-1/2 h-14 w-14 -translate-y-1/2 transform rounded-full bg-slate-600 text-2xl text-white shadow-lg transition-[left] duration-200 ease-out flex items-center justify-center z-40 hover:bg-slate-700"
            title="前の訪問先"
            aria-label="前の訪問先へ移動"
          >
            ◀
          </button>
          <button
            onClick={handleNext}
            data-nav-right={`${navNextRightPx}px`}
            className={`esp-layout-nav-right fixed top-1/2 h-14 w-14 -translate-y-1/2 transform rounded-full text-2xl shadow-lg transition-[right] duration-200 ease-out flex items-center justify-center z-40 ${
              nextButtonBlockTone === "both" || nextButtonBlockTone === "price"
                ? "bg-red-700 hover:bg-red-800 text-white"
                : nextButtonBlockTone === "limited"
                  ? "bg-orange-700 hover:bg-orange-800 text-white"
                  : isNextButtonBlinking
                    ? "bg-green-700 hover:bg-green-800 text-white animate-attention-outline attention-outline-green"
                    : "bg-blue-600 hover:bg-blue-700 text-white"
            }`}
            title="次の訪問先"
            aria-label="次の訪問先へ移動"
          >
            ▶
          </button>
        </>
      )}
      <FocusModeFooterPortal
        layoutMode={layoutMode}
        phaseDisplayName={phaseDisplayName}
        currentPhaseIndex={currentPhaseIndex}
        currentPhaseVisitsLength={formalPhaseEntriesLength}
        currentVisitNumber={currentVisitNumber}
        totalVisits={totalVisits}
        purchasedCount={purchasedCount}
        executeItemsLength={executeItems.length}
        remainingCost={remainingCost}
        hasMapData={Boolean(currentMapData)}
        isMapVisible={isMapVisible}
        onToggleMapVisibility={toggleMapVisibility}
        onLayoutModeChange={onLayoutModeChange}
      />
      {phaseChangeDialogJSX}
      {temporaryMovementPhaseDialogJSX}
      {temporaryRemainingSpacesDialogJSX}
      {temporaryPromotionPhaseDialogJSX}
      {cellItemPopupJSX}
      {addItemDialogJSX}
      {limitedPurchaseDialogJSX}
      {postEventDistributionCheckDialogJSX}
      {resumeChoiceDialogJSX}
    </div>
  );
};
export default React.memo(FocusMode);

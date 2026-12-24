import { getHallIdForItem, parseGroupId } from "../../utils/hallGrouping";
import { useMapViewportSession } from "../../features/map/hooks/useMapViewportSession";
import React, {
  useState,
  useCallback,
  useMemo,
  useRef,
  useEffect,
  useLayoutEffect,
} from "react";
import {
  DayMapData,
  HallDefinition,
  HallRouteSettings,
  BlockDefinition,
  MapViewportState,
  RouteSegment,
} from "../../types/map";
import { ShoppingItem } from "../../types/item";
import MapCanvas from "./MapCanvas";
import MapRouteLayerCalculation, {
  type MapRouteLayerResult,
} from "./MapRouteLayerCalculation";
import CellItemsPopup from "./CellItemsPopup";
import { selectMapCellItems } from "./mapCellItems";
import { createLocationResolver } from "../../features/consistency/domain/membership";
import MapVisitListPanel from "./MapVisitListPanel";
import HallOrderPanel from "./HallOrderPanel";
import InsertPositionDialog, { InsertPosition } from "./InsertPositionDialog";
import type { SmartInsertMode } from "../../features/app-shell/types";
import { extractNumberFromItemNumber } from "../../xlsx/domain/itemNumber";
import {
  buildMapRouteExecuteItemIds,
  buildMapRouteVisitItemIds,
  normalizeMapRouteDayText,
  resolveMapRouteHallOrder,
} from "../../utils/mapRouteOrder";
import { isPointInPolygon } from "./HallDefinitionPanel";
import { isSameExecutionPlacementGroup } from "../../utils/executionPlacement";
import {
  isManualHallCompatibleForMapRoute,
  resolveMapRouteCellForItem,
} from "../../utils/hallGrouping";
import {
  resolveMapRoutePoints,
  type MapRoutePoint,
} from "../../utils/mapRoutePoints";
import { useRouteCalculation } from "../../features/map/routing/useRouteCalculation";
import { buildSelectedHallRouteMapData } from "../../utils/mapRouteMapData";
import { createRouteInsertMapSnapshots } from "./mapViewRouteCalculations";
import {
  MAP_ROUTE_INSERT_AFTER_LABEL,
  MAP_ROUTE_INSERT_BEFORE_LABEL,
  MAP_ROUTE_INSERT_HINT_TEXT,
  MAP_ROUTE_INSERT_SIDE_CANCEL_LABEL,
  findMapSmartInsertSideAnchor,
  mapRouteInsertSideCandidateLabel,
  mapRouteInsertSideHintText,
  mapRouteInsertSideText,
  mapRouteInsertVisitLabel,
  validateMapSmartInsert,
  createNearbyVisitSelector,
} from "../../utils/mapSmartInsert";
import type { MapRouteHitResult } from "../../utils/mapRouteHitTest";
import {
  expandSameSpacePriorityItemIds,
  type ExecuteInsertedItemIds,
} from "../../features/events/itemOps";
import {
  buildRouteDiagnostics,
  hasRouteDiagnosticIssue,
} from "../../utils/routeDiagnostics";
import RouteDiagnosticsOverlay from "./RouteDiagnosticsOverlay";
import {
  EXECUTION_VISIT_MERGE_NOTICE,
  buildExecutionVisitProjectionKey,
} from "../../utils/visitProjection";

import {
  useMapPopupSession,
  type MapPopupSession,
} from "../../features/map/hooks/useMapPopupSession";

// スマート挿入（プレビュー方式）の通知と拒否の理由。文言は「マップ」方式の検査
// （validateMapSmartInsert）と、マップ方式の位置指定追加の失敗表示にそろえる。
const LIST_END_HALL_ORDER_NOTICE =
  "ホール順の規則により、追加対象と同じホール・優先度の末尾へ追加しました。";
const PREVIEW_INSERT_GROUP_MISMATCH_MESSAGE =
  "選択した位置は追加対象とホールまたは優先度が異なります。別の挿入位置を選んでください。";
const PREVIEW_INSERT_UNAVAILABLE_MESSAGE =
  "位置指定追加が現在利用できません。キャンセルして最新の状態からやり直してください。";

const normalizeDisplayText = (value: string | null | undefined): string => {
  return (value || "").replace(/\u3000/g, " ").trim();
};

const extractDayNameFromMapName = (mapName: string): string => {
  const normalizedMapName = normalizeDisplayText(mapName);
  const dayMatch = normalizedMapName.match(/^(.+)マップ$/);
  return dayMatch ? normalizeDisplayText(dayMatch[1]) : "";
};

type RouteInsertAnchorCandidate = {
  itemId: string;
  order: number;
  label: string;
};

type PendingHallVisitEntry = {
  itemId: string;
  hallId: string | null;
};

type MapRouteInsertPendingState = {
  session: MapPopupSession;
  itemIds: string[];
  representativeItem: ShoppingItem;
  existingRoutePointsAtStart: MapRoutePoint[];
  existingRouteSegmentsAtStart: RouteSegment[];
  canvasMapDataAtStart: DayMapData;
  routeInsertMissMapDataAtStart: DayMapData;
  pendingMapPoints: MapRoutePoint[];
  validationPoints: MapRoutePoint[];
  pendingHallVisitEntries: PendingHallVisitEntry[];
  message: string;
  errorMessage: string | null;
  duplicateCandidates: RouteInsertAnchorCandidate[];
  /**
   * 番号を押したときに、前か後かを聞く訪問先（追加対象と同じホール・優先度の、
   * 順路でいちばん先の訪問先）。ほかの番号は、押すとすぐ後へ入る。
   */
  sideAnchorItemId: string | null;
  /** 前か後かを聞いている訪問先。聞いていないときは null。 */
  sideQuestion: { itemId: string; label: string } | null;
} | null;

interface MapViewProps {
  mapData: DayMapData;
  mapName: string;
  operationScope: string;
  viewportScope?: string;
  eventDate?: string;
  items: ShoppingItem[];
  executeModeItemIds: string[];
  routeHallOrder?: string[];
  onAddToExecuteList: (itemId: string) => string[] | void;
  onRemoveFromExecuteList: (itemId: string) => string[] | void;
  onMoveToFirst: (itemId: string) => void;
  onMoveToLast: (itemId: string) => void;
  onUpdateItem?: (item: ShoppingItem, baseline?: ShoppingItem) => void;
  onUpdateItemPriority?: (
    itemId: string,
    level: "none" | "priority" | "highest",
  ) => void;
  onUpdateHallOrderForPriorityChange?: (
    itemId: string,
    newLevel: "none" | "priority" | "highest",
    oldLevel: "none" | "priority" | "highest",
  ) => void;
  onDeleteItem?: (itemId: string) => void;
  onEditRequest?: (item: ShoppingItem) => void;
  onAddNewItem?: (eventDate: string, block: string, number: string) => void;
  onAddItem?: (
    item: Omit<ShoppingItem, "id"> & {
      purchaseStatus?: import("../../types/item").PurchaseStatus;
    },
    options?: import("../../types/focus").FocusModeAddItemOptions,
  ) => void;
  onAddToExecuteListAtPosition?: (
    itemId: string,
    referenceItemId: string,
    position: "before" | "after",
  ) => string[] | boolean;
  onBatchAddToExecuteList?: (itemIds: string[]) => string[] | void;
  onBatchAddToExecuteListAtPosition?: (
    itemIds: string[],
    referenceItemId: string,
    position: "before" | "after",
  ) => string[] | boolean;
  onBatchRemoveFromExecuteList?: (itemIds: string[]) => string[] | void;

  halls: HallDefinition[];
  hallRouteSettings: HallRouteSettings;
  onUpdateHallRouteSettings: (settings: HallRouteSettings) => void;
  onReorderExecuteList?: (hallOrder: string[]) => void;

  vertexSelectionMode?: {
    clickedVertices: { row: number; col: number }[];
  } | null;

  cellSelectionMode?: {
    type: string;
    clickedCells: { row: number; col: number }[];
  } | null;

  highlightedCell?: { row: number; col: number } | null;

  externalSelectedHallId?: string;
  onSelectedHallIdChange?: (hallId: string) => void;
  externalIsRouteVisible?: boolean;
  onRouteVisibleChange?: (visible: boolean) => void;
  externalIsHallOrderOpen?: boolean;
  onHallOrderOpenChange?: (open: boolean) => void;
  hideInternalControls?: boolean;
  smartInsertEnabled?: boolean;
  smartInsertMode?: SmartInsertMode;
  rotationAngle?: number;
  onRotationAngleChange?: (newAngle: number) => void;
  selectionGuideOptions?: {
    showGrid: boolean;
    showRuler: boolean;
  };
  initialViewport?: MapViewportState;
  onViewportChange?: (viewport: MapViewportState) => void;
  numberCellOutlineStyle?: import("../../types/map").NumberCellOutlineStyle;
  /** 共有: 他のメンバーの実行リストにある品目の印（地図の cell と、cell の一覧の行へ出す）。 */
  memberPlacements?:
    | import("../../app/ports/MemberPlacementPort").ExternalMemberPlacements
    | null;
  /** 印の計算で「自分の実行リスト」として扱う品目（他のメンバーの回る順番を表示している間も自分のもの）。 */
  memberPlacementOwnItemIds?: readonly string[];
  /**
   * 描いている回る順番の一覧（表示のみ）を開く。値は一覧の見出しで、null なら開かない。
   * 共有で、他の参加者の回る順番を表示している間に使う。
   */
  visitListHeading?: string | null;
  /** その一覧の見出しの下に出す説明（件数、最後に更新された時刻など）。 */
  visitListNote?: string;
  onVisitListClose?: () => void;
  /**
   * 共有: 全員の回る順番を一度に描く（SHR-ROUTE-010）。この地図の経路（`executeModeItemIds`。
   * 自分のもの）を `self` の描き方で、`others` の経路を一緒に描く。`others` には、経路がまだ
   * 無い人も、空の実行リストで入れる（線をずらす位置を、人ごとに固定するため）。
   */
  routeLayers?: {
    readonly self: { readonly color: string; readonly mark: string };
    readonly others: readonly {
      readonly ownerId: string;
      readonly color: string;
      readonly mark: string;
      readonly pattern: number;
      readonly executeItemIds: readonly string[];
      readonly hallOrder: readonly string[];
    }[];
  } | null;
}

const NO_ROUTE_LAYER_RESULTS: ReadonlyMap<string, MapRouteLayerResult> =
  new Map();

const MapView: React.FC<MapViewProps> = ({
  mapData,
  mapName,
  operationScope,
  viewportScope = operationScope,
  eventDate,
  items,
  executeModeItemIds,
  routeHallOrder,
  onAddToExecuteList,
  onRemoveFromExecuteList,
  onMoveToFirst: _onMoveToFirst,
  onMoveToLast: _onMoveToLast,
  onUpdateItem,
  onUpdateItemPriority,
  onUpdateHallOrderForPriorityChange,
  onDeleteItem,
  onEditRequest,
  onAddItem,
  onAddToExecuteListAtPosition,
  onBatchAddToExecuteList,
  onBatchAddToExecuteListAtPosition,
  onBatchRemoveFromExecuteList,
  halls,
  hallRouteSettings,
  onUpdateHallRouteSettings,
  onReorderExecuteList,
  vertexSelectionMode,
  cellSelectionMode,
  highlightedCell,
  externalSelectedHallId,
  onSelectedHallIdChange,
  externalIsRouteVisible,
  onRouteVisibleChange,
  externalIsHallOrderOpen,
  onHallOrderOpenChange,
  hideInternalControls = false,
  smartInsertEnabled = true,
  smartInsertMode = "map",
  rotationAngle = 0,
  onRotationAngleChange,
  selectionGuideOptions,
  initialViewport,
  onViewportChange,
  numberCellOutlineStyle = "rounded",
  memberPlacements = null,
  memberPlacementOwnItemIds,
  visitListHeading = null,
  visitListNote,
  onVisitListClose,
  routeLayers = null,
}) => {
  const { begin, isCurrent, isVisible, transfer, invalidate } =
    useMapPopupSession(operationScope);
  void _onMoveToFirst;
  void _onMoveToLast;

  const {
    zoomLevel,
    zoomPublication,
    zoomLevelRef,
    canvasOffsetRef,
    setZoomLevel,
  } = useMapViewportSession(
    viewportScope,
    initialViewport,
    onViewportChange,
    mapData,
  );
  const [fitContentRequest, setFitContentRequest] = useState(0);
  const [internalIsRouteVisible, setInternalIsRouteVisible] = useState(true);
  const [visitMergeNotice, setVisitMergeNotice] = useState<string | null>(null);
  const [visitMergeNoticeRevision, setVisitMergeNoticeRevision] = useState(0);
  const [isVisitListOpen, setIsVisitListOpen] = useState(false);
  const [internalIsHallOrderOpen, setInternalIsHallOrderOpen] = useState(false);
  const [internalSelectedHallId, setInternalSelectedHallId] =
    useState<string>("all");

  const [insertDialogState, setInsertDialogState] = useState<{
    isOpen: boolean;
    item: ShoppingItem | null;
    session?: MapPopupSession;
    /** 選んだ位置へ挿入できなかった理由（プレビュー方式）。 */
    error?: string;
  }>({ isOpen: false, item: null });

  const [batchInsertPendingIds, setBatchInsertPendingIds] = useState<
    string[] | null
  >(null);
  const [mapRouteInsertPending, setMapRouteInsertPending] =
    useState<MapRouteInsertPendingState>(null);
  const mapRouteInsertPendingRef = useRef<MapRouteInsertPendingState>(null);

  useEffect(() => {
    mapRouteInsertPendingRef.current = mapRouteInsertPending;
  }, [mapRouteInsertPending]);

  const requestedHallId = externalSelectedHallId ?? internalSelectedHallId;
  const selectedHallId = useMemo(
    () =>
      requestedHallId === "all" ||
      halls.some((hall) => hall.id === requestedHallId)
        ? requestedHallId
        : "all",
    [halls, requestedHallId],
  );
  const setSelectedHallId = onSelectedHallIdChange || setInternalSelectedHallId;
  useLayoutEffect(() => {
    if (selectedHallId !== requestedHallId) setSelectedHallId(selectedHallId);
  }, [requestedHallId, selectedHallId, setSelectedHallId]);
  const isRouteVisible =
    externalIsRouteVisible !== undefined
      ? externalIsRouteVisible
      : internalIsRouteVisible;
  const setIsRouteVisible = onRouteVisibleChange || setInternalIsRouteVisible;
  const isHallOrderOpen =
    externalIsHallOrderOpen !== undefined
      ? externalIsHallOrderOpen
      : internalIsHallOrderOpen;
  const setIsHallOrderOpen =
    onHallOrderOpenChange || setInternalIsHallOrderOpen;

  const [popupState, setPopupState] = useState<{
    isOpen: boolean;
    row: number;
    col: number;
    blockName: string;
    number: number;
    session: MapPopupSession | null;
    eventDate: string;
  }>({
    isOpen: false,
    row: 0,
    col: 0,
    blockName: "",
    number: 0,
    session: null,
    eventDate: "",
  });

  const executeModeItemIdsSet = useMemo(
    () => new Set(executeModeItemIds),
    [executeModeItemIds],
  );
  const itemsById = useMemo(() => {
    const indexedItems = new Map<string, ShoppingItem>();
    for (const item of items) {
      // Array.findと同じく、重複IDがあっても先頭のアイテムを優先する。
      if (!indexedItems.has(item.id)) indexedItems.set(item.id, item);
    }
    return indexedItems;
  }, [items]);
  const mapDayName = useMemo(
    () => normalizeDisplayText(eventDate ?? extractDayNameFromMapName(mapName)),
    [mapName, eventDate],
  );

  const getHallCandidatesForItem = useCallback(
    (item: ShoppingItem): Set<string> => {
      const hallId = getHallIdForItem(item, mapData, halls, items);
      return new Set(hallId === null ? [] : [hallId]);
    },
    [mapData, halls, items],
  );

  const isItemInHall = useCallback(
    (item: ShoppingItem, hallId: string): boolean => {
      return getHallCandidatesForItem(item).has(hallId);
    },
    [getHallCandidatesForItem],
  );

  const getItemHallId = useCallback(
    (item: ShoppingItem): string | null =>
      getHallIdForItem(item, mapData, halls, items),
    [mapData, halls, items],
  );

  const getItemCountInHall = useCallback(
    (groupId: string): number => {
      const { hallId, priority } = parseGroupId(groupId);

      return executeModeItemIds.filter((itemId) => {
        const item = itemsById.get(itemId);
        if (!item) return false;

        const belongsToHall =
          hallId === null
            ? getItemHallId(item) === null
            : isItemInHall(item, hallId);
        if (!belongsToHall) return false;

        const itemPriority = item.priorityLevel || "none";
        return itemPriority === priority;
      }).length;
    },
    [executeModeItemIds, itemsById, getItemHallId, isItemInHall],
  );

  const getHallTotalExecuteCount = useCallback(
    (hallId: string): number => {
      return executeModeItemIds.filter((itemId) => {
        const item = itemsById.get(itemId);
        if (!item) return false;

        return isItemInHall(item, hallId);
      }).length;
    },
    [executeModeItemIds, itemsById, isItemInHall],
  );

  const getTotalItemCountInHall = useCallback(
    (hallId: string): number => {
      return items.filter((item) => {
        if (mapDayName && normalizeDisplayText(item.eventDate) !== mapDayName)
          return false;
        return isItemInHall(item, hallId);
      }).length;
    },
    [items, mapDayName, isItemInHall],
  );

  // Filter display map data to the selected hall while preserving display compatibility.
  const filteredMapData = useMemo(() => {
    if (selectedHallId === "all" || halls.length === 0) {
      return mapData;
    }

    const selectedHall = halls.find((h) => h.id === selectedHallId);
    if (!selectedHall || selectedHall.vertices.length < 4) {
      return mapData;
    }

    const filteredCells = mapData.cells.filter((cell) => {
      return isPointInPolygon(cell.row, cell.col, selectedHall.vertices);
    });
    const filteredBlocks = mapData.blocks.map((block) => {
      const filteredNumberCells = block.numberCells.filter((nc) => {
        return isPointInPolygon(nc.row, nc.col, selectedHall.vertices);
      });

      return {
        ...block,
        numberCells:
          filteredNumberCells.length > 0
            ? filteredNumberCells
            : block.numberCells,
      };
    });

    let minRow = Infinity,
      maxRow = 0,
      minCol = Infinity,
      maxCol = 0;
    filteredCells.forEach((cell) => {
      minRow = Math.min(minRow, cell.row);
      maxRow = Math.max(maxRow, cell.row);
      minCol = Math.min(minCol, cell.col);
      maxCol = Math.max(maxCol, cell.col);
    });

    return {
      ...mapData,
      cells: filteredCells,
      blocks: filteredBlocks,
      maxRow: maxRow > 0 ? maxRow : mapData.maxRow,
      maxCol: maxCol > 0 ? maxCol : mapData.maxCol,
    };
  }, [mapData, selectedHallId, halls]);

  const filteredItems = useMemo(() => {
    if (selectedHallId === "all" || halls.length === 0) {
      return items;
    }

    return items.filter((item) => isItemInHall(item, selectedHallId));
  }, [items, selectedHallId, halls, isItemInHall]);

  const filteredExecuteModeItemIds = useMemo(() => {
    if (selectedHallId === "all" || halls.length === 0) {
      return executeModeItemIds;
    }

    return executeModeItemIds.filter((itemId) => {
      const item = itemsById.get(itemId);
      if (!item) return false;
      return isItemInHall(item, selectedHallId);
    });
  }, [executeModeItemIds, itemsById, selectedHallId, halls, isItemInHall]);

  const effectiveRouteHallOrder = useMemo(
    () => resolveMapRouteHallOrder(routeHallOrder, hallRouteSettings.hallOrder),
    [routeHallOrder, hallRouteSettings.hallOrder],
  );

  const selectedHallRouteMapData = useMemo(() => {
    if (selectedHallId === "all" || halls.length === 0) return null;
    return buildSelectedHallRouteMapData(
      mapData,
      halls.find((hall) => hall.id === selectedHallId),
    );
  }, [mapData, selectedHallId, halls]);

  const strictFilteredMapData =
    selectedHallRouteMapData?.strictFilteredMapData ?? null;
  const hallConstrainedPathfindingMapData =
    selectedHallRouteMapData?.hallConstrainedPathfindingMapData ?? null;
  const selectedHallRoutePathConstraint =
    selectedHallRouteMapData?.routePathConstraint ?? undefined;
  const hasValidSelectedHallRouteContext =
    selectedHallId === "all" ||
    halls.length === 0 ||
    selectedHallRouteMapData !== null;

  const routeResolutionMapData =
    selectedHallId === "all" || halls.length === 0
      ? mapData
      : strictFilteredMapData;

  const displayRouteExecuteModeItemIds = useMemo(() => {
    return buildMapRouteExecuteItemIds({
      executeModeItemIds: filteredExecuteModeItemIds,
      items: filteredItems,
      mapData: filteredMapData,
      hallDefinitions: halls,
      hallOrder: effectiveRouteHallOrder,
      dayName: mapDayName || normalizeDisplayText(mapName),
    });
  }, [
    filteredExecuteModeItemIds,
    filteredItems,
    filteredMapData,
    halls,
    effectiveRouteHallOrder,
    mapDayName,
    mapName,
  ]);

  const displayRouteVisitItemIds = useMemo(() => {
    return buildMapRouteVisitItemIds({
      executeModeItemIds: filteredExecuteModeItemIds,
      items: filteredItems,
      mapData: filteredMapData,
      hallDefinitions: halls,
      hallOrder: effectiveRouteHallOrder,
      dayName: mapDayName || normalizeDisplayText(mapName),
    });
  }, [
    filteredExecuteModeItemIds,
    filteredItems,
    filteredMapData,
    halls,
    effectiveRouteHallOrder,
    mapDayName,
    mapName,
  ]);

  const mapRouteResolutionItems = useMemo(() => {
    const normalizedDayName = normalizeMapRouteDayText(
      mapDayName || normalizeDisplayText(mapName),
    );
    return items.filter(
      (item) => normalizeMapRouteDayText(item.eventDate) === normalizedDayName,
    );
  }, [items, mapDayName, mapName]);

  const mapRouteExecuteCandidateItemIds = useMemo(() => {
    if (selectedHallId === "all" || halls.length === 0)
      return executeModeItemIds;
    if (!routeResolutionMapData) return [];

    const itemsById = new Map(
      mapRouteResolutionItems.map((item) => [item.id, item]),
    );
    return executeModeItemIds.filter((itemId) => {
      const item = itemsById.get(itemId);
      if (!item) return false;
      if (
        !isManualHallCompatibleForMapRoute({
          item,
          hallDefinitions: halls,
          selectedHallId,
        })
      ) {
        return false;
      }
      return (
        resolveMapRouteCellForItem({
          mapData: routeResolutionMapData,
          item,
          requireCellInMap: true,
        }) !== null
      );
    });
  }, [
    executeModeItemIds,
    mapRouteResolutionItems,
    routeResolutionMapData,
    selectedHallId,
    halls,
  ]);

  const mapInsertRouteExecuteModeItemIds = useMemo(() => {
    if (!hasValidSelectedHallRouteContext) return [];
    return buildMapRouteExecuteItemIds({
      executeModeItemIds: mapRouteExecuteCandidateItemIds,
      items: mapRouteResolutionItems,
      mapData:
        selectedHallId === "all" || halls.length === 0
          ? mapData
          : strictFilteredMapData,
      hallDefinitions: halls,
      hallOrder: effectiveRouteHallOrder,
      dayName: mapDayName || normalizeDisplayText(mapName),
      selectedHallId,
    });
  }, [
    hasValidSelectedHallRouteContext,
    mapRouteExecuteCandidateItemIds,
    mapRouteResolutionItems,
    selectedHallId,
    halls,
    mapData,
    strictFilteredMapData,
    effectiveRouteHallOrder,
    mapDayName,
    mapName,
  ]);

  const displayRoutePointsResult = useMemo(
    () =>
      resolveMapRoutePoints({
        itemIds: displayRouteExecuteModeItemIds,
        items: filteredItems,
        mapData: filteredMapData,
        hallDefinitions: halls,
        dayName: mapDayName || normalizeDisplayText(mapName),
        selectedHallId,
        requireCellInMap: false,
        respectManualHallMismatch: false,
      }),
    [
      displayRouteExecuteModeItemIds,
      filteredItems,
      filteredMapData,
      halls,
      mapDayName,
      mapName,
      selectedHallId,
    ],
  );
  const displayRoutePoints = displayRoutePointsResult.routePoints;

  const mapInsertRoutePointsResult = useMemo(() => {
    if (!routeResolutionMapData) {
      return {
        routePoints: [],
        missingItemIds: mapInsertRouteExecuteModeItemIds,
      };
    }
    return resolveMapRoutePoints({
      itemIds: mapInsertRouteExecuteModeItemIds,
      items: mapRouteResolutionItems,
      mapData: routeResolutionMapData,
      hallDefinitions: halls,
      dayName: mapDayName || normalizeDisplayText(mapName),
      selectedHallId,
      requireCellInMap: selectedHallId !== "all" && halls.length > 0,
      respectManualHallMismatch: true,
    });
  }, [
    routeResolutionMapData,
    mapInsertRouteExecuteModeItemIds,
    mapRouteResolutionItems,
    halls,
    mapDayName,
    mapName,
    selectedHallId,
  ]);
  const mapInsertRoutePoints = mapInsertRoutePointsResult.routePoints;

  const displayRoutePathfindingMapData =
    selectedHallId === "all" || halls.length === 0 ? mapData : filteredMapData;
  const mapInsertRoutePathfindingMapData =
    selectedHallId === "all" || halls.length === 0
      ? mapData
      : hallConstrainedPathfindingMapData;
  const mapInsertRoutePathConstraint =
    selectedHallId === "all" || halls.length === 0
      ? undefined
      : selectedHallRoutePathConstraint;
  const includeDisplayRoute =
    isRouteVisible && (halls.length === 0 || selectedHallId !== "all");
  const selectNearbyVisits = useMemo(
    () => createNearbyVisitSelector(mapData),
    [mapData],
  );

  // Keep the full preview order independent of the selected hall.
  const insertDialogVisitItemIds = useMemo(() => {
    if (!insertDialogState.isOpen || smartInsertMode !== "preview") return [];
    return buildMapRouteVisitItemIds({
      executeModeItemIds,
      items,
      mapData,
      hallDefinitions: halls,
      hallOrder: effectiveRouteHallOrder,
      dayName: mapDayName || normalizeDisplayText(mapName),
    });
  }, [
    insertDialogState.isOpen,
    smartInsertMode,
    executeModeItemIds,
    items,
    mapData,
    halls,
    effectiveRouteHallOrder,
    mapDayName,
    mapName,
  ]);

  const includeMapInsertRoute = smartInsertEnabled && smartInsertMode === "map";
  const routeCalculation = useRouteCalculation({
    kind: "pair",
    params: {
      displayMapData: displayRoutePathfindingMapData,
      displayRoutePoints,
      mapInsertMapData: mapInsertRoutePathfindingMapData,
      mapInsertRoutePoints,
      includeDisplayRoute,
      includeMapInsertRoute,
    },
    constraint: mapInsertRoutePathConstraint?.definition,
  });
  const { displayRouteSegments, mapInsertRouteSegments, displayRouteState } =
    routeCalculation.result;
  const routeDiagnostics = useMemo(
    () =>
      buildRouteDiagnostics({
        missingItemIds: displayRoutePointsResult.missingItemIds,
        items: filteredItems,
        validLocationCount: displayRoutePoints.length,
        routeUnreachable: displayRouteState === "unreachable",
      }),
    [
      displayRoutePoints.length,
      displayRoutePointsResult.missingItemIds,
      displayRouteState,
      filteredItems,
    ],
  );

  const isCellInBlock = useCallback(
    (row: number, col: number, block: BlockDefinition): boolean => {
      if (block.cellGroups && block.cellGroups.length > 0) {
        return block.cellGroups.some((group) => {
          if (group.type === "range") {
            return (
              row >= (group.startRow || 0) &&
              row <= (group.endRow || 0) &&
              col >= (group.startCol || 0) &&
              col <= (group.endCol || 0)
            );
          } else if (group.type === "individual" && group.cells) {
            return group.cells.some((c) => c.row === row && c.col === col);
          }
          return false;
        });
      }

      return (
        row >= block.startRow &&
        row <= block.endRow &&
        col >= block.startCol &&
        col <= block.endCol
      );
    },
    [],
  );

  const handleCellClick = useCallback(
    (row: number, col: number, matchingItems: ShoppingItem[]) => {
      if (vertexSelectionMode || cellSelectionMode) return;

      let foundBlock: { name: string; number: number } | null = null;

      let resolvedRow = row;
      let resolvedCol = col;
      for (const merge of mapData.mergedCells) {
        if (
          row >= merge.startRow &&
          row <= merge.endRow &&
          col >= merge.startCol &&
          col <= merge.endCol
        ) {
          resolvedRow = merge.startRow;
          resolvedCol = merge.startCol;
          break;
        }
      }

      for (const block of mapData.blocks) {
        if (isCellInBlock(resolvedRow, resolvedCol, block)) {
          if (
            block.nameCells &&
            block.nameCells.some(
              (nc) => nc.row === resolvedRow && nc.col === resolvedCol,
            )
          ) {
            continue;
          }

          const numberCell = block.numberCells.find(
            (nc) => nc.row === resolvedRow && nc.col === resolvedCol,
          );
          if (numberCell) {
            foundBlock = { name: block.name, number: numberCell.value };
            break;
          }

          if (!foundBlock) {
            const cell = mapData.cells.find(
              (c) => c.row === resolvedRow && c.col === resolvedCol,
            );

            if (cell && cell.value !== null && cell.value !== undefined) {
              const cellValue = String(cell.value).trim();
              if (cellValue === block.name) continue;
              const numMatch = cellValue.match(/^(\d+)/);
              if (numMatch) {
                foundBlock = {
                  name: block.name,
                  number: parseInt(numMatch[1], 10),
                };
                break;
              }
            }
          }
        }
      }

      if (!foundBlock && matchingItems.length === 0) return;

      const session = begin(operationScope);
      if (!session) return;
      mapRouteInsertPendingRef.current = null;
      setMapRouteInsertPending(null);
      setInsertDialogState({ isOpen: false, item: null });
      setBatchInsertPendingIds(null);
      setWaitingRouteInsert(null);
      if (foundBlock) {
        setPopupState({
          session,
          eventDate: eventDate ?? mapDayName,
          isOpen: true,
          row,
          col,
          blockName: foundBlock.name,
          number: foundBlock.number,
        });
      } else if (matchingItems.length > 0) {
        const firstItem = matchingItems[0];
        const numStr = extractNumberFromItemNumber(firstItem.number);
        const numValue = numStr ? parseInt(numStr, 10) : 0;

        setPopupState({
          session,
          eventDate: eventDate ?? mapDayName,
          isOpen: true,
          row,
          col,
          blockName: firstItem.block,
          number: numValue,
        });
      }
    },
    [
      mapData.blocks,
      mapData.cells,
      mapData.mergedCells,
      vertexSelectionMode,
      cellSelectionMode,
      isCellInBlock,
      begin,
      operationScope,
      eventDate,
      mapDayName,
    ],
  );

  const handleClosePopup = useCallback(
    (session: MapPopupSession | null) => {
      if (!session) return;
      if (isCurrent(session, "popup")) invalidate(session);
      else if (!isCurrent(session, "relay")) return;
      setPopupState((prev) =>
        prev.session?.id === session.id ? { ...prev, isOpen: false } : prev,
      );
    },
    [isCurrent, invalidate],
  );

  const normalizeInsertedItemIds = useCallback(
    (
      result: string[] | boolean | void,
      fallbackIds: string[],
    ): string[] | null => {
      if (Array.isArray(result)) {
        const annotatedResult = result as ExecuteInsertedItemIds;
        if (
          annotatedResult.placement === "merged-into-existing-visit" ||
          annotatedResult.placement === "mixed"
        ) {
          setVisitMergeNotice(EXECUTION_VISIT_MERGE_NOTICE);
          setVisitMergeNoticeRevision((previous) => previous + 1);
        }
        return result.length > 0 ? result : null;
      }
      if (result === false) return null;
      return fallbackIds;
    },
    [],
  );

  useEffect(() => {
    if (!visitMergeNotice) return;
    const timeoutId = window.setTimeout(() => setVisitMergeNotice(null), 5000);
    return () => window.clearTimeout(timeoutId);
  }, [visitMergeNotice, visitMergeNoticeRevision]);

  // 「リスト末尾に追加」を通常の追加で成立させた場合、反映後の実行列で
  // 追加した品目が末尾に無ければ、ホール順の規則で入った位置であることを知らせる。
  const listEndPlacementCheckRef = useRef<{
    itemIds: string[];
    base: readonly string[];
  } | null>(null);
  const checkListEndPlacement = useCallback(
    (insertedIds: string[]) => {
      const placement = (insertedIds as ExecuteInsertedItemIds).placement;
      // 既存の訪問先へ合流した場合は、合流の通知が位置を説明する。
      if (placement === "merged-into-existing-visit" || placement === "mixed")
        return;
      listEndPlacementCheckRef.current = {
        itemIds: [...insertedIds],
        base: executeModeItemIds,
      };
    },
    [executeModeItemIds],
  );
  useEffect(() => {
    const check = listEndPlacementCheckRef.current;
    if (!check || check.base === executeModeItemIds) return;
    listEndPlacementCheckRef.current = null;
    if (!check.itemIds.every((id) => executeModeItemIds.includes(id))) return;
    const tail = new Set(executeModeItemIds.slice(-check.itemIds.length));
    if (check.itemIds.every((id) => tail.has(id))) return;
    setVisitMergeNotice(LIST_END_HALL_ORDER_NOTICE);
    setVisitMergeNoticeRevision((previous) => previous + 1);
  }, [executeModeItemIds]);

  const normalizeAffectedItemIds = useCallback(
    (result: string[] | void, fallbackIds: string[]): string[] => {
      if (Array.isArray(result)) return result.length > 0 ? result : [];
      return fallbackIds;
    },
    [],
  );

  const expandUninsertedMapSiblingIds = useCallback(
    (itemIds: string[]): string[] => {
      const dayName = mapDayName || normalizeDisplayText(mapName);
      return expandSameSpacePriorityItemIds(itemIds, items, {
        dayName,
        excludedIds: new Set(executeModeItemIds),
        excludeSeedIdsFromSiblingExpansion: true,
      });
    },
    [executeModeItemIds, items, mapDayName, mapName],
  );

  const batchAddToHallVisitList = useCallback(
    (itemIds: string[]) => {
      const updatedHallVisitLists = [...hallRouteSettings.hallVisitLists];
      for (const itemId of itemIds) {
        const item = itemsById.get(itemId);
        if (!item) continue;
        const hallId = getItemHallId(item);
        if (!hallId) continue;
        const hallListIndex = updatedHallVisitLists.findIndex(
          (l) => l.hallId === hallId,
        );
        if (hallListIndex >= 0) {
          if (!updatedHallVisitLists[hallListIndex].itemIds.includes(itemId)) {
            updatedHallVisitLists[hallListIndex] = {
              ...updatedHallVisitLists[hallListIndex],
              itemIds: [
                ...updatedHallVisitLists[hallListIndex].itemIds,
                itemId,
              ],
            };
          }
        } else {
          updatedHallVisitLists.push({ hallId, itemIds: [itemId] });
        }
      }
      onUpdateHallRouteSettings({
        ...hallRouteSettings,
        hallVisitLists: updatedHallVisitLists,
      });
    },
    [itemsById, getItemHallId, hallRouteSettings, onUpdateHallRouteSettings],
  );

  const hallRouteSettingsRef = useRef(hallRouteSettings);
  useEffect(() => {
    hallRouteSettingsRef.current = hallRouteSettings;
  }, [hallRouteSettings]);

  const applyPendingHallVisitEntries = useCallback(
    (entries: PendingHallVisitEntry[]) => {
      const latestHallRouteSettings = hallRouteSettingsRef.current;
      const updatedHallVisitLists = [...latestHallRouteSettings.hallVisitLists];

      for (const { itemId, hallId } of entries) {
        if (!hallId) continue;
        const hallListIndex = updatedHallVisitLists.findIndex(
          (list) => list.hallId === hallId,
        );
        if (hallListIndex >= 0) {
          if (!updatedHallVisitLists[hallListIndex].itemIds.includes(itemId)) {
            updatedHallVisitLists[hallListIndex] = {
              ...updatedHallVisitLists[hallListIndex],
              itemIds: [
                ...updatedHallVisitLists[hallListIndex].itemIds,
                itemId,
              ],
            };
          }
        } else {
          updatedHallVisitLists.push({ hallId, itemIds: [itemId] });
        }
      }

      onUpdateHallRouteSettings({
        ...latestHallRouteSettings,
        hallVisitLists: updatedHallVisitLists,
      });
    },
    [onUpdateHallRouteSettings],
  );

  const [waitingRouteInsert, setWaitingRouteInsert] = useState<{
    itemIds: string[];
    item: ShoppingItem;
    key: string;
    session: MapPopupSession;
  } | null>(null);

  useLayoutEffect(() => {
    mapRouteInsertPendingRef.current = null;
    setMapRouteInsertPending(null);
    setInsertDialogState((prev) =>
      prev.isOpen || prev.item ? { isOpen: false, item: null } : prev,
    );
    setBatchInsertPendingIds(null);
    setWaitingRouteInsert(null);
    setPopupState((prev) =>
      prev.isOpen || prev.session
        ? { ...prev, isOpen: false, session: null, items: [] }
        : prev,
    );
  }, [operationScope]);
  const tryStartMapRouteInsertSelection = useCallback(
    (
      itemIds: string[],
      representativeItem: ShoppingItem,
      session: MapPopupSession,
    ): boolean => {
      if (!isCurrent(session, "popup") && !isCurrent(session, "relay"))
        return true;
      if (vertexSelectionMode || cellSelectionMode) return false;
      if (routeCalculation.pending) {
        if (!transfer(session)) return true;
        setPopupState((prev) => ({ ...prev, isOpen: false }));
        setWaitingRouteInsert({
          session,
          itemIds: [...itemIds],
          item: representativeItem,
          key: routeCalculation.key,
        });
        return true;
      }
      if (routeCalculation.error) return true;
      if (!hasValidSelectedHallRouteContext) return false;
      if (!routeResolutionMapData) return false;
      if (!mapInsertRoutePathfindingMapData) return false;
      if (mapInsertRoutePoints.length < 2) return false;
      if (mapInsertRouteSegments.length === 0) return false;

      const canInsertAtPosition =
        itemIds.length === 1
          ? Boolean(onAddToExecuteListAtPosition)
          : Boolean(onBatchAddToExecuteListAtPosition);
      if (!canInsertAtPosition) return false;

      const pendingResult = resolveMapRoutePoints({
        itemIds,
        items: mapRouteResolutionItems,
        mapData: routeResolutionMapData,
        hallDefinitions: halls,
        dayName: mapDayName || normalizeDisplayText(mapName),
        selectedHallId,
        orderOffset: mapInsertRoutePoints.length,
        requireCellInMap: selectedHallId !== "all" && halls.length > 0,
        respectManualHallMismatch: true,
      });
      if (pendingResult.missingItemIds.length > 0) return false;

      const existingRoutePointsAtStart = mapInsertRoutePoints.map((point) => ({
        ...point,
      }));
      const existingRouteSegmentsAtStart = mapInsertRouteSegments.map(
        (segment) => ({
          ...segment,
          path: segment.path.map((point) => ({ ...point })),
        }),
      );
      const pendingMapPointsAtStart = pendingResult.routePoints.map(
        (point) => ({ ...point }),
      );
      const validationPointsAtStart = [
        ...existingRoutePointsAtStart,
        ...pendingMapPointsAtStart,
      ];
      const pendingHallVisitEntriesAtStart = pendingMapPointsAtStart.map(
        (point) => ({
          itemId: point.itemId,
          hallId: point.hallId,
        }),
      );

      if (!transfer(session)) return true;
      setPopupState((prev) => ({ ...prev, isOpen: false }));
      setInsertDialogState({ isOpen: false, item: null });
      setBatchInsertPendingIds(null);
      const routeInsertMapSnapshots = createRouteInsertMapSnapshots(
        filteredMapData,
        routeResolutionMapData,
      );
      const sideAnchor = findMapSmartInsertSideAnchor({
        routePoints: existingRoutePointsAtStart,
        pendingPoints: pendingMapPointsAtStart,
      });
      const nextPending: MapRouteInsertPendingState = {
        session,
        itemIds: [...itemIds],
        representativeItem: { ...representativeItem },
        existingRoutePointsAtStart,
        existingRouteSegmentsAtStart,
        ...routeInsertMapSnapshots,
        pendingMapPoints: pendingMapPointsAtStart,
        validationPoints: validationPointsAtStart,
        pendingHallVisitEntries: pendingHallVisitEntriesAtStart,
        message: sideAnchor
          ? `${MAP_ROUTE_INSERT_HINT_TEXT}${mapRouteInsertSideHintText(sideAnchor.order + 1)}`
          : MAP_ROUTE_INSERT_HINT_TEXT,
        errorMessage: null,
        duplicateCandidates: [],
        sideAnchorItemId: sideAnchor?.itemId ?? null,
        sideQuestion: null,
      };
      mapRouteInsertPendingRef.current = nextPending;
      setMapRouteInsertPending(nextPending);
      return true;
    },
    [
      vertexSelectionMode,
      cellSelectionMode,
      routeCalculation.pending,
      routeCalculation.error,
      routeCalculation.key,
      hasValidSelectedHallRouteContext,
      routeResolutionMapData,
      mapInsertRoutePathfindingMapData,
      mapInsertRoutePoints,
      mapInsertRouteSegments,
      onAddToExecuteListAtPosition,
      onBatchAddToExecuteListAtPosition,
      mapRouteResolutionItems,
      halls,
      mapDayName,
      mapName,
      selectedHallId,
      filteredMapData,
      isCurrent,
      transfer,
    ],
  );

  const handleAddToVisitList = useCallback(
    (itemId: string, session: MapPopupSession) => {
      if (!isCurrent(session, "popup")) return;
      const item = itemsById.get(itemId);
      if (!item) return;

      const newVisitKey = buildExecutionVisitProjectionKey(item);
      if (onAddToExecuteListAtPosition) {
        const existingVisitItemId =
          executeModeItemIds.find((executeItemId) => {
            const existingItem = itemsById.get(executeItemId);
            return (
              existingItem !== undefined &&
              buildExecutionVisitProjectionKey(existingItem) === newVisitKey
            );
          }) ?? null;

        if (existingVisitItemId) {
          const insertedIds = normalizeInsertedItemIds(
            onAddToExecuteListAtPosition(itemId, existingVisitItemId, "after"),
            [itemId],
          );
          if (insertedIds) {
            batchAddToHallVisitList(insertedIds);
            return;
          }
          if (smartInsertEnabled && smartInsertMode === "map") {
            const pendingIds = expandUninsertedMapSiblingIds([itemId]);
            const started =
              pendingIds.length > 0 &&
              tryStartMapRouteInsertSelection(pendingIds, item, session);
            if (started) return;
          } else if (smartInsertEnabled && smartInsertMode === "preview") {
            if (!transfer(session)) return;
            setPopupState((prev) => ({ ...prev, isOpen: false }));
            setInsertDialogState({ isOpen: true, item, session });
            return;
          }
        }
      }

      if (smartInsertEnabled && smartInsertMode === "map") {
        const pendingIds = expandUninsertedMapSiblingIds([itemId]);
        const started =
          pendingIds.length > 0 &&
          tryStartMapRouteInsertSelection(pendingIds, item, session);
        if (started) return;
        const insertedIds = normalizeInsertedItemIds(
          onAddToExecuteList(itemId),
          [itemId],
        );
        if (insertedIds) batchAddToHallVisitList(insertedIds);
        return;
      }

      const nearbyVisitItems = selectNearbyVisits(
        item,
        executeModeItemIds,
        itemsById,
      );

      if (
        smartInsertMode !== "preview" ||
        nearbyVisitItems.length === 0 ||
        !onAddToExecuteListAtPosition ||
        !smartInsertEnabled
      ) {
        const insertedIds = normalizeInsertedItemIds(
          onAddToExecuteList(itemId),
          [itemId],
        );
        if (insertedIds) batchAddToHallVisitList(insertedIds);
        return;
      }
      if (!transfer(session)) return;
      setPopupState((prev) => ({ ...prev, isOpen: false }));
      setInsertDialogState({ isOpen: true, item, session });
    },
    [
      onAddToExecuteList,
      onAddToExecuteListAtPosition,
      selectNearbyVisits,
      itemsById,
      executeModeItemIds,
      batchAddToHallVisitList,
      normalizeInsertedItemIds,
      expandUninsertedMapSiblingIds,
      smartInsertEnabled,
      smartInsertMode,
      tryStartMapRouteInsertSelection,
      isCurrent,
      transfer,
    ],
  );

  useEffect(() => {
    if (
      !waitingRouteInsert ||
      !isCurrent(waitingRouteInsert.session, "relay") ||
      routeCalculation.pending
    )
      return;
    setWaitingRouteInsert(null);
    if (
      waitingRouteInsert.key !== routeCalculation.key ||
      routeCalculation.error
    ) {
      invalidate(waitingRouteInsert.session);
      return;
    }
    if (
      tryStartMapRouteInsertSelection(
        waitingRouteInsert.itemIds,
        waitingRouteInsert.item,
        waitingRouteInsert.session,
      )
    )
      return;
    const collected: string[] = [];
    for (const id of waitingRouteInsert.itemIds) {
      if (!itemsById.has(id)) continue;
      const ids = normalizeInsertedItemIds(onAddToExecuteList(id), [id]);
      if (ids) collected.push(...ids);
    }
    if (collected.length) batchAddToHallVisitList(collected);
    invalidate(waitingRouteInsert.session);
  }, [
    waitingRouteInsert,
    routeCalculation.pending,
    routeCalculation.key,
    routeCalculation.error,
    tryStartMapRouteInsertSelection,
    itemsById,
    normalizeInsertedItemIds,
    onAddToExecuteList,
    batchAddToHallVisitList,
    isCurrent,
    invalidate,
  ]);
  const handleInsertPositionSelect = useCallback(
    (requestedPosition: InsertPosition) => {
      const session = insertDialogState.session;
      if (!session || !isCurrent(session, "relay")) return;
      const item = insertDialogState.item;
      if (!item) return;

      const isBatch =
        batchInsertPendingIds !== null && batchInsertPendingIds.length > 0;
      const idsToInsert = isBatch ? batchInsertPendingIds : [item.id];
      const matchesInsertGroup = (referenceId: string) => {
        const reference = itemsById.get(referenceId);
        return (
          reference !== undefined &&
          idsToInsert.every((id) => {
            const inserting = itemsById.get(id);
            return (
              inserting !== undefined &&
              isSameExecutionPlacementGroup(inserting, reference, {
                allItems: items,
                mapData,
                hallDefinitions: halls,
              })
            );
          })
        );
      };
      // A displayed group boundary may have different neighbours in saved raw IDs.
      let position = requestedPosition;
      if (position.type === "before" || position.type === "after") {
        const referenceIndex = insertDialogVisitItemIds.indexOf(
          position.referenceItemId,
        );
        const adjacentId =
          insertDialogVisitItemIds[
            referenceIndex + (position.type === "after" ? 1 : -1)
          ];
        if (
          referenceIndex >= 0 &&
          adjacentId &&
          !matchesInsertGroup(position.referenceItemId) &&
          matchesInsertGroup(adjacentId)
        ) {
          position = {
            type: position.type === "after" ? "before" : "after",
            referenceItemId: adjacentId,
          };
        }
      }

      const addBatchNormally = () => {
        let insertedIds: string[] | null = null;
        if (onBatchAddToExecuteList) {
          insertedIds = normalizeInsertedItemIds(
            onBatchAddToExecuteList(idsToInsert),
            idsToInsert,
          );
        } else {
          const collectedIds: string[] = [];
          for (const id of idsToInsert) {
            const resultIds = normalizeInsertedItemIds(onAddToExecuteList(id), [
              id,
            ]);
            if (resultIds) collectedIds.push(...resultIds);
          }
          insertedIds = collectedIds.length > 0 ? collectedIds : null;
        }
        if (insertedIds) batchAddToHallVisitList(insertedIds);
        return insertedIds;
      };
      // 途中への挿入が規則で拒否されたときは、ダイアログを開いたまま理由を表示する。
      const rejectInsertPosition = (
        referenceItemId: string,
        type: "before" | "after",
      ) => {
        const referenceIndex =
          insertDialogVisitItemIds.indexOf(referenceItemId);
        const neighbourId =
          referenceIndex >= 0
            ? insertDialogVisitItemIds[
                referenceIndex + (type === "after" ? 1 : -1)
              ]
            : undefined;
        const groupMismatch =
          !matchesInsertGroup(referenceItemId) &&
          !(neighbourId && matchesInsertGroup(neighbourId));
        setInsertDialogState((prev) =>
          prev.session === session
            ? {
                ...prev,
                error: groupMismatch
                  ? PREVIEW_INSERT_GROUP_MISMATCH_MESSAGE
                  : PREVIEW_INSERT_UNAVAILABLE_MESSAGE,
              }
            : prev,
        );
      };

      if (position.type === "before" || position.type === "after") {
        if (isBatch && onBatchAddToExecuteListAtPosition) {
          const insertedIds = normalizeInsertedItemIds(
            onBatchAddToExecuteListAtPosition(
              idsToInsert,
              position.referenceItemId,
              position.type,
            ),
            idsToInsert,
          );
          if (!insertedIds) {
            rejectInsertPosition(position.referenceItemId, position.type);
            return;
          }
          batchAddToHallVisitList(insertedIds);
        } else if (isBatch) {
          if (!addBatchNormally()) return;
        } else if (onAddToExecuteListAtPosition) {
          let insertedIds: string[] | null = null;
          if (position.type === "before") {
            insertedIds = normalizeInsertedItemIds(
              onAddToExecuteListAtPosition(
                idsToInsert[0],
                position.referenceItemId,
                "before",
              ),
              [idsToInsert[0]],
            );
          } else {
            insertedIds = normalizeInsertedItemIds(
              onAddToExecuteListAtPosition(
                idsToInsert[0],
                position.referenceItemId,
                "after",
              ),
              [idsToInsert[0]],
            );
          }
          if (!insertedIds) {
            rejectInsertPosition(position.referenceItemId, position.type);
            return;
          }
          batchAddToHallVisitList(insertedIds);
        } else {
          return;
        }
      } else {
        if (position.type === "listEnd") {
          if (isBatch && onBatchAddToExecuteListAtPosition) {
            const lastId =
              executeModeItemIds.length > 0
                ? executeModeItemIds[executeModeItemIds.length - 1]
                : null;
            if (lastId) {
              const insertedIds = normalizeInsertedItemIds(
                onBatchAddToExecuteListAtPosition(idsToInsert, lastId, "after"),
                idsToInsert,
              );
              if (insertedIds) batchAddToHallVisitList(insertedIds);
              else {
                // 末尾の品目とホール・優先度が異なり位置指定が拒否された場合は、
                // 通常の追加で同じホール・優先度の末尾へ入れる。
                const addedIds = addBatchNormally();
                if (!addedIds) return;
                checkListEndPlacement(addedIds);
              }
            } else if (onBatchAddToExecuteList) {
              const insertedIds = normalizeInsertedItemIds(
                onBatchAddToExecuteList(idsToInsert),
                idsToInsert,
              );
              if (!insertedIds) return;
              batchAddToHallVisitList(insertedIds);
            } else {
              const collectedIds: string[] = [];
              for (const id of idsToInsert) {
                const insertedIds = normalizeInsertedItemIds(
                  onAddToExecuteList(id),
                  [id],
                );
                if (insertedIds) collectedIds.push(...insertedIds);
              }
              if (collectedIds.length === 0) return;
              batchAddToHallVisitList(collectedIds);
            }
          } else if (onAddToExecuteListAtPosition) {
            if (isBatch) {
              if (!addBatchNormally()) return;
              invalidate(session);
              setBatchInsertPendingIds(null);
              setInsertDialogState({ isOpen: false, item: null });
              return;
            }
            let insertAfter =
              executeModeItemIds.length > 0
                ? executeModeItemIds[executeModeItemIds.length - 1]
                : null;
            const collectedIds: string[] = [];
            for (const id of idsToInsert) {
              if (insertAfter) {
                let insertedIds = normalizeInsertedItemIds(
                  onAddToExecuteListAtPosition(id, insertAfter, "after"),
                  [id],
                );
                if (!insertedIds) {
                  // 位置指定が拒否された場合は、通常の追加で同じホール・優先度の末尾へ入れる。
                  insertedIds = normalizeInsertedItemIds(
                    onAddToExecuteList(id),
                    [id],
                  );
                  if (!insertedIds) return;
                  checkListEndPlacement(insertedIds);
                }
                collectedIds.push(...insertedIds);
              } else {
                const insertedIds = normalizeInsertedItemIds(
                  onAddToExecuteList(id),
                  [id],
                );
                if (!insertedIds) return;
                collectedIds.push(...insertedIds);
              }
              insertAfter = id;
            }
            batchAddToHallVisitList(collectedIds);
          } else {
            const collectedIds: string[] = [];
            for (const id of idsToInsert) {
              const insertedIds = normalizeInsertedItemIds(
                onAddToExecuteList(id),
                [id],
              );
              if (insertedIds) collectedIds.push(...insertedIds);
            }
            if (collectedIds.length === 0) return;
            batchAddToHallVisitList(collectedIds);
          }
        } else {
          if (isBatch && onBatchAddToExecuteList) {
            const insertedIds = normalizeInsertedItemIds(
              onBatchAddToExecuteList(idsToInsert),
              idsToInsert,
            );
            if (!insertedIds) return;
            batchAddToHallVisitList(insertedIds);
          } else {
            const collectedIds: string[] = [];
            for (const id of idsToInsert) {
              const insertedIds = normalizeInsertedItemIds(
                onAddToExecuteList(id),
                [id],
              );
              if (insertedIds) collectedIds.push(...insertedIds);
            }
            if (collectedIds.length === 0) return;
            batchAddToHallVisitList(collectedIds);
          }
        }
      }

      invalidate(session);
      setBatchInsertPendingIds(null);
      setInsertDialogState({ isOpen: false, item: null });
    },
    [
      insertDialogState.item,
      insertDialogState.session,
      isCurrent,
      invalidate,
      batchInsertPendingIds,
      onAddToExecuteList,
      onAddToExecuteListAtPosition,
      onBatchAddToExecuteList,
      onBatchAddToExecuteListAtPosition,
      executeModeItemIds,
      insertDialogVisitItemIds,
      itemsById,
      items,
      mapData,
      halls,
      batchAddToHallVisitList,
      normalizeInsertedItemIds,
      checkListEndPlacement,
    ],
  );

  const insertDialogNearbyItems = useMemo(() => {
    const item =
      insertDialogState.item && itemsById.get(insertDialogState.item.id);
    return item
      ? selectNearbyVisits(item, insertDialogVisitItemIds, itemsById)
      : [];
  }, [
    insertDialogState.item,
    itemsById,
    insertDialogVisitItemIds,
    selectNearbyVisits,
  ]);

  const insertDialogHasHall = useMemo(() => {
    const item = insertDialogState.item;
    if (!item) return false;
    return getHallCandidatesForItem(item).size > 0;
  }, [insertDialogState.item, getHallCandidatesForItem]);

  const insertDialogAllVisitItems = useMemo(() => {
    return insertDialogVisitItemIds
      .map((eid, idx) => {
        const item = itemsById.get(eid);
        return item ? { item, visitIndex: idx } : null;
      })
      .filter(
        (v): v is { item: ShoppingItem; visitIndex: number } => v !== null,
      );
  }, [insertDialogVisitItemIds, itemsById]);

  const handleRemoveFromVisitList = useCallback(
    (itemId: string) => {
      const removedIds = normalizeAffectedItemIds(
        onRemoveFromExecuteList(itemId),
        [itemId],
      );

      const updatedHallVisitLists = hallRouteSettings.hallVisitLists.map(
        (list) => ({
          ...list,
          itemIds: list.itemIds.filter((id) => !removedIds.includes(id)),
        }),
      );

      onUpdateHallRouteSettings({
        ...hallRouteSettings,
        hallVisitLists: updatedHallVisitLists,
      });
    },
    [
      onRemoveFromExecuteList,
      hallRouteSettings,
      onUpdateHallRouteSettings,
      normalizeAffectedItemIds,
    ],
  );

  const handleBatchAddToVisitList = useCallback(
    (itemIds: string[], session: MapPopupSession) => {
      if (!isCurrent(session, "popup")) return;
      if (itemIds.length === 0) return;

      const sortedIds = [...itemIds].sort((aId, bId) => {
        const a = itemsById.get(aId);
        const b = itemsById.get(bId);
        if (!a || !b) return 0;
        const suffixA = a.number.replace(/^\d+/, "");
        const suffixB = b.number.replace(/^\d+/, "");
        const parseA = suffixA.match(/^([a-zA-Z]*)(\d*)$/);
        const parseB = suffixB.match(/^([a-zA-Z]*)(\d*)$/);
        const alphaA = parseA ? parseA[1].toLowerCase() : "";
        const alphaB = parseB ? parseB[1].toLowerCase() : "";
        if (alphaA !== alphaB) return alphaA.localeCompare(alphaB);
        const numA = parseA && parseA[2] ? parseInt(parseA[2], 10) : 0;
        const numB = parseB && parseB[2] ? parseInt(parseB[2], 10) : 0;
        return numA - numB;
      });

      const firstItem = itemsById.get(sortedIds[0]);
      if (!firstItem) return;

      const newVisitKey = buildExecutionVisitProjectionKey(firstItem);

      if (onBatchAddToExecuteListAtPosition) {
        const existingVisitItemId =
          executeModeItemIds.find((executeItemId) => {
            const existingItem = itemsById.get(executeItemId);
            return (
              existingItem !== undefined &&
              buildExecutionVisitProjectionKey(existingItem) === newVisitKey
            );
          }) ?? null;

        if (existingVisitItemId) {
          const insertedIds = normalizeInsertedItemIds(
            onBatchAddToExecuteListAtPosition(
              sortedIds,
              existingVisitItemId,
              "after",
            ),
            sortedIds,
          );
          if (insertedIds) {
            batchAddToHallVisitList(insertedIds);
            return;
          }
        }
      }

      if (smartInsertEnabled && smartInsertMode === "map") {
        const pendingIds = expandUninsertedMapSiblingIds(sortedIds);
        const started =
          pendingIds.length > 0 &&
          tryStartMapRouteInsertSelection(pendingIds, firstItem, session);
        if (started) return;

        if (onBatchAddToExecuteList) {
          const insertedIds = normalizeInsertedItemIds(
            onBatchAddToExecuteList(sortedIds),
            sortedIds,
          );
          if (insertedIds) batchAddToHallVisitList(insertedIds);
        } else {
          const collectedIds: string[] = [];
          for (const id of sortedIds) {
            const insertedIds = normalizeInsertedItemIds(
              onAddToExecuteList(id),
              [id],
            );
            if (insertedIds) collectedIds.push(...insertedIds);
          }
          if (collectedIds.length > 0) batchAddToHallVisitList(collectedIds);
        }
        return;
      }

      if (smartInsertEnabled && smartInsertMode === "preview") {
        const nearbyVisitItems = selectNearbyVisits(
          firstItem,
          executeModeItemIds,
          itemsById,
        );

        if (nearbyVisitItems.length > 0) {
          setBatchInsertPendingIds(sortedIds);
          if (!transfer(session)) return;
          setPopupState((prev) => ({ ...prev, isOpen: false }));
          setInsertDialogState({ isOpen: true, item: firstItem, session });
          return;
        }
      }

      if (onBatchAddToExecuteList) {
        const insertedIds = normalizeInsertedItemIds(
          onBatchAddToExecuteList(sortedIds),
          sortedIds,
        );
        if (insertedIds) batchAddToHallVisitList(insertedIds);
      } else {
        const collectedIds: string[] = [];
        for (const id of sortedIds) {
          const insertedIds = normalizeInsertedItemIds(onAddToExecuteList(id), [
            id,
          ]);
          if (insertedIds) collectedIds.push(...insertedIds);
        }
        if (collectedIds.length > 0) batchAddToHallVisitList(collectedIds);
      }
    },
    [
      itemsById,
      selectNearbyVisits,
      executeModeItemIds,
      onAddToExecuteList,
      onBatchAddToExecuteList,
      onBatchAddToExecuteListAtPosition,
      batchAddToHallVisitList,
      normalizeInsertedItemIds,
      expandUninsertedMapSiblingIds,
      smartInsertEnabled,
      smartInsertMode,
      tryStartMapRouteInsertSelection,
      isCurrent,
      transfer,
    ],
  );

  const handleBatchRemoveFromVisitList = useCallback(
    (itemIds: string[]) => {
      const removedIds = onBatchRemoveFromExecuteList
        ? normalizeAffectedItemIds(
            onBatchRemoveFromExecuteList(itemIds),
            itemIds,
          )
        : itemIds.flatMap((id) =>
            normalizeAffectedItemIds(onRemoveFromExecuteList(id), [id]),
          );
      const removedSet = new Set(removedIds);
      const updatedHallVisitLists = hallRouteSettings.hallVisitLists.map(
        (list) => ({
          ...list,
          itemIds: list.itemIds.filter((id) => !removedSet.has(id)),
        }),
      );
      onUpdateHallRouteSettings({
        ...hallRouteSettings,
        hallVisitLists: updatedHallVisitLists,
      });
    },
    [
      onRemoveFromExecuteList,
      onBatchRemoveFromExecuteList,
      hallRouteSettings,
      onUpdateHallRouteSettings,
      normalizeAffectedItemIds,
    ],
  );

  // 表示のみの一覧（visitListHeading）で選んだ訪問先。地図の上で強調する。
  const [listHighlightedCell, setListHighlightedCell] = useState<{
    row: number;
    col: number;
  } | null>(null);
  const shownVisitListOpen = visitListHeading !== null;
  useEffect(() => {
    if (!shownVisitListOpen) setListHighlightedCell(null);
  }, [shownVisitListOpen]);
  const handleJumpToCell = useCallback(
    (row: number, col: number) => {
      if (shownVisitListOpen) {
        setListHighlightedCell({ row, col });
        return;
      }
      setIsVisitListOpen(false);
    },
    [shownVisitListOpen],
  );
  const handleVisitListClose = useCallback(() => {
    setIsVisitListOpen(false);
    onVisitListClose?.();
  }, [onVisitListClose]);

  const insertPendingItemsAtAnchor = useCallback(
    (
      itemIds: string[],
      anchorItemId: string,
      position: "before" | "after",
    ): boolean => {
      if (itemIds.length > 1) {
        if (!onBatchAddToExecuteListAtPosition) return false;
        return (
          normalizeInsertedItemIds(
            onBatchAddToExecuteListAtPosition(itemIds, anchorItemId, position),
            itemIds,
          ) !== null
        );
      }

      const itemId = itemIds[0];
      if (!itemId || !onAddToExecuteListAtPosition) return false;
      return (
        normalizeInsertedItemIds(
          onAddToExecuteListAtPosition(itemId, anchorItemId, position),
          [itemId],
        ) !== null
      );
    },
    [
      normalizeInsertedItemIds,
      onAddToExecuteListAtPosition,
      onBatchAddToExecuteListAtPosition,
    ],
  );

  const applyMapRouteInsert = useCallback(
    (
      anchorItemId: string,
      session: MapPopupSession,
      position: "before" | "after",
    ) => {
      if (!isCurrent(session, "relay")) return;
      const pending = mapRouteInsertPendingRef.current;
      if (!pending || pending.session.id !== session.id) return;
      // 断るときは、理由だけを残し、選びかけの一覧と前後の質問は閉じる。
      const refuse = (errorMessage: string) =>
        setMapRouteInsertPending((prev) =>
          prev
            ? {
                ...prev,
                errorMessage,
                duplicateCandidates: [],
                sideQuestion: null,
              }
            : prev,
        );

      if (!executeModeItemIds.includes(anchorItemId)) {
        refuse(
          "選択した基準アイテムが現在の実行リストにありません。別のルート線または番号を選んでください。",
        );
        return;
      }

      const alreadyInsertedPendingIds = pending.itemIds.filter((id) =>
        executeModeItemIds.includes(id),
      );
      if (alreadyInsertedPendingIds.length > 0) {
        refuse(
          "追加対象が現在の実行リストに既にあります。キャンセルして最新の状態からやり直してください。",
        );
        return;
      }

      const validation = validateMapSmartInsert({
        anchorItemId,
        pendingItemIds: pending.itemIds,
        routePoints: pending.validationPoints,
      });
      if (!validation.ok) {
        refuse(validation.message);
        return;
      }

      const inserted = insertPendingItemsAtAnchor(
        pending.itemIds,
        anchorItemId,
        position,
      );
      if (!inserted) {
        refuse(
          "位置指定追加が現在利用できません。キャンセルして最新の状態からやり直してください。",
        );
        return;
      }

      applyPendingHallVisitEntries(pending.pendingHallVisitEntries);
      invalidate(session);
      mapRouteInsertPendingRef.current = null;
      setMapRouteInsertPending(null);
    },
    [
      applyPendingHallVisitEntries,
      executeModeItemIds,
      insertPendingItemsAtAnchor,
      isCurrent,
      invalidate,
    ],
  );

  /**
   * 番号（または重なった訪問先の一覧）で選んだ訪問先へ入れる。前か後かを聞く訪問先
   * （`sideAnchorItemId`）のときは、入れずに聞く。ほかの訪問先は、すぐ後へ入れる。
   */
  const chooseMapRouteInsertVisit = useCallback(
    (anchorItemId: string, session: MapPopupSession) => {
      if (!isCurrent(session, "relay")) return;
      const pending = mapRouteInsertPendingRef.current;
      if (!pending || pending.session.id !== session.id) return;
      if (pending.sideAnchorItemId !== anchorItemId) {
        applyMapRouteInsert(anchorItemId, session, "after");
        return;
      }
      const point = pending.existingRoutePointsAtStart.find(
        (entry) => entry.itemId === anchorItemId,
      );
      const item = itemsById.get(anchorItemId);
      const label = mapRouteInsertVisitLabel(
        (point?.order ?? 0) + 1,
        item ? `${item.block}-${item.number}` : "",
      );
      setMapRouteInsertPending((prev) =>
        prev
          ? {
              ...prev,
              errorMessage: null,
              duplicateCandidates: [],
              sideQuestion: { itemId: anchorItemId, label },
            }
          : prev,
      );
    },
    [applyMapRouteInsert, isCurrent, itemsById],
  );

  const buildDuplicateAnchorCandidates = useCallback(
    (
      hitCandidates: Array<{ itemId: string; order: number }>,
      routePointsAtStart: MapRoutePoint[],
      sideAnchorItemId: string | null,
    ): RouteInsertAnchorCandidate[] => {
      const pointByItemId = new Map(
        routePointsAtStart.map((point) => [point.itemId, point]),
      );
      return hitCandidates.map((candidate) => {
        const point = pointByItemId.get(candidate.itemId);
        const label =
          point?.anchorLabel ??
          `${candidate.order + 1}. ${candidate.itemId} の後`;
        return {
          itemId: candidate.itemId,
          order: candidate.order,
          // 前か後かを聞く訪問先は、選んでもすぐには入らない。
          label:
            candidate.itemId === sideAnchorItemId
              ? mapRouteInsertSideCandidateLabel(label)
              : label,
        };
      });
    },
    [],
  );

  const handleRouteInsertHit = useCallback(
    (hit: MapRouteHitResult) => {
      const session = mapRouteInsertPending?.session;
      if (!session || !isCurrent(session, "relay")) return;

      if (hit.type === "marker" && hit.duplicateCandidates.length > 1) {
        setMapRouteInsertPending((prev) =>
          prev
            ? {
                ...prev,
                errorMessage: null,
                duplicateCandidates: buildDuplicateAnchorCandidates(
                  hit.duplicateCandidates,
                  prev.existingRoutePointsAtStart,
                  prev.sideAnchorItemId,
                ),
                sideQuestion: null,
              }
            : prev,
        );
        return;
      }

      // 線は、その間（手前の訪問先の後）へ入る。番号は、訪問先によって前後を聞く。
      if (hit.type === "marker") chooseMapRouteInsertVisit(hit.itemId, session);
      else applyMapRouteInsert(hit.fromItemId, session, "after");
    },
    [
      applyMapRouteInsert,
      chooseMapRouteInsertVisit,
      buildDuplicateAnchorCandidates,
      mapRouteInsertPending?.session,
      isCurrent,
    ],
  );

  const handleRouteInsertMiss = useCallback(
    (miss: { kind: "cell" | "blank" }) => {
      const session = mapRouteInsertPending?.session;
      if (!session || !isCurrent(session, "relay") || miss.kind === "blank")
        return;

      setMapRouteInsertPending((prev) =>
        prev
          ? {
              ...prev,
              errorMessage: null,
              duplicateCandidates: [],
              sideQuestion: null,
            }
          : prev,
      );
    },
    [mapRouteInsertPending?.session, isCurrent],
  );

  /** 「やめる」：前後の質問だけを閉じる。選択モードは続く。 */
  const closeMapRouteInsertSideQuestion = useCallback(() => {
    const session = mapRouteInsertPending?.session;
    if (!session || !isCurrent(session, "relay")) return;
    setMapRouteInsertPending((prev) =>
      prev ? { ...prev, sideQuestion: null } : prev,
    );
  }, [mapRouteInsertPending?.session, isCurrent]);

  const cancelMapRouteInsertSelection = useCallback(() => {
    const session = mapRouteInsertPending?.session;
    if (!session || !isCurrent(session, "relay")) return;
    invalidate(session);
    mapRouteInsertPendingRef.current = null;
    setMapRouteInsertPending(null);
  }, [mapRouteInsertPending?.session, isCurrent, invalidate]);

  const activeMapRouteInsertPending = isVisible(
    mapRouteInsertPending?.session,
    "relay",
  )
    ? mapRouteInsertPending
    : null;
  const popupSession = popupState.session;
  const guardPopup =
    <Args extends unknown[]>(callback: (...args: Args) => unknown) =>
    (...args: Args) => {
      if (isCurrent(popupSession, "popup")) callback(...args);
    };

  const routePointsForCanvas =
    activeMapRouteInsertPending?.existingRoutePointsAtStart ??
    displayRoutePoints;
  const routeSegmentsForCanvas =
    activeMapRouteInsertPending?.existingRouteSegmentsAtStart ??
    displayRouteSegments;
  // 共有: 一緒に描く、他の人の経路。経路ごとの計算（`MapRouteLayerCalculation`）の結果を集める。
  const [routeLayerResults, setRouteLayerResults] = useState(
    NO_ROUTE_LAYER_RESULTS,
  );
  const handleRouteLayerResult = useCallback(
    (ownerId: string, result: MapRouteLayerResult | null) => {
      setRouteLayerResults((previous) => {
        const current = previous.get(ownerId);
        if (
          result === null
            ? !current
            : current?.points === result.points &&
              current.segments === result.segments
        )
          return previous;
        const next = new Map(previous);
        if (result) next.set(ownerId, result);
        else next.delete(ownerId);
        return next;
      });
    },
    [],
  );
  const routeLayersForCanvas = useMemo(
    () =>
      routeLayers
        ? {
            self: routeLayers.self,
            slotCount: routeLayers.others.length + 1,
            others: routeLayers.others.map((layer) => {
              const result = routeLayerResults.get(layer.ownerId);
              return {
                key: layer.ownerId,
                color: layer.color,
                mark: layer.mark,
                pattern: layer.pattern,
                points: result?.points ?? [],
                segments: result?.segments ?? [],
              };
            }),
          }
        : null,
    [routeLayerResults, routeLayers],
  );
  const mapDataForCanvas =
    activeMapRouteInsertPending?.canvasMapDataAtStart ?? filteredMapData;
  const routeInsertMissMapDataForCanvas =
    activeMapRouteInsertPending?.routeInsertMissMapDataAtStart;
  // セルポップアップの一覧は、開いたセルの位置から最新の品目で求める。
  // キャンバスのセル表示と同じ照合を使い、品目とセルが変わらない間は再利用する。
  const popupItems = useMemo(
    () =>
      popupState.isOpen
        ? selectMapCellItems(
            filteredItems,
            mapDayName,
            createLocationResolver(mapDataForCanvas),
            popupState.row,
            popupState.col,
          )
        : [],
    [
      popupState.isOpen,
      popupState.row,
      popupState.col,
      filteredItems,
      mapDayName,
      mapDataForCanvas,
    ],
  );

  return (
    <div
      data-route-pending={routeCalculation.pending ? "true" : "false"}
      data-route-item-count={mapInsertRoutePoints.length}
      className="relative flex h-[calc(100vh-140px)] flex-col overflow-hidden bg-slate-100 dark:bg-slate-900"
    >
      {((waitingRouteInsert &&
        isVisible(waitingRouteInsert.session, "relay")) ||
        routeCalculation.error) && (
        <p
          role="status"
          className="absolute bottom-4 left-4 z-20 rounded bg-white p-2 text-sm dark:bg-slate-800"
        >
          {routeCalculation.error ?? "経路を計算しています…"}
        </p>
      )}
      {/* Top-right controls: hall selection, hall order, route visibility. */}
      {!hideInternalControls && (
        <div className="absolute top-4 right-4 z-10 flex items-center gap-3">
          {halls.length > 0 && (
            <select
              value={selectedHallId}
              onChange={(e) => setSelectedHallId(e.target.value)}
              className="bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm shadow-md focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">全ホール</option>
              {halls.map((hall) => (
                <option key={hall.id} value={hall.id}>
                  {hall.name} ({getHallTotalExecuteCount(hall.id)}/
                  {getTotalItemCountInHall(hall.id)}件)
                </option>
              ))}
            </select>
          )}
          {halls.length > 0 && (
            <button
              onClick={() => setIsHallOrderOpen(true)}
              className="bg-white dark:bg-slate-800 px-3 py-2 rounded-lg shadow-md border border-slate-200 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              ホール順序
            </button>
          )}
          <label className="flex items-center gap-2 bg-white dark:bg-slate-800 px-3 py-2 rounded-lg shadow-md border border-slate-200 dark:border-slate-700">
            <span className="text-sm text-slate-700 dark:text-slate-300">
              ルート表示
            </span>
            <button
              onClick={() => setIsRouteVisible(!isRouteVisible)}
              className={`relative w-10 h-5 rounded-full transition-colors ${
                isRouteVisible
                  ? "bg-blue-500"
                  : "bg-slate-300 dark:bg-slate-600"
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full transition-transform ${
                  isRouteVisible ? "translate-x-5" : ""
                }`}
              />
            </button>
          </label>
        </div>
      )}
      {visitMergeNotice && (
        <div
          role="status"
          className="absolute left-4 top-4 z-30 max-w-sm rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 shadow-lg dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
        >
          {visitMergeNotice}
        </div>
      )}
      {hasRouteDiagnosticIssue(routeDiagnostics) && (
        <RouteDiagnosticsOverlay diagnostics={routeDiagnostics} />
      )}
      {activeMapRouteInsertPending && (
        <div
          role="status"
          className="shrink-0 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-800"
        >
          <div className="font-medium text-slate-900 dark:text-slate-100">
            {activeMapRouteInsertPending.message}
          </div>
          {activeMapRouteInsertPending.errorMessage && (
            <div className="mt-2 text-red-600 dark:text-red-400">
              {activeMapRouteInsertPending.errorMessage}
            </div>
          )}
          <button
            type="button"
            onClick={cancelMapRouteInsertSelection}
            className="mt-3 rounded bg-slate-100 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200"
          >
            キャンセル
          </button>
        </div>
      )}
      {activeMapRouteInsertPending &&
        activeMapRouteInsertPending.duplicateCandidates.length > 0 && (
          <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-800">
            {activeMapRouteInsertPending.duplicateCandidates.map(
              (candidate) => (
                <button
                  key={`${candidate.itemId}-${candidate.order}`}
                  type="button"
                  onClick={() =>
                    chooseMapRouteInsertVisit(
                      candidate.itemId,
                      activeMapRouteInsertPending.session,
                    )
                  }
                  className="block w-full rounded px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  {candidate.label}
                </button>
              ),
            )}
          </div>
        )}
      <div className="relative min-h-0 flex-1">
        {/* 全体表示と倍率。地図の領域の左下に置く（下に前後の質問が出たら、その上へ寄る）。 */}
        <div className="absolute bottom-4 left-4 z-10 flex flex-col items-start gap-2">
          <button
            type="button"
            onClick={() => setFitContentRequest((value) => value + 1)}
            aria-label="マップ全体を表示"
            title="マップ全体を表示"
            className="min-h-11 touch-manipulation select-none rounded-lg border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 shadow-md [-webkit-tap-highlight-color:transparent] hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            全体
          </button>
          <div className="bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm shadow-md text-slate-700 dark:text-slate-300 select-none">
            {zoomLevel}%
          </div>
        </div>
        {/* Map canvas */}
        <MapCanvas
          mapData={mapDataForCanvas}
          mapName={mapName}
          eventDate={mapDayName}
          items={filteredItems}
          executeModeItemIds={filteredExecuteModeItemIds}
          zoomLevel={zoomLevel}
          zoomPublication={zoomPublication}
          isRouteVisible={
            isRouteVisible && (halls.length === 0 || selectedHallId !== "all")
          }
          routePointsOverride={routePointsForCanvas}
          routeSegmentsOverride={routeSegmentsForCanvas}
          routeInsertMissMapDataOverride={routeInsertMissMapDataForCanvas}
          forceRouteVisible={activeMapRouteInsertPending !== null}
          routeInsertSelectionActive={activeMapRouteInsertPending !== null}
          onRouteInsertHit={handleRouteInsertHit}
          onRouteInsertMiss={handleRouteInsertMiss}
          onCellClick={handleCellClick}
          selectedHall={
            selectedHallId !== "all"
              ? halls.find((h) => h.id === selectedHallId)
              : undefined
          }
          vertexSelectionMode={vertexSelectionMode}
          cellSelectionMode={cellSelectionMode}
          highlightedCell={
            highlightedCell ?? (shownVisitListOpen ? listHighlightedCell : null)
          }
          onZoomChange={setZoomLevel}
          rotationAngle={rotationAngle}
          onRotationAngleChange={onRotationAngleChange}
          selectionGuideOptions={selectionGuideOptions}
          initialOffset={
            initialViewport
              ? { x: initialViewport.offsetX, y: initialViewport.offsetY }
              : undefined
          }
          fitContentRequest={fitContentRequest}
          offsetRef={canvasOffsetRef}
          viewportZoomRef={zoomLevelRef}
          numberCellOutlineStyle={numberCellOutlineStyle}
          memberPlacements={memberPlacements}
          memberPlacementOwnItemIds={memberPlacementOwnItemIds}
          routeLayers={routeLayersForCanvas}
        />
        {routeLayers?.others.map((layer) => (
          <MapRouteLayerCalculation
            key={layer.ownerId}
            layer={layer}
            items={filteredItems}
            mapData={filteredMapData}
            pathfindingMapData={displayRoutePathfindingMapData}
            hallDefinitions={halls}
            dayName={mapDayName || normalizeDisplayText(mapName)}
            selectedHallId={selectedHallId}
            enabled={includeDisplayRoute}
            onResult={handleRouteLayerResult}
          />
        ))}
      </div>
      {/* 番号の前か後かの質問。地図の下に置き、押した直後に地図が動かないようにする。 */}
      {activeMapRouteInsertPending?.sideQuestion && (
        <div
          data-testid="map-route-insert-side"
          className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-800"
        >
          <span className="font-medium text-slate-900 dark:text-slate-100">
            {mapRouteInsertSideText(
              activeMapRouteInsertPending.sideQuestion.label,
            )}
          </span>
          {(["before", "after"] as const).map((position) => (
            <button
              key={position}
              type="button"
              data-route-insert-side={position}
              onClick={() => {
                const question = activeMapRouteInsertPending.sideQuestion;
                if (!question) return;
                applyMapRouteInsert(
                  question.itemId,
                  activeMapRouteInsertPending.session,
                  position,
                );
              }}
              className="rounded bg-blue-600 px-3 py-1.5 text-xs text-white hover:bg-blue-700"
            >
              {position === "before"
                ? MAP_ROUTE_INSERT_BEFORE_LABEL
                : MAP_ROUTE_INSERT_AFTER_LABEL}
            </button>
          ))}
          <button
            type="button"
            data-route-insert-side="cancel"
            onClick={closeMapRouteInsertSideQuestion}
            className="rounded bg-slate-100 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200"
          >
            {MAP_ROUTE_INSERT_SIDE_CANCEL_LABEL}
          </button>
        </div>
      )}
      {/* Cell detail popup */}
      {popupState.isOpen &&
        popupSession &&
        isVisible(popupSession, "popup") && (
          <CellItemsPopup
            key={popupSession.id}
            isOpen={true}
            onClose={() => handleClosePopup(popupSession)}
            blockName={popupState.blockName}
            number={popupState.number}
            items={popupItems}
            executeModeItemIds={executeModeItemIdsSet}
            onAddToVisitList={guardPopup((id: string) =>
              handleAddToVisitList(id, popupSession),
            )}
            onRemoveFromVisitList={guardPopup(handleRemoveFromVisitList)}
            onBatchAddToVisitList={guardPopup((ids: string[]) =>
              handleBatchAddToVisitList(ids, popupSession),
            )}
            onBatchRemoveFromVisitList={guardPopup(
              handleBatchRemoveFromVisitList,
            )}
            onUpdateItem={onUpdateItem && guardPopup(onUpdateItem)}
            onUpdateItemPriority={
              onUpdateItemPriority && guardPopup(onUpdateItemPriority)
            }
            onUpdateHallOrderForPriorityChange={
              onUpdateHallOrderForPriorityChange &&
              guardPopup(onUpdateHallOrderForPriorityChange)
            }
            onDeleteItem={onDeleteItem && guardPopup(onDeleteItem)}
            onAddItem={onAddItem && guardPopup(onAddItem)}
            onEditRequest={onEditRequest && guardPopup(onEditRequest)}
            eventDate={popupState.eventDate}
          />
        )}
      {/* Visit list panel */}
      <MapVisitListPanel
        isOpen={isVisitListOpen || shownVisitListOpen}
        onClose={handleVisitListClose}
        heading={visitListHeading ?? undefined}
        note={shownVisitListOpen ? visitListNote : undefined}
        items={filteredItems}
        executeModeItemIds={displayRouteVisitItemIds}
        blocks={filteredMapData.blocks}
        onJumpToCell={handleJumpToCell}
      />
      {/* Hall order settings panel */}
      <HallOrderPanel
        isOpen={isHallOrderOpen}
        onClose={() => setIsHallOrderOpen(false)}
        halls={halls}
        hallRouteSettings={hallRouteSettings}
        onUpdateHallRouteSettings={onUpdateHallRouteSettings}
        getItemCountInHall={getItemCountInHall}
        onReorderExecuteList={onReorderExecuteList}
      />
      {insertDialogState.item &&
        isVisible(insertDialogState.session, "relay") && (
          <InsertPositionDialog
            isOpen={insertDialogState.isOpen}
            addingItem={insertDialogState.item}
            nearbyVisitItems={insertDialogNearbyItems}
            allVisitItems={insertDialogAllVisitItems}
            hasHallDefinition={insertDialogHasHall}
            errorMessage={insertDialogState.error}
            onSelect={handleInsertPositionSelect}
            onCancel={() => {
              const session = insertDialogState.session;
              if (!session || !isCurrent(session, "relay")) return;
              invalidate(session);
              setBatchInsertPendingIds(null);
              setInsertDialogState({ isOpen: false, item: null });
            }}
          />
        )}
    </div>
  );
};

export default React.memo(MapView);

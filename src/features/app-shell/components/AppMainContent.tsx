import {
  ShoppingDragActivity,
  ShoppingDragColumnSurface,
  ShoppingDragProvider,
} from "../../shopping-list/drag/ShoppingDragWorkspace";
import type { ExternalMemberPlacements } from "../../../app/ports/MemberPlacementPort";
import type { ExternalRouteView } from "../../../app/ports/RouteViewPort";
import type { BulkImportResult } from "../../../types/import";
import React, { Suspense } from "react";
import EventListScreen from "../../../components/EventListScreen";
import ShoppingList from "../../../components/ShoppingList";
import SortAscendingIcon from "../../../components/icons/SortAscendingIcon";
import SortDescendingIcon from "../../../components/icons/SortDescendingIcon";
import { MapView } from "../../../components/map";
import {
  readEditColumnHeaderCollapse,
  writeEditColumnHeaderCollapse,
  type EditColumn,
} from "../editColumnHeaderCollapse";
import EditColumnHeader, {
  type EditColumnHeaderNote,
} from "./EditColumnHeader";
import {
  CANDIDATE_COLUMN_PLACEMENT_CONTEXT,
  collectSpaceGroupKeys,
} from "../../shopping-list/model/spaceGroupKey";
import type { BulkAddMetadata } from "../../../features/events/bulkAdd";
import { recordEntry } from "../../../utils/ownRecord";
import type {
  DayMapData,
  DayMapRotationState,
  HallDefinition,
  HallDefinitionsStore,
  HallRouteSettings,
  HallRouteSettingsStore,
  MapDataStore,
  MapViewportState,
  NumberCellOutlineStyle,
} from "../../../types/map";
import type {
  ExecuteModeItems,
  PurchaseStatusControlMode,
  ShoppingItem,
  ViewMode,
} from "../../../types/item";
import type { FocusModeSessionState } from "../../../types/focus";
import type {
  ActiveTab,
  CellSelectionMode,
  LayoutMode,
  RangeSelectionState,
  SmartInsertMode,
  VertexGuideOptions,
  VertexSelectionMode,
} from "../types";

// --esp-app-scale は、編集モードの2列の高さを倍率で割るのに使う（edit-columns.css）。
const APP_ZOOM_CLASS_BY_LEVEL: Readonly<Record<number, string>> = {
  15: "origin-top-left scale-[0.15] w-[666.666667%] [--esp-app-scale:0.15]",
  30: "origin-top-left scale-[0.3] w-[333.333333%] [--esp-app-scale:0.3]",
  50: "origin-top-left scale-50 w-[200%] [--esp-app-scale:0.5]",
  75: "origin-top-left scale-75 w-[133.333333%] [--esp-app-scale:0.75]",
  100: "origin-top-left scale-100 w-full [--esp-app-scale:1]",
  125: "origin-top-left scale-125 w-4/5 [--esp-app-scale:1.25]",
  150: "origin-top-left scale-150 w-2/3 [--esp-app-scale:1.5]",
};

// 100% を超える表示倍率では、拡大した枠が、layout の箱より下へはみ出す。その分だけ、画面は
// 下へ送れるのに、アプリ上部のヘッダーの親の箱は短いままなので、リストの終わりのほうで、
// ヘッダーが画面の上へ流れて消えていた。main の高さを、拡大後の高さに合わせる
// （app-zoom.css）。100% 以下では、class を付けない（何も変えない）。
const APP_ZOOM_ROOM_CLASS_BY_LEVEL: Readonly<Record<number, string>> = {
  125: "esp-app-zoom-room-125",
  150: "esp-app-zoom-room-150",
};

// main の class。Tailwind は、source の文字から class の名前を拾う。class の直後に `${` を
// 続けて書くと（`lg:p-8${...}`）、その class は拾われず、CSS に出ない。PC の幅の余白
// （lg:p-8）が消えると、--app-main-content-padding（runtime-layout.css）と食い違い、
// 編集モードの高さが 16px 足りなくなる。区切った文字列のまま置く。
const APP_MAIN_CLASS = "max-w-7xl mx-auto p-4 sm:p-6 lg:p-8";

/**
 * 日付（またはイベント）を切り替えたら、列の一覧を先頭へ戻す（ECS-DEC-6 の⑤）。
 * 一覧より前に置く。一覧が同じ描画で行う「行へ送る」（検索からの移動）を、後から消さないため。
 */
const EditColumnScrollReset: React.FC<{
  readonly containerRef: React.RefObject<HTMLDivElement | null>;
  readonly resetKey: string;
}> = ({ containerRef, resetKey }) => {
  const previousKey = React.useRef(resetKey);
  React.useLayoutEffect(() => {
    if (previousKey.current === resetKey) return;
    previousKey.current = resetKey;
    if (containerRef.current) containerRef.current.scrollTop = 0;
  }, [containerRef, resetKey]);
  return null;
};

const ImportScreen = React.lazy(
  () => import("../../../components/ImportScreen"),
);
const FocusModeContainer = React.lazy(
  () => import("../../../features/map/components/FocusModeContainer"),
);

type EventListScreenProps = React.ComponentProps<typeof EventListScreen>;
type ShoppingListProps = React.ComponentProps<typeof ShoppingList>;
type MapViewProps = React.ComponentProps<typeof MapView>;

type AppMainContentFields = {
  activeEventDate: string;
  activeEventName: string | null;
  activeTab: ActiveTab;
  availableBlocks: string[];
  blocksWithPriorityRemarks: Set<string>;
  candidateColumnItems: ShoppingItem[];
  candidateNumberSortDirection: "asc" | "desc" | null;
  cellSelectionMode: CellSelectionMode;
  collapsedSpaces: Set<string>;
  currentFocusMapRotationState: DayMapRotationState;
  currentFocusResumeState: FocusModeSessionState | null;
  currentFocusSessionKey: string | null;
  currentHallRouteSettings: HallRouteSettings;
  currentHalls: HallDefinition[];
  currentMapData: DayMapData | null;
  currentMapExecuteItemIds: string[];
  currentMapTabName: string | null;
  mapOperationScope: string;
  currentMapTabRotationState: DayMapRotationState;
  currentMapTabViewport: MapViewportState | undefined;
  currentMode: ViewMode;
  disablePriceUndefinedCheck: boolean;
  disableLimitedPurchaseQuantityCheck: boolean;
  skipLimitedPurchaseForSingleQuantity: boolean;
  postEventDistributionCheckEnabled: boolean;
  /** 後回し・遅参のフェーズを、歩く距離が短くなる順に並べる（設定）。 */
  deferredPhaseWalkOrder?: boolean;
  /**
   * 実行モードの「後回し」「遅参」の表示で、訪問先を並べる順（訪問先のキーの並び）。
   * null・無し：今までの順（ホールの順 → 優先度 → リストの順）。
   */
  executeWalkVisitOrder?: readonly string[] | null;
  /**
   * 実行モードの、状態の絞り込みの種類（「巡回順」は null）。null 以外の別の値へ変わった
   * 時に、スペースナビを、一覧の最初の訪問先から始める。
   */
  executeListStartKey?: string | null;
  duplicateCircleItemIds: Set<string>;
  eventDates: string[];
  eventLists: Record<string, ShoppingItem[]>;
  executeCollapsedSpaces: Set<string>;
  executeColumnItems: ShoppingItem[];
  executeModeItems: Record<string, ExecuteModeItems>;
  executeSpaceGroupingEnabled: boolean;
  exportFileInputRef: React.RefObject<HTMLInputElement | null>;
  getHallOrderForDate: (eventDate: string) => string[];
  getHallsForDate: (eventDate: string) => HallDefinition[];
  getMapDataForDate: (eventDate: string) => DayMapData | null;
  getMapTabForDate?: (eventDate: string) => string | null;
  hallDefinitions: HallDefinitionsStore;
  hallRouteSettings: HallRouteSettingsStore;
  handleActivateLateFilter: () => void;
  handleActivatePostponeFilter: () => void;
  handleAddItemFromFocusMode: NonNullable<ShoppingListProps["onAddItem"]>;
  handleAddNewItemFromMap: NonNullable<MapViewProps["onAddNewItem"]>;
  handleAddToExecuteListFromMap: MapViewProps["onAddToExecuteList"];
  handleAddToExecuteListFromMapAtPosition: NonNullable<
    MapViewProps["onAddToExecuteListAtPosition"]
  >;
  handleBatchAddToExecuteListFromMap: NonNullable<
    MapViewProps["onBatchAddToExecuteList"]
  >;
  handleBatchAddToExecuteListFromMapAtPosition: NonNullable<
    MapViewProps["onBatchAddToExecuteListAtPosition"]
  >;
  handleBatchRemoveFromExecuteListFromMap: NonNullable<
    MapViewProps["onBatchRemoveFromExecuteList"]
  >;
  handleBulkAdd: (
    eventName: string,
    items: Omit<ShoppingItem, "id" | "purchaseStatus">[],
    metadata?: BulkAddMetadata,
  ) => Promise<BulkImportResult>;
  handleBulkStatusChange: NonNullable<ShoppingListProps["onBulkStatusChange"]>;
  handleCandidateNumberSort: () => void;
  handleClearBlockFilters: () => void;
  handleClearNewItemDefaults: () => void;
  handleClearRangeSelection: () => void;
  handleCollapseAndOpenNext: NonNullable<
    ShoppingListProps["onCollapseAndOpenNext"]
  >;
  handleDeleteEvent: EventListScreenProps["onDelete"];
  handleBackupExport: NonNullable<EventListScreenProps["onExportBackup"]>;
  handleBackupRestoreRequest: NonNullable<
    EventListScreenProps["onRestoreBackup"]
  >;
  handleDeleteItemFromMap: NonNullable<MapViewProps["onDeleteItem"]>;
  handleDeleteRequest: ShoppingListProps["onDeleteRequest"];
  handleDoneEditing: () => void;
  handleEditRequest: ShoppingListProps["onEditRequest"];
  handleExecuteItemUpdate: ShoppingListProps["onUpdateItem"];
  handleExecuteSpaceGroupOrderChange: NonNullable<
    ShoppingListProps["onSpaceGroupOrderChange"]
  >;
  handleExecuteToggleAllSpaceCollapse: NonNullable<
    ShoppingListProps["onToggleAllSpaceCollapse"]
  >;
  handleExecuteToggleSpaceCollapse: NonNullable<
    ShoppingListProps["onToggleSpaceCollapse"]
  >;
  handleExportEvent: EventListScreenProps["onExport"];
  handleFocusMapRotationAngleChange: (angle: number) => void;
  handleFocusSessionStateChange: (state: FocusModeSessionState) => void;
  handleImportMapData: NonNullable<EventListScreenProps["onImportMap"]>;
  handleMapTabRotationAngleChange: (angle: number) => void;
  handleMapViewportChange: (viewport: MapViewportState) => void;
  handleModeChangeFromFocus: (
    mode: "edit" | "execute",
    lastItemId?: string,
  ) => void;
  handleMoveItem: ShoppingListProps["onMoveItem"];
  handleMoveItemDown: NonNullable<ShoppingListProps["onMoveItemDown"]>;
  handleMoveItemUp: NonNullable<ShoppingListProps["onMoveItemUp"]>;
  handleMoveToExecuteColumn: NonNullable<ShoppingListProps["onMoveToColumn"]>;
  handleMoveToFirstFromMap: MapViewProps["onMoveToFirst"];
  handleMoveToLastFromMap: MapViewProps["onMoveToLast"];
  handleRemoveFromExecuteColumn: NonNullable<
    ShoppingListProps["onRemoveFromColumn"]
  >;
  handleRemoveFromExecuteListFromMap: MapViewProps["onRemoveFromExecuteList"];
  handleRenameEvent: NonNullable<EventListScreenProps["onRename"]>;
  handleReorderExecuteListByHallOrder: NonNullable<
    MapViewProps["onReorderExecuteList"]
  >;
  handleSelectEvent: EventListScreenProps["onSelect"];
  handleSelectItem: ShoppingListProps["onSelectItem"];
  handleSelectSpaceGroupForRange: NonNullable<
    ShoppingListProps["onSelectSpaceGroupForRange"]
  >;
  handleSetSpaceGroupDragItemIds: NonNullable<
    ShoppingListProps["onSetSpaceGroupDragItemIds"]
  >;
  handleToggleAllSpaceCollapse: NonNullable<
    ShoppingListProps["onToggleAllSpaceCollapse"]
  >;
  handleToggleBlockFilter: (block: string) => void;
  handleToggleRangeSelection: NonNullable<
    ShoppingListProps["onToggleRangeSelection"]
  >;
  handleToggleSpaceCollapse: NonNullable<
    ShoppingListProps["onToggleSpaceCollapse"]
  >;
  handleUpdateEvent: NonNullable<EventListScreenProps["onUpdate"]>;
  handleUpdateHallRouteSettings: MapViewProps["onUpdateHallRouteSettings"];
  handleUpdateItem: ShoppingListProps["onUpdateItem"];
  handleUpdateHallOrderForPriorityChangeFromEdit: NonNullable<
    MapViewProps["onUpdateHallOrderForPriorityChange"]
  >;
  handleUpdateItemPriorityFromEdit: NonNullable<
    MapViewProps["onUpdateItemPriority"]
  >;
  highlightedItemId: string | null;
  searchScrollRequest?: { itemId: string; requestId: number } | null;
  onSearchScrollRequestConsumed?: (requestId: number) => void;
  highlightedMapCell: { row: number; col: number } | null;
  /** 「アイテム追加」を開く前に表示していた日（無ければ null）。 */
  importDefaultEventDate?: string | null;
  isMapTab: boolean;
  items: ShoppingItem[];
  itemToEdit: ShoppingItem | null;
  retainedItemIds?: readonly string[];
  layoutMode: LayoutMode;
  mainContentVisible: boolean;
  mapData: MapDataStore;
  mapIsHallOrderOpen: boolean;
  mapIsRouteVisible: boolean;
  mapSelectedHallId: string;
  mapSmartInsertEnabled: boolean;
  mapSmartInsertMode: SmartInsertMode;
  newItemDefaults: { eventDate: string; block: string; number: string } | null;
  numberCellOutlineStyle: NumberCellOutlineStyle;
  purchaseStatusControlMode: PurchaseStatusControlMode;
  rangeEnd: RangeSelectionState;
  rangeStart: RangeSelectionState;
  selectedBlockFilters: Set<string>;
  selectedItemIds: Set<string>;
  setCollapsedSpaces: React.Dispatch<React.SetStateAction<Set<string>>>;
  setFocusModeMapVisible: React.Dispatch<React.SetStateAction<boolean>>;
  setLayoutMode: React.Dispatch<React.SetStateAction<LayoutMode>>;
  setMapIsHallOrderOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMapIsRouteVisible: (visible: boolean) => void;
  setMapSelectedHallId: React.Dispatch<React.SetStateAction<string>>;
  setSpaceGroupingEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  showLateFilterButton: boolean;
  showPostponeFilterButton: boolean;
  spaceGroupingEnabled: boolean;
  vertexGuideOptions: VertexGuideOptions;
  vertexSelectionMode: VertexSelectionMode;
  visibleItems: ShoppingItem[];
  visitListPanelOpen: boolean;
  zoomLevel: number;
};

export type AppMainContentModel = {
  readonly navigation: Pick<
    AppMainContentFields,
    | "activeEventDate"
    | "activeEventName"
    | "activeTab"
    | "currentMode"
    | "eventDates"
    | "importDefaultEventDate"
    | "isMapTab"
    | "mainContentVisible"
  >;
  readonly events: Pick<
    AppMainContentFields,
    "eventLists" | "exportFileInputRef"
  >;
  readonly list: Pick<
    AppMainContentFields,
    | "availableBlocks"
    | "blocksWithPriorityRemarks"
    | "candidateColumnItems"
    | "candidateNumberSortDirection"
    | "collapsedSpaces"
    | "duplicateCircleItemIds"
    | "executeCollapsedSpaces"
    | "executeColumnItems"
    | "executeModeItems"
    | "executeSpaceGroupingEnabled"
    | "executeWalkVisitOrder"
    | "executeListStartKey"
    | "items"
    | "itemToEdit"
    | "retainedItemIds"
    | "newItemDefaults"
    | "rangeEnd"
    | "rangeStart"
    | "selectedBlockFilters"
    | "selectedItemIds"
    | "showLateFilterButton"
    | "showPostponeFilterButton"
    | "spaceGroupingEnabled"
    | "visibleItems"
  >;
  readonly map: Pick<
    AppMainContentFields,
    | "cellSelectionMode"
    | "currentHallRouteSettings"
    | "currentHalls"
    | "currentMapData"
    | "currentMapExecuteItemIds"
    | "currentMapTabName"
    | "mapOperationScope"
    | "currentMapTabRotationState"
    | "currentMapTabViewport"
    | "getHallOrderForDate"
    | "getHallsForDate"
    | "getMapDataForDate"
    | "getMapTabForDate"
    | "hallDefinitions"
    | "hallRouteSettings"
    | "highlightedItemId"
    | "searchScrollRequest"
    | "onSearchScrollRequestConsumed"
    | "highlightedMapCell"
    | "mapData"
    | "mapIsHallOrderOpen"
    | "mapIsRouteVisible"
    | "mapSelectedHallId"
    | "mapSmartInsertEnabled"
    | "mapSmartInsertMode"
    | "vertexGuideOptions"
    | "vertexSelectionMode"
    | "visitListPanelOpen"
  >;
  readonly focus: Pick<
    AppMainContentFields,
    | "currentFocusMapRotationState"
    | "currentFocusResumeState"
    | "currentFocusSessionKey"
  >;
  readonly ui: Pick<
    AppMainContentFields,
    | "deferredPhaseWalkOrder"
    | "disableLimitedPurchaseQuantityCheck"
    | "disablePriceUndefinedCheck"
    | "layoutMode"
    | "numberCellOutlineStyle"
    | "postEventDistributionCheckEnabled"
    | "purchaseStatusControlMode"
    | "skipLimitedPurchaseForSingleQuantity"
    | "zoomLevel"
  >;
};

export type AppMainContentActions = {
  readonly events: Pick<
    AppMainContentFields,
    | "handleBackupExport"
    | "handleBackupRestoreRequest"
    | "handleBulkAdd"
    | "handleDeleteEvent"
    | "handleExportEvent"
    | "handleImportMapData"
    | "handleRenameEvent"
    | "handleSelectEvent"
    | "handleUpdateEvent"
  >;
  readonly list: Pick<
    AppMainContentFields,
    | "handleActivateLateFilter"
    | "handleActivatePostponeFilter"
    | "handleBulkStatusChange"
    | "handleCandidateNumberSort"
    | "handleClearBlockFilters"
    | "handleClearNewItemDefaults"
    | "handleClearRangeSelection"
    | "handleCollapseAndOpenNext"
    | "handleDeleteRequest"
    | "handleDoneEditing"
    | "handleEditRequest"
    | "handleExecuteItemUpdate"
    | "handleExecuteSpaceGroupOrderChange"
    | "handleExecuteToggleAllSpaceCollapse"
    | "handleExecuteToggleSpaceCollapse"
    | "handleMoveItem"
    | "handleMoveItemDown"
    | "handleMoveItemUp"
    | "handleMoveToExecuteColumn"
    | "handleRemoveFromExecuteColumn"
    | "handleSelectItem"
    | "handleSelectSpaceGroupForRange"
    | "handleSetSpaceGroupDragItemIds"
    | "handleToggleAllSpaceCollapse"
    | "handleToggleBlockFilter"
    | "handleToggleRangeSelection"
    | "handleToggleSpaceCollapse"
    | "handleUpdateItem"
    | "setCollapsedSpaces"
    | "setSpaceGroupingEnabled"
  >;
  readonly map: Pick<
    AppMainContentFields,
    | "handleAddNewItemFromMap"
    | "handleAddToExecuteListFromMap"
    | "handleAddToExecuteListFromMapAtPosition"
    | "handleBatchAddToExecuteListFromMap"
    | "handleBatchAddToExecuteListFromMapAtPosition"
    | "handleBatchRemoveFromExecuteListFromMap"
    | "handleDeleteItemFromMap"
    | "handleMapTabRotationAngleChange"
    | "handleMapViewportChange"
    | "handleMoveToFirstFromMap"
    | "handleMoveToLastFromMap"
    | "handleRemoveFromExecuteListFromMap"
    | "handleReorderExecuteListByHallOrder"
    | "handleUpdateHallRouteSettings"
    | "handleUpdateHallOrderForPriorityChangeFromEdit"
    | "handleUpdateItemPriorityFromEdit"
    | "setMapIsHallOrderOpen"
    | "setMapIsRouteVisible"
    | "setMapSelectedHallId"
  >;
  readonly focus: Pick<
    AppMainContentFields,
    | "handleAddItemFromFocusMode"
    | "handleFocusMapRotationAngleChange"
    | "handleFocusSessionStateChange"
    | "handleModeChangeFromFocus"
    | "setFocusModeMapVisible"
  >;
  readonly ui: Pick<AppMainContentFields, "setLayoutMode">;
};

export type AppMainContentProps = {
  readonly eventGeneration?: number;
  readonly onPlacementRejected?: (message: string) => void;
  readonly model: AppMainContentModel;
  readonly actions: AppMainContentActions;
  /** 共有が有効な版だけ渡される。イベント一覧の上の1行と、イベントごとの「共有」。 */
  readonly eventListSharing?: {
    readonly row: React.ReactNode;
    readonly onShare: (eventName: string) => void;
    /** 共有が続いているイベントの削除を断る理由。削除できるときは null。 */
    readonly deleteBlockedReason?: (eventName: string) => string | null;
  } | null;
  /**
   * 地図の画面で、この端末の回る順番の代わりに描く回る順番（共有：他の参加者のもの）。
   * 表示している間、地図からの実行リストと回る順番の変更は行わず、理由を `onRefused` へ渡す。
   */
  /**
   * 候補アイテムの枠の中、「ブロックでフィルタ:」の行の上へ出す行（共有の filter）。
   * ブロックが無く、絞り込みの行が出ない場合も出す。
   */
  readonly candidateFilterSlot?: React.ReactNode;
  /**
   * 候補アイテムの見出しを畳んでいる間、畳んだ行へ出す文（共有の filter が入っているとき）。
   * 絞り込みが、見えないまま効くのを避ける。
   */
  readonly candidateFilterCollapsedNote?: string | null;
  /** 一覧のドラッグが始まった・終わったことを知らせる。 */
  readonly onDragActivityChange?: (active: boolean) => void;
  /** 共有: 他のメンバーの実行リストにある品目の印（地図へ出す）。 */
  readonly memberPlacements?: ExternalMemberPlacements | null;
  readonly externalRouteView?: {
    readonly view: ExternalRouteView;
    readonly onRefused: (reason: string) => void;
  } | null;
};

const AppMainContent: React.FC<AppMainContentProps> = ({
  model,
  actions,
  eventGeneration = 0,
  onPlacementRejected,
  eventListSharing = null,
  candidateFilterSlot = null,
  candidateFilterCollapsedNote = null,
  onDragActivityChange,
  memberPlacements = null,
  externalRouteView = null,
}) => {
  const {
    navigation: {
      activeEventDate,
      activeEventName,
      activeTab,
      currentMode,
      eventDates,
      importDefaultEventDate,
      isMapTab,
      mainContentVisible,
    },
    events: { eventLists, exportFileInputRef },
    list: {
      availableBlocks,
      blocksWithPriorityRemarks,
      candidateColumnItems,
      candidateNumberSortDirection,
      collapsedSpaces,
      duplicateCircleItemIds,
      executeCollapsedSpaces,
      executeColumnItems,
      executeModeItems,
      executeSpaceGroupingEnabled,
      executeWalkVisitOrder,
      executeListStartKey,
      items,
      itemToEdit,
      retainedItemIds,
      newItemDefaults,
      rangeEnd,
      rangeStart,
      selectedBlockFilters,
      selectedItemIds,
      showLateFilterButton,
      showPostponeFilterButton,
      spaceGroupingEnabled,
      visibleItems,
    },
    map: {
      cellSelectionMode,
      currentHallRouteSettings,
      currentHalls,
      currentMapData,
      currentMapExecuteItemIds,
      currentMapTabName,
      mapOperationScope,
      currentMapTabRotationState,
      currentMapTabViewport,
      getHallOrderForDate,
      getHallsForDate,
      getMapDataForDate,
      getMapTabForDate,
      hallDefinitions,
      hallRouteSettings,
      highlightedItemId,
      searchScrollRequest,
      onSearchScrollRequestConsumed,
      highlightedMapCell,
      mapData,
      mapIsHallOrderOpen,
      mapIsRouteVisible,
      mapSelectedHallId,
      mapSmartInsertEnabled,
      mapSmartInsertMode,
      vertexGuideOptions,
      vertexSelectionMode,
      visitListPanelOpen,
    },
    focus: {
      currentFocusMapRotationState,
      currentFocusResumeState,
      currentFocusSessionKey,
    },
    ui: {
      deferredPhaseWalkOrder,
      disableLimitedPurchaseQuantityCheck,
      disablePriceUndefinedCheck,
      layoutMode,
      numberCellOutlineStyle,
      postEventDistributionCheckEnabled,
      purchaseStatusControlMode,
      skipLimitedPurchaseForSingleQuantity,
      zoomLevel,
    },
  } = model;
  const {
    events: {
      handleBackupExport,
      handleBackupRestoreRequest,
      handleBulkAdd,
      handleDeleteEvent,
      handleExportEvent,
      handleImportMapData,
      handleRenameEvent,
      handleSelectEvent,
      handleUpdateEvent,
    },
    list: {
      handleActivateLateFilter,
      handleActivatePostponeFilter,
      handleBulkStatusChange,
      handleCandidateNumberSort,
      handleClearBlockFilters,
      handleClearNewItemDefaults,
      handleClearRangeSelection,
      handleCollapseAndOpenNext,
      handleDeleteRequest,
      handleDoneEditing,
      handleEditRequest,
      handleExecuteItemUpdate,
      handleExecuteSpaceGroupOrderChange,
      handleExecuteToggleAllSpaceCollapse,
      handleExecuteToggleSpaceCollapse,
      handleMoveItem,
      handleMoveItemDown,
      handleMoveItemUp,
      handleMoveToExecuteColumn,
      handleRemoveFromExecuteColumn,
      handleSelectItem,
      handleSelectSpaceGroupForRange,
      handleSetSpaceGroupDragItemIds,
      handleToggleAllSpaceCollapse,
      handleToggleBlockFilter,
      handleToggleRangeSelection,
      handleToggleSpaceCollapse,
      handleUpdateItem,
      setCollapsedSpaces,
      setSpaceGroupingEnabled,
    },
    map: {
      handleAddNewItemFromMap,
      handleAddToExecuteListFromMap,
      handleAddToExecuteListFromMapAtPosition,
      handleBatchAddToExecuteListFromMap,
      handleBatchAddToExecuteListFromMapAtPosition,
      handleBatchRemoveFromExecuteListFromMap,
      handleDeleteItemFromMap,
      handleMapTabRotationAngleChange,
      handleMapViewportChange,
      handleMoveToFirstFromMap,
      handleMoveToLastFromMap,
      handleRemoveFromExecuteListFromMap,
      handleReorderExecuteListByHallOrder,
      handleUpdateHallRouteSettings,
      handleUpdateHallOrderForPriorityChangeFromEdit,
      handleUpdateItemPriorityFromEdit,
      setMapIsHallOrderOpen,
      setMapIsRouteVisible,
      setMapSelectedHallId,
    },
    focus: {
      handleAddItemFromFocusMode,
      handleFocusMapRotationAngleChange,
      handleFocusSessionStateChange,
      handleModeChangeFromFocus,
      setFocusModeMapVisible,
    },
    ui: { setLayoutMode },
  } = actions;

  const currentMapRouteHallOrder = React.useMemo(
    () => (activeEventDate ? getHallOrderForDate(activeEventDate) : []),
    [activeEventDate, getHallOrderForDate],
  );
  // 他の参加者の回る順番を表示している間は、その順番を経路の計算へ渡し、地図からの
  // 実行リストと回る順番の変更を止める（この端末の実行リストへは書き込まない）。
  const shownRoute =
    externalRouteView &&
    externalRouteView.view.eventName === activeEventName &&
    externalRouteView.view.day === activeEventDate
      ? externalRouteView
      : null;
  const refuseRouteChange = React.useCallback(() => {
    if (shownRoute) shownRoute.onRefused(shownRoute.view.refusal);
  }, [shownRoute]);
  const shownRouteListChange = shownRoute?.view.list?.onOpenChange;
  const closeShownRouteList = React.useCallback(() => {
    shownRouteListChange?.(false);
  }, [shownRouteListChange]);
  const refuseRouteChangeAtPosition = React.useCallback(() => {
    refuseRouteChange();
    return false;
  }, [refuseRouteChange]);
  const mapRouteProps: Pick<
    MapViewProps,
    | "executeModeItemIds"
    | "routeHallOrder"
    | "hallRouteSettings"
    | "onAddToExecuteList"
    | "onAddToExecuteListAtPosition"
    | "onRemoveFromExecuteList"
    | "onBatchAddToExecuteList"
    | "onBatchAddToExecuteListAtPosition"
    | "onBatchRemoveFromExecuteList"
    | "onMoveToFirst"
    | "onMoveToLast"
    | "onUpdateHallRouteSettings"
    | "onReorderExecuteList"
  > = shownRoute
    ? {
        // 全員の回る順番（`together`）では、地図の経路は自分のもののままにし、他の人の経路を
        // 重ねて描く。変更は、1人を表示しているときと同じく止める。
        ...(shownRoute.view.together
          ? {
              executeModeItemIds: currentMapExecuteItemIds,
              routeHallOrder: currentMapRouteHallOrder,
              hallRouteSettings: currentHallRouteSettings,
            }
          : {
              executeModeItemIds: shownRoute.view.executeItemIds,
              routeHallOrder: shownRoute.view.hallRouteSettings.hallOrder,
              hallRouteSettings: shownRoute.view.hallRouteSettings,
            }),
        onAddToExecuteList: refuseRouteChange,
        onAddToExecuteListAtPosition: refuseRouteChangeAtPosition,
        onRemoveFromExecuteList: refuseRouteChange,
        onBatchAddToExecuteList: refuseRouteChange,
        onBatchAddToExecuteListAtPosition: refuseRouteChangeAtPosition,
        onBatchRemoveFromExecuteList: refuseRouteChange,
        onMoveToFirst: refuseRouteChange,
        onMoveToLast: refuseRouteChange,
        onUpdateHallRouteSettings: refuseRouteChange,
        onReorderExecuteList: refuseRouteChange,
      }
    : {
        executeModeItemIds: currentMapExecuteItemIds,
        routeHallOrder: currentMapRouteHallOrder,
        hallRouteSettings: currentHallRouteSettings,
        onAddToExecuteList: handleAddToExecuteListFromMap,
        onAddToExecuteListAtPosition: handleAddToExecuteListFromMapAtPosition,
        onRemoveFromExecuteList: handleRemoveFromExecuteListFromMap,
        onBatchAddToExecuteList: handleBatchAddToExecuteListFromMap,
        onBatchAddToExecuteListAtPosition:
          handleBatchAddToExecuteListFromMapAtPosition,
        onBatchRemoveFromExecuteList: handleBatchRemoveFromExecuteListFromMap,
        onMoveToFirst: handleMoveToFirstFromMap,
        onMoveToLast: handleMoveToLastFromMap,
        onUpdateHallRouteSettings: handleUpdateHallRouteSettings,
        onReorderExecuteList: handleReorderExecuteListByHallOrder,
      };

  // 編集モードの「全て折りたたむ／全て展開」の表示。表示しているスペースがすべて畳まれているときだけ
  // 「全て展開」にする。キーは、それぞれの列の一覧と同じ作り方・同じホール・マップで求める。
  // ボタンを表示しないとき（編集モード以外、「スペース別」オフ）は求めない。
  const editSpaceGroupKeys = React.useMemo(() => {
    if (currentMode !== "edit" || !spaceGroupingEnabled) return [];
    return [
      ...new Set([
        ...collectSpaceGroupKeys(executeColumnItems, "execute", {
          mapData: getMapDataForDate(activeEventDate),
          hallDefinitions: getHallsForDate(activeEventDate),
        }),
        ...collectSpaceGroupKeys(
          candidateColumnItems,
          "candidate",
          CANDIDATE_COLUMN_PLACEMENT_CONTEXT,
        ),
      ]),
    ];
  }, [
    activeEventDate,
    candidateColumnItems,
    currentMode,
    executeColumnItems,
    getHallsForDate,
    getMapDataForDate,
    spaceGroupingEnabled,
  ]);

  const allEditSpaceGroupsCollapsed =
    editSpaceGroupKeys.length > 0 &&
    editSpaceGroupKeys.every((groupKey) => collapsedSpaces.has(groupKey));

  // 編集モードの列の見出しを畳んでいるか。列ごとに別々で、この端末に覚える（ECS-DEC-4・5）。
  const [editHeaderCollapse, setEditHeaderCollapse] = React.useState(() =>
    readEditColumnHeaderCollapse(),
  );
  // 続けて押しても前の押下を落とさないよう、最新の値は ref で持つ。
  const editHeaderCollapseRef = React.useRef(editHeaderCollapse);
  const toggleEditHeader = (column: EditColumn) => {
    const current = editHeaderCollapseRef.current;
    const next = { ...current, [column]: !current[column] };
    editHeaderCollapseRef.current = next;
    setEditHeaderCollapse(next);
    writeEditColumnHeaderCollapse(next);
  };
  const candidateCollapsedNotes: EditColumnHeaderNote[] = [];
  if (selectedBlockFilters.size > 0)
    candidateCollapsedNotes.push({
      key: "block-filter",
      text: `絞込 ${selectedBlockFilters.size}`,
      tone: "filter",
    });
  if (candidateFilterCollapsedNote)
    candidateCollapsedNotes.push({
      key: "placement-filter",
      text: candidateFilterCollapsedNote,
      tone: "notice",
    });
  const executeScrollRef = React.useRef<HTMLDivElement>(null);
  const candidateScrollRef = React.useRef<HTMLDivElement>(null);
  const editScrollResetKey = JSON.stringify([activeEventName, activeEventDate]);
  // 表示倍率を掛けた枠を出しているとき（下の、日付のタブの中身）だけ、main の高さを合わせる。
  const zoomFrameVisible = Boolean(
    activeEventName && mainContentVisible && !isMapTab,
  );
  const zoomRoomClass = zoomFrameVisible
    ? APP_ZOOM_ROOM_CLASS_BY_LEVEL[zoomLevel]
    : undefined;

  return (
    <main
      className={
        zoomRoomClass ? `${APP_MAIN_CLASS} ${zoomRoomClass}` : APP_MAIN_CLASS
      }
    >
      {activeTab === "eventList" && (
        <EventListScreen
          eventNames={Object.keys(eventLists).sort()}
          onSelect={handleSelectEvent}
          onDelete={handleDeleteEvent}
          onExport={handleExportEvent}
          onUpdate={handleUpdateEvent}
          onRename={(oldName) => handleRenameEvent(oldName)}
          onImportMap={handleImportMapData}
          onImportExportFile={() => exportFileInputRef.current?.click()}
          onExportBackup={handleBackupExport}
          onRestoreBackup={handleBackupRestoreRequest}
          sharingRow={eventListSharing?.row}
          onShare={eventListSharing?.onShare}
          deleteBlockedReason={eventListSharing?.deleteBlockedReason}
        />
      )}
      {activeTab === "import" && (
        <Suspense
          fallback={
            <div className="flex justify-center p-8">
              <div className="animate-spin h-8 w-8 border-4 border-blue-500 border-t-transparent rounded-full" />
            </div>
          }
        >
          <ImportScreen
            onBulkAdd={handleBulkAdd}
            activeEventName={activeEventName}
            itemToEdit={itemToEdit}
            onUpdateItem={handleUpdateItem}
            onDoneEditing={handleDoneEditing}
            newItemDefaults={newItemDefaults}
            onClearNewItemDefaults={handleClearNewItemDefaults}
            defaultEventDate={importDefaultEventDate}
            eventDateOptions={eventDates}
            existingItems={
              activeEventName
                ? recordEntry(eventLists, activeEventName)
                : undefined
            }
          />
        </Suspense>
      )}
      {/* 表示処理の補足 */}
      {activeEventName && isMapTab && currentMapData && currentMapTabName && (
        <MapView
          mapData={currentMapData}
          mapName={currentMapTabName}
          operationScope={mapOperationScope}
          viewportScope={JSON.stringify([
            activeEventName,
            eventGeneration,
            currentMapTabName,
          ])}
          eventDate={activeEventDate}
          items={items}
          {...mapRouteProps}
          onUpdateItem={handleUpdateItem}
          onUpdateItemPriority={handleUpdateItemPriorityFromEdit}
          onUpdateHallOrderForPriorityChange={
            handleUpdateHallOrderForPriorityChangeFromEdit
          }
          onDeleteItem={handleDeleteItemFromMap}
          onEditRequest={handleEditRequest}
          onAddNewItem={handleAddNewItemFromMap}
          onAddItem={handleAddItemFromFocusMode}
          halls={currentHalls}
          vertexSelectionMode={vertexSelectionMode}
          cellSelectionMode={cellSelectionMode}
          highlightedCell={visitListPanelOpen ? highlightedMapCell : null}
          externalSelectedHallId={mapSelectedHallId}
          onSelectedHallIdChange={setMapSelectedHallId}
          externalIsRouteVisible={mapIsRouteVisible}
          onRouteVisibleChange={setMapIsRouteVisible}
          externalIsHallOrderOpen={mapIsHallOrderOpen}
          onHallOrderOpenChange={setMapIsHallOrderOpen}
          hideInternalControls={true}
          smartInsertEnabled={mapSmartInsertEnabled}
          smartInsertMode={mapSmartInsertMode}
          rotationAngle={currentMapTabRotationState.mapTabAngle}
          onRotationAngleChange={handleMapTabRotationAngleChange}
          selectionGuideOptions={vertexGuideOptions}
          initialViewport={currentMapTabViewport}
          onViewportChange={handleMapViewportChange}
          numberCellOutlineStyle={numberCellOutlineStyle}
          visitListHeading={
            shownRoute?.view.list?.open ? shownRoute.view.list.heading : null
          }
          visitListNote={shownRoute?.view.list?.note}
          onVisitListClose={closeShownRouteList}
          memberPlacements={memberPlacements}
          memberPlacementOwnItemIds={currentMapExecuteItemIds}
          routeLayers={shownRoute?.view.together ?? null}
        />
      )}
      {activeEventName && mainContentVisible && !isMapTab && (
        <div
          className={`${
            APP_ZOOM_CLASS_BY_LEVEL[zoomLevel] ?? APP_ZOOM_CLASS_BY_LEVEL[100]
          }${currentMode === "edit" ? " esp-edit-zoom-frame" : ""}`}
        >
          {currentMode === "edit" ? (
            <ShoppingDragProvider
              eventName={activeEventName}
              day={activeEventDate}
              generation={eventGeneration}
              onPlacementRejected={onPlacementRejected}
            >
              {onDragActivityChange && (
                <ShoppingDragActivity onChange={onDragActivityChange} />
              )}
              {/*
                Reserve 40px chain targets with 2px clearance on both sides.
                2列の高さは画面に合わせ、一覧は列ごとの入れ物の中でスクロールする
                （画面全体はスクロールしない。見出しは、いつも表示する）。
              */}
              <div className="esp-edit-columns grid grid-cols-2 grid-rows-[minmax(0,1fr)] gap-x-11">
                {/* 表示処理の補足 */}
                <ShoppingDragColumnSurface
                  column="execute"
                  className="flex min-h-0 min-w-0 flex-col gap-2"
                >
                  <EditColumnHeader
                    column="execute"
                    collapsed={editHeaderCollapse.execute}
                    onToggle={() => toggleEditHeader("execute")}
                    layoutMode={layoutMode}
                    title="実行リストアイテム"
                    shortTitle="実行リスト"
                    actions={
                      <div
                        className={
                          layoutMode === "smartphone"
                            ? "contents"
                            : "flex flex-col items-end gap-2"
                        }
                      >
                        <button
                          onClick={() => {
                            setSpaceGroupingEnabled((prev: boolean) => !prev);
                            setCollapsedSpaces(new Set());
                            handleClearRangeSelection();
                          }}
                          aria-label="スペース別"
                          aria-pressed={spaceGroupingEnabled}
                          title="スペース別"
                          className={`flex-none whitespace-nowrap px-2 py-0.5 text-xs font-medium rounded transition-colors ${
                            spaceGroupingEnabled
                              ? "bg-blue-600 text-white dark:bg-blue-600"
                              : "bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600"
                          }`}
                        >
                          {layoutMode === "smartphone" ? (
                            // 狭い列では文字が折り返すため、見出しと行をまとめた形の記号で示す。
                            <svg
                              viewBox="0 0 20 20"
                              aria-hidden="true"
                              className="h-5 w-5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                            >
                              <path d="M3 4h14" strokeWidth="2.6" />
                              <path d="M7 8h10M7 11.5h10" />
                              <path d="M3 15h14" strokeWidth="2.6" />
                              <path d="M7 18.5h10" />
                            </svg>
                          ) : (
                            "スペース別"
                          )}
                        </button>
                        {spaceGroupingEnabled && (
                          <button
                            onClick={() =>
                              handleToggleAllSpaceCollapse(
                                !allEditSpaceGroupsCollapsed,
                              )
                            }
                            className="ml-auto whitespace-nowrap text-xs px-2 py-1 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors"
                          >
                            {allEditSpaceGroupsCollapsed
                              ? "全て展開"
                              : "全て折りたたむ"}
                          </button>
                        )}
                      </div>
                    }
                  >
                    <p className="text-xs text-blue-700 dark:text-blue-300 mb-3">
                      実行対象として選択中のアイテムを管理します。
                    </p>
                  </EditColumnHeader>
                  <div
                    ref={executeScrollRef}
                    data-list-scroll-container="execute"
                  >
                    <EditColumnScrollReset
                      containerRef={executeScrollRef}
                      resetKey={editScrollResetKey}
                    />
                    <ShoppingList
                      dragSourceItems={items}
                      dragExecuteOrder={
                        executeModeItems[activeEventName]?.[activeEventDate]
                      }
                      items={executeColumnItems}
                      onUpdateItem={handleUpdateItem}
                      onMoveItem={handleMoveItem}
                      onEditRequest={handleEditRequest}
                      retainedItemIds={retainedItemIds}
                      appZoomLevel={zoomLevel}
                      onDeleteRequest={handleDeleteRequest}
                      selectedItemIds={selectedItemIds}
                      onSelectItem={handleSelectItem}
                      onRemoveFromColumn={handleRemoveFromExecuteColumn}
                      onMoveToColumn={handleMoveToExecuteColumn}
                      columnType="execute"
                      currentDay={activeEventDate}
                      rangeScopeId={activeEventName ?? ""}
                      onMoveItemUp={handleMoveItemUp}
                      onMoveItemDown={handleMoveItemDown}
                      rangeStart={rangeStart}
                      rangeEnd={rangeEnd}
                      onToggleRangeSelection={handleToggleRangeSelection}
                      duplicateCircleItemIds={duplicateCircleItemIds}
                      highlightedItemId={highlightedItemId}
                      searchScrollRequest={searchScrollRequest}
                      onSearchScrollRequestConsumed={
                        onSearchScrollRequestConsumed
                      }
                      layoutMode={layoutMode}
                      viewMode="edit"
                      showHallGroups={!spaceGroupingEnabled}
                      hallDefinitions={getHallsForDate(activeEventDate)}
                      hallOrder={getHallOrderForDate(activeEventDate)}
                      mapData={getMapDataForDate(activeEventDate)}
                      showSpaceGroups={spaceGroupingEnabled}
                      collapsedSpaces={collapsedSpaces}
                      onToggleSpaceCollapse={handleToggleSpaceCollapse}
                      onSetSpaceGroupDragItemIds={
                        handleSetSpaceGroupDragItemIds
                      }
                      onSelectSpaceGroupForRange={
                        handleSelectSpaceGroupForRange
                      }
                      onAddItem={handleAddItemFromFocusMode}
                      purchaseStatusControlMode={purchaseStatusControlMode}
                      skipLimitedPurchaseForSingleQuantity={
                        skipLimitedPurchaseForSingleQuantity
                      }
                    />
                  </div>
                </ShoppingDragColumnSurface>

                {/* 表示処理の補足 */}
                <ShoppingDragColumnSurface
                  column="candidate"
                  className="flex min-h-0 min-w-0 flex-col gap-2"
                >
                  <EditColumnHeader
                    column="candidate"
                    collapsed={editHeaderCollapse.candidate}
                    onToggle={() => toggleEditHeader("candidate")}
                    layoutMode={layoutMode}
                    title="候補アイテム"
                    shortTitle="候補"
                    collapsedNotes={candidateCollapsedNotes}
                  >
                    <p className="text-xs text-slate-600 dark:text-slate-400 mb-2">
                      このリストから選択したアイテムを実行リストへ移動します。
                    </p>
                    {candidateFilterSlot}
                    {availableBlocks.length > 0 && (
                      <div className="mt-3">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            ブロックでフィルタ:
                          </span>
                          <div className="flex items-center gap-2">
                            {selectedBlockFilters.size > 0 && (
                              <>
                                <button
                                  onClick={handleCandidateNumberSort}
                                  className={`p-1.5 rounded-md transition-colors ${
                                    candidateNumberSortDirection
                                      ? "bg-blue-100 text-blue-600 dark:bg-blue-900/50 dark:text-blue-300"
                                      : "bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-600"
                                  }`}
                                  title={
                                    candidateNumberSortDirection === "desc"
                                      ? "番号を降順で並べ替え"
                                      : candidateNumberSortDirection === "asc"
                                        ? "番号を昇順で並べ替え"
                                        : "番号で並べ替え"
                                  }
                                >
                                  {candidateNumberSortDirection === "desc" ? (
                                    <SortDescendingIcon className="w-4 h-4" />
                                  ) : (
                                    <SortAscendingIcon className="w-4 h-4" />
                                  )}
                                </button>
                                <button
                                  onClick={handleClearBlockFilters}
                                  className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 underline"
                                >
                                  すべて解除
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {availableBlocks.map((block: string) => (
                            <button
                              key={block}
                              onClick={() => handleToggleBlockFilter(block)}
                              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                                selectedBlockFilters.has(block)
                                  ? "bg-blue-600 text-white dark:bg-blue-600"
                                  : blocksWithPriorityRemarks.has(block)
                                    ? "bg-yellow-300 dark:bg-yellow-600 text-slate-700 dark:text-slate-300 hover:bg-yellow-400 dark:hover:bg-yellow-500 border border-slate-300 dark:border-slate-600"
                                    : "bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600"
                              }`}
                            >
                              {block}
                            </button>
                          ))}
                        </div>
                        {selectedBlockFilters.size > 0 && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-2">
                            選択中: {selectedBlockFilters.size}件のブロック
                          </p>
                        )}
                      </div>
                    )}
                  </EditColumnHeader>
                  <div
                    ref={candidateScrollRef}
                    data-list-scroll-container="candidate"
                  >
                    <EditColumnScrollReset
                      containerRef={candidateScrollRef}
                      resetKey={editScrollResetKey}
                    />
                    <ShoppingList
                      candidateNumberSortDirection={
                        candidateNumberSortDirection
                      }
                      dragSourceItems={items}
                      items={candidateColumnItems}
                      onUpdateItem={handleUpdateItem}
                      onMoveItem={handleMoveItem}
                      onEditRequest={handleEditRequest}
                      retainedItemIds={retainedItemIds}
                      appZoomLevel={zoomLevel}
                      onDeleteRequest={handleDeleteRequest}
                      selectedItemIds={selectedItemIds}
                      onSelectItem={handleSelectItem}
                      onMoveToColumn={handleMoveToExecuteColumn}
                      onRemoveFromColumn={handleRemoveFromExecuteColumn}
                      columnType="candidate"
                      currentDay={activeEventDate}
                      rangeScopeId={activeEventName ?? ""}
                      rangeStart={rangeStart}
                      rangeEnd={rangeEnd}
                      onToggleRangeSelection={handleToggleRangeSelection}
                      duplicateCircleItemIds={duplicateCircleItemIds}
                      highlightedItemId={highlightedItemId}
                      searchScrollRequest={searchScrollRequest}
                      onSearchScrollRequestConsumed={
                        onSearchScrollRequestConsumed
                      }
                      layoutMode={layoutMode}
                      viewMode="edit"
                      showSpaceGroups={spaceGroupingEnabled}
                      collapsedSpaces={collapsedSpaces}
                      onToggleSpaceCollapse={handleToggleSpaceCollapse}
                      onSetSpaceGroupDragItemIds={
                        handleSetSpaceGroupDragItemIds
                      }
                      onSelectSpaceGroupForRange={
                        handleSelectSpaceGroupForRange
                      }
                      onAddItem={handleAddItemFromFocusMode}
                      purchaseStatusControlMode={purchaseStatusControlMode}
                      skipLimitedPurchaseForSingleQuantity={
                        skipLimitedPurchaseForSingleQuantity
                      }
                    />
                  </div>
                </ShoppingDragColumnSurface>
              </div>
            </ShoppingDragProvider>
          ) : currentMode === "focus" ? (
            <Suspense
              fallback={
                <div className="flex justify-center p-8">
                  <div className="animate-spin h-8 w-8 border-4 border-blue-500 border-t-transparent rounded-full" />
                </div>
              }
            >
              <FocusModeContainer
                key={currentFocusSessionKey || "focus-mode"}
                activeEventName={activeEventName}
                activeTab={activeTab}
                eventDates={eventDates}
                items={items}
                executeModeItems={executeModeItems}
                mapData={mapData}
                resolvedMapKey={getMapTabForDate?.(activeEventDate)}
                hallDefinitions={hallDefinitions}
                hallRouteSettings={hallRouteSettings}
                onUpdateItem={handleUpdateItem}
                onModeChange={handleModeChangeFromFocus}
                layoutMode={layoutMode}
                onLayoutModeChange={setLayoutMode}
                onMapVisibilityChange={setFocusModeMapVisible}
                onAddItem={handleAddItemFromFocusMode}
                onEditRequest={handleEditRequest}
                retainedItemIds={retainedItemIds}
                onDeleteRequest={handleDeleteRequest}
                appZoomLevel={zoomLevel}
                resumeState={currentFocusResumeState}
                onSessionStateChange={handleFocusSessionStateChange}
                mapRotationAngle={currentFocusMapRotationState.focusModeAngle}
                mapInitialRotationAngle={
                  currentFocusMapRotationState.initialAngle
                }
                onMapRotationAngleChange={handleFocusMapRotationAngleChange}
                numberCellOutlineStyle={numberCellOutlineStyle}
                disablePriceUndefinedCheck={disablePriceUndefinedCheck}
                disableLimitedPurchaseQuantityCheck={
                  disableLimitedPurchaseQuantityCheck
                }
                skipLimitedPurchaseForSingleQuantity={
                  skipLimitedPurchaseForSingleQuantity
                }
                postEventDistributionCheckEnabled={
                  postEventDistributionCheckEnabled
                }
                deferredPhaseWalkOrder={deferredPhaseWalkOrder}
                purchaseStatusControlMode={purchaseStatusControlMode}
              />
            </Suspense>
          ) : (
            <ShoppingList
              items={visibleItems}
              onUpdateItem={handleExecuteItemUpdate}
              onMoveItem={handleMoveItem}
              onEditRequest={handleEditRequest}
              retainedItemIds={retainedItemIds}
              appZoomLevel={zoomLevel}
              onDeleteRequest={handleDeleteRequest}
              selectedItemIds={selectedItemIds}
              onSelectItem={handleSelectItem}
              columnType="execute"
              currentDay={activeEventDate}
              rangeScopeId={activeEventName ?? ""}
              onMoveItemUp={handleMoveItemUp}
              onMoveItemDown={handleMoveItemDown}
              rangeStart={rangeStart}
              rangeEnd={rangeEnd}
              onToggleRangeSelection={handleToggleRangeSelection}
              duplicateCircleItemIds={duplicateCircleItemIds}
              highlightedItemId={highlightedItemId}
              searchScrollRequest={searchScrollRequest}
              onSearchScrollRequestConsumed={onSearchScrollRequestConsumed}
              layoutMode={layoutMode}
              viewMode="execute"
              showSpaceGroups={executeSpaceGroupingEnabled}
              showHallGroups={!executeSpaceGroupingEnabled}
              walkVisitOrder={executeWalkVisitOrder}
              listStartKey={executeListStartKey}
              collapsedSpaces={executeCollapsedSpaces}
              onToggleSpaceCollapse={handleExecuteToggleSpaceCollapse}
              onToggleAllSpaceCollapse={handleExecuteToggleAllSpaceCollapse}
              onAddItem={handleAddItemFromFocusMode}
              onBulkStatusChange={handleBulkStatusChange}
              onSpaceGroupOrderChange={handleExecuteSpaceGroupOrderChange}
              onCollapseAndOpenNext={handleCollapseAndOpenNext}
              disablePriceUndefinedCheck={disablePriceUndefinedCheck}
              disableLimitedPurchaseQuantityCheck={
                disableLimitedPurchaseQuantityCheck
              }
              skipLimitedPurchaseForSingleQuantity={
                skipLimitedPurchaseForSingleQuantity
              }
              postEventDistributionCheckEnabled={
                postEventDistributionCheckEnabled
              }
              showPostponeFilterButton={showPostponeFilterButton}
              onActivatePostponeFilter={handleActivatePostponeFilter}
              showLateFilterButton={showLateFilterButton}
              onActivateLateFilter={handleActivateLateFilter}
              hallDefinitions={getHallsForDate(activeEventDate)}
              hallOrder={getHallOrderForDate(activeEventDate)}
              mapData={getMapDataForDate(activeEventDate)}
              purchaseStatusControlMode={purchaseStatusControlMode}
            />
          )}
        </div>
      )}
    </main>
  );
};

export default AppMainContent;

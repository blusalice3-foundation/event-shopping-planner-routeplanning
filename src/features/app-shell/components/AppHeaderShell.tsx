import { createDayItemCountSelector } from "../../../utils/dayItemCounts";
import { normalizeExecutionVisitDay } from "../../../utils/visitProjection";
import React from "react";
import BulkActionControls from "../../../components/BulkActionControls";
import SearchBar from "../../../components/SearchBar";
import MapRotationControls from "../../../components/map/MapRotationControls";
import { SpaceNavigatorSettingsPanel } from "../../space-navigation/components/SpaceNavigatorSettingsPanel";
import { useOptionalSpaceNavigator } from "../../space-navigation/SpaceNavigatorContext";
import { TourSummarySettingsPanel } from "../../tour-summary/components/TourSummarySettingsPanel";
import { DEFAULT_LARGEST_BANKNOTE } from "../../tour-summary/domain/tourSummary";
import { useOptionalTourSummary } from "../../tour-summary/TourSummaryContext";
import { DEFAULT_TOUR_SUMMARY_AUTO_SHOW } from "../../tour-summary/tourSummarySettings";
import AppSideMenu, {
  type AppSideMenuEventSummary,
  type AppSideMenuSharingEntry,
} from "./AppSideMenu";
import {
  formatMovePlanCount,
  type MovePlan,
} from "../../lists/domain/movePlan";
import { acquireBodyScrollLock } from "../../../utils/bodyScrollLock";
import { StatusSlot } from "../statusSlots";
import {
  clearAppHeaderHeightAttribute,
  setAppHeaderHeightAttribute,
} from "../../../styles/runtimeLayoutAttributes";
import {
  DEFAULT_DEFERRED_PHASE_WALK_ORDER,
  DEFERRED_PHASE_WALK_ORDER_TEXTS,
} from "../../../hooks/useDeferredPhaseWalkOrder";
import type { ThemeMode } from "../../../hooks/useThemeMode";
import type {
  UIVisibilityModeKey,
  UIVisibilitySettings,
} from "../../../hooks/useUIVisibilitySettings";
import type {
  DayMapData,
  DayMapRotationState,
  HallDefinition,
  NumberCellOutlineStyle,
} from "../../../types/map";
import type {
  PurchaseStatusControlMode,
  ShoppingItem,
  ViewMode,
} from "../../../types/item";
import type {
  ActiveTab,
  BulkSortDirection,
  LayoutMode,
  SmartInsertMode,
} from "../types";
import { SharingHandoffGiveButton } from "../../sharing/components/SharingHandoffMark";

// 共有を無効にした版には、共有の入口を出さない。
const SHARING_UI_ENABLED = import.meta.env.VITE_SHARING_ENABLED === "true";

const selectDayCounts = createDayItemCountSelector();

const APP_ZOOM_OPTIONS = [15, 30, 50, 75, 100, 125, 150] as const;

const SETTINGS_HEADING_CLASS =
  "mb-2 px-1 text-sm font-bold text-slate-700 dark:text-slate-200";
const SETTINGS_CARD_CLASS =
  "overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800";
const SETTINGS_ROW_CLASS =
  "flex min-h-14 items-center justify-between gap-3 border-b border-slate-100 px-4 py-2 last:border-b-0 dark:border-slate-700";
const SETTINGS_LABEL_CLASS =
  "text-sm font-medium text-slate-800 dark:text-slate-100";
const SETTINGS_NOTE_CLASS =
  "mt-0.5 block text-xs text-slate-600 dark:text-slate-400";
const SETTINGS_CHECKBOX_CLASS =
  "h-6 w-6 flex-none rounded border-slate-300 text-blue-600 focus:ring-blue-500 dark:border-slate-600";
const SETTINGS_RADIO_CLASS =
  "h-5 w-5 flex-none text-blue-600 focus:ring-blue-500";
const SETTINGS_SEGMENT_ACTIVE_CLASS =
  "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white";
const SETTINGS_SEGMENT_IDLE_CLASS =
  "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white";

type TabButtonProps = {
  tab: ActiveTab;
  label: string;
  count?: number;
  compact?: boolean;
  icon?: React.ReactNode;
  onClick?: () => void;
};

export type PurchaseStatusControlModeSettingsProps = {
  purchaseStatusControlMode: PurchaseStatusControlMode;
  setPurchaseStatusControlMode: React.Dispatch<
    React.SetStateAction<PurchaseStatusControlMode>
  >;
};

export const PurchaseStatusControlModeSettings: React.FC<
  PurchaseStatusControlModeSettingsProps
> = ({ purchaseStatusControlMode, setPurchaseStatusControlMode }) => (
  <fieldset className={`mt-3 ${SETTINGS_CARD_CLASS}`}>
    <legend className="sr-only">購入状態ボタン</legend>
    <div
      aria-hidden="true"
      className="border-b border-slate-100 px-4 pb-1 pt-3 text-xs font-bold text-slate-500 dark:border-slate-700 dark:text-slate-400"
    >
      購入状態ボタン
    </div>
    {(
      [
        ["cycle", "循環クリック", "クリックするたびに次の状態へ進みます"],
        [
          "radial",
          "放射状メニュー",
          "クリックで7状態を直接選べるメニューを開きます",
        ],
      ] as const
    ).map(([value, label, description]) => (
      <label
        key={value}
        className="flex min-h-14 cursor-pointer items-center gap-3 border-b border-slate-100 px-4 py-2 last:border-b-0 dark:border-slate-700"
      >
        <input
          type="radio"
          name="purchaseStatusControlMode"
          value={value}
          checked={purchaseStatusControlMode === value}
          onChange={() => setPurchaseStatusControlMode(value)}
          className={SETTINGS_RADIO_CLASS}
        />
        <span className="min-w-0 flex-1">
          <span className={`block ${SETTINGS_LABEL_CLASS}`}>{label}</span>
          <span className={SETTINGS_NOTE_CLASS}>{description}</span>
        </span>
      </label>
    ))}
  </fieldset>
);

export type DisplaySettingsResetButtonProps = {
  DEFAULT_OUTLINE_STYLE: NumberCellOutlineStyle;
  DEFAULT_PURCHASE_STATUS_CONTROL_MODE: PurchaseStatusControlMode;
  DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY: boolean;
  DEFAULT_UI_VISIBILITY: UIVisibilitySettings;
  setDeferredPhaseWalkOrder: React.Dispatch<React.SetStateAction<boolean>>;
  setDisablePriceUndefinedCheck: React.Dispatch<React.SetStateAction<boolean>>;
  setDisableLimitedPurchaseQuantityCheck: React.Dispatch<
    React.SetStateAction<boolean>
  >;
  setSkipLimitedPurchaseForSingleQuantity: React.Dispatch<
    React.SetStateAction<boolean>
  >;
  setNumberCellOutlineStyle: React.Dispatch<
    React.SetStateAction<NumberCellOutlineStyle>
  >;
  setPurchaseStatusControlMode: React.Dispatch<
    React.SetStateAction<PurchaseStatusControlMode>
  >;
  setUiVisibilitySettings: React.Dispatch<
    React.SetStateAction<UIVisibilitySettings>
  >;
  setZoomLevel: (zoomLevel: number) => void;
};

export const DisplaySettingsResetButton: React.FC<
  DisplaySettingsResetButtonProps
> = ({
  DEFAULT_OUTLINE_STYLE,
  DEFAULT_PURCHASE_STATUS_CONTROL_MODE,
  DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY,
  DEFAULT_UI_VISIBILITY,
  setDeferredPhaseWalkOrder,
  setDisablePriceUndefinedCheck,
  setDisableLimitedPurchaseQuantityCheck,
  setSkipLimitedPurchaseForSingleQuantity,
  setNumberCellOutlineStyle,
  setPurchaseStatusControlMode,
  setUiVisibilitySettings,
  setZoomLevel,
}) => {
  const spaceNavigator = useOptionalSpaceNavigator();
  const tourSummary = useOptionalTourSummary();
  return (
    <button
      onClick={() => {
        tourSummary?.setAutoShow(DEFAULT_TOUR_SUMMARY_AUTO_SHOW);
        tourSummary?.clearSnooze();
        tourSummary?.setLargestBanknote(DEFAULT_LARGEST_BANKNOTE);
        setUiVisibilitySettings(DEFAULT_UI_VISIBILITY);
        setZoomLevel(100);
        setNumberCellOutlineStyle(DEFAULT_OUTLINE_STYLE);
        setDisablePriceUndefinedCheck(false);
        setDisableLimitedPurchaseQuantityCheck(false);
        setSkipLimitedPurchaseForSingleQuantity(
          DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY,
        );
        setPurchaseStatusControlMode(DEFAULT_PURCHASE_STATUS_CONTROL_MODE);
        setDeferredPhaseWalkOrder(DEFAULT_DEFERRED_PHASE_WALK_ORDER);
        spaceNavigator?.resetSettings();
      }}
      type="button"
      className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
    >
      デフォルトに戻す
    </button>
  );
};

export type AppHeaderShellModel = {
  readonly navigation: {
    readonly activeEventDate: string;
    readonly activeEventName: string | null;
    readonly activeTab: ActiveTab;
    readonly currentMode: ViewMode;
    readonly eventDates: string[];
    readonly eventSummaries: readonly AppSideMenuEventSummary[];
    readonly isMapTab: boolean;
  };
  readonly map: {
    readonly currentHalls: HallDefinition[];
    readonly currentMapData: DayMapData | null;
    readonly currentMapTabName: string | null;
    readonly currentMapTabRotationState: DayMapRotationState;
    readonly globalHallOrderHalls: HallDefinition[];
    readonly globalHallOrderMapTabName: string | null;
    readonly hasUndefinedPriorityItems: boolean;
    readonly mapHallSelectorOpen: boolean;
    readonly mapIsRouteVisible: boolean;
    readonly mapSelectedHallId: string;
    readonly mapSmartInsertEnabled: boolean;
    readonly mapSmartInsertMode: SmartInsertMode;
    readonly mapViewActive: boolean;
    readonly smartInsertLongPressRef: React.MutableRefObject<ReturnType<
      typeof setTimeout
    > | null>;
    readonly smartInsertLongPressTriggeredRef: React.MutableRefObject<boolean>;
  };
  readonly list: {
    readonly candidateMovePlan: MovePlan;
    readonly currentSearchIndex: number;
    readonly executeMovePlan: MovePlan;
    readonly executeSpaceGroupingEnabled: boolean;
    readonly hasCandidateSelection: boolean;
    readonly hasExecuteSelection: boolean;
    readonly items: ShoppingItem[];
    readonly searchKeyword: string;
    readonly selectedItemIds: Set<string>;
    readonly showMoveButtons: boolean;
    readonly sortDisplayLabel: string;
    readonly visibleSearchMatches: string[];
  };
  readonly preferences: {
    readonly DEFAULT_OUTLINE_STYLE: NumberCellOutlineStyle;
    readonly DEFAULT_PURCHASE_STATUS_CONTROL_MODE: PurchaseStatusControlMode;
    readonly DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY: boolean;
    readonly DEFAULT_UI_VISIBILITY: UIVisibilitySettings;
    readonly deferredPhaseWalkOrder: boolean;
    readonly disableLimitedPurchaseQuantityCheck: boolean;
    readonly disablePriceUndefinedCheck: boolean;
    readonly numberCellOutlineStyle: NumberCellOutlineStyle;
    readonly postEventDistributionCheckEnabled: boolean;
    readonly purchaseStatusControlMode: PurchaseStatusControlMode;
    readonly skipLimitedPurchaseForSingleQuantity: boolean;
    readonly themeMode: ThemeMode;
    readonly uiVisibilitySettings: UIVisibilitySettings;
    readonly zoomLevel: number;
  };
  readonly ui: {
    readonly layoutMode: LayoutMode;
    readonly mainContentVisible: boolean;
    readonly showHeaderBar: boolean;
    readonly showTabBar: boolean;
    readonly TabButton: React.FC<TabButtonProps>;
    readonly uiSettingsPanelOpen: boolean;
  };
};

export type AppHeaderShellActions = {
  readonly navigation: {
    readonly getMapTabForDate: (eventDate: string) => string | null;
    readonly handleSetViewMode: (
      mode: ViewMode,
      scrollToItemId?: string,
    ) => void;
    readonly onSelectEvent: (eventName: string) => void;
    readonly onShowEventList: () => void;
    readonly onShowImport: (eventName: string | null) => void;
    readonly onToggleEventSurface: () => void;
  };
  readonly map: {
    readonly getHallExecuteCount: (hallId: string) => number;
    readonly getHallTotalItemCount: (hallId: string) => number;
    readonly handleMapTabRotationAngleChange: (angle: number) => void;
    readonly onImportMap: (eventName: string) => void;
    readonly openVisitListPanel: (mapTab: string) => void;
    readonly setBlockDefinitionMode: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setGlobalHallOrderPanelOpen: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setHallDefinitionMode: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setMapHallSelectorOpen: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setMapIsHallOrderOpen: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setMapIsRouteVisible: (visible: boolean) => void;
    readonly setMapSelectedHallId: React.Dispatch<React.SetStateAction<string>>;
    readonly setMapSmartInsertEnabled: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setMapSmartInsertMode: React.Dispatch<
      React.SetStateAction<SmartInsertMode>
    >;
    readonly setSimpleHallDefinitionMode: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly showSmartInsertToast: (
      message: string,
      type?: "success" | "error",
    ) => void;
  };
  readonly list: {
    readonly handleBlockSortToggle: () => void;
    readonly handleBulkSort: (direction: BulkSortDirection) => void;
    readonly handleClearRangeSelection: () => void;
    readonly handleClearSelection: () => void;
    readonly handleMoveToExecuteColumn: (itemIds: string[]) => void;
    readonly handleRemoveFromExecuteColumn: (itemIds: string[]) => void;
    readonly handleSearchNext: (keyword?: string) => void;
    readonly handleSortToggle: () => void;
    readonly setExecuteCollapsedSpaces: React.Dispatch<
      React.SetStateAction<Set<string>>
    >;
    readonly setExecuteSpaceGroupingEnabled: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setItemToEdit: React.Dispatch<
      React.SetStateAction<ShoppingItem | null>
    >;
    readonly setSearchKeyword: React.Dispatch<React.SetStateAction<string>>;
    readonly setSelectedBlockFilters: React.Dispatch<
      React.SetStateAction<Set<string>>
    >;
  };
  readonly preferences: {
    readonly handleZoomChange: (newZoom: number) => void;
    readonly setDeferredPhaseWalkOrder: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setDisableLimitedPurchaseQuantityCheck: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setDisablePriceUndefinedCheck: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setNumberCellOutlineStyle: React.Dispatch<
      React.SetStateAction<NumberCellOutlineStyle>
    >;
    readonly setPostEventDistributionCheckEnabled: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setPurchaseStatusControlMode: React.Dispatch<
      React.SetStateAction<PurchaseStatusControlMode>
    >;
    readonly setSkipLimitedPurchaseForSingleQuantity: React.Dispatch<
      React.SetStateAction<boolean>
    >;
    readonly setThemeMode: React.Dispatch<React.SetStateAction<ThemeMode>>;
    readonly setUiVisibilitySettings: React.Dispatch<
      React.SetStateAction<UIVisibilitySettings>
    >;
    readonly updateUIVisibilityConfig: (
      key: UIVisibilityModeKey,
      field: "header" | "tabBar",
      value: boolean,
    ) => void;
  };
  readonly ui: {
    readonly onCloseUiSettingsPanel: () => void;
    readonly onToggleUiSettingsPanel: () => void;
    readonly setLayoutMode: React.Dispatch<React.SetStateAction<LayoutMode>>;
  };
};

export type AppHeaderShellProps = {
  readonly notice?: React.ReactNode;
  /** 共有の入口。共有が使えない版では渡さない。 */
  readonly sharingEntry?: AppSideMenuSharingEntry | null;
  readonly model: AppHeaderShellModel;
  readonly actions: AppHeaderShellActions;
};

const AppHeaderShell: React.FC<AppHeaderShellProps> = ({
  model,
  actions,
  notice,
  sharingEntry = null,
}) => {
  const hasNotice = Boolean(notice);
  const {
    navigation: {
      activeEventDate,
      activeEventName,
      activeTab,
      currentMode,
      eventDates,
      eventSummaries,
      isMapTab,
    },
    map: {
      currentHalls,
      currentMapData,
      currentMapTabName,
      currentMapTabRotationState,
      globalHallOrderHalls,
      globalHallOrderMapTabName,
      hasUndefinedPriorityItems,
      mapHallSelectorOpen,
      mapIsRouteVisible,
      mapSelectedHallId,
      mapSmartInsertEnabled,
      mapSmartInsertMode,
      mapViewActive,
      smartInsertLongPressRef,
      smartInsertLongPressTriggeredRef,
    },
    list: {
      candidateMovePlan,
      currentSearchIndex,
      executeMovePlan,
      executeSpaceGroupingEnabled,
      hasCandidateSelection,
      hasExecuteSelection,
      items,
      searchKeyword,
      selectedItemIds,
      showMoveButtons,
      sortDisplayLabel,
      visibleSearchMatches,
    },
    preferences: {
      DEFAULT_OUTLINE_STYLE,
      DEFAULT_PURCHASE_STATUS_CONTROL_MODE,
      DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY,
      DEFAULT_UI_VISIBILITY,
      deferredPhaseWalkOrder,
      disableLimitedPurchaseQuantityCheck,
      disablePriceUndefinedCheck,
      numberCellOutlineStyle,
      postEventDistributionCheckEnabled,
      purchaseStatusControlMode,
      skipLimitedPurchaseForSingleQuantity,
      themeMode,
      uiVisibilitySettings,
      zoomLevel,
    },
    ui: {
      layoutMode,
      mainContentVisible,
      showHeaderBar,
      showTabBar,
      TabButton,
      uiSettingsPanelOpen,
    },
  } = model;
  const {
    navigation: {
      getMapTabForDate,
      handleSetViewMode,
      onSelectEvent,
      onShowEventList,
      onShowImport,
      onToggleEventSurface,
    },
    map: {
      getHallExecuteCount,
      getHallTotalItemCount,
      handleMapTabRotationAngleChange,
      onImportMap,
      openVisitListPanel,
      setBlockDefinitionMode,
      setGlobalHallOrderPanelOpen,
      setHallDefinitionMode,
      setMapHallSelectorOpen,
      setMapIsHallOrderOpen,
      setMapIsRouteVisible,
      setMapSelectedHallId,
      setMapSmartInsertEnabled,
      setMapSmartInsertMode,
      setSimpleHallDefinitionMode,
      showSmartInsertToast,
    },
    list: {
      handleBulkSort,
      handleClearRangeSelection,
      handleClearSelection,
      handleMoveToExecuteColumn,
      handleRemoveFromExecuteColumn,
      handleSearchNext,
      handleSortToggle,
      setExecuteCollapsedSpaces,
      setExecuteSpaceGroupingEnabled,
      setItemToEdit,
      setSearchKeyword,
      setSelectedBlockFilters,
    },
    preferences: {
      handleZoomChange,
      setDeferredPhaseWalkOrder,
      setDisableLimitedPurchaseQuantityCheck,
      setDisablePriceUndefinedCheck,
      setNumberCellOutlineStyle,
      setPostEventDistributionCheckEnabled,
      setPurchaseStatusControlMode,
      setSkipLimitedPurchaseForSingleQuantity,
      setThemeMode,
      setUiVisibilitySettings,
      updateUIVisibilityConfig,
    },
    ui: { onCloseUiSettingsPanel, onToggleUiSettingsPanel, setLayoutMode },
  } = actions;
  const appHeaderRef = React.useRef<HTMLElement>(null);
  const appHeaderHeightOwnerId = React.useId();

  React.useEffect(() => {
    const appHeader = appHeaderRef.current;
    const updateAppHeaderHeight = () => {
      const physicalHeight = appHeader?.getBoundingClientRect().height ?? 0;
      setAppHeaderHeightAttribute(appHeaderHeightOwnerId, physicalHeight);
    };

    let resizeObserver: ResizeObserver | null = null;
    if (appHeader && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateAppHeaderHeight);
      resizeObserver.observe(appHeader);
    }
    updateAppHeaderHeight();
    window.addEventListener("resize", updateAppHeaderHeight);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateAppHeaderHeight);
    };
  }, [appHeaderHeightOwnerId, showHeaderBar, showTabBar, hasNotice]);

  // The height is removed only when this header goes away. While it stays, the
  // measurement above replaces the value. Removing it first on every change of
  // the header's rows restyled the whole document for a value never painted.
  React.useEffect(
    () => () => clearAppHeaderHeightAttribute(appHeaderHeightOwnerId),
    [appHeaderHeightOwnerId],
  );

  React.useEffect(() => {
    if (!uiSettingsPanelOpen) return;
    return acquireBodyScrollLock({
      lockTouchAction: true,
      lockDocumentPosition: true,
    });
  }, [uiSettingsPanelOpen]);

  const stopUiSettingsBackgroundScroll = (
    e: React.WheelEvent | React.TouchEvent,
  ) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const stopUiSettingsPanelPropagation = (
    e: React.WheelEvent | React.TouchEvent | React.MouseEvent,
  ) => {
    e.stopPropagation();
  };

  const [sideMenuOpen, setSideMenuOpen] = React.useState(false);
  const closeSideMenu = React.useCallback(() => setSideMenuOpen(false), []);
  const [searchOpenRequested, setSearchOpenRequested] = React.useState(false);
  // 検索は、編集・実行モードの一覧だけで使う。集中モードと、マップの表示では、
  // 一致したアイテムのある一覧を表示していないので、検索ボタンと検索欄を出さない。
  // 一覧用の操作（選択したアイテムの操作、「巡回順」、「スペース別」）は、参加日の一覧を
  // 表示しているときだけ出す。マップの表示中は、出さない（モードのボタンと同じ判定）。
  const listControlsOffered = Boolean(
    activeEventName && mainContentVisible && !isMapTab,
  );
  const searchUnavailableHere = isMapTab || currentMode === "focus";
  const searchOffered = mainContentVisible && !searchUnavailableHere;
  const searchOpen =
    searchOffered && (searchOpenRequested || searchKeyword.trim() !== "");
  // 検索欄を開いたまま集中モード・マップへ移ったら、検索を閉じる（検索語も消す）。
  // 一覧へ戻ったときに、見えていなかった検索が、開いたまま残らないようにする。
  const searchKeywordSet = searchKeyword !== "";
  React.useEffect(() => {
    if (!searchUnavailableHere) return;
    setSearchOpenRequested(false);
    if (searchKeywordSet) setSearchKeyword("");
  }, [searchUnavailableHere, searchKeywordSet, setSearchKeyword]);
  const compactControls = layoutMode !== "smartphone";
  const headerControlSize = compactControls ? "h-6 w-6" : "h-[27px] w-[27px]";
  const headerIconSize = compactControls ? "h-4 w-4" : "h-[18px] w-[18px]";
  // マップ表示のヘッダのボタン。マップ切替と同じ丸い形にそろえる。
  const mapToolButtonBase = `relative flex flex-none touch-manipulation select-none items-center justify-center rounded-full transition-colors duration-200 [-webkit-tap-highlight-color:transparent] ${headerControlSize}`;
  const mapToolButtonOn = "bg-blue-600 text-white hover:bg-blue-700";
  const mapToolButtonOff =
    "border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700";
  const showSimpleHallDefinition = Boolean(
    activeEventName && mainContentVisible && !globalHallOrderMapTabName,
  );
  const showHallOrder = Boolean(
    activeEventName &&
    mainContentVisible &&
    !isMapTab &&
    (globalHallOrderMapTabName ||
      globalHallOrderHalls.length > 0 ||
      hasUndefinedPriorityItems),
  );
  // マップ単独表示のときだけ、表示中のマップに対する操作をメニューへ出す。
  // 集中モードから切り替えたマップ単独表示でも出す（以前の長押しメニューと同じ条件）。
  const mapTools =
    activeEventName && mainContentVisible && mapViewActive && currentMapTabName
      ? {
          mapName: currentMapTabName,
          blockCount: currentMapData?.blocks.length ?? null,
          onOpenVisitList: () => openVisitListPanel(currentMapTabName),
          onOpenBlockDefinition: () => setBlockDefinitionMode(true),
          onOpenHallDefinition: () => setHallDefinitionMode(true),
          onOpenHallOrder:
            currentMapData && currentHalls.length > 0
              ? () => setMapIsHallOrderOpen(true)
              : null,
          onImportMap: () => onImportMap(activeEventName),
        }
      : null;
  const showEventListFromMenu = () => {
    setItemToEdit(null);
    handleClearSelection();
    setSelectedBlockFilters(new Set());
    onShowEventList();
  };
  const settingsIdPrefix = React.useId();
  const hasSpaceNavigatorSettings = useOptionalSpaceNavigator() !== null;
  const hasTourSummarySettings = useOptionalTourSummary() !== null;
  const settingsSections = (
    [
      ["display", "表示"],
      ["map", "マップ"],
      ["purchase", "購入確認"],
      ["walk", DEFERRED_PHASE_WALK_ORDER_TEXTS.heading],
      ["tour-summary", "サマリー"],
      ["navigator", "スペースナビ"],
    ] as const
  ).filter(
    ([key]) =>
      (key !== "navigator" || hasSpaceNavigatorSettings) &&
      (key !== "tour-summary" || hasTourSummarySettings),
  );
  const settingsScrollRef = React.useRef<HTMLDivElement | null>(null);
  const scrollToSettingsSection = (key: string) => {
    const container = settingsScrollRef.current;
    const section = document.getElementById(`${settingsIdPrefix}-${key}`);
    if (!container || !section) return;
    // scrollIntoView は、外側の枠とページ全体まで動かし、設定の下に空白を作る。
    // 一覧だけを動かす（一覧は relative なので、offsetTop は一覧の中の位置になる）。
    const margin =
      Number.parseFloat(window.getComputedStyle(section).scrollMarginTop) || 0;
    container.scrollTop = Math.max(0, section.offsetTop - margin);
  };
  const modeButtons = [
    ["edit", "編集", "編集モード", "bg-blue-600 text-white"],
    ["execute", "実行", "実行モード", "bg-blue-600 text-white"],
    ["focus", "集中", "集中モード", "bg-violet-600 text-white"],
  ] as const;

  return (
    <>
      {(showHeaderBar || showTabBar || hasNotice) && (
        <header
          ref={appHeaderRef}
          data-testid="app-shell-header"
          // ヘッダーの下のパネルが開いている間は、表示設定のパネルと同じ高さへ上げる。
          className={`bg-white dark:bg-slate-800 shadow-sm sticky top-0 has-[>[data-status-slot=headerPanel]:not(:empty)]:z-[80] ${
            uiSettingsPanelOpen ? "z-[80]" : "z-10"
          }`}
        >
          {/* ヘッダーのすぐ下へ開くパネルの場所。高さは持たない。 */}
          <StatusSlot
            name="headerPanel"
            className="absolute inset-x-0 top-full block h-0"
          />
          {notice}
          {showHeaderBar && (
            <div
              className={`mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2 sm:px-4 ${
                compactControls ? "py-[5px]" : "py-1"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {/* イベント名のすぐ右に、マップ表示の切り替えを置く */}
                  <div className="flex min-w-[5rem] flex-1 items-center gap-1.5">
                    <h1 className="min-w-0 truncate text-[17px] font-bold text-slate-900 dark:text-white">
                      {activeEventName || "即売会購入巡回表"}
                    </h1>

                    {activeEventName &&
                      mainContentVisible &&
                      getMapTabForDate(activeEventDate || "") && (
                        <div className="flex-none">
                          <button
                            type="button"
                            aria-pressed={mapViewActive}
                            onClick={onToggleEventSurface}
                            className={`flex touch-manipulation select-none items-center justify-center rounded-full transition-colors duration-200 [-webkit-tap-highlight-color:transparent] ${headerControlSize} ${
                              mapViewActive
                                ? "bg-blue-600 text-white"
                                : "border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                            }`}
                            title={
                              mapViewActive
                                ? "リスト表示に切り替え"
                                : "マップ表示に切り替え"
                            }
                          >
                            <svg
                              className={`pointer-events-none ${headerIconSize}`}
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l5.447 2.724A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7"
                              />
                            </svg>
                          </button>
                        </div>
                      )}
                    {/* マップ表示の切り替えの右。共有中だけ、同期の状態のアイコンが入る。 */}
                    <StatusSlot
                      name="header"
                      className={`relative flex-none ${headerControlSize}`}
                    />
                  </div>
                  {/* 表示処理の補足 */}
                  <div className="relative -order-2 flex-none">
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (uiSettingsPanelOpen) onCloseUiSettingsPanel();
                        setSideMenuOpen(true);
                      }}
                      className={`flex touch-manipulation select-none items-center justify-center rounded-full text-slate-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-200 active:bg-slate-300 dark:text-slate-200 dark:hover:bg-slate-700 dark:active:bg-slate-600 ${headerControlSize}`}
                      aria-label="メインメニュー"
                      aria-haspopup="dialog"
                      aria-expanded={sideMenuOpen}
                      title="メインメニュー"
                      type="button"
                    >
                      <svg
                        aria-hidden="true"
                        className={`pointer-events-none ${headerIconSize}`}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinecap="round"
                        viewBox="0 0 24 24"
                      >
                        <path d="M4 7h16M4 12h16M4 17h16" />
                      </svg>
                    </button>
                    <AppSideMenu
                      open={sideMenuOpen}
                      layoutMode={layoutMode}
                      activeEventName={activeEventName}
                      isEventListScreen={
                        !activeEventName || activeTab === "eventList"
                      }
                      events={eventSummaries}
                      showSimpleHallDefinition={showSimpleHallDefinition}
                      showHallOrder={showHallOrder}
                      mapTools={mapTools}
                      sharingEntry={sharingEntry}
                      onClose={closeSideMenu}
                      onShowEventList={showEventListFromMenu}
                      onSelectEvent={onSelectEvent}
                      onOpenSimpleHallDefinition={() =>
                        setSimpleHallDefinitionMode(true)
                      }
                      onOpenHallOrder={() => setGlobalHallOrderPanelOpen(true)}
                      onOpenSettings={onToggleUiSettingsPanel}
                    />

                    {/* 表示処理の補足 */}
                    {uiSettingsPanelOpen && (
                      <>
                        <div
                          className="fixed inset-0 z-40"
                          onClick={onCloseUiSettingsPanel}
                          onTouchMove={stopUiSettingsBackgroundScroll}
                          onWheel={stopUiSettingsBackgroundScroll}
                        />
                        <div
                          className="fixed bottom-[calc(env(safe-area-inset-bottom)+1rem)] left-3 right-3 top-[calc(env(safe-area-inset-top)+4.5rem)] z-50 flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-800 sm:absolute sm:bottom-auto sm:left-0 sm:right-auto sm:top-full sm:mt-1 sm:max-h-[70vh] sm:w-[26rem] sm:max-w-[calc(100vw-2rem)]"
                          onClick={stopUiSettingsPanelPropagation}
                          onTouchMove={stopUiSettingsPanelPropagation}
                          onWheel={stopUiSettingsPanelPropagation}
                        >
                          <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 py-1 pl-4 pr-1 dark:border-slate-700">
                            <h2 className="min-w-0 flex-1 text-lg font-bold text-slate-900 dark:text-slate-100">
                              設定
                            </h2>
                            <button
                              type="button"
                              onClick={onCloseUiSettingsPanel}
                              aria-label="設定を閉じる"
                              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-300 dark:hover:bg-slate-700"
                            >
                              <svg
                                className="h-5 w-5"
                                fill="none"
                                stroke="currentColor"
                                viewBox="0 0 24 24"
                                aria-hidden="true"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={2}
                                  d="M6 18L18 6M6 6l12 12"
                                />
                              </svg>
                            </button>
                          </div>
                          <nav
                            aria-label="設定の分類"
                            className="flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 px-3 py-2 dark:border-slate-700"
                          >
                            {settingsSections.map(([key, label]) => (
                              <button
                                key={key}
                                type="button"
                                onClick={() => scrollToSettingsSection(key)}
                                className="min-h-10 shrink-0 rounded-full border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
                              >
                                {label}
                              </button>
                            ))}
                          </nav>
                          <div
                            ref={settingsScrollRef}
                            data-settings-scroll-container
                            className="relative min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain bg-slate-50 p-3 dark:bg-slate-900/40"
                          >
                            <section
                              id={`${settingsIdPrefix}-display`}
                              className="scroll-mt-2"
                            >
                              <h3 className={SETTINGS_HEADING_CLASS}>表示</h3>
                              <div className={SETTINGS_CARD_CLASS}>
                                <div className={SETTINGS_ROW_CLASS}>
                                  <span className={SETTINGS_LABEL_CLASS}>
                                    テーマ
                                  </span>
                                  <div
                                    role="group"
                                    aria-label="テーマ"
                                    className="flex flex-none rounded-lg bg-slate-200 p-0.5 dark:bg-slate-700"
                                  >
                                    {(
                                      [
                                        [
                                          "light",
                                          "ライト",
                                          "system",
                                          "システム設定 → ライトモードへ",
                                        ],
                                        [
                                          "dark",
                                          "ダーク",
                                          "light",
                                          "ライトモード → ダークモードへ",
                                        ],
                                        [
                                          "system",
                                          "端末",
                                          "dark",
                                          "ダークモード → システム設定へ",
                                        ],
                                      ] as const
                                    ).map(
                                      ([
                                        value,
                                        label,
                                        previous,
                                        cycleTitle,
                                      ]) => (
                                        <button
                                          key={value}
                                          type="button"
                                          aria-pressed={themeMode === value}
                                          title={
                                            themeMode === previous
                                              ? cycleTitle
                                              : undefined
                                          }
                                          onClick={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setThemeMode(value);
                                          }}
                                          className={`min-h-10 touch-manipulation select-none rounded-md px-3 text-sm font-semibold transition-colors [-webkit-tap-highlight-color:transparent] ${
                                            themeMode === value
                                              ? SETTINGS_SEGMENT_ACTIVE_CLASS
                                              : SETTINGS_SEGMENT_IDLE_CLASS
                                          }`}
                                        >
                                          {label}
                                        </button>
                                      ),
                                    )}
                                  </div>
                                </div>
                                <div className={SETTINGS_ROW_CLASS}>
                                  <span className={SETTINGS_LABEL_CLASS}>
                                    レイアウト
                                  </span>
                                  <div
                                    role="group"
                                    aria-label="レイアウト"
                                    className="flex flex-none rounded-lg bg-slate-200 p-0.5 dark:bg-slate-700"
                                  >
                                    {(
                                      [
                                        [
                                          "smartphone",
                                          "スマホ",
                                          "スマートフォンモードに切替",
                                        ],
                                        [
                                          "pc",
                                          "PC",
                                          "タブレット/PCモードに切替",
                                        ],
                                      ] as const
                                    ).map(([value, label, switchTitle]) => (
                                      <button
                                        key={value}
                                        type="button"
                                        aria-pressed={layoutMode === value}
                                        aria-label={
                                          layoutMode === value
                                            ? undefined
                                            : switchTitle
                                        }
                                        title={
                                          layoutMode === value
                                            ? undefined
                                            : switchTitle
                                        }
                                        onClick={() => {
                                          if (layoutMode !== value)
                                            setLayoutMode(value);
                                        }}
                                        className={`min-h-10 touch-manipulation select-none rounded-md px-4 text-sm font-semibold transition-colors [-webkit-tap-highlight-color:transparent] ${
                                          layoutMode === value
                                            ? SETTINGS_SEGMENT_ACTIVE_CLASS
                                            : SETTINGS_SEGMENT_IDLE_CLASS
                                        }`}
                                      >
                                        {label}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div className={SETTINGS_ROW_CLASS}>
                                  <label
                                    htmlFor="app-display-zoom"
                                    className={SETTINGS_LABEL_CLASS}
                                  >
                                    画面の表示倍率
                                  </label>
                                  <select
                                    id="app-display-zoom"
                                    value={zoomLevel}
                                    onChange={(event) =>
                                      handleZoomChange(
                                        Number(event.target.value),
                                      )
                                    }
                                    className="min-h-11 flex-none rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 focus:border-blue-500 focus:outline-hidden focus:ring-2 focus:ring-blue-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                                  >
                                    {APP_ZOOM_OPTIONS.map((zoom) => (
                                      <option key={zoom} value={zoom}>
                                        {zoom}%
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <label
                                  className={`${SETTINGS_ROW_CLASS} cursor-pointer`}
                                >
                                  <span className="min-w-0 flex-1">
                                    <span
                                      className={`block ${SETTINGS_LABEL_CLASS}`}
                                    >
                                      保存状態を表示
                                    </span>
                                    <span className={SETTINGS_NOTE_CLASS}>
                                      右下に「未保存」「保存中」「保存済み」を表示します（保存失敗は常に表示）
                                    </span>
                                  </span>
                                  <input
                                    type="checkbox"
                                    checked={
                                      uiVisibilitySettings.showPersistenceStatus
                                    }
                                    onChange={(event) => {
                                      const { checked } = event.target;
                                      setUiVisibilitySettings((previous) => ({
                                        ...previous,
                                        showPersistenceStatus: checked,
                                      }));
                                    }}
                                    className={SETTINGS_CHECKBOX_CLASS}
                                  />
                                </label>
                              </div>

                              <h4 className={`mt-4 ${SETTINGS_HEADING_CLASS}`}>
                                ヘッダーとタブバーの表示
                              </h4>
                              <div className={SETTINGS_CARD_CLASS}>
                                <div
                                  aria-hidden="true"
                                  className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] items-center border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-300"
                                >
                                  <span />
                                  <span className="text-center">ヘッダー</span>
                                  <span className="text-center">タブバー</span>
                                </div>
                                {(
                                  [
                                    [
                                      "集中モード",
                                      [
                                        [
                                          "focus_sp_mapOn",
                                          "スマホ・マップ表示",
                                        ],
                                        [
                                          "focus_sp_mapOff",
                                          "スマホ・マップ非表示",
                                        ],
                                        [
                                          "focus_pc_mapOn",
                                          "パソコン・マップ表示",
                                        ],
                                        [
                                          "focus_pc_mapOff",
                                          "パソコン・マップ非表示",
                                        ],
                                      ],
                                    ],
                                    [
                                      "実行モード",
                                      [
                                        ["execute_sp", "スマートフォン"],
                                        ["execute_pc", "パソコン / タブレット"],
                                      ],
                                    ],
                                  ] as [
                                    string,
                                    [UIVisibilityModeKey, string][],
                                  ][]
                                ).map(([groupLabel, rows]) => (
                                  <React.Fragment key={groupLabel}>
                                    <div className="border-b border-slate-100 px-4 pb-1 pt-3 text-xs font-bold text-slate-500 dark:border-slate-700 dark:text-slate-400">
                                      {groupLabel}
                                    </div>
                                    {rows.map(([key, label]) => (
                                      <div
                                        key={String(key)}
                                        role="group"
                                        aria-label={`${groupLabel} ${label}`}
                                        className="grid min-h-12 grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] items-center border-b border-slate-100 px-4 last:border-b-0 dark:border-slate-700"
                                      >
                                        <span className="text-sm text-slate-800 dark:text-slate-100">
                                          {label}
                                        </span>
                                        {(
                                          [
                                            ["header", "ヘッダー"],
                                            ["tabBar", "タブバー"],
                                          ] as const
                                        ).map(([field, fieldLabel]) => (
                                          <label
                                            key={field}
                                            className="flex h-12 cursor-pointer items-center justify-center"
                                          >
                                            <input
                                              type="checkbox"
                                              aria-label={fieldLabel}
                                              checked={
                                                uiVisibilitySettings[key][field]
                                              }
                                              onChange={(e) =>
                                                updateUIVisibilityConfig(
                                                  key,
                                                  field,
                                                  e.target.checked,
                                                )
                                              }
                                              className={
                                                SETTINGS_CHECKBOX_CLASS
                                              }
                                            />
                                          </label>
                                        ))}
                                      </div>
                                    ))}
                                  </React.Fragment>
                                ))}
                              </div>
                            </section>

                            <section
                              id={`${settingsIdPrefix}-map`}
                              className="scroll-mt-2"
                            >
                              <h3 className={SETTINGS_HEADING_CLASS}>マップ</h3>
                              <fieldset className={SETTINGS_CARD_CLASS}>
                                <legend className="sr-only">
                                  セル輪郭スタイル
                                </legend>
                                <div
                                  aria-hidden="true"
                                  className="border-b border-slate-100 px-4 pb-1 pt-3 text-xs font-bold text-slate-500 dark:border-slate-700 dark:text-slate-400"
                                >
                                  セル輪郭スタイル
                                </div>
                                {(
                                  [
                                    ["rounded", "角丸（デフォルト）"],
                                    ["square", "直角"],
                                    ["dashed", "破線"],
                                    ["none", "輪郭なし"],
                                  ] as [NumberCellOutlineStyle, string][]
                                ).map(([value, label]) => (
                                  <label
                                    key={value}
                                    className="flex min-h-12 cursor-pointer items-center gap-3 border-b border-slate-100 px-4 last:border-b-0 dark:border-slate-700"
                                  >
                                    <input
                                      type="radio"
                                      name="numberCellOutlineStyle"
                                      value={value}
                                      checked={numberCellOutlineStyle === value}
                                      onChange={() =>
                                        setNumberCellOutlineStyle(value)
                                      }
                                      className={SETTINGS_RADIO_CLASS}
                                    />
                                    <span className="text-sm text-slate-800 dark:text-slate-100">
                                      {label}
                                    </span>
                                  </label>
                                ))}
                              </fieldset>
                            </section>

                            <section
                              id={`${settingsIdPrefix}-purchase`}
                              className="scroll-mt-2"
                            >
                              <h3 className={SETTINGS_HEADING_CLASS}>
                                購入確認
                              </h3>
                              <div className={SETTINGS_CARD_CLASS}>
                                {(
                                  [
                                    [
                                      "価格未定チェックを無効化",
                                      "にすると、購入済みで価格未定のアイテムがあっても次のスペースへ進めます（視覚警告は表示）",
                                      disablePriceUndefinedCheck,
                                      setDisablePriceUndefinedCheck,
                                    ],
                                    [
                                      "限数未入力チェックを無効化",
                                      "にすると、限数の実購入数が未入力でも次のスペースへ進めます",
                                      disableLimitedPurchaseQuantityCheck,
                                      setDisableLimitedPurchaseQuantityCheck,
                                    ],
                                    [
                                      "数量1の限数スキップを有効化",
                                      "にすると、数量1の新規限数入力を購入済み扱いの導線に寄せます",
                                      skipLimitedPurchaseForSingleQuantity,
                                      setSkipLimitedPurchaseForSingleQuantity,
                                    ],
                                    [
                                      "事後通販･頒布可否確認を有効化",
                                      "にすると、売切･限数へ変更した時に確認結果を備考へ記録できます",
                                      postEventDistributionCheckEnabled,
                                      setPostEventDistributionCheckEnabled,
                                    ],
                                  ] as const
                                ).map(([label, note, checked, setChecked]) => (
                                  <label
                                    key={label}
                                    className={`${SETTINGS_ROW_CLASS} cursor-pointer`}
                                  >
                                    <span className="min-w-0 flex-1">
                                      <span
                                        className={`block ${SETTINGS_LABEL_CLASS}`}
                                      >
                                        {label}
                                      </span>
                                      <span className={SETTINGS_NOTE_CLASS}>
                                        ON {note}
                                      </span>
                                    </span>
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) =>
                                        setChecked(e.target.checked)
                                      }
                                      className={SETTINGS_CHECKBOX_CLASS}
                                    />
                                  </label>
                                ))}
                              </div>
                              <PurchaseStatusControlModeSettings
                                purchaseStatusControlMode={
                                  purchaseStatusControlMode
                                }
                                setPurchaseStatusControlMode={
                                  setPurchaseStatusControlMode
                                }
                              />
                            </section>

                            <section
                              id={`${settingsIdPrefix}-walk`}
                              className="scroll-mt-2"
                            >
                              <h3 className={SETTINGS_HEADING_CLASS}>
                                {DEFERRED_PHASE_WALK_ORDER_TEXTS.heading}
                              </h3>
                              <div className={SETTINGS_CARD_CLASS}>
                                <label
                                  className={`${SETTINGS_ROW_CLASS} cursor-pointer`}
                                >
                                  <span className="min-w-0 flex-1">
                                    <span
                                      className={`block ${SETTINGS_LABEL_CLASS}`}
                                    >
                                      {DEFERRED_PHASE_WALK_ORDER_TEXTS.label}
                                    </span>
                                    <span className={SETTINGS_NOTE_CLASS}>
                                      {
                                        DEFERRED_PHASE_WALK_ORDER_TEXTS.description
                                      }
                                    </span>
                                  </span>
                                  <input
                                    type="checkbox"
                                    checked={deferredPhaseWalkOrder}
                                    onChange={(e) =>
                                      setDeferredPhaseWalkOrder(
                                        e.target.checked,
                                      )
                                    }
                                    className={SETTINGS_CHECKBOX_CLASS}
                                  />
                                </label>
                              </div>
                            </section>

                            <div
                              id={`${settingsIdPrefix}-tour-summary`}
                              className="scroll-mt-2"
                            >
                              <TourSummarySettingsPanel />
                            </div>

                            <div
                              id={`${settingsIdPrefix}-navigator`}
                              className="scroll-mt-2"
                            >
                              <SpaceNavigatorSettingsPanel />
                            </div>

                            <DisplaySettingsResetButton
                              DEFAULT_OUTLINE_STYLE={DEFAULT_OUTLINE_STYLE}
                              DEFAULT_PURCHASE_STATUS_CONTROL_MODE={
                                DEFAULT_PURCHASE_STATUS_CONTROL_MODE
                              }
                              DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY={
                                DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY
                              }
                              DEFAULT_UI_VISIBILITY={DEFAULT_UI_VISIBILITY}
                              setDeferredPhaseWalkOrder={
                                setDeferredPhaseWalkOrder
                              }
                              setDisablePriceUndefinedCheck={
                                setDisablePriceUndefinedCheck
                              }
                              setDisableLimitedPurchaseQuantityCheck={
                                setDisableLimitedPurchaseQuantityCheck
                              }
                              setSkipLimitedPurchaseForSingleQuantity={
                                setSkipLimitedPurchaseForSingleQuantity
                              }
                              setNumberCellOutlineStyle={
                                setNumberCellOutlineStyle
                              }
                              setPurchaseStatusControlMode={
                                setPurchaseStatusControlMode
                              }
                              setUiVisibilitySettings={setUiVisibilitySettings}
                              setZoomLevel={handleZoomChange}
                            />
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  {/* 表示処理の補足 */}
                  {activeEventName && mainContentVisible && !isMapTab && (
                    <div
                      role="group"
                      aria-label="モード切替"
                      className={`flex flex-none bg-slate-200 p-0.5 dark:bg-slate-700 ${
                        compactControls ? "rounded-xl" : "rounded-[14px]"
                      }`}
                    >
                      {modeButtons.map(([mode, label, title, activeTone]) => (
                        <button
                          key={mode}
                          onClick={() => handleSetViewMode(mode)}
                          aria-pressed={currentMode === mode}
                          aria-label={title}
                          className={`touch-manipulation select-none px-3 transition-colors [-webkit-tap-highlight-color:transparent] ${
                            compactControls
                              ? "h-5 rounded-[10px] text-[13px]"
                              : "h-[23px] rounded-xl text-sm"
                          } ${
                            currentMode === mode
                              ? `font-bold ${activeTone}`
                              : "font-semibold text-slate-600 hover:bg-slate-300 dark:text-slate-300 dark:hover:bg-slate-600"
                          }`}
                          title={title}
                          type="button"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* 表示処理の補足 */}
                  {activeEventName && isMapTab && currentMapData && (
                    <>
                      {currentHalls.length > 0 && (
                        <>
                          {/* 表示処理の補足 */}
                          <div className="relative">
                            <button
                              onClick={() =>
                                setMapHallSelectorOpen(!mapHallSelectorOpen)
                              }
                              className={`${mapToolButtonBase} ${
                                mapHallSelectorOpen ||
                                mapSelectedHallId !== "all"
                                  ? mapToolButtonOn
                                  : mapToolButtonOff
                              }`}
                              title={`表示ホール: ${mapSelectedHallId === "all" ? "全ホール" : currentHalls.find((h) => h.id === mapSelectedHallId)?.name || ""}`}
                              type="button"
                            >
                              {/* 表示処理の補足 */}
                              <svg
                                className={`pointer-events-none ${headerIconSize}`}
                                viewBox="0 0 24 24"
                                fill="currentColor"
                              >
                                <path d="M2 18h3v-4h2v4h2v-6H7l-2-4-2 4H2v6zm5-8h2V8h2V6h2v2h2v2h2v8h-3v-4h-2v4h-3v-8z" />
                                <path d="M14 10h2v2h-2zM14 14h2v2h-2zM18 10h2v2h-2zM18 14h2v2h-2z" />
                              </svg>
                            </button>
                            {mapSelectedHallId !== "all" && (
                              <span className="pointer-events-none absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-white bg-blue-500 dark:border-slate-800"></span>
                            )}

                            {/* 表示処理の補足 */}
                            {mapHallSelectorOpen && (
                              <>
                                {/* 表示処理の補足 */}
                                <div
                                  className="fixed inset-0 z-40"
                                  onClick={() => setMapHallSelectorOpen(false)}
                                />
                                <div className="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-slate-800 rounded-lg shadow-lg border border-slate-200 dark:border-slate-700 py-1 min-w-[200px]">
                                  <button
                                    onClick={() => {
                                      setMapSelectedHallId("all");
                                      setMapHallSelectorOpen(false);
                                    }}
                                    className={`w-full px-4 py-2 text-left text-sm transition-colors ${
                                      mapSelectedHallId === "all"
                                        ? "bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300"
                                        : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                                    }`}
                                  >
                                    全ホール
                                  </button>
                                  {currentHalls.map((hall) => {
                                    const executeCount = getHallExecuteCount(
                                      hall.id,
                                    );
                                    const totalCount = getHallTotalItemCount(
                                      hall.id,
                                    );
                                    return (
                                      <button
                                        key={hall.id}
                                        onClick={() => {
                                          setMapSelectedHallId(hall.id);
                                          setMapHallSelectorOpen(false);
                                        }}
                                        className={`w-full px-4 py-2 text-left text-sm transition-colors flex justify-between items-center ${
                                          mapSelectedHallId === hall.id
                                            ? "bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300"
                                            : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                                        }`}
                                      >
                                        <span>{hall.name}</span>
                                        <span className="text-xs text-slate-500 dark:text-slate-400 ml-2">
                                          ({executeCount}/{totalCount}件)
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </>
                            )}
                          </div>

                          {/* ホール間移動順序はサイドメニューから開く。 */}
                        </>
                      )}

                      {/* 表示処理の補足 */}
                      <button
                        onClick={() => setMapIsRouteVisible(!mapIsRouteVisible)}
                        aria-pressed={mapIsRouteVisible}
                        className={`${mapToolButtonBase} ${
                          mapIsRouteVisible ? mapToolButtonOn : mapToolButtonOff
                        }`}
                        title={
                          mapIsRouteVisible
                            ? "ルート表示: 有効"
                            : "ルート表示: 無効"
                        }
                        type="button"
                      >
                        {/* 表示処理の補足 */}
                        <svg
                          aria-hidden="true"
                          className={`pointer-events-none ${headerIconSize}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          viewBox="0 0 24 24"
                        >
                          <path d="M3 19a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" />
                          <path d="M19 7a2 2 0 1 0 0 -4a2 2 0 0 0 0 4" />
                          <path d="M11 19h5.5a3.5 3.5 0 0 0 0 -7h-8a3.5 3.5 0 0 1 0 -7h4.5" />
                          {!mapIsRouteVisible && <path d="M4 4l16 16" />}
                        </svg>
                      </button>

                      {/* 表示処理の補足 */}
                      <button
                        onPointerDown={() => {
                          smartInsertLongPressTriggeredRef.current = false;
                          smartInsertLongPressRef.current = setTimeout(() => {
                            smartInsertLongPressTriggeredRef.current = true;
                            const newMode =
                              mapSmartInsertMode === "map" ? "preview" : "map";
                            setMapSmartInsertMode(newMode);
                            showSmartInsertToast(
                              newMode === "preview"
                                ? "プレビューモードに切り替え"
                                : "マップ選択モードに切り替え",
                            );
                          }, 500);
                        }}
                        onPointerUp={() => {
                          if (smartInsertLongPressRef.current) {
                            clearTimeout(smartInsertLongPressRef.current);
                            smartInsertLongPressRef.current = null;
                          }
                        }}
                        onPointerLeave={() => {
                          if (smartInsertLongPressRef.current) {
                            clearTimeout(smartInsertLongPressRef.current);
                            smartInsertLongPressRef.current = null;
                          }
                        }}
                        onClick={() => {
                          if (smartInsertLongPressTriggeredRef.current) {
                            smartInsertLongPressTriggeredRef.current = false;
                            return;
                          }
                          setMapSmartInsertEnabled(!mapSmartInsertEnabled);
                        }}
                        aria-pressed={mapSmartInsertEnabled}
                        className={`${mapToolButtonBase} ${
                          mapSmartInsertEnabled
                            ? mapToolButtonOn
                            : mapToolButtonOff
                        }`}
                        title={`スマート挿入: ${mapSmartInsertEnabled ? "有効" : "無効"}（${mapSmartInsertMode === "map" ? "マップ" : "プレビュー"}）`}
                        type="button"
                      >
                        <svg
                          aria-hidden="true"
                          className={`pointer-events-none ${headerIconSize}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          viewBox="0 0 24 24"
                        >
                          <path d="M9 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" />
                          <path d="M12.794 21.322a2 2 0 0 1 -2.207 -.422l-4.244 -4.243a8 8 0 1 1 13.59 -4.616" />
                          <path d="M16 19h6" />
                          <path d="M19 16v6" />
                        </svg>
                        {/* 表示処理の補足 */}
                        {mapSmartInsertEnabled && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute -bottom-1.5 -right-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full border border-blue-600 bg-white px-0.5 text-[9px] font-bold leading-none text-blue-700 dark:bg-slate-800 dark:text-blue-300"
                          >
                            {mapSmartInsertMode === "preview" ? "P" : "M"}
                          </div>
                        )}
                      </button>
                    </>
                  )}
                  {activeEventName && isMapTab && currentMapData && (
                    <MapRotationControls
                      angle={currentMapTabRotationState.mapTabAngle}
                      initialAngle={currentMapTabRotationState.initialAngle}
                      onAngleChange={handleMapTabRotationAngleChange}
                      showHint={true}
                    />
                  )}
                </div>
              </div>
              <div className="flex items-center gap-4">
                {listControlsOffered &&
                  items.length > 0 &&
                  layoutMode !== "smartphone" &&
                  selectedItemIds.size > 0 && (
                    <>
                      {/* 並べ替えは、編集モードの実行列だけ（実行モード・集中モードでは、できない）。 */}
                      <BulkActionControls
                        onSort={
                          currentMode !== "edit" ||
                          (hasCandidateSelection && !hasExecuteSelection)
                            ? undefined
                            : handleBulkSort
                        }
                        onClear={handleClearSelection}
                      />
                      {showMoveButtons && hasCandidateSelection && (
                        <button
                          onClick={() =>
                            handleMoveToExecuteColumn(
                              candidateMovePlan.requested,
                            )
                          }
                          className="flex h-6 flex-shrink-0 items-center whitespace-nowrap rounded-full bg-blue-600 px-3 text-xs font-bold text-white transition-colors hover:bg-blue-700"
                        >
                          選択したアイテムを実行列に移動 (
                          {formatMovePlanCount(candidateMovePlan)})
                        </button>
                      )}
                      {showMoveButtons && hasExecuteSelection && (
                        <button
                          onClick={() =>
                            handleRemoveFromExecuteColumn(
                              executeMovePlan.requested,
                            )
                          }
                          className="flex h-6 flex-shrink-0 items-center whitespace-nowrap rounded-full bg-blue-600 px-3 text-xs font-bold text-white transition-colors hover:bg-blue-700"
                        >
                          選択したアイテムを実行列から戻す (
                          {formatMovePlanCount(executeMovePlan)})
                        </button>
                      )}
                      {/* 共有: 実行列で選んだ品目を、メンバーへ渡す。共有していないときは出ない。 */}
                      {SHARING_UI_ENABLED &&
                        showMoveButtons &&
                        hasExecuteSelection && (
                          <SharingHandoffGiveButton
                            itemIds={executeMovePlan.requested}
                            className="flex h-6 flex-shrink-0 items-center whitespace-nowrap rounded-full bg-slate-200 px-3 text-xs font-bold text-slate-800 transition-colors hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600"
                          />
                        )}
                    </>
                  )}
                {listControlsOffered &&
                  items.length > 0 &&
                  currentMode === "execute" && (
                    <button
                      onClick={handleSortToggle}
                      className="flex h-6 flex-shrink-0 items-center whitespace-nowrap rounded-full bg-blue-100 px-3 text-xs font-bold text-blue-700 transition-colors duration-200 hover:bg-blue-200 dark:bg-blue-900/50 dark:text-blue-300 dark:hover:bg-blue-900"
                    >
                      {sortDisplayLabel}
                    </button>
                  )}
                {listControlsOffered &&
                  items.length > 0 &&
                  currentMode === "execute" &&
                  layoutMode !== "smartphone" && (
                    <button
                      onClick={() => {
                        setExecuteSpaceGroupingEnabled((prev) => !prev);
                        setExecuteCollapsedSpaces(new Set());
                        handleClearRangeSelection();
                      }}
                      className={`px-2 py-1 text-xs font-medium rounded transition-colors flex-shrink-0 ${
                        executeSpaceGroupingEnabled
                          ? "bg-blue-600 text-white dark:bg-blue-600"
                          : "bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600"
                      }`}
                    >
                      スペース別
                    </button>
                  )}
              </div>
            </div>
          )}
          {showTabBar && (
            <div className="max-w-7xl mx-auto px-2 sm:px-4 border-t border-slate-200 dark:border-slate-700">
              <div
                className={`flex items-center gap-2 overflow-x-auto ${
                  compactControls ? "py-[5px]" : "py-1"
                }`}
              >
                {(!activeEventName || activeTab === "eventList") && (
                  <TabButton
                    tab="eventList"
                    label="イベント一覧"
                    compact={compactControls}
                    onClick={showEventListFromMenu}
                  />
                )}
                {activeEventName ? (
                  <>
                    {eventDates.map((eventDate) => {
                      const count =
                        selectDayCounts(items).get(
                          normalizeExecutionVisitDay(eventDate),
                        ) ?? 0;
                      return (
                        <React.Fragment key={eventDate}>
                          <TabButton
                            tab={eventDate}
                            label={eventDate}
                            count={count}
                            compact={compactControls}
                          />
                        </React.Fragment>
                      );
                    })}
                    <div className="min-w-0 flex-1" />
                    {searchOffered && (
                      <button
                        type="button"
                        aria-label="検索"
                        title="検索"
                        aria-expanded={searchOpen}
                        aria-pressed={searchOpen}
                        onClick={() =>
                          setSearchOpenRequested(
                            searchKeyword.trim() !== "" ? true : !searchOpen,
                          )
                        }
                        className={`flex flex-none touch-manipulation select-none items-center justify-center rounded-full transition-colors [-webkit-tap-highlight-color:transparent] ${headerControlSize} ${
                          searchOpen
                            ? "bg-blue-600 text-white"
                            : "border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                        }`}
                      >
                        <svg
                          aria-hidden="true"
                          className={`pointer-events-none ${headerIconSize}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2}
                          strokeLinecap="round"
                          viewBox="0 0 24 24"
                        >
                          <circle cx="11" cy="11" r="7" />
                          <path d="M20 20l-4-4" />
                        </svg>
                      </button>
                    )}
                    <TabButton
                      tab="import"
                      label={"アイテム追加"}
                      compact={compactControls}
                      icon={
                        <svg
                          aria-hidden="true"
                          className={`pointer-events-none ${headerIconSize}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2}
                          strokeLinecap="round"
                          viewBox="0 0 24 24"
                        >
                          <path d="M12 5v14M5 12h14" />
                        </svg>
                      }
                    />
                    {listControlsOffered &&
                      currentMode === "execute" &&
                      layoutMode === "smartphone" && (
                        <button
                          onClick={() => {
                            setExecuteSpaceGroupingEnabled((prev) => !prev);
                            setExecuteCollapsedSpaces(new Set());
                            handleClearRangeSelection();
                          }}
                          className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap flex-shrink-0 ${
                            executeSpaceGroupingEnabled
                              ? "bg-blue-600 text-white dark:bg-blue-600"
                              : "bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600"
                          }`}
                        >
                          スペース別
                        </button>
                      )}
                  </>
                ) : (
                  <button
                    onClick={() => {
                      setItemToEdit(null);
                      onShowImport(activeEventName);
                    }}
                    className={`inline-flex flex-none items-center rounded-full px-3 text-sm transition-colors duration-200 whitespace-nowrap ${
                      compactControls ? "h-6" : "h-[27px]"
                    } ${
                      activeTab === "import"
                        ? "bg-blue-600 font-bold text-white"
                        : "border border-slate-300 font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                    }`}
                  >
                    新規リスト作成
                  </button>
                )}
              </div>
              {searchOpen && activeEventName && (
                <div className="overflow-x-auto pb-1.5">
                  <SearchBar
                    autoFocus={searchOpenRequested}
                    searchKeyword={searchKeyword}
                    onSearchKeywordChange={setSearchKeyword}
                    onSearchNext={handleSearchNext}
                    matchCount={visibleSearchMatches.length}
                    currentMatchIndex={currentSearchIndex}
                  />
                </div>
              )}
            </div>
          )}
        </header>
      )}

      {/* 表示処理の補足 */}
    </>
  );
};

export default AppHeaderShell;

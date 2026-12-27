import { readUnsavedChanges } from "./utils/unsavedChangesJournal";
import UnsavedChangesRecoveryNotice from "./components/UnsavedChangesRecoveryNotice";
import { MutationCancelledError } from "./app/state/useApplicationSnapshot";
import type { MapEditorSession } from "./features/map/domain/mapEditorSession";
import { MutationConfirmationDialog } from "./features/app-shell/components/MutationConfirmationDialog";
import { requestModalSafeFocus } from "./utils/modalFocusBoundary";
import { recordEntry } from "./utils/ownRecord";
import { createItemContentGuard } from "./utils/itemContentGuard";
import {
  buildFocusSessionKey,
  parseFocusSessionKey,
} from "./utils/focusSessionKey";
import { LegacyConsistencyReview } from "./components/LegacyConsistencyReview";
import { planLegacyResolution } from "./features/consistency/domain/legacyResolution";
import {
  planItemEdit,
  previewItemEdit,
} from "./features/consistency/domain/itemEdit";
import DayTabButton from "./components/DayTabButton";
import {
  duplicateEventDays,
  planDayMerge,
} from "./features/consistency/domain/dayMerge";
import {
  ensureDayConsistency,
  getDayConsistency,
  resolveDayMap,
} from "./features/consistency/domain/context";
import {
  AcceptedItemCommandsProvider,
  type CaptureItemGuard,
} from "./features/shopping-list/renderers/ViewportRowState";
import {
  CANDIDATE_COLUMN_PLACEMENT_CONTEXT,
  collectSpaceGroupKeys,
  getLegacySpaceGroupKeyForItem,
} from "./features/shopping-list/model/spaceGroupKey";
import { useSearchScrollRequest } from "./app/state/useSearchScrollRequest";
import React, {
  lazy,
  Suspense,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  useDeferredValue,
} from "react";
import { ShoppingItem, EventMetadata, ExecuteModeItems } from "./types/item";
import { MapDataStore, HallDefinition } from "./types/map";
import { indexedItem, indexedItems } from "./utils/itemIndex";
import { createAppListViewProjectors } from "./app/selectors/incrementalAppListView";
import { createRoutingItemsProjector } from "./utils/executionVisitIndex";
import { FocusModeSessionState } from "./types/focus";
import { getMaplessKey } from "./types/map";
import { extractEventDates } from "./utils/eventDates";
import { resolveVanishedDayTab } from "./features/events/uiOrchestration";
import { normalizeExecutionVisitDay } from "./utils/visitProjection";
import { type EventUpdateCommitState } from "./features/events/updateFlow";
import type {
  ApplicationSnapshotCommitContext,
  ApplicationSnapshotGuard,
} from "./app/commands/ApplicationSnapshotCommitPort";
import { getGlobalHallItemCount as computeGlobalHallItemCount } from "./features/map/domain/hallOperations";
import { useMapSelectors } from "./features/map/hooks/useMapSelectors";
import { useListInteractionState } from "./features/lists/hooks/useListInteractionState";
import AppHeaderShell from "./features/app-shell/components/AppHeaderShell";
import AppMainContent from "./features/app-shell/components/AppMainContent";
import AppOverlayLayer from "./features/app-shell/components/AppOverlayLayer";
import {
  FloatingUiVisibilityToggle,
  UiVisibilityToggleProvider,
  type UiVisibilityToggleState,
} from "./features/app-shell/uiVisibilityToggle";
import { sharingBridge } from "./features/sharing/bridge/sharingBridge";
import { createExternalEventSheetSourcePort } from "./app/state/externalEventSheetSourceAdapter";
import { createExternalItemChangePort } from "./app/state/externalItemChangeAdapter";
import { createExternalMapLayoutPort } from "./app/state/externalMapLayoutAdapter";
import { createExternalRoutePort } from "./app/state/externalRouteAdapter";
import { readExternalRoutePlaces } from "./features/consistency/domain/externalRoutes";
import type { ExternalRouteView } from "./app/ports/RouteViewPort";
import { readExternalEventMapSource } from "./features/consistency/domain/externalMapLayout";
import SharingAccountRow from "./features/sharing/components/SharingAccountRow";
import type { SharingPanelIntent } from "./features/sharing/types";
import SharingStatus from "./features/sharing/components/SharingStatus";
import { SharingMarkScope } from "./features/sharing/components/SharingPurchaseMark";
import { sharingClient } from "./features/sharing/data/sharingClient";
import { uniqueEventName } from "./features/sharing/domain/attachCandidates";
import { sharedItemEntryRules } from "./features/sharing/domain/itemEntryRules";
import { roomLinkLimitsEdits } from "./features/sharing/domain/roomLink";
import type { ItemEntryScope } from "./app/ports/ItemEntryRulesPort";
import {
  ItemEntryRulesContext,
  itemEntryRefusals,
  itemEntryStandingOf,
} from "./app/state/itemEntryRules";
import { ItemEntryRefusalAnnouncer } from "./components/ItemEntryNotice";
import {
  sharedItemAddedBy,
  sharedOwnItems,
  useMapMemberPlacements,
  useMemberAddState,
  useOwnPause,
  useSharingBridgeState,
  useSharingClientState,
  useSharingEditBlockedNotice,
  useSharingStartup,
} from "./features/sharing/hooks/useSharingBridgeState";
import {
  buildInitialDayModesForBulkAdd,
  buildInitialExecuteItemsForBulkAdd,
} from "./features/events/bulkAdd";
import { sharingAvailability } from "./features/sharing/sharingBuildConfig";
import { useCandidatePlacementFilter } from "./features/sharing/hooks/useCandidatePlacementFilter";
import BackupRestoreDialog from "./components/BackupRestoreDialog";
import PersistenceStatusIndicator from "./components/PersistenceStatusIndicator";
import PersistenceRecoveryScreen from "./components/PersistenceRecoveryScreen";
import MapReimportConfirmationDialog from "./components/map/MapReimportConfirmationDialog";
import DuplicateEventDialog from "./components/DuplicateEventDialog";
import { appRuntime } from "./app/composition/appRuntime";
import { useEventLifecycleCommands } from "./app/commands/useEventLifecycleCommands";
import { useEventTransferCommands } from "./app/commands/useEventTransferCommands";
import { useEventUpdateCommands } from "./app/commands/useEventUpdateCommands";
import { createEventUpdateOperationRegistry } from "./app/commands/eventUpdateOperation";
import { createEventUpdateInvalidationBoundary } from "./app/commands/eventUpdateInvalidation";
import { useShoppingItemMutationCommands } from "./app/commands/useShoppingItemMutationCommands";
import { useShoppingSelectionExecutionCommands } from "./app/commands/useShoppingSelectionExecutionCommands";
import { useMapImportCommands } from "./app/commands/useMapImportCommands";
import { useMapVisitListCommands } from "./app/commands/useMapVisitListCommands";
import { useMapRouteCommands } from "./app/commands/useMapRouteCommands";
import { useMapEditorCommands } from "./app/commands/useMapEditorCommands";
import {
  pruneSelectedBlockFilters,
  selectCurrentMaplessHalls,
  selectMapVisitListItems,
  selectSortDisplayLabel,
  selectVisibleSearchMatches,
} from "./app/selectors/appListViewSelectors";
import {
  areFocusModeSessionStatesEqual,
  selectAppChromeVisibility,
  selectCurrentFocusSession,
  selectCurrentMode,
  selectHallExecuteCount,
  selectHallTotalItemCount,
  selectItemHallId,
  selectItemsInSameHallGroup,
  selectItemsInSameHallVisit,
  selectValidFocusSessionKeys,
} from "./app/selectors/appMapViewSelectors";
import { useAppNavigationController } from "./app/navigation";
import { selectNavigationReadModel } from "./app/navigation/navigationSelectors";
import { useAppUiState } from "./app/state/useAppUiState";
import { selectItemOverlayItemId } from "./app/state/appOverlayState";
import { useAppOverlayController } from "./app/state/useAppOverlayController";
import { useApplicationSnapshot } from "./app/state/useApplicationSnapshot";
import { useMapWorkspaceState } from "./app/state/useMapWorkspaceState";
import { useThemeMode } from "./hooks/useThemeMode";
import {
  DEFAULT_UI_VISIBILITY,
  useDeferredUIVisibilitySettings,
  useUIVisibilitySettings,
} from "./hooks/useUIVisibilitySettings";
import { useNumberCellOutlineStyle } from "./hooks/useNumberCellOutlineStyle";
import { useDisablePriceUndefinedCheck } from "./hooks/useDisablePriceUndefinedCheck";
import { useDisableLimitedPurchaseQuantityCheck } from "./hooks/useDisableLimitedPurchaseQuantityCheck";
import {
  DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY,
  useSkipLimitedPurchaseForSingleQuantity,
} from "./hooks/useSkipLimitedPurchaseForSingleQuantity";
import { usePurchaseStatusControlMode } from "./hooks/usePurchaseStatusControlMode";
import { usePostEventDistributionCheck } from "./hooks/usePostEventDistributionCheck";
import { useDeferredPhaseWalkOrder } from "./hooks/useDeferredPhaseWalkOrder";
import {
  TourSummaryProvider,
  useTourSummaryController,
} from "./features/tour-summary/TourSummaryContext";
import { TourSummaryDialog } from "./features/tour-summary/components/TourSummaryDialog";
import { useExecuteDeferredWalkOrder } from "./hooks/useExecuteDeferredWalkOrder";
import { planExecuteDeferredWalkOrder } from "./utils/deferredPhaseWalkOrder";
import { flattenExecutionPlacementItems } from "./utils/executionPlacement";
import { useIndexedDbPersistence } from "./hooks/useIndexedDbPersistence";
import type { ActiveTab, SortState } from "./features/app-shell/types";

const sortCycle: SortState[] = [
  "Manual",
  "Postpone",
  "Late",
  "Absent",
  "SoldOut",
  "None",
  "Purchased",
  "LimitedPurchase",
];
const sortLabels: Record<SortState, string> = {
  Manual: "巡回順",
  Postpone: "後回し",
  Late: "遅参",
  Absent: "欠席",
  SoldOut: "売切",
  None: "未購入",
  Purchased: "購入済",
  LimitedPurchase: "\u9650\u6570",
};

// 共有の画面は、開いたときに読み込む。機能フラグがOFFの版には、この読込みごと入らない。
const SharingPanel =
  import.meta.env.VITE_SHARING_ENABLED === "true"
    ? lazy(() => import("./features/sharing/components/SharingPanel"))
    : null;

const SHARING_UI_ENABLED = import.meta.env.VITE_SHARING_ENABLED === "true";
// 同期の状態のアイコンとパネルは、共有中のイベントを開いたときに読み込む。
const SharingSyncIndicator = SHARING_UI_ENABLED
  ? lazy(() => import("./features/sharing/components/SharingSyncIndicator"))
  : null;
// 回る順番を表示する人の切り替えは、共有中のイベントの地図を開いたときに読み込む。
const SharingRouteViewButton = SHARING_UI_ENABLED
  ? lazy(() => import("./features/sharing/components/SharingRouteViewButton"))
  : null;
// 候補列の「他の人の分を隠す」の行は、共有中のイベントの一覧を開いたときに読み込む。
const SharingPlacementFilterRow = SHARING_UI_ENABLED
  ? lazy(
      () => import("./features/sharing/components/SharingPlacementFilterRow"),
    )
  : null;
// 受託アイテムの一覧と、受け取ったアイテムの位置を決める画面は、共有中のイベントを開いたときに読み込む。
const SharingEntrustedHost = SHARING_UI_ENABLED
  ? lazy(() => import("./features/sharing/components/SharingEntrustedHost"))
  : null;
const SharingReturnHost = SHARING_UI_ENABLED
  ? lazy(() => import("./features/sharing/components/SharingReturnHost"))
  : null;
const SharingPauseLine = SHARING_UI_ENABLED
  ? lazy(() => import("./features/sharing/components/SharingPauseLine"))
  : null;
const NO_EVENT_HALLS: Readonly<Record<string, readonly HallDefinition[]>> =
  Object.freeze({});

// 共有との接続。機能フラグがOFFの版では、どちらも何もしない。
const sharingApplicationOptions = {
  editGuard: sharingBridge.editGuard,
  onEventIdentityCommitted: sharingBridge.notifyEventIdentityChange,
  // 保存が確定するたびに呼ばれる。共有中のルームが無ければ、何もせずに戻る。
  onSnapshotApplied: sharingBridge.notifySnapshotApplied,
};
// 共有が続いているイベントは、バックアップの「同名で置換」を断る（理由の文を返す）。
const sharingReplaceBlockedReason = (eventName: string): string | null =>
  sharingBridge.editGuard.eventReplaceBlockedReason?.(eventName) ?? null;
// 共有が続いているイベントは、削除を断る（確認の前に、理由の文を返す）。
const sharingDeleteBlockedReason = (eventName: string): string | null =>
  sharingBridge.editGuard.eventDeleteBlockedReason?.(eventName) ?? null;

const App: React.FC = () => {
  const [unsavedRecoveryRecords, setUnsavedRecoveryRecords] =
    useState(readUnsavedChanges);
  const [placementRejection, setPlacementRejection] = useState<string | null>(
    null,
  );
  const showPlacementRejection = useCallback(
    (message: string) => setPlacementRejection(message || null),
    [],
  );
  const navigation = useAppNavigationController();
  const { activeEventName, activeTab, mapViewActive } =
    selectNavigationReadModel(navigation.state);
  const application = useApplicationSnapshot(
    appRuntime.persistenceCommands,
    activeEventName,
    activeTab,
    sharingApplicationOptions,
  );
  // 共有（機能フラグがONの版だけ動く）。別のタブが共有を担当している間、共有中のイベントは
  // このタブでは編集できない。
  const sharingState = useSharingBridgeState();
  const [sharingPanelOpen, setSharingPanelOpen] = useState(false);
  const [sharingIntent, setSharingIntent] = useState<SharingPanelIntent>(null);
  const sharingClientState = useSharingClientState();
  // イベント名を渡すと、そのイベントの共有（未共有なら作成、共有中ならルーム）を開く。
  const openSharingPanel = useCallback((eventName?: string) => {
    setSharingIntent(eventName === undefined ? null : { eventName });
    setSharingPanelOpen(true);
  }, []);
  // loginの戻りや招待のURLで開かれたときは、共有の画面を開く。
  useSharingStartup(openSharingPanel);
  const sharedEventReadOnly =
    activeEventName !== null && sharingState.blockedEvents.has(activeEventName);
  // 地図の画面で、自分の回る順番の代わりに表示している、他の参加者の回る順番
  // （表示だけ。この端末の実行リストへは書き込まない）。
  const [externalRouteView, setExternalRouteView] =
    useState<ExternalRouteView | null>(null);
  // このタブが同期を担当している、表示中のイベントの共有ルーム。
  const sharingRuntimeState = sharingState.runtime;
  const followedRoomLink =
    activeEventName !== null &&
    sharingRuntimeState?.database === "ready" &&
    sharingRuntimeState.lock.role === "owner"
      ? (sharingRuntimeState.links.find(
          (link) =>
            link.state === "linked" && link.eventName === activeEventName,
        ) ?? null)
      : null;
  const conflictRetryButtonRef = useRef<HTMLButtonElement>(null);
  const latestRetryableFailures = useRef(application.retryableFailures);
  latestRetryableFailures.current = application.retryableFailures;
  useEffect(() => {
    const failures = application.retryableFailures;
    if (failures.length)
      requestModalSafeFocus(
        () => conflictRetryButtonRef.current,
        () =>
          latestRetryableFailures.current === failures && failures.length > 0,
      );
  }, [application.retryableFailures]);
  const {
    eventLists,
    eventMetadata,
    executeModeItems,
    dayModes,
    mapData,
    mapRotationSettings,
    mapViewportSettings,
    routeSettings,
    hallDefinitions,
    hallRouteSettings,
    eventConsistency,
  } = application.values;
  const {
    setEventLists,
    setEventMetadata,
    setExecuteModeItems: setExecuteModeItemsCommitted,
    setDayModes,
    setMapData,
    setMapRotationSettings,
    setMapViewportSettings,
    setRouteSettings,
    setHallDefinitions,
    setHallRouteSettings,
  } = application.setters;
  const eventListsRef = useMemo(
    () => ({
      get current() {
        return application.previewRef.current.eventLists as Record<
          string,
          ShoppingItem[]
        >;
      },
    }),
    [application.previewRef],
  );
  /** 追加を渡した直後に呼ぶ。受け付け済みの一覧に無ければ、追加は断られている。 */
  const isItemAddRefused = useCallback(
    (eventName: string, itemId: string): boolean =>
      !(recordEntry(eventListsRef.current, eventName) ?? []).some(
        (candidate) => candidate.id === itemId,
      ),
    [eventListsRef],
  );
  const captureItemGuard = useCallback<CaptureItemGuard>(
    (item, kind) =>
      createItemContentGuard(
        application.rawRef.current,
        activeEventName ?? "",
        item,
        kind,
        application.coordinator.durableGeneration(activeEventName ?? ""),
      ),
    [activeEventName, application.rawRef, application.coordinator],
  );
  const { refusedEditRevision } = application;
  const readAcceptedItem = useMemo(() => {
    // 編集できないイベントへの入力が拒否されるたびに、この関数を作り直す。各行は、関数が変わると
    // 受け付け済みの値を読み直すので、拒否された入力が行の表示に残らない。
    void refusedEditRevision;
    return (id: string) =>
      activeEventName
        ? indexedItem(
            recordEntry(eventListsRef.current, activeEventName) ?? [],
            id,
          )
        : undefined;
  }, [activeEventName, eventListsRef, refusedEditRevision]);
  const eventMetadataRef = useMemo(
    () => ({
      get current() {
        return application.previewRef.current.eventMetadata as Record<
          string,
          EventMetadata
        >;
      },
    }),
    [application.previewRef],
  );
  const executeModeItemsRef = useMemo(
    () => ({
      get current() {
        return application.previewRef.current.executeModeItems;
      },
    }),
    [application.previewRef],
  );
  const updateExecuteModeItems = useCallback(
    (
      updater: (
        value: Record<string, ExecuteModeItems>,
      ) => Record<string, ExecuteModeItems>,
    ) => {
      setExecuteModeItemsCommitted(updater);
      return executeModeItemsRef.current;
    },
    [setExecuteModeItemsCommitted, executeModeItemsRef],
  );
  const commitExecuteModeItemsForEvent = useCallback(
    (name: string, next: ExecuteModeItems) => {
      setExecuteModeItemsCommitted((current) => ({ ...current, [name]: next }));
    },
    [setExecuteModeItemsCommitted],
  );
  const navigationCommands = navigation.commands;
  // 操作の結果としてイベントを開く経路（復元・新規リスト作成・マップ取込）で使う。
  // いま開いているのとは別のイベントを開いたときは、イベントを選んだときと同じく、
  // 前のイベントの表示の状態（選択・絞り込み・並べ替え・折りたたみ）を持ち越さない。
  // 同じイベントへの追加や取込では、解除しない。解除の処理は下で作るので、ref で受ける。
  const resetDayViewStateRef = useRef<() => void>(() => {});
  const openEventFromCommand = useCallback<typeof navigationCommands.openEvent>(
    (eventName, day, surface) => {
      const opensAnotherEvent = eventName !== activeEventName;
      navigationCommands.openEvent(eventName, day, surface);
      if (opensAnotherEvent) resetDayViewStateRef.current();
    },
    [activeEventName, navigationCommands],
  );
  const itemCommandNavigation = useMemo(
    () => ({
      openEvent: openEventFromCommand,
      showImport: navigationCommands.showImport,
    }),
    [navigationCommands, openEventFromCommand],
  );
  const finishMapEditorTransitionRef = useRef<() => void>(() => {});
  const preserveMapEditorAtTabRef = useRef<ActiveTab | null>(null);
  const restoreTransitionPendingRef = useRef(false);
  const navigateToTab = useCallback(
    (tab: ActiveTab) => {
      if (preserveMapEditorAtTabRef.current === tab)
        preserveMapEditorAtTabRef.current = null;
      else finishMapEditorTransitionRef.current();
      if (tab === "eventList") {
        navigationCommands.showEventList();
        return;
      }
      if (tab === "import") {
        navigationCommands.showImport(activeEventName);
        return;
      }
      if (navigation.state.kind === "event") {
        navigationCommands.changeDay(tab);
        return;
      }
      if (activeEventName) {
        navigationCommands.openEvent(activeEventName, tab);
      }
    },
    [activeEventName, navigation.state.kind, navigationCommands],
  );
  const {
    sortState,
    setSortState,
    blockSortDirection,
    setBlockSortDirection,
    itemToEdit,
    setItemToEdit,
    zoomLevel,
    setZoomLevel,
    recentlyChangedItemIds,
    setRecentlyChangedItemIds,
    newItemDefaults,
    setNewItemDefaults,
    searchKeyword,
    setSearchKeyword,
    currentSearchIndex,
    setCurrentSearchIndex,
    highlightedItemId,
    setHighlightedItemId,
    layoutMode,
    setLayoutMode,
    uiVisibilityOverride,
    setUiVisibilityOverride,
    focusModeMapVisible,
    setFocusModeMapVisible,
    focusModeSessions,
    setFocusModeSessions,
    showPostponeFilterButton,
    setShowPostponeFilterButton,
    showLateFilterButton,
    setShowLateFilterButton,
    candidateNumberSortDirection,
    setCandidateNumberSortDirection,
  } = useAppUiState();
  const overlayController = useAppOverlayController();
  const activeMapEditorSessionRef = useRef<MapEditorSession | null>(null);
  activeMapEditorSessionRef.current =
    overlayController.readModel.mapEditorSession;
  const {
    readModel: {
      itemToDelete,
      pendingEventUpdate,
      pendingUpdateEventName,
      eventToRename,
      pendingDuplicateEvent,
      exportEventName,
      pendingBackup,
      pendingXlsxRestoreCompletion,
      mapImportPendingEventName,
      pendingMapReimport,
      cellSelectionMode,
      vertexSelectionMode,
      visitListPanelOpen,
      visitListPanelMapTab,
      visitListHasUnsavedChanges,
      visitListOriginalOrder,
      showVisitListConfirmDialog,
      pendingTabChange,
    },
    concurrentStatus,
    commands: overlayCommands,
  } = overlayController;
  const xlsxOperationActivity =
    concurrentStatus.xlsxOperation?.activity ?? null;
  // 共有の規則で断った理由は、通知に出すのと同時に、読み上げの領域へも入れる
  // （通知そのものは読み上げられない。機能フラグがOFFの版には入らない）。
  const showSharingRefusal = (reason: string): void => {
    overlayCommands.status.showSmartInsertToast(reason, "error");
    if (SHARING_UI_ENABLED) itemEntryRefusals.announce(reason);
  };
  useSharingEditBlockedNotice(showSharingRefusal);
  // 既存のイベントへアイテムを足したことを、操作を止めない通知で知らせる。
  const showItemsAdded = useCallback(
    (message: string) => {
      overlayCommands.status.showSmartInsertToast(message, "success");
    },
    [overlayCommands],
  );
  // 読んでおいてほしい補足を、操作を止めずに、長めに出す（訪問リストの優先度の保存など）。
  const announceNotice = useCallback(
    (message: string) => {
      overlayCommands.status.showSmartInsertToast(message, "notice");
    },
    [overlayCommands],
  );
  const refuseRouteViewChangeRef = useRef(showSharingRefusal);
  refuseRouteViewChangeRef.current = showSharingRefusal;
  const mainExternalRouteView = useMemo(
    () =>
      externalRouteView
        ? {
            view: externalRouteView,
            onRefused: (reason: string) =>
              refuseRouteViewChangeRef.current(reason),
          }
        : null,
    [externalRouteView],
  );
  // 共有中のイベントで、品目を入力・変更する画面が従う規則（通常は null）。
  // 役割と、追加できるかどうかの状態が変わらない限り同じ値なので、行は描き直されない。
  const refuseItemEntryRef = useRef<(reason: string) => void>(() => {});
  refuseItemEntryRef.current = showSharingRefusal;
  const followedRole =
    followedRoomLink === null ? undefined : followedRoomLink.role;
  const followedEventName =
    followedRoomLink === null ? null : followedRoomLink.eventName;
  // 共有ルームが終わった（終了、期限切れ、見つからない、外された）と分かった後は、
  // 共有していないイベントと同じに入力できる（入力の規則を付けない）。
  const followedRoomLimitsEdits =
    followedRoomLink !== null && roomLinkLimitsEdits(followedRoomLink);
  // 共有を作成した人ではない参加者の端末で、いま品目を1件追加できるか（SHR-ADD-001）。
  // 共有していないイベントと、共有を作成した人の端末では null。
  const memberAddState = useMemberAddState(followedEventName);
  const itemEntryScope = useMemo<ItemEntryScope | null>(() => {
    if (
      !SHARING_UI_ENABLED ||
      followedRole === undefined ||
      followedEventName === null ||
      !followedRoomLimitsEdits
    )
      return null;
    const refuse = (reason: string) => refuseItemEntryRef.current(reason);
    const itemAddedBy = sharedItemAddedBy(followedEventName);
    // 参加者の端末は、1件ずつ追加でき、自分が追加した品目の内容の変更と削除ができる。
    // 同期の状態がまだ分からない間は、追加を受け付けない（"unready"）。
    return followedRole === "member"
      ? {
          rules: sharedItemEntryRules("member", memberAddState ?? "unready"),
          refuse,
          ownItems: sharedOwnItems(followedEventName),
          itemAddedBy,
        }
      : { rules: sharedItemEntryRules(followedRole), refuse, itemAddedBy };
  }, [
    followedEventName,
    followedRole,
    followedRoomLimitsEdits,
    memberAddState,
  ]);
  /**
   * 入口で止める理由があれば表示して true を返す。品目を指定した場合は、その品目を
   * この端末の利用者が追加したかどうか（SHR-ADD-004）と、受け取って持っているかどうか
   * （内容の変更だけ。SHR-DEC-262）で判定する。
   */
  const refuseItemEntry = useCallback(
    (kind: "add" | "delete" | "content", itemId?: string): boolean => {
      if (!itemEntryScope) return false;
      const standing = itemEntryStandingOf(itemEntryScope, itemId);
      const own = standing === "own";
      const reason =
        kind === "add"
          ? itemEntryScope.rules.addBlockedReason
          : kind === "delete"
            ? itemEntryScope.rules.itemDeleteBlockedReason(own)
            : itemEntryScope.rules.itemContentBlockedReason(
                own,
                standing === "held",
              );
      if (reason === null) return false;
      itemEntryScope.refuse(reason);
      return true;
    },
    [itemEntryScope],
  );
  /**
   * 共有中のイベントで、地図・ブロック・ホール・使う地図・ホールへの割り当てを変えられない
   * 端末なら、理由を表示して true を返す（SHR-MAP-002）。イベント名を省くと、開いている
   * イベントについて答える。
   */
  const refuseMapLayoutChange = useCallback(
    (eventName?: string): boolean => {
      if (!SHARING_UI_ENABLED) return false;
      let reason: string | null = null;
      if (eventName === undefined || eventName === activeEventName)
        reason = itemEntryScope?.rules.mapLayoutBlockedReason ?? null;
      else if (
        sharingRuntimeState?.database === "ready" &&
        sharingRuntimeState.lock.role === "owner"
      ) {
        const link = sharingRuntimeState.links.find(
          (candidate) =>
            roomLinkLimitsEdits(candidate) && candidate.eventName === eventName,
        );
        if (link)
          reason = sharedItemEntryRules(link.role).mapLayoutBlockedReason;
      }
      if (reason === null) return false;
      refuseItemEntryRef.current(reason);
      return true;
    },
    [activeEventName, itemEntryScope, sharingRuntimeState],
  );
  const sharingEntry = useMemo(
    () =>
      sharingAvailability.enabled
        ? {
            availability: sharingAvailability,
            // 開いているイベントがあれば、そのイベントの共有を開く。
            onOpen: () =>
              openSharingPanel(
                activeTab === "eventList" || activeEventName === null
                  ? undefined
                  : activeEventName,
              ),
          }
        : null,
    [activeEventName, activeTab, openSharingPanel],
  );
  const eventListSharing = useMemo(
    () =>
      sharingAvailability.enabled
        ? {
            row: (
              <SharingAccountRow
                bridge={sharingState}
                client={sharingClientState}
                onOpen={() => openSharingPanel()}
                onSignOut={() => void sharingClient.signOut().catch(() => {})}
              />
            ),
            onShare: openSharingPanel,
            deleteBlockedReason: sharingDeleteBlockedReason,
          }
        : null,
    [openSharingPanel, sharingClientState, sharingState],
  );
  const {
    setMapTabMenuOpen,
    highlightedMapCell,
    setHighlightedMapCell,
    mapSelectedHallId,
    setMapSelectedHallId,
    mapIsRouteVisible,
    setMapIsRouteVisible,
    mapIsHallOrderOpen,
    setMapIsHallOrderOpen,
    mapHallSelectorOpen,
    setMapHallSelectorOpen,
    mapSmartInsertEnabled,
    setMapSmartInsertEnabled,
    mapSmartInsertMode,
    setMapSmartInsertMode,
    vertexGuideOptions,
    setVertexGuideOptions,
  } = useMapWorkspaceState(
    appRuntime.persistenceCommands,
    (message, tone = "success") => {
      overlayCommands.status.showSmartInsertToast(message, tone);
    },
  );
  const {
    selectedItemIds,
    selectedBlockFilters,
    setSelectedBlockFilters,
    rangeStart,
    rangeEnd,
    spaceGroupingEnabled,
    setSpaceGroupingEnabled,
    collapsedSpaces,
    setCollapsedSpaces,
    executeSpaceGroupingEnabled,
    setExecuteSpaceGroupingEnabled,
    executeCollapsedSpaces,
    setExecuteCollapsedSpaces,
    clearSelection,
    removeSelectedItemIds,
    captureSelectionConsumption,
    clearRangeSelection,
    clearBlockFilters,
    toggleBlockFilter,
    toggleCollapsedSpace,
    toggleExecuteCollapsedSpace,
    selectItemForRange,
    selectSpaceGroupForRange,
    toggleRangeItemIdsSelection,
  } = useListInteractionState();
  const selectionRevisionRef = useRef(0);
  const selectionRevisionInputsRef = useRef([
    selectedItemIds,
    rangeStart,
    rangeEnd,
  ]);
  const selectionInputs = [selectedItemIds, rangeStart, rangeEnd];
  if (
    selectionInputs.some(
      (value, index) => value !== selectionRevisionInputsRef.current[index],
    )
  ) {
    selectionRevisionRef.current++;
    selectionRevisionInputsRef.current = selectionInputs;
  }
  // 候補列の「他の人の分を隠す」（共有）。共有していないイベントと、切っている間は、
  // いつも同じ空の集合になる。範囲選択の終点を選んでいる間は、他の人による変化の反映を待つ。
  const placementFilter = useCandidatePlacementFilter(
    activeEventName,
    rangeStart !== null && rangeEnd === null,
  );
  const placementFilterState = placementFilter.state;
  const hiddenCandidateItemIds = placementFilter.hiddenItemIds;
  const setHiddenByOthers = placementFilter.setHidden;
  const userIsOperatingOnLists = placementFilter.userIsOperating;
  // 地図の cell へ出す印。他のメンバーの回る順番を表示している間は、そのメンバーの印を出さない
  // （線と訪問地点で示しているため）。
  const mapMemberPlacements = useMapMemberPlacements(
    activeEventName,
    externalRouteView?.ownerId ?? null,
  );

  const pendingEventUpdateBaseItemsRef = useRef<ShoppingItem[] | null>(null);
  const eventUpdatePreviewEpochRef = useRef(0);
  const [eventUpdateOperations] = useState(createEventUpdateOperationRegistry);
  const eventUpdateOperationsRef = useRef(eventUpdateOperations);
  const invalidateEventUpdateForEventRef = useRef<(eventName: string) => void>(
    () => {},
  );
  const eventUpdateInvalidation = useMemo(
    () =>
      createEventUpdateInvalidationBoundary(invalidateEventUpdateForEventRef),
    [],
  );

  useEffect(
    () => () => {
      eventUpdatePreviewEpochRef.current += 1;
    },
    [],
  );

  const { uiVisibilitySettings, setUiVisibilitySettings } =
    useUIVisibilitySettings(appRuntime.persistenceCommands);
  const {
    draftSettings: draftUIVisibilitySettings,
    isPanelOpen: uiSettingsPanelOpen,
    setDraftSettings: setDraftUIVisibilitySettings,
    closePanel: closeUiSettingsPanel,
    togglePanel: toggleUiSettingsPanel,
    updateDraftConfig: updateUIVisibilityConfig,
  } = useDeferredUIVisibilitySettings({
    appliedSettings: uiVisibilitySettings,
    setAppliedSettings: setUiVisibilitySettings,
    setVisibilityOverride: setUiVisibilityOverride,
  });
  const {
    numberCellOutlineStyle,
    setNumberCellOutlineStyle,
    DEFAULT_OUTLINE_STYLE,
  } = useNumberCellOutlineStyle(appRuntime.persistenceCommands);
  const { disablePriceUndefinedCheck, setDisablePriceUndefinedCheck } =
    useDisablePriceUndefinedCheck(appRuntime.persistenceCommands);
  const {
    disableLimitedPurchaseQuantityCheck,
    setDisableLimitedPurchaseQuantityCheck,
  } = useDisableLimitedPurchaseQuantityCheck(appRuntime.persistenceCommands);
  const {
    purchaseStatusControlMode,
    setPurchaseStatusControlMode,
    DEFAULT_PURCHASE_STATUS_CONTROL_MODE,
  } = usePurchaseStatusControlMode(appRuntime.persistenceCommands);
  const {
    skipLimitedPurchaseForSingleQuantity,
    setSkipLimitedPurchaseForSingleQuantity,
  } = useSkipLimitedPurchaseForSingleQuantity(appRuntime.persistenceCommands);
  const {
    postEventDistributionCheckEnabled,
    setPostEventDistributionCheckEnabled,
  } = usePostEventDistributionCheck(appRuntime.persistenceCommands);
  const { deferredPhaseWalkOrder, setDeferredPhaseWalkOrder } =
    useDeferredPhaseWalkOrder(appRuntime.persistenceCommands);
  const { themeMode, setThemeMode } = useThemeMode(
    appRuntime.persistenceCommands,
  );

  const mapFileInputRef = useRef<HTMLInputElement>(null);
  const exportFileInputRef = useRef<HTMLInputElement>(null);
  const {
    isInitialized,
    startupState,
    persistenceStatus,
    unsavedJournalFailed: autosaveJournalFailed,
    legacyCleanupStatus,
    isAdoptingRecoveryCandidate,
    recoveryAdoptionError,
    failedStores,
    failureDetails,
    retryInitialization,
    adoptRecoveryCandidate,
    retrySave,
    isUpdateBlocked,
    flushPendingSave,
    runExclusiveRestore,
    acceptCommittedSnapshot,
    observeSnapshot,
    stopWrites: stopPersistenceWrites,
    migrationNotices,
    dismissMigrationNotices,
  } = useIndexedDbPersistence({
    persistenceCommands: appRuntime.persistenceCommands,
    values: application.raw,
    setters: application.hydrationSetters,
    onHydratedSnapshot: application.coordinator.initializeEventGenerations,
  });

  // 共有の同期へ、受信した変更をイベントへ反映する経路を渡す（保存済みのデータを
  // 読み終えてから）。共有中のルームが無い間は、何も読み込まれない。
  const { rawRef: applicationRawRef, requestExternal } = application;
  useEffect(() => {
    if (!isInitialized) return undefined;
    // 品目の経路と、地図・ホール・日ごとの設定の経路を、1つにして渡す。
    return sharingBridge.attachApplication({
      ...createExternalItemChangePort(
        () => applicationRawRef.current,
        requestExternal,
      ),
      ...createExternalMapLayoutPort(
        () => applicationRawRef.current,
        requestExternal,
      ),
      // 表（spreadsheet）の場所。共有を作成した人の端末だけが使う。
      ...createExternalEventSheetSourcePort(
        () => applicationRawRef.current,
        requestExternal,
      ),
      // 自分の回る順番。同じアカウントの別の端末が送ったものを戻すときに使う。
      // 受け渡しで、実行列へ品目を足す・外すときにも使う。外すほうは、
      // 利用者の操作中（ドラッグ、範囲選択、ダイアログ）は待つ。
      ...createExternalRoutePort(requestExternal, userIsOperatingOnLists),
    });
  }, [
    isInitialized,
    applicationRawRef,
    requestExternal,
    userIsOperatingOnLists,
  ]);
  // 共有の「位置を決める」画面が、実行リストのスペースの並びを読み、受け取ったアイテムを
  // 入れ直すための入口。共有中のイベントを開いている間だけ使われる。
  const readSharingRoutePlaces = useCallback(
    (eventName: string, day: string) =>
      readExternalRoutePlaces(applicationRawRef.current, eventName, day),
    [applicationRawRef],
  );
  const sharingPlaceRouteItems = useMemo(
    () =>
      createExternalRoutePort(requestExternal, userIsOperatingOnLists)
        .changeRouteItems,
    [requestExternal, userIsOperatingOnLists],
  );
  // 共有の画面が、イベントの地図・ホール・日ごとの設定を読むための入口。
  const readSharingEventMaps = useCallback(
    (eventName: string) =>
      readExternalEventMapSource(applicationRawRef.current, eventName),
    [applicationRawRef],
  );

  const commitApplicationSnapshotPatch = application.commitPatch;
  // 共有ルームの品目を、新しいイベントとしてこの端末へ保存する。同じ名前のイベントへは
  // 混ぜない（名前が重なるときは別の名前にする）。保存した名前を返す。
  const handleCreateEventFromSharing = useCallback(
    async (name: string, items: ShoppingItem[]): Promise<string> => {
      const currentLists = eventListsRef.current;
      const eventName = uniqueEventName(name, Object.keys(currentLists));
      await commitApplicationSnapshotPatch({
        eventLists: { ...currentLists, [eventName]: items },
        dayModes: {
          ...dayModes,
          [eventName]: buildInitialDayModesForBulkAdd(items),
        },
        executeModeItems: {
          ...executeModeItemsRef.current,
          [eventName]: buildInitialExecuteItemsForBulkAdd(items),
        },
      });
      return eventName;
    },
    [
      commitApplicationSnapshotPatch,
      dayModes,
      eventListsRef,
      executeModeItemsRef,
    ],
  );
  const { flush: flushApplication, isPending: isApplicationPending } =
    application;
  application.handlers.current = {
    stopWrites: stopPersistenceWrites,
    drain: flushPendingSave,
    observeSnapshot,
    applied: (snapshot, invalidatedEvents) => {
      acceptCommittedSnapshot(snapshot);
      eventUpdateInvalidation.applied(invalidatedEvents);
      if (
        mapImportPendingEventName &&
        invalidatedEvents.includes(mapImportPendingEventName)
      ) {
        overlayCommands.mapImport.closeDialog();
        overlayCommands.mapImport.cancelReimport();
      }
      if (invalidatedEvents.length)
        setFocusModeSessions((current) =>
          Object.fromEntries(
            Object.entries(current).filter(
              ([key]) =>
                !invalidatedEvents.includes(
                  parseFocusSessionKey(key)?.[0] ?? "",
                ),
            ),
          ),
        );
      if (activeEventName && invalidatedEvents.includes(activeEventName)) {
        overlayCommands.visitList.endSession();
        setItemToEdit(null);
        overlayCommands.item.close();
        activeMapEditorSessionRef.current = null;
        overlayCommands.mapEditor.close();
        clearSearchScrollRequest();
        setHighlightedItemId(null);
        pendingEventUpdateBaseItemsRef.current = null;
      }
    },
  };
  useEffect(
    () =>
      appRuntime.registerUpdateBlocker({
        id: "event-autosave",
        label: "イベントを保存中",
        isBlocking: () => isUpdateBlocked() || isApplicationPending(),
        flush: async () => {
          await flushApplication();
          await flushPendingSave();
        },
      }),
    [flushPendingSave, isUpdateBlocked, flushApplication, isApplicationPending],
  );

  const items = useMemo(
    () =>
      activeEventName ? recordEntry(eventLists, activeEventName) || [] : [],
    [activeEventName, eventLists],
  );
  const firstItemById = indexedItems(items);
  const listProjectors = useMemo(createAppListViewProjectors, []);
  const projectRoutingItems = useMemo(createRoutingItemsProjector, []);
  const routingItems = projectRoutingItems(items);
  const eventDates = useMemo(
    () => extractEventDates(routingItems),
    [routingItems],
  );
  const activeEventDate = useMemo(
    () => (activeEventName && eventDates.includes(activeTab) ? activeTab : ""),
    [activeEventName, activeTab, eventDates],
  );
  // 共有の画面へ渡す、表示中のイベントと日（退出の確認の「中断する」が、印を付ける日）。
  const sharingShownDay = useMemo(
    () =>
      activeEventName !== null && activeEventDate !== ""
        ? { eventName: activeEventName, dayKey: activeEventDate }
        : null,
    [activeEventName, activeEventDate],
  );
  // 自分に付いている、表示中の日の中断の印（共有ルームを追っているときだけ）。
  const ownSharingPause = useOwnPause(
    followedRoomLink === null ? null : followedRoomLink.roomId,
    followedRoomLink === null ? null : followedRoomLink.uid,
    activeEventDate,
  );
  const executeColumnItems = useMemo(
    () =>
      listProjectors.execute({
        activeEventName,
        activeEventDate,
        executeModeItems,
        items,
      }),
    [activeEventDate, activeEventName, executeModeItems, items, listProjectors],
  );

  const {
    isMapTab,
    currentMapTabName,
    currentMapData,
    currentHalls,
    currentHallRouteSettings,
    getMapTabForDate,
    getHallsForDate,
    getMapDataForDate,
    getHallOrderForDate,
  } = useMapSelectors({
    eventConsistency,
    activeEventName,
    activeTab,
    activeEventDate: activeEventDate || null,
    mapViewActive,
    mapData,
    hallDefinitions,
    hallRouteSettings,
  });

  const getHallExecuteCount = useCallback(
    (hallId: string): number =>
      selectHallExecuteCount({
        hallId,
        activeEventName,
        activeEventDate,
        isMapTab,
        currentMapData,
        currentHalls,
        items,
        executeModeItems,
      }),
    [
      activeEventDate,
      activeEventName,
      currentHalls,
      currentMapData,
      executeModeItems,
      isMapTab,
      items,
    ],
  );

  const getHallTotalItemCount = useCallback(
    (hallId: string): number =>
      selectHallTotalItemCount({
        hallId,
        activeEventName,
        activeEventDate,
        isMapTab,
        currentMapData,
        currentHalls,
        items,
        executeModeItems,
      }),
    [
      activeEventDate,
      activeEventName,
      currentHalls,
      currentMapData,
      executeModeItems,
      isMapTab,
      items,
    ],
  );

  const getItemHallId = useCallback(
    (item: ShoppingItem, eventDate: string): string | null =>
      selectItemHallId({
        item,
        halls: getHallsForDate(eventDate),
        mapData: getMapDataForDate(eventDate),
        allItems: items,
      }),
    [getHallsForDate, getMapDataForDate, items],
  );

  const areItemsInSameHall = useCallback(
    (firstItemId: string, secondItemId: string, eventDate: string): boolean =>
      selectItemsInSameHallVisit({
        firstItemId,
        secondItemId,
        items,
        halls: getHallsForDate(eventDate),
        mapData: getMapDataForDate(eventDate),
      }),
    [getHallsForDate, getMapDataForDate, items],
  );

  const areItemsInSameHallGroup = useCallback(
    (firstItemId: string, secondItemId: string, eventDate: string): boolean =>
      selectItemsInSameHallGroup({
        firstItemId,
        secondItemId,
        items,
        halls: getHallsForDate(eventDate),
        mapData: getMapDataForDate(eventDate),
      }),
    [getHallsForDate, getMapDataForDate, items],
  );

  const currentMode = useMemo(
    () =>
      selectCurrentMode({
        activeEventName,
        activeEventDate,
        dayModes,
      }),
    [activeEventDate, activeEventName, dayModes],
  );

  // 巡回を始めるときのサマリー（実行モード・集中モードへ切り替えたときに出す）。
  const tourSummary = useTourSummaryController({
    ready: isInitialized,
    eventName: activeEventName,
    dayKey: activeEventDate,
    mode: currentMode,
    items: executeColumnItems,
    preferences: appRuntime.persistenceCommands,
  });

  const {
    sessionKey: currentFocusSessionKey,
    resumeState: currentFocusResumeState,
    mapName: currentFocusMapName,
  } = useMemo(
    () =>
      selectCurrentFocusSession({
        activeEventName,
        activeEventDate,
        focusModeSessions,
      }),
    [activeEventDate, activeEventName, focusModeSessions],
  );
  // 共有の「位置を決める」画面の「現在地の目安」：集中モードで最後に購入状態を変えたスペース。
  const readSharingLastChangedVisit = useCallback(
    (day: string) =>
      (activeEventName === null
        ? undefined
        : focusModeSessions[buildFocusSessionKey(activeEventName, day)]
      )?.lastPurchaseChangeAt?.visitKey ?? null,
    [activeEventName, focusModeSessions],
  );
  // `readSharingRoutePlaces` が読むものが変わるたびに、別の値になる。
  const sharingRoutePlacesRevision = useMemo(
    () => ({}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      eventLists,
      executeModeItems,
      mapData,
      hallDefinitions,
      hallRouteSettings,
      eventConsistency,
    ],
  );

  const handleFocusSessionStateChange = useCallback(
    (state: FocusModeSessionState) => {
      if (!currentFocusSessionKey) return;
      setFocusModeSessions((previous) => {
        const existing = previous[currentFocusSessionKey];
        if (areFocusModeSessionStatesEqual(existing, state)) return previous;
        return {
          ...previous,
          [currentFocusSessionKey]: state,
        };
      });
    },
    [currentFocusSessionKey, setFocusModeSessions],
  );

  const validFocusSessionKeys = useMemo(
    () => selectValidFocusSessionKeys({ eventLists }),
    [eventLists],
  );

  useEffect(() => {
    setFocusModeSessions((previous) => {
      let changed = false;
      const next: Record<string, FocusModeSessionState> = {};
      Object.entries(previous).forEach(([key, value]) => {
        if (validFocusSessionKeys.has(key)) {
          next[key] = value;
        } else {
          changed = true;
        }
      });
      return changed ? next : previous;
    });
  }, [setFocusModeSessions, validFocusSessionKeys]);

  const {
    currentMapTabRotation: currentMapTabRotationState,
    currentFocusMapRotation: currentFocusMapRotationState,
    currentMapTabViewport,
    globalMapTabName: globalHallOrderMapTabName,
    globalHallRouteSettings: globalHallOrderRouteSettings,
    setRouteVisibility: handleSetMapRouteVisibility,
    updateMapTabRotation: handleMapTabRotationAngleChange,
    updateFocusMapRotation: handleFocusMapRotationAngleChange,
    updateMapViewport: handleMapViewportChange,
    updateCurrentHallRouteSettings: handleUpdateHallRouteSettings,
    updateGlobalHallRouteSettings: handleUpdateGlobalHallRouteSettings,
    reorderExecuteListByHallOrder: handleReorderExecuteListByHallOrder,
  } = useMapRouteCommands({
    requestMutation: application.request,
    state: {
      eventGeneration: activeEventName
        ? application.coordinator.generation(activeEventName)
        : 0,
      activeEventName,
      activeEventDate,
      isMapTab,
      currentMapTabName,
      currentFocusMapName,
      routeVisible: mapIsRouteVisible,
      mapRotationSettings,
      mapViewportSettings,
      mapData,
      hallDefinitions,
      hallRouteSettings,
      executeModeItems,
      items,
      pendingSaveCount: application.pendingCount,
    },
    actions: {
      setRouteVisible: setMapIsRouteVisible,
      setMapRotationSettings,
      setMapViewportSettings,
      setHallRouteSettings,
      updateExecuteModeItems,
    },
    selectors: {
      getMapTabForDate,
    },
  });
  // 編集・削除の画面を開いているアイテムの行は、画面の外へ出ても描いたまま残す。
  // 編集の画面は overlay の状態で開くので、取り込みの画面用の itemToEdit ではなく、overlay から取る。
  const dialogItemId = selectItemOverlayItemId(overlayController.state);
  const retainedDialogItemIds = useMemo(
    () => (dialogItemId ? [dialogItemId] : []),
    [dialogItemId],
  );
  const { showHeaderBar, showTabBar, rawHideSomething } = useMemo(
    () =>
      selectAppChromeVisibility({
        activeEventName,
        currentMode,
        layoutMode,
        focusModeMapVisible,
        uiVisibilitySettings,
        uiVisibilityOverride,
        uiSettingsPanelOpen,
      }),
    [
      activeEventName,
      currentMode,
      focusModeMapVisible,
      layoutMode,
      uiSettingsPanelOpen,
      uiVisibilityOverride,
      uiVisibilitySettings,
    ],
  );
  // ヘッダーやタブを隠す設定のモードでだけ、「画面要素をすべて表示」の切り替えを出す。
  // ボタンそのものは、フッター（無ければ画面の左上）が描く。
  const uiVisibilityToggleAvailable =
    rawHideSomething &&
    activeEventName !== null &&
    (currentMode === "focus" || currentMode === "execute");
  const uiVisibilityToggle = useMemo<UiVisibilityToggleState | null>(
    () =>
      uiVisibilityToggleAvailable
        ? {
            overridden: uiVisibilityOverride,
            onToggle: () => {
              closeUiSettingsPanel({ resetVisibilityOverride: false });
              setUiVisibilityOverride((prev) => !prev);
            },
          }
        : null,
    [
      closeUiSettingsPanel,
      setUiVisibilityOverride,
      uiVisibilityOverride,
      uiVisibilityToggleAvailable,
    ],
  );

  const spaceGroupDragItemIdsRef = useRef<readonly string[] | null>(null);
  // 実行モードで、最後に購入状態を変えたアイテム（「後回し」「遅参」の表示の、歩き始めの場所）。
  const lastExecutePurchaseChangedItemIdRef = useRef<string | null>(null);
  const {
    applyBulkAdd,
    handleBulkAdd,
    updateItem: handleUpdateItem,
    updateItems: handleUpdateItems,
    moveItem: handleMoveItem,
    moveItemUp: handleMoveItemUp,
    moveItemDown: handleMoveItemDown,
    moveToExecuteColumn: handleMoveToExecuteColumn,
    removeFromExecuteColumn: handleRemoveFromExecuteColumn,
    confirmDeleteItem: handleConfirmDelete,
    toggleBlockSort: handleBlockSortToggle,
    toggleCandidateNumberSort: handleCandidateNumberSort,
  } = useShoppingItemMutationCommands({
    state: {
      getEventGeneration: application.coordinator.generation,
      getSelectionRevision: () => selectionRevisionRef.current,
      activeEventName,
      activeEventDate,
      eventLists,
      eventListsRef,
      eventMetadata,
      dayModes,
      items,
      selectedItemIds,
      selectedBlockFilters,
      hiddenCandidateItemIds,
      executeModeItemsRef,
      spaceGroupDragItemIdsRef,
      eventUpdatePreviewEpochRef,
      eventUpdateOperationsRef,
      blockSortDirection,
      candidateNumberSortDirection,
      itemToDelete,
    },
    actions: {
      setEventLists,
      updateItemFields: application.updateItemFields,
      queueShoppingMovePatch: application.queueShoppingMovePatch,
      removeSelectedItemIds,
      captureSelectionConsumption,
      setEventMetadata,
      setDayModes,
      updateExecuteModeItems,
      setRecentlyChangedItemIds,
      openDuplicateEvent: overlayCommands.event.openDuplicate,
      clearRangeSelection,
      clearSelection,
      setSortState,
      setBlockSortDirection,
      setCandidateNumberSortDirection,
      confirmItemDelete: overlayCommands.item.confirm,
      navigation: itemCommandNavigation,
    },
    selectors: {
      areItemsInSameHall,
      areItemsInSameHallGroup,
    },
    alerts: {
      notify: alert,
      // 既存のイベントへの追加は、操作を止めない通知で知らせる（確認の箱は、OK を
      // 押すまで画面と、共有の送信を止めていた。SHR-DEC-142）。
      notifyAdded: showItemsAdded,
      placementRejected: showPlacementRejection,
    },
    persistence: { commitApplicationSnapshotPatch },
  });

  // 一覧へ「この品目を画面の真ん中へ送る」と頼む口。検索の「次を検索」と同じ要求を使う
  // （要求を作る所は下にあるので、そこで入れる）。
  const requestListItemScrollRef = useRef<(itemId: string) => void>(() => {});
  const scheduleCenteredItemScroll = useCallback((itemId: string) => {
    window.setTimeout(() => {
      const row = document.querySelector(`[data-item-id="${itemId}"]`);
      if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
      // 32行以上の一覧では、画面の外の行は、この属性を持たない置き場所になっている。
      // 行を探せないときは、一覧へ頼む（一覧が、畳んだスペースを開いて、行を画面へ送る）。
      else requestListItemScrollRef.current(itemId);
    }, 100);
  }, []);
  const {
    setViewMode: handleSetViewMode,
    resetForModeChange,
    selectItem: handleSelectItem,
    selectSpaceGroup: handleSelectSpaceGroupForRange,
    toggleItemsSelection: handleToggleRangeSelection,
    clearSelection: handleClearSelection,
    setSpaceGroupDragItemIds: handleSetSpaceGroupDragItemIds,
    changeBulkStatus: handleBulkStatusChange,
    updateExecuteItem: handleExecuteItemUpdate,
    activatePostponeFilter: handleActivatePostponeFilter,
    activateLateFilter: handleActivateLateFilter,
    setExecuteSpaceGroupOrder: handleExecuteSpaceGroupOrderChange,
    collapseAndOpenNext: handleCollapseAndOpenNext,
    sortSelectedItems: handleBulkSort,
  } = useShoppingSelectionExecutionCommands({
    state: {
      activeEventName,
      activeEventDate,
      currentMode,
      dayModes,
      sortState,
      executeColumnItems,
      readAcceptedItem,
      recentlyChangedItemIds,
      spaceGroupDragItemIdsRef,
      lastPurchaseChangedItemIdRef: lastExecutePurchaseChangedItemIdRef,
      items,
      selectedItemIds,
      executeModeItemsRef,
    },
    interaction: {
      clearSelection,
      clearRangeSelection,
      selectItemForRange,
      selectSpaceGroupForRange,
      toggleRangeItemIdsSelection,
    },
    actions: {
      setDayModes,
      setEventLists,
      setRecentlyChangedItemIds,
      setCandidateNumberSortDirection,
      setFocusModeMapVisible,
      closeUiSettingsPanel,
      setShowPostponeFilterButton,
      setShowLateFilterButton,
      setSortState,
      setBlockSortDirection,
      setExecuteCollapsedSpaces,
      updateExecuteModeItems,
      updateItem: handleUpdateItem,
      updateItems: handleUpdateItems,
    },
    effects: {
      notify: alert,
      scheduleCenteredItemScroll,
    },
  });

  // 一覧からマップの表示へ切り替えたときに、一覧での選択（アイテムの選択、範囲の選択）を
  // 解除する。選択したアイテムの操作は、マップの表示中は出さないので、見えない選択を
  // 残さない。どの経路でマップへ移っても働くよう、表示の変化で行う。
  const wasMapTabRef = useRef(isMapTab);
  useEffect(() => {
    if (isMapTab && !wasMapTabRef.current) {
      clearSelection();
      clearRangeSelection();
    }
    wasMapTabRef.current = isMapTab;
  }, [isMapTab, clearSelection, clearRangeSelection]);

  // 日付・イベントを切り替えたときに、前の画面の状態を持ち越さない。
  // 選択・ブロックの絞り込み・番号並べ替え・折りたたみ（編集側・実行側）を解除し、
  // 実行モードの状態フィルタを「巡回順」へ戻す（「後回しでフィルタ」などの表示も消す）。
  const resetDayViewState = useCallback(() => {
    clearSelection();
    setSelectedBlockFilters(new Set());
    setCandidateNumberSortDirection(null);
    setCollapsedSpaces(new Set());
    setExecuteCollapsedSpaces(new Set());
    setSortState("Manual");
    setShowPostponeFilterButton(false);
    setShowLateFilterButton(false);
  }, [
    clearSelection,
    setCandidateNumberSortDirection,
    setCollapsedSpaces,
    setExecuteCollapsedSpaces,
    setSelectedBlockFilters,
    setShowLateFilterButton,
    setShowPostponeFilterButton,
    setSortState,
  ]);
  resetDayViewStateRef.current = resetDayViewState;

  const {
    selectEvent: selectEvent,
    deleteEvent: handleDeleteEvent,
    requestRename: handleRenameEvent,
    confirmRename: handleConfirmRename,
  } = useEventLifecycleCommands({
    requestMutation: application.request,
    persistenceCommands: appRuntime.persistenceCommands,
    flushPendingSave,
    runExclusiveRestore,
    activeEventName,
    eventToRename,
    eventLists,
    eventMetadata,
    executeModeItems,
    dayModes,
    mapData,
    mapRotationSettings,
    routeSettings,
    hallDefinitions,
    hallRouteSettings,
    mapViewportSettings,
    navigation: navigationCommands,
    notify: alert,
    clearSelection,
    setSelectedBlockFilters,
    resetViewState: resetDayViewState,
    closeEventUpdateForEvent: eventUpdateInvalidation.closeEventUpdateForEvent,
    setEventLists,
    setEventMetadata,
    updateExecuteModeItems,
    setDayModes,
    setMapData,
    setMapRotationSettings,
    setRouteSettings,
    setHallDefinitions,
    setHallRouteSettings,
    setMapViewportSettings,
    setFocusModeSessions,
    openRename: overlayCommands.event.openRename,
    confirmEventOverlay: overlayCommands.event.confirm,
  });

  const handleSortToggle = () => {
    clearSelection();
    setBlockSortDirection(null);
    setRecentlyChangedItemIds(new Set());
    const currentIndex = sortCycle.indexOf(sortState);
    const nextIndex = (currentIndex + 1) % sortCycle.length;
    const nextSortState = sortCycle[nextIndex];
    // 「後回しでフィルタ」「遅参でフィルタ」のボタンと同じく、畳んだスペースを開いて出す。
    if (nextSortState === "Postpone" || nextSortState === "Late")
      setExecuteCollapsedSpaces(new Set());
    setSortState(nextSortState);
  };

  const handleEditRequest = (item: ShoppingItem) => {
    overlayCommands.item.openEdit(item);
  };

  const handleDeleteRequest = useCallback(
    (item: ShoppingItem) => {
      if (refuseItemEntry("delete", item.id)) return;
      overlayCommands.item.openDelete(item);
    },
    [overlayCommands.item, refuseItemEntry],
  );

  const handleDeleteItemFromMap = useCallback(
    (itemId: string) => {
      if (refuseItemEntry("delete", itemId)) return;
      const item = firstItemById.get(itemId);
      if (item) overlayCommands.item.openDelete(item);
    },
    [firstItemById, overlayCommands.item, refuseItemEntry],
  );

  const handleClearNewItemDefaults = useCallback(() => {
    setNewItemDefaults(null);
  }, [setNewItemDefaults]);

  const handleModeChangeFromFocus = useCallback(
    (mode: "edit" | "execute", lastItemId?: string) =>
      handleSetViewMode(mode, lastItemId),
    [handleSetViewMode],
  );

  const handleDoneEditing = () => {
    if (itemToEdit?.eventDate) {
      setItemToEdit(null);
      if (activeEventName) {
        navigationCommands.openEvent(activeEventName, itemToEdit.eventDate);
      } else {
        handleShowEventList();
      }
    } else {
      setItemToEdit(null);
      alert("参加日がないため処理を停止しました。");
      handleShowEventList();
    }
  };

  // 絞り込みの変更・解除で「番号で並べ替え」を解除し、候補列を既定の順へ戻す。
  // 見えなくなる候補が選択に残らないよう、候補列の選択も解除する（実行列の選択は残す）。
  const clearCandidateSelection = useCallback(() => {
    if (!activeEventName || selectedItemIds.size === 0) return;
    const executeIds = new Set(
      recordEntry(executeModeItemsRef.current, activeEventName)?.[
        activeEventDate
      ] ?? [],
    );
    const candidateIds = [...selectedItemIds].filter(
      (id) => !executeIds.has(id),
    );
    if (candidateIds.length > 0) removeSelectedItemIds(candidateIds);
  }, [
    activeEventDate,
    activeEventName,
    executeModeItemsRef,
    removeSelectedItemIds,
    selectedItemIds,
  ]);
  const handleToggleBlockFilter = useCallback(
    (block: string) => {
      clearRangeSelection();
      setCandidateNumberSortDirection(null);
      clearCandidateSelection();
      toggleBlockFilter(block);
    },
    [
      clearCandidateSelection,
      clearRangeSelection,
      setCandidateNumberSortDirection,
      toggleBlockFilter,
    ],
  );
  const handleClearBlockFilters = useCallback(() => {
    clearRangeSelection();
    setCandidateNumberSortDirection(null);
    clearCandidateSelection();
    clearBlockFilters();
  }, [
    clearBlockFilters,
    clearCandidateSelection,
    clearRangeSelection,
    setCandidateNumberSortDirection,
  ]);

  const handleToggleSpaceCollapse = useCallback(
    (spaceKey: string) => {
      clearRangeSelection();
      toggleCollapsedSpace(spaceKey);
    },
    [clearRangeSelection, toggleCollapsedSpace],
  );

  const handleExecuteToggleSpaceCollapse = useCallback(
    (spaceKey: string) => {
      clearRangeSelection();
      toggleExecuteCollapsedSpace(spaceKey);
    },
    [clearRangeSelection, toggleExecuteCollapsedSpace],
  );

  const {
    backupFileInputRef,
    isBackupRestoreStopped,
    cancelXlsxOperation,
    handleExportEvent,
    previewEventExport,
    handleBackupExport,
    handlePersistenceRecoveryExport,
    handleBackupRestoreRequest,
    handleBackupRestoreCancel,
    handleBackupFileImport,
    handleBackupRestore: restoreBackup,
    handleConfirmExport,
    handleExportFileImport,
  } = useEventTransferCommands({
    requestMutation: application.request,
    readExportSnapshot: () => {
      application.flushDraft();
      return application.coordinator.readExportSnapshot();
    },
    readExportOptionsSnapshot: () => {
      application.flushDraft();
      return application.coordinator.readExportOptionsSnapshot();
    },
    createBackupFile: () => {
      if (!application.getWriteStopReason()) application.flushDraft();
      return application.coordinator.createBackupFile();
    },
    eventConsistency,
    appRuntime,
    eventLists,
    eventMetadata,
    executeModeItems,
    dayModes,
    mapData,
    mapRotationSettings,
    routeSettings,
    hallDefinitions,
    hallRouteSettings,
    mapViewportSettings,
    startupState,
    exportEventName,
    pendingBackup,
    pendingXlsxRestoreCompletion,
    navigationCommands: {
      openEvent: (eventName, tab, view) => {
        navigationCommands.openEvent(eventName, tab, view);
        finishMapEditorTransitionRef.current();
        // 復元で開くイベントは、別名でも同名の置換でも、品目が入れ替わっている。
        // 前の表示の状態（絞り込み・折りたたみなど）は、どちらでも持ち越さない。
        resetDayViewState();
      },
      showEventList: () => {
        navigationCommands.showEventList();
        finishMapEditorTransitionRef.current();
      },
    },
    clearSelection,
    runExclusiveRestore,
    openExport: overlayCommands.event.openExport,
    confirmEventOverlay: overlayCommands.event.confirm,
    openBackupRestore: overlayCommands.backup.openRestore,
    confirmBackupRestore: overlayCommands.backup.confirm,
    closeBackupRestore: overlayCommands.backup.close,
    stopWrites: application.stopWrites,
    startXlsxOperation: overlayCommands.status.startXlsxOperation,
    updateXlsxOperation: overlayCommands.status.updateXlsxOperation,
    clearXlsxOperation: overlayCommands.status.clearXlsxOperation,
    setEventLists,
    setEventMetadata,
    setExecuteModeItemsCommitted,
    setDayModes,
    setMapData,
    setMapRotationSettings,
    setRouteSettings,
    setHallDefinitions,
    setHallRouteSettings,
    setMapViewportSettings,
  });
  const commitEventUpdateState = useCallback(
    async (
      nextState: EventUpdateCommitState,
      assertCurrent: ApplicationSnapshotGuard,
      context: ApplicationSnapshotCommitContext,
    ): Promise<boolean> => {
      await commitApplicationSnapshotPatch(
        {
          eventLists: nextState.eventLists,
          eventMetadata: nextState.eventMetadata,
          executeModeItems: nextState.executeModeItems,
        },
        undefined,
        context,
        assertCurrent,
      );

      return true;
    },
    [commitApplicationSnapshotPatch],
  );
  const {
    handleUpdateEvent: updateEvent,
    handleDuplicateEventResolution,
    handleDuplicateEventCancel,
    handleCancelUpdate,
    handleConfirmUpdate,
    handleUrlUpdate,
    handleUrlUpdateCancel,
    invalidateEventUpdateForEvent,
    isEventUpdateSaving,
    currentUpdateOperationId,
    currentUpdateUrlDraft,
  } = useEventUpdateCommands({
    state: {
      eventLists,
      getEventGeneration: application.coordinator.generation,
      eventMetadata,
      pendingDuplicateEvent,
      pendingEventUpdate,
      pendingUpdateEventName,
      eventListsRef,
      eventMetadataRef,
      executeModeItemsRef,
      pendingEventUpdateBaseItemsRef,
      eventUpdatePreviewEpochRef,
      eventUpdateOperationsRef,
    },
    actions: {
      applyBulkAdd,
      commitEventUpdateState,
      openEventUpdate: overlayCommands.event.openUpdate,
      openUrlUpdate: overlayCommands.event.openUrlUpdate,
      closeEventOverlay: overlayCommands.event.close,
      confirmEventOverlay: overlayCommands.event.confirm,
    },
    effects: {
      notify: (message) => alert(message),
      reportError: (message) => console.error(message),
    },
  });
  // 共有中のイベントを表から更新すると品目の内容が変わるので、内容を変えられない
  // 端末では、取込みを始める前に理由を出して止める。
  const handleUpdateEvent = useCallback<typeof updateEvent>(
    async (eventName) => {
      if (SHARING_UI_ENABLED) {
        const link =
          sharingRuntimeState?.database === "ready" &&
          sharingRuntimeState.lock.role === "owner"
            ? sharingRuntimeState.links.find(
                (candidate) =>
                  roomLinkLimitsEdits(candidate) &&
                  candidate.eventName === eventName,
              )
            : undefined;
        const reason = link
          ? sharedItemEntryRules(link.role).sheetUpdateBlockedReason
          : null;
        if (reason !== null) {
          // ほかの入口と同じ関数で出す（通知と、読み上げ用の領域）。
          refuseItemEntryRef.current(reason);
          return;
        }
      }
      await updateEvent(eventName);
    },
    [sharingRuntimeState, updateEvent],
  );
  invalidateEventUpdateForEventRef.current = invalidateEventUpdateForEvent;

  const {
    requestPending: mapImportRequestPending,
    canCancel: canCancelMapImport,
    requestFileSelection: requestMapFileSelection,
    selectCapturedFile: selectCapturedMapFile,
    prepareImport: handleMapImportConfirm,
    confirmReimport: handleMapReimportConfirm,
    cancelReimport: handleMapReimportCancel,
    closeImport: handleMapImportClose,
  } = useMapImportCommands({
    fileInput: mapFileInputRef,
    state: {
      eventLists,
      executeModeItems,
      mapData,
      mapRotationSettings,
      routeSettings,
      hallDefinitions,
      hallRouteSettings,
      mapViewportSettings,
      pendingEventName: mapImportPendingEventName,
      importSessionId:
        overlayController.state.mapImport.kind === "inactive"
          ? null
          : overlayController.state.mapImport.requestId,
      eventConsistency,
      pendingReimport: pendingMapReimport,
      mapViewActive,
    },
    actions: {
      setEventLists,
      setMapData,
      setMapRotationSettings,
      setRouteSettings,
      setHallDefinitions,
      setHallRouteSettings,
      setMapViewportSettings,
      openImport: overlayCommands.mapImport.open,
      requestReimport: overlayCommands.mapImport.requestReimport,
      closeImportDialog: overlayCommands.mapImport.closeDialog,
      cancelReimport: overlayCommands.mapImport.cancelReimport,
      confirmReimport: overlayCommands.mapImport.confirmReimport,
    },
    settings: {
      startImportMutation: (intent) => {
        const id = crypto.randomUUID();
        const result = application.request({ ...intent, id });
        return {
          result,
          cancel: () => application.cancelPendingMutation(id),
          getState: () => application.getPendingMutationState(id),
          subscribe: (listener) =>
            application.subscribePendingMutationState(id, listener),
        };
      },
      requestMutation: application.request,
      commitApplicationSnapshotPatch,
    },
    navigation: {
      openEvent: openEventFromCommand,
    },
    effects: {
      notify: (message) => alert(message),
      // 取り込み完了は操作を止めないアプリ内の通知で知らせる。エラーは従来どおり。
      notifySuccess: (message) => {
        overlayCommands.status.showSmartInsertToast(message, "success");
      },
      reportDiagnostic: (message) => console.error(message),
      onCommittedFailure: application.stopWrites,
    },
  });
  // 共有中のイベントの地図は、共有を作成した人の端末だけが取り込める。
  const handleImportMapData = useCallback<typeof requestMapFileSelection>(
    (eventName) => {
      if (refuseMapLayoutChange(eventName)) return;
      requestMapFileSelection(eventName);
    },
    [refuseMapLayoutChange, requestMapFileSelection],
  );

  const {
    isEditorWritePending,
    handleAddToExecuteListFromMap,
    handleAddToExecuteListFromMapAtPosition,
    handleRemoveFromExecuteListFromMap,
    handleBatchAddToExecuteListFromMap,
    handleBatchAddToExecuteListFromMapAtPosition,
    handleBatchRemoveFromExecuteListFromMap,
    handleAddNewItemFromMap: addNewItemFromMap,
    handleAddItemFromFocusMode,
    handleMoveToFirstFromMap,
    handleMoveToLastFromMap,
    handleUpdateItemPriority: updateItemPriority,
    handleUpdateItemPriorityFromEdit: updateItemPriorityFromEdit,
    handleUpdateHallOrderForPriorityChangeFromEdit,
    handleUpdateBlocks,
    handleUpdateHalls,
    handleUpdateMaplessHalls,
    handleSyncMaplessHallsToOtherDates,
    handleSyncPolygonHallsToOtherDates,
    handleStartVertexSelection,
    handleConfirmVertexSelection,
    handleCancelVertexSelection,
    handleUndoVertexSelection,
    handleStartCellSelection,
    handleConfirmCellSelection,
    handleCancelCellSelection,
  } = useMapEditorCommands({
    readCommittedSnapshot: () => application.rawRef.current,
    isEditorSessionCurrent: (session) =>
      activeMapEditorSessionRef.current?.sessionId === session.sessionId &&
      application.coordinator.generation(session.eventName) ===
        session.eventGeneration,
    state: {
      editorSession: overlayController.readModel.mapEditorSession,
      activeEventName,
      activeEventDate,
      isMapTab,
      currentMapTabName,
      currentMapData: currentMapData ?? undefined,
      eventLists,
      items,
      executeModeItemsRef,
      mapData,
      hallDefinitions,
      hallRouteSettings,
      visitListPanelMapTab,
      cellSelectionMode,
      vertexSelectionMode,
    },
    actions: {
      setHallDefinitions,
      setHallRouteSettings,
      setEventLists,
      updateExecuteModeItems,
      commitExecuteModeItemsForEvent,
      setNewItemDefaults,
      setItemToEdit,
      navigation: navigationCommands,
      startCellSelection: overlayCommands.mapEditor.startCellSelection,
      toggleCellSelection: overlayCommands.mapEditor.toggleCellSelection,
      finishCellSelection: (pending, expectedSelectionRequestKey) =>
        overlayCommands.mapEditor.finishCellSelection(
          pending ?? null,
          expectedSelectionRequestKey,
        ),
      startVertexSelection: overlayCommands.mapEditor.startVertexSelection,
      toggleVertexSelection: overlayCommands.mapEditor.toggleVertexSelection,
      finishVertexSelection: (pending) =>
        overlayCommands.mapEditor.finishVertexSelection(pending ?? null),
    },
    selectors: {
      getMapTabForDate,
      getItemHallId,
      areItemsInSameHallGroup,
      // 共有中のイベントでは、保存の前の検査が追加を断ることがある（上限、同期の状態）。
      // 断られた品目は、受け付け済みの一覧に入らないので、それで見分ける。
      // 共有していないイベントでは渡さない（動きを変えない）。
      isItemAddRefused: itemEntryScope ? isItemAddRefused : undefined,
    },
    effects: {
      selectionEventTarget: window,
      notify: alert,
      announce: announceNotice,
      onCommittedFailure: application.stopWrites,
    },
    persistence: { commitApplicationSnapshotPatch },
  });
  // 共有中のイベントで、内容を変えられない端末は、追加と優先度の変更を入口で止める。
  const handleAddNewItemFromMap = useCallback<typeof addNewItemFromMap>(
    (eventDate, block, number) => {
      if (refuseItemEntry("add")) return;
      addNewItemFromMap(eventDate, block, number);
    },
    [addNewItemFromMap, refuseItemEntry],
  );
  const handleUpdateItemPriority = useCallback<typeof updateItemPriority>(
    (itemId, priorityLevel) => {
      if (refuseItemEntry("content", itemId)) return;
      updateItemPriority(itemId, priorityLevel);
    },
    [refuseItemEntry, updateItemPriority],
  );
  const handleUpdateItemPriorityFromEdit = useCallback<
    typeof updateItemPriorityFromEdit
  >(
    (itemId, priorityLevel) => {
      if (refuseItemEntry("content", itemId)) return;
      updateItemPriorityFromEdit(itemId, priorityLevel);
    },
    [refuseItemEntry, updateItemPriorityFromEdit],
  );
  const endMapEditorSession = useCallback(() => {
    activeMapEditorSessionRef.current = null;
    overlayCommands.mapEditor.close();
  }, [overlayCommands.mapEditor]);
  finishMapEditorTransitionRef.current = endMapEditorSession;
  const approveMapEditorDiscard = useCallback(() => {
    if (!activeMapEditorSessionRef.current) return true;
    if (isEditorWritePending() || application.getWriteStopReason())
      return false;
    return window.confirm("地図の編集中の内容を破棄して移動しますか？");
  }, [application, isEditorWritePending]);
  const openMapEditor = useCallback(
    (editorKind: MapEditorSession["editorKind"]) => {
      if (
        !activeEventName ||
        !activeEventDate ||
        (editorKind !== "simple-hall-definition" && !currentMapTabName)
      )
        return;
      // 共有中のイベントのブロックとホールは、共有を作成した人の端末だけが編集できる。
      if (refuseMapLayoutChange()) return;
      const session: MapEditorSession = Object.freeze({
        sessionId: crypto.randomUUID(),
        eventName: activeEventName,
        eventGeneration: application.coordinator.generation(activeEventName),
        day: activeEventDate,
        mapKey:
          editorKind === "simple-hall-definition"
            ? getMaplessKey(activeEventDate)
            : currentMapTabName!,
        editorKind,
      });
      activeMapEditorSessionRef.current = session;
      if (editorKind === "block-definition")
        overlayCommands.mapEditor.openBlockDefinition(null, session);
      else if (editorKind === "hall-definition")
        overlayCommands.mapEditor.openHallDefinition(null, session);
      else overlayCommands.mapEditor.openSimpleHallDefinition(session);
    },
    [
      activeEventName,
      activeEventDate,
      currentMapTabName,
      application,
      overlayCommands.mapEditor,
      refuseMapLayoutChange,
    ],
  );
  const currentMapExecuteItemIds = useMemo(() => {
    if (!activeEventName || !isMapTab || !activeEventDate) return [];

    const dayName = activeEventDate;

    return recordEntry(executeModeItems, activeEventName)?.[dayName] || [];
  }, [activeEventName, activeEventDate, isMapTab, executeModeItems]);

  const currentTabItems = useMemo(() => {
    if (!activeEventName || !eventDates.includes(activeTab)) return [];
    return listProjectors.day(items, activeTab, true);
  }, [items, activeTab, activeEventName, eventDates, listProjectors]);

  const smartInsertLongPressRef = React.useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const smartInsertLongPressTriggeredRef = React.useRef(false);

  const {
    historyVersion: visitListHistoryVersion,
    openPanel: openVisitListPanel,
    updateOrder: handleVisitListOrderUpdate,
    saveChanges: handleVisitListConfirm,
    discardChanges: handleVisitListCancel,
    requestClose: handleVisitListClose,
    requestTabChange: requestVisitListTabChangeRaw,
    requestDayModeChange: requestVisitListDayModeChangeRaw,
    confirmPendingTransition: handleVisitListDialogConfirm,
    discardPendingTransition: handleVisitListDialogCancel,
  } = useMapVisitListCommands({
    readCurrentSnapshot: () => application.rawRef.current,
    requestMutation: application.request,
    state: {
      generation: activeEventName
        ? application.coordinator.generation(activeEventName)
        : 0,
      activeEventName,
      activeEventDate,
      isMapTab,
      currentMapTabName,
      executeModeItems: application.raw.executeModeItems,
      panelOpen: visitListPanelOpen,
      panelMapTab: visitListPanelMapTab,
      hasUnsavedChanges: visitListHasUnsavedChanges,
      originalOrder: visitListOriginalOrder,
      confirmDialogOpen: showVisitListConfirmDialog,
      pendingTabChange,
    },
    actions: {
      updateExecuteModeItems,
      openPanel: overlayCommands.visitList.open,
      setUnsaved: overlayCommands.visitList.setUnsaved,
      requestConfirmClose: overlayCommands.visitList.requestConfirmClose,
      closePanel: overlayCommands.visitList.endSession,
      confirmClose: overlayCommands.visitList.confirmClose,
      discardClose: overlayCommands.visitList.discardClose,
    },
    navigation: {
      navigateToTab,
      // 長押しで別の日へ移ったときは、タブを押したときと同じく解除する。
      // 同じ日のモードだけを変えたときは、ヘッダーのモードボタンと同じ解除にする。
      afterDayModeChange: ({ day, previousDay, mode }) => {
        if (day !== previousDay) resetDayViewState();
        else resetForModeChange(mode ?? "edit");
      },
    },
  });
  // 他の参加者の回る順番へ切り替えたときに、自分の訪問先リストが開いていれば閉じる
  // （保存していない並べ替えがあれば、閉じる前の確認が出る）。地図の線と一覧が、
  // 別の人のものにならないようにするためである。
  const closeOwnVisitListRef = useRef(handleVisitListClose);
  closeOwnVisitListRef.current = handleVisitListClose;
  const showsExternalRoute = externalRouteView !== null;
  useEffect(() => {
    if (showsExternalRoute) closeOwnVisitListRef.current();
  }, [showsExternalRoute]);

  const requestVisitListTabChange = useCallback(
    (tab: ActiveTab, after?: () => void) => {
      if (showVisitListConfirmDialog || !approveMapEditorDiscard())
        return "ignored" as const;
      return requestVisitListTabChangeRaw(tab, after);
    },
    [
      showVisitListConfirmDialog,
      approveMapEditorDiscard,
      requestVisitListTabChangeRaw,
    ],
  );
  const requestVisitListDayModeChange = useCallback(
    (tab: ActiveTab) => {
      if (showVisitListConfirmDialog || !approveMapEditorDiscard())
        return "ignored" as const;
      return requestVisitListDayModeChangeRaw(tab);
    },
    [
      showVisitListConfirmDialog,
      approveMapEditorDiscard,
      requestVisitListDayModeChangeRaw,
    ],
  );
  const handleMapFileChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const input = event.target;
      const file = input.files?.[0];
      const eventName = input.dataset.eventName;
      input.value = "";
      if (!file || showVisitListConfirmDialog || !approveMapEditorDiscard())
        return;
      requestVisitListTabChangeRaw(activeTab, () =>
        selectCapturedMapFile(file, eventName),
      );
    },
    [
      showVisitListConfirmDialog,
      approveMapEditorDiscard,
      requestVisitListTabChangeRaw,
      activeTab,
      selectCapturedMapFile,
    ],
  );
  const handleBackupRestore = useCallback(
    async (sourceEventName: string, targetEventName: string) => {
      if (
        restoreTransitionPendingRef.current ||
        showVisitListConfirmDialog ||
        !approveMapEditorDiscard()
      )
        throw new MutationCancelledError();
      restoreTransitionPendingRef.current = true;
      try {
        await new Promise<void>((resolve, reject) => {
          preserveMapEditorAtTabRef.current = activeTab;
          const result = requestVisitListTabChangeRaw(activeTab, () => {
            void restoreBackup(sourceEventName, targetEventName).then(
              resolve,
              reject,
            );
          });
          if (result === "ignored") {
            preserveMapEditorAtTabRef.current = null;
            reject(new MutationCancelledError());
          }
        });
      } finally {
        restoreTransitionPendingRef.current = false;
      }
    },
    [
      showVisitListConfirmDialog,
      approveMapEditorDiscard,
      activeTab,
      requestVisitListTabChangeRaw,
      restoreBackup,
    ],
  );
  const handleSelectEvent = useCallback(
    (eventName: string) => {
      requestVisitListTabChange(activeTab, () => selectEvent(eventName));
    },
    [requestVisitListTabChange, activeTab, selectEvent],
  );
  const handleShowEventList = useCallback(() => {
    requestVisitListTabChange("eventList");
  }, [requestVisitListTabChange]);
  const eventSummaries = useMemo(
    () =>
      Object.keys(eventLists)
        .sort()
        .map((name) => {
          const eventItems = recordEntry(eventLists, name) ?? [];
          return {
            name,
            itemCount: eventItems.length,
            dayCount: new Set(
              eventItems.map((item) =>
                normalizeExecutionVisitDay(item.eventDate),
              ),
            ).size,
          };
        }),
    [eventLists],
  );

  const handleHighlightMapCell = useCallback(
    (row: number, col: number) => {
      setHighlightedMapCell({ row, col });
    },
    [setHighlightedMapCell],
  );

  const handleClearMapCellHighlight = useCallback(() => {
    setHighlightedMapCell(null);
  }, [setHighlightedMapCell]);

  const visitListItems = useMemo(() => {
    if (!visitListPanelMapTab || !activeEventName) return [];

    return selectMapVisitListItems({
      activeEventName,
      mapTabName: visitListPanelMapTab,
      dayName: activeEventDate,
      executeModeItems,
      items,
    });
  }, [
    visitListPanelMapTab,
    activeEventName,
    activeEventDate,
    items,
    executeModeItems,
  ]);

  const visitListHallOrder = useMemo(() => {
    if (!visitListPanelMapTab || !activeEventName) return [];

    const halls =
      recordEntry(hallDefinitions, activeEventName)?.[visitListPanelMapTab] ||
      [];
    const routeSettings = recordEntry(hallRouteSettings, activeEventName)?.[
      visitListPanelMapTab
    ];

    if (routeSettings?.hallOrder && routeSettings.hallOrder.length > 0) {
      return routeSettings.hallOrder;
    }

    return halls.map((h) => h.id);
  }, [
    visitListPanelMapTab,
    activeEventName,
    hallDefinitions,
    hallRouteSettings,
  ]);

  const mapTabDates = useMemo(
    () => eventDates.filter((date) => !!getMapTabForDate(date)),
    [eventDates, getMapTabForDate],
  );

  const hasUndefinedPriorityItems = useMemo((): boolean => {
    if (!activeEventName || !activeEventDate) return false;
    const ids =
      recordEntry(executeModeItems, activeEventName)?.[activeEventDate] || [];
    return ids.some((id) => {
      const it = firstItemById.get(id);
      if (!it) return false;
      const p = it.priorityLevel || "none";
      return p === "priority" || p === "highest";
    });
  }, [activeEventName, activeEventDate, executeModeItems, firstItemById]);

  const globalHallOrderHalls = useMemo((): HallDefinition[] => {
    if (!activeEventName) return [];
    const hasMap = !!globalHallOrderMapTabName;
    const mapHalls = hasMap
      ? recordEntry(hallDefinitions, activeEventName)?.[
          globalHallOrderMapTabName
        ] || []
      : [];
    const maplessKey = activeEventDate ? getMaplessKey(activeEventDate) : null;
    const maplessHalls = maplessKey
      ? recordEntry(hallDefinitions, activeEventName)?.[maplessKey] || []
      : [];
    return [...mapHalls, ...maplessHalls];
  }, [
    activeEventName,
    activeEventDate,
    globalHallOrderMapTabName,
    hallDefinitions,
  ]);

  const getGlobalHallItemCount = useCallback(
    (groupId: string): number => {
      if (!activeEventName || !activeEventDate) return 0;
      const executeIds =
        recordEntry(executeModeItems, activeEventName)?.[activeEventDate] || [];
      return computeGlobalHallItemCount({
        groupId,
        executeIds,
        items,
        getItemHallId,
      });
    },
    [activeEventName, activeEventDate, executeModeItems, items, getItemHallId],
  );

  // 日付タブから「アイテム追加」を開いたときに表示していた日。参加日の初期値にする。
  const [importSourceDay, setImportSourceDay] = useState<{
    eventName: string;
    day: string;
  } | null>(null);
  const importDefaultEventDate =
    importSourceDay &&
    importSourceDay.eventName === activeEventName &&
    eventDates.includes(importSourceDay.day)
      ? importSourceDay.day
      : null;
  const tabActionsRef = useRef({
    activeTab,
    activeEventName,
    eventDates,
    select: (_tab: ActiveTab, _callback?: () => void) => {},
    longPress: (_tab: ActiveTab) => {},
  });
  tabActionsRef.current = {
    activeTab,
    activeEventName,
    eventDates,
    select: (tab, callback) => {
      setMapTabMenuOpen(null);
      const sourceDay =
        tab === "import" && activeEventName && eventDates.includes(activeTab)
          ? { eventName: activeEventName, day: activeTab }
          : null;
      requestVisitListTabChange(tab, () => {
        setItemToEdit(null);
        resetDayViewState();
        // 追加画面でもう一度押した場合は、記録した日をそのまま使う。
        if (tab === "import" && activeTab !== "import")
          setImportSourceDay(sourceDay);
        callback?.();
      });
    },
    longPress: (tab) => {
      requestVisitListDayModeChange(tab);
    },
  };
  // 表示中の日の品目が無くなったら、日付タブを押したときと同じ処理で、
  // その日の品目が移った日、残っている日の先頭、または追加画面へ移る。
  // 保存データの読み込み後、イベントがデータにある間だけ働く（改名・削除の途中を除く）。
  const lastShownDayItemsRef = useRef<{
    eventName: string;
    day: string;
    items: ShoppingItem[];
  } | null>(null);
  const activeEventInData =
    !!activeEventName && recordEntry(eventLists, activeEventName) !== undefined;
  useEffect(() => {
    if (!isInitialized || navigation.state.kind !== "event" || !activeEventName)
      return;
    if (eventDates.includes(activeTab)) {
      lastShownDayItemsRef.current = {
        eventName: activeEventName,
        day: activeTab,
        items,
      };
      return;
    }
    if (!activeEventInData) return;
    const previous = lastShownDayItemsRef.current;
    const target = resolveVanishedDayTab(
      eventDates,
      activeTab,
      previous?.eventName === activeEventName && previous.day === activeTab
        ? previous.items
        : [],
      items,
    );
    tabActionsRef.current.select(target ?? "import");
  }, [
    isInitialized,
    navigation.state.kind,
    activeEventName,
    activeEventInData,
    activeTab,
    eventDates,
    items,
  ]);
  const TabButton = useMemo<
    React.FC<{
      tab: ActiveTab;
      label: string;
      count?: number;
      compact?: boolean;
      icon?: React.ReactNode;
      onClick?: () => void;
    }>
  >(
    () =>
      function Tab({ tab, label, count, compact, icon, onClick }) {
        const current = tabActionsRef.current;
        return (
          <DayTabButton
            tab={tab}
            label={label}
            count={count}
            compact={compact}
            icon={icon}
            active={current.activeTab === tab}
            onSelect={() => tabActionsRef.current.select(tab, onClick)}
            onLongPress={
              current.activeEventName && current.eventDates.includes(tab)
                ? () => tabActionsRef.current.longPress(tab)
                : undefined
            }
          />
        );
      },
    [],
  );
  const baseFilteredItems = useMemo(
    () =>
      listProjectors.base({
        activeEventName,
        activeEventDate,
        currentTabItems,
        dayModes,
        executeColumnItems,
        sortState,
      }),
    [
      activeEventDate,
      activeEventName,
      currentTabItems,
      dayModes,
      executeColumnItems,
      sortState,
      listProjectors,
    ],
  );

  const temporaryVisibleItems = useMemo(
    () =>
      listProjectors.temporary({
        activeEventName,
        activeEventDate,
        dayModes,
        executeColumnItems,
        baseFilteredItems,
        recentlyChangedItemIds,
        sortState,
      }),
    [
      activeEventDate,
      activeEventName,
      baseFilteredItems,
      dayModes,
      executeColumnItems,
      recentlyChangedItemIds,
      sortState,
      listProjectors,
    ],
  );
  const temporaryVisibleCount = temporaryVisibleItems.length;

  const sortDisplayLabel = useMemo(
    () =>
      selectSortDisplayLabel({
        sortState,
        sortLabels,
        baseFilteredItems,
        temporaryVisibleCount,
      }),
    [baseFilteredItems, sortState, temporaryVisibleCount],
  );

  const { visibleItems } = useMemo(
    () =>
      listProjectors.visible({
        activeEventName,
        activeEventDate,
        currentTabItems,
        dayModes,
        executeColumnItems,
        baseFilteredItems,
        temporaryVisibleItems,
        sortState,
      }),
    [
      activeEventDate,
      activeEventName,
      baseFilteredItems,
      currentTabItems,
      dayModes,
      executeColumnItems,
      sortState,
      temporaryVisibleItems,
      listProjectors,
    ],
  );

  // 実行モードの「後回し」「遅参」の表示：入った時点で、訪問先を、最後に購入状態を
  // 変えた場所から歩く距離が短くなる順に並べる（設定が ON のとき。ホールと優先度を
  // またぐ）。「巡回順」などの表示では、何も計算しない。
  const executeWalkVisitOrder = useExecuteDeferredWalkOrder({
    enabled:
      deferredPhaseWalkOrder &&
      activeEventName !== null &&
      currentMode === "execute",
    sortState,
    scopeKey: JSON.stringify([activeEventName, activeEventDate]),
    plan: (status) => {
      const dayMapData = getMapDataForDate(activeEventDate);
      if (!dayMapData) return null;
      return planExecuteDeferredWalkOrder({
        // 実行列の表示（ShoppingList）と同じ並べ方をした、今の順。
        items: flattenExecutionPlacementItems(
          executeColumnItems,
          {
            mapData: dayMapData,
            hallDefinitions: getHallsForDate(activeEventDate),
          },
          getHallOrderForDate(activeEventDate),
        ),
        status,
        mapData: dayMapData,
        lastChangedItemId: lastExecutePurchaseChangedItemIdRef.current,
      });
    },
  });

  const deferredSearchKeyword = useDeferredValue(searchKeyword);
  const [pendingSearchNext, setPendingSearchNext] = useState<{
    keyword: string;
    id: number;
  } | null>(null);
  const searchNextSequence = useRef(0);
  const consumedSearchNext = useRef(0);
  const searchMatches = useMemo(
    () =>
      listProjectors.search({
        searchKeyword: deferredSearchKeyword,
        activeEventName,
        activeTab,
        eventDates,
        currentTabItems,
      }),
    [
      activeEventName,
      activeTab,
      currentTabItems,
      eventDates,
      deferredSearchKeyword,
      listProjectors,
    ],
  );

  const duplicateCircleItemIds = useMemo(
    () =>
      listProjectors.duplicates({
        activeEventName,
        activeTab,
        eventDates,
        currentTabItems,
      }),
    [activeEventName, activeTab, currentTabItems, eventDates, listProjectors],
  );

  const {
    availableBlocks,
    allBlocksForHallDefinition,
    blocksWithPriorityRemarks,
  } = useMemo(
    () =>
      listProjectors.blocks({
        activeEventName,
        activeEventDate,
        executeModeItems,
        currentTabItems,
        hiddenItemIds: hiddenCandidateItemIds,
      }),
    [
      activeEventDate,
      activeEventName,
      currentTabItems,
      executeModeItems,
      hiddenCandidateItemIds,
      listProjectors,
    ],
  );

  // 絞り込んだブロックの候補が無くなったら（全部を実行列へ移した、など）、そのブロックを
  // 絞り込みから外す。ボタンは今の候補から作るので、残すと、解除するまで候補列が空に見える。
  // 外れたときは、手で絞り込みを変えたときと同じく、「番号で並べ替え」も解除する
  // （並べ替えのボタンは、絞り込みがあるときだけ出るので、残すと、既定の順へ戻せない）。
  useEffect(() => {
    const kept = pruneSelectedBlockFilters(
      selectedBlockFilters,
      availableBlocks,
    );
    if (kept === selectedBlockFilters) return;
    setSelectedBlockFilters(kept);
    setCandidateNumberSortDirection(null);
  }, [
    availableBlocks,
    selectedBlockFilters,
    setCandidateNumberSortDirection,
    setSelectedBlockFilters,
  ]);

  const currentMaplessHalls = useMemo(
    () =>
      selectCurrentMaplessHalls({
        activeEventName,
        activeEventDate,
        hallDefinitions,
      }),
    [activeEventDate, activeEventName, hallDefinitions],
  );

  const candidateColumnItems = useMemo(
    () =>
      listProjectors.candidate({
        activeEventName,
        activeEventDate,
        executeModeItems,
        currentTabItems,
        selectedBlockFilters,
        candidateNumberSortDirection,
        hiddenItemIds: hiddenCandidateItemIds,
      }),
    [
      activeEventDate,
      activeEventName,
      candidateNumberSortDirection,
      currentTabItems,
      executeModeItems,
      hiddenCandidateItemIds,
      selectedBlockFilters,
      listProjectors,
    ],
  );

  // 「他の人の分を隠す」が、表示している日の候補から隠している件数。切っている間は、
  // 押すと隠れる件数（ボタンに併記する）。
  const hiddenCandidateCount = useMemo(() => {
    const ids = placementFilterState.chosen
      ? hiddenCandidateItemIds
      : placementFilterState.hideableItemIds;
    if (!ids.size || !activeEventName) return 0;
    const execute = new Set(
      recordEntry(executeModeItems, activeEventName)?.[activeEventDate] ?? [],
    );
    let count = 0;
    for (const item of currentTabItems)
      if (ids.has(item.id) && !execute.has(item.id)) count++;
    return count;
  }, [
    activeEventDate,
    activeEventName,
    currentTabItems,
    executeModeItems,
    hiddenCandidateItemIds,
    placementFilterState.chosen,
    placementFilterState.hideableItemIds,
  ]);

  // 選んでいた候補が隠れたら、選択から外す（見えない行を、移動などの対象に残さない）。
  useEffect(() => {
    if (
      !hiddenCandidateItemIds.size ||
      !selectedItemIds.size ||
      !activeEventName
    )
      return;
    const execute = new Set(
      recordEntry(executeModeItems, activeEventName)?.[activeEventDate] ?? [],
    );
    const hiddenSelected = [...selectedItemIds].filter(
      (id) => hiddenCandidateItemIds.has(id) && !execute.has(id),
    );
    if (!hiddenSelected.length) return;
    removeSelectedItemIds(hiddenSelected);
    clearRangeSelection();
  }, [
    activeEventDate,
    activeEventName,
    clearRangeSelection,
    executeModeItems,
    hiddenCandidateItemIds,
    removeSelectedItemIds,
    selectedItemIds,
  ]);

  // 「全て折りたたむ」は、一覧に表示している見出しのキーで畳む（キーの作り方は一覧と共通）。
  // 今の作り方（その日の品目の「ブロック-番号［:優先度］」）のキーも合わせて入れる。
  // ブロックの絞り込みなどで今は見えていないスペースを、見えるようになったときに畳まれた状態で出すため。
  const handleToggleAllSpaceCollapse = useCallback(
    (collapse: boolean) => {
      clearRangeSelection();
      if (!collapse) {
        setCollapsedSpaces(new Set());
      } else {
        const allGroupKeys = new Set<string>([
          ...collectSpaceGroupKeys(executeColumnItems, "execute", {
            mapData: getMapDataForDate(activeEventDate),
            hallDefinitions: getHallsForDate(activeEventDate),
          }),
          ...collectSpaceGroupKeys(
            candidateColumnItems,
            "candidate",
            CANDIDATE_COLUMN_PLACEMENT_CONTEXT,
          ),
        ]);
        items
          .filter(
            (item) =>
              normalizeExecutionVisitDay(item.eventDate) ===
              normalizeExecutionVisitDay(activeEventDate),
          )
          .forEach((item) => {
            allGroupKeys.add(getLegacySpaceGroupKeyForItem(item, "execute"));
          });
        setCollapsedSpaces(allGroupKeys);
      }
    },
    [
      activeEventDate,
      candidateColumnItems,
      clearRangeSelection,
      executeColumnItems,
      getHallsForDate,
      getMapDataForDate,
      items,
      setCollapsedSpaces,
    ],
  );

  const handleExecuteToggleAllSpaceCollapse = useCallback(
    (collapse: boolean) => {
      clearRangeSelection();
      if (!collapse) {
        setExecuteCollapsedSpaces(new Set());
      } else {
        if (!activeEventName) return;
        const currentEventDate = activeEventDate;
        const executeIds =
          recordEntry(executeModeItems, activeEventName)?.[currentEventDate] ||
          [];
        const itemsMap = new Map(items.map((item) => [item.id, item]));
        const allGroupKeys = new Set<string>(
          collectSpaceGroupKeys(visibleItems, "execute", {
            mapData: getMapDataForDate(activeEventDate),
            hallDefinitions: getHallsForDate(activeEventDate),
          }),
        );
        executeIds.forEach((id) => {
          const item = itemsMap.get(id);
          if (!item) return;
          allGroupKeys.add(getLegacySpaceGroupKeyForItem(item, "execute"));
        });
        setExecuteCollapsedSpaces(allGroupKeys);
      }
    },
    [
      activeEventDate,
      activeEventName,
      clearRangeSelection,
      executeModeItems,
      getHallsForDate,
      getMapDataForDate,
      items,
      setExecuteCollapsedSpaces,
      visibleItems,
    ],
  );

  const visibleSearchMatches = useMemo(
    () =>
      selectVisibleSearchMatches({
        searchMatches,
        activeEventName,
        activeEventDate,
        dayModes,
        visibleItems,
        executeColumnItems,
        candidateColumnItems,
        // 実行列の表示（AppMainContent の ShoppingList）へ渡しているものと同じ値
        placementContext: {
          mapData: getMapDataForDate(activeEventDate),
          hallDefinitions: getHallsForDate(activeEventDate),
        },
        hallOrder: getHallOrderForDate(activeEventDate),
        spaceGroupingEnabled,
        executeSpaceGroupingEnabled,
        executeWalkVisitOrder,
      }),
    [
      activeEventDate,
      activeEventName,
      candidateColumnItems,
      dayModes,
      executeColumnItems,
      executeSpaceGroupingEnabled,
      executeWalkVisitOrder,
      getHallOrderForDate,
      getHallsForDate,
      getMapDataForDate,
      searchMatches,
      spaceGroupingEnabled,
      visibleItems,
    ],
  );

  const searchContextKey = JSON.stringify([
    activeEventName,
    activeTab,
    activeEventDate,
    deferredSearchKeyword,
    currentMode,
    sortState,
    candidateNumberSortDirection,
    [...selectedBlockFilters].sort(),
    visibleSearchMatches,
  ]);
  const {
    searchScrollRequest,
    request: requestSearchScroll,
    consume: consumeSearchScrollRequest,
    clear: clearSearchScrollRequest,
  } = useSearchScrollRequest(searchContextKey);
  useEffect(() => {
    requestListItemScrollRef.current = requestSearchScroll;
  }, [requestSearchScroll]);
  useEffect(() => {
    setCurrentSearchIndex(-1);
    setHighlightedItemId(null);
  }, [searchContextKey, setCurrentSearchIndex, setHighlightedItemId]);
  const searchAfterShowingHidden = useRef<string | null>(null);
  useEffect(() => {
    const keyword = searchAfterShowingHidden.current;
    if (keyword === null || hiddenCandidateItemIds.size) return;
    searchAfterShowingHidden.current = null;
    setPendingSearchNext({ keyword, id: ++searchNextSequence.current });
  }, [hiddenCandidateItemIds]);
  const handleSearchNext = useCallback(
    (keyword = searchKeyword) => {
      searchAfterShowingHidden.current = null;
      setSearchKeyword(keyword);
      setPendingSearchNext({ keyword, id: ++searchNextSequence.current });
    },
    [searchKeyword, setSearchKeyword],
  );
  useEffect(() => {
    if (
      !pendingSearchNext ||
      consumedSearchNext.current === pendingSearchNext.id ||
      deferredSearchKeyword !== pendingSearchNext.keyword
    )
      return;
    consumedSearchNext.current = pendingSearchNext.id;
    if (!deferredSearchKeyword.trim() || visibleSearchMatches.length === 0) {
      if (searchMatches.length && !visibleSearchMatches.length) {
        // 行き先が「他の人の分を隠す」で隠れている場合は、理由を示し、切るかを選べるようにする。
        const execute = new Set(
          activeEventName
            ? (recordEntry(executeModeItems, activeEventName)?.[
                activeEventDate
              ] ?? [])
            : [],
        );
        const hiddenMatches =
          currentMode === "edit" && hiddenCandidateItemIds.size
            ? searchMatches.filter(
                (id) => hiddenCandidateItemIds.has(id) && !execute.has(id),
              ).length
            : 0;
        if (hiddenMatches === 0)
          alert("現在の絞り込み条件では一致する項目がありません。");
        else if (
          window.confirm(
            `一致する項目の${hiddenMatches}件は、他の人の実行リストにあるため隠しています。表示しますか？`,
          )
        ) {
          // 切った結果が一覧へ反映されてから、同じ検索をもう一度進める（下の effect）。
          searchAfterShowingHidden.current = pendingSearchNext.keyword;
          setHiddenByOthers(false);
        }
      }
      return;
    }
    const nextIndex =
      ((currentSearchIndex < 0 ? -1 : currentSearchIndex) + 1) %
      visibleSearchMatches.length;
    setCurrentSearchIndex(nextIndex);
    setHighlightedItemId(visibleSearchMatches[nextIndex]);
    requestSearchScroll(visibleSearchMatches[nextIndex]);
  }, [
    pendingSearchNext,
    deferredSearchKeyword,
    visibleSearchMatches,
    searchMatches,
    activeEventDate,
    activeEventName,
    currentMode,
    executeModeItems,
    hiddenCandidateItemIds,
    setHiddenByOthers,
    currentSearchIndex,
    requestSearchScroll,
    setCurrentSearchIndex,
    setHighlightedItemId,
  ]);

  const {
    candidateMovePlan,
    executeMovePlan,
    hasCandidateSelection,
    hasExecuteSelection,
    showMoveButtons,
  } = useMemo(
    () =>
      listProjectors.movePlan({
        activeEventName,
        activeEventDate,
        currentMode,
        executeModeItems,
        items,
        selectedItemIds,
        selectedBlockFilters,
        hiddenItemIds: hiddenCandidateItemIds,
      }),
    [
      activeEventDate,
      activeEventName,
      currentMode,
      executeModeItems,
      hiddenCandidateItemIds,
      items,
      selectedItemIds,
      selectedBlockFilters,
      listProjectors,
    ],
  );

  if (!isInitialized) {
    if (startupState.status === "recovery-required") {
      return (
        <PersistenceRecoveryScreen
          message={startupState.message}
          details={startupState.details}
          canExport={(startupState.recoveryBundle?.candidates.length ?? 0) > 0}
          isRetrying={startupState.isRetrying}
          candidates={startupState.recoveryBundle?.candidates ?? []}
          isAdopting={isAdoptingRecoveryCandidate}
          adoptionError={recoveryAdoptionError}
          onRetry={retryInitialization}
          onExport={handlePersistenceRecoveryExport}
          onAdopt={adoptRecoveryCandidate}
        />
      );
    }

    return (
      <main
        className="flex min-h-screen items-center justify-center bg-slate-50 px-6 text-slate-800 dark:bg-slate-900 dark:text-slate-100"
        aria-live="polite"
      >
        <p className="text-sm font-medium">保存データを確認しています…</p>
      </main>
    );
  }

  const mainContentVisible = eventDates.includes(activeTab);
  const duplicateDays = activeEventName
    ? duplicateEventDays(application.raw, activeEventName)
    : [];
  const selectedMap =
    activeEventName && activeEventDate
      ? resolveDayMap(
          recordEntry(mapData, activeEventName),
          activeEventDate,
          getDayConsistency(
            recordEntry(eventConsistency, activeEventName),
            activeEventDate,
          )?.selectedMapKey,
        )
      : null;

  const handleZoomChange = (newZoom: number) => {
    setZoomLevel(Math.max(15, Math.min(150, newZoom)));
  };

  const screen = (
    <div className="min-h-screen bg-slate-50 text-slate-800 dark:bg-slate-900 dark:text-slate-200 font-sans">
      {/* 共有の画面は、保存の確認より先に置く。共有の取り込みはイベントを保存するので、
          その確認は共有の画面の上に出る必要がある（後に置いたものが上になる）。 */}
      {sharingPanelOpen && SharingPanel && (
        <Suspense fallback={null}>
          <SharingPanel
            eventLists={eventLists}
            intent={sharingIntent}
            onCreateLocalEvent={handleCreateEventFromSharing}
            readEventMaps={readSharingEventMaps}
            shownDay={sharingShownDay}
            onClose={() => setSharingPanelOpen(false)}
          />
        </Suspense>
      )}
      <MutationConfirmationDialog application={application} />
      {placementRejection && (
        <div
          role="alert"
          data-shopping-placement-rejection
          className="fixed left-4 right-4 top-20 z-[100] rounded bg-red-700 p-3 text-white shadow-lg"
        >
          {placementRejection}
          <button
            type="button"
            className="ml-4 underline"
            onClick={() => setPlacementRejection(null)}
          >
            閉じる
          </button>
        </div>
      )}
      {migrationNotices.length > 0 && (
        <section role="status" className="bg-amber-50 text-amber-950 p-3">
          <h2 className="font-bold">保存データの移行内容</h2>
          <ul>
            {migrationNotices.map((notice, index) => (
              <li key={index}>{notice}</li>
            ))}
          </ul>
          <button onClick={dismissMigrationNotices}>確認しました</button>
        </section>
      )}
      {application.retryableFailures.length > 0 && (
        <div
          role="alert"
          className="fixed bottom-4 left-4 right-4 z-[22000] bg-amber-100 text-amber-950 p-3 rounded shadow-lg"
        >
          保存に失敗しました。{application.retryableFailures.length}
          件の操作を未保存のまま保留しています。
          <button
            ref={conflictRetryButtonRef}
            onClick={application.retryPending}
            className="ml-4 underline"
          >
            保留中の保存を再試行
          </button>
          <button onClick={handleBackupExport} className="ml-4 underline">
            JSONバックアップを保存
          </button>
          <button
            onClick={application.discardPending}
            className="ml-4 underline"
          >
            保留中の操作を取り消す
          </button>
        </div>
      )}
      {application.failure && (
        <div role="alert" className="bg-red-100 text-red-900 p-3">
          {application.failure}
          {application.requiresReload ? (
            <button onClick={() => window.location.reload()} className="ml-4">
              再読み込み
            </button>
          ) : (
            <button onClick={application.clearFailure} className="ml-4">
              閉じる
            </button>
          )}
        </div>
      )}
      {activeEventName && (
        <LegacyConsistencyReview
          snapshot={application.raw}
          eventName={activeEventName}
          resolve={(identity, choice) =>
            application.request({
              events: [activeEventName],
              plan: (snapshot) =>
                planLegacyResolution(
                  snapshot,
                  activeEventName,
                  identity,
                  choice,
                ),
            })
          }
        />
      )}
      {activeEventName &&
        duplicateDays.map((day) => (
          <div key={day} className="bg-amber-100 text-amber-950 p-3">
            {day} に複数の保存先があります。
            <button
              className="underline ml-3"
              onClick={() => {
                void application
                  .request({
                    events: [activeEventName],
                    plan: (snapshot, choices) =>
                      planDayMerge(
                        snapshot,
                        activeEventName,
                        day,
                        undefined,
                        choices,
                      ),
                  })
                  .catch(() => {});
              }}
            >
              統合内容を確認
            </button>
          </div>
        ))}
      {activeEventName &&
        selectedMap &&
        (selectedMap.status === "selection-required" ||
          selectedMap.candidates.length > 1) && (
          <label className="block p-3 bg-amber-50 dark:bg-slate-800">
            利用するマップ
            <select
              aria-label="利用するマップ"
              className="ml-3 border rounded p-2 dark:bg-slate-700"
              value={selectedMap.status === "resolved" ? selectedMap.key : ""}
              onChange={(event) => {
                const key = event.target.value;
                if (!key) return;
                // 共有中のイベントで使う地図は、共有を作成した人の端末だけが選べる。
                if (refuseMapLayoutChange()) return;
                requestVisitListTabChange(activeTab, () => {
                  void application
                    .request({
                      events: [activeEventName],
                      plan: (snapshot) => {
                        const day = ensureDayConsistency(
                          recordEntry(
                            snapshot.eventConsistency,
                            activeEventName,
                          ),
                          activeEventDate,
                          [
                            recordEntry(
                              snapshot.executeModeItems,
                              activeEventName,
                            ),
                            recordEntry(snapshot.dayModes, activeEventName),
                          ],
                        );
                        const found = resolveDayMap(
                          recordEntry(
                            snapshot.mapData,
                            activeEventName,
                          ) as MapDataStore[string],
                          activeEventDate,
                          key,
                        );
                        if (found.status !== "resolved")
                          throw new Error("選択したマップが見つかりません。");
                        day.selectedMapKey = key;
                        return { snapshot };
                      },
                    })
                    .catch(() => {});
                });
              }}
            >
              <option value="">選択が必要です</option>
              {selectedMap.candidates.map((key) => (
                <option key={key} value={key}>
                  {key}
                </option>
              ))}
            </select>
            {selectedMap.status === "selection-required" &&
              selectedMap.invalidSelection && (
                <span className="ml-2">
                  保存済みの選択先が失効しています:{" "}
                  {selectedMap.invalidSelection}
                </span>
              )}
          </label>
        )}
      {/* 同期の状態のアイコン。ヘッダーかフッターの空きへ自分で入るので、ここでは場所を取らない。 */}
      {followedRoomLink !== null &&
        !sharedEventReadOnly &&
        SharingSyncIndicator && (
          <Suspense fallback={null}>
            <SharingSyncIndicator
              link={followedRoomLink}
              client={sharingClientState}
              mode={currentMode}
              dayKey={activeEventDate}
              onOpenSharing={() => openSharingPanel(followedRoomLink.eventName)}
              onStopped={(message) =>
                overlayCommands.status.showSmartInsertToast(message, "error")
              }
              // 受け渡しのお知らせは、成功（緑）・失敗（赤）と別の色で、長めに出す（SHR-DEC-089）。
              onAnnounce={(message) =>
                overlayCommands.status.showSmartInsertToast(message, "notice")
              }
            />
          </Suspense>
        )}
      {/* 受託アイテムの一覧と、位置を決める画面。求められたときだけ画面を覆って出る。 */}
      {followedRoomLink !== null &&
        !sharedEventReadOnly &&
        activeEventName !== null &&
        SharingEntrustedHost && (
          <Suspense fallback={null}>
            <SharingEntrustedHost
              roomId={followedRoomLink.roomId}
              eventName={activeEventName}
              items={items}
              onUpdateItem={handleUpdateItem}
              layoutMode={layoutMode}
              purchaseStatusControlMode={purchaseStatusControlMode}
              skipLimitedPurchaseForSingleQuantity={
                skipLimitedPurchaseForSingleQuantity
              }
              readPlaces={readSharingRoutePlaces}
              revision={sharingRoutePlacesRevision}
              changeRouteItems={sharingPlaceRouteItems}
              lastChangedVisit={readSharingLastChangedVisit}
              deferredPhaseWalkOrder={deferredPhaseWalkOrder}
            />
          </Suspense>
        )}
      {/* 引き継ぎの確認（引き継がれた分をどうするか、中断を外すか、外した引き継ぎを返すか）。
          操作の途中では出さない。 */}
      {followedRoomLink !== null &&
        !sharedEventReadOnly &&
        activeEventName !== null &&
        SharingReturnHost && (
          <Suspense fallback={null}>
            <SharingReturnHost
              roomId={followedRoomLink.roomId}
              dayKey={activeEventDate}
              pause={ownSharingPause}
              userIsOperating={userIsOperatingOnLists}
              onSaid={(message) =>
                overlayCommands.status.showSmartInsertToast(message, "notice")
              }
            />
          </Suspense>
        )}
      {/* 回る順番を表示する人の切り替え。地図の画面の右下の隅へ自分で出る。 */}
      {followedRoomLink !== null &&
        !sharedEventReadOnly &&
        activeEventName !== null &&
        isMapTab &&
        SharingRouteViewButton && (
          <Suspense fallback={null}>
            <SharingRouteViewButton
              roomId={followedRoomLink.roomId}
              selfUid={followedRoomLink.uid}
              eventName={activeEventName}
              day={activeEventDate}
              items={items}
              mapData={currentMapData}
              hallDefinitions={
                recordEntry(hallDefinitions, activeEventName) ?? NO_EVENT_HALLS
              }
              onChange={setExternalRouteView}
            />
          </Suspense>
        )}
      <AppHeaderShell
        sharingEntry={sharingEntry}
        notice={
          sharedEventReadOnly ||
          (ownSharingPause !== null && followedRoomLink !== null) ||
          unsavedRecoveryRecords.length > 0 ||
          application.unsavedJournalFailed ||
          autosaveJournalFailed ? (
            <>
              {/* 自分が中断中のときの1行。押すと、その場で印を外せる。 */}
              {ownSharingPause !== null &&
                followedRoomLink !== null &&
                SharingPauseLine && (
                  <Suspense fallback={null}>
                    <SharingPauseLine
                      roomId={followedRoomLink.roomId}
                      pause={ownSharingPause}
                      onSaid={(message) =>
                        overlayCommands.status.showSmartInsertToast(
                          message,
                          "notice",
                        )
                      }
                    />
                  </Suspense>
                )}
              {sharedEventReadOnly && activeEventName !== null && (
                <SharingStatus
                  eventName={activeEventName}
                  reloadNeeded={sharingState.staleEvents.has(activeEventName)}
                />
              )}
              <UnsavedChangesRecoveryNotice
                ready={isInitialized}
                onResume={application.resumeUnsavedChanges}
                records={unsavedRecoveryRecords}
                onRecordsChange={setUnsavedRecoveryRecords}
              />
              {(application.unsavedJournalFailed || autosaveJournalFailed) && (
                <p
                  role="alert"
                  className="border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-slate-900"
                >
                  一部の未保存入力を救済記録へ保持できません。保存・確認を完了するかJSONバックアップを保存してから画面を離れてください。iOSでは離脱確認が表示されない場合があります。
                </p>
              )}
            </>
          ) : null
        }
        model={{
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
            uiVisibilitySettings: draftUIVisibilitySettings,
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
        }}
        actions={{
          navigation: {
            getMapTabForDate,
            handleSetViewMode,
            onSelectEvent: handleSelectEvent,
            onShowEventList: handleShowEventList,
            onShowImport: () => requestVisitListTabChange("import"),
            // マップとリストの切り替えも、タブの切り替えと同じ経路へ通す。開いている
            // 訪問リストは閉じ、保存していない並べ替えがあれば、切り替える前に確認を出す
            // （開いたままだと、後の「キャンセル」が、一覧での並べ替えを元へ戻す）。
            // 地図の編集の破棄の確認と終了は、この経路が行う。
            onToggleEventSurface: () => {
              requestVisitListTabChange(activeTab, () =>
                navigationCommands.toggleEventSurface(),
              );
            },
          },
          map: {
            getHallExecuteCount,
            getHallTotalItemCount,
            handleMapTabRotationAngleChange,
            onImportMap: handleImportMapData,
            openVisitListPanel: (mapTab) => {
              // 他の参加者の回る順番を表示している間は、その順番の一覧（表示のみ）を開く。
              // 自分の訪問先リスト（並べ替えができる）は開かない。全員の回る順番を表示している間は、
              // 1人の一覧が無いので、開けない理由を伝える。
              if (externalRouteView) {
                if (externalRouteView.list)
                  externalRouteView.list.onOpenChange(true);
                else showSharingRefusal(externalRouteView.refusal);
                return;
              }
              openVisitListPanel(mapTab);
            },
            setBlockDefinitionMode: (open) => {
              if (open) openMapEditor("block-definition");
            },
            setGlobalHallOrderPanelOpen: (open) => {
              if (!open) return;
              // 他の参加者の回る順番を表示している間は、自分のホールの順番を変えない。
              if (externalRouteView) {
                showSharingRefusal(externalRouteView.refusal);
                return;
              }
              overlayCommands.mapEditor.openGlobalHallOrder();
            },
            setHallDefinitionMode: (open) => {
              if (open) openMapEditor("hall-definition");
            },
            setMapHallSelectorOpen,
            setMapIsHallOrderOpen,
            setMapIsRouteVisible: handleSetMapRouteVisibility,
            setMapSelectedHallId,
            setMapSmartInsertEnabled,
            setMapSmartInsertMode,
            setSimpleHallDefinitionMode: (open) => {
              if (open) openMapEditor("simple-hall-definition");
            },
            showSmartInsertToast: (message, tone = "success") => {
              overlayCommands.status.showSmartInsertToast(message, tone);
            },
          },
          list: {
            handleBlockSortToggle,
            handleBulkSort,
            handleClearRangeSelection: clearRangeSelection,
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
            setUiVisibilitySettings: setDraftUIVisibilitySettings,
            updateUIVisibilityConfig,
          },
          ui: {
            onCloseUiSettingsPanel: closeUiSettingsPanel,
            onToggleUiSettingsPanel: toggleUiSettingsPanel,
            setLayoutMode,
          },
        }}
      />

      {/* 「画面要素をすべて表示」の切り替え。ふだんはフッターの左端に入る。
          フッターが無い画面と、フッターが覆われている間だけ、ここで左上に浮かせる。 */}
      <FloatingUiVisibilityToggle />

      <AcceptedItemCommandsProvider
        captureGuard={captureItemGuard}
        read={readAcceptedItem}
        commit={handleUpdateItems}
      >
        <AppMainContent
          onPlacementRejected={showPlacementRejection}
          eventListSharing={eventListSharing}
          externalRouteView={mainExternalRouteView}
          onDragActivityChange={placementFilter.reportDrag}
          memberPlacements={mapMemberPlacements}
          candidateFilterSlot={
            SharingPlacementFilterRow &&
            placementFilterState.availability !== "absent" ? (
              <Suspense fallback={null}>
                <SharingPlacementFilterRow
                  state={placementFilterState}
                  hiddenCount={hiddenCandidateCount}
                  listEmpty={candidateColumnItems.length === 0}
                  onChange={setHiddenByOthers}
                />
              </Suspense>
            ) : null
          }
          candidateFilterCollapsedNote={
            placementFilterState.availability !== "absent" &&
            placementFilterState.chosen
              ? "他の人の分を隠し中"
              : null
          }
          eventGeneration={
            activeEventName
              ? application.coordinator.generation(activeEventName)
              : 0
          }
          model={{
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
            events: {
              eventLists,
              exportFileInputRef,
            },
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
              executeListStartKey: sortState === "Manual" ? null : sortState,
              items,
              itemToEdit,
              retainedItemIds: retainedDialogItemIds,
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
              mapOperationScope: JSON.stringify([
                activeEventName,
                activeEventName
                  ? application.coordinator.generation(activeEventName)
                  : 0,
                normalizeExecutionVisitDay(activeEventDate),
                currentMapTabName,
              ]),
              cellSelectionMode,
              currentHallRouteSettings,
              currentHalls,
              currentMapData,
              currentMapExecuteItemIds,
              currentMapTabName,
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
              onSearchScrollRequestConsumed: consumeSearchScrollRequest,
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
          }}
          actions={{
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
              handleClearRangeSelection: clearRangeSelection,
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
              setMapIsRouteVisible: handleSetMapRouteVisibility,
              setMapSelectedHallId,
            },
            focus: {
              handleAddItemFromFocusMode,
              handleFocusMapRotationAngleChange,
              handleFocusSessionStateChange,
              handleModeChangeFromFocus,
              setFocusModeMapVisible,
            },
            ui: {
              setLayoutMode,
            },
          }}
        />
      </AcceptedItemCommandsProvider>

      <AppOverlayLayer
        overlay={overlayController.readModel}
        overlayCommands={overlayCommands}
        model={{
          item: {
            items,
            isEventUpdateSaving,
          },
          event: {
            activeEventDate,
            activeEventName,
            eventDates,
            eventMetadata,
            updateOperationId: currentUpdateOperationId,
            updateUrlDraft: currentUpdateUrlDraft,
          },
          mapEditor: {
            allBlocksForHallDefinition,
            currentHalls,
            currentMapData,
            currentMaplessHalls,
            getGlobalHallItemCount,
            getHallsForDate,
            globalHallOrderHalls,
            globalHallOrderRouteSettings,
            mapData,
            mapTabDates,
            vertexGuideOptions,
          },
          visitList: {
            visitListHistoryVersion,
            layoutMode,
            visitListHallOrder,
            visitListItems,
          },
          imports: {
            exportFileInputRef,
            mapFileInputRef,
            mapImportRequestPending,
            canCancelMapImport,
            mapImportSavedSettings: mapImportPendingEventName
              ? appRuntime.persistenceCommands.readBlockDetectionSettings(
                  mapImportPendingEventName,
                )
              : null,
          },
          list: {
            candidateMovePlan,
            currentMode,
            executeMovePlan,
            hasCandidateSelection,
            hasExecuteSelection,
            isMapTab,
            mainContentVisible,
            selectedItemIds,
            showHeaderBar,
            showMoveButtons,
            sortDisplayLabel,
            visibleItems,
          },
        }}
        actions={{
          item: {
            handleCancelUpdate,
            handleConfirmDelete,
            handleConfirmUpdate,
            handleUpdateHallOrderForPriorityChangeFromEdit,
            saveItemEdit: async (baseline, edited, selection) => {
              if (!activeEventName) return;
              // 共有中のイベントのホールへの割り当ては、共有を作成した人の端末だけが
              // 変えられる（編集の画面でも選べなくしてある）。
              const hallRefusal =
                selection.kind === "unchanged"
                  ? null
                  : (itemEntryScope?.rules.mapLayoutBlockedReason ?? null);
              if (hallRefusal !== null) throw new Error(hallRefusal);
              await application.request({
                events: [activeEventName],
                retainOnConflict:
                  selection.kind === "unchanged" &&
                  (baseline.priorityLevel ?? "none") ===
                    (edited.priorityLevel ?? "none") &&
                  (
                    [
                      "eventDate",
                      "block",
                      "number",
                      "circle",
                      "manualHallId",
                    ] as const
                  ).every(
                    (field) =>
                      (baseline[field] ?? "") === (edited[field] ?? ""),
                  ),
                plan: (snapshot, choices) =>
                  planItemEdit(
                    snapshot,
                    activeEventName,
                    baseline,
                    edited,
                    selection,
                    choices,
                  ),
              });
            },
            previewItemEdit: (baseline, edited, selection) =>
              activeEventName
                ? previewItemEdit(
                    application.raw,
                    activeEventName,
                    baseline,
                    edited,
                    selection,
                  )
                : {
                    mapSelectionRequired: true,
                    status: "イベントが未選択です",
                    locationStatus: "確認できません",
                    halls: [],
                    details: [],
                  },
            handleUpdateItem,
          },
          event: {
            handleConfirmExport,
            previewEventExport,
            handleConfirmRename,
            handleUrlUpdate,
            handleUrlUpdateCancel,
            onShowEventList: handleShowEventList,
          },
          mapEditor: {
            handleCancelCellSelection,
            handleCancelVertexSelection,
            handleConfirmCellSelection,
            handleConfirmVertexSelection,
            handleReorderExecuteListByHallOrder,
            handleStartCellSelection,
            handleStartVertexSelection,
            handleUndoVertexSelection,
            handleSyncMaplessHallsToOtherDates,
            handleSyncPolygonHallsToOtherDates,
            handleUpdateBlocks,
            handleUpdateGlobalHallRouteSettings,
            handleUpdateHalls,
            handleUpdateMaplessHalls,
            setVertexGuideOptions,
          },
          visitList: {
            handleClearMapCellHighlight,
            handleHighlightMapCell,
            handleUpdateItemPriority,
            handleVisitListCancel,
            handleVisitListClose,
            handleVisitListConfirm,
            handleVisitListDialogCancel,
            handleVisitListDialogConfirm,
            handleVisitListOrderUpdate,
          },
          imports: {
            handleExportFileImport,
            handleMapFileChange,
            handleMapImportClose,
            handleMapImportConfirm,
            xlsxExecutionPort: appRuntime.xlsxCommands,
          },
          list: {
            handleBulkSort,
            handleClearSelection,
            handleMoveToExecuteColumn,
            handleRemoveFromExecuteColumn,
            handleSortToggle,
          },
        }}
      />
      <input
        ref={backupFileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleBackupFileImport}
        aria-label="バックアップファイルを選択"
      />
      {xlsxOperationActivity && (
        <section
          aria-label="Excel処理状況"
          className="fixed bottom-4 right-4 z-50 rounded-lg border border-slate-300 bg-white p-3 shadow-lg dark:border-slate-600 dark:bg-slate-800"
          data-xlsx-operation={xlsxOperationActivity.kind}
          data-xlsx-cancel-requested={
            xlsxOperationActivity.cancelRequested ? "true" : "false"
          }
        >
          <p role="status" aria-live="polite" className="text-sm">
            {xlsxOperationActivity.cancelRequested
              ? "Excel処理を取り消しています…"
              : xlsxOperationActivity.progress
                ? `Excel処理中: ${xlsxOperationActivity.progress.phase} ${xlsxOperationActivity.progress.completed}/${xlsxOperationActivity.progress.total}`
                : "Excel処理を開始しています…"}
          </p>
          <button
            type="button"
            className="mt-2 rounded bg-red-600 px-3 py-1 text-sm text-white disabled:opacity-50"
            disabled={xlsxOperationActivity.cancelRequested}
            onClick={cancelXlsxOperation}
          >
            Excel処理を取り消す
          </button>
        </section>
      )}
      <BackupRestoreDialog
        requiresReload={isBackupRestoreStopped || application.requiresReload}
        isOpen={pendingBackup !== null}
        backupEventNames={
          pendingBackup ? Object.keys(pendingBackup.data.eventLists).sort() : []
        }
        currentEventNames={Object.keys(eventLists)}
        notices={
          pendingBackup?.notices?.map(
            (change) => `${change.path}: ${change.message}`,
          ) ?? []
        }
        replaceBlockedReason={sharingReplaceBlockedReason}
        onClose={() =>
          handleBackupRestoreCancel(
            overlayController.state.backup.kind === "restore"
              ? overlayController.state.backup.requestId
              : undefined,
          )
        }
        onRestore={handleBackupRestore}
      />
      <MapReimportConfirmationDialog
        isOpen={pendingMapReimport !== null}
        requestPending={mapImportRequestPending}
        canCancel={canCancelMapImport}
        plan={pendingMapReimport?.plan ?? null}
        onCancel={handleMapReimportCancel}
        onConfirm={handleMapReimportConfirm}
      />
      {pendingDuplicateEvent && (
        <DuplicateEventDialog
          analysis={pendingDuplicateEvent.analysis}
          existingEventNames={Object.keys(eventLists)}
          onResolve={(resolution) => {
            void handleDuplicateEventResolution(resolution);
          }}
          onCancel={() =>
            handleDuplicateEventCancel(pendingDuplicateEvent.updateOperationId)
          }
        />
      )}
      <PersistenceStatusIndicator
        status={
          application.retryableFailures.length
            ? "unsaved"
            : application.pendingCount
              ? "saving"
              : persistenceStatus
        }
        legacyCleanupStatus={legacyCleanupStatus}
        showRoutineStatus={
          uiSettingsPanelOpen
            ? draftUIVisibilitySettings.showPersistenceStatus
            : uiVisibilitySettings.showPersistenceStatus
        }
        failedStores={failedStores}
        failureDetails={failureDetails}
        onRetry={retrySave}
        onExportBackup={handleBackupExport}
      />
    </div>
  );
  const framedScreen = (
    <TourSummaryProvider value={tourSummary.context}>
      <UiVisibilityToggleProvider value={uiVisibilityToggle}>
        {screen}
      </UiVisibilityToggleProvider>
      <TourSummaryDialog dialog={tourSummary.dialog} />
    </TourSummaryProvider>
  );
  // 共有中のイベントでは、品目の行が「購入記録を最後に変えた人」を読めるようにする。
  // 機能フラグがOFFの版には入らない。
  return SHARING_UI_ENABLED ? (
    <ItemEntryRulesContext.Provider value={itemEntryScope}>
      <SharingMarkScope eventName={activeEventName}>
        {framedScreen}
      </SharingMarkScope>
      <ItemEntryRefusalAnnouncer />
    </ItemEntryRulesContext.Provider>
  ) : (
    framedScreen
  );
};

export default App;

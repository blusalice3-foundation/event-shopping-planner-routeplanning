import type { EditingBlockData } from "../../features/map/domain/blockDefinitionEditing";
import { recordEntry } from "../../utils/ownRecord";
import { hasSelfIntersection } from "../../utils/polygonValidation";
import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import type {
  CellSelectionMode,
  CellSelectionType,
  PendingCellSelection,
  PendingVertexSelection,
  VertexSelectionMode,
} from "../../features/app-shell/types";
import type { AppNavigationCommands } from "../navigation";
import type { NewItemDefaults } from "../state/useAppUiState";
import {
  computeAddItemFromFocusMode,
  computeBatchAddToExecuteListFromMapWithResult,
  computeAddToExecuteListFromMapWithResult,
  computeHallOrderForPriorityChange,
  computeInsertIntoExecuteAtPosition,
  computeRemoveFromExecuteListFromMapWithResult,
  computeUpdateItemPriority,
  repositionExecuteItemAfterIdentityChangeWithResult,
} from "../../features/events/itemOps";
import {
  cloneHallsForDates,
  getCommittedEditorHalls,
  emptyHallRouteSettings,
  remapHallRouteSettings,
  splitHallsForStorage,
  updateHallDefinitionsForHalls,
  updateHallRouteSettingsForHalls,
  updateMaplessHallDefinitions,
  updateMaplessHallRouteSettings,
} from "../../features/map/domain/hallOperations";
import type {
  BlockDefinition,
  DayMapData,
  HallDefinition,
  HallDefinitionsStore,
  HallRouteSettingsStore,
  MapDataStore,
} from "../../types/map";
import { MAPLESS_HALL_KEY, getMaplessKey } from "../../types/map";
import type {
  ExecuteModeItems,
  PurchaseStatus,
  ShoppingItem,
} from "../../types/item";
import type {
  FocusModeAddItemOptions,
  FocusModeAddItemResult,
} from "../../types/focus";
import type { ApplicationSnapshotCommitPort } from "./ApplicationSnapshotCommitPort";
import {
  buildExecutionVisitProjectionKey,
  EXECUTION_VISIT_MERGE_NOTICE,
} from "../../utils/visitProjection";

import type { MapEditorSession } from "../../features/map/domain/mapEditorSession";
import { CommittedStateApplyError } from "./applicationMutationCoordinator";
import type { HallWriteResult } from "../ports/HallEditorCommandPort";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";

type StateSetter<T> = Dispatch<SetStateAction<T>>;

export interface MutableMapEditorValue<T> {
  current: T;
}

export type MapEditorPriorityLevel = "none" | "priority" | "highest";

export interface MapEditorStatePort {
  readonly editorSession?: MapEditorSession | null;
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly isMapTab: boolean;
  readonly currentMapTabName: string | null;
  readonly currentMapData: DayMapData | null | undefined;
  readonly eventLists: Record<string, ShoppingItem[]>;
  readonly items: ShoppingItem[];
  readonly executeModeItemsRef: MutableMapEditorValue<
    Record<string, ExecuteModeItems>
  >;
  readonly mapData: MapDataStore;
  readonly hallDefinitions: HallDefinitionsStore;
  readonly hallRouteSettings: HallRouteSettingsStore;
  readonly visitListPanelMapTab: string | null;
  readonly cellSelectionMode: CellSelectionMode;
  readonly vertexSelectionMode: VertexSelectionMode;
}

export interface MapEditorActionPort {
  readonly setHallDefinitions: StateSetter<HallDefinitionsStore>;
  readonly setHallRouteSettings: StateSetter<HallRouteSettingsStore>;
  readonly setEventLists: StateSetter<Record<string, ShoppingItem[]>>;
  updateExecuteModeItems(
    updater: (
      current: Record<string, ExecuteModeItems>,
    ) => Record<string, ExecuteModeItems>,
  ): void;
  commitExecuteModeItemsForEvent(
    eventName: string,
    executeModeItems: ExecuteModeItems,
  ): void;
  readonly setNewItemDefaults: StateSetter<NewItemDefaults | null>;
  readonly setItemToEdit: StateSetter<ShoppingItem | null>;
  readonly navigation: Pick<AppNavigationCommands, "showImport">;
  startCellSelection(selection: NonNullable<CellSelectionMode>): void;
  toggleCellSelection(cell: { row: number; col: number }): void;
  finishCellSelection(
    pending: PendingCellSelection,
    expectedSelectionRequestKey: string,
  ): void;
  startVertexSelection(selection: NonNullable<VertexSelectionMode>): void;
  toggleVertexSelection(vertex: { row: number; col: number }): void;
  finishVertexSelection(pending: PendingVertexSelection): void;
}

export interface MapEditorSelectorPort {
  getMapTabForDate(eventDate: string): string | null;
  getItemHallId(item: ShoppingItem, eventDate: string): string | null;
  areItemsInSameHallGroup(
    firstItemId: string,
    secondItemId: string,
    eventDate: string,
  ): boolean;
  /**
   * Asked right after a new item was handed to the application: whether the
   * add was refused (an event with rules for its items; sharing). Absent
   * where no add is refused this way.
   */
  isItemAddRefused?(eventName: string, itemId: string): boolean;
}

export interface MapEditorEffectPort {
  readonly selectionEventTarget: Pick<
    EventTarget,
    "addEventListener" | "removeEventListener"
  >;
  notify(message: string): void;
  /** Shows a message that does not stop the user (a toast). */
  announce?(message: string): void;
  onCommittedFailure?(error: Error): void;
}

/**
 * Shown after a priority chosen in the visit list was saved. The panel's
 * "キャンセル" and "元に戻す" put back the order of the visits only.
 */
export const VISIT_LIST_PRIORITY_SAVED_NOTICE =
  "優先度を保存しました。訪問リストの「キャンセル」「元に戻す」では戻りません。";

export interface MapEditorCommandPorts {
  readonly state: MapEditorStatePort;
  readonly actions: MapEditorActionPort;
  readonly selectors: MapEditorSelectorPort;
  readonly effects: MapEditorEffectPort;
  readonly persistence: ApplicationSnapshotCommitPort;
  readonly isEditorSessionCurrent?: (session: MapEditorSession) => boolean;
  readonly readCommittedSnapshot: () => Pick<
    PersistenceSnapshot,
    "hallDefinitions"
  >;
}

export interface MapEditorCommands {
  isEditorWritePending(): boolean;
  handleAddToExecuteListFromMap(itemId: string): string[];
  handleAddToExecuteListFromMapAtPosition(
    itemId: string,
    referenceItemId: string,
    position: "before" | "after",
  ): string[];
  handleRemoveFromExecuteListFromMap(itemId: string): string[] | undefined;
  handleBatchAddToExecuteListFromMap(itemIds: string[]): string[];
  handleBatchAddToExecuteListFromMapAtPosition(
    itemIds: string[],
    referenceItemId: string,
    position: "before" | "after",
  ): string[];
  handleBatchRemoveFromExecuteListFromMap(
    itemIds: string[],
  ): string[] | undefined;
  handleAddNewItemFromMap(
    eventDate: string,
    block: string,
    number: string,
  ): void;
  handleAddItemFromFocusMode(
    item: Omit<ShoppingItem, "id"> & { purchaseStatus?: PurchaseStatus },
    options?: FocusModeAddItemOptions,
  ): FocusModeAddItemResult | undefined;
  handleMoveToFirstFromMap(itemId: string): void;
  handleMoveToLastFromMap(itemId: string): void;
  handleUpdateItemPriority(
    itemId: string,
    priorityLevel: MapEditorPriorityLevel,
  ): void;
  handleUpdateItemPriorityFromEdit(
    itemId: string,
    priorityLevel: MapEditorPriorityLevel,
  ): void;
  handleUpdateHallOrderForPriorityChangeFromEdit(
    itemId: string,
    newPriorityLevel: MapEditorPriorityLevel,
    oldPriorityLevel: MapEditorPriorityLevel,
  ): void;
  /** Resolves to whether the blocks were saved (false when cancelled). */
  handleUpdateBlocks(
    blocks: BlockDefinition[],
    session?: MapEditorSession,
  ): Promise<boolean>;
  handleUpdateHalls(
    halls: HallDefinition[],
    session?: MapEditorSession,
  ): Promise<HallWriteResult>;
  handleUpdateMaplessHalls(
    halls: HallDefinition[],
    session?: MapEditorSession,
  ): Promise<HallWriteResult>;
  handleSyncMaplessHallsToOtherDates(
    targetDates: string[],
    halls?: HallDefinition[],
    session?: MapEditorSession,
  ): Promise<HallWriteResult>;
  handleSyncPolygonHallsToOtherDates(
    targetDates: string[],
    halls?: HallDefinition[],
    session?: MapEditorSession,
  ): Promise<HallWriteResult>;
  handleStartVertexSelection(editingData?: unknown): void;
  handleConfirmVertexSelection(): void;
  handleCancelVertexSelection(): void;
  /** 最後に選んだ頂点を1つ外す。 */
  handleUndoVertexSelection(): void;
  handleStartCellSelection(
    type: CellSelectionType,
    editingData: EditingBlockData,
  ): void;
  handleConfirmCellSelection(): void;
  handleCancelCellSelection(): void;
}

const MAP_CELL_CLICK_EVENT = "mapCellClick";

export const sortMapEditorVerticesNonCrossing = (
  vertices: ReadonlyArray<{ row: number; col: number }>,
): Array<{ row: number; col: number }> => {
  if (vertices.length <= 2) return [...vertices];

  const centroidRow =
    vertices.reduce((sum, vertex) => sum + vertex.row, 0) / vertices.length;
  const centroidCol =
    vertices.reduce((sum, vertex) => sum + vertex.col, 0) / vertices.length;

  return [...vertices].sort((first, second) => {
    const firstAngle = Math.atan2(
      first.row - centroidRow,
      first.col - centroidCol,
    );
    const secondAngle = Math.atan2(
      second.row - centroidRow,
      second.col - centroidCol,
    );
    return firstAngle - secondAngle;
  });
};

export const useMapEditorCommands = ({
  state,
  actions,
  selectors,
  effects,
  persistence,
  isEditorSessionCurrent,
  readCommittedSnapshot,
}: MapEditorCommandPorts): MapEditorCommands => {
  const {
    activeEventName,
    activeEventDate,
    isMapTab,
    currentMapTabName,
    currentMapData,
    eventLists,
    items,
    executeModeItemsRef,
    mapData,
    hallDefinitions,
    hallRouteSettings,
    visitListPanelMapTab,
    cellSelectionMode,
    vertexSelectionMode,
  } = state;
  const {
    setHallRouteSettings,
    setEventLists,
    updateExecuteModeItems,
    commitExecuteModeItemsForEvent,
    setNewItemDefaults,
    setItemToEdit,
    navigation,
    startCellSelection,
    toggleCellSelection,
    finishCellSelection,
    startVertexSelection,
    toggleVertexSelection,
    finishVertexSelection,
  } = actions;
  const { commitApplicationSnapshotPatch } = persistence;
  const { getMapTabForDate, getItemHallId, areItemsInSameHallGroup } =
    selectors;
  const { notify, announce, selectionEventTarget } = effects;
  // Read when a command runs: the commands are not made again for it.
  const isItemAddRefused = useRef(selectors.isItemAddRefused);
  isItemAddRefused.current = selectors.isItemAddRefused;
  const editorWritePending = useRef(false);
  const isEditorWritePending = useCallback(
    () => editorWritePending.current,
    [],
  );
  const liveEditor = useRef({ state, isEditorSessionCurrent });
  liveEditor.current = { state, isEditorSessionCurrent };
  const sessionIsCurrent = useCallback(
    (session?: MapEditorSession): boolean => {
      if (!session) return true;
      const live = liveEditor.current;
      return (
        live.state.editorSession?.sessionId === session.sessionId &&
        live.state.activeEventName === session.eventName &&
        live.state.activeEventDate === session.day &&
        (session.editorKind === "simple-hall-definition" ||
          live.state.currentMapTabName === session.mapKey) &&
        (live.isEditorSessionCurrent?.(session) ?? true)
      );
    },
    [],
  );

  const handleAddToExecuteListFromMap = useCallback(
    (itemId: string): string[] => {
      if (
        !activeEventName ||
        !isMapTab ||
        !currentMapTabName ||
        !activeEventDate
      ) {
        return [];
      }

      const halls =
        recordEntry(hallDefinitions, activeEventName)?.[currentMapTabName] ??
        [];
      const routeSettings = recordEntry(hallRouteSettings, activeEventName)?.[
        currentMapTabName
      ] ?? { hallOrder: [], hallVisitLists: [] };
      const result = computeAddToExecuteListFromMapWithResult(
        itemId,
        activeEventDate,
        items,
        recordEntry(executeModeItemsRef.current, activeEventName) ?? {},
        halls,
        routeSettings,
        recordEntry(mapData, activeEventName)?.[currentMapTabName],
      );
      if (!result.accepted) return [];
      commitExecuteModeItemsForEvent(activeEventName, result.executeModeItems);
      return result.insertedItemIds;
    },
    [
      activeEventDate,
      activeEventName,
      commitExecuteModeItemsForEvent,
      currentMapTabName,
      executeModeItemsRef,
      hallDefinitions,
      hallRouteSettings,
      isMapTab,
      items,
      mapData,
    ],
  );

  const handleAddToExecuteListFromMapAtPosition = useCallback(
    (
      itemId: string,
      referenceItemId: string,
      position: "before" | "after",
    ): string[] => {
      if (!activeEventName || !isMapTab || !activeEventDate) return [];
      const result = computeInsertIntoExecuteAtPosition(
        [itemId],
        referenceItemId,
        position,
        recordEntry(executeModeItemsRef.current, activeEventName) ?? {},
        activeEventDate,
        items,
        {
          canInsertWithReference: (insertedItemId, referenceId) =>
            areItemsInSameHallGroup(
              insertedItemId,
              referenceId,
              activeEventDate,
            ),
        },
      );
      if (!result.accepted) return [];
      commitExecuteModeItemsForEvent(activeEventName, result.executeModeItems);
      return result.insertedItemIds;
    },
    [
      activeEventDate,
      activeEventName,
      areItemsInSameHallGroup,
      commitExecuteModeItemsForEvent,
      executeModeItemsRef,
      isMapTab,
      items,
    ],
  );

  const handleRemoveFromExecuteListFromMap = useCallback(
    (itemId: string): string[] | undefined => {
      if (!activeEventName || !isMapTab || !activeEventDate) return undefined;
      const result = computeRemoveFromExecuteListFromMapWithResult(
        [itemId],
        recordEntry(executeModeItemsRef.current, activeEventName) ?? {},
        activeEventDate,
        items,
      );
      commitExecuteModeItemsForEvent(activeEventName, result.executeModeItems);
      return result.removedItemIds;
    },
    [
      activeEventDate,
      activeEventName,
      commitExecuteModeItemsForEvent,
      executeModeItemsRef,
      isMapTab,
      items,
    ],
  );

  const handleBatchAddToExecuteListFromMap = useCallback(
    (itemIds: string[]): string[] => {
      if (
        !activeEventName ||
        !isMapTab ||
        !currentMapTabName ||
        !activeEventDate
      ) {
        return [];
      }
      const halls =
        recordEntry(hallDefinitions, activeEventName)?.[currentMapTabName] ??
        [];
      const routeSettings = recordEntry(hallRouteSettings, activeEventName)?.[
        currentMapTabName
      ] ?? { hallOrder: [], hallVisitLists: [] };
      const currentMap = recordEntry(mapData, activeEventName)?.[
        currentMapTabName
      ];
      const result = computeBatchAddToExecuteListFromMapWithResult(
        itemIds,
        activeEventDate,
        items,
        recordEntry(executeModeItemsRef.current, activeEventName) ?? {},
        halls,
        routeSettings,
        currentMap,
      );
      if (!result.accepted) return [];
      commitExecuteModeItemsForEvent(activeEventName, result.executeModeItems);
      return result.insertedItemIds;
    },
    [
      activeEventDate,
      activeEventName,
      commitExecuteModeItemsForEvent,
      currentMapTabName,
      executeModeItemsRef,
      hallDefinitions,
      hallRouteSettings,
      isMapTab,
      items,
      mapData,
    ],
  );

  const handleBatchAddToExecuteListFromMapAtPosition = useCallback(
    (
      itemIds: string[],
      referenceItemId: string,
      position: "before" | "after",
    ): string[] => {
      if (!activeEventName || !isMapTab || !activeEventDate) return [];
      const result = computeInsertIntoExecuteAtPosition(
        itemIds,
        referenceItemId,
        position,
        recordEntry(executeModeItemsRef.current, activeEventName) ?? {},
        activeEventDate,
        items,
        {
          canInsertWithReference: (insertedItemId, referenceId) =>
            areItemsInSameHallGroup(
              insertedItemId,
              referenceId,
              activeEventDate,
            ),
        },
      );
      if (!result.accepted) return [];
      commitExecuteModeItemsForEvent(activeEventName, result.executeModeItems);
      return result.insertedItemIds;
    },
    [
      activeEventDate,
      activeEventName,
      areItemsInSameHallGroup,
      commitExecuteModeItemsForEvent,
      executeModeItemsRef,
      isMapTab,
      items,
    ],
  );

  const handleBatchRemoveFromExecuteListFromMap = useCallback(
    (itemIds: string[]): string[] | undefined => {
      if (!activeEventName || !isMapTab || !activeEventDate) return undefined;
      const result = computeRemoveFromExecuteListFromMapWithResult(
        itemIds,
        recordEntry(executeModeItemsRef.current, activeEventName) ?? {},
        activeEventDate,
        items,
      );
      commitExecuteModeItemsForEvent(activeEventName, result.executeModeItems);
      return result.removedItemIds;
    },
    [
      activeEventDate,
      activeEventName,
      commitExecuteModeItemsForEvent,
      executeModeItemsRef,
      isMapTab,
      items,
    ],
  );

  const handleAddNewItemFromMap = useCallback(
    (eventDate: string, block: string, number: string): void => {
      setNewItemDefaults({ eventDate, block, number });
      setItemToEdit(null);
      navigation.showImport(activeEventName);
    },
    [activeEventName, navigation, setItemToEdit, setNewItemDefaults],
  );

  const handleAddItemFromFocusMode = useCallback(
    (
      newItem: Omit<ShoppingItem, "id"> & {
        purchaseStatus?: PurchaseStatus;
      },
      options?: FocusModeAddItemOptions,
    ): FocusModeAddItemResult | undefined => {
      if (!activeEventName) return;
      const result = computeAddItemFromFocusMode(
        recordEntry(eventLists, activeEventName) ?? [],
        newItem,
        recordEntry(executeModeItemsRef.current, activeEventName) ?? {},
        options,
      );
      const added = result.items[result.items.length - 1];
      // The item is put after the items as they are now, not after the copy
      // this command was made with: a change that was taken since that copy
      // was drawn is not written back with the add.
      setEventLists((previous) => ({
        ...previous,
        [activeEventName]: [
          ...(recordEntry(previous, activeEventName) ?? []),
          added,
        ],
      }));
      // A refused add is not put into the execute list, and the caller is not
      // told of an item that does not exist.
      if (isItemAddRefused.current?.(activeEventName, result.newItemId))
        return undefined;
      updateExecuteModeItems((previous) => ({
        ...previous,
        [activeEventName]: result.executeModeItems,
      }));
      return {
        newItemId: result.newItemId,
        ...(result.placement ? { placement: result.placement } : {}),
        ...(result.mergedIntoVisitItemIds
          ? { mergedIntoVisitItemIds: result.mergedIntoVisitItemIds }
          : {}),
      };
    },
    [
      activeEventName,
      eventLists,
      executeModeItemsRef,
      setEventLists,
      updateExecuteModeItems,
    ],
  );

  const handleMoveToFirstFromMap = useCallback(
    (itemId: string): void => {
      if (!activeEventName || !isMapTab || !activeEventDate) return;
      updateExecuteModeItems((previous) => {
        const eventItems = recordEntry(previous, activeEventName) ?? {};
        const dayItemIds = eventItems[activeEventDate] ?? [];
        const targetItem = items.find((item) => item.id === itemId);
        const targetVisitKey = targetItem
          ? buildExecutionVisitProjectionKey(targetItem)
          : null;
        const visitItemIds = dayItemIds.filter((currentId) => {
          if (!targetVisitKey) return currentId === itemId;
          const currentItem = items.find((item) => item.id === currentId);
          return (
            currentItem !== undefined &&
            buildExecutionVisitProjectionKey(currentItem) === targetVisitKey
          );
        });
        const visitItemIdSet = new Set(visitItemIds);
        const remaining = dayItemIds.filter(
          (currentId) => !visitItemIdSet.has(currentId),
        );
        return {
          ...previous,
          [activeEventName]: {
            ...eventItems,
            [activeEventDate]: [...visitItemIds, ...remaining],
          },
        };
      });
    },
    [activeEventDate, activeEventName, isMapTab, items, updateExecuteModeItems],
  );

  const handleMoveToLastFromMap = useCallback(
    (itemId: string): void => {
      if (!activeEventName || !isMapTab || !activeEventDate) return;
      updateExecuteModeItems((previous) => {
        const eventItems = recordEntry(previous, activeEventName) ?? {};
        const dayItemIds = eventItems[activeEventDate] ?? [];
        const targetItem = items.find((item) => item.id === itemId);
        const targetVisitKey = targetItem
          ? buildExecutionVisitProjectionKey(targetItem)
          : null;
        const visitItemIds = dayItemIds.filter((currentId) => {
          if (!targetVisitKey) return currentId === itemId;
          const currentItem = items.find((item) => item.id === currentId);
          return (
            currentItem !== undefined &&
            buildExecutionVisitProjectionKey(currentItem) === targetVisitKey
          );
        });
        const visitItemIdSet = new Set(visitItemIds);
        const remaining = dayItemIds.filter(
          (currentId) => !visitItemIdSet.has(currentId),
        );
        return {
          ...previous,
          [activeEventName]: {
            ...eventItems,
            [activeEventDate]: [...remaining, ...visitItemIds],
          },
        };
      });
    },
    [activeEventDate, activeEventName, isMapTab, items, updateExecuteModeItems],
  );

  const handleUpdateItemPriority = useCallback(
    async (
      itemId: string,
      priorityLevel: MapEditorPriorityLevel,
    ): Promise<void> => {
      if (!activeEventName || !visitListPanelMapTab) return;
      const halls =
        recordEntry(hallDefinitions, activeEventName)?.[visitListPanelMapTab] ??
        [];
      const result = computeUpdateItemPriority(
        itemId,
        priorityLevel,
        items,
        halls,
        recordEntry(mapData, activeEventName)?.[visitListPanelMapTab],
        recordEntry(hallRouteSettings, activeEventName)?.[
          visitListPanelMapTab
        ] ?? emptyHallRouteSettings(),
      );
      const nextEventLists = {
        ...eventLists,
        [activeEventName]: result.items,
      };
      const nextHallRouteSettings = {
        ...hallRouteSettings,
        [activeEventName]: {
          ...recordEntry(hallRouteSettings, activeEventName),
          [visitListPanelMapTab]: result.hallRouteSettings,
        },
      };

      const changedItem = items.find((item) => item.id === itemId);
      if (!changedItem) return;
      const updatedItem = result.items.find((item) => item.id === itemId);
      if (!updatedItem) return;
      const repositionResult =
        repositionExecuteItemAfterIdentityChangeWithResult(
          recordEntry(executeModeItemsRef.current, activeEventName) ?? {},
          changedItem,
          updatedItem,
          result.items,
        );
      const nextExecuteModeItems = {
        ...executeModeItemsRef.current,
        [activeEventName]: repositionResult.executeModeItems,
      };
      try {
        await commitApplicationSnapshotPatch({
          eventLists: nextEventLists,
          hallRouteSettings: nextHallRouteSettings,
          executeModeItems: nextExecuteModeItems,
        });
      } catch {
        return;
      }
      // The visit list saves a priority when it is chosen: its "キャンセル" and
      // "元に戻す" do not put it back. Say so, without stopping the user.
      if (
        (changedItem.priorityLevel ?? "none") !==
        (updatedItem.priorityLevel ?? "none")
      )
        announce?.(VISIT_LIST_PRIORITY_SAVED_NOTICE);
      if (repositionResult.placement === "merged-into-existing-visit") {
        notify(EXECUTION_VISIT_MERGE_NOTICE);
      }
    },
    [
      activeEventName,
      announce,
      commitApplicationSnapshotPatch,
      eventLists,
      executeModeItemsRef,
      hallDefinitions,
      hallRouteSettings,
      items,
      mapData,
      notify,
      visitListPanelMapTab,
    ],
  );

  const handleUpdateItemPriorityFromEdit = useCallback(
    async (
      itemId: string,
      priorityLevel: MapEditorPriorityLevel,
    ): Promise<void> => {
      if (!activeEventName) return;
      const currentItems = recordEntry(eventLists, activeEventName) ?? [];
      const changedItem = currentItems.find((item) => item.id === itemId);
      if (!changedItem) return;
      const resolvedHallId = getItemHallId(changedItem, changedItem.eventDate);
      const mapTabForItem = getMapTabForDate(changedItem.eventDate);
      const mapHallIds = new Set(
        mapTabForItem
          ? (
              recordEntry(hallDefinitions, activeEventName)?.[mapTabForItem] ??
              []
            ).map((hall) => hall.id)
          : [],
      );
      const targetKey =
        resolvedHallId && mapHallIds.has(resolvedHallId) && mapTabForItem
          ? mapTabForItem
          : getMaplessKey(changedItem.eventDate);
      const result = computeUpdateItemPriority(
        itemId,
        priorityLevel,
        currentItems,
        recordEntry(hallDefinitions, activeEventName)?.[targetKey] ?? [],
        targetKey.startsWith(MAPLESS_HALL_KEY)
          ? undefined
          : recordEntry(mapData, activeEventName)?.[targetKey],
        recordEntry(hallRouteSettings, activeEventName)?.[targetKey] ??
          emptyHallRouteSettings(),
      );
      const nextEventLists = {
        ...eventLists,
        [activeEventName]: result.items,
      };
      const nextHallRouteSettings = {
        ...hallRouteSettings,
        [activeEventName]: {
          ...recordEntry(hallRouteSettings, activeEventName),
          [targetKey]: result.hallRouteSettings,
        },
      };
      const updatedItem = result.items.find((item) => item.id === itemId);
      if (!updatedItem) return;
      const repositionResult =
        repositionExecuteItemAfterIdentityChangeWithResult(
          recordEntry(executeModeItemsRef.current, activeEventName) ?? {},
          changedItem,
          updatedItem,
          result.items,
        );
      const nextExecuteModeItems = {
        ...executeModeItemsRef.current,
        [activeEventName]: repositionResult.executeModeItems,
      };
      try {
        await commitApplicationSnapshotPatch({
          eventLists: nextEventLists,
          hallRouteSettings: nextHallRouteSettings,
          executeModeItems: nextExecuteModeItems,
        });
      } catch {
        return;
      }
      if (repositionResult.placement === "merged-into-existing-visit") {
        notify(EXECUTION_VISIT_MERGE_NOTICE);
      }
    },
    [
      activeEventName,
      commitApplicationSnapshotPatch,
      eventLists,
      executeModeItemsRef,
      getItemHallId,
      getMapTabForDate,
      hallDefinitions,
      hallRouteSettings,
      mapData,
      notify,
    ],
  );

  const handleUpdateHallOrderForPriorityChangeFromEdit = useCallback(
    (
      itemId: string,
      newPriorityLevel: MapEditorPriorityLevel,
      oldPriorityLevel: MapEditorPriorityLevel,
    ): void => {
      if (!activeEventName) return;
      const currentItems = recordEntry(eventLists, activeEventName) ?? [];
      const changedItem = currentItems.find((item) => item.id === itemId);
      if (!changedItem) return;
      const resolvedHallId = getItemHallId(changedItem, changedItem.eventDate);
      const mapTabForItem = getMapTabForDate(changedItem.eventDate);
      const mapHallIds = new Set(
        mapTabForItem
          ? (
              recordEntry(hallDefinitions, activeEventName)?.[mapTabForItem] ??
              []
            ).map((hall) => hall.id)
          : [],
      );
      const targetKey =
        resolvedHallId && mapHallIds.has(resolvedHallId) && mapTabForItem
          ? mapTabForItem
          : getMaplessKey(changedItem.eventDate);
      const itemsAfter = currentItems.map((item) =>
        item.id === itemId
          ? { ...item, priorityLevel: newPriorityLevel }
          : item,
      );
      const nextSettings = computeHallOrderForPriorityChange(
        itemId,
        newPriorityLevel,
        oldPriorityLevel,
        itemsAfter,
        recordEntry(hallDefinitions, activeEventName)?.[targetKey] ?? [],
        targetKey.startsWith(MAPLESS_HALL_KEY)
          ? undefined
          : recordEntry(mapData, activeEventName)?.[targetKey],
        recordEntry(hallRouteSettings, activeEventName)?.[targetKey] ??
          emptyHallRouteSettings(),
      );
      setHallRouteSettings((previous) => ({
        ...previous,
        [activeEventName]: {
          ...recordEntry(previous, activeEventName),
          [targetKey]: nextSettings,
        },
      }));
    },
    [
      activeEventName,
      eventLists,
      getItemHallId,
      getMapTabForDate,
      hallDefinitions,
      hallRouteSettings,
      mapData,
      setHallRouteSettings,
    ],
  );

  const resolveEditorSession = useCallback(
    (
      kind: MapEditorSession["editorKind"],
      supplied?: MapEditorSession,
    ): MapEditorSession | null => {
      const session = supplied ?? state.editorSession;
      if (session)
        return session.editorKind === kind && sessionIsCurrent(session)
          ? session
          : null;
      if (
        !activeEventName ||
        !activeEventDate ||
        (kind !== "simple-hall-definition" && !currentMapTabName)
      )
        return null;
      return {
        sessionId: "",
        eventName: activeEventName,
        eventGeneration: 0,
        day: activeEventDate,
        mapKey:
          kind === "simple-hall-definition"
            ? getMaplessKey(activeEventDate)
            : currentMapTabName!,
        editorKind: kind,
      };
    },
    [
      activeEventDate,
      activeEventName,
      currentMapTabName,
      sessionIsCurrent,
      state.editorSession,
    ],
  );

  // 保存されたかどうかを返す。保存は、アプリの確認（所属・配置の変更の確認など）で取り消される
  // ことがある。パネルは、保存されたときだけ閉じる（閉じると、編集した内容が消えるため）。
  const handleUpdateBlocks = useCallback(
    async (
      blocks: BlockDefinition[],
      supplied?: MapEditorSession,
    ): Promise<boolean> => {
      const session = resolveEditorSession("block-definition", supplied);
      if (!session || !isMapTab || !currentMapData) return false;
      const eventMaps = recordEntry(mapData, session.eventName);
      const source = eventMaps?.[session.mapKey];
      if (!source) return false;
      try {
        await commitApplicationSnapshotPatch(
          {
            mapData: {
              ...mapData,
              [session.eventName]: {
                ...eventMaps,
                [session.mapKey]: { ...source, blocks },
              },
            },
          },
          undefined,
          undefined,
          (snapshot) => {
            if (session.sessionId && !sessionIsCurrent(session))
              throw new Error(
                "地図編集の対象が変更されました。編集を開き直してください。",
              );
            if (
              !recordEntry(snapshot.mapData, session.eventName)?.[
                session.mapKey
              ]
            )
              throw new Error(
                "地図編集の保存先が見つかりません。編集を開き直してください。",
              );
          },
        );
        return true;
      } catch {
        // 取消と、保存の失敗。失敗の知らせは、保存の側が出す。
        return false;
      }
    },
    [
      commitApplicationSnapshotPatch,
      currentMapData,
      isMapTab,
      mapData,
      resolveEditorSession,
      sessionIsCurrent,
    ],
  );

  const writeHalls = useCallback(
    async (
      kind: "hall-definition" | "simple-hall-definition",
      halls: HallDefinition[],
      targetDates: string[],
      supplied?: MapEditorSession,
      writeSource = true,
    ): Promise<HallWriteResult> => {
      const session = resolveEditorSession(kind, supplied);
      if (!session || editorWritePending.current)
        return { status: "cancelled" };
      const { eventName, day, mapKey } = session;
      const maplessKey = getMaplessKey(day);
      const { polygonHalls, maplessHalls } =
        kind === "simple-hall-definition"
          ? { polygonHalls: [], maplessHalls: halls }
          : splitHallsForStorage(halls);
      // Source and destinations belong to a single existing atomic mutation.
      let definitions = !writeSource
        ? hallDefinitions
        : kind === "simple-hall-definition"
          ? updateMaplessHallDefinitions({
              previous: hallDefinitions,
              eventName,
              maplessKey,
              halls: maplessHalls,
            })
          : updateHallDefinitionsForHalls({
              previous: hallDefinitions,
              eventName,
              mapTabName: mapKey,
              maplessKey,
              polygonHalls,
              maplessHalls,
            });
      let routes = !writeSource
        ? hallRouteSettings
        : kind === "simple-hall-definition"
          ? updateMaplessHallRouteSettings({
              previous: hallRouteSettings,
              eventName,
              maplessKey,
              halls: maplessHalls,
            })
          : updateHallRouteSettingsForHalls({
              previous: hallRouteSettings,
              eventName,
              mapTabName: mapKey,
              maplessKey,
              polygonHalls,
              maplessHalls,
            });
      const sourceKey = kind === "simple-hall-definition" ? maplessKey : mapKey;
      const routeDays: Record<string, string[]> = { [sourceKey]: [day] };
      if (kind === "hall-definition") routeDays[maplessKey] = [day];
      const targets = new Map<string, string[]>();
      const sourceMapTargetDays: string[] = [];
      for (const date of new Set(targetDates)) {
        const key =
          kind === "simple-hall-definition"
            ? getMaplessKey(date)
            : getMapTabForDate(date);
        if (!key) continue;
        (routeDays[key] ??= []).push(
          ...(routeDays[key]?.includes(date) ? [] : [date]),
        );
        if (key === sourceKey) {
          if (kind === "hall-definition" && date !== day)
            sourceMapTargetDays.push(date);
          continue;
        }
        const dates = targets.get(key) ?? [];
        dates.push(date);
        targets.set(key, dates);
      }
      // Allocate once per storage destination, before coordinator re-planning/CAS retries.
      const clones = cloneHallsForDates(
        kind === "simple-hall-definition" ? maplessHalls : polygonHalls,
        [...targets.keys()],
      );
      if (clones.size) {
        definitions = {
          ...definitions,
          [eventName]: { ...recordEntry(definitions, eventName) },
        };
        routes = {
          ...routes,
          [eventName]: { ...recordEntry(routes, eventName) },
        };
        const sourceSettings =
          recordEntry(routes, eventName)?.[sourceKey] ??
          emptyHallRouteSettings();
        for (const [key, clone] of clones) {
          definitions[eventName][key] = clone.halls;
          routes[eventName][key] = remapHallRouteSettings(
            sourceSettings,
            clone.idMap,
          );
        }
      }
      editorWritePending.current = true;
      let committed = false;
      try {
        await commitApplicationSnapshotPatch(
          { hallDefinitions: definitions, hallRouteSettings: routes },
          undefined,
          {
            routeDays: { [eventName]: routeDays },
            ...(kind === "hall-definition" && clones.size
              ? { polygonHallSyncTargets: { [eventName]: [...clones.keys()] } }
              : {}),
            ...(sourceMapTargetDays.length
              ? {
                  polygonHallSyncTargetDays: {
                    [eventName]: { [sourceKey]: sourceMapTargetDays },
                  },
                }
              : {}),
          },
          (snapshot) => {
            if (session.sessionId && !sessionIsCurrent(session))
              throw new Error(
                "地図編集の対象が変更されました。編集を開き直してください。",
              );
            if (
              !recordEntry(snapshot.eventLists, eventName) ||
              (kind === "hall-definition" &&
                !recordEntry(snapshot.mapData, eventName)?.[mapKey])
            )
              throw new Error(
                "地図編集の保存先が見つかりません。編集を開き直してください。",
              );
          },
        );
        committed = true;
        const snapshot = readCommittedSnapshot();
        return {
          status: "saved",
          sessionId: session.sessionId,
          committedHalls: getCommittedEditorHalls(
            snapshot.hallDefinitions as HallDefinitionsStore,
            session,
          ),
        };
      } catch (error) {
        if (
          error instanceof Error &&
          (error.name === "MutationCancelled" ||
            error.name === "MutationCancelledError")
        )
          return { status: "cancelled" };
        if (committed) {
          const failure = new CommittedStateApplyError(error);
          effects.onCommittedFailure?.(failure);
          throw failure;
        }
        throw error;
      } finally {
        editorWritePending.current = false;
      }
    },
    [
      commitApplicationSnapshotPatch,
      getMapTabForDate,
      hallDefinitions,
      hallRouteSettings,
      effects,
      readCommittedSnapshot,
      resolveEditorSession,
      sessionIsCurrent,
    ],
  );

  const handleUpdateHalls = useCallback(
    (halls: HallDefinition[], session?: MapEditorSession) =>
      writeHalls("hall-definition", halls, [], session),
    [writeHalls],
  );
  const handleUpdateMaplessHalls = useCallback(
    (halls: HallDefinition[], session?: MapEditorSession) =>
      writeHalls("simple-hall-definition", halls, [], session),
    [writeHalls],
  );
  const handleSyncMaplessHallsToOtherDates = useCallback(
    (
      targetDates: string[],
      halls?: HallDefinition[],
      session?: MapEditorSession,
    ) =>
      writeHalls(
        "simple-hall-definition",
        halls ??
          recordEntry(hallDefinitions, activeEventName ?? "")?.[
            getMaplessKey(activeEventDate)
          ] ??
          [],
        targetDates,
        session,
        halls !== undefined,
      ),
    [activeEventDate, activeEventName, hallDefinitions, writeHalls],
  );
  const handleSyncPolygonHallsToOtherDates = useCallback(
    (
      targetDates: string[],
      halls?: HallDefinition[],
      session?: MapEditorSession,
    ) =>
      writeHalls(
        "hall-definition",
        halls ??
          recordEntry(hallDefinitions, activeEventName ?? "")?.[
            currentMapTabName ?? ""
          ] ??
          [],
        targetDates,
        session,
        halls !== undefined,
      ),
    [activeEventName, currentMapTabName, hallDefinitions, writeHalls],
  );
  const handleStartVertexSelection = useCallback(
    (editingData?: unknown): void => {
      const session = state.editorSession ?? undefined;
      if (!sessionIsCurrent(session)) return;
      startVertexSelection({
        clickedVertices: [],
        editingData,
        ...(session ? { session } : {}),
      });
    },
    [sessionIsCurrent, startVertexSelection, state.editorSession],
  );

  const handleConfirmVertexSelection = useCallback((): void => {
    if (vertexSelectionMode && sessionIsCurrent(vertexSelectionMode.session)) {
      const { clickedVertices } = vertexSelectionMode;
      finishVertexSelection({
        // クリック順で線が交差しなければその順のまま保存し、交差する場合だけ並べ替える。
        vertices: hasSelfIntersection(clickedVertices)
          ? sortMapEditorVerticesNonCrossing(clickedVertices)
          : [...clickedVertices],
        editingData: vertexSelectionMode.editingData,
        ...(vertexSelectionMode.session
          ? { session: vertexSelectionMode.session }
          : {}),
      });
      return;
    }
    if (!vertexSelectionMode || sessionIsCurrent(vertexSelectionMode.session))
      finishVertexSelection(null);
  }, [finishVertexSelection, sessionIsCurrent, vertexSelectionMode]);

  const handleCancelVertexSelection = useCallback((): void => {
    if (
      vertexSelectionMode?.editingData &&
      sessionIsCurrent(vertexSelectionMode.session)
    ) {
      finishVertexSelection({
        vertices: [],
        editingData: vertexSelectionMode.editingData,
        ...(vertexSelectionMode.session
          ? { session: vertexSelectionMode.session }
          : {}),
      });
      return;
    }
    if (!vertexSelectionMode || sessionIsCurrent(vertexSelectionMode.session))
      finishVertexSelection(null);
  }, [finishVertexSelection, sessionIsCurrent, vertexSelectionMode]);

  const handleUndoVertexSelection = useCallback((): void => {
    if (!vertexSelectionMode || !sessionIsCurrent(vertexSelectionMode.session))
      return;
    const last = vertexSelectionMode.clickedVertices.at(-1);
    // 選択済みの頂点をもう一度選ぶと外れるので、最後の頂点で同じ操作をする。
    if (last) toggleVertexSelection({ row: last.row, col: last.col });
  }, [sessionIsCurrent, toggleVertexSelection, vertexSelectionMode]);

  useEffect(() => {
    const handleMapCellClickForVertex = (event: Event): void => {
      if (
        !vertexSelectionMode ||
        !sessionIsCurrent(vertexSelectionMode.session)
      )
        return;
      const { row, col } = (event as CustomEvent<{ row: number; col: number }>)
        .detail;
      toggleVertexSelection({ row, col });
    };

    selectionEventTarget.addEventListener(
      MAP_CELL_CLICK_EVENT,
      handleMapCellClickForVertex,
    );
    return () => {
      selectionEventTarget.removeEventListener(
        MAP_CELL_CLICK_EVENT,
        handleMapCellClickForVertex,
      );
    };
  }, [
    selectionEventTarget,
    sessionIsCurrent,
    toggleVertexSelection,
    vertexSelectionMode,
  ]);

  const handleStartCellSelection = useCallback(
    (type: CellSelectionType, editingData: EditingBlockData): void => {
      const session = state.editorSession ?? undefined;
      if (
        !sessionIsCurrent(session) ||
        (session && editingData.sessionId !== session.sessionId)
      )
        return;
      startCellSelection({
        ...(session ? { session } : {}),
        type,
        clickedCells: [],
        editingBlockData: editingData,
        selectionRequestKey: editingData.selectionRequestKey,
      });
    },
    [sessionIsCurrent, startCellSelection, state.editorSession],
  );

  const handleConfirmCellSelection = useCallback((): void => {
    if (!cellSelectionMode || !sessionIsCurrent(cellSelectionMode.session))
      return;
    finishCellSelection(
      {
        type: cellSelectionMode.type,
        cells: cellSelectionMode.clickedCells,
        editingData: cellSelectionMode.editingBlockData,
        selectionRequestKey: cellSelectionMode.selectionRequestKey,
        ...(cellSelectionMode.session
          ? { session: cellSelectionMode.session }
          : {}),
      },
      cellSelectionMode.selectionRequestKey,
    );
  }, [cellSelectionMode, finishCellSelection, sessionIsCurrent]);

  const handleCancelCellSelection = useCallback((): void => {
    if (!cellSelectionMode || !sessionIsCurrent(cellSelectionMode.session))
      return;
    finishCellSelection(
      cellSelectionMode.editingBlockData
        ? {
            type: "cancelled",
            cells: [],
            editingData: cellSelectionMode.editingBlockData,
            selectionRequestKey: cellSelectionMode.selectionRequestKey,
            ...(cellSelectionMode.session
              ? { session: cellSelectionMode.session }
              : {}),
          }
        : null,
      cellSelectionMode.selectionRequestKey,
    );
  }, [cellSelectionMode, finishCellSelection, sessionIsCurrent]);

  useEffect(() => {
    const handleMapCellClick = (event: Event): void => {
      if (!cellSelectionMode || !sessionIsCurrent(cellSelectionMode.session))
        return;
      const { row, col } = (event as CustomEvent<{ row: number; col: number }>)
        .detail;
      toggleCellSelection({ row, col });
    };

    selectionEventTarget.addEventListener(
      MAP_CELL_CLICK_EVENT,
      handleMapCellClick,
    );
    return () => {
      selectionEventTarget.removeEventListener(
        MAP_CELL_CLICK_EVENT,
        handleMapCellClick,
      );
    };
  }, [
    cellSelectionMode,
    selectionEventTarget,
    sessionIsCurrent,
    toggleCellSelection,
  ]);

  return {
    isEditorWritePending,
    handleAddToExecuteListFromMap,
    handleAddToExecuteListFromMapAtPosition,
    handleRemoveFromExecuteListFromMap,
    handleBatchAddToExecuteListFromMap,
    handleBatchAddToExecuteListFromMapAtPosition,
    handleBatchRemoveFromExecuteListFromMap,
    handleAddNewItemFromMap,
    handleAddItemFromFocusMode,
    handleMoveToFirstFromMap,
    handleMoveToLastFromMap,
    handleUpdateItemPriority,
    handleUpdateItemPriorityFromEdit,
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
  };
};

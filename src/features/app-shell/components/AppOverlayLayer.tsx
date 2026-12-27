import { useModalDialogBehavior } from "../../../hooks/useModalDialogBehavior";
import { recordEntry } from "../../../utils/ownRecord";
import type { HallSelectionIntent } from "../../../types/consistency";
import type { ItemMembershipPreview } from "../../consistency/domain/itemEdit";
import { applyChangedFields } from "../../consistency/domain/mutations";
import React, { useId } from "react";
import MapSelectionPopup, {
  mapSelectionGhostButtonClass,
  mapSelectionPrimaryButtonClass,
  mapSelectionToggleButtonClass,
} from "./MapSelectionPopup";
import DeleteConfirmationModal from "../../../components/DeleteConfirmationModal";
import { ItemEditDialog } from "../../../components/ItemEditDialog";
import UpdateConfirmationModal from "../../../components/UpdateConfirmationModal";
import UrlUpdateDialog from "../../../components/UrlUpdateDialog";
import EventRenameDialog from "../../../components/EventRenameDialog";
import ExportOptionsDialog from "../../../components/ExportOptionsDialog";
import BulkActionControls from "../../../components/BulkActionControls";
import SummaryBar from "../../../components/SummaryBar";
import { StatusSlotFooterCover } from "../statusSlots";
import VisitListPanel from "../../../components/VisitListPanel";
import {
  BlockDefinitionPanel,
  HallDefinitionPanel,
  HallOrderPanel,
  SimpleHallDefinitionPanel,
  MapImportDialog,
} from "../../../components/map";
import type { AppOverlayCommands } from "../../../app/state/useAppOverlayController";
import type { AppOverlayReadModel } from "../../../app/state/appOverlayState";
import {
  formatMovePlanCount,
  type MovePlan,
} from "../../lists/domain/movePlan";
import type {
  BulkSortDirection,
  LayoutMode,
  VertexGuideOptions,
} from "../types";
import type {
  EventMetadata,
  ShoppingItem,
  ViewMode,
} from "../../../types/item";
import type {
  HallDefinition,
  HallRouteSettings,
  MapDataStore,
} from "../../../types/map";
import SharingDeleteNote, {
  SharingDeleteCountNote,
} from "../../sharing/components/SharingDeleteNote";
import { SharingHandoffGiveButton } from "../../sharing/components/SharingHandoffMark";

// 共有を無効にした版には、共有の入口を出さない。
const SHARING_UI_ENABLED = import.meta.env.VITE_SHARING_ENABLED === "true";

type PriorityLevel = "none" | "priority" | "highest";
type DeleteConfirmationModalProps = React.ComponentProps<
  typeof DeleteConfirmationModal
>;
type UpdateConfirmationModalProps = React.ComponentProps<
  typeof UpdateConfirmationModal
>;
type EventRenameDialogProps = React.ComponentProps<typeof EventRenameDialog>;
type ExportOptionsDialogProps = React.ComponentProps<
  typeof ExportOptionsDialog
>;
type BlockDefinitionPanelProps = React.ComponentProps<
  typeof BlockDefinitionPanel
>;
type HallDefinitionPanelProps = React.ComponentProps<
  typeof HallDefinitionPanel
>;
type SimpleHallDefinitionPanelProps = React.ComponentProps<
  typeof SimpleHallDefinitionPanel
>;
type HallOrderPanelProps = React.ComponentProps<typeof HallOrderPanel>;
type VisitListPanelProps = React.ComponentProps<typeof VisitListPanel>;
type MapImportDialogProps = React.ComponentProps<typeof MapImportDialog>;

type AppOverlayLayerFields = {
  items: ShoppingItem[];
  isEventUpdateSaving?: boolean;
  saveItemEdit?: (
    baseline: ShoppingItem,
    edited: ShoppingItem,
    selection: HallSelectionIntent,
  ) => Promise<void>;
  previewItemEdit?: (
    baseline: ShoppingItem,
    edited: ShoppingItem,
    selection: HallSelectionIntent,
  ) => ItemMembershipPreview;
  getHallsForDate: (eventDate: string) => HallDefinition[];
  handleUpdateItem: (item: ShoppingItem) => void;
  handleUpdateHallOrderForPriorityChangeFromEdit: (
    itemId: string,
    newPriorityLevel: PriorityLevel,
    oldPriorityLevel: PriorityLevel,
  ) => void;
  handleConfirmDelete: DeleteConfirmationModalProps["onConfirm"];
  handleConfirmUpdate: UpdateConfirmationModalProps["onConfirm"];
  handleCancelUpdate: (updateOperationId?: string) => void;
  eventMetadata: Record<string, EventMetadata>;
  updateOperationId?: string;
  updateUrlDraft?: {
    readonly operationId: string;
    readonly eventName: string;
    readonly url: string;
    readonly sheetName: string;
  };
  handleUrlUpdate: (
    url: string,
    sheetName: string,
    updateOperationId?: string,
  ) => void;
  handleUrlUpdateCancel?: (updateOperationId?: string) => boolean | void;
  onShowEventList: () => void;
  handleConfirmRename: EventRenameDialogProps["onConfirm"];
  handleConfirmExport: ExportOptionsDialogProps["onExport"];
  previewEventExport?: ExportOptionsDialogProps["previewManifest"];
  mapData: MapDataStore;
  currentMapData: BlockDefinitionPanelProps["mapData"] | null;
  handleUpdateBlocks: BlockDefinitionPanelProps["onUpdateBlocks"];
  handleStartCellSelection: BlockDefinitionPanelProps["onStartCellSelection"];
  handleConfirmCellSelection: () => void;
  handleCancelCellSelection: () => void;
  currentMaplessHalls: HallDefinition[];
  handleUpdateMaplessHalls: SimpleHallDefinitionPanelProps["onUpdateHalls"];
  allBlocksForHallDefinition: string[];
  eventDates: string[];
  activeEventDate: string;
  handleSyncMaplessHallsToOtherDates: NonNullable<
    SimpleHallDefinitionPanelProps["onSyncToOtherDates"]
  >;
  globalHallOrderHalls: HallDefinition[];
  globalHallOrderRouteSettings: HallRouteSettings;
  handleUpdateGlobalHallRouteSettings: HallOrderPanelProps["onUpdateHallRouteSettings"];
  getGlobalHallItemCount: HallOrderPanelProps["getItemCountInHall"];
  handleReorderExecuteListByHallOrder: NonNullable<
    HallOrderPanelProps["onReorderExecuteList"]
  >;
  currentHalls: HallDefinition[];
  handleUpdateHalls: HallDefinitionPanelProps["onUpdateHalls"];
  handleStartVertexSelection: HallDefinitionPanelProps["onStartVertexSelection"];
  mapTabDates: string[];
  handleSyncPolygonHallsToOtherDates: NonNullable<
    HallDefinitionPanelProps["onSyncToOtherDates"]
  >;
  handleVisitListClose: VisitListPanelProps["onClose"];
  visitListItems: ShoppingItem[];
  visitListHistoryVersion?: number;
  handleVisitListOrderUpdate: VisitListPanelProps["onUpdateOrder"];
  visitListHallOrder: string[];
  layoutMode: LayoutMode;
  handleHighlightMapCell: VisitListPanelProps["onHighlightCell"];
  handleClearMapCellHighlight: VisitListPanelProps["onClearHighlight"];
  handleVisitListConfirm: VisitListPanelProps["onConfirm"];
  handleVisitListCancel: VisitListPanelProps["onCancel"];
  handleUpdateItemPriority: NonNullable<
    VisitListPanelProps["onUpdateItemPriority"]
  >;
  handleVisitListDialogCancel: () => void;
  handleVisitListDialogConfirm: () => void;
  vertexGuideOptions: VertexGuideOptions;
  setVertexGuideOptions: React.Dispatch<
    React.SetStateAction<VertexGuideOptions>
  >;
  handleConfirmVertexSelection: () => void;
  handleCancelVertexSelection: () => void;
  handleUndoVertexSelection: () => void;
  mapFileInputRef: React.RefObject<HTMLInputElement>;
  handleMapFileChange: (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => void | Promise<void>;
  mapImportRequestPending?: boolean;
  canCancelMapImport?: boolean;
  mapImportSavedSettings: MapImportDialogProps["savedSettings"];
  handleMapImportConfirm: MapImportDialogProps["onImport"];
  handleMapImportClose: MapImportDialogProps["onClose"];
  xlsxExecutionPort: MapImportDialogProps["xlsxExecutionPort"];
  exportFileInputRef: React.RefObject<HTMLInputElement>;
  handleExportFileImport: (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => void | Promise<void>;
  activeEventName: string | null;
  mainContentVisible: boolean;
  /** A map is on the screen in place of the list of the day. */
  isMapTab: boolean;
  currentMode: ViewMode;
  visibleItems: ShoppingItem[];
  showHeaderBar: boolean;
  sortDisplayLabel: string;
  handleSortToggle: () => void;
  selectedItemIds: Set<string>;
  handleBulkSort: (direction: BulkSortDirection) => void;
  handleClearSelection: () => void;
  showMoveButtons: boolean;
  hasCandidateSelection: boolean;
  candidateMovePlan: MovePlan;
  handleMoveToExecuteColumn: (itemIds: string[]) => void;
  hasExecuteSelection: boolean;
  executeMovePlan: MovePlan;
  handleRemoveFromExecuteColumn: (itemIds: string[]) => void;
};

export type AppOverlayLayerModel = {
  readonly item: Pick<AppOverlayLayerFields, "items" | "isEventUpdateSaving">;
  readonly event: Pick<
    AppOverlayLayerFields,
    | "activeEventDate"
    | "activeEventName"
    | "eventDates"
    | "eventMetadata"
    | "updateOperationId"
    | "updateUrlDraft"
  >;
  readonly mapEditor: Pick<
    AppOverlayLayerFields,
    | "allBlocksForHallDefinition"
    | "currentHalls"
    | "currentMapData"
    | "currentMaplessHalls"
    | "getGlobalHallItemCount"
    | "getHallsForDate"
    | "globalHallOrderHalls"
    | "globalHallOrderRouteSettings"
    | "mapData"
    | "mapTabDates"
    | "vertexGuideOptions"
  >;
  readonly visitList: Pick<
    AppOverlayLayerFields,
    | "layoutMode"
    | "visitListHallOrder"
    | "visitListItems"
    | "visitListHistoryVersion"
  >;
  readonly imports: Pick<
    AppOverlayLayerFields,
    | "exportFileInputRef"
    | "mapFileInputRef"
    | "mapImportSavedSettings"
    | "mapImportRequestPending"
    | "canCancelMapImport"
  >;
  readonly list: Pick<
    AppOverlayLayerFields,
    | "candidateMovePlan"
    | "currentMode"
    | "executeMovePlan"
    | "hasCandidateSelection"
    | "hasExecuteSelection"
    | "isMapTab"
    | "mainContentVisible"
    | "selectedItemIds"
    | "showHeaderBar"
    | "showMoveButtons"
    | "sortDisplayLabel"
    | "visibleItems"
  >;
};

export type AppOverlayLayerActions = {
  readonly item: Pick<
    AppOverlayLayerFields,
    | "handleCancelUpdate"
    | "handleConfirmDelete"
    | "handleConfirmUpdate"
    | "handleUpdateHallOrderForPriorityChangeFromEdit"
    | "handleUpdateItem"
    | "saveItemEdit"
    | "previewItemEdit"
  >;
  readonly event: Pick<
    AppOverlayLayerFields,
    | "handleConfirmExport"
    | "previewEventExport"
    | "handleConfirmRename"
    | "handleUrlUpdate"
    | "handleUrlUpdateCancel"
    | "onShowEventList"
  >;
  readonly mapEditor: Pick<
    AppOverlayLayerFields,
    | "handleCancelCellSelection"
    | "handleCancelVertexSelection"
    | "handleConfirmCellSelection"
    | "handleConfirmVertexSelection"
    | "handleUndoVertexSelection"
    | "handleReorderExecuteListByHallOrder"
    | "handleStartCellSelection"
    | "handleStartVertexSelection"
    | "handleSyncMaplessHallsToOtherDates"
    | "handleSyncPolygonHallsToOtherDates"
    | "handleUpdateBlocks"
    | "handleUpdateGlobalHallRouteSettings"
    | "handleUpdateHalls"
    | "handleUpdateMaplessHalls"
    | "setVertexGuideOptions"
  >;
  readonly visitList: Pick<
    AppOverlayLayerFields,
    | "handleClearMapCellHighlight"
    | "handleHighlightMapCell"
    | "handleUpdateItemPriority"
    | "handleVisitListCancel"
    | "handleVisitListClose"
    | "handleVisitListConfirm"
    | "handleVisitListDialogCancel"
    | "handleVisitListDialogConfirm"
    | "handleVisitListOrderUpdate"
  >;
  readonly imports: Pick<
    AppOverlayLayerFields,
    | "handleExportFileImport"
    | "handleMapFileChange"
    | "handleMapImportClose"
    | "handleMapImportConfirm"
    | "xlsxExecutionPort"
  >;
  readonly list: Pick<
    AppOverlayLayerFields,
    | "handleBulkSort"
    | "handleClearSelection"
    | "handleMoveToExecuteColumn"
    | "handleRemoveFromExecuteColumn"
    | "handleSortToggle"
  >;
};

export type AppOverlayLayerProps = {
  readonly overlay: AppOverlayReadModel;
  readonly overlayCommands: AppOverlayCommands;
  readonly model: AppOverlayLayerModel;
  readonly actions: AppOverlayLayerActions;
};

const AppOverlayLayer: React.FC<AppOverlayLayerProps> = ({
  overlay,
  overlayCommands,
  model,
  actions,
}) => {
  const {
    item: { items, isEventUpdateSaving },
    event: {
      activeEventDate,
      activeEventName,
      eventDates,
      eventMetadata,
      updateOperationId,
      updateUrlDraft,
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
      layoutMode,
      visitListHallOrder,
      visitListItems,
      visitListHistoryVersion,
    },
    imports: {
      exportFileInputRef,
      mapFileInputRef,
      mapImportSavedSettings,
      mapImportRequestPending,
      canCancelMapImport,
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
  } = model;
  const {
    item: {
      handleCancelUpdate,
      handleConfirmDelete,
      handleConfirmUpdate,
      handleUpdateItem,
      saveItemEdit,
      previewItemEdit,
    },
    event: {
      handleConfirmExport,
      previewEventExport,
      handleConfirmRename,
      handleUrlUpdate,
      handleUrlUpdateCancel,
      onShowEventList,
    },
    mapEditor: {
      handleCancelCellSelection,
      handleCancelVertexSelection,
      handleConfirmCellSelection,
      handleConfirmVertexSelection,
      handleUndoVertexSelection,
      handleReorderExecuteListByHallOrder,
      handleStartCellSelection,
      handleStartVertexSelection,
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
      xlsxExecutionPort,
    },
    list: {
      handleBulkSort,
      handleClearSelection,
      handleMoveToExecuteColumn,
      handleRemoveFromExecuteColumn,
      handleSortToggle,
    },
  } = actions;
  const {
    editDialogItem,
    itemToDelete,
    pendingEventUpdate,
    showUrlUpdateDialog,
    pendingUpdateEventName,
    showRenameDialog,
    eventToRename,
    showExportOptions,
    exportEventName,
    blockDefinitionMode,
    pendingCellSelection,
    cellSelectionMode,
    simpleHallDefinitionMode,
    globalHallOrderPanelOpen,
    hallDefinitionMode,
    pendingVertexSelection,
    visitListPanelOpen,
    visitListPanelMapTab,
    visitListHasUnsavedChanges,
    showVisitListConfirmDialog,
    vertexSelectionMode,
    mapImportDialogOpen,
    mapImportPendingFile,
    mapImportPendingEventName,
    smartInsertToast,
    smartInsertToastType,
  } = overlay;
  const {
    item: itemOverlayCommands,
    event: eventOverlayCommands,
    mapEditor: mapEditorOverlayCommands,
  } = overlayCommands;
  const visitListConfirmTitleId = useId();
  const {
    dialogRef: visitListConfirmRef,
    onDialogKeyDown: onVisitListConfirmKeyDown,
  } = useModalDialogBehavior({
    isOpen: showVisitListConfirmDialog,
    containExternalFocus: true,
    onEscape: () => {
      // Discarding the visit draft requires the explicit discard button.
    },
  });

  return (
    <>
      {editDialogItem && (
        <ItemEditDialog
          item={editDialogItem}
          allItems={items}
          halls={getHallsForDate(editDialogItem.eventDate)}
          previewMembership={
            previewItemEdit
              ? (edited, intent) =>
                  previewItemEdit(editDialogItem, edited, intent)
              : undefined
          }
          onSave={async (updatedItem, intent) => {
            if (saveItemEdit)
              await saveItemEdit(editDialogItem, updatedItem, intent);
            else {
              const latest = items.find((item) => item.id === updatedItem.id);
              if (!latest) return;
              handleUpdateItem(
                applyChangedFields(
                  editDialogItem,
                  updatedItem,
                  latest,
                ) as ShoppingItem,
              );
            }
            itemOverlayCommands.confirm();
          }}
          onPriorityChange={() => {
            /* no-op: priority 変更は onSave 内で統合処理済み。新しい優先の
               グループがホール順へ入る位置も、保存の共通の処理が、訪問リストと
               同じ規則（newHallGroupIndex）で決める。 */
          }}
          onClose={itemOverlayCommands.close}
        />
      )}

      {itemToDelete && (
        <DeleteConfirmationModal
          item={itemToDelete}
          note={
            SHARING_UI_ENABLED ? (
              <SharingDeleteNote itemId={itemToDelete.id} />
            ) : undefined
          }
          onConfirm={handleConfirmDelete}
          onCancel={itemOverlayCommands.close}
        />
      )}

      {pendingEventUpdate && (
        <UpdateConfirmationModal
          key={
            pendingEventUpdate.updateOperationId ?? pendingEventUpdate.eventName
          }
          eventName={pendingEventUpdate.eventName}
          isSaving={isEventUpdateSaving}
          duplicateItemCount={pendingEventUpdate.diff.duplicateItemCount}
          matching={pendingEventUpdate.diff.matching}
          csvReview={pendingEventUpdate.diff.csvReview}
          sheetImport={pendingEventUpdate.diff.sheetImport}
          itemsToDelete={pendingEventUpdate.diff.itemsToDelete}
          itemsToUpdate={pendingEventUpdate.diff.itemsToUpdate}
          itemsToAdd={pendingEventUpdate.diff.itemsToAdd}
          protectedFromDelete={pendingEventUpdate.diff.protectedFromDelete}
          protectedFromUpdate={pendingEventUpdate.diff.protectedFromUpdate}
          quantityWarnings={pendingEventUpdate.diff.quantityWarnings}
          pendingPurchasedQuantityChanges={
            pendingEventUpdate.diff.pendingPurchasedQuantityChanges
          }
          limitedPurchaseQuantityConflicts={
            pendingEventUpdate.diff.limitedPurchaseQuantityConflicts
          }
          nextSource={
            pendingEventUpdate.kind === "source-switch"
              ? pendingEventUpdate.nextSource
              : undefined
          }
          deleteNote={
            SHARING_UI_ENABLED ? (
              <SharingDeleteCountNote
                eventName={pendingEventUpdate.eventName}
                itemIds={pendingEventUpdate.diff.itemsToDelete.map(
                  (item) => item.id,
                )}
              />
            ) : undefined
          }
          onConfirm={handleConfirmUpdate}
          onCancel={() =>
            handleCancelUpdate(pendingEventUpdate.updateOperationId)
          }
        />
      )}

      {showUrlUpdateDialog && (
        <UrlUpdateDialog
          key={updateOperationId ?? pendingUpdateEventName ?? "url-update"}
          currentUrl={
            updateUrlDraft?.operationId === updateOperationId &&
            updateUrlDraft?.eventName === pendingUpdateEventName
              ? updateUrlDraft.url
              : pendingUpdateEventName
                ? recordEntry(eventMetadata, pendingUpdateEventName)
                    ?.spreadsheetUrl || ""
                : ""
          }
          currentSheetName={
            updateUrlDraft?.operationId === updateOperationId &&
            updateUrlDraft?.eventName === pendingUpdateEventName
              ? updateUrlDraft.sheetName
              : pendingUpdateEventName
                ? recordEntry(eventMetadata, pendingUpdateEventName)
                    ?.spreadsheetSheetName || ""
                : ""
          }
          onConfirm={(url, sheetName) =>
            handleUrlUpdate(url, sheetName, updateOperationId)
          }
          onCancel={() => {
            const cancelled = handleUrlUpdateCancel
              ? handleUrlUpdateCancel(updateOperationId)
              : handleCancelUpdate(updateOperationId);
            if (cancelled !== false) onShowEventList();
          }}
        />
      )}

      {showRenameDialog && eventToRename && (
        <EventRenameDialog
          currentName={eventToRename}
          onConfirm={handleConfirmRename}
          onCancel={() => eventOverlayCommands.close()}
        />
      )}

      {showExportOptions && exportEventName && (
        <ExportOptionsDialog
          isOpen={showExportOptions}
          onClose={() => eventOverlayCommands.close()}
          onExport={handleConfirmExport}
          previewManifest={previewEventExport}
          hasMapData={
            !!(
              exportEventName &&
              recordEntry(mapData, exportEventName) &&
              Object.keys(recordEntry(mapData, exportEventName)).length > 0
            )
          }
        />
      )}

      {blockDefinitionMode && currentMapData && (
        <BlockDefinitionPanel
          key={overlay.mapEditorSession?.sessionId}
          session={overlay.mapEditorSession ?? undefined}
          isOpen={blockDefinitionMode}
          onClose={mapEditorOverlayCommands.close}
          mapData={currentMapData}
          onUpdateBlocks={handleUpdateBlocks}
          onStartCellSelection={handleStartCellSelection}
          pendingCellSelection={pendingCellSelection}
          onClearPendingCellSelection={
            mapEditorOverlayCommands.clearPendingCellSelection
          }
        />
      )}

      {cellSelectionMode && (
        <MapSelectionPopup
          label="ブロック範囲選択"
          heading={(() => {
            const data = cellSelectionMode.editingBlockData as
              | { block?: { name?: string } }
              | undefined;
            const name = data?.block?.name?.trim();
            return name ? `「${name}」設定中` : "「名称不明ブロック」設定中";
          })()}
          status={
            cellSelectionMode.type === "rangeStart"
              ? `対角の2セルをクリック (${cellSelectionMode.clickedCells.length}/2)`
              : cellSelectionMode.type === "individual"
                ? `対象セルをクリック (${cellSelectionMode.clickedCells.length}セル選択中)`
                : `セルをクリックして角を選択 (${cellSelectionMode.clickedCells.length}/4)`
          }
          detail={
            cellSelectionMode.clickedCells.length > 0
              ? `選択: ${cellSelectionMode.clickedCells
                  .map((c) => `(${c.row},${c.col})`)
                  .join(", ")}`
              : "マーカーをクリックで選択解除"
          }
        >
          <button
            type="button"
            onClick={handleCancelCellSelection}
            className={mapSelectionGhostButtonClass}
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleConfirmCellSelection}
            disabled={
              ((cellSelectionMode.type === "corner" ||
                cellSelectionMode.type === "multiCorner") &&
                cellSelectionMode.clickedCells.length < 4) ||
              (cellSelectionMode.type === "rangeStart" &&
                cellSelectionMode.clickedCells.length < 2) ||
              (cellSelectionMode.type === "individual" &&
                cellSelectionMode.clickedCells.length === 0)
            }
            className={mapSelectionPrimaryButtonClass}
          >
            選択を確定
          </button>
        </MapSelectionPopup>
      )}

      {simpleHallDefinitionMode && (
        <SimpleHallDefinitionPanel
          key={overlay.mapEditorSession?.sessionId}
          session={overlay.mapEditorSession ?? undefined}
          isOpen={simpleHallDefinitionMode}
          onClose={mapEditorOverlayCommands.close}
          halls={currentMaplessHalls}
          onUpdateHalls={handleUpdateMaplessHalls}
          availableBlocks={allBlocksForHallDefinition}
          eventDates={eventDates}
          activeEventDate={activeEventDate}
          onSyncToOtherDates={handleSyncMaplessHallsToOtherDates}
        />
      )}

      {globalHallOrderPanelOpen && (
        <HallOrderPanel
          isOpen={globalHallOrderPanelOpen}
          onClose={mapEditorOverlayCommands.close}
          halls={globalHallOrderHalls}
          hallRouteSettings={globalHallOrderRouteSettings}
          onUpdateHallRouteSettings={handleUpdateGlobalHallRouteSettings}
          getItemCountInHall={getGlobalHallItemCount}
          onReorderExecuteList={handleReorderExecuteListByHallOrder}
        />
      )}

      {hallDefinitionMode && currentMapData && (
        <HallDefinitionPanel
          key={overlay.mapEditorSession?.sessionId}
          session={overlay.mapEditorSession ?? undefined}
          isOpen={hallDefinitionMode}
          onClose={mapEditorOverlayCommands.close}
          mapData={currentMapData}
          halls={currentHalls}
          onUpdateHalls={handleUpdateHalls}
          onStartVertexSelection={handleStartVertexSelection}
          pendingVertexSelection={pendingVertexSelection}
          onClearPendingVertexSelection={
            mapEditorOverlayCommands.clearPendingVertexSelection
          }
          eventDates={eventDates}
          activeEventDate={activeEventDate}
          mapTabDates={mapTabDates}
          onSyncToOtherDates={handleSyncPolygonHallsToOtherDates}
        />
      )}

      {visitListPanelOpen && currentMapData && (
        <VisitListPanel
          key={JSON.stringify([
            activeEventName,
            activeEventDate,
            visitListPanelMapTab,
            visitListHistoryVersion,
          ])}
          isOpen={visitListPanelOpen}
          onClose={handleVisitListClose}
          items={visitListItems}
          onUpdateOrder={handleVisitListOrderUpdate}
          mapData={currentMapData}
          hallDefinitions={currentHalls}
          hallOrder={visitListHallOrder}
          layoutMode={layoutMode}
          onHighlightCell={handleHighlightMapCell}
          onClearHighlight={handleClearMapCellHighlight}
          hasUnsavedChanges={visitListHasUnsavedChanges}
          onConfirm={handleVisitListConfirm}
          onCancel={handleVisitListCancel}
          onUpdateItemPriority={handleUpdateItemPriority}
        />
      )}

      {showVisitListConfirmDialog && (
        <div className="esp-dialog-viewport fixed inset-0 z-[60] flex items-center justify-center bg-black/50">
          <div
            ref={visitListConfirmRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={visitListConfirmTitleId}
            tabIndex={-1}
            onKeyDown={onVisitListConfirmKeyDown}
            className="esp-dialog-panel bg-white dark:bg-slate-800 rounded-lg shadow-xl p-6 max-w-md w-full"
          >
            <h3
              id={visitListConfirmTitleId}
              className="text-lg font-bold text-slate-900 dark:text-slate-100 mb-3"
            >
              変更を保存しますか？
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
              訪問リストに未保存の変更があります。保存して確定するか、キャンセルして破棄してください。
            </p>
            <div className="esp-dialog-actions flex justify-end gap-3">
              <button
                onClick={() => {
                  void Promise.resolve(handleVisitListDialogCancel()).catch(
                    () => {},
                  );
                }}
                className="min-h-11 px-4 py-2 text-sm font-semibold rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-600 flex-1 sm:flex-none sm:min-w-28"
              >
                キャンセル（破棄）
              </button>
              <button
                onClick={() => {
                  void Promise.resolve(handleVisitListDialogConfirm()).catch(
                    () => {},
                  );
                }}
                className="min-h-11 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 flex-1 sm:flex-none sm:min-w-28"
              >
                保存して確定
              </button>
            </div>
          </div>
        </div>
      )}

      {vertexSelectionMode && (
        <MapSelectionPopup
          label="ホール頂点選択"
          heading={(() => {
            const data = vertexSelectionMode.editingData as
              | { hall?: { name?: string } }
              | undefined;
            const name = data?.hall?.name?.trim();
            return name ? `「${name}」設定中` : "「名称不明ホール」設定中";
          })()}
          status={`ホールの頂点をクリック (${vertexSelectionMode.clickedVertices.length}/6)`}
          detail={
            vertexSelectionMode.clickedVertices.length > 0
              ? `選択: ${vertexSelectionMode.clickedVertices
                  .map((v) => `(${v.row},${v.col})`)
                  .join(" → ")}`
              : "外周に沿って順にクリック（4〜6個）。線が交差する場合は自動で並べ替えます。"
          }
        >
          <button
            type="button"
            aria-label={`補助グリッド ${vertexGuideOptions.showGrid ? "ON" : "OFF"}`}
            aria-pressed={vertexGuideOptions.showGrid}
            onClick={() =>
              setVertexGuideOptions((prev) => ({
                ...prev,
                showGrid: !prev.showGrid,
              }))
            }
            className={mapSelectionToggleButtonClass(
              vertexGuideOptions.showGrid,
            )}
          >
            グリッド
          </button>
          <button
            type="button"
            aria-label={`座標尺 ${vertexGuideOptions.showRuler ? "ON" : "OFF"}`}
            aria-pressed={vertexGuideOptions.showRuler}
            onClick={() =>
              setVertexGuideOptions((prev) => ({
                ...prev,
                showRuler: !prev.showRuler,
              }))
            }
            className={mapSelectionToggleButtonClass(
              vertexGuideOptions.showRuler,
            )}
          >
            座標尺
          </button>
          <button
            type="button"
            onClick={handleUndoVertexSelection}
            disabled={vertexSelectionMode.clickedVertices.length === 0}
            className={mapSelectionGhostButtonClass}
          >
            1つ戻す
          </button>
          <button
            type="button"
            onClick={handleCancelVertexSelection}
            className={mapSelectionGhostButtonClass}
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleConfirmVertexSelection}
            disabled={vertexSelectionMode.clickedVertices.length < 4}
            className={mapSelectionPrimaryButtonClass}
          >
            確定
          </button>
        </MapSelectionPopup>
      )}

      <input
        type="file"
        ref={mapFileInputRef}
        accept=".xlsx"
        onChange={handleMapFileChange}
        className="hidden"
      />

      <MapImportDialog
        requestPending={mapImportRequestPending}
        canCancel={canCancelMapImport}
        isOpen={mapImportDialogOpen}
        file={mapImportPendingFile}
        eventName={mapImportPendingEventName}
        savedSettings={mapImportSavedSettings}
        onImport={handleMapImportConfirm}
        onClose={handleMapImportClose}
        xlsxExecutionPort={xlsxExecutionPort}
      />

      <input
        type="file"
        ref={exportFileInputRef}
        accept=".xlsx"
        onChange={handleExportFileImport}
        className="hidden"
        aria-label="Excelファイルを選択"
      />

      {activeEventName && items.length > 0 && mainContentVisible && (
        <>
          {currentMode === "execute" && (
            <SummaryBar
              items={visibleItems}
              layoutMode={layoutMode}
              // 「巡回順」などの切替は、一覧用の操作。マップの表示中は、出さない。
              filterLabel={
                !showHeaderBar && !isMapTab ? sortDisplayLabel : undefined
              }
              onFilterToggle={
                !showHeaderBar && !isMapTab ? handleSortToggle : undefined
              }
            />
          )}
        </>
      )}

      {/* 選択したアイテムの移動の帯。一覧用の操作なので、マップの表示中は出さない。 */}
      {layoutMode === "smartphone" &&
        activeEventName &&
        mainContentVisible &&
        !isMapTab &&
        items.length > 0 &&
        selectedItemIds.size > 0 && (
          <div
            data-hides-saved-status=""
            className="fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-800/95 backdrop-blur-sm border-t border-slate-200 dark:border-slate-700 shadow-lg px-3 py-2"
          >
            {/* このバーはフッターを覆う。出ている間、フッターの空きを使わせない。 */}
            <StatusSlotFooterCover />
            <div className="flex items-center justify-between gap-2">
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
              <div className="flex items-center gap-2">
                {showMoveButtons && hasCandidateSelection && (
                  <button
                    onClick={() =>
                      handleMoveToExecuteColumn(candidateMovePlan.requested)
                    }
                    className="min-h-11 px-4 py-2 text-sm font-bold rounded-lg text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 transition-colors"
                  >
                    ⇦実行列へ ({formatMovePlanCount(candidateMovePlan)})
                  </button>
                )}
                {showMoveButtons && hasExecuteSelection && (
                  <button
                    onClick={() =>
                      handleRemoveFromExecuteColumn(executeMovePlan.requested)
                    }
                    className="min-h-11 px-4 py-2 text-sm font-bold rounded-lg text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 transition-colors"
                  >
                    ⇨候補へ ({formatMovePlanCount(executeMovePlan)})
                  </button>
                )}
                {/* 共有: 実行列で選んだ品目を、メンバーへ渡す。共有していないときは出ない。 */}
                {SHARING_UI_ENABLED &&
                  showMoveButtons &&
                  hasExecuteSelection && (
                    <SharingHandoffGiveButton
                      itemIds={executeMovePlan.requested}
                      className="min-h-11 px-3 py-2 text-sm font-bold rounded-lg bg-slate-200 text-slate-800 hover:bg-slate-300 active:bg-slate-400 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600 transition-colors"
                    />
                  )}
              </div>
            </div>
          </div>
        )}

      {smartInsertToast && (
        <div
          data-app-toast={smartInsertToastType}
          className={`fixed top-16 left-1/2 transform -translate-x-1/2 z-[10000] text-white px-5 py-2.5 rounded-lg shadow-lg text-sm font-medium animate-attention-outline ${
            smartInsertToastType === "error"
              ? "bg-red-600 attention-outline-red"
              : smartInsertToastType === "notice"
                ? "bg-purple-700 attention-outline-purple"
                : "bg-green-700 attention-outline-green"
          }`}
        >
          {smartInsertToast}
        </div>
      )}
    </>
  );
};

export default AppOverlayLayer;

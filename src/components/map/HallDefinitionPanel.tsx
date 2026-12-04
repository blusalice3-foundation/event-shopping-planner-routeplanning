import type { MapEditorSession } from "../../features/map/domain/mapEditorSession";
import type {
  HallEditorSave,
  HallEditorSync,
} from "../../app/ports/HallEditorCommandPort";
import { useHallEditorWrite } from "./useHallEditorWrite";
import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { BlockDefinition, DayMapData, HallDefinition } from "../../types/map";
import { isPointInPolygonInclusive } from "../../utils/mapRoutePolygon";
import { validateHallPolygon } from "../../utils/polygonValidation";
import { useModalDialogBehavior } from "../../hooks/useModalDialogBehavior";
import { useMapPrompt } from "./MapPrompt";
import { BottomOverlayInsetMarker } from "../BottomOverlayInsetMarker";
import {
  HALL_COLORS,
  HallBackIcon,
  HallCloseIcon,
  HallColorSwatches,
  HallListRow,
  HallPanelFrame,
  HallSyncSection,
  HallUnassignedNote,
  hallDangerButtonClass,
  hallFieldLabelClass,
  hallGhostButtonClass,
  hallIconButtonClass,
  hallInputClass,
  hallOutlineButtonClass,
  hallPrimaryButtonClass,
} from "./HallPanelParts";

interface HallDefinitionPanelProps {
  isOpen: boolean;
  session?: MapEditorSession;
  onClose: () => void;
  mapData: DayMapData;
  halls: HallDefinition[];
  onUpdateHalls: HallEditorSave;
  onStartVertexSelection: (editingData?: unknown) => void;
  pendingVertexSelection?: {
    session?: MapEditorSession;
    vertices: { row: number; col: number }[];
    editingData?: unknown;
  } | null;
  onClearPendingVertexSelection?: () => void;
  eventDates?: string[];
  activeEventDate?: string;
  mapTabDates?: string[];
  onSyncToOtherDates?: HallEditorSync;
}

interface EditingHallData {
  hall: Partial<HallDefinition>;
  isAddingNew: boolean;
  selectedIndex: number | null;
  currentHalls: HallDefinition[];
  showSyncUI?: boolean;
  syncTargetDates?: string[];
}

const hasPolygonVertices = (hall: Partial<HallDefinition>): boolean =>
  !!hall.vertices && hall.vertices.length >= 4;

const HallDefinitionPanel: React.FC<HallDefinitionPanelProps> = ({
  isOpen,
  session,
  onClose,
  mapData,
  halls,
  onUpdateHalls,
  onStartVertexSelection,
  pendingVertexSelection,
  onClearPendingVertexSelection,
  activeEventDate = "",
  mapTabDates = [],
  onSyncToOtherDates,
}) => {
  const [localHalls, setLocalHalls] = useState<HallDefinition[]>(halls);
  const [selectedHallIndex, setSelectedHallIndex] = useState<number | null>(
    null,
  );
  const [editingHall, setEditingHall] =
    useState<Partial<HallDefinition> | null>(null);
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [showSyncUI, setShowSyncUI] = useState(false);
  const [syncTargetDates, setSyncTargetDates] = useState<Set<string>>(
    new Set(),
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [nameError, setNameError] = useState("");
  const [areaError, setAreaError] = useState("");
  const titleId = useId();
  const nameErrorId = useId();
  const { busy, error, requiresReload, submit, canClose } =
    useHallEditorWrite(session);
  const handleClose = useCallback(() => {
    if (canClose()) onClose();
  }, [canClose, onClose]);
  const handleApply = useCallback(async () => {
    if (editingHall) return;
    const saved = await submit(
      () => onUpdateHalls(localHalls, session),
      setLocalHalls,
    );
    if (saved) onClose();
  }, [editingHall, localHalls, onClose, onUpdateHalls, session, submit]);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen,
    onEscape: handleClose,
  });

  const otherMapDates = useMemo(
    () => mapTabDates.filter((d) => d !== activeEventDate),
    [mapTabDates, activeEventDate],
  );

  // 頂点で囲んだホールは、その場でブロックの中心が入るかを数える。
  // 頂点が無くブロック名で定義したホールは、その名前のブロックを数える。
  const getBlocksInHall = useCallback(
    (hall: Partial<HallDefinition>): BlockDefinition[] => {
      if (hasPolygonVertices(hall)) {
        return mapData.blocks.filter((block) => {
          const centerRow = (block.startRow + block.endRow) / 2;
          const centerCol = (block.startCol + block.endCol) / 2;
          return isPointInPolygon(centerRow, centerCol, hall.vertices!);
        });
      }
      const names = new Set(hall.blockNames ?? []);
      if (names.size === 0) return [];
      return mapData.blocks.filter((block) => names.has(block.name));
    },
    [mapData.blocks],
  );

  const hallBlockCount = useCallback(
    (hall: Partial<HallDefinition>): number =>
      hasPolygonVertices(hall)
        ? getBlocksInHall(hall).length
        : (hall.blockNames?.length ?? 0),
    [getBlocksInHall],
  );

  const editingHallBlocks = useMemo(
    () => (editingHall ? getBlocksInHall(editingHall) : []),
    [editingHall, getBlocksInHall],
  );

  const unassignedBlockNames = useMemo(() => {
    const assigned = new Set<BlockDefinition>();
    localHalls.forEach((hall) =>
      getBlocksInHall(hall).forEach((block) => assigned.add(block)),
    );
    return mapData.blocks
      .filter((block) => !block.isWallBlock && !assigned.has(block))
      .map((block) => block.name);
  }, [getBlocksInHall, localHalls, mapData.blocks]);

  const liveValidation = useMemo(() => {
    if (!editingHall?.vertices || editingHall.vertices.length < 4) return null;
    return validateHallPolygon({
      vertices: editingHall.vertices,
      existingHalls: localHalls,
      currentHallId: editingHall.id,
      mapBounds: {
        maxRow: mapData.maxRow,
        maxCol: mapData.maxCol,
      },
    });
  }, [
    editingHall?.vertices,
    editingHall?.id,
    localHalls,
    mapData.maxRow,
    mapData.maxCol,
  ]);

  useEffect(() => {
    if (
      !pendingVertexSelection ||
      !isOpen ||
      (session &&
        pendingVertexSelection.session?.sessionId !== session.sessionId)
    )
      return;

    const { vertices, editingData } = pendingVertexSelection;
    const data = editingData as EditingHallData | undefined;

    if (data) {
      if (data.currentHalls) setLocalHalls(data.currentHalls);
      if (data.showSyncUI !== undefined) setShowSyncUI(data.showSyncUI);
      if (data.syncTargetDates)
        setSyncTargetDates(new Set(data.syncTargetDates));
      setEditingHall(data.hall);
      setIsAddingNew(data.isAddingNew);
      setSelectedHallIndex(data.selectedIndex);
    }

    if (vertices && vertices.length >= 4) {
      setEditingHall((prev) => ({ ...(prev || {}), vertices: [...vertices] }));
      setAreaError("");
    }

    onClearPendingVertexSelection?.();
  }, [isOpen, onClearPendingVertexSelection, pendingVertexSelection, session]);

  const handleCreateNewHall = useCallback(() => {
    setIsAddingNew(true);
    setSelectedHallIndex(null);
    setNameError("");
    setAreaError("");
    setEditingHall({
      name: "",
      vertices: [],
      color: HALL_COLORS[localHalls.length % HALL_COLORS.length],
    });
  }, [localHalls.length]);

  const handleSelectHall = useCallback(
    (index: number) => {
      setSelectedHallIndex(index);
      setEditingHall({ ...localHalls[index] });
      setIsAddingNew(false);
      setNameError("");
      setAreaError("");
    },
    [localHalls],
  );

  const handleStartVertexSelection = useCallback(() => {
    const editingData: EditingHallData = {
      hall: editingHall || {},
      isAddingNew,
      selectedIndex: selectedHallIndex,
      currentHalls: localHalls,
      showSyncUI,
      syncTargetDates: [...syncTargetDates],
    };
    onStartVertexSelection(editingData);
  }, [
    editingHall,
    isAddingNew,
    selectedHallIndex,
    localHalls,
    onStartVertexSelection,
    showSyncUI,
    syncTargetDates,
  ]);

  const prompt = useMapPrompt();
  const { confirm: confirmPrompt } = prompt;
  const savingHall = useRef(false);
  const handleSaveHall = useCallback(async () => {
    if (savingHall.current || !editingHall) return;

    // no-map 由来ホール: 頂点が未設定で blockNames を持つ場合は
    // ポリゴン検証をスキップして名称/色の変更のみ許容する
    const hasPolygon = hasPolygonVertices(editingHall);
    const isMaplessEdit =
      !hasPolygon &&
      !!editingHall.blockNames &&
      editingHall.blockNames.length > 0;

    // 入力の誤りは、その項目の下に表示する。
    const missingName = !editingHall.name?.trim();
    const missingArea = !hasPolygon && !isMaplessEdit;
    setNameError(missingName ? "ホール名を入力してください。" : "");
    setAreaError(missingArea ? "4〜6個の頂点を選択してください。" : "");
    if (missingName || missingArea) return;

    if (hasPolygon) {
      const validation = validateHallPolygon({
        vertices: editingHall.vertices!,
        existingHalls: localHalls,
        currentHallId: editingHall.id,
        mapBounds: {
          maxRow: mapData.maxRow,
          maxCol: mapData.maxCol,
        },
      });
      const errors = validation.issues.filter(
        (issue) => issue.level === "error",
      );
      if (errors.length > 0) {
        setAreaError("エリアに誤りがあるため保存できません。");
        return;
      }
      const warnings = validation.issues.filter(
        (issue) => issue.level === "warning",
      );
      if (warnings.length > 0) {
        savingHall.current = true;
        const confirmed = await confirmPrompt({
          title: "このまま保存しますか？",
          message: `次の点を確認してください。\n${warnings.map((issue) => `・${issue.message}`).join("\n")}`,
          confirmLabel: "このまま保存",
        });
        savingHall.current = false;
        if (!confirmed) return;
      }
    }

    const name = editingHall.name!.trim();
    if (isAddingNew && localHalls.find((hall) => hall.name === name)) {
      savingHall.current = true;
      const shouldReplace = await confirmPrompt({
        title: `「${name}」は既に存在します`,
        message: "いまの定義を、この内容で置き換えます。",
        confirmLabel: "置き換える",
      });
      savingHall.current = false;
      if (!shouldReplace) return;
      setLocalHalls((prev) => prev.filter((hall) => hall.name !== name));
    }

    const saved: HallDefinition = {
      id: editingHall.id || `hall-${Date.now()}`,
      name,
      vertices: hasPolygon ? editingHall.vertices! : [],
      color:
        editingHall.color ||
        HALL_COLORS[localHalls.length % HALL_COLORS.length],
      // ポリゴンを設定した場合は blockNames を破棄してマップ側ホールへ移行
      ...(isMaplessEdit ? { blockNames: editingHall.blockNames } : {}),
    };

    if (isAddingNew) {
      setLocalHalls((prev) => [...prev, saved]);
    } else if (selectedHallIndex !== null) {
      setLocalHalls((prev) =>
        prev.map((hall, i) => (i === selectedHallIndex ? saved : hall)),
      );
    }

    setEditingHall(null);
    setSelectedHallIndex(null);
    setIsAddingNew(false);
  }, [
    confirmPrompt,
    editingHall,
    isAddingNew,
    localHalls,
    mapData.maxRow,
    mapData.maxCol,
    selectedHallIndex,
  ]);

  const handleCancelEdit = useCallback(() => {
    setEditingHall(null);
    setSelectedHallIndex(null);
    setIsAddingNew(false);
    setNameError("");
    setAreaError("");
  }, []);

  const handleDeleteHall = useCallback(
    async (index: number) => {
      const hall = localHalls[index];
      const accepted = await confirmPrompt({
        title: `「${hall.name}」を削除しますか？`,
        message: "「適用」を押すまで、保存された定義は変わりません。",
        confirmLabel: "削除",
        danger: true,
      });
      if (!accepted) return;
      setLocalHalls((prev) => prev.filter((_, i) => i !== index));
      if (selectedHallIndex === index) {
        setSelectedHallIndex(null);
        setEditingHall(null);
        setIsAddingNew(false);
      }
    },
    [confirmPrompt, localHalls, selectedHallIndex],
  );

  const handleDeleteAll = useCallback(async () => {
    setMenuOpen(false);
    const accepted = await confirmPrompt({
      title: `ホール${localHalls.length}件をすべて削除しますか？`,
      message: "「適用」を押すまで、保存された定義は変わりません。",
      confirmLabel: "すべて削除",
      danger: true,
    });
    if (accepted) setLocalHalls([]);
  }, [confirmPrompt, localHalls.length]);

  const handleToggleSyncDate = useCallback((date: string) => {
    setSyncTargetDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }, []);

  const handleSyncExecute = useCallback(async () => {
    if (
      editingHall ||
      busy ||
      requiresReload ||
      syncTargetDates.size === 0 ||
      !onSyncToOtherDates
    )
      return;
    if (
      !(await confirmPrompt({
        title: `選択した${syncTargetDates.size}日分のホール定義を上書きしますか？`,
        message: "選んだ日のホール定義を、この日の内容で置き換えます。",
        confirmLabel: "上書きする",
      }))
    )
      return;
    const saved = await submit(
      () =>
        onSyncToOtherDates(Array.from(syncTargetDates), localHalls, session),
      setLocalHalls,
    );
    if (saved) {
      setShowSyncUI(false);
      setSyncTargetDates(new Set());
    }
  }, [
    busy,
    confirmPrompt,
    editingHall,
    localHalls,
    onSyncToOtherDates,
    requiresReload,
    session,
    submit,
    syncTargetDates,
  ]);

  const handleSyncAll = useCallback(async () => {
    if (
      editingHall ||
      busy ||
      requiresReload ||
      !onSyncToOtherDates ||
      otherMapDates.length === 0
    )
      return;
    if (
      !(await confirmPrompt({
        title: `他のすべての日（${otherMapDates.length}日分）のホール定義を上書きしますか？`,
        message: "他の日のホール定義を、この日の内容で置き換えます。",
        confirmLabel: "上書きする",
      }))
    )
      return;
    const saved = await submit(
      () => onSyncToOtherDates(otherMapDates, localHalls, session),
      setLocalHalls,
    );
    if (saved) {
      setShowSyncUI(false);
      setSyncTargetDates(new Set());
    }
  }, [
    busy,
    confirmPrompt,
    editingHall,
    localHalls,
    onSyncToOtherDates,
    otherMapDates,
    requiresReload,
    session,
    submit,
  ]);

  if (!isOpen) return null;

  const isBlockNameHall =
    !!editingHall &&
    !isAddingNew &&
    !hasPolygonVertices(editingHall) &&
    !!editingHall.blockNames?.length;
  const canSync =
    !!onSyncToOtherDates && otherMapDates.length > 0 && localHalls.length > 0;
  const validationErrors =
    liveValidation?.issues.filter((issue) => issue.level === "error") ?? [];
  const validationWarnings =
    liveValidation?.issues.filter((issue) => issue.level !== "error") ?? [];

  return (
    <HallPanelFrame
      dialogRef={dialogRef}
      onKeyDown={onDialogKeyDown}
      labelledBy={titleId}
      busy={busy}
      testId="hall-definition-layer"
    >
      <div className="flex flex-none items-center gap-1 border-b border-slate-200 py-1 pl-2 pr-1 dark:border-slate-700">
        {editingHall && (
          <button
            type="button"
            onClick={handleCancelEdit}
            aria-label="一覧へ戻る"
            className={hallIconButtonClass}
          >
            <HallBackIcon />
          </button>
        )}
        <h2
          className={`min-w-0 truncate text-[17px] font-bold ${editingHall ? "flex-1" : "pl-2"}`}
        >
          <span id={titleId} className={editingHall ? "sr-only" : undefined}>
            ホール定義エリア設定
          </span>
          {editingHall && (
            <span aria-hidden="true">
              {isAddingNew
                ? "新規ホール"
                : `「${localHalls[selectedHallIndex ?? -1]?.name ?? ""}」を編集`}
            </span>
          )}
        </h2>
        {!editingHall && (
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-500 dark:text-slate-400">
            {localHalls.length}件
          </span>
        )}
        {!editingHall && (
          <>
            <button
              type="button"
              onClick={handleCreateNewHall}
              className="min-h-11 flex-none touch-manipulation select-none whitespace-nowrap rounded-[10px] px-3 text-sm font-bold text-blue-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-900/30"
            >
              + 新規
            </button>
            <div className="relative flex-none">
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-label="その他の操作"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className={hallIconButtonClass}
              >
                <svg
                  aria-hidden="true"
                  className="pointer-events-none h-5 w-5"
                  fill="currentColor"
                  viewBox="0 0 24 24"
                >
                  <circle cx="12" cy="5" r="1.8" />
                  <circle cx="12" cy="12" r="1.8" />
                  <circle cx="12" cy="19" r="1.8" />
                </svg>
              </button>
              {menuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-10"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-20 mt-1 min-w-[200px] overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={localHalls.length === 0}
                      onClick={() => void handleDeleteAll()}
                      className="flex min-h-11 w-full items-center px-4 text-left text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-900/30"
                    >
                      すべて削除
                    </button>
                  </div>
                </>
              )}
            </div>
          </>
        )}
        <button
          type="button"
          onClick={handleClose}
          aria-label="ホール定義エリア設定を閉じる"
          className={hallIconButtonClass}
        >
          <HallCloseIcon />
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="flex-none px-4 py-2 text-sm font-semibold text-red-700 dark:text-red-300"
        >
          {error}
        </p>
      )}

      {!editingHall && (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-4 py-2.5">
            {localHalls.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                ホールが定義されていません。
              </p>
            ) : (
              localHalls.map((hall, i) => (
                <HallListRow
                  key={hall.id}
                  name={hall.name}
                  color={hall.color}
                  meta={`${hallBlockCount(hall)}ブロック・${
                    hasPolygonVertices(hall)
                      ? `${hall.vertices.length}角形`
                      : "ブロック名で指定"
                  }`}
                  onSelect={() => handleSelectHall(i)}
                />
              ))
            )}
            <HallUnassignedNote names={unassignedBlockNames} />
            {canSync && (
              <button
                type="button"
                disabled={requiresReload}
                aria-expanded={showSyncUI}
                onClick={() => setShowSyncUI((v) => !v)}
                className={hallOutlineButtonClass}
              >
                他の日に同期
              </button>
            )}
            {showSyncUI && (
              <HallSyncSection
                activeEventDate={activeEventDate}
                dates={otherMapDates}
                selected={syncTargetDates}
                disabled={requiresReload}
                onToggle={handleToggleSyncDate}
                onSyncAll={() => void handleSyncAll()}
                onSyncSelected={() => void handleSyncExecute()}
                onDismiss={() => {
                  setShowSyncUI(false);
                  setSyncTargetDates(new Set());
                }}
              />
            )}
          </div>
          <div className="flex flex-none gap-2 border-t border-slate-200 px-4 py-2.5 dark:border-slate-700">
            <BottomOverlayInsetMarker />
            <button
              type="button"
              onClick={handleClose}
              className={`${hallGhostButtonClass} flex-1`}
            >
              キャンセル
            </button>
            <button
              type="button"
              disabled={requiresReload}
              onClick={() => {
                void handleApply();
              }}
              className={`${hallPrimaryButtonClass} flex-[1.4]`}
            >
              適用
            </button>
          </div>
        </>
      )}

      {editingHall && (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain px-4 py-3">
            {isBlockNameHall && (
              <div className="rounded-[10px] border border-amber-300 bg-amber-50 p-2.5 text-[13px] text-amber-800 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-300">
                このホールは現在ブロック指定のみで定義されています（
                {editingHall.blockNames!.length}ブロック）。
                ポリゴンを設定するとマップ側ホールへ移行します（ブロック指定は破棄されます）。
                名称・色のみの変更であればそのまま保存できます。
              </div>
            )}

            <div>
              <label className={hallFieldLabelClass}>
                ホール名
                <input
                  type="text"
                  value={editingHall.name || ""}
                  onChange={(e) => {
                    setNameError("");
                    setEditingHall((prev) => ({
                      ...prev,
                      name: e.target.value,
                    }));
                  }}
                  placeholder="例: 東1ホール"
                  aria-invalid={nameError ? true : undefined}
                  aria-describedby={nameError ? nameErrorId : undefined}
                  className={`${hallInputClass} mt-1.5 font-normal ${
                    nameError
                      ? "border-red-500"
                      : "border-slate-300 dark:border-slate-600"
                  }`}
                />
              </label>
              {nameError && (
                <p
                  id={nameErrorId}
                  role="alert"
                  className="mt-1 text-[13px] font-bold text-red-700 dark:text-red-300"
                >
                  {nameError}
                </p>
              )}
            </div>

            <div>
              <span className={hallFieldLabelClass}>
                エリア（4〜6個の頂点）
              </span>
              <button
                type="button"
                onClick={handleStartVertexSelection}
                className={hallOutlineButtonClass}
              >
                マップ上で頂点を選択
              </button>
              {editingHall.vertices && editingHall.vertices.length > 0 && (
                <div className="mt-2 rounded-[10px] bg-green-50 p-2.5 dark:bg-green-900/20">
                  <div className="text-[13px] font-bold text-green-700 dark:text-green-400">
                    選択済み: {editingHall.vertices.length}頂点
                  </div>
                  <div className="mt-0.5 break-words text-xs text-slate-500 dark:text-slate-400">
                    {editingHall.vertices
                      .map((v) => `(${v.row},${v.col})`)
                      .join(" → ")}
                  </div>
                </div>
              )}
              {areaError && (
                <p
                  role="alert"
                  className="mt-1 text-[13px] font-bold text-red-700 dark:text-red-300"
                >
                  {areaError}
                </p>
              )}
              {(validationErrors.length > 0 ||
                validationWarnings.length > 0) && (
                <ul className="mt-2 space-y-1 rounded-[10px] border border-amber-300 bg-amber-50 p-2.5 dark:border-amber-700 dark:bg-amber-900/20">
                  {[...validationErrors, ...validationWarnings].map((issue) => (
                    <li
                      key={issue.code}
                      className={`text-[13px] ${
                        issue.level === "error"
                          ? "font-bold text-red-700 dark:text-red-400"
                          : "text-amber-800 dark:text-amber-300"
                      }`}
                    >
                      {issue.level === "error" ? "エラー" : "警告"}:{" "}
                      {issue.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <span className={hallFieldLabelClass}>色</span>
              <HallColorSwatches
                value={editingHall.color}
                onChange={(color) =>
                  setEditingHall((prev) => ({ ...prev, color }))
                }
              />
            </div>

            <div
              className="rounded-[10px] border border-slate-200 p-2.5 dark:border-slate-700"
              data-testid="hall-definition-live-blocks"
            >
              <div className="text-[13px] font-bold text-slate-600 dark:text-slate-300">
                含まれるブロック ({editingHallBlocks.length}個)
              </div>
              {editingHallBlocks.length > 0 ? (
                <div className="mt-1.5 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                  {editingHallBlocks.map((block, index) => (
                    <span
                      key={`${block.name}-${index}`}
                      className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700 dark:bg-slate-700 dark:text-slate-300"
                    >
                      {block.name}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  頂点を選ぶと、囲んだブロックをここに表示します。
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-none gap-2 border-t border-slate-200 px-4 py-2.5 dark:border-slate-700">
            <BottomOverlayInsetMarker />
            {!isAddingNew && selectedHallIndex !== null && (
              <button
                type="button"
                onClick={() => void handleDeleteHall(selectedHallIndex)}
                aria-label={`${localHalls[selectedHallIndex]?.name ?? ""}を削除`}
                className={hallDangerButtonClass}
              >
                削除
              </button>
            )}
            <button
              type="button"
              onClick={handleCancelEdit}
              className={`${hallGhostButtonClass} flex-1`}
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={() => void handleSaveHall()}
              className={`${hallPrimaryButtonClass} flex-[1.4]`}
            >
              {isAddingNew ? "追加" : "保存"}
            </button>
          </div>
        </>
      )}
      {prompt.element}
    </HallPanelFrame>
  );
};

function isPointInPolygon(
  row: number,
  col: number,
  vertices: { row: number; col: number }[],
): boolean {
  return isPointInPolygonInclusive(row, col, vertices);
}

export { isPointInPolygon };
export default HallDefinitionPanel;

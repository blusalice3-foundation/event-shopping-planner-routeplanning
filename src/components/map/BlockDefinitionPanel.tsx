import { useModalDialogBehavior } from "../../hooks/useModalDialogBehavior";
import { useMapPrompt } from "./MapPrompt";
import { BottomOverlayInsetMarker } from "../BottomOverlayInsetMarker";
import type { MapEditorSession } from "../../features/map/domain/mapEditorSession";
import React, {
  useState,
  useCallback,
  useMemo,
  useEffect,
  useId,
  useReducer,
  useRef,
} from "react";
import {
  DayMapData,
  BlockDefinition,
  CellData,
  NumberCellInfo,
} from "../../types/map";
import {
  blockEditingReducer,
  detectBlockNumberCells,
  detectGroupedNumberCells,
  inheritedBlockGroups,
  initializeBlockEditingState,
  prepareBlockSave,
  selectionSnapshot,
  type BlockEditMode,
  type BlockSelectionResult,
  type BlockSelectionType,
  type EditingBlockData,
} from "../../features/map/domain/blockDefinitionEditing";

interface BlockDefinitionPanelProps {
  isOpen: boolean;
  session?: MapEditorSession;
  onClose: () => void;
  mapData: DayMapData;
  /** 保存されたかどうかを返す（確認の画面で取り消されたときは false）。 */
  onUpdateBlocks: (
    blocks: BlockDefinition[],
    session?: MapEditorSession,
  ) => Promise<boolean>;
  onStartCellSelection: (
    type: BlockSelectionType,
    editingData: EditingBlockData,
  ) => void;
  pendingCellSelection?: BlockSelectionResult | null;
  onClearPendingCellSelection?: (selectionRequestKey: string) => void;
}
const BLOCK_COLORS = [
  "#E3F2FD",
  "#E8F5E9",
  "#FFF3E0",
  "#F3E5F5",
  "#E0F7FA",
  "#FBE9E7",
  "#F1F8E9",
  "#FCE4EC",
  "#E8EAF6",
  "#FFFDE7",
  "#EFEBE9",
  "#ECEFF1",
];
type SortDirection = "asc" | "desc";
type BlockCategory = "upper" | "lower" | "katakana" | "hiragana" | "other";
const BLOCK_CATEGORIES: readonly {
  readonly key: BlockCategory;
  readonly label: string;
}[] = [
  { key: "upper", label: "A–Z" },
  { key: "lower", label: "a–z" },
  { key: "katakana", label: "ア–ン" },
  { key: "hiragana", label: "あ–ん" },
  { key: "other", label: "その他" },
];
// ブロック名の先頭の文字で、文字の種類を分ける。
const blockCategoryOf = (name: string): BlockCategory => {
  const first = name.trim().charAt(0);
  if (/[A-ZＡ-Ｚ]/.test(first)) return "upper";
  if (/[a-zａ-ｚ]/.test(first)) return "lower";
  if (/[ァ-ヶｦ-ﾟ]/.test(first)) return "katakana";
  if (/[ぁ-ゖ]/.test(first)) return "hiragana";
  return "other";
};
const BlockDefinitionPanel: React.FC<BlockDefinitionPanelProps> = ({
  isOpen,
  session,
  onClose,
  mapData,
  onUpdateBlocks,
  onStartCellSelection,
  pendingCellSelection,
  onClearPendingCellSelection,
}) => {
  const localSessionId = useId();
  const sessionId =
    session?.sessionId ||
    pendingCellSelection?.editingData?.sessionId ||
    localSessionId;
  const [state, dispatch] = useReducer(blockEditingReducer, undefined, () =>
    initializeBlockEditingState(
      mapData.blocks,
      sessionId,
      pendingCellSelection,
    ),
  );
  const {
    blocks,
    block: editingBlock,
    isAddingNew,
    editMode,
    wallCellGroups,
    multiRanges,
  } = state;
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<BlockCategory | "all">("all");
  const [menuOpen, setMenuOpen] = useState(false);
  const [listSelectionSource, setListSelection] =
    useState<BlockDefinition | null>(null);
  const nameInputId = useId();
  const nextSequence = useRef(state.nextSequence);
  const selectionInFlight = useRef<string | null>(null);
  const saving = useRef(false);
  const submitted = useRef<string | null>(null);
  const reserveEdit = () => {
    const editId = nextSequence.current++;
    return { editId, nextSequence: nextSequence.current };
  };
  const cellsMap = useMemo(() => {
    const map = new Map<string, CellData>();
    mapData.cells.forEach((cell) => map.set(`${cell.row}-${cell.col}`, cell));
    return map;
  }, [mapData.cells]);
  const sortedBlocks = useMemo(
    () =>
      [...blocks].sort((a, b) => {
        const cmp = a.name.localeCompare(b.name, "ja");
        return sortDirection === "asc" ? cmp : -cmp;
      }),
    [blocks, sortDirection],
  );
  // 一覧で選んだブロック。編集や削除で一覧から消えたら選択も外れる。
  const listSelection =
    listSelectionSource && blocks.includes(listSelectionSource)
      ? listSelectionSource
      : null;
  const categoryOptions = useMemo(() => {
    const counts = new Map<BlockCategory, number>();
    blocks.forEach((b) => {
      const key = blockCategoryOf(b.name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return [
      { key: "all" as const, label: "すべて", count: blocks.length },
      ...BLOCK_CATEGORIES.filter(({ key }) => counts.has(key)).map(
        ({ key, label }) => ({ key, label, count: counts.get(key) ?? 0 }),
      ),
    ];
  }, [blocks]);
  const visibleBlocks = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return sortedBlocks.filter(
      (b) =>
        (category === "all" || blockCategoryOf(b.name) === category) &&
        (keyword === "" || b.name.toLowerCase().includes(keyword)),
    );
  }, [sortedBlocks, category, query]);
  const selectedBlock = useMemo(() => {
    const matches = state.target
      ? blocks.filter((b) => b.name === state.target?.originalName)
      : [];
    return matches.length === 1 ? matches[0] : null;
  }, [blocks, state.target]);
  const detectNumberCells = useCallback(
    (startRow: number, startCol: number, endRow: number, endCol: number) =>
      detectBlockNumberCells(cellsMap, startRow, startCol, endRow, endCol),
    [cellsMap],
  );

  // 復帰は初期化と同じ純粋な遷移を使い、消費済みの要求だけ解除する。
  useEffect(() => {
    if (!pendingCellSelection || !isOpen) return;
    if (state.consumedSelectionKey === pendingCellSelection.selectionRequestKey)
      onClearPendingCellSelection?.(state.consumedSelectionKey);
  }, [
    pendingCellSelection,
    isOpen,
    state.consumedSelectionKey,
    onClearPendingCellSelection,
  ]);

  const handleStartSelection = useCallback(
    (type: BlockSelectionType) => {
      if (
        !state.block ||
        state.selectionRequestKey ||
        selectionInFlight.current
      )
        return;
      const key = `${state.sessionId}:${nextSequence.current++}`;
      const reservedResumeEditId = nextSequence.current++;
      const editingData = selectionSnapshot(
        state,
        key,
        reservedResumeEditId,
        nextSequence.current,
      );
      selectionInFlight.current = key;
      dispatch({ type: "start-selection", data: editingData });
      onStartCellSelection(type, editingData);
    },
    [state, onStartCellSelection],
  );
  const handleStartCornerSelection = () => handleStartSelection("corner");
  const handleStartMultiCornerSelection = () =>
    handleStartSelection("multiCorner");
  const handleStartRangeSelection = () => handleStartSelection("rangeStart");
  const handleStartIndividualSelection = () =>
    handleStartSelection("individual");
  const wallBlockNumberCells = useMemo(
    () =>
      editMode === "wall"
        ? detectGroupedNumberCells(cellsMap, wallCellGroups)
        : [],
    [editMode, wallCellGroups, cellsMap],
  );
  const multiRangeNumberCells = useMemo(() => {
    if (editMode !== "multi") return [];
    const all: NumberCellInfo[] = [];
    multiRanges.forEach((range) =>
      all.push(
        ...detectNumberCells(
          range.startRow,
          range.startCol,
          range.endRow,
          range.endCol,
        ),
      ),
    );
    return all
      .filter(
        (c, i, source) =>
          i ===
          source.findIndex(
            (other) => other.row === c.row && other.col === c.col,
          ),
      )
      .sort((a, b) => a.value - b.value);
  }, [editMode, multiRanges, detectNumberCells]);
  const startRow = editingBlock?.startRow,
    startCol = editingBlock?.startCol,
    endRow = editingBlock?.endRow,
    endCol = editingBlock?.endCol;
  const previewNumberCells = useMemo(() => {
    if (editMode === "wall") return wallBlockNumberCells;
    if (editMode === "multi")
      return inheritedBlockGroups({
        editMode,
        multiRanges,
        target: state.target,
      })
        ? (state.target?.baselineBlock.numberCells ?? [])
        : multiRangeNumberCells;
    if (!startRow || !endRow) return [];
    return detectNumberCells(startRow, startCol || 1, endRow, endCol || 1);
  }, [
    startRow,
    startCol,
    endRow,
    endCol,
    editMode,
    multiRanges,
    state.target,
    wallBlockNumberCells,
    multiRangeNumberCells,
    detectNumberCells,
  ]);
  const prompt = useMapPrompt();
  const { confirm: confirmPrompt, notify } = prompt;
  const currentSignature = `${state.editId}:${state.draftRevision}:${state.blocksRevision}`;
  const latestSignature = useRef(currentSignature);
  latestSignature.current = currentSignature;
  const handleSaveBlock = useCallback(() => {
    const signature = `${state.editId}:${state.draftRevision}:${state.blocksRevision}`;
    if (saving.current || submitted.current === signature) return;
    const result = prepareBlockSave(state, cellsMap, mapData, BLOCK_COLORS[0]);
    if (!result.ok) {
      notify(result.message);
      return;
    }
    const commit = () => {
      // 確認を待つ間に内容が変わっていたら、古い内容では保存しない。
      if (latestSignature.current !== signature) return;
      submitted.current = signature;
      dispatch({ type: "save", plan: result.plan });
    };
    if (result.plan.kind !== "replace") {
      commit();
      return;
    }
    saving.current = true;
    void confirmPrompt({
      title: `「${result.plan.candidate.name}」は既に存在します`,
      message: "いまの定義を、この内容で置き換えます。",
      confirmLabel: "置き換える",
    }).then((accepted) => {
      saving.current = false;
      if (accepted) commit();
    });
  }, [state, cellsMap, mapData, confirmPrompt, notify]);
  const handleCancelEdit = () => {
    selectionInFlight.current = null;
    dispatch({ type: "cancel" });
  };
  const handleSwitchMode = (mode: BlockEditMode) =>
    dispatch({ type: "mode", mode });
  const titleId = useId();
  const handleClose = () => {
    onClose();
  };
  // 一覧の「保存」。保存は、アプリの確認の画面で取り消されることがある。取り消されたときに
  // 閉じると、編集した内容が消えるので、保存されたときだけ閉じる。
  const savingBlocks = useRef(false);
  const ownerSessionId = useRef(session?.sessionId);
  ownerSessionId.current = session?.sessionId;
  const handleSaveBlocks = () => {
    if (savingBlocks.current) return;
    const owner = ownerSessionId.current;
    savingBlocks.current = true;
    void Promise.resolve(onUpdateBlocks(blocks, session))
      .then(
        (saved) => saved === true,
        () => false,
      )
      .then((saved) => {
        savingBlocks.current = false;
        // 答えを待つ間に、別の編集へ替わっていたら、その画面は閉じない。
        if (saved && ownerSessionId.current === owner) onClose();
      });
  };
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen,
    containExternalFocus: true,
    onEscape: handleClose,
  });

  if (!isOpen) return null;

  const showEdit = Boolean(editingBlock);
  const inheritedGroups = inheritedBlockGroups(state);
  const previewValues = previewNumberCells.map((cell) => cell.value);
  const previewSummary =
    previewValues.length > 0
      ? `${previewValues.length}セル（${Math.min(...previewValues)}〜${Math.max(...previewValues)}）`
      : "0セル";
  const hasNormalRange =
    !!editingBlock &&
    editingBlock.startRow !== undefined &&
    editingBlock.startRow > 0 &&
    editingBlock.endRow !== undefined &&
    editingBlock.endRow > 0;
  const beginNew = () => {
    selectionInFlight.current = null;
    setMenuOpen(false);
    dispatch({
      type: "new",
      color: BLOCK_COLORS[blocks.length % BLOCK_COLORS.length],
      ...reserveEdit(),
    });
  };
  const beginEdit = (block: BlockDefinition) => {
    selectionInFlight.current = null;
    dispatch({ type: "begin", block, ...reserveEdit() });
  };
  const requestDeleteAll = () => {
    setMenuOpen(false);
    void confirmPrompt({
      title: `ブロック${blocks.length}件をすべて削除しますか？`,
      message:
        "絞り込みに関係なく、すべてのブロックを削除します。「保存」を押すまで、保存された定義は変わりません。",
      confirmLabel: "すべて削除",
      danger: true,
    }).then((accepted) => {
      if (accepted) dispatch({ type: "delete-all" });
    });
  };
  const requestDelete = (block: BlockDefinition) => {
    void confirmPrompt({
      title: `「${block.name}」を削除しますか？`,
      message: "「保存」を押すまで、保存された定義は変わりません。",
      confirmLabel: "削除",
      danger: true,
    }).then((accepted) => {
      if (accepted) dispatch({ type: "delete", block });
    });
  };
  const iconButtonClass =
    "flex h-11 w-11 flex-none touch-manipulation select-none items-center justify-center rounded-full text-slate-600 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700";
  const fieldLabelClass =
    "mb-1.5 block text-[13px] font-bold text-slate-600 dark:text-slate-300";
  const outlineButtonClass =
    "min-h-11 w-full touch-manipulation select-none rounded-[10px] border border-blue-500 px-3 text-sm font-bold text-blue-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-blue-50 disabled:opacity-50 dark:border-blue-400 dark:text-blue-300 dark:hover:bg-blue-900/30";
  const removeButtonClass =
    "flex h-9 w-9 flex-none touch-manipulation select-none items-center justify-center rounded-full text-red-600 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/30";

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end md:flex-row md:justify-end"
      data-testid="block-definition-layer"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onDialogKeyDown}
        className="flex max-h-[68dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] text-slate-900 shadow-[0_-8px_30px_rgba(15,23,42,0.25)] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 md:h-full md:max-h-none md:w-[420px] md:rounded-none md:border-l md:border-t-0"
      >
        <div className="flex flex-none items-center gap-1 border-b border-slate-200 py-1 pl-2 pr-1 dark:border-slate-700">
          {showEdit && (
            <button
              type="button"
              onClick={handleCancelEdit}
              aria-label="一覧へ戻る"
              className={iconButtonClass}
            >
              <svg
                aria-hidden="true"
                className="pointer-events-none h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
                viewBox="0 0 24 24"
              >
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </button>
          )}
          <h2
            className={`min-w-0 flex-1 truncate text-[17px] font-bold ${showEdit ? "" : "pl-2"}`}
          >
            <span id={titleId} className={showEdit ? "sr-only" : undefined}>
              ブロック定義
            </span>
            {showEdit && (
              <span aria-hidden="true">
                {isAddingNew
                  ? "新規ブロック"
                  : `「${state.target?.originalName ?? ""}」を編集`}
              </span>
            )}
            {!showEdit && (
              <span className="ml-2 text-sm font-medium text-slate-500 dark:text-slate-400">
                {blocks.length}件
              </span>
            )}
          </h2>
          {!showEdit && (
            <>
              <button
                type="button"
                onClick={beginNew}
                className="min-h-11 flex-none touch-manipulation select-none rounded-[10px] px-3 text-sm font-bold text-blue-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-900/30"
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
                  className={iconButtonClass}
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
                        onClick={() => {
                          setSortDirection((d) =>
                            d === "asc" ? "desc" : "asc",
                          );
                          setMenuOpen(false);
                        }}
                        className="flex min-h-11 w-full items-center px-4 text-left text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        {sortDirection === "asc"
                          ? "降順に並べる"
                          : "昇順に並べる"}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={blocks.length === 0}
                        onClick={requestDeleteAll}
                        className="flex min-h-11 w-full items-center px-4 text-left text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-900/30"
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
            aria-label="ブロック定義を閉じる"
            className={iconButtonClass}
          >
            <svg
              aria-hidden="true"
              className="pointer-events-none h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              viewBox="0 0 24 24"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        {!showEdit && (
          <>
            <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-4 py-2.5">
              <label className="relative block flex-none">
                <span className="sr-only">ブロック名で検索</span>
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  viewBox="0 0 24 24"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" />
                </svg>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="ブロック名で検索"
                  className="h-11 w-full rounded-[10px] border border-slate-300 bg-white pl-9 pr-3 text-[15px] text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                />
              </label>
              <div
                role="group"
                aria-label="文字の種類で絞り込み"
                className="-mx-4 flex flex-none gap-1.5 overflow-x-auto px-4"
              >
                {categoryOptions.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={category === option.key}
                    onClick={() => setCategory(option.key)}
                    className={`min-h-9 flex-none touch-manipulation select-none whitespace-nowrap rounded-full border px-3 text-[13px] font-bold transition-colors [-webkit-tap-highlight-color:transparent] ${
                      category === option.key
                        ? "border-blue-600 bg-blue-600 text-white"
                        : "border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    {option.label}
                    <span className="ml-1 font-medium opacity-80">
                      {option.count}
                    </span>
                  </button>
                ))}
              </div>
              <div
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
                data-testid="block-definition-tiles"
              >
                {blocks.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    ブロックが定義されていません。
                  </p>
                ) : visibleBlocks.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    条件に合うブロックはありません。
                  </p>
                ) : (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(54px,1fr))] gap-1.5 pb-1">
                    {visibleBlocks.map((b, i) => {
                      const kind = b.isWallBlock
                        ? "壁"
                        : b.cellGroups && b.cellGroups.length > 0
                          ? "複数範囲"
                          : "";
                      return (
                        <button
                          key={`${b.name}-${i}`}
                          type="button"
                          aria-pressed={listSelection === b}
                          aria-label={`${b.name}${kind ? ` [${kind}]` : ""} ${b.numberCells.length}セル${b.isAutoDetected ? " 自動検出" : ""}`}
                          onClick={() => setListSelection(b)}
                          className={`relative flex min-h-12 touch-manipulation select-none flex-col items-center justify-center rounded-lg px-1 text-slate-900 [-webkit-tap-highlight-color:transparent] ${
                            listSelection === b
                              ? "outline outline-[3px] -outline-offset-1 outline-blue-600"
                              : "outline outline-1 -outline-offset-1 outline-slate-300/70"
                          }`}
                        >
                          <svg
                            className="pointer-events-none absolute inset-0 h-full w-full rounded-lg"
                            viewBox="0 0 32 32"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                          >
                            <rect
                              width="32"
                              height="32"
                              fill={b.color || "#E3F2FD"}
                            />
                          </svg>
                          <span className="relative max-w-full truncate text-[15px] font-bold leading-tight">
                            {b.name}
                          </span>
                          <span className="relative text-[11px] leading-tight text-slate-700">
                            {b.numberCells.length}
                          </span>
                          {kind && (
                            <span
                              aria-hidden="true"
                              className={`absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full ${b.isWallBlock ? "bg-orange-600" : "bg-purple-600"}`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <p className="flex-none text-xs text-slate-500 dark:text-slate-400">
                数字はセル数です。ブロックを選ぶと編集できます。
              </p>
            </div>
            {listSelection && (
              <div
                className="flex flex-none items-center gap-2.5 border-t border-blue-200 bg-blue-50 px-4 py-2 dark:border-blue-900 dark:bg-blue-950"
                data-testid="block-definition-selection"
              >
                <span
                  aria-hidden="true"
                  className="relative flex h-9 w-9 flex-none items-center justify-center overflow-hidden rounded-lg text-[15px] font-bold text-slate-900"
                >
                  <svg
                    className="pointer-events-none absolute inset-0 h-full w-full rounded-lg"
                    viewBox="0 0 32 32"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <rect
                      width="32"
                      height="32"
                      fill={listSelection.color || "#E3F2FD"}
                    />
                  </svg>
                  <span className="relative">{listSelection.name}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold">
                    {listSelection.name}
                  </span>
                  <span className="block truncate text-xs text-slate-600 dark:text-slate-300">
                    {listSelection.numberCells.length}セル
                    {listSelection.isWallBlock && "・壁"}
                    {!listSelection.isWallBlock &&
                      listSelection.cellGroups &&
                      listSelection.cellGroups.length > 0 &&
                      "・複数範囲"}
                    {listSelection.isAutoDetected && "・自動検出"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => beginEdit(listSelection)}
                  className="min-h-10 flex-none touch-manipulation select-none rounded-[10px] bg-slate-900 px-4 text-sm font-bold text-white transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
                >
                  編集
                </button>
              </div>
            )}
            <div className="flex flex-none gap-2 border-t border-slate-200 px-4 py-2.5 dark:border-slate-700">
              <BottomOverlayInsetMarker sheet />
              <button
                type="button"
                onClick={handleClose}
                className="min-h-11 flex-1 touch-manipulation select-none rounded-[10px] border border-slate-300 px-3 text-[15px] font-bold text-slate-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleSaveBlocks}
                className="min-h-11 flex-[1.4] touch-manipulation select-none rounded-[10px] bg-blue-600 px-3 text-[15px] font-bold text-white transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-blue-700"
              >
                保存
              </button>
            </div>
          </>
        )}

        {showEdit && editingBlock && (
          <>
            <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain px-4 py-3">
              <div>
                <label htmlFor={nameInputId} className={fieldLabelClass}>
                  ブロック名
                </label>
                <input
                  id={nameInputId}
                  type="text"
                  value={editingBlock.name || ""}
                  onChange={(e) =>
                    dispatch({
                      type: "patch",
                      patch: { name: e.target.value },
                    })
                  }
                  placeholder="例: ア, め, N"
                  className="h-11 w-full rounded-[10px] border border-slate-300 bg-white px-3 text-[15px] text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                />
              </div>

              <div>
                <span className={fieldLabelClass}>種類</span>
                <div
                  role="group"
                  aria-label="種類"
                  className="flex rounded-[10px] bg-slate-100 p-1 dark:bg-slate-900"
                >
                  {(
                    [
                      ["normal", "通常"],
                      ["multi", "複数範囲"],
                      ["wall", "壁"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={editMode === mode}
                      onClick={() => handleSwitchMode(mode)}
                      className={`min-h-9 flex-1 touch-manipulation select-none rounded-lg px-2 text-sm font-bold transition-colors [-webkit-tap-highlight-color:transparent] ${
                        editMode === mode
                          ? "bg-white text-slate-900 shadow dark:bg-slate-600 dark:text-white"
                          : "text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className={fieldLabelClass}>色</span>
                <div className="flex flex-wrap gap-1">
                  {BLOCK_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`色: ${c}`}
                      aria-pressed={editingBlock.color === c}
                      onClick={() =>
                        dispatch({ type: "patch", patch: { color: c } })
                      }
                      className="flex h-11 w-11 touch-manipulation select-none items-center justify-center [-webkit-tap-highlight-color:transparent]"
                    >
                      <span
                        className={`relative h-9 w-9 rounded-lg ${
                          editingBlock.color === c
                            ? "outline outline-[3px] outline-offset-1 outline-blue-600"
                            : "outline outline-1 outline-slate-300"
                        }`}
                      >
                        <svg
                          className="pointer-events-none absolute inset-0 h-full w-full rounded-lg"
                          viewBox="0 0 32 32"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                        >
                          <rect width="32" height="32" fill={c} />
                        </svg>
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className={fieldLabelClass}>範囲</span>
                <div className="flex flex-col gap-2 rounded-[10px] border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-900">
                  <div>
                    <div className="text-[15px] font-bold">
                      検出セル: {previewNumberCells.length}個
                      {previewValues.length > 0 && (
                        <span className="ml-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                          {previewSummary}
                        </span>
                      )}
                    </div>
                    {previewNumberCells.length > 0 ? (
                      <div className="mt-1.5 flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                        {previewNumberCells.map((c, i) => (
                          <span
                            key={i}
                            className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800 dark:bg-green-900/40 dark:text-green-300"
                          >
                            {c.value}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        範囲を指定してください
                      </p>
                    )}
                  </div>

                  {editMode === "normal" && (
                    <>
                      {hasNormalRange && (
                        <div className="text-xs text-slate-600 dark:text-slate-300">
                          範囲: 行{editingBlock.startRow}-{editingBlock.endRow},
                          列{editingBlock.startCol}-{editingBlock.endCol}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={handleStartCornerSelection}
                        className={outlineButtonClass}
                      >
                        マップ上で4つの角をクリックして選択
                      </button>
                    </>
                  )}

                  {editMode === "multi" && (
                    <>
                      {inheritedGroups && (
                        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                          自動検出された範囲（{inheritedGroups.length}
                          か所）を使っています。範囲を追加すると、追加した範囲だけに置き換わります。
                        </p>
                      )}
                      {multiRanges.length > 0 && (
                        <div className="flex flex-col gap-1">
                          {multiRanges.map((r, i) => (
                            <div
                              key={i}
                              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white py-0.5 pl-2.5 pr-1 dark:border-slate-700 dark:bg-slate-800"
                            >
                              <span className="text-xs text-slate-600 dark:text-slate-300">
                                範囲{i + 1}: 行{r.startRow}-{r.endRow}, 列
                                {r.startCol}-{r.endCol}
                              </span>
                              <button
                                type="button"
                                aria-label={`範囲${i + 1}を外す`}
                                onClick={() =>
                                  dispatch({ type: "remove-range", index: i })
                                }
                                className={removeButtonClass}
                              >
                                ✕
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={handleStartMultiCornerSelection}
                        className={outlineButtonClass}
                      >
                        マップ上で4つの角をクリックして範囲を追加
                      </button>
                    </>
                  )}

                  {editMode === "wall" && (
                    <>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        セル群 (最大6)
                      </div>
                      {wallCellGroups.length > 0 && (
                        <div className="flex flex-col gap-1">
                          {wallCellGroups.map((g, i) => (
                            <div
                              key={i}
                              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white py-0.5 pl-2.5 pr-1 dark:border-slate-700 dark:bg-slate-800"
                            >
                              <span className="text-xs text-slate-600 dark:text-slate-300">
                                {g.type === "range"
                                  ? `範囲(${g.startRow},${g.startCol})-(${g.endRow},${g.endCol})`
                                  : `個別${g.cells?.length}セル`}
                              </span>
                              <button
                                type="button"
                                aria-label={`セル群${i + 1}を外す`}
                                onClick={() =>
                                  dispatch({ type: "remove-group", index: i })
                                }
                                className={removeButtonClass}
                              >
                                ✕
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleStartRangeSelection}
                          disabled={wallCellGroups.length >= 6}
                          className={outlineButtonClass}
                        >
                          + 範囲追加
                        </button>
                        <button
                          type="button"
                          onClick={handleStartIndividualSelection}
                          disabled={wallCellGroups.length >= 6}
                          className={outlineButtonClass}
                        >
                          + 個別追加
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-none gap-2 border-t border-slate-200 px-4 py-2.5 dark:border-slate-700">
              <BottomOverlayInsetMarker sheet />
              {!isAddingNew && (
                <button
                  type="button"
                  disabled={!selectedBlock}
                  onClick={() => selectedBlock && requestDelete(selectedBlock)}
                  className="min-h-11 flex-none touch-manipulation select-none rounded-[10px] border border-red-500 px-4 text-[15px] font-bold text-red-600 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-red-50 disabled:opacity-50 dark:border-red-400 dark:text-red-400 dark:hover:bg-red-900/30"
                >
                  削除
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveBlock}
                className="min-h-11 flex-1 touch-manipulation select-none rounded-[10px] bg-blue-600 px-3 text-[15px] font-bold text-white transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-blue-700"
              >
                確定
              </button>
            </div>
          </>
        )}
      </div>
      {prompt.element}
    </div>
  );
};

export default BlockDefinitionPanel;

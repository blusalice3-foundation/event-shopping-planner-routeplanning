import React, {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useId,
  useRef,
} from "react";
import type { MapEditorSession } from "../../features/map/domain/mapEditorSession";
import type {
  HallEditorSave,
  HallEditorSync,
} from "../../app/ports/HallEditorCommandPort";
import { useHallEditorWrite } from "./useHallEditorWrite";
import { useModalDialogBehavior } from "../../hooks/useModalDialogBehavior";
import { useBackdropDismiss } from "../../hooks/useBackdropDismiss";
import { useMapPrompt } from "./MapPrompt";
import { BottomOverlayInsetMarker } from "../BottomOverlayInsetMarker";
import type { HallDefinition } from "../../types/map";
import { normalizeBlockName } from "../../utils/hallFallback";
import {
  HALL_BLOCK_CATEGORIES,
  HALL_COLORS,
  HallBackIcon,
  HallCloseIcon,
  HallColorSwatches,
  HallListRow,
  HallPanelFrame,
  HallSyncSection,
  HallUnassignedNote,
  hallBlockCategoryOf,
  hallDangerButtonClass,
  hallFieldLabelClass,
  hallGhostButtonClass,
  hallIconButtonClass,
  hallInputClass,
  hallOutlineButtonClass,
  hallPrimaryButtonClass,
  type HallBlockCategory,
} from "./HallPanelParts";

interface SimpleHallDefinitionPanelProps {
  isOpen: boolean;
  session?: MapEditorSession;
  onClose: () => void;
  halls: HallDefinition[];
  onUpdateHalls: HallEditorSave;
  availableBlocks: string[];
  eventDates?: string[];
  activeEventDate?: string;
  onSyncToOtherDates?: HallEditorSync;
}

interface EditingHall {
  id: string;
  name: string;
  color: string;
  blockNames: string[];
}

type BlockFilter = "all" | "selected" | HallBlockCategory;

const createNewHall = (existingCount: number): EditingHall => ({
  id: `hall-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  name: "",
  color: HALL_COLORS[existingCount % HALL_COLORS.length],
  blockNames: [],
});

/** 一覧の内容を比べるための文字列（名前・色・ブロックと、その並び）。 */
const hallListSignature = (halls: readonly HallDefinition[]): string =>
  JSON.stringify(
    halls.map((hall) => [
      hall.id,
      hall.name,
      hall.color ?? "",
      hall.blockNames ?? [],
    ]),
  );

export const SimpleHallDefinitionPanel: React.FC<
  SimpleHallDefinitionPanelProps
> = ({
  isOpen,
  session,
  onClose,
  halls,
  onUpdateHalls,
  availableBlocks,
  eventDates = [],
  activeEventDate = "",
  onSyncToOtherDates,
}) => {
  const [localHalls, setLocalHalls] = useState<HallDefinition[]>(halls);
  const [editing, setEditing] = useState<EditingHall | null>(null);
  const [showSyncUI, setShowSyncUI] = useState(false);
  const [syncTargetDates, setSyncTargetDates] = useState<Set<string>>(
    new Set(),
  );
  const [nameError, setNameError] = useState("");
  const [blockQuery, setBlockQuery] = useState("");
  const [blockFilter, setBlockFilter] = useState<BlockFilter>("all");
  const nameErrorId = useId();

  const { busy, error, requiresReload, submit, canClose } =
    useHallEditorWrite(session);
  const handleClose = useCallback(() => {
    if (canClose()) onClose();
  }, [canClose, onClose]);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen,
    onEscape: handleClose,
  });
  const initialHalls = useRef(halls);
  initialHalls.current = halls;
  // 保存済みの一覧（開いたとき、または保存・同期が済んだときの内容）。
  // 未保存の編集があるかを、これと比べて決める。
  const savedHalls = useRef(halls);
  const applyCommittedHalls = useCallback((committed: HallDefinition[]) => {
    savedHalls.current = committed;
    setLocalHalls(committed);
  }, []);

  const otherDates = useMemo(
    () => eventDates.filter((d) => d !== activeEventDate),
    [eventDates, activeEventDate],
  );

  useEffect(() => {
    if (isOpen) {
      savedHalls.current = initialHalls.current;
      setLocalHalls(initialHalls.current);
      setEditing(null);
      setShowSyncUI(false);
      setSyncTargetDates(new Set());
      setNameError("");
    }
  }, [isOpen, session?.sessionId]);

  // ブロックが割り当てられているホール一覧
  const blockToHallsMap = useMemo(() => {
    const map = new Map<string, HallDefinition[]>();
    localHalls.forEach((h) => {
      h.blockNames?.forEach((b) => {
        const key = normalizeBlockName(b);
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(h);
      });
    });
    return map;
  }, [localHalls]);

  const unassignedBlockNames = useMemo(
    () =>
      availableBlocks.filter(
        (block) => !blockToHallsMap.has(normalizeBlockName(block)),
      ),
    [availableBlocks, blockToHallsMap],
  );

  const beginEditing = useCallback((hall: EditingHall) => {
    setEditing(hall);
    setNameError("");
    setBlockQuery("");
    setBlockFilter("all");
  }, []);

  const handleCreate = useCallback(() => {
    beginEditing(createNewHall(localHalls.length));
  }, [beginEditing, localHalls.length]);

  const handleSelectHall = useCallback(
    (hall: HallDefinition) => {
      beginEditing({
        id: hall.id,
        name: hall.name,
        color: hall.color || HALL_COLORS[0],
        blockNames: hall.blockNames ? [...hall.blockNames] : [],
      });
    },
    [beginEditing],
  );

  const handleToggleBlock = useCallback((block: string) => {
    setEditing((prev) => {
      if (!prev) return prev;
      // ブロック名は availableBlocks から厳密一致で追加/削除する。
      // 大小文字違いの "E" と "e" を区別したいため正規化はしない。
      const exists = prev.blockNames.includes(block);
      return {
        ...prev,
        blockNames: exists
          ? prev.blockNames.filter((b) => b !== block)
          : [...prev.blockNames, block],
      };
    });
  }, []);

  const prompt = useMapPrompt();
  const { confirm: confirmPrompt } = prompt;
  const handleSaveEditing = useCallback(() => {
    if (!editing) return;
    if (!editing.name.trim()) {
      // 入力の誤りは、その項目の下に表示する。
      setNameError("ホール名を入力してください。");
      return;
    }
    const saved: HallDefinition = {
      id: editing.id,
      name: editing.name.trim(),
      vertices: [],
      color: editing.color,
      blockNames:
        editing.blockNames.length > 0 ? editing.blockNames : undefined,
    };
    setLocalHalls((prev) => {
      const idx = prev.findIndex((h) => h.id === editing.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = saved;
        return next;
      }
      return [...prev, saved];
    });
    setEditing(null);
  }, [editing]);

  const handleDeleteEditing = useCallback(async () => {
    if (!editing) return;
    const accepted = await confirmPrompt({
      title: `ホール「${editing.name}」を削除しますか？`,
      message: "「保存」を押すまで、保存された定義は変わりません。",
      confirmLabel: "削除",
      danger: true,
    });
    if (!accepted) return;
    setLocalHalls((prev) => prev.filter((h) => h.id !== editing.id));
    setEditing(null);
  }, [confirmPrompt, editing]);

  const handleCancelEditing = useCallback(() => {
    setEditing(null);
    setNameError("");
  }, []);

  const handleConfirmAll = useCallback(async () => {
    if (editing) return;
    const saved = await submit(
      () => onUpdateHalls(localHalls, session),
      applyCommittedHalls,
    );
    if (saved) onClose();
  }, [
    applyCommittedHalls,
    editing,
    localHalls,
    onUpdateHalls,
    onClose,
    session,
    submit,
  ]);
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
      editing ||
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
      applyCommittedHalls,
    );
    if (saved) {
      setShowSyncUI(false);
      setSyncTargetDates(new Set());
    }
  }, [
    applyCommittedHalls,
    busy,
    confirmPrompt,
    editing,
    localHalls,
    onSyncToOtherDates,
    requiresReload,
    session,
    submit,
    syncTargetDates,
  ]);

  const handleSyncAll = useCallback(async () => {
    if (
      editing ||
      busy ||
      requiresReload ||
      !onSyncToOtherDates ||
      otherDates.length === 0
    )
      return;
    if (
      !(await confirmPrompt({
        title: `他のすべての日（${otherDates.length}日分）のホール定義を上書きしますか？`,
        message: "他の日のホール定義を、この日の内容で置き換えます。",
        confirmLabel: "上書きする",
      }))
    )
      return;
    const saved = await submit(
      () => onSyncToOtherDates(otherDates, localHalls, session),
      applyCommittedHalls,
    );
    if (saved) {
      setShowSyncUI(false);
      setSyncTargetDates(new Set());
    }
  }, [
    applyCommittedHalls,
    busy,
    confirmPrompt,
    editing,
    localHalls,
    onSyncToOtherDates,
    otherDates,
    requiresReload,
    session,
    submit,
  ]);

  const selectedBlockSet = useMemo(
    () => new Set(editing?.blockNames ?? []),
    [editing?.blockNames],
  );
  const blockFilterOptions = useMemo(() => {
    const counts = new Map<HallBlockCategory, number>();
    availableBlocks.forEach((block) => {
      const key = hallBlockCategoryOf(block);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return [
      {
        key: "all" as BlockFilter,
        label: "すべて",
        count: availableBlocks.length,
      },
      ...HALL_BLOCK_CATEGORIES.filter((c) => counts.has(c.key)).map((c) => ({
        key: c.key as BlockFilter,
        label: c.label,
        count: counts.get(c.key) ?? 0,
      })),
      {
        key: "selected" as BlockFilter,
        label: "選択中",
        count: selectedBlockSet.size,
      },
    ];
  }, [availableBlocks, selectedBlockSet]);
  const visibleBlocks = useMemo(() => {
    const query = blockQuery.trim().toLowerCase();
    return availableBlocks.filter((block) => {
      if (query && !block.toLowerCase().includes(query)) return false;
      if (blockFilter === "all") return true;
      if (blockFilter === "selected") return selectedBlockSet.has(block);
      return hallBlockCategoryOf(block) === blockFilter;
    });
  }, [availableBlocks, blockFilter, blockQuery, selectedBlockSet]);

  // パネルの外の暗い部分で閉じるとき、未保存の編集があれば確認する
  // （アイテム編集のダイアログと同じ判定）。
  const backdropProps = useBackdropDismiss({
    onDismiss: handleClose,
    disabled: busy,
    hasUnsavedChanges: () => {
      if (
        hallListSignature(localHalls) !== hallListSignature(savedHalls.current)
      )
        return true;
      if (!editing) return false;
      const original = localHalls.find((hall) => hall.id === editing.id);
      // 新規のホールは、名前かブロックを入れた時点で、未保存とみなす。
      if (!original)
        return editing.name.trim() !== "" || editing.blockNames.length > 0;
      return (
        editing.name !== original.name ||
        editing.color !== (original.color || HALL_COLORS[0]) ||
        JSON.stringify(editing.blockNames) !==
          JSON.stringify(original.blockNames ?? [])
      );
    },
  });

  if (!isOpen) return null;

  const isExistingHall =
    !!editing && localHalls.some((h) => h.id === editing.id);
  const canSync =
    !!onSyncToOtherDates && otherDates.length > 0 && localHalls.length > 0;

  return (
    <HallPanelFrame
      dialogRef={dialogRef}
      onKeyDown={onDialogKeyDown}
      label="ホール定義（ブロック割当）"
      busy={busy}
      backdropProps={backdropProps}
      testId="simple-hall-definition-layer"
    >
      <div className="flex flex-none items-center gap-1 border-b border-slate-200 py-1 pl-2 pr-1 dark:border-slate-700">
        {editing && (
          <button
            type="button"
            onClick={handleCancelEditing}
            aria-label="一覧へ戻る"
            className={hallIconButtonClass}
          >
            <HallBackIcon />
          </button>
        )}
        <h2
          className={`min-w-0 flex-1 truncate text-[17px] font-bold ${editing ? "" : "pl-2"}`}
        >
          {editing ? (
            isExistingHall ? (
              `「${localHalls.find((h) => h.id === editing.id)?.name ?? ""}」を編集`
            ) : (
              "新規ホール"
            )
          ) : (
            <>
              ホール定義
              <span className="ml-2 text-sm font-medium text-slate-500 dark:text-slate-400">
                ブロック割当・{localHalls.length}件
              </span>
            </>
          )}
        </h2>
        {!editing && (
          <button
            type="button"
            onClick={handleCreate}
            className="min-h-11 flex-none touch-manipulation select-none whitespace-nowrap rounded-[10px] px-3 text-sm font-bold text-blue-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-900/30"
          >
            + 新規
          </button>
        )}
        <button
          type="button"
          onClick={handleClose}
          aria-label="閉じる"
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

      {!editing && (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-4 py-2.5">
            {localHalls.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                ホールがまだ定義されていません
              </p>
            ) : (
              localHalls.map((hall) => {
                const blockCount = hall.blockNames?.length || 0;
                return (
                  <HallListRow
                    key={hall.id}
                    name={hall.name}
                    color={hall.color}
                    meta={
                      blockCount > 0
                        ? `${blockCount}ブロック: ${hall.blockNames!.join(", ")}`
                        : "ブロック未割当"
                    }
                    onSelect={() => handleSelectHall(hall)}
                  />
                );
              })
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
                dates={otherDates}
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
            <BottomOverlayInsetMarker sheet />
            <button
              type="button"
              onClick={handleClose}
              className={`${hallGhostButtonClass} flex-1`}
            >
              キャンセル
            </button>
            <button
              type="button"
              disabled={busy || requiresReload}
              onClick={() => {
                void handleConfirmAll();
              }}
              className={`${hallPrimaryButtonClass} flex-[1.4]`}
            >
              保存
            </button>
          </div>
        </>
      )}

      {editing && (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain px-4 py-3">
            <div>
              <label className={hallFieldLabelClass}>
                ホール名
                <input
                  type="text"
                  value={editing.name}
                  onChange={(e) => {
                    setNameError("");
                    setEditing({ ...editing, name: e.target.value });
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
              <span className={hallFieldLabelClass}>色</span>
              <HallColorSwatches
                value={editing.color}
                onChange={(color) => setEditing({ ...editing, color })}
              />
            </div>

            <div>
              <span className={hallFieldLabelClass}>
                所属ブロック ({editing.blockNames.length}個選択中)
              </span>
              {availableBlocks.length === 0 ? (
                <p className="py-2 text-[13px] text-slate-500 dark:text-slate-400">
                  利用可能なブロックがありません
                </p>
              ) : (
                <div className="space-y-2">
                  <input
                    type="search"
                    value={blockQuery}
                    onChange={(e) => setBlockQuery(e.target.value)}
                    placeholder="ブロック名で検索"
                    aria-label="ブロック名で検索"
                    className={`${hallInputClass} border-slate-300 dark:border-slate-600`}
                  />
                  <div
                    role="group"
                    aria-label="ブロックの絞り込み"
                    className="-mx-4 flex gap-1.5 overflow-x-auto px-4"
                  >
                    {blockFilterOptions.map((option) => (
                      <button
                        key={option.key}
                        type="button"
                        aria-pressed={blockFilter === option.key}
                        onClick={() => setBlockFilter(option.key)}
                        className={`min-h-9 flex-none touch-manipulation select-none whitespace-nowrap rounded-full border px-3 text-[13px] font-bold transition-colors [-webkit-tap-highlight-color:transparent] ${
                          blockFilter === option.key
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
                  {visibleBlocks.length === 0 ? (
                    <p className="py-3 text-center text-[13px] text-slate-500 dark:text-slate-400">
                      条件に合うブロックはありません。
                    </p>
                  ) : (
                    <div
                      className="grid grid-cols-[repeat(auto-fill,minmax(54px,1fr))] gap-1.5"
                      data-testid="simple-hall-block-tiles"
                    >
                      {visibleBlocks.map((block) => {
                        const otherHalls = (
                          blockToHallsMap.get(normalizeBlockName(block)) || []
                        ).filter((h) => h.id !== editing.id);
                        // 厳密一致: "E" と "e" は別ブロックとして扱う
                        const checked = selectedBlockSet.has(block);
                        const otherNames = otherHalls
                          .map((h) => h.name)
                          .join("・");
                        return (
                          <button
                            key={block}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            aria-label={
                              otherNames
                                ? `${block}（${otherNames}にも割当済み）`
                                : block
                            }
                            title={
                              otherNames
                                ? `${otherNames}にも割当済み`
                                : undefined
                            }
                            onClick={() => handleToggleBlock(block)}
                            className={`relative flex min-h-12 touch-manipulation select-none items-center justify-center rounded-lg border-2 px-1 text-[15px] font-bold transition-colors [-webkit-tap-highlight-color:transparent] ${
                              checked
                                ? "border-blue-600 bg-blue-600 text-white"
                                : "border-slate-300 text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-100 dark:hover:bg-slate-700"
                            }`}
                          >
                            <span className="max-w-full truncate">{block}</span>
                            {otherHalls.length > 0 && (
                              <svg
                                className="absolute right-0.5 top-0.5 h-2.5 w-2.5"
                                viewBox="0 0 10 10"
                                aria-hidden="true"
                              >
                                <circle
                                  cx="5"
                                  cy="5"
                                  r="4.5"
                                  fill={otherHalls[0].color || HALL_COLORS[0]}
                                  stroke="#b45309"
                                  strokeWidth="1"
                                />
                              </svg>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                同じブロックを複数のホールに割り当てることができます。右上の丸は、他のホールにも割り当て済みの印です。
              </p>
            </div>
          </div>
          <div className="flex flex-none gap-2 border-t border-slate-200 px-4 py-2.5 dark:border-slate-700">
            <BottomOverlayInsetMarker sheet />
            {isExistingHall && (
              <button
                type="button"
                onClick={() => void handleDeleteEditing()}
                className={hallDangerButtonClass}
              >
                削除
              </button>
            )}
            <button
              type="button"
              onClick={handleCancelEditing}
              className={`${hallGhostButtonClass} flex-1`}
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={handleSaveEditing}
              className={`${hallPrimaryButtonClass} flex-[1.4]`}
            >
              確定
            </button>
          </div>
        </>
      )}
      {prompt.element}
    </HallPanelFrame>
  );
};

export default SimpleHallDefinitionPanel;

import { parseGroupId } from "../../utils/hallGrouping";
import React, { useState, useCallback } from "react";
import { HallDefinition, HallRouteSettings } from "../../types/map";
import { useModalDialogBehavior } from "../../hooks/useModalDialogBehavior";
import { BottomOverlayInsetMarker } from "../BottomOverlayInsetMarker";

interface HallOrderPanelProps {
  isOpen: boolean;
  onClose: () => void;
  halls: HallDefinition[];
  hallRouteSettings: HallRouteSettings;
  onUpdateHallRouteSettings: (settings: HallRouteSettings) => void;
  getItemCountInHall: (hallId: string) => number;
  onReorderExecuteList?: (hallOrder: string[]) => void; // 実行列並び替えコールバック
}

// グループの表示名を取得
const getGroupDisplayName = (
  groupId: string | null,
  halls: HallDefinition[],
): string => {
  if (groupId === null) return "ホール未定義";
  if (groupId === "undefined") return "ホール未定義";
  if (groupId === "undefined:highest") return "ホール未定義最優先";
  if (groupId === "undefined:priority") return "ホール未定義優先";

  const { hallId, priority } = parseGroupId(groupId);
  const hall = halls.find((h) => h.id === hallId);
  const hallName = hall?.name || "ホール未定義";

  if (priority === "highest") return `${hallName}最優先`;
  if (priority === "priority") return `${hallName}優先`;
  return hallName;
};

const DEFAULT_GROUP_COLOR = "#9CA3AF";

const normalizeOpaqueHexColor = (value: string | undefined): string | null => {
  const match = /^#?([0-9A-F]{3}|[0-9A-F]{6})$/i.exec(value?.trim() ?? "");
  if (!match) return null;
  const compactHex = match[1];
  const expandedHex =
    compactHex.length === 3
      ? compactHex
          .split("")
          .map((character) => character.repeat(2))
          .join("")
      : compactHex;
  return `#${expandedHex.toUpperCase()}`;
};

// グループの色を取得
const getGroupColor = (
  groupId: string | null,
  halls: HallDefinition[],
): string => {
  const { hallId, priority } = parseGroupId(groupId);

  if (priority === "highest") return "#B91C1C"; // 赤 (red-700)
  if (priority === "priority") return "#C2410C"; // オレンジ (orange-700)

  const hall = halls.find((h) => h.id === hallId);
  return normalizeOpaqueHexColor(hall?.color) ?? DEFAULT_GROUP_COLOR;
};

const getBadgeTextClass = (backgroundColor: string): string => {
  const expandedHex =
    normalizeOpaqueHexColor(backgroundColor)?.slice(1) ??
    DEFAULT_GROUP_COLOR.slice(1);

  const channels = [0, 2, 4].map((offset) =>
    parseInt(expandedHex.slice(offset, offset + 2), 16),
  );
  const [red, green, blue] = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const whiteContrast = 1.05 / (luminance + 0.05);
  const blackContrast = (luminance + 0.05) / 0.05;

  return whiteContrast >= blackContrast ? "text-white" : "text-black";
};

const HallOrderPanel: React.FC<HallOrderPanelProps> = ({
  isOpen,
  onClose,
  halls,
  hallRouteSettings,
  onUpdateHallRouteSettings,
  getItemCountInHall,
  onReorderExecuteList,
}) => {
  const [localOrder, setLocalOrder] = useState<string[]>(
    hallRouteSettings.hallOrder,
  );
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen,
    onEscape: onClose,
  });

  // 閉じても残るマップ内のパネルは、開くたびに現在の巡回設定を読み直す。
  React.useEffect(() => {
    if (isOpen) setLocalOrder(hallRouteSettings.hallOrder);
  }, [isOpen, hallRouteSettings.hallOrder]);

  // 保存
  const handleSave = useCallback(() => {
    onUpdateHallRouteSettings({
      ...hallRouteSettings,
      hallOrder: localOrder,
    });
    onClose();
  }, [localOrder, hallRouteSettings, onUpdateHallRouteSettings, onClose]);

  // グループ内のアイテム数を取得（優先度対応）
  const getGroupItemCount = useCallback(
    (groupId: string): number => {
      // 通常のホールIDの場合はそのまま
      const { hallId, priority } = parseGroupId(groupId);

      // 優先度付きグループは個別にカウントが必要
      // ここでは簡略化のため、ベースのホールIDでカウントを取得
      // 実際には優先度ごとのカウントが必要な場合は、propsを拡張する
      if (priority !== "none") {
        // 優先度付きグループは常に表示（アイテムがあると仮定）
        return getItemCountInHall(groupId);
      }

      return getItemCountInHall(hallId || groupId);
    },
    [getItemCountInHall],
  );

  // ▲▼：画面に並べている「訪問先があるグループ」の中で、隣のグループと入れ替える。
  // 全体の並びの隣と入れ替えると、隣が訪問先の無いグループ（画面の下に別に並べる）のとき、
  // 押しても見た目の順が変わらない。訪問先の無いグループの位置は、動かさない。
  const moveAmongShownGroups = useCallback(
    (groupId: string, direction: -1 | 1) => {
      setLocalOrder((prev) => {
        const shown = prev.filter((id) => getGroupItemCount(id) > 0);
        const neighbour = shown[shown.indexOf(groupId) + direction];
        const from = prev.indexOf(groupId);
        const to = neighbour === undefined ? -1 : prev.indexOf(neighbour);
        if (from < 0 || to < 0) return prev;
        const next = [...prev];
        [next[from], next[to]] = [next[to], next[from]];
        return next;
      });
    },
    [getGroupItemCount],
  );

  if (!isOpen) return null;

  // 訪問先があるグループのみ表示
  const groupsWithItems = localOrder.filter(
    (groupId) => getGroupItemCount(groupId) > 0,
  );
  const groupsWithoutItems = localOrder.filter(
    (groupId) => getGroupItemCount(groupId) === 0,
  );

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="hall-order-title"
      onKeyDown={onDialogKeyDown}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
    >
      <div className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-xl dark:bg-slate-800 sm:rounded-2xl sm:pb-0">
        {/* ヘッダー */}
        <div className="flex flex-none items-center justify-between border-b border-slate-200 py-1 pl-4 pr-1 dark:border-slate-700">
          <h2
            id="hall-order-title"
            className="min-w-0 truncate text-[17px] font-bold text-slate-900 dark:text-white"
          >
            ホール間移動順序
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="ホール間移動順序を閉じる"
            className="flex h-11 w-11 flex-none touch-manipulation items-center justify-center rounded-full text-slate-600 [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700"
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

        {/* コンテンツ */}
        <div className="flex-1 overflow-auto p-4">
          {localOrder.length === 0 ? (
            <p className="text-center text-slate-500 dark:text-slate-400 py-8">
              ホールが定義されていません
            </p>
          ) : (
            <>
              {/* 訪問先があるグループ */}
              {groupsWithItems.length > 0 && (
                <div className="mb-4">
                  <h3 className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                    訪問先があるグループ（この順序で回ります）
                  </h3>
                  <div className="space-y-2">
                    {groupsWithItems.map((groupId, displayIndex) => {
                      const itemCount = getGroupItemCount(groupId);
                      const { priority } = parseGroupId(groupId);
                      const displayName = getGroupDisplayName(groupId, halls);
                      const color = getGroupColor(groupId, halls);

                      return (
                        <div
                          key={groupId}
                          className={`flex items-center gap-2 rounded-[10px] border py-1.5 pl-3 pr-1.5 ${
                            priority === "highest"
                              ? "bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800"
                              : priority === "priority"
                                ? "bg-orange-50 dark:bg-orange-900/20 border-orange-200 dark:border-orange-800"
                                : "bg-white dark:bg-slate-700 border-slate-200 dark:border-slate-600"
                          }`}
                        >
                          <span
                            className={`relative flex h-8 w-8 flex-shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-bold ${getBadgeTextClass(color)}`}
                          >
                            <svg
                              className="absolute inset-0 h-full w-full"
                              viewBox="0 0 32 32"
                              aria-hidden="true"
                            >
                              <circle cx="16" cy="16" r="16" fill={color} />
                            </svg>
                            <span className="relative">{displayIndex + 1}</span>
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="font-medium text-slate-900 dark:text-white truncate">
                              {displayName}
                            </div>
                            <div className="text-xs text-slate-700 dark:text-slate-200">
                              {itemCount}件の訪問先
                            </div>
                          </div>
                          <div className="flex flex-none gap-1.5">
                            <button
                              type="button"
                              onClick={() => moveAmongShownGroups(groupId, -1)}
                              disabled={displayIndex === 0}
                              aria-label={`${displayName}を上へ移動`}
                              className="flex h-11 w-11 touch-manipulation select-none items-center justify-center rounded-[10px] bg-slate-100 text-base text-slate-700 [-webkit-tap-highlight-color:transparent] hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-30 dark:bg-slate-600 dark:text-slate-200 dark:hover:bg-slate-500"
                            >
                              <span aria-hidden="true">▲</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => moveAmongShownGroups(groupId, 1)}
                              disabled={
                                displayIndex === groupsWithItems.length - 1
                              }
                              aria-label={`${displayName}を下へ移動`}
                              className="flex h-11 w-11 touch-manipulation select-none items-center justify-center rounded-[10px] bg-slate-100 text-base text-slate-700 [-webkit-tap-highlight-color:transparent] hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-30 dark:bg-slate-600 dark:text-slate-200 dark:hover:bg-slate-500"
                            >
                              <span aria-hidden="true">▼</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 訪問先がないグループ */}
              {groupsWithoutItems.length > 0 && (
                <div>
                  <h3 className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                    訪問先がないグループ（スキップされます）
                  </h3>
                  <div className="space-y-1">
                    {groupsWithoutItems.map((groupId) => {
                      const displayName = getGroupDisplayName(groupId, halls);
                      const color = getGroupColor(groupId, halls);

                      return (
                        <div
                          key={groupId}
                          className="flex items-center gap-2 rounded border border-slate-100 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800"
                        >
                          <svg
                            className="h-6 w-6 flex-shrink-0 rounded-full"
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                          >
                            <circle cx="12" cy="12" r="12" fill={color} />
                          </svg>
                          <span className="text-sm text-slate-700 dark:text-slate-300">
                            {displayName}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* フッター */}
        <div className="flex flex-none flex-col gap-2 border-t border-slate-200 px-4 py-2.5 dark:border-slate-700">
          <BottomOverlayInsetMarker sheet />
          {onReorderExecuteList && groupsWithItems.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onReorderExecuteList(localOrder);
                onUpdateHallRouteSettings({
                  ...hallRouteSettings,
                  hallOrder: localOrder,
                });
              }}
              className="min-h-11 w-full touch-manipulation select-none whitespace-nowrap rounded-[10px] bg-amber-700 px-4 text-[15px] font-bold text-white [-webkit-tap-highlight-color:transparent] hover:bg-amber-800"
              title="実行列のアイテムをグループ順序に従って並び替えます"
            >
              🔄 実行列を並び替え
            </button>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 flex-1 touch-manipulation select-none whitespace-nowrap rounded-[10px] border border-slate-300 px-4 text-[15px] font-bold text-slate-700 [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="min-h-11 flex-[1.4] touch-manipulation select-none whitespace-nowrap rounded-[10px] bg-blue-600 px-4 text-[15px] font-bold text-white [-webkit-tap-highlight-color:transparent] hover:bg-blue-700"
            >
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default HallOrderPanel;

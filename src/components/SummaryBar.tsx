import React, { useEffect, useId, useMemo, useRef } from "react";
import { ShoppingItem } from "../types/item";
import { useCarriedOverItemIds } from "../app/state/carriedOverItems";
import { carriedOverRemaining } from "../utils/carriedOverItems";
import {
  getLimitedPurchaseCounts,
  getPlannedBudgetQuantity,
  getSafePriceForCalculation,
  isCountedAsPurchased,
} from "../utils/purchaseQuantity";
import { SpaceNavigatorFooterButton } from "../features/space-navigation/components/SpaceNavigatorFooterButton";
import { useOptionalSpaceNavigator } from "../features/space-navigation/SpaceNavigatorContext";
import { useOptionalTourSummary } from "../features/tour-summary/TourSummaryContext";
import { StatusSlot } from "../features/app-shell/statusSlots";
import {
  FooterUiVisibilityToggle,
  useUiVisibilityToggle,
} from "../features/app-shell/uiVisibilityToggle";
import {
  clearFooterHeightAttribute,
  setFooterHeightAttribute,
} from "../styles/runtimeLayoutAttributes";

interface SummaryBarProps {
  items: ShoppingItem[];
  layoutMode?: "pc" | "smartphone";
  filterLabel?: string;
  onFilterToggle?: () => void;
}

const SummaryBar: React.FC<SummaryBarProps> = ({
  items,
  layoutMode = "pc",
  filterLabel,
  onFilterToggle,
}) => {
  const barRef = useRef<HTMLDivElement>(null);
  const footerHeightOwnerId = useId();
  const spaceNavigator = useOptionalSpaceNavigator();
  const spaceNavigatorFooterEnabled = Boolean(
    spaceNavigator?.settings.footerButtonVisible,
  );

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;

    const updateHeight = () => {
      setFooterHeightAttribute(footerHeightOwnerId, el.offsetHeight);
    };

    const observer = new ResizeObserver(updateHeight);
    observer.observe(el);
    updateHeight();

    return () => {
      observer.disconnect();
      clearFooterHeightAttribute(footerHeightOwnerId);
    };
  }, [footerHeightOwnerId]);

  // 引継ぎ中の限数のアイテムは、購入済みに数えず、残りの分を「残りの合計」に足す
  // （共有していないイベントでは、空の集合）。
  const carriedOver = useCarriedOverItemIds();

  const summary = useMemo(() => {
    const totalItems = items.length;
    const purchasedItems = items.filter(
      (item) =>
        isCountedAsPurchased(item) &&
        carriedOverRemaining(item, carriedOver) === 0,
    ).length;
    const limitedCounts = getLimitedPurchaseCounts(items);

    const remainingCost = items.reduce(
      (sum, item) =>
        sum +
        getSafePriceForCalculation(item.price) *
          (item.purchaseStatus === "None" ||
          item.purchaseStatus === "Postpone" ||
          item.purchaseStatus === "Late"
            ? getPlannedBudgetQuantity(item)
            : carriedOverRemaining(item, carriedOver)),
      0,
    );

    return {
      totalItems,
      purchasedItems,
      limitedMissingItems: limitedCounts.missing,
      remainingCost,
    };
  }, [items, carriedOver]);

  const purchasedSummary = (
    <div
      className={
        layoutMode === "smartphone"
          ? "text-sm leading-5 text-slate-700 dark:text-slate-300"
          : "text-slate-700 dark:text-slate-300"
      }
    >
      <span className="font-semibold tabular-nums">
        {summary.purchasedItems}
      </span>{" "}
      / <span className="tabular-nums">{summary.totalItems}</span> 件購入済み
      {summary.limitedMissingItems > 0 && (
        <span className="ml-2 text-orange-600 dark:text-orange-300">
          限数未入力 {summary.limitedMissingItems}件
        </span>
      )}
    </div>
  );

  const filterButton =
    filterLabel && onFilterToggle ? (
      <button
        onClick={onFilterToggle}
        className={`touch-manipulation select-none rounded-md bg-blue-100 font-medium text-blue-600 [-webkit-tap-highlight-color:transparent] transition-colors duration-200 hover:bg-blue-200 dark:bg-blue-900/50 dark:text-blue-300 dark:hover:bg-blue-900 ${
          layoutMode === "smartphone"
            ? "min-h-11 min-w-11 px-2 py-1 text-sm"
            : "px-3 py-1.5 text-sm"
        }`}
        title="購入状態フィルタ切替"
        aria-label={`購入状態フィルタ切替（現在: ${filterLabel}）`}
        type="button"
      >
        {filterLabel}
      </button>
    ) : null;

  const spaceNavigatorButton = (
    <SpaceNavigatorFooterButton compact={layoutMode === "smartphone"} />
  );

  // フッターの空き。共有中だけ、同期の状態のアイコンが入る。
  const statusSlot = (
    <StatusSlot name="footer" className="relative h-10 w-10 flex-none" />
  );

  // 「画面要素をすべて表示」の切り替え。ヘッダーやタブを隠す設定のときだけ、左端に入る。
  const hasUiVisibilityToggle = useUiVisibilityToggle() !== null;
  const uiVisibilityToggle = <FooterUiVisibilityToggle className="h-10 w-10" />;

  // 実行モードで参加日を開いている間は、「残りの合計」を押すと、巡回のサマリーが開く。
  const openTourSummary = useOptionalTourSummary()?.open ?? null;
  const remainingSummaryClass =
    layoutMode === "smartphone"
      ? "flex flex-wrap items-baseline gap-x-1 leading-5"
      : "";
  const remainingSummaryContent = (
    <>
      <span
        className={
          layoutMode === "smartphone"
            ? "text-xs text-slate-500 dark:text-slate-400"
            : "text-sm text-slate-500 dark:text-slate-400"
        }
      >
        残りの合計{" "}
      </span>
      <span
        className={`font-bold text-blue-600 dark:text-blue-400 tabular-nums whitespace-nowrap ${
          layoutMode === "smartphone" ? "text-lg" : "text-xl"
        }`}
      >
        ¥{summary.remainingCost.toLocaleString()}
      </span>
    </>
  );
  // 押せる範囲は、周りへ少し広げる（見た目と並びは、押せないときと同じ）。
  const remainingSummary = openTourSummary ? (
    <button
      type="button"
      onClick={openTourSummary}
      title="巡回のサマリーを表示"
      className={`relative rounded text-left after:absolute after:-inset-2 after:content-[''] ${remainingSummaryClass}`}
    >
      {remainingSummaryContent}
    </button>
  ) : (
    <div className={remainingSummaryClass}>{remainingSummaryContent}</div>
  );

  return (
    <div
      ref={barRef}
      className={`fixed bottom-0 left-0 right-0 z-20 border-t border-slate-200 bg-white/80 shadow-t-lg backdrop-blur-sm dark:border-slate-700 dark:bg-slate-800/80 ${
        spaceNavigatorFooterEnabled ? "pb-[env(safe-area-inset-bottom)]" : ""
      }`}
    >
      <div
        className={`max-w-4xl mx-auto ${
          layoutMode === "smartphone"
            ? "px-3 py-2"
            : "px-4 sm:px-6 lg:px-8 py-3"
        }`}
      >
        {layoutMode === "smartphone" ? (
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-left">
            {uiVisibilityToggle}
            <div className="flex flex-1 basis-32 flex-col justify-center">
              {purchasedSummary}
              {remainingSummary}
            </div>
            {/* 中身のある子が1つも無い間は、場所を取らない（空きだけのときを含む）。
                切り替えが左端にある間は、狭い幅で次の行へ折り返したときに、右へ寄せる。 */}
            <div
              className={`flex shrink-0 items-center gap-2 [&:not(:has(>:not(:empty)))]:hidden ${
                hasUiVisibilityToggle ? "ml-auto" : ""
              }`}
            >
              {filterButton}
              {spaceNavigatorButton}
              {statusSlot}
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row justify-between items-center text-center sm:text-left gap-2">
            {hasUiVisibilityToggle ? (
              // 縦に並ぶ幅でも、切り替えだけで1行を使わないよう、購入済みの件数と同じ行に置く。
              <div className="flex items-center gap-2">
                {uiVisibilityToggle}
                {purchasedSummary}
              </div>
            ) : (
              purchasedSummary
            )}
            {filterButton}
            {spaceNavigatorButton}
            {statusSlot}
            {remainingSummary}
          </div>
        )}
      </div>
    </div>
  );
};

export default SummaryBar;

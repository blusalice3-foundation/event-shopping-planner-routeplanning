import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { SpaceNavigatorFooterButton } from "../../features/space-navigation/components/SpaceNavigatorFooterButton";
import { useOptionalSpaceNavigator } from "../../features/space-navigation/SpaceNavigatorContext";
import { useOptionalTourSummary } from "../../features/tour-summary/TourSummaryContext";
import { StatusSlot } from "../../features/app-shell/statusSlots";
import {
  FooterUiVisibilityToggle,
  useUiVisibilityToggle,
} from "../../features/app-shell/uiVisibilityToggle";
import {
  clearFooterHeightAttribute,
  setFooterHeightAttribute,
} from "../../styles/runtimeLayoutAttributes";

interface FocusModeFooterPortalProps {
  compact?: boolean;
  layoutMode: "pc" | "smartphone";
  phaseDisplayName: string;
  currentPhaseIndex: number;
  currentPhaseVisitsLength: number;
  currentVisitNumber: number;
  totalVisits: number;
  purchasedCount: number;
  executeItemsLength: number;
  remainingCost: number;
  hasMapData: boolean;
  isMapVisible: boolean;
  onToggleMapVisibility: () => void;
  onLayoutModeChange: (mode: "pc" | "smartphone") => void;
}

// 下部の文字の大きさの段階。1行に収まらないときは、収まる段階まで小さくする。
// 先頭が通常の大きさ（上限）で、これより大きくはしない。
const FOOTER_TEXT_STEPS = [
  "text-[16px]",
  "text-[15px]",
  "text-[14px]",
  "text-[13px]",
  "text-[12px]",
  "text-[11px]",
  "text-[10px]",
] as const;

// 1行のフッター（スマートフォンで地図を出している間）は、この段まで縮めても収まらないとき、
// それ以上は縮めずに2行に積み、通常の大きさから合わせ直す（狭い端末のため）。
// それより小さい文字は、1行に並ぶ数が多いと読みにくい。
const COMPACT_SMALLEST_STEP_BEFORE_STACK =
  FOOTER_TEXT_STEPS.indexOf("text-[12px]");
const SMALLEST_STEP = FOOTER_TEXT_STEPS.length - 1;

// 2行に積む並び。1列目は左（切り替えとフェーズ）、2列目は同期の空き、3列目はボタン。
// 状況（ナビと件数と金額）は、2行目に、3列ぶんの幅で置く。
// 1列目の幅は中身より狭くならないので、収まらないときは、行の幅からはみ出して分かる。
const STACKED_ROW_LAYOUT = "grid grid-cols-[1fr_auto_auto] gap-x-[0.5em]";

// 「画面要素をすべて表示」の切り替えの大きさ。文字の大きさに合わせて変わるが、
// 押しやすさのために、2rem より小さくはしない。
const UI_VISIBILITY_TOGGLE_SIZE = "h-[2.25em] w-[2.25em] min-h-8 min-w-8";

export function FocusModeFooterPortal({
  compact = false,
  layoutMode,
  phaseDisplayName,
  currentPhaseIndex,
  currentPhaseVisitsLength,
  currentVisitNumber,
  totalVisits,
  purchasedCount,
  executeItemsLength,
  remainingCost,
  hasMapData,
  isMapVisible,
  onToggleMapVisibility,
  onLayoutModeChange,
}: FocusModeFooterPortalProps) {
  const footerRef = useRef<HTMLElement>(null);
  const footerHeightOwnerId = useId();
  const spaceNavigator = useOptionalSpaceNavigator();
  const spaceNavigatorFooterEnabled = Boolean(
    spaceNavigator?.settings.footerButtonVisible,
  );

  const openTourSummary = useOptionalTourSummary()?.open ?? null;
  const remainingCostContent = (
    <>
      {!compact && (
        <span className="text-[0.875em] text-slate-500 dark:text-slate-400">
          残りの合計:{" "}
        </span>
      )}
      <span
        className={
          compact
            ? "font-bold text-blue-600 dark:text-blue-400"
            : "font-bold text-[1.25em] text-blue-600 dark:text-blue-400"
        }
      >
        ¥{remainingCost.toLocaleString()}
      </span>
    </>
  );

  const rowRef = useRef<HTMLDivElement>(null);
  const [textStep, setTextStep] = useState(0);
  // 1行のフッターが、文字を縮めても収まらず、2行に積んでいるか。
  const [tight, setTight] = useState(false);
  const [footerWidth, setFooterWidth] = useState(0);
  const hasUiVisibilityToggle = useUiVisibilityToggle() !== null;
  // 表示する内容か幅が変わったら、通常の大きさから合わせ直す。
  const fitKey = [
    compact,
    layoutMode,
    footerWidth,
    phaseDisplayName,
    currentPhaseIndex,
    currentPhaseVisitsLength,
    currentVisitNumber,
    totalVisits,
    purchasedCount,
    executeItemsLength,
    remainingCost,
    hasMapData,
    hasUiVisibilityToggle,
    spaceNavigatorFooterEnabled,
    // 「ナビ」ボタンは、スペースの一覧が登録されてから現れる。
    spaceNavigator?.registration?.entries.length ?? 0,
    spaceNavigator?.registration?.layoutMode ?? "",
  ].join("|");
  // 中身の幅が後から変わったとき（ボタンの出現や書体の読み込み）に、収まりを確かめ直す。
  const [contentRevision, setContentRevision] = useState(0);
  const fittedKeyRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    if (fittedKeyRef.current !== fitKey) {
      fittedKeyRef.current = fitKey;
      if (textStep !== 0 || tight) {
        setTextStep(0);
        setTight(false);
        return;
      }
    }
    if (row.scrollWidth <= row.clientWidth) return;
    // 1行では、読める大きさで収まらない。2行に積んで、通常の大きさから合わせ直す。
    if (compact && !tight && textStep >= COMPACT_SMALLEST_STEP_BEFORE_STACK) {
      setTight(true);
      setTextStep(0);
      return;
    }
    if (textStep < SMALLEST_STEP) setTextStep(textStep + 1);
  }, [compact, contentRevision, fitKey, textStep, tight]);

  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (row.scrollWidth > row.clientWidth)
        setContentRevision((revision) => revision + 1);
    });
    for (const child of row.children) observer.observe(child);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = footerRef.current;
    if (!element) return;
    const updateHeight = () => {
      setFooterHeightAttribute(footerHeightOwnerId, element.offsetHeight);
      setFooterWidth(element.offsetWidth);
    };
    const observer = new ResizeObserver(updateHeight);
    observer.observe(element);
    updateHeight();
    return () => {
      observer.disconnect();
      clearFooterHeightAttribute(footerHeightOwnerId);
    };
  }, [footerHeightOwnerId]);

  return ReactDOM.createPortal(
    <footer
      ref={footerRef}
      id="focus-mode-footer"
      aria-label="集中モード操作"
      className={`fixed bottom-0 left-0 right-0 ${
        compact
          ? "bg-white/90 dark:bg-slate-800/90"
          : "bg-white/80 dark:bg-slate-800/80"
      } ${
        spaceNavigatorFooterEnabled ? "pb-[env(safe-area-inset-bottom)]" : ""
      } z-20 border-t border-slate-200 shadow-t-lg backdrop-blur-sm dark:border-slate-700`}
    >
      <div
        className={
          compact ? "px-4 py-2" : "max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-3"
        }
      >
        {/* 並びは、左（切り替えとフェーズ）、同期の空き、状況（ナビと件数と金額）、ボタン（地図と
            レイアウト）の順。横に並ぶ幅（PC と、スマートフォンで地図を出している間）は、この順で
            1行に並ぶ。縦に積む幅では、1行目に左・同期の空き・ボタン、2行目に状況を置いて、
            2行に収める（3行以上にはしない）。 */}
        <div
          ref={rowRef}
          data-footer-tight={tight || undefined}
          className={`items-center whitespace-nowrap ${FOOTER_TEXT_STEPS[textStep]} ${
            compact
              ? tight
                ? `${STACKED_ROW_LAYOUT} gap-y-1`
                : "flex gap-x-[0.5em]"
              : `${STACKED_ROW_LAYOUT} gap-y-2 sm:flex sm:gap-x-[0.75em]`
          }`}
        >
          <div className="col-start-1 row-start-1 mr-auto flex items-center gap-[0.5em] text-slate-700 dark:text-slate-300">
            {/* 「画面要素をすべて表示」の切り替え。ヘッダーやタブを隠す設定のときだけ、左端に入る。 */}
            <FooterUiVisibilityToggle className={UI_VISIBILITY_TOGGLE_SIZE} />
            <div>
              <span
                className={
                  compact
                    ? "font-bold text-[1.125em] text-indigo-600 dark:text-indigo-400"
                    : "font-bold text-[1.25em] text-indigo-600 dark:text-indigo-400"
                }
              >
                {phaseDisplayName}: {currentPhaseIndex + 1}/
                {currentPhaseVisitsLength}
              </span>
              {!compact && (
                <span className="ml-[0.75em] text-[0.875em] text-slate-500 dark:text-slate-400">
                  ({currentVisitNumber}/{totalVisits})
                </span>
              )}
            </div>
          </div>
          {/* フッターの空き。共有中だけ、同期の状態のアイコンが入る。 */}
          <StatusSlot
            name="footer"
            className="relative col-start-2 row-start-1 h-[2.25em] w-[2.25em] flex-none"
          />
          <div
            className={`col-span-3 row-start-2 flex items-center ${
              compact
                ? "gap-[0.5em] justify-self-end"
                : "gap-[0.75em] justify-self-center"
            }`}
          >
            <SpaceNavigatorFooterButton compact={compact} scaleWithParent />
            <div
              className={
                compact
                  ? "text-[0.875em] text-slate-700 dark:text-slate-300"
                  : "text-slate-700 dark:text-slate-300"
              }
            >
              <span className="font-semibold">{purchasedCount}</span>
              {compact
                ? `/${executeItemsLength}`
                : ` / ${executeItemsLength} 件購入済み`}
            </div>
            {/* 「残りの合計」を押すと、巡回のサマリーが開く。押せる範囲は、周りへ少し広げる
                （見た目と並びは、押せないときと同じ）。 */}
            {openTourSummary ? (
              <button
                type="button"
                onClick={openTourSummary}
                title="巡回のサマリーを表示"
                aria-label={`残りの合計 ¥${remainingCost.toLocaleString()}、巡回のサマリーを表示`}
                className={`relative rounded after:absolute after:-inset-2 after:content-[''] ${
                  compact ? "text-[0.875em]" : ""
                }`}
              >
                {remainingCostContent}
              </button>
            ) : (
              <div className={compact ? "text-[0.875em]" : ""}>
                {remainingCostContent}
              </div>
            )}
          </div>
          <div
            className={`col-start-3 row-start-1 flex flex-none items-center ${
              compact ? "gap-[0.5em]" : "gap-[0.5em] sm:gap-[0.75em]"
            }`}
          >
            {hasMapData && (
              <button
                onClick={onToggleMapVisibility}
                className={`flex-none p-2 rounded-md transition-colors ${
                  isMapVisible
                    ? "bg-blue-600 text-white"
                    : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                }`}
                title={isMapVisible ? "マップを非表示" : "マップを表示"}
              >
                <MapIcon />
              </button>
            )}
            <button
              onClick={() => {
                if (compact || (hasMapData && isMapVisible)) {
                  onLayoutModeChange(compact ? "pc" : "smartphone");
                  return;
                }
                onLayoutModeChange(layoutMode === "pc" ? "smartphone" : "pc");
              }}
              className={
                compact || (hasMapData && isMapVisible)
                  ? "p-2 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                  : `p-2 rounded-md transition-colors ${
                      layoutMode === "smartphone"
                        ? "bg-blue-600 text-white"
                        : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                    }`
              }
              title={
                compact
                  ? "タブレット/PCモードに切替"
                  : layoutMode === "pc"
                    ? "スマートフォンモードに切替"
                    : "タブレット/PCモードに切替"
              }
              aria-label={
                compact
                  ? "タブレット/PCモードに切替"
                  : layoutMode === "pc"
                    ? "スマートフォンモードに切替"
                    : "タブレット/PCモードに切替"
              }
            >
              {compact || (hasMapData && isMapVisible) ? (
                compact ? (
                  <LaptopIcon />
                ) : (
                  <SmartphoneIcon />
                )
              ) : layoutMode === "smartphone" ? (
                <SmartphoneIcon />
              ) : (
                <LaptopIcon />
              )}
            </button>
          </div>
        </div>
      </div>
    </footer>,
    document.body,
  );
}

function MapIcon() {
  return (
    <svg
      className="w-5 h-5"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7"
      />
    </svg>
  );
}

function SmartphoneIcon() {
  return (
    <svg
      className="w-5 h-5"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z"
      />
    </svg>
  );
}

function LaptopIcon() {
  return (
    <svg
      className="w-5 h-5"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
      />
    </svg>
  );
}

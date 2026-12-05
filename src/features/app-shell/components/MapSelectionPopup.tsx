import { useId, useState, type ReactNode } from "react";
import { BottomOverlayInsetMarker } from "../../../components/BottomOverlayInsetMarker";

interface MapSelectionPopupProps {
  label: string;
  /** 何を設定しているか（例: 「東1ホール」設定中）。 */
  heading: string;
  /** いまの操作と進み具合（例: ホールの頂点をクリック (2/6)）。 */
  status: string;
  /** 下のバーに1行で出す補足（選んだ位置、または選び方）。 */
  detail?: string;
  /** 下のバーに並べるボタン。 */
  children: ReactNode;
}

// マップ上で角・頂点を選ぶあいだの案内。
// マップを広く使えるよう、案内は上の1行、操作は下の細いバーに分ける。
export default function MapSelectionPopup({
  label,
  heading,
  status,
  detail,
  children,
}: MapSelectionPopupProps) {
  const [isMinimized, setIsMinimized] = useState(false);
  const contentId = useId();
  const buttonLabel = `${label}を${isMinimized ? "元の表示に戻す" : "最小化"}`;

  return (
    <section
      aria-label={label}
      className={`fixed z-50 border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-800 ${
        isMinimized
          ? "bottom-[max(1rem,env(safe-area-inset-bottom,0px))] left-[max(1rem,env(safe-area-inset-left,0px))] h-11 w-11 rounded-lg border"
          : "inset-x-0 bottom-0 flex items-end gap-1.5 rounded-t-2xl border-t px-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] pt-2 md:bottom-4 md:mx-auto md:w-fit md:min-w-[30rem] md:rounded-xl md:border"
      }`}
    >
      <BottomOverlayInsetMarker />
      <button
        type="button"
        aria-label={buttonLabel}
        title={buttonLabel}
        aria-expanded={!isMinimized}
        aria-controls={contentId}
        onClick={(event) => {
          event.stopPropagation();
          setIsMinimized((previous) => !previous);
        }}
        className={`flex flex-none touch-manipulation items-center justify-center text-xl leading-none text-slate-700 [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-200 dark:hover:bg-slate-700 ${
          isMinimized
            ? "h-full w-full rounded-lg"
            : "h-11 w-10 rounded-[10px] border border-slate-300 dark:border-slate-600"
        }`}
      >
        <span aria-hidden="true">{isMinimized ? "□" : "−"}</span>
      </button>
      <div id={contentId} hidden={isMinimized} className="min-w-0 flex-1">
        <div
          className="pointer-events-none fixed inset-x-0 top-[var(--app-header-height,0px)] z-50 flex flex-wrap items-center gap-x-3 gap-y-0.5 bg-blue-900/95 px-3 py-2 text-white shadow-md"
          data-testid="map-selection-guide"
        >
          <span className="min-w-0 truncate text-[13px] font-medium text-blue-100">
            {heading}
          </span>
          <span className="text-[15px] font-bold">{status}</span>
        </div>
        {detail && (
          <div className="mb-1.5 truncate px-1 text-xs text-slate-600 dark:text-slate-300">
            {detail}
          </div>
        )}
        {/* 狭い画面でボタンが収まらないときは、画面外へ出さずに2段へ折り返す。 */}
        <div className="flex flex-wrap items-center gap-1.5">{children}</div>
      </div>
    </section>
  );
}

export const mapSelectionGhostButtonClass =
  "min-h-11 flex-1 touch-manipulation select-none whitespace-nowrap rounded-[10px] border border-slate-300 px-3 text-[15px] font-bold text-slate-700 [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700";
export const mapSelectionPrimaryButtonClass =
  "min-h-11 flex-[1.3] touch-manipulation select-none whitespace-nowrap rounded-[10px] bg-blue-600 px-3 text-[15px] font-bold text-white [-webkit-tap-highlight-color:transparent] hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50";
export const mapSelectionToggleButtonClass = (on: boolean): string =>
  `min-h-11 flex-none touch-manipulation select-none whitespace-nowrap rounded-[10px] border px-2.5 text-[13px] font-bold [-webkit-tap-highlight-color:transparent] ${
    on
      ? "border-blue-600 bg-blue-600 text-white"
      : "border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
  }`;

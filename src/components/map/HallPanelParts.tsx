import React from "react";
import type { useBackdropDismiss } from "../../hooks/useBackdropDismiss";

// ホール定義の2つの画面（マップあり・ブロック割当）で共通に使う部品。

export const HALL_COLORS = [
  "#FFE0B2",
  "#FFCCBC",
  "#D7CCC8",
  "#CFD8DC",
  "#B2DFDB",
  "#C8E6C9",
  "#DCEDC8",
  "#F0F4C3",
  "#FFF9C4",
  "#FFECB3",
  "#E1BEE7",
  "#D1C4E9",
];

export const hallIconButtonClass =
  "flex h-11 w-11 flex-none touch-manipulation select-none items-center justify-center rounded-full text-slate-600 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700";
export const hallFieldLabelClass =
  "mb-1.5 block text-[13px] font-bold text-slate-600 dark:text-slate-300";
export const hallInputClass =
  "h-11 w-full rounded-[10px] border bg-white px-3 text-[15px] text-slate-900 dark:bg-slate-900 dark:text-white";
export const hallOutlineButtonClass =
  "min-h-11 w-full touch-manipulation select-none rounded-[10px] border border-blue-500 px-3 text-sm font-bold text-blue-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-blue-50 disabled:opacity-50 dark:border-blue-400 dark:text-blue-300 dark:hover:bg-blue-900/30";
export const hallGhostButtonClass =
  "min-h-11 touch-manipulation select-none rounded-[10px] border border-slate-300 px-4 text-[15px] font-bold text-slate-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700";
export const hallPrimaryButtonClass =
  "min-h-11 touch-manipulation select-none rounded-[10px] bg-blue-600 px-4 text-[15px] font-bold text-white transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50";
export const hallDangerButtonClass =
  "min-h-11 flex-none touch-manipulation select-none rounded-[10px] border border-red-300 px-4 text-[15px] font-bold text-red-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-900/30";

export const HallBackIcon: React.FC = () => (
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
);

export const HallCloseIcon: React.FC = () => (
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
);

interface HallPanelFrameProps {
  dialogRef: React.Ref<HTMLDivElement>;
  onKeyDown: React.KeyboardEventHandler<HTMLDivElement>;
  labelledBy?: string;
  label?: string;
  busy: boolean;
  /**
   * 背景を暗くし、背景を押すと閉じる（後ろにマップが無い画面用）。
   * `useBackdropDismiss` が返す属性を、そのまま渡す。
   */
  backdropProps?: ReturnType<typeof useBackdropDismiss>;
  testId: string;
  children: React.ReactNode;
}

// スマートフォンでは下からのシート、広い画面では右側のパネルにする。
export const HallPanelFrame: React.FC<HallPanelFrameProps> = ({
  dialogRef,
  onKeyDown,
  labelledBy,
  label,
  busy,
  backdropProps,
  testId,
  children,
}) => (
  <div
    className={`fixed inset-0 flex flex-col justify-end md:flex-row md:justify-end ${
      backdropProps ? "z-[60] bg-black/40" : "z-50"
    }`}
    data-testid={testId}
    {...backdropProps}
  >
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onClick={(event) => event.stopPropagation()}
      className="flex max-h-[68dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] text-slate-900 shadow-[0_-8px_30px_rgba(15,23,42,0.25)] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 md:h-full md:max-h-none md:w-[420px] md:rounded-none md:border-l md:border-t-0"
    >
      {/* fieldset は親の高さの上限に合わせて縮まないため、シートと同じ上限を直接指定する。 */}
      <fieldset
        disabled={busy}
        className="m-0 flex max-h-[calc(68dvh_-_1px_-_env(safe-area-inset-bottom))] min-h-0 min-w-0 flex-1 flex-col border-0 p-0 md:max-h-none"
      >
        {children}
      </fieldset>
    </div>
  </div>
);

interface HallColorSwatchesProps {
  value?: string;
  onChange: (color: string) => void;
}

export const HallColorSwatches: React.FC<HallColorSwatchesProps> = ({
  value,
  onChange,
}) => (
  <div className="flex flex-wrap gap-2">
    {HALL_COLORS.map((color) => (
      <button
        type="button"
        key={color}
        onClick={() => onChange(color)}
        aria-label={`色: ${color}`}
        aria-pressed={value === color}
        className={`relative h-11 w-11 touch-manipulation overflow-hidden rounded-[10px] border-[3px] [-webkit-tap-highlight-color:transparent] ${
          value === color
            ? "border-blue-600"
            : "border-slate-200 dark:border-slate-600"
        }`}
      >
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 32 32"
          aria-hidden="true"
        >
          <rect width="32" height="32" fill={color} />
        </svg>
      </button>
    ))}
  </div>
);

interface HallListRowProps {
  name: string;
  color?: string;
  meta: string;
  onSelect: () => void;
}

export const HallListRow: React.FC<HallListRowProps> = ({
  name,
  color,
  meta,
  onSelect,
}) => (
  <button
    type="button"
    onClick={onSelect}
    className="flex min-h-14 w-full touch-manipulation select-none items-center gap-2.5 rounded-[10px] border border-slate-200 py-1.5 pl-3 pr-1.5 text-left transition-colors [-webkit-tap-highlight-color:transparent] hover:border-blue-400 hover:bg-blue-50/60 dark:border-slate-700 dark:hover:bg-blue-900/20"
  >
    <svg
      className="h-7 w-7 flex-none rounded-md"
      viewBox="0 0 28 28"
      aria-hidden="true"
    >
      <rect width="28" height="28" fill={color || HALL_COLORS[0]} />
    </svg>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[15px] font-bold">{name}</span>
      <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
        {meta}
      </span>
    </span>
    <svg
      aria-hidden="true"
      className="h-4 w-4 flex-none text-slate-400"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
    >
      <path d="M9 5l7 7-7 7" />
    </svg>
  </button>
);

interface HallUnassignedNoteProps {
  names: string[];
}

// どのホールにも入らないブロックの数を知らせる（情報の表示のみ）。
export const HallUnassignedNote: React.FC<HallUnassignedNoteProps> = ({
  names,
}) => (
  <details
    className="rounded-[10px] border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-[13px] text-slate-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
    data-testid="hall-unassigned-blocks"
  >
    <summary
      className={`flex min-h-7 items-center gap-1 ${names.length > 0 ? "cursor-pointer" : "pointer-events-none list-none"}`}
    >
      <span className="flex-1">
        どのホールにも入らないブロック：
        <b className="text-slate-900 dark:text-white">{names.length}</b>
      </span>
      {names.length > 0 && (
        <span className="font-bold text-blue-700 dark:text-blue-300">
          名前を見る
        </span>
      )}
    </summary>
    {names.length > 0 && (
      <div className="mt-1.5 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
        {names.map((name) => (
          <span
            key={name}
            className="rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-700 dark:bg-slate-700 dark:text-slate-200"
          >
            {name}
          </span>
        ))}
      </div>
    )}
  </details>
);

interface HallSyncSectionProps {
  activeEventDate: string;
  dates: string[];
  selected: Set<string>;
  disabled: boolean;
  onToggle: (date: string) => void;
  onSyncAll: () => void;
  onSyncSelected: () => void;
  onDismiss: () => void;
}

export const HallSyncSection: React.FC<HallSyncSectionProps> = ({
  activeEventDate,
  dates,
  selected,
  disabled,
  onToggle,
  onSyncAll,
  onSyncSelected,
  onDismiss,
}) => (
  <div className="space-y-2 rounded-[10px] border border-blue-200 bg-blue-50 p-3 dark:border-blue-700 dark:bg-blue-900/20">
    <div className="text-[13px] font-bold text-blue-700 dark:text-blue-300">
      同期先の日付を選択（現在: {activeEventDate}）
    </div>
    {dates.length === 0 ? (
      <div className="py-2 text-xs text-slate-500 dark:text-slate-400">
        マップが設定された他の日付がありません
      </div>
    ) : (
      <div className="max-h-36 overflow-y-auto">
        {dates.map((date) => (
          <label
            key={date}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 hover:bg-blue-100 dark:hover:bg-blue-800/30"
          >
            <input
              type="checkbox"
              checked={selected.has(date)}
              onChange={() => onToggle(date)}
              className="h-5 w-5 rounded text-blue-600"
            />
            <span className="text-[15px] text-slate-700 dark:text-slate-200">
              {date}
            </span>
          </label>
        ))}
      </div>
    )}
    <div className="flex flex-wrap gap-2 pt-1">
      {dates.length > 0 && (
        <>
          <button
            type="button"
            disabled={disabled}
            onClick={onSyncAll}
            className="min-h-11 flex-1 whitespace-nowrap rounded-[10px] bg-blue-100 px-3 text-sm font-bold text-blue-700 hover:bg-blue-200 disabled:opacity-50 dark:bg-blue-800/40 dark:text-blue-300 dark:hover:bg-blue-800/60"
          >
            全日付に適用
          </button>
          <button
            type="button"
            onClick={onSyncSelected}
            disabled={disabled || selected.size === 0}
            className="min-h-11 flex-1 whitespace-nowrap rounded-[10px] bg-blue-600 px-3 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            選択した日に同期 ({selected.size})
          </button>
        </>
      )}
      <button
        type="button"
        onClick={onDismiss}
        className="min-h-11 whitespace-nowrap rounded-[10px] px-3 text-sm font-bold text-slate-600 hover:bg-blue-100 dark:text-slate-300 dark:hover:bg-blue-800/30"
      >
        閉じる
      </button>
    </div>
  </div>
);

export type HallBlockCategory =
  | "upper"
  | "lower"
  | "katakana"
  | "hiragana"
  | "other";
export const HALL_BLOCK_CATEGORIES: readonly {
  readonly key: HallBlockCategory;
  readonly label: string;
}[] = [
  { key: "upper", label: "A–Z" },
  { key: "lower", label: "a–z" },
  { key: "katakana", label: "ア–ン" },
  { key: "hiragana", label: "あ–ん" },
  { key: "other", label: "その他" },
];
// ブロック名の先頭の文字で、文字の種類を分ける。
export const hallBlockCategoryOf = (name: string): HallBlockCategory => {
  const first = name.trim().charAt(0);
  if (/[A-ZＡ-Ｚ]/.test(first)) return "upper";
  if (/[a-zａ-ｚ]/.test(first)) return "lower";
  if (/[ァ-ヶｦ-ﾟ]/.test(first)) return "katakana";
  if (/[ぁ-ゖ]/.test(first)) return "hiragana";
  return "other";
};

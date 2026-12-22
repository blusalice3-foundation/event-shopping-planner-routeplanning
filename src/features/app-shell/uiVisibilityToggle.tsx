import React, { createContext, useContext } from "react";
import { useStatusSlots } from "./statusSlots";

/**
 * ヘッダーやタブを隠す設定のモード（実行・集中）で出す、「画面要素をすべて表示」の切り替え。
 *
 * ボタンは、フッターの左端に入る。フッターは画面の内容と重ならないので、スペースの見出しや
 * 地図、メインメニュー、スペースナビのバーに重ならない。フッターが無い画面と、別のバーが
 * フッターを覆っている間だけ、画面の左上に浮かせる。
 */
export interface UiVisibilityToggleState {
  /** いま、隠す設定を一時的に止めて、すべて表示しているか。 */
  readonly overridden: boolean;
  readonly onToggle: () => void;
}

const UiVisibilityToggleContext = createContext<UiVisibilityToggleState | null>(
  null,
);

/** 値が null の間は、切り替えを出さない（隠す設定が無いモードや画面）。 */
export const UiVisibilityToggleProvider = UiVisibilityToggleContext.Provider;

export const useUiVisibilityToggle = (): UiVisibilityToggleState | null =>
  useContext(UiVisibilityToggleContext);

export const SHOW_ALL_UI_LABEL = "画面要素をすべて表示";
export const RESTORE_AUTO_UI_LABEL = "自動表示に戻す";

function UiVisibilityToggleButton({
  state,
  className,
}: {
  state: UiVisibilityToggleState;
  className: string;
}) {
  const label = state.overridden ? RESTORE_AUTO_UI_LABEL : SHOW_ALL_UI_LABEL;
  return (
    <button
      onClick={state.onToggle}
      className={`flex touch-manipulation select-none items-center justify-center rounded-full transition-colors [-webkit-tap-highlight-color:transparent] ${
        state.overridden
          ? "bg-blue-600 text-white hover:bg-blue-700"
          : "border border-slate-200 bg-white/80 text-slate-600 hover:bg-white dark:border-slate-600 dark:bg-slate-700/80 dark:text-slate-300 dark:hover:bg-slate-600"
      } ${className}`}
      title={label}
      aria-label={label}
      data-ui-visibility-toggle=""
      type="button"
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none h-1/2 w-1/2"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        {state.overridden ? (
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21"
          />
        ) : (
          <>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
            />
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
            />
          </>
        )}
      </svg>
    </button>
  );
}

/**
 * フッターの中へ置く切り替え。出す条件に当たらない間は、何も描かない。
 * 大きさは、置く側が className で決める（フッターの並びに合わせる）。
 *
 * 置くフッターには、フッターの空き（`StatusSlot` の `footer`）も置くこと。別のバーが
 * フッターを覆っている間は、その空きが使えなくなる。その間は、こちらを描かず、
 * 浮かせる側だけにする（同じ名前のボタンを、同時に2つ出さない）。
 */
export function FooterUiVisibilityToggle({ className }: { className: string }) {
  const state = useUiVisibilityToggle();
  const slots = useStatusSlots();
  if (!state || !slots.footer) return null;
  return (
    <UiVisibilityToggleButton
      state={state}
      className={`flex-none ${className}`}
    />
  );
}

/**
 * フッターが無い画面（集中モードの完了の画面、アイテムが無い実行モードなど）と、別のバーが
 * フッターを覆っている間に、画面の左上へ浮かせる切り替え。
 *
 * 位置は、端末の切り欠き、出ているヘッダーの高さ、左のスペースナビのバーの幅を避けて決める。
 * フッターの空き（同期の状態のアイコン用）があるフッターには、切り替えも入っているので、
 * その空きが使える間は、こちらは描かない。
 */
export function FloatingUiVisibilityToggle() {
  const state = useUiVisibilityToggle();
  const slots = useStatusSlots();
  if (!state || slots.footer) return null;
  return (
    <UiVisibilityToggleButton
      state={state}
      className="fixed left-[calc(env(safe-area-inset-left)_+_0.75rem)] top-[calc(max(var(--app-header-height,0px),env(safe-area-inset-top))_+_0.75rem)] z-[110] h-10 w-10 shadow-lg backdrop-blur-sm [html:has([data-space-navigator-rail=left])_&]:left-[calc(env(safe-area-inset-left)_+_1.5rem)]"
    />
  );
}

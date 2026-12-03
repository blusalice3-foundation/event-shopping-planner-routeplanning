import { useRef, type MouseEvent, type PointerEvent } from "react";

/** 入力画面の暗い部分（枠の外）で閉じるとき、変更があれば出す確認の文言。 */
export const BACKDROP_DISMISS_CONFIRM_MESSAGE =
  "入力した内容は保存されていません。破棄して閉じますか？";

type UseBackdropDismissOptions = {
  /** 閉じる処理。 */
  onDismiss: () => void;
  /** 変更があるか。true のときだけ、閉じる前に確認する。 */
  hasUnsavedChanges?: () => boolean;
  /** true の間は、暗い部分を押しても閉じない（保存中など）。 */
  disabled?: boolean;
};

/**
 * 入力画面の暗い部分（枠の外）を押したときに閉じる判定。
 *
 * 暗い部分で押し始め、かつ暗い部分で離したときだけ、閉じる処理へ進む。
 * 枠の中で押し始めた操作（文字の選択、スクロールバーの操作など）は、
 * どこで離しても閉じない。ブラウザは、押した要素と離した要素が違うとき、
 * 両方を含む外側の要素（暗い部分）へ click を送るため、click だけでは
 * 区別できない。
 *
 * 返す属性を、暗い部分の要素へそのまま渡す。
 */
export const useBackdropDismiss = ({
  onDismiss,
  hasUnsavedChanges,
  disabled = false,
}: UseBackdropDismissOptions) => {
  const pressStartedOnBackdropRef = useRef(false);
  const releasedOnBackdropRef = useRef(false);

  const handlePressStart = (
    event: PointerEvent<HTMLElement> | MouseEvent<HTMLElement>,
  ) => {
    pressStartedOnBackdropRef.current = event.target === event.currentTarget;
    releasedOnBackdropRef.current = false;
  };

  const handlePressEnd = (
    event: PointerEvent<HTMLElement> | MouseEvent<HTMLElement>,
  ) => {
    releasedOnBackdropRef.current = event.target === event.currentTarget;
  };

  const onClick = (event: MouseEvent<HTMLElement>) => {
    const shouldDismiss =
      event.target === event.currentTarget &&
      pressStartedOnBackdropRef.current &&
      releasedOnBackdropRef.current;
    pressStartedOnBackdropRef.current = false;
    releasedOnBackdropRef.current = false;
    if (!shouldDismiss || disabled) return;
    if (
      hasUnsavedChanges?.() &&
      !window.confirm(BACKDROP_DISMISS_CONFIRM_MESSAGE)
    ) {
      return;
    }
    onDismiss();
  };

  return {
    onPointerDown: handlePressStart,
    onMouseDown: handlePressStart,
    onPointerUp: handlePressEnd,
    onMouseUp: handlePressEnd,
    onClick,
  };
};

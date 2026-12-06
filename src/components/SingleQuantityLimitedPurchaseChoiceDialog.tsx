import { useModalFocusBoundary } from "../hooks/useModalFocusBoundary";
import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";

type SingleQuantityLimitedPurchaseChoiceDialogProps = {
  isOpen: boolean;
  onPurchased: () => void;
  onLimited: () => void;
  onCancel: () => void;
};

const stopDialogEvent = (event: SyntheticEvent) => {
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation?.();
};

export default function SingleQuantityLimitedPurchaseChoiceDialog(
  props: SingleQuantityLimitedPurchaseChoiceDialogProps,
) {
  if (!props.isOpen) return null;
  return (
    <OpenSingleQuantityLimitedPurchaseChoiceDialog
      onPurchased={props.onPurchased}
      onLimited={props.onLimited}
      onCancel={props.onCancel}
    />
  );
}

function OpenSingleQuantityLimitedPurchaseChoiceDialog({
  onPurchased,
  onLimited,
  onCancel,
}: Omit<SingleQuantityLimitedPurchaseChoiceDialogProps, "isOpen">) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusBoundary({ isOpen: true, dialogRef });
  const titleId = useId();
  const descriptionId = useId();
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const limitedButtonRef = useRef<HTMLButtonElement | null>(null);
  const purchasedButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    purchasedButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCancel();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onCancel]);

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;

    const focusableButtons = [
      cancelButtonRef.current,
      limitedButtonRef.current,
      purchasedButtonRef.current,
    ].filter((button): button is HTMLButtonElement => button !== null);
    if (focusableButtons.length === 0) return;

    const firstButton = focusableButtons[0];
    const lastButton = focusableButtons[focusableButtons.length - 1];

    if (event.shiftKey && document.activeElement === firstButton) {
      event.preventDefault();
      lastButton.focus();
      return;
    }

    if (!event.shiftKey && document.activeElement === lastButton) {
      event.preventDefault();
      firstButton.focus();
    }
  };

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="esp-dialog-viewport fixed inset-0 z-[90] flex items-center justify-center bg-black/50"
      onClick={stopDialogEvent}
      onMouseDown={stopDialogEvent}
      onMouseUp={stopDialogEvent}
      onPointerDown={stopDialogEvent}
      onPointerUp={stopDialogEvent}
      onTouchStart={stopDialogEvent}
      onTouchMove={stopDialogEvent}
      onTouchEnd={stopDialogEvent}
      onTouchCancel={stopDialogEvent}
      onKeyDown={handleDialogKeyDown}
    >
      <div
        className="esp-dialog-panel w-full max-w-sm rounded-lg bg-white p-4 shadow-xl dark:bg-slate-800"
        onClick={stopDialogEvent}
        onMouseDown={stopDialogEvent}
        onMouseUp={stopDialogEvent}
        onPointerDown={stopDialogEvent}
        onPointerUp={stopDialogEvent}
      >
        <h3
          id={titleId}
          className="text-base font-semibold text-slate-900 dark:text-slate-100"
        >
          限数にしますか？
        </h3>
        <p
          id={descriptionId}
          className="mt-2 text-sm text-slate-600 dark:text-slate-300"
        >
          数量が1のため、通常は購入済として扱います。限数にしますか？
        </p>
        <div className="esp-dialog-actions mt-4 flex justify-end gap-2">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={onCancel}
            className="min-h-11 rounded-lg px-3 py-2 text-sm bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600 flex-1 sm:flex-none sm:min-w-28"
          >
            キャンセル
          </button>
          <button
            ref={limitedButtonRef}
            type="button"
            onClick={onLimited}
            className="min-h-11 rounded-lg px-3 py-2 text-sm text-orange-700 hover:bg-orange-50 dark:text-orange-200 dark:hover:bg-orange-900/30 border border-orange-300 dark:border-orange-700 flex-1 sm:flex-none sm:min-w-28"
          >
            限数
          </button>
          <button
            ref={purchasedButtonRef}
            type="button"
            onClick={onPurchased}
            className="min-h-11 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white flex-1 sm:flex-none sm:min-w-28"
          >
            購入済
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

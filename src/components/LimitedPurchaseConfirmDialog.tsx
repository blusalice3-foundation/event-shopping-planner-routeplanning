import { useModalFocusBoundary } from "../hooks/useModalFocusBoundary";
import React, { useEffect, useId, useRef } from "react";

type LimitedPurchaseConfirmDialogProps = {
  isOpen: boolean;
  isModal?: boolean;
  title: string;
  message: string;
  cancelLabel: string;
  confirmLabel: string;
  initialFocus: "cancel" | "confirm";
  onCancel: () => void;
  onConfirm: () => void;
};

const stopDialogEvent = (event: React.SyntheticEvent) => {
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation?.();
};

export default function LimitedPurchaseConfirmDialog({
  isOpen,
  isModal = true,
  title,
  message,
  cancelLabel,
  confirmLabel,
  initialFocus,
  onCancel,
  onConfirm,
}: LimitedPurchaseConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusBoundary({ isOpen: isOpen && isModal, dialogRef });
  const titleId = useId();
  const descriptionId = useId();
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const target =
      initialFocus === "confirm"
        ? confirmButtonRef.current
        : cancelButtonRef.current;
    target?.focus();
  }, [initialFocus, isOpen]);

  if (!isOpen) return null;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;

    const first = cancelButtonRef.current;
    const last = confirmButtonRef.current;
    if (!first || !last) return;

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
      return;
    }

    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal={isModal}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="esp-dialog-viewport esp-dialog-viewport-flush fixed inset-0 z-[90] flex items-center justify-center bg-black/50"
      onClick={stopDialogEvent}
      onMouseDown={stopDialogEvent}
      onMouseUp={stopDialogEvent}
      onPointerDown={stopDialogEvent}
      onPointerUp={stopDialogEvent}
      onTouchStart={stopDialogEvent}
      onTouchMove={stopDialogEvent}
      onTouchEnd={stopDialogEvent}
      onTouchCancel={stopDialogEvent}
      onKeyDown={handleKeyDown}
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
          {title}
        </h3>
        <p
          id={descriptionId}
          className="mt-2 text-sm text-slate-600 dark:text-slate-300"
        >
          {message}
        </p>
        <div className="esp-dialog-actions mt-4 flex justify-end gap-2">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={onCancel}
            className="min-h-11 rounded-lg px-3 py-2 text-sm bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600 flex-1 sm:flex-none sm:min-w-28"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmButtonRef}
            type="button"
            onClick={onConfirm}
            className="min-h-11 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white flex-1 sm:flex-none sm:min-w-28"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

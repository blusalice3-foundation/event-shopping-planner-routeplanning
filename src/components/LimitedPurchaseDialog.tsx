import { useDialogViewport } from "../hooks/useDialogViewport";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModalDialogBehavior } from "../hooks/useModalDialogBehavior";
import type { LimitedPurchaseDialogResult } from "../types/limitedPurchase";
export type { LimitedPurchaseDialogResult } from "../types/limitedPurchase";
import LimitedPurchaseConfirmDialog from "./LimitedPurchaseConfirmDialog";
import LimitedPurchaseExcessConfirmDialog from "./LimitedPurchaseExcessConfirmDialog";
import {
  parseDecimalIntegerInput,
  validateLimitedPurchasePlannedQuantity,
  type LimitedPurchaseValidationError,
} from "../utils/purchaseQuantity";
import {
  useItemEntryGate,
  useItemEntryRules,
} from "../app/state/itemEntryRules";
import { ItemEntryNotice } from "./ItemEntryNotice";
import { SharingHeldInTrustProbe } from "../features/sharing/components/SharingHandoffMark";

// 共有: 受託アイテム（メンバーから受け取ったアイテム）の入力だけ、形が変わる。
// 機能フラグがOFFの版には入らない（試験は、形を確かめるために読む）。
const SHARING_ENTRY_BUILT_IN: boolean =
  import.meta.env.VITE_SHARING_ENABLED === "true" ||
  import.meta.env.MODE === "test";

type LimitedPurchaseDialogProps = {
  isOpen: boolean;
  itemId?: string;
  dialogKey?: string;
  itemTitle?: string;
  initialActual?: number;
  initialPlanned: number;
  showDeferButton?: boolean;
  onSubmit: (result: LimitedPurchaseDialogResult) => void;
  onCancel: () => void;
};

const toMessage = (error: LimitedPurchaseValidationError): string => {
  if (error === "planned_required") return "購入予定量を入力してください";
  if (error === "actual_required") return "実購入数を入力してください";
  if (error === "planned_not_integer")
    return "購入予定量は整数で入力してください";
  if (error === "actual_not_integer") return "実購入数は整数で入力してください";
  if (error === "planned_not_positive")
    return "購入予定量は1以上で入力してください";
  if (error === "actual_not_positive")
    return "実購入数は1以上で入力してください";
  return "限数購入では実購入数を購入予定量より少なくしてください";
};

const ADDED_REQUIRED_MESSAGE = "今回の購入数を入力してください";
const ADDED_NOT_INTEGER_MESSAGE = "今回の購入数は整数で入力してください";
const ADDED_NOT_POSITIVE_MESSAGE = "今回の購入数は1以上で入力してください";

/** 「合計 3 ／ 予定 5（残り 2）」。今回の購入数が読めない間は、合計を「-」にする。 */
const describeAddedTotal = (
  previous: number,
  added: number | undefined,
  planned: number | undefined,
): string => {
  const total =
    added !== undefined && Number.isInteger(added) && added >= 1
      ? previous + added
      : null;
  const plannedKnown =
    planned !== undefined && Number.isInteger(planned) && planned >= 1;
  const head = `合計 ${total ?? "-"} ／ 予定 ${plannedKnown ? planned : "-"}`;
  if (total === null || !plannedKnown) return head;
  if (total < planned) return `${head}（残り ${planned - total}）`;
  return total === planned
    ? `${head}（残りなし）`
    : `${head}（予定より ${total - planned} 多い）`;
};

const SINGLE_QUANTITY_LIMITED_MESSAGE =
  "限数として保存するには、購入予定数を2以上に変更してください。";

const stopDialogEvent = (event: React.SyntheticEvent) => {
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation?.();
};

/**
 * The planned quantity. It is part of the item's content, so the rules of
 * the open event may keep it from changing here. This is drawn only while
 * the dialog is open: a closed dialog (one per row of the list) reads no
 * rules.
 */
function PlannedQuantityField({
  itemId,
  value,
  onChange,
}: {
  itemId?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  // The user who added the item may change its content.
  const entryGate = useItemEntryGate(itemId ?? null);
  const locked = entryGate.contentBlockedReason !== null;
  return (
    <>
      <label className="mt-3 block text-sm font-medium text-slate-700 dark:text-slate-200">
        購入予定量
        <input
          value={value}
          readOnly={locked}
          aria-readonly={locked || undefined}
          onChange={(e) => {
            if (locked || !entryGate.acceptQuantity(e.target.value)) return;
            onChange(e.target.value);
          }}
          className="min-h-11 mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm read-only:cursor-not-allowed read-only:bg-slate-100 read-only:text-slate-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:read-only:bg-slate-700 dark:read-only:text-slate-300"
          inputMode="numeric"
        />
      </label>
      <div className="mt-3 empty:hidden">
        <ItemEntryNotice gate={entryGate} showContentLock />
      </div>
    </>
  );
}
export default function LimitedPurchaseDialog({
  isOpen,
  itemId,
  dialogKey,
  itemTitle,
  initialActual,
  initialPlanned,
  showDeferButton = false,
  onSubmit,
  onCancel,
}: LimitedPurchaseDialogProps) {
  const [actualText, setActualText] = useState("");
  // 受託アイテムで、これまでに買った数があるときは、「今回の購入数」を入れる形で開く
  // （SHR-HAND-012、SHR-DEC-123）。「合計で入力する」で、今までの形へ切り替えられる。
  const [heldInTrust, setHeldInTrust] = useState(false);
  // Where the number bought cannot be left out (a shared event), "この商品を
  // 後で入力" would only be refused when it is saved: it is not offered.
  const limitedCountRequired =
    useItemEntryRules()?.rules.limitedCountRequired === true;
  const deferOffered = showDeferButton && !limitedCountRequired;
  const [entryByTotal, setEntryByTotal] = useState(false);
  const [addedText, setAddedText] = useState("");
  const [plannedText, setPlannedText] = useState(String(initialPlanned));
  const [error, setError] = useState<string | null>(null);
  const [excessConfirm, setExcessConfirm] = useState<{
    planned: number;
    actual: number;
    observedPlanned: number;
  } | null>(null);
  const [sameQuantityConfirm, setSameQuantityConfirm] = useState<{
    planned: number;
    actual: number;
    observedPlanned: number;
  } | null>(null);
  const actualInputRef = useRef<HTMLInputElement | null>(null);
  const saveButtonRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusRef = useRef<"actual" | "save" | null>(null);
  const focusContextRef = useRef({
    isOpen: false,
    itemId,
    dialogKey,
    initialPlanned,
  });
  const isConfirmOpen = sameQuantityConfirm !== null || excessConfirm !== null;
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen,
    onEscape: () => {
      if (isConfirmOpen) {
        pendingFocusRef.current = "save";
        setSameQuantityConfirm(null);
        setExcessConfirm(null);
        return;
      }
      onCancel();
    },
    initialFocusRef: actualInputRef,
  });

  useDialogViewport(isOpen, dialogRef);

  useLayoutEffect(() => {
    const previous = focusContextRef.current;
    focusContextRef.current = { isOpen, itemId, dialogKey, initialPlanned };
    if (!isOpen) {
      pendingFocusRef.current = null;
      return;
    }
    if (
      !previous.isOpen ||
      previous.itemId !== itemId ||
      previous.dialogKey !== dialogKey ||
      (previous.initialPlanned !== initialPlanned && isConfirmOpen)
    ) {
      pendingFocusRef.current = "actual";
    }
  }, [dialogKey, initialPlanned, isConfirmOpen, isOpen, itemId]);

  useLayoutEffect(() => {
    if (!isOpen || isConfirmOpen || pendingFocusRef.current === null) return;
    const target =
      pendingFocusRef.current === "actual"
        ? actualInputRef.current
        : saveButtonRef.current;
    pendingFocusRef.current = null;
    target?.focus({ preventScroll: true });
  });
  const plannedEdited = useRef(false);
  const baselinePlanned = useRef(initialPlanned);
  const initialValues = useRef({ initialActual, initialPlanned });
  initialValues.current = { initialActual, initialPlanned };
  const intent = () => ({
    plannedEdited: plannedEdited.current,
    baselinePlanned: baselinePlanned.current,
    observedPlanned: initialPlanned,
  });

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setExcessConfirm(null);
      setSameQuantityConfirm(null);
      return;
    }
    const { initialActual: actual, initialPlanned: planned } =
      initialValues.current;
    plannedEdited.current = false;
    baselinePlanned.current = planned;
    setEntryByTotal(false);
    setAddedText("");
    setActualText(actual === undefined ? "" : String(actual));
    setPlannedText(String(planned));
    setError(null);
    setExcessConfirm(null);
    setSameQuantityConfirm(null);
  }, [isOpen, itemId, dialogKey]);

  useEffect(() => {
    if (!isOpen) return;
    if (!plannedEdited.current) setPlannedText(String(initialPlanned));
    setSameQuantityConfirm(null);
    setExcessConfirm(null);
    setError(null);
  }, [initialPlanned, isOpen]);

  useEffect(() => {
    if (!isOpen || !isConfirmOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      pendingFocusRef.current = "save";
      setSameQuantityConfirm(null);
      setExcessConfirm(null);
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isConfirmOpen, isOpen]);

  if (!isOpen) return null;

  const restoreSaveFocus = () => {
    pendingFocusRef.current = "save";
  };

  const closeSameQuantityConfirm = () => {
    setSameQuantityConfirm(null);
    restoreSaveFocus();
  };

  const closeExcessConfirm = () => {
    setExcessConfirm(null);
    restoreSaveFocus();
  };

  // これまでに買った数（受託アイテムで、限数の数が入っているときだけ）。
  const previousActual =
    heldInTrust &&
    initialActual !== undefined &&
    initialActual >= 1 &&
    initialActual < initialPlanned
      ? initialActual
      : null;
  const entryByAdded = previousActual !== null && !entryByTotal;

  const handleSubmit = () => {
    const planned = parseDecimalIntegerInput(plannedText);
    let actual: number | undefined;

    if (entryByAdded) {
      const added = parseDecimalIntegerInput(addedText);
      if (added === undefined) {
        setError(ADDED_REQUIRED_MESSAGE);
        return;
      }
      if (!Number.isInteger(added)) {
        setError(ADDED_NOT_INTEGER_MESSAGE);
        return;
      }
      if (added < 1) {
        setError(ADDED_NOT_POSITIVE_MESSAGE);
        return;
      }
      actual = previousActual + added;
    } else {
      actual = parseDecimalIntegerInput(actualText);
      if (actual === undefined) {
        setError(toMessage("actual_required"));
        return;
      }
      if (!Number.isInteger(actual)) {
        setError(toMessage("actual_not_integer"));
        return;
      }
      if (actual < 1) {
        setError(toMessage("actual_not_positive"));
        return;
      }
    }
    if (planned === undefined) {
      setError(toMessage("planned_required"));
      return;
    }
    if (!Number.isInteger(planned)) {
      setError(toMessage("planned_not_integer"));
      return;
    }
    if (planned < 1) {
      setError(toMessage("planned_not_positive"));
      return;
    }

    if (actual === planned) {
      setSameQuantityConfirm({
        planned,
        actual,
        observedPlanned: initialPlanned,
      });
      return;
    }

    if (planned === 1) {
      setError(SINGLE_QUANTITY_LIMITED_MESSAGE);
      return;
    }

    if (actual > planned) {
      setExcessConfirm({ planned, actual, observedPlanned: initialPlanned });
      return;
    }

    onSubmit({ kind: "limited", actual, planned, ...intent() });
  };

  const handleDefer = () => {
    const planned = parseDecimalIntegerInput(plannedText);
    const validation = validateLimitedPurchasePlannedQuantity(planned);

    if (validation.ok && planned === 1) {
      setError(SINGLE_QUANTITY_LIMITED_MESSAGE);
      return;
    }

    if (validation.ok) {
      onSubmit({ kind: "defer", planned: planned!, ...intent() });
      return;
    }

    setError(toMessage(validation.error));
  };

  const parsedPlannedForHelp = parseDecimalIntegerInput(plannedText);
  const shouldShowSingleQuantityHelp =
    error === null &&
    sameQuantityConfirm === null &&
    excessConfirm === null &&
    parsedPlannedForHelp === 1;

  const dialogContent = (
    <>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal={!isConfirmOpen}
        aria-labelledby="limited-purchase-dialog-title"
        className="esp-dialog-viewport fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
        onClick={stopDialogEvent}
        onMouseDown={stopDialogEvent}
        onPointerDown={stopDialogEvent}
        onTouchStart={stopDialogEvent}
        onTouchMove={stopDialogEvent}
        onTouchEnd={stopDialogEvent}
        onTouchCancel={stopDialogEvent}
        onKeyDown={onDialogKeyDown}
      >
        <div className="esp-dialog-panel w-full max-w-sm rounded-lg bg-white p-4 shadow-xl dark:bg-slate-800">
          <h3
            id="limited-purchase-dialog-title"
            className="text-base font-semibold text-slate-900 dark:text-slate-100"
          >
            限数購入の数量
          </h3>
          {itemTitle && (
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              対象: {itemTitle}
            </p>
          )}
          {SHARING_ENTRY_BUILT_IN && itemId !== undefined && (
            <SharingHeldInTrustProbe
              itemId={itemId}
              onChange={setHeldInTrust}
            />
          )}
          {entryByAdded && (
            <p
              data-testid="limited-purchase-previous"
              className="mt-4 text-sm text-slate-700 dark:text-slate-200"
            >
              これまでの購入数{" "}
              <span className="font-semibold tabular-nums">
                {previousActual}
              </span>
            </p>
          )}
          {/* 入力欄は、2つの形で同じ要素を使う（形を切り替えても、focusが外れない）。 */}
          <label
            className={`${
              entryByAdded ? "mt-2" : "mt-4"
            } block text-sm font-medium text-slate-700 dark:text-slate-200`}
          >
            {entryByAdded ? "今回の購入数" : "実購入数"}
            <input
              ref={actualInputRef}
              value={entryByAdded ? addedText : actualText}
              onChange={(e) => {
                if (entryByAdded) setAddedText(e.target.value);
                else setActualText(e.target.value);
                setError(null);
              }}
              className="min-h-11 mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              inputMode="numeric"
            />
          </label>
          {entryByAdded && (
            <p
              data-testid="limited-purchase-total"
              className="mt-1 text-sm tabular-nums text-slate-700 dark:text-slate-200"
            >
              {describeAddedTotal(
                previousActual,
                parseDecimalIntegerInput(addedText),
                parseDecimalIntegerInput(plannedText),
              )}
            </p>
          )}
          {previousActual !== null && (
            <button
              type="button"
              data-testid="limited-purchase-entry-switch"
              onClick={() => {
                setEntryByTotal((byTotal) => !byTotal);
                setError(null);
                // 続けて数を入れられるよう、入力欄へ戻す。
                actualInputRef.current?.focus();
              }}
              className="mt-2 min-h-11 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {entryByTotal ? "今回の購入数で入力する" : "合計で入力する"}
            </button>
          )}
          <PlannedQuantityField
            itemId={itemId}
            value={plannedText}
            onChange={(value) => {
              plannedEdited.current = true;
              setPlannedText(value);
              setError(null);
            }}
          />
          {error ? (
            <p className="mt-3 text-sm text-red-600 dark:text-red-300">
              {error}
            </p>
          ) : shouldShowSingleQuantityHelp ? (
            <p className="mt-3 text-sm text-red-600 dark:text-red-300">
              {SINGLE_QUANTITY_LIMITED_MESSAGE}
            </p>
          ) : null}
          <div className="esp-dialog-actions mt-4 flex justify-end gap-2">
            {deferOffered && (
              <button
                type="button"
                onClick={handleDefer}
                className="min-h-11 rounded-lg px-3 py-2 text-sm text-orange-700 hover:bg-orange-50 dark:text-orange-200 dark:hover:bg-orange-900/30 border border-orange-300 dark:border-orange-700 flex-1 sm:flex-none sm:min-w-28"
              >
                この商品を後で入力
              </button>
            )}
            <button
              type="button"
              onClick={onCancel}
              className="min-h-11 rounded-lg px-3 py-2 text-sm bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600 flex-1 sm:flex-none sm:min-w-28"
            >
              キャンセル
            </button>
            <button
              ref={saveButtonRef}
              type="button"
              onClick={handleSubmit}
              className="min-h-11 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white flex-1 sm:flex-none sm:min-w-28"
            >
              保存
            </button>
          </div>
        </div>
      </div>
      <LimitedPurchaseConfirmDialog
        isOpen={sameQuantityConfirm !== null}
        isModal
        title="購入済として保存しますか？"
        message="実購入数と購入予定数が同じため、購入済として保存しますか？"
        cancelLabel="入力に戻る"
        confirmLabel="購入済にする"
        initialFocus="confirm"
        onCancel={closeSameQuantityConfirm}
        onConfirm={() => {
          if (!sameQuantityConfirm) return;
          if (sameQuantityConfirm.observedPlanned !== initialPlanned) {
            closeSameQuantityConfirm();
            return;
          }
          onSubmit({
            kind: "purchased",
            planned: sameQuantityConfirm.planned,
            actual: sameQuantityConfirm.actual,
            ...intent(),
          });
          setSameQuantityConfirm(null);
        }}
      />
      <LimitedPurchaseExcessConfirmDialog
        isOpen={excessConfirm !== null}
        isModal
        onFix={closeExcessConfirm}
        onConvertToPurchased={() => {
          if (!excessConfirm) return;
          if (excessConfirm.observedPlanned !== initialPlanned) {
            closeExcessConfirm();
            return;
          }
          onSubmit({
            kind: "purchased",
            planned: excessConfirm.planned,
            actual: excessConfirm.actual,
            ...intent(),
          });
          setExcessConfirm(null);
        }}
      />
    </>
  );

  if (typeof document === "undefined") {
    return dialogContent;
  }

  return createPortal(dialogContent, document.body);
}

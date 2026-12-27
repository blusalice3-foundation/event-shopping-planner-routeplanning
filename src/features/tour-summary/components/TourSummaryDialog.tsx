import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useModalFocusBoundary } from "../../../hooks/useModalFocusBoundary";
import type { TourSummaryDialogState } from "../TourSummaryContext";
import {
  cashDenominationLabel,
  DEFAULT_LARGEST_BANKNOTE,
  isBanknote,
  type CashDenomination,
} from "../domain/tourSummary";
import {
  formatTourSummarySnoozeDeadline,
  isTourSummarySnoozed,
  TOUR_SUMMARY_SNOOZE_CHOICES,
} from "../tourSummarySettings";

const MODE_LABELS = { execute: "実行モード", focus: "集中モード" } as const;

const yen = (amount: number) => `¥${amount.toLocaleString()}`;

/**
 * 巡回を始めるときのサマリー。閉じるまで、後ろの画面は操作できない。
 * 押し間違いで消えないよう、外側を押しても閉じない（「閉じる」か Esc で閉じる）。
 */
export function TourSummaryDialog({
  dialog,
}: {
  dialog: TourSummaryDialogState | null;
}) {
  return dialog ? <OpenTourSummaryDialog dialog={dialog} /> : null;
}

function OpenTourSummaryDialog({ dialog }: { dialog: TourSummaryDialogState }) {
  const { summary, mode, dayKey, snoozeUntil, onClose } = dialog;
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useModalFocusBoundary({ isOpen: true, dialogRef });

  useEffect(() => {
    closeButtonRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const usedCash = summary.cash.filter(({ count }) => count > 0);
  const banknotes = usedCash.filter(({ denomination }) =>
    isBanknote(denomination),
  );
  const coins = usedCash.filter(
    ({ denomination }) => !isBanknote(denomination),
  );
  const nothingLeft = summary.remainingQuantity === 0;
  const snoozed = isTourSummarySnoozed(snoozeUntil, Date.now());

  // 「一時移動中」の帯（z-[60]）より前面に出す。フッターから開いたときは帯が出たままなので、
  // 帯が前にあると、サマリーを開いたまま、裏の現在地を動かせてしまう。一時移動中に開く
  // ほかのダイアログと同じ高さにする。
  return createPortal(
    <div
      className="esp-dialog-viewport fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/45 backdrop-blur-sm"
      data-tour-summary=""
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="esp-dialog-panel w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-800"
      >
        <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-700">
          <h2
            id={titleId}
            className="text-lg font-bold text-slate-900 dark:text-slate-100"
          >
            巡回のサマリー
          </h2>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
            {dayKey}・{MODE_LABELS[mode]}（実行列の、まだ買う分）
          </p>
        </div>

        <div className="space-y-4 p-4">
          {nothingLeft && (
            <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700 dark:bg-slate-700 dark:text-slate-200">
              まだ買うものはありません。
            </p>
          )}

          <dl className="space-y-2 text-sm">
            <SummaryRow
              label="アイテム"
              testId="quantity"
              value={
                <>
                  残り <Strong>{summary.remainingQuantity}</Strong> 冊
                  <Muted> / 全 {summary.totalQuantity} 冊</Muted>
                </>
              }
            />
            <SummaryRow
              label="スペース"
              testId="spaces"
              value={
                <>
                  残り <Strong>{summary.remainingSpaces}</Strong>
                  <Muted> / 全 {summary.totalSpaces}</Muted>
                </>
              }
            />
            <SummaryRow
              label="必要な金額"
              testId="cost"
              value={
                <span className="text-xl font-bold tabular-nums text-blue-700 dark:text-blue-300">
                  {yen(summary.remainingCost)}
                </span>
              }
            />
            {summary.limitedRemainderCost > 0 && (
              <SummaryRow
                label="うち限数の残り"
                testId="limited-remainder"
                sub
                value={
                  <span className="tabular-nums">
                    {yen(summary.limitedRemainderCost)}
                  </span>
                }
              />
            )}
          </dl>

          {usedCash.length > 0 && (
            <section
              aria-label="用意する紙幣と硬貨"
              className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/80"
            >
              <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                用意する紙幣・硬貨
              </h3>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                スペースごとに、お釣りなしで払える最少の枚数を足しています。
                {summary.largestBanknote !== DEFAULT_LARGEST_BANKNOTE && (
                  <span data-tour-summary-note="largest-banknote">
                    紙幣は、{cashDenominationLabel(summary.largestBanknote)}
                    までを使います。
                  </span>
                )}
              </p>
              <div className="mt-2 grid grid-cols-2 gap-x-4">
                <CashList title="紙幣" entries={banknotes} />
                <CashList title="硬貨" entries={coins} />
              </div>
            </section>
          )}

          {(summary.undefinedPriceItemCount > 0 ||
            summary.limitedMissingItemCount > 0) && (
            <ul className="space-y-1 text-sm text-orange-700 dark:text-orange-300">
              {summary.undefinedPriceItemCount > 0 && (
                <li data-tour-summary-note="undefined-price">
                  価格未定 {summary.undefinedPriceItemCount}{" "}
                  件は、金額に含みません。
                </li>
              )}
              {summary.limitedMissingItemCount > 0 && (
                <li data-tour-summary-note="limited-missing">
                  限数未入力 {summary.limitedMissingItemCount}{" "}
                  件は、冊数と金額に含みません。
                </li>
              )}
            </ul>
          )}
        </div>

        {/* 低い画面では、パネルの中身がスクロールする。「閉じる」は、下端へ留めて、いつも押せるようにする。 */}
        <div className="sticky bottom-0 space-y-3 rounded-b-xl border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-800">
          {snoozed && snoozeUntil !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700 dark:text-slate-200">
              <span>
                自動の表示は、{formatTourSummarySnoozeDeadline(snoozeUntil)}
                止めています。
              </span>
              <button
                type="button"
                onClick={dialog.onClearSnooze}
                className="min-h-11 flex-none whitespace-nowrap rounded-lg bg-slate-200 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600"
              >
                止めるのをやめる
              </button>
            </div>
          ) : (
            <div
              role="group"
              aria-label="しばらく自動で表示しない"
              className="flex flex-wrap items-center gap-2"
            >
              <span className="text-sm text-slate-700 dark:text-slate-200">
                しばらく自動で表示しない
              </span>
              <div className="flex flex-1 justify-end gap-2">
                {TOUR_SUMMARY_SNOOZE_CHOICES.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => dialog.onSnooze(id)}
                    aria-label={`${label}、自動で表示しない`}
                    className="min-h-11 flex-none whitespace-nowrap rounded-lg bg-slate-200 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            className="min-h-12 w-full rounded-lg bg-blue-600 px-4 py-3 font-bold text-white transition-colors hover:bg-blue-700"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SummaryRow({
  label,
  value,
  testId,
  sub = false,
}: {
  label: string;
  value: ReactNode;
  testId: string;
  sub?: boolean;
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-3 ${sub ? "pl-3" : ""}`}
      data-tour-summary-row={testId}
    >
      <dt
        className={
          sub
            ? "text-slate-600 dark:text-slate-300"
            : "font-medium text-slate-700 dark:text-slate-200"
        }
      >
        {label}
      </dt>
      <dd className="text-right text-slate-800 dark:text-slate-100">{value}</dd>
    </div>
  );
}

function CashList({
  title,
  entries,
}: {
  title: string;
  entries: readonly { denomination: CashDenomination; count: number }[];
}) {
  return (
    <div>
      <h4 className="text-xs font-bold text-slate-600 dark:text-slate-300">
        {title}
      </h4>
      {entries.length === 0 ? (
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">なし</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-sm text-slate-800 dark:text-slate-100">
          {entries.map(({ denomination, count }) => (
            <li
              key={denomination}
              className="flex items-baseline justify-between gap-2"
              data-tour-summary-cash={denomination}
            >
              <span>{cashDenominationLabel(denomination)}</span>
              <span className="tabular-nums">
                <span className="font-semibold">{count}</span> 枚
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Strong({ children }: { children: ReactNode }) {
  return <span className="text-base font-bold tabular-nums">{children}</span>;
}

function Muted({ children }: { children: ReactNode }) {
  return (
    <span className="tabular-nums text-slate-600 dark:text-slate-300">
      {children}
    </span>
  );
}

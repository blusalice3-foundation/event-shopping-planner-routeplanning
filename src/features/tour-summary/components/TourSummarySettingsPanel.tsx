import { useId } from "react";
import { useOptionalTourSummary } from "../TourSummaryContext";
import {
  cashDenominationLabel,
  LARGEST_BANKNOTE_CHOICES,
  type LargestBanknote,
} from "../domain/tourSummary";
import {
  formatTourSummarySnoozeDeadline,
  isTourSummarySnoozed,
} from "../tourSummarySettings";

/** 表示設定に置く、巡回のサマリーの自動表示の切り替えと、使う紙幣の上限。 */
export function TourSummarySettingsPanel() {
  const tourSummary = useOptionalTourSummary();
  const largestBanknoteId = useId();
  if (!tourSummary) return null;
  const {
    autoShow,
    setAutoShow,
    snoozeUntil,
    clearSnooze,
    largestBanknote,
    setLargestBanknote,
  } = tourSummary;
  const snoozed = autoShow && isTourSummarySnoozed(snoozeUntil, Date.now());

  return (
    <section>
      <h3 className="mb-2 px-1 text-sm font-bold text-slate-700 dark:text-slate-200">
        巡回のサマリー
      </h3>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
        <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 px-4 py-2">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">
              巡回を始めるときにサマリーを表示する
            </span>
            <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400">
              実行モード・集中モードへ切り替えたときに、残りの冊数・スペース数・必要な金額と紙幣・硬貨の枚数を出します。OFFでも、フッターの「残りの合計」から開けます。
            </span>
          </span>
          <input
            type="checkbox"
            checked={autoShow}
            onChange={(event) => setAutoShow(event.target.checked)}
            className="h-6 w-6 flex-none rounded border-slate-300 text-blue-600 focus:ring-blue-500 dark:border-slate-600"
          />
        </label>
        {snoozed && snoozeUntil !== null && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-2 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-200">
            <span>
              自動の表示は、{formatTourSummarySnoozeDeadline(snoozeUntil)}
              止めています。
            </span>
            <button
              type="button"
              onClick={clearSnooze}
              className="min-h-11 rounded-lg bg-slate-200 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600"
            >
              止めるのをやめる
            </button>
          </div>
        )}
        <div className="flex min-h-14 items-center justify-between gap-3 border-t border-slate-100 px-4 py-2 dark:border-slate-700">
          <span className="min-w-0 flex-1">
            <label
              htmlFor={largestBanknoteId}
              className="block text-sm font-medium text-slate-800 dark:text-slate-100"
            >
              サマリーで使う紙幣
            </label>
            <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400">
              これより大きい紙幣は使いません。「千円札まで」では、7,000円は千円札7枚です。
            </span>
          </span>
          <select
            id={largestBanknoteId}
            value={largestBanknote}
            onChange={(event) =>
              setLargestBanknote(Number(event.target.value) as LargestBanknote)
            }
            className="min-h-11 flex-none rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 focus:border-blue-500 focus:outline-hidden focus:ring-2 focus:ring-blue-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
          >
            {LARGEST_BANKNOTE_CHOICES.map((choice) => (
              <option key={choice} value={choice}>
                {cashDenominationLabel(choice)}まで
              </option>
            ))}
          </select>
        </div>
      </div>
    </section>
  );
}

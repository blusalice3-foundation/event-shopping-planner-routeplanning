import { useCallback, useState } from "react";
import {
  DEFAULT_LARGEST_BANKNOTE,
  LARGEST_BANKNOTE_CHOICES,
  type LargestBanknote,
} from "./domain/tourSummary";

/**
 * 巡回を始めるときのサマリーの設定（端末ごと。全イベント共通）。
 *
 * - 自動表示の ON／OFF（初めは ON）。
 * - 「しばらく表示しない」で選んだ期限。期限までは、自動では出さない。
 * - 紙幣・硬貨の枚数を求めるときに使う、紙幣の上限（初めは一万円札まで）。
 *
 * 初めの2つは、手動で開く操作（フッターの「残りの合計」）を止めない。
 */
export interface TourSummaryPreferencePort {
  loadPreference(key: string): string | null;
  savePreference(key: string, value: string): void;
}

export const TOUR_SUMMARY_AUTO_SHOW_STORAGE_KEY = "tourSummaryAutoShow";
export const TOUR_SUMMARY_SNOOZE_UNTIL_STORAGE_KEY = "tourSummarySnoozeUntil";
export const TOUR_SUMMARY_LARGEST_BANKNOTE_STORAGE_KEY =
  "tourSummaryLargestBanknote";
export const DEFAULT_TOUR_SUMMARY_AUTO_SHOW = true;

/** 「しばらく表示しない」で選べる期間。 */
export const TOUR_SUMMARY_SNOOZE_CHOICES = [
  { id: "1h", label: "1時間" },
  { id: "3h", label: "3時間" },
  { id: "today", label: "今日中" },
] as const;

export type TourSummarySnoozeChoice =
  (typeof TOUR_SUMMARY_SNOOZE_CHOICES)[number]["id"];

const HOUR_MS = 60 * 60 * 1000;

/** 選んだ期間の期限（その時刻になったら、また自動で出す）。 */
export function tourSummarySnoozeDeadline(
  choice: TourSummarySnoozeChoice,
  now: number,
): number {
  if (choice === "1h") return now + HOUR_MS;
  if (choice === "3h") return now + 3 * HOUR_MS;
  // 今日中：端末の時計で、日付が変わるまで。
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return midnight.getTime();
}

/** 期限が残っているか。 */
export const isTourSummarySnoozed = (
  snoozeUntil: number | null,
  now: number,
): boolean => snoozeUntil !== null && now < snoozeUntil;

/** 期限を、画面に出す形にする（例：「14:05 まで」「日付が変わるまで」）。 */
export function formatTourSummarySnoozeDeadline(snoozeUntil: number): string {
  const deadline = new Date(snoozeUntil);
  if (deadline.getHours() === 0 && deadline.getMinutes() === 0)
    return "日付が変わるまで";
  const hours = String(deadline.getHours()).padStart(2, "0");
  const minutes = String(deadline.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes} まで`;
}

const readAutoShow = (preferences: TourSummaryPreferencePort): boolean => {
  try {
    const value = preferences.loadPreference(
      TOUR_SUMMARY_AUTO_SHOW_STORAGE_KEY,
    );
    if (value === "true") return true;
    if (value === "false") return false;
  } catch {
    // 読めないときは、初めの値を使う。
  }
  return DEFAULT_TOUR_SUMMARY_AUTO_SHOW;
};

const readSnoozeUntil = (
  preferences: TourSummaryPreferencePort,
): number | null => {
  try {
    const value = preferences.loadPreference(
      TOUR_SUMMARY_SNOOZE_UNTIL_STORAGE_KEY,
    );
    if (value === null || !/^\d+$/.test(value)) return null;
    const until = Number(value);
    return Number.isSafeInteger(until) && until > 0 ? until : null;
  } catch {
    return null;
  }
};

const readLargestBanknote = (
  preferences: TourSummaryPreferencePort,
): LargestBanknote => {
  try {
    const value = preferences.loadPreference(
      TOUR_SUMMARY_LARGEST_BANKNOTE_STORAGE_KEY,
    );
    const saved = LARGEST_BANKNOTE_CHOICES.find(
      (choice) => String(choice) === value,
    );
    if (saved !== undefined) return saved;
  } catch {
    // 読めないときは、初めの値を使う。
  }
  return DEFAULT_LARGEST_BANKNOTE;
};

const save = (
  preferences: TourSummaryPreferencePort,
  key: string,
  value: string,
) => {
  try {
    preferences.savePreference(key, value);
  } catch {
    // 保存できなくても、開いている間の設定は変わる。
  }
};

export function useTourSummarySettings(preferences: TourSummaryPreferencePort) {
  const [autoShow, setAutoShowState] = useState(() =>
    readAutoShow(preferences),
  );
  const [snoozeUntil, setSnoozeUntilState] = useState(() =>
    readSnoozeUntil(preferences),
  );

  const setAutoShow = useCallback(
    (value: boolean) => {
      setAutoShowState(value);
      save(preferences, TOUR_SUMMARY_AUTO_SHOW_STORAGE_KEY, String(value));
    },
    [preferences],
  );

  const setSnoozeUntil = useCallback(
    (until: number | null) => {
      setSnoozeUntilState(until);
      // 期限なしは 0 で保存する（読むときに、期限なしになる）。
      save(
        preferences,
        TOUR_SUMMARY_SNOOZE_UNTIL_STORAGE_KEY,
        String(until ?? 0),
      );
    },
    [preferences],
  );

  const [largestBanknote, setLargestBanknoteState] = useState(() =>
    readLargestBanknote(preferences),
  );
  const setLargestBanknote = useCallback(
    (value: LargestBanknote) => {
      setLargestBanknoteState(value);
      save(
        preferences,
        TOUR_SUMMARY_LARGEST_BANKNOTE_STORAGE_KEY,
        String(value),
      );
    },
    [preferences],
  );

  return {
    autoShow,
    setAutoShow,
    snoozeUntil,
    setSnoozeUntil,
    largestBanknote,
    setLargestBanknote,
  } as const;
}

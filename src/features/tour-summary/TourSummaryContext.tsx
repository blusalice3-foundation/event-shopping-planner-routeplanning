import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import type { ShoppingItem, ViewMode } from "../../types/item";
import {
  buildTourSummary,
  hasRemainingToBuy,
  type LargestBanknote,
  type TourSummary,
} from "./domain/tourSummary";
import {
  isTourSummarySnoozed,
  tourSummarySnoozeDeadline,
  useTourSummarySettings,
  type TourSummaryPreferencePort,
  type TourSummarySnoozeChoice,
} from "./tourSummarySettings";

/**
 * 巡回を始めるときのサマリーを、いつ出すかを決める（2026-12-24 に、利用者が決めた）。
 *
 * 自動で出す場面：
 * - 編集モードから、実行モード・集中モードへ入ったとき
 * - 実行モードと集中モードを切り替えたとき
 * - 日付タブ・イベントを切り替えた先が、実行モード・集中モードだったとき
 *
 * 自動で出さない場面：
 * - アプリを開いて最初に表示した参加日（起動・再読み込みの後）
 * - 自動表示を OFF にしているとき、「しばらく表示しない」の期限が残っているとき
 * - 実行列が空か、まだ買うものが無いとき
 * - 地図のタブなど、参加日の一覧でない画面から、同じ参加日・同じモードへ戻ったとき
 *
 * 手動で開く操作（フッターの「残りの合計」）は、いつでも使える。
 */

export interface TourSummaryContextValue {
  /** 自動で出す設定か。 */
  readonly autoShow: boolean;
  setAutoShow(value: boolean): void;
  /** 「しばらく表示しない」の期限。過ぎているかどうかは、今の時刻と比べて決める。 */
  readonly snoozeUntil: number | null;
  clearSnooze(): void;
  /** 紙幣・硬貨の枚数を求めるときに使う、紙幣の上限。 */
  readonly largestBanknote: LargestBanknote;
  setLargestBanknote(value: LargestBanknote): void;
  /** サマリーが出ているか（集中モードの再開の選択は、これが閉じてから出す）。 */
  readonly isOpen: boolean;
  /** サマリーを手動で開く。実行モード・集中モードで参加日を開いている間だけ有る。 */
  readonly open: (() => void) | null;
}

const TourSummaryContext = createContext<TourSummaryContextValue | null>(null);

export const TourSummaryProvider = TourSummaryContext.Provider;

/** サマリーの制御を持たない画面（部品だけの試験など）では null。 */
export const useOptionalTourSummary = (): TourSummaryContextValue | null =>
  useContext(TourSummaryContext);

export interface TourSummaryDialogState {
  readonly summary: TourSummary;
  readonly mode: "execute" | "focus";
  readonly dayKey: string;
  readonly snoozeUntil: number | null;
  onClose(): void;
  onSnooze(choice: TourSummarySnoozeChoice): void;
  onClearSnooze(): void;
}

interface TourSummaryControllerInput {
  /** 保存データを読み終えているか。 */
  readonly ready: boolean;
  readonly eventName: string | null;
  /** 表示中の参加日。参加日の一覧を出していない間は ""。 */
  readonly dayKey: string;
  readonly mode: ViewMode;
  /** 表示中の参加日の、実行列のアイテム。 */
  readonly items: readonly ShoppingItem[];
  readonly preferences: TourSummaryPreferencePort;
  readonly now?: () => number;
}

const isTourMode = (mode: ViewMode): mode is "execute" | "focus" =>
  mode === "execute" || mode === "focus";

export function useTourSummaryController({
  ready,
  eventName,
  dayKey,
  mode,
  items,
  preferences,
  now = Date.now,
}: TourSummaryControllerInput): {
  context: TourSummaryContextValue;
  dialog: TourSummaryDialogState | null;
} {
  const {
    autoShow,
    setAutoShow,
    snoozeUntil,
    setSnoozeUntil,
    largestBanknote,
    setLargestBanknote,
  } = useTourSummarySettings(preferences);

  // 表示中の「イベント・参加日・モード」。参加日の一覧を出していない間は null。
  const viewKey =
    ready && eventName !== null && dayKey !== ""
      ? JSON.stringify([eventName, dayKey, mode])
      : null;
  const canOpen = viewKey !== null && isTourMode(mode);

  // 最後に表示した参加日の viewKey。null は、まだ1つも表示していない。
  const [seenKey, setSeenKey] = useState<string | null>(null);
  // サマリーを出している viewKey。
  const [openKey, setOpenKey] = useState<string | null>(null);

  // 表示が変わったことを、描く途中で取り込む（集中モードの再開の選択より先に出すため、
  // モードが変わった同じ描画で、出ている状態にする）。
  let nextOpenKey = openKey;
  if (nextOpenKey !== null && nextOpenKey !== viewKey) nextOpenKey = null;
  if (viewKey !== null && viewKey !== seenKey) {
    setSeenKey(viewKey);
    // 起動して最初に表示した参加日では、出さない。
    if (
      seenKey !== null &&
      canOpen &&
      autoShow &&
      !isTourSummarySnoozed(snoozeUntil, now()) &&
      hasRemainingToBuy(items)
    )
      nextOpenKey = viewKey;
  }
  if (nextOpenKey !== openKey) setOpenKey(nextOpenKey);

  const isOpen = nextOpenKey !== null && nextOpenKey === viewKey;

  const open = useMemo(
    () => (canOpen && viewKey !== null ? () => setOpenKey(viewKey) : null),
    [canOpen, viewKey],
  );
  const close = useCallback(() => setOpenKey(null), []);
  const snooze = useCallback(
    (choice: TourSummarySnoozeChoice) => {
      setSnoozeUntil(tourSummarySnoozeDeadline(choice, now()));
      setOpenKey(null);
    },
    [now, setSnoozeUntil],
  );
  const clearSnooze = useCallback(() => setSnoozeUntil(null), [setSnoozeUntil]);

  const context = useMemo<TourSummaryContextValue>(
    () => ({
      autoShow,
      setAutoShow,
      snoozeUntil,
      clearSnooze,
      largestBanknote,
      setLargestBanknote,
      isOpen,
      open,
    }),
    [
      autoShow,
      setAutoShow,
      snoozeUntil,
      clearSnooze,
      largestBanknote,
      setLargestBanknote,
      isOpen,
      open,
    ],
  );

  // 集計は、出している間だけ行う。
  const summary = useMemo(
    () => (isOpen ? buildTourSummary(items, largestBanknote) : null),
    [isOpen, items, largestBanknote],
  );
  const dialog = useMemo<TourSummaryDialogState | null>(
    () =>
      summary !== null && isTourMode(mode)
        ? {
            summary,
            mode,
            dayKey,
            snoozeUntil,
            onClose: close,
            onSnooze: snooze,
            onClearSnooze: clearSnooze,
          }
        : null,
    [summary, mode, dayKey, snoozeUntil, close, snooze, clearSnooze],
  );

  return { context, dialog };
}

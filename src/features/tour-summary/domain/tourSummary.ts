import type { ShoppingItem } from "../../../types/item";
import {
  getActualPurchasedQuantity,
  getPlannedQuantity,
  getSafePriceForCalculation,
  hasMissingLimitedPurchaseQuantity,
  isUndefinedPrice,
} from "../../../utils/purchaseQuantity";
import { getSpaceKey } from "../../../utils/spaceGrouping";

/**
 * 巡回を始めるときに出すサマリーの集計（2026-12-24 に、利用者が決めた定義）。
 *
 * - 対象は、開いている参加日の実行列のアイテム。
 * - 「残り」は、未購入・後回し・遅参の予定数と、限数（買えた数が入っているもの）の
 *   予定数から買えた数を引いた数。途中から再開しても、まだ買う分だけになる。
 * - 限数で買えた数が未入力のものは、残りが分からないので含めず、件数だけを数える。
 * - 価格未定のものは0円で計算し、件数だけを数える。
 * - スペースは、場所（参加日＋ブロック＋番号）で数える。優先と通常で訪問が
 *   分かれていても、1つ。
 * - 紙幣・硬貨は、スペースごとの残りの金額を最少の枚数で払う組み合わせを求めて、
 *   全スペースの分を足す（お釣りなしで払うために用意する枚数）。
 * - 使う紙幣の上限は、設定で選ぶ（2026-12-27 に、利用者が決めた。初めは一万円札まで）。
 *   上限より大きい紙幣は使わず、上限の紙幣の枚数で数える。
 *
 * フッターの「残りの合計」は、限数の残りを足さない（引継ぎ中のものを除く）ので、
 * 限数のアイテムがあると、このサマリーの金額のほうが大きくなる。その差は
 * `limitedRemainderCost` で示す。
 */

/** 使う額面（大きい順）。二千円札は使わない。 */
export const CASH_DENOMINATIONS = [
  10000, 5000, 1000, 500, 100, 50, 10, 5, 1,
] as const;

export type CashDenomination = (typeof CASH_DENOMINATIONS)[number];

/**
 * 使う紙幣の上限として選べる額面。上限より大きい紙幣は使わない
 * （例：千円札までなら、7,000円は五千円札1枚と千円札2枚でなく、千円札7枚）。
 */
export const LARGEST_BANKNOTE_CHOICES = [10000, 5000, 1000] as const;

export type LargestBanknote = (typeof LARGEST_BANKNOTE_CHOICES)[number];

export const DEFAULT_LARGEST_BANKNOTE: LargestBanknote = 10000;

/** 紙幣として扱う額面（それより小さいものは硬貨）。 */
export const isBanknote = (denomination: CashDenomination): boolean =>
  denomination >= 1000;

const BANKNOTE_LABELS: Partial<Record<CashDenomination, string>> = {
  10000: "一万円札",
  5000: "五千円札",
  1000: "千円札",
};

/** 額面の呼び名（例：「千円札」「500円玉」）。 */
export const cashDenominationLabel = (denomination: CashDenomination): string =>
  BANKNOTE_LABELS[denomination] ?? `${denomination}円玉`;

export interface CashCount {
  readonly denomination: CashDenomination;
  readonly count: number;
}

export interface TourSummary {
  /** まだ買う数量の合計（冊数）。 */
  readonly remainingQuantity: number;
  /** 予定の数量の合計（冊数）。 */
  readonly totalQuantity: number;
  /** まだ買うものがあるスペースの数。 */
  readonly remainingSpaces: number;
  /** スペースの数。 */
  readonly totalSpaces: number;
  /** まだ買う分の金額の合計。 */
  readonly remainingCost: number;
  /** そのうち、限数の残りの分。 */
  readonly limitedRemainderCost: number;
  /** 用意する枚数（全ての額面。0枚のものも含む。大きい順）。 */
  readonly cash: readonly CashCount[];
  /** 枚数を求めるときに使った、紙幣の上限。 */
  readonly largestBanknote: LargestBanknote;
  /** まだ買うもののうち、価格未定の件数（金額に含まれない）。 */
  readonly undefinedPriceItemCount: number;
  /** 限数で、買えた数が未入力の件数（数量にも金額にも含まれない）。 */
  readonly limitedMissingItemCount: number;
}

type QuantityFields = Pick<
  ShoppingItem,
  "purchaseStatus" | "quantity" | "limitedPurchasedQuantity"
>;

const isLimitedRemainder = (item: QuantityFields): boolean =>
  item.purchaseStatus === "LimitedPurchase";

/** そのアイテムの、まだ買う数量。 */
export function remainingQuantityOf(item: QuantityFields): number {
  switch (item.purchaseStatus) {
    case "None":
    case "Postpone":
    case "Late":
      return getPlannedQuantity(item);
    case "LimitedPurchase": {
      const bought = getActualPurchasedQuantity(item);
      return bought === undefined ? 0 : getPlannedQuantity(item) - bought;
    }
    default:
      return 0;
  }
}

/** まだ買うものが1つでもあるか（サマリーを自動で出すかどうかの判定）。 */
export const hasRemainingToBuy = (items: readonly QuantityFields[]): boolean =>
  items.some((item) => remainingQuantityOf(item) > 0);

/**
 * 金額を、最少の枚数で払う組み合わせ（大きい額面から順に使う）。
 * 上限より大きい紙幣は、0枚にする。
 */
export function cashForAmount(
  amount: number,
  largestBanknote: LargestBanknote = DEFAULT_LARGEST_BANKNOTE,
): CashCount[] {
  let rest = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  return CASH_DENOMINATIONS.map((denomination) => {
    if (denomination > largestBanknote) return { denomination, count: 0 };
    const count = Math.floor(rest / denomination);
    rest -= count * denomination;
    return { denomination, count };
  });
}

export function buildTourSummary(
  items: readonly ShoppingItem[],
  largestBanknote: LargestBanknote = DEFAULT_LARGEST_BANKNOTE,
): TourSummary {
  let remainingQuantity = 0;
  let totalQuantity = 0;
  let limitedRemainderCost = 0;
  let undefinedPriceItemCount = 0;
  let limitedMissingItemCount = 0;
  // スペースごとの、まだ買う数量と金額。
  const spaces = new Map<string, { quantity: number; cost: number }>();

  for (const item of items) {
    const spaceKey = JSON.stringify([
      item.eventDate,
      getSpaceKey(item.block, item.number),
    ]);
    let space = spaces.get(spaceKey);
    if (!space) {
      space = { quantity: 0, cost: 0 };
      spaces.set(spaceKey, space);
    }

    totalQuantity += getPlannedQuantity(item);
    if (hasMissingLimitedPurchaseQuantity(item)) limitedMissingItemCount += 1;

    const quantity = remainingQuantityOf(item);
    if (quantity === 0) continue;
    remainingQuantity += quantity;
    space.quantity += quantity;
    if (isUndefinedPrice(item.price)) {
      undefinedPriceItemCount += 1;
      continue;
    }
    const cost = getSafePriceForCalculation(item.price) * quantity;
    space.cost += cost;
    if (isLimitedRemainder(item)) limitedRemainderCost += cost;
  }

  const counts = new Map<CashDenomination, number>(
    CASH_DENOMINATIONS.map((denomination) => [denomination, 0]),
  );
  let remainingSpaces = 0;
  let remainingCost = 0;
  for (const space of spaces.values()) {
    if (space.quantity > 0) remainingSpaces += 1;
    for (const { denomination, count } of cashForAmount(
      space.cost,
      largestBanknote,
    )) {
      counts.set(denomination, counts.get(denomination)! + count);
      remainingCost += denomination * count;
    }
  }

  return {
    remainingQuantity,
    totalQuantity,
    remainingSpaces,
    totalSpaces: spaces.size,
    remainingCost,
    limitedRemainderCost,
    cash: CASH_DENOMINATIONS.map((denomination) => ({
      denomination,
      count: counts.get(denomination)!,
    })),
    largestBanknote,
    undefinedPriceItemCount,
    limitedMissingItemCount,
  };
}

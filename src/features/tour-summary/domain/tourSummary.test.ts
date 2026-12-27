import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../../types/item";
import {
  buildTourSummary,
  cashForAmount,
  hasRemainingToBuy,
  remainingQuantityOf,
  type CashDenomination,
} from "./tourSummary";

let nextId = 0;
const item = (overrides: Partial<ShoppingItem>): ShoppingItem => ({
  id: `item-${nextId++}`,
  circle: "サークル",
  eventDate: "1日目",
  block: "A",
  number: "01a",
  title: "新刊",
  price: 500,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  ...overrides,
});

/** 0枚でない額面だけを、額面→枚数の形で取り出す。 */
const used = (
  cash: readonly { denomination: CashDenomination; count: number }[],
): Record<number, number> =>
  Object.fromEntries(
    cash
      .filter(({ count }) => count > 0)
      .map(({ denomination, count }) => [denomination, count]),
  );

describe("remainingQuantityOf", () => {
  it("未購入・後回し・遅参は、予定数がそのまま残りになる", () => {
    for (const purchaseStatus of ["None", "Postpone", "Late"] as const)
      expect(remainingQuantityOf(item({ purchaseStatus, quantity: 3 }))).toBe(
        3,
      );
  });

  it("限数は、予定数から買えた数を引いた数が残りになる", () => {
    expect(
      remainingQuantityOf(
        item({
          purchaseStatus: "LimitedPurchase",
          quantity: 3,
          limitedPurchasedQuantity: 1,
        }),
      ),
    ).toBe(2);
  });

  it("限数で買えた数が未入力のものは、残りに数えない", () => {
    expect(
      remainingQuantityOf(
        item({ purchaseStatus: "LimitedPurchase", quantity: 3 }),
      ),
    ).toBe(0);
  });

  it("購入済み・売切・欠席は、残りが無い", () => {
    for (const purchaseStatus of ["Purchased", "SoldOut", "Absent"] as const)
      expect(remainingQuantityOf(item({ purchaseStatus, quantity: 3 }))).toBe(
        0,
      );
  });
});

describe("cashForAmount", () => {
  it("最少の枚数になる組み合わせを返す", () => {
    expect(used(cashForAmount(1000))).toEqual({ 1000: 1 });
    expect(used(cashForAmount(900))).toEqual({ 500: 1, 100: 4 });
    expect(used(cashForAmount(16666))).toEqual({
      10000: 1,
      5000: 1,
      1000: 1,
      500: 1,
      100: 1,
      50: 1,
      10: 1,
      5: 1,
      1: 1,
    });
  });

  it("二千円札は使わない", () => {
    expect(used(cashForAmount(2000))).toEqual({ 1000: 2 });
  });

  it("紙幣の上限を選ぶと、それより大きい紙幣は使わない", () => {
    expect(used(cashForAmount(16600, 5000))).toEqual({
      5000: 3,
      1000: 1,
      500: 1,
      100: 1,
    });
    expect(used(cashForAmount(16600, 1000))).toEqual({
      1000: 16,
      500: 1,
      100: 1,
    });
    // 上限を選ばないときは、一万円札まで使う。
    expect(used(cashForAmount(16600))).toEqual(
      used(cashForAmount(16600, 10000)),
    );
  });

  it("0円や数でない金額は、0枚になる", () => {
    expect(used(cashForAmount(0))).toEqual({});
    expect(used(cashForAmount(Number.NaN))).toEqual({});
    expect(used(cashForAmount(-500))).toEqual({});
  });
});

describe("buildTourSummary", () => {
  it("同じスペースの500円の本2冊は、500円玉2枚でなく千円札1枚になる", () => {
    const summary = buildTourSummary([item({ price: 500, quantity: 2 })]);
    expect(summary.remainingCost).toBe(1000);
    expect(used(summary.cash)).toEqual({ 1000: 1 });
  });

  it("同じスペースの600円と300円は、500円玉1枚と100円玉4枚になる", () => {
    const summary = buildTourSummary([
      item({ price: 600 }),
      item({ price: 300 }),
    ]);
    expect(summary.remainingCost).toBe(900);
    expect(used(summary.cash)).toEqual({ 500: 1, 100: 4 });
  });

  it("枚数はスペースごとに求めて、全スペースの分を足す", () => {
    const summary = buildTourSummary([
      item({ block: "A", number: "01a", price: 500 }),
      item({ block: "A", number: "02a", price: 500 }),
      item({ block: "B", number: "10b", price: 600 }),
      item({ block: "B", number: "10b", price: 300 }),
    ]);
    expect(summary.remainingCost).toBe(1900);
    // まとめて払うなら千円札1枚・500円玉1枚・100円玉4枚だが、スペースごとに払う。
    expect(used(summary.cash)).toEqual({ 500: 3, 100: 4 });
    expect(summary.totalSpaces).toBe(3);
    expect(summary.remainingSpaces).toBe(3);
  });

  it("番号の末尾の数字だけが違うものと、優先度が違うものは、同じスペースに数える", () => {
    const summary = buildTourSummary([
      item({ number: "01a", price: 500, priorityLevel: "highest" }),
      item({ number: "01a2", price: 500 }),
    ]);
    expect(summary.totalSpaces).toBe(1);
    expect(used(summary.cash)).toEqual({ 1000: 1 });
  });

  it("同じスペースの未購入と後回しと遅参は、1回の支払いにまとめる", () => {
    const summary = buildTourSummary([
      item({ price: 500, purchaseStatus: "None" }),
      item({ price: 500, purchaseStatus: "Postpone" }),
      item({ price: 1000, purchaseStatus: "Late" }),
    ]);
    expect(used(summary.cash)).toEqual({ 1000: 2 });
  });

  it("途中から再開したときは、まだ買う分だけを数える", () => {
    const summary = buildTourSummary([
      item({ block: "A", number: "01a", price: 500, quantity: 2 }),
      item({
        block: "A",
        number: "02a",
        price: 1000,
        purchaseStatus: "Purchased",
      }),
      item({
        block: "A",
        number: "03a",
        price: 700,
        purchaseStatus: "SoldOut",
      }),
      item({
        block: "A",
        number: "04a",
        price: 300,
        quantity: 3,
        purchaseStatus: "LimitedPurchase",
        limitedPurchasedQuantity: 1,
      }),
    ]);
    expect(summary.totalQuantity).toBe(7);
    expect(summary.remainingQuantity).toBe(4);
    expect(summary.totalSpaces).toBe(4);
    expect(summary.remainingSpaces).toBe(2);
    expect(summary.remainingCost).toBe(1600);
    expect(summary.limitedRemainderCost).toBe(600);
    expect(used(summary.cash)).toEqual({ 1000: 1, 500: 1, 100: 1 });
  });

  it("限数で買えた数が未入力のものは含めず、件数を数える", () => {
    const summary = buildTourSummary([
      item({ price: 500, quantity: 3, purchaseStatus: "LimitedPurchase" }),
    ]);
    expect(summary.limitedMissingItemCount).toBe(1);
    expect(summary.remainingQuantity).toBe(0);
    expect(summary.remainingSpaces).toBe(0);
    expect(summary.remainingCost).toBe(0);
    expect(summary.totalQuantity).toBe(3);
  });

  it("価格未定のものは0円で計算し、まだ買うものの件数を数える", () => {
    const summary = buildTourSummary([
      item({ price: null, quantity: 2 }),
      item({ price: null, purchaseStatus: "Purchased" }),
      item({ block: "B", number: "05b", price: 400 }),
    ]);
    expect(summary.undefinedPriceItemCount).toBe(1);
    expect(summary.remainingQuantity).toBe(3);
    expect(summary.remainingSpaces).toBe(2);
    expect(summary.remainingCost).toBe(400);
  });

  it("金額の合計は、枚数の合計と一致する", () => {
    const summary = buildTourSummary([
      item({ block: "A", number: "01a", price: 1234 }),
      item({ block: "A", number: "02a", price: 5678, quantity: 2 }),
      item({ block: "C", number: "33c", price: 15 }),
    ]);
    expect(
      summary.cash.reduce(
        (sum, { denomination, count }) => sum + denomination * count,
        0,
      ),
    ).toBe(summary.remainingCost);
    expect(summary.remainingCost).toBe(1234 + 5678 * 2 + 15);
  });

  it("紙幣の上限を千円札までにすると、7,000円のスペースは千円札7枚になる", () => {
    const items = [
      item({ price: 3000 }),
      item({ number: "01a1", price: 1000, quantity: 4 }),
      item({ block: "B", number: "10b", price: 800 }),
    ];
    const upToTenThousand = buildTourSummary(items);
    expect(upToTenThousand.largestBanknote).toBe(10000);
    expect(used(upToTenThousand.cash)).toEqual({
      5000: 1,
      1000: 2,
      500: 1,
      100: 3,
    });

    const upToThousand = buildTourSummary(items, 1000);
    expect(upToThousand.largestBanknote).toBe(1000);
    expect(used(upToThousand.cash)).toEqual({ 1000: 7, 500: 1, 100: 3 });
    // 上限を変えても、金額は変わらない。
    expect(upToThousand.remainingCost).toBe(7800);
    expect(upToTenThousand.remainingCost).toBe(7800);
  });

  it("アイテムが無いときは、全部0になる", () => {
    const summary = buildTourSummary([]);
    expect(summary).toMatchObject({
      remainingQuantity: 0,
      totalQuantity: 0,
      remainingSpaces: 0,
      totalSpaces: 0,
      remainingCost: 0,
      limitedRemainderCost: 0,
      undefinedPriceItemCount: 0,
      limitedMissingItemCount: 0,
    });
    expect(used(summary.cash)).toEqual({});
  });
});

describe("hasRemainingToBuy", () => {
  it("まだ買うものが1つでもあれば true", () => {
    expect(
      hasRemainingToBuy([
        item({ purchaseStatus: "Purchased" }),
        item({ purchaseStatus: "Late" }),
      ]),
    ).toBe(true);
  });

  it("実行列が空か、残りが無ければ false", () => {
    expect(hasRemainingToBuy([])).toBe(false);
    expect(
      hasRemainingToBuy([
        item({ purchaseStatus: "Purchased" }),
        item({ purchaseStatus: "Absent" }),
        item({ purchaseStatus: "LimitedPurchase", quantity: 2 }),
      ]),
    ).toBe(false);
  });
});

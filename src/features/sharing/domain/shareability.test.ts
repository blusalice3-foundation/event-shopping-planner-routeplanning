import { describe, expect, it } from "vitest";
import {
  SHARING_LIMITS,
  assessEventShareability,
  describeShareabilityIssue,
  findItemIdProblem,
  findItemShareabilityIssues,
  isShareableEventLabel,
  utf8ByteLength,
  type ShareableItem,
} from "./shareability";

const item = (overrides: Partial<ShareableItem> = {}): ShareableItem => ({
  id: "item-1",
  circle: "サークル",
  title: "新刊",
  remarks: "",
  block: "東A",
  number: "01a",
  eventDate: "1日目",
  quantity: 1,
  price: 500,
  ...overrides,
});

describe("findItemIdProblem", () => {
  it.each([
    ["a UUID", "3f2c1a9e-8b7d-4c6f-9a1e-2b3c4d5e6f70"],
    ["the old manual form", "item-1700000000000-abc123xyz"],
    ["Japanese text", "品目-1"],
    ["a dot inside", "a.b"],
    ["three dots", "..."],
    ["one underscore pair", "__a_"],
    ["exactly 1,500 bytes", "a".repeat(1500)],
  ])("accepts %s", (_name, id) => {
    expect(findItemIdProblem(id)).toBeNull();
  });

  it.each([
    ["a number", 12, "not-a-string"],
    ["undefined", undefined, "not-a-string"],
    ["an empty string", "", "empty"],
    ["a slash", "a/b", "contains-slash"],
    ["a single dot", ".", "dots-only"],
    ["two dots", "..", "dots-only"],
    ["the reserved form", "__name__", "reserved-pattern"],
    ["the shortest reserved form", "____", "reserved-pattern"],
    ["a lone surrogate", "a\uD800b", "malformed-text"],
    ["1,501 bytes", "a".repeat(1501), "too-long"],
    ["501 three-byte characters", "あ".repeat(501), "too-long"],
  ] as const)("rejects %s", (_name, id, problem) => {
    expect(findItemIdProblem(id)).toBe(problem);
  });

  it("measures the ID as UTF-8", () => {
    expect(utf8ByteLength("aé あ😀")).toBe(1 + 2 + 1 + 3 + 4);
    expect(findItemIdProblem("あ".repeat(500))).toBeNull();
  });
});

describe("findItemShareabilityIssues", () => {
  it("finds nothing in an ordinary item", () => {
    expect(findItemShareabilityIssues(item(), 0)).toEqual([]);
    expect(findItemShareabilityIssues(item({ price: null }), 0)).toEqual([]);
  });

  it("accepts values exactly at the limits", () => {
    expect(
      findItemShareabilityIssues(
        item({
          circle: "あ".repeat(SHARING_LIMITS.circle),
          title: "あ".repeat(SHARING_LIMITS.title),
          remarks: "あ".repeat(SHARING_LIMITS.remarks),
          block: "あ".repeat(SHARING_LIMITS.block),
          number: "1".repeat(SHARING_LIMITS.number),
          eventDate: "日".repeat(SHARING_LIMITS.eventDate),
          quantity: SHARING_LIMITS.quantityMax,
          price: SHARING_LIMITS.priceMax,
        }),
        0,
      ),
    ).toEqual([]);
    expect(
      findItemShareabilityIssues(item({ quantity: 1, price: 0 }), 0),
    ).toEqual([]);
  });

  it.each([
    ["circle", SHARING_LIMITS.circle],
    ["title", SHARING_LIMITS.title],
    ["remarks", SHARING_LIMITS.remarks],
    ["block", SHARING_LIMITS.block],
    ["number", SHARING_LIMITS.number],
    ["eventDate", SHARING_LIMITS.eventDate],
  ] as const)("reports %s one over its limit", (field, limit) => {
    const value = "あ".repeat(limit + 1);
    const source = item({ [field]: value });
    expect(findItemShareabilityIssues(source, 4)).toEqual([
      {
        kind: "text-too-long",
        index: 4,
        itemId: "item-1",
        field,
        length: limit + 1,
        limit,
      },
    ]);
    // 検出するだけで、値は切り詰めない。
    expect(source[field]).toBe(value);
  });

  it.each([0, -1, 1000, 1.5, Number.NaN, "2"])(
    "reports the quantity %s",
    (quantity) => {
      expect(
        findItemShareabilityIssues(
          item({ quantity: quantity as number }),
          0,
        ).map((issue) => issue.kind),
      ).toEqual(["quantity"]);
    },
  );

  it.each([-1, 10_000_000, Number.POSITIVE_INFINITY, Number.NaN, "500"])(
    "reports the price %s",
    (price) => {
      expect(
        findItemShareabilityIssues(item({ price: price as number }), 0).map(
          (issue) => issue.kind,
        ),
      ).toEqual(["price"]);
    },
  );

  it("reports every problem of one item", () => {
    expect(
      findItemShareabilityIssues(
        item({
          id: "a/b",
          title: "あ".repeat(401),
          quantity: 0,
          price: -5,
          remarks: undefined as unknown as string,
        }),
        2,
      ).map((issue) => issue.kind),
    ).toEqual([
      "item-id",
      "text-too-long",
      "text-not-a-string",
      "quantity",
      "price",
    ]);
  });
});

describe("assessEventShareability", () => {
  it("passes an event within every limit", () => {
    const items = Array.from({ length: 600 }, (_, index) =>
      item({ id: `item-${index}` }),
    );
    expect(assessEventShareability(items)).toEqual({
      shareable: true,
      itemCount: 600,
      itemCountLimit: 600,
      itemCountExceeded: false,
      issues: [],
    });
  });

  it("reports more items than a room holds", () => {
    const items = Array.from({ length: 601 }, (_, index) =>
      item({ id: `item-${index}` }),
    );
    expect(assessEventShareability(items)).toMatchObject({
      shareable: false,
      itemCount: 601,
      itemCountExceeded: true,
      issues: [],
    });
  });

  it("reports a repeated item ID at the later item", () => {
    expect(
      assessEventShareability([
        item({ id: "a" }),
        item({ id: "b" }),
        item({ id: "a" }),
      ]),
    ).toMatchObject({
      shareable: false,
      issues: [{ kind: "duplicate-item-id", index: 2, itemId: "a" }],
    });
  });

  it("does not change the items it inspects", () => {
    const items = [item({ title: "あ".repeat(500), quantity: 5000 })];
    const before = structuredClone(items);
    const result = assessEventShareability(items);
    expect(result.shareable).toBe(false);
    expect(items).toEqual(before);
  });
});

describe("describeShareabilityIssue", () => {
  it("writes each finding for the user", () => {
    const { issues } = assessEventShareability([
      item({ id: "ok" }),
      item({
        id: "a/b",
        title: "あ".repeat(401),
        quantity: 1000,
        price: 10_000_000,
      }),
      item({ id: "ok" }),
    ]);
    expect(issues.map(describeShareabilityIssue)).toEqual([
      "2件目: アイテムのIDを共有に使えません（「/」を含んでいます）。",
      "2件目: タイトルが401文字あります（上限400文字）。",
      "2件目: 数量が共有できる範囲（1〜999の整数）の外です。",
      "2件目: 価格が共有できる範囲（未入力または0〜9,999,999）の外です。",
      "3件目: アイテムのIDが他のアイテムと重複しています。",
    ]);
  });
});

// サーバーが受け付けない購入の状態と優先度は、送る前に見つける。
describe("the purchase state and the priority", () => {
  it("are not checked on an item that carries neither", () => {
    expect(findItemShareabilityIssues(item(), 0)).toEqual([]);
  });

  it("pass when the server would accept them", () => {
    for (const overrides of [
      { purchaseStatus: "None" },
      { purchaseStatus: "Purchased", priorityLevel: "highest" },
      {
        purchaseStatus: "LimitedPurchase",
        quantity: 3,
        limitedPurchasedQuantity: 2,
      },
      { priorityLevel: "none" },
    ])
      expect(findItemShareabilityIssues(item(overrides), 0)).toEqual([]);
  });

  it("are reported when the server would refuse them", () => {
    const kinds = (overrides: Partial<ShareableItem>) =>
      findItemShareabilityIssues(item(overrides), 4).map((issue) => issue.kind);
    expect(kinds({ purchaseStatus: "Unknown" })).toEqual(["purchase-state"]);
    expect(kinds({ purchaseStatus: 1 as unknown as string })).toEqual([
      "purchase-state",
    ]);
    // 限定購入の購入数は、1以上で数量より少ない整数。
    for (const limitedPurchasedQuantity of [undefined, 0, 3, 1.5])
      expect(
        kinds({
          purchaseStatus: "LimitedPurchase",
          quantity: 3,
          limitedPurchasedQuantity,
        }),
      ).toEqual(["purchase-state"]);
    expect(kinds({ priorityLevel: "urgent" })).toEqual(["priority"]);
    expect(kinds({ priorityLevel: 2 as unknown as string })).toEqual([
      "priority",
    ]);
  });

  it("are described for the user", () => {
    const { issues } = assessEventShareability([
      item({ purchaseStatus: "LimitedPurchase", priorityLevel: "urgent" }),
    ]);
    expect(issues.map(describeShareabilityIssue)).toEqual([
      "1件目: 購入の状態を共有できません（「限定購入」の購入数は、1以上で数量より少ない必要があります）。",
      "1件目: 優先度を共有できません。",
    ]);
  });
});

// SHR-DEV-001：URL、保護設定、追加した方法、表との照合用の値。
describe("the fields a device is restored from", () => {
  const kinds = (overrides: Partial<ShareableItem>) =>
    findItemShareabilityIssues(item(overrides), 0).map((issue) => issue.kind);

  it("pass when the server would accept them", () => {
    for (const overrides of [
      { url: "" },
      { url: "a".repeat(SHARING_LIMITS.url) },
      // The URL is text: its form is not checked (it is only shown as a link
      // when it is one).
      { url: "javascript:alert(1)" },
      { protectionLevel: "full" },
      { protectionLevel: "deletable", source: "spreadsheet" },
      { protectionLevel: "none", source: "app" },
      {
        sheetIdentityFingerprint: "a".repeat(
          SHARING_LIMITS.sheetIdentityFingerprint,
        ),
      },
    ])
      expect(kinds(overrides)).toEqual([]);
  });

  it("are reported when the server would refuse them", () => {
    expect(kinds({ url: "a".repeat(SHARING_LIMITS.url + 1) })).toEqual([
      "url-too-long",
    ]);
    for (const overrides of [
      { url: 1 as unknown as string },
      { protectionLevel: "locked" },
      { source: "import" },
      {
        sheetIdentityFingerprint: "a".repeat(
          SHARING_LIMITS.sheetIdentityFingerprint + 1,
        ),
      },
    ])
      expect(kinds(overrides)).toEqual(["item-settings"]);
  });

  it("are described for the user", () => {
    const { issues } = assessEventShareability([
      item({ url: "a".repeat(2001), protectionLevel: "locked" }),
    ]);
    expect(issues.map(describeShareabilityIssue)).toEqual([
      "1件目: URLが2,001文字あります（上限2,000文字）。",
      "1件目: URL、保護設定、または表との照合用の値を共有できません。",
    ]);
  });
});

describe("isShareableEventLabel", () => {
  it("accepts 1 to 100 characters", () => {
    expect(isShareableEventLabel("C")).toBe(true);
    expect(isShareableEventLabel("あ".repeat(100))).toBe(true);
  });

  it("rejects an empty, too long or non-text label", () => {
    expect(isShareableEventLabel("")).toBe(false);
    expect(isShareableEventLabel("あ".repeat(101))).toBe(false);
    expect(isShareableEventLabel(undefined)).toBe(false);
  });
});

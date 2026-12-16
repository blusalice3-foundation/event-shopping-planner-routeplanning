import { describe, expect, it } from "vitest";
import { shoppingItem } from "../../../test/sharingFakes";
import type { ShoppingItem } from "../../../types/item";
import {
  SHARED_ITEM_FIELD_NAMES,
  parseSharedItemFields,
  sharedItemFieldsEqual,
  toLocalItem,
  toSharedItemFields,
  type SharedItemFields,
} from "./sharedItem";

const fields = (over: Partial<SharedItemFields> = {}): SharedItemFields => ({
  circle: "サークル",
  eventDate: "1日目",
  block: "あ",
  number: "01a",
  title: "新刊",
  quantity: 2,
  priorityLevel: "none",
  purchaseStatus: "None",
  limitedPurchasedQuantity: null,
  price: 500,
  remarks: "",
  ...over,
});

describe("toSharedItemFields", () => {
  // 送る項目は許可リストで選ぶ。URL、取込元、表示の順序などは送らない。
  it("takes the listed fields and nothing else", () => {
    const local: ShoppingItem = {
      ...shoppingItem("a", {
        quantity: 3,
        purchaseStatus: "LimitedPurchase",
        limitedPurchasedQuantity: 1,
        priorityLevel: "priority",
        price: null,
        remarks: "メモ",
      }),
      url: "https://example.invalid/private",
      sheetIdentityFingerprint: "fingerprint",
    };
    const before = structuredClone(local);
    const shared = toSharedItemFields(local);
    expect(Object.keys(shared).sort()).toEqual(
      [...SHARED_ITEM_FIELD_NAMES].sort(),
    );
    expect(shared).toEqual(
      fields({
        circle: "サークルa",
        title: "新刊a",
        quantity: 3,
        priorityLevel: "priority",
        purchaseStatus: "LimitedPurchase",
        limitedPurchasedQuantity: 1,
        price: null,
        remarks: "メモ",
      }),
    );
    expect(JSON.stringify(shared)).not.toContain("example.invalid");
    expect(local).toEqual(before);
  });

  it("fills the priority in and drops a count that belongs to another status", () => {
    expect(
      toSharedItemFields(
        shoppingItem("a", {
          purchaseStatus: "Purchased",
          limitedPurchasedQuantity: 1,
        }),
      ),
    ).toMatchObject({ priorityLevel: "none", limitedPurchasedQuantity: null });
    expect(
      toSharedItemFields(
        shoppingItem("a", { purchaseStatus: "LimitedPurchase" }),
      ).limitedPurchasedQuantity,
    ).toBeNull();
  });
});

describe("parseSharedItemFields", () => {
  it("reads an item in the contract and drops what it does not know", () => {
    expect(parseSharedItemFields({ ...fields(), extra: "x" })).toEqual(
      fields(),
    );
    expect(
      parseSharedItemFields(
        fields({
          purchaseStatus: "LimitedPurchase",
          quantity: 3,
          limitedPurchasedQuantity: 2,
          price: null,
        }),
      ),
    ).toEqual(
      fields({
        purchaseStatus: "LimitedPurchase",
        quantity: 3,
        limitedPurchasedQuantity: 2,
        price: null,
      }),
    );
  });

  // 契約の外の値は、直さずに受け取りを断る。
  it("refuses a value outside the contract without repairing it", () => {
    for (const broken of [
      null,
      [],
      "text",
      { ...fields(), circle: 1 },
      { ...fields(), eventDate: undefined },
      { ...fields(), block: "あ".repeat(500) },
      { ...fields(), number: null },
      { ...fields(), title: "あ".repeat(401) },
      { ...fields(), remarks: 1 },
      { ...fields(), quantity: 0 },
      { ...fields(), quantity: 1.5 },
      { ...fields(), quantity: "1" },
      { ...fields(), priorityLevel: "urgent" },
      { ...fields(), purchaseStatus: "Unknown" },
      { ...fields(), limitedPurchasedQuantity: 1 },
      { ...fields(), purchaseStatus: "LimitedPurchase" },
      {
        ...fields(),
        purchaseStatus: "LimitedPurchase",
        limitedPurchasedQuantity: 2,
      },
      {
        ...fields(),
        purchaseStatus: "LimitedPurchase",
        limitedPurchasedQuantity: 0.5,
      },
      { ...fields(), price: -1 },
      { ...fields(), price: "500" },
      { ...fields(), price: Number.POSITIVE_INFINITY },
    ])
      expect(parseSharedItemFields(broken)).toBeNull();
  });
});

describe("sharedItemFieldsEqual", () => {
  it("compares every shared field", () => {
    expect(sharedItemFieldsEqual(fields(), fields())).toBe(true);
    for (const name of SHARED_ITEM_FIELD_NAMES) {
      const other = { ...fields(), [name]: "changed" } as SharedItemFields;
      expect(sharedItemFieldsEqual(fields(), other)).toBe(false);
    }
  });
});

describe("toLocalItem", () => {
  // 取り込んだ品目は、共有ルームの品目IDをそのまま持つ。
  it("keeps the room's item ID and round-trips the shared fields", () => {
    const shared = fields({
      purchaseStatus: "LimitedPurchase",
      quantity: 3,
      limitedPurchasedQuantity: 2,
      priorityLevel: "highest",
    });
    const local = toLocalItem("item-1", shared);
    expect(local.id).toBe("item-1");
    expect(toSharedItemFields(local)).toEqual(shared);
    expect("limitedPurchasedQuantity" in toLocalItem("item-2", fields())).toBe(
      false,
    );
  });
});

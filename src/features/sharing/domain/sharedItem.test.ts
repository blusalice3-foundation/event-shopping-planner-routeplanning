import { describe, expect, it } from "vitest";
import { shoppingItem } from "../../../test/sharingFakes";
import type { ShoppingItem } from "../../../types/item";
import {
  SHARED_ITEM_FIELD_NAMES,
  parseSharedItemFields,
  readItemCreator,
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
  url: "",
  protectionLevel: null,
  source: null,
  sheetIdentityFingerprint: null,
  ...over,
});

describe("toSharedItemFields", () => {
  // 送る項目は許可リストで選ぶ。表示の順序、この端末のホールの選択などは送らない。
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
      url: "https://example.invalid/page",
      protectionLevel: "deletable",
      source: "spreadsheet",
      sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
      orderIndex: 7,
      manualHallId: "east",
      assignedTo: "だれか",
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
        url: "https://example.invalid/page",
        protectionLevel: "deletable",
        source: "spreadsheet",
        sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
      }),
    );
    expect(JSON.stringify(shared)).not.toContain("east");
    expect(JSON.stringify(shared)).not.toContain("だれか");
    expect(local).toEqual(before);
  });

  // SHR-DEV-001：未設定の4項目は、URL を ""、ほかを null として送る。
  it("sends an unset URL as an empty text and the other three as null", () => {
    expect(toSharedItemFields(shoppingItem("a"))).toMatchObject({
      url: "",
      protectionLevel: null,
      source: null,
      sheetIdentityFingerprint: null,
    });
  });

  // アプリが保存時に落とす値（空白だけの URL、アプリで追加した品目の照合用の値）は、送る側でも同じに読む。
  it("reads a blank URL and an app item's fingerprint the way the app keeps them", () => {
    expect(toSharedItemFields({ ...shoppingItem("a"), url: "   " }).url).toBe(
      "",
    );
    expect(
      toSharedItemFields({
        ...shoppingItem("a"),
        source: "app",
        sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
      }),
    ).toMatchObject({ source: "app", sheetIdentityFingerprint: null });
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

  // SHR-DEV-001：4項目を読む。sharing-fs-v2 より前にこの端末が保存した記録には無いので、未設定として読む。
  it("reads the four restored fields, and reads them as unset when absent", () => {
    const set = fields({
      url: "https://example.invalid/page",
      protectionLevel: "full",
      source: "spreadsheet",
      sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
    });
    expect(parseSharedItemFields(set)).toEqual(set);
    const restored = [
      "url",
      "protectionLevel",
      "source",
      "sheetIdentityFingerprint",
    ];
    const older = Object.fromEntries(
      Object.entries(fields()).filter(([name]) => !restored.includes(name)),
    );
    expect(Object.keys(older)).toHaveLength(11);
    expect(parseSharedItemFields(older)).toEqual(fields());
    expect(parseSharedItemFields(fields({ url: "  " }))).toEqual(fields());
    expect(
      parseSharedItemFields(
        fields({ source: "app", sheetIdentityFingerprint: "sheet-v1:1:0" }),
      ),
    ).toEqual(fields({ source: "app" }));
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
      { ...fields(), url: 1 },
      { ...fields(), url: "a".repeat(2001) },
      { ...fields(), protectionLevel: "locked" },
      { ...fields(), protectionLevel: 1 },
      { ...fields(), source: "import" },
      { ...fields(), sheetIdentityFingerprint: 1 },
      { ...fields(), sheetIdentityFingerprint: "a".repeat(65) },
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
      url: "https://example.invalid/page",
      protectionLevel: "none",
      source: "spreadsheet",
      sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
    });
    const local = toLocalItem("item-1", shared);
    expect(local.id).toBe("item-1");
    expect(toSharedItemFields(local)).toEqual(shared);
    const plain = toLocalItem("item-2", fields());
    for (const name of [
      "limitedPurchasedQuantity",
      "url",
      "protectionLevel",
      "source",
      "sheetIdentityFingerprint",
    ])
      expect(name in plain).toBe(false);
  });
});

describe("readItemCreator", () => {
  // SHR-ADD-004：itemを追加した人（sharing-fs-v3のserverの文書と、端末の記録が持つ）。
  it("reads the account that added an item", () => {
    expect(readItemCreator("uid-a")).toBe("uid-a");
  });

  // sharing-fs-v2以前の文書と記録には無い。分からないものとして読み、誰のitemともしない。
  it("reads an absent creator as not known", () => {
    expect(readItemCreator(undefined)).toBeNull();
    expect(readItemCreator(null)).toBeNull();
  });

  it("refuses a value that names no account", () => {
    for (const value of ["", 1, true, {}, ["uid-a"]])
      expect(readItemCreator(value)).toBeUndefined();
  });

  // 追加した人は、共有する項目ではない。端末のitem（ShoppingItem）、XLSX、backupの形は変わらない。
  it("is not a shared field, and never part of a local item", () => {
    expect(SHARED_ITEM_FIELD_NAMES).not.toContain("createdByUid");
    const shared = toSharedItemFields({
      ...shoppingItem("a"),
      createdByUid: "uid-a",
    } as ShoppingItem);
    expect("createdByUid" in shared).toBe(false);
    expect("createdByUid" in toLocalItem("a", fields())).toBe(false);
    expect(
      parseSharedItemFields({ ...fields(), createdByUid: "uid-a" }),
    ).toEqual(fields());
  });
});

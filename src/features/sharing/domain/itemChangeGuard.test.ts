import { describe, expect, it } from "vitest";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  MEMBER_ADD_REASON,
  MEMBER_CONTENT_REASON,
  MEMBER_DELETE_REASON,
  UNKNOWN_ROLE_REASON,
  sharedItemChangeBlockedReason,
} from "./itemChangeGuard";

const item = shoppingItem("a", { quantity: 3 });

describe("sharedItemChangeBlockedReason", () => {
  // SHR-DATA-008：member の品目内容の編集・追加・削除を、入口で止める。
  it("stops a member's change of the content, an addition and a removal", () => {
    expect(
      sharedItemChangeBlockedReason("member", item, { ...item, title: "改題" }),
    ).toBe(MEMBER_CONTENT_REASON);
    expect(
      sharedItemChangeBlockedReason("member", item, {
        ...item,
        priorityLevel: "highest",
      }),
    ).toBe(MEMBER_CONTENT_REASON);
    expect(sharedItemChangeBlockedReason("member", null, item)).toBe(
      MEMBER_ADD_REASON,
    );
    expect(sharedItemChangeBlockedReason("member", item, null)).toBe(
      MEMBER_DELETE_REASON,
    );
  });

  it("lets a member change the purchase record and what is not shared", () => {
    expect(
      sharedItemChangeBlockedReason("member", item, {
        ...item,
        purchaseStatus: "LimitedPurchase",
        limitedPurchasedQuantity: 2,
        price: 800,
        remarks: "2限",
      }),
    ).toBeNull();
    expect(
      sharedItemChangeBlockedReason("member", item, {
        ...item,
        manualHallId: "east",
      }),
    ).toBeNull();
  });

  // SHR-DEV-003：購入の記録に伴う保護の引き上げ（保護なし→削除のみ許可）は、member にもできる。
  it("lets a member's purchase raise the protection from none", () => {
    for (const before of [
      item,
      { ...item, protectionLevel: "none" as const },
      { ...item, source: "spreadsheet" as const },
    ])
      expect(
        sharedItemChangeBlockedReason("member", before, {
          ...before,
          purchaseStatus: "Purchased",
          protectionLevel: "deletable",
        }),
      ).toBeNull();
  });

  // SHR-DEV-003：URL と保護設定を手で変えられるのは、host だけ。
  it("stops a member's change of the URL and of the protection by hand", () => {
    for (const next of [
      { ...item, url: "https://example.invalid/a" },
      { ...item, protectionLevel: "deletable" as const },
      { ...item, protectionLevel: "full" as const },
      {
        ...item,
        purchaseStatus: "Purchased" as const,
        protectionLevel: "full" as const,
      },
    ])
      expect(sharedItemChangeBlockedReason("member", item, next)).toBe(
        MEMBER_CONTENT_REASON,
      );
    // An item added in the app is fully protected: there is nothing to raise.
    const added = { ...item, source: "app" as const };
    expect(
      sharedItemChangeBlockedReason("member", added, {
        ...added,
        purchaseStatus: "Purchased",
        protectionLevel: "deletable",
      }),
    ).toBe(MEMBER_CONTENT_REASON);
    expect(
      sharedItemChangeBlockedReason("host", item, {
        ...item,
        url: "https://example.invalid/a",
        protectionLevel: "full",
      }),
    ).toBeNull();
  });

  // SHR-DEV-001：URL は 2,000 文字まで。
  it("stops a URL over the limit, with the reason", () => {
    expect(
      sharedItemChangeBlockedReason("host", item, {
        ...item,
        url: `https://example.invalid/${"a".repeat(2000)}`,
      }),
    ).toBe(
      "共有中のイベントでは保存できません。URLが2,024文字あります（上限2,000文字）。",
    );
  });

  it("lets the host change everything within the limits", () => {
    expect(
      sharedItemChangeBlockedReason("host", item, { ...item, title: "改題" }),
    ).toBeNull();
    expect(sharedItemChangeBlockedReason("host", null, item)).toBeNull();
    expect(sharedItemChangeBlockedReason("host", item, null)).toBeNull();
  });

  // SHR-DATA-010：上限を超える入力を、入力の時点で止める。
  it("stops a value over a limit for either role, with the reason", () => {
    expect(
      sharedItemChangeBlockedReason("host", item, { ...item, quantity: 1000 }),
    ).toBe(
      "共有中のイベントでは保存できません。数量が共有できる範囲（1〜999の整数）の外です。",
    );
    expect(
      sharedItemChangeBlockedReason("member", item, {
        ...item,
        remarks: "あ".repeat(2001),
      }),
    ).toContain("備考が2,001文字あります");
    expect(
      sharedItemChangeBlockedReason("host", null, { ...item, price: -1 }),
    ).toContain("価格が共有できる範囲");
  });

  it("does not look at an item whose shared fields did not change", () => {
    const over = { ...item, quantity: 1000 };
    expect(
      sharedItemChangeBlockedReason("host", over, {
        ...over,
        manualHallId: "east",
      }),
    ).toBeNull();
  });

  it("allows only the purchase record while the role is not known", () => {
    expect(
      sharedItemChangeBlockedReason(null, item, { ...item, title: "改題" }),
    ).toBe(UNKNOWN_ROLE_REASON);
    expect(sharedItemChangeBlockedReason(null, null, item)).toBe(
      UNKNOWN_ROLE_REASON,
    );
    expect(
      sharedItemChangeBlockedReason(null, item, {
        ...item,
        purchaseStatus: "Purchased",
      }),
    ).toBeNull();
  });
});

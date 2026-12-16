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
        protectionLevel: "deletable",
        manualHallId: "east",
      }),
    ).toBeNull();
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
        protectionLevel: "deletable",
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

import { describe, expect, it } from "vitest";
import {
  MEMBER_ADD_REASON,
  MEMBER_CONTENT_REASON,
  MEMBER_DELETE_REASON,
  UNKNOWN_ROLE_REASON,
} from "./itemChangeGuard";
import {
  MEMBER_MAP_LAYOUT_REASON,
  SHARED_PRICE_LIMIT_REASON,
  SHARED_QUANTITY_LIMIT_REASON,
  sharedItemEntryRules,
  sharedTextLimitReason,
} from "./itemEntryRules";
import { SHARING_LIMITS } from "./shareability";

describe("sharedItemEntryRules", () => {
  it("lets the host change the content, add and delete", () => {
    const rules = sharedItemEntryRules("host");
    expect(rules.contentBlockedReason).toBeNull();
    expect(rules.addBlockedReason).toBeNull();
    expect(rules.deleteBlockedReason).toBeNull();
  });

  it("stops a member before the content, an addition and a deletion", () => {
    const rules = sharedItemEntryRules("member");
    expect(rules.contentBlockedReason).toBe(MEMBER_CONTENT_REASON);
    expect(rules.addBlockedReason).toBe(MEMBER_ADD_REASON);
    expect(rules.deleteBlockedReason).toBe(MEMBER_DELETE_REASON);
  });

  it("stops a device whose role is not known", () => {
    const rules = sharedItemEntryRules(null);
    expect(rules.contentBlockedReason).toBe(UNKNOWN_ROLE_REASON);
    expect(rules.addBlockedReason).toBe(UNKNOWN_ROLE_REASON);
    expect(rules.deleteBlockedReason).toBe(UNKNOWN_ROLE_REASON);
  });

  // SHR-MAP-002: only the host changes maps, halls and the hall of an item.
  it("leaves the maps and halls to the host", () => {
    expect(sharedItemEntryRules("host").mapLayoutBlockedReason).toBeNull();
  });

  it("stops a member before a change of a map or a hall, with its own reason", () => {
    expect(sharedItemEntryRules("member").mapLayoutBlockedReason).toBe(
      MEMBER_MAP_LAYOUT_REASON,
    );
    expect(MEMBER_MAP_LAYOUT_REASON).toBe(
      "共有中のイベントでは、地図の取り込み、ブロックとホールの編集、使う地図の選択、ホールへの割り当ての変更は、共有を作成した人だけができます。",
    );
    expect(MEMBER_MAP_LAYOUT_REASON).not.toBe(MEMBER_CONTENT_REASON);
  });

  it("stops a change of a map or a hall while the role is not known", () => {
    expect(sharedItemEntryRules(null).mapLayoutBlockedReason).toBe(
      UNKNOWN_ROLE_REASON,
    );
  });

  it("returns the same object for the same role", () => {
    expect(sharedItemEntryRules("member")).toBe(sharedItemEntryRules("member"));
    expect(sharedItemEntryRules("host")).toBe(sharedItemEntryRules("host"));
    expect(sharedItemEntryRules("host")).not.toBe(
      sharedItemEntryRules("member"),
    );
  });

  it.each([
    ["circle", SHARING_LIMITS.circle],
    ["title", SHARING_LIMITS.title],
    ["remarks", SHARING_LIMITS.remarks],
    ["block", SHARING_LIMITS.block],
    ["number", SHARING_LIMITS.number],
    ["eventDate", SHARING_LIMITS.eventDate],
    ["url", SHARING_LIMITS.url],
  ] as const)(
    "takes %s up to its limit and refuses one more",
    (field, limit) => {
      for (const role of ["host", "member"] as const) {
        const rules = sharedItemEntryRules(role);
        expect(rules.textRefusal(field, "あ".repeat(limit))).toBeNull();
        expect(rules.textRefusal(field, "あ".repeat(limit + 1))).toBe(
          sharedTextLimitReason(field),
        );
      }
    },
  );

  it("names the field and the limit in the reason", () => {
    expect(sharedTextLimitReason("circle")).toBe(
      "共有中のイベントでは、サークル名は200文字までです。",
    );
    expect(sharedTextLimitReason("remarks")).toBe(
      "共有中のイベントでは、備考は2,000文字までです。",
    );
    expect(sharedTextLimitReason("url")).toBe(
      "共有中のイベントでは、URLは2,000文字までです。",
    );
  });

  it("refuses a quantity and a price over the limit", () => {
    const rules = sharedItemEntryRules("host");
    expect(rules.quantityRefusal(SHARING_LIMITS.quantityMax)).toBeNull();
    expect(rules.quantityRefusal(SHARING_LIMITS.quantityMax + 1)).toBe(
      SHARED_QUANTITY_LIMIT_REASON,
    );
    expect(rules.priceRefusal(SHARING_LIMITS.priceMax)).toBeNull();
    expect(rules.priceRefusal(SHARING_LIMITS.priceMax + 1)).toBe(
      SHARED_PRICE_LIMIT_REASON,
    );
    expect(SHARED_PRICE_LIMIT_REASON).toBe(
      "共有中のイベントでは、金額は9,999,999円までです。",
    );
  });
});

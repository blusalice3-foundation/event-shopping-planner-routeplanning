import { describe, expect, it } from "vitest";
import {
  HOLDER_OWNER_FIELDS_NOTE,
  HOLDER_OWNER_FIELDS_REASON,
  MEMBER_ADD_OWN_LIMIT_REASON,
  MEMBER_ADD_REASON,
  MEMBER_ADD_ROOM_LIMIT_REASON,
  MEMBER_ADD_UNREADY_REASON,
  MEMBER_BULK_ADD_REASON,
  MEMBER_CONTENT_REASON,
  MEMBER_DELETE_REASON,
  MEMBER_NEW_DAY_REASON,
  MEMBER_SHEET_UPDATE_REASON,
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

  // 段2：roomの状態を渡さなければ、memberの入口は今までどおり閉じたまま。
  it("keeps a member's entries closed for every item unless the state of the room is given", () => {
    const rules = sharedItemEntryRules("member");
    expect(rules.bulkAddBlockedReason).toBe(MEMBER_ADD_REASON);
    for (const own of [false, true]) {
      expect(rules.itemContentBlockedReason(own)).toBe(MEMBER_CONTENT_REASON);
      expect(rules.itemDeleteBlockedReason(own)).toBe(MEMBER_DELETE_REASON);
    }
  });

  it("asks nothing of the host, whose item it may be", () => {
    for (const state of [undefined, "open", "own-limit"] as const) {
      const rules = sharedItemEntryRules("host", state);
      expect(rules).toBe(sharedItemEntryRules("host"));
      expect(rules.bulkAddBlockedReason).toBeNull();
      for (const own of [false, true]) {
        expect(rules.itemContentBlockedReason(own)).toBeNull();
        expect(rules.itemDeleteBlockedReason(own)).toBeNull();
      }
    }
  });

  it("lets a device whose role is not known do nothing, whatever the room's state", () => {
    const rules = sharedItemEntryRules(null, "open");
    expect(rules).toBe(sharedItemEntryRules(null));
    expect(rules.bulkAddBlockedReason).toBe(UNKNOWN_ROLE_REASON);
    expect(rules.itemContentBlockedReason(true)).toBe(UNKNOWN_ROLE_REASON);
    expect(rules.itemDeleteBlockedReason(true)).toBe(UNKNOWN_ROLE_REASON);
  });

  // SHR-ADD-001、SHR-ADD-002：memberは1件ずつ追加できる。まとめての追加は、hostだけ。
  it("lets a member add one item while the room can take it, and no bulk", () => {
    const rules = sharedItemEntryRules("member", "open");
    expect(rules.addBlockedReason).toBeNull();
    expect(rules.bulkAddBlockedReason).toBe(MEMBER_BULK_ADD_REASON);
    // 地図・ホールは、今までどおりhostだけ。
    expect(rules.mapLayoutBlockedReason).toBe(MEMBER_MAP_LAYOUT_REASON);
  });

  // SHR-ADD-005：追加できない理由を、状態ごとに示す。
  it.each([
    ["own-limit", MEMBER_ADD_OWN_LIMIT_REASON],
    ["room-limit", MEMBER_ADD_ROOM_LIMIT_REASON],
    ["unready", MEMBER_ADD_UNREADY_REASON],
  ] as const)("names why a member cannot add (%s)", (state, reason) => {
    const rules = sharedItemEntryRules("member", state);
    expect(rules.addBlockedReason).toBe(reason);
    expect(rules.bulkAddBlockedReason).toBe(MEMBER_BULK_ADD_REASON);
    // 追加できない間も、自分のitemは変更・削除できる。
    expect(rules.itemContentBlockedReason(true)).toBeNull();
    expect(rules.itemDeleteBlockedReason(true)).toBeNull();
  });

  // SHR-ADD-004：内容の変更と削除を、itemごとに判定する。
  it("answers for one item: a member changes and deletes its own only", () => {
    const rules = sharedItemEntryRules("member", "open");
    expect(rules.itemContentBlockedReason(true)).toBeNull();
    expect(rules.itemDeleteBlockedReason(true)).toBeNull();
    expect(rules.itemContentBlockedReason(false)).toBe(MEMBER_CONTENT_REASON);
    expect(rules.itemDeleteBlockedReason(false)).toBe(MEMBER_DELETE_REASON);
    // itemを指さない問いは、ほかの人のitemへの答えと同じ。
    expect(rules.contentBlockedReason).toBe(
      rules.itemContentBlockedReason(false),
    );
    expect(rules.deleteBlockedReason).toBe(
      rules.itemDeleteBlockedReason(false),
    );
  });

  // 設計19.2：規則のobjectを、追加のたびに作り直さない。
  it("returns the same object for the same state of the room", () => {
    for (const state of ["open", "own-limit", "room-limit", "unready"] as const)
      expect(sharedItemEntryRules("member", state)).toBe(
        sharedItemEntryRules("member", state),
      );
    expect(sharedItemEntryRules("member", "open")).not.toBe(
      sharedItemEntryRules("member", "own-limit"),
    );
    expect(sharedItemEntryRules("member", "open")).not.toBe(
      sharedItemEntryRules("member"),
    );
    expect(Object.isFrozen(sharedItemEntryRules("member", "open"))).toBe(true);
  });

  it("keeps the limits of the room for a member that adds", () => {
    const rules = sharedItemEntryRules("member", "open");
    expect(rules.quantityRefusal(SHARING_LIMITS.quantityMax + 1)).toBe(
      SHARED_QUANTITY_LIMIT_REASON,
    );
    expect(
      rules.textRefusal("title", "あ".repeat(SHARING_LIMITS.title + 1)),
    ).toBe(sharedTextLimitReason("title"));
  });

  // 監査 3番（2026-12-25）：roomは、買った数の無い限数を受け付けない。入力の
  // 画面は、これを見て「この商品を後で入力」を出さない。
  it("asks for the number bought of an item bought in part, whatever the role", () => {
    for (const rules of [
      sharedItemEntryRules("host"),
      sharedItemEntryRules("member"),
      sharedItemEntryRules(null),
      sharedItemEntryRules("member", "open"),
      sharedItemEntryRules("member", "own-limit"),
      sharedItemEntryRules("member", "room-limit"),
      sharedItemEntryRules("member", "unready"),
    ])
      expect(rules.limitedCountRequired).toBe(true);
  });

  // SHR-ADD-002：参加日は、そのeventに既にある日だけ。新しい日を作れるのは、hostだけ。
  it("lets only the host give an item a day the event does not have", () => {
    expect(sharedItemEntryRules("host").newDayBlockedReason).toBeNull();
    for (const state of [undefined, "open", "own-limit", "unready"] as const)
      expect(sharedItemEntryRules("member", state).newDayBlockedReason).toBe(
        MEMBER_NEW_DAY_REASON,
      );
    expect(sharedItemEntryRules(null).newDayBlockedReason).toBe(
      UNKNOWN_ROLE_REASON,
    );
    expect(MEMBER_NEW_DAY_REASON).toBe(
      "共有中のイベントでは、新しい参加日を作れるのは、共有を作成した人だけです。参加日は、このイベントに既にある日から選んでください。",
    );
  });

  // 表からの「アイテム更新」は、hostだけ。断る文は、内容の変更の文と分ける。
  it("leaves the update from the sheet to the host, with its own reason", () => {
    expect(sharedItemEntryRules("host").sheetUpdateBlockedReason).toBeNull();
    for (const state of [undefined, "open", "room-limit"] as const)
      expect(
        sharedItemEntryRules("member", state).sheetUpdateBlockedReason,
      ).toBe(MEMBER_SHEET_UPDATE_REASON);
    expect(sharedItemEntryRules(null).sheetUpdateBlockedReason).toBe(
      UNKNOWN_ROLE_REASON,
    );
    expect(MEMBER_SHEET_UPDATE_REASON).toBe(
      "共有中のイベントでは、表からの「アイテム更新」は、共有を作成した人だけができます。",
    );
  });

  // SHR-ADD-004：断る文は、ほかの人が追加した品目についての文として読める。
  it("words the refusals of the content and the deletion for another's item", () => {
    expect(MEMBER_CONTENT_REASON).toBe(
      "共有中のイベントでは、ほかの人が追加したアイテムの内容の変更は、共有を作成した人、そのアイテムを追加した人、そのアイテムが受託中・引継済の人だけができます。購入の状態、金額、備考は変更できます。",
    );
    expect(MEMBER_DELETE_REASON).toBe(
      "共有中のイベントでは、ほかの人が追加したアイテムの削除は、共有を作成した人と、そのアイテムを追加した人だけができます。",
    );
  });

  // SHR-DEC-262、265、266：受け取って持っている品目は、内容を変えられる。参加日と保護設定、
  // 削除は、追加した人と共有を作成した人だけ。
  it("opens the content of an item the member holds, but not its day, its protection level and its deletion", () => {
    for (const state of [
      "open",
      "own-limit",
      "room-limit",
      "unready",
    ] as const) {
      const rules = sharedItemEntryRules("member", state);
      expect(rules.itemContentBlockedReason(false, true)).toBeNull();
      expect(rules.itemContentBlockedReason(false, false)).toBe(
        MEMBER_CONTENT_REASON,
      );
      expect(rules.itemContentBlockedReason(false)).toBe(MEMBER_CONTENT_REASON);
      expect(rules.itemOwnerFieldsBlockedReason(false)).toBe(
        HOLDER_OWNER_FIELDS_REASON,
      );
      expect(rules.itemOwnerFieldsBlockedReason(true)).toBeNull();
      // 編集の画面の上の説明は、断る文とは別の文（SHR-DEC-270）。
      expect(rules.itemOwnerFieldsNote?.(false)).toBe(HOLDER_OWNER_FIELDS_NOTE);
      expect(rules.itemOwnerFieldsNote?.(true)).toBeNull();
      expect(rules.itemDeleteBlockedReason(false)).toBe(MEMBER_DELETE_REASON);
    }
    expect(
      sharedItemEntryRules("host").itemOwnerFieldsBlockedReason(false),
    ).toBeNull();
    // 入口を閉じた端末と、役割が分からない端末では、持っていても開かない。
    expect(
      sharedItemEntryRules("member").itemContentBlockedReason(false, true),
    ).toBe(MEMBER_CONTENT_REASON);
    expect(
      sharedItemEntryRules(null).itemContentBlockedReason(false, true),
    ).toBe(UNKNOWN_ROLE_REASON);
    expect(sharedItemEntryRules(null).itemOwnerFieldsBlockedReason(false)).toBe(
      UNKNOWN_ROLE_REASON,
    );
    expect(HOLDER_OWNER_FIELDS_REASON).toBe(
      "受託中・引継済のアイテムの参加日と保護設定は、変更できません。",
    );
    expect(HOLDER_OWNER_FIELDS_NOTE).toBe(
      "受託中・引継済のアイテムです。参加日と保護設定のほかは、変更できます。",
    );
  });

  // SHR-DEC-098：共有の画面の文は、「アイテム」と書く。
  it("says アイテム, not 品目, in every reason a change is refused for", () => {
    const reasons = [
      MEMBER_ADD_REASON,
      MEMBER_DELETE_REASON,
      MEMBER_CONTENT_REASON,
      HOLDER_OWNER_FIELDS_REASON,
      HOLDER_OWNER_FIELDS_NOTE,
      MEMBER_SHEET_UPDATE_REASON,
      MEMBER_NEW_DAY_REASON,
      UNKNOWN_ROLE_REASON,
      MEMBER_BULK_ADD_REASON,
      MEMBER_ADD_OWN_LIMIT_REASON,
      MEMBER_ADD_ROOM_LIMIT_REASON,
      MEMBER_ADD_UNREADY_REASON,
      MEMBER_MAP_LAYOUT_REASON,
      SHARED_PRICE_LIMIT_REASON,
      SHARED_QUANTITY_LIMIT_REASON,
    ];
    for (const reason of reasons) {
      expect(reason).not.toContain("品目");
    }
    expect(MEMBER_BULK_ADD_REASON).toContain(
      "アイテムは、1件ずつ追加できます。",
    );
  });

  it.each([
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

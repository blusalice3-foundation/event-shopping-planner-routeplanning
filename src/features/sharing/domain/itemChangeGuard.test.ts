import { describe, expect, it } from "vitest";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  HOLDER_OWNER_FIELDS_REASON,
  MEMBER_ADD_OWN_LIMIT_REASON,
  MEMBER_ADD_ROOM_LIMIT_REASON,
  MEMBER_ADD_UNREADY_REASON,
  MEMBER_BULK_ADD_REASON,
  MEMBER_CONTENT_REASON,
  MEMBER_DELETE_REASON,
  UNKNOWN_ROLE_REASON,
  memberAddBlockedReason,
  sharedItemAdditionsBlockedReason,
  sharedItemChangeBlockedReason,
} from "./itemChangeGuard";

const item = shoppingItem("a", { quantity: 3 });

describe("sharedItemChangeBlockedReason", () => {
  // SHR-DATA-008：member が、ほかの人のitemの内容を変えること、削除することを、入口で止める。
  it("stops a member's change of the content and removal of another's item", () => {
    expect(
      sharedItemChangeBlockedReason("member", item, { ...item, title: "改題" }),
    ).toBe(MEMBER_CONTENT_REASON);
    expect(
      sharedItemChangeBlockedReason("member", item, {
        ...item,
        priorityLevel: "highest",
      }),
    ).toBe(MEMBER_CONTENT_REASON);
    expect(sharedItemChangeBlockedReason("member", item, null)).toBe(
      MEMBER_DELETE_REASON,
    );
    // 明示して「自分のitemではない」と渡しても、同じ。
    expect(sharedItemChangeBlockedReason("member", item, null, false)).toBe(
      MEMBER_DELETE_REASON,
    );
  });

  // SHR-ADD-001、SHR-ADD-002：member は、アプリで追加したitemを追加できる。表やfileからのitemは、host だけ。
  it("lets a member add an item of the app, and no item of another source", () => {
    const added = { ...item, source: "app" as const };
    expect(sharedItemChangeBlockedReason("member", null, added)).toBeNull();
    expect(
      sharedItemChangeBlockedReason("member", null, {
        ...added,
        purchaseStatus: "Purchased",
      }),
    ).toBeNull();
    for (const other of [
      item,
      { ...item, source: "spreadsheet" as const },
      {
        ...item,
        source: "spreadsheet" as const,
        sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef",
      },
    ])
      expect(sharedItemChangeBlockedReason("member", null, other)).toBe(
        MEMBER_BULK_ADD_REASON,
      );
    // 上限を超える値は、追加でも止める。
    expect(
      sharedItemChangeBlockedReason("member", null, {
        ...added,
        quantity: 1000,
      }),
    ).toContain("数量が共有できる範囲");
  });

  // SHR-ADD-004：自分が追加したitemは、内容の変更と削除ができる（URLと保護設定も）。
  it("lets a member change and remove an item its account added", () => {
    const own = { ...item, source: "app" as const };
    for (const next of [
      { ...own, title: "改題" },
      { ...own, quantity: 5, priorityLevel: "highest" as const },
      { ...own, url: "https://example.invalid/a" },
      { ...own, protectionLevel: "deletable" as const },
      { ...own, title: "改題", purchaseStatus: "Purchased" as const },
    ])
      expect(
        sharedItemChangeBlockedReason("member", own, next, true),
      ).toBeNull();
    expect(sharedItemChangeBlockedReason("member", own, null, true)).toBeNull();
    // 上限は、自分のitemにも掛かる。
    expect(
      sharedItemChangeBlockedReason(
        "member",
        own,
        { ...own, title: "あ".repeat(401) },
        true,
      ),
    ).toContain("タイトル");
  });

  // SHR-DEC-057：自分のitemでも、取り込み元（source、表との照合の値）は変えられない。
  it("stops a member's change of where its own item came from", () => {
    const own = { ...item, source: "app" as const };
    expect(
      sharedItemChangeBlockedReason(
        "member",
        own,
        { ...own, source: "spreadsheet" },
        true,
      ),
    ).toBe(MEMBER_CONTENT_REASON);
    const fromSheet = {
      ...item,
      source: "spreadsheet" as const,
      sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef",
    };
    expect(
      sharedItemChangeBlockedReason(
        "member",
        fromSheet,
        {
          ...fromSheet,
          sheetIdentityFingerprint: "sheet-v1:2:0123456789abcdef",
        },
        true,
      ),
    ).toBe(MEMBER_CONTENT_REASON);
  });

  // SHR-DEC-262、264：受け取って持っているitem（受託中・引継済）は、誰が登録したitemでも、
  // 内容を変えられる。削除はできない。
  it("lets a member change the content of an item it holds, and not remove it", () => {
    const fromSheet = {
      ...item,
      source: "spreadsheet" as const,
      sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef",
    };
    for (const held of [item, fromSheet])
      for (const next of [
        { ...held, title: "改題" },
        { ...held, circle: "別のサークル", block: "B", number: "21a" },
        { ...held, quantity: 5, priorityLevel: "highest" as const },
        { ...held, url: "https://example.invalid/a" },
        { ...held, title: "改題", purchaseStatus: "Purchased" as const },
      ])
        expect(
          sharedItemChangeBlockedReason("member", held, next, false, true),
        ).toBeNull();
    expect(
      sharedItemChangeBlockedReason("member", item, null, false, true),
    ).toBe(MEMBER_DELETE_REASON);
    // 上限は、持っているitemにも掛かる。
    expect(
      sharedItemChangeBlockedReason(
        "member",
        item,
        { ...item, title: "あ".repeat(401) },
        false,
        true,
      ),
    ).toContain("タイトル");
  });

  // SHR-DEC-265、266：持っている人は、参加日と保護設定を変えられない。取り込み元も変えられない。
  it("stops the holder's change of the day, the protection level and where the item came from", () => {
    for (const next of [
      { ...item, eventDate: "2日目" },
      { ...item, protectionLevel: "full" as const },
      { ...item, title: "改題", eventDate: "2日目" },
      // 購入の記録と一緒でも、自動の引き上げ（none→deletable）以外の保護設定は、止める。
      {
        ...item,
        purchaseStatus: "Purchased" as const,
        protectionLevel: "full" as const,
      },
    ])
      expect(
        sharedItemChangeBlockedReason("member", item, next, false, true),
      ).toBe(HOLDER_OWNER_FIELDS_REASON);
    expect(
      sharedItemChangeBlockedReason(
        "member",
        item,
        { ...item, source: "spreadsheet" },
        false,
        true,
      ),
    ).toBe(MEMBER_CONTENT_REASON);
    // 購入の記録に伴う、保護設定の自動の引き上げは、内容の変更と一緒でも通る。
    const unprotected = { ...item, protectionLevel: "none" as const };
    expect(
      sharedItemChangeBlockedReason(
        "member",
        unprotected,
        {
          ...unprotected,
          title: "改題",
          purchaseStatus: "Purchased",
          protectionLevel: "deletable",
        },
        false,
        true,
      ),
    ).toBeNull();
    // 自分が追加したitemを持っている（受け取り直した）ときは、追加した人として全部変えられる。
    expect(
      sharedItemChangeBlockedReason(
        "member",
        item,
        { ...item, eventDate: "2日目" },
        true,
        true,
      ),
    ).toBeNull();
  });

  // 監査 4番（2026-12-26）：実行・集中モードで予定数量を変えると、アプリが保護設定を
  // 「保護なし」から「削除のみ許可」へ上げる。受託の品目でも、この引き上げと一緒の
  // 数量の変更は通す。そのほかの保護設定の変更は、今までどおり止める。
  it("lets a holder change the quantity with the raise the app makes for it, and no other change of the level", () => {
    for (const before of [
      item,
      { ...item, protectionLevel: "none" as const },
      { ...item, source: "spreadsheet" as const },
    ])
      for (const next of [
        { ...before, quantity: 5, protectionLevel: "deletable" as const },
        {
          ...before,
          quantity: 5,
          title: "改題",
          protectionLevel: "deletable" as const,
        },
      ])
        expect(
          sharedItemChangeBlockedReason("member", before, next, false, true),
        ).toBeNull();
    for (const [before, next] of [
      // The level alone, or with a field that makes the app raise nothing.
      [item, { ...item, protectionLevel: "deletable" as const }],
      [item, { ...item, title: "改題", protectionLevel: "deletable" as const }],
      // Another level, a level that was set already, and the day.
      [item, { ...item, quantity: 5, protectionLevel: "full" as const }],
      [
        { ...item, protectionLevel: "full" as const },
        { ...item, quantity: 5, protectionLevel: "deletable" as const },
      ],
      [
        item,
        {
          ...item,
          quantity: 5,
          eventDate: "2日目",
          protectionLevel: "deletable" as const,
        },
      ],
    ] as const)
      expect(
        sharedItemChangeBlockedReason("member", before, next, false, true),
      ).toBe(HOLDER_OWNER_FIELDS_REASON);
    // Whoever does not hold the item changes nothing of its content.
    expect(
      sharedItemChangeBlockedReason("member", item, {
        ...item,
        quantity: 5,
        protectionLevel: "deletable",
      }),
    ).toBe(MEMBER_CONTENT_REASON);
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
    // 役割が分からない端末は、アプリで追加したitemも、自分のitemとされたものも、通さない。
    const added = { ...item, source: "app" as const };
    expect(sharedItemChangeBlockedReason(null, null, added)).toBe(
      UNKNOWN_ROLE_REASON,
    );
    expect(sharedItemChangeBlockedReason(null, added, null, true)).toBe(
      UNKNOWN_ROLE_REASON,
    );
    expect(
      sharedItemChangeBlockedReason(
        null,
        added,
        { ...added, title: "改題" },
        true,
      ),
    ).toBe(UNKNOWN_ROLE_REASON);
  });

  // host は、自分のitemかどうかに関わらず、今までどおり。
  it("does not ask the host whose item it is", () => {
    for (const own of [false, true]) {
      expect(
        sharedItemChangeBlockedReason(
          "host",
          item,
          { ...item, title: "改題", source: "spreadsheet" },
          own,
        ),
      ).toBeNull();
      expect(sharedItemChangeBlockedReason("host", item, null, own)).toBeNull();
    }
  });
});

describe("sharedItemAdditionsBlockedReason", () => {
  // SHR-ADD-001、SHR-ADD-002：member の追加は、1回の保存で1件まで。
  it("lets a member add one item per save", () => {
    expect(sharedItemAdditionsBlockedReason("member", 1, "open")).toBeNull();
    for (const count of [2, 3, 300])
      expect(sharedItemAdditionsBlockedReason("member", count, "open")).toBe(
        MEMBER_BULK_ADD_REASON,
      );
    expect(sharedItemAdditionsBlockedReason("member", 0, "unready")).toBeNull();
  });

  // SHR-ADD-005：1人50件、roomの600件。roomの状態が分からない間は、追加を始めない。
  it("stops a member's add the room cannot take, with the reason", () => {
    expect(sharedItemAdditionsBlockedReason("member", 1, "own-limit")).toBe(
      MEMBER_ADD_OWN_LIMIT_REASON,
    );
    expect(MEMBER_ADD_OWN_LIMIT_REASON).toContain("50件");
    expect(sharedItemAdditionsBlockedReason("member", 1, "room-limit")).toBe(
      MEMBER_ADD_ROOM_LIMIT_REASON,
    );
    expect(MEMBER_ADD_ROOM_LIMIT_REASON).toContain("600件");
    for (const state of ["unready", undefined] as const)
      expect(sharedItemAdditionsBlockedReason("member", 1, state)).toBe(
        MEMBER_ADD_UNREADY_REASON,
      );
    // 件数の理由より、まとめての追加の理由が先。
    expect(sharedItemAdditionsBlockedReason("member", 2, "own-limit")).toBe(
      MEMBER_BULK_ADD_REASON,
    );
  });

  it("does not limit the host, and leaves an unknown role to the single check", () => {
    for (const state of ["open", "own-limit", "unready", undefined] as const) {
      expect(sharedItemAdditionsBlockedReason("host", 300, state)).toBeNull();
      expect(sharedItemAdditionsBlockedReason(null, 2, state)).toBeNull();
    }
  });

  it("gives one reason for each state of the room", () => {
    expect(memberAddBlockedReason("open")).toBeNull();
    const reasons = (["own-limit", "room-limit", "unready"] as const).map(
      memberAddBlockedReason,
    );
    expect(new Set(reasons).size).toBe(3);
    expect(reasons).not.toContain(null);
  });
});

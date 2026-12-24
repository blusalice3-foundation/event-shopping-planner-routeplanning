import { describe, expect, it } from "vitest";
import type { SharedItemFields } from "./sharedItem";
import {
  applyItemChange,
  changesRestoredFieldsOnly,
  chunkOperations,
  contentFieldsOf,
  decideItemOperation,
  diffItemChanges,
  HOLDER_KEPT_RESTORED_FIELD_NAMES,
  isProtectionRaise,
  purchaseFieldsOf,
  RESTORED_FIELD_NAMES,
  touchedItemChanges,
  withoutRaise,
  withPurchaseOf,
  type ItemOperation,
  type ServerItemState,
} from "./syncOperations";

const fields = (patch: Partial<SharedItemFields> = {}): SharedItemFields => ({
  circle: "サークル",
  eventDate: "1日目",
  block: "あ",
  number: "01a",
  title: "新刊",
  quantity: 3,
  priorityLevel: "none",
  purchaseStatus: "None",
  limitedPurchasedQuantity: null,
  price: 500,
  remarks: "",
  url: "",
  protectionLevel: null,
  source: null,
  sheetIdentityFingerprint: null,
  ...patch,
});
const server = (patch: Partial<ServerItemState> = {}): ServerItemState => ({
  rowVersion: 4,
  deleted: false,
  fields: fields(),
  lastOperationId: "earlier",
  ...patch,
});
const purchase = (
  patch: Partial<SharedItemFields>,
  expectedVersion = 4,
): ItemOperation => ({
  operationId: "op",
  itemId: "a",
  expectedVersion,
  kind: "purchase",
  fields: purchaseFieldsOf(fields(patch)),
});
/** A purchase that also raises the protection (SHR-DEV-003). */
const raising = (
  patch: Partial<SharedItemFields>,
  expectedVersion = 4,
): ItemOperation => ({
  operationId: "op",
  itemId: "a",
  expectedVersion,
  kind: "purchase",
  raise: true,
  fields: purchaseFieldsOf(fields(patch)),
});
const content = (
  patch: Partial<SharedItemFields>,
  expectedVersion = 4,
): ItemOperation => ({
  operationId: "op",
  itemId: "a",
  expectedVersion,
  kind: "content",
  fields: contentFieldsOf(fields(patch)),
});

describe("decideItemOperation", () => {
  it("writes a change made on the version the server holds", () => {
    expect(
      decideItemOperation(server(), purchase({ purchaseStatus: "Purchased" })),
    ).toEqual({
      outcome: "write",
      fields: fields({ purchaseStatus: "Purchased" }),
      rowVersion: 5,
      deleted: false,
    });
  });

  it("refuses a change made on an older version", () => {
    expect(
      decideItemOperation(
        server(),
        purchase({ purchaseStatus: "Purchased" }, 3),
      ),
    ).toEqual({ outcome: "conflict" });
  });

  it("counts a change to the state the server already holds as a success", () => {
    expect(
      decideItemOperation(
        server({ fields: fields({ purchaseStatus: "Purchased" }) }),
        purchase({ purchaseStatus: "Purchased" }, 3),
      ),
    ).toEqual({ outcome: "same-state" });
    expect(
      decideItemOperation(
        server({ fields: fields({ title: "改題" }) }),
        content({ title: "改題" }, 2),
      ),
    ).toEqual({ outcome: "same-state" });
  });

  it("recognises its own operation after the answer was lost", () => {
    expect(
      decideItemOperation(
        server({ rowVersion: 5, lastOperationId: "op" }),
        purchase({ purchaseStatus: "Purchased" }),
      ),
    ).toEqual({ outcome: "confirmed" });
  });

  it("keeps the other half of the item when one half is written", () => {
    const current = server({
      fields: fields({ purchaseStatus: "Purchased", remarks: "完売間近" }),
    });
    expect(decideItemOperation(current, content({ title: "改題" }))).toEqual({
      outcome: "write",
      fields: fields({
        title: "改題",
        purchaseStatus: "Purchased",
        remarks: "完売間近",
      }),
      rowVersion: 5,
      deleted: false,
    });
  });

  it("refuses a result that breaks the limited-purchase invariant", () => {
    expect(
      decideItemOperation(
        server(),
        purchase({
          purchaseStatus: "LimitedPurchase",
          limitedPurchasedQuantity: 3,
        }),
      ),
    ).toEqual({ outcome: "invalid" });
    const limited = server({
      fields: fields({
        purchaseStatus: "LimitedPurchase",
        limitedPurchasedQuantity: 2,
      }),
    });
    expect(decideItemOperation(limited, content({ quantity: 2 }))).toEqual({
      outcome: "invalid",
    });
  });

  it("refuses every change of a deleted item except its deletion", () => {
    const deleted = server({ deleted: true });
    expect(
      decideItemOperation(deleted, purchase({ purchaseStatus: "Purchased" })),
    ).toEqual({ outcome: "conflict" });
    expect(
      decideItemOperation(deleted, {
        operationId: "op",
        itemId: "a",
        expectedVersion: 4,
        kind: "delete",
      }),
    ).toEqual({ outcome: "same-state" });
  });

  it("marks an item deleted and keeps its last values", () => {
    expect(
      decideItemOperation(server(), {
        operationId: "op",
        itemId: "a",
        expectedVersion: 4,
        kind: "delete",
      }),
    ).toEqual({
      outcome: "write",
      fields: fields(),
      rowVersion: 5,
      deleted: true,
    });
  });

  it("creates an item that the room does not hold", () => {
    const create: ItemOperation = {
      operationId: "op",
      itemId: "a",
      expectedVersion: 0,
      kind: "create",
      fields: fields(),
    };
    expect(decideItemOperation(null, create)).toEqual({
      outcome: "write",
      fields: fields(),
      rowVersion: 1,
      deleted: false,
    });
    expect(decideItemOperation(server(), create)).toEqual({
      outcome: "same-state",
    });
    expect(
      decideItemOperation(
        server({ fields: fields({ title: "別物" }) }),
        create,
      ),
    ).toEqual({ outcome: "conflict" });
    expect(
      decideItemOperation(null, { ...create, fields: fields({ quantity: 0 }) }),
    ).toEqual({ outcome: "invalid" });
  });

  it("refuses a change of an item the room does not hold", () => {
    expect(
      decideItemOperation(null, purchase({ purchaseStatus: "Purchased" })),
    ).toEqual({ outcome: "conflict" });
  });
});

describe("diffItemChanges", () => {
  it("finds nothing between equal states", () => {
    expect(diffItemChanges(fields(), fields())).toEqual([]);
    expect(diffItemChanges(null, null)).toEqual([]);
  });

  it("separates the purchase record from the content", () => {
    expect(
      diffItemChanges(fields(), fields({ purchaseStatus: "Purchased" })),
    ).toEqual([
      {
        kind: "purchase",
        fields: purchaseFieldsOf(fields({ purchaseStatus: "Purchased" })),
      },
    ]);
    expect(diffItemChanges(fields(), fields({ title: "改題" }))).toEqual([
      { kind: "content", fields: contentFieldsOf(fields({ title: "改題" })) },
    ]);
  });

  it("creates and deletes", () => {
    expect(diffItemChanges(null, fields())).toEqual([
      { kind: "create", fields: fields() },
    ]);
    expect(diffItemChanges(fields(), null)).toEqual([{ kind: "delete" }]);
  });

  it("orders two changes so that the item is valid after each", () => {
    const limited = fields({
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 2,
    });
    // Fewer planned: the count has to drop first.
    expect(
      diffItemChanges(limited, {
        ...limited,
        quantity: 2,
        limitedPurchasedQuantity: 1,
      }).map((change) => change.kind),
    ).toEqual(["purchase", "content"]);
    // More planned: the quantity has to rise first.
    expect(
      diffItemChanges(limited, {
        ...limited,
        quantity: 9,
        limitedPurchasedQuantity: 5,
      }).map((change) => change.kind),
    ).toEqual(["content", "purchase"]);
  });

  it("leads from one state to the other when applied in order", () => {
    const from = fields({
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 2,
    });
    const to = fields({
      quantity: 1,
      title: "改題",
      purchaseStatus: "SoldOut",
    });
    const result = diffItemChanges(from, to).reduce<SharedItemFields | null>(
      (state, change) => applyItemChange(state, change),
      from,
    );
    expect(result).toEqual(to);
  });
});

describe("touchedItemChanges", () => {
  it("names only the fields the device changed", () => {
    const base = fields();
    const wanted = fields({ remarks: "列長い" });
    const now = fields({ purchaseStatus: "Purchased", price: 700 });
    const changes = touchedItemChanges(base, wanted, now);
    expect(changes).toEqual([
      { kind: "purchase", fields: { remarks: "列長い" } },
    ]);
    // On top of the server, the other member's status and price stay.
    expect(
      changes?.reduce<SharedItemFields | null>(
        (state, change) => applyItemChange(state, change),
        now,
      ),
    ).toEqual(
      fields({ purchaseStatus: "Purchased", price: 700, remarks: "列長い" }),
    );
  });

  it("keeps the content and the purchase record apart", () => {
    expect(
      touchedItemChanges(
        fields(),
        fields({ title: "改題", price: null }),
        fields({ remarks: "メモ" }),
      ),
    ).toEqual([
      { kind: "content", fields: { title: "改題" } },
      { kind: "purchase", fields: { price: null } },
    ]);
  });

  it("is empty when the device changed nothing", () => {
    expect(
      touchedItemChanges(fields(), fields(), fields({ remarks: "メモ" })),
    ).toEqual([]);
  });

  it("gives no answer when the touched fields do not fit what the server holds", () => {
    // The device raised the count of a limited purchase; meanwhile the item
    // became a plain purchase, which holds no such count.
    const base = fields({
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 1,
    });
    const wanted = fields({
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 2,
    });
    expect(
      touchedItemChanges(base, wanted, fields({ purchaseStatus: "Purchased" })),
    ).toBeNull();
  });

  it("gives no answer when an item is missing on one side", () => {
    expect(touchedItemChanges(null, fields(), fields())).toBeNull();
    expect(touchedItemChanges(fields(), null, fields())).toBeNull();
    expect(touchedItemChanges(fields(), fields(), null)).toBeNull();
  });
});

// SHR-DEV-003：購入の記録に伴う、保護の引き上げ（保護なし→削除のみ許可）。
describe("the raise of the protection that goes with a purchase", () => {
  const bought = { purchaseStatus: "Purchased" } as const;
  const raised = { ...bought, protectionLevel: "deletable" } as const;

  it("is told from the level before and a change of the purchase record", () => {
    expect(isProtectionRaise(fields(), fields(raised))).toBe(true);
    expect(
      isProtectionRaise(
        fields({ protectionLevel: "none", source: "app" }),
        fields({ ...raised, source: "app" }),
      ),
    ).toBe(true);
    expect(
      isProtectionRaise(
        fields({ source: "spreadsheet" }),
        fields({ ...raised, source: "spreadsheet" }),
      ),
    ).toBe(true);
    // No purchase was recorded: the step is a change of the content.
    expect(
      isProtectionRaise(fields(), fields({ protectionLevel: "deletable" })),
    ).toBe(false);
    // An item added in the app is fully protected unless a level is set.
    expect(
      isProtectionRaise(
        fields({ source: "app" }),
        fields({ ...raised, source: "app" }),
      ),
    ).toBe(false);
    expect(
      isProtectionRaise(fields({ protectionLevel: "full" }), fields(raised)),
    ).toBe(false);
    expect(
      isProtectionRaise(
        fields(),
        fields({ ...bought, protectionLevel: "full" }),
      ),
    ).toBe(false);
  });

  it("travels on the purchase update, as one operation", () => {
    expect(diffItemChanges(fields(), fields(raised))).toEqual([
      {
        kind: "purchase",
        fields: purchaseFieldsOf(fields(bought)),
        raise: true,
      },
    ]);
  });

  it("is a change of the content when the purchase record stays", () => {
    expect(
      diffItemChanges(fields(), fields({ protectionLevel: "deletable" })),
    ).toEqual([
      {
        kind: "content",
        fields: contentFieldsOf(fields({ protectionLevel: "deletable" })),
      },
    ]);
  });

  it("leaves the level to the purchase update when the content changes too", () => {
    const changes = diffItemChanges(
      fields(),
      fields({ ...raised, title: "改題" }),
    );
    expect(changes).toEqual([
      { kind: "content", fields: contentFieldsOf(fields({ title: "改題" })) },
      {
        kind: "purchase",
        fields: purchaseFieldsOf(fields(bought)),
        raise: true,
      },
    ]);
    expect(
      changes.reduce<SharedItemFields | null>(
        (state, change) => applyItemChange(state, change),
        fields(),
      ),
    ).toEqual(fields({ ...raised, title: "改題" }));
  });

  it("raises only an item whose level is none when it is applied", () => {
    const change = raising(bought);
    expect(decideItemOperation(server(), change)).toMatchObject({
      outcome: "write",
      fields: fields(raised),
    });
    for (const held of [
      { protectionLevel: "full" },
      { protectionLevel: "deletable" },
      { source: "app" },
    ] as const)
      expect(
        decideItemOperation(server({ fields: fields(held) }), change),
      ).toMatchObject({
        outcome: "write",
        fields: fields({ ...held, ...bought }),
      });
  });

  // 同じ購入の記録が既にあれば、保護を上げ直さない。サーバーの値に従う。
  it("counts as the same state when the room holds the purchase, whatever its level", () => {
    expect(
      decideItemOperation(
        server({ fields: fields(bought) }),
        raising(bought, 3),
      ),
    ).toEqual({ outcome: "same-state" });
  });

  it("stays with the purchase when a lost change is told field by field", () => {
    const now = fields({ remarks: "ほかの人のメモ" });
    const touched = touchedItemChanges(fields(), fields(raised), now);
    expect(touched).toEqual([
      {
        kind: "purchase",
        fields: { purchaseStatus: "Purchased" },
        raise: true,
      },
    ]);
    expect(touched?.map(withoutRaise)).toEqual([
      { kind: "purchase", fields: { purchaseStatus: "Purchased" } },
    ]);
    // The host set a level meanwhile: sent again, the change leaves it.
    expect(
      applyItemChange(fields({ protectionLevel: "full" }), touched![0]),
    ).toEqual(fields({ ...bought, protectionLevel: "full" }));
  });

  it("is what a device that is not the host's may keep of its change", () => {
    expect(withPurchaseOf(fields(), fields(raised))).toEqual(fields(raised));
    expect(
      withPurchaseOf(
        fields(),
        fields({ ...raised, title: "改題", url: "https://example.invalid/" }),
      ),
    ).toEqual(fields(raised));
    expect(
      withPurchaseOf(fields(), fields({ protectionLevel: "deletable" })),
    ).toEqual(fields());
    expect(
      withPurchaseOf(
        fields({ protectionLevel: "full" }),
        fields({ ...bought, protectionLevel: "none" }),
      ),
    ).toEqual(fields({ ...bought, protectionLevel: "full" }));
  });
});

// SHR-DEV-001：端末の復旧に使う4項目は、品目の内容として host だけが変える。
describe("the fields a device is restored from", () => {
  const restored = {
    url: "https://example.invalid/page",
    protectionLevel: "full",
    source: "spreadsheet",
    sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
  } as const;

  it("are content", () => {
    expect(diffItemChanges(fields(), fields(restored))).toEqual([
      { kind: "content", fields: contentFieldsOf(fields(restored)) },
    ]);
    expect(contentFieldsOf(fields(restored))).toMatchObject(restored);
    expect(purchaseFieldsOf(fields(restored))).not.toHaveProperty("url");
  });

  it("are told apart from the rest of the content", () => {
    const [change] = diffItemChanges(fields(), fields(restored));
    expect(changesRestoredFieldsOnly(change, fields())).toBe(true);
    const [wider] = diffItemChanges(
      fields(),
      fields({ ...restored, title: "改題" }),
    );
    expect(changesRestoredFieldsOnly(wider, fields())).toBe(false);
    expect(
      changesRestoredFieldsOnly(
        { kind: "content", fields: { url: "x", title: "新刊" } },
        fields(),
      ),
    ).toBe(true);
    expect(
      changesRestoredFieldsOnly(
        purchase({ purchaseStatus: "Purchased" }),
        fields(),
      ),
    ).toBe(false);
    expect(changesRestoredFieldsOnly(change, null)).toBe(false);
  });

  // SHR-DEC-266：受け取って持っているitemでは、URLは、その端末が変える内容になる。
  // 保護設定と取り込み元は、roomの値のまま。
  it("leave the URL out for an item the device holds for another member", () => {
    const on = fields();
    const [urlOnly] = diffItemChanges(on, fields({ url: "x" }));
    expect(changesRestoredFieldsOnly(urlOnly, on)).toBe(true);
    expect(
      changesRestoredFieldsOnly(urlOnly, on, HOLDER_KEPT_RESTORED_FIELD_NAMES),
    ).toBe(false);
    const [rest] = diffItemChanges(on, fields({ ...restored, url: on.url }));
    expect(
      changesRestoredFieldsOnly(rest, on, HOLDER_KEPT_RESTORED_FIELD_NAMES),
    ).toBe(true);
    expect(HOLDER_KEPT_RESTORED_FIELD_NAMES).toEqual(
      RESTORED_FIELD_NAMES.filter((name) => name !== "url"),
    );
  });
});

describe("chunkOperations", () => {
  it("cuts at the batch size", () => {
    const entries = Array.from({ length: 250 }, (_, index) => index);
    expect(chunkOperations(entries, 100).map((chunk) => chunk.length)).toEqual([
      100, 100, 50,
    ]);
    expect(chunkOperations([], 100)).toEqual([]);
  });
});

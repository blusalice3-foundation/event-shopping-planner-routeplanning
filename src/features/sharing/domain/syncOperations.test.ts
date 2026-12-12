import { describe, expect, it } from "vitest";
import type { SharedItemFields } from "./sharedItem";
import {
  applyItemChange,
  chunkOperations,
  contentFieldsOf,
  decideItemOperation,
  diffItemChanges,
  purchaseFieldsOf,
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

describe("chunkOperations", () => {
  it("cuts at the batch size", () => {
    const entries = Array.from({ length: 250 }, (_, index) => index);
    expect(chunkOperations(entries, 100).map((chunk) => chunk.length)).toEqual([
      100, 100, 50,
    ]);
    expect(chunkOperations([], 100)).toEqual([]);
  });
});

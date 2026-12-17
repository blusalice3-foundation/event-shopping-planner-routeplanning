import { describe, expect, it } from "vitest";
import type { ExternalItemFields } from "../../../app/ports/ExternalItemChangePort";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import {
  createDayConsistency,
  createEventConsistency,
  createVisitContext,
} from "../../../types/consistency";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData } from "../../../types/map";
import {
  validateSnapshotReferences,
  validateSnapshotStructure,
} from "../../../utils/appBackup";
import { planExternalItemChanges } from "./externalItemChanges";

const item = (id: string, patch: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  circle: id,
  title: "ユーザー登録",
  eventDate: "1日目",
  block: "A",
  number: id,
  price: 100,
  quantity: 3,
  purchaseStatus: "None",
  remarks: "",
  ...patch,
});
const fieldsOf = (
  source: ShoppingItem,
  patch: Partial<ExternalItemFields> = {},
): ExternalItemFields => ({
  circle: source.circle,
  eventDate: source.eventDate,
  block: source.block,
  number: source.number,
  title: source.title,
  quantity: source.quantity,
  priorityLevel: source.priorityLevel ?? "none",
  purchaseStatus: source.purchaseStatus,
  limitedPurchasedQuantity: source.limitedPurchasedQuantity ?? null,
  price: source.price,
  remarks: source.remarks,
  ...patch,
});
const dayMap = (value: string): DayMapData => ({
  maxRow: 1,
  maxCol: 2,
  blocks: [],
  mergedCells: [],
  cells: [1, 2].map((col) => ({
    row: 1,
    col,
    value: `${value}${col}`,
    backgroundColor: null,
    borders: { top: null, right: null, bottom: null, left: null },
  })),
});
const snapshot = (): PersistenceSnapshot => ({
  eventLists: {
    event: [
      item("1", { protectionLevel: "full" }),
      item("2"),
      item("3", { eventDate: "2日目" }),
    ],
    other: [item("9")],
  },
  eventMetadata: {},
  executeModeItems: { event: { "1日目": ["2", "1"] } },
  dayModes: { event: { "1日目": "execute", "2日目": "edit" } },
  mapData: {
    event: { "1日目マップ": dayMap("A"), "2日目マップ": dayMap("B") },
    other: { "1日目マップ": dayMap("C") },
  },
  mapRotationSettings: {},
  mapViewportSettings: {},
  routeSettings: {},
  hallRouteSettings: {},
  hallDefinitions: {},
  eventConsistency: {
    event: {
      ...createEventConsistency(),
      days: {
        "1日目": {
          ...createDayConsistency(),
          selectedMapKey: "1日目マップ",
          maps: { "1日目マップ": createVisitContext() },
        },
        "2日目": {
          ...createDayConsistency(),
          selectedMapKey: "2日目マップ",
          maps: { "2日目マップ": createVisitContext() },
        },
      },
    },
    other: createEventConsistency(),
  },
});
const itemsOf = (source: PersistenceSnapshot): ShoppingItem[] =>
  source.eventLists.event as ShoppingItem[];
const none = { updates: [], additions: [], removals: [] };

describe("planExternalItemChanges", () => {
  // 完了条件：受信した変更で、protectionLevel の自動変更や確認が起きない。
  it("writes a received purchase record and touches nothing else", () => {
    const source = snapshot();
    const before = structuredClone(source);
    const plan = planExternalItemChanges(source, "event", {
      ...none,
      updates: [
        {
          itemId: "1",
          fields: fieldsOf(item("1"), {
            purchaseStatus: "LimitedPurchase",
            limitedPurchasedQuantity: 2,
            price: 800,
            remarks: "2限",
          }),
        },
      ],
    });

    expect(plan.confirmation).toBeUndefined();
    expect(plan.skipCommit).toBeUndefined();
    expect(itemsOf(plan.snapshot)[0]).toEqual({
      ...item("1", { protectionLevel: "full" }),
      priorityLevel: "none",
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 2,
      price: 800,
      remarks: "2限",
    });
    // In execute mode a user's change would unlock the item; this does not.
    expect(itemsOf(plan.snapshot)[0].protectionLevel).toBe("full");
    expect({
      ...plan.snapshot,
      eventLists: {
        ...plan.snapshot.eventLists,
        event: before.eventLists.event,
      },
    }).toEqual(before);
  });

  // 共有：URL、保護設定、追加した方法、表との照合用の値を受け取る。"" と null は、項目を消す。
  it("sets and removes the four fields a device is restored from", () => {
    const source = snapshot();
    itemsOf(source)[1] = item("2", {
      url: "https://example.invalid/old",
      source: "spreadsheet",
      sheetIdentityFingerprint: "sheet-v1:1:0000000000000000",
    });
    const plan = planExternalItemChanges(source, "event", {
      ...none,
      updates: [
        {
          itemId: "1",
          fields: fieldsOf(item("1"), {
            url: "https://example.invalid/new",
            protectionLevel: "deletable",
            source: "spreadsheet",
            sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
          }),
        },
        {
          itemId: "2",
          fields: fieldsOf(item("2"), {
            url: "",
            protectionLevel: null,
            source: null,
            sheetIdentityFingerprint: null,
          }),
        },
      ],
    });
    expect(plan.confirmation).toBeUndefined();
    expect(itemsOf(plan.snapshot)[0]).toMatchObject({
      url: "https://example.invalid/new",
      protectionLevel: "deletable",
      source: "spreadsheet",
      sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
    });
    for (const name of [
      "url",
      "protectionLevel",
      "source",
      "sheetIdentityFingerprint",
    ])
      expect(itemsOf(plan.snapshot)[1]).not.toHaveProperty(name);
  });

  // 4項目を持たない変更（共有より前からの使い方）は、品目の値を変えない。
  it("keeps the four fields when a change does not name them", () => {
    const source = snapshot();
    itemsOf(source)[1] = item("2", {
      url: "https://example.invalid/kept",
      source: "app",
    });
    const plan = planExternalItemChanges(source, "event", {
      ...none,
      updates: [
        {
          itemId: "2",
          fields: fieldsOf(item("2"), { purchaseStatus: "Purchased" }),
        },
      ],
    });
    expect(itemsOf(plan.snapshot)[1]).toMatchObject({
      purchaseStatus: "Purchased",
      url: "https://example.invalid/kept",
      source: "app",
    });
  });

  it("removes the limited count when the received record has none", () => {
    const source = snapshot();
    itemsOf(source)[1] = item("2", {
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 2,
    });
    const plan = planExternalItemChanges(source, "event", {
      ...none,
      updates: [
        {
          itemId: "2",
          fields: fieldsOf(item("2"), { purchaseStatus: "SoldOut" }),
        },
      ],
    });
    expect(itemsOf(plan.snapshot)[1]).not.toHaveProperty(
      "limitedPurchasedQuantity",
    );
    expect(itemsOf(plan.snapshot)[1].purchaseStatus).toBe("SoldOut");
  });

  it("changes nothing when nothing applies", () => {
    const source = snapshot();
    expect(planExternalItemChanges(source, "event", none).skipCommit).toBe(
      true,
    );
    expect(
      planExternalItemChanges(source, "missing", {
        ...none,
        removals: ["1"],
      }).skipCommit,
    ).toBe(true);
    expect(
      planExternalItemChanges(source, "event", {
        ...none,
        updates: [{ itemId: "unknown", fields: fieldsOf(item("x")) }],
        removals: ["unknown"],
      }).skipCommit,
    ).toBe(true);
  });

  it("removes an item together with its place in the visit list", () => {
    const plan = planExternalItemChanges(snapshot(), "event", {
      ...none,
      removals: ["2"],
    });
    expect(plan.confirmation).toBeUndefined();
    expect(itemsOf(plan.snapshot).map((entry) => entry.id)).toEqual(["1", "3"]);
    expect(plan.snapshot.executeModeItems.event["1日目"]).toEqual(["1"]);
    expect(validateSnapshotStructure(plan.snapshot)).toEqual([]);
    expect(validateSnapshotReferences(plan.snapshot)).toEqual([]);
  });

  it("appends a new item and skips one that is already there", () => {
    const plan = planExternalItemChanges(snapshot(), "event", {
      ...none,
      additions: [item("4", { priorityLevel: "none" }), item("1")],
    });
    expect(plan.confirmation).toBeUndefined();
    expect(itemsOf(plan.snapshot).map((entry) => entry.id)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
    expect(validateSnapshotReferences(plan.snapshot)).toEqual([]);
  });

  it("moves an item to another day without asking, and keeps the references whole", () => {
    const plan = planExternalItemChanges(snapshot(), "event", {
      ...none,
      updates: [
        { itemId: "2", fields: fieldsOf(item("2"), { eventDate: "2日目" }) },
      ],
    });
    expect(plan.confirmation).toBeUndefined();
    expect(itemsOf(plan.snapshot)[1].eventDate).toBe("2日目");
    expect(plan.snapshot.executeModeItems.event["1日目"]).toEqual(["1"]);
    expect(validateSnapshotStructure(plan.snapshot)).toEqual([]);
    expect(validateSnapshotReferences(plan.snapshot)).toEqual([]);
  });

  it("leaves other events alone", () => {
    const source = snapshot();
    const plan = planExternalItemChanges(source, "event", {
      updates: [
        {
          itemId: "1",
          fields: fieldsOf(item("1"), { block: "B", number: "7" }),
        },
      ],
      additions: [item("5")],
      removals: ["3"],
    });
    expect(plan.snapshot.eventLists.other).toEqual([item("9")]);
    expect(itemsOf(plan.snapshot).map((entry) => entry.id)).toEqual([
      "1",
      "2",
      "5",
    ]);
    expect(itemsOf(plan.snapshot)[0]).toMatchObject({
      block: "B",
      number: "7",
    });
    expect(validateSnapshotReferences(plan.snapshot)).toEqual([]);
  });
});

/**
 * 編集ダイアログの保存で、新しい優先グループがホール順へ入る位置。
 * 訪問リスト・マップのポップアップ（`computeUpdateItemPriority`）と同じ規則：
 * 「優先」は同じホールの通常のグループの直前、「最優先」は同じホールの
 * 「優先」のグループがあればその直前、無ければ通常のグループの直前。
 * （監査 2026-12-27 の1番）
 */
import { describe, expect, it } from "vitest";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import type { ShoppingItem } from "../../../types/item";
import {
  createDayConsistency,
  createEventConsistency,
  createVisitContext,
} from "../../../types/consistency";
import type { DayMapData } from "../../../types/map";
import { planItemEdit } from "./itemEdit";

const DAY = "1日目";
const MAP = "1日目マップ";

const item = (
  id: string,
  block: string,
  patch: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  circle: id,
  title: "ユーザー登録",
  eventDate: DAY,
  block,
  number: id,
  price: 100,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "",
  ...patch,
});
const dayMap = (): DayMapData => ({
  maxRow: 1,
  maxCol: 2,
  blocks: [],
  mergedCells: [],
  cells: [1, 2].map((col) => ({
    row: 1,
    col,
    value: `M${col}`,
    backgroundColor: null,
    borders: { top: null, right: null, bottom: null, left: null },
  })),
});
/** 東ホールはブロック A、西ホールはブロック B。 */
const snapshot = (
  items: ShoppingItem[],
  execute: string[],
): PersistenceSnapshot => ({
  eventLists: { event: items },
  eventMetadata: {},
  executeModeItems: { event: { [DAY]: execute } },
  dayModes: { event: { [DAY]: "edit" } },
  mapData: { event: { [MAP]: dayMap() } },
  mapRotationSettings: {},
  mapViewportSettings: {},
  routeSettings: {},
  hallRouteSettings: {},
  hallDefinitions: {
    event: {
      [MAP]: [
        { id: "east", name: "東", vertices: [], blockNames: ["A"] },
        { id: "west", name: "西", vertices: [], blockNames: ["B"] },
      ],
    },
  },
  eventConsistency: {
    event: {
      ...createEventConsistency(),
      days: {
        [DAY]: {
          ...createDayConsistency(),
          selectedMapKey: MAP,
          maps: { [MAP]: createVisitContext() },
        },
      },
    },
  },
});
const orderOf = (source: PersistenceSnapshot): string[] =>
  source.eventConsistency.event.days[DAY].maps[MAP].hallOrder.map(
    (group) => `${group.hall?.hallId ?? "未割当"}:${group.priority}`,
  );
const edit = (
  source: PersistenceSnapshot,
  id: string,
  patch: Partial<ShoppingItem>,
): PersistenceSnapshot => {
  const baseline = structuredClone(
    (source.eventLists.event as ShoppingItem[]).find(
      (entry) => entry.id === id,
    )!,
  );
  return planItemEdit(
    source,
    "event",
    baseline,
    { ...baseline, ...patch },
    { kind: "unchanged" },
  ).snapshot;
};
const group = (hallId: string, priority: "none" | "priority" | "highest") => ({
  hall: { kind: "map" as const, mapKey: MAP, hallId },
  priority,
});
/** 東ホール1件・西ホール2件が実行列にあり、ホール順が「東 → 西」の状態。 */
const routed = (): PersistenceSnapshot => {
  const source = snapshot(
    [item("e1", "A"), item("w1", "B"), item("w2", "B")],
    ["e1", "w1", "w2"],
  );
  const context = source.eventConsistency.event.days[DAY].maps[MAP];
  context.hallOrder = [group("east", "none"), group("west", "none")];
  context.hallVisitLists = [
    { group: group("east", "none"), itemIds: ["e1"] },
    { group: group("west", "none"), itemIds: ["w1", "w2"] },
  ];
  return source;
};

describe("the place of a new priority group in the hall order (item edit)", () => {
  it("puts a new 優先 group right before the hall's normal group", () => {
    expect(
      orderOf(edit(routed(), "w1", { priorityLevel: "priority" })),
    ).toEqual(["east:none", "west:priority", "west:none"]);
  });

  it("puts a new 最優先 group right before the hall's normal group", () => {
    expect(orderOf(edit(routed(), "w2", { priorityLevel: "highest" }))).toEqual(
      ["east:none", "west:highest", "west:none"],
    );
  });

  it("puts a new 最優先 group right before the hall's 優先 group", () => {
    const withPriority = edit(routed(), "w1", { priorityLevel: "priority" });
    expect(
      orderOf(edit(withPriority, "w2", { priorityLevel: "highest" })),
    ).toEqual(["east:none", "west:highest", "west:priority", "west:none"]);
  });

  it("leaves a group that is in the hall order where it is", () => {
    // 今までの動作で末尾へ入った優先グループは、動かさない。
    const source = routed();
    source.eventConsistency.event.days[DAY].maps[MAP].hallOrder.push(
      group("east", "priority"),
    );
    expect(orderOf(edit(source, "e1", { priorityLevel: "priority" }))).toEqual([
      "east:none",
      "west:none",
      "east:priority",
    ]);
  });

  it("keeps the order the user chose in ホール間移動順序 for the groups that exist", () => {
    // 利用者が「西ホール優先」を、西ホールの後ろへ動かした状態。
    const source = routed();
    const context = source.eventConsistency.event.days[DAY].maps[MAP];
    context.hallOrder = [
      group("west", "none"),
      group("west", "priority"),
      group("east", "none"),
    ];
    (source.eventLists.event as ShoppingItem[])[1].priorityLevel = "priority";
    context.hallVisitLists = [
      { group: group("west", "none"), itemIds: ["w2"] },
      { group: group("west", "priority"), itemIds: ["w1"] },
      { group: group("east", "none"), itemIds: ["e1"] },
    ];
    // 既にあるグループへ品目が入るだけなら、順は変わらない。
    expect(orderOf(edit(source, "w2", { priorityLevel: "priority" }))).toEqual([
      "west:none",
      "west:priority",
      "east:none",
    ]);
    // 新しいグループだけが入り、既にあるグループどうしの順は変わらない。
    expect(orderOf(edit(source, "e1", { priorityLevel: "highest" }))).toEqual([
      "west:none",
      "west:priority",
      "east:highest",
      "east:none",
    ]);
  });

  it("does not move a priority group that was in the execute list before, when the hall order does not list it", () => {
    // 復元したデータなど：ホール順には通常のグループだけがあり、優先の品目は、
    // 前から実行列にある。画面では、この優先グループは最後に出ている。別の品目の
    // 保存で、そのグループを前へ動かさない（最後へ足す）。
    const withHeldPriority = (): PersistenceSnapshot => {
      const source = routed();
      (source.eventLists.event as ShoppingItem[]).push(
        item("e2", "A", { priorityLevel: "priority" }),
      );
      source.executeModeItems.event[DAY] = ["e2", "e1", "w1", "w2"];
      return source;
    };
    // 優先度を変えない保存（スペースの番号の変更）。
    expect(orderOf(edit(withHeldPriority(), "w2", { number: "w2x" }))).toEqual([
      "east:none",
      "west:none",
      "east:priority",
    ]);
    // 別のホールの品目に優先度を付ける保存。新しく出来たグループだけが、
    // 通常のグループの前へ入る。
    expect(
      orderOf(edit(withHeldPriority(), "w1", { priorityLevel: "priority" })),
    ).toEqual(["east:none", "west:priority", "west:none", "east:priority"]);
    // 前から実行列にある優先グループへ、品目が加わる保存。
    expect(
      orderOf(edit(withHeldPriority(), "e1", { priorityLevel: "priority" })),
    ).toEqual(["east:none", "west:none", "east:priority"]);
  });

  it("keeps the execution order when a day has no hall order yet", () => {
    // ホール順をまだ持たない日（古いデータなど）は、今までどおり、実行列の
    // 順にグループを足す。保存済みの回る順を、並べ替えない。
    const source = edit(
      snapshot(
        [
          item("e1", "A"),
          item("w1", "B"),
          item("e2", "A", { priorityLevel: "priority" }),
        ],
        ["e1", "w1", "e2"],
      ),
      "w1",
      { priorityLevel: "priority" },
    );
    expect(orderOf(source)).toEqual([
      "east:none",
      "west:priority",
      "east:priority",
    ]);
  });
});

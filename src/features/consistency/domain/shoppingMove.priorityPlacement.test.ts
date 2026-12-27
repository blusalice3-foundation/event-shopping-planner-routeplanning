/**
 * 候補列から実行列への移動で、新しい優先グループがホール順へ入る位置。
 * ボタンでの移動（落とした位置が無い）は、編集ダイアログ・訪問リストと同じ規則：
 * 「優先」は同じホールの通常のグループの直前、「最優先」は同じホールの「優先」の
 * グループがあればその直前。ドラッグでの移動は、これまでどおり、最後。
 * （監査 2026-12-27 の2回目の6番。D3：案A）
 */
import { describe, expect, it } from "vitest";
import type {
  ApplicationShoppingMove,
  PersistenceSnapshot,
} from "../../../app/ports/PersistenceCommandPort";
import {
  planShoppingMove,
  shoppingMoveVisitBaseline,
} from "../../../app/commands/shoppingMoveMutation";
import type { ShoppingItem } from "../../../types/item";
import {
  createDayConsistency,
  createEventConsistency,
  createVisitContext,
} from "../../../types/consistency";
import type { DayMapData } from "../../../types/map";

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
const group = (hallId: string, priority: "none" | "priority" | "highest") => ({
  hall: { kind: "map" as const, mapKey: MAP, hallId },
  priority,
});
const snapshot = (
  items: ShoppingItem[],
  execute: string[],
): PersistenceSnapshot => {
  const source: PersistenceSnapshot = {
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
  };
  return source;
};
const orderOf = (source: PersistenceSnapshot): string[] =>
  source.eventConsistency.event.days[DAY].maps[MAP].hallOrder.map(
    (entry) => `${entry.hall?.hallId ?? "未割当"}:${entry.priority}`,
  );
const routed = (extra: ShoppingItem[] = []): PersistenceSnapshot => {
  const source = snapshot(
    [
      item("e1", "A"),
      item("e2", "A"),
      item("e3", "A"),
      item("w1", "B"),
      ...extra,
    ],
    ["e1", "e2", "e3", "w1"],
  );
  const context = source.eventConsistency.event.days[DAY].maps[MAP];
  context.hallOrder = [group("east", "none"), group("west", "none")];
  context.hallVisitLists = [
    { group: group("east", "none"), itemIds: ["e1", "e2", "e3"] },
    { group: group("west", "none"), itemIds: ["w1"] },
  ];
  return source;
};
/** 候補列の `ids` を、実行列の最後へ入れる。`button`：ボタンでの移動。 */
const move = (
  source: PersistenceSnapshot,
  ids: string[],
  button: boolean,
): PersistenceSnapshot => {
  const all = (source.eventLists.event as ShoppingItem[]).map(
    (entry) => entry.id,
  );
  const before = source.executeModeItems.event[DAY];
  const command: ApplicationShoppingMove = {
    version: 1,
    eventName: "event",
    day: DAY,
    sourceColumn: "candidate",
    targetColumn: "execute",
    requestedIds: ids,
    effectiveIds: ids,
    hoverId: "__END_OF_LIST__",
    ...(button ? { placeNewGroupsByRule: true } : {}),
    baselineItemIds: all,
    itemIds: all,
    baselineExecuteIds: before,
    executeIds: [...before, ...ids],
    baselineVisits: shoppingMoveVisitBaseline(source, "event", DAY),
  };
  const plan = planShoppingMove(source, command);
  expect(plan.confirmation).toBeUndefined();
  expect(plan.snapshot.executeModeItems.event[DAY]).toEqual([
    ...before,
    ...ids,
  ]);
  return plan.snapshot;
};

describe("the place of a new priority group in the hall order (move to the execute column)", () => {
  it("puts a new 最優先 group right before the hall's normal group when a button moved the item", () => {
    const source = routed([item("p", "A", { priorityLevel: "highest" })]);
    expect(orderOf(move(source, ["p"], true))).toEqual([
      "east:highest",
      "east:none",
      "west:none",
    ]);
  });

  it("puts a new 優先 group right before the hall's normal group when a button moved the item", () => {
    const source = routed([item("p", "B", { priorityLevel: "priority" })]);
    expect(orderOf(move(source, ["p"], true))).toEqual([
      "east:none",
      "west:priority",
      "west:none",
    ]);
  });

  it("puts a new 最優先 group right before the hall's 優先 group", () => {
    const source = routed([
      item("p", "B", { priorityLevel: "priority" }),
      item("h", "B", { priorityLevel: "highest" }),
    ]);
    const withPriority = move(source, ["p"], true);
    expect(orderOf(move(withPriority, ["h"], true))).toEqual([
      "east:none",
      "west:highest",
      "west:priority",
      "west:none",
    ]);
  });

  it("places every group that one press of the button makes", () => {
    const source = routed([
      item("h", "A", { priorityLevel: "highest" }),
      item("p", "B", { priorityLevel: "priority" }),
      item("n", "B"),
    ]);
    expect(orderOf(move(source, ["h", "p", "n"], true))).toEqual([
      "east:highest",
      "east:none",
      "west:priority",
      "west:none",
    ]);
  });

  it("leaves the group at the end when the item was dragged in", () => {
    // ドラッグでは、新しいグループは、落とした位置（実行列の最後）に出来る。
    const source = routed([item("p", "A", { priorityLevel: "highest" })]);
    expect(orderOf(move(source, ["p"], false))).toEqual([
      "east:none",
      "west:none",
      "east:highest",
    ]);
  });

  it("leaves a group that is in the hall order where it is", () => {
    // 前の動作で最後へ入った優先グループと、利用者が決めた順は、動かさない。
    const source = routed([
      item("p1", "A", { priorityLevel: "priority" }),
      item("p2", "A", { priorityLevel: "priority" }),
    ]);
    const dragged = move(source, ["p1"], false);
    expect(orderOf(move(dragged, ["p2"], true))).toEqual([
      "east:none",
      "west:none",
      "east:priority",
    ]);
  });

  it("does not move a priority group that was in the execute list before, when the hall order does not list it", () => {
    // 復元したデータなど：ホール順には通常のグループだけがあり、優先の品目は、
    // 前から実行列にある（画面では、最後に出ている）。同じグループへ、ボタンで
    // 品目を足しても、そのグループを前へ動かさない。
    const source = routed([
      item("held", "A", { priorityLevel: "priority" }),
      item("p", "A", { priorityLevel: "priority" }),
    ]);
    source.executeModeItems.event[DAY] = ["e1", "e2", "e3", "w1", "held"];
    expect(orderOf(move(source, ["p"], true))).toEqual([
      "east:none",
      "west:none",
      "east:priority",
    ]);
  });

  it("puts a group at the end when the hall has no normal group in the hall order, and a normal group always", () => {
    const source = snapshot(
      [
        item("e1", "A"),
        item("p", "B", { priorityLevel: "priority" }),
        item("n", "B"),
      ],
      ["e1"],
    );
    const context = source.eventConsistency.event.days[DAY].maps[MAP];
    context.hallOrder = [group("east", "none")];
    context.hallVisitLists = [
      { group: group("east", "none"), itemIds: ["e1"] },
    ];
    const withPriority = move(source, ["p"], true);
    expect(orderOf(withPriority)).toEqual(["east:none", "west:priority"]);
    expect(orderOf(move(withPriority, ["n"], true))).toEqual([
      "east:none",
      "west:priority",
      "west:none",
    ]);
  });
});

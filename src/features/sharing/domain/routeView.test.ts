import { describe, expect, it } from "vitest";
import { shoppingItem } from "../../../test/sharingFakes";
import type { HallGroupRef } from "../../../types/consistency";
import type { DayMapData, HallDefinition } from "../../../types/map";
import {
  decodeHallGroup,
  encodeHallGroup,
} from "../../consistency/domain/projection";
import { routeOfDay, toViewedRoute } from "./routeView";
import type { SharedHallGroup, SharedRoute } from "./sharedMap";

const MAP_1 = "1日目マップ";

/** A map with the block "あ" and its spaces 1 and 2. */
const mapData = (): DayMapData => ({
  maxRow: 2,
  maxCol: 4,
  cells: [],
  mergedCells: [],
  blocks: [
    {
      name: "あ",
      startRow: 1,
      startCol: 1,
      endRow: 2,
      endCol: 4,
      numberCells: [
        { row: 2, col: 3, value: 1 },
        { row: 2, col: 4, value: 2 },
      ],
    },
  ],
});

const items = [
  shoppingItem("a", { block: "あ", number: "01a" }),
  shoppingItem("b", { block: "あ", number: "02b" }),
  // A block the map does not have.
  shoppingItem("c", { block: "い", number: "01a" }),
  // A number the block does not have.
  shoppingItem("d", { block: "あ", number: "99a" }),
];

const route = (over: Partial<SharedRoute> = {}): SharedRoute => ({
  dayKey: "1日目",
  itemIds: [],
  hallOrder: [],
  hallVisitLists: [],
  ...over,
});

const noHalls: Readonly<Record<string, readonly HallDefinition[]>> = {};
const context = (
  over: Partial<Parameters<typeof toViewedRoute>[1]> = {},
): Parameters<typeof toViewedRoute>[1] => ({
  day: "1日目",
  items,
  mapData: mapData(),
  hallDefinitions: noHalls,
  ...over,
});

describe("routeOfDay", () => {
  const first = route({ dayKey: "1日目", itemIds: ["a"] });
  const second = route({ dayKey: "2日目", itemIds: ["b"] });

  it("finds the route of the day", () => {
    expect(routeOfDay([first, second], "1日目")).toBe(first);
    expect(routeOfDay([first, second], "2日目")).toBe(second);
  });

  it("takes two spellings of one day as the same day", () => {
    expect(routeOfDay([first, second], "　2日目 ")).toBe(second);
    const stored = route({ dayKey: " 3日目　" });
    expect(routeOfDay([first, stored], "3日目")).toBe(stored);
  });

  it("gives null when there is no route of the day", () => {
    expect(routeOfDay([first, second], "3日目")).toBeNull();
    expect(routeOfDay([first], "1 日目")).toBeNull();
    expect(routeOfDay([], "1日目")).toBeNull();
    expect(routeOfDay(null, "1日目")).toBeNull();
    expect(routeOfDay(undefined, "1日目")).toBeNull();
  });

  it("gives the first route when a day is listed twice", () => {
    const again = route({ dayKey: "1日目　" });
    expect(routeOfDay([first, again], "1日目")).toBe(first);
  });
});

describe("toViewedRoute", () => {
  it("drops the items this device does not have and counts them as missing", () => {
    const viewed = toViewedRoute(
      route({ itemIds: ["b", "gone-1", "a", "gone-2"] }),
      context(),
    );
    expect(viewed.executeItemIds).toEqual(["b", "a"]);
    expect(viewed.missingItemCount).toBe(2);
  });

  it("counts an item the map cannot place as missing, but keeps it in the list", () => {
    const viewed = toViewedRoute(
      route({ itemIds: ["a", "c", "gone", "d", "b"] }),
      context(),
    );
    expect(viewed.executeItemIds).toEqual(["a", "c", "d", "b"]);
    // gone, c (block) and d (number).
    expect(viewed.missingItemCount).toBe(3);
  });

  it("counts no item for its place when the day has no map here", () => {
    const viewed = toViewedRoute(
      route({ itemIds: ["a", "c", "gone", "d", "b"] }),
      context({ mapData: null }),
    );
    expect(viewed.executeItemIds).toEqual(["a", "c", "d", "b"]);
    expect(viewed.missingItemCount).toBe(1);
  });

  it("counts nothing as missing when every item can be placed", () => {
    const viewed = toViewedRoute(route({ itemIds: ["a", "b"] }), context());
    expect(viewed).toEqual({
      executeItemIds: ["a", "b"],
      hallRouteSettings: { hallOrder: [], hallVisitLists: [] },
      missingItemCount: 0,
      takenOverCount: 0,
      updatedAt: null,
    });
  });

  // SHR-TAKE-019: what somebody took over is not on this member's line.
  it("leaves out the items somebody took over, without counting them as missing", () => {
    const group: SharedHallGroup = {
      hall: { kind: "map", mapKey: MAP_1, hallId: "h1" },
      priority: "none",
    };
    const received = route({
      itemIds: ["a", "gone", "b", "c"],
      hallVisitLists: [{ group, itemIds: ["b", "a", "c"] }],
    });
    const viewed = toViewedRoute(
      received,
      // `gone` is not on this device, `other` is not in the route.
      context({ takenOver: new Set(["b", "gone", "other"]) }),
    );
    expect(viewed.executeItemIds).toEqual(["a", "c"]);
    expect(viewed.hallRouteSettings.hallVisitLists).toEqual([
      { hallId: '@hall:["map","1日目マップ","h1"]', itemIds: ["a", "c"] },
    ]);
    expect(viewed.takenOverCount).toBe(1);
    // gone, and c (its block is not on the map).
    expect(viewed.missingItemCount).toBe(2);
    // The route itself is not changed.
    expect(received.itemIds).toEqual(["a", "gone", "b", "c"]);
  });

  it("draws the whole route when nothing of it is taken over", () => {
    const viewed = toViewedRoute(
      route({ itemIds: ["a", "b"] }),
      context({ takenOver: new Set(["x"]) }),
    );
    expect(viewed.executeItemIds).toEqual(["a", "b"]);
    expect(viewed.takenOverCount).toBe(0);
  });

  it("names the hall groups as this device names its own", () => {
    const hallDefinitions = {
      // The day's simple halls are stored under another spelling of the day.
      "__mapless__:1日目　": [],
      "__mapless__:2日目": [],
      [MAP_1]: [],
    };
    const shared: SharedHallGroup[] = [
      { hall: { kind: "map", mapKey: MAP_1, hallId: "h1" }, priority: "none" },
      {
        hall: { kind: "map", mapKey: MAP_1, hallId: "h1" },
        priority: "priority",
      },
      { hall: { kind: "simple", hallId: "s1" }, priority: "highest" },
      { hall: { kind: "simple", hallId: "s1" }, priority: "none" },
      { hall: null, priority: "none" },
      { hall: null, priority: "priority" },
      { hall: null, priority: "highest" },
    ];
    const local: HallGroupRef[] = [
      { hall: { kind: "map", mapKey: MAP_1, hallId: "h1" }, priority: "none" },
      {
        hall: { kind: "map", mapKey: MAP_1, hallId: "h1" },
        priority: "priority",
      },
      {
        hall: { kind: "simple", dayKey: "1日目　", hallId: "s1" },
        priority: "highest",
      },
      {
        hall: { kind: "simple", dayKey: "1日目　", hallId: "s1" },
        priority: "none",
      },
      { hall: null, priority: "none" },
      { hall: null, priority: "priority" },
      { hall: null, priority: "highest" },
    ];
    const viewed = toViewedRoute(
      route({
        hallOrder: shared,
        hallVisitLists: shared.map((group) => ({ group, itemIds: ["a"] })),
      }),
      context({ hallDefinitions }),
    );
    const expected = local.map(encodeHallGroup);
    expect(viewed.hallRouteSettings.hallOrder).toEqual(expected);
    expect(viewed.hallRouteSettings.hallVisitLists).toEqual(
      expected.map((hallId) => ({ hallId, itemIds: ["a"] })),
    );
    // The same ids, written out.
    expect(viewed.hallRouteSettings.hallOrder).toEqual([
      '@hall:["map","1日目マップ","h1"]',
      '@hall:["map","1日目マップ","h1"]:priority',
      '@hall:["simple","1日目　","s1"]:highest',
      '@hall:["simple","1日目　","s1"]',
      "undefined",
      "undefined:priority",
      "undefined:highest",
    ]);
    // And this device reads each id back as the group it stands for.
    expect(viewed.hallRouteSettings.hallOrder.map(decodeHallGroup)).toEqual(
      local,
    );
  });

  it("names a simple hall with the day itself when this device stores none", () => {
    const viewed = toViewedRoute(
      route({
        hallOrder: [
          { hall: { kind: "simple", hallId: "s1" }, priority: "priority" },
        ],
      }),
      context({
        day: "　1日目 ",
        hallDefinitions: { "__mapless__:2日目": [] },
      }),
    );
    expect(viewed.hallRouteSettings.hallOrder).toEqual([
      encodeHallGroup({
        hall: { kind: "simple", dayKey: "1日目", hallId: "s1" },
        priority: "priority",
      }),
    ]);
    expect(viewed.hallRouteSettings.hallOrder).toEqual([
      '@hall:["simple","1日目","s1"]:priority',
    ]);
  });

  it("uses the day of the screen, not the day key of the route, for simple halls", () => {
    const viewed = toViewedRoute(
      route({
        dayKey: "1日目",
        hallOrder: [
          { hall: { kind: "simple", hallId: "s1" }, priority: "none" },
        ],
      }),
      context({ day: "1日目", hallDefinitions: { "__mapless__: 1日目": [] } }),
    );
    expect(viewed.hallRouteSettings.hallOrder).toEqual([
      '@hall:["simple"," 1日目","s1"]',
    ]);
  });

  it("drops unknown items from a visit list without counting them again", () => {
    const group: SharedHallGroup = {
      hall: { kind: "map", mapKey: MAP_1, hallId: "h1" },
      priority: "none",
    };
    const viewed = toViewedRoute(
      route({
        itemIds: ["a", "gone", "c"],
        hallVisitLists: [
          { group, itemIds: ["gone", "c", "a", "other-gone"] },
          { group: { hall: null, priority: "none" }, itemIds: ["gone"] },
        ],
      }),
      context(),
    );
    expect(viewed.hallRouteSettings.hallVisitLists).toEqual([
      { hallId: '@hall:["map","1日目マップ","h1"]', itemIds: ["c", "a"] },
      { hallId: "undefined", itemIds: [] },
    ]);
    // gone and c, from the execute list only.
    expect(viewed.missingItemCount).toBe(2);
  });

  it("passes on the time the server took the route", () => {
    expect(
      toViewedRoute({ ...route(), updatedAt: 1234 }, context()).updatedAt,
    ).toBe(1234);
    expect(
      toViewedRoute({ ...route(), updatedAt: null }, context()).updatedAt,
    ).toBeNull();
    expect(toViewedRoute(route(), context()).updatedAt).toBeNull();
  });

  it("changes nothing it is given", () => {
    const received = route({
      itemIds: ["a", "gone"],
      hallOrder: [{ hall: { kind: "simple", hallId: "s1" }, priority: "none" }],
      hallVisitLists: [
        { group: { hall: null, priority: "none" }, itemIds: ["a", "gone"] },
      ],
    });
    const given = context();
    const routeBefore = structuredClone(received);
    const contextBefore = structuredClone(given);
    toViewedRoute(received, given);
    expect(received).toEqual(routeBefore);
    expect(given).toEqual(contextBefore);
  });
});

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  createEventConsistency,
  createVisitContext,
  type DayConsistencyV1,
  type EventConsistencyV1,
  type HallRef,
  type VisitContextV1,
} from "../../../types/consistency";
import type { DayMapData, HallDefinition } from "../../../types/map";
import {
  buildSharedLayout,
  buildSharedRoute,
  canonicalJson,
  MAP_COMPRESSED_MAX,
  MAP_ENCODING,
  MAP_LIMITS,
  MAP_SHARE_PROBLEM_TEXT,
  mapShareProblemText,
  parseLayoutDocument,
  parseMapCatalog,
  parseRouteDocument,
  parseSharedHalls,
  parseSharedRoute,
  routeDayId,
  selectShareableMaps,
  sharedEventDays,
  toLocalHallRef,
  toLocalHalls,
  toSharedHalls,
  type SharedEventSource,
  type SharedHall,
} from "./sharedMap";

const HASH = "0123456789abcdef".repeat(4);
const MAP_1 = "1日目マップ";
const MAP_2 = "2日目マップ";

const hall = (
  id: string,
  over: Partial<HallDefinition> = {},
): HallDefinition => ({
  id,
  name: `ホール${id}`,
  vertices: [
    { row: 1, col: 1 },
    { row: 1, col: 9 },
    { row: 9, col: 9 },
  ],
  ...over,
});
const halls = (count: number): HallDefinition[] =>
  Array.from({ length: count }, (_, index) => hall(`h${index}`));

const emptyMap = (): DayMapData => ({
  maxRow: 1,
  maxCol: 1,
  cells: [],
  mergedCells: [],
  blocks: [],
});

const visitContext = (over: Partial<VisitContextV1> = {}): VisitContextV1 => ({
  ...createVisitContext(),
  ...over,
});
const daySettings = (
  over: Partial<DayConsistencyV1> = {},
): DayConsistencyV1 => ({
  selectedMapKey: null,
  mapless: null,
  maps: {},
  ...over,
});
const consistency = (
  days: Record<string, DayConsistencyV1>,
): EventConsistencyV1 => ({ ...createEventConsistency(), days });

const source = (over: Partial<SharedEventSource> = {}): SharedEventSource => ({
  items: [],
  maps: {},
  hallDefinitions: {},
  consistency: undefined,
  executeModeItems: {},
  ...over,
});

const mapRef = (hallId: string, mapKey = MAP_1): HallRef => ({
  kind: "map",
  mapKey,
  hallId,
});
const simpleRef = (hallId: string, dayKey = "1日目"): HallRef => ({
  kind: "simple",
  dayKey,
  hallId,
});

const catalog = (over: Record<string, unknown> = {}) => ({
  mapKey: MAP_1,
  contentVersion: 3,
  contentHash: HASH,
  encoding: MAP_ENCODING,
  partCount: 2,
  compressedBytes: 1_000_000,
  expandedBytes: 5_000_000,
  halls: [hall("h1", { color: "#ff0000", blockNames: ["あ", "い"] })],
  rowVersion: 7,
  ...over,
});

const layoutDay = (over: Record<string, unknown> = {}) => ({
  selectedMapKey: MAP_1,
  simpleHalls: [hall("s1")],
  assignments: {
    a: { kind: "map", mapKey: MAP_1, hallId: "h1" },
    b: { kind: "simple", hallId: "s1" },
  },
  ...over,
});
const layout = <Days>(days: Days, rowVersion: unknown = 2) => ({
  days,
  rowVersion,
});

const route = (over: Record<string, unknown> = {}) => ({
  dayKey: "1日目",
  itemIds: ["a", "b"],
  hallOrder: [
    { hall: { kind: "map", mapKey: MAP_1, hallId: "h1" }, priority: "highest" },
    { hall: { kind: "simple", hallId: "s1" }, priority: "priority" },
    { hall: null, priority: "none" },
  ],
  hallVisitLists: [
    {
      group: {
        hall: { kind: "map", mapKey: MAP_1, hallId: "h1" },
        priority: "highest",
      },
      itemIds: ["a"],
    },
  ],
  ...over,
});
const ids = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `item-${index}`);

describe("MAP_LIMITS", () => {
  it("allows four parts of 900,000 bytes for one map", () => {
    expect(MAP_LIMITS.partBytes).toBe(900_000);
    expect(MAP_LIMITS.partsPerMap).toBe(4);
    expect(MAP_COMPRESSED_MAX).toBe(3_600_000);
  });
});

describe("canonicalJson", () => {
  it("gives the same text whatever the order of the keys", () => {
    const one = { b: 1, a: { d: [1, { z: 1, y: 2 }], c: "あ" } };
    const other = { a: { c: "あ", d: [1, { y: 2, z: 1 }] }, b: 1 };
    expect(canonicalJson(one)).toBe(canonicalJson(other));
    expect(canonicalJson(one)).toBe(
      '{"a":{"c":"あ","d":[1,{"y":2,"z":1}]},"b":1}',
    );
  });

  it("drops keys whose value is undefined", () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }));
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it("keeps the order of an array and writes null for a missing entry", () => {
    expect(canonicalJson([2, 1, undefined, null])).toBe("[2,1,null,null]");
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  it("writes plain values as JSON does", () => {
    expect(canonicalJson('a"b')).toBe('"a\\"b"');
    expect(canonicalJson(1.5)).toBe("1.5");
    expect(canonicalJson(false)).toBe("false");
    expect(canonicalJson(null)).toBe("null");
    expect(canonicalJson(undefined)).toBe("null");
    expect(canonicalJson({})).toBe("{}");
    expect(canonicalJson([])).toBe("[]");
  });
});

describe("parseSharedHalls", () => {
  it("accepts halls with and without the optional fields", () => {
    const blockNames = ["あ", "い"];
    const input = [
      hall("h1", { color: "#ff0000", blockNames }),
      hall("h2", { name: "", vertices: [{ row: 1.5, col: -2.25 }] }),
    ];
    const parsed = parseSharedHalls(input);
    expect(parsed).toEqual(input);
    expect(parsed![1]).not.toHaveProperty("color");
    expect(parsed![1]).not.toHaveProperty("blockNames");
    // A copy, not the received array.
    expect(parsed![0].blockNames).not.toBe(blockNames);
    expect(parsed![0].vertices).not.toBe(input[0].vertices);
  });

  it("accepts values exactly at the limits", () => {
    const vertices = Array.from({ length: MAP_LIMITS.hallVertices }, () => ({
      row: 1_000_000,
      col: -1_000_000,
    }));
    const blockNames = Array.from({ length: MAP_LIMITS.hallBlockNames }, () =>
      "b".repeat(MAP_LIMITS.blockNameMax),
    );
    const full = hall("i".repeat(MAP_LIMITS.hallIdMax), {
      name: "n".repeat(MAP_LIMITS.hallNameMax),
      color: "c".repeat(MAP_LIMITS.hallColorMax),
      vertices,
      blockNames,
    });
    const input = [full, ...halls(MAP_LIMITS.hallsPerMap - 1)];
    expect(parseSharedHalls(input)).toEqual(input);
    expect(parseSharedHalls([])).toEqual([]);
  });

  it.each<[string, unknown]>([
    ["a value that is not an array", { 0: hall("h1") }],
    ["null", null],
    ["more halls than a map may have", halls(MAP_LIMITS.hallsPerMap + 1)],
    ["a hall that is not an object", ["h1"]],
    ["an empty id", [hall("")]],
    ["an id that is too long", [hall("i".repeat(MAP_LIMITS.hallIdMax + 1))]],
    ["an id that is not text", [{ ...hall("h1"), id: 1 }]],
    [
      "a name that is too long",
      [hall("h1", { name: "n".repeat(MAP_LIMITS.hallNameMax + 1) })],
    ],
    ["a missing name", [{ id: "h1", vertices: [] }]],
    ["missing vertices", [{ id: "h1", name: "" }]],
    [
      "too many vertices",
      [
        hall("h1", {
          vertices: Array.from({ length: MAP_LIMITS.hallVertices + 1 }, () => ({
            row: 1,
            col: 1,
          })),
        }),
      ],
    ],
    [
      "a vertex with an unknown key",
      [{ ...hall("h1"), vertices: [{ row: 1, col: 1, z: 1 }] }],
    ],
    ["a vertex without a column", [{ ...hall("h1"), vertices: [{ row: 1 }] }]],
    [
      "a vertex that is not a number",
      [{ ...hall("h1"), vertices: [{ row: "1", col: 1 }] }],
    ],
    [
      "a vertex that is not finite",
      [hall("h1", { vertices: [{ row: Number.NaN, col: 1 }] })],
    ],
    [
      "an infinite vertex",
      [hall("h1", { vertices: [{ row: 1, col: Number.POSITIVE_INFINITY }] })],
    ],
    [
      "a vertex far outside any map",
      [hall("h1", { vertices: [{ row: 1_000_001, col: 1 }] })],
    ],
    [
      "a color that is too long",
      [hall("h1", { color: "c".repeat(MAP_LIMITS.hallColorMax + 1) })],
    ],
    ["a color that is not text", [{ ...hall("h1"), color: 1 }]],
    [
      "too many block names",
      [
        hall("h1", {
          blockNames: Array.from(
            { length: MAP_LIMITS.hallBlockNames + 1 },
            () => "あ",
          ),
        }),
      ],
    ],
    [
      "a block name that is too long",
      [hall("h1", { blockNames: ["b".repeat(MAP_LIMITS.blockNameMax + 1)] })],
    ],
    ["block names that are not text", [{ ...hall("h1"), blockNames: [1] }]],
    [
      "block names that are not an array",
      [{ ...hall("h1"), blockNames: "あ" }],
    ],
    ["an unknown key", [{ ...hall("h1"), extra: true }]],
    ["two halls with one id", [hall("h1"), hall("h1", { name: "別" })]],
  ])("rejects %s", (_name, value) => {
    expect(parseSharedHalls(value)).toBeNull();
  });
});

describe("toSharedHalls and toLocalHalls", () => {
  it("gives the same halls back after a round trip", () => {
    const local = [
      hall("h1", { color: "#00ff00", blockNames: ["あ"] }),
      hall("h2"),
    ];
    const shared = toSharedHalls(local);
    expect(shared).toEqual(local);
    const back = toLocalHalls(shared!);
    expect(back).toEqual(local);
    expect(back[0].vertices).not.toBe(shared![0].vertices);
    expect(back[0].blockNames).not.toBe(shared![0].blockNames);
    expect(back[1]).not.toHaveProperty("color");
    expect(back[1]).not.toHaveProperty("blockNames");
  });

  it("gives no halls for a map without halls", () => {
    expect(toSharedHalls(undefined)).toEqual([]);
    expect(toSharedHalls([])).toEqual([]);
    expect(toLocalHalls([])).toEqual([]);
  });

  it("gives null for halls that do not fit a room", () => {
    expect(toSharedHalls(halls(MAP_LIMITS.hallsPerMap))).toHaveLength(
      MAP_LIMITS.hallsPerMap,
    );
    expect(toSharedHalls(halls(MAP_LIMITS.hallsPerMap + 1))).toBeNull();
    expect(toSharedHalls([hall("h1", { name: "n".repeat(101) })])).toBeNull();
    expect(toSharedHalls([hall("h1"), hall("h1")])).toBeNull();
  });

  it("leaves out what a local hall holds beyond the known fields", () => {
    const local = { ...hall("h1"), extra: "x" } as HallDefinition;
    expect(toSharedHalls([local])).toEqual([hall("h1")]);
  });
});

describe("parseMapCatalog", () => {
  it("accepts a valid catalog and names it with the document id", () => {
    const value = catalog();
    expect(parseMapCatalog("map-1", value)).toEqual({
      mapId: "map-1",
      mapKey: MAP_1,
      contentVersion: 3,
      contentHash: HASH,
      partCount: 2,
      compressedBytes: 1_000_000,
      expandedBytes: 5_000_000,
      halls: value.halls,
      rowVersion: 7,
    });
  });

  it("accepts values exactly at the limits", () => {
    for (const partCount of [1, 2, 3, 4])
      expect(
        parseMapCatalog(
          "m",
          catalog({
            partCount,
            compressedBytes: partCount * MAP_LIMITS.partBytes,
          }),
        ),
      ).not.toBeNull();
    expect(
      parseMapCatalog(
        "m",
        catalog({
          mapKey: "k".repeat(MAP_LIMITS.mapKeyMax),
          expandedBytes: MAP_LIMITS.expandedBytes,
          contentVersion: 1,
          rowVersion: 1,
          compressedBytes: 1,
          halls: [],
        }),
      ),
    ).not.toBeNull();
  });

  it.each<[string, Record<string, unknown>]>([
    ["another encoding", { encoding: "gzip-json-v2" }],
    ["no encoding", { encoding: undefined }],
    ["a hash in upper case", { contentHash: HASH.toUpperCase() }],
    ["a hash that is too short", { contentHash: HASH.slice(1) }],
    ["a hash that is too long", { contentHash: `${HASH}0` }],
    ["a hash that is not hex", { contentHash: `g${HASH.slice(1)}` }],
    ["a hash that is not text", { contentHash: 1 }],
    ["no parts", { partCount: 0 }],
    ["five parts", { partCount: 5, compressedBytes: 1 }],
    ["a part count that is a fraction", { partCount: 1.5 }],
    [
      "more compressed bytes than the parts can hold",
      { partCount: 2, compressedBytes: 2 * 900_000 + 1 },
    ],
    [
      "more compressed bytes than one part can hold",
      { partCount: 1, compressedBytes: 900_001 },
    ],
    ["no compressed bytes", { compressedBytes: 0 }],
    ["no expanded bytes", { expandedBytes: 0 }],
    [
      "more expanded bytes than are expanded",
      { expandedBytes: MAP_LIMITS.expandedBytes + 1 },
    ],
    ["a map key over 40 characters", { mapKey: "k".repeat(41) }],
    ["an empty map key", { mapKey: "" }],
    ["a content version of zero", { contentVersion: 0 }],
    ["a row version of zero", { rowVersion: 0 }],
    ["a row version that is text", { rowVersion: "1" }],
    ["halls that are not halls", { halls: [{ id: "h1" }] }],
    ["no halls field", { halls: undefined }],
  ])("rejects %s", (_name, over) => {
    expect(parseMapCatalog("m", catalog(over))).toBeNull();
  });

  it("rejects a value that is not an object", () => {
    expect(parseMapCatalog("m", null)).toBeNull();
    expect(parseMapCatalog("m", [catalog()])).toBeNull();
    expect(parseMapCatalog("m", "catalog")).toBeNull();
  });

  // The stored document also holds `updatedByUid` and `updatedAt`: keys the
  // parser does not know are left out of the result, they do not reject it.
  it("leaves out top-level keys it does not know", () => {
    const parsed = parseMapCatalog(
      "m",
      catalog({ updatedByUid: "uid", updatedAt: 1, extra: true }),
    );
    expect(parsed).toEqual(parseMapCatalog("m", catalog()));
    expect(Object.keys(parsed!).sort()).toEqual(
      [
        "compressedBytes",
        "contentHash",
        "contentVersion",
        "expandedBytes",
        "halls",
        "mapId",
        "mapKey",
        "partCount",
        "rowVersion",
      ].sort(),
    );
  });
});

describe("parseLayoutDocument", () => {
  it("accepts days with a map, simple halls and assignments", () => {
    const value = layout({
      "1日目": layoutDay(),
      "2日目": layoutDay({
        selectedMapKey: null,
        simpleHalls: [],
        assignments: {},
      }),
    });
    expect(parseLayoutDocument(value)).toEqual({
      days: value.days,
      rowVersion: 2,
    });
  });

  it("accepts values exactly at the limits", () => {
    const days = Object.fromEntries(
      Array.from({ length: MAP_LIMITS.layoutDays }, (_, index) => [
        `${index}`.padStart(MAP_LIMITS.dayKeyMax, "d"),
        layoutDay({
          selectedMapKey: "k".repeat(MAP_LIMITS.mapKeyMax),
          assignments: Object.fromEntries(
            Array.from({ length: MAP_LIMITS.routeItemIds }, (_, item) => [
              `${item}`.padStart(MAP_LIMITS.itemIdMax, "i"),
              { kind: "simple", hallId: "h".repeat(MAP_LIMITS.hallIdMax) },
            ]),
          ),
        }),
      ]),
    );
    const parsed = parseLayoutDocument(layout(days, 1));
    expect(parsed).not.toBeNull();
    expect(Object.keys(parsed!.days)).toHaveLength(MAP_LIMITS.layoutDays);
    expect(parseLayoutDocument(layout({}))).toEqual({
      days: {},
      rowVersion: 2,
    });
  });

  it("keeps a key such as __proto__ as an entry of its own", () => {
    const value: unknown = JSON.parse(
      `{"days":{"__proto__":${JSON.stringify(
        layoutDay({ assignments: {} }),
      )}},"rowVersion":1}`,
    );
    const parsed = parseLayoutDocument(value);
    expect(Object.keys(parsed!.days)).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(parsed!.days)).toBe(Object.prototype);

    const assigned: unknown = JSON.parse(
      `{"days":{"1日目":{"selectedMapKey":null,"simpleHalls":[],"assignments":{"__proto__":{"kind":"simple","hallId":"s1"}}}},"rowVersion":1}`,
    );
    const assignments =
      parseLayoutDocument(assigned)!.days["1日目"].assignments;
    expect(Object.keys(assignments)).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(assignments)).toBe(Object.prototype);
  });

  it.each<[string, unknown]>([
    ["a value that is not an object", null],
    ["days that are not an object", layout([])],
    ["no days", { rowVersion: 1 }],
    ["no row version", { days: {} }],
    ["a row version of zero", layout({}, 0)],
    [
      "more days than a room holds",
      layout(
        Object.fromEntries(
          Array.from({ length: MAP_LIMITS.layoutDays + 1 }, (_, index) => [
            `day${index}`,
            layoutDay(),
          ]),
        ),
      ),
    ],
    [
      "a day key over 40 characters",
      layout({ ["d".repeat(MAP_LIMITS.dayKeyMax + 1)]: layoutDay() }),
    ],
    ["an empty day key", layout({ "": layoutDay() })],
    ["a day that is not an object", layout({ "1日目": null })],
    ["a day with an unknown key", layout({ "1日目": layoutDay({ x: 1 }) })],
    [
      "a day without a selected map field",
      layout({ "1日目": { simpleHalls: [], assignments: {} } }),
    ],
    [
      "an empty selected map key",
      layout({ "1日目": layoutDay({ selectedMapKey: "" }) }),
    ],
    [
      "a selected map key over 40 characters",
      layout({ "1日目": layoutDay({ selectedMapKey: "k".repeat(41) }) }),
    ],
    [
      "simple halls that are not halls",
      layout({ "1日目": layoutDay({ simpleHalls: [{ id: "s1" }] }) }),
    ],
    [
      "assignments that are not an object",
      layout({ "1日目": layoutDay({ assignments: [] }) }),
    ],
    [
      "more assignments than a route has items",
      layout({
        "1日目": layoutDay({
          assignments: Object.fromEntries(
            ids(MAP_LIMITS.routeItemIds + 1).map((id) => [
              id,
              { kind: "simple", hallId: "s1" },
            ]),
          ),
        }),
      }),
    ],
    [
      "an item id that is too long",
      layout({
        "1日目": layoutDay({
          assignments: {
            ["i".repeat(MAP_LIMITS.itemIdMax + 1)]: {
              kind: "simple",
              hallId: "s1",
            },
          },
        }),
      }),
    ],
    [
      "a hall reference of an unknown kind",
      layout({
        "1日目": layoutDay({ assignments: { a: { kind: "x", hallId: "h" } } }),
      }),
    ],
    [
      "a simple hall reference that names a map",
      layout({
        "1日目": layoutDay({
          assignments: { a: { kind: "simple", mapKey: MAP_1, hallId: "h" } },
        }),
      }),
    ],
    [
      "a simple hall reference that names a day",
      layout({
        "1日目": layoutDay({
          assignments: { a: { kind: "simple", dayKey: "1日目", hallId: "h" } },
        }),
      }),
    ],
    [
      "a map hall reference without a map",
      layout({
        "1日目": layoutDay({
          assignments: { a: { kind: "map", hallId: "h" } },
        }),
      }),
    ],
    [
      "a map hall reference with a map key over 40 characters",
      layout({
        "1日目": layoutDay({
          assignments: {
            a: { kind: "map", mapKey: "k".repeat(41), hallId: "h" },
          },
        }),
      }),
    ],
    [
      "a map hall reference with an unknown key",
      layout({
        "1日目": layoutDay({
          assignments: {
            a: { kind: "map", mapKey: MAP_1, hallId: "h", x: 1 },
          },
        }),
      }),
    ],
    [
      "a hall reference with an empty hall id",
      layout({
        "1日目": layoutDay({
          assignments: { a: { kind: "simple", hallId: "" } },
        }),
      }),
    ],
    [
      "a hall reference with a hall id that is too long",
      layout({
        "1日目": layoutDay({
          assignments: {
            a: { kind: "simple", hallId: "h".repeat(MAP_LIMITS.hallIdMax + 1) },
          },
        }),
      }),
    ],
    [
      "a hall reference that is not an object",
      layout({ "1日目": layoutDay({ assignments: { a: "s1" } }) }),
    ],
  ])("rejects %s", (_name, value) => {
    expect(parseLayoutDocument(value)).toBeNull();
  });

  it("leaves out top-level keys it does not know", () => {
    expect(
      parseLayoutDocument({ ...layout({}), updatedAt: 1, updatedByUid: "u" }),
    ).toEqual({ days: {}, rowVersion: 2 });
  });
});

describe("parseSharedRoute", () => {
  it("accepts a route and gives a copy of it", () => {
    const value = route();
    const parsed = parseSharedRoute(value);
    expect(parsed).toEqual(value);
    expect(parsed!.itemIds).not.toBe(value.itemIds);
    expect(parsed!.hallVisitLists[0].itemIds).not.toBe(
      value.hallVisitLists[0].itemIds,
    );
  });

  it("accepts an empty route", () => {
    const value = route({ itemIds: [], hallOrder: [], hallVisitLists: [] });
    expect(parseSharedRoute(value)).toEqual(value);
  });

  it("accepts each priority, with and without a hall", () => {
    for (const priority of ["none", "priority", "highest"])
      for (const ref of [null, { kind: "simple", hallId: "s1" }])
        expect(
          parseSharedRoute(route({ hallOrder: [{ hall: ref, priority }] })),
        ).not.toBeNull();
  });

  it("accepts lists exactly at the limits", () => {
    const group = { hall: null, priority: "none" };
    const value = route({
      dayKey: "d".repeat(MAP_LIMITS.dayKeyMax),
      itemIds: ids(MAP_LIMITS.routeItemIds),
      hallOrder: Array.from({ length: MAP_LIMITS.routeHallOrder }, () => group),
      hallVisitLists: Array.from(
        { length: MAP_LIMITS.routeHallVisitLists },
        () => ({ group, itemIds: ["i".repeat(MAP_LIMITS.itemIdMax)] }),
      ),
    });
    expect(parseSharedRoute(value)).toEqual(value);
    expect(
      parseSharedRoute(
        route({
          hallVisitLists: [{ group, itemIds: ids(MAP_LIMITS.routeItemIds) }],
        }),
      ),
    ).not.toBeNull();
  });

  const group = { hall: null, priority: "none" };
  it.each<[string, unknown]>([
    ["a value that is not an object", null],
    ["an array", [route()]],
    ["an empty day key", route({ dayKey: "" })],
    ["a day key over 40 characters", route({ dayKey: "d".repeat(41) })],
    ["a day key that is not text", route({ dayKey: 1 })],
    ["more than 600 item ids", route({ itemIds: ids(601) })],
    ["item ids that are not an array", route({ itemIds: { 0: "a" } })],
    ["no item ids", route({ itemIds: undefined })],
    ["an empty item id", route({ itemIds: ["a", ""] })],
    ["an item id that is too long", route({ itemIds: ["i".repeat(129)] })],
    ["an item id that is not text", route({ itemIds: [1] })],
    ["an item id listed twice", route({ itemIds: ["a", "b", "a"] })],
    [
      "more than 200 entries in the hall order",
      route({ hallOrder: Array.from({ length: 201 }, () => group) }),
    ],
    ["a hall order that is not an array", route({ hallOrder: {} })],
    [
      "more than 200 hall visit lists",
      route({
        hallVisitLists: Array.from({ length: 201 }, () => ({
          group,
          itemIds: [],
        })),
      }),
    ],
    ["hall visit lists that are not an array", route({ hallVisitLists: null })],
    [
      "an unknown priority",
      route({ hallOrder: [{ hall: null, priority: "urgent" }] }),
    ],
    ["a group without a priority", route({ hallOrder: [{ hall: null }] })],
    [
      "a group without a hall field",
      route({ hallOrder: [{ priority: "none" }] }),
    ],
    [
      "a group with an unknown key",
      route({ hallOrder: [{ hall: null, priority: "none", x: 1 }] }),
    ],
    ["a group that is not an object", route({ hallOrder: ["undefined"] })],
    [
      "a group whose hall is not a hall reference",
      route({
        hallOrder: [{ hall: { kind: "map", hallId: "h" }, priority: "none" }],
      }),
    ],
    [
      "a group whose hall names a day, as a local reference does",
      route({
        hallOrder: [
          {
            hall: { kind: "simple", dayKey: "1日目", hallId: "s1" },
            priority: "none",
          },
        ],
      }),
    ],
    [
      "a visit list with an unknown key",
      route({ hallVisitLists: [{ group, itemIds: [], legacyHallId: "x" }] }),
    ],
    [
      "a visit list in the local form",
      route({ hallVisitLists: [{ hallId: "undefined", itemIds: [] }] }),
    ],
    [
      "a visit list with a bad group",
      route({
        hallVisitLists: [{ group: { hall: null, priority: "x" }, itemIds: [] }],
      }),
    ],
    [
      "a visit list with more than 600 item ids",
      route({ hallVisitLists: [{ group, itemIds: ids(601) }] }),
    ],
    [
      "a visit list with an item id listed twice",
      route({ hallVisitLists: [{ group, itemIds: ["a", "a"] }] }),
    ],
    ["a visit list that is not an object", route({ hallVisitLists: [null] })],
  ])("rejects %s", (_name, value) => {
    expect(parseSharedRoute(value)).toBeNull();
  });

  // The route is read out of a document that also holds its version.
  it("leaves out top-level keys it does not know", () => {
    const parsed = parseSharedRoute({ ...route(), rowVersion: 1, extra: 1 });
    expect(parsed).toEqual(route());
    expect(Object.keys(parsed!).sort()).toEqual(
      ["dayKey", "hallOrder", "hallVisitLists", "itemIds"].sort(),
    );
  });
});

describe("parseRouteDocument", () => {
  it("adds the version and the time to the route", () => {
    expect(parseRouteDocument({ ...route(), rowVersion: 4 }, 1234)).toEqual({
      ...route(),
      rowVersion: 4,
      updatedAt: 1234,
    });
    expect(
      parseRouteDocument({ ...route(), rowVersion: 1, updatedAt: "x" }, null),
    ).toEqual({ ...route(), rowVersion: 1, updatedAt: null });
  });

  it("rejects a document without a valid version", () => {
    expect(parseRouteDocument(route(), 1)).toBeNull();
    expect(parseRouteDocument({ ...route(), rowVersion: 0 }, 1)).toBeNull();
    expect(parseRouteDocument({ ...route(), rowVersion: 1.5 }, 1)).toBeNull();
    expect(parseRouteDocument({ ...route(), rowVersion: "1" }, 1)).toBeNull();
  });

  it("rejects a document whose route is not a route", () => {
    expect(
      parseRouteDocument({ ...route({ itemIds: ids(601) }), rowVersion: 1 }, 1),
    ).toBeNull();
    expect(
      parseRouteDocument(
        {
          ...route({ hallOrder: [{ hall: null, priority: "x" }] }),
          rowVersion: 1,
        },
        1,
      ),
    ).toBeNull();
    expect(parseRouteDocument(null, 1)).toBeNull();
  });
});

describe("routeDayId", () => {
  it.each(["1日目", "2日目", "day 1", ""])(
    "is the SHA-256 of the day key %j in lower-case hex",
    async (dayKey) => {
      const id = await routeDayId(dayKey);
      expect(id).toMatch(/^[0-9a-f]{64}$/u);
      expect(id).toBe(
        createHash("sha256").update(dayKey, "utf8").digest("hex"),
      );
    },
  );

  it("differs between days", async () => {
    expect(await routeDayId("1日目")).not.toBe(await routeDayId("2日目"));
  });
});

describe("sharedEventDays", () => {
  it("collects the days of the items, the execute lists and the settings", () => {
    const result = sharedEventDays(
      source({
        items: [
          shoppingItem("a", { eventDate: "2日目" }),
          shoppingItem("b", { eventDate: "　2日目 " }),
          shoppingItem("c", { eventDate: "" }),
          shoppingItem("d", { eventDate: "　" }),
        ],
        executeModeItems: { "3日目": [], "2日目": ["a"] },
        consistency: consistency({ "1日目": daySettings() }),
      }),
    );
    expect(result).toEqual({ days: ["1日目", "2日目", "3日目"], skipped: [] });
  });

  it("gives no days for an event without any", () => {
    expect(sharedEventDays(source())).toEqual({ days: [], skipped: [] });
  });

  it("takes the first ten days by name and reports the others", () => {
    const names = Array.from(
      { length: 12 },
      (_, index) => `day${String(index + 1).padStart(2, "0")}`,
    );
    const result = sharedEventDays(
      source({
        items: [...names]
          .reverse()
          .map((eventDate, index) => shoppingItem(`i${index}`, { eventDate })),
      }),
    );
    expect(result.days).toEqual(names.slice(0, 10));
    expect(result.skipped).toEqual(["day11", "day12"]);
  });

  it("reports a day whose key is over 40 characters, without taking a place", () => {
    const long = `a${"x".repeat(MAP_LIMITS.dayKeyMax)}`;
    const exact = "b".repeat(MAP_LIMITS.dayKeyMax);
    const names = Array.from({ length: 9 }, (_, index) => `c${index}`);
    const result = sharedEventDays(
      source({
        executeModeItems: Object.fromEntries(
          [long, exact, ...names].map((day) => [day, []]),
        ),
      }),
    );
    expect(result.days).toEqual([exact, ...names]);
    expect(result.skipped).toEqual([long]);
  });
});

describe("buildSharedLayout", () => {
  const items = [
    shoppingItem("a"),
    shoppingItem("b"),
    shoppingItem("c"),
    shoppingItem("d", { eventDate: "2日目" }),
  ];

  it("names the map, the simple halls and the assignments of each day", () => {
    const result = buildSharedLayout(
      source({
        items,
        maps: { [MAP_1]: emptyMap(), [MAP_2]: emptyMap() },
        hallDefinitions: {
          [MAP_1]: [hall("h1")],
          "__mapless__:1日目": [hall("s1", { color: "#123456" })],
        },
        consistency: consistency({
          "1日目": daySettings({
            maps: {
              [MAP_1]: visitContext({
                assignments: {
                  a: mapRef("h1"),
                  b: simpleRef("s1"),
                  // A map the room does not hold.
                  c: mapRef("x1", "別マップ"),
                  // An item this event no longer has.
                  gone: mapRef("h1"),
                },
              }),
            },
            // Not the context in use: the day has a map.
            mapless: visitContext({ assignments: { c: simpleRef("s1") } }),
          }),
        }),
      }),
      new Set([MAP_1]),
    );
    expect(result).toEqual({
      days: {
        "1日目": {
          selectedMapKey: MAP_1,
          simpleHalls: [hall("s1", { color: "#123456" })],
          assignments: {
            a: { kind: "map", mapKey: MAP_1, hallId: "h1" },
            b: { kind: "simple", hallId: "s1" },
          },
        },
        // The day uses a map, but the room does not hold it.
        "2日目": { selectedMapKey: null, simpleHalls: [], assignments: {} },
      },
      skippedDays: [],
      problem: null,
    });
    // The result is in the form a room accepts.
    expect(parseLayoutDocument({ days: result.days, rowVersion: 1 })).toEqual({
      days: result.days,
      rowVersion: 1,
    });
  });

  it("keeps the assignments of a map the room does not hold, without map halls", () => {
    const result = buildSharedLayout(
      source({
        items,
        maps: { [MAP_1]: emptyMap() },
        consistency: consistency({
          "1日目": daySettings({
            maps: {
              [MAP_1]: visitContext({
                assignments: { a: mapRef("h1"), b: simpleRef("s1") },
              }),
            },
          }),
        }),
      }),
      new Set<string>(),
    );
    expect(result.days["1日目"]).toEqual({
      selectedMapKey: null,
      simpleHalls: [],
      assignments: { b: { kind: "simple", hallId: "s1" } },
    });
  });

  it("uses the settings without a map for a day that has no map", () => {
    const result = buildSharedLayout(
      source({
        items,
        maps: { [MAP_2]: emptyMap() },
        hallDefinitions: { "__mapless__:1日目　": [hall("s1")] },
        consistency: consistency({
          "1日目": daySettings({
            mapless: visitContext({
              assignments: { a: simpleRef("s1", "1日目　") },
            }),
            maps: {
              [MAP_1]: visitContext({ assignments: { b: mapRef("h1") } }),
            },
          }),
        }),
      }),
      new Set([MAP_1, MAP_2]),
    );
    expect(result.days["1日目"]).toEqual({
      selectedMapKey: null,
      simpleHalls: [hall("s1")],
      assignments: { a: { kind: "simple", hallId: "s1" } },
    });
    expect(result.days["2日目"].selectedMapKey).toBe(MAP_2);
  });

  it("follows the map the day's settings select among several", () => {
    const wide = "１日目マップ";
    const spaced = "1日目 マップ";
    const event = (selectedMapKey: string | null) =>
      source({
        items: [shoppingItem("a")],
        maps: { [wide]: emptyMap(), [spaced]: emptyMap() },
        consistency: consistency({
          "1日目": daySettings({
            selectedMapKey,
            maps: {
              [wide]: visitContext({ assignments: { a: mapRef("h1", wide) } }),
            },
          }),
        }),
      });
    const shared = new Set([wide, spaced]);
    expect(buildSharedLayout(event(wide), shared).days["1日目"]).toEqual({
      selectedMapKey: wide,
      simpleHalls: [],
      assignments: { a: { kind: "map", mapKey: wide, hallId: "h1" } },
    });
    // No map is chosen: neither a map nor its assignments are named.
    expect(buildSharedLayout(event(null), shared).days["1日目"]).toEqual({
      selectedMapKey: null,
      simpleHalls: [],
      assignments: {},
    });
  });

  it("sends a day without settings with nothing chosen", () => {
    const result = buildSharedLayout(
      source({ items: [shoppingItem("a")], maps: { [MAP_1]: emptyMap() } }),
      new Set([MAP_1]),
    );
    expect(result).toEqual({
      days: {
        "1日目": { selectedMapKey: MAP_1, simpleHalls: [], assignments: {} },
      },
      skippedDays: [],
      problem: null,
    });
  });

  it("reports simple halls that do not fit and sends none of them", () => {
    const result = buildSharedLayout(
      source({
        items: [shoppingItem("a")],
        hallDefinitions: {
          "__mapless__:1日目": halls(MAP_LIMITS.hallsPerMap + 1),
        },
      }),
      new Set<string>(),
    );
    expect(result.problem).toBe(
      "「1日目」の簡易ホールが、共有できる範囲を超えています。",
    );
    expect(result.days["1日目"].simpleHalls).toEqual([]);
  });

  it("skips and reports days beyond ten and day keys over 40 characters", () => {
    const names = Array.from(
      { length: 11 },
      (_, index) => `day${String(index + 1).padStart(2, "0")}`,
    );
    const long = `a${"x".repeat(MAP_LIMITS.dayKeyMax)}`;
    const result = buildSharedLayout(
      source({
        items: [...names, long].map((eventDate, index) =>
          shoppingItem(`i${index}`, { eventDate }),
        ),
      }),
      new Set<string>(),
    );
    expect(Object.keys(result.days)).toEqual(names.slice(0, 10));
    expect(result.skippedDays).toEqual([long, "day11"]);
    expect(result.problem).toBeNull();
  });
});

describe("buildSharedRoute", () => {
  const items = [shoppingItem("a"), shoppingItem("b"), shoppingItem("c")];
  const h1 = { hall: mapRef("h1"), priority: "priority" as const };

  it("sends the execute list, the hall order and the visit lists of the day", () => {
    const event = source({
      items,
      maps: { [MAP_1]: emptyMap() },
      executeModeItems: {
        "1日目": ["b", "gone", "a"],
        // The same day under another spelling.
        "1日目　": ["a", "c"],
        "2日目": ["z"],
      },
      consistency: consistency({
        "1日目": daySettings({
          maps: {
            [MAP_1]: visitContext({
              hallOrder: [
                h1,
                { hall: simpleRef("s1"), priority: "none" },
                // A map the room may not hold: still named.
                { hall: mapRef("x1", "別マップ"), priority: "none" },
                { hall: null, priority: "highest" },
              ],
              hallVisitLists: [
                { group: h1, itemIds: ["a", "gone", "b"], legacyHallId: "old" },
                { group: { hall: null, priority: "none" }, itemIds: ["gone"] },
              ],
            }),
          },
          mapless: visitContext({
            hallOrder: [{ hall: null, priority: "none" }],
          }),
        }),
      }),
    });
    const expected = {
      dayKey: "1日目",
      itemIds: ["b", "a", "c"],
      hallOrder: [
        {
          hall: { kind: "map", mapKey: MAP_1, hallId: "h1" },
          priority: "priority",
        },
        { hall: { kind: "simple", hallId: "s1" }, priority: "none" },
        {
          hall: { kind: "map", mapKey: "別マップ", hallId: "x1" },
          priority: "none",
        },
        { hall: null, priority: "highest" },
      ],
      hallVisitLists: [
        {
          group: {
            hall: { kind: "map", mapKey: MAP_1, hallId: "h1" },
            priority: "priority",
          },
          itemIds: ["a", "b"],
        },
        { group: { hall: null, priority: "none" }, itemIds: [] },
      ],
    };
    expect(buildSharedRoute(event, "1日目")).toEqual(expected);
    // The day key is sent in its normal form.
    expect(buildSharedRoute(event, "　1日目 ")).toEqual(expected);
  });

  it("uses the settings without a map for a day that has no map", () => {
    const event = source({
      items,
      executeModeItems: { "1日目": ["a"] },
      consistency: consistency({
        "1日目": daySettings({
          maps: { [MAP_1]: visitContext({ hallOrder: [h1] }) },
          mapless: visitContext({
            hallOrder: [{ hall: simpleRef("s1"), priority: "highest" }],
          }),
        }),
      }),
    });
    expect(buildSharedRoute(event, "1日目")?.hallOrder).toEqual([
      { hall: { kind: "simple", hallId: "s1" }, priority: "highest" },
    ]);
  });

  it("sends an empty route for a day without an execute list or settings", () => {
    expect(buildSharedRoute(source({ items }), "3日目")).toEqual({
      dayKey: "3日目",
      itemIds: [],
      hallOrder: [],
      hallVisitLists: [],
    });
  });

  it("gives null for an execute list over 600 items", () => {
    const event = (count: number) =>
      source({
        items: ids(count).map((id) => shoppingItem(id)),
        executeModeItems: { "1日目": ids(count) },
      });
    expect(
      buildSharedRoute(event(MAP_LIMITS.routeItemIds), "1日目")?.itemIds,
    ).toHaveLength(MAP_LIMITS.routeItemIds);
    expect(
      buildSharedRoute(event(MAP_LIMITS.routeItemIds + 1), "1日目"),
    ).toBeNull();
  });

  it("counts only the items the event still has against the limit", () => {
    const event = source({
      items: [shoppingItem("a")],
      executeModeItems: { "1日目": ["a", ...ids(MAP_LIMITS.routeItemIds)] },
    });
    expect(buildSharedRoute(event, "1日目")?.itemIds).toEqual(["a"]);
  });

  it("gives null for a hall order or visit lists over 200 entries", () => {
    const group = (index: number) => ({
      hall: mapRef(`h${index}`),
      priority: "none" as const,
    });
    const event = (context: Partial<VisitContextV1>) =>
      source({
        items,
        maps: { [MAP_1]: emptyMap() },
        consistency: consistency({
          "1日目": daySettings({ maps: { [MAP_1]: visitContext(context) } }),
        }),
      });
    const order = (count: number) =>
      Array.from({ length: count }, (_, i) => group(i));
    const lists = (count: number) =>
      order(count).map((entry) => ({ group: entry, itemIds: [] }));
    expect(
      buildSharedRoute(event({ hallOrder: order(200) }), "1日目")?.hallOrder,
    ).toHaveLength(200);
    expect(
      buildSharedRoute(event({ hallOrder: order(201) }), "1日目"),
    ).toBeNull();
    expect(
      buildSharedRoute(event({ hallVisitLists: lists(200) }), "1日目")
        ?.hallVisitLists,
    ).toHaveLength(200);
    expect(
      buildSharedRoute(event({ hallVisitLists: lists(201) }), "1日目"),
    ).toBeNull();
  });

  it("gives null for a day key over 40 characters", () => {
    expect(
      buildSharedRoute(source({ items }), "d".repeat(MAP_LIMITS.dayKeyMax)),
    ).not.toBeNull();
    expect(
      buildSharedRoute(source({ items }), "d".repeat(MAP_LIMITS.dayKeyMax + 1)),
    ).toBeNull();
  });
});

describe("toLocalHallRef", () => {
  it("keeps a hall of a map as it is", () => {
    const ref = { kind: "map", mapKey: MAP_1, hallId: "h1" } as const;
    const local = toLocalHallRef(ref, {}, "1日目");
    expect(local).toEqual(ref);
    expect(local).not.toBe(ref);
  });

  it("names a simple hall with the day key this device stores it under", () => {
    expect(
      toLocalHallRef(
        { kind: "simple", hallId: "s1" },
        { "__mapless__:1日目　": [], "__mapless__:2日目": [], [MAP_1]: [] },
        "1日目",
      ),
    ).toEqual({ kind: "simple", dayKey: "1日目　", hallId: "s1" });
  });

  it("names a simple hall with the day itself when none is stored", () => {
    expect(
      toLocalHallRef(
        { kind: "simple", hallId: "s1" },
        { "__mapless__:2日目": [] },
        "　1日目 ",
      ),
    ).toEqual({ kind: "simple", dayKey: "1日目", hallId: "s1" });
  });

  it("names a simple hall with the day itself when two keys hold the day", () => {
    expect(
      toLocalHallRef(
        { kind: "simple", hallId: "s1" },
        { "__mapless__:1日目": [], "__mapless__:1日目 ": [] },
        "1日目 ",
      ),
    ).toEqual({ kind: "simple", dayKey: "1日目", hallId: "s1" });
  });
});

describe("selectShareableMaps", () => {
  const long = "長".repeat(MAP_LIMITS.mapKeyMax + 1);

  it("lists the maps a day uses first, then the others, each by name", () => {
    const result = selectShareableMaps(
      source({
        items: [
          shoppingItem("a", { eventDate: "1日目" }),
          shoppingItem("b", { eventDate: "2日目" }),
        ],
        maps: {
          会場全体: emptyMap(),
          [MAP_2]: emptyMap(),
          あ予備: emptyMap(),
          [MAP_1]: emptyMap(),
        },
        hallDefinitions: { [MAP_1]: [hall("h1")] },
      }),
    );
    expect(result).toEqual({
      mapKeys: [MAP_1, MAP_2, "あ予備", "会場全体"],
      excluded: [],
    });
  });

  it("counts a map as used through the selection of the day's settings", () => {
    const wide = "１日目マップ";
    const spaced = "1日目 マップ";
    const event = (selectedMapKey: string | null) =>
      source({
        items: [shoppingItem("a")],
        maps: { [spaced]: emptyMap(), [wide]: emptyMap(), "0予備": emptyMap() },
        consistency: consistency({ "1日目": daySettings({ selectedMapKey }) }),
      });
    expect(selectShareableMaps(event(wide)).mapKeys).toEqual([
      wide,
      "0予備",
      spaced,
    ]);
    // Nothing selected among two: no map of the day counts as used.
    expect(selectShareableMaps(event(null)).mapKeys).toEqual([
      "0予備",
      spaced,
      wide,
    ]);
  });

  it("leaves out a map whose name or halls do not fit, with the reason", () => {
    const result = selectShareableMaps(
      source({
        items: [shoppingItem("a")],
        maps: {
          [long]: emptyMap(),
          ホール過多: emptyMap(),
          ホール不正: emptyMap(),
          [MAP_1]: emptyMap(),
          "": emptyMap(),
        },
        hallDefinitions: {
          ホール過多: halls(MAP_LIMITS.hallsPerMap + 1),
          ホール不正: [hall("h1", { name: "n".repeat(101) })],
          [long]: halls(MAP_LIMITS.hallsPerMap + 1),
        },
      }),
    );
    expect(result).toEqual({
      mapKeys: [MAP_1],
      excluded: [
        { mapKey: "", problem: "name" },
        { mapKey: "ホール不正", problem: "halls" },
        { mapKey: "ホール過多", problem: "halls" },
        { mapKey: long, problem: "name" },
      ],
    });
  });

  it("leaves out a map a day uses when it does not fit", () => {
    const result = selectShareableMaps(
      source({
        items: [shoppingItem("a")],
        maps: { [MAP_1]: emptyMap(), あ予備: emptyMap() },
        hallDefinitions: { [MAP_1]: halls(MAP_LIMITS.hallsPerMap + 1) },
      }),
    );
    expect(result).toEqual({
      mapKeys: ["あ予備"],
      excluded: [{ mapKey: MAP_1, problem: "halls" }],
    });
  });

  it("accepts a name of exactly 40 characters and a map named like a built-in", () => {
    const exact = "k".repeat(MAP_LIMITS.mapKeyMax);
    const result = selectShareableMaps(
      source({ maps: { [exact]: emptyMap(), constructor: emptyMap() } }),
    );
    expect(result).toEqual({ mapKeys: ["constructor", exact], excluded: [] });
  });

  it("gives nothing for an event without maps", () => {
    expect(selectShareableMaps(source())).toEqual({
      mapKeys: [],
      excluded: [],
    });
  });
});

describe("mapShareProblemText", () => {
  it("names the map and the reason, with the numbers of the limits", () => {
    expect(mapShareProblemText("1日目マップ", "name")).toBe(
      "地図「1日目マップ」は共有していません（地図の名前が40文字を超えています）。",
    );
    expect(mapShareProblemText("A", "halls")).toBe(
      "地図「A」は共有していません（ホールの数（50件まで）または大きさが、共有できる範囲を超えています）。",
    );
    expect(mapShareProblemText("A", "size")).toBe(
      "地図「A」は共有していません（地図が大きすぎます（圧縮後で約3.6 MBまで））。",
    );
    expect(mapShareProblemText("A", "count")).toBe(
      "地図「A」は共有していません（1つの共有で配れる地図は6枚までです）。",
    );
  });

  it("has a text for each problem", () => {
    expect(Object.keys(MAP_SHARE_PROBLEM_TEXT).sort()).toEqual(
      ["count", "halls", "name", "size"].sort(),
    );
    for (const text of Object.values(MAP_SHARE_PROBLEM_TEXT))
      expect(text.length).toBeGreaterThan(0);
  });
});

describe("SharedHall", () => {
  it("has the same fields as a local hall", () => {
    const shared: SharedHall = hall("h1", { color: "#fff", blockNames: [] });
    expect(toLocalHalls([shared])).toEqual([shared]);
  });
});

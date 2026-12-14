import { describe, expect, it } from "vitest";
import type { ExternalMapLayoutChanges } from "../../../app/ports/ExternalMapLayoutPort";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import {
  createEventConsistency,
  createVisitContext,
  type HallGroupRef,
  type HallRef,
  type VisitContextV1,
} from "../../../types/consistency";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import {
  validateSnapshotReferences,
  validateSnapshotStructure,
} from "../../../utils/appBackup";
import {
  planExternalMapLayout,
  readExternalEventMapSource,
} from "./externalMapLayout";

const DAY1 = "1日目";
const DAY2 = "2日目";
const MAP1 = "1日目マップ";
const MAP2 = "2日目マップ";

const item = (id: string, patch: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  circle: id,
  title: "ユーザー登録",
  eventDate: DAY1,
  block: "A",
  number: id,
  price: 100,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "",
  ...patch,
});
const dayMap = (value: string, maxCol = 2): DayMapData => ({
  maxRow: 1,
  maxCol,
  blocks: [],
  mergedCells: [],
  cells: Array.from({ length: maxCol }, (_, index) => ({
    row: 1,
    col: index + 1,
    value: `${value}${index + 1}`,
    backgroundColor: null,
    borders: { top: null, right: null, bottom: null, left: null },
  })),
});
const hall = (
  id: string,
  name: string,
  blockNames: string[],
): HallDefinition => ({ id, name, vertices: [], blockNames });
const mapHall = (mapKey: string, hallId: string): HallRef => ({
  kind: "map",
  mapKey,
  hallId,
});
const group = (ref: HallRef | null): HallGroupRef => ({
  hall: ref,
  priority: "none",
});
const freeze = (value: object) => {
  for (const child of Object.values(value))
    if (child && typeof child === "object") freeze(child);
  Object.freeze(value);
};

const EAST = hall("east", "東", ["A"]);
const ANNEX = hall("annex", "別館", ["A"]);
const WEST = hall("west", "西", ["B"]);
const SOUTH = hall("south", "南", ["A"]);

/**
 * Day 1: item 1 (block A, east or annex) and item 2 (block B, west), with
 * this device's own order of the halls (west before east). Day 2: item 3.
 */
const snapshot = (): PersistenceSnapshot => {
  const source: PersistenceSnapshot = {
    eventLists: {
      event: [
        item("1"),
        item("2", { block: "B" }),
        item("3", { eventDate: DAY2 }),
      ],
      other: [item("9")],
    },
    eventMetadata: {},
    executeModeItems: { event: { [DAY1]: ["2", "1"] } },
    dayModes: { event: { [DAY1]: "execute", [DAY2]: "edit" } },
    mapData: {
      event: { [MAP1]: dayMap("A"), [MAP2]: dayMap("B") },
      other: { [MAP1]: dayMap("C") },
    },
    mapRotationSettings: {
      event: {
        [MAP1]: { initialAngle: 0, mapTabAngle: 45, focusModeAngle: 90 },
      },
    },
    mapViewportSettings: {
      event: {
        [MAP1]: { zoomLevel: 75, offsetX: 10, offsetY: 20 },
        [MAP2]: { zoomLevel: 50, offsetX: 1, offsetY: 2 },
      },
      other: { [MAP1]: { zoomLevel: 30, offsetX: 3, offsetY: 4 } },
    },
    routeSettings: {},
    hallRouteSettings: {},
    hallDefinitions: {
      event: { [MAP1]: [EAST, ANNEX, WEST], [MAP2]: [SOUTH] },
      other: { [MAP1]: [hall("far", "遠", ["A"])] },
    },
    eventConsistency: {
      event: {
        ...createEventConsistency(),
        days: {
          [DAY1]: {
            selectedMapKey: MAP1,
            mapless: null,
            maps: {
              [MAP1]: {
                assignments: { "1": mapHall(MAP1, "east") },
                hallOrder: [
                  group(mapHall(MAP1, "west")),
                  group(mapHall(MAP1, "east")),
                ],
                hallVisitLists: [
                  { group: group(mapHall(MAP1, "west")), itemIds: ["2"] },
                  { group: group(mapHall(MAP1, "east")), itemIds: ["1"] },
                ],
                route: null,
              },
            },
          },
          [DAY2]: {
            selectedMapKey: null,
            mapless: null,
            maps: { [MAP2]: createVisitContext() },
          },
        },
      },
      other: createEventConsistency(),
    },
  };
  // The saved maps are never to be changed: a write would throw here.
  for (const maps of Object.values(source.mapData))
    for (const map of Object.values(maps)) freeze(map as DayMapData);
  return source;
};
const eventMaps = (source: PersistenceSnapshot) =>
  source.mapData.event as Record<string, DayMapData>;
const eventHalls = (source: PersistenceSnapshot) =>
  source.hallDefinitions.event as Record<string, HallDefinition[]>;
const noErrors = (source: PersistenceSnapshot) =>
  expect([
    ...validateSnapshotStructure(source),
    ...validateSnapshotReferences(source),
  ]).toEqual([]);
const day1Context = (source: PersistenceSnapshot): VisitContextV1 =>
  source.eventConsistency.event.days[DAY1].maps[MAP1];
/** Every hall a visit context names, in any of its three lists. */
const namedHalls = (context: VisitContextV1): string[] => [
  ...Object.values(context.assignments).map((ref) => ref.hallId),
  ...context.hallOrder.flatMap((entry) =>
    entry.hall ? [entry.hall.hallId] : [],
  ),
  ...context.hallVisitLists.flatMap((list) =>
    list.group.hall ? [list.group.hall.hallId] : [],
  ),
];

describe("readExternalEventMapSource", () => {
  it("returns null for an event the snapshot does not have", () => {
    expect(readExternalEventMapSource(snapshot(), "missing")).toBeNull();
  });

  it("returns the saved objects of a known event", () => {
    const source = snapshot();
    const read = readExternalEventMapSource(source, "event");
    expect(read).not.toBeNull();
    expect(read?.items).toBe(source.eventLists.event);
    expect(read?.maps).toBe(source.mapData.event);
    expect(read?.maps[MAP1]).toBe(source.mapData.event[MAP1]);
    expect(read?.hallDefinitions).toBe(source.hallDefinitions.event);
    expect(read?.consistency).toBe(source.eventConsistency.event);
    expect(read?.executeModeItems).toBe(source.executeModeItems.event);
  });

  it("gives empty records for the stores an event has nothing in", () => {
    const read = readExternalEventMapSource(
      {
        eventLists: { bare: [] },
        mapData: {},
        hallDefinitions: {},
        eventConsistency: {},
        executeModeItems: {},
      },
      "bare",
    );
    expect(read).toEqual({
      items: [],
      maps: {},
      hallDefinitions: {},
      consistency: undefined,
      executeModeItems: {},
    });
  });
});

describe("planExternalMapLayout: maps and their halls", () => {
  it("puts a new map in place and keeps the IDs of its halls", () => {
    const source = snapshot();
    const before = structuredClone(source);
    const data = dayMap("N", 3);
    const halls = [
      hall("h-9f3a", "新館", ["A"]),
      { ...hall("7", "企業", ["企"]), color: "#ff0000" },
    ];
    const plan = planExternalMapLayout(source, "event", {
      maps: [{ mapKey: "3日目マップ", data, halls }],
      days: null,
    });

    expect(plan.skipCommit).toBeUndefined();
    expect(plan.confirmation).toBeUndefined();
    expect(plan.snapshot.mapData.event["3日目マップ"]).toEqual(data);
    expect(plan.snapshot.hallDefinitions.event["3日目マップ"]).toEqual(halls);
    expect(
      eventHalls(plan.snapshot)["3日目マップ"].map((entry) => entry.id),
    ).toEqual(["h-9f3a", "7"]);
    // The halls are copies: a later change of the received ones does not reach.
    expect(plan.snapshot.hallDefinitions.event["3日目マップ"][0]).not.toBe(
      halls[0],
    );
    // What the device already had is as it was.
    expect(plan.snapshot.mapData.event[MAP1]).toBe(source.mapData.event[MAP1]);
    expect(plan.snapshot.mapData.event[MAP2]).toBe(source.mapData.event[MAP2]);
    expect(plan.snapshot.hallDefinitions.event[MAP1]).toEqual(
      before.hallDefinitions.event[MAP1],
    );
    expect(plan.snapshot.eventConsistency.event).toEqual(
      before.eventConsistency.event,
    );
    expect(source).toEqual(before);
    noErrors(plan.snapshot);
  });

  it("keeps the position and the rotation of a replaced map whose range of cells is the same", () => {
    const source = snapshot();
    const before = structuredClone(source);
    const data = dayMap("X");
    const plan = planExternalMapLayout(source, "event", {
      maps: [{ mapKey: MAP1, data, halls: [EAST, ANNEX, WEST] }],
      days: null,
    });

    expect(plan.skipCommit).toBeUndefined();
    expect(plan.snapshot.mapData.event[MAP1]).toEqual(data);
    expect(eventMaps(plan.snapshot)[MAP1].cells[0].value).toBe("X1");
    expect(plan.snapshot.mapViewportSettings).toEqual(
      before.mapViewportSettings,
    );
    expect(plan.snapshot.mapRotationSettings).toEqual(
      before.mapRotationSettings,
    );
    noErrors(plan.snapshot);
  });

  it.each([
    { name: "maxCol", data: dayMap("X", 3) },
    { name: "maxRow", data: { ...dayMap("X"), maxRow: 2 } },
  ])(
    "removes the position of a replaced map whose $name changed, and keeps its rotation",
    ({ data }) => {
      const source = snapshot();
      const before = structuredClone(source);
      const plan = planExternalMapLayout(source, "event", {
        maps: [{ mapKey: MAP1, data, halls: [EAST, ANNEX, WEST] }],
        days: null,
      });

      expect(plan.snapshot.mapData.event[MAP1]).toEqual(data);
      expect(plan.snapshot.mapViewportSettings.event).toEqual({
        [MAP2]: before.mapViewportSettings.event[MAP2],
      });
      expect(plan.snapshot.mapViewportSettings.other).toEqual(
        before.mapViewportSettings.other,
      );
      expect(plan.snapshot.mapRotationSettings).toEqual(
        before.mapRotationSettings,
      );
      expect(source).toEqual(before);
      noErrors(plan.snapshot);
    },
  );

  it("replaces only the halls of a map the device has when no data comes with it", () => {
    const source = snapshot();
    const before = structuredClone(source);
    const halls = [EAST, ANNEX, WEST, hall("north", "北", ["C"])];
    const plan = planExternalMapLayout(source, "event", {
      maps: [{ mapKey: MAP1, data: null, halls }],
      days: null,
    });

    expect(plan.skipCommit).toBeUndefined();
    expect(plan.snapshot.hallDefinitions.event[MAP1]).toEqual(halls);
    expect(plan.snapshot.hallDefinitions.event[MAP2]).toEqual([SOUTH]);
    // No map was replaced: the whole store of the maps is the device's own.
    expect(plan.snapshot.mapData).toBe(source.mapData);
    expect(plan.snapshot.mapViewportSettings).toEqual(
      before.mapViewportSettings,
    );
    expect(plan.snapshot.mapRotationSettings).toEqual(
      before.mapRotationSettings,
    );
    noErrors(plan.snapshot);
  });

  it("ignores halls without data for a map the device does not have", () => {
    const source = snapshot();
    const plan = planExternalMapLayout(source, "event", {
      maps: [
        { mapKey: "3日目マップ", data: null, halls: [hall("x", "X", ["A"])] },
      ],
      days: null,
    });
    expect(plan.skipCommit).toBe(true);
    expect(plan.snapshot).toBe(source);
    expect(source.hallDefinitions.event).not.toHaveProperty("3日目マップ");
    expect(source.mapData.event).not.toHaveProperty("3日目マップ");
  });

  it("removes a hall that no longer exists from this device's own order and visit lists", () => {
    const source = snapshot();
    const plan = planExternalMapLayout(source, "event", {
      // The host removed "west".
      maps: [{ mapKey: MAP1, data: null, halls: [EAST, ANNEX] }],
      days: null,
    });

    expect(plan.skipCommit).toBeUndefined();
    expect(plan.confirmation).toBeUndefined();
    expect(plan.snapshot.hallDefinitions.event[MAP1]).toEqual([EAST, ANNEX]);
    const context = day1Context(plan.snapshot);
    expect(namedHalls(context)).not.toContain("west");
    // The hall that is still there keeps its place and its item.
    expect(context.assignments).toEqual({ "1": mapHall(MAP1, "east") });
    expect(context.hallOrder).toContainEqual(group(mapHall(MAP1, "east")));
    expect(
      context.hallVisitLists.find((list) => list.group.hall?.hallId === "east")
        ?.itemIds,
    ).toEqual(["1"]);
    // Every item of the execute list is still in exactly one visit list.
    expect(
      context.hallVisitLists.flatMap((list) => list.itemIds).sort(),
    ).toEqual(["1", "2"]);
    expect(plan.snapshot.executeModeItems).toEqual(source.executeModeItems);
    noErrors(plan.snapshot);
  });
});

describe("planExternalMapLayout: the settings of days", () => {
  const dayChanges = (
    days: NonNullable<ExternalMapLayoutChanges["days"]>,
  ): ExternalMapLayoutChanges => ({ maps: [], days });

  it("replaces the map of the day", () => {
    const source = snapshot();
    const plan = planExternalMapLayout(
      source,
      "event",
      dayChanges([
        { day: DAY1, selectedMapKey: null, simpleHalls: [], assignments: [] },
        { day: DAY2, selectedMapKey: MAP2, simpleHalls: [], assignments: [] },
      ]),
    );
    expect(plan.skipCommit).toBeUndefined();
    expect(plan.snapshot.eventConsistency.event.days[DAY1].selectedMapKey).toBe(
      null,
    );
    expect(plan.snapshot.eventConsistency.event.days[DAY2].selectedMapKey).toBe(
      MAP2,
    );
    noErrors(plan.snapshot);
  });

  it("does not keep a map of the day that the device does not have", () => {
    const plan = planExternalMapLayout(
      snapshot(),
      "event",
      dayChanges([
        {
          day: DAY1,
          selectedMapKey: "1日目 マップ",
          simpleHalls: [],
          assignments: [{ itemId: "1", hall: mapHall(MAP1, "east") }],
        },
      ]),
    );
    expect(plan.snapshot.eventConsistency.event.days[DAY1].selectedMapKey).toBe(
      null,
    );
    noErrors(plan.snapshot);
  });

  it("stores the simple halls of a day under its mapless key, with their IDs", () => {
    const source = snapshot();
    const simpleHalls = [
      hall("s-1", "簡易ホール", ["A"]),
      hall("s-2", "外", []),
    ];
    const plan = planExternalMapLayout(
      source,
      "event",
      dayChanges([
        { day: DAY2, selectedMapKey: null, simpleHalls, assignments: [] },
      ]),
    );
    expect(plan.snapshot.hallDefinitions.event[`__mapless__:${DAY2}`]).toEqual(
      simpleHalls,
    );
    expect(plan.snapshot.hallDefinitions.event[MAP1]).toEqual([
      EAST,
      ANNEX,
      WEST,
    ]);
    expect(plan.snapshot.hallDefinitions.event[MAP2]).toEqual([SOUTH]);
    expect(plan.snapshot.hallDefinitions.other).toEqual(
      source.hallDefinitions.other,
    );
    noErrors(plan.snapshot);
  });

  it("replaces the simple halls a day already has, and does not create a key for none", () => {
    const source = snapshot();
    source.hallDefinitions.event[`__mapless__:${DAY2}`] = [
      hall("old", "旧", ["A"]),
    ];
    const plan = planExternalMapLayout(
      source,
      "event",
      dayChanges([
        { day: DAY1, selectedMapKey: MAP1, simpleHalls: [], assignments: [] },
        {
          day: DAY2,
          selectedMapKey: null,
          simpleHalls: [hall("new", "新", ["A"])],
          assignments: [],
        },
      ]),
    );
    expect(plan.snapshot.hallDefinitions.event[`__mapless__:${DAY2}`]).toEqual([
      hall("new", "新", ["A"]),
    ]);
    expect(plan.snapshot.hallDefinitions.event).not.toHaveProperty(
      `__mapless__:${DAY1}`,
    );
    noErrors(plan.snapshot);
  });

  it("replaces the halls chosen for the items of the day", () => {
    const source = snapshot();
    const plan = planExternalMapLayout(
      source,
      "event",
      dayChanges([
        {
          day: DAY1,
          selectedMapKey: MAP1,
          simpleHalls: [],
          assignments: [
            { itemId: "1", hall: mapHall(MAP1, "annex") },
            // An item of another day and an unknown item are left out.
            { itemId: "3", hall: mapHall(MAP1, "east") },
            { itemId: "unknown", hall: mapHall(MAP1, "east") },
          ],
        },
        {
          day: DAY2,
          selectedMapKey: null,
          simpleHalls: [hall("s-1", "簡易ホール", ["A"])],
          assignments: [
            { itemId: "3", hall: { kind: "simple", hallId: "s-1" } },
          ],
        },
      ]),
    );

    expect(plan.confirmation).toBeUndefined();
    expect(day1Context(plan.snapshot).assignments).toEqual({
      "1": mapHall(MAP1, "annex"),
    });
    expect(
      plan.snapshot.eventConsistency.event.days[DAY2].maps[MAP2].assignments,
    ).toEqual({ "3": { kind: "simple", dayKey: DAY2, hallId: "s-1" } });
    noErrors(plan.snapshot);
  });

  it("removes a choice the sender no longer has", () => {
    const plan = planExternalMapLayout(
      snapshot(),
      "event",
      dayChanges([
        { day: DAY1, selectedMapKey: MAP1, simpleHalls: [], assignments: [] },
      ]),
    );
    expect(day1Context(plan.snapshot).assignments).toEqual({});
    noErrors(plan.snapshot);
  });

  it("keeps this device's own order of the halls, visit lists and execute list", () => {
    const source = snapshot();
    const before = structuredClone(source);
    const plan = planExternalMapLayout(
      source,
      "event",
      dayChanges([
        {
          day: DAY1,
          selectedMapKey: MAP1,
          simpleHalls: [],
          assignments: [{ itemId: "1", hall: mapHall(MAP1, "annex") }],
        },
      ]),
    );

    expect(plan.skipCommit).toBeUndefined();
    expect(plan.snapshot.executeModeItems).toEqual(before.executeModeItems);
    expect(plan.snapshot.dayModes).toEqual(before.dayModes);
    const context = day1Context(plan.snapshot);
    // West stays before east, as this device had put them; the hall the
    // item now belongs to is added by the app's own rules.
    const order = context.hallOrder.map((entry) => entry.hall?.hallId);
    expect(order.slice(0, 2)).toEqual(["west", "east"]);
    expect(order).toContain("annex");
    expect(context.hallVisitLists[0]).toEqual({
      group: group(mapHall(MAP1, "west")),
      itemIds: ["2"],
    });
    expect(
      context.hallVisitLists.find((list) => list.group.hall?.hallId === "annex")
        ?.itemIds,
    ).toEqual(["1"]);
    expect(source).toEqual(before);
    noErrors(plan.snapshot);
  });

  it("does not leave a choice of a hall that does not exist", () => {
    const plan = planExternalMapLayout(snapshot(), "event", {
      maps: [{ mapKey: MAP1, data: null, halls: [EAST, WEST] }],
      days: [
        {
          day: DAY1,
          selectedMapKey: MAP1,
          simpleHalls: [],
          assignments: [
            { itemId: "1", hall: mapHall(MAP1, "annex") },
            { itemId: "2", hall: mapHall(MAP1, "gone") },
          ],
        },
      ],
    });
    const context = day1Context(plan.snapshot);
    expect(namedHalls(context)).not.toContain("annex");
    expect(namedHalls(context)).not.toContain("gone");
    noErrors(plan.snapshot);
  });

  it("removes a simple hall that no longer exists from this device's own order and visit lists", () => {
    const source = snapshot();
    const simple: HallRef = { kind: "simple", dayKey: DAY2, hallId: "s-old" };
    source.hallDefinitions.event[`__mapless__:${DAY2}`] = [
      hall("s-old", "旧簡易", ["A"]),
    ];
    source.executeModeItems.event[DAY2] = ["3"];
    source.eventConsistency.event.days[DAY2].maps[MAP2] = {
      assignments: { "3": simple },
      hallOrder: [group(simple)],
      hallVisitLists: [{ group: group(simple), itemIds: ["3"] }],
      route: null,
    };
    noErrors(source);

    const plan = planExternalMapLayout(
      source,
      "event",
      dayChanges([
        { day: DAY2, selectedMapKey: MAP2, simpleHalls: [], assignments: [] },
      ]),
    );
    expect(plan.skipCommit).toBeUndefined();
    expect(plan.snapshot.hallDefinitions.event[`__mapless__:${DAY2}`]).toEqual(
      [],
    );
    const context = plan.snapshot.eventConsistency.event.days[DAY2].maps[MAP2];
    expect(namedHalls(context)).not.toContain("s-old");
    // The item is still visited, now in the hall of the map.
    expect(context.hallVisitLists.flatMap((list) => list.itemIds)).toEqual([
      "3",
    ]);
    expect(plan.snapshot.executeModeItems.event[DAY2]).toEqual(["3"]);
    noErrors(plan.snapshot);
  });

  // A choice of a hall the device does not hold is dropped before the
  // settings are compared: the same settings give nothing to save.
  it("has nothing to commit when a choice it cannot keep arrives again", () => {
    const received = dayChanges([
      {
        day: DAY1,
        selectedMapKey: MAP1,
        simpleHalls: [],
        assignments: [
          { itemId: "1", hall: mapHall(MAP1, "east") },
          { itemId: "2", hall: mapHall(MAP1, "gone") },
        ],
      },
    ]);
    const first = planExternalMapLayout(snapshot(), "event", received);
    expect(day1Context(first.snapshot).assignments).toEqual({
      "1": mapHall(MAP1, "east"),
    });
    const second = planExternalMapLayout(first.snapshot, "event", received);
    expect(second.snapshot.eventConsistency).toEqual(
      first.snapshot.eventConsistency,
    );
    expect(second.skipCommit).toBe(true);
  });

  it("leaves every day as it is when no settings of days come", () => {
    const source = snapshot();
    const before = structuredClone(source);
    const plan = planExternalMapLayout(source, "event", {
      maps: [
        { mapKey: MAP1, data: dayMap("X"), halls: [EAST, ANNEX, WEST] },
        { mapKey: "3日目マップ", data: dayMap("N"), halls: [] },
      ],
      days: null,
    });
    expect(plan.skipCommit).toBeUndefined();
    expect(plan.snapshot.eventConsistency).toEqual(before.eventConsistency);
    expect(plan.snapshot.hallDefinitions).toEqual(before.hallDefinitions);
    expect(plan.snapshot.executeModeItems).toEqual(before.executeModeItems);
  });
});

describe("planExternalMapLayout: what it leaves alone", () => {
  const changes = (): ExternalMapLayoutChanges => ({
    maps: [
      { mapKey: MAP1, data: dayMap("X", 3), halls: [EAST, ANNEX] },
      {
        mapKey: "3日目マップ",
        data: dayMap("N"),
        halls: [hall("n", "北", [])],
      },
    ],
    days: [
      {
        day: DAY1,
        selectedMapKey: MAP1,
        simpleHalls: [hall("s-1", "簡易ホール", ["B"])],
        assignments: [{ itemId: "1", hall: mapHall(MAP1, "annex") }],
      },
      { day: DAY2, selectedMapKey: MAP2, simpleHalls: [], assignments: [] },
    ],
  });

  it("changes nothing for an event the snapshot does not have", () => {
    const source = snapshot();
    const before = structuredClone(source);
    const plan = planExternalMapLayout(source, "missing", changes());
    expect(plan).toEqual({ snapshot: source, skipCommit: true });
    expect(plan.snapshot).toBe(source);
    expect(source).toEqual(before);
  });

  it("changes nothing when nothing is received", () => {
    const source = snapshot();
    const plan = planExternalMapLayout(source, "event", {
      maps: [],
      days: null,
    });
    expect(plan.skipCommit).toBe(true);
    expect(plan.snapshot).toBe(source);
  });

  it("does not touch other events or stores it has nothing to do with", () => {
    const source = snapshot();
    const before = structuredClone(source);
    const received = changes();
    const plan = planExternalMapLayout(source, "event", received);

    expect(plan.skipCommit).toBeUndefined();
    expect(source).toEqual(before);
    // The maps that were not replaced are the device's own objects.
    expect(plan.snapshot.mapData.other).toBe(source.mapData.other);
    expect(plan.snapshot.mapData.event[MAP2]).toBe(source.mapData.event[MAP2]);
    expect(plan.snapshot.mapData.event[MAP1]).toEqual(received.maps[0].data);
    for (const store of [
      "eventLists",
      "eventMetadata",
      "executeModeItems",
      "dayModes",
      "mapRotationSettings",
      "routeSettings",
      "hallRouteSettings",
    ] as const)
      expect(plan.snapshot[store]).toEqual(before[store]);
    expect(plan.snapshot.hallDefinitions.other).toEqual(
      before.hallDefinitions.other,
    );
    expect(plan.snapshot.mapViewportSettings.other).toEqual(
      before.mapViewportSettings.other,
    );
    expect(plan.snapshot.eventConsistency.other).toEqual(
      before.eventConsistency.other,
    );
    noErrors(plan.snapshot);
  });

  it("has nothing to commit when the same halls and settings arrive again", () => {
    const first = planExternalMapLayout(snapshot(), "event", changes());
    expect(first.skipCommit).toBeUndefined();
    noErrors(first.snapshot);
    // A map whose content is already held arrives without its data.
    const again: ExternalMapLayoutChanges = {
      maps: changes().maps.map((map) => ({ ...map, data: null })),
      days: changes().days,
    };
    const second = planExternalMapLayout(first.snapshot, "event", again);
    expect(second.skipCommit).toBe(true);
    expect(second.snapshot).toBe(first.snapshot);
  });

  // The content of a map is not compared here. The caller hands the data
  // over only when the content differs (it compares the hashes), and null
  // otherwise; data that is handed over is saved.
  it("saves a map that arrives with its data, also when it is handed over again", () => {
    const first = planExternalMapLayout(snapshot(), "event", changes());
    const second = planExternalMapLayout(first.snapshot, "event", changes());
    expect(second.skipCommit).toBeUndefined();
    expect(second.snapshot.mapData).toEqual(first.snapshot.mapData);
    expect(second.snapshot.hallDefinitions).toEqual(
      first.snapshot.hallDefinitions,
    );
    expect(second.snapshot.eventConsistency).toEqual(
      first.snapshot.eventConsistency,
    );
  });

  it("writes what was received as it is when a day is stored twice", () => {
    const source = snapshot();
    // Two stored keys for the simple halls of one day: no edit rule applies.
    source.hallDefinitions.event[`__mapless__:${DAY1}`] = [];
    // The second key ends with a full-width space (U+3000).
    const wideSpace = String.fromCharCode(0x3000);
    source.hallDefinitions.event[`__mapless__:${DAY1}${wideSpace}`] = [];
    const data = dayMap("X", 3);
    const plan = planExternalMapLayout(source, "event", {
      maps: [{ mapKey: MAP1, data, halls: [EAST, ANNEX] }],
      days: [
        {
          day: DAY1,
          selectedMapKey: null,
          simpleHalls: [hall("s-1", "簡易ホール", ["B"])],
          assignments: [],
        },
      ],
    });

    expect(plan.skipCommit).toBeUndefined();
    expect(plan.snapshot.mapData.event[MAP1]).toEqual(data);
    expect(plan.snapshot.hallDefinitions.event[MAP1]).toEqual([EAST, ANNEX]);
    expect(plan.snapshot.mapViewportSettings.event).not.toHaveProperty(MAP1);
    // The day stored twice is left as it is.
    expect(plan.snapshot.eventConsistency.event.days[DAY1].selectedMapKey).toBe(
      MAP1,
    );
    expect(plan.snapshot.hallDefinitions.event[`__mapless__:${DAY1}`]).toEqual(
      [],
    );
    expect(namedHalls(day1Context(plan.snapshot))).not.toContain("west");
  });
});

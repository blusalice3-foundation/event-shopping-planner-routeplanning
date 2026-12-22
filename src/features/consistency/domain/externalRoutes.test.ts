import { describe, expect, it } from "vitest";
import type { ExternalHallRef } from "../../../app/ports/ExternalMapLayoutPort";
import type {
  ExternalHallGroup,
  ExternalRouteChange,
  ExternalRouteItemChange,
} from "../../../app/ports/ExternalRoutePort";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import {
  createEventConsistency,
  createVisitContext,
  type VisitContextV1,
} from "../../../types/consistency";
import type { ShoppingItem } from "../../../types/item";
import {
  getMaplessKey,
  type DayMapData,
  type HallDefinition,
} from "../../../types/map";
import {
  validateSnapshotReferences,
  validateSnapshotStructure,
} from "../../../utils/appBackup";
import { describePlace } from "../../sharing/domain/placeSlots";
import {
  planExternalRouteItems,
  planExternalRoutes,
  readExternalRoutePlaces,
} from "./externalRoutes";

const DAY1 = "1日目";
const DAY2 = "2日目";
const DAY3 = "3日目";
const MAP1 = "1日目マップ";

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
const dayMap = (): DayMapData => ({
  maxRow: 1,
  maxCol: 2,
  blocks: [],
  mergedCells: [],
  cells: [1, 2].map((col) => ({
    row: 1,
    col,
    value: `A${col}`,
    backgroundColor: null,
    borders: { top: null, right: null, bottom: null, left: null },
  })),
});
const hall = (
  id: string,
  name: string,
  blockNames: string[],
): HallDefinition => ({ id, name, vertices: [], blockNames });
const mapHall = (hallId: string): ExternalHallRef => ({
  kind: "map",
  mapKey: MAP1,
  hallId,
});
const group = (ref: ExternalHallRef | null): ExternalHallGroup => ({
  hall: ref,
  priority: "none",
});

/**
 * Day 1 uses a map with the halls east (block A) and west (block B); day 2
 * has no map and one simple hall; day 3 has no item in the execute list.
 */
const snapshot = (): PersistenceSnapshot => ({
  eventLists: {
    event: [
      item("1"),
      item("2", { block: "B" }),
      item("3"),
      item("4", { eventDate: DAY2 }),
      item("5", { eventDate: DAY2 }),
      item("6", { eventDate: DAY3 }),
    ],
    other: [item("9")],
  },
  eventMetadata: {},
  executeModeItems: {
    event: { [DAY1]: ["1"], [DAY2]: [] },
    other: { [DAY1]: ["9"] },
  },
  dayModes: { event: { [DAY1]: "edit", [DAY2]: "execute" } },
  mapData: { event: { [MAP1]: dayMap() } },
  mapRotationSettings: {},
  mapViewportSettings: {},
  routeSettings: {},
  hallRouteSettings: {},
  hallDefinitions: {
    event: {
      [MAP1]: [hall("east", "東", ["A"]), hall("west", "西", ["B"])],
      [getMaplessKey(DAY2)]: [hall("s1", "簡易", ["A"])],
    },
  },
  eventConsistency: {
    event: {
      ...createEventConsistency(),
      days: {
        [DAY1]: {
          selectedMapKey: MAP1,
          mapless: null,
          maps: { [MAP1]: createVisitContext() },
        },
      },
    },
    other: createEventConsistency(),
  },
});
const change = (patch: Partial<ExternalRouteChange>): ExternalRouteChange => ({
  day: DAY1,
  executeItemIds: [],
  hallOrder: [],
  hallVisitLists: [],
  ...patch,
});
const plan = (
  changes: readonly ExternalRouteChange[],
  source: PersistenceSnapshot = snapshot(),
) => planExternalRoutes(structuredClone(source), "event", changes);
const noErrors = (source: PersistenceSnapshot) =>
  expect([
    ...validateSnapshotStructure(source),
    ...validateSnapshotReferences(source),
  ]).toEqual([]);
const day1Context = (source: PersistenceSnapshot): VisitContextV1 =>
  source.eventConsistency.event.days[DAY1].maps[MAP1];
const hallIds = (context: VisitContextV1): string[] =>
  context.hallOrder.flatMap((entry) => (entry.hall ? [entry.hall.hallId] : []));

describe("planExternalRoutes", () => {
  it("replaces the execute list of the day, in the received order", () => {
    const result = plan([change({ executeItemIds: ["3", "2", "1"] })]);
    expect(result.skipCommit).toBeFalsy();
    expect(result.snapshot.executeModeItems.event[DAY1]).toEqual([
      "3",
      "2",
      "1",
    ]);
    noErrors(result.snapshot);
  });

  it("puts the halls into the context the day uses, in the received order", () => {
    const result = plan([
      change({
        executeItemIds: ["2", "1"],
        hallOrder: [group(mapHall("west")), group(mapHall("east"))],
      }),
    ]);
    expect(hallIds(day1Context(result.snapshot))).toEqual(["west", "east"]);
    noErrors(result.snapshot);
  });

  it("leaves out items the event does not hold and items of another day", () => {
    const result = plan([
      change({
        executeItemIds: ["gone", "2", "4", "1", "2"],
        hallVisitLists: [
          { group: group(mapHall("east")), itemIds: ["gone", "1", "4"] },
        ],
      }),
    ]);
    expect(result.snapshot.executeModeItems.event[DAY1]).toEqual(["2", "1"]);
    const listed = day1Context(result.snapshot).hallVisitLists.flatMap(
      (list) => list.itemIds,
    );
    expect(listed).not.toContain("gone");
    expect(listed).not.toContain("4");
    noErrors(result.snapshot);
  });

  it("leaves out halls this device does not have", () => {
    const result = plan([
      change({
        executeItemIds: ["1"],
        hallOrder: [
          group(mapHall("unknown")),
          group(mapHall("west")),
          group({ kind: "map", mapKey: "別の地図", hallId: "east" }),
        ],
        hallVisitLists: [{ group: group(mapHall("unknown")), itemIds: ["1"] }],
      }),
    ]);
    const context = day1Context(result.snapshot);
    expect(hallIds(context)).not.toContain("unknown");
    expect(hallIds(context)).toContain("west");
    expect(
      context.hallVisitLists.some(
        (list) => list.group.hall?.hallId === "unknown",
      ),
    ).toBe(false);
    noErrors(result.snapshot);
  });

  it("writes a day without a map into the context without a map", () => {
    const result = plan([
      change({
        day: DAY2,
        executeItemIds: ["5", "4"],
        hallOrder: [group({ kind: "simple", hallId: "s1" })],
      }),
    ]);
    expect(result.snapshot.executeModeItems.event[DAY2]).toEqual(["5", "4"]);
    const context = result.snapshot.eventConsistency.event.days[DAY2].mapless;
    expect(context?.hallOrder[0]?.hall).toEqual({
      kind: "simple",
      dayKey: DAY2,
      hallId: "s1",
    });
    noErrors(result.snapshot);
  });

  it("brings in several days with one plan", () => {
    const result = plan([
      change({ executeItemIds: ["2"] }),
      change({ day: DAY2, executeItemIds: ["4"] }),
      change({ day: DAY3, executeItemIds: ["6"] }),
    ]);
    expect(result.snapshot.executeModeItems.event).toMatchObject({
      [DAY1]: ["2"],
      [DAY2]: ["4"],
      [DAY3]: ["6"],
    });
    noErrors(result.snapshot);
  });

  it("does not change the mode of a day, nor another event", () => {
    const source = snapshot();
    const result = plan(
      [
        change({ executeItemIds: ["2"] }),
        change({ day: DAY3, executeItemIds: ["6"] }),
      ],
      source,
    );
    expect(result.snapshot.dayModes.event[DAY1]).toBe("edit");
    expect(result.snapshot.dayModes.event[DAY2]).toBe("execute");
    expect(result.snapshot.dayModes.event[DAY3]).not.toBe("execute");
    expect(result.snapshot.executeModeItems.other).toEqual(
      source.executeModeItems.other,
    );
    expect(result.snapshot.eventLists).toEqual(source.eventLists);
    expect(result.snapshot.mapData).toEqual(source.mapData);
  });

  it("brings in only the list while the map of the day has to be chosen", () => {
    const source = snapshot();
    // Two maps of the same day and none chosen.
    source.mapData.event = {
      [MAP1]: dayMap(),
      "1日目マップ2": dayMap(),
    };
    source.eventConsistency.event.days[DAY1].selectedMapKey = null;
    const result = plan(
      [
        change({
          executeItemIds: ["2", "1"],
          hallOrder: [group(mapHall("west")), group(mapHall("east"))],
        }),
      ],
      source,
    );
    expect(result.snapshot.executeModeItems.event[DAY1]).toEqual(["2", "1"]);
  });

  it("commits nothing when the event already holds the route", () => {
    const first = plan([change({ executeItemIds: ["2", "1"] })]);
    const again = planExternalRoutes(structuredClone(first.snapshot), "event", [
      {
        day: DAY1,
        executeItemIds: ["2", "1"],
        hallOrder: day1Context(first.snapshot).hallOrder.map((entry) => ({
          hall:
            entry.hall?.kind === "map"
              ? mapHall(entry.hall.hallId)
              : entry.hall
                ? { kind: "simple" as const, hallId: entry.hall.hallId }
                : null,
          priority: entry.priority,
        })),
        hallVisitLists: day1Context(first.snapshot).hallVisitLists.map(
          (list) => ({
            group: {
              hall:
                list.group.hall?.kind === "map"
                  ? mapHall(list.group.hall.hallId)
                  : null,
              priority: list.group.priority,
            },
            itemIds: [...list.itemIds],
          }),
        ),
      },
    ]);
    expect(again.skipCommit).toBe(true);
  });

  it("commits nothing for an event the device does not have, or without a change", () => {
    expect(
      planExternalRoutes(snapshot(), "missing", [change({})]).skipCommit,
    ).toBe(true);
    expect(planExternalRoutes(snapshot(), "event", []).skipCommit).toBe(true);
  });
});

describe("planExternalRouteItems", () => {
  /** A space the app reads as none when it compares days. */
  const WIDE_SPACE = String.fromCharCode(0x3000);
  /** Day 1 with more items: 7 shares the space of 1, 8 is of the west hall. */
  const wide = (execute: string[]): PersistenceSnapshot => {
    const source = snapshot();
    source.eventLists.event.push(
      item("7", { number: "1" }),
      item("8", { block: "B" }),
    );
    source.executeModeItems.event[DAY1] = execute;
    return source;
  };
  const hallOrder = (source: PersistenceSnapshot, ...ids: string[]) => {
    day1Context(source).hallOrder = ids.map((hallId) => ({
      hall: { kind: "map", mapKey: MAP1, hallId },
      priority: "none",
    }));
    return source;
  };
  const run = (
    changes: readonly ExternalRouteItemChange[],
    source: PersistenceSnapshot = snapshot(),
    day = DAY1,
  ) => planExternalRouteItems(structuredClone(source), "event", day, changes);
  const list = (result: ReturnType<typeof run>, day = DAY1): string[] =>
    result.plan.snapshot.executeModeItems.event[day];
  const add = (itemId: string): ExternalRouteItemChange => ({
    kind: "add",
    itemId,
  });
  const remove = (itemId: string): ExternalRouteItemChange => ({
    kind: "remove",
    itemId,
  });
  const place = (
    itemId: string,
    position: "before" | "after",
    referenceItemId: string,
  ): ExternalRouteItemChange => ({
    kind: "place",
    itemId,
    referenceItemId,
    position,
  });

  describe("an item that comes in", () => {
    it("goes after the last item of its hall and priority", () => {
      const result = run([add("3")], wide(["1", "2"]));
      expect(result.outcomes).toEqual(["moved"]);
      expect(result.plan.skipCommit).toBeFalsy();
      expect(list(result)).toEqual(["1", "3", "2"]);
      noErrors(result.plan.snapshot);
    });

    it("goes where the order of the halls puts its hall when the list holds none of it", () => {
      const eastFirst = run([add("1")], hallOrder(wide(["2"]), "east", "west"));
      expect(list(eastFirst)).toEqual(["1", "2"]);
      const westFirst = run([add("1")], hallOrder(wide(["2"]), "west", "east"));
      expect(list(westFirst)).toEqual(["2", "1"]);
      noErrors(eastFirst.plan.snapshot);
      noErrors(westFirst.plan.snapshot);
    });

    it("joins the items of its space that the list holds", () => {
      const result = run([add("7")], wide(["1", "3", "2"]));
      expect(result.outcomes).toEqual(["moved"]);
      expect(list(result)).toEqual(["1", "7", "3", "2"]);
      noErrors(result.plan.snapshot);
    });

    it("does not take the other items of its space along", () => {
      const result = run([add("1")], wide(["2"]));
      expect(list(result)).not.toContain("7");
    });

    it("is named by the list of its hall afterwards, as after an edit", () => {
      const result = run([add("3")], wide(["1", "2"]));
      const listed = day1Context(result.plan.snapshot).hallVisitLists.flatMap(
        (entry) => entry.itemIds,
      );
      expect(listed).toContain("3");
    });

    it("commits nothing when the list holds it already", () => {
      const result = run([add("1")]);
      expect(result.outcomes).toEqual(["unchanged"]);
      expect(result.plan.skipCommit).toBe(true);
    });

    it("is refused when the event does not hold it, or it is of another day", () => {
      const result = run([add("gone"), add("4")]);
      expect(result.outcomes).toEqual(["refused", "refused"]);
      expect(result.plan.skipCommit).toBe(true);
    });

    it("starts the list of a day that has none, with or without a map", () => {
      const third = run([add("6")], snapshot(), DAY3);
      expect(third.outcomes).toEqual(["moved"]);
      expect(list(third, DAY3)).toEqual(["6"]);
      noErrors(third.plan.snapshot);
      const second = run([add("5"), add("4")], snapshot(), DAY2);
      expect(second.outcomes).toEqual(["moved", "moved"]);
      expect([...list(second, DAY2)].sort()).toEqual(["4", "5"]);
      noErrors(second.plan.snapshot);
    });

    it("comes in while the map of the day has to be chosen", () => {
      const source = wide(["1"]);
      source.mapData.event = { [MAP1]: dayMap(), "1日目マップ2": dayMap() };
      source.eventConsistency.event.days[DAY1].selectedMapKey = null;
      const result = run([add("2")], source);
      expect(result.outcomes).toEqual(["moved"]);
      expect([...list(result)].sort()).toEqual(["1", "2"]);
    });
  });

  describe("an item that goes out", () => {
    it("leaves alone, and the rest keeps its order", () => {
      const result = run([remove("3")], wide(["1", "3", "2"]));
      expect(result.outcomes).toEqual(["moved"]);
      expect(list(result)).toEqual(["1", "2"]);
      noErrors(result.plan.snapshot);
    });

    it("leaves the place of its space to the items that stay", () => {
      // 1 leads its space; 7 stays, at the place the space had.
      const result = run([remove("1")], wide(["1", "3", "7", "2"]));
      expect(list(result)).toEqual(["7", "3", "2"]);
      noErrors(result.plan.snapshot);
    });

    it("is not named by a list of a hall afterwards", () => {
      const first = run([add("3")], wide(["1", "2"]));
      const result = run([remove("3")], first.plan.snapshot);
      const listed = day1Context(result.plan.snapshot).hallVisitLists.flatMap(
        (entry) => entry.itemIds,
      );
      expect(listed).not.toContain("3");
      noErrors(result.plan.snapshot);
    });

    it("commits nothing when the list does not hold it", () => {
      const result = run([remove("2"), remove("gone")]);
      expect(result.outcomes).toEqual(["unchanged", "unchanged"]);
      expect(result.plan.skipCommit).toBe(true);
    });
  });

  describe("an item that is put at a place", () => {
    it("moves before or after an item of its hall and priority", () => {
      const before = run([place("3", "before", "1")], wide(["1", "3", "2"]));
      expect(before.outcomes).toEqual(["moved"]);
      expect(list(before)).toEqual(["3", "1", "2"]);
      const after = run([place("1", "after", "3")], wide(["1", "3", "2"]));
      expect(after.outcomes).toEqual(["moved"]);
      expect(list(after)).toEqual(["3", "1", "2"]);
      noErrors(before.plan.snapshot);
      noErrors(after.plan.snapshot);
    });

    it("is refused next to an item of another hall", () => {
      const result = run([place("3", "after", "2")], wide(["1", "3", "2"]));
      expect(result.outcomes).toEqual(["refused"]);
      expect(result.plan.skipCommit).toBe(true);
    });

    it("is refused when the list holds not both items", () => {
      const result = run(
        [
          place("3", "before", "1"),
          place("1", "before", "3"),
          place("1", "before", "1"),
          place("gone", "before", "1"),
        ],
        wide(["1", "2"]),
      );
      expect(result.outcomes).toEqual([
        "refused",
        "refused",
        "refused",
        "refused",
      ]);
      expect(result.plan.skipCommit).toBe(true);
    });

    it("commits nothing when the item is at that place already", () => {
      const result = run([place("3", "after", "1")], wide(["1", "3", "2"]));
      expect(result.outcomes).toEqual(["unchanged"]);
      expect(result.plan.skipCommit).toBe(true);
    });
  });

  describe("the execute list as its visits (readExternalRoutePlaces)", () => {
    const places = (source: PersistenceSnapshot, day = DAY1) => {
      const read = readExternalRoutePlaces(source, "event", day);
      if (!read) throw new Error("the day cannot be read");
      return read;
    };

    it("groups the items of a space, and tells hall and priority apart", () => {
      const source = wide(["1", "3", "7", "2", "8"]);
      (source.eventLists.event as ShoppingItem[])[2].priorityLevel = "priority";
      const read = places(source);
      expect(read.dayKey).toBe(DAY1);
      // The list as it is stored.
      expect(read.itemIds).toEqual(["1", "3", "7", "2", "8"]);
      // The visits as the lists and the map show them: group by group, not
      // in the stored order (the visit with a priority is stored second).
      expect(read.visits.map((visit) => [visit.space, visit.itemIds])).toEqual([
        ["A-1", ["1", "7"]],
        ["B-2", ["2"]],
        ["B-8", ["8"]],
        ["A-3", ["3"]],
      ]);
      const groups = read.visits.map((visit) => visit.group);
      // East, west, west, east with a priority.
      expect(new Set(groups).size).toBe(3);
      expect(groups[1]).toBe(groups[2]);
      expect(read.keys.get("6")).toBeUndefined();
      expect(read.mapName).toBe(MAP1);
      expect(read.mapData).toEqual(dayMap());
      // The halls as the lists of the app name them.
      expect(read.halls.map((entry) => entry.name)).toEqual(["東", "西"]);
      // Reading changes nothing.
      expect(source).toEqual(
        (() => {
          const same = wide(["1", "3", "7", "2", "8"]);
          (same.eventLists.event as ShoppingItem[])[2].priorityLevel =
            "priority";
          return same;
        })(),
      );
    });

    it("reads a day without a map, and an empty list", () => {
      const read = places(snapshot(), DAY2);
      expect(read.mapData).toBeNull();
      expect(read.mapName).toBeNull();
      expect(read.visits).toEqual([]);
      expect([...read.keys.keys()]).toEqual(["4", "5"]);
    });

    it("cannot tell an event that is not there, nor a day that is stored twice", () => {
      expect(readExternalRoutePlaces(snapshot(), "missing", DAY1)).toBeNull();
      const twice = wide(["1"]);
      twice.executeModeItems.event[`${DAY1}${WIDE_SPACE}`] = ["2"];
      expect(readExternalRoutePlaces(twice, "event", DAY1)).toBeNull();
    });

    it("offers exactly the places the planner accepts (SHR-DEC-101)", () => {
      // 3 is a visit of its own among the east hall's; 2 and 8 are west.
      const source = wide(["1", "7", "2", "3", "8"]);
      source.eventLists.event.push(item("10"), item("11", { block: "B" }));
      source.executeModeItems.event[DAY1] = [
        "1",
        "7",
        "10",
        "2",
        "3",
        "8",
        "11",
      ];
      const read = places(source);
      const model = describePlace(read.visits, read.keys, "3");
      expect(model.state).toBe("free");
      expect(model.rows.map((row) => [row.space, row.allowed])).toEqual([
        ["A-1", true],
        ["A-10", true],
        ["B-2", false],
        ["B-8", false],
        ["B-11", false],
      ]);
      // Before A-1, after A-1, after A-10: nowhere among the west hall's.
      expect(model.slots.map((slot) => slot.beforeRow)).toEqual([0, 1, 2]);
      // Stored among the west hall's, the item is shown at the end of the
      // east hall's: that is the slot it is in.
      expect(model.current).toBe(2);
      const orders = model.slots.map((slot) => {
        const result = run(
          [place("3", slot.position, slot.referenceItemId)],
          source,
        );
        expect(result.outcomes).toEqual(["moved"]);
        noErrors(result.plan.snapshot);
        return list(result).join(",");
      });
      expect(orders).toEqual([
        "3,1,7,10,2,8,11",
        "1,7,3,10,2,8,11",
        "1,7,10,3,2,8,11",
      ]);
      // The slot the item is in is named, and placing there changes nothing.
      const placed = structuredClone(source);
      placed.executeModeItems.event[DAY1] = [
        "1",
        "7",
        "3",
        "10",
        "2",
        "8",
        "11",
      ];
      const again = places(placed);
      const now = describePlace(again.visits, again.keys, "3");
      expect(now.current).toBe(1);
      const same = now.slots[1];
      expect(
        run([place("3", same.position, same.referenceItemId)], placed).outcomes,
      ).toEqual(["unchanged"]);
      // What is not offered is refused.
      expect(run([place("3", "after", "2")], source).outcomes).toEqual([
        "refused",
      ]);
    });

    it("gives no choice for an item that shares its space with one in the list", () => {
      const read = places(wide(["1", "7", "3"]));
      expect(describePlace(read.visits, read.keys, "7")).toMatchObject({
        state: "joined",
        joinedRow: 0,
        slots: [],
      });
      expect(describePlace(read.visits, read.keys, "8").state).toBe("absent");
    });
  });

  describe("an order that is asked for", () => {
    const order = (
      itemIds: string[],
      groupItemIds?: string[],
    ): ExternalRouteItemChange => ({
      kind: "order",
      itemIds,
      ...(groupItemIds ? { groupItemIds } : {}),
    });
    const shown = (result: ReturnType<typeof run>): string[][] =>
      readExternalRoutePlaces(result.plan.snapshot, "event", DAY1)!.visits.map(
        (visit) => visit.itemIds,
      );

    it("puts the named items into the order given, at the places they hold", () => {
      const result = run([order(["3", "1"])], wide(["1", "2", "3"]));
      expect(result.outcomes).toEqual(["moved"]);
      expect(list(result)).toEqual(["3", "2", "1"]);
      noErrors(result.plan.snapshot);
    });

    it("passes over what the list does not hold, and leaves what is not named", () => {
      const result = run(
        [order(["8", "3", "gone", "3", "1"])],
        wide(["1", "2", "3"]),
      );
      expect(result.outcomes).toEqual(["moved"]);
      expect(list(result)).toEqual(["3", "2", "1"]);
    });

    it("commits nothing when the list is in that order already", () => {
      const result = run([order(["1", "2", "3"])], wide(["1", "2", "3"]));
      expect(result.outcomes).toEqual(["unchanged"]);
      expect(result.plan.skipCommit).toBe(true);
    });

    it("orders the items that came in with the same plan", () => {
      const result = run(
        [add("3"), add("8"), order(["8", "2", "3", "1"])],
        hallOrder(wide(["1", "2"]), "east", "west"),
      );
      expect(result.outcomes).toEqual(["moved", "moved", "moved"]);
      expect(list(result)).toEqual(["8", "2", "3", "1"]);
      expect(shown(result)).toEqual([["3"], ["1"], ["8"], ["2"]]);
      noErrors(result.plan.snapshot);
    });

    it("does not touch the order of the halls when no group is named", () => {
      const result = run(
        [add("2"), order(["2", "1", "3"])],
        hallOrder(wide(["1", "3"]), "east"),
      );
      expect(hallIds(day1Context(result.plan.snapshot))).toEqual([
        "east",
        "west",
      ]);
      expect(shown(result)).toEqual([["1"], ["3"], ["2"]]);
    });

    it("puts the named groups into the order given, a new one too", () => {
      const result = run(
        [add("2"), order(["2", "3", "1"], ["2", "1"])],
        hallOrder(wide(["1", "3"]), "east"),
      );
      expect(result.outcomes).toEqual(["moved", "moved"]);
      expect(hallIds(day1Context(result.plan.snapshot))).toEqual([
        "west",
        "east",
      ]);
      expect(shown(result)).toEqual([["2"], ["3"], ["1"]]);
      noErrors(result.plan.snapshot);
    });

    it("changes the order of the halls alone", () => {
      const result = run(
        [order(["1", "2"], ["2", "1"])],
        hallOrder(wide(["1", "2"]), "east", "west"),
      );
      expect(result.outcomes).toEqual(["moved"]);
      expect(result.plan.skipCommit).toBeFalsy();
      expect(shown(result)).toEqual([["2"], ["1"]]);
      const same = run(
        [order(["1", "2"], ["1", "2"])],
        hallOrder(wide(["1", "2"]), "east", "west"),
      );
      expect(same.outcomes).toEqual(["unchanged"]);
      expect(same.plan.skipCommit).toBe(true);
    });
  });

  it("makes several changes one after the other, as one plan", () => {
    const result = run(
      [add("3"), place("3", "before", "1"), remove("2"), add("gone"), add("8")],
      wide(["1", "2"]),
    );
    expect(result.outcomes).toEqual([
      "moved",
      "moved",
      "moved",
      "refused",
      "moved",
    ]);
    expect(list(result)).toEqual(["3", "1", "8"]);
    noErrors(result.plan.snapshot);
  });

  it("commits nothing when the changes lead back to the list as it was", () => {
    const result = run([add("3"), remove("3")], wide(["1", "2"]));
    expect(result.outcomes).toEqual(["moved", "moved"]);
    expect(result.plan.skipCommit).toBe(true);
  });

  it("does not change the mode of a day, another day, the items, nor another event", () => {
    const source = wide(["1", "2"]);
    const result = run([add("3"), remove("2")], source);
    const next = result.plan.snapshot;
    expect(next.dayModes).toEqual(source.dayModes);
    expect(next.executeModeItems.event[DAY2]).toEqual([]);
    expect(next.executeModeItems.other).toEqual(source.executeModeItems.other);
    expect(next.eventLists).toEqual(source.eventLists);
    expect(next.mapData).toEqual(source.mapData);
    expect(next.hallDefinitions).toEqual(source.hallDefinitions);
  });

  it("takes the day as the event writes it", () => {
    const source = snapshot();
    // The same day, written with a space around it.
    source.eventLists.event = (source.eventLists.event as ShoppingItem[]).map(
      (entry) =>
        entry.eventDate === DAY3
          ? { ...entry, eventDate: `${WIDE_SPACE}${DAY3} ` }
          : entry,
    );
    const result = run([add("6")], source, DAY3);
    expect(result.outcomes).toEqual(["moved"]);
    expect(
      Object.values(result.plan.snapshot.executeModeItems.event).flat(),
    ).toContain("6");
  });

  it("waits while a day is stored twice", () => {
    const source = wide(["1"]);
    source.executeModeItems.event[`${DAY1}${WIDE_SPACE}`] = ["2"];
    const result = run([add("3"), remove("1")], source);
    expect(result.outcomes).toEqual(["later", "later"]);
    expect(result.plan.skipCommit).toBe(true);
    expect(result.plan.snapshot.executeModeItems).toEqual(
      source.executeModeItems,
    );
  });

  it("refuses everything for an event the device does not have, and nothing for no change", () => {
    const missing = planExternalRouteItems(snapshot(), "missing", DAY1, [
      add("1"),
    ]);
    expect(missing.outcomes).toEqual(["refused"]);
    expect(missing.plan.skipCommit).toBe(true);
    const none = planExternalRouteItems(snapshot(), "event", DAY1, []);
    expect(none.outcomes).toEqual([]);
    expect(none.plan.skipCommit).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import type { ExternalHallRef } from "../../../app/ports/ExternalMapLayoutPort";
import type {
  ExternalHallGroup,
  ExternalRouteChange,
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
import { planExternalRoutes } from "./externalRoutes";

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

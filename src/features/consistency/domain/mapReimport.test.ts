import { describe, expect, it } from "vitest";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import type { ShoppingItem } from "../../../types/item";
import {
  createDayConsistency,
  createEventConsistency,
  createVisitContext,
} from "../../../types/consistency";
import {
  DEFAULT_BLOCK_DETECTION_SETTINGS,
  type DayMapData,
} from "../../../types/map";
import type {
  MapReimportOptions,
  MapReimportTarget,
} from "../../map/domain/mapReimport";
import {
  validateSnapshotReferences,
  validateSnapshotStructure,
} from "../../../utils/appBackup";
import { planMapReimport } from "./mapReimport";

const item = (id: string, patch: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  circle: id,
  title: "ユーザー登録",
  eventDate: "1日目",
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
const freeze = (value: object) => {
  for (const child of Object.values(value))
    if (child && typeof child === "object") freeze(child);
  Object.freeze(value);
};
/** Two days with one map each, and another event with its own map. */
const snapshot = (): PersistenceSnapshot => {
  const source: PersistenceSnapshot = {
    eventLists: {
      event: [item("1"), item("2"), item("3", { eventDate: "2日目" })],
      other: [item("9")],
    },
    eventMetadata: {},
    executeModeItems: { event: { "1日目": ["2", "1"] } },
    dayModes: { event: { "1日目": "execute", "2日目": "edit" } },
    mapData: {
      event: { "1日目マップ": dayMap("A"), "2日目マップ": dayMap("B") },
      other: { "1日目マップ": dayMap("C") },
    },
    mapRotationSettings: {
      event: {
        "1日目マップ": { initialAngle: 0, mapTabAngle: 45, focusModeAngle: 0 },
      },
    },
    mapViewportSettings: {},
    routeSettings: {},
    hallRouteSettings: {},
    hallDefinitions: {
      event: {
        "1日目マップ": [
          { id: "east", name: "東", vertices: [], blockNames: ["A"] },
        ],
        "2日目マップ": [
          { id: "south", name: "南", vertices: [], blockNames: ["A"] },
        ],
      },
    },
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
  };
  // The state layer treats map geometry as immutable; a write would throw here.
  freeze(source.mapData);
  return source;
};
const target = (day: "1" | "2", mapData: DayMapData): MapReimportTarget => ({
  eventDate: `${day}日目`,
  mapTabName: `${day}日目マップ`,
  mapData,
  initialAngle: 90,
});
const reimports: Array<{
  name: string;
  targets: MapReimportTarget[];
  options: MapReimportOptions;
  replaced: string[];
  confirms: boolean;
}> = [
  {
    name: "one day, with the impact review",
    targets: [target("1", dayMap("X", 3))],
    options: { preserveMaplessHalls: true },
    replaced: ["1日目マップ"],
    confirms: true,
  },
  {
    name: "one day with the same map again, with the impact review",
    targets: [target("2", dayMap("B"))],
    options: { preserveMaplessHalls: true },
    replaced: ["2日目マップ"],
    confirms: true,
  },
  {
    name: "both days, without the impact review",
    targets: [target("1", dayMap("X", 3)), target("2", dayMap("Y", 4))],
    options: { preserveMaplessHalls: false, skipImpactConfirmation: true },
    replaced: ["1日目マップ", "2日目マップ"],
    confirms: false,
  },
];

describe("planMapReimport and the maps it does not replace", () => {
  it.each(reimports)(
    "plans $name exactly as it did when it copied every map",
    ({ targets, options, replaced, confirms }) => {
      const source = snapshot();
      const before = structuredClone(source);
      const plan = planMapReimport(
        source,
        "event",
        targets,
        options,
        DEFAULT_BLOCK_DETECTION_SETTINGS,
      );
      const formerSource = snapshot();
      const former = planMapReimport(
        formerSource,
        "event",
        targets,
        options,
        DEFAULT_BLOCK_DETECTION_SETTINGS,
        false,
      );
      expect(plan).toEqual(former);
      expect(!!plan.confirmation).toBe(confirms);
      expect(source).toEqual(before);
      expect([
        ...validateSnapshotStructure(plan.snapshot),
        ...validateSnapshotReferences(plan.snapshot),
      ]).toEqual([]);

      const maps = plan.snapshot.mapData;
      const formerMaps = former.snapshot.mapData;
      for (const [eventName, dayMaps] of Object.entries(source.mapData))
        for (const [key, map] of Object.entries(dayMaps)) {
          if (eventName === "event" && replaced.includes(key)) {
            const imported = targets.find((entry) => entry.mapTabName === key);
            expect(maps[eventName][key]).not.toBe(map);
            expect(maps[eventName][key]).not.toBe(imported?.mapData);
            expect(maps[eventName][key]).toEqual(imported?.mapData);
          } else {
            // Kept as the source's own object: not copied, not compared.
            expect(maps[eventName][key]).toBe(map);
            expect(formerMaps[eventName][key]).not.toBe(
              formerSource.mapData[eventName][key],
            );
          }
        }
      // Everything a planner may modify in place is still a private copy.
      expect(maps).not.toBe(source.mapData);
      expect(maps.event).not.toBe(source.mapData.event);
      expect(maps.other).not.toBe(source.mapData.other);
      expect(plan.snapshot.eventLists.event).not.toBe(source.eventLists.event);
      expect(plan.snapshot.eventLists.event[0]).not.toBe(
        source.eventLists.event[0],
      );
      expect(plan.snapshot.eventLists.other).not.toBe(source.eventLists.other);
      expect(plan.snapshot.hallDefinitions.event).not.toBe(
        source.hallDefinitions.event,
      );
      expect(plan.snapshot.eventConsistency.event).not.toBe(
        source.eventConsistency.event,
      );
      expect(plan.snapshot.eventConsistency.other).not.toBe(
        source.eventConsistency.other,
      );
    },
  );

  it("replaces the map, resets its rotation and drops its hall definitions", () => {
    const source = snapshot();
    const plan = planMapReimport(
      source,
      "event",
      [target("1", dayMap("X", 3))],
      { preserveMaplessHalls: true, skipImpactConfirmation: true },
      DEFAULT_BLOCK_DETECTION_SETTINGS,
    );
    expect(
      (plan.snapshot.mapData.event["1日目マップ"] as { maxCol: number }).maxCol,
    ).toBe(3);
    expect(plan.snapshot.mapRotationSettings.event["1日目マップ"]).toEqual({
      initialAngle: 90,
      mapTabAngle: 90,
      focusModeAngle: 90,
    });
    expect(plan.snapshot.hallDefinitions.event["1日目マップ"]).toBeUndefined();
    expect(plan.snapshot.hallDefinitions.event["2日目マップ"]).toEqual(
      source.hallDefinitions.event["2日目マップ"],
    );
  });
});

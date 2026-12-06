import { describe, expect, it } from "vitest";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import type { ShoppingItem } from "../../../types/item";
import type { HallSelectionIntent } from "../../../types/consistency";
import {
  createDayConsistency,
  createEventConsistency,
  createVisitContext,
} from "../../../types/consistency";
import type { DayMapData } from "../../../types/map";
import {
  validateSnapshotReferences,
  validateSnapshotStructure,
} from "../../../utils/appBackup";
import { planItemEdit, previewItemEdit } from "./itemEdit";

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
const freeze = (value: object) => {
  for (const child of Object.values(value))
    if (child && typeof child === "object") freeze(child);
  Object.freeze(value);
};
/** Two days with one map each; both halls of the first day list block A. */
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
    mapRotationSettings: {},
    mapViewportSettings: {},
    routeSettings: {},
    hallRouteSettings: {},
    hallDefinitions: {
      event: {
        "1日目マップ": [
          { id: "east", name: "東", vertices: [], blockNames: ["A"] },
          { id: "west", name: "西", vertices: [], blockNames: ["A"] },
        ],
        "2日目マップ": [
          { id: "south", name: "南", vertices: [], blockNames: ["A", "B"] },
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
const unchanged: HallSelectionIntent = { kind: "unchanged" };
const edits: Array<{
  name: string;
  patch: Partial<ShoppingItem>;
  selection: HallSelectionIntent;
  arrange?: (source: PersistenceSnapshot) => void;
  confirms?: true;
}> = [
  { name: "the title only", patch: { title: "変更後" }, selection: unchanged },
  {
    name: "the block and number",
    patch: { block: "B", number: "12" },
    selection: unchanged,
    confirms: true,
  },
  {
    name: "the participation day",
    patch: { eventDate: "2日目" },
    selection: unchanged,
    confirms: true,
  },
  {
    name: "the priority",
    patch: { priorityLevel: "highest" },
    selection: unchanged,
  },
  {
    name: "an explicit hall choice",
    patch: { remarks: "ホールを選択" },
    selection: {
      kind: "select",
      hall: { kind: "map", mapKey: "1日目マップ", hallId: "west" },
    },
    confirms: true,
  },
  {
    name: "the automatic hall choice",
    patch: { block: "B" },
    selection: { kind: "automatic" },
    confirms: true,
  },
  {
    name: "a field while the day's saved settings must be merged",
    patch: { remarks: "統合の確認つき" },
    selection: unchanged,
    arrange: (source) => {
      source.dayModes.event[" 1日目　"] = "edit";
    },
    confirms: true,
  },
  {
    name: "a field another writer changed",
    patch: { remarks: "今回のメモ" },
    selection: unchanged,
    arrange: (source) => {
      (source.eventLists.event[0] as ShoppingItem).remarks = "別のメモ";
    },
    confirms: true,
  },
];

describe("item edit plans share the unchanged maps", () => {
  it.each(edits)(
    "plans $name with the same result as a full copy of the maps",
    ({ patch, selection, arrange, confirms }) => {
      const source = snapshot();
      const baseline = structuredClone(
        source.eventLists.event[0],
      ) as ShoppingItem;
      arrange?.(source);
      const original = structuredClone(source);
      const edited = { ...baseline, ...patch };
      const copied = planItemEdit(
        source,
        "event",
        baseline,
        edited,
        selection,
        {},
        false,
      );
      const shared = planItemEdit(source, "event", baseline, edited, selection);

      expect(shared.snapshot).toEqual(copied.snapshot);
      expect(shared.confirmation).toEqual(copied.confirmation);
      expect(shared.confirmation !== undefined).toBe(confirms ?? false);
      expect(shared).toEqual(copied);
      expect(source).toEqual(original);

      // Maps: the very same objects. Everything else: the plan's own copies.
      expect(shared.snapshot.mapData).toBe(source.mapData);
      for (const [eventName, maps] of Object.entries(source.mapData))
        for (const [key, map] of Object.entries(maps))
          expect(shared.snapshot.mapData[eventName][key]).toBe(map);
      expect(copied.snapshot.mapData).not.toBe(source.mapData);
      expect(copied.snapshot.mapData.event["1日目マップ"]).not.toBe(
        source.mapData.event["1日目マップ"],
      );
      for (const name of Object.keys(source.eventLists)) {
        expect(shared.snapshot.eventLists[name]).not.toBe(
          source.eventLists[name],
        );
        for (const entry of shared.snapshot.eventLists[name] as ShoppingItem[])
          expect(source.eventLists[name]).not.toContain(entry);
      }
      expect(shared.snapshot.eventConsistency).not.toBe(
        source.eventConsistency,
      );
      expect(shared.snapshot.hallDefinitions).not.toBe(source.hallDefinitions);
      expect(shared.snapshot.executeModeItems).not.toBe(
        source.executeModeItems,
      );
      expect([
        ...validateSnapshotStructure(shared.snapshot),
        ...validateSnapshotReferences(shared.snapshot),
      ]).toEqual([]);
    },
  );

  it("applies the edits the comparison relies on", () => {
    const source = snapshot();
    const baseline = structuredClone(
      source.eventLists.event[0],
    ) as ShoppingItem;
    const plan = (
      patch: Partial<ShoppingItem>,
      selection: HallSelectionIntent = unchanged,
    ) =>
      planItemEdit(
        source,
        "event",
        baseline,
        { ...baseline, ...patch },
        selection,
      ).snapshot;
    expect(
      plan({ block: "B", number: "12" }).eventLists.event[0],
    ).toMatchObject({ block: "B", number: "12" });
    expect(
      (plan({ eventDate: "2日目" }).eventLists.event as ShoppingItem[]).find(
        (entry) => entry.id === "1",
      ),
    ).toMatchObject({ eventDate: "2日目" });
    expect(
      plan(
        {},
        {
          kind: "select",
          hall: { kind: "map", mapKey: "1日目マップ", hallId: "west" },
        },
      ).eventConsistency.event.days["1日目"].maps["1日目マップ"].assignments[
        "1"
      ],
    ).toEqual({ kind: "map", mapKey: "1日目マップ", hallId: "west" });
  });

  it("previews an edit without copying or changing the source's maps", () => {
    const source = snapshot();
    const original = structuredClone(source);
    const baseline = source.eventLists.event[0] as ShoppingItem;
    const preview = previewItemEdit(
      source,
      "event",
      baseline,
      { ...baseline, block: "B", number: "12" },
      unchanged,
    );
    expect(preview.mapSelectionRequired).toBe(false);
    expect(preview.locationStatus).toBe("場所未解決");
    expect(source).toEqual(original);
  });
});

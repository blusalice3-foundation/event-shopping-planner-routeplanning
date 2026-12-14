import { describe, expect, it, vi } from "vitest";
import type { PackedMap } from "./mapCodec";
import { mapBodyWrite, mapHallsWrite, sameHalls } from "./mapWrites";
import type { MapCatalog, SharedHall } from "./sharedMap";

const HASH_OLD = "a".repeat(64);
const HASH_NEW = "b".repeat(64);

const hall = (id: string, over: Partial<SharedHall> = {}): SharedHall => ({
  id,
  name: `ホール${id}`,
  vertices: [
    { row: 1, col: 1 },
    { row: 1, col: 9 },
    { row: 9, col: 9 },
  ],
  ...over,
});

const packed = (partSizes: number[], contentHash = HASH_NEW): PackedMap => ({
  contentHash,
  expandedBytes: 5000,
  compressedBytes: partSizes.reduce((sum, size) => sum + size, 0),
  parts: partSizes.map((size, index) => new Uint8Array(size).fill(index + 1)),
});

const catalog = (over: Partial<MapCatalog> = {}): MapCatalog => ({
  mapId: "map-1",
  mapKey: "1日目マップ",
  contentVersion: 4,
  contentHash: HASH_OLD,
  partCount: 3,
  compressedBytes: 2_000_000,
  expandedBytes: 9_000_000,
  halls: [hall("h1")],
  rowVersion: 9,
  ...over,
});

describe("sameHalls", () => {
  it("is true for equal halls, whatever the order of their keys", () => {
    const one: SharedHall = {
      id: "h1",
      name: "東",
      vertices: [{ row: 1, col: 2 }],
      color: "#ff0000",
      blockNames: ["あ"],
    };
    const other: SharedHall = {
      blockNames: ["あ"],
      color: "#ff0000",
      vertices: [{ col: 2, row: 1 }],
      name: "東",
      id: "h1",
    };
    expect(sameHalls([one], [other])).toBe(true);
    expect(sameHalls([], [])).toBe(true);
  });

  it("takes a field that is undefined as a field that is not there", () => {
    expect(sameHalls([hall("h1")], [hall("h1", { color: undefined })])).toBe(
      true,
    );
  });

  it.each<[string, SharedHall[], SharedHall[]]>([
    ["another name", [hall("h1")], [hall("h1", { name: "西" })]],
    ["another id", [hall("h1")], [hall("h2", { name: "ホールh1" })]],
    [
      "another vertex",
      [hall("h1")],
      [hall("h1", { vertices: [{ row: 1, col: 1 }] })],
    ],
    ["a color on one side", [hall("h1")], [hall("h1", { color: "#fff" })]],
    [
      "empty block names on one side",
      [hall("h1")],
      [hall("h1", { blockNames: [] })],
    ],
    [
      "block names in another order",
      [hall("h1", { blockNames: ["あ", "い"] })],
      [hall("h1", { blockNames: ["い", "あ"] })],
    ],
    [
      "halls in another order",
      [hall("h1"), hall("h2")],
      [hall("h2"), hall("h1")],
    ],
    ["one hall more", [hall("h1")], [hall("h1"), hall("h2")]],
  ])("is false for %s", (_name, a, b) => {
    expect(sameHalls(a, b)).toBe(false);
    expect(sameHalls(b, a)).toBe(false);
  });
});

describe("mapBodyWrite", () => {
  it("writes a new map as version 1 with every part and adds it to the room", () => {
    const body = packed([900_000, 120]);
    const halls = [hall("h1")];
    const newMapId = vi.fn(() => "new-map");
    const write = mapBodyWrite(null, "2日目マップ", halls, body, newMapId);
    expect(write).toEqual({
      mapId: "new-map",
      mapKey: "2日目マップ",
      contentVersion: 1,
      contentHash: HASH_NEW,
      partCount: 2,
      compressedBytes: 900_120,
      expandedBytes: 5000,
      halls,
      rowVersion: 1,
      parts: body.parts,
      surplusParts: [],
      add: true,
    });
    expect(write.parts).toBe(body.parts);
    expect(newMapId).toHaveBeenCalledTimes(1);
  });

  it("raises both versions of a map whose body changed and keeps its id", () => {
    const body = packed([900_000, 900_000, 5]);
    const halls = [hall("h1"), hall("h2")];
    const newMapId = vi.fn(() => "unused");
    const write = mapBodyWrite(catalog(), "1日目マップ", halls, body, newMapId);
    expect(write).toEqual({
      mapId: "map-1",
      mapKey: "1日目マップ",
      contentVersion: 5,
      contentHash: HASH_NEW,
      partCount: 3,
      compressedBytes: 1_800_005,
      expandedBytes: 5000,
      halls,
      rowVersion: 10,
      parts: body.parts,
      surplusParts: [],
      add: false,
    });
    expect(newMapId).not.toHaveBeenCalled();
  });

  it("lists the parts the server holds beyond the new part count", () => {
    const current = catalog({ partCount: 4 });
    const none = vi.fn(() => "unused");
    expect(
      mapBodyWrite(current, current.mapKey, [], packed([10]), none)
        .surplusParts,
    ).toEqual([1, 2, 3]);
    expect(
      mapBodyWrite(current, current.mapKey, [], packed([10, 10, 10]), none)
        .surplusParts,
    ).toEqual([3]);
    expect(
      mapBodyWrite(current, current.mapKey, [], packed([1, 1, 1, 1]), none)
        .surplusParts,
    ).toEqual([]);
  });

  it("lists no surplus parts when the part count grows", () => {
    const write = mapBodyWrite(
      catalog({ partCount: 1 }),
      "1日目マップ",
      [],
      packed([900_000, 900_000, 1]),
      () => "unused",
    );
    expect(write.partCount).toBe(3);
    expect(write.surplusParts).toEqual([]);
  });

  it("takes the map key and the halls it is given, not those of the catalog", () => {
    const halls = [hall("h9")];
    const write = mapBodyWrite(
      catalog(),
      "別の名前",
      halls,
      packed([1]),
      () => "unused",
    );
    expect(write.mapKey).toBe("別の名前");
    expect(write.halls).toBe(halls);
  });

  // The function does not compare the body with the catalog: whether a body
  // changed is the caller's question. Given an unchanged body it still
  // returns a full write with both versions raised.
  it("returns a full write even for a body the catalog already names", () => {
    const current = catalog({ partCount: 1, compressedBytes: 10 });
    const body = packed([10], current.contentHash);
    const write = mapBodyWrite(
      current,
      current.mapKey,
      current.halls,
      body,
      () => "unused",
    );
    expect(write).toEqual({
      mapId: "map-1",
      mapKey: current.mapKey,
      contentVersion: current.contentVersion + 1,
      contentHash: current.contentHash,
      partCount: 1,
      compressedBytes: 10,
      expandedBytes: 5000,
      halls: current.halls,
      rowVersion: current.rowVersion + 1,
      parts: body.parts,
      surplusParts: [],
      add: false,
    });
  });
});

describe("mapHallsWrite", () => {
  it("replaces the halls, keeps the body and raises the row version only", () => {
    const current = catalog();
    const before = structuredClone(current);
    const halls = [hall("h1", { name: "新しい名前" }), hall("h2")];
    const write = mapHallsWrite(current, halls);
    expect(write).toEqual({
      mapId: "map-1",
      mapKey: "1日目マップ",
      contentVersion: 4,
      contentHash: HASH_OLD,
      partCount: 3,
      compressedBytes: 2_000_000,
      expandedBytes: 9_000_000,
      halls,
      rowVersion: 10,
      parts: null,
      surplusParts: [],
      add: false,
    });
    expect(write.halls).toBe(halls);
    expect(current).toEqual(before);
  });

  // As with the body: the caller asks `sameHalls` first. Given the halls the
  // catalog already holds, the write still raises the row version.
  it("returns a write even for the halls the catalog already holds", () => {
    const current = catalog();
    expect(sameHalls(current.halls, [hall("h1")])).toBe(true);
    const write = mapHallsWrite(current, [hall("h1")]);
    expect(write.rowVersion).toBe(current.rowVersion + 1);
    expect(write.contentVersion).toBe(current.contentVersion);
    expect(write.parts).toBeNull();
    expect(write.add).toBe(false);
  });
});

import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CellData, DayMapData } from "../../../types/map";
import {
  compactDayMapForStorage,
  expandDayMapFromStorage,
} from "../../../utils/mapDataPersistence";
import {
  digestMap,
  encodeMapBody,
  inPlaceMapCodec,
  isMapCodecError,
  MAP_CODEC_FAILURE_TEXT,
  MapCodecError,
  packMap,
  unpackMap,
  type MapBodyClaim,
  type MapCodecFailure,
  type PackedMap,
} from "./mapCodec";
import {
  canonicalJson,
  MAP_COMPRESSED_MAX,
  MAP_LIMITS,
  type MapPart,
} from "./sharedMap";

const noBorders = { top: null, right: null, bottom: null, left: null };

/** A cell in the form the app holds after a map is loaded. */
const cell = (
  row: number,
  col: number,
  over: Partial<CellData> = {},
): CellData => ({
  row,
  col,
  value: null,
  backgroundColor: null,
  fontColor: null,
  borders: { ...noBorders },
  isMerged: false,
  isVerticalText: false,
  ...over,
});

const smallMap = (): DayMapData => ({
  sheetName: "1日目",
  maxRow: 4,
  maxCol: 6,
  cells: [
    cell(1, 1, {
      value: "あ",
      backgroundColor: "#FFEEAA",
      fontColor: "#000000",
      borders: { ...noBorders, top: { style: "thin", color: "#111111" } },
    }),
    cell(2, 3, { value: 1 }),
    cell(2, 4, { value: 2, isVerticalText: true }),
    cell(3, 1, {
      value: "入口",
      isMerged: true,
      mergeParent: { row: 3, col: 1 },
    }),
  ],
  mergedCells: [
    { startRow: 3, startCol: 1, endRow: 3, endCol: 2, value: "入口" },
  ],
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
      nameCells: [{ row: 1, col: 1 }],
      color: "#ff0000",
      id: "block-1",
      isAutoDetected: true,
    },
  ],
});

/** Text that gzip cannot make much smaller: about 0.75 bytes a character. */
const noise = (chars: number, seed = 0x9e3779b9): string => {
  const bytes = new Uint8Array(Math.ceil((chars * 3) / 4) + 3);
  let state = seed >>> 0;
  for (let index = 0; index < bytes.length; index += 1) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    bytes[index] = state & 0xff;
  }
  return Buffer.from(bytes).toString("base64").slice(0, chars);
};

const noisyMap = (chars: number): DayMapData => ({
  maxRow: 1,
  maxCol: 1,
  cells: [cell(1, 1, { value: noise(chars) })],
  mergedCells: [],
  blocks: [],
});

const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const claimOf = (packed: PackedMap, contentVersion = 1): MapBodyClaim => ({
  contentVersion,
  contentHash: packed.contentHash,
  partCount: packed.parts.length,
  compressedBytes: packed.compressedBytes,
  expandedBytes: packed.expandedBytes,
});
const partsOf = (packed: PackedMap, contentVersion = 1): MapPart[] =>
  packed.parts.map((data, partIndex) => ({ partIndex, contentVersion, data }));

/** A body that was compressed correctly, whatever it holds. */
const packedBody = (body: Uint8Array): PackedMap => {
  const compressed = new Uint8Array(gzipSync(body));
  return {
    contentHash: sha256(body),
    expandedBytes: body.byteLength,
    compressedBytes: compressed.byteLength,
    parts: [compressed],
  };
};
const packedText = (text: string): PackedMap =>
  packedBody(new TextEncoder().encode(text));

/** The failure a rejected call names; anything else is returned as it is. */
const failureOf = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work;
  } catch (error) {
    return isMapCodecError(error) ? error.failure : error;
  }
  return "resolved";
};

const reverseKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(reverseKeys)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .reverse()
            .map(([key, entry]) => [key, reverseKeys(entry)]),
        )
      : value;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the environment of the unit tests", () => {
  it("has the compression streams and Web Crypto the codec uses", () => {
    expect(typeof CompressionStream).toBe("function");
    expect(typeof DecompressionStream).toBe("function");
    expect(typeof crypto.subtle.digest).toBe("function");
  });
});

describe("encodeMapBody and digestMap", () => {
  it("encodes the saved form of the map as ordered JSON", () => {
    const map = smallMap();
    expect(new TextDecoder().decode(encodeMapBody(map))).toBe(
      canonicalJson(compactDayMapForStorage(map)),
    );
  });

  it("gives the SHA-256 of the body, the hash a packed map holds", async () => {
    const map = smallMap();
    const digest = await digestMap(map);
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(digest).toBe(sha256(encodeMapBody(map)));
    expect((await packMap(map)).contentHash).toBe(digest);
  });

  it("gives the same hash whatever the order of the keys", async () => {
    const map = smallMap();
    const reordered = reverseKeys(map) as DayMapData;
    expect(Object.keys(reordered)).not.toEqual(Object.keys(map));
    expect(await digestMap(reordered)).toBe(await digestMap(map));
  });

  it("gives the same hash for a map and its copy after a round trip", async () => {
    const map = smallMap();
    const packed = await packMap(map);
    const copy = await unpackMap(claimOf(packed), partsOf(packed));
    expect(await digestMap(copy)).toBe(packed.contentHash);
  });

  it("gives another hash when the map changes", async () => {
    const changed = smallMap();
    changed.cells[0] = { ...changed.cells[0], value: "い" };
    expect(await digestMap(changed)).not.toBe(await digestMap(smallMap()));
  });

  // The hash is of the saved form: a cell that is not saved does not count.
  it("ignores cells that are not saved", async () => {
    const padded = smallMap();
    padded.cells.push(cell(4, 6));
    expect(await digestMap(padded)).toBe(await digestMap(smallMap()));
  });
});

describe("packMap and unpackMap", () => {
  it("give back a map equal to the one packed", async () => {
    const map = smallMap();
    const packed = await packMap(map);
    expect(packed.parts).toHaveLength(1);
    expect(packed.parts[0].byteLength).toBe(packed.compressedBytes);
    expect(packed.expandedBytes).toBe(encodeMapBody(map).byteLength);
    // gzip: the bytes start with its magic number.
    expect([...packed.parts[0].slice(0, 2)]).toEqual([0x1f, 0x8b]);

    const unpacked = await unpackMap(claimOf(packed, 7), partsOf(packed, 7));
    expect(unpacked).toEqual(map);
    expect(map).toEqual(smallMap());
  });

  it("give back the saved form of a map that holds more than is saved", async () => {
    const padded = smallMap();
    padded.cells.push(cell(4, 6), cell(4, 5, { backgroundColor: "#ffffff" }));
    const packed = await packMap(padded);
    const unpacked = await unpackMap(claimOf(packed), partsOf(packed));
    expect(unpacked).toEqual(
      expandDayMapFromStorage(compactDayMapForStorage(padded)),
    );
    expect(unpacked).toEqual(smallMap());
  });

  it("pack an empty map", async () => {
    const empty: DayMapData = {
      maxRow: 0,
      maxCol: 0,
      cells: [],
      mergedCells: [],
      blocks: [],
    };
    const packed = await packMap(empty);
    expect(await unpackMap(claimOf(packed), partsOf(packed))).toEqual(empty);
  });

  it("cut a map whose compressed size needs two parts at 900,000 bytes", async () => {
    const map = noisyMap(1_500_000);
    const packed = await packMap(map);
    expect(packed.compressedBytes).toBeGreaterThan(MAP_LIMITS.partBytes);
    expect(packed.compressedBytes).toBeLessThan(2 * MAP_LIMITS.partBytes);
    expect(packed.parts.map((part) => part.byteLength)).toEqual([
      MAP_LIMITS.partBytes,
      packed.compressedBytes - MAP_LIMITS.partBytes,
    ]);
    expect(packed.contentHash).toBe(sha256(encodeMapBody(map)));

    const claim = claimOf(packed);
    const parts = partsOf(packed);
    expect(await unpackMap(claim, parts)).toEqual(map);
    // The parts are put in order by their index, not by their arrival.
    expect(await unpackMap(claim, [parts[1], parts[0]])).toEqual(map);
    expect(await failureOf(unpackMap(claim, [parts[0]]))).toBe(
      "parts-mismatch",
    );
    expect(await failureOf(unpackMap(claim, [parts[1]]))).toBe(
      "parts-mismatch",
    );
    // The parts of the body in the wrong places are not its bytes.
    expect(
      await failureOf(
        unpackMap(claim, [
          { ...parts[1], partIndex: 0 },
          { ...parts[0], partIndex: 1 },
        ]),
      ),
    ).toBe("corrupt");
  });

  it("reject a map whose compressed size is over four parts", async () => {
    const map = noisyMap(5_200_000);
    expect(encodeMapBody(map).byteLength).toBeLessThan(
      MAP_LIMITS.expandedBytes,
    );
    expect(await failureOf(packMap(map))).toBe("too-large");
  });

  it("reject with the app's own error for a value that is not a map", async () => {
    const bad = { ...smallMap(), cells: [cell(0, 1, { value: "x" })] };
    const error = await failureOf(packMap(bad));
    expect(error).toBeInstanceOf(Error);
    expect(isMapCodecError(error)).toBe(false);
    expect((error as Error).name).toBe("InvalidMapPayload");
  });

  it("reject with unsupported in a browser without compression streams", async () => {
    const packed = await packMap(smallMap());
    vi.stubGlobal("CompressionStream", undefined);
    expect(await failureOf(packMap(smallMap()))).toBe("unsupported");
    vi.unstubAllGlobals();
    vi.stubGlobal("DecompressionStream", undefined);
    expect(await failureOf(packMap(smallMap()))).toBe("unsupported");
    expect(await failureOf(unpackMap(claimOf(packed), partsOf(packed)))).toBe(
      "unsupported",
    );
  });
});

describe("unpackMap, when the parts are not those of the catalog", () => {
  const packedSmall = (): Promise<PackedMap> => packMap(smallMap());

  it.each<[string, Partial<MapBodyClaim>]>([
    ["no parts", { partCount: 0 }],
    ["five parts", { partCount: MAP_LIMITS.partsPerMap + 1 }],
    [
      "more compressed bytes than a map may have",
      { compressedBytes: MAP_COMPRESSED_MAX + 1 },
    ],
    [
      "more expanded bytes than are expanded",
      { expandedBytes: MAP_LIMITS.expandedBytes + 1 },
    ],
  ])("rejects a catalog that names %s with too-large", async (_name, over) => {
    const packed = await packedSmall();
    expect(
      await failureOf(
        unpackMap({ ...claimOf(packed), ...over }, partsOf(packed)),
      ),
    ).toBe("too-large");
  });

  it("rejects a part of another content version with parts-mismatch", async () => {
    const packed = await packedSmall();
    expect(
      await failureOf(unpackMap(claimOf(packed, 2), partsOf(packed, 1))),
    ).toBe("parts-mismatch");
    expect(
      await failureOf(unpackMap(claimOf(packed, 1), partsOf(packed, 2))),
    ).toBe("parts-mismatch");
  });

  it("rejects a missing part with parts-mismatch", async () => {
    const packed = await packedSmall();
    expect(await failureOf(unpackMap(claimOf(packed), []))).toBe(
      "parts-mismatch",
    );
    expect(
      await failureOf(
        unpackMap({ ...claimOf(packed), partCount: 2 }, partsOf(packed)),
      ),
    ).toBe("parts-mismatch");
  });

  it("rejects parts whose indexes are not 0, 1, ... with parts-mismatch", async () => {
    const packed = await packedSmall();
    const [part] = partsOf(packed);
    const half = Math.floor(part.data.byteLength / 2);
    const first = { ...part, data: part.data.slice(0, half) };
    const second = { ...part, data: part.data.slice(half) };
    const two = { ...claimOf(packed), partCount: 2 };
    // Sanity: the two halves under the indexes 0 and 1 are the map.
    expect(await unpackMap(two, [first, { ...second, partIndex: 1 }])).toEqual(
      smallMap(),
    );
    expect(await failureOf(unpackMap(two, [first, second]))).toBe(
      "parts-mismatch",
    );
    expect(
      await failureOf(
        unpackMap(two, [
          { ...first, partIndex: 1 },
          { ...second, partIndex: 2 },
        ]),
      ),
    ).toBe("parts-mismatch");
    expect(
      await failureOf(unpackMap(claimOf(packed), [{ ...part, partIndex: 1 }])),
    ).toBe("parts-mismatch");
  });

  it("rejects more parts than the catalog names with parts-mismatch", async () => {
    const packed = await packedSmall();
    const [part] = partsOf(packed);
    expect(
      await failureOf(
        unpackMap(claimOf(packed), [part, { ...part, partIndex: 1 }]),
      ),
    ).toBe("parts-mismatch");
  });

  it("rejects an empty part and a part over 900,000 bytes with parts-mismatch", async () => {
    const packed = await packedSmall();
    const [part] = partsOf(packed);
    expect(
      await failureOf(
        unpackMap({ ...claimOf(packed), partCount: 2 }, [
          part,
          { ...part, partIndex: 1, data: new Uint8Array(0) },
        ]),
      ),
    ).toBe("parts-mismatch");
    const oversized = new Uint8Array(MAP_LIMITS.partBytes + 1);
    expect(
      await failureOf(
        unpackMap(
          { ...claimOf(packed), compressedBytes: oversized.byteLength },
          [{ ...part, data: oversized }],
        ),
      ),
    ).toBe("parts-mismatch");
  });

  it("rejects parts of another total size than the catalog names with parts-mismatch", async () => {
    const packed = await packedSmall();
    for (const delta of [-1, 1])
      expect(
        await failureOf(
          unpackMap(
            {
              ...claimOf(packed),
              compressedBytes: packed.compressedBytes + delta,
            },
            partsOf(packed),
          ),
        ),
      ).toBe("parts-mismatch");
  });

  it("rejects corrupted bytes with corrupt", async () => {
    const packed = await packedSmall();
    const [part] = partsOf(packed);
    const flipped = (index: number): MapPart => {
      const data = part.data.slice();
      data[index] ^= 0xff;
      return { ...part, data };
    };
    // In the compressed data (the gzip header is 10 bytes long).
    const middle = Math.floor(part.data.byteLength / 2);
    expect(middle).toBeGreaterThan(10);
    expect(await failureOf(unpackMap(claimOf(packed), [flipped(middle)]))).toBe(
      "corrupt",
    );
    // In the checksum at the end.
    expect(
      await failureOf(
        unpackMap(claimOf(packed), [flipped(part.data.byteLength - 8)]),
      ),
    ).toBe("corrupt");
    // In the magic number at the start.
    expect(await failureOf(unpackMap(claimOf(packed), [flipped(0)]))).toBe(
      "corrupt",
    );
  });

  it("rejects bytes that are not gzip at all with corrupt", async () => {
    const data = new TextEncoder().encode("not gzip");
    expect(
      await failureOf(
        unpackMap(
          {
            contentVersion: 1,
            contentHash: sha256(data),
            partCount: 1,
            compressedBytes: data.byteLength,
            expandedBytes: data.byteLength,
          },
          [{ partIndex: 0, contentVersion: 1, data }],
        ),
      ),
    ).toBe("corrupt");
  });

  it("rejects compressed bytes that stop early with corrupt", async () => {
    const packed = await packedSmall();
    const [part] = partsOf(packed);
    const data = part.data.slice(0, part.data.byteLength - 12);
    expect(
      await failureOf(
        unpackMap({ ...claimOf(packed), compressedBytes: data.byteLength }, [
          { ...part, data },
        ]),
      ),
    ).toBe("corrupt");
  });

  it("rejects a body whose hash is not the catalog's with corrupt", async () => {
    const packed = await packedSmall();
    const other = await digestMap(noisyMap(10));
    expect(other).not.toBe(packed.contentHash);
    expect(
      await failureOf(
        unpackMap({ ...claimOf(packed), contentHash: other }, partsOf(packed)),
      ),
    ).toBe("corrupt");
  });

  it("rejects a body of another expanded size than the catalog names with corrupt", async () => {
    const packed = await packedSmall();
    for (const delta of [-1, 1, -packed.expandedBytes + 1])
      expect(
        await failureOf(
          unpackMap(
            { ...claimOf(packed), expandedBytes: packed.expandedBytes + delta },
            partsOf(packed),
          ),
        ),
      ).toBe("corrupt");
  });

  it("rejects a body that is not JSON text with corrupt", async () => {
    const notJson = packedText("{maxRow:1");
    expect(await failureOf(unpackMap(claimOf(notJson), partsOf(notJson)))).toBe(
      "corrupt",
    );
    const notUtf8 = packedBody(new Uint8Array([0x22, 0xff, 0xfe, 0x22]));
    expect(await failureOf(unpackMap(claimOf(notUtf8), partsOf(notUtf8)))).toBe(
      "corrupt",
    );
  });

  it.each<[string, string]>([
    ["an object with a key a map does not have", '{"maxRow":1,"extra":true}'],
    ["an array", "[]"],
    ["a text", '"map"'],
    ["null", "null"],
    ["a map with a cell outside the sheet", '{"cells":[{"row":0,"col":1}]}'],
    ["a map whose blocks are not blocks", '{"blocks":[{"name":1}]}'],
  ])(
    "rejects valid gzip of JSON that is not a map (%s) with invalid-map",
    async (_name, text) => {
      const packed = packedText(text);
      expect(await failureOf(unpackMap(claimOf(packed), partsOf(packed)))).toBe(
        "invalid-map",
      );
    },
  );

  it("accepts a body another gzip produced, when it is a map", async () => {
    const packed = packedBody(encodeMapBody(smallMap()));
    expect(await unpackMap(claimOf(packed), partsOf(packed))).toEqual(
      smallMap(),
    );
  });
});

describe("isMapCodecError", () => {
  it("knows an error of the codec, also one that crossed a boundary", () => {
    const error = new MapCodecError("corrupt");
    expect(isMapCodecError(error)).toBe(true);
    expect(error.failure).toBe("corrupt");
    expect(error.message).toBe("map codec: corrupt");
    expect(error).toBeInstanceOf(Error);
    const copy = Object.assign(new Error("copy"), { name: "MapCodecError" });
    expect(isMapCodecError(copy)).toBe(true);
  });

  it("is false for anything else", () => {
    expect(isMapCodecError(new Error("corrupt"))).toBe(false);
    expect(isMapCodecError(new TypeError("MapCodecError"))).toBe(false);
    expect(isMapCodecError({ name: "MapCodecError", failure: "corrupt" })).toBe(
      false,
    );
    expect(isMapCodecError("MapCodecError")).toBe(false);
    expect(isMapCodecError(null)).toBe(false);
    expect(isMapCodecError(undefined)).toBe(false);
  });
});

describe("MAP_CODEC_FAILURE_TEXT", () => {
  it("has a text for each failure", () => {
    const failures: MapCodecFailure[] = [
      "too-large",
      "parts-mismatch",
      "corrupt",
      "invalid-map",
      "unsupported",
    ];
    expect(Object.keys(MAP_CODEC_FAILURE_TEXT).sort()).toEqual(
      [...failures].sort(),
    );
    for (const failure of failures)
      expect(MAP_CODEC_FAILURE_TEXT[failure].length).toBeGreaterThan(0);
    expect(new Set(Object.values(MAP_CODEC_FAILURE_TEXT)).size).toBe(
      failures.length,
    );
    expect(MAP_CODEC_FAILURE_TEXT.corrupt).toBe("地図のデータが壊れています");
  });
});

describe("inPlaceMapCodec", () => {
  it("is the three functions of this file", async () => {
    const map = smallMap();
    const packed = await inPlaceMapCodec.pack(map);
    expect(await inPlaceMapCodec.digest(map)).toBe(packed.contentHash);
    expect(
      await inPlaceMapCodec.unpack(claimOf(packed), partsOf(packed)),
    ).toEqual(map);
  });
});

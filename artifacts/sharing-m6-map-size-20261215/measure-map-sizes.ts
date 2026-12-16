/**
 * Records how large maps are in the form a room holds them (verification
 * plan 6.2b; SHR-DEC-029): the size before and after compression, the number
 * of parts, and the time to pack and unpack on this machine.
 *
 * Uses the app's own codec. Reads one fixture of the repository; touches no
 * network, no emulator and no Firestore.
 *
 *   node node_modules/tsx/dist/cli.mjs \
 *     artifacts/sharing-m6-map-size-20261215/measure-map-sizes.ts
 */
import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  encodeMapBody,
  isMapCodecError,
  packMap,
  unpackMap,
} from "../../src/features/sharing/domain/mapCodec";
import {
  MAP_COMPRESSED_MAX,
  MAP_LIMITS,
} from "../../src/features/sharing/domain/sharedMap";
import type { CellData, DayMapData } from "../../src/types/map";

const fixtureUrl = new URL(
  "../../tests/fixtures/block-edit-115-map.json.gz",
  import.meta.url,
);
const real = JSON.parse(
  gunzipSync(readFileSync(fixtureUrl)).toString("utf8"),
) as DayMapData;

/** The real map, repeated downwards until it has `cellCount` cells. */
function tiled(cellCount: number): DayMapData {
  const cells: CellData[] = [];
  const mergedCells: DayMapData["mergedCells"] = [];
  const blocks: DayMapData["blocks"] = [];
  let copy = 0;
  while (cells.length < cellCount) {
    const shift = copy * real.maxRow;
    const room = cellCount - cells.length;
    const whole = room >= real.cells.length;
    for (const cell of whole ? real.cells : real.cells.slice(0, room))
      cells.push({
        ...cell,
        row: cell.row + shift,
        ...(cell.mergeParent
          ? {
              mergeParent: {
                row: cell.mergeParent.row + shift,
                col: cell.mergeParent.col,
              },
            }
          : {}),
      });
    // A partial copy takes the cells only: its blocks would name cells that
    // are not there.
    if (whole) {
      for (const merged of real.mergedCells)
        mergedCells.push({
          ...merged,
          startRow: merged.startRow + shift,
          endRow: merged.endRow + shift,
        });
      for (const block of real.blocks)
        blocks.push({
          ...block,
          id: block.id ? `${block.id}-${copy}` : block.id,
          startRow: block.startRow + shift,
          endRow: block.endRow + shift,
          numberCells: block.numberCells.map((entry) => ({
            ...entry,
            row: entry.row + shift,
          })),
          ...(block.nameCells
            ? {
                nameCells: block.nameCells.map((entry) => ({
                  ...entry,
                  row: entry.row + shift,
                })),
              }
            : {}),
        });
    }
    copy += 1;
  }
  return {
    ...real,
    maxRow: real.maxRow * copy,
    cells,
    mergedCells,
    blocks,
  };
}

const noBorders = { top: null, right: null, bottom: null, left: null };

/** 300 by 500 cells with nothing in them (the shape of the existing tests). */
const blank = (): DayMapData => ({
  maxRow: 300,
  maxCol: 500,
  cells: Array.from({ length: 150_000 }, (_, index) => ({
    row: Math.floor(index / 500) + 1,
    col: (index % 500) + 1,
    value: null,
    backgroundColor: null,
    fontColor: null,
    borders: { ...noBorders },
    isMerged: false,
    isVerticalText: false,
  })),
  mergedCells: [],
  blocks: [],
});

/** 300 by 500 cells: a number, one of eight colors and four thin borders each. */
const filled = (): DayMapData => {
  const colors = [
    "#FFEEAA",
    "#CCE5FF",
    "#D5F5D5",
    "#FFD6D6",
    "#E8DAFF",
    "#FFFFFF",
    "#F0F0F0",
    "#FFE0B2",
  ];
  const line = { style: "thin", color: "#000000" };
  return {
    maxRow: 300,
    maxCol: 500,
    cells: Array.from({ length: 150_000 }, (_, index) => ({
      row: Math.floor(index / 500) + 1,
      col: (index % 500) + 1,
      value: (index % 97) + 1,
      backgroundColor: colors[Math.floor(index / 500 / 4) % colors.length] ?? null,
      fontColor: "#000000",
      borders: { top: line, right: line, bottom: line, left: line },
      isMerged: false,
      isVerticalText: false,
    })),
    mergedCells: [],
    blocks: [],
  };
};

/** 300 by 500 cells, each with its own number, colors and four borders. */
const dense = (): DayMapData => {
  let state = 0x9e3779b9;
  const next = (): number => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
  const color = (): string =>
    `#${(next() & 0xffffff).toString(16).padStart(6, "0")}`;
  const border = () => ({ style: "thin", color: color() });
  return {
    maxRow: 300,
    maxCol: 500,
    cells: Array.from({ length: 150_000 }, (_, index) => ({
      row: Math.floor(index / 500) + 1,
      col: (index % 500) + 1,
      value: next() % 100_000,
      backgroundColor: color(),
      fontColor: color(),
      borders: {
        top: border(),
        right: border(),
        bottom: border(),
        left: border(),
      },
      isMerged: false,
      isVerticalText: false,
    })),
    mergedCells: [],
    blocks: [],
  };
};

interface Row {
  name: string;
  cells: number;
  blocks: number;
  expandedBytes: number | null;
  compressedBytes: number | null;
  parts: number | null;
  shareOfLimit: string | null;
  packMs: number | null;
  unpackMs: number | null;
  sameAfterRoundTrip: boolean | null;
  refused: string | null;
  /** For a refused map: its size, measured outside the codec. */
  refusedExpandedBytes?: number;
  refusedCompressedBytes?: number;
}

async function measure(name: string, map: DayMapData): Promise<Row> {
  const base = { name, cells: map.cells.length, blocks: map.blocks.length };
  try {
    const packStart = performance.now();
    const packed = await packMap(map);
    const packMs = performance.now() - packStart;
    const unpackStart = performance.now();
    const back = await unpackMap(
      {
        contentVersion: 1,
        contentHash: packed.contentHash,
        partCount: packed.parts.length,
        compressedBytes: packed.compressedBytes,
        expandedBytes: packed.expandedBytes,
      },
      packed.parts.map((data, partIndex) => ({
        partIndex,
        contentVersion: 1,
        data,
      })),
    );
    const unpackMs = performance.now() - unpackStart;
    const again = await packMap(back);
    return {
      ...base,
      expandedBytes: packed.expandedBytes,
      compressedBytes: packed.compressedBytes,
      parts: packed.parts.length,
      shareOfLimit: `${((packed.compressedBytes / MAP_COMPRESSED_MAX) * 100).toFixed(1)}%`,
      packMs: Math.round(packMs),
      unpackMs: Math.round(unpackMs),
      sameAfterRoundTrip: again.contentHash === packed.contentHash,
      refused: null,
    };
  } catch (error) {
    if (!isMapCodecError(error)) throw error;
    const body = encodeMapBody(map);
    return {
      ...base,
      expandedBytes: null,
      compressedBytes: null,
      parts: null,
      shareOfLimit: null,
      packMs: null,
      unpackMs: null,
      sameAfterRoundTrip: null,
      refused: error.failure,
      refusedExpandedBytes: body.byteLength,
      refusedCompressedBytes: gzipSync(body).byteLength,
    };
  }
}

const rows: Row[] = [];
rows.push(await measure("real map (fixture, one day)", real));
rows.push(await measure("real map repeated to 150,000 cells", tiled(150_000)));
rows.push(await measure("150,000 blank cells", blank()));
rows.push(
  await measure("150,000 cells, each filled (number, color, borders)", filled()),
);
rows.push(await measure("150,000 cells, all different", dense()));

// How far the real map can be repeated before a room refuses it.
let largest: Row | null = null;
let firstRefused: Row | null = null;
for (let copies = 2; copies <= 400 && !firstRefused; copies *= 2) {
  const row = await measure(
    `real map repeated ${copies} times`,
    tiled(real.cells.length * copies),
  );
  if (row.refused) firstRefused = row;
  else largest = row;
}
if (largest) rows.push(largest);
if (firstRefused) rows.push(firstRefused);

console.log(
  JSON.stringify(
    {
      node: process.version,
      limits: {
        mapsPerRoom: MAP_LIMITS.mapsPerRoom,
        partBytes: MAP_LIMITS.partBytes,
        partsPerMap: MAP_LIMITS.partsPerMap,
        compressedMax: MAP_COMPRESSED_MAX,
        expandedBytes: MAP_LIMITS.expandedBytes,
      },
      fixture: {
        cells: real.cells.length,
        maxRow: real.maxRow,
        maxCol: real.maxCol,
        blocks: real.blocks.length,
        mergedCells: real.mergedCells.length,
      },
      rows,
    },
    null,
    2,
  ),
);

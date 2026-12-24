// Writes the backup of the event for the check of a takeover of 100 items on
// the test project (operations document 16.10, step T-0; SHR-DEC-250).
//
//   node artifacts/sharing-v4-takeover-100-check-20261224/make-event.mjs
//
// The event is made up: 120 items of one day in six blocks of one hall, none
// bought yet. The execute list of the device that restores the backup holds
// the first 100 of them (the blocks 確A to 確E), so that this device has 100
// items left that another member can take over at once. It reads nothing and
// connects to nothing; it writes `takeover-100-event.json` next to itself.
import { writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const EVENT = "引き継ぎ100件確認用";
export const DAY = "1日目";
export const EXECUTE_COUNT = 100;
export const OUTPUT = path.join(here, "takeover-100-event.json");
const BLOCKS = ["確A", "確B", "確C", "確D", "確E", "確F"];
const SPACES_PER_BLOCK = 20;
const MAP_NAMES = ["1日目マップ", "１日目マップ"];
const forEachMapName = (value) =>
  Object.fromEntries(MAP_NAMES.map((name) => [name, value]));

const idOf = (index) => `item-${index + 1}`;
const items = BLOCKS.flatMap((blockName, blockIndex) =>
  Array.from({ length: SPACES_PER_BLOCK }, (_, spaceIndex) => {
    const index = blockIndex * SPACES_PER_BLOCK + spaceIndex;
    const number = String(spaceIndex + 1).padStart(2, "0");
    return {
      id: idOf(index),
      circle: `確認サークル${String(index + 1).padStart(3, "0")}`,
      eventDate: DAY,
      block: blockName,
      number: `${number}a`,
      title: `確認用の本${String(index + 1).padStart(3, "0")}`,
      price: 500,
      purchaseStatus: "None",
      quantity: 1,
      remarks: "",
      priorityLevel: "none",
      protectionLevel: "none",
    };
  }),
);
const executeIds = items.slice(0, EXECUTE_COUNT).map((item) => item.id);

const line = { style: "thin", color: "#64748b" };
const numberCellsOf = (col) =>
  Array.from({ length: SPACES_PER_BLOCK }, (_, index) => ({
    row: index + 2,
    col,
    value: index + 1,
  }));
const blocks = BLOCKS.map((name, index) => {
  const startCol = 1 + index * 3;
  return {
    name,
    startRow: 1,
    startCol,
    endRow: SPACES_PER_BLOCK + 2,
    endCol: startCol + 2,
    numberCells: numberCellsOf(startCol + 1),
  };
});
const lastCol = 1 + BLOCKS.length * 3;
const map = {
  maxRow: SPACES_PER_BLOCK + 3,
  maxCol: lastCol + 1,
  cells: blocks.flatMap((block) =>
    block.numberCells.map(({ row, col, value }) => ({
      row,
      col,
      value,
      backgroundColor: "#ffffff",
      borders: { top: line, right: line, bottom: line, left: line },
    })),
  ),
  mergedCells: [],
  blocks,
};
const hall = {
  id: "hall",
  name: "確認館",
  vertices: [
    { row: 1, col: 1 },
    { row: 1, col: lastCol },
    { row: SPACES_PER_BLOCK + 2, col: lastCol },
    { row: SPACES_PER_BLOCK + 2, col: 1 },
  ],
};

export const backup = () => ({
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-24T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: { [EVENT]: items },
    eventMetadata: {},
    executeModeItems: { [EVENT]: { [DAY]: executeIds } },
    dayModes: { [EVENT]: { [DAY]: "execute" } },
    mapData: { [EVENT]: forEachMapName(map) },
    mapRotationSettings: {},
    routeSettings: {},
    hallDefinitions: { [EVENT]: forEachMapName([hall]) },
    hallRouteSettings: {
      [EVENT]: forEachMapName({
        hallOrder: ["hall"],
        hallVisitLists: [{ hallId: "hall", itemIds: executeIds }],
      }),
    },
    mapViewportSettings: {},
  },
});

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  writeFileSync(OUTPUT, `${JSON.stringify(backup())}\n`, "utf8");
  process.stdout.write(
    `wrote ${path.basename(OUTPUT)}: ${items.length} items, ${executeIds.length} in the execute list of ${DAY}\n`,
  );
}

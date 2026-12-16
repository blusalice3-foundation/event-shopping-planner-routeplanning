// Writes a made-up event backup for the real-use check of M6 (plan 5.7):
// 300 items over 2 days, one map and one hall for each day. Nothing in it is
// taken from the user's data. Import it with "JSONバックアップ復元".
//
//   node artifacts/sharing-m6-real-check-20261215/make-made-up-event.mjs

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const EVENT = "共有実測用イベント";
const DAYS = ["1日目", "2日目"];
const BLOCKS = ["東A", "東B", "東C", "東D", "東E", "東F"];
const NUMBERS_PER_BLOCK = 25;
const EXECUTE_PER_DAY = 20;
// The app looks a map up under either spelling of the day's digit.
const mapNames = (day) => [
  `${day}マップ`,
  `${day.replace(/[0-9]/, (digit) => String.fromCharCode(digit.charCodeAt(0) + 0xfee0))}マップ`,
];

const items = [];
const executeModeItems = {};
const mapData = {};
const hallDefinitions = {};
const hallRouteSettings = {};
const dayModes = {};

DAYS.forEach((day, dayIndex) => {
  const dayItems = [];
  BLOCKS.forEach((block) => {
    for (let number = 1; number <= NUMBERS_PER_BLOCK; number++) {
      const serial = items.length + 1;
      const item = {
        id: `measure-${serial}`,
        circle: `実測サークル${serial}`,
        eventDate: day,
        block,
        number: `${String(number).padStart(2, "0")}a`,
        title: `実測用の本${serial}`,
        price: 500 * (1 + (serial % 4)),
        purchaseStatus: "None",
        quantity: 1 + (serial % 2),
        remarks: "",
        priorityLevel: "none",
        protectionLevel: "none",
      };
      items.push(item);
      dayItems.push(item.id);
    }
  });
  const executeIds = dayItems.slice(0, EXECUTE_PER_DAY);
  executeModeItems[day] = executeIds;
  dayModes[day] = "execute";

  const map = {
    cells: [],
    mergedCells: [],
    maxRow: NUMBERS_PER_BLOCK + 3,
    maxCol: BLOCKS.length * 4 + 2,
    blocks: BLOCKS.map((name, blockIndex) => {
      const startCol = 1 + blockIndex * 4;
      return {
        name,
        startRow: 1,
        startCol,
        endRow: NUMBERS_PER_BLOCK + 2,
        endCol: startCol + 2,
        numberCells: Array.from({ length: NUMBERS_PER_BLOCK }, (_, index) => ({
          row: index + 2,
          col: startCol + 1,
          value: index + 1,
        })),
      };
    }),
  };
  const hall = {
    id: `hall-${dayIndex + 1}`,
    name: dayIndex === 0 ? "東館" : "西館",
    vertices: [
      { row: 1, col: 1 },
      { row: 1, col: BLOCKS.length * 4 },
      { row: NUMBERS_PER_BLOCK + 2, col: BLOCKS.length * 4 },
      { row: NUMBERS_PER_BLOCK + 2, col: 1 },
    ],
  };
  for (const name of mapNames(day)) {
    mapData[name] = structuredClone(map);
    hallDefinitions[name] = [structuredClone(hall)];
    hallRouteSettings[name] = {
      hallOrder: [hall.id],
      hallVisitLists: [{ hallId: hall.id, itemIds: [...executeIds] }],
    };
  }
});

const backup = {
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: "2026-12-15T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: { [EVENT]: items },
    eventMetadata: {},
    executeModeItems: { [EVENT]: executeModeItems },
    dayModes: { [EVENT]: dayModes },
    mapData: { [EVENT]: mapData },
    mapRotationSettings: {},
    routeSettings: {},
    hallDefinitions: { [EVENT]: hallDefinitions },
    hallRouteSettings: { [EVENT]: hallRouteSettings },
    mapViewportSettings: {},
  },
};

const out = join(dirname(fileURLToPath(import.meta.url)), "made-up-event-300-backup.json");
writeFileSync(out, `${JSON.stringify(backup, null, 2)}\n`, "utf8");
console.log(`${items.length} items, ${DAYS.length} days -> ${out}`);

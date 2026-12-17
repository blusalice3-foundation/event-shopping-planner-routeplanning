// Writes a made-up event backup for the rehearsal of the switch to
// sharing-fs-v2 (operations plan, chapter 14): 60 items over 2 days, one map
// and one hall for each day. Every item has a URL, no protection, and the marks
// of an item that came from a sheet; the event names a sheet (a made-up address
// that does not exist). Nothing in it is taken from the user's data.
// Import it with "JSONバックアップ復元".
//
//   node artifacts/sharing-v2-switch-rehearsal-20261217/make-rehearsal-event.mjs

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const EVENT = "切り替え確認用イベント";
const DAYS = ["1日目", "2日目"];
const BLOCKS = ["東A", "東B", "東C"];
const NUMBERS_PER_BLOCK = 10;
const EXECUTE_PER_DAY = 5;
const SHEET_URL =
  "https://docs.google.com/spreadsheets/d/rehearsal-made-up-sheet/edit";
// The app looks a map up under either spelling of the day's digit.
const mapNames = (day) => [
  `${day}マップ`,
  `${day.replace(/[0-9]/, (digit) => String.fromCharCode(digit.charCodeAt(0) + 0xfee0))}マップ`,
];
// The form the app accepts ("sheet-v1:<length>:<16 hex digits>"). The value is
// made up: it is carried between devices, not compared with a real sheet here.
const fingerprint = (serial) =>
  `sheet-v1:12:${createHash("sha256").update(`rehearsal-${serial}`).digest("hex").slice(0, 16)}`;
// Most URLs have a scheme; every tenth has none (the app adds https:// when it
// makes the link).
const urlOf = (serial) =>
  serial % 10 === 0
    ? `example.invalid/circle/${serial}`
    : `https://example.invalid/circle/${serial}`;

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
        id: `rehearsal-${serial}`,
        circle: `確認サークル${serial}`,
        eventDate: day,
        block,
        number: `${String(number).padStart(2, "0")}a`,
        title: `確認用の本${serial}`,
        price: 500 * (1 + (serial % 4)),
        purchaseStatus: "None",
        quantity: 1,
        remarks: "",
        priorityLevel: "none",
        protectionLevel: "none",
        url: urlOf(serial),
        source: "spreadsheet",
        sheetIdentityFingerprint: fingerprint(serial),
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
  exportedAt: "2026-12-17T00:00:00.000Z",
  eventSettings: { blockDetectionSettings: {} },
  data: {
    eventLists: { [EVENT]: items },
    eventMetadata: {
      [EVENT]: {
        spreadsheetUrl: SHEET_URL,
        spreadsheetSheetName: "品目表",
        lastImportDate: "2026-12-17T00:00:00.000Z",
      },
    },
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

const out = join(
  dirname(fileURLToPath(import.meta.url)),
  "rehearsal-event-backup.json",
);
writeFileSync(out, `${JSON.stringify(backup, null, 2)}\n`, "utf8");
console.log(`${items.length} items, ${DAYS.length} days -> ${out}`);

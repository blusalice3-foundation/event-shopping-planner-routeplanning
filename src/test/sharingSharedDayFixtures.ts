import {
  createEventConsistency,
  type EventConsistencyV1,
} from "../types/consistency";
import type { DayMapData } from "../types/map";
import type { SharedStores } from "./sharingSyncHarness";

/**
 * The smallest event that shares maps and routes: one day with one map. The
 * host's device holds it; the settings it sends name the day, so the other
 * members send the routes of that day.
 */
export const SHARED_DAY = "1日目";
export const SHARED_MAP = "1日目マップ";

const borders = { top: null, right: null, bottom: null, left: null };

export const sharedDayMap = (): DayMapData => ({
  maxRow: 4,
  maxCol: 4,
  cells: [1, 2, 3].map((col) => ({
    row: 2,
    col,
    value: col === 1 ? "入口" : col - 1,
    backgroundColor: null,
    borders,
  })),
  mergedCells: [],
  blocks: [
    {
      name: "あ",
      startRow: 2,
      startCol: 1,
      endRow: 2,
      endCol: 3,
      numberCells: [
        { row: 2, col: 2, value: 1 },
        { row: 2, col: 3, value: 2 },
      ],
    },
  ],
});

export const sharedDayConsistency = (): EventConsistencyV1 => ({
  ...createEventConsistency(),
  days: {
    [SHARED_DAY]: {
      selectedMapKey: null,
      mapless: null,
      maps: {
        [SHARED_MAP]: {
          assignments: {},
          hallOrder: [],
          hallVisitLists: [],
          route: null,
        },
      },
    },
  },
});

/** What the host's device holds; `execute` is its own execute list of the day. */
export const sharedDayHostStores = (execute: string[] = []): SharedStores => ({
  maps: { [SHARED_MAP]: sharedDayMap() },
  consistency: sharedDayConsistency(),
  executeModeItems: { [SHARED_DAY]: execute },
});

/** What another member's device holds before it has received anything. */
export const sharedDayMemberStores = (execute: string[]): SharedStores => ({
  executeModeItems: { [SHARED_DAY]: execute },
});

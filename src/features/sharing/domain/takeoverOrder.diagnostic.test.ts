/**
 * How long the order of a takeover takes to work out on a large map
 * (SHR-DEC-206): a diagnosis, not an acceptance measurement. It has no
 * threshold, and it runs only when it is asked for, with the file the
 * numbers are written to:
 *
 *   $env:ESP_TAKEOVER_ORDER_DIAGNOSTIC = "artifacts/takeover-order-diagnostic.json"
 *   npx vitest run --project unit src/features/sharing/domain/takeoverOrder.diagnostic.test.ts
 *
 * The map has 200 x 200 cells (40,000), with rows of spaces back to back and
 * aisles between them. The list holds 50 visits that are still to be gone to,
 * and 50 visits are taken over, all of one hall and priority (the largest
 * group the calculation can meet with these numbers).
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { DayMapData } from "../../../types/map";
import {
  buildWalkGrid,
  measureWalkDistances,
  type WalkCell,
} from "./takeoverDistances";
import {
  planTakeoverOrders,
  TAKEOVER_REORDER_BUDGET_MS,
  type TakeoverOrderInput,
  type TakeoverOrderVisit,
} from "./takeoverOrder";

const SIZE = 200;
const OWN = 50;
const TAKEN = 50;
const RUNS = 5;
const borders = { top: null, right: null, bottom: null, left: null };

/** Islands of two rows of spaces, six rows apart, with a gap every 30 columns. */
const largeMap = (): { mapData: DayMapData; spaces: WalkCell[] } => {
  const cells: DayMapData["cells"] = [];
  const spaces: WalkCell[] = [];
  for (let row = 4; row + 1 <= SIZE - 3; row += 6)
    for (const at of [row, row + 1])
      for (let col = 5; col <= SIZE - 5; col++) {
        if (col % 30 === 0) continue;
        cells.push({
          row: at,
          col,
          value: spaces.length + 1,
          backgroundColor: null,
          borders,
        });
        spaces.push({ row: at, col });
      }
  return {
    mapData: { maxRow: SIZE, maxCol: SIZE, cells, mergedCells: [], blocks: [] },
    spaces,
  };
};

/** The same choice of spaces every time. */
const pick = (spaces: readonly WalkCell[], count: number): WalkCell[] => {
  let seed = 20261223;
  const left = [...spaces];
  const result: WalkCell[] = [];
  while (result.length < count) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    result.push(left.splice(seed % left.length, 1)[0]!);
  }
  return result;
};

const median = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const round = (value: number): number => Math.round(value * 10) / 10;

const OUTPUT = process.env.ESP_TAKEOVER_ORDER_DIAGNOSTIC;

describe.skipIf(!OUTPUT)(
  "the time the order of a takeover takes (diagnosis)",
  () => {
    it("is measured for 50 own and 50 taken visits on a map of 40,000 cells", () => {
      const { mapData, spaces } = largeMap();
      const chosen = pick(spaces, OWN + TAKEN);
      const visit = (index: number, taken: boolean): TakeoverOrderVisit => ({
        key: `visit-${index}`,
        group: "hall",
        cell: chosen[index]!,
        done: false,
        taken,
        itemIds: [`item-${index}`],
      });
      const input: TakeoverOrderInput = {
        groups: ["hall"],
        own: Array.from({ length: OWN }, (_, index) => visit(index, false)),
        taken: Array.from({ length: TAKEN }, (_, index) =>
          visit(OWN + index, true),
        ),
        start: { row: 1, col: 1 },
      };

      const gridMs: number[] = [];
      const distanceMs: number[] = [];
      const planMs: number[] = [];
      let last = planTakeoverOrders(input, buildWalkGrid(mapData));
      for (let run = 0; run < RUNS; run++) {
        let from = performance.now();
        const grid = buildWalkGrid(mapData);
        gridMs.push(performance.now() - from);

        from = performance.now();
        measureWalkDistances(grid, [input.start!, ...chosen]);
        distanceMs.push(performance.now() - from);

        from = performance.now();
        last = planTakeoverOrders(input, grid);
        planMs.push(performance.now() - from);
      }

      writeFileSync(
        OUTPUT!,
        JSON.stringify(
          {
            diagnosticOnly: true,
            acceptanceMeasurement: false,
            mapCells: SIZE * SIZE,
            spaceCells: spaces.length,
            ownVisits: OWN,
            takenVisits: TAKEN,
            runs: RUNS,
            reorderBudgetMs: TAKEOVER_REORDER_BUDGET_MS,
            gridMs: {
              median: round(median(gridMs)),
              max: round(Math.max(...gridMs)),
            },
            distancesMs: {
              median: round(median(distanceMs)),
              max: round(Math.max(...distanceMs)),
            },
            bothOrdersMs: {
              median: round(median(planMs)),
              max: round(Math.max(...planMs)),
            },
            keep: { steps: last.keep.steps, unreached: last.keep.unreached },
            reorder: {
              steps: last.reorder.steps,
              unreached: last.reorder.unreached,
              settled: last.reorder.settled,
            },
          },
          null,
          2,
        ),
      );

      // What the numbers are of: every visit is in both orders.
      expect(last.keep.visits).toHaveLength(OWN + TAKEN);
      expect(last.reorder.visits).toHaveLength(OWN + TAKEN);
    });
  },
);

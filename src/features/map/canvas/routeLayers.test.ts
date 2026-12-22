/**
 * Several routes on one map (SHR-ROUTE-010): the kinds of the lines, how far
 * a route is moved, where the marks go, and what is drawn.
 */
import { describe, expect, it, vi } from "vitest";
import type { RouteSegment } from "../../../types/map";
import { ROUTE_BROKEN_LINES } from "../../../utils/routeLinePatterns";
import { BatchedPathRenderer } from "../../../utils/routeRendering";
import {
  collectRouteLayerLine,
  drawRouteLayerMark,
  placeRouteLayerMarks,
  routeLayerDash,
  routeLayerShift,
} from "./routeLayers";

const segment = (path: [number, number][]): RouteSegment => ({
  fromRow: path[0][0],
  fromCol: path[0][1],
  toRow: path.at(-1)![0],
  toCol: path.at(-1)![1],
  path: path.map(([row, col]) => ({ row, col })),
});

/** A canvas that keeps what is drawn on it. */
function recordingCanvas() {
  const strokes: {
    strokeStyle: unknown;
    lineWidth: unknown;
    dash: number[];
    lines: number[][];
  }[] = [];
  const fills: { fillStyle: unknown; path: (string | number)[][] }[] = [];
  let dash: number[] = [];
  let path: (string | number)[][] = [];
  const ctx = {
    strokeStyle: "" as unknown,
    fillStyle: "" as unknown,
    lineWidth: 0 as unknown,
    lineCap: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    setLineDash: (next: number[]) => {
      dash = [...next];
    },
    beginPath: () => {
      path = [];
    },
    moveTo: (x: number, y: number) => path.push(["M", x, y]),
    lineTo: (x: number, y: number) => path.push(["L", x, y]),
    quadraticCurveTo: (...numbers: number[]) => path.push(["Q", ...numbers]),
    closePath: () => path.push(["Z"]),
    arc: (x: number, y: number, radius: number) =>
      path.push(["A", x, y, radius]),
    stroke: () => {
      const lines: number[][] = [];
      for (let index = 0; index + 1 < path.length; index += 2)
        lines.push([
          ...(path[index].slice(1) as number[]),
          ...(path[index + 1].slice(1) as number[]),
        ]);
      strokes.push({
        strokeStyle: ctx.strokeStyle,
        lineWidth: ctx.lineWidth,
        dash,
        lines,
      });
    },
    fill: () => {
      fills.push({ fillStyle: ctx.fillStyle, path });
    },
  };
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    strokes,
    fills,
  };
}

const EVERYWHERE = { minX: -1e6, maxX: 1e6, minY: -1e6, maxY: 1e6 };
const lineOptions = (shift = 0) => ({
  cellSize: 10,
  lineWidth: 2,
  shift,
  bounds: EVERYWHERE,
  crossingLookup: new Map(),
  bridgeParams: { gapRadius: 4, archHeight: 5 },
});

describe("the kind of a line", () => {
  it("is unbroken for the device's own route", () => {
    expect(routeLayerDash(null, 2)).toEqual([]);
  });

  it("is a different broken line for each of the first routes, as wide as the line asks", () => {
    const kinds = ROUTE_BROKEN_LINES.map((_, pattern) =>
      routeLayerDash(pattern, 2),
    );
    expect(new Set(kinds.map((kind) => kind.join(","))).size).toBe(
      ROUTE_BROKEN_LINES.length,
    );
    for (const kind of kinds) {
      expect(kind.length).toBeGreaterThanOrEqual(2);
      expect(kind.length % 2).toBe(0);
    }
    expect(routeLayerDash(0, 2)).toEqual(
      ROUTE_BROKEN_LINES[0].dash.map((length) => length * 2),
    );
    expect(routeLayerDash(0, 4)).toEqual(
      routeLayerDash(0, 2).map((length) => length * 2),
    );
    // At least four people beside oneself have a line of their own (5 in a room).
    expect(ROUTE_BROKEN_LINES.length).toBeGreaterThanOrEqual(4);
  });

  it("comes round again with more routes than kinds", () => {
    expect(routeLayerDash(ROUTE_BROKEN_LINES.length, 2)).toEqual(
      routeLayerDash(0, 2),
    );
  });
});

describe("how far a route is moved", () => {
  it("lays the routes beside each other, around the middle of the aisle", () => {
    const shifts = [0, 1, 2].map((slot) => routeLayerShift(slot, 3, 30));
    expect(shifts[1]).toBe(0);
    expect(shifts[0]).toBe(-shifts[2]);
    expect(shifts[2] - shifts[1]).toBeCloseTo(3.6);
    // Never closer than 3 pixels, however small the cells are.
    expect(routeLayerShift(1, 2, 5) - routeLayerShift(0, 2, 5)).toBe(3);
  });

  it("keeps the place of a route whatever routes are there", () => {
    // The place depends on the number of people, not on who has a route.
    expect(routeLayerShift(2, 5, 30)).toBe(0);
    expect(routeLayerShift(0, 5, 30)).toBeCloseTo(-7.2);
  });
});

describe("the line of a route", () => {
  it("is drawn in its colour and kind, moved by the shift, with an arrowhead at the end of each leg", () => {
    const { ctx, strokes, fills } = recordingCanvas();
    const batcher = new BatchedPathRenderer();
    collectRouteLayerLine(
      batcher,
      {
        segments: [
          segment([
            [1, 1],
            [1, 3],
            [2, 3],
          ]),
        ],
        color: "#047857",
        pattern: 0,
      },
      lineOptions(3),
    );
    batcher.flush(ctx);
    expect(strokes).toEqual([
      {
        strokeStyle: "#047857",
        lineWidth: 2,
        dash: routeLayerDash(0, 2),
        // Cell centres ((col - 0.5) * 10, (row - 0.5) * 10), plus 3 both ways.
        lines: [
          [8, 8, 28, 8],
          [28, 8, 28, 18],
        ],
      },
    ]);
    // One arrowhead, at the end of the leg, in the colour of the route.
    expect(fills).toHaveLength(1);
    expect(fills[0].fillStyle).toBe("#047857");
    expect(fills[0].path[0]).toEqual(["M", 28, 18]);
  });

  it("is an unbroken line for the device's own route, and each route keeps its own kind", () => {
    const { ctx, strokes } = recordingCanvas();
    const batcher = new BatchedPathRenderer();
    const leg = [
      segment([
        [1, 1],
        [1, 2],
      ]),
    ];
    collectRouteLayerLine(
      batcher,
      { segments: leg, color: "#0369a1", pattern: null },
      lineOptions(-3),
    );
    collectRouteLayerLine(
      batcher,
      { segments: leg, color: "#047857", pattern: 1 },
      lineOptions(3),
    );
    batcher.flush(ctx);
    expect(strokes.map(({ strokeStyle, dash }) => [strokeStyle, dash])).toEqual(
      [
        ["#0369a1", []],
        ["#047857", routeLayerDash(1, 2)],
      ],
    );
    // The same aisle, beside each other.
    expect(strokes[0].lines).toEqual([[2, 2, 12, 2]]);
    expect(strokes[1].lines).toEqual([[8, 8, 18, 8]]);
  });

  it("leaves out what is outside the screen", () => {
    const { ctx, strokes, fills } = recordingCanvas();
    const batcher = new BatchedPathRenderer();
    collectRouteLayerLine(
      batcher,
      {
        segments: [
          segment([
            [1, 1],
            [1, 3],
          ]),
        ],
        color: "#047857",
        pattern: 0,
      },
      { ...lineOptions(), bounds: { minX: 100, maxX: 200, minY: 0, maxY: 50 } },
    );
    batcher.flush(ctx);
    expect(strokes.flatMap(({ lines }) => lines)).toEqual([]);
    expect(fills).toEqual([]);
  });

  it("draws nothing for a route without a leg", () => {
    const { ctx, strokes } = recordingCanvas();
    const batcher = new BatchedPathRenderer();
    collectRouteLayerLine(
      batcher,
      { segments: [], color: "#047857", pattern: 0 },
      lineOptions(),
    );
    batcher.flush(ctx);
    expect(strokes.flatMap(({ lines }) => lines)).toEqual([]);
  });
});

describe("the marks of the routes", () => {
  const route = (key: string, points: [number, number][]) => ({
    key,
    color: `#${key}`,
    mark: key.slice(0, 1),
    points: points.map(([row, col]) => ({ row, col })),
  });

  it("puts one at the first visit of every route that has a visit", () => {
    expect(
      placeRouteLayerMarks([
        route("self", [
          [2, 2],
          [4, 4],
        ]),
        route("bee", [[3, 5]]),
        route("cee", []),
      ]),
    ).toEqual([
      {
        key: "self",
        color: "#self",
        mark: "s",
        row: 2,
        col: 2,
        index: 0,
        count: 1,
      },
      {
        key: "bee",
        color: "#bee",
        mark: "b",
        row: 3,
        col: 5,
        index: 0,
        count: 1,
      },
    ]);
  });

  it("puts the marks of routes that begin at the same cell side by side, in the order given", () => {
    const marks = placeRouteLayerMarks([
      route("self", [[2, 2]]),
      route("bee", [[3, 5]]),
      route("cee", [[2, 2]]),
    ]);
    expect(marks.map(({ key, index, count }) => [key, index, count])).toEqual([
      ["self", 0, 2],
      ["cee", 1, 2],
      ["bee", 0, 1],
    ]);
  });

  it("draws a disc in the colour of the route with its character, on the upper edge of the cell", () => {
    const { ctx, fills } = recordingCanvas();
    const drawText = vi.fn();
    drawRouteLayerMark(
      ctx,
      {
        key: "bee",
        color: "#047857",
        mark: "び",
        row: 3,
        col: 5,
        index: 0,
        count: 1,
      },
      { cellSize: 30, isDarkMode: false, drawText },
    );
    // The middle of the cell across, its upper edge down.
    expect(drawText).toHaveBeenCalledExactlyOnceWith("び", 135, 60);
    // A ring in the colour of the ground, then the disc.
    expect(fills.map(({ fillStyle }) => fillStyle)).toEqual([
      "#FFFFFF",
      "#047857",
    ]);
    const [ring, disc] = fills.map(({ path }) => path[0]);
    expect(disc.slice(0, 3)).toEqual(["A", 135, 60]);
    expect(ring[3]).toBeGreaterThan(disc[3] as number);
    // The character is white on the disc.
    expect(ctx.fillStyle).toBe("#FFFFFF");
  });

  it("draws the marks of one cell beside each other, without one covering another", () => {
    const xOf = (index: number): number => {
      const drawText = vi.fn<(text: string, x: number, y: number) => void>();
      drawRouteLayerMark(
        recordingCanvas().ctx,
        {
          key: String(index),
          color: "#047857",
          mark: "び",
          row: 3,
          col: 5,
          index,
          count: 2,
        },
        { cellSize: 30, isDarkMode: true, drawText },
      );
      return drawText.mock.calls[0][1];
    };
    const radius = Math.max(7, 30 * 0.28);
    expect(xOf(1) - xOf(0)).toBeGreaterThanOrEqual(radius * 2);
    // Around the middle of the cell.
    expect((xOf(0) + xOf(1)) / 2).toBeCloseTo(135);
  });
});

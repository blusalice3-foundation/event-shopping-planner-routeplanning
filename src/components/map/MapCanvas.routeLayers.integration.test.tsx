/**
 * The map draws the routes of everyone at once (SHR-ROUTE-010): the route of
 * the map itself as the device's own, and the routes given with it. What a
 * line and a mark look like is tested with `routeLayers`; here: which routes
 * are drawn, in which way, and when.
 */
import React from "react";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapRouteLayer } from "../../features/map/canvas/routeLayers";
import type { ShoppingItem } from "../../types/item";
import type { DayMapData, RouteSegment } from "../../types/map";
import type { MapRoutePoint } from "../../utils/mapRoutePoints";
import MapCanvas from "./MapCanvas";

const drawn = vi.hoisted(() => ({
  lines: [] as {
    color: string;
    pattern: number | null;
    segments: unknown;
    shift: number;
  }[],
  marks: [] as { key: string; mark: string; row: number; col: number }[],
  /** The texts written on the canvas (the numbers of the visits). */
  texts: [] as string[],
  /** The fill colour at each text. */
  textColours: [] as unknown[],
  /** The discs drawn, by their fill colour. */
  discs: [] as unknown[],
}));
vi.mock("../../features/map/canvas/routeLayers", async (original) => ({
  ...(await original<typeof import("../../features/map/canvas/routeLayers")>()),
  collectRouteLayerLine: (
    _batcher: unknown,
    route: { color: string; pattern: number | null; segments: unknown },
    options: { shift: number },
  ) => {
    drawn.lines.push({
      color: route.color,
      pattern: route.pattern,
      segments: route.segments,
      shift: options.shift,
    });
  },
  drawRouteLayerMark: (
    _ctx: unknown,
    mark: { key: string; mark: string; row: number; col: number },
  ) => {
    drawn.marks.push({
      key: mark.key,
      mark: mark.mark,
      row: mark.row,
      col: mark.col,
    });
  },
}));
vi.mock("../../features/map/routing/useRouteCalculation", () => ({
  useRouteCalculation: () => ({ result: [], pending: false }),
}));

const makeCanvasContext = () => {
  const target: Record<string, unknown> = {
    measureText: (text: string) => ({ width: text.length * 8 }),
    getLineDash: () => [],
    fillStyle: "",
    fillText: (text: string) => {
      drawn.texts.push(text);
      drawn.textColours.push(target.fillStyle);
    },
    arc: () => {
      drawn.discs.push(target.fillStyle);
    },
  };
  return new Proxy(target, {
    get(object, prop: string) {
      if (prop in object) return object[prop];
      return vi.fn();
    },
    set(object, prop: string, value) {
      object[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
};

const DAY = "1日目";
const cell = (row: number, col: number, value: number) => ({
  row,
  col,
  value,
  backgroundColor: null,
  borders: { top: null, right: null, bottom: null, left: null },
});
const mapData: DayMapData = {
  maxRow: 5,
  maxCol: 5,
  cells: [cell(2, 2, 1), cell(2, 4, 2)],
  mergedCells: [],
  blocks: [
    {
      name: "A",
      startRow: 1,
      startCol: 1,
      endRow: 5,
      endCol: 5,
      numberCells: [
        { row: 2, col: 2, value: 1 },
        { row: 2, col: 4, value: 2 },
      ],
    },
  ],
};
const item = (id: string, number: string): ShoppingItem => ({
  id,
  circle: id,
  eventDate: DAY,
  block: "A",
  number,
  title: "",
  price: null,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
});
const ITEMS = [item("one", "01a"), item("two", "02a")];

const point = (
  itemId: string,
  row: number,
  col: number,
  order: number,
): MapRoutePoint => ({
  itemId,
  row,
  col,
  order,
  priorityLevel: order === 0 ? "highest" : "none",
  groupKey: null,
  hallId: null,
  anchorLabel: itemId,
});
const leg = (from: [number, number], to: [number, number]): RouteSegment => ({
  fromRow: from[0],
  fromCol: from[1],
  toRow: to[0],
  toCol: to[1],
  path: [
    { row: from[0], col: from[1] },
    { row: to[0], col: to[1] },
  ],
});

const OWN_POINTS = [point("one", 2, 2, 0), point("two", 2, 4, 1)];
const OWN_SEGMENTS = [leg([2, 2], [2, 4])];
const SELF = { color: "#0369a1", mark: "自" };
const BEE: MapRouteLayer = {
  key: "uid-b",
  color: "#047857",
  mark: "び",
  pattern: 0,
  points: [point("two", 2, 4, 0), point("one", 2, 2, 1)],
  segments: [leg([2, 4], [2, 2])],
};
/** A member whose route has not arrived: a place, and no line. */
const CEE: MapRouteLayer = {
  key: "uid-c",
  color: "#92400e",
  mark: "し",
  pattern: 1,
  points: [],
  segments: [],
};
const LAYERS = { self: SELF, others: [BEE, CEE], slotCount: 3 };

const renderMap = (props: Partial<React.ComponentProps<typeof MapCanvas>>) => {
  const all: React.ComponentProps<typeof MapCanvas> = {
    mapData,
    mapName: "マップ",
    eventDate: DAY,
    items: ITEMS,
    executeModeItemIds: ["one", "two"],
    zoomLevel: 100,
    isRouteVisible: true,
    onCellClick: () => {},
    routePointsOverride: OWN_POINTS,
    routeSegmentsOverride: OWN_SEGMENTS,
    ...props,
  };
  return render(<MapCanvas {...all} />);
};
/** Waits until the map has been drawn, and for whatever follows at once. */
const settle = async () => {
  await waitFor(() =>
    expect(
      vi.mocked(HTMLCanvasElement.prototype.getContext),
    ).toHaveBeenCalled(),
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
};
const reset = () => {
  drawn.lines.length = 0;
  drawn.marks.length = 0;
  drawn.texts.length = 0;
  drawn.textColours.length = 0;
  drawn.discs.length = 0;
};
/** The lines of the last drawing: a drawing draws every route once. */
const lastLines = () => {
  const seen = new Set<string>();
  const lines: typeof drawn.lines = [];
  for (let index = drawn.lines.length - 1; index >= 0; index--) {
    const line = drawn.lines[index];
    if (seen.has(line.color)) break;
    seen.add(line.color);
    lines.unshift(line);
  }
  return lines;
};
const lastMarks = () => {
  const seen = new Set<string>();
  const marks: typeof drawn.marks = [];
  for (let index = drawn.marks.length - 1; index >= 0; index--) {
    const mark = drawn.marks[index];
    if (seen.has(mark.key)) break;
    seen.add(mark.key);
    marks.unshift(mark);
  }
  return marks;
};

beforeEach(() => {
  reset();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(280);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(280);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() =>
    makeCanvasContext(),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("the routes of everyone on the map", () => {
  it("draws only the route of the map, in the colours of the priorities, without them", async () => {
    renderMap({});
    // The numbers of the visits, in the colours of their priorities.
    await waitFor(() =>
      expect(drawn.discs).toEqual(
        expect.arrayContaining(["#EF4444", "#1976D2"]),
      ),
    );
    await settle();
    expect(drawn.texts).toEqual(expect.arrayContaining(["1", "2"]));
    expect(drawn.lines).toEqual([]);
    expect(drawn.marks).toEqual([]);
  });

  it("draws the own route unbroken and the others as broken lines, each in its colour and place", async () => {
    renderMap({ routeLayers: LAYERS });
    await waitFor(() => expect(drawn.lines.length).toBeGreaterThanOrEqual(2));
    const lines = lastLines();
    expect(
      lines.map(({ color, pattern, segments }) => ({
        color,
        pattern,
        segments,
      })),
    ).toEqual([
      { color: SELF.color, pattern: null, segments: OWN_SEGMENTS },
      { color: BEE.color, pattern: 0, segments: BEE.segments },
      // A member without a route keeps the place; no leg is drawn for it.
      { color: CEE.color, pattern: 1, segments: [] },
    ]);
    // Three places around the middle of the aisle: the own route first.
    const [own, bee, cee] = lines.map(({ shift }) => shift);
    expect(bee).toBe(0);
    expect(own).toBeLessThan(0);
    expect(cee).toBe(-own);
  });

  it("marks the first visit of every route that has one, with its character", async () => {
    renderMap({ routeLayers: LAYERS });
    await waitFor(() => expect(drawn.marks.length).toBeGreaterThanOrEqual(2));
    expect(lastMarks()).toEqual([
      { key: "self", mark: "自", row: 2, col: 2 },
      { key: BEE.key, mark: "び", row: 2, col: 4 },
    ]);
  });

  it("numbers the visits of the own route only, in the own colour", async () => {
    renderMap({ routeLayers: LAYERS });
    await waitFor(() => expect(drawn.lines.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(drawn.discs).toContain(SELF.color));
    await settle();
    // The discs of the numbers are in the own colour, not in a priority's,
    // and the visits of the other member get none.
    expect(drawn.discs).not.toContain("#EF4444");
    expect(drawn.discs).not.toContain("#1976D2");
    expect(drawn.discs).not.toContain(BEE.color);
    // The numbers are written in white on their discs.
    const onDiscs = drawn.texts.filter(
      (_text, index) => drawn.textColours[index] === "#FFFFFF",
    );
    expect(new Set(onDiscs)).toEqual(new Set(["1", "2"]));
  });

  it("draws the routes of the others when the own route has no line", async () => {
    renderMap({
      routeLayers: LAYERS,
      executeModeItemIds: [],
      routePointsOverride: [],
      routeSegmentsOverride: [],
    });
    await waitFor(() => expect(drawn.lines.length).toBeGreaterThanOrEqual(1));
    expect(lastLines().map(({ color }) => color)).toEqual([
      BEE.color,
      CEE.color,
    ]);
    await waitFor(() => expect(drawn.marks.length).toBeGreaterThanOrEqual(1));
    expect(lastMarks().map(({ key }) => key)).toEqual([BEE.key]);
  });

  it("draws no route at all while the line is switched off", async () => {
    renderMap({ routeLayers: LAYERS, isRouteVisible: false });
    // The map itself is drawn: the numbers of its cells.
    await waitFor(() => expect(drawn.texts.length).toBeGreaterThan(0));
    await settle();
    expect(drawn.lines).toEqual([]);
    expect(drawn.marks).toEqual([]);
  });

  // 挿入位置を選んでいる間は、自分の経路だけを、いつもの描き方で描く。
  it("draws only the own route while a place to insert is chosen on it", async () => {
    renderMap({ routeLayers: LAYERS, routeInsertSelectionActive: true });
    await waitFor(() => expect(drawn.discs).toContain("#EF4444"));
    await settle();
    expect(drawn.lines).toEqual([]);
    expect(drawn.marks).toEqual([]);
    expect(drawn.discs).not.toContain(SELF.color);
  });

  it("goes back to the usual drawing when the routes are taken away", async () => {
    const view = renderMap({ routeLayers: LAYERS });
    await waitFor(() => expect(drawn.lines.length).toBeGreaterThanOrEqual(2));
    await settle();
    reset();
    view.rerender(
      <MapCanvas
        mapData={mapData}
        mapName="マップ"
        eventDate={DAY}
        items={ITEMS}
        executeModeItemIds={["one", "two"]}
        zoomLevel={100}
        isRouteVisible={true}
        onCellClick={() => {}}
        routePointsOverride={OWN_POINTS}
        routeSegmentsOverride={OWN_SEGMENTS}
        routeLayers={null}
      />,
    );
    await waitFor(() => expect(drawn.discs).toContain("#EF4444"));
    expect(drawn.lines).toEqual([]);
    expect(drawn.marks).toEqual([]);
  });
});

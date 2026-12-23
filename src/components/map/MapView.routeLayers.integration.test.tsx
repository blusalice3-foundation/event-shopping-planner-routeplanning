/**
 * The map screen draws the routes of everyone at once (SHR-ROUTE-010): its
 * own route stays as it is, and for every other route it works out the
 * visits and the line in the same way, and gives them to the canvas.
 */
import { render, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../../types/item";
import type { DayMapData, RouteSegment } from "../../types/map";

const mapCanvasRenderSpy = vi.hoisted(() => vi.fn());
vi.mock("./MapCanvas", () => ({
  default: (props: unknown) => {
    mapCanvasRenderSpy(props);
    return <div data-testid="map-canvas-mock" />;
  },
}));

import MapView from "./MapView";
import { resolveMapRouteLayerPoints } from "./MapRouteLayerCalculation";

const item = (
  id: string,
  number: string,
  eventDate = "Day1",
): ShoppingItem => ({
  id,
  circle: id,
  eventDate,
  block: "A",
  number,
  title: "",
  price: null,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  priorityLevel: "none",
});

const mapData: DayMapData = {
  sheetName: "Day1マップ",
  rows: 5,
  cols: 5,
  maxRow: 5,
  maxCol: 5,
  cells: [],
  mergedCells: [],
  blocks: [
    {
      name: "A",
      startRow: 1,
      startCol: 1,
      endRow: 5,
      endCol: 5,
      numberCells: [
        { row: 1, col: 1, value: 1 },
        { row: 3, col: 1, value: 2 },
        { row: 5, col: 3, value: 3 },
      ],
    },
  ],
};
const ITEMS = [item("one", "01a"), item("two", "02a"), item("three", "03a")];

type CanvasProps = {
  executeModeItemIds: string[];
  routePointsOverride: { itemId: string }[];
  routeSegmentsOverride: RouteSegment[];
  routeLayers: {
    self: { color: string; mark: string };
    slotCount: number;
    others: {
      key: string;
      color: string;
      mark: string;
      pattern: number;
      points: { itemId: string; row: number; col: number }[];
      segments: RouteSegment[];
    }[];
  } | null;
};
const canvasProps = (): CanvasProps =>
  mapCanvasRenderSpy.mock.calls.at(-1)?.[0] as CanvasProps;

const SELF = { color: "#0369a1", mark: "自" };
const layer = (ownerId: string, pattern: number, executeItemIds: string[]) => ({
  ownerId,
  color: `#00000${pattern}`,
  mark: ownerId.slice(0, 1),
  pattern,
  executeItemIds,
  hallOrder: [],
});

const renderMap = (props: Partial<ComponentProps<typeof MapView>> = {}) => {
  const all: ComponentProps<typeof MapView> = {
    mapData,
    mapName: "Day1マップ",
    operationScope: '["event",0,"Day1","Day1マップ"]',
    items: ITEMS,
    executeModeItemIds: ["one", "two"],
    onAddToExecuteList: vi.fn(),
    onRemoveFromExecuteList: vi.fn(),
    onMoveToFirst: vi.fn(),
    onMoveToLast: vi.fn(),
    halls: [],
    hallRouteSettings: { hallOrder: [], hallVisitLists: [] },
    onUpdateHallRouteSettings: vi.fn(),
    ...props,
  };
  const view = render(<MapView {...all} />);
  return {
    ...view,
    update: (next: Partial<ComponentProps<typeof MapView>>) =>
      view.rerender(<MapView {...all} {...next} />),
  };
};

afterEach(() => {
  mapCanvasRenderSpy.mockClear();
});

describe("the routes of everyone on the map screen", () => {
  it("gives the canvas none while only one route is shown", () => {
    renderMap();
    expect(canvasProps().routeLayers).toBeNull();
  });

  it("keeps its own route and works the others out in their own order", async () => {
    renderMap({
      routeLayers: {
        self: SELF,
        others: [
          layer("bee", 0, ["three", "one"]),
          // Nothing received: the place is kept, and there is no line.
          layer("cee", 1, []),
        ],
      },
    });
    // The own route is the route of the map, as without the others.
    expect(canvasProps().executeModeItemIds).toEqual(["one", "two"]);
    expect(
      canvasProps().routePointsOverride.map((point) => point.itemId),
    ).toEqual(["one", "two"]);

    await waitFor(() =>
      expect(canvasProps().routeLayers?.others[0].points).toHaveLength(2),
    );
    const layers = canvasProps().routeLayers!;
    expect(layers.self).toEqual(SELF);
    // Oneself and the two others, whether or not a route is there.
    expect(layers.slotCount).toBe(3);
    expect(
      layers.others.map(({ key, color, mark, pattern }) => ({
        key,
        color,
        mark,
        pattern,
      })),
    ).toEqual([
      { key: "bee", color: "#000000", mark: "b", pattern: 0 },
      { key: "cee", color: "#000001", mark: "c", pattern: 1 },
    ]);
    const [bee, cee] = layers.others;
    expect(
      bee.points.map(({ itemId, row, col }) => [itemId, row, col]),
    ).toEqual([
      ["three", 5, 3],
      ["one", 1, 1],
    ]);
    // One leg, from the first visit to the second.
    expect(bee.segments).toHaveLength(1);
    expect(bee.segments[0].path[0]).toEqual({ row: 5, col: 3 });
    expect(bee.segments[0].path.at(-1)).toEqual({ row: 1, col: 1 });
    expect(cee.points).toEqual([]);
    expect(cee.segments).toEqual([]);
  });

  it("follows a route as it changes, and forgets a route that is taken away", async () => {
    const view = renderMap({
      routeLayers: { self: SELF, others: [layer("bee", 0, ["three", "one"])] },
    });
    await waitFor(() =>
      expect(canvasProps().routeLayers?.others[0].points).toHaveLength(2),
    );

    view.update({
      routeLayers: {
        self: SELF,
        others: [layer("bee", 0, ["two", "three", "one"])],
      },
    });
    await waitFor(() =>
      expect(
        canvasProps().routeLayers?.others[0].points.map(
          (point) => point.itemId,
        ),
      ).toEqual(["two", "three", "one"]),
    );
    expect(canvasProps().routeLayers?.others[0].segments).toHaveLength(2);

    // Another member in the place of the first: nothing of the first is left.
    view.update({
      routeLayers: { self: SELF, others: [layer("cee", 0, [])] },
    });
    await waitFor(() =>
      expect(canvasProps().routeLayers?.others.map(({ key }) => key)).toEqual([
        "cee",
      ]),
    );
    expect(canvasProps().routeLayers?.others[0].points).toEqual([]);

    view.update({ routeLayers: null });
    expect(canvasProps().routeLayers).toBeNull();
  });

  it("works out no line while the route is switched off", async () => {
    renderMap({
      externalIsRouteVisible: false,
      routeLayers: { self: SELF, others: [layer("bee", 0, ["three", "one"])] },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(canvasProps().routeLayers?.others[0]).toMatchObject({
      points: [],
      segments: [],
    });
  });
});

describe("the visits of a route drawn with the route of the map", () => {
  const context = {
    hallOrder: [],
    items: ITEMS,
    mapData,
    hallDefinitions: [],
    dayName: "Day1",
    selectedHallId: "all",
  };

  it("are the items of the route this device has, in the order of the route", () => {
    expect(
      resolveMapRouteLayerPoints({
        ...context,
        executeItemIds: ["three", "gone", "one"],
      }).map(({ itemId, row, col, order }) => [itemId, row, col, order]),
    ).toEqual([
      ["three", 5, 3, 0],
      ["one", 1, 1, 1],
    ]);
  });

  it("leave out the items of another day", () => {
    const other = item("later", "02a", "Day2");
    expect(
      resolveMapRouteLayerPoints({
        ...context,
        items: [...ITEMS, other],
        executeItemIds: ["later", "two"],
      }).map(({ itemId }) => itemId),
    ).toEqual(["two"]);
  });

  it("are none for a route without an item", () => {
    expect(
      resolveMapRouteLayerPoints({ ...context, executeItemIds: [] }),
    ).toEqual([]);
  });
});

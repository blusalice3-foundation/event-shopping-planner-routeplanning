/**
 * The map of the screen that takes a paused member's list over (design
 * 20.5): what it hands to the map of the application, and what a press on a
 * space does. The map itself is the application's own; here it is replaced
 * by what it is given.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type MapCanvas from "../../../components/map/MapCanvas";
import { shoppingItem } from "../../../test/sharingFakes";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData } from "../../../types/map";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import {
  TAKEOVER_MAP_HINT_TEXT,
  TAKEOVER_MAP_ZOOM_IN_LABEL,
  TAKEOVER_MAP_ZOOM_OUT_LABEL,
  takeoverMapMissingText,
  takeoverMapNoneText,
  takeoverMapPressText,
} from "../domain/takeoverTexts";
import SharingTakeoverMap from "./SharingTakeoverMap";
import { takeoverMapCells } from "./takeoverMapCells";

type MapProps = React.ComponentProps<typeof MapCanvas>;
const seen = vi.hoisted(() => ({ map: null as unknown }));
vi.mock("../../../components/map/MapCanvas", () => ({
  default: (props: unknown) => {
    seen.map = props;
    return <div data-testid="fake-map" />;
  },
}));
const map = (): MapProps => seen.map as MapProps;

const borders = { top: null, right: null, bottom: null, left: null };
// あ-01 to あ-04 lie in row 2, columns 2 to 5.
const mapData: DayMapData = {
  maxRow: 4,
  maxCol: 6,
  cells: [1, 2, 3, 4].map((value) => ({
    row: 2,
    col: value + 1,
    value,
    backgroundColor: null,
    borders,
  })),
  mergedCells: [],
  blocks: [
    {
      name: "あ",
      startRow: 2,
      startCol: 2,
      endRow: 2,
      endCol: 5,
      numberCells: [1, 2, 3, 4].map((value) => ({
        row: 2,
        col: value + 1,
        value,
      })),
    },
  ],
};
// `b` and `x` share the space あ-02; `gone` has no place on the map.
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("x", { number: "02b" }),
  shoppingItem("c", { number: "03a" }),
  shoppingItem("gone", { number: "09a" }),
];
const places: ExternalRoutePlaces = {
  dayKey: "1日目",
  items: ITEMS,
  itemIds: [],
  visits: [],
  keys: new Map(),
  mapData,
  mapName: "1日目マップ",
  halls: [],
  hallOrder: [],
};
const byId = (itemId: string): ShoppingItem =>
  ITEMS.find((item) => item.id === itemId)!;
const pressSpace = (...itemIds: string[]): void =>
  act(() => map().onCellClick(2, 0, itemIds.map(byId)));

const renderMap = (
  more: {
    free?: string[];
    chosen?: string[];
    enabled?: boolean;
  } = {},
) => {
  const onToggle = vi.fn<(itemIds: readonly string[]) => void>();
  const view = render(
    <SharingTakeoverMap
      places={places}
      items={ITEMS}
      free={new Set(more.free ?? ["a", "b", "x", "c", "gone"])}
      chosen={more.chosen ?? []}
      enabled={more.enabled ?? true}
      onToggle={onToggle}
    />,
  );
  return { onToggle, view };
};

beforeEach(() => {
  seen.map = null;
});

describe("the cells of the items that are left", () => {
  it("tells the cell of each item, and the items without one", () => {
    const { cells, missing } = takeoverMapCells(mapData, ITEMS);

    expect(Object.fromEntries(cells)).toEqual({
      a: { row: 2, col: 2 },
      b: { row: 2, col: 3 },
      x: { row: 2, col: 3 },
      c: { row: 2, col: 4 },
    });
    expect(missing).toEqual(["gone"]);
  });
});

describe("what the map is given", () => {
  it("shows the items that are left, with the chosen ones as the list of the map", () => {
    renderMap({ chosen: ["a", "x"] });

    expect(map().mapData).toBe(mapData);
    expect(map().mapName).toBe("1日目マップ");
    expect(map().eventDate).toBe("1日目");
    expect(map().items.map((item) => item.id)).toEqual([
      "a",
      "b",
      "x",
      "c",
      "gone",
    ]);
    expect(map().executeModeItemIds).toEqual(["a", "x"]);
    expect(map().forceRouteVisible).toBe(true);
  });

  it("hands over one segment of a single cell: the numbers are drawn, no line is", () => {
    // The map draws the numbers of a route only where the route has a
    // segment, and draws a line only for a segment of two cells or more.
    const { view } = renderMap({ chosen: ["b", "c"] });
    expect(map().routeSegmentsOverride).toEqual([
      {
        fromRow: 2,
        fromCol: 3,
        toRow: 2,
        toCol: 3,
        path: [{ row: 2, col: 3 }],
      },
    ]);
    view.unmount();

    renderMap({ chosen: [] });
    expect(map().routePointsOverride).toEqual([]);
    expect(map().routeSegmentsOverride).toEqual([]);
  });

  it("numbers each chosen space once, in the order of the member's list", () => {
    renderMap({ chosen: ["a", "b", "x", "c", "gone"] });

    expect(
      map().routePointsOverride?.map((point) => [
        point.itemId,
        point.row,
        point.col,
        point.order,
      ]),
    ).toEqual([
      ["a", 2, 2, 0],
      ["b", 2, 3, 1],
      ["c", 2, 4, 2],
    ]);
    expect(screen.getByTestId("sharing-takeover-map")).toHaveAttribute(
      "data-chosen-spaces",
      "3",
    );
  });

  it("counts the items the map has no place for", () => {
    renderMap();

    expect(screen.getByTestId("sharing-takeover-map")).toHaveTextContent(
      TAKEOVER_MAP_HINT_TEXT,
    );
    expect(
      screen.getByTestId("sharing-takeover-map-missing"),
    ).toHaveTextContent(takeoverMapMissingText(1));
  });

  it("changes the zoom with its buttons", () => {
    renderMap();
    const before = map().zoomLevel;

    fireEvent.click(
      screen.getByRole("button", { name: TAKEOVER_MAP_ZOOM_IN_LABEL }),
    );
    expect(map().zoomLevel).toBeGreaterThan(before);
    fireEvent.click(
      screen.getByRole("button", { name: TAKEOVER_MAP_ZOOM_OUT_LABEL }),
    );
    expect(map().zoomLevel).toBe(before);
  });
});

describe("a press on a space", () => {
  it("chooses the items of the space that can be taken, and says so", () => {
    const { onToggle } = renderMap({ chosen: ["a"] });

    pressSpace("b", "x");

    expect(onToggle).toHaveBeenCalledWith(["b", "x"]);
    expect(screen.getByTestId("sharing-takeover-map-said")).toHaveTextContent(
      takeoverMapPressText("あ-02a", 2, true),
    );
  });

  it("takes them out again when all of them are chosen", () => {
    const { onToggle } = renderMap({ chosen: ["b", "x"] });

    pressSpace("b", "x");

    expect(onToggle).toHaveBeenCalledWith(["b", "x"]);
    expect(screen.getByTestId("sharing-takeover-map-said")).toHaveTextContent(
      takeoverMapPressText("あ-02a", 2, false),
    );
  });

  it("leaves out an item of the space somebody has taken", () => {
    const { onToggle } = renderMap({ free: ["a", "x", "c"] });

    pressSpace("b", "x");

    expect(onToggle).toHaveBeenCalledWith(["x"]);
    expect(screen.getByTestId("sharing-takeover-map-said")).toHaveTextContent(
      takeoverMapPressText("あ-02a", 1, true),
    );
  });

  it("says why nothing happens where nothing can be taken", () => {
    const { onToggle } = renderMap({ free: ["a"] });

    pressSpace("c");

    expect(onToggle).not.toHaveBeenCalled();
    expect(screen.getByTestId("sharing-takeover-map-said")).toHaveTextContent(
      takeoverMapNoneText("あ-03a"),
    );
  });

  it("does nothing on a space without an item, nor while a request runs", () => {
    const first = renderMap();
    pressSpace();
    expect(first.onToggle).not.toHaveBeenCalled();
    expect(screen.queryByTestId("sharing-takeover-map-said")).toBeNull();
    first.view.unmount();

    const { onToggle } = renderMap({ enabled: false });
    pressSpace("a");
    expect(onToggle).not.toHaveBeenCalled();
  });
});

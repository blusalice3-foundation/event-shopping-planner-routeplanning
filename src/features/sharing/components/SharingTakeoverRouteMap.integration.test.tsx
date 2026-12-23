/**
 * The map that shows the order a takeover would bring (design 20.6): what it
 * hands to the map of the application, and what a press on a cell does. The
 * map itself is the application's own; here it is replaced by what it is
 * given.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type MapCanvas from "../../../components/map/MapCanvas";
import { shoppingItem } from "../../../test/sharingFakes";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData } from "../../../types/map";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import type { WalkCell } from "../domain/takeoverDistances";
import type { TakeoverOrderVisit } from "../domain/takeoverOrder";
import {
  TAKEOVER_CALCULATING_TEXT,
  TAKEOVER_ROUTE_HINT_TEXT,
  TAKEOVER_ROUTE_HINT_LATER_TEXT,
  TAKEOVER_ROUTE_START_NOTE_TEXT,
  TAKEOVER_START_PICKING_TEXT,
} from "../domain/takeoverTexts";
import SharingTakeoverRouteMap from "./SharingTakeoverRouteMap";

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
// あ-01 to あ-04 lie in row 2, columns 2 to 5; row 3 is the aisle.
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
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a", priorityLevel: "priority" }),
  shoppingItem("c", { number: "03a" }),
  shoppingItem("d", { number: "04a" }),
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
const visit = (
  itemId: string,
  col: number | null,
  more: Partial<TakeoverOrderVisit> = {},
): TakeoverOrderVisit => ({
  key: itemId,
  group: "hall",
  cell: col === null ? null : { row: 2, col },
  done: false,
  taken: false,
  itemIds: [itemId],
  ...more,
});
// `a` is dealt with, `gone` has no place: neither carries a turn.
const VISITS: TakeoverOrderVisit[] = [
  visit("a", 2, { done: true }),
  visit("c", 4),
  visit("b", 3, { taken: true }),
  visit("gone", null, { taken: true }),
  visit("d", 5),
];

const renderMap = (
  more: {
    visits?: readonly TakeoverOrderVisit[] | null;
    walk?: readonly TakeoverOrderVisit[] | null;
    phased?: boolean;
    start?: WalkCell | null;
    pending?: boolean;
    picking?: boolean;
  } = {},
) => {
  const onPick = vi.fn<(cell: WalkCell) => void>();
  const onCancelPick = vi.fn<() => void>();
  const view = render(
    <SharingTakeoverRouteMap
      places={places}
      items={ITEMS}
      visits={more.visits === undefined ? VISITS : more.visits}
      walk={more.walk}
      phased={more.phased}
      start={more.start === undefined ? { row: 3, col: 2 } : more.start}
      pending={more.pending ?? false}
      picking={more.picking ?? false}
      onPick={onPick}
      onCancelPick={onCancelPick}
    />,
  );
  return { onPick, onCancelPick, view };
};
const root = () => screen.getByTestId("sharing-takeover-route-map");

beforeEach(() => {
  seen.map = null;
});

describe("what the map is given", () => {
  it("numbers the visits that are still to be gone to, in their order", () => {
    renderMap();

    expect(
      map().routePointsOverride!.map((point) => [
        point.itemId,
        point.row,
        point.col,
        point.order,
        point.priorityLevel,
        point.anchorLabel,
      ]),
    ).toEqual([
      ["c", 2, 4, 0, "none", "あ-03a"],
      ["b", 2, 3, 1, "priority", "あ-02a"],
      ["d", 2, 5, 2, "none", "あ-04a"],
    ]);
    expect(root()).toHaveAttribute("data-route-visits", "3");
    expect(map().forceRouteVisible).toBe(true);
    // The items of the list after the takeover, for the colours of the map.
    expect(map().executeModeItemIds).toEqual(["a", "c", "b", "gone", "d"]);
    expect(map().items.map((item) => item.id)).toEqual(
      ITEMS.map((item) => item.id),
    );
  });

  it("follows the way where it is not the order of the list (SHR-DEC-226)", () => {
    const [, c, b, , d] = VISITS;
    // `c` holds items of two phases: the way comes to it twice.
    renderMap({ walk: [c!, d!, b!, c!], phased: true });

    expect(
      map().routePointsOverride!.map((point) => [point.itemId, point.order]),
    ).toEqual([
      ["c", 0],
      ["d", 1],
      ["b", 2],
    ]);
    expect(
      map().routeSegmentsOverride!.map((segment) => [
        segment.fromCol,
        segment.toCol,
      ]),
    ).toEqual([
      [2, 4],
      [4, 5],
      [5, 3],
      [3, 4],
    ]);
    // The colours of the map still come from the list.
    expect(map().executeModeItemIds).toEqual(["a", "c", "b", "gone", "d"]);
    expect(root()).toHaveTextContent(TAKEOVER_ROUTE_HINT_LATER_TEXT);
  });

  it("draws the way from the place it starts at, and frames that place", () => {
    renderMap();

    // No worker in this environment: the way is there at once.
    const segments = map().routeSegmentsOverride!;
    expect(
      segments.map((segment) => [
        segment.fromRow,
        segment.fromCol,
        segment.toRow,
        segment.toCol,
      ]),
    ).toEqual([
      [3, 2, 2, 4],
      [2, 4, 2, 3],
      [2, 3, 2, 5],
    ]);
    expect(root()).toHaveAttribute("data-route-segments", "3");
    expect(map().markedCell).toEqual({ row: 3, col: 2 });
    expect(root()).toHaveAttribute("data-route-start", "3-2");
    expect(root()).toHaveTextContent(
      TAKEOVER_ROUTE_HINT_TEXT + TAKEOVER_ROUTE_START_NOTE_TEXT,
    );
  });

  it("draws the numbers without a line where there is no way to draw", () => {
    // One visit, and no place to start at.
    renderMap({ visits: [visit("c", 4)], start: null });

    expect(map().routePointsOverride).toHaveLength(1);
    expect(root()).toHaveAttribute("data-route-segments", "0");
    // One segment of a single cell: the map draws the number, and no line.
    expect(map().routeSegmentsOverride).toEqual([
      {
        fromRow: 2,
        fromCol: 4,
        toRow: 2,
        toCol: 4,
        path: [{ row: 2, col: 4 }],
      },
    ]);
    expect(map().markedCell).toBeNull();
    expect(root()).toHaveAttribute("data-route-start", "");
  });

  it("does not start the way twice at the first visit", () => {
    renderMap({
      visits: [visit("c", 4), visit("d", 5)],
      start: { row: 2, col: 4 },
    });

    expect(
      map().routeSegmentsOverride!.map((segment) => [
        segment.fromCol,
        segment.toCol,
      ]),
    ).toEqual([[4, 5]]);
  });

  it("says that the order is being worked out, and shows no turn meanwhile", () => {
    renderMap({ visits: null, pending: true });

    expect(root()).toHaveTextContent(TAKEOVER_CALCULATING_TEXT);
    expect(map().routePointsOverride).toEqual([]);
    expect(map().routeSegmentsOverride).toEqual([]);
    // The place the way starts at is shown all the same.
    expect(map().markedCell).toEqual({ row: 3, col: 2 });
  });
});

describe("a press on the map", () => {
  it("does nothing while the order is only shown", () => {
    const { onPick } = renderMap();

    act(() => map().onCellClick(2, 3, [ITEMS[1]!]));
    act(() => map().onCellClick(3, 5, []));

    expect(onPick).not.toHaveBeenCalled();
  });

  it("names the cell the way starts at while that is asked for", () => {
    const { onPick, onCancelPick } = renderMap({ picking: true });

    expect(root()).toHaveAttribute("data-route-picking", "true");
    expect(root()).toHaveTextContent(TAKEOVER_START_PICKING_TEXT);
    // An aisle, and a space: either can be where the user stands.
    act(() => map().onCellClick(3, 5, []));
    act(() => map().onCellClick(2, 3, [ITEMS[1]!]));

    expect(onPick.mock.calls).toEqual([
      [{ row: 3, col: 5 }],
      [{ row: 2, col: 3 }],
    ]);

    fireEvent.click(screen.getByTestId("sharing-takeover-start-cancel"));
    expect(onCancelPick).toHaveBeenCalledTimes(1);
  });
});

describe("the zoom of the map", () => {
  it("is changed by the buttons, and by the map itself", () => {
    renderMap();
    const before = map().zoomLevel;

    fireEvent.click(screen.getByRole("button", { name: /拡大/ }));
    expect(map().zoomLevel).toBeGreaterThan(before);
    fireEvent.click(screen.getByRole("button", { name: /縮小/ }));
    expect(map().zoomLevel).toBe(before);
    act(() => map().onZoomChange!(140));
    expect(map().zoomLevel).toBe(140);
  });
});

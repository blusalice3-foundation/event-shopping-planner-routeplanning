/**
 * The map of the screen that decides where a received item is visited
 * (design 19.5): what it hands to the map of the application, and what a
 * press on the route does. The map itself is the application's own; here it
 * is replaced by what it is given.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type MapCanvas from "../../../components/map/MapCanvas";
import { shoppingItem } from "../../../test/sharingFakes";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData } from "../../../types/map";
import type { MapRouteHitResult } from "../../../utils/mapRouteHitTest";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import {
  PLACE_MAP_NO_CELL_TEXT,
  PLACE_MAP_NO_ROUTE_TEXT,
  PLACE_MAP_WAIT_TEXT,
  PLACE_MAP_ZOOM_IN_LABEL,
  PLACE_MAP_ZOOM_OUT_LABEL,
} from "../domain/handoffTexts";
import SharingPlaceMap from "./SharingPlaceMap";

type MapProps = React.ComponentProps<typeof MapCanvas>;
const seen = vi.hoisted(() => ({
  map: null as unknown,
  calculation: {
    segments: [{ id: "segment" }] as unknown[],
    pending: false,
    error: null as string | null,
  },
  asked: null as unknown,
}));
vi.mock("../../../components/map/MapCanvas", () => ({
  default: (props: unknown) => {
    seen.map = props;
    return <div data-testid="fake-map" />;
  },
}));
vi.mock("../../map/routing/useRouteCalculation", () => ({
  useRouteCalculation: (job: unknown) => {
    seen.asked = job;
    return {
      result: { mapInsertRouteSegments: seen.calculation.segments },
      pending: seen.calculation.pending,
      error: seen.calculation.error,
    };
  },
}));
const map = (): MapProps => seen.map as MapProps;
const hit = (result: MapRouteHitResult): void =>
  act(() => map().onRouteInsertHit?.(result));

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
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "03a" }),
  shoppingItem("p", { number: "04a", priorityLevel: "priority" }),
  shoppingItem("gone", { number: "09a" }),
];
const places = (itemIds: string[]): ExternalRoutePlaces => ({
  dayKey: "1日目",
  items: ITEMS,
  itemIds,
  visits: [],
  keys: new Map(),
  mapData,
  mapName: "1日目マップ",
  halls: [],
  hallOrder: [],
});
const renderMap = (
  itemIds: string[],
  itemId: string,
  more: { hereItemId?: string | null; enabled?: boolean } = {},
) => {
  const onPick = vi.fn<(anchorItemId: string) => void>();
  render(
    <SharingPlaceMap
      places={places(itemIds)}
      itemId={itemId}
      hereItemId={more.hereItemId ?? null}
      enabled={more.enabled ?? true}
      onPick={onPick}
    />,
  );
  return onPick;
};
const root = () => screen.getByTestId("sharing-place-map");

beforeEach(() => {
  seen.map = null;
  seen.asked = null;
  seen.calculation = {
    segments: [{ id: "segment" }],
    pending: false,
    error: null,
  };
});

describe("the map that places a received item", () => {
  it("shows the route of the list without the item, and marks the item's space and the place the user was at", () => {
    renderMap(["a", "b", "c"], "c", { hereItemId: "b" });

    expect(root()).toHaveAttribute("data-place-map-ready", "true");
    expect(map().routePointsOverride?.map((point) => point.itemId)).toEqual([
      "a",
      "b",
    ]);
    expect(map().routeSegmentsOverride).toEqual([{ id: "segment" }]);
    expect(map().forceRouteVisible).toBe(true);
    expect(map().routeInsertSelectionActive).toBe(true);
    expect(map().mapName).toBe("1日目マップ");
    expect(map().eventDate).toBe("1日目");
    // The received item is at あ-03, the user at あ-02.
    expect(map().markedCell).toEqual({ row: 2, col: 4 });
    expect(map().highlightedCell).toEqual({ row: 2, col: 3 });
    // The route is asked for as the smart insertion of the map asks.
    expect(seen.asked).toMatchObject({
      kind: "pair",
      params: { includeDisplayRoute: false, includeMapInsertRoute: true },
    });
    expect(screen.queryByTestId("sharing-place-map-trouble")).toBeNull();
  });

  it("places the item after the visit of a pressed line or number", () => {
    const onPick = renderMap(["a", "b", "c"], "c");
    hit({ type: "line", fromItemId: "a", segment: {} as never });
    expect(onPick).toHaveBeenLastCalledWith("a");
    hit({ type: "marker", itemId: "b", order: 1, duplicateCandidates: [] });
    expect(onPick).toHaveBeenLastCalledWith("b");
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  it("asks which visit is meant where several share a number", () => {
    const onPick = renderMap(["a", "b", "c"], "c");
    hit({
      type: "marker",
      itemId: "a",
      order: 0,
      duplicateCandidates: [
        { itemId: "a", order: 0 },
        { itemId: "b", order: 1 },
      ],
    });
    expect(onPick).not.toHaveBeenCalled();
    const choice = screen.getByTestId("sharing-place-map-candidates");
    const buttons = within(choice).getAllByRole("button");
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(onPick).toHaveBeenCalledWith("b");
    expect(screen.queryByTestId("sharing-place-map-candidates")).toBeNull();
  });

  it("refuses a place of another priority, as the smart insertion does", () => {
    const onPick = renderMap(["a", "b", "p", "c"], "c");
    hit({ type: "marker", itemId: "p", order: 2, duplicateCandidates: [] });
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByTestId("sharing-place-map-refusal")).toHaveTextContent(
      "ホールまたは優先度が異なります",
    );
    // The next press that is allowed takes the refusal away.
    hit({ type: "marker", itemId: "a", order: 0, duplicateCandidates: [] });
    expect(onPick).toHaveBeenCalledWith("a");
    expect(screen.queryByTestId("sharing-place-map-refusal")).toBeNull();
  });

  it("does nothing on a press while a change is on its way", () => {
    const onPick = renderMap(["a", "b", "c"], "c", { enabled: false });
    expect(map().routeInsertSelectionActive).toBe(false);
    hit({ type: "line", fromItemId: "a", segment: {} as never });
    expect(onPick).not.toHaveBeenCalled();
  });

  it("sends an item the map does not hold to the list of the visits", () => {
    renderMap(["a", "b", "gone"], "gone");
    expect(root()).toHaveAttribute("data-place-map-ready", "false");
    expect(screen.getByTestId("sharing-place-map-trouble")).toHaveTextContent(
      PLACE_MAP_NO_CELL_TEXT,
    );
    expect(map().routeInsertSelectionActive).toBe(false);
    expect(map().routePointsOverride).toEqual([]);
    expect(map().markedCell).toBeNull();
  });

  it("says so when the list has no route to press", () => {
    renderMap(["a", "c"], "c");
    expect(screen.getByTestId("sharing-place-map-trouble")).toHaveTextContent(
      PLACE_MAP_NO_ROUTE_TEXT,
    );
    expect(seen.asked).toMatchObject({
      params: { includeMapInsertRoute: false },
    });
    expect(map().routeInsertSelectionActive).toBe(false);
  });

  it("waits for the route, and says what went wrong with it", () => {
    seen.calculation = { segments: [], pending: true, error: null };
    const view = render(
      <SharingPlaceMap
        places={places(["a", "b", "c"])}
        itemId="c"
        hereItemId={null}
        enabled
        onPick={() => {}}
      />,
    );
    expect(screen.getByTestId("sharing-place-map-trouble")).toHaveTextContent(
      PLACE_MAP_WAIT_TEXT,
    );
    expect(map().routeInsertSelectionActive).toBe(false);
    seen.calculation = { segments: [], pending: false, error: "経路なし" };
    view.rerender(
      <SharingPlaceMap
        places={places(["a", "b", "c"])}
        itemId="c"
        hereItemId={null}
        enabled
        onPick={() => {}}
      />,
    );
    expect(screen.getByTestId("sharing-place-map-trouble")).toHaveTextContent(
      "経路なし",
    );
  });

  it("makes the map larger and smaller with its two buttons, within the limits of the map", () => {
    renderMap(["a", "b", "c"], "c");
    expect(map().zoomLevel).toBe(100);
    fireEvent.click(
      screen.getByRole("button", { name: PLACE_MAP_ZOOM_IN_LABEL }),
    );
    expect(map().zoomLevel).toBe(120);
    const smaller = screen.getByRole("button", {
      name: PLACE_MAP_ZOOM_OUT_LABEL,
    });
    for (let count = 0; count < 20; count++) fireEvent.click(smaller);
    expect(map().zoomLevel).toBe(15);
  });
});

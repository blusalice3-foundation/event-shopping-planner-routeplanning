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
  PLACE_MAP_AFTER_LABEL,
  PLACE_MAP_BEFORE_LABEL,
  PLACE_MAP_CANCEL_LABEL,
  PLACE_MAP_NO_CELL_TEXT,
  PLACE_MAP_NO_ROUTE_TEXT,
  PLACE_MAP_NOW_TEXT,
  PLACE_MAP_WAIT_TEXT,
  PLACE_MAP_ZOOM_IN_LABEL,
  PLACE_MAP_ZOOM_OUT_LABEL,
  placeMapSideText,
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
  const onPick =
    vi.fn<(anchorItemId: string, position: "before" | "after") => void>();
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
/** The question a pressed number asks: in front of the visit or after it. */
const side = () => screen.getByTestId("sharing-place-map-side");
const number = (itemId: string, order: number): void =>
  hit({ type: "marker", itemId, order, duplicateCandidates: [] });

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
  it("shows the route of the list with the item where it is now (SHR-DEC-153), and marks the item's space and the place the user was at", () => {
    renderMap(["a", "c", "b"], "c", { hereItemId: "b" });

    expect(root()).toHaveAttribute("data-place-map-ready", "true");
    expect(map().routePointsOverride?.map((point) => point.itemId)).toEqual([
      "a",
      "c",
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

  it("places the item after the first visit of a pressed line", () => {
    const onPick = renderMap(["a", "b", "c"], "c");
    hit({ type: "line", fromItemId: "a", segment: {} as never });
    expect(onPick).toHaveBeenLastCalledWith("a", "after");
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("sharing-place-map-side")).toBeNull();
  });

  it("asks whether the item goes in front of or after the visit of a pressed number (SHR-DEC-109)", () => {
    const onPick = renderMap(["a", "b", "c"], "c");
    number("b", 1);
    // Nothing is placed by the press itself.
    expect(onPick).not.toHaveBeenCalled();
    expect(side()).toHaveTextContent(placeMapSideText("2番（あ-02a）"));
    fireEvent.click(
      within(side()).getByRole("button", { name: PLACE_MAP_BEFORE_LABEL }),
    );
    expect(onPick).toHaveBeenLastCalledWith("b", "before");
    expect(screen.queryByTestId("sharing-place-map-side")).toBeNull();

    number("a", 0);
    expect(side()).toHaveTextContent(placeMapSideText("1番（あ-01a）"));
    fireEvent.click(
      within(side()).getByRole("button", { name: PLACE_MAP_AFTER_LABEL }),
    );
    expect(onPick).toHaveBeenLastCalledWith("a", "after");
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  it("takes the question back with やめる, and with a press on a line", () => {
    const onPick = renderMap(["a", "b", "c"], "c");
    number("b", 1);
    fireEvent.click(
      within(side()).getByRole("button", { name: PLACE_MAP_CANCEL_LABEL }),
    );
    expect(screen.queryByTestId("sharing-place-map-side")).toBeNull();
    expect(onPick).not.toHaveBeenCalled();

    number("b", 1);
    hit({ type: "line", fromItemId: "a", segment: {} as never });
    expect(screen.queryByTestId("sharing-place-map-side")).toBeNull();
    expect(onPick).toHaveBeenCalledTimes(1);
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
    expect(buttons[1]).toHaveTextContent("2番（あ-02a）");
    fireEvent.click(buttons[1]);
    // The visit is chosen: in front of it or after it is asked next.
    expect(screen.queryByTestId("sharing-place-map-candidates")).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(
      within(side()).getByRole("button", { name: PLACE_MAP_AFTER_LABEL }),
    );
    expect(onPick).toHaveBeenCalledWith("b", "after");
  });

  it("refuses a place of another priority, as the smart insertion does", () => {
    const onPick = renderMap(["a", "b", "p", "c"], "c");
    hit({ type: "marker", itemId: "p", order: 2, duplicateCandidates: [] });
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByTestId("sharing-place-map-refusal")).toHaveTextContent(
      "ホールまたは優先度が異なります",
    );
    // Nothing is asked about a visit the item may not go next to.
    expect(screen.queryByTestId("sharing-place-map-side")).toBeNull();
    // The next press that is allowed takes the refusal away.
    hit({ type: "marker", itemId: "a", order: 0, duplicateCandidates: [] });
    expect(screen.queryByTestId("sharing-place-map-refusal")).toBeNull();
    fireEvent.click(
      within(side()).getByRole("button", { name: PLACE_MAP_AFTER_LABEL }),
    );
    expect(onPick).toHaveBeenCalledWith("a", "after");
  });

  it("does nothing on a press while a change is on its way", () => {
    const onPick = renderMap(["a", "b", "c"], "c", { enabled: false });
    expect(map().routeInsertSelectionActive).toBe(false);
    hit({ type: "line", fromItemId: "a", segment: {} as never });
    number("b", 1);
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.queryByTestId("sharing-place-map-side")).toBeNull();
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
    // The received item is the only visit of the route.
    renderMap(["c"], "c");
    expect(screen.getByTestId("sharing-place-map-trouble")).toHaveTextContent(
      PLACE_MAP_NO_ROUTE_TEXT,
    );
    expect(seen.asked).toMatchObject({
      params: { includeMapInsertRoute: false },
    });
    expect(map().routeInsertSelectionActive).toBe(false);
  });

  it("has a route to press with one other visit: the item is a visit of the route", () => {
    const onPick = renderMap(["a", "c"], "c");
    expect(root()).toHaveAttribute("data-place-map-ready", "true");
    expect(map().routeInsertSelectionActive).toBe(true);
    number("a", 0);
    fireEvent.click(
      within(side()).getByRole("button", { name: PLACE_MAP_BEFORE_LABEL }),
    );
    expect(onPick).toHaveBeenCalledWith("a", "before");
  });

  it("says that the item is there already on a press on its own number or on a line that ends at it", () => {
    const onPick = renderMap(["a", "c", "b"], "c");
    const refusal = () => screen.getByTestId("sharing-place-map-refusal");
    // Its own number.
    number("c", 1);
    expect(refusal()).toHaveTextContent(PLACE_MAP_NOW_TEXT);
    expect(screen.queryByTestId("sharing-place-map-side")).toBeNull();
    // A press on nothing takes that back.
    act(() => map().onRouteInsertMiss?.({ kind: "blank" }));
    expect(screen.queryByTestId("sharing-place-map-refusal")).toBeNull();
    // The line from the visit before it, and the line to the visit after it.
    hit({ type: "line", fromItemId: "a", segment: {} as never });
    expect(refusal()).toHaveTextContent(PLACE_MAP_NOW_TEXT);
    act(() => map().onRouteInsertMiss?.({ kind: "cell" }));
    hit({ type: "line", fromItemId: "c", segment: {} as never });
    expect(refusal()).toHaveTextContent(PLACE_MAP_NOW_TEXT);
    act(() => map().onRouteInsertMiss?.({ kind: "cell" }));
    hit({
      type: "line",
      fromItemId: "x",
      segment: { toItemId: "c" } as never,
    });
    expect(refusal()).toHaveTextContent(PLACE_MAP_NOW_TEXT);
    expect(onPick).not.toHaveBeenCalled();
    // Another visit of the route is asked about as before.
    number("b", 2);
    expect(screen.queryByTestId("sharing-place-map-refusal")).toBeNull();
    expect(side()).toHaveTextContent(placeMapSideText("3番（あ-02a）"));
  });

  it("asks about the other visit where the item shares a number with one", () => {
    const onPick = renderMap(["a", "c", "b"], "c");
    hit({
      type: "marker",
      itemId: "a",
      order: 0,
      duplicateCandidates: [
        { itemId: "a", order: 0 },
        { itemId: "c", order: 1 },
      ],
    });
    // The item itself is no choice: the one other visit is asked about.
    expect(screen.queryByTestId("sharing-place-map-candidates")).toBeNull();
    expect(side()).toHaveTextContent(placeMapSideText("1番（あ-01a）"));
    expect(onPick).not.toHaveBeenCalled();
  });

  it("keeps a question while the list is read again unchanged, and drops it when the route changes", () => {
    const again = (itemIds: string[]) => (
      <SharingPlaceMap
        places={places(itemIds)}
        itemId="c"
        hereItemId={null}
        enabled
        onPick={() => {}}
      />
    );
    const view = render(again(["a", "b", "c"]));
    number("b", 1);
    expect(side()).toBeInTheDocument();
    // A change of another member: the list is read again, the route is the same.
    view.rerender(again(["a", "b", "c"]));
    expect(side()).toHaveTextContent(placeMapSideText("2番（あ-02a）"));
    // The route itself changed: the question was about another route.
    view.rerender(again(["b", "a", "c"]));
    expect(screen.queryByTestId("sharing-place-map-side")).toBeNull();
  });

  it("has the map drawn again when the size of its container changes", () => {
    let resized: (() => void) | null = null;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    try {
      renderMap(["a", "b", "c"], "c");
      const before = map().markedCell;
      const container = screen.getByTestId("fake-map").parentElement!;
      Object.defineProperty(container, "clientWidth", { value: 640 });
      Object.defineProperty(container, "clientHeight", { value: 360 });
      act(() => resized?.());
      // The same cell as a new object: the map takes that as a reason to draw.
      expect(map().markedCell).toEqual(before);
      expect(map().markedCell).not.toBe(before);
      // The same size again is no reason.
      const after = map().markedCell;
      act(() => resized?.());
      expect(map().markedCell).toBe(after);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says and asks below the map, so that the map does not move", () => {
    renderMap(["a", "b", "p", "c"], "c");
    const below = (testId: string): void => {
      const position = screen
        .getByTestId("fake-map")
        .compareDocumentPosition(screen.getByTestId(testId));
      expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    };
    hit({ type: "marker", itemId: "p", order: 2, duplicateCandidates: [] });
    below("sharing-place-map-refusal");
    number("a", 0);
    below("sharing-place-map-side");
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

/**
 * The map draws a mark on the cells whose items have an open offer to hand
 * them over (SHR-HAND-011). What the mark looks like is tested with
 * `cellHandoffMarks`; here: which cells get one, and when.
 */
import React from "react";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ExternalHandoffMark,
  ExternalMemberPlacements,
} from "../../app/ports/MemberPlacementPort";
import type { ShoppingItem } from "../../types/item";
import type { DayMapData } from "../../types/map";
import MapCanvas from "./MapCanvas";

const drawn = vi.hoisted(() => ({
  calls: [] as {
    mark: unknown;
    rect: { x: number; y: number; width: number; height: number };
    options: { isDarkMode: boolean };
  }[],
}));
vi.mock("../../features/map/canvas/cellMemberPlacements", async (original) => ({
  ...(await original<
    typeof import("../../features/map/canvas/cellMemberPlacements")
  >()),
  drawCellHandoffMark: (
    _ctx: unknown,
    mark: unknown,
    rect: { x: number; y: number; width: number; height: number },
    options: { isDarkMode: boolean },
  ) => {
    drawn.calls.push({ mark, rect, options });
  },
}));
vi.mock("../../features/map/routing/useRouteCalculation", () => ({
  useRouteCalculation: () => ({ result: [], pending: false }),
}));

const makeCanvasContext = () =>
  new Proxy(
    {
      measureText: (text: string) => ({ width: text.length * 8 }),
      getLineDash: () => [],
    },
    {
      get(target, prop: string) {
        if (prop in target) return target[prop as keyof typeof target];
        return vi.fn();
      },
      set(target, prop: string, value) {
        target[prop as keyof typeof target] = value;
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;

const DAY = "1日目";
const cell = (row: number, col: number, value: number) => ({
  row,
  col,
  value,
  backgroundColor: null,
  borders: { top: null, right: null, bottom: null, left: null },
});
// Block A: space 1 at row 2 / column 2, space 2 at row 2 / column 4.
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
const ITEMS = [item("one-a", "01a"), item("one-b", "01b"), item("two", "02a")];
const offers = (
  entries: Record<string, ExternalHandoffMark>,
): ExternalMemberPlacements => ({
  byItem: new Map(),
  handoffByItem: new Map(Object.entries(entries)),
});

const renderMap = (props: Partial<React.ComponentProps<typeof MapCanvas>>) => {
  const all: React.ComponentProps<typeof MapCanvas> = {
    mapData,
    mapName: "マップ",
    eventDate: DAY,
    items: ITEMS,
    executeModeItemIds: [],
    zoomLevel: 100,
    isRouteVisible: false,
    onCellClick: () => {},
    ...props,
  };
  const view = render(<MapCanvas {...all} />);
  return {
    ...view,
    update: (next: Partial<React.ComponentProps<typeof MapCanvas>>) =>
      view.rerender(<MapCanvas {...all} {...next} />),
  };
};
/** The marks of the last drawing, by the column of their cell. */
const lastMarks = () => {
  const byColumn = new Map<number, ExternalHandoffMark>();
  const size = drawn.calls.at(-1)?.rect.width ?? 1;
  // A drawing draws every mark once: take the calls after the last repeat.
  const seen = new Set<number>();
  for (let index = drawn.calls.length - 1; index >= 0; index--) {
    const call = drawn.calls[index];
    const column = Math.round(call.rect.x / size) + 1;
    if (seen.has(column)) break;
    seen.add(column);
    byColumn.set(column, call.mark as ExternalHandoffMark);
  }
  return byColumn;
};

beforeEach(() => {
  drawn.calls.length = 0;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(280);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(280);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() =>
    makeCanvasContext(),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("the marks of the offers on the map", () => {
  it("draws none for an event without offers", async () => {
    const view = renderMap({});
    await waitFor(() =>
      expect(
        vi.mocked(HTMLCanvasElement.prototype.getContext),
      ).toHaveBeenCalled(),
    );
    view.update({ memberPlacements: null });
    view.update({ memberPlacements: { byItem: new Map() } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(drawn.calls).toEqual([]);
  });

  it("marks the cells of the items with an open offer, in the cell's own rectangle", async () => {
    renderMap({
      memberPlacements: offers({ "one-b": "outgoing", two: "other" }),
    });
    await waitFor(() => expect(drawn.calls.length).toBeGreaterThanOrEqual(2));
    const marks = lastMarks();
    expect([...marks.keys()].sort()).toEqual([2, 4]);
    expect(marks.get(2)).toBe("outgoing");
    expect(marks.get(4)).toBe("other");
    const call = drawn.calls.at(-1)!;
    expect(call.rect.width).toBe(call.rect.height);
    expect(call.rect.y).toBe(call.rect.height); // row 2
    expect(call.options).toMatchObject({ isDarkMode: false });
  });

  it("shows an offer this account can answer before the other offers of the same cell", async () => {
    renderMap({
      memberPlacements: offers({ "one-a": "other", "one-b": "incoming" }),
    });
    await waitFor(() => expect(drawn.calls.length).toBeGreaterThanOrEqual(1));
    expect([...lastMarks()]).toEqual([[2, "incoming"]]);
  });

  it("draws again when the offers change, and stops when they are gone", async () => {
    const view = renderMap({ memberPlacements: offers({ two: "incoming" }) });
    await waitFor(() => expect(lastMarks().has(4)).toBe(true));
    view.update({ memberPlacements: offers({ "one-a": "outgoing" }) });
    await waitFor(() => expect([...lastMarks().keys()]).toEqual([2]));
    const before = drawn.calls.length;
    view.update({ memberPlacements: { byItem: new Map() } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(drawn.calls.length).toBe(before);
  });
});

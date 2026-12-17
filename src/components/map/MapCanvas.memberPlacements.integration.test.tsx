/**
 * The map draws the marks of the items other members of a shared room hold
 * in their execute lists (SHR-DEC-034). What a mark looks like is tested with
 * `cellMemberPlacements`; here: which cells get one, and from which lists.
 */
import React from "react";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ExternalMemberPlacements,
  ExternalPlacementMember,
} from "../../app/ports/MemberPlacementPort";
import type { CellMemberPlacement } from "../../features/map/canvas/cellMemberPlacements";
import type { ShoppingItem } from "../../types/item";
import type { DayMapData } from "../../types/map";
import MapCanvas from "./MapCanvas";

const drawn = vi.hoisted(() => ({
  calls: [] as {
    placement: unknown;
    rect: { x: number; y: number; width: number; height: number };
    options: { isDarkMode: boolean; label: boolean };
  }[],
}));
vi.mock("../../features/map/canvas/cellMemberPlacements", async (original) => ({
  ...(await original<
    typeof import("../../features/map/canvas/cellMemberPlacements")
  >()),
  drawCellMemberPlacement: (
    _ctx: unknown,
    placement: unknown,
    rect: { x: number; y: number; width: number; height: number },
    options: { isDarkMode: boolean; label: boolean },
  ) => {
    drawn.calls.push({ placement, rect, options });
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
const member = (uid: string): ExternalPlacementMember => ({
  uid,
  nickname: uid,
  initial: uid.slice(0, 1),
  color: "#0369a1",
  unconfirmed: false,
});
const held = (entries: Record<string, string[]>): ExternalMemberPlacements => ({
  byItem: new Map(
    Object.entries(entries).map(([itemId, uids]) => [itemId, uids.map(member)]),
  ),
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
  const byColumn = new Map<number, CellMemberPlacement>();
  const size = drawn.calls.at(-1)?.rect.width ?? 1;
  // A drawing draws every mark once: take the calls after the last repeat.
  const seen = new Set<number>();
  for (let index = drawn.calls.length - 1; index >= 0; index--) {
    const call = drawn.calls[index];
    const column = Math.round(call.rect.x / size) + 1;
    if (seen.has(column)) break;
    seen.add(column);
    byColumn.set(column, call.placement as CellMemberPlacement);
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

describe("the marks of other members on the map", () => {
  it("draws none for an event without marks", async () => {
    const view = renderMap({});
    await waitFor(() =>
      expect(
        vi.mocked(HTMLCanvasElement.prototype.getContext),
      ).toHaveBeenCalled(),
    );
    view.update({ memberPlacements: null });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(drawn.calls).toEqual([]);
  });

  it("marks the cells of the held items, in the cell's own rectangle, with the label", async () => {
    renderMap({ memberPlacements: held({ "one-a": ["alice"], two: ["bob"] }) });
    await waitFor(() => expect(drawn.calls.length).toBeGreaterThanOrEqual(2));
    const marks = lastMarks();
    expect([...marks.keys()].sort()).toEqual([2, 4]);
    // One of the two items of the space is held: partly.
    expect(marks.get(2)).toMatchObject({
      otherPlacedCount: 1,
      otherPlacedAllOpen: false,
      otherPlacedOverlap: false,
    });
    expect(marks.get(4)).toMatchObject({
      otherPlacedCount: 1,
      otherPlacedAllOpen: true,
    });
    const call = drawn.calls.at(-1)!;
    expect(call.rect.width).toBe(call.rect.height);
    expect(call.rect.y).toBe(call.rect.height); // row 2
    expect(call.options).toMatchObject({ isDarkMode: false, label: true });
  });

  it("takes this device's own list for the overlap, not the route that is shown", async () => {
    // The map shows another member's route: `executeModeItemIds` is theirs.
    renderMap({
      executeModeItemIds: ["two"],
      memberPlacementOwnItemIds: ["one-a"],
      memberPlacements: held({ "one-a": ["bob"], "one-b": ["bob"] }),
    });
    await waitFor(() => expect(drawn.calls.length).toBeGreaterThanOrEqual(1));
    expect(lastMarks().get(2)).toMatchObject({
      otherPlacedCount: 2,
      otherPlacedOverlap: true,
      otherPlacedAllOpen: true,
    });
  });

  it("falls back to the drawn execute list as this device's own", async () => {
    renderMap({
      executeModeItemIds: ["one-a"],
      memberPlacements: held({ "one-a": ["bob"] }),
    });
    await waitFor(() => expect(drawn.calls.length).toBeGreaterThanOrEqual(1));
    expect(lastMarks().get(2)).toMatchObject({
      otherPlacedOverlap: true,
      otherPlacedAllOpen: false,
    });
  });

  it("draws again when the marks change, and stops when they are gone", async () => {
    const view = renderMap({ memberPlacements: held({ two: ["bob"] }) });
    await waitFor(() => expect(lastMarks().has(4)).toBe(true));
    view.update({ memberPlacements: held({ "one-a": ["bob"] }) });
    await waitFor(() => expect([...lastMarks().keys()]).toEqual([2]));
    const before = drawn.calls.length;
    view.update({ memberPlacements: null });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(drawn.calls.length).toBe(before);
  });
});

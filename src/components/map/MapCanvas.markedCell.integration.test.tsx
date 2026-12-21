/**
 * The map can mark one more cell besides the highlighted one: the space of
 * a received item, on the screen that decides where it is visited (design
 * 19.5). Without the prop the map draws as it always did.
 */
import React from "react";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayMapData } from "../../types/map";
import MapCanvas from "./MapCanvas";

vi.mock("../../features/map/routing/useRouteCalculation", () => ({
  useRouteCalculation: () => ({ result: [], pending: false }),
}));

const MARK_COLOR = "#7E22CE";
interface Frame {
  style: unknown;
  dash: number[];
  rect: number[];
}
let frames: Frame[] = [];

/** A context that records the frames it is asked to stroke. */
const makeCanvasContext = () => {
  const state: { strokeStyle: unknown; dash: number[]; stack: number[][] } = {
    strokeStyle: "",
    dash: [],
    stack: [],
  };
  const own: Record<string, unknown> = {
    measureText: (text: string) => ({ width: text.length * 8 }),
    getLineDash: () => state.dash,
    setLineDash: (dash: number[]) => {
      state.dash = dash;
    },
    save: () => {
      state.stack.push(state.dash);
    },
    restore: () => {
      state.dash = state.stack.pop() ?? [];
    },
    strokeRect: (...rect: number[]) => {
      frames.push({ style: state.strokeStyle, dash: state.dash, rect });
    },
  };
  return new Proxy(own, {
    get(target, prop: string) {
      if (prop === "strokeStyle") return state.strokeStyle;
      if (prop in target) return target[prop];
      return vi.fn();
    },
    set(target, prop: string, value) {
      if (prop === "strokeStyle") state.strokeStyle = value;
      else target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
};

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

const renderMap = (props: Partial<React.ComponentProps<typeof MapCanvas>>) => {
  const all: React.ComponentProps<typeof MapCanvas> = {
    mapData,
    mapName: "マップ",
    eventDate: "1日目",
    items: [],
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
const marks = (): Frame[] =>
  frames.filter((frame) => frame.style === MARK_COLOR);
const drawnOnce = () =>
  waitFor(() =>
    expect(
      vi.mocked(HTMLCanvasElement.prototype.getContext),
    ).toHaveBeenCalled(),
  );
const pause = () => new Promise((resolve) => setTimeout(resolve, 60));

beforeEach(() => {
  frames = [];
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(280);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(280);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() =>
    makeCanvasContext(),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("the mark of one more cell on the map", () => {
  it("is not drawn without the prop, whatever else is highlighted", async () => {
    const view = renderMap({});
    await drawnOnce();
    view.update({ highlightedCell: { row: 2, col: 2 } });
    view.update({ markedCell: null });
    await pause();
    expect(marks()).toEqual([]);
  });

  it("is a dashed frame around the cell, apart from the highlighted cell", async () => {
    renderMap({
      highlightedCell: { row: 2, col: 2 },
      markedCell: { row: 2, col: 4 },
    });
    await waitFor(() => expect(marks().length).toBeGreaterThan(0));
    const mark = marks().at(-1)!;
    // Row 2, column 4 of cells of 28: the frame lies around the cell.
    expect(mark.rect).toEqual([3 * 28 - 4, 28 - 4, 28 + 8, 28 + 8]);
    expect(mark.dash.length).toBe(2);
    // The highlighted cell keeps its own solid frames.
    const highlighted = frames.filter((frame) => frame.style === "#FF6B00");
    expect(highlighted.at(-1)).toMatchObject({
      rect: [28 - 2, 28 - 2, 28 + 4, 28 + 4],
      dash: [],
    });
  });

  it("moves with the prop, and is gone with it", async () => {
    const view = renderMap({ markedCell: { row: 2, col: 4 } });
    await waitFor(() => expect(marks().length).toBeGreaterThan(0));
    view.update({ markedCell: { row: 2, col: 2 } });
    await waitFor(() => expect(marks().at(-1)?.rect[0]).toBe(28 - 4));
    frames = [];
    view.update({ markedCell: undefined });
    await pause();
    expect(marks()).toEqual([]);
  });
});

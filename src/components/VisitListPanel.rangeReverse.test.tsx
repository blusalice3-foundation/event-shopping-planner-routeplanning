// @vitest-environment jsdom

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../types/item";
import type { DayMapData, HallDefinition } from "../types/map";
import VisitListPanel from "./VisitListPanel";

const item = (id: string, number: string): ShoppingItem => ({
  id,
  circle: `サークル${id}`,
  eventDate: "1日目",
  block: "A",
  number,
  title: "",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  priorityLevel: "none",
  remarks: "",
  url: "",
});

const mapData: DayMapData = {
  sheetName: "1日目マップ",
  rows: 6,
  cols: 6,
  maxRow: 6,
  maxCol: 6,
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
        { row: 2, col: 1, value: 2 },
        { row: 3, col: 1, value: 3 },
        { row: 4, col: 1, value: 4 },
      ],
    },
  ],
};
const halls: HallDefinition[] = [
  {
    id: "hall",
    name: "東館",
    vertices: [
      { row: 1, col: 1 },
      { row: 1, col: 5 },
      { row: 5, col: 5 },
      { row: 5, col: 1 },
    ],
  },
];

const renderPanel = (
  items: ShoppingItem[],
  hallDefinitions: HallDefinition[] = halls,
  layoutMode: "pc" | "smartphone" = "pc",
) => {
  const hallOrder = hallDefinitions.map((hall) => hall.id);
  const onUpdateOrder = vi.fn(async (_next: ShoppingItem[]) => {});
  const view = render(
    <VisitListPanel
      isOpen
      onClose={vi.fn()}
      items={items}
      onUpdateOrder={onUpdateOrder}
      mapData={mapData}
      hallDefinitions={hallDefinitions}
      hallOrder={hallOrder}
      layoutMode={layoutMode}
      onHighlightCell={vi.fn()}
      onClearHighlight={vi.fn()}
      hasUnsavedChanges={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  const props = (next: ShoppingItem[]) => (
    <VisitListPanel
      isOpen
      onClose={vi.fn()}
      items={next}
      onUpdateOrder={onUpdateOrder}
      mapData={mapData}
      hallDefinitions={hallDefinitions}
      hallOrder={hallOrder}
      layoutMode={layoutMode}
      onHighlightCell={vi.fn()}
      onClearHighlight={vi.fn()}
      hasUnsavedChanges={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />
  );
  return {
    view,
    onUpdateOrder,
    rerender: (next: ShoppingItem[]) => view.rerender(props(next)),
  };
};

const row = (circle: string) =>
  screen.getByText(circle).closest("[data-drag-item]") as HTMLElement;
const selectRange = (from: string, to: string) => {
  fireEvent.click(screen.getByRole("button", { name: "範囲選択" }));
  fireEvent.click(row(from));
  fireEvent.click(row(to));
};
const lastOrder = (mock: ReturnType<typeof vi.fn>) =>
  (mock.mock.calls.at(-1)![0] as ShoppingItem[]).map((entry) => entry.id);

describe("VisitListPanel range reversal across spaces", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reverses whole spaces in a multi-space range and can be undone", async () => {
    const items = [
      item("x1", "1a"),
      item("x2", "1a2"),
      item("y", "2a"),
      item("z1", "3a"),
      item("z2", "3a2"),
      item("w", "4a"),
    ];
    const { onUpdateOrder, rerender } = renderPanel(items);
    selectRange("サークルx2", "サークルz1");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "区間反転" }));
    });
    expect(lastOrder(onUpdateOrder)).toEqual([
      "z1",
      "z2",
      "y",
      "x1",
      "x2",
      "w",
    ]);
    expect(
      screen.queryByRole("button", { name: "区間反転" }),
    ).not.toBeInTheDocument();

    rerender(onUpdateOrder.mock.calls.at(-1)![0]);
    await act(async () => {
      fireEvent.click(screen.getByTitle("元に戻す (Ctrl+Z)"));
    });
    await waitFor(() =>
      expect(lastOrder(onUpdateOrder)).toEqual(items.map((entry) => entry.id)),
    );
  });

  it("keeps reversing items when the range is inside one space", async () => {
    const items = [
      item("x1", "1a"),
      item("x2", "1a2"),
      item("x3", "1a3"),
      item("y", "2a"),
    ];
    const { onUpdateOrder } = renderPanel(items);
    selectRange("サークルx1", "サークルx3");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "区間反転" }));
    });
    expect(lastOrder(onUpdateOrder)).toEqual(["x3", "x2", "x1", "y"]);
  });

  // 監査 8番（D5。2026-12-26）：ホールを定義していないマップでも、範囲を反転できる。
  it.each(["pc", "smartphone"] as const)(
    "offers the reversal in a group without a hall, and reverses it (%s)",
    async (layoutMode) => {
      const items = [
        item("a", "1a"),
        item("b", "2a"),
        item("c", "3a"),
        item("d", "4a"),
      ];
      const { onUpdateOrder } = renderPanel(items, [], layoutMode);
      fireEvent.click(screen.getByRole("button", { name: "範囲選択" }));
      fireEvent.click(row("サークルa"));
      expect(
        screen.queryByRole("button", { name: "区間反転" }),
      ).not.toBeInTheDocument();
      fireEvent.click(row("サークルc"));
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "区間反転" }));
      });
      expect(lastOrder(onUpdateOrder)).toEqual(["c", "b", "a", "d"]);
      expect(
        screen.queryByRole("button", { name: "区間反転" }),
      ).not.toBeInTheDocument();
    },
  );

  it("explains and clears the selection when the range can no longer be reversed", async () => {
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    const items = [item("a", "1a"), item("b", "2a"), item("c", "3a")];
    const { onUpdateOrder, rerender } = renderPanel(items);
    selectRange("サークルa", "サークルc");
    rerender(items.slice(0, 2));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "区間反転" }));
    });
    expect(onUpdateOrder).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith(
      "選択した範囲が一覧に見つからないため、区間反転できません。範囲を選び直してください。",
    );
    expect(
      screen.queryByRole("button", { name: "区間反転" }),
    ).not.toBeInTheDocument();
  });
});

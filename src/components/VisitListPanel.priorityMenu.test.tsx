// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../types/item";
import type { DayMapData, HallDefinition } from "../types/map";
import VisitListPanel from "./VisitListPanel";

const item = (
  id: string,
  number: string,
  priorityLevel: ShoppingItem["priorityLevel"] = "none",
): ShoppingItem => ({
  id,
  circle: `サークル${id}`,
  eventDate: "1日目",
  block: "A",
  number,
  title: "",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  priorityLevel,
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

const renderPanel = (layoutMode: "pc" | "smartphone") => {
  const onClose = vi.fn();
  const onUpdateItemPriority = vi.fn();
  render(
    <VisitListPanel
      isOpen
      onClose={onClose}
      items={[item("a", "01a"), item("b", "02a", "priority")]}
      onUpdateOrder={vi.fn(async () => {})}
      mapData={mapData}
      hallDefinitions={halls}
      hallOrder={["hall"]}
      layoutMode={layoutMode}
      onHighlightCell={vi.fn()}
      onClearHighlight={vi.fn()}
      hasUnsavedChanges={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
      onUpdateItemPriority={onUpdateItemPriority}
    />,
  );
  return { onClose, onUpdateItemPriority };
};

const menuButtons = () => screen.getAllByTitle("優先度を変更");

afterEach(() => {
  cleanup();
});

// 2026-12-27（2回目）の監査の1番：スマートフォンの配置では、⋮ を押しても、
// メニューを描く所が無かった。
describe.each(["pc", "smartphone"] as const)(
  "訪問リストの優先度のメニュー（%s の配置）",
  (layoutMode) => {
    it("⋮ を押すと、優先度のメニューが出る", () => {
      renderPanel(layoutMode);
      expect(screen.queryByText("優先度設定")).toBeNull();

      fireEvent.click(menuButtons()[0]);

      expect(screen.getByText("優先度設定")).toBeTruthy();
      expect(screen.getByRole("button", { name: "最優先" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "優先" })).toBeTruthy();
    });

    it("項目を選ぶと、そのアイテムの優先度の変更を呼び、メニューを閉じる", () => {
      const { onUpdateItemPriority } = renderPanel(layoutMode);

      fireEvent.click(menuButtons()[0]);
      fireEvent.click(screen.getByRole("button", { name: "最優先" }));

      expect(onUpdateItemPriority).toHaveBeenCalledTimes(1);
      expect(onUpdateItemPriority).toHaveBeenCalledWith("a", "highest");
      expect(screen.queryByText("優先度設定")).toBeNull();
    });

    it("優先度の付いたアイテムには、解除の項目が出る", () => {
      const { onUpdateItemPriority } = renderPanel(layoutMode);

      fireEvent.click(menuButtons()[1]);
      expect(screen.queryByRole("button", { name: "優先" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "優先解除" }));

      expect(onUpdateItemPriority).toHaveBeenCalledWith("b", "none");
    });

    it("メニューの外を押すと、メニューだけが閉じる", () => {
      const { onClose, onUpdateItemPriority } = renderPanel(layoutMode);

      fireEvent.click(menuButtons()[0]);
      const backdrop = document.querySelector(
        "[data-visit-priority-menu-backdrop]",
      );
      expect(backdrop).not.toBeNull();
      fireEvent.click(backdrop!);

      expect(screen.queryByText("優先度設定")).toBeNull();
      expect(onUpdateItemPriority).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });
  },
);

describe("訪問リストの優先度のメニュー（スマートフォンの配置だけの作り）", () => {
  it("メニューは、シートの dialog の中にあり、押せる", () => {
    renderPanel("smartphone");

    fireEvent.click(menuButtons()[0]);

    const menu = document.querySelector("[data-visit-priority-menu]");
    expect(menu).not.toBeNull();
    // dialog は pointer-events-none なので、メニューは自分で押せるようにする。
    expect(menu!.className).toContain("pointer-events-auto");
    expect(
      document.querySelector("[data-visit-priority-menu-backdrop]")!.className,
    ).toContain("pointer-events-auto");
    // フォーカスを閉じ込める dialog の中に置く（外に置くと、キーで届かない）。
    expect(screen.getByRole("dialog").contains(menu)).toBe(true);
  });

  it("Escape は、先にメニューを閉じ、次に訪問リストを閉じる", () => {
    const { onClose } = renderPanel("smartphone");

    fireEvent.click(menuButtons()[0]);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(screen.queryByText("優先度設定")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

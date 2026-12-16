import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../../types/item";
import type { BlockDefinition } from "../../types/map";
import MapVisitListPanel from "./MapVisitListPanel";

const makeItem = (overrides: Partial<ShoppingItem>): ShoppingItem => ({
  id: "item-1",
  circle: "Circle",
  eventDate: "Day1",
  block: "A",
  number: "1a",
  title: "Title",
  price: 1000,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  url: "",
  priorityLevel: "none",
  ...overrides,
});

const blocks: BlockDefinition[] = [
  {
    name: "A",
    startRow: 1,
    startCol: 1,
    endRow: 10,
    endCol: 10,
    numberCells: [
      { row: 1, col: 1, value: 1 },
      { row: 2, col: 1, value: 2 },
    ],
  },
];

describe("MapVisitListPanel", () => {
  it("globally merges a non-contiguous visit and uses contiguous visit order", () => {
    render(
      <MapVisitListPanel
        isOpen={true}
        onClose={vi.fn()}
        items={[
          makeItem({ id: "same-cell-1", circle: "Circle A", number: "1a" }),
          makeItem({ id: "same-cell-2", circle: "Circle B", number: "1a2" }),
          makeItem({ id: "next-cell", circle: "Circle C", number: "2a" }),
        ]}
        executeModeItemIds={["same-cell-1", "next-cell", "same-cell-2"]}
        blocks={blocks}
        onJumpToCell={vi.fn()}
      />,
    );

    const duplicateCellButton = screen
      .getByText("Circle A, Circle B")
      .closest("button");
    const nextCellButton = screen.getByText("Circle C").closest("button");

    expect(duplicateCellButton).not.toBeNull();
    expect(nextCellButton).not.toBeNull();
    expect(within(duplicateCellButton!).getByText("1")).toBeInTheDocument();
    expect(within(nextCellButton!).getByText("2")).toBeInTheDocument();
  });

  it("keeps different priorities as separate visits even on the same cell", () => {
    render(
      <MapVisitListPanel
        isOpen={true}
        onClose={vi.fn()}
        items={[
          makeItem({ id: "normal", circle: "Normal", number: "1a" }),
          makeItem({
            id: "priority",
            circle: "Priority",
            number: "1a2",
            priorityLevel: "priority",
          }),
        ]}
        executeModeItemIds={["normal", "priority"]}
        blocks={blocks}
        onJumpToCell={vi.fn()}
      />,
    );

    expect(screen.getByText("合計 2 箇所")).toBeInTheDocument();
    expect(screen.getByText("Normal")).toBeInTheDocument();
    expect(screen.getByText("Priority")).toBeInTheDocument();
    expect(screen.getAllByText("A-1A")).toHaveLength(2);
    expect(screen.getByText("優先")).toBeInTheDocument();
  });

  it("says whose visits it lists when a heading is given, and puts the focus on its close button", () => {
    const onClose = vi.fn();
    render(
      <MapVisitListPanel
        isOpen={true}
        onClose={onClose}
        items={[makeItem({ id: "one", number: "1a" })]}
        executeModeItemIds={["one"]}
        blocks={blocks}
        onJumpToCell={vi.fn()}
        heading="ほしさんの回る順番（表示のみ）"
      />,
    );

    const panel = screen.getByRole("complementary", {
      name: "ほしさんの回る順番（表示のみ）",
    });
    expect(
      within(panel).getByRole("heading", {
        name: "ほしさんの回る順番（表示のみ）",
      }),
    ).toBeInTheDocument();
    const close = within(panel).getByRole("button", {
      name: "ほしさんの回る順番（表示のみ）を閉じる",
    });
    expect(close).toHaveFocus();
    close.click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows what is known about the visits below the heading when a note is given", () => {
    const note =
      "1件。最後の更新 12/14 12:05（その後の変更が、まだ届いていないことがあります）。";
    const panelOf = (given?: string) => (
      <MapVisitListPanel
        isOpen={true}
        onClose={vi.fn()}
        items={[makeItem({ id: "one", circle: "Circle A", number: "1a" })]}
        executeModeItemIds={["one"]}
        blocks={blocks}
        onJumpToCell={vi.fn()}
        heading="ほしさんの回る順番（表示のみ）"
        note={given}
      />
    );
    const { rerender } = render(panelOf(note));

    const panel = screen.getByRole("complementary", {
      name: "ほしさんの回る順番（表示のみ）",
    });
    const shown = within(panel).getByTestId("map-visit-list-note");
    expect(shown.tagName).toBe("P");
    expect(shown.textContent).toBe(note);
    // Between the heading and the visits.
    const heading = within(panel).getByRole("heading", {
      name: "ほしさんの回る順番（表示のみ）",
    });
    const visit = within(panel).getByText("Circle A");
    expect(
      heading.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      shown.compareDocumentPosition(visit) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // The note follows what is known, and leaves when nothing is.
    rerender(panelOf("2件。更新された時刻は分かりません。"));
    expect(screen.getByTestId("map-visit-list-note").textContent).toBe(
      "2件。更新された時刻は分かりません。",
    );
    rerender(panelOf(""));
    expect(screen.queryByTestId("map-visit-list-note")).toBeNull();
    rerender(panelOf(undefined));
    expect(screen.queryByTestId("map-visit-list-note")).toBeNull();
  });

  it("keeps its usual heading without one, and shows nothing while closed", () => {
    const { rerender } = render(
      <MapVisitListPanel
        isOpen={true}
        onClose={vi.fn()}
        items={[]}
        executeModeItemIds={[]}
        blocks={blocks}
        onJumpToCell={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("complementary", { name: "訪問先リスト" }),
    ).toBeInTheDocument();
    expect(screen.getByText("訪問先がありません")).toBeInTheDocument();
    // Its own list of visits has nothing to explain.
    expect(screen.queryByTestId("map-visit-list-note")).toBeNull();

    rerender(
      <MapVisitListPanel
        isOpen={false}
        onClose={vi.fn()}
        items={[]}
        executeModeItemIds={[]}
        blocks={blocks}
        onJumpToCell={vi.fn()}
      />,
    );
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});

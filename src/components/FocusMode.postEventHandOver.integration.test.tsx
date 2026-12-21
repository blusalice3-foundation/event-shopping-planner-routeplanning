import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SpaceNavigatorProvider } from "../features/space-navigation/SpaceNavigatorContext";
import type { ShoppingItem } from "../types/item";
import type { DayMapData } from "../types/map";
import { minimalProps } from "./FocusMode.fixtures";

// What the focus mode hands to the action it adds to the screen that records
// the answer about a later sale (sharing: "記録後誰かに渡す", SHR-HAND-013).
// The screen keeps the items as they were when it was opened; whether an item
// can be handed over is judged by what it is now, so the focus mode gives the
// action a way to read the item again.

const mapCanvasRenderSpy = vi.hoisted(() => vi.fn());
const handOverSpy = vi.hoisted(() => vi.fn());

vi.mock("./FocusModeMapCanvas", () => ({
  default: (props: unknown) => {
    mapCanvasRenderSpy(props);
    return <div data-testid="focus-map-canvas-mock" />;
  },
}));
vi.mock("./postEventHandOver", () => ({
  postEventHandOverFor:
    (latestItem: (itemId: string) => ShoppingItem | undefined) =>
    ({ items }: { items: ShoppingItem[] }) => {
      handOverSpy(
        items.map((item) => ({
          id: item.id,
          opened: item.purchaseStatus,
          now: latestItem(item.id)?.purchaseStatus,
        })),
      );
      return null;
    },
}));

import FocusMode from "./FocusMode";

const makeItem = (
  id: string,
  number: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  eventDate: "2026-01-01",
  block: "A",
  number,
  circle: `サークル${number}`,
  title: `頒布物${id}`,
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  priorityLevel: "none",
  remarks: "",
  url: "",
  ...overrides,
});

const focusMap: DayMapData = {
  sheetName: "2026-01-01マップ",
  rows: 3,
  cols: 3,
  maxRow: 3,
  maxCol: 3,
  cells: [
    {
      row: 1,
      col: 1,
      value: 1,
      backgroundColor: "#fff",
      borders: { top: null, right: null, bottom: null, left: null },
    },
  ],
  mergedCells: [],
  blocks: [
    {
      name: "A",
      startRow: 1,
      startCol: 1,
      endRow: 3,
      endCol: 3,
      numberCells: [{ row: 1, col: 1, value: 1 }],
    },
  ],
};

function Harness({ initialItems }: { initialItems: ShoppingItem[] }) {
  const [items, setItems] = React.useState(initialItems);
  const handleUpdateItem = React.useCallback((updated: ShoppingItem) => {
    setItems((current) =>
      current.map((item) => (item.id === updated.id ? updated : item)),
    );
  }, []);
  return (
    <FocusMode
      {...minimalProps({
        items,
        executeModeItemIds: initialItems.map((item) => item.id),
        onUpdateItem: handleUpdateItem,
      })}
      mapData={{ "2026-01-01マップ": focusMap }}
    />
  );
}

const lastHandOver = (): { id: string; opened: string; now?: string }[] =>
  handOverSpy.mock.calls.at(-1)?.[0] ?? [];

describe("what the focus mode gives the action of the answer screen (SHR-HAND-013)", () => {
  beforeEach(() => {
    localStorage.clear();
    mapCanvasRenderSpy.mockClear();
    handOverSpy.mockClear();
  });

  it("reads an item again that 全売切 of a space opened from the map changed from 限数 to 売切", async () => {
    const formal = makeItem("formal", "01a");
    const part = makeItem("part", "02a", {
      purchaseStatus: "LimitedPurchase",
      quantity: 5,
      limitedPurchasedQuantity: 2,
    });
    const plain = makeItem("plain", "02a", { circle: "サークル02a" });
    render(
      <SpaceNavigatorProvider>
        <Harness initialItems={[formal, part, plain]} />
      </SpaceNavigatorProvider>,
    );

    // The space A-02a, opened for a while from a cell of the map: all of
    // its items, whatever their state.
    fireEvent.click(screen.getByTitle("マップを表示"));
    await waitFor(() =>
      expect(screen.getByTestId("focus-map-canvas-mock")).toBeInTheDocument(),
    );
    const mapProps = mapCanvasRenderSpy.mock.calls.at(-1)?.[0] as {
      onCellClick?: (
        blockName: string,
        number: number,
        matchingItems: ShoppingItem[],
      ) => void;
    };
    act(() => {
      mapProps.onCellClick?.("A", 2, [part, plain]);
    });
    const popup = screen.getByRole("dialog", { name: "A-2のアイテム" });
    await act(async () =>
      fireEvent.click(
        within(popup).getByRole("button", { name: "A-02aに一時移動" }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByText("一時表示・全フェーズ")).toBeInTheDocument(),
    );

    // Every item of the space is marked as sold out, the one bought in part
    // too; the screen is opened with the items as they were before.
    fireEvent.click(screen.getByRole("button", { name: "全売切" }));
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "事後通販･頒布可否確認" }),
      ).toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(lastHandOver()).toEqual([
        { id: "part", opened: "LimitedPurchase", now: "SoldOut" },
        { id: "plain", opened: "None", now: "SoldOut" },
      ]),
    );
  });

  it("reads the items of a visit again that 全売切 changed, and leaves out the one bought in part", async () => {
    const part = makeItem("part", "01a", {
      purchaseStatus: "LimitedPurchase",
      quantity: 5,
      limitedPurchasedQuantity: 2,
    });
    const plain = makeItem("plain", "01a");
    render(
      <SpaceNavigatorProvider>
        <Harness initialItems={[part, plain]} />
      </SpaceNavigatorProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "全売切" }));
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "事後通販･頒布可否確認" }),
      ).toBeInTheDocument(),
    );
    // The item bought in part is not asked about, and stays as it is.
    await waitFor(() =>
      expect(lastHandOver()).toEqual([
        { id: "plain", opened: "None", now: "SoldOut" },
      ]),
    );
  });
});

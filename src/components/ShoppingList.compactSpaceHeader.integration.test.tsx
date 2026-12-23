// @vitest-environment jsdom

import type { ComponentProps } from "react";
import { fireEvent, render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../types/item";
import { getSpaceKey } from "../utils/spaceGrouping";
import ShoppingList from "./ShoppingList";

const makeItem = (
  id: string,
  number: string,
  price: number,
  remarks: string,
): ShoppingItem => ({
  id,
  circle: `確認サークル${id}`,
  title: `確認品目${id}`,
  eventDate: "1日目",
  block: "11組",
  number,
  price,
  quantity: 1,
  purchaseStatus: "None",
  remarks,
});

// 1件で備考なし、1件で注意の備考、2件で普通の備考、の3スペース。
const items: ShoppingItem[] = [
  makeItem("plain", "23a", 700, ""),
  makeItem("warning", "24a", 1_000, "委託無"),
  makeItem("pair-1", "25a", 600, "電子歴有"),
  makeItem("pair-2", "25a", 600, ""),
];

type ListProps = ComponentProps<typeof ShoppingList>;
const makeProps = (overrides: Partial<ListProps> = {}): ListProps => ({
  items,
  onUpdateItem: vi.fn(),
  onMoveItem: vi.fn(),
  onMoveItemUp: vi.fn(),
  onMoveItemDown: vi.fn(),
  onAddItem: vi.fn(),
  onToggleSpaceCollapse: vi.fn(),
  onEditRequest: vi.fn(),
  onDeleteRequest: vi.fn(),
  selectedItemIds: new Set(),
  onSelectItem: vi.fn(),
  columnType: "execute",
  currentDay: "1日目",
  layoutMode: "smartphone",
  viewMode: "edit",
  showSpaceGroups: true,
  collapsedSpaces: new Set(
    items.map((item) => getSpaceKey(item.block, item.number)),
  ),
  skipLimitedPurchaseForSingleQuantity: true,
  forceFullListRenderer: true,
  ...overrides,
});

const header = (container: HTMLElement, referenceId: string) => {
  const element = container.querySelector<HTMLElement>(
    `[data-space-group-key][data-shopping-drag-reference-id="${referenceId}"]`,
  );
  expect(element).not.toBeNull();
  return element!;
};
const controlBar = (element: HTMLElement) =>
  element.querySelector<HTMLElement>("[data-drag-handle]");
const summary = (element: HTMLElement) => {
  const found = element.querySelector<HTMLElement>(
    "[data-space-header-summary]",
  );
  expect(found).not.toBeNull();
  return found!;
};
const remarksToggle = (element: HTMLElement) =>
  within(element).queryByTitle("備考を表示");

describe("collapsed space header in smartphone edit mode", () => {
  it("puts the remarks icon in the control row and drops the marker and the count of one", () => {
    const view = render(<ShoppingList {...makeProps()} />);

    for (const referenceId of ["plain", "warning", "pair-1"]) {
      const element = header(view.container, referenceId);
      expect(element).not.toHaveTextContent("▶");
      expect(controlBar(element)).not.toBeNull();
    }

    const plain = header(view.container, "plain");
    expect(remarksToggle(plain)).toBeNull();
    expect(summary(plain)).toHaveTextContent(/^700円$/);

    const warning = header(view.container, "warning");
    const warningToggle = remarksToggle(warning);
    expect(warningToggle).toHaveTextContent("⚠️");
    expect(controlBar(warning)).toContainElement(warningToggle);
    expect(summary(warning)).toHaveTextContent(/^1,000円$/);
    // 上段の並びは、備考のアイコン、追加ボタンの順で右端に来る。
    const controls = Array.from(controlBar(warning)!.children);
    expect(controls.at(-2)).toBe(warningToggle);
    expect(controls.at(-1)).toHaveAccessibleName(
      "このスペースにアイテムを追加",
    );

    const pair = header(view.container, "pair-1");
    const pairToggle = remarksToggle(pair);
    expect(pairToggle).toHaveTextContent("💬");
    expect(controlBar(pair)).toContainElement(pairToggle);
    expect(summary(pair)).toHaveTextContent(/^2件1,200円$/);
  });

  it("opens the remarks from the icon without opening the space", () => {
    const props = makeProps();
    const view = render(<ShoppingList {...props} />);
    const warning = header(view.container, "warning");
    expect(warning).not.toHaveTextContent("委託無");

    fireEvent.click(remarksToggle(warning)!);
    expect(header(view.container, "warning")).toHaveTextContent("委託無");
    expect(props.onToggleSpaceCollapse).not.toHaveBeenCalled();

    fireEvent.click(remarksToggle(header(view.container, "warning"))!);
    expect(header(view.container, "warning")).not.toHaveTextContent("委託無");
    expect(props.onToggleSpaceCollapse).not.toHaveBeenCalled();
  });

  it("keeps the marker, the count and the icon in the name row outside edit mode", () => {
    const view = render(
      <ShoppingList {...makeProps({ viewMode: "execute" })} />,
    );
    const warning = header(view.container, "warning");
    expect(controlBar(warning)).toBeNull();
    expect(warning).toHaveTextContent("▶");
    expect(summary(warning)).toContainElement(remarksToggle(warning));
    expect(within(summary(warning)).getByText("1件")).toBeInTheDocument();
  });

  it("keeps the marker and the count in the PC layout", () => {
    const view = render(<ShoppingList {...makeProps({ layoutMode: "pc" })} />);
    const warning = header(view.container, "warning");
    expect(warning).toHaveTextContent("▶");
    expect(within(summary(warning)).getByText("1件")).toBeInTheDocument();
    expect(remarksToggle(warning)).toBeNull();
  });
});

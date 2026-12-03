import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ShoppingList from "../../../components/ShoppingList";
import type { ShoppingItem } from "../../../types/item";
import type { HallDefinition } from "../../../types/map";
import {
  CANDIDATE_COLUMN_PLACEMENT_CONTEXT,
  collectSpaceGroupKeys,
  getLegacySpaceGroupKeyForItem,
} from "./spaceGroupKey";

// 軽微な指摘 M17：「全て折りたたむ」で求めるキーが、一覧に表示される見出しのキーと同じであること。
// 一覧（ShoppingList）を実際に描画し、見出しのキーと比べる。求めたキーで畳むと、すべての見出しが畳まれる。

const day = "1日目";
const item = (
  id: string,
  block: string,
  number: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  eventDate: day,
  block,
  number,
  circle: `サークル${id}`,
  title: "新刊",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "",
  ...overrides,
});

const halls: HallDefinition[] = [
  { id: "east-hall", name: "東", vertices: [], blockNames: ["A"] },
  { id: "west-hall", name: "西", vertices: [], blockNames: ["B"] },
  { id: "south-hall", name: "南", vertices: [], blockNames: ["A"] },
];
const hallOrder = ["west-hall", "south-hall", "east-hall"];

const commonProps = {
  currentDay: day,
  rangeScopeId: "event",
  onUpdateItem: vi.fn(),
  onMoveItem: vi.fn(),
  onEditRequest: vi.fn(),
  onDeleteRequest: vi.fn(),
  selectedItemIds: new Set<string>(),
  onSelectItem: vi.fn(),
  skipLimitedPurchaseForSingleQuantity: true,
  forceFullListRenderer: true,
  layoutMode: "pc" as const,
  showSpaceGroups: true,
};

// 例1：優先・最優先の品目だけのスペース。例2：同じ番号のスペースが別々のホールにある。
const items = [
  item("a-01a-east", "A", "01a", { manualHallId: "east-hall" }),
  item("b-01a-priority", "B", "01a", { priorityLevel: "priority" }),
  item("a-01a2-south", "A", "01a2", { manualHallId: "south-hall" }),
  item("a-02a-highest", "A", "02a", {
    priorityLevel: "highest",
    manualHallId: "east-hall",
  }),
  item("b-02a-highest", "B", "02a", { priorityLevel: "highest" }),
  item("b-02a-normal", "B", "02a2"),
  item("a-01a3-east", "A", "01a3", { manualHallId: "east-hall" }),
];

const headingKeys = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>("[data-space-group-key]")].map(
    (heading) => heading.dataset.spaceGroupKey!,
  );

const expandedHeadingKeys = (container: HTMLElement) =>
  [
    ...container.querySelectorAll<HTMLElement>(
      "[data-space-group-key]:not([data-item-id])",
    ),
  ].map((heading) => heading.dataset.spaceGroupKey!);

const columns = [
  {
    columnType: "execute" as const,
    viewMode: "execute" as const,
    displayProps: { hallDefinitions: halls, hallOrder, mapData: null },
    placementContext: { mapData: null, hallDefinitions: halls },
  },
  {
    columnType: "candidate" as const,
    viewMode: "edit" as const,
    // 候補列の一覧へは、ホール・マップを渡していない（AppMainContent の候補列）
    displayProps: {},
    placementContext: CANDIDATE_COLUMN_PLACEMENT_CONTEXT,
  },
];

describe("collectSpaceGroupKeys matches the rendered headings (M17)", () => {
  it.each(columns)(
    "$columnType column",
    ({ columnType, viewMode, displayProps, placementContext }) => {
      const view = render(
        <ShoppingList
          {...commonProps}
          {...displayProps}
          items={items}
          columnType={columnType}
          viewMode={viewMode}
        />,
      );
      const rendered = headingKeys(view.container);
      const collected = collectSpaceGroupKeys(
        items,
        columnType,
        placementContext,
      );
      expect([...collected].sort()).toEqual([...rendered].sort());
      expect(expandedHeadingKeys(view.container)).toEqual(rendered);

      view.rerender(
        <ShoppingList
          {...commonProps}
          {...displayProps}
          items={items}
          columnType={columnType}
          viewMode={viewMode}
          collapsedSpaces={new Set(collected)}
        />,
      );
      expect(headingKeys(view.container)).toEqual(rendered);
      expect(expandedHeadingKeys(view.container)).toEqual([]);
    },
  );

  it.each(columns)(
    "the keys of the former collapse-all leave headings open in the $columnType column",
    ({ columnType, viewMode, displayProps }) => {
      // 修正前の「全て折りたたむ」のキー：列を区別せず「ブロック-番号［:優先度］」、区別の文字列なし
      const formerKeys = new Set(
        items.map((entry) => getLegacySpaceGroupKeyForItem(entry, "execute")),
      );
      const view = render(
        <ShoppingList
          {...commonProps}
          {...displayProps}
          items={items}
          columnType={columnType}
          viewMode={viewMode}
          collapsedSpaces={formerKeys}
        />,
      );
      const open = expandedHeadingKeys(view.container);
      if (columnType === "execute") {
        // 例2：同じ番号の2つの見出し
        expect(open).toHaveLength(2);
        expect(open.every((key) => key.startsWith("A-01a@"))).toBe(true);
      } else {
        // 例1：優先・最優先の品目だけのスペース
        expect([...open].sort()).toEqual(["A-02a", "B-01a"]);
      }
    },
  );

  it("the execution column shows two headings for one space split across halls (example 2)", () => {
    const view = render(
      <ShoppingList
        {...commonProps}
        hallDefinitions={halls}
        hallOrder={hallOrder}
        mapData={null}
        items={items}
        columnType="execute"
        viewMode="execute"
      />,
    );
    const a01Headings = headingKeys(view.container).filter((key) =>
      key.startsWith("A-01a"),
    );
    expect(a01Headings).toHaveLength(2);
    expect(new Set(a01Headings).size).toBe(2);
  });
});

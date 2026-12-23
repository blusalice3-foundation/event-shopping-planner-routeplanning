import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ShoppingList from "../../components/ShoppingList";
import type { ShoppingItem } from "../../types/item";
import type { HallDefinition } from "../../types/map";
import { buildExecutionVisitProjectionKey } from "../../utils/visitProjection";
import { selectVisibleSearchMatches } from "./appListViewSelectors";

// 軽微な指摘 M18：「次を検索」でたどる順が、一覧に表示される行の並びと一致すること。
// 一覧（ShoppingList）を実際に描画し、表示された品目の順と、セレクタが返す順を比べる。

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
};

const displayedItemIds = (container: HTMLElement) => {
  const ids: string[] = [];
  for (const element of container.querySelectorAll<HTMLElement>(
    "[data-item-id]",
  )) {
    const id = element.dataset.itemId!;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
};

// 保存されている順と表示の順が違う実行列（ホール順・優先度のまとまり・同じ番号の別ホール）
const executionItems = [
  item("a-01a-east", "A", "01a"),
  item("b-01a-west", "B", "01a"),
  item("a-02a-highest", "A", "02a", { priorityLevel: "highest" }),
  item("a-01a2-south", "A", "01a2", { manualHallId: "south-hall" }),
  item("b-03a-priority", "B", "03a", { priorityLevel: "priority" }),
  item("a-03a-east", "A", "03a"),
  item("a-01a3-east", "A", "01a3"),
];

// 「番号で並べ替え」の後の候補列（番号だけで並び、ブロックをまたぐ）と、同じ番号の別ホール
const candidateItems = [
  item("cand-a-01a", "A", "01a"),
  item("cand-b-01a", "B", "01a", { priorityLevel: "priority" }),
  item("cand-a-01a2", "A", "01a2", { manualHallId: "south-hall" }),
  item("cand-a-01a3", "A", "01a3"),
  item("cand-b-02a", "B", "02a"),
];

describe("search walks the displayed list order (M18)", () => {
  it.each([false, true])(
    "execution column follows the rendered rows (space grouping: %s)",
    (grouping) => {
      const { container } = render(
        <ShoppingList
          {...commonProps}
          items={executionItems}
          columnType="execute"
          viewMode="execute"
          showSpaceGroups={grouping}
          showHallGroups={!grouping}
          hallDefinitions={halls}
          hallOrder={hallOrder}
          mapData={null}
        />,
      );
      const displayed = displayedItemIds(container);
      expect(displayed).toHaveLength(executionItems.length);
      expect(displayed).not.toEqual(executionItems.map(({ id }) => id));

      const matches = selectVisibleSearchMatches({
        searchMatches: [...executionItems].reverse().map(({ id }) => id),
        activeEventName: "event",
        activeEventDate: day,
        dayModes: { event: { [day]: "execute" } },
        visibleItems: executionItems,
        executeColumnItems: executionItems,
        candidateColumnItems: [],
        placementContext: { mapData: null, hallDefinitions: halls },
        hallOrder,
        executeSpaceGroupingEnabled: grouping,
      });
      expect(matches).toEqual(displayed);
    },
  );

  // 実行モードの「後回し」「遅参」の表示：訪問先を、決めた順（ホールと優先度をまたぐ）に並べる。
  describe("execution column with a walk order of the visits", () => {
    const keyOf = (id: string) =>
      buildExecutionVisitProjectionKey(
        executionItems.find((entry) => entry.id === id)!,
      );
    // 東の A-03 → 西の B-01 → 東の A-02（優先度が最も高い）。残りは、今の順のまま後ろ。
    const walkVisitOrder = [
      keyOf("a-03a-east"),
      keyOf("b-01a-west"),
      keyOf("a-02a-highest"),
    ];
    const renderExecution = (
      grouping: boolean,
      order: readonly string[] | null,
    ) =>
      render(
        <ShoppingList
          {...commonProps}
          items={executionItems}
          columnType="execute"
          viewMode="execute"
          showSpaceGroups={grouping}
          showHallGroups={!grouping}
          hallDefinitions={halls}
          hallOrder={hallOrder}
          mapData={null}
          walkVisitOrder={order}
        />,
      );

    it.each([false, true])(
      "shows the visits in that order, and search follows the rows (space grouping: %s)",
      (grouping) => {
        const { container } = renderExecution(grouping, walkVisitOrder);
        const displayed = displayedItemIds(container);

        // 順にある訪問先が先（ホールと優先度をまたぐ）。順に無い訪問先は、その後ろ。
        expect(displayed.slice(0, 3)).toEqual([
          "a-03a-east",
          "b-01a-west",
          "a-02a-highest",
        ]);
        expect([...displayed.slice(3)].sort()).toEqual([
          "a-01a-east",
          "a-01a2-south",
          "a-01a3-east",
          "b-03a-priority",
        ]);
        // 順に無い訪問先どうしは、配置の順のまま（B-03 は、A-01 の後ろ）。
        expect(displayed.indexOf("a-01a-east")).toBeLessThan(
          displayed.indexOf("b-03a-priority"),
        );

        const matches = selectVisibleSearchMatches({
          searchMatches: [...executionItems].reverse().map(({ id }) => id),
          activeEventName: "event",
          activeEventDate: day,
          dayModes: { event: { [day]: "execute" } },
          visibleItems: executionItems,
          executeColumnItems: executionItems,
          candidateColumnItems: [],
          placementContext: { mapData: null, hallDefinitions: halls },
          hallOrder,
          executeSpaceGroupingEnabled: grouping,
          executeWalkVisitOrder: walkVisitOrder,
        });
        expect(matches).toEqual(displayed);
      },
    );

    it("does not show the hall headings while the order is applied", () => {
      const baseline = renderExecution(false, null);
      expect(
        baseline.container.querySelectorAll(".esp-list-sticky-header").length,
      ).toBeGreaterThan(0);
      baseline.unmount();

      const { container } = renderExecution(false, walkVisitOrder);
      expect(
        container.querySelectorAll(".esp-list-sticky-header"),
      ).toHaveLength(0);
    });

    it.each([false, true])(
      "keeps the rows as they are for an empty order (space grouping: %s)",
      (grouping) => {
        const baseline = renderExecution(grouping, null);
        const baselineDisplayed = displayedItemIds(baseline.container);
        const baselineHeadings = baseline.container.querySelectorAll(
          ".esp-list-sticky-header",
        ).length;
        baseline.unmount();

        const { container } = renderExecution(grouping, []);
        expect(displayedItemIds(container)).toEqual(baselineDisplayed);
        expect(
          container.querySelectorAll(".esp-list-sticky-header"),
        ).toHaveLength(baselineHeadings);
      },
    );

    it("does not apply the order to the candidate column", () => {
      const candidate = (order: readonly string[] | null) =>
        render(
          <ShoppingList
            {...commonProps}
            items={executionItems}
            columnType="candidate"
            viewMode="edit"
            walkVisitOrder={order}
          />,
        );
      const baseline = candidate(null);
      const baselineDisplayed = displayedItemIds(baseline.container);
      baseline.unmount();

      expect(displayedItemIds(candidate(walkVisitOrder).container)).toEqual(
        baselineDisplayed,
      );
    });
  });

  it.each([false, true])(
    "candidate column follows the rendered rows (space grouping: %s)",
    (grouping) => {
      const { container } = render(
        <ShoppingList
          {...commonProps}
          items={candidateItems}
          columnType="candidate"
          viewMode="edit"
          candidateNumberSortDirection="asc"
          showSpaceGroups={grouping}
        />,
      );
      const displayed = displayedItemIds(container);
      expect(displayed).toHaveLength(candidateItems.length);

      const matches = selectVisibleSearchMatches({
        searchMatches: [...candidateItems].reverse().map(({ id }) => id),
        activeEventName: "event",
        activeEventDate: day,
        dayModes: { event: { [day]: "edit" } },
        visibleItems: [],
        executeColumnItems: [],
        candidateColumnItems: candidateItems,
        placementContext: { mapData: null, hallDefinitions: halls },
        hallOrder,
        spaceGroupingEnabled: grouping,
      });
      expect(matches).toEqual(displayed);
      if (grouping) {
        // 同じスペース A-01 の品目が1つの見出しにまとまり、B-01 より前に来る
        expect(displayed.indexOf("cand-a-01a3")).toBeLessThan(
          displayed.indexOf("cand-b-01a"),
        );
      }
    },
  );
});

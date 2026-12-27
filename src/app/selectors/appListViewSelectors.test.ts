import { describe, expect, it } from "vitest";
import type { SortState } from "../../features/app-shell/types";
import type { ShoppingItem } from "../../types/item";
import {
  pruneSelectedBlockFilters,
  selectBaseFilteredItems,
  selectBlockOptions,
  selectCandidateColumnItems,
  selectDuplicateCircleItemIds,
  selectExecuteColumnItems,
  selectItemsForExecutionDay,
  selectMapVisitListItems,
  selectMovePlanState,
  selectSearchMatches,
  selectSortDisplayLabel,
  selectTemporaryVisibleItems,
  selectVisibleItems,
  selectVisibleSearchMatches,
} from "./appListViewSelectors";

const item = (
  id: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  circle: id,
  eventDate: "1日目",
  block: "A",
  number: "01a",
  title: "",
  price: null,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  ...overrides,
});

const sortLabels: Record<SortState, string> = {
  Manual: "巡回順",
  Postpone: "後回し",
  Late: "遅参",
  Absent: "欠席",
  SoldOut: "売切",
  None: "未購入",
  Purchased: "購入済",
  LimitedPurchase: "限数",
};

describe("appListViewSelectors", () => {
  it("keeps padded raw dates in the canonical list and MapVisitList material", () => {
    const a1 = item("a1", { eventDate: "1日目\u3000", number: "01a" });
    const b = item("b", { eventDate: "1日目\u3000", number: "02a" });
    const a2 = item("a2", { eventDate: "1日目\u3000", number: "01a2" });
    const items = [a1, b, a2];

    expect(
      selectItemsForExecutionDay(items, "1日目").map(({ id }) => id),
    ).toEqual(["a1", "b", "a2"]);
    expect(
      selectMapVisitListItems({
        activeEventName: "event",
        mapTabName: "1日目マップ",
        dayName: "1日目",
        executeModeItems: { event: { "1日目": ["a1", "b", "a2"] } },
        items,
      }).map(({ id }) => id),
    ).toEqual(["a1", "a2", "b"]);
  });

  it("projects a non-contiguous execute visit into its first list position", () => {
    const a1 = item("a1", { number: "01a" });
    const b = item("b", { number: "02a" });
    const a2 = item("a2", { number: "01a2" });
    const priority = item("priority", {
      number: "01a3",
      priorityLevel: "priority",
    });

    expect(
      selectExecuteColumnItems({
        activeEventName: "event",
        activeEventDate: "1日目",
        executeModeItems: {
          event: { "1日目": ["a1", "b", "a2", "priority"] },
        },
        items: [a1, b, a2, priority],
      }).map(({ id }) => id),
    ).toEqual(["priority", "a1", "a2", "b"]);
  });

  it("keeps execute order while applying status and temporary-visibility filters", () => {
    const none = item("none");
    const purchased = item("purchased", { purchaseStatus: "Purchased" });
    const late = item("late", { purchaseStatus: "Late" });
    const input = {
      activeEventName: "event",
      activeEventDate: "1日目",
      executeModeItems: {
        event: { "1日目": ["missing", "late", "purchased", "none"] },
      },
      items: [none, purchased, late],
    };
    const executeColumnItems = selectExecuteColumnItems(input);
    expect(executeColumnItems.map(({ id }) => id)).toEqual([
      "late",
      "purchased",
      "none",
    ]);

    const baseFilteredItems = selectBaseFilteredItems({
      activeEventName: "event",
      activeEventDate: "1日目",
      currentTabItems: input.items,
      dayModes: { event: { "1日目": "execute" } },
      executeColumnItems,
      sortState: "Purchased",
    });
    const temporaryVisibleItems = selectTemporaryVisibleItems({
      activeEventName: "event",
      activeEventDate: "1日目",
      dayModes: { event: { "1日目": "execute" } },
      executeColumnItems,
      baseFilteredItems,
      recentlyChangedItemIds: new Set(["late"]),
      sortState: "Purchased",
    });
    const visible = selectVisibleItems({
      activeEventName: "event",
      activeEventDate: "1日目",
      currentTabItems: input.items,
      dayModes: { event: { "1日目": "execute" } },
      executeColumnItems,
      baseFilteredItems,
      temporaryVisibleItems,
      sortState: "Purchased",
    });

    expect(baseFilteredItems.map(({ id }) => id)).toEqual(["purchased"]);
    expect(temporaryVisibleItems.map(({ id }) => id)).toEqual(["late"]);
    expect([...visible.visibleItemIds]).toEqual(["purchased", "late"]);
    expect(visible.visibleItems.map(({ id }) => id)).toEqual([
      "late",
      "purchased",
    ]);

    const editItems = [none, purchased];
    expect(
      selectBaseFilteredItems({
        activeEventName: "event",
        activeEventDate: "1日目",
        currentTabItems: editItems,
        dayModes: { event: { "1日目": "edit" } },
        executeColumnItems,
        sortState: "Manual",
      }),
    ).toBe(editItems);
  });

  it("builds the exact limited-purchase label details", () => {
    expect(
      selectSortDisplayLabel({
        sortState: "LimitedPurchase",
        sortLabels,
        baseFilteredItems: [
          item("missing", {
            purchaseStatus: "LimitedPurchase",
            quantity: 2,
          }),
          item("complete", {
            purchaseStatus: "LimitedPurchase",
            quantity: 3,
            limitedPurchasedQuantity: 1,
          }),
        ],
        temporaryVisibleCount: 2,
      }),
    ).toBe("限数 2件（未入力1・一時表示2）");
  });

  it("derives search and duplicate-circle results only on an event-date tab", () => {
    const items = [
      item("one", { circle: " Circle ", title: "Target" }),
      item("two", { circle: "Circle", remarks: "target note" }),
      item("three", { circle: "Other" }),
    ];
    const searchInput = {
      searchKeyword: " TARGET ",
      activeEventName: "event",
      activeTab: "1日目",
      eventDates: ["1日目"],
      currentTabItems: items,
    } as const;
    expect(selectSearchMatches(searchInput)).toEqual(["one", "two"]);
    expect([
      ...selectDuplicateCircleItemIds({
        activeEventName: "event",
        activeTab: "1日目",
        eventDates: ["1日目"],
        currentTabItems: items,
      }),
    ]).toEqual(["one", "two"]);
    expect(
      selectSearchMatches({ ...searchInput, activeTab: "eventList" }),
    ).toEqual([]);
  });

  it.each(["forward", "reverse", "rotate"])(
    "preserves Japanese numeric/base candidate comparison and stable ties: %s",
    (permutation) => {
      const blocks = [
        "A",
        "a",
        "Ａ",
        "Á",
        "A2",
        "A10",
        "あ",
        "ア",
        "ｱ",
        "が",
        "か",
        "",
      ];
      const numbers = [
        "01a",
        "1A",
        "１ａ",
        "2",
        "10",
        "100",
        "01a2",
        "01a10",
        "",
        "二",
      ];
      const items = blocks.flatMap((block, blockIndex) =>
        numbers.map((number, numberIndex) =>
          item(`${blockIndex}-${numberIndex}`, { block, number }),
        ),
      );
      const source =
        permutation === "reverse"
          ? [...items].reverse()
          : permutation === "rotate"
            ? [...items.slice(37), ...items.slice(0, 37)]
            : items;
      const original = [...source];
      const legacyOrder = [...source].sort((first, second) => {
        const blockComparison = first.block.localeCompare(second.block, "ja", {
          numeric: true,
          sensitivity: "base",
        });
        return blockComparison !== 0
          ? blockComparison
          : first.number.localeCompare(second.number, "ja", {
              numeric: true,
              sensitivity: "base",
            });
      });
      const input = {
        activeEventName: "event",
        activeEventDate: "1日目",
        executeModeItems: {},
        currentTabItems: source,
        selectedBlockFilters: new Set<string>(),
      };

      expect(
        selectCandidateColumnItems({
          ...input,
          candidateNumberSortDirection: null,
        }).map(({ id }) => id),
      ).toEqual(legacyOrder.map(({ id }) => id));
      for (const direction of ["asc", "desc"] as const) {
        expect(
          selectCandidateColumnItems({
            ...input,
            candidateNumberSortDirection: direction,
          }),
        ).toEqual(original);
      }
      expect(source).toEqual(original);
    },
  );

  it("derives candidate sorting, block options, and visible search matches", () => {
    const execute = item("execute", { block: "1" });
    const sourceFirst = item("source-first", {
      block: "10",
      number: "2",
      remarks: "優先",
    });
    const sortedFirst = item("sorted-first", {
      block: "2",
      number: "1",
      remarks: "委託無",
    });
    const currentTabItems = [execute, sourceFirst, sortedFirst];
    const base = {
      activeEventName: "event",
      activeEventDate: "1日目",
      executeModeItems: { event: { "1日目": ["execute"] } },
      currentTabItems,
      selectedBlockFilters: new Set<string>(),
    } as const;

    const sorted = selectCandidateColumnItems({
      ...base,
      candidateNumberSortDirection: null,
    });
    const sourceOrder = selectCandidateColumnItems({
      ...base,
      candidateNumberSortDirection: "asc",
    });
    expect(sorted.map(({ id }) => id)).toEqual([
      "sorted-first",
      "source-first",
    ]);
    expect(sourceOrder.map(({ id }) => id)).toEqual([
      "source-first",
      "sorted-first",
    ]);

    const blocks = selectBlockOptions(base);
    expect(blocks.availableBlocks).toEqual(["2", "10"]);
    expect(blocks.allBlocksForHallDefinition).toEqual(["1", "2", "10"]);
    expect([...blocks.blocksWithPriorityRemarks]).toEqual(["10", "2"]);
    expect(
      selectVisibleSearchMatches({
        searchMatches: ["execute", "source-first", "not-visible"],
        activeEventName: "event",
        activeEventDate: "1日目",
        dayModes: { event: { "1日目": "edit" } },
        visibleItems: [],
        executeColumnItems: [execute],
        candidateColumnItems: sorted,
      }),
    ).toEqual(["execute", "source-first"]);
  });

  it("builds same-visit move plans and only exposes one directional action", () => {
    const selected = item("selected", { block: "A", number: "01a" });
    const sibling = item("sibling", { block: "A", number: "01a2" });
    const execute = item("execute", { block: "B", number: "02a" });
    const selection = selectMovePlanState({
      activeEventName: "event",
      activeEventDate: "1日目",
      currentMode: "edit",
      executeModeItems: { event: { "1日目": ["execute"] } },
      items: [selected, sibling, execute],
      selectedItemIds: new Set(["selected"]),
    });

    expect(selection.currentExecuteOrderedIds).toEqual(["execute"]);
    expect(selection.candidateSourceOrderedIds).toEqual([
      "selected",
      "sibling",
    ]);
    expect(selection.candidateMovePlan).toMatchObject({
      requested: ["selected"],
      effective: ["selected", "sibling"],
      implicit: ["sibling"],
    });
    expect(selection.executeMovePlan.requested).toEqual([]);
    expect(selection.hasCandidateSelection).toBe(true);
    expect(selection.hasExecuteSelection).toBe(false);
    expect(selection.showMoveButtons).toBe(true);
  });

  // 段階3 14番：移動計画は、絞り込みで表示されている候補だけを対象にする。
  it("limits the candidate move plan to the block-filtered candidates", () => {
    const visible = item("visible", { block: "A", number: "01a" });
    const sibling = item("sibling", { block: "A", number: "01a2" });
    const hidden = item("hidden", { block: "B", number: "05a" });
    const execute = item("execute", { block: "B", number: "02a" });
    const input = {
      activeEventName: "event",
      activeEventDate: "1日目",
      currentMode: "edit" as const,
      executeModeItems: { event: { "1日目": ["execute"] } },
      items: [visible, sibling, hidden, execute],
      selectedItemIds: new Set(["visible", "hidden", "execute"]),
    };
    const filtered = selectMovePlanState({
      ...input,
      selectedItemIds: new Set(["visible", "hidden"]),
      selectedBlockFilters: new Set(["A"]),
    });
    expect(filtered.candidateSourceOrderedIds).toEqual(["visible", "sibling"]);
    expect(filtered.candidateMovePlan).toMatchObject({
      requested: ["visible"],
      effective: ["visible", "sibling"],
      implicit: ["sibling"],
    });
    expect(filtered.candidateMovePlan.excluded.notInSourceColumn).toEqual([
      "hidden",
    ]);
    expect(filtered.hasCandidateSelection).toBe(true);

    const hiddenOnly = selectMovePlanState({
      ...input,
      selectedItemIds: new Set(["hidden"]),
      selectedBlockFilters: new Set(["A"]),
    });
    expect(hiddenOnly.candidateMovePlan.requested).toEqual([]);
    expect(hiddenOnly.hasCandidateSelection).toBe(false);

    const withExecute = selectMovePlanState({
      ...input,
      selectedBlockFilters: new Set(["A"]),
    });
    expect(withExecute.executeMovePlan.requested).toEqual(["execute"]);

    const unfiltered = selectMovePlanState({
      ...input,
      selectedItemIds: new Set(["visible", "hidden"]),
      selectedBlockFilters: new Set(),
    });
    expect(unfiltered.candidateMovePlan.requested).toEqual([
      "visible",
      "hidden",
    ]);
  });

  // SHR-DEC-034：共有の「他の人の分を隠す」で隠した候補は、列・絞り込みの一覧・移動計画に入れない。
  it("leaves the hidden candidates out of the column, the block options and the move plan", () => {
    const shown = item("shown", { block: "A", number: "01a" });
    const sibling = item("sibling", { block: "A", number: "01a2" });
    const held = item("held", { block: "B", number: "05a", remarks: "優先" });
    const execute = item("execute", { block: "C", number: "02a" });
    const hiddenItemIds = new Set(["sibling", "held", "execute"]);
    const column = {
      activeEventName: "event",
      activeEventDate: "1日目",
      executeModeItems: { event: { "1日目": ["execute"] } },
      currentTabItems: [shown, sibling, held, execute],
      selectedBlockFilters: new Set<string>(),
      candidateNumberSortDirection: null,
    } as const;

    expect(
      selectCandidateColumnItems({ ...column, hiddenItemIds }).map(
        ({ id }) => id,
      ),
    ).toEqual(["shown"]);
    // ブロックの絞り込みとは、両方を満たす行だけを出す。
    expect(
      selectCandidateColumnItems({
        ...column,
        hiddenItemIds: new Set(["sibling"]),
        selectedBlockFilters: new Set(["B"]),
      }).map(({ id }) => id),
    ).toEqual(["held"]);
    expect(
      selectCandidateColumnItems({ ...column, hiddenItemIds: new Set() }),
    ).toEqual(selectCandidateColumnItems(column));

    // 隠れた品目しかないブロックは一覧から消え、黄色の強調も付かない。地図用の一覧は変えない。
    const blocks = selectBlockOptions({ ...column, hiddenItemIds });
    expect(blocks.availableBlocks).toEqual(["A"]);
    expect([...blocks.blocksWithPriorityRemarks]).toEqual([]);
    expect(blocks.allBlocksForHallDefinition).toEqual(["A", "B", "C"]);
    expect(selectBlockOptions(column).availableBlocks).toEqual(["A", "B"]);

    // 隠れた行は、選んであっても、同じスペースの兄弟でも、移動の対象にしない。
    const plan = selectMovePlanState({
      activeEventName: "event",
      activeEventDate: "1日目",
      currentMode: "edit",
      executeModeItems: column.executeModeItems,
      items: column.currentTabItems,
      selectedItemIds: new Set(["shown", "held"]),
      hiddenItemIds,
    });
    expect(plan.candidateSourceOrderedIds).toEqual(["shown"]);
    expect(plan.candidateMovePlan).toMatchObject({
      requested: ["shown"],
      effective: ["shown"],
      implicit: [],
    });
    expect(plan.candidateMovePlan.excluded.notInSourceColumn).toEqual(["held"]);
    // 自分の実行列は、隠す対象に入っていても変わらない。
    expect(plan.currentExecuteOrderedIds).toEqual(["execute"]);
  });

  describe("block filters that lost their candidates", () => {
    it("drops the blocks that have no candidate any more", () => {
      // ブロック「A」で絞り込んだ候補を全部実行列へ移すと、「A」のボタンは消える。
      // 絞り込みに「A」が残ると、候補列が空に見える。
      expect(pruneSelectedBlockFilters(new Set(["A"]), ["B", "C"])).toEqual(
        new Set(),
      );
      expect(
        pruneSelectedBlockFilters(new Set(["A", "B"]), ["B", "C"]),
      ).toEqual(new Set(["B"]));
    });

    it("keeps the same set when every block still has a candidate", () => {
      const selected = new Set(["B"]);
      expect(pruneSelectedBlockFilters(selected, ["B", "C"])).toBe(selected);
      const none = new Set<string>();
      expect(pruneSelectedBlockFilters(none, [])).toBe(none);
    });
  });

  describe("visible search matches in display order (M18)", () => {
    const editInput = {
      activeEventName: "event",
      activeEventDate: "1日目",
      dayModes: { event: { "1日目": "edit" as const } },
      visibleItems: [],
    };
    const normal = item("normal", { block: "A", number: "03a" });
    const highest = item("highest", {
      block: "A",
      number: "05a",
      priorityLevel: "highest",
    });
    const candidateA = item("candidate-a", { block: "A", number: "10a" });
    const candidateB = item("candidate-b", { block: "B", number: "01a" });

    it("walks the execution column in its displayed order, then the candidate column", () => {
      const input = {
        ...editInput,
        // 保存されている順（取り込んだ順）
        searchMatches: ["candidate-b", "normal", "candidate-a", "highest"],
        // 実行列の保存されている順。表示では最優先のまとまりが先に来る。
        executeColumnItems: [normal, highest],
        // 候補列は表示の順（ブロック → 番号）
        candidateColumnItems: [candidateA, candidateB],
      };
      expect(selectVisibleSearchMatches(input)).toEqual([
        "highest",
        "normal",
        "candidate-a",
        "candidate-b",
      ]);
      expect(
        selectVisibleSearchMatches({
          ...input,
          hallOrder: ["undefined", "undefined:highest"],
        }),
      ).toEqual(["normal", "highest", "candidate-a", "candidate-b"]);
    });

    it("follows hall groups and the hall order of the day", () => {
      const east = item("east", { block: "A", number: "01a" });
      const west = item("west", { block: "B", number: "01a" });
      const eastLater = item("east-later", { block: "A", number: "02a" });
      const hallDefinitions = [
        { id: "east-hall", name: "東", vertices: [], blockNames: ["A"] },
        { id: "west-hall", name: "西", vertices: [], blockNames: ["B"] },
      ];
      expect(
        selectVisibleSearchMatches({
          ...editInput,
          searchMatches: ["east", "west", "east-later"],
          executeColumnItems: [east, west, eastLater],
          candidateColumnItems: [],
          placementContext: { mapData: null, hallDefinitions },
          hallOrder: ["west-hall", "east-hall"],
        }),
      ).toEqual(["west", "east", "east-later"]);
    });

    it("uses the displayed execution order in execute mode", () => {
      expect(
        selectVisibleSearchMatches({
          ...editInput,
          dayModes: { event: { "1日目": "execute" } },
          searchMatches: ["normal", "highest", "hidden"],
          visibleItems: [normal, highest],
          executeColumnItems: [normal, highest, item("hidden")],
          candidateColumnItems: [],
        }),
      ).toEqual(["highest", "normal"]);
    });

    it("follows the candidate number sort and the space headings", () => {
      // 「番号で並べ替え」の後は、番号だけで並ぶ（ブロックをまたぐ）
      const a1 = item("a-01a", { block: "A", number: "01a" });
      const b1 = item("b-01a", { block: "B", number: "01a" });
      const a1b = item("a-01a2", { block: "A", number: "01a2" });
      const input = {
        ...editInput,
        searchMatches: ["a-01a2", "b-01a", "a-01a"],
        executeColumnItems: [],
        candidateColumnItems: [a1, b1, a1b],
      };
      expect(selectVisibleSearchMatches(input)).toEqual([
        "a-01a",
        "b-01a",
        "a-01a2",
      ]);
      // 「スペース別」では、同じスペースの品目が1つの見出しにまとまる
      expect(
        selectVisibleSearchMatches({
          ...input,
          spaceGroupingEnabled: true,
        }),
      ).toEqual(["a-01a", "a-01a2", "b-01a"]);
    });

    it("keeps a single visible match without reordering", () => {
      expect(
        selectVisibleSearchMatches({
          ...editInput,
          searchMatches: ["candidate-b", "not-visible"],
          executeColumnItems: [normal],
          candidateColumnItems: [candidateA, candidateB],
        }),
      ).toEqual(["candidate-b"]);
    });
  });
});

import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../types/item";
import { NO_HIDDEN_ITEM_IDS } from "../ports/MemberPlacementPort";
import { createAppListViewProjectors } from "./incrementalAppListView";

// SHR-DEC-034：共有の「他の人の分を隠す」。隠す品目の集合が変わったら作り直し、
// 何も隠していない間は、渡さない場合と同じ結果を返す。
const item = (id: string, block: string, number: string): ShoppingItem => ({
  id,
  circle: id,
  eventDate: "1日目",
  block,
  number,
  title: "",
  price: null,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "ユーザー登録",
});

const items = [
  item("a", "A", "01"),
  item("b", "B", "02"),
  item("c", "B", "03"),
];
const column = {
  activeEventName: "event",
  activeEventDate: "1日目",
  executeModeItems: { event: { "1日目": [] } },
  currentTabItems: items,
  selectedBlockFilters: new Set<string>(),
  candidateNumberSortDirection: null,
} as const;
const ids = (list: readonly ShoppingItem[]) => list.map(({ id }) => id);

describe("incremental projectors and the hidden candidates", () => {
  it("keeps the candidate list as it is while nothing is hidden", () => {
    const projectors = createAppListViewProjectors();
    const first = projectors.candidate(column);
    // The shared empty set is the same context as no set at all.
    expect(
      projectors.candidate({ ...column, hiddenItemIds: NO_HIDDEN_ITEM_IDS }),
    ).toBe(first);
    expect(projectors.candidate(column)).toBe(first);
  });

  it("rebuilds the candidate list when the hidden set changes, and only then", () => {
    const projectors = createAppListViewProjectors();
    expect(ids(projectors.candidate(column))).toEqual(["a", "b", "c"]);
    const hidden = new Set(["b"]);
    const filtered = projectors.candidate({ ...column, hiddenItemIds: hidden });
    expect(ids(filtered)).toEqual(["a", "c"]);
    expect(projectors.candidate({ ...column, hiddenItemIds: hidden })).toBe(
      filtered,
    );
    expect(
      ids(projectors.candidate({ ...column, hiddenItemIds: new Set(["c"]) })),
    ).toEqual(["a", "b"]);
    expect(
      ids(
        projectors.candidate({ ...column, hiddenItemIds: NO_HIDDEN_ITEM_IDS }),
      ),
    ).toEqual(["a", "b", "c"]);
  });

  it("keeps a hidden item hidden when the item itself changes", () => {
    const projectors = createAppListViewProjectors();
    const hidden = new Set(["b"]);
    projectors.candidate({ ...column, hiddenItemIds: hidden });
    const edited = items.map((entry) =>
      entry.id === "b" ? { ...entry, title: "新刊" } : entry,
    );
    expect(
      ids(
        projectors.candidate({
          ...column,
          currentTabItems: edited,
          hiddenItemIds: hidden,
        }),
      ),
    ).toEqual(["a", "c"]);
  });

  it("works the block options out again when the hidden set changes", () => {
    const projectors = createAppListViewProjectors();
    const base = {
      activeEventName: "event",
      activeEventDate: "1日目",
      executeModeItems: column.executeModeItems,
      currentTabItems: items,
    };
    expect(projectors.blocks(base).availableBlocks).toEqual(["A", "B"]);
    expect(
      projectors.blocks({ ...base, hiddenItemIds: new Set(["b", "c"]) })
        .availableBlocks,
    ).toEqual(["A"]);
    expect(
      projectors.blocks({ ...base, hiddenItemIds: NO_HIDDEN_ITEM_IDS })
        .availableBlocks,
    ).toEqual(["A", "B"]);
  });

  it("works the move plan out again when the hidden set changes", () => {
    const projectors = createAppListViewProjectors();
    const base = {
      activeEventName: "event",
      activeEventDate: "1日目",
      currentMode: "edit" as const,
      executeModeItems: column.executeModeItems,
      items,
      selectedItemIds: new Set(["a", "b"]),
      selectedBlockFilters: column.selectedBlockFilters,
    };
    expect(projectors.movePlan(base).candidateMovePlan.requested).toEqual([
      "a",
      "b",
    ]);
    expect(
      projectors.movePlan({ ...base, hiddenItemIds: new Set(["b"]) })
        .candidateMovePlan.requested,
    ).toEqual(["a"]);
  });
});

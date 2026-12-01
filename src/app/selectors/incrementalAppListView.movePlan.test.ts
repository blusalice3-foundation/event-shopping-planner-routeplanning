import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../types/item";
import { createAppListViewProjectors } from "./incrementalAppListView";

// 段階3 14番：絞り込みが変わったら、移動計画を作り直す。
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

describe("incremental move plan projector", () => {
  it("recomputes the candidate plan when only the block filter changes", () => {
    const projectors = createAppListViewProjectors();
    const items = [item("a", "A", "01"), item("b", "B", "02")];
    const base = {
      activeEventName: "event",
      activeEventDate: "1日目",
      currentMode: "edit" as const,
      executeModeItems: { event: { "1日目": [] } },
      items,
      selectedItemIds: new Set(["a", "b"]),
    };
    expect(
      projectors.movePlan({ ...base, selectedBlockFilters: new Set() })
        .candidateMovePlan.requested,
    ).toEqual(["a", "b"]);
    expect(
      projectors.movePlan({ ...base, selectedBlockFilters: new Set(["A"]) })
        .candidateMovePlan.requested,
    ).toEqual(["a"]);
  });
});

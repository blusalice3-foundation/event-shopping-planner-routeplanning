import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../../types/item";
import { computeMoveItem, computeMoveItemVertical } from "./index";

// 段階3 9-A：候補列の内部順を変えてよいのは「番号で並べ替え」だけ。
const dayName = "1日目";

const makeItem = (id: string, block: string, number: string): ShoppingItem => ({
  id,
  circle: id,
  eventDate: dayName,
  block,
  number,
  title: "",
  price: null,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "ユーザー登録",
});

const fixture = () => [
  makeItem("c1", "A", "01"),
  makeItem("e1", "A", "02"),
  makeItem("c2", "B", "03"),
  makeItem("c3", "C", "04"),
];

describe("candidate column order (stage 3, 9-A)", () => {
  it.each([
    ["a single item", new Set<string>(), "c1"],
    ["a selection", new Set(["c2", "c3"]), "c1"],
    ["the end of the list", new Set<string>(), "__END_OF_LIST__"],
  ])(
    "ignores a drag reorder inside the candidate column (%s)",
    (_label, selectedIds, hoverId) => {
      const allItems = fixture();
      for (const sourceColumn of ["candidate", undefined] as const) {
        expect(
          computeMoveItem({
            dragId: "c3",
            hoverId,
            sourceColumn,
            targetColumn: "candidate",
            mode: "edit",
            effectiveSelectedIds: selectedIds,
            allItems,
            executeModeItems: { [dayName]: ["e1"] },
            dayName,
            selectedBlockFilters: new Set(),
          }),
        ).toEqual({});
      }
      expect(allItems.map((item) => item.id)).toEqual(["c1", "e1", "c2", "c3"]);
    },
  );

  it.each(["up", "down"] as const)(
    "ignores the %s arrow for candidate items and selections",
    (direction) => {
      const allItems = fixture();
      for (const selectedIds of [new Set<string>(), new Set(["c2", "c3"])])
        expect(
          computeMoveItemVertical(
            direction,
            "c2",
            "candidate",
            "edit",
            selectedIds,
            allItems,
            { [dayName]: ["e1"] },
            dayName,
            () => true,
          ),
        ).toEqual({});
    },
  );

  // 2026-12-02 利用者の決定：戻すドラッグの落とした位置で内部順を決めない。
  it.each([
    ["a single item", new Set<string>()],
    ["a selection", new Set(["e1", "e2"])],
  ])(
    "returns execute items to their stored slots regardless of the drop position (%s)",
    (_label, selectedIds) => {
      const allItems = [...fixture(), makeItem("e2", "D", "05")];
      const executeModeItems = { [dayName]: ["e1", "e2"] };
      const stored = allItems.map((item) => item.id);
      for (const hoverId of ["c1", "c2", "c3", "__END_OF_LIST__"]) {
        const result = computeMoveItem({
          dragId: "e1",
          hoverId,
          sourceColumn: "execute",
          targetColumn: "candidate",
          mode: "edit",
          effectiveSelectedIds: selectedIds,
          allItems,
          executeModeItems,
          dayName,
          selectedBlockFilters: new Set(),
        });
        expect(result.executeModeItems?.[dayName]).toEqual(
          selectedIds.size ? [] : ["e2"],
        );
        expect(result.transferredItemIds).toEqual(
          selectedIds.size ? ["e1", "e2"] : ["e1"],
        );
        expect(
          (result.eventListItems ?? allItems).map((item) => item.id),
        ).toEqual(stored);
      }
    },
  );
  it("keeps execute-column drag and arrow reordering", () => {
    const allItems = [
      makeItem("a", "A", "01"),
      makeItem("b", "B", "02"),
      makeItem("c", "C", "03"),
    ];
    const executeModeItems = { [dayName]: ["a", "b", "c"] };
    expect(
      computeMoveItem({
        dragId: "c",
        hoverId: "a",
        sourceColumn: "execute",
        targetColumn: "execute",
        mode: "edit",
        effectiveSelectedIds: new Set(),
        allItems,
        executeModeItems,
        dayName,
        selectedBlockFilters: new Set(),
      }).executeModeItems?.[dayName],
    ).toEqual(["c", "a", "b"]);
  });
});

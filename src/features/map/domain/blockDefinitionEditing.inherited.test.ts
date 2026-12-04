import { describe, expect, it } from "vitest";
import type { BlockDefinition, CellData } from "../../../types/map";
import {
  beginBlockEdit,
  blockEditingReducer,
  inheritedBlockGroups,
  initializeBlockEditingState,
  prepareBlockSave,
} from "./blockDefinitionEditing";

// 自動検出された複数範囲ブロックは、範囲を「個別のセル」の集まりで持つ。
const detected: BlockDefinition = {
  name: "a",
  startRow: 1,
  startCol: 1,
  endRow: 4,
  endCol: 6,
  numberCells: [
    { row: 1, col: 1, value: 1 },
    { row: 4, col: 6, value: 2 },
  ],
  color: "#E3F2FD",
  isAutoDetected: true,
  cellGroups: [
    { type: "individual", cells: [{ row: 1, col: 1 }] },
    { type: "individual", cells: [{ row: 4, col: 6 }] },
  ],
};
const cells = new Map<string, CellData>();
const bounds = { maxRow: 10, maxCol: 10 };

const editing = () =>
  beginBlockEdit(
    initializeBlockEditingState([detected], "session", null),
    detected,
    1,
    2,
  );

describe("自動検出された複数範囲ブロックの編集", () => {
  it("範囲を選び直していない間は、検出された範囲を引き継ぐ", () => {
    const state = editing();
    expect(state.editMode).toBe("multi");
    expect(state.multiRanges).toEqual([]);
    expect(inheritedBlockGroups(state)).toEqual(detected.cellGroups);
  });

  it("名前だけ変えて保存しても、範囲とセルはそのまま残る", () => {
    const state = blockEditingReducer(editing(), {
      type: "patch",
      patch: { name: "a2" },
    });
    const result = prepareBlockSave(state, cells, bounds, "#FFFFFF");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.candidate).toMatchObject({
      name: "a2",
      startRow: 1,
      startCol: 1,
      endRow: 4,
      endCol: 6,
      numberCells: detected.numberCells,
      cellGroups: detected.cellGroups,
      isWallBlock: false,
    });
  });

  it("範囲を追加したら、引き継ぎをやめて追加した範囲を使う", () => {
    const state = {
      ...editing(),
      multiRanges: [{ startRow: 2, startCol: 2, endRow: 3, endCol: 3 }],
    };
    expect(inheritedBlockGroups(state)).toBeNull();
    const result = prepareBlockSave(state, cells, bounds, "#FFFFFF");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.candidate.cellGroups).toEqual([
      { type: "range", startRow: 2, startCol: 2, endRow: 3, endCol: 3 },
    ]);
  });

  it("範囲だけで定義したブロックの範囲をすべて外したら、保存できない", () => {
    const ranged: BlockDefinition = {
      ...detected,
      cellGroups: [
        { type: "range", startRow: 1, startCol: 1, endRow: 2, endCol: 2 },
      ],
    };
    const state = blockEditingReducer(
      beginBlockEdit(
        initializeBlockEditingState([ranged], "session", null),
        ranged,
        1,
        2,
      ),
      { type: "remove-range", index: 0 },
    );
    expect(inheritedBlockGroups(state)).toBeNull();
    expect(prepareBlockSave(state, cells, bounds, "#FFFFFF").ok).toBe(false);
  });
});

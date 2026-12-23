import { describe, expect, it } from "vitest";
import { takeoverLegsText } from "./takeoverTexts";

// 距離の内訳（SHR-DEC-226、232）：単位を付け、道が訪問先を通らないフェーズは出さない。
describe("the steps of each phase, under the steps of the whole way", () => {
  it("names the unit, and leaves out a phase the way goes to no visit in", () => {
    expect(
      takeoverLegsText(
        { normal: 1, postponed: 4, late: 0 },
        { normal: 2, postponed: 1, late: 0 },
      ),
    ).toBe("（未購入：約1セル分、後回し：約4セル分）");
  });

  it("keeps a phase whose visits are no step away", () => {
    expect(
      takeoverLegsText(
        { normal: 0, postponed: 3, late: 0 },
        { normal: 1, postponed: 1, late: 1 },
      ),
    ).toBe("（未購入：約0セル分、後回し：約3セル分、遅参：約0セル分）");
  });

  it("says nothing where the way goes to no visit at all", () => {
    expect(
      takeoverLegsText(
        { normal: 0, postponed: 0, late: 0 },
        { normal: 0, postponed: 0, late: 0 },
      ),
    ).toBe("");
  });
});

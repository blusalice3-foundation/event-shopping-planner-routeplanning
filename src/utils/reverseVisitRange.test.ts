import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../types/item";
import { reverseVisitRange } from "./reverseVisitRange";
import { swapVisitItems } from "./swapVisitItems";

const item = (id: string, number: string): ShoppingItem => ({
  id,
  circle: id,
  eventDate: "1日目",
  block: "A",
  number,
  title: "",
  price: 500,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  priorityLevel: "none",
});
const ids = (items: ShoppingItem[] | null) =>
  items?.map((entry) => entry.id) ?? null;

describe("reverseVisitRange", () => {
  it("reverses the order of spaces in a range spanning several spaces", () => {
    const items = [
      item("a1", "1a"),
      item("a2", "2a"),
      item("a3", "3a"),
      item("a4", "4a"),
    ];
    expect(ids(reverseVisitRange(items, 0, 2))).toEqual([
      "a3",
      "a2",
      "a1",
      "a4",
    ]);
    expect(ids(reverseVisitRange(items, 2, 0))).toEqual([
      "a3",
      "a2",
      "a1",
      "a4",
    ]);
  });

  it("widens the range to whole spaces at both ends and keeps the order inside each space", () => {
    const items = [
      item("x1", "1a"),
      item("x2", "1a2"),
      item("y", "2a"),
      item("z1", "3a"),
      item("z2", "3a2"),
      item("w", "4a"),
    ];
    expect(ids(reverseVisitRange(items, 1, 3))).toEqual([
      "z1",
      "z2",
      "y",
      "x1",
      "x2",
      "w",
    ]);
  });

  it("keeps the previous item reversal when the range is inside one space", () => {
    const items = [
      item("x1", "1a"),
      item("x2", "1a2"),
      item("x3", "1a3"),
      item("y", "2a"),
    ];
    expect(ids(reverseVisitRange(items, 0, 2))).toEqual([
      "x3",
      "x2",
      "x1",
      "y",
    ]);
    expect(ids(reverseVisitRange(items, 1, 1))).toEqual([
      "x1",
      "x2",
      "x3",
      "y",
    ]);
  });

  it("does not separate members of a visit that appear outside the range", () => {
    const items = [
      item("x1", "1a"),
      item("y", "2a"),
      item("x2", "1a2"),
      item("z", "3a"),
    ];
    expect(ids(reverseVisitRange(items, 0, 1))).toEqual(["y", "x1", "x2", "z"]);
  });

  it("uses the same visit unit as swapping", () => {
    const items = [item("x1", "1a"), item("x2", "1a2"), item("y", "2a")];
    expect(ids(reverseVisitRange(items, 0, 2))).toEqual(
      ids(swapVisitItems(items, "x1", "y")),
    );
  });

  it("returns null when the range is not in the list", () => {
    const items = [item("a1", "1a"), item("a2", "2a")];
    expect(reverseVisitRange(items, 0, 2)).toBeNull();
    expect(reverseVisitRange(items, -1, 1)).toBeNull();
    expect(reverseVisitRange([], 0, 0)).toBeNull();
  });
});

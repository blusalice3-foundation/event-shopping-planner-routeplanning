import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../../types/item";
import type { HallDefinition } from "../../../types/map";
import {
  buildSpaceGroupCollisionSignature,
  collectSpaceGroupKeys,
  createSpaceGroupKeyResolver,
  getLegacySpaceGroupKeyForItem,
} from "./spaceGroupKey";

const item = (
  id: string,
  block: string,
  number: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  eventDate: "1日目",
  block,
  number,
  circle: id,
  title: "",
  price: null,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  ...overrides,
});

const halls: HallDefinition[] = [
  { id: "east-hall", name: "東", vertices: [], blockNames: ["A"] },
  { id: "south-hall", name: "南", vertices: [], blockNames: ["A"] },
];
const context = { mapData: null, hallDefinitions: halls };

describe("space group keys (M17)", () => {
  it("ignores the priority in the candidate column and keeps it in the execution column", () => {
    const priority = item("p", "A", "01a", { priorityLevel: "priority" });
    const highest = item("h", "A", "02a", { priorityLevel: "highest" });
    const normal = item("n", "A", "03a");
    expect(getLegacySpaceGroupKeyForItem(priority, "candidate")).toBe("A-01a");
    expect(getLegacySpaceGroupKeyForItem(highest, "candidate")).toBe("A-02a");
    expect(getLegacySpaceGroupKeyForItem(priority, "execute")).toBe(
      "A-01a:priority",
    );
    expect(getLegacySpaceGroupKeyForItem(highest, "execute")).toBe(
      "A-02a:highest",
    );
    expect(getLegacySpaceGroupKeyForItem(normal, "execute")).toBe("A-03a");
    expect(getLegacySpaceGroupKeyForItem(normal, undefined)).toBe("A-03a");
  });

  it("adds a distinguishing suffix only when one space splits into several headings", () => {
    const east = item("east", "A", "01a", { manualHallId: "east-hall" });
    const south = item("south", "A", "01a2", { manualHallId: "south-hall" });
    const other = item("other", "A", "03a", { manualHallId: "east-hall" });
    const items = [east, south, other];
    const signature = buildSpaceGroupCollisionSignature(
      items,
      "execute",
      context,
    );
    expect(JSON.parse(signature)).toEqual(["A-01a"]);
    const resolveKey = createSpaceGroupKeyResolver(signature, context);
    const eastKey = resolveKey(east, "execute");
    const southKey = resolveKey(south, "execute");
    expect(eastKey.startsWith("A-01a@")).toBe(true);
    expect(southKey.startsWith("A-01a@")).toBe(true);
    expect(eastKey).not.toBe(southKey);
    expect(resolveKey(other, "execute")).toBe("A-03a");
    expect(
      buildSpaceGroupCollisionSignature([east, other], "execute", context),
    ).toBe("[]");
  });

  it("collects one key per heading of the given column", () => {
    const east = item("east", "A", "01a", { manualHallId: "east-hall" });
    const eastSibling = item("east-2", "A", "01a3", {
      manualHallId: "east-hall",
    });
    const south = item("south", "A", "01a2", { manualHallId: "south-hall" });
    const priority = item("priority", "A", "05a", {
      priorityLevel: "priority",
      manualHallId: "east-hall",
    });
    const items = [east, south, eastSibling, priority];
    const resolveKey = createSpaceGroupKeyResolver(
      buildSpaceGroupCollisionSignature(items, "execute", context),
      context,
    );
    expect(collectSpaceGroupKeys(items, "execute", context)).toEqual([
      resolveKey(east, "execute"),
      resolveKey(south, "execute"),
      "A-05a:priority",
    ]);
    expect(
      collectSpaceGroupKeys([priority], "candidate", {
        mapData: null,
        hallDefinitions: [],
      }),
    ).toEqual(["A-05a"]);
    expect(collectSpaceGroupKeys([], "execute", context)).toEqual([]);
  });
});

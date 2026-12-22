import { describe, expect, it } from "vitest";
import type { MapRoutePoint } from "./mapRoutePoints";
import {
  findMapSmartInsertSideAnchor,
  mapRouteInsertSideCandidateLabel,
  mapRouteInsertVisitLabel,
  validateMapSmartInsert,
} from "./mapSmartInsert";

const point = (itemId: string, groupKey: string | null): MapRoutePoint => ({
  itemId,
  row: 1,
  col: 1,
  order: 0,
  priorityLevel: "none",
  groupKey,
  hallId: null,
  anchorLabel: itemId,
});

describe("validateMapSmartInsert", () => {
  it("accepts compatible unresolved hall priority groups", () => {
    expect(
      validateMapSmartInsert({
        anchorItemId: "a",
        pendingItemIds: ["b"],
        routePoints: [
          point("a", "undefined:priority"),
          point("b", "undefined:priority"),
        ],
      }),
    ).toEqual({ ok: true });
  });

  it("rejects group mismatches", () => {
    const result = validateMapSmartInsert({
      anchorItemId: "a",
      pendingItemIds: ["b"],
      routePoints: [point("a", "h1:none"), point("b", "h2:none")],
    });

    expect(result).toMatchObject({ ok: false, reason: "group-mismatch" });
  });
});

describe("findMapSmartInsertSideAnchor", () => {
  const ordered = (
    itemId: string,
    order: number,
    groupKey: string | null,
  ): MapRoutePoint => ({ ...point(itemId, groupKey), order });

  it("picks the first visit of the route when it is in the group of the added item", () => {
    expect(
      findMapSmartInsertSideAnchor({
        routePoints: [
          ordered("b", 1, "h1:none"),
          ordered("a", 0, "h1:none"),
          ordered("c", 2, "h1:none"),
        ],
        pendingPoints: [ordered("x", 3, "h1:none")],
      })?.itemId,
    ).toBe("a");
  });

  it("picks the first visit of the group when visits of another priority come first", () => {
    expect(
      findMapSmartInsertSideAnchor({
        routePoints: [
          ordered("p1", 0, "h1:priority"),
          ordered("p2", 1, "h1:priority"),
          ordered("n1", 2, "h1:none"),
          ordered("n2", 3, "h1:none"),
        ],
        pendingPoints: [ordered("x", 4, "h1:none")],
      })?.itemId,
    ).toBe("n1");
  });

  it("returns null when the route has no visit of the group, or added items of different groups", () => {
    const routePoints = [
      ordered("p1", 0, "h1:priority"),
      ordered("n1", 1, "h1:none"),
    ];
    expect(
      findMapSmartInsertSideAnchor({
        routePoints,
        pendingPoints: [ordered("x", 2, "h2:none")],
      }),
    ).toBeNull();
    expect(
      findMapSmartInsertSideAnchor({
        routePoints,
        pendingPoints: [
          ordered("x", 2, "h1:none"),
          ordered("y", 3, "h1:priority"),
        ],
      }),
    ).toBeNull();
    expect(
      findMapSmartInsertSideAnchor({ routePoints, pendingPoints: [] }),
    ).toBeNull();
  });
});

describe("map-mode insertion texts", () => {
  it("names the visit that asks for the side in the list of overlapping visits", () => {
    expect(mapRouteInsertSideCandidateLabel("1. Circle / A-01a の後")).toBe(
      "1. Circle / A-01a の前か後",
    );
    expect(mapRouteInsertVisitLabel(4, "A-01a")).toBe("4番（A-01a）");
    expect(mapRouteInsertVisitLabel(4, "")).toBe("4番");
  });
});

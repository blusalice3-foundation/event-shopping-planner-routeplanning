import { describe, expect, it } from "vitest";
import { decideRouteRestore, routeText, toRouteChange } from "./routeRestore";
import type { SharedRoute } from "./sharedMap";

const DAY = "1日目";
const route = (
  itemIds: readonly string[],
  patch: Partial<SharedRoute> = {},
): SharedRoute => ({
  dayKey: DAY,
  itemIds: [...itemIds],
  hallOrder: [],
  hallVisitLists: [],
  ...patch,
});
const decide = (
  local: SharedRoute | null,
  server: SharedRoute,
  neverSent: boolean,
  asked = false,
) => decideRouteRestore({ local, server, neverSent, asked });

describe("what is done with the server's route of a day (SHR-DEV-005)", () => {
  it("does nothing when both sides hold the same route", () => {
    expect(decide(route(["a", "b"]), route(["a", "b"]), true)).toBe("same");
    expect(decide(route(["a", "b"]), route(["a", "b"]), false, true)).toBe(
      "same",
    );
  });

  it("takes the server's route into an empty list without a question", () => {
    expect(decide(route([]), route(["a"]), true)).toBe("restore");
    expect(decide(route([]), route(["a"]), false, true)).toBe("restore");
  });

  it("asks when the device has a list of its own that differs", () => {
    expect(decide(route(["b"]), route(["a"]), true)).toBe("ask");
    expect(decide(route(["b"]), route(["a"]), false, true)).toBe("ask");
    // The same items in another order are another route.
    expect(decide(route(["a", "b"]), route(["b", "a"]), true)).toBe("ask");
  });

  it("asks when only the order of the halls differs", () => {
    const halls = (ids: readonly string[]): SharedRoute =>
      route(["a"], {
        hallOrder: ids.map((hallId) => ({
          hall: { kind: "map", mapKey: "地図", hallId },
          priority: "none",
        })),
      });
    expect(decide(halls(["east", "west"]), halls(["west", "east"]), true)).toBe(
      "ask",
    );
  });

  it("asks when the device's route does not fit a room", () => {
    expect(decide(null, route(["a"]), true)).toBe("ask");
  });

  it("leaves a day alone that the device has sent, unless the user asked", () => {
    expect(decide(route([]), route(["a"]), false)).toBe("skip");
    expect(decide(route(["b"]), route(["a"]), false)).toBe("skip");
  });

  it("sends the device's list when the server's route holds no item", () => {
    expect(decide(route(["b"]), route([]), true)).toBe("send");
    expect(decide(route(["b"]), route([]), false, true)).toBe("send");
  });
});

describe("routeText", () => {
  it("is the same for the same route and differs with the order", () => {
    expect(routeText(route(["a", "b"]))).toBe(routeText(route(["a", "b"])));
    expect(routeText(route(["a", "b"]))).not.toBe(routeText(route(["b", "a"])));
  });

  it("does not depend on the server's version or time", () => {
    const stored = { ...route(["a"]), rowVersion: 7, updatedAt: 123 };
    expect(routeText(stored)).toBe(routeText(route(["a"])));
  });
});

describe("toRouteChange", () => {
  it("hands over the list, the halls and the visits as the room names them", () => {
    const shared = route(["a", "b"], {
      hallOrder: [
        {
          hall: { kind: "map", mapKey: "地図", hallId: "east" },
          priority: "none",
        },
        { hall: null, priority: "none" },
      ],
      hallVisitLists: [
        {
          group: { hall: { kind: "simple", hallId: "s1" }, priority: "none" },
          itemIds: ["b"],
        },
      ],
    });
    const change = toRouteChange(shared);
    expect(change).toEqual({
      day: DAY,
      executeItemIds: ["a", "b"],
      hallOrder: shared.hallOrder,
      hallVisitLists: shared.hallVisitLists,
    });
    // A copy: the received route is not handed over itself.
    expect(change.executeItemIds).not.toBe(shared.itemIds);
    expect(change.hallOrder[0].hall).not.toBe(shared.hallOrder[0].hall);
  });
});

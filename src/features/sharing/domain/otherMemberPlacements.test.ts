import { describe, expect, it } from "vitest";
import {
  MEMBER_UNCONFIRMED_MS,
  buildOtherMemberPlacementIndex,
  describeRoomPlacements,
  isMemberUnconfirmed,
  memberConfirmedAt,
  parsePlacementSnapshot,
  placementMarkLabel,
  placementOverlapNotice,
  placementRouteKey,
  restoreRoomPlacements,
  type PlacementMember,
  type PlacementRoute,
  type PlacementSnapshot,
} from "./otherMemberPlacements";

const SELF = "uid-self";
const BEE = "uid-bee";
const CEE = "uid-cee";
const GONE = "uid-gone";

const route = (
  dayKey: string,
  itemIds: string[],
  updatedAt: number | null = 1_000,
): PlacementRoute => ({ dayKey, itemIds, updatedAt });

const routesOf = (
  entries: Record<string, readonly PlacementRoute[] | null>,
): Map<string, readonly PlacementRoute[] | null> =>
  new Map(Object.entries(entries));

const member = (
  uid: string,
  nickname: string,
  confirmedAt: number | null,
): PlacementMember => ({
  uid,
  nickname,
  color: uid === BEE ? "c2" : "c3",
  confirmedAt,
});

describe("buildOtherMemberPlacementIndex", () => {
  it("lists the other members who hold an item, in the order of the room", () => {
    const { index } = buildOtherMemberPlacementIndex({
      selfUid: SELF,
      activeUids: [SELF, CEE, BEE],
      routes: routesOf({
        [BEE]: [route("1日目", ["a", "b"], 10)],
        [CEE]: [route("1日目", ["b"], 20)],
      }),
    });
    expect([...index.keys()].sort()).toEqual(["a", "b"]);
    expect(index.get("a")).toEqual([
      { uid: BEE, dayKey: "1日目", routeUpdatedAt: 10 },
    ]);
    // The room's order (CEE before BEE), not the order of arrival.
    expect(index.get("b")?.map((entry) => entry.uid)).toEqual([CEE, BEE]);
  });

  it("never uses the routes of this device's own account", () => {
    const { index } = buildOtherMemberPlacementIndex({
      selfUid: SELF,
      activeUids: [SELF, BEE],
      routes: routesOf({
        [SELF]: [route("1日目", ["mine"])],
        [BEE]: [route("1日目", ["theirs"])],
      }),
    });
    expect([...index.keys()]).toEqual(["theirs"]);
  });

  it("leaves out the routes of an account that is not an active member", () => {
    const { index } = buildOtherMemberPlacementIndex({
      selfUid: SELF,
      activeUids: [SELF, BEE],
      routes: routesOf({
        [BEE]: [route("1日目", ["a"])],
        // The member left; the deletion of the route has not arrived yet.
        [GONE]: [route("1日目", ["a", "z"])],
      }),
    });
    expect(index.get("a")?.map((entry) => entry.uid)).toEqual([BEE]);
    expect(index.has("z")).toBe(false);
  });

  it("leaves out an item this device does not have (deleted, or not arrived)", () => {
    const known = new Set(["a"]);
    const input = {
      selfUid: SELF,
      activeUids: [SELF, BEE],
      routes: routesOf({ [BEE]: [route("1日目", ["a", "deleted", "later"])] }),
      itemExists: (itemId: string) => known.has(itemId),
    };
    expect([...buildOtherMemberPlacementIndex(input).index.keys()]).toEqual([
      "a",
    ]);
    // Once the item has arrived, it gets its mark.
    known.add("later");
    expect(
      [...buildOtherMemberPlacementIndex(input).index.keys()].sort(),
    ).toEqual(["a", "later"]);
  });

  it("uses the routes of every day, with the days in the order of their names", () => {
    const { index } = buildOtherMemberPlacementIndex({
      selfUid: SELF,
      activeUids: [SELF, BEE],
      routes: routesOf({
        [BEE]: [route("2日目", ["a", "c"], 30), route("1日目", ["a", "b"], 10)],
      }),
    });
    expect(index.get("a")).toEqual([
      { uid: BEE, dayKey: "1日目", routeUpdatedAt: 10 },
      { uid: BEE, dayKey: "2日目", routeUpdatedAt: 30 },
    ]);
    expect(index.get("b")?.[0].dayKey).toBe("1日目");
    expect(index.get("c")?.[0].dayKey).toBe("2日目");
  });

  it("counts an ID once however often a route names it", () => {
    const { index } = buildOtherMemberPlacementIndex({
      selfUid: SELF,
      activeUids: [SELF, BEE],
      routes: routesOf({ [BEE]: [route("1日目", ["a", "a"])] }),
    });
    expect(index.get("a")).toHaveLength(1);
  });

  it("uses nothing of a member whose routes have not been received", () => {
    const { index } = buildOtherMemberPlacementIndex({
      selfUid: SELF,
      activeUids: [SELF, BEE, CEE],
      routes: routesOf({ [BEE]: null }),
    });
    expect(index.size).toBe(0);
  });

  it("keeps the arrays of unchanged items and names the changed items", () => {
    const first = buildOtherMemberPlacementIndex({
      selfUid: SELF,
      activeUids: [SELF, BEE, CEE],
      routes: routesOf({
        [BEE]: [route("1日目", ["a", "b"], 10)],
        [CEE]: [route("1日目", ["c"], 10)],
      }),
    });
    expect(first.changedItemIds.sort()).toEqual(["a", "b", "c"]);
    const second = buildOtherMemberPlacementIndex(
      {
        selfUid: SELF,
        activeUids: [SELF, BEE, CEE],
        routes: routesOf({
          // "b" left BEE's list, "d" entered it; CEE also took "a".
          [BEE]: [route("1日目", ["a", "d"], 10)],
          [CEE]: [route("1日目", ["c", "a"], 10)],
        }),
      },
      first.index,
    );
    expect(second.index.get("c")).toBe(first.index.get("c"));
    expect(second.changedItemIds.sort()).toEqual(["a", "b", "d"]);
    // Only the order inside a list changed: nothing is reported.
    const third = buildOtherMemberPlacementIndex(
      {
        selfUid: SELF,
        activeUids: [SELF, BEE, CEE],
        routes: routesOf({
          [BEE]: [route("1日目", ["d", "a"], 10)],
          [CEE]: [route("1日目", ["a", "c"], 10)],
        }),
      },
      second.index,
    );
    expect(third.changedItemIds).toEqual([]);
    expect(third.index.get("a")).toBe(second.index.get("a"));
  });
});

describe("memberConfirmedAt and isMemberUnconfirmed", () => {
  it("takes the later of the last report and the latest route", () => {
    expect(memberConfirmedAt(100, [route("d", [], 50)])).toBe(100);
    expect(
      memberConfirmedAt(100, [route("d", [], 50), route("e", [], 300)]),
    ).toBe(300);
    expect(memberConfirmedAt(undefined, [route("d", [], null)])).toBeNull();
    expect(memberConfirmedAt(undefined, null)).toBeNull();
    expect(memberConfirmedAt(7, undefined)).toBe(7);
  });

  it("turns at 15 minutes, counted from the moment this device was in step", () => {
    const confirmedAt = 1_000_000;
    expect(
      isMemberUnconfirmed(confirmedAt, confirmedAt + MEMBER_UNCONFIRMED_MS),
    ).toBe(false);
    expect(
      isMemberUnconfirmed(confirmedAt, confirmedAt + MEMBER_UNCONFIRMED_MS + 1),
    ).toBe(true);
    // A member confirmed after `asOf` (the clocks differ) is not unconfirmed.
    expect(isMemberUnconfirmed(confirmedAt, confirmedAt - 5_000)).toBe(false);
    // Nothing is known of the member: cannot be confirmed.
    expect(isMemberUnconfirmed(null, confirmedAt)).toBe(true);
    // This device was never in step: the member is not called unconfirmed.
    expect(isMemberUnconfirmed(confirmedAt, null)).toBe(false);
  });
});

describe("describeRoomPlacements", () => {
  const NOW = 10_000_000;
  const index = buildOtherMemberPlacementIndex({
    selfUid: SELF,
    activeUids: [SELF, BEE, CEE],
    routes: routesOf({
      [BEE]: [route("1日目", ["both", "bee-only"], NOW - 60_000)],
      [CEE]: [route("1日目", ["both", "cee-only"], NOW - 3_600_000)],
    }),
  }).index;
  const members = [
    member(BEE, "ビー", NOW - 60_000),
    member(CEE, "シー", NOW - MEMBER_UNCONFIRMED_MS - 1),
  ];

  it("marks a member unconfirmed and hides only what a confirmed member holds", () => {
    const { view } = describeRoomPlacements({
      index,
      members,
      asOf: NOW,
      source: "live",
    });
    expect(view.byItem.get("both")?.map((mark) => mark.unconfirmed)).toEqual([
      false,
      true,
    ]);
    expect(view.byItem.get("cee-only")?.[0]).toMatchObject({
      uid: CEE,
      nickname: "シー",
      unconfirmed: true,
    });
    expect([...view.confirmedAt]).toEqual([
      [BEE, NOW - 60_000],
      [CEE, NOW - MEMBER_UNCONFIRMED_MS - 1],
    ]);
    // Held by an unconfirmed member only: not hidden (proposal 7.2).
    expect([...view.hideable].sort()).toEqual(["bee-only", "both"]);
    expect(view.source).toBe("live");
    expect(view.asOf).toBe(NOW);
  });

  // SHR-TAKE-004, 006 (SHR-DEC-184): a paused member's mark says so, and the filter
  // does not hide what only a paused member holds.
  it("marks a paused member and does not hide what only that member holds", () => {
    const confirmed = [
      member(BEE, "ビー", NOW - 60_000),
      member(CEE, "シー", NOW - 60_000),
    ];
    const usual = describeRoomPlacements({
      index,
      members: confirmed,
      asOf: NOW,
      source: "live",
    });
    expect([...usual.view.hideable].sort()).toEqual([
      "bee-only",
      "both",
      "cee-only",
    ]);
    expect(usual.view.byItem.get("bee-only")?.[0]).not.toHaveProperty("paused");

    const { view, changedItemIds } = describeRoomPlacements(
      {
        index,
        members: confirmed,
        asOf: NOW,
        source: "live",
        paused: (uid, dayKey) => uid === BEE && dayKey === "1日目",
      },
      usual.view,
    );
    expect(view.byItem.get("bee-only")).toMatchObject([
      { uid: BEE, paused: true },
    ]);
    expect(view.byItem.get("both")?.map((mark) => mark.paused)).toEqual([
      true,
      undefined,
    ]);
    // Held by the other member too: still hidden.
    expect([...view.hideable].sort()).toEqual(["both", "cee-only"]);
    expect(changedItemIds.sort()).toEqual(["bee-only", "both"]);
    // The marks of the member who is not paused keep their identity.
    expect(view.byItem.get("cee-only")).toBe(usual.view.byItem.get("cee-only"));

    // Paused for another day only: nothing changes.
    const other = describeRoomPlacements(
      {
        index,
        members: confirmed,
        asOf: NOW,
        source: "live",
        paused: (uid, dayKey) => uid === BEE && dayKey === "2日目",
      },
      usual.view,
    );
    expect(other.changedItemIds).toEqual([]);
    expect(other.view.hideable).toBe(usual.view.hideable);
  });

  it("does not change with time while this device is not in step", () => {
    const first = describeRoomPlacements({
      index,
      members: [member(BEE, "ビー", NOW), member(CEE, "シー", NOW)],
      asOf: NOW,
      source: "live",
    });
    // An hour later, still the same `asOf`: nobody turned unconfirmed.
    const later = describeRoomPlacements(
      {
        index,
        members: [member(BEE, "ビー", NOW), member(CEE, "シー", NOW)],
        asOf: NOW,
        source: "live",
      },
      first.view,
    );
    expect(later.changedItemIds).toEqual([]);
    expect(later.view.hideable).toBe(first.view.hideable);
    expect(later.view.confirmedAt).toBe(first.view.confirmedAt);
    expect(later.view.byItem.get("both")).toBe(first.view.byItem.get("both"));
  });

  it("keeps the marks when only the time a member was confirmed moved", () => {
    const first = describeRoomPlacements({
      index,
      members: [member(BEE, "ビー", NOW), member(CEE, "シー", NOW)],
      asOf: NOW,
      source: "live",
    });
    // Two minutes later both members were seen again.
    const next = describeRoomPlacements(
      {
        index,
        members: [
          member(BEE, "ビー", NOW + 120_000),
          member(CEE, "シー", NOW + 120_000),
        ],
        asOf: NOW + 120_000,
        source: "live",
      },
      first.view,
    );
    expect(next.changedItemIds).toEqual([]);
    expect(next.view.hideable).toBe(first.view.hideable);
    expect(next.view.byItem.get("both")).toBe(first.view.byItem.get("both"));
    expect(next.view.confirmedAt).not.toBe(first.view.confirmedAt);
    expect(next.view.confirmedAt.get(BEE)).toBe(NOW + 120_000);
  });

  it("reports the items of a member who turned unconfirmed, and back", () => {
    const confirmed = describeRoomPlacements({
      index,
      members: [member(BEE, "ビー", NOW), member(CEE, "シー", NOW)],
      asOf: NOW,
      source: "live",
    });
    expect([...confirmed.view.hideable].sort()).toEqual([
      "bee-only",
      "both",
      "cee-only",
    ]);
    const stale = describeRoomPlacements(
      {
        index,
        members: [
          member(BEE, "ビー", NOW + MEMBER_UNCONFIRMED_MS),
          member(CEE, "シー", NOW),
        ],
        asOf: NOW + MEMBER_UNCONFIRMED_MS + 1,
        source: "live",
      },
      confirmed.view,
    );
    // BEE's time moved too, and that alone changes none of BEE's marks.
    expect(stale.changedItemIds.sort()).toEqual(["both", "cee-only"]);
    expect(stale.view.byItem.get("bee-only")).toBe(
      confirmed.view.byItem.get("bee-only"),
    );
    expect([...stale.view.hideable].sort()).toEqual(["bee-only", "both"]);
    const back = describeRoomPlacements(
      {
        index,
        members: [
          member(BEE, "ビー", NOW + MEMBER_UNCONFIRMED_MS),
          member(CEE, "シー", NOW + MEMBER_UNCONFIRMED_MS),
        ],
        asOf: NOW + MEMBER_UNCONFIRMED_MS + 1,
        source: "live",
      },
      stale.view,
    );
    expect(back.changedItemIds.sort()).toEqual(["both", "cee-only"]);
    expect(back.view.byItem.get("bee-only")).toBe(
      stale.view.byItem.get("bee-only"),
    );
    expect(back.view.hideable.has("cee-only")).toBe(true);
  });

  it("gives one mark a member, from the day whose route is the latest", () => {
    const twoDays = buildOtherMemberPlacementIndex({
      selfUid: SELF,
      activeUids: [SELF, BEE],
      routes: routesOf({
        [BEE]: [route("1日目", ["a"], 500), route("2日目", ["a"], 900)],
      }),
    }).index;
    const { view } = describeRoomPlacements({
      index: twoDays,
      members: [member(BEE, "ビー", NOW)],
      asOf: NOW,
      source: "live",
    });
    expect(view.byItem.get("a")).toHaveLength(1);
    expect(view.byItem.get("a")?.[0]).toMatchObject({ dayKey: "2日目" });
    expect(view.routeUpdatedAt.get(placementRouteKey(BEE, "2日目"))).toBe(900);
    expect(view.routeUpdatedAt.get(placementRouteKey(BEE, "1日目"))).toBe(500);
  });

  it("keeps the marks of a member whose route was sent again unchanged", () => {
    const routes = (updatedAt: number) =>
      buildOtherMemberPlacementIndex({
        selfUid: SELF,
        activeUids: [SELF, BEE],
        routes: routesOf({ [BEE]: [route("1日目", ["a", "b"], updatedAt)] }),
      }).index;
    const input = {
      members: [member(BEE, "ビー", NOW)],
      asOf: NOW,
      source: "live" as const,
    };
    const first = describeRoomPlacements({ index: routes(500), ...input });
    // The same items in another order: the server took the route again.
    const next = describeRoomPlacements(
      { index: routes(900), ...input },
      first.view,
    );
    expect(next.changedItemIds).toEqual([]);
    expect(next.view.byItem).toBe(first.view.byItem);
    expect(next.view.routeUpdatedAt).not.toBe(first.view.routeUpdatedAt);
    expect(next.view.routeUpdatedAt.get(placementRouteKey(BEE, "1日目"))).toBe(
      900,
    );
  });

  it("names the marked items this device holds itself", () => {
    const input = {
      index,
      members,
      asOf: NOW,
      source: "live" as const,
    };
    const none = describeRoomPlacements(input);
    expect(none.view.overlap.size).toBe(0);
    const some = describeRoomPlacements(
      { ...input, ownItemIds: new Set(["both", "mine-only"]) },
      none.view,
    );
    // An item nobody else holds is no overlap.
    expect([...some.view.overlap]).toEqual(["both"]);
    expect(some.changedItemIds).toEqual([]);
    expect(some.view.byItem).toBe(none.view.byItem);
    const same = describeRoomPlacements(
      { ...input, ownItemIds: new Set(["both"]) },
      some.view,
    );
    expect(same.view.overlap).toBe(some.view.overlap);
  });

  it("draws nothing for a placement whose member is not known", () => {
    const { view } = describeRoomPlacements({
      index,
      members: [member(BEE, "ビー", NOW)],
      asOf: NOW,
      source: "live",
    });
    expect(view.byItem.has("cee-only")).toBe(false);
    expect(view.byItem.get("both")?.map((mark) => mark.uid)).toEqual([BEE]);
  });
});

describe("the kept copy", () => {
  const NOW = 20_000_000;
  const snapshot: PlacementSnapshot = {
    uid: SELF,
    asOf: NOW,
    members: [
      member(BEE, "ビー", NOW - 1_000),
      member(CEE, "シー", NOW - MEMBER_UNCONFIRMED_MS - 1),
    ],
    routes: [
      { uid: BEE, ...route("1日目", ["a"], NOW - 1_000) },
      { uid: CEE, ...route("1日目", ["b"], NOW - 9_000_000) },
      // Never this device's own, also when a copy should hold one.
      { uid: SELF, ...route("1日目", ["mine"], NOW) },
    ],
  };

  it("gives the marks and the states of the moment it was made", () => {
    const view = restoreRoomPlacements(snapshot);
    expect(view.source).toBe("restored");
    expect(view.asOf).toBe(NOW);
    expect(view.byItem.get("a")?.[0].unconfirmed).toBe(false);
    expect(view.byItem.get("b")?.[0].unconfirmed).toBe(true);
    expect(view.byItem.has("mine")).toBe(false);
    expect([...view.hideable]).toEqual(["a"]);
    expect(view.overlap.size).toBe(0);
  });

  it("leaves out items this device no longer has, and names its own overlaps", () => {
    const view = restoreRoomPlacements(snapshot, {
      itemExists: (itemId) => itemId !== "b",
      ownItemIds: new Set(["a"]),
    });
    expect([...view.byItem.keys()]).toEqual(["a"]);
    expect([...view.overlap]).toEqual(["a"]);
    // The same copy looked at again keeps what did not change.
    const again = restoreRoomPlacements(
      snapshot,
      { itemExists: (itemId) => itemId !== "b", ownItemIds: new Set() },
      view,
    );
    expect(again.byItem).toBe(view.byItem);
    expect(again.overlap.size).toBe(0);
  });

  it("is read back as it was stored", () => {
    const stored: unknown = JSON.parse(JSON.stringify(snapshot));
    expect(parsePlacementSnapshot(stored)).toEqual(snapshot);
  });

  it.each([
    ["not an object", 3],
    ["no account", { ...snapshot, uid: "" }],
    ["a time that is no number", { ...snapshot, asOf: "now" }],
    ["members that are no list", { ...snapshot, members: {} }],
    [
      "an unknown colour",
      { ...snapshot, members: [{ ...snapshot.members[0], color: "c9" }] },
    ],
    [
      "an item ID that is no text",
      { ...snapshot, routes: [{ ...snapshot.routes[0], itemIds: [1] }] },
    ],
    [
      "a route without a day",
      { ...snapshot, routes: [{ uid: BEE, itemIds: [], updatedAt: null }] },
    ],
  ])("is not used when it holds %s", (_name, value) => {
    expect(parsePlacementSnapshot(value)).toBeNull();
  });
});

describe("the texts", () => {
  it("names the member on a mark (proposal 6.4)", () => {
    const mark = { nickname: "ビー", unconfirmed: false };
    expect(placementMarkLabel(mark, false)).toBe(
      "ビーさんの実行リストに入っています",
    );
    expect(placementMarkLabel(mark, true)).toBe(
      "ビーさんの実行リストにも入っています",
    );
    expect(placementMarkLabel({ ...mark, unconfirmed: true }, false)).toBe(
      "ビーさんの実行リストに入っています（15分以上確認できていません）",
    );
    // SHR-TAKE-004: a paused member is named as such.
    expect(placementMarkLabel({ ...mark, paused: true }, false)).toBe(
      "ビーさん（中断中）の実行リストに入っています",
    );
    expect(placementMarkLabel({ ...mark, paused: true }, true)).toBe(
      "ビーさん（中断中）の実行リストにも入っています",
    );
  });

  it("gives one notice for a step, whatever the number of items", () => {
    const bee = { nickname: "ビー" };
    const cee = { nickname: "シー" };
    expect(placementOverlapNotice([])).toBeNull();
    expect(placementOverlapNotice([{ label: "x", marks: [] }])).toBeNull();
    expect(
      placementOverlapNotice([
        { label: "サークルA / 新刊", marks: [bee] },
        { label: "y", marks: [] },
      ]),
    ).toBe("「サークルA / 新刊」は、ビーさんの実行リストにも入っています。");
    expect(placementOverlapNotice([{ label: "x", marks: [bee, cee] }])).toBe(
      "「x」は、ビーさんほか1人の実行リストにも入っています。",
    );
    expect(
      placementOverlapNotice([
        { label: "x", marks: [bee] },
        { label: "y", marks: [cee] },
        { label: "z", marks: [] },
      ]),
    ).toBe("2件が、他の人の実行リストにもあります。");
  });
});

/**
 * The record of a takeover and what a device works out from it (protocol
 * 4.6, 5.12; SHR-TAKE-007 to 027): the shape, the steps, the device's own
 * list, what is left of a paused member's list, and the notices.
 */
import { describe, expect, it } from "vitest";
import {
  decideHandoffOffer,
  decideHandoffStep,
  decideTakeover,
  describeHandoffs,
  dueHandoffMoves,
  handoffIdOf,
  handoffReceiverUid,
  handoffsToFinish,
  holderTakesBack,
  inheritedHandoffsToFinish,
  parseHandoffDeviceRecord,
  parseHandoffDocument,
  purchaseStateSettlesItem,
  takeoversToAnswer,
  type HandoffDecision,
  type HandoffDocument,
} from "./handoffs";
import {
  TAKEOVER_BATCH_LIMIT,
  describeRemaining,
  skippedForOffers,
  takeableItems,
  takeoverBatches,
  takeoversHeldBy,
  takesToConvert,
} from "./takeovers";
import {
  pausedRemainingText,
  takeoverKeptText,
  takeoverNoticesBetween,
} from "./takeoverTexts";

const A = "uid-a";
const B = "uid-b";
const C = "uid-c";
const DAY = "1日目";

/** The record of B having taken `item-1` over from A, as the server holds it. */
const takeover = (patch: Partial<HandoffDocument> = {}): HandoffDocument => {
  const holderUid = patch.holderUid ?? A;
  const itemId = patch.itemId ?? "item-1";
  const takerUid = patch.takerUid ?? B;
  return {
    handoffId: handoffIdOf(holderUid, itemId),
    itemId,
    dayKey: DAY,
    holderUid,
    takerUid,
    kind: "takeover",
    status: "accepted",
    createdByUid: takerUid,
    respondedByUid: takerUid,
    holderKept: false,
    rowVersion: 1,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...patch,
  };
};
/** An offer of A to give `item-1` to B. */
const give = (patch: Partial<HandoffDocument> = {}): HandoffDocument =>
  takeover({
    kind: "give",
    status: "open",
    createdByUid: patch.holderUid ?? A,
    respondedByUid: null,
    ...patch,
  });
/** An offer of B to take `item-1` over from A. */
const take = (patch: Partial<HandoffDocument> = {}): HandoffDocument =>
  takeover({ kind: "take", status: "open", respondedByUid: null, ...patch });

const written = (decision: HandoffDecision): HandoffDocument => {
  if (decision.outcome !== "write") throw new Error(decision.outcome);
  return decision.handoff;
};
const fields = ({ handoffId: _id, ...rest }: HandoffDocument) => rest;
const TARGET = { itemId: "item-1", dayKey: DAY, holderUid: A };

describe("the record of a takeover", () => {
  it("is read as the server holds it, also when the holder keeps the item", () => {
    for (const record of [
      takeover(),
      takeover({ holderKept: true, rowVersion: 2 }),
      takeover({ status: "done", rowVersion: 2 }),
      takeover({ status: "cancelled", respondedByUid: null, rowVersion: 2 }),
    ])
      expect(parseHandoffDocument(record.handoffId, fields(record))).toEqual(
        record,
      );
  });

  it("is not read when it is open, declined, answered by someone else, or to nobody", () => {
    for (const record of [
      takeover({ status: "open", respondedByUid: null }),
      takeover({ status: "declined" }),
      takeover({ respondedByUid: A }),
      takeover({ createdByUid: A }),
      { ...takeover(), takerUid: null },
    ])
      expect(parseHandoffDocument(record.handoffId, fields(record))).toBeNull();
  });

  it("keeps `holderKept` to takeovers", () => {
    const offer = give({ holderKept: true });
    expect(parseHandoffDocument(offer.handoffId, fields(offer))).toBeNull();
  });

  it("names whoever took the item over as its receiver", () => {
    expect(handoffReceiverUid(takeover())).toBe(B);
    expect(
      handoffReceiverUid(
        takeover({ status: "cancelled", respondedByUid: null }),
      ),
    ).toBeNull();
  });
});

describe("decideTakeover", () => {
  it("creates the record, accepted at once", () => {
    const decision = decideTakeover(null, B, TARGET);
    expect(decision).toMatchObject({ outcome: "write", create: true });
    expect(written(decision)).toEqual(
      takeover({ createdAt: null, updatedAt: null }),
    );
  });

  it("makes the record in the document of an offer that has ended", () => {
    for (const ended of [
      give({ status: "declined", respondedByUid: B, rowVersion: 2 }),
      take({ status: "cancelled", rowVersion: 2 }),
      give({ status: "done", respondedByUid: B, rowVersion: 3 }),
      takeover({
        takerUid: C,
        status: "cancelled",
        respondedByUid: null,
        holderKept: true,
        rowVersion: 3,
      }),
    ]) {
      const decision = decideTakeover(ended, B, TARGET);
      expect(decision).toMatchObject({ outcome: "write", create: false });
      expect(written(decision)).toEqual(
        takeover({
          rowVersion: ended.rowVersion + 1,
          createdAt: null,
          updatedAt: null,
        }),
      );
    }
  });

  it("turns this account's own open offer to take into the record (SHR-DEC-198)", () => {
    const offer = take();
    const decision = decideTakeover(offer, B, TARGET);
    expect(decision).toMatchObject({ outcome: "write", create: false });
    expect(written(decision)).toEqual({
      ...offer,
      kind: "takeover",
      status: "accepted",
      respondedByUid: B,
      rowVersion: 2,
      updatedAt: null,
    });
  });

  it("accepts an open offer to give that this account can answer, as it is", () => {
    for (const offer of [give(), give({ takerUid: null })]) {
      const decision = decideTakeover(offer, B, TARGET);
      expect(written(decision)).toMatchObject({
        kind: "give",
        status: "accepted",
        respondedByUid: B,
        rowVersion: 2,
      });
    }
  });

  it("leaves every other open offer to its parties (SHR-DEC-188)", () => {
    for (const offer of [
      give({ takerUid: C }),
      take({ takerUid: C, createdByUid: C }),
      // Of another day.
      { ...take(), dayKey: "2日目" },
    ])
      expect(decideTakeover(offer, B, TARGET)).toEqual({
        outcome: "settled",
        handoff: offer,
      });
  });

  it("finds an item somebody received settled, and its own record the same", () => {
    const first = takeover({ takerUid: C });
    expect(decideTakeover(first, B, TARGET)).toEqual({
      outcome: "settled",
      handoff: first,
    });
    const given = give({ status: "accepted", respondedByUid: C, takerUid: C });
    expect(decideTakeover(given, B, TARGET).outcome).toBe("settled");
    const own = takeover();
    expect(decideTakeover(own, B, TARGET)).toEqual({
      outcome: "same-state",
      handoff: own,
    });
  });

  it("is no takeover of one's own list", () => {
    expect(decideTakeover(null, A, TARGET)).toEqual({ outcome: "invalid" });
    expect(decideTakeover(null, "", TARGET)).toEqual({ outcome: "invalid" });
  });
});

describe("the steps of a takeover", () => {
  it("is given back by whoever took the item over, and by nobody else", () => {
    const record = takeover({ holderKept: true, rowVersion: 2 });
    expect(written(decideHandoffStep(record, B, "return"))).toEqual({
      ...record,
      status: "cancelled",
      respondedByUid: null,
      rowVersion: 3,
      updatedAt: null,
    });
    expect(decideHandoffStep(record, A, "return").outcome).toBe("forbidden");
    expect(decideHandoffStep(record, C, "return").outcome).toBe("forbidden");
    const returned = written(decideHandoffStep(record, B, "return"));
    expect(decideHandoffStep(returned, B, "return").outcome).toBe("same-state");
    expect(decideHandoffStep(returned, C, "return").outcome).toBe("settled");
    expect(
      decideHandoffStep(takeover({ status: "done" }), B, "return").outcome,
    ).toBe("settled");
  });

  it("gives nothing but a takeover back", () => {
    const received = give({ status: "accepted", respondedByUid: B });
    expect(decideHandoffStep(received, B, "return").outcome).toBe("settled");
  });

  it("is marked as kept by the holder, once", () => {
    const record = takeover();
    const kept = written(decideHandoffStep(record, A, "keep"));
    expect(kept).toEqual({
      ...record,
      holderKept: true,
      rowVersion: 2,
      updatedAt: null,
    });
    expect(decideHandoffStep(kept, A, "keep").outcome).toBe("same-state");
    expect(decideHandoffStep(record, B, "keep").outcome).toBe("forbidden");
    expect(
      decideHandoffStep(takeover({ status: "done" }), A, "keep").outcome,
    ).toBe("settled");
    expect(
      decideHandoffStep(
        give({ status: "accepted", respondedByUid: B }),
        A,
        "keep",
      ).outcome,
    ).toBe("settled");
  });

  it("is done by whoever took the item over", () => {
    const record = takeover();
    expect(written(decideHandoffStep(record, B, "done"))).toMatchObject({
      status: "done",
      respondedByUid: B,
      rowVersion: 2,
    });
    expect(decideHandoffStep(record, A, "done").outcome).toBe("forbidden");
  });

  it("lets `finish` mark an accepted handoff as done for anyone: the rules judge who", () => {
    const received = give({ status: "accepted", respondedByUid: B });
    expect(written(decideHandoffStep(received, C, "finish"))).toMatchObject({
      status: "done",
      respondedByUid: B,
      rowVersion: 2,
    });
    expect(
      decideHandoffStep({ ...received, status: "done" }, C, "finish").outcome,
    ).toBe("same-state");
    expect(decideHandoffStep(give(), C, "finish").outcome).toBe("settled");
  });

  it("stands in the way of a new offer while it is accepted, and not once it is over", () => {
    const offer = {
      kind: "give" as const,
      itemId: "item-1",
      dayKey: DAY,
      takerUid: C,
    };
    expect(decideHandoffOffer(takeover(), A, offer).outcome).toBe("settled");
    const reopened = written(
      decideHandoffOffer(
        takeover({
          status: "cancelled",
          respondedByUid: null,
          holderKept: true,
          rowVersion: 3,
        }),
        A,
        offer,
      ),
    );
    expect(reopened).toMatchObject({
      kind: "give",
      status: "open",
      holderKept: false,
      rowVersion: 4,
    });
  });
});

describe("the device's own list", () => {
  it("takes the item in for whoever took it over, and leaves the holder's list alone", () => {
    const record = takeover();
    expect(dueHandoffMoves([record], B, {})).toEqual([
      {
        handoffId: record.handoffId,
        rowVersion: 1,
        itemId: "item-1",
        dayKey: DAY,
        move: "add",
      },
    ]);
    expect(dueHandoffMoves([record], A, {})).toEqual([]);
    expect(dueHandoffMoves([record], C, {})).toEqual([]);
  });

  it("does not take the item in again when the holder keeps it", () => {
    const kept = takeover({ holderKept: true, rowVersion: 2 });
    expect(dueHandoffMoves([kept], B, { [kept.handoffId]: 1 })).toEqual([]);
    expect(dueHandoffMoves([kept], B, {})).toHaveLength(1);
  });

  it("asks nothing once the takeover is done", () => {
    const record = takeover({ status: "done", rowVersion: 2 });
    expect(dueHandoffMoves([record], A, {})).toEqual([]);
    expect(dueHandoffMoves([record], B, {})).toEqual([]);
  });

  // SHR-TAKE-021: what is given back comes into the holder's list again.
  it("takes an item that is given back into the holder's list again, once", () => {
    const back = takeover({
      status: "cancelled",
      respondedByUid: null,
      rowVersion: 2,
    });
    expect(dueHandoffMoves([back], A, {})).toEqual([
      {
        handoffId: back.handoffId,
        rowVersion: 2,
        itemId: "item-1",
        dayKey: DAY,
        move: "add",
      },
    ]);
    expect(dueHandoffMoves([back], A, { [back.handoffId]: 2 })).toEqual([]);
    // Whoever gave it back takes it out with the step itself.
    expect(dueHandoffMoves([back], B, {})).toEqual([]);
    expect(dueHandoffMoves([back], C, {})).toEqual([]);
    expect(holderTakesBack(back, A)).toBe(true);
    expect(holderTakesBack(back, B)).toBe(false);
    expect(holderTakesBack(takeover(), A)).toBe(false);
    // An offer that was cancelled is no takeover that was given back.
    expect(holderTakesBack(give({ status: "cancelled" }), A)).toBe(false);
    expect(dueHandoffMoves([give({ status: "cancelled" })], A, {})).toEqual([]);
  });

  // SHR-TAKE-020: what the holder's device asks its user about.
  it("names the takeovers of the holder's own items that are not asked about yet", () => {
    const first = takeover({ itemId: "item-1" });
    const second = takeover({ itemId: "item-2", takerUid: C });
    const kept = takeover({
      itemId: "item-3",
      holderKept: true,
      rowVersion: 2,
    });
    const back = takeover({
      itemId: "item-4",
      status: "cancelled",
      respondedByUid: null,
      rowVersion: 2,
    });
    const others = takeover({ itemId: "item-5", holderUid: C });
    const all = [first, second, kept, back, others, give({ itemId: "item-6" })];
    // The device that answered "I keep it" asked at the version before.
    const answered = { [kept.handoffId]: 1 };
    expect(takeoversToAnswer(all, A, answered)).toEqual([first, second]);
    expect(takeoversToAnswer(all, B, {})).toEqual([]);
    expect(
      takeoversToAnswer(all, A, { ...answered, [first.handoffId]: 1 }),
    ).toEqual([second]);
    // Given back and taken over again: a later version, asked about again.
    const again = takeover({ itemId: "item-1", rowVersion: 3 });
    expect(takeoversToAnswer([again], A, { [first.handoffId]: 1 })).toEqual([
      again,
    ]);
  });

  // SHR-DEC-202: "the holder keeps it" is the answer of one device.
  it("asks on another device of the account although one device kept the items", () => {
    const kept = takeover({ holderKept: true, rowVersion: 2 });
    // The device that answered: asked at the version before its own write.
    expect(takeoversToAnswer([kept], A, { [kept.handoffId]: 1 })).toEqual([]);
    // Another device of the account: not asked yet.
    expect(takeoversToAnswer([kept], A, {})).toEqual([kept]);
    // And once it has answered as well.
    expect(takeoversToAnswer([kept], A, { [kept.handoffId]: 2 })).toEqual([]);
    // Taken over again after that: a new question for both.
    const again = takeover({ rowVersion: 4 });
    expect(takeoversToAnswer([again], A, { [kept.handoffId]: 2 })).toEqual([
      again,
    ]);
  });

  it("keeps what was asked about in the device's record", () => {
    const stored = {
      uid: A,
      applied: {},
      copy: null,
      asked: { [handoffIdOf(A, "item-1")]: 2 },
    };
    expect(parseHandoffDeviceRecord(stored)).toEqual(stored);
    expect(parseHandoffDeviceRecord({ ...stored, asked: {} })).toEqual({
      uid: A,
      applied: {},
      copy: null,
    });
    expect(parseHandoffDeviceRecord({ ...stored, asked: { x: 0 } })).toBeNull();
    expect(parseHandoffDeviceRecord({ ...stored, asked: "no" })).toBeNull();
  });

  it("lists what was taken over among the items held in trust", () => {
    const record = takeover();
    expect(describeHandoffs([record], B).entrusted).toEqual([record]);
    expect(describeHandoffs([record], A).entrusted).toEqual([]);
    expect(describeHandoffs([record], A).incoming).toEqual([]);
    expect(takeoversHeldBy([record, give()], B)).toEqual([record]);
    expect(takeoversHeldBy([record], A)).toEqual([]);
  });

  // SHR-TAKE-019: for the holder's line on the map.
  it("names what is taken over by holder, until it is dealt with, given back or kept", () => {
    const view = describeHandoffs(
      [
        takeover({ itemId: "item-1" }),
        takeover({ itemId: "item-2", takerUid: C }),
        takeover({ itemId: "item-3", holderUid: C }),
        takeover({ itemId: "item-4", holderKept: true, rowVersion: 2 }),
        takeover({ itemId: "item-5", status: "done", rowVersion: 2 }),
        takeover({
          itemId: "item-6",
          status: "cancelled",
          respondedByUid: null,
          rowVersion: 2,
        }),
        // An ordinary handoff takes the item out of the holder's own list.
        give({ itemId: "item-7", status: "accepted", respondedByUid: B }),
      ],
      B,
    );
    expect(
      [...view.takenOver].map(([holder, items]) => [holder, [...items]]),
    ).toEqual([
      [A, ["item-1", "item-2"]],
      [C, ["item-3"]],
    ]);
    expect(describeHandoffs([give()], B).takenOver.size).toBe(0);
  });

  // SHR-DEC-243: the device of a member who is away has not taken the item
  // out of its list yet.
  it("names what a paused member handed over as well, while the handoff stands", () => {
    const handoffs = [
      give({ itemId: "item-7", status: "accepted", respondedByUid: B }),
      give({ itemId: "item-8" }),
      give({
        itemId: "item-9",
        status: "done",
        respondedByUid: B,
        rowVersion: 3,
      }),
      give({
        itemId: "item-10",
        holderUid: C,
        createdByUid: C,
        status: "accepted",
        respondedByUid: B,
      }),
    ];
    const named = (paused: (uid: string, day: string) => boolean) =>
      [...describeHandoffs(handoffs, B, {}, paused).takenOver].map(
        ([holder, items]) => [holder, [...items]],
      );
    expect(named((uid, day) => uid === A && day === DAY)).toEqual([
      [A, ["item-7"]],
    ]);
    expect(named((uid) => uid === A || uid === C)).toEqual([
      [A, ["item-7"]],
      [C, ["item-10"]],
    ]);
    expect(named((_uid, day) => day === "2日目")).toEqual([]);
    expect(named(() => false)).toEqual([]);
  });

  it("keeps what the list held before a takeover across a reload", () => {
    const record = {
      uid: B,
      applied: { [handoffIdOf(A, "item-1")]: 1 },
      copy: null,
      heldBefore: { [handoffIdOf(A, "item-1")]: 1 },
    };
    expect(parseHandoffDeviceRecord(record)).toEqual(record);
    expect(
      parseHandoffDeviceRecord({ ...record, heldBefore: { x: 0 } }),
    ).toBeNull();
    expect(
      parseHandoffDeviceRecord({ uid: B, applied: {}, copy: null }),
    ).toEqual({ uid: B, applied: {}, copy: null });
  });
});

describe("the handoff the paused member held the item by (SHR-DEC-189)", () => {
  // C gave `item-1` to A; A is paused; B took it over from A.
  const received = give({
    holderUid: C,
    takerUid: A,
    status: "accepted",
    respondedByUid: A,
    rowVersion: 2,
    updatedAt: 2_000,
  });
  const record = takeover({ createdAt: 3_000, updatedAt: 3_000 });

  it("is finished by the device of whoever took the item over", () => {
    expect(inheritedHandoffsToFinish([received, record], B)).toEqual([
      received,
    ]);
    expect(inheritedHandoffsToFinish([received, record], C)).toEqual([]);
    expect(inheritedHandoffsToFinish([received], B)).toEqual([]);
  });

  it("is not once the takeover is given back, or the handoff is over", () => {
    expect(
      inheritedHandoffsToFinish(
        [received, { ...record, status: "cancelled", respondedByUid: null }],
        B,
      ),
    ).toEqual([]);
    expect(
      inheritedHandoffsToFinish([{ ...received, status: "done" }, record], B),
    ).toEqual([]);
  });

  it("is also finished by the paused member's own device, as an item handed on", () => {
    expect(handoffsToFinish([received, record], A)).toEqual([received]);
  });
});

describe("describeRemaining (SHR-DEC-179)", () => {
  const states: Record<string, string> = {
    "item-1": "None",
    "item-2": "Purchased",
    "item-3": "LimitedPurchase",
    "item-4": "SoldOut",
    "item-5": "Postpone",
    "item-6": "Absent",
    "item-7": "Late",
  };
  const input = (handoffs: HandoffDocument[] = []) => ({
    memberUid: A,
    dayKey: DAY,
    routeItemIds: Object.keys(states),
    handoffs,
    purchaseStatus: (itemId: string) => states[itemId] ?? null,
  });

  it("leaves out what is bought, sold out or absent, and keeps the order", () => {
    expect(purchaseStateSettlesItem("Purchased")).toBe(true);
    expect(purchaseStateSettlesItem("LimitedPurchase")).toBe(false);
    const remaining = describeRemaining(input());
    expect(remaining.left).toEqual(["item-1", "item-3", "item-5", "item-7"]);
    expect(remaining.untaken).toEqual(remaining.left);
    expect(remaining.takenBy.size).toBe(0);
  });

  it("leaves out an item this device has not got", () => {
    const remaining = describeRemaining({
      ...input(),
      routeItemIds: ["item-1", "item-unknown"],
    });
    expect(remaining.left).toEqual(["item-1"]);
  });

  it("counts as taken what somebody else received, by any kind of handoff", () => {
    const remaining = describeRemaining(
      input([
        takeover({ itemId: "item-1" }),
        give({
          itemId: "item-3",
          status: "accepted",
          takerUid: C,
          respondedByUid: C,
        }),
        // C's own item of the same ID in C's list, taken by B.
        takeover({ itemId: "item-5", holderUid: C }),
        // Dealt with, given back, or received by the member: not taken.
        takeover({ itemId: "item-7", status: "done" }),
      ]),
    );
    expect([...remaining.takenBy]).toEqual([
      ["item-1", B],
      ["item-3", C],
      ["item-5", B],
    ]);
    expect(remaining.untaken).toEqual(["item-7"]);
  });

  it("does not count what the member received as taken", () => {
    const remaining = describeRemaining(
      input([
        give({
          itemId: "item-1",
          holderUid: C,
          takerUid: A,
          status: "accepted",
          respondedByUid: A,
        }),
      ]),
    );
    expect(remaining.untaken).toContain("item-1");
  });

  it("adds what was given back after the holder took it out of the list", () => {
    const returned = (itemId: string, patch: Partial<HandoffDocument> = {}) =>
      takeover({
        itemId,
        status: "cancelled",
        respondedByUid: null,
        rowVersion: 2,
        ...patch,
      });
    const remaining = describeRemaining({
      ...input([
        returned("item-8"),
        // In the list still: counted once.
        returned("item-1"),
        // Of another day, of another holder, bought meanwhile.
        returned("item-9", { dayKey: "2日目" }),
        returned("item-10", { holderUid: C }),
        returned("item-2x"),
      ]),
      purchaseStatus: (itemId: string) =>
        itemId === "item-2x" ? "Purchased" : (states[itemId] ?? "None"),
    });
    expect(remaining.left).toEqual([
      "item-1",
      "item-3",
      "item-5",
      "item-7",
      "item-8",
    ]);
  });

  it("names the open offers of the member, and who may take those items over", () => {
    const toC = give({ itemId: "item-1", takerUid: C });
    const toAnyone = give({ itemId: "item-3", takerUid: null });
    const byB = take({ itemId: "item-5" });
    const byC = take({ itemId: "item-7", takerUid: C, createdByUid: C });
    const remaining = describeRemaining(input([toC, toAnyone, byB, byC]));
    expect([...remaining.offered.keys()]).toEqual([
      "item-1",
      "item-3",
      "item-5",
      "item-7",
    ]);
    expect(takeableItems(remaining, B)).toEqual(["item-3", "item-5"]);
    expect(skippedForOffers(remaining, B)).toEqual(["item-1", "item-7"]);
    expect(takeableItems(remaining, C)).toEqual(["item-1", "item-3", "item-7"]);
    // Nobody takes their own list over.
    expect(takeableItems(remaining, A)).toEqual([]);
  });
});

describe("the parts of a takeover", () => {
  it("holds at most 100 items each, in order", () => {
    const items = Array.from({ length: 205 }, (_, at) => `item-${at}`);
    const parts = takeoverBatches(items);
    expect(parts.map((part) => part.length)).toEqual([
      TAKEOVER_BATCH_LIMIT,
      TAKEOVER_BATCH_LIMIT,
      5,
    ]);
    expect(parts.flat()).toEqual(items);
    expect(takeoverBatches([])).toEqual([]);
  });
});

describe("takesToConvert (SHR-DEC-198)", () => {
  it("names this account's open offers to take whose holder is paused for that day", () => {
    const own = take();
    const paused = (memberUid: string, dayKey: string) =>
      memberUid === A && dayKey === DAY;
    expect(
      takesToConvert(
        [
          own,
          take({ itemId: "item-2", takerUid: C, createdByUid: C }),
          take({ itemId: "item-3", holderUid: C }),
          { ...take({ itemId: "item-4" }), dayKey: "2日目" },
          give({ itemId: "item-5" }),
          take({ itemId: "item-6", status: "cancelled", rowVersion: 2 }),
        ],
        B,
        paused,
      ),
    ).toEqual([own]);
  });
});

describe("the notices of a takeover (SHR-TAKE-022)", () => {
  const names = new Map([
    [A, { nickname: "あおい" }],
    [B, { nickname: "ぶん" }],
    [C, { nickname: "ちか" }],
  ]);
  const label = (itemId: string) => `[${itemId}]`;
  const texts = (
    previous: HandoffDocument[] | null,
    next: HandoffDocument[],
    uid: string,
    untaken: number | null = 5,
  ) => takeoverNoticesBetween(previous, next, uid, names, label, () => untaken);
  const nine = Array.from({ length: 9 }, (_, at) =>
    takeover({ itemId: `item-${at}` }),
  );

  it("tells nothing from the first list", () => {
    expect(texts(null, nine, C)).toEqual([]);
  });

  it("tells the others once who took how many of whom, and what is left", () => {
    expect(texts([], nine, C)).toEqual([
      {
        announce: true,
        text: "ぶんさんが、あおいさんの1日目の残り9件を引き継ぎました。引き継がれていない残りは、あと5件です。",
      },
    ]);
    expect(texts([], nine, A)[0].text).toBe(
      "ぶんさんが、あなたの1日目の残り9件を引き継ぎました。引き継がれていない残りは、あと5件です。",
    );
    expect(texts([], nine, C, 0)[0].text).toMatch(
      /引き継ぎました。これで、全部引き継がれました。$/,
    );
    expect(texts([], nine, C, null)[0].text).toMatch(/引き継ぎました。$/);
    // Whoever took them over: kept in the panel only (SHR-DEC-241).
    expect(texts([], nine, B)).toEqual([
      {
        announce: false,
        own: true,
        text: "あなたが、あおいさんの1日目の残り9件を引き継ぎました。引き継がれていない残りは、あと5件です。",
      },
    ]);
    // The same list again: nothing.
    expect(texts(nine, nine, C)).toEqual([]);
    expect(texts(nine, nine, B)).toEqual([]);
  });

  it("tells a takeover made in the document of an offer that has ended", () => {
    const ended = give({ status: "done", respondedByUid: B, rowVersion: 3 });
    expect(texts([ended], [takeover({ rowVersion: 4 })], C)).toHaveLength(1);
  });

  it("tells one notice for each of whoever took, whoever held and day", () => {
    const next = [
      takeover({ itemId: "item-1" }),
      takeover({ itemId: "item-2", takerUid: C }),
      { ...takeover({ itemId: "item-3" }), dayKey: "2日目" },
    ];
    expect(texts([], next, A)).toHaveLength(3);
  });

  it("tells who gave how many back", () => {
    const back = nine.slice(0, 3).map((record) => ({
      ...record,
      status: "cancelled" as const,
      respondedByUid: null,
      rowVersion: 2,
    }));
    expect(texts(nine, [...back, ...nine.slice(3)], C, 3)).toEqual([
      {
        announce: true,
        text: "ぶんさんが、あおいさんの1日目の分を3件返しました。あおいさんの、引き継がれていない残りは、3件です。",
      },
    ]);
    expect(texts(nine, [...back, ...nine.slice(3)], A, 3)[0].text).toMatch(
      /^ぶんさんが、あなたの1日目の分を3件返しました。あなたの、/,
    );
    expect(texts(nine, [...back, ...nine.slice(3)], B, 3)).toEqual([
      {
        announce: false,
        own: true,
        text: "あなたが、あおいさんの1日目の分を3件返しました。あおいさんの、引き継がれていない残りは、3件です。",
      },
    ]);
  });

  // The differences of a moment are told together: the holder's answer can
  // be in the list this device first sees the takeover in.
  it("tells the taker that the holder keeps what it first sees taken and kept", () => {
    const kept = nine
      .slice(0, 2)
      .map((record) => ({ ...record, holderKept: true, rowVersion: 2 }));
    expect(texts([], kept, B).map((notice) => notice.text)).toEqual([
      "あなたが、あおいさんの1日目の残り2件を引き継ぎました。引き継がれていない残りは、あと5件です。",
      takeoverKeptText("あおいさん", 2),
    ]);
    // Nobody else is told that the holder keeps them.
    expect(texts([], kept, C)).toHaveLength(1);
  });

  it("tells nothing when a takeover is dealt with", () => {
    const done = nine.map((record) => ({
      ...record,
      status: "done" as const,
      rowVersion: 2,
    }));
    expect(texts(nine, done, C)).toEqual([]);
    expect(texts(nine, done, A)).toEqual([]);
  });

  it("tells whoever took them over that the holder keeps them", () => {
    const kept = nine.slice(0, 2).map((record) => ({
      ...record,
      holderKept: true,
      rowVersion: 2,
    }));
    const next = [...kept, ...nine.slice(2)];
    expect(texts(nine, next, B)).toEqual([
      {
        announce: true,
        text: "あおいさんが戻り、あなたが引き継いだ2件を、自分の実行リストにも残しました。二重に買わないよう、あおいさんと連絡を取ってください。",
      },
    ]);
    expect(texts(nine, next, C)).toEqual([]);
    expect(texts(nine, next, A)).toEqual([]);
  });

  it("tells this account in the panel that its offer to take became a takeover", () => {
    const offer = take();
    const record = takeover({ rowVersion: 2 });
    expect(texts([offer], [record], B)).toEqual([
      {
        announce: false,
        text: "あおいさんが中断中のため、「[item-1]」は、返事を待たずに引き継ぎました。",
      },
    ]);
    // The others are told like any takeover.
    expect(texts([offer], [record], C)).toHaveLength(1);
  });
});

describe("pausedRemainingText", () => {
  it("says how much is left and how much nobody has taken", () => {
    expect(pausedRemainingText(0, 0)).toBe("残りは、ありません");
    expect(pausedRemainingText(14, 14)).toBe(
      "残り14件（まだ、誰も引き継いでいません）",
    );
    expect(pausedRemainingText(14, 5)).toBe(
      "残り14件（うち5件は、まだ引き継がれていません）",
    );
    expect(pausedRemainingText(14, 0)).toBe(
      "残り14件（全部、引き継がれています）",
    );
  });
});

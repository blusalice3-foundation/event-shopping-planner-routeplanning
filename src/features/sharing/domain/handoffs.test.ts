import { describe, expect, it } from "vitest";
import {
  abandonedHandoffIds,
  acceptedHolderUid,
  buildHandoffCopy,
  decideHandoffOffer,
  decideHandoffStep,
  departedHandoffIds,
  describeHandoffs,
  dueHandoffFinishes,
  dueHandoffMoves,
  entrustedHolderUid,
  handoffIdOf,
  handoffProposalBlock,
  handoffReceiverUid,
  handoffsToFinish,
  HANDOFF_RECORD_LIMITS,
  noteHandoffsFinished,
  purchaseDealsWithItem,
  orphanedHandoffIds,
  parseHandoffDeviceRecord,
  parseHandoffDocument,
  pruneHandoffApplied,
  pruneHandoffFinishing,
  usableHandoffs,
  type HandoffDecision,
  type HandoffDocument,
  type HandoffStatus,
  type HandoffStep,
} from "./handoffs";

const A = "uid-a";
const B = "uid-b";
const C = "uid-c";
const DAY = "1日目";

/** An offer of A to give `item-1` to B, as the server holds it. */
const give = (patch: Partial<HandoffDocument> = {}): HandoffDocument => {
  const holderUid = patch.holderUid ?? A;
  const itemId = patch.itemId ?? "item-1";
  return {
    handoffId: handoffIdOf(holderUid, itemId),
    itemId,
    dayKey: DAY,
    holderUid,
    takerUid: B,
    kind: "give",
    status: "open",
    createdByUid: holderUid,
    respondedByUid: null,
    holderKept: false,
    rowVersion: 1,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...patch,
  };
};
/** An offer of B to take `item-1` over from A. */
const take = (patch: Partial<HandoffDocument> = {}): HandoffDocument =>
  give({ kind: "take", createdByUid: B, ...patch });

const written = (decision: HandoffDecision): HandoffDocument => {
  if (decision.outcome !== "write") throw new Error(decision.outcome);
  return decision.handoff;
};
/** The document after the step, with the server's times. */
const after = (
  handoff: HandoffDocument,
  uid: string,
  step: HandoffStep,
  at: number,
): HandoffDocument => ({
  ...written(decideHandoffStep(handoff, uid, step)),
  updatedAt: at,
});
const fields = ({ handoffId: _id, ...rest }: HandoffDocument) => rest;

describe("parseHandoffDocument", () => {
  it("reads the documents the rules let through", () => {
    for (const handoff of [
      give(),
      give({ takerUid: null }),
      take(),
      give({ status: "accepted", respondedByUid: B, rowVersion: 2 }),
      give({
        takerUid: null,
        status: "done",
        respondedByUid: C,
        rowVersion: 3,
      }),
      give({ status: "cancelled", rowVersion: 2 }),
      give({ createdAt: null, updatedAt: null }),
    ])
      expect(parseHandoffDocument(handoff.handoffId, fields(handoff))).toEqual(
        handoff,
      );
  });

  it("refuses what the rules refuse", () => {
    const bad: Array<[string, Record<string, unknown>, string?]> = [
      ["an unknown field", { ...fields(give()), note: "x" }],
      ["a missing field", (({ dayKey: _d, ...rest }) => rest)(fields(give()))],
      ["an unknown status", { ...fields(give()), status: "expired" }],
      ["an unknown kind", { ...fields(give()), kind: "swap" }],
      ["a take for anyone", { ...fields(take()), takerUid: null }],
      ["a handoff to oneself", { ...fields(give()), takerUid: A }],
      ["another creator", { ...fields(give()), createdByUid: B }],
      ["an answer while open", { ...fields(give()), respondedByUid: B }],
      ["no answer when accepted", { ...fields(give()), status: "accepted" }],
      ["an empty day", { ...fields(give()), dayKey: "" }],
      [
        "a day that is too long",
        { ...fields(give()), dayKey: "あ".repeat(41) },
      ],
      ["version 0", { ...fields(give()), rowVersion: 0 }],
      ["a version that is no integer", { ...fields(give()), rowVersion: 1.5 }],
      ["an ID of another holder", fields(give()), handoffIdOf(B, "item-1")],
    ];
    for (const [name, value, id] of bad)
      expect(
        parseHandoffDocument(id ?? give().handoffId, value),
        name,
      ).toBeNull();
    expect(parseHandoffDocument(give().handoffId, null)).toBeNull();
    expect(parseHandoffDocument(give().handoffId, [])).toBeNull();
  });

  it("takes item IDs with marks, spaces and Japanese text", () => {
    for (const itemId of ["a-b_c", "品目 1", "x_y_z"]) {
      const handoff = give({ itemId });
      expect(parseHandoffDocument(handoff.handoffId, fields(handoff))).toEqual(
        handoff,
      );
    }
  });
});

describe("decideHandoffOffer", () => {
  it("creates the document of the holder and the item at version 1", () => {
    const decision = decideHandoffOffer(null, A, {
      kind: "give",
      itemId: "item-1",
      dayKey: DAY,
      takerUid: B,
    });
    expect(decision).toMatchObject({ outcome: "write", create: true });
    expect(written(decision)).toEqual(
      give({ createdAt: null, updatedAt: null }),
    );
  });

  it("names the holder in the ID of an offer to take", () => {
    const handoff = written(
      decideHandoffOffer(null, B, {
        kind: "take",
        itemId: "item-1",
        dayKey: DAY,
        holderUid: A,
      }),
    );
    expect(handoff).toMatchObject({
      handoffId: handoffIdOf(A, "item-1"),
      holderUid: A,
      takerUid: B,
      createdByUid: B,
      kind: "take",
    });
  });

  it("opens an ended offer again as a new one, also of the other kind", () => {
    for (const status of ["declined", "cancelled", "done"] as const) {
      const ended = give({
        status,
        respondedByUid: status === "cancelled" ? null : B,
        rowVersion: 4,
      });
      const decision = decideHandoffOffer(ended, C, {
        kind: "take",
        itemId: "item-1",
        dayKey: "2日目",
        holderUid: A,
      });
      expect(decision).toMatchObject({ outcome: "write", create: false });
      expect(written(decision)).toMatchObject({
        status: "open",
        kind: "take",
        takerUid: C,
        createdByUid: C,
        respondedByUid: null,
        dayKey: "2日目",
        rowVersion: 5,
        createdAt: null,
      });
    }
  });

  it("writes nothing while an offer is open or not dealt with (SHR-DEC-060)", () => {
    const offer = {
      kind: "give",
      itemId: "item-1",
      dayKey: DAY,
      takerUid: C,
    } as const;
    const open = give();
    const accepted = give({
      status: "accepted",
      respondedByUid: B,
      rowVersion: 2,
    });
    expect(decideHandoffOffer(open, A, offer)).toEqual({
      outcome: "settled",
      handoff: open,
    });
    expect(decideHandoffOffer(accepted, A, offer)).toEqual({
      outcome: "settled",
      handoff: accepted,
    });
    expect(handoffProposalBlock(open)).toBe("open");
    expect(handoffProposalBlock(accepted)).toBe("accepted");
    expect(
      handoffProposalBlock(give({ status: "done", respondedByUid: B })),
    ).toBeNull();
    expect(handoffProposalBlock(null)).toBeNull();
  });

  it("takes the same offer made twice as made", () => {
    expect(
      decideHandoffOffer(give(), A, {
        kind: "give",
        itemId: "item-1",
        dayKey: DAY,
        takerUid: B,
      }),
    ).toEqual({ outcome: "same-state", handoff: give() });
  });

  it("refuses an offer nobody can make", () => {
    const invalid = { outcome: "invalid" };
    expect(
      decideHandoffOffer(null, A, {
        kind: "give",
        itemId: "item-1",
        dayKey: DAY,
        takerUid: A,
      }),
    ).toEqual(invalid);
    expect(
      decideHandoffOffer(null, A, {
        kind: "take",
        itemId: "item-1",
        dayKey: DAY,
        holderUid: A,
      }),
    ).toEqual(invalid);
    expect(
      decideHandoffOffer(null, A, {
        kind: "give",
        itemId: "",
        dayKey: DAY,
        takerUid: B,
      }),
    ).toEqual(invalid);
    expect(
      decideHandoffOffer(null, A, {
        kind: "give",
        itemId: "item-1",
        dayKey: "",
        takerUid: B,
      }),
    ).toEqual(invalid);
  });
});

describe("decideHandoffStep", () => {
  const outcomeOf = (
    handoff: HandoffDocument | null,
    uid: string,
    step: HandoffStep,
  ) => decideHandoffStep(handoff, uid, step).outcome;

  it("lets the named taker accept or decline an offer to give", () => {
    expect(written(decideHandoffStep(give(), B, "accept"))).toMatchObject({
      status: "accepted",
      respondedByUid: B,
      takerUid: B,
      rowVersion: 2,
    });
    expect(written(decideHandoffStep(give(), B, "decline"))).toMatchObject({
      status: "declined",
      respondedByUid: B,
      rowVersion: 2,
    });
    expect(outcomeOf(give(), C, "accept")).toBe("forbidden");
    expect(outcomeOf(give(), A, "accept")).toBe("forbidden");
  });

  it("lets anyone but the holder accept an offer to anyone, and nobody decline it", () => {
    const anyone = give({ takerUid: null });
    // The taker field stays empty: who accepted is the answer (SHR-DEC-062).
    expect(written(decideHandoffStep(anyone, C, "accept"))).toMatchObject({
      status: "accepted",
      respondedByUid: C,
      takerUid: null,
    });
    expect(outcomeOf(anyone, A, "accept")).toBe("forbidden");
    expect(outcomeOf(anyone, C, "decline")).toBe("forbidden");
  });

  it("lets the holder accept or decline an offer to take", () => {
    expect(written(decideHandoffStep(take(), A, "accept"))).toMatchObject({
      status: "accepted",
      respondedByUid: A,
    });
    expect(written(decideHandoffStep(take(), A, "decline"))).toMatchObject({
      status: "declined",
      respondedByUid: A,
    });
    expect(outcomeOf(take(), B, "accept")).toBe("forbidden");
  });

  it("lets only whoever made the offer cancel it", () => {
    expect(written(decideHandoffStep(give(), A, "cancel"))).toMatchObject({
      status: "cancelled",
      respondedByUid: null,
      rowVersion: 2,
    });
    expect(written(decideHandoffStep(take(), B, "cancel")).status).toBe(
      "cancelled",
    );
    expect(outcomeOf(give(), B, "cancel")).toBe("forbidden");
    expect(outcomeOf(take(), A, "cancel")).toBe("forbidden");
  });

  it("lets whoever received the item mark it as done", () => {
    const given = after(give(), B, "accept", 2_000);
    const toAnyone = after(give({ takerUid: null }), C, "accept", 2_000);
    const taken = after(take(), A, "accept", 2_000);
    expect(handoffReceiverUid(given)).toBe(B);
    expect(handoffReceiverUid(toAnyone)).toBe(C);
    expect(handoffReceiverUid(taken)).toBe(B);
    expect(handoffReceiverUid(give())).toBeNull();
    expect(written(decideHandoffStep(given, B, "done"))).toMatchObject({
      status: "done",
      respondedByUid: B,
      rowVersion: 3,
    });
    expect(written(decideHandoffStep(toAnyone, C, "done")).status).toBe("done");
    expect(written(decideHandoffStep(taken, B, "done")).status).toBe("done");
    expect(outcomeOf(given, A, "done")).toBe("forbidden");
    expect(outcomeOf(taken, A, "done")).toBe("forbidden");
    expect(outcomeOf(give(), B, "done")).toBe("settled");
  });

  it("finds an offer settled once someone else was first", () => {
    const anyone = give({ takerUid: null });
    const byB = after(anyone, B, "accept", 2_000);
    expect(decideHandoffStep(byB, C, "accept")).toEqual({
      outcome: "settled",
      handoff: byB,
    });
    const cancelled = after(give(), A, "cancel", 2_000);
    expect(outcomeOf(cancelled, B, "accept")).toBe("settled");
    expect(outcomeOf(cancelled, B, "decline")).toBe("settled");
    const declined = after(give(), B, "decline", 2_000);
    expect(outcomeOf(declined, A, "cancel")).toBe("settled");
    expect(outcomeOf(declined, B, "accept")).toBe("settled");
    expect(outcomeOf(after(byB, B, "done", 3_000), B, "cancel")).toBe(
      "settled",
    );
  });

  it("takes a step that was already taken by the same account as taken", () => {
    const accepted = after(give(), B, "accept", 2_000);
    expect(outcomeOf(accepted, B, "accept")).toBe("same-state");
    expect(outcomeOf(after(accepted, B, "done", 3_000), B, "done")).toBe(
      "same-state",
    );
    expect(outcomeOf(after(give(), B, "decline", 2_000), B, "decline")).toBe(
      "same-state",
    );
    expect(outcomeOf(after(give(), A, "cancel", 2_000), A, "cancel")).toBe(
      "same-state",
    );
  });

  it("finds a document that is not there gone", () => {
    for (const step of ["accept", "decline", "cancel", "done"] as const)
      expect(decideHandoffStep(null, A, step)).toEqual({ outcome: "gone" });
  });
});

describe("usableHandoffs", () => {
  const context = {
    activeUids: new Set([A, B]),
    itemExists: (itemId: string) => itemId === "item-1",
    days: new Set([DAY]),
  };

  it("uses a handoff whose parties are members, whose item is here and whose day is shared", () => {
    expect(usableHandoffs([give()], context)).toEqual([give()]);
  });

  it("ignores a handoff of someone who is not a member", () => {
    expect(usableHandoffs([give({ takerUid: C })], context)).toEqual([]);
    expect(usableHandoffs([give({ holderUid: C })], context)).toEqual([]);
    expect(
      usableHandoffs(
        [
          give({
            takerUid: null,
            status: "accepted",
            respondedByUid: C,
            rowVersion: 2,
          }),
        ],
        context,
      ),
    ).toEqual([]);
  });

  it("ignores a handoff of an item the device does not have", () => {
    expect(usableHandoffs([give({ itemId: "gone" })], context)).toEqual([]);
  });

  it("ignores a handoff of a day the settings do not name (SHR-DEC-062)", () => {
    expect(usableHandoffs([give({ dayKey: "3日目" })], context)).toEqual([]);
    // A kept copy holds only what passed: its day is not looked at again.
    expect(
      usableHandoffs([give({ dayKey: "3日目" })], {
        ...context,
        days: undefined,
      }),
    ).toHaveLength(1);
  });
});

describe("orphanedHandoffIds", () => {
  it("names the handoffs of a deleted item this account is a party of", () => {
    const handoffs = [
      give(),
      give({ itemId: "item-2" }),
      give({ holderUid: C, itemId: "item-1", takerUid: B }),
      give({ holderUid: B, itemId: "item-1", takerUid: C }),
    ];
    expect(
      orphanedHandoffIds(handoffs, A, (itemId) => itemId === "item-1"),
    ).toEqual([handoffIdOf(A, "item-1")]);
  });
});

describe("departedHandoffIds (SHR-DEC-092)", () => {
  const members = new Set([A, C]);

  it("names the offers in the way of a new one whose other side left the room", () => {
    const handoffs = [
      // A's offer to B, who left.
      give(),
      // B's offer to take over an item of A.
      take({ itemId: "item-2" }),
      // B accepted and left before the handoff was dealt with.
      give({ itemId: "item-3", status: "accepted", respondedByUid: B }),
      // B's offer to A.
      give({ holderUid: B, itemId: "item-4", takerUid: A }),
    ];
    expect(departedHandoffIds(handoffs, A, members)).toEqual([
      handoffIdOf(A, "item-1"),
      handoffIdOf(A, "item-2"),
      handoffIdOf(A, "item-3"),
      handoffIdOf(B, "item-4"),
    ]);
  });

  it("leaves alone what is over, what is between members, and what is not this account's", () => {
    const handoffs = [
      // Over: a new offer opens such a document again.
      give({ status: "declined", respondedByUid: B }),
      give({ itemId: "item-2", status: "cancelled" }),
      give({ itemId: "item-3", status: "done", respondedByUid: B }),
      // Both sides are members.
      give({ itemId: "item-4", takerUid: C }),
      // To anyone: nobody else is named.
      give({ itemId: "item-5", takerUid: null }),
      // Between C and B: A is no party (the rules would refuse the delete).
      give({ holderUid: C, itemId: "item-6", takerUid: B }),
    ];
    expect(departedHandoffIds(handoffs, A, members)).toEqual([]);
  });

  it("names nothing while this account is not among the members itself", () => {
    expect(departedHandoffIds([give()], A, new Set([C]))).toEqual([]);
    expect(departedHandoffIds([give()], A, new Set())).toEqual([]);
  });
});

describe("abandonedHandoffIds (SHR-HAND-016)", () => {
  it("names the handoffs none of whose parties is a member any more, in any state", () => {
    const handoffs = [
      // Between A and B, who both left.
      give(),
      give({ itemId: "item-2", status: "accepted", respondedByUid: B }),
      give({ itemId: "item-3", status: "done", respondedByUid: B }),
      // A's offer to anyone: nobody else is named.
      give({ itemId: "item-4", takerUid: null }),
      // C is still there: C's device deletes what stands in the way.
      give({ itemId: "item-5", takerUid: C }),
      give({
        itemId: "item-6",
        takerUid: null,
        status: "accepted",
        respondedByUid: C,
      }),
    ];
    expect(abandonedHandoffIds(handoffs, new Set([C, "host"]))).toEqual([
      handoffIdOf(A, "item-1"),
      handoffIdOf(A, "item-2"),
      handoffIdOf(A, "item-3"),
      handoffIdOf(A, "item-4"),
    ]);
    expect(abandonedHandoffIds(handoffs, new Set([A, B, C]))).toEqual([]);
  });
});

// SHR-DEC-262、267、268：「持っている」の2つの答え。画面と保存の前の検査が使う答えと、
// server が受け付ける根拠（送るときに名指しする相手）。
describe("who an item is held from", () => {
  const received = give({
    holderUid: C,
    itemId: "item-4",
    takerUid: null,
    status: "accepted",
    respondedByUid: B,
    rowVersion: 2,
  });
  const takenByB = take({
    holderUid: A,
    itemId: "item-5",
    takerUid: B,
    status: "accepted",
    respondedByUid: A,
    rowVersion: 2,
  });
  const takenOverByB = take({
    holderUid: A,
    itemId: "item-6",
    takerUid: B,
    kind: "takeover",
    status: "accepted",
    respondedByUid: B,
  });
  const done = give({
    holderUid: C,
    itemId: "item-7",
    status: "done",
    respondedByUid: B,
    rowVersion: 3,
  });
  const open = give({ holderUid: C, itemId: "item-8" });
  const all = [received, takenByB, takenOverByB, done, open];
  const viewOf = (uid: string, leaving: string[] = [], finishing = {}) => ({
    ...describeHandoffs(all, uid, finishing),
    leaving: new Set(leaving),
  });

  it("tells the member the server takes the item as held from", () => {
    const view = viewOf(B);
    expect(acceptedHolderUid(view, B, "item-4")).toBe(C);
    expect(acceptedHolderUid(view, B, "item-5")).toBe(A);
    expect(acceptedHolderUid(view, B, "item-6")).toBe(A);
    // Dealt with, still open, or no handoff at all: held from nobody.
    expect(acceptedHolderUid(view, B, "item-7")).toBeNull();
    expect(acceptedHolderUid(view, B, "item-8")).toBeNull();
    expect(acceptedHolderUid(view, B, "item-9")).toBeNull();
    // Whoever gave the item away, or agreed to it being taken, holds it no more.
    expect(acceptedHolderUid(view, C, "item-4")).toBeNull();
    expect(acceptedHolderUid(view, A, "item-5")).toBeNull();
    expect(acceptedHolderUid(null, B, "item-4")).toBeNull();
    expect(acceptedHolderUid(undefined, B, "item-4")).toBeNull();
  });

  it("tells whether this account holds the item now", () => {
    const view = viewOf(B);
    expect(entrustedHolderUid(view, "item-4")).toBe(C);
    expect(entrustedHolderUid(view, "item-5")).toBe(A);
    expect(entrustedHolderUid(view, "item-6")).toBe(A);
    expect(entrustedHolderUid(view, "item-7")).toBeNull();
    expect(entrustedHolderUid(view, "item-8")).toBeNull();
    expect(entrustedHolderUid(viewOf(A), "item-5")).toBeNull();
    expect(entrustedHolderUid(null, "item-4")).toBeNull();
    expect(entrustedHolderUid(undefined, "item-4")).toBeNull();
  });

  it("holds an item no more once its user has dealt with it, before the server is told", () => {
    // The purchase state deals with the item, and the change is not judged yet.
    const leaving = viewOf(B, ["item-4"]);
    expect(entrustedHolderUid(leaving, "item-4")).toBeNull();
    expect(entrustedHolderUid(leaving, "item-5")).toBe(A);
    // The server still holds the handoff as accepted: an edit that was made
    // with the purchase is sent with the name of the holder.
    expect(acceptedHolderUid(leaving, B, "item-4")).toBe(C);
    // The device owes the server the "done": not held in trust any more.
    const finishing = viewOf(B, [], { [received.handoffId]: 2 });
    expect(entrustedHolderUid(finishing, "item-4")).toBeNull();
    expect(acceptedHolderUid(finishing, B, "item-4")).toBe(C);
  });
});

describe("describeHandoffs", () => {
  const anyoneOfC = give({ holderUid: C, itemId: "item-3", takerUid: null });
  const toB = give({ createdAt: 2_000 });
  const takeFromB = take({
    holderUid: B,
    itemId: "item-2",
    takerUid: A,
    createdByUid: A,
    createdAt: 3_000,
  });
  const receivedByB = give({
    holderUid: C,
    itemId: "item-4",
    takerUid: B,
    status: "accepted",
    respondedByUid: B,
    rowVersion: 2,
  });
  const all = [takeFromB, toB, anyoneOfC, receivedByB];

  it("lists the offers the account can answer", () => {
    // To B by name, to anyone by another member, and to take an item of B's.
    expect(
      describeHandoffs(all, B).incoming.map((handoff) => handoff.handoffId),
    ).toEqual([anyoneOfC.handoffId, toB.handoffId, takeFromB.handoffId]);
    // The holder does not answer its own offer to anyone.
    expect(describeHandoffs(all, C).incoming).toEqual([]);
    expect(describeHandoffs(all, A).incoming).toEqual([anyoneOfC]);
  });

  it("lists the offers the account made", () => {
    expect(describeHandoffs(all, A).outgoing).toEqual([toB, takeFromB]);
    expect(describeHandoffs(all, C).outgoing).toEqual([anyoneOfC]);
    expect(describeHandoffs(all, B).outgoing).toEqual([]);
  });

  it("lists the items the account received and has not dealt with", () => {
    expect(describeHandoffs(all, B).entrusted).toEqual([receivedByB]);
    expect(describeHandoffs(all, C).entrusted).toEqual([]);
    const done = { ...receivedByB, status: "done" as const, rowVersion: 3 };
    expect(describeHandoffs([done], B).entrusted).toEqual([]);
    // Whoever accepted an offer to anyone received the item.
    const anyone = {
      ...anyoneOfC,
      status: "accepted" as const,
      respondedByUid: A,
      rowVersion: 2,
    };
    expect(describeHandoffs([anyone], A).entrusted).toEqual([anyone]);
    // An offer to take: the taker receives once the holder agreed.
    const taken = {
      ...takeFromB,
      status: "accepted" as const,
      respondedByUid: B,
      rowVersion: 2,
    };
    expect(describeHandoffs([taken], A).entrusted).toEqual([taken]);
    expect(describeHandoffs([taken], B).entrusted).toEqual([]);
  });

  it("marks the items with an open offer, whoever made it", () => {
    const { openByItem } = describeHandoffs(all, B);
    expect([...openByItem.keys()].sort()).toEqual([
      "item-1",
      "item-2",
      "item-3",
    ]);
    expect(openByItem.get("item-1")).toEqual([toB]);
  });
});

describe("dueHandoffMoves", () => {
  const movesOf = (
    handoff: HandoffDocument,
    uid: string,
    applied: Record<string, number> = {},
  ) =>
    dueHandoffMoves([handoff], uid, applied).map(({ move, rowVersion }) => [
      move,
      rowVersion,
    ]);

  it("asks nothing of anyone while an offer to give is open", () => {
    for (const uid of [A, B, C]) expect(movesOf(give(), uid)).toEqual([]);
  });

  it("puts the item into the list of whoever accepted, and takes it out of the holder's", () => {
    const accepted = after(give(), B, "accept", 2_000);
    expect(movesOf(accepted, B)).toEqual([["add", 2]]);
    expect(movesOf(accepted, A)).toEqual([["remove", 2]]);
    expect(movesOf(accepted, C)).toEqual([]);
    const byAnyone = after(give({ takerUid: null }), C, "accept", 2_000);
    expect(movesOf(byAnyone, C)).toEqual([["add", 2]]);
    expect(movesOf(byAnyone, B)).toEqual([]);
  });

  it("puts the item into the list of whoever asks to take it, at once", () => {
    expect(movesOf(take(), B)).toEqual([["add", 1]]);
    expect(movesOf(take(), A)).toEqual([]);
    const accepted = after(take(), A, "accept", 2_000);
    expect(movesOf(accepted, A)).toEqual([["remove", 2]]);
    // Done when the offer was made; a device that has not done it does it.
    expect(movesOf(accepted, B, { [accepted.handoffId]: 1 })).toEqual([]);
    expect(movesOf(accepted, B)).toEqual([["add", 2]]);
  });

  it("changes nothing for a declined or cancelled offer", () => {
    const steps: Array<[HandoffDocument, string, HandoffStep]> = [
      [give(), B, "decline"],
      [give(), A, "cancel"],
      [take(), A, "decline"],
      [take(), B, "cancel"],
    ];
    for (const [handoff, uid, step] of steps) {
      const ended = after(handoff, uid, step, 2_000);
      for (const account of [A, B, C])
        expect(movesOf(ended, account)).toEqual([]);
    }
  });

  it("makes each move once for a version of the document", () => {
    const accepted = after(give(), B, "accept", 2_000);
    const id = accepted.handoffId;
    expect(movesOf(accepted, A, { [id]: 2 })).toEqual([]);
    expect(movesOf(accepted, B, { [id]: 2 })).toEqual([]);
    // An item the holder put back after handing it over stays where it is,
    // also once whoever received it has dealt with it.
    const done = after(accepted, B, "done", 3_000);
    expect(movesOf(done, A, { [id]: 2 })).toEqual([]);
    expect(movesOf(done, B, { [id]: 2 })).toEqual([]);
  });

  it("still takes the item out of the holder's list when the holder was away until it was done", () => {
    const done = after(after(give(), B, "accept", 2_000), B, "done", 3_000);
    expect(movesOf(done, A)).toEqual([["remove", 3]]);
    // Whoever received it has dealt with it: nothing is added any more.
    expect(movesOf(done, B)).toEqual([]);
  });

  it("asks again after the document was opened again", () => {
    const first = after(after(give(), B, "accept", 2_000), B, "done", 3_000);
    const again = written(
      decideHandoffOffer(first, A, {
        kind: "give",
        itemId: "item-1",
        dayKey: DAY,
        takerUid: C,
      }),
    );
    expect(again.rowVersion).toBe(4);
    const applied = { [first.handoffId]: 2 };
    expect(movesOf(again, A, applied)).toEqual([]);
    const accepted = after(again, C, "accept", 5_000);
    expect(movesOf(accepted, A, applied)).toEqual([["remove", 5]]);
    expect(movesOf(accepted, C, applied)).toEqual([["add", 5]]);
  });

  it("carries the item and the day of each move", () => {
    const accepted = after(give(), B, "accept", 2_000);
    expect(dueHandoffMoves([accepted], B, {})).toEqual([
      {
        handoffId: accepted.handoffId,
        rowVersion: 2,
        itemId: "item-1",
        dayKey: DAY,
        move: "add",
      },
    ]);
  });
});

describe("pruneHandoffApplied", () => {
  it("drops the entries of documents the server no longer holds", () => {
    const applied = { one: 2, two: 5 };
    expect(pruneHandoffApplied(applied, new Set(["one"]))).toEqual({ one: 2 });
    // Unchanged: the same object, so nothing is stored again.
    expect(pruneHandoffApplied(applied, new Set(["one", "two", "x"]))).toBe(
      applied,
    );
  });
});

describe("handoffsToFinish (SHR-DEC-059)", () => {
  // A gave item-1 to B; B received it at 2,000.
  const received = after(give(), B, "accept", 2_000);
  /** B hands the item on to C, in B's own document. */
  const passOn = (status: HandoffStatus, createdAt: number | null) =>
    give({
      holderUid: B,
      takerUid: C,
      status,
      respondedByUid: status === "open" || status === "cancelled" ? null : C,
      rowVersion: status === "open" ? 1 : 2,
      createdAt,
      updatedAt: createdAt === null ? null : createdAt + 100,
    });

  it("closes the handoff an account received once the item was handed on", () => {
    expect(handoffsToFinish([received, passOn("accepted", 3_000)], B)).toEqual([
      received,
    ]);
    expect(handoffsToFinish([received, passOn("done", 3_000)], B)).toEqual([
      received,
    ]);
  });

  it("leaves it while the next offer is open, declined or cancelled", () => {
    for (const status of ["open", "declined", "cancelled"] as const)
      expect(handoffsToFinish([received, passOn(status, 3_000)], B)).toEqual(
        [],
      );
  });

  it("is not misled by a handoff from before the item was received", () => {
    expect(handoffsToFinish([received, passOn("done", 500)], B)).toEqual([]);
  });

  it("waits while the server's times are not known", () => {
    expect(handoffsToFinish([received, passOn("accepted", null)], B)).toEqual(
      [],
    );
    expect(
      handoffsToFinish(
        [{ ...received, updatedAt: null }, passOn("accepted", 3_000)],
        B,
      ),
    ).toEqual([]);
  });

  it("is the receiver's to do, not the others'", () => {
    const both = [received, passOn("accepted", 3_000)];
    expect(handoffsToFinish(both, A)).toEqual([]);
    expect(handoffsToFinish(both, C)).toEqual([]);
  });
});

describe("the record a device keeps (SHR-DEC-063)", () => {
  const people = [
    { uid: A, nickname: "あ", color: "c1" as const },
    { uid: B, nickname: "い", color: "c2" as const },
  ];

  it("reads back what was built, and gives the same lists", () => {
    const usable = [
      give(),
      after(give({ holderUid: C, itemId: "item-2" }), B, "accept", 2_000),
    ];
    const record = {
      uid: B,
      applied: { [usable[1].handoffId]: 2 },
      copy: buildHandoffCopy(usable, B, people, 9_000),
    };
    const read = parseHandoffDeviceRecord(structuredClone(record));
    expect(read).toEqual(record);
    expect(describeHandoffs(read?.copy?.handoffs ?? [], B)).toEqual(
      describeHandoffs(usable, B),
    );
  });

  it("keeps this account's own handoffs first when there are too many", () => {
    const others = Array.from(
      { length: HANDOFF_RECORD_LIMITS.handoffs },
      (_, index) =>
        give({ holderUid: A, itemId: `other-${index}`, takerUid: C }),
    );
    const own = give({ itemId: "mine" });
    const copy = buildHandoffCopy([...others, own], B, people, 1);
    expect(copy.handoffs).toHaveLength(HANDOFF_RECORD_LIMITS.handoffs);
    expect(copy.handoffs[0]).toEqual(own);
  });

  it("counts a record it cannot read as absent", () => {
    const good = {
      uid: B,
      applied: {},
      copy: buildHandoffCopy([give()], B, people, 1),
    };
    expect(parseHandoffDeviceRecord(good)).not.toBeNull();
    expect(parseHandoffDeviceRecord({ ...good, copy: null })).toEqual({
      uid: B,
      applied: {},
      copy: null,
    });
    for (const bad of [
      null,
      "text",
      { ...good, uid: "" },
      { ...good, applied: { x: 0 } },
      { ...good, applied: { x: "2" } },
      { ...good, applied: [] },
      { ...good, copy: { ...good.copy, receivedAt: "now" } },
      { ...good, copy: { ...good.copy, handoffs: [{ handoffId: "x" }] } },
      {
        ...good,
        copy: {
          ...good.copy,
          people: [{ uid: A, nickname: "あ", color: "red" }],
        },
      },
      {
        ...good,
        copy: {
          ...good.copy,
          handoffs: [{ ...give(), status: "accepted" }],
        },
      },
    ])
      expect(parseHandoffDeviceRecord(bad)).toBeNull();
  });

  it("keeps what is still to be marked as done, and reads a record without it", () => {
    const good = { uid: B, applied: {}, copy: null };
    // A record written before stage 7 has no such field.
    expect(parseHandoffDeviceRecord(good)).toEqual(good);
    expect(parseHandoffDeviceRecord({ ...good, finishing: {} })).toEqual(good);
    expect(parseHandoffDeviceRecord({ ...good, finishing: null })).toEqual(
      good,
    );
    const owed = { ...good, finishing: { "uid-a_item-1": 2 } };
    expect(parseHandoffDeviceRecord(structuredClone(owed))).toEqual(owed);
    for (const finishing of [[], "x", { x: 0 }, { x: "2" }, { x: 1.5 }])
      expect(parseHandoffDeviceRecord({ ...good, finishing })).toBeNull();
  });
});

describe("the handoffs a purchase ends (SHR-HAND-010)", () => {
  const received = after(give(), B, "accept", 2_000);
  const taken = after(
    take({ holderUid: C, itemId: "item-2" }),
    C,
    "accept",
    2_000,
  );

  it("notes the handoffs the account holds the item in trust by", () => {
    const noted = noteHandoffsFinished({}, [received, taken], B, "item-1");
    expect(noted).toEqual({ [received.handoffId]: received.rowVersion });
    expect(noteHandoffsFinished(noted, [received, taken], B, "item-2")).toEqual(
      {
        [received.handoffId]: received.rowVersion,
        [taken.handoffId]: taken.rowVersion,
      },
    );
  });

  it("notes nothing for an item the account does not hold in trust", () => {
    const before = {};
    // Another item, the giver's side, an offer still open, one that is over.
    expect(noteHandoffsFinished(before, [received], B, "item-9")).toBe(before);
    expect(noteHandoffsFinished(before, [received], A, "item-1")).toBe(before);
    expect(noteHandoffsFinished(before, [give()], B, "item-1")).toBe(before);
    expect(
      noteHandoffsFinished(
        before,
        [after(received, B, "done", 3_000)],
        B,
        "item-1",
      ),
    ).toBe(before);
    // Noted already.
    const noted = noteHandoffsFinished(before, [received], B, "item-1");
    expect(noteHandoffsFinished(noted, [received], B, "item-1")).toBe(noted);
  });

  it("asks for the handoffs in use to be marked as done", () => {
    const noted = noteHandoffsFinished({}, [received, taken], B, "item-1");
    expect(dueHandoffFinishes(noted, [received, taken], B)).toEqual([received]);
    expect(dueHandoffFinishes(noted, [taken], B)).toEqual([]);
    expect(dueHandoffFinishes(noted, [received], A)).toEqual([]);
  });

  it("forgets what no longer holds", () => {
    const noted = noteHandoffsFinished({}, [received], B, "item-1");
    expect(pruneHandoffFinishing(noted, [received], B)).toBe(noted);
    // Done meanwhile, another version, or gone from the server.
    expect(
      pruneHandoffFinishing(noted, [after(received, B, "done", 3_000)], B),
    ).toEqual({});
    expect(
      pruneHandoffFinishing(
        noted,
        [{ ...received, rowVersion: received.rowVersion + 2 }],
        B,
      ),
    ).toEqual({});
    expect(pruneHandoffFinishing(noted, [], B)).toEqual({});
  });

  it("takes a noted handoff out of what the account holds in trust, at once (SHR-DEC-108)", () => {
    const noted = noteHandoffsFinished({}, [received, taken], B, "item-1");
    expect(describeHandoffs([received, taken], B).entrusted).toEqual([
      received,
      taken,
    ]);
    // Only the handoff of the item that was dealt with.
    expect(describeHandoffs([received, taken], B, noted).entrusted).toEqual([
      taken,
    ]);
    // A later version of the handoff is not what was noted.
    const later = { ...received, rowVersion: received.rowVersion + 1 };
    expect(describeHandoffs([later], B, noted).entrusted).toEqual([later]);
  });
});

describe("purchaseDealsWithItem (SHR-DEC-107, SHR-DEC-122)", () => {
  const none = { purchaseStatus: "None" };

  it.each(["Purchased", "SoldOut", "Absent"])(
    "holds when the item is set to %s",
    (purchaseStatus) => {
      expect(purchaseDealsWithItem(none, { purchaseStatus })).toBe(true);
      expect(
        purchaseDealsWithItem(
          { purchaseStatus: "Postpone" },
          { purchaseStatus },
        ),
      ).toBe(true);
    },
  );

  // Bought in part: the rest is still to be bought (SHR-DEC-122).
  it.each(["Postpone", "Late", "None", "LimitedPurchase"])(
    "does not hold when the item is set to %s",
    (purchaseStatus) => {
      expect(purchaseDealsWithItem(none, { purchaseStatus })).toBe(false);
      expect(
        purchaseDealsWithItem(
          { purchaseStatus: "Purchased" },
          { purchaseStatus },
        ),
      ).toBe(false);
    },
  );

  it("does not hold when the number bought of a limited purchase changes (SHR-DEC-122)", () => {
    const one = {
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 1,
    };
    expect(
      purchaseDealsWithItem(one, { ...one, limitedPurchasedQuantity: 2 }),
    ).toBe(false);
  });

  it("holds when an item bought in part is bought in full (SHR-DEC-122)", () => {
    expect(
      purchaseDealsWithItem(
        { purchaseStatus: "LimitedPurchase", limitedPurchasedQuantity: 2 },
        { purchaseStatus: "Purchased", limitedPurchasedQuantity: null },
      ),
    ).toBe(true);
  });

  it("does not hold when neither the state nor the number bought changes", () => {
    const bought = { purchaseStatus: "Purchased" };
    expect(purchaseDealsWithItem(bought, { ...bought })).toBe(false);
    const one = {
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 1,
    };
    expect(purchaseDealsWithItem(one, { ...one })).toBe(false);
    // No number and a number that was never set are the same.
    expect(
      purchaseDealsWithItem(bought, {
        ...bought,
        limitedPurchasedQuantity: null,
      }),
    ).toBe(false);
  });
});

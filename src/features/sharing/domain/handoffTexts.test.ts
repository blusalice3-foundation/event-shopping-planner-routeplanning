/**
 * What the screens say about the handoffs (SHR-HAND-011, SHR-HAND-015,
 * SHR-DEC-064): the lines of the lists, the notices, the marks, and the
 * sentence for a step that was not taken.
 */
import { describe, expect, it } from "vitest";
import { handoffMarkOf, handoffMarksOf } from "./handoffMarks";
import {
  describeHandoffs,
  handoffIdOf,
  HandoffRefusedError,
  HANDOFF_DAY_NOT_SHARED_TEXT,
  HANDOFF_NOT_IN_LIST_TEXT,
  type HandoffDocument,
} from "./handoffs";
import {
  describeHandoffFailure,
  HANDOFF_ACCEPT_TAKE_LABEL,
  HANDOFF_DECLINED_ALREADY_TEXT,
  HANDOFF_GIVE_NOTHING_TEXT,
  HANDOFF_GIVE_TITLE,
  HANDOFF_HOW_TEXT,
  HANDOFF_OFFLINE_TEXT,
  HANDOFF_OPEN_ALREADY_TEXT,
  HANDOFF_OPEN_WITH_GONE_TEXT,
  HANDOFF_TAKE_LABEL,
  HANDOFF_TAKE_OFFERED_TEXT,
  HANDOFF_TAKE_OPEN_TEXT,
  HANDOFF_TAKEN_FIRST_TEXT,
  HANDOFF_UNKNOWN_MEMBER_TEXT,
  HANDOFF_WITHDRAWN_TEXT,
  handoffDepartureNotices,
  handoffEndedUnheldNoticesBetween,
  handoffEndedUnheldText,
  handoffGiveCountText,
  handoffGiverGoneText,
  handoffHandedAlreadyText,
  handoffIncomingText,
  handoffLeaveNote,
  handoffMemberName,
  handoffNoticesBetween,
  handoffOfferGoneText,
  handoffOutgoingText,
  handoffReceiverGoneText,
  handoffsLeavingWith,
  handoffTakeButtonName,
  handoffTakeSentText,
  type HandoffNames,
} from "./handoffTexts";
import { SharingServerError, sharingServerErrorText } from "./serverErrors";

const NAMES: HandoffNames = new Map([
  ["a", { nickname: "あおい" }],
  ["b", { nickname: "べに" }],
  ["c", { nickname: "ちゃ" }],
]);
const labelOf = (itemId: string): string => `品${itemId}`;

const handoff = (patch: Partial<HandoffDocument> = {}): HandoffDocument => ({
  handoffId: handoffIdOf(patch.holderUid ?? "a", patch.itemId ?? "x"),
  itemId: "x",
  dayKey: "1日目",
  holderUid: "a",
  takerUid: "b",
  kind: "give",
  status: "open",
  createdByUid: "a",
  respondedByUid: null,
  holderKept: false,
  rowVersion: 1,
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});
const take = (patch: Partial<HandoffDocument> = {}): HandoffDocument =>
  handoff({ kind: "take", createdByUid: "b", ...patch });

describe("the names of the members", () => {
  it("names a member by the nickname, and anyone else without one", () => {
    expect(handoffMemberName(NAMES, "a")).toBe("あおいさん");
    expect(handoffMemberName(NAMES, "gone")).toBe(HANDOFF_UNKNOWN_MEMBER_TEXT);
    expect(handoffMemberName(NAMES, null)).toBe(HANDOFF_UNKNOWN_MEMBER_TEXT);
  });
});

describe("the lines of the lists", () => {
  it("says who offers what to whom", () => {
    expect(handoffIncomingText(handoff(), NAMES, "品x")).toBe(
      "あおいさんが、「品x」を、あなたに渡したいと申し出ています。",
    );
    expect(handoffIncomingText(handoff({ takerUid: null }), NAMES, "品x")).toBe(
      "あおいさんが、「品x」を、誰かに渡したいと申し出ています（最初に受けた1人へ渡ります）。",
    );
    expect(handoffIncomingText(take(), NAMES, "品x")).toContain(
      "べにさんが、「品x」を引き受けると申し出ています。",
    );
    expect(handoffOutgoingText(handoff(), NAMES, "品x")).toBe(
      "「品x」を、べにさんへ渡すと申し出ています。",
    );
    expect(handoffOutgoingText(handoff({ takerUid: null }), NAMES, "品x")).toBe(
      "「品x」を、誰かへ渡すと申し出ています。",
    );
    expect(handoffOutgoingText(take(), NAMES, "品x")).toBe(
      "「品x」を、あおいさんから引き受けると申し出ています。",
    );
  });
});

describe("the mark of an item", () => {
  it("tells an offer to answer from one's own and from the others'", () => {
    const view = describeHandoffs(
      [
        handoff({ itemId: "x" }),
        handoff({ itemId: "y", takerUid: "c" }),
        handoff({
          itemId: "z",
          holderUid: "b",
          createdByUid: "b",
          takerUid: "a",
        }),
        handoff({ itemId: "w", status: "accepted", respondedByUid: "b" }),
      ],
      "b",
    );
    expect(handoffMarkOf(view, "x")).toBe("incoming");
    expect(handoffMarkOf(view, "y")).toBe("other");
    expect(handoffMarkOf(view, "z")).toBe("outgoing");
    // An offer that is not open any more has no mark.
    expect(handoffMarkOf(view, "w")).toBeNull();
    expect(handoffMarkOf(view, "none")).toBeNull();
    expect([...handoffMarksOf(view)]).toEqual([
      ["x", "incoming"],
      ["y", "other"],
      ["z", "outgoing"],
    ]);
  });

  it("is the same empty map while there is no open offer", () => {
    const none = describeHandoffs([], "b");
    expect(handoffMarksOf(none)).toBe(handoffMarksOf(null));
    expect(handoffMarksOf(none).size).toBe(0);
  });
});

describe("the sentence for a step that was not taken", () => {
  const settled = (document: HandoffDocument) =>
    new HandoffRefusedError("handoff_already_settled", document);

  it("says that the room is not connected", () => {
    expect(
      describeHandoffFailure(
        new SharingServerError("network"),
        "accept",
        NAMES,
      ),
    ).toBe(HANDOFF_OFFLINE_TEXT);
    expect(
      describeHandoffFailure(new SharingServerError("network"), null, NAMES),
    ).toBe(HANDOFF_OFFLINE_TEXT);
  });

  it("tells why an answer came too late", () => {
    expect(
      describeHandoffFailure(
        settled(handoff({ status: "accepted", respondedByUid: "c" })),
        "accept",
        NAMES,
      ),
    ).toBe(HANDOFF_TAKEN_FIRST_TEXT);
    expect(
      describeHandoffFailure(
        settled(handoff({ status: "cancelled" })),
        "accept",
        NAMES,
      ),
    ).toBe(HANDOFF_WITHDRAWN_TEXT);
    expect(
      describeHandoffFailure(
        settled(handoff({ status: "declined", respondedByUid: "b" })),
        "cancel",
        NAMES,
      ),
    ).toBe(HANDOFF_DECLINED_ALREADY_TEXT);
  });

  it("tells why no new offer can be made for the item", () => {
    expect(describeHandoffFailure(settled(handoff()), null, NAMES)).toBe(
      HANDOFF_OPEN_ALREADY_TEXT,
    );
    // Handed over and not dealt with yet (SHR-DEC-060): to whom.
    expect(
      describeHandoffFailure(
        settled(handoff({ status: "accepted", respondedByUid: "b" })),
        null,
        NAMES,
      ),
    ).toBe(handoffHandedAlreadyText("べにさん"));
    expect(handoffHandedAlreadyText("べにさん")).toContain(
      "べにさんへ受け渡し済みです",
    );
  });

  it("keeps the sentence of the code, and of a check before the offer", () => {
    expect(
      describeHandoffFailure(
        new HandoffRefusedError("handoff_target_gone", null),
        "accept",
        NAMES,
      ),
    ).toBe(sharingServerErrorText("handoff_target_gone"));
    expect(
      describeHandoffFailure(
        new HandoffRefusedError("handoff_already_settled", null),
        "accept",
        NAMES,
      ),
    ).toBe(sharingServerErrorText("handoff_already_settled"));
    expect(
      describeHandoffFailure(
        new SharingServerError("invalid_request", HANDOFF_DAY_NOT_SHARED_TEXT),
        null,
        NAMES,
      ),
    ).toBe(HANDOFF_DAY_NOT_SHARED_TEXT);
  });

  it("names the item as アイテム in the sentences of the two codes (SHR-DEC-096)", () => {
    expect(sharingServerErrorText("handoff_target_gone")).toContain("アイテム");
    expect(sharingServerErrorText("handoff_target_gone")).not.toContain("品目");
    expect(HANDOFF_NOT_IN_LIST_TEXT).toContain("アイテム");
    expect(HANDOFF_NOT_IN_LIST_TEXT).not.toContain("品目");
  });

  it("says アイテム, not 品目, in every sentence of the handoff screens (SHR-DEC-096)", () => {
    const sentences = [
      HANDOFF_HOW_TEXT,
      HANDOFF_GIVE_TITLE,
      HANDOFF_GIVE_NOTHING_TEXT,
      handoffGiveCountText(2),
      HANDOFF_TAKE_LABEL,
      handoffTakeButtonName("べにさん"),
      HANDOFF_TAKE_OFFERED_TEXT,
      HANDOFF_TAKE_OPEN_TEXT,
      handoffTakeSentText("べにさん"),
      HANDOFF_OPEN_ALREADY_TEXT,
      HANDOFF_OPEN_WITH_GONE_TEXT,
      handoffHandedAlreadyText("べにさん"),
    ];
    for (const sentence of sentences) {
      expect(sentence).toContain("アイテム");
      expect(sentence).not.toContain("品目");
    }
  });

  it("names the answer to an offer to take over 任せる (SHR-DEC-093)", () => {
    expect(HANDOFF_ACCEPT_TAKE_LABEL).toBe("任せる");
    expect(handoffTakeSentText("べにさん")).toContain("べにさんが任せると、");
  });
});

describe("the notices between two lists", () => {
  const between = (
    previous: readonly HandoffDocument[] | null,
    next: readonly HandoffDocument[],
    uid: string,
  ) => handoffNoticesBetween(previous, next, uid, NAMES, labelOf);

  it("tells nothing of the first list of a session", () => {
    expect(between(null, [handoff()], "b")).toEqual([]);
  });

  it("tells an offer that arrived, once, and says it on the screen", () => {
    expect(between([], [handoff()], "b")).toEqual([
      {
        announce: true,
        text: "あおいさんから、「品x」を渡したいという申し出が届きました。",
      },
    ]);
    // The same list again tells nothing.
    expect(between([handoff()], [handoff()], "b")).toEqual([]);
    // Neither whoever made it nor a member it is not for is told.
    expect(between([], [handoff()], "a")).toEqual([]);
    expect(between([], [handoff()], "c")).toEqual([]);
  });

  it("tells an offer to anyone and an offer to take over", () => {
    expect(between([], [handoff({ takerUid: null })], "c")[0]?.text).toBe(
      "あおいさんから、「品x」を誰かに渡したいという申し出が届きました。",
    );
    expect(between([], [take()], "a")[0]?.text).toBe(
      "べにさんから、「品x」を引き受けるという申し出が届きました。",
    );
  });

  it("tells whoever made an offer what became of it", () => {
    const accepted = handoff({
      status: "accepted",
      respondedByUid: "b",
      rowVersion: 2,
    });
    expect(between([handoff()], [accepted], "a")).toEqual([
      { announce: false, text: "べにさんが、「品x」を受けました。" },
    ]);
    expect(
      between(
        [handoff()],
        [handoff({ status: "declined", respondedByUid: "b", rowVersion: 2 })],
        "a",
      ),
    ).toEqual([
      // Declined: also said on the screen (SHR-DEC-091).
      { announce: true, text: "べにさんが、「品x」の受け渡しを断りました。" },
    ]);
    expect(
      between(
        [take()],
        [take({ status: "accepted", respondedByUid: "a", rowVersion: 2 })],
        "b",
      )[0]?.text,
    ).toBe("あおいさんが、「品x」をあなたに任せました。");
    // Whoever answered is not told its own answer.
    expect(between([handoff()], [accepted], "b")).toEqual([]);
  });

  it("tells whoever could answer that the offer was cancelled", () => {
    const cancelled = handoff({ status: "cancelled", rowVersion: 2 });
    expect(between([handoff()], [cancelled], "b")).toEqual([
      {
        announce: false,
        text: "あおいさんが、「品x」の受け渡しの申し出を取り消しました。",
      },
    ]);
    // Whoever cancelled is not told, nor a member the offer was not for.
    expect(between([handoff()], [cancelled], "a")).toEqual([]);
    expect(between([handoff()], [cancelled], "c")).toEqual([]);
  });

  it("tells an offer that was opened again for the same item", () => {
    const done = handoff({
      status: "done",
      respondedByUid: "b",
      rowVersion: 3,
    });
    const again = handoff({ rowVersion: 4 });
    expect(between([done], [again], "b")).toHaveLength(1);
    // What ended while it was not open tells nothing.
    expect(
      between(
        [handoff({ status: "accepted", respondedByUid: "b", rowVersion: 2 })],
        [done],
        "a",
      ),
    ).toEqual([]);
  });
});

describe("what the question before leaving says of the handoffs (SHR-DEC-132)", () => {
  it("says how many offers and items held in trust there are, and what leaving does to them", () => {
    expect(handoffLeaveNote(1, 2)).toBe(
      "受け渡しの申し出が1件、受託アイテムが2件あります。退出すると、申し出は無くなります。受託アイテムは、渡した人の実行リストへは自動では戻りません（この端末の実行リストには残ります）。",
    );
    expect(handoffLeaveNote(3, 0)).toBe(
      "受け渡しの申し出が3件あります。退出すると、申し出は無くなります。",
    );
    expect(handoffLeaveNote(0, 2)).toBe(
      "受託アイテムが2件あります。退出すると、渡した人の実行リストへは自動では戻りません（この端末の実行リストには残ります）。",
    );
    expect(handoffLeaveNote(0, 0)).toBe("");
  });

  it("counts the open offers that name the account, and the items it holds in trust", () => {
    const held = handoff({ status: "accepted", respondedByUid: "b" });
    expect(
      handoffsLeavingWith(
        {
          // For "b" alone; to anyone (it stays in the room when "b" leaves).
          incoming: [handoff(), handoff({ itemId: "y", takerUid: null })],
          outgoing: [take()],
          entrusted: [held],
        },
        "b",
      ),
    ).toEqual({ offers: 2, entrusted: 1 });
    // Nothing known of the room's handoffs, or nobody signed in.
    expect(handoffsLeavingWith(null, "b")).toEqual({ offers: 0, entrusted: 0 });
    expect(
      handoffsLeavingWith(
        { incoming: [handoff()], outgoing: [], entrusted: [held] },
        null,
      ),
    ).toEqual({ offers: 0, entrusted: 0 });
  });
});

describe("the notices about a party who left the room (SHR-DEC-131)", () => {
  const stayed = (...uids: string[]): ReadonlySet<string> => new Set(uids);
  const tell = (
    gone: HandoffDocument[],
    active: ReadonlySet<string>,
    uid: string,
  ) => handoffDepartureNotices(gone, active, uid, NAMES, labelOf);

  it("tells whoever made an open offer that it is gone, on the screen as well", () => {
    expect(tell([handoff()], stayed("a", "c"), "a")).toEqual({
      notices: [
        { announce: true, text: handoffOfferGoneText("べにさん", "品x") },
      ],
      explained: [handoffIdOf("a", "x")],
    });
    expect(handoffOfferGoneText("べにさん", "品x")).toBe(
      "べにさんがルームからいなくなったため、「品x」の受け渡しの申し出は、無くなりました。",
    );
    // An offer to take over, made by the one who stayed.
    expect(tell([take()], stayed("b", "c"), "b").notices).toEqual([
      { announce: true, text: handoffOfferGoneText("あおいさん", "品x") },
    ]);
  });

  it("tells whoever could answer an open offer that it is gone, in the panel only", () => {
    expect(tell([handoff()], stayed("b", "c"), "b").notices).toEqual([
      { announce: false, text: handoffOfferGoneText("あおいさん", "品x") },
    ]);
    // An offer to anyone, to everyone who stayed.
    expect(
      tell([handoff({ takerUid: null })], stayed("b", "c"), "c").notices,
    ).toEqual([
      { announce: false, text: handoffOfferGoneText("あおいさん", "品x") },
    ]);
    // An offer to take over, to the holder.
    expect(tell([take()], stayed("a", "c"), "a").notices).toEqual([
      { announce: false, text: handoffOfferGoneText("べにさん", "品x") },
    ]);
  });

  it("tells whoever handed an item over that the one who received it left", () => {
    const accepted = handoff({ status: "accepted", respondedByUid: "b" });
    expect(tell([accepted], stayed("a", "c"), "a").notices).toEqual([
      { announce: true, text: handoffReceiverGoneText("べにさん", "品x") },
    ]);
    expect(handoffReceiverGoneText("べにさん", "品x")).toBe(
      "「品x」を受け取ったべにさんが、ルームからいなくなりました。このアイテムは、あなたの実行リストへ自動では戻りません。必要なときは、入れ直してください。",
    );
    // Whoever accepted an offer to anyone is the one who received it.
    const byAnyone = handoff({
      takerUid: null,
      status: "accepted",
      respondedByUid: "c",
    });
    expect(tell([byAnyone], stayed("a", "b"), "a").notices).toEqual([
      { announce: true, text: handoffReceiverGoneText("ちゃさん", "品x") },
    ]);
  });

  // The screen shows one notice at a time; the one that asks for something
  // is the last, so it is the one that stays.
  it("tells about an item that is in nobody's list after the other notices", () => {
    const accepted = handoff({ status: "accepted", respondedByUid: "b" });
    const open = handoff({ itemId: "y" });
    const texts = (gone: HandoffDocument[]) =>
      tell(gone, stayed("a", "c"), "a").notices.map((notice) => notice.text);
    const expected = [
      handoffOfferGoneText("べにさん", "品y"),
      handoffReceiverGoneText("べにさん", "品x"),
    ];
    expect(texts([accepted, open])).toEqual(expected);
    expect(texts([open, accepted])).toEqual(expected);
  });

  it("tells whoever holds an item in trust that the one who handed it over left", () => {
    const accepted = handoff({ status: "accepted", respondedByUid: "b" });
    expect(tell([accepted], stayed("b", "c"), "b").notices).toEqual([
      { announce: false, text: handoffGiverGoneText("あおいさん", "品x") },
    ]);
    expect(handoffGiverGoneText("あおいさん", "品x")).toBe(
      "「品x」を渡したあおいさんが、ルームからいなくなりました。受託アイテムから外れますが、あなたの実行リストには残ります。",
    );
  });

  it("tells nothing to a member who is no party, of a handoff that was over, or to someone who left", () => {
    // The third member of an offer between two others.
    expect(tell([handoff()], stayed("a", "c"), "c")).toEqual({
      notices: [],
      explained: [handoffIdOf("a", "x")],
    });
    for (const status of ["done", "declined", "cancelled"] as const)
      expect(
        tell(
          [
            handoff({
              status,
              respondedByUid: status === "cancelled" ? null : "b",
            }),
          ],
          stayed("a", "c"),
          "a",
        ).notices,
      ).toEqual([]);
    expect(tell([handoff()], stayed("b", "c"), "a")).toEqual({
      notices: [],
      explained: [],
    });
  });

  it("leaves a handoff whose parties are all in the room unexplained", () => {
    // It went for another reason (the item was deleted, or the member list
    // has not arrived yet).
    expect(tell([handoff()], stayed("a", "b", "c"), "a")).toEqual({
      notices: [],
      explained: [],
    });
  });

  it("names someone it never heard of without a name", () => {
    expect(
      handoffDepartureNotices([handoff()], stayed("a"), "a", new Map(), labelOf)
        .notices[0]?.text,
    ).toBe(handoffOfferGoneText(HANDOFF_UNKNOWN_MEMBER_TEXT, "品x"));
  });
});

// 監査 2026-12-27（2回目）の4番：受け取った人が、誰の実行リストにも無いアイテムの
// 受託を終えたことを、渡した人へ知らせる。
describe("the notice that a trust ended with the item in nobody's list", () => {
  const accepted = handoff({
    status: "accepted",
    respondedByUid: "b",
    rowVersion: 2,
  });
  const done = { ...accepted, status: "done" as const, rowVersion: 3 };
  const between = (
    previous: HandoffDocument[] | null,
    next: HandoffDocument[],
    uid = "a",
    unheld = true,
  ) =>
    handoffEndedUnheldNoticesBetween(
      previous,
      next,
      uid,
      NAMES,
      labelOf,
      () => unheld,
    );

  it("is for the giver, names the receiver and the item, and is said on the screen", () => {
    expect(between([accepted], [done])).toEqual([
      { announce: true, text: handoffEndedUnheldText("べにさん", "品x") },
    ]);
    expect(handoffEndedUnheldText("べにさん", "品x")).toBe(
      "べにさんが、「品x」の受託を終えました。べにさんの実行リストには入っていません。回るときは、あなたの実行リストへ入れ直すか、別のメンバーへ渡してください。",
    );
  });

  it("asks about the handoff and whoever received it", () => {
    const asked: Array<[string, string]> = [];
    handoffEndedUnheldNoticesBetween(
      [accepted],
      [done],
      "a",
      NAMES,
      labelOf,
      (entry, receiverUid) => {
        asked.push([entry.handoffId, receiverUid]);
        return false;
      },
    );
    expect(asked).toEqual([[done.handoffId, "b"]]);
  });

  it("is not told to the receiver or a third member, or while somebody goes for the item", () => {
    expect(between([accepted], [done], "b")).toEqual([]);
    expect(between([accepted], [done], "c")).toEqual([]);
    expect(between([accepted], [done], "a", false)).toEqual([]);
  });

  it("is told once for a version, and never from a first list or for what was not accepted before", () => {
    expect(between([done], [done])).toEqual([]);
    expect(between(null, [done])).toEqual([]);
    expect(between([], [done])).toEqual([]);
    expect(
      between([handoff({ status: "open" })], [{ ...done, rowVersion: 2 }]),
    ).toEqual([]);
  });

  it("is not told for a takeover", () => {
    const taken = handoff({
      kind: "takeover",
      status: "accepted",
      createdByUid: "b",
      rowVersion: 1,
    });
    expect(
      between([taken], [{ ...taken, status: "done", rowVersion: 2 }]),
    ).toEqual([]);
  });
});

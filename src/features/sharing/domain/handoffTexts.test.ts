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
  handoffGiveCountText,
  handoffHandedAlreadyText,
  handoffIncomingText,
  handoffMemberName,
  handoffNoticesBetween,
  handoffOutgoingText,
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

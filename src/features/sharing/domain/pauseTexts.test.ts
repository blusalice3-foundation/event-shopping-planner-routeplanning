/**
 * What the screens say about the pause marks (SHR-TAKE-001 to 006): the line
 * of a member, and what a device is told when a mark is set or taken off.
 */
import { describe, expect, it } from "vitest";
import type { HandoffNames } from "./handoffTexts";
import { memberTimeText } from "./memberDisplay";
import { pauseIdOf, type PauseDocument } from "./pauses";
import {
  PAUSE_OFFLINE_TEXT,
  describePauseFailure,
  pauseMemberLineText,
  pauseNoticesBetween,
  pauseOwnDetailText,
  pauseSetQuestionText,
} from "./pauseTexts";
import { SharingServerError } from "./serverErrors";

const NAMES: HandoffNames = new Map([
  ["a", { nickname: "あおい" }],
  ["b", { nickname: "べに" }],
  ["c", { nickname: "ちゃ" }],
]);
const DAY = "1日目";

/** A mark b set on a. */
const mark = (patch: Partial<PauseDocument> = {}): PauseDocument => ({
  pauseId: pauseIdOf(patch.memberUid ?? "a", "d".repeat(64)),
  memberUid: "a",
  dayKey: DAY,
  setByUid: "b",
  createdAt: 1_800_000_000_000,
  clearedByUid: null,
  clearedAt: null,
  ...patch,
});
const textsOf = (
  previous: readonly PauseDocument[] | null,
  next: readonly PauseDocument[],
  uid: string,
): string[] =>
  pauseNoticesBetween(previous, next, uid, NAMES).map((notice) => notice.text);

describe("the line of a member", () => {
  const time = memberTimeText(1_800_000_000_000);

  it("names the day, who set the mark, and when", () => {
    expect(pauseMemberLineText(mark(), NAMES, "c")).toBe(
      `1日目：中断（べにさんが${time}に設定）`,
    );
  });

  it("says so when this account set it", () => {
    expect(pauseMemberLineText(mark(), NAMES, "b")).toBe(
      `1日目：中断（あなたが${time}に設定）`,
    );
  });

  // SHR-DEC-203: the mark stays when whoever set it left the room.
  it("names a setter who left the room as such", () => {
    expect(pauseMemberLineText(mark({ setByUid: "gone" }), NAMES, "c")).toBe(
      `1日目：中断（退出したメンバーが${time}に設定）`,
    );
  });

  it("is part of what the paused member's own screen explains", () => {
    expect(pauseOwnDetailText(mark(), NAMES, "a")).toContain(
      `1日目：中断（べにさんが${time}に設定）`,
    );
  });
});

describe("the question before a mark", () => {
  it("names the member and the day", () => {
    expect(pauseSetQuestionText("あおいさん", DAY, false)).toBe(
      "あおいさんを、1日目の中断にします。ほかのメンバーが、あおいさんの残りを引き継げるようになります。あおいさんにも通知されます。",
    );
    expect(pauseSetQuestionText("あなた", DAY, true)).toBe(
      "あなたを、1日目の中断にします。ほかのメンバーが、あなたの残りを引き継げるようになります。",
    );
  });
});

describe("pauseNoticesBetween", () => {
  it("tells nothing about the first list of a session", () => {
    expect(textsOf(null, [mark()], "c")).toEqual([]);
  });

  it("tells everyone that a mark was set, and says it on the screen", () => {
    expect(pauseNoticesBetween([], [mark()], "c", NAMES)).toEqual([
      {
        announce: true,
        text: "べにさんが、あおいさんを1日目の中断にしました。残りを引き継げます。",
      },
    ]);
  });

  it("tells the marked member who did it, and how to take it off", () => {
    expect(textsOf([], [mark()], "a")).toEqual([
      "べにさんが、あなたを1日目の中断にしました。戻ったら、「中断を外す」を押してください。",
    ]);
  });

  it("tells that a member paused by themselves", () => {
    expect(textsOf([], [mark({ setByUid: "a" })], "c")).toEqual([
      "あおいさんが、1日目の巡回を中断しました。残りを引き継げます。",
    ]);
  });

  it("does not tell whoever set the mark", () => {
    expect(textsOf([], [mark()], "b")).toEqual([]);
  });

  it("tells that a mark was taken off, and by whom", () => {
    const cleared = mark({ clearedByUid: "c", clearedAt: 5 });
    expect(pauseNoticesBetween([mark()], [cleared], "b", NAMES)).toEqual([
      {
        announce: true,
        text: "ちゃさんが、あおいさんの1日目の中断を外しました。",
      },
    ]);
    expect(textsOf([mark()], [cleared], "a")).toEqual([
      "ちゃさんが、あなたの1日目の中断を外しました。",
    ]);
    // Not to whoever took it off.
    expect(textsOf([mark()], [cleared], "c")).toEqual([]);
  });

  it("tells that the member took their own mark off", () => {
    expect(
      textsOf([mark()], [mark({ clearedByUid: "a", clearedAt: 5 })], "c"),
    ).toEqual(["あおいさんが、1日目の中断を外しました。"]);
  });

  it("tells nothing twice", () => {
    expect(textsOf([mark()], [mark()], "c")).toEqual([]);
    const cleared = mark({ clearedByUid: "c", clearedAt: 5 });
    expect(textsOf([cleared], [cleared], "b")).toEqual([]);
  });

  // A mark that was never seen standing: it was set and taken off between
  // two lists, or was taken off before this session.
  it("does not tell of a mark it first sees taken off", () => {
    expect(
      textsOf([], [mark({ clearedByUid: "c", clearedAt: 5 })], "b"),
    ).toEqual([]);
  });

  it("tells again when a mark that was taken off is set again", () => {
    const cleared = mark({ clearedByUid: "c", clearedAt: 5 });
    const again = mark({ setByUid: "c", createdAt: 1_800_000_060_000 });
    expect(textsOf([cleared], [again], "b")).toEqual([
      "ちゃさんが、あおいさんを1日目の中断にしました。残りを引き継げます。",
    ]);
    // Taken off and set again between two lists: the time tells.
    expect(textsOf([mark()], [again], "b")).toHaveLength(1);
  });

  // The member left the room: the document is gone, and nothing is told.
  it("tells nothing when a mark is gone", () => {
    expect(textsOf([mark()], [], "c")).toEqual([]);
  });
});

describe("describePauseFailure", () => {
  it("says that the room is not connected", () => {
    expect(describePauseFailure(new SharingServerError("network"))).toBe(
      PAUSE_OFFLINE_TEXT,
    );
  });

  it("gives the sentence of any other failure", () => {
    expect(
      describePauseFailure(new SharingServerError("invalid_request", "理由")),
    ).toBe("理由");
  });
});

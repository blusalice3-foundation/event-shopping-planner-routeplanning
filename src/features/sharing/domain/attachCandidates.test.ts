import { describe, expect, it } from "vitest";
import type { RoomLinkRecord } from "../types";
import { findAttachCandidates, uniqueEventName } from "./attachCandidates";

const link = (roomId: string, eventName: string): RoomLinkRecord => ({
  schemaVersion: 1,
  roomId,
  eventName,
  state: "linked",
  uid: "uid",
  role: "member",
  linkedAt: 1,
  updatedAt: 1,
});

describe("findAttachCandidates", () => {
  // 候補にするのは、共有ルームの品目IDを1件以上持つイベントだけ。
  it("offers the events that hold items of the room, the best match first", () => {
    expect(
      findAttachCandidates(
        ["a", "b", "c"],
        {
          半分: ["a", "x"],
          全部: ["a", "b", "c", "c"],
          いち: ["b"],
          あ: ["c"],
          無関係: ["x", "y"],
          空: [],
        },
        [],
      ),
    ).toEqual([
      { eventName: "全部", matchedItemCount: 3 },
      { eventName: "あ", matchedItemCount: 1 },
      { eventName: "いち", matchedItemCount: 1 },
      { eventName: "半分", matchedItemCount: 1 },
    ]);
  });

  // 名前が同じだけのイベントは候補にしない。
  it("never offers an event for its name alone", () => {
    expect(findAttachCandidates(["a"], { 夏の即売会: ["other"] }, [])).toEqual(
      [],
    );
  });

  it("leaves out an event that is linked to a room already", () => {
    expect(
      findAttachCandidates(["a"], { 共有中: ["a"], 複製: ["a"] }, [
        link("other-room", "共有中"),
      ]),
    ).toEqual([{ eventName: "複製", matchedItemCount: 1 }]);
  });
});

describe("uniqueEventName", () => {
  it("keeps a free name and marks a taken one", () => {
    expect(uniqueEventName("夏", [])).toBe("夏");
    expect(uniqueEventName("夏", ["夏"])).toBe("夏（共有）");
    expect(uniqueEventName("夏", ["夏", "夏（共有）"])).toBe("夏（共有2）");
    expect(uniqueEventName("夏", ["夏", "夏（共有）", "夏（共有2）"])).toBe(
      "夏（共有3）",
    );
  });
});

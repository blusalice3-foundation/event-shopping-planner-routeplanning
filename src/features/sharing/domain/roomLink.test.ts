import { describe, expect, it } from "vitest";
import type { RoomLinkRecord, RoomLinkState } from "../types";
import {
  applyEventIdentityChange,
  editBlockedEventNames,
  linkedEventNames,
  parseRoomLinkRecord,
  resolveRoomLink,
  roomLinkLimitsEdits,
  singleRelinkCandidate,
} from "./roomLink";

const link = (
  roomId: string,
  eventName: string,
  state: RoomLinkState = "linked",
): RoomLinkRecord => ({
  schemaVersion: 1,
  roomId,
  eventName,
  state,
  uid: null,
  role: null,
  linkedAt: 1,
  updatedAt: 1,
});

describe("resolveRoomLink", () => {
  it("keeps a link whose event holds replica items", () => {
    const room = link("room", "冬の即売会");
    expect(
      resolveRoomLink(room, ["a", "b"], { 冬の即売会: ["a", "x"] }, [room]),
    ).toEqual({ status: "linked", roomId: "room", eventName: "冬の即売会" });
  });

  it("keeps a link while the replica is still empty", () => {
    const room = link("room", "冬の即売会");
    expect(
      resolveRoomLink(room, [], { 冬の即売会: ["a"] }, [room]).status,
    ).toBe("linked");
  });

  // 共有moduleが動いていない間に改名されたeventは、item IDの一致で探す（SHR-ID-007）。
  it("offers the one event that holds replica items after an unseen rename", () => {
    const room = link("room", "旧い名前");
    const resolution = resolveRoomLink(
      room,
      ["a", "b", "c"],
      { 新しい名前: ["a", "b", "z"], 無関係: ["q"] },
      [room],
    );
    expect(resolution).toEqual({
      status: "stopped",
      roomId: "room",
      eventName: "旧い名前",
      cause: "event-not-found",
      candidates: [{ eventName: "新しい名前", matchedItemCount: 2 }],
    });
    expect(singleRelinkCandidate(resolution)).toEqual({
      eventName: "新しい名前",
      matchedItemCount: 2,
    });
  });

  it("never picks one of several candidates", () => {
    const room = link("room", "旧い名前");
    const resolution = resolveRoomLink(
      room,
      ["a", "b"],
      { 複製: ["a", "b"], 元: ["a", "b"] },
      [room],
    );
    expect(resolution).toMatchObject({
      status: "stopped",
      cause: "event-not-found",
      candidates: [
        { eventName: "元", matchedItemCount: 2 },
        { eventName: "複製", matchedItemCount: 2 },
      ],
    });
    expect(singleRelinkCandidate(resolution)).toBeNull();
  });

  it("stops without a candidate when no event holds replica items", () => {
    const room = link("room", "旧い名前");
    const resolution = resolveRoomLink(room, ["a"], { 別: ["z"] }, [room]);
    expect(resolution).toMatchObject({
      status: "stopped",
      cause: "event-not-found",
      candidates: [],
    });
    expect(singleRelinkCandidate(resolution)).toBeNull();
  });

  // eventを別のeventへ置き換えた後（backupの復元など）は、名前が同じでもitem IDを確かめる。
  it("stops when the named event holds none of the replica items", () => {
    const room = link("room", "即売会");
    expect(
      resolveRoomLink(room, ["a", "b"], { 即売会: ["x", "y"], 写し: ["a"] }, [
        room,
      ]),
    ).toMatchObject({
      status: "stopped",
      cause: "identity-mismatch",
      candidates: [{ eventName: "写し", matchedItemCount: 1 }],
    });
  });

  it("stays stopped after a delete, even if an event of that name exists again", () => {
    const room = link("room", "即売会", "event-deleted");
    expect(
      resolveRoomLink(room, ["a"], { 即売会: ["a"] }, [room]),
    ).toMatchObject({
      status: "stopped",
      cause: "event-deleted",
      candidates: [{ eventName: "即売会", matchedItemCount: 1 }],
    });
  });

  it("does not offer an event that another room is linked to", () => {
    const room = link("room", "旧い名前");
    const other = link("other", "別のルームのイベント");
    expect(
      resolveRoomLink(room, ["a"], { 別のルームのイベント: ["a"] }, [
        room,
        other,
      ]),
    ).toMatchObject({ status: "stopped", candidates: [] });
  });

  it("counts a repeated item ID once", () => {
    const room = link("room", "旧い名前");
    expect(
      resolveRoomLink(room, ["a"], { 新: ["a", "a"] }, [room]),
    ).toMatchObject({ candidates: [{ eventName: "新", matchedItemCount: 1 }] });
  });

  it("treats event names as plain keys", () => {
    const room = link("room", "constructor");
    expect(resolveRoomLink(room, ["a"], {}, [room])).toMatchObject({
      status: "stopped",
      cause: "event-not-found",
    });
  });
});

describe("applyEventIdentityChange", () => {
  it("follows a rename of the linked event", () => {
    expect(
      applyEventIdentityChange(
        link("room", "前"),
        { kind: "rename", previousName: "前", nextName: "後" },
        50,
      ),
    ).toEqual({ ...link("room", "後"), updatedAt: 50 });
  });

  it("stops on a delete of the linked event", () => {
    expect(
      applyEventIdentityChange(
        link("room", "前"),
        { kind: "delete", name: "前" },
        50,
      ),
    ).toEqual({ ...link("room", "前", "event-deleted"), updatedAt: 50 });
  });

  it("leaves links of other events alone", () => {
    const room = link("room", "別");
    expect(
      applyEventIdentityChange(
        room,
        { kind: "rename", previousName: "前", nextName: "後" },
        50,
      ),
    ).toBeNull();
    expect(
      applyEventIdentityChange(room, { kind: "delete", name: "前" }, 50),
    ).toBeNull();
  });

  // 改名は空いている名前へだけできる。その名前を指していたlinkは、eventのない名前を
  // 指していたので、改名されてきた別のeventを引き継がせない。
  it("does not let a dangling link adopt an event renamed onto its name", () => {
    expect(
      applyEventIdentityChange(
        link("stale", "後"),
        { kind: "rename", previousName: "前", nextName: "後" },
        50,
      ),
    ).toEqual({ ...link("stale", "後", "event-missing"), updatedAt: 50 });
    const stale = link("stale", "後", "event-missing");
    expect(resolveRoomLink(stale, [], { 後: ["a"] }, [stale])).toMatchObject({
      status: "stopped",
      cause: "event-not-found",
    });
  });

  it("does not revive a stopped link", () => {
    expect(
      applyEventIdentityChange(
        link("room", "前", "event-deleted"),
        { kind: "rename", previousName: "前", nextName: "後" },
        50,
      ),
    ).toBeNull();
  });
});

describe("edit blocking", () => {
  const links = [
    link("a", "共有中"),
    link("b", "削除済み", "event-deleted"),
    link("c", "見つからない", "event-missing"),
  ];

  it("lists only live links", () => {
    expect([...linkedEventNames(links)]).toEqual(["共有中"]);
  });

  it("blocks shared events only in a follower tab", () => {
    expect([
      ...editBlockedEventNames(links, { role: "follower", takenOver: false }),
    ]).toEqual(["共有中"]);
    for (const role of ["pending", "owner", "unsupported"] as const)
      expect(
        editBlockedEventNames(links, { role, takenOver: false }).size,
      ).toBe(0);
  });
});

describe("parseRoomLinkRecord", () => {
  it("accepts a stored record and drops unknown fields", () => {
    expect(
      parseRoomLinkRecord({ ...link("room", "即売会"), extra: 1 }),
    ).toEqual(link("room", "即売会"));
  });

  it.each([
    ["another schema version", { ...link("room", "即売会"), schemaVersion: 2 }],
    ["an unknown state", { ...link("room", "即売会"), state: "paused" }],
    ["an empty event name", link("room", "")],
    ["an empty room ID", link("", "即売会")],
    ["an unknown role", { ...link("room", "即売会"), role: "admin" }],
    ["a missing time", { ...link("room", "即売会"), updatedAt: undefined }],
    ["a non-object", "room"],
    ["null", null],
  ])("rejects %s", (_name, value) => {
    expect(parseRoomLinkRecord(value)).toBeNull();
  });

  // 監査 2番（D4）：roomが終わったことを、結び付けに残す。
  it("keeps the mark of a room that is over, and nothing else in its place", () => {
    const ended = { ...link("room", "即売会"), ended: true as const };
    expect(parseRoomLinkRecord(ended)).toEqual(ended);
    for (const value of [false, 1, "true", null])
      expect(
        parseRoomLinkRecord({ ...link("room", "即売会"), ended: value }),
      ).toEqual(link("room", "即売会"));
  });
});

describe("roomLinkLimitsEdits", () => {
  it("holds for a room that follows its event and is not over", () => {
    expect(roomLinkLimitsEdits(link("room", "即売会"))).toBe(true);
    expect(
      roomLinkLimitsEdits({ ...link("room", "即売会"), ended: true }),
    ).toBe(false);
    expect(roomLinkLimitsEdits(link("room", "即売会", "event-deleted"))).toBe(
      false,
    );
    expect(roomLinkLimitsEdits(link("room", "即売会", "event-missing"))).toBe(
      false,
    );
  });
});

import { describe, expect, it } from "vitest";
import {
  ROOM_SETTINGS,
  SHARING_PROTOCOL_VERSION,
  isRoomOfEarlierProtocol,
  normalizeNickname,
  parseInviteDocument,
  parseMemberDocument,
  parseRoomDocument,
  parseRuntimeGate,
  parseUserRoomLists,
  roomPhase,
  type RoomDocument,
} from "./roomDocuments";

const room = (over: Record<string, unknown> = {}) => ({
  protocolVersion: "sharing-fs-v4",
  eventLabel: "夏の即売会",
  hostUid: "host",
  status: "open",
  memberUids: ["host", "guest"],
  maxMembers: 5,
  acceptingMembers: true,
  itemCount: 3,
  mapIds: [],
  createdAt: 1_000,
  expiresAt: 9_000,
  closedAt: null,
  ...over,
});

const invite = (over: Record<string, unknown> = {}) => ({
  roomId: "room",
  hostUid: "host",
  eventLabel: "夏の即売会",
  hostNickname: "ほすと",
  itemCount: 3,
  maxMembers: 5,
  createdAt: 1_000,
  expiresAt: 9_000,
  ...over,
});

describe("SHARING_PROTOCOL_VERSION", () => {
  // 中断の印と、routeの引き継ぎの版（rulesは、実行計画11.40の段1で確定）。
  it("is the version of the rules that take a pause mark and a takeover", () => {
    expect(SHARING_PROTOCOL_VERSION).toBe("sharing-fs-v4");
  });
});

// SHR-DEC-143：前の版で作られたroomを、アプリが古い場合と見分ける。
describe("isRoomOfEarlierProtocol", () => {
  it.each(["sharing-fs-v1", "sharing-fs-v2", "sharing-fs-v3"])(
    "is true for %s",
    (version) => {
      expect(isRoomOfEarlierProtocol(version)).toBe(true);
    },
  );

  it.each([
    SHARING_PROTOCOL_VERSION,
    "sharing-fs-v5",
    "sharing-fs-v12",
    "sharing-fs-v",
    "sharing-fs-v2b",
    "other-v1",
    "",
  ])("is false for %j", (version) => {
    expect(isRoomOfEarlierProtocol(version)).toBe(false);
  });
});

describe("ROOM_SETTINGS", () => {
  // M3で確定した値。画面の文言はここから数を取る。
  it("holds the values fixed for the first release", () => {
    expect(ROOM_SETTINGS).toEqual({
      maxMembers: 5,
      lifetimeMs: 72 * 3_600_000,
      itemBatchSize: 100,
      hostedRoomLimit: 2,
      joinedRoomLimit: 5,
      nicknameMaxLength: 20,
    });
  });
});

describe("parseRoomDocument", () => {
  it("reads a room and copies its member list", () => {
    const raw = room();
    const parsed = parseRoomDocument("room", raw);
    expect(parsed).toEqual({ roomId: "room", ...raw });
    expect(parsed?.memberUids).not.toBe(raw.memberUids);
    expect(
      parseRoomDocument("room", room({ status: "closed", closedAt: 5 })),
    ).toMatchObject({ status: "closed", closedAt: 5 });
  });

  it("refuses a room that is not in the known shape", () => {
    for (const over of [
      { protocolVersion: "" },
      { eventLabel: "" },
      { eventLabel: "あ".repeat(101) },
      { hostUid: 1 },
      { status: "paused" },
      { maxMembers: 1 },
      { maxMembers: 6 },
      { memberUids: ["guest"] },
      { memberUids: ["host", "host"] },
      { memberUids: ["host", "a", "b", "c", "d", "e"] },
      { memberUids: "host" },
      { acceptingMembers: "yes" },
      { itemCount: -1 },
      { itemCount: 1.5 },
      { createdAt: "now" },
      { expiresAt: Number.NaN },
      { closedAt: "later" },
    ])
      expect(parseRoomDocument("room", room(over))).toBeNull();
    expect(parseRoomDocument("room", null)).toBeNull();
    expect(parseRoomDocument("room", [])).toBeNull();
  });
});

describe("parseInviteDocument", () => {
  it("reads an invite", () => {
    expect(parseInviteDocument("secret", invite())).toEqual({
      inviteId: "secret",
      ...invite(),
    });
  });

  it("refuses an invite that is not in the known shape", () => {
    for (const over of [
      { roomId: "" },
      { hostUid: null },
      { eventLabel: "" },
      { hostNickname: "あ".repeat(21) },
      { itemCount: "3" },
      { maxMembers: 9 },
      { createdAt: null },
      { expiresAt: undefined },
    ])
      expect(parseInviteDocument("secret", invite(over))).toBeNull();
    expect(parseInviteDocument("secret", "text")).toBeNull();
  });
});

describe("parseMemberDocument", () => {
  const member = {
    nickname: "げすと",
    color: "c2",
    role: "member",
    joinedAt: 1,
  };

  // SHR-ADD-005：memberが追加したitemの一覧（sharing-fs-v3）。
  it("reads a member with the items it added", () => {
    const addedItemIds = ["item-1", "item-2"];
    const parsed = parseMemberDocument("guest", { ...member, addedItemIds });
    expect(parsed).toEqual({ uid: "guest", ...member, addedItemIds });
    expect(parsed?.addedItemIds).not.toBe(addedItemIds);
    expect(
      parseMemberDocument("guest", {
        ...member,
        addedItemIds: Array.from({ length: 50 }, (_, index) => `item-${index}`),
      })?.addedItemIds,
    ).toHaveLength(50);
  });

  // sharing-fs-v2以前のmember文書には、一覧が無い。空として読む（終わったroomの片付けで読むため）。
  it("reads a member from before the list as one that added nothing", () => {
    expect(parseMemberDocument("guest", member)).toEqual({
      uid: "guest",
      ...member,
      addedItemIds: [],
    });
  });

  it("refuses a member that is not in the known shape", () => {
    for (const over of [
      { nickname: "" },
      { color: "red" },
      { role: "owner" },
      { joinedAt: "1" },
      { addedItemIds: "item-1" },
      { addedItemIds: [1] },
      { addedItemIds: [""] },
      { addedItemIds: ["item-1", "item-1"] },
      {
        addedItemIds: Array.from({ length: 51 }, (_, index) => `item-${index}`),
      },
    ])
      expect(parseMemberDocument("guest", { ...member, ...over })).toBeNull();
    expect(parseMemberDocument("guest", undefined)).toBeNull();
  });
});

describe("parseUserRoomLists", () => {
  it("reads the lists, and none for an account without a document", () => {
    expect(parseUserRoomLists(undefined)).toEqual({
      hostedRoomIds: [],
      joinedRoomIds: [],
    });
    expect(
      parseUserRoomLists({ hostedRoomIds: ["a"], joinedRoomIds: ["a", "b"] }),
    ).toEqual({ hostedRoomIds: ["a"], joinedRoomIds: ["a", "b"] });
  });

  it("refuses lists beyond the limits or out of shape", () => {
    for (const value of [
      null,
      { hostedRoomIds: ["a", "b", "c"], joinedRoomIds: [] },
      { hostedRoomIds: [], joinedRoomIds: ["a", "b", "c", "d", "e", "f"] },
      { hostedRoomIds: [""], joinedRoomIds: [] },
      { hostedRoomIds: [], joinedRoomIds: ["a", "a"] },
      { hostedRoomIds: [] },
    ])
      expect(parseUserRoomLists(value)).toBeNull();
  });
});

describe("parseRuntimeGate", () => {
  // 明示的な true 以外は、閉じているものとして扱う。
  it("keeps everything closed unless it is explicitly open", () => {
    expect(
      parseRuntimeGate({
        protocolVersions: ["sharing-fs-v4"],
        createEnabled: true,
        joinEnabled: "true",
        reason: "ignored",
      }),
    ).toEqual({
      protocolVersions: ["sharing-fs-v4"],
      createEnabled: true,
      joinEnabled: false,
      writesEnabled: false,
    });
    expect(parseRuntimeGate({ protocolVersions: "sharing-fs-v4" })).toBeNull();
    expect(parseRuntimeGate({ protocolVersions: [1] })).toBeNull();
    expect(parseRuntimeGate(null)).toBeNull();
  });
});

describe("roomPhase", () => {
  const parsed = (over: Record<string, unknown>) =>
    parseRoomDocument("room", room(over)) as RoomDocument;

  it("is the status until the room expires, and closed stays closed", () => {
    expect(roomPhase(parsed({ status: "initializing" }), 8_999)).toBe(
      "initializing",
    );
    expect(roomPhase(parsed({ status: "open" }), 8_999)).toBe("open");
    expect(roomPhase(parsed({ status: "open" }), 9_000)).toBe("expired");
    expect(roomPhase(parsed({ status: "initializing" }), 9_001)).toBe(
      "expired",
    );
    expect(roomPhase(parsed({ status: "closed", closedAt: 1 }), 9_001)).toBe(
      "closed",
    );
  });
});

describe("normalizeNickname", () => {
  it("trims, and accepts 1 to 20 characters", () => {
    expect(normalizeNickname("  ほすと ")).toBe("ほすと");
    expect(normalizeNickname("あ".repeat(20))).toBe("あ".repeat(20));
    expect(normalizeNickname("")).toBeNull();
    expect(normalizeNickname("   ")).toBeNull();
    expect(normalizeNickname("あ".repeat(21))).toBeNull();
  });
});

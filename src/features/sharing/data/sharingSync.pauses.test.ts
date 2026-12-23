/**
 * The pause marks of the members of a room (protocol 5.12; SHR-TAKE-001 to
 * 006): what a device watches, what it writes, what it tells, and what the
 * marks do to the filter of the candidate list. The server is the in-memory
 * fake.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  ROOM_ID,
  createManualClock,
  createPlacementStores,
  createSyncDevice,
  seedRoom,
  trackDigests,
  type ManualClock,
  type SyncDevice,
  type SyncDeviceOptions,
} from "../../../test/sharingSyncHarness";
import {
  SHARED_DAY,
  sharedDayHostStores,
  sharedDayMemberStores,
} from "../../../test/sharingSharedDayFixtures";
import type { ShoppingItem } from "../../../types/item";
import { pauseIdOf, type PauseDocument } from "../domain/pauses";
import {
  PAUSE_DAY_NOT_SHARED_TEXT,
  PAUSE_MEMBER_GONE_TEXT,
} from "../domain/pauseTexts";
import { SharingServerError } from "../domain/serverErrors";
import { routeDayId } from "../domain/sharedMap";
import type { SyncNotice } from "../domain/syncState";
import { SHARED_SEND_DELAY_MS } from "./sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "./sharingSync";

const DAY = SHARED_DAY;

const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
];

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};
let dayId = "";

beforeEach(async () => {
  dayId = await routeDayId(DAY);
  clock = createManualClock();
  untrack = trackDigests(clock);
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS, ["member", "third"]);
});
afterEach(() => untrack());

const device = (
  uid: string,
  execute: string[],
  extra: Partial<SyncDeviceOptions> = {},
): SyncDevice =>
  createSyncDevice(world, clock, {
    uid,
    role: uid === "host" ? "host" : "member",
    items: ITEMS,
    shared:
      uid === "host"
        ? sharedDayHostStores(execute)
        : sharedDayMemberStores(execute),
    placements: createPlacementStores(),
    handoffs: {},
    ...extra,
  });
const settle = () =>
  clock.settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);
const three = async (): Promise<[SyncDevice, SyncDevice, SyncDevice]> => {
  const devices: [SyncDevice, SyncDevice, SyncDevice] = [
    device("host", ["a", "b"]),
    device("member", ["c"]),
    device("third", []),
  ];
  await settle();
  return devices;
};
const serverPause = (memberUid: string): PauseDocument | undefined =>
  world.pauses.get(ROOM_ID)?.get(pauseIdOf(memberUid, dayId));
/** The days a device shows as paused, by member. */
const marksOf = (target: SyncDevice): Record<string, string[]> =>
  Object.fromEntries(
    [...(target.room().pauses?.byMember ?? [])].map(([uid, pauses]) => [
      uid,
      pauses.map((pause) => pause.dayKey),
    ]),
  );
const noticesOf = (target: SyncDevice): SyncNotice[] =>
  target.sync.getState().notices.filter((notice) => notice.roomId === ROOM_ID);
const textsOf = (target: SyncDevice): string[] =>
  noticesOf(target).map((notice) => notice.text);
const refusal = async (work: Promise<unknown>): Promise<SharingServerError> => {
  const error: unknown = await work.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof SharingServerError))
    throw new Error("the step was not refused");
  return error;
};
const offline = (): void => {
  world.down = () => new SharingServerError("network");
  world.staleListeners();
};

describe("a pause mark", () => {
  it("is shown on every device once it is set", async () => {
    const [host, member, third] = await three();
    expect(host.room().pauses).toMatchObject({ live: true });
    expect(marksOf(host)).toEqual({});

    const written = await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    expect(written).toMatchObject({
      pauseId: pauseIdOf("host", dayId),
      memberUid: "host",
      dayKey: DAY,
      setByUid: "member",
      clearedByUid: null,
    });
    expect(serverPause("host")).toMatchObject({
      setByUid: "member",
      clearedByUid: null,
      clearedAt: null,
    });
    for (const target of [host, member, third])
      expect(marksOf(target)).toEqual({ host: [DAY] });
    expect(third.room().pauses?.byMember.get("host")?.[0]).toMatchObject({
      setByUid: "member",
      createdAt: serverPause("host")?.createdAt,
    });
  });

  it("can be set by a member on themselves", async () => {
    const [, member] = await three();

    await member.sync.setPause(ROOM_ID, "member", DAY);
    await settle();

    expect(serverPause("member")).toMatchObject({ setByUid: "member" });
    expect(marksOf(member)).toEqual({ member: [DAY] });
  });

  // Whoever set it first stays named.
  it("is not written again while it stands", async () => {
    const [host, member, third] = await three();
    await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();
    const first = serverPause("host");

    const again = await third.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    expect(again).toMatchObject({ setByUid: "member" });
    expect(serverPause("host")).toEqual(first);
    expect(textsOf(host)).toHaveLength(1);
  });

  it("is taken off by anyone in the room, and tells who did it", async () => {
    const [host, member, third] = await three();
    await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    const cleared = await third.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();

    expect(cleared).toMatchObject({ clearedByUid: "third" });
    expect(serverPause("host")).toMatchObject({
      setByUid: "member",
      clearedByUid: "third",
    });
    expect(serverPause("host")?.clearedAt).toEqual(expect.any(Number));
    for (const target of [host, member, third])
      expect(marksOf(target)).toEqual({});
  });

  it("can be set again after it was taken off", async () => {
    const [host, member, third] = await three();
    await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();
    await host.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();

    await third.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    expect(serverPause("host")).toMatchObject({
      setByUid: "third",
      clearedByUid: null,
      clearedAt: null,
    });
    expect(marksOf(member)).toEqual({ host: [DAY] });
  });

  it("leaves nothing to take off where there is no mark", async () => {
    const [, member] = await three();

    expect(await member.sync.clearPause(ROOM_ID, "host", DAY)).toBeNull();
    expect(serverPause("host")).toBeUndefined();
  });
});

describe("what a device is told about the marks", () => {
  it("tells the marked member and the others, not whoever set it", async () => {
    const [host, member, third] = await three();

    await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    expect(noticesOf(host)).toMatchObject([
      {
        tone: "info",
        announce: true,
        text: `メンバー1さんが、あなたを${DAY}の中断にしました。戻ったら、「中断を外す」を押してください。`,
      },
    ]);
    expect(textsOf(third)).toEqual([
      `メンバー1さんが、ホストさんを${DAY}の中断にしました。残りを引き継げます。`,
    ]);
    // The notice of the marked member carries the day: the button that takes
    // the mark off (SHR-DEC-235).
    expect(noticesOf(host)[0]).toMatchObject({ pauseDayKey: DAY });
    expect(noticesOf(third)[0]).not.toHaveProperty("pauseDayKey");
    // Whoever set it: kept in the panel, not said on the screen (SHR-DEC-241).
    expect(noticesOf(member)).toMatchObject([
      {
        tone: "info",
        announce: false,
        own: true,
        text: `あなたが、ホストさんを${DAY}の中断にしました。`,
      },
    ]);
  });

  it("tells who took a mark off", async () => {
    const [host, member, third] = await three();
    await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    await host.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();

    expect(textsOf(member).at(-1)).toBe(
      `ホストさんが、${DAY}の中断を外しました。`,
    );
    expect(textsOf(third).at(-1)).toBe(
      `ホストさんが、${DAY}の中断を外しました。`,
    );
    // The host's own screen says it at once: its own step is kept in the
    // panel, and not said on the screen (SHR-DEC-241).
    expect(noticesOf(host)).toHaveLength(2);
    expect(noticesOf(host).at(-1)).toMatchObject({
      announce: false,
      own: true,
      text: `あなたが、${DAY}の中断を外しました。`,
    });
  });

  // What stood before the device joined in is not news.
  it("tells nothing about the marks that stood when the session began", async () => {
    const [, member] = await three();
    await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    const late = device("third", []);
    await settle();

    expect(marksOf(late)).toEqual({ host: [DAY] });
    expect(textsOf(late)).toEqual([]);
  });
});

describe("a mark that cannot be changed", () => {
  // SHR-DEC-217: only while the room is connected; nothing is kept for later.
  it("is refused while the room is not connected", async () => {
    const [host, member] = await three();
    await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();
    const before = world.calls.length;

    offline();
    await settle();

    expect(host.room().pauses).toMatchObject({ live: false });
    // The mark stays on the screen as last received.
    expect(marksOf(host)).toEqual({ host: [DAY] });
    const set = await refusal(member.sync.setPause(ROOM_ID, "third", DAY));
    expect(set).toMatchObject({ code: "network", notApplied: true });
    const clear = await refusal(host.sync.clearPause(ROOM_ID, "host", DAY));
    expect(clear).toMatchObject({ code: "network", notApplied: true });
    expect(
      world.calls
        .slice(before)
        .filter((call) => /setPause|clearPause/.test(call)),
    ).toEqual([]);
    expect(serverPause("host")).toMatchObject({ clearedByUid: null });
  });

  it("is refused for a day the room does not share", async () => {
    const [, member] = await three();

    const error = await refusal(member.sync.setPause(ROOM_ID, "host", "9日目"));

    expect(error).toMatchObject({
      code: "invalid_request",
      message: PAUSE_DAY_NOT_SHARED_TEXT,
    });
    expect(world.pauses.get(ROOM_ID)?.size ?? 0).toBe(0);
  });

  it("is refused for someone who is not in the room", async () => {
    const [, member] = await three();

    const error = await refusal(member.sync.setPause(ROOM_ID, "nobody", DAY));

    expect(error).toMatchObject({
      code: "invalid_request",
      message: PAUSE_MEMBER_GONE_TEXT,
    });
  });

  it("is refused where the room is not followed", async () => {
    const [host] = await three();

    const error = await refusal(host.sync.setPause("other-room", "host", DAY));

    expect(error).toMatchObject({ code: "network", notApplied: true });
  });
});

describe("the marks a device does not use", () => {
  const plant = (pause: Partial<PauseDocument> & { pauseId: string }): void => {
    const map = world.pauses.get(ROOM_ID) ?? new Map<string, PauseDocument>();
    map.set(pause.pauseId, {
      memberUid: "host",
      dayKey: DAY,
      setByUid: "member",
      createdAt: clock.now(),
      clearedByUid: null,
      clearedAt: null,
      ...pause,
    });
    world.pauses.set(ROOM_ID, map);
    world.announce(ROOM_ID);
  };

  it("leaves out a member who is not in the room, and a day it does not share", async () => {
    const [, member] = await three();

    plant({ pauseId: pauseIdOf("gone", dayId), memberUid: "gone" });
    plant({
      pauseId: pauseIdOf("host", await routeDayId("9日目")),
      dayKey: "9日目",
    });
    await settle();

    expect(marksOf(member)).toEqual({});
    expect(textsOf(member)).toEqual([]);
  });

  // SHR-DEC-203: the mark stays when whoever set it left the room.
  it("keeps a mark whose setter left the room", async () => {
    const [, member] = await three();

    plant({ pauseId: pauseIdOf("host", dayId), setByUid: "gone" });
    await settle();

    expect(marksOf(member)).toEqual({ host: [DAY] });
  });

  it("drops the marks of a member who left the room", async () => {
    const [host, member] = await three();
    await host.sync.setPause(ROOM_ID, "third", DAY);
    await settle();
    expect(marksOf(member)).toEqual({ third: [DAY] });

    await world.serverFor("host").removeMember(ROOM_ID, "third", [], [], []);
    await settle();

    expect(marksOf(member)).toEqual({});
  });
});

describe("the filter of the candidate list", () => {
  // SHR-DEC-184: what a paused member holds is not hidden.
  it("does not hide what a paused member holds", async () => {
    const [host, member] = await three();
    expect([...(member.room().placements?.hideable ?? [])].sort()).toEqual([
      "a",
      "b",
    ]);

    await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    expect([...(member.room().placements?.hideable ?? [])]).toEqual([]);
    expect(member.room().placements?.byItem.get("a")).toMatchObject([
      { uid: "host", paused: true },
    ]);
    // The host's own marks of the member's items are as before.
    expect(host.room().placements?.byItem.get("c")).toEqual([
      expect.not.objectContaining({ paused: true }),
    ]);

    await host.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();

    expect([...(member.room().placements?.hideable ?? [])].sort()).toEqual([
      "a",
      "b",
    ]);
    expect(member.room().placements?.byItem.get("a")?.[0]).not.toHaveProperty(
      "paused",
    );
  });
});

describe("a room that is over", () => {
  it("shows no marks any more", async () => {
    const [host, member] = await three();
    await member.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    await world.serverFor("host").closeRoom(ROOM_ID);
    await settle();

    expect(member.room()).toMatchObject({ phase: "stopped", pauses: null });
    expect(host.room().phase).toBe("stopped");
  });
});

describe("a device that does not follow the handoffs", () => {
  it("follows no pause marks either", async () => {
    const plain = device("host", ["a"], { handoffs: undefined });
    await settle();

    expect(plain.room()).not.toHaveProperty("pauses");
    expect(world.calls).not.toContain("host watchPauses");
  });
});

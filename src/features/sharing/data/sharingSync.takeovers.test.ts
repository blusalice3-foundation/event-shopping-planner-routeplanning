/**
 * Taking over the route of a member who is marked as paused (protocol 5.12;
 * SHR-TAKE-007 to 027): the records a device writes, what it does to its own
 * execute list, what it tidies up, what it tells, and what the device of the
 * member who was paused asks and does. The server is the in-memory fake.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  countingRandom,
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
import {
  handoffIdOf,
  type HandoffDocument,
  type RoomHandoffView,
} from "../domain/handoffs";
import { SharingServerError } from "../domain/serverErrors";
import { takeableItems } from "../domain/takeovers";
import {
  closeRoom,
  leaveRoom,
  removeMember,
  type RoomServiceContext,
} from "./roomService";
import { HANDOFF_PURCHASE_SETTLE_MS } from "./sharingHandoffSync";
import { SHARED_SEND_DELAY_MS } from "./sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "./sharingSync";

const DAY = SHARED_DAY;

const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
  shoppingItem("d", { number: "03a" }),
];

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};

beforeEach(() => {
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
const viewOf = (target: SyncDevice): RoomHandoffView => {
  const view = target.room().handoffs;
  if (!view) throw new Error("no handoffs are shown");
  return view;
};
const listOf = (target: SyncDevice): readonly string[] =>
  target.source().executeModeItems[DAY] ?? [];
const serverHandoff = (
  holderUid: string,
  itemId: string,
): HandoffDocument | undefined =>
  world.handoffs.get(ROOM_ID)?.get(handoffIdOf(holderUid, itemId));
const textsOf = (target: SyncDevice): string[] =>
  target.sync
    .getState()
    .notices.filter((notice) => notice.roomId === ROOM_ID)
    .map((notice) => notice.text);
const about = (target: SyncDevice, part: RegExp): string[] =>
  textsOf(target).filter((text) => part.test(text));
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
/** The host holds `a` and `b`, the member `c`; the host is marked as paused. */
const paused = async (
  third: string[] = [],
): Promise<[SyncDevice, SyncDevice, SyncDevice]> => {
  const devices: [SyncDevice, SyncDevice, SyncDevice] = [
    device("host", ["a", "b"]),
    device("member", ["c"]),
    device("third", third),
  ];
  await settle();
  await devices[2].sync.setPause(ROOM_ID, "host", DAY);
  await settle();
  return devices;
};

describe("what is left of a paused member's list", () => {
  it("is counted on every device, without the items that are dealt with", async () => {
    const [host, member, third] = await paused();

    for (const target of [host, member, third])
      expect(viewOf(target).paused).toEqual([
        { memberUid: "host", dayKey: DAY, left: 2, untaken: 2 },
      ]);
    expect(member.sync.remainingOf(ROOM_ID, "host", DAY)).toMatchObject({
      left: ["a", "b"],
      untaken: ["a", "b"],
    });

    host.edit("a", { purchaseStatus: "Purchased" });
    await settle();

    for (const target of [host, member, third])
      expect(viewOf(target).paused).toEqual([
        { memberUid: "host", dayKey: DAY, left: 1, untaken: 1 },
      ]);
  });

  it("is not counted once the mark is taken off", async () => {
    const [host, member] = await paused();

    await host.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();

    expect(viewOf(member).paused).toEqual([]);
    // What is left can still be asked for (the question before a mark).
    expect(member.sync.remainingOf(ROOM_ID, "host", DAY)?.left).toEqual([
      "a",
      "b",
    ]);
  });

  it("is not known while the server cannot be reached", async () => {
    const [, member] = await paused();
    offline();
    await settle();

    expect(member.sync.remainingOf(ROOM_ID, "host", DAY)).toBeNull();
    expect(viewOf(member).paused).toEqual([]);
  });
});

describe("taking a paused member's items over", () => {
  it("writes the records, and puts the items into the taker's own list", async () => {
    const [host, member, third] = await paused();

    const outcome = await member.sync.takeOver(ROOM_ID, "host", DAY, [
      "a",
      "b",
    ]);
    await settle();

    expect(outcome).toMatchObject({ changed: null, placed: true });
    expect(outcome.taken.map((handoff) => handoff.itemId)).toEqual(["a", "b"]);
    for (const itemId of ["a", "b"])
      expect(serverHandoff("host", itemId)).toMatchObject({
        kind: "takeover",
        status: "accepted",
        holderUid: "host",
        takerUid: "member",
        createdByUid: "member",
        respondedByUid: "member",
        holderKept: false,
        rowVersion: 1,
      });
    expect([...listOf(member)].sort()).toEqual(["a", "b", "c"]);
    // The holder's list is not touched: the holder is asked once back.
    expect(listOf(host)).toEqual(["a", "b"]);
    // The items are held in trust, as received ones are.
    expect(
      viewOf(member)
        .entrusted.map((handoff) => handoff.itemId)
        .sort(),
    ).toEqual(["a", "b"]);
    for (const target of [host, member, third])
      expect(viewOf(target).paused).toEqual([
        { memberUid: "host", dayKey: DAY, left: 2, untaken: 0 },
      ]);
  });

  it("puts the items into the order that was asked for (design 20.6)", async () => {
    const devices: [SyncDevice, SyncDevice, SyncDevice] = [
      device("host", ["a", "b"]),
      device("member", ["c", "d"]),
      device("third", []),
    ];
    const [, member, third] = devices;
    await settle();
    await third.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    const outcome = await member.sync.takeOver(
      ROOM_ID,
      "host",
      DAY,
      ["a", "b"],
      { order: ["d", "a", "c", "b"], groups: ["d"] },
    );
    await settle();

    expect(outcome).toMatchObject({ placed: true, ordered: true });
    expect(listOf(member)).toEqual(["d", "a", "c", "b"]);

    // Without an order: after the last item of the hall, as before.
    await member.sync.giveBackTakeovers(ROOM_ID, [
      handoffIdOf("host", "a"),
      handoffIdOf("host", "b"),
    ]);
    await settle();
    expect(listOf(member)).toEqual(["d", "c"]);
    const plain = await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();
    expect(plain).toMatchObject({ placed: true, ordered: false });
    expect(listOf(member)).toEqual(["d", "c", "a"]);
  });

  it("tells the others once, with what is still left", async () => {
    const [host, member, third] = await paused();

    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();

    expect(about(third, /引き継ぎました/)).toHaveLength(1);
    expect(about(third, /引き継ぎました/)[0]).toMatch(
      /残り1件を引き継ぎました。引き継がれていない残りは、あと1件です。$/,
    );
    expect(about(host, /引き継ぎました/)[0]).toMatch(
      /^.+が、あなたの.+残り1件/,
    );
    // Whoever took them over: the screen shows it, and the panel keeps it
    // without saying it on the screen (SHR-DEC-241).
    expect(
      member.sync
        .getState()
        .notices.filter((notice) => /引き継ぎました/.test(notice.text)),
    ).toMatchObject([
      {
        announce: false,
        own: true,
        text: `あなたが、ホストさんの${DAY}の残り1件を引き継ぎました。引き継がれていない残りは、あと1件です。`,
      },
    ]);
  });

  it("takes nothing when somebody was first with one of the items", async () => {
    const [, member, third] = await paused();
    await third.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    // The member's device has not heard of it yet.

    const outcome = await member.sync.takeOver(ROOM_ID, "host", DAY, [
      "a",
      "b",
    ]);
    await settle();

    expect(outcome).toEqual({
      taken: [],
      changed: { paused: true },
      placed: false,
      ordered: false,
    });
    expect(serverHandoff("host", "a")).toMatchObject({ takerUid: "third" });
    expect(serverHandoff("host", "b")).toBeUndefined();
    expect(listOf(member)).toEqual(["c"]);
    // What can still be taken is shown from what the server holds now.
    const left = member.sync.remainingOf(ROOM_ID, "host", DAY);
    expect(left && takeableItems(left, "member")).toEqual(["b"]);
  });

  it("takes nothing once the mark is taken off", async () => {
    const [host, member] = await paused();
    await host.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();

    expect(await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"])).toEqual({
      taken: [],
      changed: { paused: false },
      placed: false,
      ordered: false,
    });
    expect(serverHandoff("host", "a")).toBeUndefined();
  });

  it("is not made while the server cannot be reached, nor kept for later", async () => {
    const [, member] = await paused();
    offline();
    await settle();

    const error = await refusal(
      member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]),
    );

    expect(error.code).toBe("network");
    expect(member.outbox()).toEqual([]);
    expect(listOf(member)).toEqual(["c"]);
  });

  it("is refused for one's own list", async () => {
    const [host] = await paused();

    const error = await refusal(
      host.sync.takeOver(ROOM_ID, "host", DAY, ["a"]),
    );

    expect(error.code).toBe("invalid_request");
  });

  it("leaves an item with an open offer to its parties, and accepts an offer it can answer", async () => {
    const [host, member, third] = await paused();
    // The host had offered `a` to the third member before.
    await host.sync.proposeHandoff(ROOM_ID, {
      kind: "give",
      itemId: "a",
      dayKey: DAY,
      takerUid: "third",
    });
    await settle();

    const seenByMember = member.sync.remainingOf(ROOM_ID, "host", DAY);
    const seenByThird = third.sync.remainingOf(ROOM_ID, "host", DAY);
    expect(seenByMember && takeableItems(seenByMember, "member")).toEqual([
      "b",
    ]);
    expect(seenByThird && takeableItems(seenByThird, "third")).toEqual([
      "a",
      "b",
    ]);
    // Asked for all the same, nothing is taken.
    expect(
      await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]),
    ).toMatchObject({ taken: [], changed: { paused: true } });

    const outcome = await third.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();

    expect(outcome.changed).toBeNull();
    // The offer is accepted as it is: an ordinary handoff.
    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "give",
      status: "accepted",
      respondedByUid: "third",
    });
    expect(serverHandoff("host", "b")).toMatchObject({ kind: "takeover" });
    expect([...listOf(third)].sort()).toEqual(["a", "b"]);
  });

  it("makes this account's own open offer to take a takeover once the holder is paused", async () => {
    const [host, member, third] = [
      device("host", ["a", "b"]),
      device("member", ["c"]),
      device("third", []),
    ];
    await settle();
    await member.sync.proposeHandoff(ROOM_ID, {
      kind: "take",
      itemId: "a",
      dayKey: DAY,
      holderUid: "host",
    });
    await settle();
    expect(listOf(member)).toEqual(["c", "a"]);

    await third.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "takeover",
      status: "accepted",
      takerUid: "member",
      respondedByUid: "member",
      rowVersion: 2,
    });
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(listOf(host)).toEqual(["a", "b"]);
    expect(about(member, /返事を待たずに引き継ぎました/)).toHaveLength(1);
    expect(viewOf(host).incoming).toEqual([]);
  });
});

describe("what was taken over", () => {
  it("is dealt with whoever changes the purchase state", async () => {
    const [host, member] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();

    // The holder is back and buys `a` themselves.
    host.edit("a", { purchaseStatus: "Purchased" });
    await settle();
    await clock.settle(HANDOFF_PURCHASE_SETTLE_MS + 1_000);
    await settle();

    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "takeover",
      status: "done",
    });
    expect(serverHandoff("host", "b")).toMatchObject({ status: "accepted" });
    expect(viewOf(member).entrusted.map((handoff) => handoff.itemId)).toEqual([
      "b",
    ]);
    // It stays in the list of whoever took it over.
    expect([...listOf(member)].sort()).toEqual(["a", "b", "c"]);
  });

  it("ends the handoff the paused member held the item by", async () => {
    const [host, member, third] = [
      device("host", ["a", "b"]),
      device("member", ["c"]),
      device("third", ["d"]),
    ];
    await settle();
    // The third member hands `d` to the host, who then is marked as paused.
    await third.sync.proposeHandoff(ROOM_ID, {
      kind: "give",
      itemId: "d",
      dayKey: DAY,
      takerUid: "host",
    });
    await settle();
    await host.sync.answerHandoff(ROOM_ID, handoffIdOf("third", "d"), "accept");
    await settle();
    expect(listOf(host)).toContain("d");
    await third.sync.setPause(ROOM_ID, "host", DAY);
    await settle();

    await member.sync.takeOver(ROOM_ID, "host", DAY, ["d"]);
    await settle();

    expect(serverHandoff("host", "d")).toMatchObject({
      kind: "takeover",
      status: "accepted",
      takerUid: "member",
    });
    expect(serverHandoff("third", "d")).toMatchObject({
      kind: "give",
      status: "done",
    });
    expect(viewOf(host).entrusted).toEqual([]);
  });

  it("is given back: the record ends, the item leaves the list, and it can be taken again", async () => {
    const [host, member, third] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();

    const outcome = await member.sync.giveBackTakeovers(ROOM_ID, [
      handoffIdOf("host", "a"),
    ]);
    await settle();

    expect(outcome.failed).toEqual([]);
    expect(outcome.returned.map((handoff) => handoff.itemId)).toEqual(["a"]);
    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "takeover",
      status: "cancelled",
      respondedByUid: null,
      rowVersion: 2,
    });
    expect([...listOf(member)].sort()).toEqual(["b", "c"]);
    expect(viewOf(third).paused).toEqual([
      { memberUid: "host", dayKey: DAY, left: 2, untaken: 1 },
    ]);
    expect(about(third, /返しました/)).toHaveLength(1);
    expect(about(host, /返しました/)[0]).toMatch(/あなたの/);
    expect(
      member.sync
        .getState()
        .notices.filter((notice) => /返しました/.test(notice.text)),
    ).toMatchObject([
      {
        announce: false,
        own: true,
        text: `あなたが、ホストさんの${DAY}の分を1件返しました。ホストさんの、引き継がれていない残りは、1件です。`,
      },
    ]);

    await third.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();

    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      takerUid: "third",
      createdByUid: "third",
      rowVersion: 3,
    });
    expect(listOf(third)).toEqual(["a"]);
  });

  it("is given back with the list in the order it had before (SHR-DEC-222)", async () => {
    const devices: [SyncDevice, SyncDevice, SyncDevice] = [
      device("host", ["a", "b"]),
      device("member", ["c", "d"]),
      device("third", []),
    ];
    const [, member, third] = devices;
    await settle();
    await third.sync.setPause(ROOM_ID, "host", DAY);
    await settle();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"], {
      order: ["d", "a", "c", "b"],
      groups: ["d"],
    });
    await settle();
    expect(listOf(member)).toEqual(["d", "a", "c", "b"]);

    const outcome = await member.sync.giveBackTakeovers(
      ROOM_ID,
      [handoffIdOf("host", "a"), handoffIdOf("host", "b")],
      { dayKey: DAY, order: ["c", "d"] },
    );
    await settle();

    expect(outcome.failed).toEqual([]);
    expect(listOf(member)).toEqual(["c", "d"]);
  });

  it("stays in the list when it is given back, if the list held it before", async () => {
    const devices: [SyncDevice, SyncDevice, SyncDevice] = [
      device("host", ["a", "b"]),
      // The member goes for `a` as well.
      device("member", ["c", "a"]),
      device("third", []),
    ];
    const [, member, third] = devices;
    await settle();
    await third.sync.setPause(ROOM_ID, "host", DAY);
    await settle();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();
    expect(listOf(member)).toEqual(["c", "a", "b"]);

    await member.sync.giveBackTakeovers(ROOM_ID, [
      handoffIdOf("host", "a"),
      handoffIdOf("host", "b"),
    ]);
    await settle();

    expect(listOf(member)).toEqual(["c", "a"]);
  });

  it("can be given back after the mark is taken off, and not by anyone else", async () => {
    const [host, member, third] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();
    await host.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();

    const error = await refusal(
      third.sync.giveBackTakeovers(ROOM_ID, [handoffIdOf("host", "a")]),
    );
    expect(error.code).toBe("not_authorized");
    expect(serverHandoff("host", "a")).toMatchObject({ status: "accepted" });

    await member.sync.giveBackTakeovers(ROOM_ID, [handoffIdOf("host", "a")]);
    await settle();

    expect(serverHandoff("host", "a")).toMatchObject({ status: "cancelled" });
    expect(listOf(member)).toEqual(["c"]);
  });
});

describe("the member whose items were taken over", () => {
  const ids = [handoffIdOf("host", "a"), handoffIdOf("host", "b")];
  const unanswered = (target: SyncDevice): string[] =>
    viewOf(target)
      .unanswered.map((handoff) => handoff.itemId)
      .sort();

  it("is asked about them on its own device only (SHR-TAKE-020)", async () => {
    const [host, member, third] = await paused();
    expect(unanswered(host)).toEqual([]);

    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();

    expect(unanswered(host)).toEqual(["a", "b"]);
    expect(unanswered(member)).toEqual([]);
    expect(unanswered(third)).toEqual([]);
    // Nothing of the holder's list changes before the answer.
    expect(listOf(host)).toEqual(["a", "b"]);
  });

  it("takes them out of its own list with the answer; the records stand", async () => {
    const [host, member] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();

    const outcome = await host.sync.answerTakenOver(ROOM_ID, ids, "release");
    await settle();

    expect([...outcome.answered].sort()).toEqual([...ids].sort());
    expect(outcome.later).toEqual([]);
    expect(listOf(host)).toEqual([]);
    expect(unanswered(host)).toEqual([]);
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      holderKept: false,
      rowVersion: 1,
    });
    expect([...listOf(member)].sort()).toEqual(["a", "b", "c"]);
  });

  it("keeps them with the other answer, and whoever took them over is told once", async () => {
    const [host, member, third] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();

    await host.sync.answerTakenOver(ROOM_ID, ids, "keep");
    await settle();

    expect(listOf(host)).toEqual(["a", "b"]);
    expect(unanswered(host)).toEqual([]);
    for (const itemId of ["a", "b"])
      expect(serverHandoff("host", itemId)).toMatchObject({
        status: "accepted",
        holderKept: true,
        rowVersion: 2,
      });
    expect(about(member, /自分の実行リストにも残しました/)).toHaveLength(1);
    expect(about(member, /自分の実行リストにも残しました/)[0]).toMatch(/2件/);
    expect(about(third, /自分の実行リストにも残しました/)).toEqual([]);
    // The taker's list is as it was: the item is not put in a second time.
    expect([...listOf(member)].sort()).toEqual(["a", "b", "c"]);
  });

  // SHR-DEC-202: the answer of one device is not the answer of another.
  it("is asked on a second device of the account although the first kept them", async () => {
    const [host, member] = await paused();
    const second = device("host", ["a", "b"]);
    await settle();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();
    expect(unanswered(second)).toEqual(["a", "b"]);

    await host.sync.answerTakenOver(ROOM_ID, ids, "keep");
    await settle();

    expect(serverHandoff("host", "a")).toMatchObject({ holderKept: true });
    expect(unanswered(host)).toEqual([]);
    expect(unanswered(second)).toEqual(["a", "b"]);

    await second.sync.answerTakenOver(ROOM_ID, ids, "release");
    await settle();

    expect(unanswered(second)).toEqual([]);
    expect(listOf(second)).toEqual([]);
    expect(unanswered(host)).toEqual([]);
  });

  // SHR-DEC-243: what a paused member handed over is left out of their line.
  it("names what the paused member handed over, while the mark stands", async () => {
    const [host, member, third] = await paused();
    const handed = (target: SyncDevice): string[] => [
      ...(viewOf(target).takenOver.get("host") ?? []),
    ];

    await host.sync.proposeHandoff(ROOM_ID, {
      kind: "give",
      itemId: "b",
      dayKey: DAY,
      takerUid: "member",
    });
    await settle();
    expect(handed(third)).toEqual([]);
    await member.sync.answerHandoff(
      ROOM_ID,
      handoffIdOf("host", "b"),
      "accept",
    );
    await settle();
    expect(handed(third)).toEqual(["b"]);

    await third.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();
    expect(handed(third)).toEqual([]);
  });

  it("records the answer although the server cannot be told that the items are kept", async () => {
    const [host, member] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();
    expect(unanswered(host)).toEqual(["a"]);
    offline();
    await settle();

    const outcome = await host.sync.answerTakenOver(
      ROOM_ID,
      [handoffIdOf("host", "a")],
      "keep",
    );

    expect(outcome.answered).toEqual([handoffIdOf("host", "a")]);
    expect(serverHandoff("host", "a")).toMatchObject({ holderKept: false });
    expect(listOf(host)).toEqual(["a", "b"]);
  });

  it("is asked again about what is taken over after the answer", async () => {
    const [host, member, third] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();
    await host.sync.answerTakenOver(
      ROOM_ID,
      [handoffIdOf("host", "a")],
      "release",
    );
    await settle();
    expect(unanswered(host)).toEqual([]);

    await third.sync.takeOver(ROOM_ID, "host", DAY, ["b"]);
    await settle();

    expect(unanswered(host)).toEqual(["b"]);
  });

  // SHR-TAKE-021.
  it("gets an item back into its list when it is given back, once the mark is off", async () => {
    const [host, member, third] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();
    await host.sync.answerTakenOver(ROOM_ID, ids, "release");
    await settle();
    expect(listOf(host)).toEqual([]);

    await member.sync.giveBackTakeovers(ROOM_ID, [handoffIdOf("host", "a")]);
    await settle();

    // Still marked: what was given back is what is left, for anybody to take.
    expect(listOf(host)).toEqual([]);
    // (`b` left the holder's list with the answer: it is counted no longer.)
    expect(viewOf(third).paused).toEqual([
      { memberUid: "host", dayKey: DAY, left: 1, untaken: 1 },
    ]);
    expect(about(host, /入れ直しました/)).toEqual([]);

    await third.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();

    expect(listOf(host)).toEqual(["a"]);
    expect(about(host, /入れ直しました/)).toEqual([
      "返された1件を、あなたの実行リストへ入れ直しました。",
    ]);

    // Taken out by hand afterwards: it is not put in a second time.
    host.save((draft) => {
      draft.executeModeItems[host.room().eventName] = { [DAY]: [] };
    });
    await settle();
    expect(listOf(host)).toEqual([]);
  });

  it("gets it back at once when it is given back after the mark was taken off", async () => {
    const [host, member] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();
    await host.sync.answerTakenOver(
      ROOM_ID,
      [handoffIdOf("host", "a")],
      "release",
    );
    await host.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();
    expect(listOf(host)).toEqual(["b"]);

    await member.sync.giveBackTakeovers(ROOM_ID, [handoffIdOf("host", "a")]);
    await settle();

    expect([...listOf(host)].sort()).toEqual(["a", "b"]);
    expect(about(host, /入れ直しました/)).toHaveLength(1);
  });

  it("says nothing when its list still holds what is given back", async () => {
    const [host, member] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();
    await host.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();

    await member.sync.giveBackTakeovers(ROOM_ID, [handoffIdOf("host", "a")]);
    await settle();

    expect(listOf(host)).toEqual(["a", "b"]);
    expect(about(host, /入れ直しました/)).toEqual([]);
    expect(unanswered(host)).toEqual([]);
  });
});

describe("an item that was taken over and is taken out of the list by hand", () => {
  const dropped = (target: SyncDevice): string[] =>
    viewOf(target)
      .dropped.map((handoff) => handoff.itemId)
      .sort();
  const taken = async (): Promise<[SyncDevice, SyncDevice, SyncDevice]> => {
    const devices = await paused();
    await devices[1].sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();
    return devices;
  };
  const setList = (target: SyncDevice, list: string[]): void =>
    target.save((draft) => {
      draft.executeModeItems[target.room().eventName] = { [DAY]: list };
    });

  // SHR-TAKE-018.
  it("is named for the question, on the device of whoever took it over only", async () => {
    const [host, member, third] = await taken();
    expect(listOf(member)).toEqual(["c", "a", "b"]);
    expect(dropped(member)).toEqual([]);

    setList(member, ["c", "b"]);
    await settle();

    expect(dropped(member)).toEqual(["a"]);
    expect(dropped(host)).toEqual([]);
    expect(dropped(third)).toEqual([]);
    // Nothing is written before the answer.
    expect(serverHandoff("host", "a")).toMatchObject({ status: "accepted" });
  });

  it("goes back to its holder with the answer", async () => {
    const [, member, third] = await taken();
    setList(member, ["c", "b"]);
    await settle();

    await member.sync.giveBackTakeovers(ROOM_ID, [handoffIdOf("host", "a")]);
    await settle();

    expect(dropped(member)).toEqual([]);
    expect(listOf(member)).toEqual(["c", "b"]);
    expect(serverHandoff("host", "a")).toMatchObject({ status: "cancelled" });
    expect(viewOf(third).paused).toEqual([
      { memberUid: "host", dayKey: DAY, left: 2, untaken: 1 },
    ]);
  });

  it("comes into the list again, where it was, with the other answer", async () => {
    const [, member] = await taken();
    setList(member, ["b", "c"]);
    await settle();
    expect(dropped(member)).toEqual(["a"]);

    const whole = await member.sync.putBackTakeovers(ROOM_ID, [
      handoffIdOf("host", "a"),
    ]);
    await settle();

    expect(whole).toBe(true);
    expect(dropped(member)).toEqual([]);
    expect(listOf(member)).toEqual(["c", "a", "b"]);
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      rowVersion: 1,
    });
  });

  it("is named while the server is not reached as well, and not once it is dealt with", async () => {
    const [, member] = await taken();
    offline();
    await settle();
    setList(member, ["c", "b"]);
    await settle();
    expect(dropped(member)).toEqual(["a"]);

    member.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(HANDOFF_PURCHASE_SETTLE_MS + 1_000);

    expect(dropped(member)).toEqual([]);
  });

  it("is not named for what this session takes out itself", async () => {
    const [, member] = await taken();

    await member.sync.giveBackTakeovers(ROOM_ID, [
      handoffIdOf("host", "a"),
      handoffIdOf("host", "b"),
    ]);
    expect(dropped(member)).toEqual([]);
    await settle();

    expect(dropped(member)).toEqual([]);
    expect(listOf(member)).toEqual(["c"]);
  });

  it("tells the others once how many were given back (SHR-TAKE-022)", async () => {
    const [host, member, third] = await taken();

    await member.sync.giveBackTakeovers(ROOM_ID, [
      handoffIdOf("host", "a"),
      handoffIdOf("host", "b"),
    ]);
    await settle();

    expect(about(third, /返しました/)).toHaveLength(1);
    expect(about(third, /返しました/)[0]).toMatch(/2件返しました/);
    expect(about(host, /返しました/)[0]).toMatch(/2件返しました/);
  });
});

describe("what the member who is marked as paused does on their own device", () => {
  const activity = (target: SyncDevice): number =>
    viewOf(target).activity[DAY] ?? 0;

  // SHR-TAKE-005.
  it("is counted: a purchase state, the execute list, a step of a handoff", async () => {
    const [host, member] = await paused();
    expect(activity(host)).toBe(0);

    host.edit("a", { purchaseStatus: "Purchased" });
    await settle();
    expect(activity(host)).toBe(1);

    host.save((draft) => {
      draft.executeModeItems[host.room().eventName] = { [DAY]: ["b", "a"] };
    });
    await settle();
    expect(activity(host)).toBe(2);

    await host.sync.proposeHandoff(ROOM_ID, {
      kind: "give",
      itemId: "b",
      dayKey: DAY,
      takerUid: "member",
    });
    await settle();
    expect(activity(host)).toBe(3);
    // The others' devices count nothing.
    expect(activity(member)).toBe(0);
  });

  it("is not counted for what the device does to the list by itself", async () => {
    const [host, member] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();

    await host.sync.answerTakenOver(
      ROOM_ID,
      [handoffIdOf("host", "a"), handoffIdOf("host", "b")],
      "release",
    );
    await settle();

    expect(listOf(host)).toEqual([]);
    expect(activity(host)).toBe(0);
  });

  // SHR-DEC-245.
  it("is counted for an item of the day that is not in the execute list", async () => {
    const [host, member] = await paused();

    host.edit("d", { purchaseStatus: "Purchased" });
    await settle();

    expect(activity(host)).toBe(1);
    expect(activity(member)).toBe(0);
  });

  // SHR-DEC-234.
  it("is counted when the member takes over, and gives back, themselves", async () => {
    const [, member, third] = await paused();
    await third.sync.setPause(ROOM_ID, "member", DAY);
    await settle();
    expect(activity(member)).toBe(0);

    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();
    expect(activity(member)).toBe(1);

    await member.sync.giveBackTakeovers(ROOM_ID, [handoffIdOf("host", "a")]);
    await settle();
    expect(activity(member)).toBe(2);
  });

  it("starts anew with a mark that is set again, and ends with the mark", async () => {
    const [host, , third] = await paused();
    host.edit("a", { purchaseStatus: "Purchased" });
    await settle();
    expect(activity(host)).toBe(1);

    await third.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();
    expect(viewOf(host).activity).toEqual({});

    await third.sync.setPause(ROOM_ID, "host", DAY);
    await settle();
    expect(activity(host)).toBe(0);
  });
});

// SHR-TAKE-024：中断した人、引き継いだ人が、roomからいなくなったとき（退出、remove）と、roomの終了。
describe("a room that loses a member, or ends (SHR-TAKE-024)", () => {
  const contextOf = (uid: string): RoomServiceContext => ({
    server: world.serverFor(uid),
    uid,
    now: clock.now,
    random: countingRandom(),
  });
  const pauseIds = (): string[] =>
    [...(world.pauses.get(ROOM_ID)?.keys() ?? [])].sort();
  const handoffIds = (): string[] =>
    [...(world.handoffs.get(ROOM_ID)?.keys() ?? [])].sort();
  /** The member holds `c` and `d` and is marked as paused; the third member took both over. */
  const memberTakenOver = async (): Promise<
    [SyncDevice, SyncDevice, SyncDevice]
  > => {
    const devices: [SyncDevice, SyncDevice, SyncDevice] = [
      device("host", ["a"]),
      device("member", ["c", "d"]),
      device("third", ["b"]),
    ];
    await settle();
    await devices[2].sync.setPause(ROOM_ID, "member", DAY);
    await settle();
    await devices[2].sync.takeOver(ROOM_ID, "member", DAY, ["c", "d"]);
    await settle();
    return devices;
  };

  it.each(["leaves", "is taken out"] as const)(
    "keeps what was taken over in the taker's list when the paused member %s; the mark and the records go",
    async (way) => {
      const [host, , third] = await memberTakenOver();
      expect([...listOf(third)].sort()).toEqual(["b", "c", "d"]);
      expect(pauseIds()).toHaveLength(1);
      expect(handoffIds()).toEqual(["member_c", "member_d"]);

      if (way === "leaves") await leaveRoom(contextOf("member"), ROOM_ID);
      else await removeMember(contextOf("host"), ROOM_ID, "member");
      await settle();

      expect(pauseIds()).toEqual([]);
      expect(handoffIds()).toEqual([]);
      for (const target of [host, third]) {
        expect(target.room().pauses?.byMember.has("member")).toBe(false);
        expect(viewOf(target).paused).toEqual([]);
      }
      // The items stay where they are, as the device's own from now on.
      expect([...listOf(third)].sort()).toEqual(["b", "c", "d"]);
      expect(viewOf(third).entrusted).toEqual([]);
      // Nothing was taken out by hand: there is nothing to ask about.
      expect(viewOf(third).dropped).toEqual([]);
    },
  );

  it("lets the rest be taken over again when whoever took it over leaves", async () => {
    const [host, member, third] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();
    expect(third.sync.remainingOf(ROOM_ID, "host", DAY)?.untaken).toEqual([]);

    await leaveRoom(contextOf("member"), ROOM_ID);
    await settle();

    expect(handoffIds()).toEqual([]);
    // The mark of the host stands, and the list is the host's again.
    expect(pauseIds()).toHaveLength(1);
    const left = third.sync.remainingOf(ROOM_ID, "host", DAY);
    expect(left?.untaken).toEqual(["a", "b"]);
    expect(takeableItems(left!, "third")).toEqual(["a", "b"]);
    // The host's device has nothing to ask about any more.
    expect(viewOf(host).unanswered).toEqual([]);
    await third.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await settle();
    expect([...listOf(third)].sort()).toEqual(["a", "b"]);
  });

  it("keeps the mark that a member who left had set (SHR-DEC-203)", async () => {
    const [host, member] = await paused();
    // `paused` has the third member set the mark on the host.
    await leaveRoom(contextOf("third"), ROOM_ID);
    await settle();
    expect(pauseIds()).toHaveLength(1);
    for (const target of [host, member]) {
      const [mark] = target.room().pauses?.byMember.get("host") ?? [];
      expect(mark).toMatchObject({ dayKey: DAY, setByUid: "third" });
      // Who set it is no longer among the names.
      expect(target.room().pauses?.people.has("third")).toBe(false);
    }
    // It still works: the rest can be taken over, and the mark taken off.
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await member.sync.clearPause(ROOM_ID, "host", DAY);
    await settle();
    expect(host.room().pauses?.byMember.has("host")).toBe(false);
  });

  it("takes every mark and every record off the server when the room ends; the lists stay", async () => {
    const [, member, third] = await paused();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    await third.sync.setPause(ROOM_ID, "member", DAY);
    await settle();
    expect(pauseIds()).toHaveLength(2);

    await closeRoom(contextOf("host"), ROOM_ID);
    await settle();

    expect(pauseIds()).toEqual([]);
    expect(handoffIds()).toEqual([]);
    expect([...listOf(member)].sort()).toEqual(["a", "b", "c"]);
  });
});

/**
 * The handoffs of items between the members of a room (protocol 5.11;
 * SHR-HAND-001 to 018): the offers a device watches, what it writes, what it
 * does to its own execute list, and what it keeps for a start without a
 * connection. The server is the in-memory fake.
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
  serverFields,
} from "../../../test/sharingSyncHarness";
import {
  SHARED_DAY,
  sharedDayHostStores,
  sharedDayMemberStores,
} from "../../../test/sharingSharedDayFixtures";
import type { ShoppingItem } from "../../../types/item";
import {
  HANDOFF_DAY_NOT_SHARED_TEXT,
  HANDOFF_NOT_IN_LIST_TEXT,
  handoffIdOf,
  type HandoffDocument,
  type HandoffOffer,
  type RoomHandoffView,
} from "../domain/handoffs";
import { SharingServerError } from "../domain/serverErrors";
import {
  HANDOFF_GONE_WAIT_MS,
  HANDOFF_HOLD_CHECK_MS,
  HANDOFF_PURCHASE_SETTLE_MS,
  HANDOFF_RETRY_MS,
} from "./sharingHandoffSync";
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

/** A device that shares its routes and follows the handoffs of the room. */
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
    // With it the routes of every other member are followed.
    placements: createPlacementStores(),
    handoffs: {},
    ...extra,
  });
/** Everything sent, received and worked out. */
const settle = () =>
  clock.settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);
const viewOf = (target: SyncDevice): RoomHandoffView => {
  const view = target.room().handoffs;
  if (!view) throw new Error("no handoffs are shown");
  return view;
};
const idsOf = (handoffs: readonly HandoffDocument[]): string[] =>
  handoffs.map((handoff) => handoff.handoffId);
const listOf = (target: SyncDevice): readonly string[] =>
  target.source().executeModeItems[DAY] ?? [];
const serverHandoff = (
  holderUid: string,
  itemId: string,
): HandoffDocument | undefined =>
  world.handoffs.get(ROOM_ID)?.get(handoffIdOf(holderUid, itemId));
const calls = (call: string): number =>
  world.calls.filter((entry) => entry === call).length;
const offline = (): void => {
  world.down = () => new SharingServerError("network");
  world.staleListeners();
};
const give = (
  itemId: string,
  takerUid: string | null = "member",
): HandoffOffer => ({ kind: "give", itemId, dayKey: DAY, takerUid });
const take = (itemId: string, holderUid = "host"): HandoffOffer => ({
  kind: "take",
  itemId,
  dayKey: DAY,
  holderUid,
});
/** The error a step was refused with. */
const refusal = async (work: Promise<unknown>): Promise<SharingServerError> => {
  const error: unknown = await work.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof SharingServerError))
    throw new Error("the step was not refused");
  return error;
};
/** The host, the member and the third member, with `a` in the host's list. */
const three = async (): Promise<[SyncDevice, SyncDevice, SyncDevice]> => {
  const devices: [SyncDevice, SyncDevice, SyncDevice] = [
    device("host", ["a", "b"]),
    device("member", ["c"]),
    device("third", []),
  ];
  await settle();
  return devices;
};
const A_ID = handoffIdOf("host", "a");

describe("an offer to hand an item over", () => {
  it("is shown to whoever made it and to whoever can answer it", async () => {
    const [host, member, third] = await three();

    const written = await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();

    expect(written).toMatchObject({
      handoffId: A_ID,
      status: "open",
      holderUid: "host",
      takerUid: "member",
      rowVersion: 1,
    });
    expect(serverHandoff("host", "a")?.status).toBe("open");
    expect(idsOf(viewOf(host).outgoing)).toEqual([A_ID]);
    expect(viewOf(host).incoming).toEqual([]);
    expect(idsOf(viewOf(member).incoming)).toEqual([A_ID]);
    // Not for the third member to answer; the item is marked for everyone.
    expect(viewOf(third).incoming).toEqual([]);
    expect(idsOf(viewOf(third).openByItem.get("a") ?? [])).toEqual([A_ID]);
    expect(viewOf(member).source).toBe("live");
    expect(viewOf(member).people.get("host")).toMatchObject({
      nickname: "ホスト",
    });
    // Nothing moves while the offer is open, and nothing waits in the outbox.
    expect([host, member, third].flatMap((each) => each.handoffMoves)).toEqual(
      [],
    );
    expect(host.outbox()).toEqual([]);
  });

  it("moves the item from the holder's list to the list of whoever accepted", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();

    const accepted = await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();

    expect(accepted).toMatchObject({ status: "accepted", rowVersion: 2 });
    expect(member.handoffMoves).toEqual([
      { dayKey: DAY, itemId: "a", move: "add" },
    ]);
    expect(host.handoffMoves).toEqual([
      { dayKey: DAY, itemId: "a", move: "remove" },
    ]);
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(listOf(host)).toEqual(["b"]);
    // The item waits with whoever received it until it is dealt with.
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    expect(viewOf(host).entrusted).toEqual([]);
    expect(viewOf(member).incoming).toEqual([]);
    expect(viewOf(host).outgoing).toEqual([]);
    // The item's own document is not touched by a handoff.
    expect(world.items.get(ROOM_ID)?.get("a")?.rowVersion).toBe(1);
  });

  it("is over once whoever received the item has dealt with it", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();

    await member.sync.answerHandoff(ROOM_ID, A_ID, "done");
    await settle();

    expect(serverHandoff("host", "a")).toMatchObject({
      status: "done",
      rowVersion: 3,
    });
    expect(viewOf(member).entrusted).toEqual([]);
    // Each side changed its list once, when the offer was accepted.
    expect(member.handoffMoves).toHaveLength(1);
    expect(host.handoffMoves).toHaveLength(1);
    expect(listOf(member)).toEqual(["c", "a"]);
  });

  it("changes no list when it is declined or cancelled", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    await member.sync.answerHandoff(ROOM_ID, A_ID, "decline");
    await settle();
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "declined",
      respondedByUid: "member",
    });

    // The same document is opened again for the next offer.
    await host.sync.proposeHandoff(ROOM_ID, give("a", "third"));
    await settle();
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "open",
      takerUid: "third",
      rowVersion: 3,
    });
    await host.sync.answerHandoff(ROOM_ID, A_ID, "cancel");
    await settle();

    expect(serverHandoff("host", "a")?.status).toBe("cancelled");
    expect(host.handoffMoves).toEqual([]);
    expect(member.handoffMoves).toEqual([]);
    expect(listOf(host)).toEqual(["a", "b"]);
    expect(viewOf(host).outgoing).toEqual([]);
    expect(viewOf(member).incoming).toEqual([]);
  });
});

describe("an offer to take an item over", () => {
  it("puts the item into the taker's list at once, and takes it out of the holder's on acceptance", async () => {
    const [host, member] = await three();

    await member.sync.proposeHandoff(ROOM_ID, take("a"));
    await settle();

    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "take",
      status: "open",
      takerUid: "member",
      createdByUid: "member",
    });
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(listOf(host)).toEqual(["a", "b"]);
    expect(idsOf(viewOf(host).incoming)).toEqual([A_ID]);
    expect(idsOf(viewOf(member).outgoing)).toEqual([A_ID]);

    await host.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();

    expect(listOf(host)).toEqual(["b"]);
    expect(member.handoffMoves).toHaveLength(1);
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
  });

  it("leaves the holder's list alone when the holder declines", async () => {
    const [host, member] = await three();
    await member.sync.proposeHandoff(ROOM_ID, take("a"));
    await settle();

    await host.sync.answerHandoff(ROOM_ID, A_ID, "decline");
    await settle();

    expect(listOf(host)).toEqual(["a", "b"]);
    expect(host.handoffMoves).toEqual([]);
    // What the taker put into its own list stays the taker's to remove.
    expect(listOf(member)).toEqual(["c", "a"]);
  });
});

describe("an offer to anyone", () => {
  it("goes to whoever accepts first; the other one's list stays as it is", async () => {
    const [host, member, third] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a", null));
    await settle();
    expect(idsOf(viewOf(member).incoming)).toEqual([A_ID]);
    expect(idsOf(viewOf(third).incoming)).toEqual([A_ID]);

    const first = member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    const second = refusal(third.sync.answerHandoff(ROOM_ID, A_ID, "accept"));
    await first;
    const error = await second;
    await settle();

    expect(error.code).toBe("handoff_already_settled");
    expect(error).toMatchObject({
      handoff: { status: "accepted", respondedByUid: "member" },
    });
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      respondedByUid: "member",
      takerUid: null,
    });
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(listOf(third)).toEqual([]);
    expect(third.handoffMoves).toEqual([]);
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    expect(viewOf(third).entrusted).toEqual([]);
  });

  it("reads the document after a refusal of the rules to tell what happened", async () => {
    const [host, member, third] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a", null));
    await settle();
    // The member's acceptance reaches the server while the third member's
    // device still shows the offer as open; the rules refuse the late write.
    world.holdListeners();
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    world.failNext("changeHandoff", new SharingServerError("not_authorized"), {
      sent: true,
    });

    const error = await refusal(
      third.sync.answerHandoff(ROOM_ID, A_ID, "accept"),
    );
    world.releaseListeners();
    await settle();

    expect(error.code).toBe("handoff_already_settled");
    expect(calls("third getHandoff")).toBe(1);
    expect(third.handoffMoves).toEqual([]);
  });

  it("says that the offer is gone when the document was deleted meanwhile", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    world.holdListeners();
    await world.serverFor("host").deleteHandoffs(ROOM_ID, [A_ID]);

    const error = await refusal(
      member.sync.answerHandoff(ROOM_ID, A_ID, "accept"),
    );
    world.releaseListeners();
    await settle();

    expect(error.code).toBe("handoff_target_gone");
    expect(member.handoffMoves).toEqual([]);
    expect(member.room().handoffs?.incoming).toEqual([]);
  });

  it("keeps a refusal the document does not explain as it came", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    world.failNext("changeHandoff", new SharingServerError("not_authorized"), {
      sent: true,
    });

    const error = await refusal(
      member.sync.answerHandoff(ROOM_ID, A_ID, "accept"),
    );

    expect(error.code).toBe("not_authorized");
    expect(serverHandoff("host", "a")?.status).toBe("open");
  });
});

describe("what is checked before an offer is written", () => {
  it("refuses a second offer while one is open or not dealt with", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();

    const open = await refusal(
      host.sync.proposeHandoff(ROOM_ID, give("a", "third")),
    );
    expect(open.code).toBe("handoff_already_settled");
    expect(open).toMatchObject({ handoff: { status: "open" } });
    const taking = await refusal(
      member.sync.proposeHandoff(ROOM_ID, take("a")),
    );
    expect(taking.code).toBe("handoff_already_settled");

    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    // The member holds the item now; the host's document is not dealt with.
    const accepted = await refusal(
      world
        .serverFor("host")
        .proposeHandoff(ROOM_ID, "host", give("a"))
        .then((result) => {
          if (result.outcome !== "written")
            throw new SharingServerError("handoff_already_settled");
        }),
    );
    expect(accepted.code).toBe("handoff_already_settled");
    expect(serverHandoff("host", "a")?.rowVersion).toBe(2);
  });

  it("asks for the item to be in the list of whoever gives it", async () => {
    const [host, member] = await three();

    // Not in the host's own list.
    const own = await refusal(host.sync.proposeHandoff(ROOM_ID, give("c")));
    expect(own).toMatchObject({
      code: "invalid_request",
      message: HANDOFF_NOT_IN_LIST_TEXT,
    });
    // Not in the list the member watches of the host.
    const theirs = await refusal(
      member.sync.proposeHandoff(ROOM_ID, take("d")),
    );
    expect(theirs.message).toBe(HANDOFF_NOT_IN_LIST_TEXT);
    expect(world.handoffs.get(ROOM_ID)?.size ?? 0).toBe(0);
    expect(calls("host proposeHandoff")).toBe(0);
    expect(calls("member proposeHandoff")).toBe(0);
  });

  it("asks for a day the room's settings name", async () => {
    const [host] = await three();
    const error = await refusal(
      host.sync.proposeHandoff(ROOM_ID, { ...give("a"), dayKey: "9日目" }),
    );
    expect(error).toMatchObject({
      code: "invalid_request",
      message: HANDOFF_DAY_NOT_SHARED_TEXT,
    });
  });

  it("says that the other side is gone when it is no member, or the item is not there", async () => {
    const [host] = await three();
    const stranger = await refusal(
      host.sync.proposeHandoff(ROOM_ID, give("a", "stranger")),
    );
    expect(stranger.code).toBe("handoff_target_gone");
    const missing = await refusal(
      host.sync.proposeHandoff(ROOM_ID, give("missing")),
    );
    expect(missing.code).toBe("handoff_target_gone");
    expect(calls("host proposeHandoff")).toBe(0);
  });

  it("finds out that the other side left when the rules refuse the offer", async () => {
    const [host] = await three();
    // The member leaves; the host's device has not heard of it yet.
    world.holdListeners();
    const room = world.rooms.get(ROOM_ID);
    if (!room) throw new Error("no room");
    world.rooms.set(ROOM_ID, {
      ...room,
      memberUids: room.memberUids.filter((uid) => uid !== "member"),
    });

    const error = await refusal(host.sync.proposeHandoff(ROOM_ID, give("a")));

    expect(error.code).toBe("handoff_target_gone");
    expect(serverHandoff("host", "a")).toBeUndefined();
    world.releaseListeners();
  });
});

describe("without a connection", () => {
  it("refuses every step with the reason, and keeps nothing to send later", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    const writes = world.calls.length;

    offline();
    await clock.settle(1_000);
    const proposed = await refusal(
      host.sync.proposeHandoff(ROOM_ID, give("b")),
    );
    const answered = await refusal(
      member.sync.answerHandoff(ROOM_ID, A_ID, "accept"),
    );

    expect(proposed).toMatchObject({ code: "network", notApplied: true });
    expect(answered).toMatchObject({ code: "network", notApplied: true });
    expect(
      world.calls.slice(writes).filter((call) => /Handoff/.test(call)),
    ).toEqual([]);
    expect(host.outbox()).toEqual([]);
    expect(member.outbox()).toEqual([]);
    // The offers stay on the screens as they were last received.
    expect(viewOf(member)).toMatchObject({ source: "kept" });
    expect(idsOf(viewOf(member).incoming)).toEqual([A_ID]);
    expect(idsOf(viewOf(host).outgoing)).toEqual([A_ID]);

    world.down = null;
    host.hint("online");
    member.hint("online");
    await clock.settle(60_000);
    expect(viewOf(member).source).toBe("live");
    expect(serverHandoff("host", "b")).toBeUndefined();
    expect(serverHandoff("host", "a")?.status).toBe("open");
  });

  it("answers for a room that is not followed", async () => {
    const [host] = await three();
    const error = await refusal(
      host.sync.proposeHandoff("another-room", give("a")),
    );
    expect(error).toMatchObject({ code: "network", notApplied: true });
  });
});

describe("what a device keeps about the handoffs (SHR-DEC-063)", () => {
  /** The same device after the app was opened again. */
  const reopened = (before: SyncDevice, uid: string): SyncDevice => {
    const source = before.source();
    const options: Partial<SyncDeviceOptions> = {
      items: before.items(),
      replicas: before.stored(),
      outbox: new Map(before.outboxStore),
      sharedStates: {
        maps: new Map(before.sharedStates.maps),
        routes: new Map(before.sharedStates.routes),
      },
      shared: {
        maps: { ...source.maps },
        consistency: source.consistency,
        executeModeItems: { ...source.executeModeItems },
      },
      handoffs: { records: before.handoffRecords },
    };
    before.sync.stop();
    return device(uid, [], options);
  };

  it("does not take an item out again that the holder put back", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    expect(listOf(host)).toEqual(["b"]);

    // The holder puts the item back into its own list.
    host.save((draft) => {
      draft.executeModeItems[host.room().eventName] = { [DAY]: ["b", "a"] };
    });
    await settle();
    expect(listOf(host)).toEqual(["b", "a"]);

    const again = reopened(host, "host");
    await settle();
    await clock.settle(HANDOFF_RETRY_MS * 3);

    expect(listOf(again)).toEqual(["b", "a"]);
    expect(again.handoffMoves).toEqual([]);
    // Nor once whoever received it has dealt with it.
    await member.sync.answerHandoff(ROOM_ID, A_ID, "done");
    await settle();
    expect(listOf(again)).toEqual(["b", "a"]);
  });

  it("shows the offers from the copy before the server answers, and writes and moves nothing from it", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    host.sync.stop();
    // Accepted while the holder's device was closed.
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();

    offline();
    const from = world.calls.length;
    const again = reopened(host, "host");
    await clock.settle(60_000);

    expect(viewOf(again)).toMatchObject({ source: "kept" });
    expect(idsOf(viewOf(again).outgoing)).toEqual([A_ID]);
    expect(listOf(again)).toEqual(["a", "b"]);
    expect(again.handoffMoves).toEqual([]);
    expect(
      world.calls.slice(from).filter((call) => /Handoff/.test(call)),
    ).toEqual([]);

    // Connected: the server's list replaces the copy, and the list follows.
    world.down = null;
    again.hint("online");
    await clock.settle(60_000);
    expect(viewOf(again).source).toBe("live");
    expect(viewOf(again).outgoing).toEqual([]);
    expect(listOf(again)).toEqual(["b"]);
  });

  it("is not shown to another account on the same device", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    const kept = member.handoffRecords.get(ROOM_ID) as { uid: string };
    expect(kept.uid).toBe("member");
    member.sync.stop();

    offline();
    const other = device("third", [], {
      handoffs: {
        records: new Map([[ROOM_ID, { ...kept, uid: "someone-else" }]]),
      },
    });
    await clock.settle(60_000);
    expect(other.room().handoffs).toBeNull();
  });

  it("is thrown away when the room has ended", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    expect(member.handoffRecords.has(ROOM_ID)).toBe(true);

    await world.serverFor("host").closeRoom(ROOM_ID);
    await settle();

    expect(member.room()).toMatchObject({ phase: "stopped", handoffs: null });
    expect(member.handoffRecords.has(ROOM_ID)).toBe(false);
    expect(host.handoffRecords.has(ROOM_ID)).toBe(false);
  });

  it("is written again only when its content changed", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    const kept = member.handoffRecords.get(ROOM_ID);

    // Signs of life of the members arrive; nothing of the handoffs changes.
    world.announce(ROOM_ID);
    await settle();
    expect(member.handoffRecords.get(ROOM_ID)).toBe(kept);

    await host.sync.answerHandoff(ROOM_ID, A_ID, "cancel");
    await settle();
    expect(member.handoffRecords.get(ROOM_ID)).not.toBe(kept);
  });
});

describe("the offers a device does not use", () => {
  /** A document as another client could have written it. */
  const plant = (handoff: Partial<HandoffDocument>): void => {
    const holderUid = handoff.holderUid ?? "host";
    const itemId = handoff.itemId ?? "a";
    const handoffId = handoffIdOf(holderUid, itemId);
    const map =
      world.handoffs.get(ROOM_ID) ?? new Map<string, HandoffDocument>();
    map.set(handoffId, {
      handoffId,
      itemId,
      dayKey: DAY,
      holderUid,
      takerUid: "member",
      kind: "give",
      status: "open",
      createdByUid: holderUid,
      respondedByUid: null,
      holderKept: false,
      rowVersion: 1,
      createdAt: clock.now(),
      updatedAt: clock.now(),
      ...handoff,
    });
    world.handoffs.set(ROOM_ID, map);
    world.announce(ROOM_ID);
  };

  it("ignores an offer of someone who is no member, of an unknown item or of another day", async () => {
    const [, member] = await three();
    plant({ itemId: "a", takerUid: "stranger" });
    plant({ itemId: "b", dayKey: "9日目" });
    plant({ itemId: "unknown" });
    plant({ itemId: "c", holderUid: "third", takerUid: "member" });
    await settle();

    expect(idsOf(viewOf(member).incoming)).toEqual([handoffIdOf("third", "c")]);
    expect([...viewOf(member).openByItem.keys()]).toEqual(["c"]);
  });

  it("no longer uses an offer once a party left the room", async () => {
    const [host] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    expect(idsOf(viewOf(host).outgoing)).toEqual([A_ID]);

    await world.serverFor("member").leaveRoom({
      roomId: ROOM_ID,
      uid: "member",
      lists: { hostedRoomIds: [], joinedRoomIds: [] },
    });
    await settle();

    expect(viewOf(host).outgoing).toEqual([]);
    expect(viewOf(host).openByItem.size).toBe(0);
  });

  it("deletes an open offer whose other side left, on the device of the party who stayed, after a while (SHR-DEC-092)", async () => {
    const [host, , third] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    const leave = (): Promise<unknown> =>
      world.serverFor("member").leaveRoom({
        roomId: ROOM_ID,
        uid: "member",
        lists: { hostedRoomIds: [], joinedRoomIds: [] },
      });
    await leave();
    await clock.settle(HANDOFF_GONE_WAIT_MS - 1_000);

    // Not at once: the lists of the members and of the handoffs arrive apart.
    expect(serverHandoff("host", "a")?.status).toBe("open");
    expect(calls("host deleteHandoffs")).toBe(0);

    await clock.settle(1_000 + HANDOFF_RETRY_MS);

    expect(serverHandoff("host", "a")).toBeUndefined();
    expect(calls("host deleteHandoffs")).toBe(1);
    // The third member is no party: its device leaves the document alone.
    expect(calls("third deleteHandoffs")).toBe(0);
    expect(viewOf(third).openByItem.size).toBe(0);

    // The item can be offered again.
    await host.sync.proposeHandoff(ROOM_ID, give("a", "third"));
    await settle();
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "open",
      takerUid: "third",
      rowVersion: 1,
    });
    expect(idsOf(viewOf(third).incoming)).toEqual([A_ID]);
  });

  it("deletes an offer to take over whose maker left, on the holder's device (SHR-DEC-092)", async () => {
    const [host, member] = await three();
    await member.sync.proposeHandoff(ROOM_ID, take("a"));
    await settle();
    expect(idsOf(viewOf(host).incoming)).toEqual([A_ID]);

    await world.serverFor("member").leaveRoom({
      roomId: ROOM_ID,
      uid: "member",
      lists: { hostedRoomIds: [], joinedRoomIds: [] },
    });
    await clock.settle(HANDOFF_GONE_WAIT_MS + HANDOFF_RETRY_MS);

    expect(serverHandoff("host", "a")).toBeUndefined();
    // The holder's list was never changed by the offer.
    expect(listOf(host)).toEqual(["a", "b"]);
  });

  it("does not delete an offer whose maker's membership arrives a moment after the offer (SHR-DEC-092)", async () => {
    const [, member] = await three();
    // An offer to the member by someone the member's device has not heard of.
    plant({ holderUid: "newcomer", itemId: "d" });
    await clock.settle(HANDOFF_GONE_WAIT_MS - 1_000);
    expect(viewOf(member).incoming).toEqual([]);

    // The offer goes away before the wait is over (as when its maker turns
    // out to be a member): nothing was deleted by this device.
    world.handoffs.get(ROOM_ID)?.delete(handoffIdOf("newcomer", "d"));
    world.announce(ROOM_ID);
    await clock.settle(HANDOFF_GONE_WAIT_MS + HANDOFF_RETRY_MS);

    expect(calls("member deleteHandoffs")).toBe(0);
  });

  it("deletes an offer none of whose parties is in the room any more, on the host's device alone (SHR-HAND-016)", async () => {
    const [, member] = await three();
    // Left behind by two members who are both gone.
    plant({ holderUid: "gone-1", takerUid: "gone-2", itemId: "c" });
    plant({
      holderUid: "gone-1",
      takerUid: null,
      itemId: "b",
      status: "done",
      respondedByUid: "gone-2",
    });
    await clock.settle(HANDOFF_GONE_WAIT_MS - 1_000);
    expect(calls("host deleteHandoffs")).toBe(0);

    await clock.settle(1_000 + HANDOFF_RETRY_MS);
    expect(serverHandoff("gone-1", "c")).toBeUndefined();
    expect(serverHandoff("gone-1", "b")).toBeUndefined();
    expect(calls("host deleteHandoffs")).toBe(2);
    // A member is no party and cannot delete it: its device does not try.
    expect(calls("member deleteHandoffs")).toBe(0);
    expect(calls("third deleteHandoffs")).toBe(0);
    expect(viewOf(member).openByItem.size).toBe(0);
  });

  it("deletes the offer of an item that was deleted, on a party's device", async () => {
    const [host, member, third] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();

    host.remove("a");
    await settle();
    await clock.settle(HANDOFF_RETRY_MS);

    expect(serverHandoff("host", "a")).toBeUndefined();
    // The third member is no party: its device leaves the document alone.
    expect(calls("third deleteHandoffs")).toBe(0);
    // Either party's device may be the one; both may try.
    expect(
      calls("host deleteHandoffs") + calls("member deleteHandoffs"),
    ).toBeGreaterThan(0);
    expect(viewOf(member).incoming).toEqual([]);
    expect(viewOf(third).openByItem.size).toBe(0);
  });
});

describe("the change of the own execute list", () => {
  it("takes an item out only once the user's operation is over (a drag, a range, a dialog)", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    host.operating = true;
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    await clock.settle(HANDOFF_RETRY_MS * 2);
    // The rows do not move under the hand, however long it takes.
    expect(listOf(host)).toEqual(["a", "b"]);
    expect(host.handoffMoves).toEqual([]);
    expect(host.handoffRecords.get(ROOM_ID)).toMatchObject({ applied: {} });

    host.operating = false;
    await clock.settle(HANDOFF_HOLD_CHECK_MS);

    expect(listOf(host)).toEqual(["b"]);
    expect(host.handoffMoves).toEqual([
      { dayKey: DAY, itemId: "a", move: "remove" },
    ]);
  });

  it("puts a received item in at once, also during an operation of the user", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    // The dialog of the offer is open while the member accepts in it.
    member.operating = true;
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();

    expect(listOf(member)).toContain("a");
    expect(member.handoffMoves).toEqual([
      { dayKey: DAY, itemId: "a", move: "add" },
    ]);
  });

  it("does not hold back what comes in behind an item that waits to go out", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    host.operating = true;
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    // The host asks for an item of the member's list meanwhile.
    await host.sync.proposeHandoff(ROOM_ID, take("c", "member"));
    await settle();

    expect(listOf(host)).toContain("a");
    expect(listOf(host)).toContain("c");

    host.operating = false;
    await clock.settle(HANDOFF_HOLD_CHECK_MS);
    expect(listOf(host)).not.toContain("a");
    expect(listOf(host)).toContain("c");
  });

  it("is asked for again when the application cannot make it yet, and is made afterwards", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    host.moveAnswer = "later";
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    expect(listOf(host)).toEqual(["a", "b"]);

    host.moveAnswer = null;
    await clock.settle(HANDOFF_RETRY_MS + 1_000);

    expect(listOf(host)).toEqual(["b"]);
    expect(host.handoffMoves).toHaveLength(1);
  });

  it("waits for a day this device has not compared with the server (SHR-DEV-005)", async () => {
    device("host", ["a", "b"]);
    // A first device of the member sent a route and was lost.
    const lost = device("member", ["c"]);
    await settle();
    lost.sync.stop();
    // A second one holds another list: the user is asked which one counts.
    const second = device("member", ["d"]);
    await settle();
    expect(second.room().routes?.restoreDays).toEqual([DAY]);

    await world.serverFor("host").proposeHandoff(ROOM_ID, "host", give("a"));
    await settle();
    await second.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    await clock.settle(HANDOFF_RETRY_MS * 2);

    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(second.handoffMoves).toEqual([]);
    expect(listOf(second)).toEqual(["d"]);

    await second.sync.answerRouteRestore(ROOM_ID, DAY, "device");
    await settle();

    expect(second.handoffMoves).toEqual([
      { dayKey: DAY, itemId: "a", move: "add" },
    ]);
    expect(listOf(second)).toEqual(["d", "a"]);
  });

  it("is worked out but not made while the application offers no way to", async () => {
    const host = device("host", ["a", "b"], { handoffs: { moves: false } });
    const member = device("member", ["c"], { handoffs: { moves: false } });
    await settle();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();

    expect(listOf(host)).toEqual(["a", "b"]);
    expect(listOf(member)).toEqual(["c"]);
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    // Nothing is recorded as done: a later version makes the change.
    expect(member.handoffRecords.get(ROOM_ID)).toMatchObject({ applied: {} });
    expect(host.handoffRecords.get(ROOM_ID)).toMatchObject({ applied: {} });
  });
});

describe("an item that was received and handed on (SHR-DEC-059)", () => {
  const MEMBER_A = handoffIdOf("member", "a");

  it("closes the first handoff once the next one was accepted", async () => {
    const [host, member, third] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    await clock.settle(5_000);

    await member.sync.proposeHandoff(ROOM_ID, give("a", "third"));
    await settle();
    // Still the member's to deal with while the next offer is open.
    expect(serverHandoff("host", "a")?.status).toBe("accepted");

    await third.sync.answerHandoff(ROOM_ID, MEMBER_A, "accept");
    await settle();
    await clock.settle(HANDOFF_RETRY_MS);

    expect(serverHandoff("host", "a")).toMatchObject({
      status: "done",
      respondedByUid: "member",
    });
    expect(serverHandoff("member", "a")?.status).toBe("accepted");
    expect(listOf(member)).toEqual(["c"]);
    expect(listOf(third)).toEqual(["a"]);
    expect(viewOf(member).entrusted).toEqual([]);
    expect(idsOf(viewOf(third).entrusted)).toEqual([MEMBER_A]);
    expect(calls("member changeHandoff")).toBe(2);
  });

  it("leaves the first handoff as it is when the next one is declined or cancelled", async () => {
    const [host, member, third] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    await clock.settle(5_000);

    await member.sync.proposeHandoff(ROOM_ID, give("a", "third"));
    await third.sync.answerHandoff(ROOM_ID, MEMBER_A, "decline");
    await settle();
    await member.sync.proposeHandoff(ROOM_ID, give("a", "third"));
    await member.sync.answerHandoff(ROOM_ID, MEMBER_A, "cancel");
    await settle();
    await clock.settle(HANDOFF_RETRY_MS);

    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    expect(listOf(member)).toEqual(["c", "a"]);
  });
});

describe("an item held in trust whose purchase record changes (SHR-HAND-010)", () => {
  /** The member has received `a` from the host. */
  const received = async (): Promise<[SyncDevice, SyncDevice]> => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    return [host, member];
  };

  it("is marked as done by the device of whoever received it", async () => {
    const [, member] = await received();

    member.edit("a", { purchaseStatus: "Purchased" });
    await settle();

    expect(serverHandoff("host", "a")).toMatchObject({
      status: "done",
      rowVersion: 3,
    });
    expect(viewOf(member).entrusted).toEqual([]);
    // The item stays in the list.
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(member.handoffRecords.get(ROOM_ID)).not.toHaveProperty("finishing");
  });

  it("goes on while the item is put off or set back to 未購入 (SHR-DEC-107)", async () => {
    const [, member] = await received();
    for (const purchaseStatus of ["Postpone", "Late", "None"] as const) {
      member.edit("a", { purchaseStatus });
      await settle();
      expect(serverFields(world, "a")).toMatchObject({ purchaseStatus });
      expect(serverHandoff("host", "a")?.status).toBe("accepted");
      expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    }
    expect(member.handoffRecords.get(ROOM_ID)).not.toHaveProperty("finishing");

    // Dealt with after having been put off.
    member.edit("a", { purchaseStatus: "Late" });
    await settle();
    member.edit("a", { purchaseStatus: "Purchased" });
    await settle();
    expect(serverHandoff("host", "a")?.status).toBe("done");
  });

  it.each(["SoldOut", "Absent"] as const)(
    "ends when the item is set to %s",
    async (purchaseStatus) => {
      const [, member] = await received();
      member.edit("a", { purchaseStatus });
      await settle();
      expect(serverHandoff("host", "a")?.status).toBe("done");
      expect(viewOf(member).entrusted).toEqual([]);
    },
  );

  it("goes on when the item is bought in part (限数; SHR-DEC-122)", async () => {
    const [host, member] = await three();
    host.edit("a", { quantity: 3 });
    await settle();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();

    member.edit("a", {
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 1,
    });
    await settle();
    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "LimitedPurchase",
    });
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    expect(viewOf(member).leaving.size).toBe(0);
  });

  it("goes on when the change is refused and taken back", async () => {
    const [, member] = await received();
    // One wanted and bought in part: the room does not take that record,
    // and the item is back at what the server holds.
    member.edit("a", { purchaseStatus: "LimitedPurchase" });
    await settle();
    expect(member.item("a")?.purchaseStatus).toBe("None");
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    expect(viewOf(member).leaving.size).toBe(0);
  });

  describe("is judged once the state rests (SHR-DEC-119)", () => {
    it("waits for a while after the change, and says meanwhile that the item is about to leave", async () => {
      const [, member] = await received();
      member.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle(HANDOFF_PURCHASE_SETTLE_MS - 1);

      // The record itself went to the server as ever.
      expect(serverFields(world, "a")).toMatchObject({
        purchaseStatus: "Purchased",
      });
      expect(serverHandoff("host", "a")?.status).toBe("accepted");
      expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
      expect([...viewOf(member).leaving]).toEqual(["a"]);

      await clock.settle(1);
      expect(serverHandoff("host", "a")?.status).toBe("done");
      expect(viewOf(member).entrusted).toEqual([]);
      expect(viewOf(member).leaving.size).toBe(0);
    });

    it("does not end for the states that are passed on the way to 後回し", async () => {
      const [, member] = await received();
      // The control that goes on to the next state at each press.
      for (const purchaseStatus of [
        "Purchased",
        "SoldOut",
        "Absent",
        "Postpone",
      ] as const) {
        member.edit("a", { purchaseStatus });
        await clock.settle(HANDOFF_PURCHASE_SETTLE_MS - 500);
        expect(serverHandoff("host", "a")?.status).toBe("accepted");
      }
      expect(viewOf(member).leaving.size).toBe(0);
      await clock.settle(60_000);

      expect(serverFields(world, "a")).toMatchObject({
        purchaseStatus: "Postpone",
      });
      expect(serverHandoff("host", "a")?.status).toBe("accepted");
      expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
      expect(member.handoffRecords.get(ROOM_ID)).not.toHaveProperty(
        "finishing",
      );
    });

    it("does not end when the presses come round to 未購入 again", async () => {
      const [host, member] = await three();
      host.edit("a", { quantity: 3 });
      await settle();
      await host.sync.proposeHandoff(ROOM_ID, give("a"));
      await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
      await settle();
      offline();
      await clock.settle(1_000);

      // While the server is not reached, what it holds stays 未購入: the
      // last press brings the item back to exactly that.
      for (const purchaseStatus of [
        "Purchased",
        "SoldOut",
        "Absent",
        "Postpone",
        "Late",
        "None",
      ] as const) {
        member.edit("a", { purchaseStatus });
        await clock.settle(500);
      }
      await clock.settle(HANDOFF_PURCHASE_SETTLE_MS);

      expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
      expect(viewOf(member).leaving.size).toBe(0);
      expect(member.handoffRecords.get(ROOM_ID)).not.toHaveProperty(
        "finishing",
      );
    });

    it("ends by the state the presses rest at when that deals with the item", async () => {
      const [, member] = await received();
      member.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle(1_000);
      member.edit("a", { purchaseStatus: "SoldOut" });
      await clock.settle(HANDOFF_PURCHASE_SETTLE_MS - 1);
      // The first press is not judged at its own time.
      expect(serverHandoff("host", "a")?.status).toBe("accepted");
      await clock.settle(1);
      expect(serverHandoff("host", "a")?.status).toBe("done");
    });

    it("is left to a later change when the item was put off", async () => {
      const [, member] = await received();
      member.edit("a", { purchaseStatus: "Postpone" });
      await settle();
      // A price while the item is put off is no change of its state.
      member.edit("a", { price: 700 });
      await settle();
      expect(serverHandoff("host", "a")?.status).toBe("accepted");

      member.edit("a", { purchaseStatus: "Purchased" });
      await settle();
      expect(serverHandoff("host", "a")?.status).toBe("done");
    });
  });

  describe("while the window of the items held in trust is open (SHR-DEC-118)", () => {
    it("is not ended, however long the state rests, and is when the window is closed", async () => {
      const [, member] = await received();
      member.sync.keepEntrusted(ROOM_ID, true);
      member.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle(60_000);

      expect(serverHandoff("host", "a")?.status).toBe("accepted");
      expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
      expect([...viewOf(member).leaving]).toEqual(["a"]);

      member.sync.keepEntrusted(ROOM_ID, false);
      await clock.settle(1);
      expect(serverHandoff("host", "a")?.status).toBe("done");
      expect(viewOf(member).entrusted).toEqual([]);
    });

    it("is judged by the state the item is at when the window is closed", async () => {
      const [, member] = await received();
      member.sync.keepEntrusted(ROOM_ID, true);
      member.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle(10_000);
      expect([...viewOf(member).leaving]).toEqual(["a"]);
      member.edit("a", { purchaseStatus: "Late" });
      await clock.settle(10_000);
      expect(viewOf(member).leaving.size).toBe(0);

      member.sync.keepEntrusted(ROOM_ID, false);
      await clock.settle(60_000);
      expect(serverHandoff("host", "a")?.status).toBe("accepted");
      expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    });

    it("holds a change that was made just before the window was opened as well", async () => {
      const [, member] = await received();
      member.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle(1_000);
      member.sync.keepEntrusted(ROOM_ID, true);
      await clock.settle(60_000);
      expect(serverHandoff("host", "a")?.status).toBe("accepted");

      member.sync.keepEntrusted(ROOM_ID, false);
      await clock.settle(1);
      expect(serverHandoff("host", "a")?.status).toBe("done");
    });

    it("leaves the list at once when the window is closed while the server is not reached", async () => {
      const [, member] = await received();
      offline();
      await clock.settle(1_000);
      member.sync.keepEntrusted(ROOM_ID, true);
      member.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle(10_000);
      expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);

      member.sync.keepEntrusted(ROOM_ID, false);
      await clock.settle(1);
      expect(viewOf(member).entrusted).toEqual([]);
      expect(member.handoffRecords.get(ROOM_ID)).toMatchObject({
        finishing: { [A_ID]: 2 },
      });
    });
  });

  it("goes on while the number bought of a limited purchase changes, and ends when the planned number is bought (SHR-DEC-122)", async () => {
    const [host, member] = await three();
    // The host wants three and has bought one.
    host.edit("a", {
      quantity: 3,
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 1,
    });
    await settle();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    expect(member.item("a")?.limitedPurchasedQuantity).toBe(1);
    expect(serverHandoff("host", "a")?.status).toBe("accepted");

    member.edit("a", { limitedPurchasedQuantity: 2 });
    await settle();
    expect(serverFields(world, "a")).toMatchObject({
      limitedPurchasedQuantity: 2,
    });
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);

    // The third one: bought in full.
    member.edit("a", {
      purchaseStatus: "Purchased",
      limitedPurchasedQuantity: undefined,
    });
    await settle();
    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
    });
    expect(serverHandoff("host", "a")?.status).toBe("done");
    expect(viewOf(member).entrusted).toEqual([]);
  });

  it("is left alone by a price or a note of the one who received it", async () => {
    const [, member] = await received();
    member.edit("a", { price: 800 });
    member.edit("a", { remarks: "列が長い" });
    await settle();
    // The record went to the server as ever; the trust goes on.
    expect(serverFields(world, "a")).toMatchObject({
      price: 800,
      remarks: "列が長い",
    });
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    expect(member.handoffRecords.get(ROOM_ID)).not.toHaveProperty("finishing");
  });

  it("is left alone by a change that is not of the purchase record, and by the giver's change", async () => {
    const [host, member] = await received();
    host.edit("a", { title: "another title" });
    host.edit("a", { purchaseStatus: "Purchased" });
    member.edit("b", { purchaseStatus: "Purchased" });
    await settle();
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
  });

  it("is marked as done once the server can be reached again", async () => {
    const [, member] = await received();
    offline();
    await clock.settle(1_000);

    member.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(HANDOFF_PURCHASE_SETTLE_MS);

    // Nothing was written, but this device shows the item as held in trust
    // no longer once the change is judged (SHR-DEC-108).
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(viewOf(member).source).toBe("kept");
    expect(viewOf(member).entrusted).toEqual([]);
    expect(member.handoffRecords.get(ROOM_ID)).toMatchObject({
      finishing: { [A_ID]: 2 },
    });

    world.down = null;
    member.hint("online");
    await clock.settle(60_000);
    expect(serverHandoff("host", "a")?.status).toBe("done");
    expect(viewOf(member).entrusted).toEqual([]);
    expect(member.handoffRecords.get(ROOM_ID)).not.toHaveProperty("finishing");
  });

  it("is still marked as done when the app was closed before the server could be reached", async () => {
    const [, member] = await received();
    offline();
    await clock.settle(1_000);
    member.edit("a", { purchaseStatus: "SoldOut" });
    await clock.settle(HANDOFF_PURCHASE_SETTLE_MS);

    const source = member.source();
    member.sync.stop();
    world.down = null;
    const again = device("member", [], {
      items: member.items(),
      replicas: member.stored(),
      outbox: new Map(member.outboxStore),
      sharedStates: {
        maps: new Map(member.sharedStates.maps),
        routes: new Map(member.sharedStates.routes),
      },
      shared: {
        maps: { ...source.maps },
        consistency: source.consistency,
        executeModeItems: { ...source.executeModeItems },
      },
      handoffs: { records: member.handoffRecords },
    });
    await clock.settle(60_000);

    expect(serverHandoff("host", "a")?.status).toBe("done");
    expect(viewOf(again).entrusted).toEqual([]);
  });

  it("forgets what it owed when the handoff ended in another way meanwhile", async () => {
    const [, member] = await received();
    offline();
    await clock.settle(1_000);
    member.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(HANDOFF_PURCHASE_SETTLE_MS);
    // Another device of the same account ended the handoff.
    const handoff = serverHandoff("host", "a")!;
    world.handoffs
      .get(ROOM_ID)!
      .set(A_ID, { ...handoff, status: "done", rowVersion: 3 });
    const before = calls("changeHandoff");

    world.down = null;
    member.hint("online");
    await clock.settle(60_000);

    expect(calls("changeHandoff")).toBe(before);
    expect(member.handoffRecords.get(ROOM_ID)).not.toHaveProperty("finishing");
  });

  it("keeps an item out of the list after a reload while the server is not reached (SHR-DEC-108)", async () => {
    const [, member] = await received();
    offline();
    await clock.settle(1_000);
    member.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(HANDOFF_PURCHASE_SETTLE_MS);

    const source = member.source();
    member.sync.stop();
    const again = device("member", [], {
      items: member.items(),
      replicas: member.stored(),
      outbox: new Map(member.outboxStore),
      sharedStates: {
        maps: new Map(member.sharedStates.maps),
        routes: new Map(member.sharedStates.routes),
      },
      shared: {
        maps: { ...source.maps },
        consistency: source.consistency,
        executeModeItems: { ...source.executeModeItems },
      },
      handoffs: { records: member.handoffRecords },
    });
    await clock.settle(1_000);

    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(viewOf(again).source).toBe("kept");
    expect(viewOf(again).entrusted).toEqual([]);
  });
});

describe("the item whose purchase record the account changed last (SHR-DEC-114)", () => {
  it("is the one this device's user changed last, of the items asked for", async () => {
    const [host, member] = await three();
    expect(member.sync.lastPurchaseChangedItem(ROOM_ID, ["a", "b", "c"])).toBe(
      null,
    );

    member.edit("b", { purchaseStatus: "Purchased" });
    await clock.settle(1_000);
    member.edit("c", { purchaseStatus: "Postpone" });
    await clock.settle(1_000);

    expect(member.sync.lastPurchaseChangedItem(ROOM_ID, ["a", "b", "c"])).toBe(
      "c",
    );
    expect(member.sync.lastPurchaseChangedItem(ROOM_ID, ["a", "b"])).toBe("b");
    expect(member.sync.lastPurchaseChangedItem(ROOM_ID, ["a"])).toBe(null);
    expect(member.sync.lastPurchaseChangedItem("another-room", ["b"])).toBe(
      null,
    );
    // Not what another member changed.
    expect(host.sync.lastPurchaseChangedItem(ROOM_ID, ["a", "b", "c"])).toBe(
      null,
    );
  });

  it("is not moved by a price or a note", async () => {
    const [, member] = await three();
    member.edit("b", { purchaseStatus: "Purchased" });
    await clock.settle(1_000);
    member.edit("c", { price: 500 });
    await clock.settle(1_000);
    // The price of `c` is this account's last change of a record on the
    // server; what the user did in this session tells more.
    expect(member.sync.lastPurchaseChangedItem(ROOM_ID, ["b", "c"])).toBe("b");
  });

  it("is told while the server is not reached", async () => {
    const [, member] = await three();
    offline();
    await clock.settle(1_000);
    member.edit("c", { purchaseStatus: "Purchased" });
    await clock.settle(1_000);
    expect(member.sync.lastPurchaseChangedItem(ROOM_ID, ["a", "b", "c"])).toBe(
      "c",
    );
  });
});

// 監査 2026-12-27（2回目）の4番（D2：案A）：受け取ったアイテムを、受け取った人が
// 実行リストから外すと、誰の実行リストにも無くなる。受け取った人の端末は、それに
// 気づいて、受託を終えるか、実行リストへ戻すかを尋ねる（`setAside`）。
describe("an item that was received and is taken out of the list by hand", () => {
  const setAside = (target: SyncDevice): string[] =>
    viewOf(target)
      .setAside.map((handoff) => handoff.itemId)
      .sort();
  const textsOf = (target: SyncDevice): string[] =>
    target.sync
      .getState()
      .notices.filter((notice) => notice.roomId === ROOM_ID)
      .map((notice) => notice.text);
  const endedNotices = (target: SyncDevice): string[] =>
    textsOf(target).filter((text) => text.includes("の受託を終えました"));
  const setList = (target: SyncDevice, list: string[]): void =>
    target.save((draft) => {
      draft.executeModeItems[target.room().eventName] = { [DAY]: list };
    });
  /** The host gave `a` to the member, who accepted. */
  const received = async (): Promise<[SyncDevice, SyncDevice, SyncDevice]> => {
    const devices = await three();
    await devices[0].sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    await devices[1].sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    return devices;
  };

  it("is named for the question, on the device of whoever received it only", async () => {
    const [host, member, third] = await received();
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(setAside(member)).toEqual([]);

    setList(member, ["c"]);
    await settle();

    expect(setAside(member)).toEqual(["a"]);
    expect(setAside(host)).toEqual([]);
    expect(setAside(third)).toEqual([]);
    // Still held in trust, and nothing is written before the answer.
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    expect(viewOf(member).dropped).toEqual([]);
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      rowVersion: 2,
    });
    expect(endedNotices(host)).toEqual([]);
  });

  it("ends the trust with the one answer: the giver is told once and can hand it over again", async () => {
    const [host, member, third] = await received();
    setList(member, ["c"]);
    await settle();

    await member.sync.answerHandoff(ROOM_ID, A_ID, "done");
    await settle();

    expect(setAside(member)).toEqual([]);
    expect(viewOf(member).entrusted).toEqual([]);
    expect(listOf(member)).toEqual(["c"]);
    expect(serverHandoff("host", "a")).toMatchObject({ status: "done" });
    expect(endedNotices(host)).toHaveLength(1);
    expect(endedNotices(host)[0]).toContain("メンバー1さんが、");
    expect(endedNotices(host)[0]).toContain("実行リストには入っていません");
    expect(endedNotices(member)).toEqual([]);
    expect(endedNotices(third)).toEqual([]);
    await settle();
    expect(endedNotices(host)).toHaveLength(1);

    // The giver goes for it again, or hands it to somebody else.
    setList(host, ["a", "b"]);
    await settle();
    const again = await host.sync.proposeHandoff(ROOM_ID, give("a", "third"));
    expect(again).toMatchObject({ status: "open", takerUid: "third" });
  });

  it("comes into the list again, where it was, with the other answer", async () => {
    const [host, member] = await received();
    setList(member, ["a", "c"]);
    await settle();
    expect(listOf(member)).toEqual(["a", "c"]);
    setList(member, ["c"]);
    await settle();
    expect(setAside(member)).toEqual(["a"]);

    const whole = await member.sync.putBackTakeovers(ROOM_ID, [A_ID]);
    await settle();

    expect(whole).toBe(true);
    expect(setAside(member)).toEqual([]);
    expect(listOf(member)).toEqual(["a", "c"]);
    expect(idsOf(viewOf(member).entrusted)).toEqual([A_ID]);
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      rowVersion: 2,
    });
    expect(endedNotices(host)).toEqual([]);
  });

  it("is named while the server is not reached as well, and not once it is dealt with", async () => {
    const [, member] = await received();
    offline();
    await settle();
    setList(member, ["c"]);
    await settle();
    expect(setAside(member)).toEqual(["a"]);

    member.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(HANDOFF_PURCHASE_SETTLE_MS + 1_000);

    expect(setAside(member)).toEqual([]);
  });

  it("is not named before the offer is accepted, or for the item the giver's list loses", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    expect(setAside(member)).toEqual([]);
    expect(setAside(host)).toEqual([]);

    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    // The item left the giver's list by the handoff: nothing is asked there.
    expect(listOf(host)).toEqual(["b"]);
    expect(setAside(host)).toEqual([]);
    expect(setAside(member)).toEqual([]);
  });

  it("is never named for an item that was handed on: the list lost it by that", async () => {
    const [host, member, third] = await received();
    // Every state the screens are given while the item goes on to the third.
    const named: string[][] = [];
    const stop = member.sync.subscribe(() => {
      const now = setAside(member);
      if (now.length) named.push(now);
    });

    await member.sync.proposeHandoff(ROOM_ID, give("a", "third"));
    await settle();
    await third.sync.answerHandoff(
      ROOM_ID,
      handoffIdOf("member", "a"),
      "accept",
    );
    await settle();
    await clock.settle(HANDOFF_RETRY_MS);
    stop();

    expect(listOf(member)).toEqual(["c"]);
    expect(listOf(third)).toContain("a");
    expect(serverHandoff("host", "a")).toMatchObject({ status: "done" });
    expect(named).toEqual([]);
    expect(endedNotices(host)).toEqual([]);
  });

  it("tells the giver nothing when the trust ends with the item still in the receiver's list", async () => {
    const [host, member] = await received();

    await member.sync.answerHandoff(ROOM_ID, A_ID, "done");
    await settle();

    expect(listOf(member)).toEqual(["c", "a"]);
    expect(endedNotices(host)).toEqual([]);
  });

  it("tells the giver nothing when the receiver dealt with the item it took out", async () => {
    const [host, member] = await received();
    setList(member, ["c"]);
    await settle();
    member.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(HANDOFF_PURCHASE_SETTLE_MS + 1_000);
    await settle();

    expect(serverHandoff("host", "a")).toMatchObject({ status: "done" });
    expect(endedNotices(host)).toEqual([]);
  });
});

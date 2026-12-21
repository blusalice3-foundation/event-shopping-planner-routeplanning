/**
 * What a device tells its user about the handoffs (SHR-HAND-006,
 * SHR-HAND-011; plan 11.15 decision 4): the notices, what the screens ask
 * the session for, and the count of the refused steps for the diagnostics.
 * The server is the in-memory fake.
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
} from "../../../test/sharingSyncHarness";
import {
  SHARED_DAY,
  sharedDayHostStores,
  sharedDayMemberStores,
} from "../../../test/sharingSharedDayFixtures";
import type { ShoppingItem } from "../../../types/item";
import { handoffIdOf, type HandoffOffer } from "../domain/handoffs";
import {
  describeHandoffFailure,
  HANDOFF_OPEN_WITH_GONE_TEXT,
  handoffAddedText,
  handoffGiverGoneText,
  handoffOfferGoneText,
  handoffReceiverGoneText,
  handoffRemovedText,
} from "../domain/handoffTexts";
import { SharingServerError } from "../domain/serverErrors";
import type { SyncNotice } from "../domain/syncState";
import { SHARED_SEND_DELAY_MS } from "./sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "./sharingSync";

const DAY = SHARED_DAY;
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
];
const A_LABEL = "サークルa / 新刊a";
const A_ID = handoffIdOf("host", "a");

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

const device = (uid: string, execute: string[]): SyncDevice =>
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
const give = (
  itemId: string,
  takerUid: string | null = "member",
): HandoffOffer => ({ kind: "give", itemId, dayKey: DAY, takerUid });
/** The notices about handoffs a device holds: those that name the room. */
const noticesOf = (target: SyncDevice): SyncNotice[] =>
  target.sync.getState().notices.filter((notice) => notice.roomId === ROOM_ID);
const textsOf = (target: SyncDevice): string[] =>
  noticesOf(target).map((notice) => notice.text);

describe("the notices of the handoffs", () => {
  it("tells whoever can answer that an offer arrived, and says it on the screen", async () => {
    const [host, member, third] = await three();

    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();

    expect(noticesOf(member)).toMatchObject([
      {
        tone: "info",
        roomId: ROOM_ID,
        announce: true,
        text: `ホストさんから、「${A_LABEL}」を渡したいという申し出が届きました。`,
      },
    ]);
    // Not whoever made it, and not a member it is not for.
    expect(noticesOf(host)).toEqual([]);
    expect(noticesOf(third)).toEqual([]);
  });

  it("tells whoever made the offer that it was accepted, and that the item left the list", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();

    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();

    expect(host.source().executeModeItems[DAY]).toEqual(["b"]);
    const notices = noticesOf(host);
    expect(notices.map((notice) => notice.text).sort()).toEqual(
      [
        `メンバー1さんが、「${A_LABEL}」を受けました。`,
        handoffRemovedText(A_LABEL),
      ].sort(),
    );
    // The item left the list without a question: said on the screen as well
    // (in focus mode the item on the screen changes; plan 11.15 decision 4).
    expect(
      notices.find((notice) => notice.text === handoffRemovedText(A_LABEL)),
    ).toMatchObject({ announce: true, tone: "info" });
    expect(
      notices.find((notice) => notice.text !== handoffRemovedText(A_LABEL)),
    ).toMatchObject({ announce: false });
    // Whoever accepted is told that the offer arrived, and that the item
    // came into its list.
    expect(member.source().executeModeItems[DAY]).toContain("a");
    expect(noticesOf(member)).toMatchObject([
      { announce: true },
      {
        announce: true,
        tone: "info",
        text: handoffAddedText(A_LABEL),
        // The screen that decides the item's place can tell which notice
        // says what it says itself (SHR-DEC-116).
        addedItemId: "a",
      },
    ]);
    // No other notice names an item that way.
    expect(
      [...noticesOf(host), ...noticesOf(member)].filter(
        (notice) => notice.addedItemId !== undefined,
      ),
    ).toHaveLength(1);
  });

  it("tells whoever takes an item over that it came into the list, before the holder agrees", async () => {
    const [host, member] = await three();

    await member.sync.proposeHandoff(ROOM_ID, {
      kind: "take",
      itemId: "a",
      dayKey: DAY,
      holderUid: "host",
    });
    await settle();

    expect(member.source().executeModeItems[DAY]).toContain("a");
    expect(noticesOf(member)).toMatchObject([
      { announce: true, text: handoffAddedText(A_LABEL), addedItemId: "a" },
    ]);
    // The holder is asked; its list is as it was.
    expect(host.source().executeModeItems[DAY]).toContain("a");
    expect(textsOf(host)).toEqual([
      `メンバー1さんから、「${A_LABEL}」を引き受けるという申し出が届きました。`,
    ]);
  });

  it("tells that an offer was declined, and that one was cancelled", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    await member.sync.answerHandoff(ROOM_ID, A_ID, "decline");
    await settle();

    expect(textsOf(host)).toEqual([
      `メンバー1さんが、「${A_LABEL}」の受け渡しを断りました。`,
    ]);

    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    await host.sync.answerHandoff(ROOM_ID, A_ID, "cancel");
    await settle();

    // The offer arrived twice (the same sentence is kept once), then went.
    expect(textsOf(member)).toEqual([
      `ホストさんから、「${A_LABEL}」を渡したいという申し出が届きました。`,
      `ホストさんが、「${A_LABEL}」の受け渡しの申し出を取り消しました。`,
    ]);
    expect(host.handoffMoves).toEqual([]);
  });

  it("tells nothing of the offers that stood when the device started", async () => {
    await world.serverFor("host").proposeHandoff(ROOM_ID, "host", give("a"));

    const [, member] = await three();

    expect(member.room().handoffs?.incoming).toHaveLength(1);
    expect(noticesOf(member)).toEqual([]);
  });
});

describe("what the screens ask the session for", () => {
  it("names the day of the own execute list that holds an item", async () => {
    const [host, member] = await three();

    expect(host.sync.handoffDayOf(ROOM_ID, "a")).toBe(DAY);
    expect(host.sync.handoffDayOf(ROOM_ID, "c")).toBeNull();
    expect(member.sync.handoffDayOf(ROOM_ID, "c")).toBe(DAY);
    expect(member.sync.handoffDayOf(ROOM_ID, "a")).toBeNull();
    expect(host.sync.handoffDayOf("another-room", "a")).toBeNull();
  });

  it("names an item by its circle and title", async () => {
    const [host] = await three();

    expect(host.sync.handoffItemLabel(ROOM_ID, "a")).toBe(A_LABEL);
    // An item nobody knows has the common name, not an empty one.
    expect(host.sync.handoffItemLabel(ROOM_ID, "missing")).not.toBe("");
  });
});

describe("an offer to a member who left the room", () => {
  it("is not shown any more, and stands in the way of a new offer for the item", async () => {
    const [host, , third] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    expect(host.room().handoffs?.outgoing).toHaveLength(1);

    await world.serverFor("member").leaveRoom({
      roomId: ROOM_ID,
      uid: "member",
      lists: { hostedRoomIds: [], joinedRoomIds: [] },
    });
    await settle();

    // The devices leave out an offer that names someone who is no member.
    expect(host.room().handoffs?.outgoing).toEqual([]);
    expect(host.room().handoffs?.openByItem.size).toBe(0);
    expect(third.room().handoffs?.openByItem.size).toBe(0);
    // The leaving did not delete the offer here (as when the member could
    // not list it): the document is still open on the server, a new offer
    // is refused, and the sentence says why.
    const error: unknown = await host.sync
      .proposeHandoff(ROOM_ID, give("a", "third"))
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: "handoff_already_settled" });
    expect(
      describeHandoffFailure(
        error,
        null,
        host.room().handoffs?.people ?? new Map(),
      ),
    ).toBe(HANDOFF_OPEN_WITH_GONE_TEXT);
  });
});

describe("a party who left the room, for whoever stayed (SHR-DEC-131)", () => {
  const C_LABEL = "サークルc / 新刊c";
  /** As the app leaves: the member's handoffs go in the same write. */
  const leave = (uid: string, handoffIds: string[] = []): Promise<void> =>
    world.serverFor(uid).leaveRoom({
      roomId: ROOM_ID,
      uid,
      lists: { hostedRoomIds: [], joinedRoomIds: [] },
      handoffIds,
    });
  const newTextsOf = (target: SyncDevice, before: number): SyncNotice[] =>
    noticesOf(target).slice(before);

  it("tells whoever made an open offer that it is gone, on the screen as well", async () => {
    const [host, , third] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    const before = noticesOf(host).length;

    await leave("member", [A_ID]);
    await settle();

    expect(newTextsOf(host, before)).toMatchObject([
      {
        announce: true,
        tone: "info",
        text: handoffOfferGoneText("メンバー1さん", A_LABEL),
      },
    ]);
    // A member who is no party is told nothing.
    expect(noticesOf(third)).toEqual([]);
    // Nothing is left in the way of a new offer for the item.
    await host.sync.proposeHandoff(ROOM_ID, give("a", "third"));
    // And it is told once.
    await settle();
    expect(newTextsOf(host, before)).toHaveLength(1);
  });

  it("tells the same when the leaving did not delete the offer", async () => {
    const [host] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    const before = noticesOf(host).length;

    await leave("member");
    await settle();

    expect(newTextsOf(host, before).map((notice) => notice.text)).toEqual([
      handoffOfferGoneText("メンバー1さん", A_LABEL),
    ]);
  });

  it("tells whoever could answer an offer to take over that it is gone, in the panel only", async () => {
    const [host, member] = await three();
    await member.sync.proposeHandoff(ROOM_ID, {
      kind: "take",
      itemId: "a",
      dayKey: DAY,
      holderUid: "host",
    });
    await settle();
    const before = noticesOf(host).length;

    await leave("member", [A_ID]);
    await settle();

    expect(newTextsOf(host, before)).toMatchObject([
      {
        announce: false,
        text: handoffOfferGoneText("メンバー1さん", A_LABEL),
      },
    ]);
  });

  it("tells whoever handed an item over that the one who received it left; the item is not put back", async () => {
    const [host, member] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    await settle();
    expect(host.source().executeModeItems[DAY]).toEqual(["b"]);
    const before = noticesOf(host).length;

    await leave("member", [A_ID]);
    await settle();

    expect(newTextsOf(host, before)).toMatchObject([
      {
        announce: true,
        text: handoffReceiverGoneText("メンバー1さん", A_LABEL),
      },
    ]);
    expect(host.source().executeModeItems[DAY]).toEqual(["b"]);
  });

  it("tells whoever holds an item in trust that the one who handed it over left; the item stays in the list", async () => {
    const [, member, third] = await three();
    const id = handoffIdOf("member", "c");
    await member.sync.proposeHandoff(ROOM_ID, give("c", "third"));
    await settle();
    await third.sync.answerHandoff(ROOM_ID, id, "accept");
    await settle();
    expect(third.room().handoffs?.entrusted).toHaveLength(1);
    const before = noticesOf(third).length;

    await leave("member", [id]);
    await settle();

    expect(newTextsOf(third, before)).toMatchObject([
      {
        announce: false,
        text: handoffGiverGoneText("メンバー1さん", C_LABEL),
      },
    ]);
    expect(third.room().handoffs?.entrusted).toEqual([]);
    expect(third.source().executeModeItems[DAY]).toEqual(["c"]);
  });

  it("tells nothing when an offer goes while everyone is still in the room", async () => {
    const [host] = await three();
    await host.sync.proposeHandoff(ROOM_ID, give("a"));
    await settle();
    const before = noticesOf(host).length;

    // As when a party's device deletes the offer of a deleted item.
    await world.serverFor("member").deleteHandoffs(ROOM_ID, [A_ID]);
    await settle();

    expect(newTextsOf(host, before)).toEqual([]);
  });
});

describe("the refused steps, for the diagnostics", () => {
  it("counts the two codes apart (SHR-DEC-064)", async () => {
    const [host, member, third] = await three();
    expect(member.room().handoffs?.refused).toEqual({
      handoff_already_settled: 0,
      handoff_target_gone: 0,
    });
    await host.sync.proposeHandoff(ROOM_ID, give("a", null));
    await settle();

    await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    const late = await third.sync
      .answerHandoff(ROOM_ID, A_ID, "accept")
      .catch((error: unknown) => error);
    const gone = await third.sync
      .proposeHandoff(ROOM_ID, give("missing"))
      .catch((error: unknown) => error);
    await settle();

    expect(late).toBeInstanceOf(SharingServerError);
    expect(late).toMatchObject({ code: "handoff_already_settled" });
    expect(gone).toMatchObject({ code: "handoff_target_gone" });
    expect(third.room().handoffs?.refused).toEqual({
      handoff_already_settled: 1,
      handoff_target_gone: 1,
    });
    expect(member.room().handoffs?.refused).toEqual({
      handoff_already_settled: 0,
      handoff_target_gone: 0,
    });
  });
});

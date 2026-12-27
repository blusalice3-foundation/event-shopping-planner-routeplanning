/**
 * What a member who is not the host sends of an item it holds for another
 * member (SHR-DEC-262 to 268): it received the item in a handoff, or took it
 * over, and has not dealt with it. Its edits of the content go to the room
 * with the name of whom the item is held from; the day, the protection level
 * and a deletion do not. The server is the in-memory fake, which checks the
 * handoff the way the rules do.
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
  serverFields,
  trackDigests,
  type ManualClock,
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import {
  sharedDayHostStores,
  sharedDayMemberStores,
} from "../../../test/sharingSharedDayFixtures";
import type { ShoppingItem } from "../../../types/item";
import { handoffIdOf, type HandoffDocument } from "../domain/handoffs";
import { SharingServerError } from "../domain/serverErrors";
import { SHARED_SEND_DELAY_MS } from "./sharingMapRouteSync";
import {
  HELD_EDIT_BATCH_LIMIT,
  MEMBER_CONTENT_NOTICE,
  PLACEMENT_BATCH_MS,
} from "./sharingSync";

const DAY = "1日目";
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
  shoppingItem("d", { number: "03a" }),
];

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};

const start = (items: readonly ShoppingItem[] = ITEMS): void => {
  clock = createManualClock();
  untrack = trackDigests(clock);
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, items, ["member", "third"]);
};
beforeEach(() => start());
afterEach(() => untrack());

const device = (
  uid: string,
  execute: string[],
  items: readonly ShoppingItem[] = ITEMS,
): SyncDevice =>
  createSyncDevice(world, clock, {
    uid,
    role: uid === "host" ? "host" : "member",
    items,
    shared:
      uid === "host"
        ? sharedDayHostStores(execute)
        : sharedDayMemberStores(execute),
    placements: createPlacementStores(),
    handoffs: {},
  });
const settle = () =>
  clock.settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);
const serverHandoff = (
  holderUid: string,
  itemId: string,
): HandoffDocument | undefined =>
  world.handoffs.get(ROOM_ID)?.get(handoffIdOf(holderUid, itemId));
const noticesOf = (target: SyncDevice): string[] =>
  target.sync.getState().notices.map((notice) => notice.text);
const attentionOf = (target: SyncDevice): string[] =>
  target.room().attention.map((entry) => entry.itemId);
const sends = (uid: string): number =>
  world.calls.filter((call) => call === `${uid} commitItemOperations`).length;

/** The host gave `itemIds` to the member, who accepted. */
const given = async (
  itemIds: string[] = ["a"],
  items: readonly ShoppingItem[] = ITEMS,
): Promise<[SyncDevice, SyncDevice, SyncDevice]> => {
  const host = device("host", itemIds, items);
  const member = device("member", [], items);
  const third = device("third", [], items);
  await settle();
  for (const itemId of itemIds) {
    await host.sync.proposeHandoff(ROOM_ID, {
      kind: "give",
      itemId,
      dayKey: DAY,
      takerUid: "member",
    });
    await settle();
    await member.sync.answerHandoff(
      ROOM_ID,
      handoffIdOf("host", itemId),
      "accept",
    );
    await settle();
  }
  return [host, member, third];
};

describe("the content of an item a member holds for another", () => {
  it("is sent when the member received the item in a handoff", async () => {
    const [host, member, third] = await given();

    member.edit("a", { title: "正しい題", number: "21a", quantity: 3 });
    await settle();

    const expected = { title: "正しい題", number: "21a", quantity: 3 };
    expect(serverFields(world, "a")).toMatchObject(expected);
    expect(host.fields("a")).toMatchObject(expected);
    expect(third.fields("a")).toMatchObject(expected);
    expect(attentionOf(member)).toEqual([]);
    expect(noticesOf(member)).not.toContain(MEMBER_CONTENT_NOTICE);
    // Whose item it is does not change.
    expect(world.items.get(ROOM_ID)?.get("a")?.createdByUid).toBe("host");
  });

  it("is sent when the member took the item over", async () => {
    const host = device("host", ["a", "b"]);
    const member = device("member", ["c"]);
    const third = device("third", []);
    await settle();
    await third.sync.setPause(ROOM_ID, "host", DAY);
    await settle();
    await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    await settle();

    member.edit("a", { circle: "正しいサークル", url: "example.com/a" });
    await settle();

    expect(serverFields(world, "a")).toMatchObject({
      circle: "正しいサークル",
      url: "example.com/a",
    });
    expect(host.fields("a")).toEqual(serverFields(world, "a"));
    expect(attentionOf(member)).toEqual([]);
    // An item of the same member that was not taken over stays closed.
    member.edit("b", { title: "勝手な改題" });
    await settle();
    expect(serverFields(world, "b")).toMatchObject({ title: "新刊b" });
    expect(member.fields("b")).toMatchObject({ title: "新刊b" });
    expect(noticesOf(member)).toContain(MEMBER_CONTENT_NOTICE);
  });

  it("goes with a purchase record that deals with the item", async () => {
    const [, member] = await given();

    member.edit("a", { title: "買った本の題", purchaseStatus: "Purchased" });
    await settle();

    expect(serverFields(world, "a")).toMatchObject({
      title: "買った本の題",
      purchaseStatus: "Purchased",
    });
    expect(attentionOf(member)).toEqual([]);
    expect(noticesOf(member)).not.toContain(MEMBER_CONTENT_NOTICE);
  });

  it("is not sent for the day or the protection level, which stay as the room holds them", async () => {
    const [, member] = await given();

    member.edit("a", { eventDate: "2日目" });
    await settle();

    expect(serverFields(world, "a")).toMatchObject({ eventDate: DAY });
    expect(member.fields("a")).toEqual(serverFields(world, "a"));
    expect(noticesOf(member)).toContain(MEMBER_CONTENT_NOTICE);

    // A level alone is put back without a word, as on every device that is
    // not the host's (SHR-DEV-003); with another field, the whole edit is.
    member.edit("a", { protectionLevel: "full" });
    await settle();
    member.edit("a", { title: "改題", protectionLevel: "full" });
    await settle();

    expect(serverFields(world, "a")).toMatchObject({
      title: "新刊a",
      protectionLevel: ITEMS[0].protectionLevel ?? null,
    });
    expect(member.fields("a")).toEqual(serverFields(world, "a"));
  });

  // 監査 4番（2026-12-26）：実行・集中モードで予定数量を変えると、アプリが保護設定を
  // 「保護なし」から「削除のみ許可」へ上げる。数量は送り、保護設定はルームの値のままにする。
  it("is sent for a quantity changed with the raise the app makes for it, and the level stays the room's", async () => {
    const [host, member] = await given();
    const before = sends("member");

    member.edit("a", { quantity: 3, protectionLevel: "deletable" });
    await settle();

    expect(serverFields(world, "a")).toMatchObject({
      quantity: 3,
      protectionLevel: ITEMS[0].protectionLevel ?? null,
    });
    expect(member.fields("a")).toEqual(serverFields(world, "a"));
    expect(host.fields("a")).toEqual(serverFields(world, "a"));
    expect(attentionOf(member)).toEqual([]);
    expect(noticesOf(member)).not.toContain(MEMBER_CONTENT_NOTICE);
    // The change went in one request, and nothing is sent again after it.
    expect(sends("member") - before).toBe(1);
    await clock.settle(60_000);
    expect(sends("member") - before).toBe(1);

    // With another field of the content, both go.
    member.edit("a", {
      quantity: 4,
      title: "改題",
      protectionLevel: "deletable",
    });
    await settle();
    expect(serverFields(world, "a")).toMatchObject({
      quantity: 4,
      title: "改題",
      protectionLevel: ITEMS[0].protectionLevel ?? null,
    });
    expect(member.fields("a")).toEqual(serverFields(world, "a"));
    expect(noticesOf(member)).not.toContain(MEMBER_CONTENT_NOTICE);
  });

  it("asks about a quantity changed with the app's raise while the server could not be reached, without the level", async () => {
    const [, member] = await given();
    world.failNext("getRoom", new SharingServerError("network"));
    member.hint("offline");
    await clock.settle();
    expect(member.room().phase).toBe("reconnecting");

    member.edit("a", { quantity: 3, protectionLevel: "deletable" });
    await clock.settle(2_000);

    expect(member.room().attention).toEqual([
      expect.objectContaining({
        itemId: "a",
        kind: "offline",
        canReapply: true,
      }),
    ]);
    expect(member.fields("a")).toMatchObject({
      quantity: 3,
      protectionLevel: ITEMS[0].protectionLevel ?? null,
    });
    expect(noticesOf(member)).not.toContain(MEMBER_CONTENT_NOTICE);

    member.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await settle();
    expect(serverFields(world, "a")).toMatchObject({
      quantity: 3,
      protectionLevel: ITEMS[0].protectionLevel ?? null,
    });
    expect(member.fields("a")).toEqual(serverFields(world, "a"));
    expect(attentionOf(member)).toEqual([]);
  });

  it("is not a right to delete the item", async () => {
    const [host, member] = await given();

    member.remove("a");
    await settle();

    expect(world.items.get(ROOM_ID)?.get("a")?.deleted).toBe(false);
    expect(host.item("a")).toBeDefined();
    expect(noticesOf(member)).toContain(MEMBER_CONTENT_NOTICE);
  });

  it("is closed again once the member has dealt with the item", async () => {
    const [, member] = await given();
    member.edit("a", { purchaseStatus: "Purchased" });
    // Long enough for the handoff to be told as done.
    await clock.settle(60_000);
    expect(serverHandoff("host", "a")?.status).toBe("done");

    member.edit("a", { title: "後からの改題" });
    await settle();

    expect(serverFields(world, "a")).toMatchObject({ title: "新刊a" });
    expect(member.fields("a")).toMatchObject({ title: "新刊a" });
    expect(noticesOf(member)).toContain(MEMBER_CONTENT_NOTICE);
  });

  it("is closed to a member who does not hold the item", async () => {
    const [, , third] = await given();

    third.edit("a", { title: "持っていない人の改題" });
    await settle();

    expect(serverFields(world, "a")).toMatchObject({ title: "新刊a" });
    expect(third.fields("a")).toMatchObject({ title: "新刊a" });
    expect(noticesOf(third)).toContain(MEMBER_CONTENT_NOTICE);
  });
});

describe("many edits of held items at once", () => {
  it("go in requests of a few, so the rules read no more handoffs than they may", async () => {
    untrack();
    const count = HELD_EDIT_BATCH_LIMIT + 3;
    const ids = Array.from({ length: count }, (_, index) => `h${index}`);
    const items = ids.map((id, index) =>
      shoppingItem(id, { number: `${10 + index}a` }),
    );
    start(items);
    const [, member] = await given(ids, items);
    const before = sends("member");

    member.editMany(
      Object.fromEntries(ids.map((id) => [id, { title: `改題${id}` }])),
    );
    await settle();

    for (const id of ids)
      expect(serverFields(world, id)).toMatchObject({ title: `改題${id}` });
    expect(attentionOf(member)).toEqual([]);
    // 13 edits: one request of 10, and one of 3.
    expect(sends("member") - before).toBe(2);
  });
});

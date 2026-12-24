/**
 * What a device tells when another member deleted or added items (SHR-DEC-257,
 * SHR-DEC-258): a deletion is told as a deletion, also when several changes
 * arrive together, and an item that left this device's execute list is said
 * on the screen as well. The server is the in-memory fake.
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
  sharedDayHostStores,
  sharedDayMemberStores,
} from "../../../test/sharingSharedDayFixtures";
import type { ShoppingItem } from "../../../types/item";
import type { SyncNotice } from "../domain/syncState";
import { SHARED_SEND_DELAY_MS } from "./sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "./sharingSync";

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
/** The notices one member's changes of items left, as the panel keeps them. */
const told = (
  target: SyncDevice,
): Array<Pick<SyncNotice, "text"> & Partial<SyncNotice>> =>
  target.sync
    .getState()
    .notices.filter((notice) => notice.text.startsWith("ホストさんが"))
    .map(({ text, announce, roomId }) => ({
      text,
      ...(announce ? { announce, roomId } : {}),
    }));

describe("an item another member deleted", () => {
  it("is said on the screen when this device's execute list held it", async () => {
    const host = device("host", ["a"]);
    const member = device("member", ["b", "c"]);
    const third = device("third", ["d"]);
    await settle();

    host.remove("b");
    await settle();

    // (The application takes the item out of the list; the one of these
    // tests does not, and `externalItemChanges.test.ts` covers that.)
    expect(told(member)).toEqual([
      {
        text: "ホストさんが「サークルb / 新刊b」を削除したため、あなたの実行リストから外れました。",
        announce: true,
        roomId: ROOM_ID,
      },
    ]);
    // Whoever did not hold it is told in the panel only, as before.
    expect(told(third)).toEqual([
      { text: "ホストさんが「サークルb / 新刊b」を削除しました。" },
    ]);
    // The device that deleted it is not told.
    expect(told(host)).toEqual([]);
  });

  it("is summed up as a deletion when several arrive together", async () => {
    const host = device("host", ["a"]);
    const member = device("member", ["b"]);
    const third = device("third", ["d"]);
    await settle();

    host.remove("b");
    host.remove("c");
    await settle();

    expect(told(member)).toEqual([
      {
        text: "ホストさんが2件のアイテムを削除しました。うち1件は、あなたの実行リストから外れました。",
        announce: true,
        roomId: ROOM_ID,
      },
    ]);
    expect(told(third)).toEqual([
      { text: "ホストさんが2件のアイテムを削除しました。" },
    ]);
  });

  it("says so for all of them when every deleted item was in the list", async () => {
    const host = device("host", ["a"]);
    const member = device("member", ["b", "c"]);
    await settle();

    host.remove("b");
    host.remove("c");
    await settle();

    expect(told(member)).toEqual([
      {
        text: "ホストさんが2件のアイテムを削除したため、あなたの実行リストから外れました。",
        announce: true,
        roomId: ROOM_ID,
      },
    ]);
  });
});

describe("changes of one member that arrive together", () => {
  it("are told apart by what was done", async () => {
    const host = device("host", ["a"]);
    const member = device("member", []);
    await settle();

    host.remove("b");
    host.editMany({
      c: { purchaseStatus: "Purchased" },
      d: { purchaseStatus: "SoldOut" },
    });
    await settle();

    expect(told(member)).toEqual([
      { text: "ホストさんが2件のアイテムを変更しました。" },
      { text: "ホストさんが「サークルb / 新刊b」を削除しました。" },
    ]);
  });
});

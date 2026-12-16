/**
 * The marks of the items other members hold in their execute lists
 * (SHR-DEC-034, SHR-DEC-035): worked out on each device from the routes of
 * the other members. The server is the in-memory fake.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  EVENT_NAME,
  ROOM_ID,
  createManualClock,
  createPlacementStores,
  createSyncDevice,
  seedRoom,
  trackDigests,
  type ManualClock,
  type PlacementStores,
  type SharedStores,
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import {
  SHARED_DAY,
  sharedDayHostStores,
  sharedDayMemberStores,
} from "../../../test/sharingSharedDayFixtures";
import type { ShoppingItem } from "../../../types/item";
import {
  MEMBER_UNCONFIRMED_MS,
  type MemberPlacementMark,
} from "../domain/otherMemberPlacements";
import { SharingServerError } from "../domain/serverErrors";
import { SHARED_SEND_DELAY_MS } from "./sharingMapRouteSync";
import { PLACEMENT_BATCH_MS, PLACEMENT_CHECK_MS } from "./sharingSync";

const DAY = SHARED_DAY;

const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
  shoppingItem("d", { number: "03a" }),
];
const hostStores = sharedDayHostStores;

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

/** The device the tests look at: the host, with the marks worked out. */
const host = (
  placements: PlacementStores = createPlacementStores(),
  shared: SharedStores = hostStores(["a"]),
): SyncDevice =>
  createSyncDevice(world, clock, {
    uid: "host",
    role: "host",
    items: ITEMS,
    shared,
    placements,
  });
/** Another member's device; it sends its own route as M4b does. */
const member = (uid: string, execute: string[]): SyncDevice =>
  createSyncDevice(world, clock, {
    uid,
    role: "member",
    items: ITEMS,
    shared: sharedDayMemberStores(execute),
  });
const calls = (call: string): number =>
  world.calls.filter((entry) => entry === call).length;
/** Everything sent, received and gathered into the marks. */
const settleMarks = () =>
  clock.settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);
const marksOf = (
  device: SyncDevice,
  itemId: string,
): readonly MemberPlacementMark[] =>
  device.room().placements?.byItem.get(itemId) ?? [];
const holders = (device: SyncDevice): Record<string, string[]> =>
  Object.fromEntries(
    [...(device.room().placements?.byItem ?? [])]
      .map(([itemId, marks]): [string, string[]] => [
        itemId,
        marks.map((mark) => mark.uid),
      ])
      .sort(([left], [right]) => left.localeCompare(right)),
  );
const setExecute = (device: SyncDevice, execute: string[]): void =>
  device.save((draft) => {
    draft.executeModeItems[EVENT_NAME] = { [DAY]: execute };
  });
const offline = (): void => {
  world.down = () => new SharingServerError("network");
  world.staleListeners();
};
const infoNotices = (device: SyncDevice): string[] =>
  device.sync
    .getState()
    .notices.filter((notice) => notice.tone === "info")
    .map((notice) => notice.text);

describe("the marks of other members' execute lists", () => {
  it("follows the routes of every other member and marks what they hold", async () => {
    const a = host();
    member("member", ["c", "a"]);
    member("third", ["c"]);
    await settleMarks();

    expect(calls("host watchRoutes")).toBe(2);
    expect(a.room().placements?.source).toBe("live");
    // In the order of the room's members; an item the device holds itself
    // is marked as well (it shows as held twice).
    expect(holders(a)).toEqual({ a: ["member"], c: ["member", "third"] });
    expect(marksOf(a, "c")[0]).toMatchObject({
      uid: "member",
      nickname: "メンバー1",
      dayKey: DAY,
      unconfirmed: false,
    });
    expect([...(a.room().placements?.hideable ?? [])].sort()).toEqual([
      "a",
      "c",
    ]);
    expect(a.room().hideOthers).toBe(false);
  });

  it("has no marks before the routes of every other member arrived", async () => {
    const a = host();
    member("member", ["c"]);
    await clock.settle();
    // The third member's routes were asked for and answered (none yet).
    await clock.settle(PLACEMENT_BATCH_MS);
    expect(a.room().placements?.source).toBe("live");
    expect(holders(a)).toEqual({ c: ["member"] });
  });

  it("gathers the changes of a moment and tells the screens once", async () => {
    const a = host();
    const b = member("member", ["c"]);
    const c = member("third", ["c"]);
    await settleMarks();
    const before = a.room().placements;
    const seen = new Set([before]);
    a.sync.subscribe(() => seen.add(a.room().placements));

    setExecute(b, ["c", "d"]);
    setExecute(c, ["b"]);
    await clock.settle(SHARED_SEND_DELAY_MS + 10);
    expect(a.room().routes?.watched.get("third")?.[0].itemIds).toEqual(["b"]);
    expect(a.room().placements).toBe(before);

    await clock.settle(PLACEMENT_BATCH_MS);
    expect(holders(a)).toEqual({ b: ["third"], c: ["member"], d: ["member"] });
    expect(seen.size).toBe(2);
    // The third member no longer holds it: the item's marks are new ones.
    expect(marksOf(a, "c")).not.toBe(before?.byItem.get("c"));
  });

  it("keeps every mark as it is while only the members' signs of life arrive", async () => {
    const a = host();
    member("member", ["c"]);
    member("third", ["b"]);
    await settleMarks();
    const before = a.room().placements;

    // Heartbeats and checks go on for ten minutes.
    await clock.settle(10 * 60_000);
    const after = a.room().placements;
    expect(after?.byItem.get("c")).toBe(before?.byItem.get("c"));
    expect(after?.byItem.get("b")).toBe(before?.byItem.get("b"));
    expect(after?.hideable).toBe(before?.hideable);
    // The time the members were confirmed did move.
    expect(after?.confirmedAt.get("member")).toBeGreaterThan(
      before?.confirmedAt.get("member") ?? 0,
    );
  });

  it("keeps following every member when the user stops looking at one route", async () => {
    const a = host();
    member("member", ["c"]);
    member("third", ["b"]);
    await settleMarks();
    const listeners = world.listenerCount();

    a.sync.watchRoutes(ROOM_ID, ["member"]);
    await clock.settle();
    expect(world.listenerCount()).toBe(listeners);
    a.sync.watchRoutes(ROOM_ID, []);
    await clock.settle();
    expect(world.listenerCount()).toBe(listeners);
    expect([...(a.room().routes?.watched.keys() ?? [])].sort()).toEqual([
      "member",
      "third",
    ]);
    expect(holders(a)).toEqual({ b: ["third"], c: ["member"] });
  });

  it("drops the marks of a member who left the room", async () => {
    const a = host();
    member("member", ["c"]);
    member("third", ["c", "b"]);
    await settleMarks();
    const listeners = world.listenerCount();

    await world.serverFor("third").leaveRoom({
      roomId: ROOM_ID,
      uid: "third",
      lists: { hostedRoomIds: [], joinedRoomIds: [] },
    });
    await clock.settle(PLACEMENT_BATCH_MS + 1_000);

    expect(holders(a)).toEqual({ c: ["member"] });
    expect(world.listenerCount()).toBeLessThan(listeners);
  });

  it("drops the mark of an item that was deleted", async () => {
    const a = host();
    member("member", ["c", "d"]);
    await settleMarks();
    expect(holders(a)).toEqual({ c: ["member"], d: ["member"] });

    a.remove("d");
    await clock.settle(PLACEMENT_BATCH_MS + 1_000);
    expect(holders(a)).toEqual({ c: ["member"] });
  });
});

describe("a member without a sign for a while", () => {
  it("turns unconfirmed after fifteen minutes and usual again with a new sign", async () => {
    const a = host();
    const b = member("member", ["c"]);
    member("third", ["b"]);
    await settleMarks();

    // The member's device goes away; the host's goes on.
    b.sync.stop();
    await clock.settle(MEMBER_UNCONFIRMED_MS - 2 * 60_000);
    expect(marksOf(a, "c")[0].unconfirmed).toBe(false);

    await clock.settle(5 * 60_000 + PLACEMENT_CHECK_MS);
    expect(marksOf(a, "c")[0].unconfirmed).toBe(true);
    expect(marksOf(a, "b")[0].unconfirmed).toBe(false);
    // What an unconfirmed member holds is not hidden by the filter.
    expect([...(a.room().placements?.hideable ?? [])]).toEqual(["b"]);

    await world.serverFor("member").touchMember(ROOM_ID, "member");
    await clock.settle(PLACEMENT_BATCH_MS + 1_000);
    expect(marksOf(a, "c")[0].unconfirmed).toBe(false);
    expect([...(a.room().placements?.hideable ?? [])].sort()).toEqual([
      "b",
      "c",
    ]);
  });

  it("does not move the states while this device cannot reach the server", async () => {
    const a = host();
    member("member", ["c"]);
    await settleMarks();
    const contact = a.room().placements?.asOf;

    offline();
    await clock.settle(MEMBER_UNCONFIRMED_MS + 10 * 60_000);

    expect(a.room().phase).not.toBe("live");
    expect(marksOf(a, "c")[0].unconfirmed).toBe(false);
    expect(a.room().placements?.asOf).toBeLessThan(
      clock.now() - MEMBER_UNCONFIRMED_MS,
    );
    expect(a.room().placements?.asOf).toBeGreaterThanOrEqual(contact ?? 0);
    expect(a.room().placements?.hideable.has("c")).toBe(true);
  });
});

describe("the copy kept for a start without a connection", () => {
  const reloaded = (
    before: SyncDevice,
    placements: PlacementStores,
  ): SyncDevice => {
    const source = before.source();
    const options = {
      uid: "host",
      role: "host" as const,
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
      placements,
    };
    before.sync.stop();
    return createSyncDevice(world, clock, options);
  };

  it("shows the marks as they were when the copy was made", async () => {
    const stores = createPlacementStores();
    const first = host(stores);
    member("member", ["c"]);
    member("third", ["b"]);
    await settleMarks();
    expect(stores.snapshots.has(ROOM_ID)).toBe(true);
    const live = first.room().placements;

    offline();
    const a = reloaded(first, stores);
    await clock.settle(MEMBER_UNCONFIRMED_MS + 10 * 60_000);

    const restored = a.room().placements;
    expect(restored?.source).toBe("restored");
    expect(holders(a)).toEqual({ b: ["third"], c: ["member"] });
    expect(restored?.asOf).toBe(live?.asOf);
    // Time that passed on this device alone makes nobody unconfirmed.
    expect(marksOf(a, "c")[0].unconfirmed).toBe(false);

    // An item taken into the own execute list while offline shows as held
    // twice, and an item deleted here loses its mark.
    setExecute(a, ["a", "c"]);
    a.remove("b");
    await clock.settle(PLACEMENT_CHECK_MS);
    expect([...(a.room().placements?.overlap ?? [])]).toEqual(["c"]);
    expect(holders(a)).toEqual({ c: ["member"] });
    expect(a.room().placements?.source).toBe("restored");

    world.down = null;
    a.hint("online");
    await clock.settle(60_000);
    expect(a.room().placements?.source).toBe("live");
  });

  it("is not shown to another account on the same device", async () => {
    const stores = createPlacementStores();
    const first = host(stores);
    member("member", ["c"]);
    await settleMarks();
    first.sync.stop();
    const kept = stores.snapshots.get(ROOM_ID) as { uid: string };
    stores.snapshots.set(ROOM_ID, { ...kept, uid: "someone-else" });

    offline();
    const a = host(stores);
    await clock.settle(60_000);
    expect(a.room().placements).toBeNull();
  });

  it("is thrown away when the room has ended, and no marks are shown", async () => {
    const stores = createPlacementStores();
    const a = host(stores);
    member("member", ["c"]);
    await settleMarks();
    expect(stores.snapshots.has(ROOM_ID)).toBe(true);

    await world.serverFor("host").closeRoom(ROOM_ID);
    await clock.settle(PLACEMENT_BATCH_MS + 1_000);

    expect(a.room()).toMatchObject({ phase: "stopped", placements: null });
    expect(stores.snapshots.has(ROOM_ID)).toBe(false);
  });

  it("is written again only when the routes or the members changed, or now and then", async () => {
    const stores = createPlacementStores();
    let writes = 0;
    const counted: PlacementStores = {
      hiddenRooms: stores.hiddenRooms,
      snapshots: new Proxy(stores.snapshots, {
        get(target, key) {
          const value = Reflect.get(target, key) as unknown;
          if (key === "set")
            return (room: string, snapshot: unknown) => {
              writes += 1;
              return target.set(room, snapshot);
            };
          return typeof value === "function"
            ? (value as (...values: unknown[]) => unknown).bind(target)
            : value;
        },
      }),
    };
    host(counted);
    const b = member("member", ["c"]);
    await settleMarks();
    const start = writes;
    expect(start).toBeGreaterThan(0);

    // Ten minutes of heartbeats: a write every two minutes at the most.
    await clock.settle(10 * 60_000);
    expect(writes - start).toBeLessThanOrEqual(5);
    const quiet = writes;

    setExecute(b, ["c", "d"]);
    await settleMarks();
    expect(writes).toBeGreaterThan(quiet);
  });
});

describe("hiding what other members hold", () => {
  it("keeps the choice for the device and the room", async () => {
    const stores = createPlacementStores();
    const first = host(stores);
    await clock.settle();
    expect(first.room().hideOthers).toBe(false);

    first.sync.setHideOthers(ROOM_ID, true);
    await clock.settle();
    expect(first.room().hideOthers).toBe(true);
    expect([...stores.hiddenRooms]).toEqual([ROOM_ID]);

    first.sync.stop();
    const again = host(stores);
    await clock.settle();
    expect(again.room().hideOthers).toBe(true);

    again.sync.setHideOthers(ROOM_ID, false);
    await clock.settle();
    expect(again.room().hideOthers).toBe(false);
    expect(stores.hiddenRooms.size).toBe(0);
  });

  it("offers nothing on a device that shares its items only", async () => {
    const a = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
      placements: createPlacementStores(),
    });
    await clock.settle();
    expect(a.room().placements).toBeUndefined();
    expect(a.room().hideOthers).toBeUndefined();
  });
});

describe("putting an item into the own execute list that another member holds", () => {
  it("is not refused, and says so once afterwards", async () => {
    const a = host(createPlacementStores(), hostStores(["a"]));
    member("member", ["c", "d"]);
    member("third", ["c"]);
    await settleMarks();
    // What was on the list at the start is not told about.
    expect(infoNotices(a)).toEqual([]);

    setExecute(a, ["a", "b"]);
    await clock.settle();
    expect(infoNotices(a)).toEqual([]);

    setExecute(a, ["a", "b", "c"]);
    await clock.settle();
    expect(a.source().executeModeItems[DAY]).toEqual(["a", "b", "c"]);
    expect(infoNotices(a)).toEqual([
      "「サークルc / 新刊c」は、メンバー1さんほか1人の実行リストにも入っています。",
    ]);
  });

  it("names the items held twice at once, and no longer when one side lets go", async () => {
    const a = host(createPlacementStores(), hostStores(["a"]));
    const b = member("member", ["a", "c"]);
    await settleMarks();
    expect([...(a.room().placements?.overlap ?? [])]).toEqual(["a"]);
    const marks = a.room().placements?.byItem;

    setExecute(a, ["a", "c"]);
    await clock.settle();
    expect([...(a.room().placements?.overlap ?? [])].sort()).toEqual([
      "a",
      "c",
    ]);
    // The marks themselves did not change.
    expect(a.room().placements?.byItem).toBe(marks);

    setExecute(b, ["c"]);
    await settleMarks();
    expect([...(a.room().placements?.overlap ?? [])]).toEqual(["c"]);
  });

  it("says the number when several items went in at once", async () => {
    const a = host(createPlacementStores(), hostStores([]));
    member("member", ["c", "d"]);
    await settleMarks();

    setExecute(a, ["b", "c", "d"]);
    await clock.settle();
    expect(infoNotices(a)).toEqual(["2件が、他の人の実行リストにもあります。"]);
  });
});

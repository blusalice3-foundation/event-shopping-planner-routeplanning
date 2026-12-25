/**
 * The account's own route on another device of the same account (protocol
 * 5.9, SHR-DEV-005): a device that has never sent the route of a day takes
 * what the room holds, asks when it has a list of its own, and never
 * replaces the room's route unasked. The server is the in-memory fake.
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
  createSyncDevice,
  seedRoom,
  trackDigests,
  type ManualClock,
  type SharedStores,
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import {
  createEventConsistency,
  type EventConsistencyV1,
} from "../../../types/consistency";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import { SharingServerError } from "../domain/serverErrors";
import { routeDayId, type RouteDocument } from "../domain/sharedMap";
import { describeRoomSync, ROUTE_RESTORED_TEXT } from "../domain/syncState";
import { SHARED_SEND_DELAY_MS } from "./sharingMapRouteSync";

const DAY = "1日目";
const MAP = "1日目マップ";
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
];
const borders = { top: null, right: null, bottom: null, left: null };
const dayMap = (): DayMapData => ({
  maxRow: 4,
  maxCol: 4,
  cells: [1, 2, 3].map((col) => ({
    row: 2,
    col,
    value: col === 1 ? "入口" : col - 1,
    backgroundColor: null,
    borders,
  })),
  mergedCells: [],
  blocks: [
    {
      name: "あ",
      startRow: 2,
      startCol: 1,
      endRow: 2,
      endCol: 3,
      numberCells: [
        { row: 2, col: 2, value: 1 },
        { row: 2, col: 3, value: 2 },
      ],
    },
  ],
});
const hall = (id: string, name: string): HallDefinition => ({
  id,
  name,
  vertices: [
    { row: 1, col: 1 },
    { row: 1, col: 4 },
    { row: 4, col: 4 },
    { row: 4, col: 1 },
  ],
  blockNames: ["あ"],
});
const consistency = (): EventConsistencyV1 => ({
  ...createEventConsistency(),
  days: {
    [DAY]: {
      selectedMapKey: null,
      mapless: null,
      maps: {
        [MAP]: {
          assignments: {},
          hallOrder: [],
          hallVisitLists: [],
          route: null,
        },
      },
    },
  },
});
const HOST_STORES = (): SharedStores => ({
  maps: { [MAP]: dayMap() },
  hallDefinitions: {
    [MAP]: [hall("hall-east", "東"), hall("hall-west", "西")],
  },
  consistency: consistency(),
  executeModeItems: { [DAY]: ["a", "b"] },
});

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};

beforeEach(() => {
  clock = createManualClock();
  untrack = trackDigests(clock);
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS, ["member"]);
});
afterEach(() => untrack());

const host = (): SyncDevice =>
  createSyncDevice(world, clock, {
    uid: "host",
    role: "host",
    items: ITEMS,
    shared: HOST_STORES(),
  });
/** A device of the member; with fresh stores it has just taken the room in. */
const member = (shared: SharedStores = {}): SyncDevice =>
  createSyncDevice(world, clock, {
    uid: "member",
    role: "member",
    items: ITEMS,
    shared,
  });
const calls = (call: string): number =>
  world.calls.filter((entry) => entry === call).length;
const settleSend = () => clock.settle(SHARED_SEND_DELAY_MS + 1_000);
const routeOf = async (uid: string): Promise<RouteDocument | undefined> =>
  world.routes
    .get(ROOM_ID)
    ?.get(uid)
    ?.get(await routeDayId(DAY));
const listOf = (device: SyncDevice): readonly string[] =>
  device.source().executeModeItems[DAY] ?? [];
const noticesOf = (device: SyncDevice): string[] =>
  device.sync.getState().notices.map((notice) => notice.text);

/**
 * The room with a route of the member that a first device sent and then was
 * lost: the list `order`, and the west hall before the east one.
 */
const lostDevice = async (
  order: readonly string[] = ["c", "a"],
): Promise<void> => {
  host();
  const first = member({ executeModeItems: { [DAY]: [...order] } });
  await clock.settle();
  first.save((draft) => {
    const context = draft.eventConsistency[EVENT_NAME].days[DAY].maps[MAP];
    context.hallOrder = ["hall-west", "hall-east"].map((hallId) => ({
      hall: { kind: "map", mapKey: MAP, hallId },
      priority: "none",
    }));
  });
  await settleSend();
  first.sync.stop();
};

describe("a device that took the room in", () => {
  // 完了条件：別の端末で、実行リストとホールの順番が戻る。
  it("takes the account's route from the room into an empty execute list", async () => {
    await lostDevice();
    const sent = (await routeOf("member"))!;
    expect(sent.itemIds).toEqual(["c", "a"]);
    const puts = calls("member putRoute");

    const second = member();
    await settleSend();

    expect(listOf(second)).toEqual(["c", "a"]);
    // The halls in the order the first device chose. The app's own rule adds
    // the group of the items that belong to no hall after them.
    expect(
      second
        .source()
        .consistency?.days[
          DAY
        ]?.maps[MAP]?.hallOrder.flatMap((group) => (group.hall ? [group.hall.hallId] : [])),
    ).toEqual(["hall-west", "hall-east"]);
    expect(second.routesTaken).toHaveLength(1);
    expect(noticesOf(second)).toContain(ROUTE_RESTORED_TEXT);
    expect(second.room().routes).toMatchObject({
      restoreDays: [],
      problem: null,
    });
    // The room's route was not replaced by an empty one.
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);
    expect(calls("member putRoute")).toBeLessThanOrEqual(puts + 1);
  });

  it("leaves the mode of the day as it is", async () => {
    await lostDevice();
    const second = member();
    await settleSend();
    expect(second.snapshot().dayModes).toEqual({});
  });

  it("sends its next change as the version after the room's", async () => {
    await lostDevice();
    const second = member();
    await settleSend();
    const before = (await routeOf("member"))!.rowVersion;

    second.save((draft) => {
      draft.executeModeItems[EVENT_NAME] = { [DAY]: ["a", "c", "b"] };
    });
    await settleSend();

    const route = (await routeOf("member"))!;
    expect(route.itemIds).toEqual(["a", "c", "b"]);
    expect(route.rowVersion).toBe(before + 1);
    expect(second.room().routes).toMatchObject({
      unsent: false,
      problem: null,
    });
  });

  it("leaves out the items this device does not have", async () => {
    await lostDevice(["c", "a", "b"]);
    // The route still names an item that the room no longer holds.
    const routes = world.routes.get(ROOM_ID)!.get("member")!;
    const dayId = await routeDayId(DAY);
    routes.set(dayId, {
      ...routes.get(dayId)!,
      itemIds: ["c", "gone", "b"],
    });

    const second = member();
    await settleSend();
    expect(listOf(second)).toEqual(["c", "b"]);
  });

  it("looks at the server once, and not again after a reload", async () => {
    await lostDevice();
    const lists = calls("member listRoutes");
    const second = member();
    await settleSend();
    expect(calls("member listRoutes")).toBe(lists + 1);

    second.save((draft) => {
      draft.executeModeItems[EVENT_NAME] = { [DAY]: ["a"] };
    });
    await settleSend();
    const source = second.source();
    second.sync.stop();
    createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: second.items(),
      replicas: second.stored(),
      sharedStates: second.sharedStates,
      shared: {
        maps: { ...source.maps },
        hallDefinitions: { ...source.hallDefinitions } as Record<
          string,
          HallDefinition[]
        >,
        consistency: source.consistency,
        executeModeItems: { ...source.executeModeItems },
      },
    });
    await settleSend();
    expect(calls("member listRoutes")).toBe(lists + 1);
  });

  it("reads nothing more when the room holds no route of the account", async () => {
    host();
    const only = member();
    await settleSend();
    expect(calls("member listRoutes")).toBe(1);
    expect(only.routesTaken).toEqual([]);
    expect(noticesOf(only)).not.toContain(ROUTE_RESTORED_TEXT);

    only.save((draft) => {
      draft.executeModeItems[EVENT_NAME] = { [DAY]: ["b"] };
    });
    await settleSend();
    expect((await routeOf("member"))?.itemIds).toEqual(["b"]);
    expect(calls("member listRoutes")).toBe(1);
  });

  it("tries again later when the device cannot save the route", async () => {
    await lostDevice();
    const second = member();
    second.refuseRoutes = true;
    await settleSend();
    expect(listOf(second)).toEqual([]);
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);

    second.refuseRoutes = false;
    await clock.settle(60_000);
    expect(listOf(second)).toEqual(["c", "a"]);
  });
});

describe("a device with a list of its own", () => {
  /** The event existed on the device before the room was taken in. */
  const attached = (): SyncDevice =>
    member({ executeModeItems: { [DAY]: ["b"] } });

  // 完了条件：既にあるイベントへ結び付けた直後は、黙って置き換えず、黙って上書きもしない。
  it("asks instead of replacing either side, and sends nothing meanwhile", async () => {
    await lostDevice();
    const puts = calls("member putRoute");
    const second = attached();
    await settleSend();

    expect(second.room().routes?.restoreDays).toEqual([DAY]);
    expect(describeRoomSync(second.room())).toMatchObject({
      tone: "attention",
      label: "回る順番を選択",
    });
    expect(listOf(second)).toEqual(["b"]);
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);
    expect(calls("member putRoute")).toBe(puts);

    // A change of the list while the question is open is not sent either.
    second.save((draft) => {
      draft.executeModeItems[EVENT_NAME] = { [DAY]: ["b", "a"] };
    });
    await settleSend();
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);
    expect(calls("member putRoute")).toBe(puts);
  });

  it("takes the server's route when the user chooses it", async () => {
    await lostDevice();
    const second = attached();
    await settleSend();

    await second.sync.answerRouteRestore(ROOM_ID, "server");
    await settleSend();

    expect(listOf(second)).toEqual(["c", "a"]);
    expect(second.room().routes?.restoreDays).toEqual([]);
    expect(noticesOf(second)).toContain(ROUTE_RESTORED_TEXT);
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);
  });

  it("sends the device's route as the next version when the user keeps it", async () => {
    await lostDevice();
    const before = (await routeOf("member"))!.rowVersion;
    const second = attached();
    await settleSend();

    await second.sync.answerRouteRestore(ROOM_ID, "device");
    await settleSend();

    expect(listOf(second)).toEqual(["b"]);
    expect(second.room().routes).toMatchObject({
      restoreDays: [],
      unsent: false,
      problem: null,
    });
    const route = (await routeOf("member"))!;
    expect(route.itemIds).toEqual(["b"]);
    expect(route.rowVersion).toBe(before + 1);
    expect(second.routesTaken).toEqual([]);
  });

  it("asks again after a reload while the question is open", async () => {
    await lostDevice();
    const second = attached();
    await settleSend();
    second.sync.stop();

    const again = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: ITEMS,
      sharedStates: second.sharedStates,
      shared: { executeModeItems: { [DAY]: ["b"] } },
    });
    await settleSend();
    expect(again.room().routes?.restoreDays).toEqual([DAY]);
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);
  });

  it("does not ask when both sides hold the same route", async () => {
    host();
    const first = member({ executeModeItems: { [DAY]: ["b"] } });
    await settleSend();
    first.sync.stop();
    const puts = calls("member putRoute");

    const second = member({ executeModeItems: { [DAY]: ["b"] } });
    await settleSend();

    expect(second.room().routes?.restoreDays).toEqual([]);
    expect(second.routesTaken).toEqual([]);
    expect(calls("member putRoute")).toBe(puts);
    expect(second.routeStates()).toEqual([
      expect.objectContaining({ dayKey: DAY, rowVersion: 1, unsent: false }),
    ]);
  });
});

// 5番（2026-12-25。D2：要件 SHR-DEV-005 が正）。前もって room を取り込んだ予備の端末は、
// その時点で server に route が無くても、その日の route を送るまでは、つながるたびに比べ直す。
describe("a spare device that took the room in before the account had a route", () => {
  /**
   * The spare device takes the room in while the room holds no route of the
   * account, and is closed. The main device then sends `order`. Returns what
   * opens the spare device again, with the list `own`.
   */
  const preparedBefore = async (
    own: readonly string[] = [],
    order: readonly string[] = ["c", "a"],
  ) => {
    host();
    const spare = member();
    await settleSend();
    expect(spare.routeStates()).toEqual([
      expect.objectContaining({ dayKey: DAY, rowVersion: 0, sent: null }),
    ]);
    const source = spare.source();
    spare.sync.stop();

    const main = member({ executeModeItems: { [DAY]: [...order] } });
    await settleSend();
    main.sync.stop();
    expect((await routeOf("member"))?.itemIds).toEqual([...order]);

    return () =>
      createSyncDevice(world, clock, {
        uid: "member",
        role: "member",
        items: spare.items(),
        replicas: spare.stored(),
        sharedStates: spare.sharedStates,
        shared: {
          maps: { ...source.maps },
          hallDefinitions: { ...source.hallDefinitions } as Record<
            string,
            HallDefinition[]
          >,
          consistency: source.consistency,
          executeModeItems: own.length ? { [DAY]: [...own] } : {},
        },
      });
  };

  it("takes the route the main device sent later into its empty list", async () => {
    const open = await preparedBefore();
    const puts = calls("member putRoute");

    const spare = open();
    await settleSend();

    expect(listOf(spare)).toEqual(["c", "a"]);
    expect(noticesOf(spare)).toContain(ROUTE_RESTORED_TEXT);
    expect(spare.room().routes).toMatchObject({
      restoreDays: [],
      problem: null,
    });
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);
    expect(calls("member putRoute")).toBe(puts);
  });

  it("asks, and replaces nothing, when it holds a list of its own by then", async () => {
    const open = await preparedBefore(["b"]);
    const puts = calls("member putRoute");

    const spare = open();
    await settleSend();

    expect(spare.room().routes?.restoreDays).toEqual([DAY]);
    expect(listOf(spare)).toEqual(["b"]);
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);
    expect(calls("member putRoute")).toBe(puts);
  });

  it("looks again when it finds the server again, while it stayed open", async () => {
    host();
    const spare = member();
    await settleSend();

    // The main device sends its route while the spare one is open: the
    // spare one does not hear of it.
    const main = member({ executeModeItems: { [DAY]: ["c", "a"] } });
    await settleSend();
    main.sync.stop();
    expect(listOf(spare)).toEqual([]);

    // The spare device loses the server and finds it again.
    world.down = () => new SharingServerError("network");
    world.staleListeners();
    await clock.settle(1_000);
    world.down = null;
    world.announce(ROOM_ID);
    spare.hint("online");
    await clock.settle(SHARED_SEND_DELAY_MS + 60_000);

    expect(listOf(spare)).toEqual(["c", "a"]);
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);
  });

  it("compares once for each time it is live again, and not for each change", async () => {
    const open = await preparedBefore();
    const spare = open();
    await settleSend();
    const lists = calls("member listRoutes");

    // The route was taken in: the day is no longer one it has never sent.
    spare.save((draft) => {
      draft.executeModeItems[EVENT_NAME] = { [DAY]: ["a", "c"] };
    });
    await settleSend();
    expect((await routeOf("member"))?.itemIds).toEqual(["a", "c"]);
    expect(calls("member listRoutes")).toBe(lists);
  });
});

describe("the user's request for the server's routes", () => {
  /** A device in use, and a route that another device sent afterwards. */
  const inUse = async (
    own: readonly string[],
    other: readonly string[],
  ): Promise<SyncDevice> => {
    host();
    const device = member({ executeModeItems: { [DAY]: [...own] } });
    await settleSend();
    const routes = world.routes.get(ROOM_ID)?.get("member") ?? new Map();
    const dayId = await routeDayId(DAY);
    const current = routes.get(dayId) as RouteDocument | undefined;
    routes.set(dayId, {
      dayKey: DAY,
      itemIds: [...other],
      hallOrder: [],
      hallVisitLists: [],
      rowVersion: (current?.rowVersion ?? 0) + 1,
      updatedAt: clock.now(),
    });
    if (!world.routes.get(ROOM_ID)?.has("member")) {
      if (!world.routes.has(ROOM_ID)) world.routes.set(ROOM_ID, new Map());
      world.routes.get(ROOM_ID)!.set("member", routes);
    }
    return device;
  };

  it("does not take another device's route by itself on a device in use", async () => {
    const device = await inUse(["b"], ["c", "a"]);
    await settleSend();
    expect(listOf(device)).toEqual(["b"]);
    expect(device.room().routes?.restoreDays).toEqual([]);
  });

  it("asks when the device has a list of its own", async () => {
    const device = await inUse(["b"], ["c", "a"]);

    const outcome = device.sync.restoreRoutes(ROOM_ID);
    await clock.settle();
    expect(await outcome).toBe("asked");
    expect(device.room().routes?.restoreDays).toEqual([DAY]);
    expect(listOf(device)).toEqual(["b"]);

    await device.sync.answerRouteRestore(ROOM_ID, "server");
    await settleSend();
    expect(listOf(device)).toEqual(["c", "a"]);
    expect((await routeOf("member"))?.itemIds).toEqual(["c", "a"]);
  });

  it("takes the route without a question when the device's list is empty", async () => {
    const device = await inUse([], ["c", "a"]);

    const outcome = device.sync.restoreRoutes(ROOM_ID);
    await clock.settle();
    expect(await outcome).toBe("restored");
    expect(listOf(device)).toEqual(["c", "a"]);
    expect(device.room().routes?.restoreDays).toEqual([]);
  });

  it("says so when the device holds what the server holds", async () => {
    host();
    const device = member({ executeModeItems: { [DAY]: ["b"] } });
    await settleSend();

    const outcome = device.sync.restoreRoutes(ROOM_ID);
    await clock.settle();
    expect(await outcome).toBe("same");
    expect(device.routesTaken).toEqual([]);
  });

  it("says so when the server holds no route of the account", async () => {
    host();
    const device = member();
    await settleSend();

    const outcome = device.sync.restoreRoutes(ROOM_ID);
    await clock.settle();
    expect(await outcome).toBe("none");
  });

  it("takes nothing in while the server cannot be reached", async () => {
    const device = await inUse([], ["c", "a"]);
    world.down = () => new SharingServerError("network");
    world.staleListeners();
    await clock.settle(60_000);

    const outcome = device.sync.restoreRoutes(ROOM_ID);
    await clock.settle();
    expect(await outcome).toBe("unavailable");
    expect(listOf(device)).toEqual([]);
  });

  it("answers for a room that is not followed", async () => {
    host();
    const device = member();
    await clock.settle();
    expect(await device.sync.restoreRoutes("another-room")).toBe("unavailable");
    await expect(
      device.sync.answerRouteRestore("another-room", "server"),
    ).resolves.toBeUndefined();
  });
});

describe("a host's device that took the room in", () => {
  it("takes the host's own route after the room's maps and settings", async () => {
    const first = host();
    await settleSend();
    expect((await routeOf("host"))?.itemIds).toEqual(["a", "b"]);
    first.sync.stop();
    const deletes = calls("host deleteMap");

    const second = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
      shared: {},
      mapsSeeded: false,
    });
    await settleSend();

    expect(second.mapsSeeded()).toBe(true);
    expect(calls("host deleteMap")).toBe(deletes);
    expect(listOf(second)).toEqual(["a", "b"]);
    expect((await routeOf("host"))?.itemIds).toEqual(["a", "b"]);
  });
});

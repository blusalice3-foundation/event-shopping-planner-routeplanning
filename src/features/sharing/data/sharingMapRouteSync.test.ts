/**
 * The maps, halls, per-day settings and routes of a room between devices
 * (M4b). The server is the in-memory fake; each device takes received maps
 * and settings in through the application's own plan.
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
  serverFields,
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
import {
  inPlaceMapCodec,
  MAP_CODEC_FAILURE_TEXT,
  MapCodecError,
} from "../domain/mapCodec";
import { SharingServerError } from "../domain/serverErrors";
import {
  buildSharedRoute,
  MAP_SHARE_PROBLEM_TEXT,
  routeDayId,
} from "../domain/sharedMap";
import {
  MAPS_NOT_SEEDED_TEXT,
  SHARED_SEND_DELAY_MS,
} from "./sharingMapRouteSync";

const DAY = "1日目";
const MAP = "1日目マップ";
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
];
const borders = { top: null, right: null, bottom: null, left: null };

/** A small map with one block; `mark` makes two maps differ in content. */
const dayMap = (mark = "入口", size = 4): DayMapData => ({
  maxRow: size,
  maxCol: size,
  cells: [1, 2, 3].map((col) => ({
    row: 2,
    col,
    value: col === 1 ? mark : col - 1,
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
/** The settings of a day that uses `MAP`, with an order of halls. */
const consistency = (hallIds: readonly string[] = []): EventConsistencyV1 => ({
  ...createEventConsistency(),
  days: {
    [DAY]: {
      selectedMapKey: null,
      mapless: null,
      maps: {
        [MAP]: {
          assignments: {},
          hallOrder: hallIds.map((hallId) => ({
            hall: { kind: "map", mapKey: MAP, hallId },
            priority: "none",
          })),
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
  consistency: consistency(["hall-east", "hall-west"]),
  executeModeItems: { [DAY]: ["a", "b"] },
});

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

const host = (shared: SharedStores = HOST_STORES()): SyncDevice =>
  createSyncDevice(world, clock, {
    uid: "host",
    role: "host",
    items: ITEMS,
    shared,
  });
const member = (uid = "member", shared: SharedStores = {}): SyncDevice =>
  createSyncDevice(world, clock, {
    uid,
    role: "member",
    items: ITEMS,
    shared,
  });
const calls = (call: string): number =>
  world.calls.filter((entry) => entry === call).length;
const serverMaps = () => [...(world.maps.get(ROOM_ID)?.values() ?? [])];
const settleSend = () => clock.settle(SHARED_SEND_DELAY_MS + 1_000);
const hallsOf = (device: SyncDevice, key = MAP) =>
  device.source().hallDefinitions[key] ?? [];

describe("distributing maps and halls", () => {
  // 完了条件：hostの地図とhallが、memberの端末で同じ内容（hashが一致）になる。
  // hallのIDがhostと一致する。
  it("gives a member the host's map with the same hash and the same hall IDs", async () => {
    const a = host();
    const b = member();
    await clock.settle();

    const [sent] = serverMaps();
    expect(serverMaps()).toHaveLength(1);
    expect(sent.catalog.mapKey).toBe(MAP);
    expect(world.rooms.get(ROOM_ID)?.mapIds).toEqual([sent.catalog.mapId]);
    expect(sent.catalog.contentHash).toBe(
      await inPlaceMapCodec.digest(a.source().maps[MAP]),
    );

    const received = b.source().maps[MAP];
    expect(received).toBeDefined();
    expect(await inPlaceMapCodec.digest(received)).toBe(
      sent.catalog.contentHash,
    );
    expect(hallsOf(b)).toEqual(hallsOf(a));
    expect(hallsOf(b).map((entry) => entry.id)).toEqual([
      "hall-east",
      "hall-west",
    ]);
    expect(b.room().maps).toMatchObject({
      working: false,
      problems: [],
      settled: true,
    });
    expect(a.room().maps).toMatchObject({
      working: false,
      unsent: false,
      problems: [],
      settled: true,
    });
    expect(b.mapStates()).toEqual([
      expect.objectContaining({
        mapId: sent.catalog.mapId,
        contentHash: sent.catalog.contentHash,
        state: "applied",
      }),
    ]);
    // The body was fetched once, and the member never writes a map.
    expect(calls("member getMapParts")).toBe(1);
    expect(calls("member putMap")).toBe(0);
    expect(calls("member putLayout")).toBe(0);
  });

  it("names the map of the day and the host's choice of a hall for an item", async () => {
    const stores = HOST_STORES();
    stores.consistency!.days[DAY].maps[MAP].assignments = {
      b: { kind: "map", mapKey: MAP, hallId: "hall-west" },
    };
    host(stores);
    const b = member();
    await clock.settle();

    expect(world.layouts.get(ROOM_ID)?.days[DAY]).toEqual({
      selectedMapKey: MAP,
      simpleHalls: [],
      assignments: { b: { kind: "map", mapKey: MAP, hallId: "hall-west" } },
    });
    expect(b.source().consistency?.days[DAY]?.maps[MAP]?.assignments).toEqual({
      b: { kind: "map", mapKey: MAP, hallId: "hall-west" },
    });
  });

  it("does not fetch a map the member already holds with the same content", async () => {
    host();
    const b = member("member", { maps: { [MAP]: dayMap() } });
    await clock.settle();

    expect(calls("member getMapParts")).toBe(0);
    // The halls still arrive: they travel with the catalog.
    expect(hallsOf(b).map((entry) => entry.id)).toEqual([
      "hall-east",
      "hall-west",
    ]);
  });

  // 完了条件：hostがblockやhallを変えると、memberの端末へ届く。memberの表示位置と
  // 回転が保たれる。
  it("sends a change of halls without the body, and keeps the member's view of the map", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    const viewport = { scale: 2, offsetX: 30, offsetY: 40 };
    const rotation = { initialAngle: 0, mapTabAngle: 90, focusModeAngle: 0 };
    b.save((draft) => {
      draft.mapViewportSettings[EVENT_NAME] = { [MAP]: viewport };
      draft.mapRotationSettings[EVENT_NAME] = { [MAP]: rotation };
    });
    await clock.settle();
    const before = serverMaps()[0].catalog;
    const partsFetched = calls("member getMapParts");

    a.save((draft) => {
      draft.hallDefinitions[EVENT_NAME][MAP] = [
        hall("hall-east", "東（改）"),
        hall("hall-west", "西"),
        hall("hall-south", "南"),
      ];
    });
    await settleSend();

    const after = serverMaps()[0].catalog;
    expect(after.contentVersion).toBe(before.contentVersion);
    expect(after.contentHash).toBe(before.contentHash);
    expect(after.rowVersion).toBe(before.rowVersion + 1);
    expect(hallsOf(b)).toEqual(hallsOf(a));
    expect(hallsOf(b).map((entry) => entry.name)).toEqual([
      "東（改）",
      "西",
      "南",
    ]);
    expect(calls("member getMapParts")).toBe(partsFetched);
    expect(b.snapshot().mapViewportSettings[EVENT_NAME][MAP]).toEqual(viewport);
    expect(b.snapshot().mapRotationSettings[EVENT_NAME][MAP]).toEqual(rotation);
  });

  it("sends a change of the blocks as a new version of the body", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    const viewport = { scale: 3, offsetX: 5, offsetY: 6 };
    b.save((draft) => {
      draft.mapViewportSettings[EVENT_NAME] = { [MAP]: viewport };
    });
    const before = serverMaps()[0].catalog;

    a.save((draft) => {
      const map = draft.mapData[EVENT_NAME][MAP] as DayMapData;
      map.blocks = [{ ...map.blocks[0], name: "い" }];
    });
    await settleSend();

    const after = serverMaps()[0].catalog;
    expect(after.mapId).toBe(before.mapId);
    expect(after.contentVersion).toBe(before.contentVersion + 1);
    expect(after.contentHash).not.toBe(before.contentHash);
    expect(b.source().maps[MAP].blocks[0].name).toBe("い");
    expect(await inPlaceMapCodec.digest(b.source().maps[MAP])).toBe(
      after.contentHash,
    );
    // The same range of cells: the member's position on the map stays.
    expect(b.snapshot().mapViewportSettings[EVENT_NAME][MAP]).toEqual(viewport);
  });

  // 続けて行った変更はまとめ、最後の状態だけを送る（protocol 5.8）。
  it("gathers changes made in a row and sends the last state once", async () => {
    const a = host();
    await clock.settle();
    const puts = calls("host putMap");

    for (const name of ["一", "二", "三"]) {
      a.save((draft) => {
        draft.hallDefinitions[EVENT_NAME][MAP] = [hall("hall-east", name)];
      });
      await clock.settle(1_000);
    }
    expect(calls("host putMap")).toBe(puts);
    await settleSend();

    expect(calls("host putMap")).toBe(puts + 1);
    expect(serverMaps()[0].catalog.halls.map((entry) => entry.name)).toEqual([
      "三",
    ]);
  });

  it("writes nothing when the host saves a change the room does not hold", async () => {
    const a = host();
    await clock.settle();
    const puts = calls("host putMap");
    const layouts = calls("host putLayout");

    a.edit("a", { purchaseStatus: "Purchased" });
    await settleSend();

    expect(calls("host putMap")).toBe(puts);
    expect(calls("host putLayout")).toBe(layouts);
    expect(a.room().maps?.working).toBe(false);
  });

  it("takes a map the host no longer has out of the room", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    expect(serverMaps()).toHaveLength(1);

    a.save((draft) => {
      delete draft.mapData[EVENT_NAME][MAP];
      delete draft.hallDefinitions[EVENT_NAME][MAP];
    });
    await settleSend();

    expect(serverMaps()).toEqual([]);
    expect(world.rooms.get(ROOM_ID)?.mapIds).toEqual([]);
    expect(world.layouts.get(ROOM_ID)?.days[DAY]?.selectedMapKey).toBeNull();
    // The member keeps the copy it received; only the record of it goes.
    expect(b.source().maps[MAP]).toBeDefined();
    expect(b.mapStates()).toEqual([]);
  });
});

describe("a map that cannot be used", () => {
  // 完了条件：壊れた地図、上限を超える地図、版の合わない part を反映しない。
  // その場合も購入の記録の共有が続く。
  it("does not take in a broken body, and the purchase records go on", async () => {
    const a = host();
    await clock.settle();
    const sent = serverMaps()[0];
    const part = sent.parts.get(0)!;
    sent.parts.set(0, {
      ...part,
      data: part.data.map((byte, index) => (index > 12 ? byte ^ 0xff : byte)),
    });

    const b = member();
    await clock.settle();

    expect(b.source().maps[MAP]).toBeUndefined();
    expect(b.room().maps?.problems).toEqual([
      `地図「${MAP}」を反映していません（${MAP_CODEC_FAILURE_TEXT.corrupt}）。`,
    ]);
    expect(b.mapStates()).toEqual([
      expect.objectContaining({ state: "rejected", failure: "corrupt" }),
    ]);
    expect(b.room().phase).toBe("live");

    b.edit("a", { purchaseStatus: "Purchased", price: 900 });
    await clock.settle();
    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      price: 900,
    });
    expect(a.fields("a")).toEqual(b.fields("a"));

    // The same bytes are not fetched again when the catalog arrives again.
    const fetched = calls("member getMapParts");
    world.announce(ROOM_ID);
    await clock.settle();
    expect(calls("member getMapParts")).toBe(fetched);
    // The user's "check again" tries once more.
    await b.sync.refresh(ROOM_ID);
    await clock.settle();
    expect(calls("member getMapParts")).toBe(fetched + 1);
  });

  it("does not take in parts of another version than the catalog, and takes the next one", async () => {
    const a = host();
    await clock.settle();
    const sent = serverMaps()[0];
    const good = sent.parts.get(0)!;
    sent.parts.set(0, { ...good, contentVersion: good.contentVersion + 1 });

    const b = member();
    await clock.settle();

    expect(b.source().maps[MAP]).toBeUndefined();
    expect(b.room().maps?.problems).toEqual([
      `地図「${MAP}」を反映していません（${MAP_CODEC_FAILURE_TEXT["parts-mismatch"]}）。`,
    ]);
    // Not remembered as refused: the host may be in the middle of a write.
    expect(b.mapStates()).toEqual([]);

    sent.parts.set(0, good);
    world.announce(ROOM_ID);
    await clock.settle();
    expect(b.source().maps[MAP]).toBeDefined();
    expect(b.room().maps?.problems).toEqual([]);
    expect(a.room().phase).toBe("live");
  });

  it("does not take in a body whose content is not what the catalog says", async () => {
    host();
    await clock.settle();
    const sent = serverMaps()[0];
    sent.catalog = { ...sent.catalog, contentHash: "0".repeat(64) };

    const b = member();
    await clock.settle();

    expect(b.source().maps[MAP]).toBeUndefined();
    expect(b.room().maps?.problems).toHaveLength(1);
    expect(b.mapStates()).toEqual([
      expect.objectContaining({ state: "rejected" }),
    ]);
  });

  it("leaves a map over the limit out, says so, and still shares the rest", async () => {
    const stores = HOST_STORES();
    stores.maps = { ...stores.maps, 大きい地図: dayMap("大") };
    stores.codec = {
      ...inPlaceMapCodec,
      pack: async (map) => {
        if (map.cells[0]?.value === "大") throw new MapCodecError("too-large");
        return inPlaceMapCodec.pack(map);
      },
    };
    const a = host(stores);
    const b = member();
    await clock.settle();

    expect(serverMaps().map((entry) => entry.catalog.mapKey)).toEqual([MAP]);
    expect(a.room().maps?.problems).toEqual([
      `地図「大きい地図」は共有していません（${MAP_SHARE_PROBLEM_TEXT.size}）。`,
    ]);
    expect(b.source().maps[MAP]).toBeDefined();
    expect(b.source().maps["大きい地図"]).toBeUndefined();
  });

  it("tries again later when the device cannot save what it received", async () => {
    host();
    await clock.settle();
    const b = member();
    b.refuseLayout = true;
    await clock.settle();
    expect(b.source().maps[MAP]).toBeUndefined();
    expect(b.room().maps?.problems.at(-1)).toContain("保存できませんでした");

    b.refuseLayout = false;
    await clock.settle(6_000);
    expect(b.source().maps[MAP]).toBeDefined();
    expect(b.room().maps?.problems).toEqual([]);
  });
});

describe("a host that cannot reach the server", () => {
  it("shows unsent changes and sends them when the room is live again", async () => {
    const a = host();
    const b = member();
    await clock.settle();

    world.failNext("putMap", new SharingServerError("network"));
    a.save((draft) => {
      draft.hallDefinitions[EVENT_NAME][MAP] = [hall("hall-east", "新")];
    });
    await settleSend();
    expect(a.room().maps?.unsent).toBe(true);
    expect(hallsOf(b).map((entry) => entry.name)).toEqual(["東", "西"]);

    await clock.settle(10_000);
    expect(a.room().maps?.unsent).toBe(false);
    expect(hallsOf(b).map((entry) => entry.name)).toEqual(["新"]);
  });
});

describe("sharing routes", () => {
  const routeOf = async (uid: string) =>
    world.routes
      .get(ROOM_ID)
      ?.get(uid)
      ?.get(await routeDayId(DAY));

  // 実行列、hall の順番、訪問順の確定を拾い、最後の状態だけを送る。
  it("sends the own route of a day once it has settled, as its last state", async () => {
    const a = host();
    const b = member("member", { executeModeItems: { [DAY]: ["c"] } });
    await clock.settle();
    expect((await routeOf("host"))?.itemIds).toEqual(["a", "b"]);
    expect((await routeOf("member"))?.itemIds).toEqual(["c"]);
    const puts = calls("member putRoute");

    for (const order of [
      ["c", "a"],
      ["a", "c"],
      ["b", "a", "c"],
    ]) {
      b.save((draft) => {
        draft.executeModeItems[EVENT_NAME] = { [DAY]: order };
      });
      await clock.settle(500);
    }
    expect(calls("member putRoute")).toBe(puts);
    expect(b.room().routes?.unsent).toBe(false);
    await settleSend();

    expect(calls("member putRoute")).toBe(puts + 1);
    const route = await routeOf("member");
    expect(route).toMatchObject(buildSharedRoute(b.source(), DAY)!);
    expect(route?.itemIds).toEqual(["b", "a", "c"]);
    expect(route?.rowVersion).toBe(2);
    expect(b.routeStates()).toEqual([
      expect.objectContaining({ dayKey: DAY, rowVersion: 2, unsent: false }),
    ]);
    expect(a.room().routes?.unsent).toBe(false);
  });

  it("does not create a route for a day with nothing on the execute list", async () => {
    host();
    member("member", {});
    await clock.settle();
    expect(await routeOf("member")).toBeUndefined();
    expect(calls("member putRoute")).toBe(0);
  });

  // 完了条件：他のmemberのrouteが、そのmemberの端末と同じ訪問順で届く。他のmemberの
  // routeを見ても、自分の実行列と保存内容が変わらない。
  it("shows a chosen member's route in that member's order and changes nothing of the viewer", async () => {
    const a = host();
    const b = member("member", { executeModeItems: { [DAY]: ["c", "a"] } });
    await clock.settle();
    const own = a.snapshot();

    a.sync.watchRoutes(ROOM_ID, ["member"]);
    await clock.settle();

    const watched = a.room().routes?.watched.get("member");
    expect(watched).toHaveLength(1);
    expect(watched?.[0]).toMatchObject(buildSharedRoute(b.source(), DAY)!);
    expect(watched?.[0].itemIds).toEqual(["c", "a"]);
    expect(watched?.[0].updatedAt).toEqual(expect.any(Number));

    b.save((draft) => {
      draft.executeModeItems[EVENT_NAME] = { [DAY]: ["a", "b", "c"] };
    });
    await settleSend();
    expect(a.room().routes?.watched.get("member")?.[0].itemIds).toEqual([
      "a",
      "b",
      "c",
    ]);

    // Nothing of the viewer was saved, and nothing of it was sent again.
    expect(a.snapshot()).toEqual(own);
    expect(a.source().executeModeItems).toBe(own.executeModeItems[EVENT_NAME]);
    expect((await routeOf("host"))?.itemIds).toEqual(["a", "b"]);

    a.sync.watchRoutes(ROOM_ID, []);
    await clock.settle();
    expect(a.room().routes?.watched.size).toBe(0);
  });

  it("follows only the members that were chosen", async () => {
    const a = host();
    member("member", { executeModeItems: { [DAY]: ["c"] } });
    member("third", { executeModeItems: { [DAY]: ["b"] } });
    await clock.settle();
    const listeners = world.listenerCount();

    a.sync.watchRoutes(ROOM_ID, ["third"]);
    await clock.settle();
    expect(world.listenerCount()).toBe(listeners + 1);
    expect([...(a.room().routes?.watched.keys() ?? [])]).toEqual(["third"]);
    expect(a.room().routes?.watched.get("third")?.[0].itemIds).toEqual(["b"]);

    a.sync.watchRoutes(ROOM_ID, ["member", "third"]);
    await clock.settle();
    expect(world.listenerCount()).toBe(listeners + 2);

    a.sync.watchRoutes(ROOM_ID, []);
    await clock.settle();
    expect(world.listenerCount()).toBe(listeners);
  });

  it("waits with the route of a day until the host's settings name the day", async () => {
    // The room exists, and the host's device is not running yet.
    const b = member("member", { executeModeItems: { [DAY]: ["c"] } });
    await clock.settle();
    expect(calls("member putRoute")).toBe(0);

    host();
    await clock.settle();
    expect((await routeOf("member"))?.itemIds).toEqual(["c"]);
    expect(b.room().routes?.unsent).toBe(false);
  });

  // protocol 5.9: a refused version is read again and the last state is sent.
  it("reads the server's version again when its own is refused, and sends once more", async () => {
    host();
    const b = member("member", { executeModeItems: { [DAY]: ["c"] } });
    await clock.settle();
    const stored = (await routeOf("member"))!;
    // Another device of the same account wrote in between.
    world.routes
      .get(ROOM_ID)!
      .get("member")!
      .set(await routeDayId(DAY), { ...stored, rowVersion: 5, itemIds: ["a"] });

    b.save((draft) => {
      draft.executeModeItems[EVENT_NAME] = { [DAY]: ["b", "c"] };
    });
    await settleSend();

    const route = await routeOf("member");
    expect(route?.itemIds).toEqual(["b", "c"]);
    expect(route?.rowVersion).toBe(6);
    expect(b.room().routes).toMatchObject({ unsent: false, problem: null });
  });

  it("keeps the route marked unsent while the server cannot be reached", async () => {
    host();
    const b = member("member", { executeModeItems: { [DAY]: ["c"] } });
    await clock.settle();

    world.failNext("putRoute", new SharingServerError("network"));
    b.save((draft) => {
      draft.executeModeItems[EVENT_NAME] = { [DAY]: ["a"] };
    });
    await settleSend();
    expect(b.room().routes?.unsent).toBe(true);
    expect(b.routeStates()[0]).toMatchObject({ unsent: true });

    await clock.settle(10_000);
    expect((await routeOf("member"))?.itemIds).toEqual(["a"]);
    expect(b.room().routes?.unsent).toBe(false);
    expect(b.routeStates()[0]).toMatchObject({ unsent: false });
  });
});

// M5 (plan 5.6): what was changed while the server could not be reached is
// sent in its last state once it can be, also after the page was loaded again.
describe("changes made while the device is offline", () => {
  const routeOf = async (uid: string) =>
    world.routes
      .get(ROOM_ID)
      ?.get(uid)
      ?.get(await routeDayId(DAY));
  const offline = (): void => {
    world.down = () => new SharingServerError("network");
    world.staleListeners();
  };
  /** The same device after the page was loaded again. */
  const reloaded = (before: SyncDevice, uid: string): SyncDevice => {
    const source = before.source();
    const options = {
      uid,
      role: uid === "host" ? ("host" as const) : ("member" as const),
      items: before.items(),
      replicas: before.stored(),
      outbox: new Map(before.outboxStore),
      sharedStates: {
        maps: new Map(before.sharedStates.maps),
        routes: new Map(before.sharedStates.routes),
      },
      shared: {
        maps: { ...source.maps },
        hallDefinitions: Object.fromEntries(
          Object.entries(source.hallDefinitions).map(([key, halls]) => [
            key,
            [...halls],
          ]),
        ),
        consistency: source.consistency,
        executeModeItems: { ...source.executeModeItems },
      },
    };
    before.sync.stop();
    return createSyncDevice(world, clock, options);
  };

  it("sends the own route once, in its last state, when the server is back", async () => {
    host();
    const b = member("member", { executeModeItems: { [DAY]: ["c"] } });
    await clock.settle();
    const puts = (): number =>
      world.routes.get(ROOM_ID)?.get("member") ? calls("member putRoute") : 0;
    const before = puts();

    offline();
    for (const order of [["a"], ["a", "b"], ["b", "c", "a"]]) {
      b.save((draft) => {
        draft.executeModeItems[EVENT_NAME] = { [DAY]: order };
      });
      await clock.settle(60_000);
    }
    expect(b.room().routes?.unsent).toBe(true);
    expect((await routeOf("member"))?.itemIds).toEqual(["c"]);

    world.down = null;
    b.hint("online");
    await clock.settle(SHARED_SEND_DELAY_MS + 60_000);
    const route = await routeOf("member");
    expect(route?.itemIds).toEqual(["b", "c", "a"]);
    expect(route?.rowVersion).toBe(2);
    expect(b.room().routes?.unsent).toBe(false);
    // The tries that did not reach the server wrote nothing.
    expect(puts()).toBeGreaterThan(before);
  });

  it("sends the own route after a reload that happened while offline", async () => {
    host();
    const first = member("member", { executeModeItems: { [DAY]: ["c"] } });
    await clock.settle();
    offline();
    first.save((draft) => {
      draft.executeModeItems[EVENT_NAME] = { [DAY]: ["b", "a"] };
    });
    await settleSend();
    expect(first.routeStates()[0]).toMatchObject({ unsent: true });

    const second = reloaded(first, "member");
    await clock.settle(30_000);
    expect((await routeOf("member"))?.itemIds).toEqual(["c"]);

    world.down = null;
    second.hint("online");
    await clock.settle(SHARED_SEND_DELAY_MS + 60_000);
    expect((await routeOf("member"))?.itemIds).toEqual(["b", "a"]);
    expect(second.room().routes?.unsent).toBe(false);
    expect(second.routeStates()[0]).toMatchObject({ unsent: false });
  });

  it("sends the host's halls and map in their last state after a reload that happened while offline", async () => {
    const first = host();
    const b = member();
    await clock.settle();
    offline();
    first.save((draft) => {
      draft.hallDefinitions[EVENT_NAME][MAP] = [hall("hall-east", "一")];
    });
    await settleSend();
    first.save((draft) => {
      draft.hallDefinitions[EVENT_NAME][MAP] = [hall("hall-east", "二")];
    });
    await settleSend();
    expect(first.room().maps?.unsent).toBe(true);
    const writes = calls("host putMap");

    const second = reloaded(first, "host");
    await clock.settle(30_000);
    expect(hallsOf(b).map((entry) => entry.name)).toEqual(["東", "西"]);

    world.down = null;
    world.announce(ROOM_ID);
    second.hint("online");
    b.hint("online");
    await clock.settle(SHARED_SEND_DELAY_MS + 60_000);
    expect(second.room().maps?.unsent).toBe(false);
    expect(hallsOf(b).map((entry) => entry.name)).toEqual(["二"]);
    // One write carried the last state.
    expect(calls("host putMap")).toBeGreaterThan(writes);
    expect(serverMaps()[0]?.catalog.halls.map((entry) => entry.name)).toEqual([
      "二",
    ]);
  });
});

// 同じ account の別の端末（または data を消した後の同じ端末）で、host が room を取り込んだ場合。
// その端末は、送る前に、room の地図、hall、日ごとの設定を1回受け取る。
describe("a host's device that took the room in", () => {
  /** A device of the host with an event made from the room's items only. */
  const secondHost = (shared: SharedStores = {}): SyncDevice =>
    createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
      shared,
      mapsSeeded: false,
    });

  it("receives the room's maps, halls and settings before it sends, and removes none", async () => {
    const stores = HOST_STORES();
    stores.consistency!.days[DAY].maps[MAP].assignments = {
      b: { kind: "map", mapKey: MAP, hallId: "hall-west" },
    };
    const first = host(stores);
    await clock.settle();
    const before = serverMaps()[0].catalog;
    const layoutBefore = world.layouts.get(ROOM_ID);
    const writes = calls("host putMap");
    const layouts = calls("host putLayout");

    const second = secondHost();
    await settleSend();

    // The room keeps its map and its settings as the first device sent them.
    expect(calls("host deleteMap")).toBe(0);
    expect(calls("host putMap")).toBe(writes);
    expect(calls("host putLayout")).toBe(layouts);
    expect(serverMaps().map((entry) => entry.catalog)).toEqual([before]);
    expect(world.rooms.get(ROOM_ID)?.mapIds).toEqual([before.mapId]);
    expect(world.layouts.get(ROOM_ID)).toEqual(layoutBefore);
    // The second device has them now.
    expect(await inPlaceMapCodec.digest(second.source().maps[MAP])).toBe(
      before.contentHash,
    );
    expect(hallsOf(second)).toEqual(hallsOf(first));
    expect(
      second.source().consistency?.days[DAY]?.maps[MAP]?.assignments,
    ).toEqual({ b: { kind: "map", mapKey: MAP, hallId: "hall-west" } });
    expect(second.mapsSeeded()).toBe(true);
    expect(second.room().maps).toMatchObject({
      working: false,
      unsent: false,
      problems: [],
      settled: true,
    });
  });

  it("sends its own changes once it has received the room's", async () => {
    host();
    const b = member();
    await clock.settle();
    const second = secondHost();
    await settleSend();
    const writes = calls("host putMap");

    second.save((draft) => {
      draft.hallDefinitions[EVENT_NAME][MAP] = [
        hall("hall-east", "東（2台目）"),
      ];
    });
    await settleSend();

    expect(calls("host putMap")).toBe(writes + 1);
    expect(serverMaps()[0].catalog.halls.map((entry) => entry.name)).toEqual([
      "東（2台目）",
    ]);
    expect(hallsOf(b).map((entry) => entry.name)).toEqual(["東（2台目）"]);
  });

  it("does not receive again after a reload", async () => {
    host();
    await clock.settle();
    const second = secondHost();
    await settleSend();
    const fetched = calls("host getMapParts");
    expect(fetched).toBe(1);

    createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
      shared: {
        maps: { ...second.source().maps },
        hallDefinitions: { [MAP]: [...hallsOf(second)] },
        consistency: second.source().consistency,
      },
      sharedStates: second.sharedStates,
    });
    await settleSend();

    expect(calls("host getMapParts")).toBe(fetched);
    expect(calls("host deleteMap")).toBe(0);
  });

  it("sends nothing while a map of the room could not be received", async () => {
    host();
    await clock.settle();
    const sent = serverMaps()[0];
    const part = sent.parts.get(0)!;
    sent.parts.set(0, {
      ...part,
      data: part.data.map((byte, index) => (index > 12 ? byte ^ 0xff : byte)),
    });
    const writes = calls("host putMap");
    const layouts = calls("host putLayout");

    const second = secondHost();
    await settleSend();

    expect(second.mapsSeeded()).toBe(false);
    expect(second.room().maps).toMatchObject({ working: false, unsent: true });
    expect(second.room().maps?.problems).toEqual([
      `地図「${MAP}」を反映していません（${MAP_CODEC_FAILURE_TEXT.corrupt}）。`,
      MAPS_NOT_SEEDED_TEXT,
    ]);
    // A change on this device is not sent either, and the room's map stays.
    second.save((draft) => {
      draft.hallDefinitions[EVENT_NAME] = { 別の地図: [hall("hall-x", "別")] };
    });
    await settleSend();
    expect(calls("host deleteMap")).toBe(0);
    expect(calls("host putMap")).toBe(writes);
    expect(calls("host putLayout")).toBe(layouts);
    expect(serverMaps()).toHaveLength(1);

    // The user's "check again" tries once more, with the body repaired.
    sent.parts.set(0, part);
    await second.sync.refresh(ROOM_ID);
    await settleSend();
    expect(second.mapsSeeded()).toBe(true);
    expect(second.source().maps[MAP]).toBeDefined();
    expect(calls("host deleteMap")).toBe(0);
    expect(second.room().maps?.problems).toEqual([]);
  });

  it("goes on to send in a room that has no map", async () => {
    const first = host({ consistency: consistency() });
    await clock.settle();
    expect(serverMaps()).toEqual([]);

    const second = secondHost();
    await settleSend();

    expect(second.mapsSeeded()).toBe(true);
    expect(calls("host deleteMap")).toBe(0);
    expect(second.room().maps).toMatchObject({ unsent: false, problems: [] });
    expect(first.room().maps).toMatchObject({ unsent: false, problems: [] });
  });
});

describe("a device that shares its items only", () => {
  it("neither sends nor follows maps and routes", async () => {
    const a = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
    });
    await clock.settle();
    expect(a.room().maps).toBeUndefined();
    expect(a.room().routes).toBeUndefined();
    expect(calls("host putLayout")).toBe(0);
    a.sync.watchRoutes(ROOM_ID, ["member"]);
    await clock.settle();
    expect(calls("host watchRoutes")).toBe(0);
  });
});

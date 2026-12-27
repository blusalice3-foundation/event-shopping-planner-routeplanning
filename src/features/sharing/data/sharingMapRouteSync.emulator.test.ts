/**
 * The maps, per-day settings and routes of a room against the repository's
 * own rules, in the Firestore emulator: the documents one write at a time,
 * and two sync sessions that end with the same map (M4b). Run with
 * `npm run test:sharing-client`; without the emulator the suite is skipped.
 * Synthetic data only; no login is involved (the emulator is given the
 * account ID directly).
 */
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  setLogLevel,
  type Firestore,
} from "firebase/firestore";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  createSyncDevice,
  replicasOf,
  type SharedStores,
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import {
  createEventConsistency,
  type EventConsistencyV1,
} from "../../../types/consistency";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import { inPlaceMapCodec } from "../domain/mapCodec";
import { mapHallsWrite } from "../domain/mapWrites";
import {
  buildSharedRoute,
  routeDayId,
  type SharedEventSource,
  type SharedRoute,
} from "../domain/sharedMap";
import { createFirebaseSharingApi } from "./firebaseSharingApi";
import {
  closeRoom,
  createRoom,
  issueInvite,
  joinRoom,
  leaveRoom,
  removeMember,
  type RoomServiceContext,
} from "./roomService";
import { prepareSharedContent } from "./sharingRoomActions";
import type { RouteEntry, SharingServerApi } from "./sharingServerApi";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
const EVENT = "夏の即売会";
const DAY = "1日目";
const MAP = "1日目マップ";
const borders = { top: null, right: null, bottom: null, left: null };

const items = (count: number): ShoppingItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    circle: `サークル${index}`,
    eventDate: DAY,
    block: "あ",
    number: `0${index + 1}a`,
    title: `新刊${index}`,
    price: 500,
    purchaseStatus: "None",
    quantity: 1,
    remarks: "",
  }));
const dayMap = (mark = "入口"): DayMapData => ({
  maxRow: 4,
  maxCol: 4,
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
/** A map whose content hardly compresses: more than one part. */
const largeMap = (): DayMapData => {
  const size = 200;
  const cells: DayMapData["cells"] = [];
  for (let row = 1; row <= size; row += 1) {
    const bytes = crypto.getRandomValues(new Uint8Array(size * 32));
    for (let col = 1; col <= size; col += 1)
      cells.push({
        row,
        col,
        value: Array.from(bytes.subarray((col - 1) * 32, col * 32), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join(""),
        backgroundColor: null,
        borders,
      });
  }
  return { maxRow: size, maxCol: size, cells, mergedCells: [], blocks: [] };
};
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
const consistency = (hallIds: readonly string[]): EventConsistencyV1 => ({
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
const HALLS = [hall("hall-east", "東"), hall("hall-west", "西")];
const hostStores = (): Required<
  Pick<
    SharedStores,
    "maps" | "hallDefinitions" | "consistency" | "executeModeItems"
  >
> => ({
  maps: { [MAP]: dayMap() },
  hallDefinitions: { [MAP]: HALLS },
  consistency: consistency(["hall-east", "hall-west"]),
  executeModeItems: { [DAY]: ["item-0", "item-1"] },
});
const sourceOf = (
  source: ShoppingItem[],
  stores: ReturnType<typeof hostStores>,
): SharedEventSource => ({ items: source, ...stores });

describe.skipIf(!emulatorHost)("maps and routes under the real rules", () => {
  let environment: RulesTestEnvironment;
  let servers: Map<string, SharingServerApi>;
  let stops: Array<() => void>;

  const admin = async (work: (db: Firestore) => Promise<void>) =>
    environment.withSecurityRulesDisabled((context) =>
      work(context.firestore() as unknown as Firestore),
    );
  const read = async (path: string) => {
    let data: Record<string, unknown> | undefined;
    await admin(async (db) => {
      data = (await getDoc(doc(db, path))).data();
    });
    return data;
  };
  const count = async (path: string): Promise<number> => {
    let size = -1;
    await admin(async (db) => {
      size = (await getDocs(collection(db, path))).size;
    });
    return size;
  };
  const serverOf = (uid: string): SharingServerApi => {
    let server = servers.get(uid);
    if (!server) {
      server = createFirebaseSharingApi(
        environment
          .authenticatedContext(uid)
          .firestore() as unknown as Firestore,
      );
      servers.set(uid, server);
    }
    return server;
  };
  const contextOf = (uid: string): RoomServiceContext => ({
    server: serverOf(uid),
    uid,
    now: Date.now,
    random: (length) => crypto.getRandomValues(new Uint8Array(length)),
  });
  /** An open room of `host` with its maps and settings, and the members. */
  const openRoom = async (
    source: ShoppingItem[],
    stores = hostStores(),
    members: readonly string[] = ["member"],
  ): Promise<string> => {
    const host = contextOf("host");
    const prepared = await prepareSharedContent(
      sourceOf(source, stores),
      inPlaceMapCodec,
    );
    const created = await createRoom(host, {
      eventLabel: EVENT,
      items: source,
      nickname: "ほすと",
      shared: prepared.content,
    });
    const invite = await issueInvite(host, created.roomId);
    for (const uid of members)
      await joinRoom(contextOf(uid), invite.inviteId, `めんばー${uid}`);
    return created.roomId;
  };
  const route = (itemIds: string[], dayKey = DAY): SharedRoute => ({
    dayKey,
    itemIds,
    hallOrder: [],
    hallVisitLists: [],
  });

  beforeAll(async () => {
    setLogLevel("silent");
    environment = await initializeTestEnvironment({
      projectId: process.env.GCLOUD_PROJECT ?? "demo-esp-sharing",
      firestore: {
        rules: readFileSync(
          new URL("../../../../firebase/firestore.rules", import.meta.url),
          "utf8",
        ),
      },
    });
  });
  afterAll(async () => {
    await environment.cleanup();
  });
  beforeEach(async () => {
    servers = new Map();
    stops = [];
    await environment.clearFirestore();
    await admin((db) =>
      setDoc(doc(db, "sharingConfig/runtime"), {
        protocolVersions: ["sharing-fs-v4"],
        createEnabled: true,
        joinEnabled: true,
        writesEnabled: true,
        reason: "test",
        updatedAt: Timestamp.now(),
      }),
    );
  });
  afterEach(() => {
    for (const stop of stops) stop();
  });

  describe("the documents", () => {
    // 完了条件：hostの地図とhallが、memberの端末で同じ内容（hashが一致）になる。
    it("hands a member the map the host sent when it created the room", async () => {
      const stores = hostStores();
      const roomId = await openRoom(items(3), stores);
      const member = serverOf("member");

      const catalogs = await member.listMaps(roomId);
      expect(catalogs).toHaveLength(1);
      const catalog = catalogs[0].catalog!;
      expect(catalog).toMatchObject({
        mapKey: MAP,
        contentVersion: 1,
        partCount: 1,
        rowVersion: 1,
      });
      expect(catalog.halls.map((entry) => entry.id)).toEqual([
        "hall-east",
        "hall-west",
      ]);
      expect((await read(`sharingRooms/${roomId}`))?.mapIds).toEqual([
        catalog.mapId,
      ]);

      const parts = await member.getMapParts(
        roomId,
        catalog.mapId,
        catalog.partCount,
      );
      const received = await inPlaceMapCodec.unpack(catalog, parts);
      expect(await inPlaceMapCodec.digest(received)).toBe(catalog.contentHash);
      expect(await inPlaceMapCodec.digest(stores.maps[MAP])).toBe(
        catalog.contentHash,
      );

      const layout = await member.getLayout(roomId);
      expect(layout).toMatchObject({
        rowVersion: 1,
        days: { [DAY]: { selectedMapKey: MAP, simpleHalls: [] } },
      });
    });

    it("sends a map of more than one part in one write, and hands it over whole", async () => {
      const stores = hostStores();
      stores.maps = { [MAP]: largeMap() };
      const roomId = await openRoom(items(1), stores);

      const [entry] = await serverOf("member").listMaps(roomId);
      const catalog = entry.catalog!;
      expect(catalog.partCount).toBeGreaterThan(1);
      expect(
        await count(`sharingRooms/${roomId}/maps/${catalog.mapId}/parts`),
      ).toBe(catalog.partCount);
      const parts = await serverOf("member").getMapParts(
        roomId,
        catalog.mapId,
        catalog.partCount,
      );
      const received = await inPlaceMapCodec.unpack(catalog, parts);
      expect(await inPlaceMapCodec.digest(received)).toBe(catalog.contentHash);
      expect(received.cells).toHaveLength(stores.maps[MAP].cells.length);
    }, 60_000);

    // 完了条件：memberの端末で、共有中のeventの地図、block、hallを変更できない
    // （画面の入口に加えて、serverも拒否する）。
    it("refuses a member's write of a map, of its halls and of the settings", async () => {
      const roomId = await openRoom(items(2));
      const member = serverOf("member");
      const [entry] = await member.listMaps(roomId);
      const catalog = entry.catalog!;

      await expect(
        member.putMap(
          roomId,
          "member",
          mapHallsWrite(catalog, [{ ...catalog.halls[0], name: "書き換え" }]),
        ),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        member.putLayout(roomId, "member", {}, 2),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        member.deleteMap(roomId, catalog.mapId, true),
      ).rejects.toMatchObject({ code: "not_authorized" });

      expect(
        (await read(`sharingRooms/${roomId}/maps/${catalog.mapId}`))
          ?.rowVersion,
      ).toBe(1);
      expect(
        (await read(`sharingRooms/${roomId}/layout/current`))?.rowVersion,
      ).toBe(1);
    });

    it("takes the host's change of the halls as a new version of the catalog alone", async () => {
      const roomId = await openRoom(items(2));
      const host = serverOf("host");
      const [entry] = await host.listMaps(roomId);
      const catalog = entry.catalog!;
      const seen: number[] = [];
      stops.push(
        serverOf("member").watchMaps(roomId, {
          next: (entries) =>
            seen.push(...entries.map((each) => each.catalog?.rowVersion ?? 0)),
          error: (error) => {
            throw error;
          },
        }),
      );
      await vi.waitFor(() => expect(seen).toEqual([1]));

      await host.putMap(
        roomId,
        "host",
        mapHallsWrite(catalog, [{ ...catalog.halls[0], name: "東（改）" }]),
      );
      await vi.waitFor(() => expect(seen).toEqual([1, 2]));
      const after = (await host.listMaps(roomId))[0].catalog!;
      expect(after.contentVersion).toBe(1);
      expect(after.contentHash).toBe(catalog.contentHash);
      expect(after.halls.map((each) => each.name)).toEqual(["東（改）"]);
      // The same version twice is refused.
      await expect(
        host.putMap(roomId, "host", mapHallsWrite(catalog, [])),
      ).rejects.toMatchObject({ code: "not_authorized" });
    });

    it("keeps each member's route of a day the settings name, for the others to read", async () => {
      const roomId = await openRoom(items(3), hostStores(), [
        "member",
        "third",
      ]);
      const member = serverOf("member");
      const dayId = await routeDayId(DAY);
      const received: RouteEntry[][] = [];
      stops.push(
        serverOf("third").watchRoutes(roomId, "member", {
          next: (entries) => received.push(entries),
          error: (error) => {
            throw error;
          },
        }),
      );
      await vi.waitFor(() => expect(received).toEqual([[]]));

      await member.putRoute(
        roomId,
        "member",
        dayId,
        route(["item-2", "item-0"]),
        1,
      );
      await vi.waitFor(() => expect(received).toHaveLength(2));
      expect(received[1][0].route).toMatchObject({
        dayKey: DAY,
        itemIds: ["item-2", "item-0"],
        rowVersion: 1,
      });
      expect(received[1][0].route?.updatedAt).toEqual(expect.any(Number));
      expect(
        (await serverOf("host").listRoutes(roomId, "member")).map(
          (entry) => entry.route?.itemIds,
        ),
      ).toEqual([["item-2", "item-0"]]);

      // The next version follows; an old one and a skipped one do not.
      await member.putRoute(roomId, "member", dayId, route(["item-1"]), 2);
      await expect(
        member.putRoute(roomId, "member", dayId, route(["item-0"]), 2),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        member.putRoute(roomId, "member", dayId, route(["item-0"]), 4),
      ).rejects.toMatchObject({ code: "not_authorized" });
      // A day the host's settings do not name.
      await expect(
        member.putRoute(
          roomId,
          "member",
          await routeDayId("2日目"),
          route(["item-0"], "2日目"),
          1,
        ),
      ).rejects.toMatchObject({ code: "not_authorized" });
      // Another member's route is not this account's to write.
      await expect(
        serverOf("third").putRoute(
          roomId,
          "member",
          dayId,
          route(["item-0"]),
          3,
        ),
      ).rejects.toMatchObject({ code: "not_authorized" });
      // Somebody outside the room reads nothing.
      await expect(
        serverOf("outsider").listRoutes(roomId, "member"),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect(
        (await read(`sharingRooms/${roomId}/members/member/routes/${dayId}`))
          ?.itemIds,
      ).toEqual(["item-1"]);
    });

    // 退出、終了のときに、routeをserverから削除する（SHR-ROUTE-008）。
    it("deletes a member's routes when the member leaves", async () => {
      const roomId = await openRoom(items(2));
      const dayId = await routeDayId(DAY);
      await serverOf("member").putRoute(
        roomId,
        "member",
        dayId,
        route(["item-0"]),
        1,
      );
      await serverOf("host").putRoute(
        roomId,
        "host",
        dayId,
        route(["item-1"]),
        1,
      );

      await leaveRoom(contextOf("member"), roomId);

      expect(await count(`sharingRooms/${roomId}/members/member/routes`)).toBe(
        0,
      );
      expect(await count(`sharingRooms/${roomId}/members/host/routes`)).toBe(1);
    });

    // M5（plan 9.3 No. 8、protocol 5.7）：hostがmemberを外すと、そのmemberのrouteも同じwriteで消える。
    it("takes a member out with that member's routes in one write, and closes the room to the account", async () => {
      const roomId = await openRoom(items(2), hostStores(), [
        "member",
        "other",
      ]);
      const dayId = await routeDayId(DAY);
      for (const uid of ["member", "other", "host"])
        await serverOf(uid).putRoute(roomId, uid, dayId, route(["item-0"]), 1);

      // Only the host may, and never the host itself.
      await expect(
        removeMember(contextOf("other"), roomId, "member"),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        removeMember(contextOf("host"), roomId, "host"),
      ).rejects.toMatchObject({ code: "host_must_close_room" });

      await removeMember(contextOf("host"), roomId, "member");

      expect((await read(`sharingRooms/${roomId}`))?.memberUids).toEqual([
        "host",
        "other",
      ]);
      expect(await read(`sharingRooms/${roomId}/members/member`)).toBe(
        undefined,
      );
      expect(await read(`sharingRooms/${roomId}/joinProofs/member`)).toBe(
        undefined,
      );
      expect(await count(`sharingRooms/${roomId}/members/member/routes`)).toBe(
        0,
      );
      expect(await count(`sharingRooms/${roomId}/members/other/routes`)).toBe(
        1,
      );
      expect(await count(`sharingRooms/${roomId}/members/host/routes`)).toBe(1);
      // The account reads nothing of the room any more.
      await expect(serverOf("member").listItems(roomId)).rejects.toMatchObject({
        code: "not_authorized",
      });
      await expect(
        serverOf("member").putRoute(
          roomId,
          "member",
          dayId,
          route(["item-1"]),
          1,
        ),
      ).rejects.toMatchObject({ code: "not_authorized" });
      // Asked again, nothing is left to do.
      await removeMember(contextOf("host"), roomId, "member");
      // The account tidies its own list afterwards.
      await leaveRoom(contextOf("member"), roomId);
      expect((await read("sharingUsers/member"))?.joinedRoomIds ?? []).toEqual(
        [],
      );
    });

    it("deletes the maps, the settings and every route when the host ends the room", async () => {
      const roomId = await openRoom(items(2));
      const dayId = await routeDayId(DAY);
      const [entry] = await serverOf("host").listMaps(roomId);
      await serverOf("member").putRoute(
        roomId,
        "member",
        dayId,
        route(["item-0"]),
        1,
      );
      await serverOf("host").putRoute(
        roomId,
        "host",
        dayId,
        route(["item-1"]),
        1,
      );

      await closeRoom(contextOf("host"), roomId);

      expect(await count(`sharingRooms/${roomId}/maps`)).toBe(0);
      expect(
        await count(`sharingRooms/${roomId}/maps/${entry.mapId}/parts`),
      ).toBe(0);
      expect(await read(`sharingRooms/${roomId}/layout/current`)).toBe(
        undefined,
      );
      expect(await count(`sharingRooms/${roomId}/members/member/routes`)).toBe(
        0,
      );
      expect(await count(`sharingRooms/${roomId}/members/host/routes`)).toBe(0);
    });
  });

  describe("two sync sessions", () => {
    const realClock = {
      now: Date.now,
      schedule(work: () => void, ms: number): () => void {
        const timer = setTimeout(work, ms);
        return () => clearTimeout(timer);
      },
    };
    const world = { serverFor: serverOf };
    const deviceOf = (
      uid: "host" | "member",
      roomId: string,
      source: ShoppingItem[],
      shared: SharedStores,
    ): SyncDevice => {
      const device = createSyncDevice(world, realClock, {
        uid,
        role: uid,
        items: source,
        replicas: replicasOf(source, roomId),
        roomId,
        eventName: EVENT,
        shared,
      });
      stops.push(() => device.sync.stop());
      return device;
    };
    const wait = (check: () => void | Promise<void>) =>
      vi.waitFor(check, { timeout: 20_000, interval: 50 });
    const settled = (...devices: SyncDevice[]) =>
      wait(() => {
        for (const device of devices) {
          expect(device.room().phase).toBe("live");
          expect(device.room().maps).toMatchObject({
            working: false,
            unsent: false,
            settled: true,
          });
        }
      });

    // 完了条件：hostの地図とhallが、memberの端末で同じ内容になる。hostがblockや
    // hallを変えると、memberの端末へ届く。memberの表示位置と回転が保たれる。
    it("end with the same map and halls, also after the host changed them", async () => {
      const source = items(3);
      const stores = hostStores();
      const roomId = await openRoom(source, stores);
      const a = deviceOf("host", roomId, source, stores);
      const b = deviceOf("member", roomId, source, {});
      await settled(a, b);

      const [entry] = await serverOf("host").listMaps(roomId);
      expect(await inPlaceMapCodec.digest(b.source().maps[MAP])).toBe(
        entry.catalog?.contentHash,
      );
      expect(b.source().hallDefinitions[MAP]).toEqual(HALLS);
      expect(b.room().maps?.problems).toEqual([]);
      // What the creation sent is not sent again.
      expect(
        (await read(`sharingRooms/${roomId}/maps/${entry.mapId}`))?.rowVersion,
      ).toBe(1);

      const viewport = { scale: 2, offsetX: 30, offsetY: 40 };
      const rotation = {
        initialAngle: 0,
        mapTabAngle: 90,
        focusModeAngle: 0,
      };
      b.save((draft) => {
        draft.mapViewportSettings[EVENT] = { [MAP]: viewport };
        draft.mapRotationSettings[EVENT] = { [MAP]: rotation };
      });
      a.save((draft) => {
        draft.hallDefinitions[EVENT][MAP] = [
          hall("hall-east", "東（改）"),
          hall("hall-south", "南"),
        ];
        const map = draft.mapData[EVENT][MAP] as DayMapData;
        map.blocks = [{ ...map.blocks[0], name: "い" }];
      });

      await wait(async () => {
        expect(b.source().maps[MAP].blocks[0].name).toBe("い");
        expect(
          b.source().hallDefinitions[MAP].map((each) => [each.id, each.name]),
        ).toEqual([
          ["hall-east", "東（改）"],
          ["hall-south", "南"],
        ]);
      });
      const after = (await serverOf("host").listMaps(roomId))[0].catalog!;
      expect(after.contentVersion).toBe(2);
      expect(await inPlaceMapCodec.digest(b.source().maps[MAP])).toBe(
        after.contentHash,
      );
      expect(b.snapshot().mapViewportSettings[EVENT][MAP]).toEqual(viewport);
      expect(b.snapshot().mapRotationSettings[EVENT][MAP]).toEqual(rotation);
      expect(a.room().attention).toEqual([]);
      expect(b.room().attention).toEqual([]);
    }, 60_000);

    // 1番（2026-12-25。protocol 5.8）：host の2台目の端末は、別の端末が room を書き換えた後で
    // 内容が違えば、送る前に尋ねる。「ルームの内容を受け取る」を選ぶと、room は変わらない。
    it("ask on a second device of the host before it writes over what the first one sent", async () => {
      const source = items(3);
      const stores = hostStores();
      const roomId = await openRoom(source, stores);
      const first = deviceOf("host", roomId, source, stores);
      await settled(first);
      const options = {
        uid: "host",
        role: "host" as const,
        items: source,
        replicas: replicasOf(source, roomId),
        roomId,
        eventName: EVENT,
      };
      // The second device takes the room in, and is closed.
      const second = createSyncDevice(world, realClock, {
        ...options,
        shared: {},
        mapsSeeded: false,
      });
      stops.push(() => second.sync.stop());
      await settled(second);
      expect(second.source().hallDefinitions[MAP]).toEqual(HALLS);
      const kept = {
        sharedStates: {
          maps: new Map(second.sharedStates.maps),
          routes: new Map(second.sharedStates.routes),
        },
        shared: {
          maps: { ...second.source().maps },
          hallDefinitions: { [MAP]: [...second.source().hallDefinitions[MAP]] },
          consistency: second.source().consistency,
        },
      };
      second.sync.stop();

      const hallNames = async () =>
        (await serverOf("host").listMaps(roomId))[0].catalog?.halls.map(
          (each) => each.name,
        );
      first.save((draft) => {
        draft.hallDefinitions[EVENT][MAP] = [hall("hall-east", "東（改）")];
      });
      await wait(async () => expect(await hallNames()).toEqual(["東（改）"]));
      const version = (await serverOf("host").listMaps(roomId))[0].catalog
        ?.rowVersion;

      const again = createSyncDevice(world, realClock, { ...options, ...kept });
      stops.push(() => again.sync.stop());
      await wait(() =>
        expect(again.room().maps).toMatchObject({
          unsent: true,
          overwriteQuestion: true,
        }),
      );
      expect(await hallNames()).toEqual(["東（改）"]);

      again.sync.answerMapOverwrite(roomId, "server");
      await wait(() => {
        expect(again.room().maps).toMatchObject({ unsent: false });
        expect(again.room().maps?.overwriteQuestion).toBeUndefined();
        expect(
          again.source().hallDefinitions[MAP].map((each) => each.name),
        ).toEqual(["東（改）"]);
      });
      // Nothing of the room was written again.
      expect(
        (await serverOf("host").listMaps(roomId))[0].catalog?.rowVersion,
      ).toBe(version);
    }, 60_000);

    // 完了条件：他のmemberのrouteが、そのmemberの端末と同じ訪問順で表示される。
    // 他のmemberのrouteを見ても、自分の実行列と保存内容が変わらない。
    it("show one device the other's route in its order, and leave the viewer's own as it was", async () => {
      const source = items(4);
      const stores = hostStores();
      const roomId = await openRoom(source, stores);
      const a = deviceOf("host", roomId, source, stores);
      const b = deviceOf("member", roomId, source, {
        executeModeItems: { [DAY]: ["item-3", "item-1"] },
      });
      await settled(a, b);
      const dayId = await routeDayId(DAY);
      await wait(async () => {
        expect(
          (await read(`sharingRooms/${roomId}/members/member/routes/${dayId}`))
            ?.itemIds,
        ).toEqual(["item-3", "item-1"]);
        expect(
          (await read(`sharingRooms/${roomId}/members/host/routes/${dayId}`))
            ?.itemIds,
        ).toEqual(["item-0", "item-1"]);
      });
      const own = a.snapshot();

      a.sync.watchRoutes(roomId, ["member"]);
      await wait(() =>
        expect(a.room().routes?.watched.get("member")).toHaveLength(1),
      );
      expect(a.room().routes?.watched.get("member")?.[0]).toMatchObject(
        buildSharedRoute(b.source(), DAY)!,
      );

      b.save((draft) => {
        draft.executeModeItems[EVENT] = {
          [DAY]: ["item-2", "item-3", "item-0"],
        };
      });
      await wait(() =>
        expect(a.room().routes?.watched.get("member")?.[0].itemIds).toEqual([
          "item-2",
          "item-3",
          "item-0",
        ]),
      );
      expect(a.room().routes?.watched.get("member")?.[0]).toMatchObject(
        buildSharedRoute(b.source(), DAY)!,
      );

      expect(a.snapshot()).toEqual(own);
      expect(
        (await read(`sharingRooms/${roomId}/members/host/routes/${dayId}`))
          ?.itemIds,
      ).toEqual(["item-0", "item-1"]);
      expect(
        (await read(`sharingRooms/${roomId}/members/host/routes/${dayId}`))
          ?.rowVersion,
      ).toBe(1);
    }, 60_000);

    // 完了条件：壊れた地図を反映しない。その場合も購入の記録の共有が続く。
    it("leave a broken map out and go on sharing the purchase records", async () => {
      const source = items(2);
      const stores = hostStores();
      const roomId = await openRoom(source, stores);
      const [entry] = await serverOf("host").listMaps(roomId);
      // The body on the server is damaged behind the host's back.
      await admin(async (db) => {
        const path = `sharingRooms/${roomId}/maps/${entry.mapId}/parts/0`;
        const part = (await getDoc(doc(db, path))).data()!;
        const bytes = (
          part.data as { toUint8Array(): Uint8Array }
        ).toUint8Array();
        const { Bytes } = await import("firebase/firestore");
        await setDoc(doc(db, path), {
          ...part,
          data: Bytes.fromUint8Array(
            bytes.map((byte, index) => (index > 12 ? byte ^ 0xff : byte)),
          ),
        });
      });

      const b = deviceOf("member", roomId, source, {});
      await wait(() => {
        expect(b.room().phase).toBe("live");
        expect(b.room().maps?.problems).toHaveLength(1);
      });
      expect(b.source().maps[MAP]).toBeUndefined();

      b.edit("item-0", { purchaseStatus: "Purchased", price: 900 });
      await wait(async () =>
        expect(await read(`sharingRooms/${roomId}/items/item-0`)).toMatchObject(
          { purchaseStatus: "Purchased", price: 900 },
        ),
      );
      expect(b.room().phase).toBe("live");
    }, 60_000);
  });
});

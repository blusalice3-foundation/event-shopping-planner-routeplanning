import { describe, expect, it, vi } from "vitest";
import {
  countingRandom,
  createFakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import type { DayMapData, HallDefinition } from "../../../types/map";
import {
  inPlaceMapCodec,
  MapCodecError,
  packMap,
  type MapCodec,
} from "../domain/mapCodec";
import { beginOwnRoomStop, isOwnRoomStop } from "../domain/ownRoomStop";
import { SharingServerError } from "../domain/serverErrors";
import {
  selectShareableMaps,
  toSharedHalls,
  type SharedEventSource,
} from "../domain/sharedMap";
import type { NewRoomLink, ReplicaRecord, RoomLinkRecord } from "../types";
import {
  createSharingRoomActions,
  prepareSharedContent,
  type SharingRoomStore,
} from "./sharingRoomActions";

const items = (count: number) =>
  Array.from({ length: count }, (_, index) => shoppingItem(`item-${index}`));

/** The device's record of rooms, in memory. */
function fakeStore() {
  const links = new Map<string, RoomLinkRecord>();
  const replicas = new Map<string, ReplicaRecord[]>();
  const log: string[] = [];
  const store: SharingRoomStore = {
    links: () => [...links.values()],
    saveRoomLink: vi.fn(async (link: NewRoomLink, records = []) => {
      log.push(`link:${link.roomId}:${records.length}`);
      const record: RoomLinkRecord = {
        schemaVersion: 1,
        roomId: link.roomId,
        eventName: link.eventName,
        uid: link.uid ?? null,
        role: link.role ?? null,
        state: "linked",
        linkedAt: 1,
        updatedAt: 1,
      };
      links.set(link.roomId, record);
      if (records.length) replicas.set(link.roomId, [...records]);
      return record;
    }),
    putReplicas: vi.fn(async (records: readonly ReplicaRecord[]) => {
      log.push(`replicas:${records.length}`);
      const [first] = records;
      if (first) replicas.set(first.roomId, [...records]);
    }),
    removeRoom: vi.fn(async (roomId: string) => {
      log.push(`remove:${roomId}`);
      links.delete(roomId);
      replicas.delete(roomId);
    }),
  };
  return { store, links, replicas, log };
}

function setup(signedInAs: string | null = "host") {
  const world = createFakeSharingWorld(() => 1_000_000);
  const device = fakeStore();
  let uid = signedInAs;
  const actions = createSharingRoomActions({
    session: () => (uid ? { uid, server: world.serverFor(uid) } : null),
    store: device.store,
    now: () => 1_000_000,
    random: countingRandom(),
  });
  return {
    world,
    ...device,
    actions,
    signInAs(next: string | null) {
      uid = next;
    },
  };
}

describe("createRoom", () => {
  // 完了条件：作成の応答を失っても、loginし直せば共有ルームを見つけて再開または終了できる。
  // そのため、結び付けは品目を送る前に端末へ記録する。
  it("records the link before the items go out, then the replicas, then an invite", async () => {
    const { world, actions, links, replicas, log, store } = setup();
    const progress = vi.fn();
    const created = await actions.createRoom(
      { eventName: "夏の即売会", items: items(120), nickname: "ほすと" },
      progress,
    );
    expect(log).toEqual([`link:${created.roomId}:0`, "replicas:120"]);
    const calls = world.calls.map((call) => call.split(" ")[1]);
    expect(calls.indexOf("createRoom")).toBeLessThan(
      calls.indexOf("createItems"),
    );
    expect(links.get(created.roomId)).toMatchObject({
      eventName: "夏の即売会",
      uid: "host",
      role: "host",
    });
    // この端末の event から room を作った、という印を、結び付けと一緒に記録する。
    expect(store.saveRoomLink).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: created.roomId, mapsSeeded: true }),
    );
    expect(replicas.get(created.roomId)?.[0]).toMatchObject({
      roomId: created.roomId,
      itemId: "item-0",
      rowVersion: 1,
      item: { title: "新刊item-0" },
    });
    expect(progress).toHaveBeenLastCalledWith(120, 120);
    expect(created.invite.roomId).toBe(created.roomId);
    expect(world.invites.has(created.invite.inviteId)).toBe(true);
    // 招待の秘密は、端末の記録のどこにも入らない。
    expect(
      JSON.stringify([...links.values(), ...replicas.values()]),
    ).not.toContain(created.invite.inviteId);
  });

  it("keeps the link when the creation stops halfway, so it can be resumed", async () => {
    const { world, actions, links, replicas } = setup();
    world.failNext("createItems", new SharingServerError("network"));
    await expect(
      actions.createRoom({
        eventName: "夏の即売会",
        items: items(3),
        nickname: "ほすと",
      }),
    ).rejects.toMatchObject({ code: "network" });
    const [link] = [...links.values()];
    expect(link).toMatchObject({ eventName: "夏の即売会", role: "host" });
    const roomId = link!.roomId;
    expect(world.rooms.get(roomId)?.status).toBe("initializing");
    expect(replicas.size).toBe(0);

    await actions.resumeCreation(roomId, items(3));
    expect(world.rooms.get(roomId)?.status).toBe("open");
    expect(replicas.get(roomId)).toHaveLength(3);
    expect(await actions.loadInvite(roomId)).toBeNull();
    const invite = await actions.replaceInvite(roomId);
    expect((await actions.loadInvite(roomId))?.inviteId).toBe(invite.inviteId);
  });

  it("refuses an event that is linked to a room already", async () => {
    const { world, actions } = setup();
    const request = { eventName: "夏", items: items(1), nickname: "ほすと" };
    await actions.createRoom(request);
    const before = world.calls.length;
    await expect(actions.createRoom(request)).rejects.toMatchObject({
      code: "invalid_request",
      message: "「夏」は、既に共有ルームに結び付いています。",
    });
    expect(world.calls.length).toBe(before);
  });

  // 監査 3番（2026-12-26。D1）：終わった共有ルームに結び付いたままのイベントでは、共有を
  // 始められる。終わったルームの結び付けは、新しい結び付けを記録する前に外す。
  it("shares an event whose earlier room is over, and takes that room's link off the device", async () => {
    const { actions, links, log } = setup();
    links.set("old-room", {
      schemaVersion: 1,
      roomId: "old-room",
      eventName: "夏",
      uid: "host",
      role: "member",
      state: "linked",
      linkedAt: 1,
      updatedAt: 1,
      ended: true,
    });
    const created = await actions.createRoom({
      eventName: "夏",
      items: items(2),
      nickname: "ほすと",
    });
    expect(log).toEqual([
      "remove:old-room",
      `link:${created.roomId}:0`,
      "replicas:2",
    ]);
    expect([...links.keys()]).toEqual([created.roomId]);
  });
});

describe("without a login", () => {
  it("rejects every server operation and sends nothing", async () => {
    const { world, actions } = setup(null);
    const refused = { code: "not_authenticated" };
    await expect(
      actions.createRoom({ eventName: "夏", items: items(1), nickname: "あ" }),
    ).rejects.toMatchObject(refused);
    await expect(actions.loadRoom("room")).rejects.toMatchObject(refused);
    await expect(actions.previewInvite("x")).rejects.toMatchObject(refused);
    await expect(actions.joinRoom("x", "あ")).rejects.toMatchObject(refused);
    await expect(actions.listAccountRooms()).rejects.toMatchObject(refused);
    await expect(actions.leaveRoom("room")).rejects.toMatchObject(refused);
    await expect(actions.closeRoom("room")).rejects.toMatchObject(refused);
    expect(world.calls).toEqual([]);
  });
});

describe("joining and taking a room in", () => {
  const joined = async () => {
    const env = setup();
    const created = await env.actions.createRoom({
      eventName: "夏の即売会",
      items: items(3),
      nickname: "ほすと",
    });
    env.links.clear();
    env.replicas.clear();
    env.log.length = 0;
    env.signInAs("guest");
    return { ...env, created };
  };

  it("joins on the server and links on the device only when the user attaches", async () => {
    const { actions, created, links, replicas, log } = await joined();
    const preview = await actions.previewInvite(created.invite.inviteId);
    expect(preview.invite.eventLabel).toBe("夏の即売会");
    await actions.joinRoom(created.invite.inviteId, "げすと");
    // 参加しただけでは、この端末のどのイベントにも結び付けない。
    expect(log).toEqual([]);
    expect(await actions.listAccountRooms()).toEqual({
      hostedRoomIds: [],
      joinedRoomIds: [created.roomId],
    });

    const snapshot = await actions.loadRoom(created.roomId);
    await actions.attachRoom(snapshot, "夏の即売会（共有）");
    expect(log).toEqual([`link:${created.roomId}:3`]);
    expect(links.get(created.roomId)).toMatchObject({
      eventName: "夏の即売会（共有）",
      uid: "guest",
      role: "member",
    });
    expect(
      replicas.get(created.roomId)?.map((record) => record.itemId),
    ).toEqual(["item-0", "item-1", "item-2"]);
  });

  // 参加で保存する記録は、サーバーの時刻と、削除済みの品目を持つ。最初の同期は、
  // その時刻より後に変わった分だけを受け取る（protocol 5.3）。
  it("stores the server's time of every item, and the deleted items too", async () => {
    const { actions, created, world, replicas } = await joined();
    const roomItems = world.items.get(created.roomId)!;
    const removedAt = { seconds: 2_000, nanoseconds: 5 };
    roomItems.set("item-1", {
      ...roomItems.get("item-1")!,
      deleted: true,
      rowVersion: 2,
      updatedAt: removedAt,
    });
    roomItems.set("item-2", {
      ...roomItems.get("item-2")!,
      rowVersion: 3,
      purchaseUpdatedByUid: "host",
      purchaseUpdatedAt: 1_500_000,
    });
    await actions.joinRoom(created.invite.inviteId, "げすと");

    const snapshot = await actions.loadRoom(created.roomId);
    // 取り込みの画面に出るのは、いまある品目だけ。
    expect(snapshot.items?.map((item) => item.itemId)).toEqual([
      "item-0",
      "item-2",
    ]);
    await actions.attachRoom(snapshot, "夏の即売会（共有）");

    const stored = replicas.get(created.roomId)!;
    expect(stored.map((record) => record.itemId)).toEqual([
      "item-0",
      "item-1",
      "item-2",
    ]);
    expect(stored[0]).toEqual({
      schemaVersion: 1,
      roomId: created.roomId,
      itemId: "item-0",
      rowVersion: 1,
      item: roomItems.get("item-0")!.fields,
      updatedAt: roomItems.get("item-0")!.updatedAt,
      purchaseUpdatedByUid: null,
      purchaseUpdatedAt: null,
      // SHR-ADD-004：追加した人を、端末の記録にも持つ（自分のitemを見分けるため）。
      createdByUid: "host",
    });
    expect(stored[1]).toMatchObject({
      rowVersion: 2,
      deleted: true,
      updatedAt: removedAt,
    });
    expect(stored[2]).toMatchObject({
      rowVersion: 3,
      purchaseUpdatedByUid: "host",
      purchaseUpdatedAt: 1_500_000,
    });
    expect(stored[2]).not.toHaveProperty("deleted");
  });

  it("does not attach a room that was read without its items", async () => {
    const { actions, created, log } = await joined();
    await actions.joinRoom(created.invite.inviteId, "げすと");
    const snapshot = await actions.loadRoom(created.roomId, { items: false });
    expect(snapshot).toMatchObject({ phase: "open", items: null });
    await expect(actions.attachRoom(snapshot, "夏")).rejects.toBeInstanceOf(
      SharingServerError,
    );
    expect(log).toEqual([]);
  });

  it("does not attach a room whose content cannot be read", async () => {
    const { actions, created, world, log } = await joined();
    await actions.joinRoom(created.invite.inviteId, "げすと");
    const snapshot = await actions.loadRoom(created.roomId);
    await expect(
      actions.attachRoom({ ...snapshot, phase: "expired", items: null }, "夏"),
    ).rejects.toMatchObject({ code: "room_expired" });
    await expect(
      actions.attachRoom({ ...snapshot, phase: "closed", items: null }, "夏"),
    ).rejects.toMatchObject({ code: "room_closed" });
    expect(log).toEqual([]);
    expect(world.rooms.get(created.roomId)?.memberUids).toContain("guest");
  });

  // 監査 3番（2026-12-26。D1）：終わった共有ルームに結び付いたままのイベントへ、新しい
  // ルームを結び付けるときは、終わったルームの結び付けを、この端末から先に外す。
  it("takes the link of a room that is over off the event before it attaches another room", async () => {
    const { actions, created, links, log } = await joined();
    const linkOf = (
      roomId: string,
      eventName: string,
      ended: boolean,
    ): RoomLinkRecord => ({
      schemaVersion: 1,
      roomId,
      eventName,
      uid: "guest",
      role: "member",
      state: "linked",
      linkedAt: 1,
      updatedAt: 1,
      ...(ended ? { ended: true as const } : {}),
    });
    links.set("old-room", linkOf("old-room", "夏の即売会", true));
    // 別のイベントの終わったルームと、続いているルームは、そのままにする。
    links.set("other-old", linkOf("other-old", "冬の即売会", true));
    links.set("live-room", linkOf("live-room", "春の即売会", false));
    await actions.joinRoom(created.invite.inviteId, "げすと");

    await actions.attachRoom(
      await actions.loadRoom(created.roomId),
      "夏の即売会",
    );
    expect(log).toEqual(["remove:old-room", `link:${created.roomId}:3`]);
    expect([...links.keys()].sort()).toEqual(
      [created.roomId, "live-room", "other-old"].sort(),
    );
  });

  it("leaves on the server and forgets the room on the device", async () => {
    const { actions, created, world, links, log } = await joined();
    await actions.joinRoom(created.invite.inviteId, "げすと");
    await actions.leaveRoom(created.roomId);
    // 結び付けていない端末では、消す記録が無い。
    expect(log).toEqual([]);
    expect(world.rooms.get(created.roomId)?.memberUids).toEqual(["host"]);

    await actions.joinRoom(created.invite.inviteId, "げすと");
    await actions.attachRoom(await actions.loadRoom(created.roomId), "夏");
    await actions.leaveRoom(created.roomId);
    expect(log.at(-1)).toBe(`remove:${created.roomId}`);
    expect(links.size).toBe(0);
  });
});

// M5（plan 9.3 No. 7、No. 8）。
describe("stopping the invite and taking a member out", () => {
  const withGuest = async () => {
    const env = setup();
    const created = await env.actions.createRoom({
      eventName: "夏",
      items: items(2),
      nickname: "ほすと",
    });
    env.signInAs("guest");
    await env.actions.joinRoom(created.invite.inviteId, "げすと");
    env.signInAs("host");
    return { ...env, created };
  };

  it("stops the invite without making a new one, and keeps the members and the link", async () => {
    const { actions, world, links, created, signInAs } = await withGuest();
    await actions.revokeInvite(created.roomId);

    expect(world.invites.size).toBe(0);
    expect(await actions.loadInvite(created.roomId)).toBeNull();
    expect(world.rooms.get(created.roomId)?.memberUids).toEqual([
      "host",
      "guest",
    ]);
    expect(links.size).toBe(1);
    // Nobody joins with the old URL any more.
    signInAs("third");
    await expect(
      actions.previewInvite(created.invite.inviteId),
    ).rejects.toMatchObject({ code: "invite_invalid" });
    // Asked again, there is nothing to stop.
    signInAs("host");
    await actions.revokeInvite(created.roomId);
  });

  it("takes a member out on the server, and keeps the host's own link and the invite", async () => {
    const { actions, world, links, created } = await withGuest();
    await actions.removeMember(created.roomId, "guest");

    expect(world.rooms.get(created.roomId)?.memberUids).toEqual(["host"]);
    expect(world.members.get(created.roomId)?.has("guest")).toBe(false);
    expect(links.size).toBe(1);
    expect(world.invites.size).toBe(1);
  });

  it("does neither without a login", async () => {
    const { actions, world, created, signInAs } = await withGuest();
    signInAs(null);
    const before = world.calls.length;
    await expect(actions.revokeInvite(created.roomId)).rejects.toMatchObject({
      code: "not_authenticated",
    });
    await expect(
      actions.removeMember(created.roomId, "guest"),
    ).rejects.toMatchObject({ code: "not_authenticated" });
    expect(world.calls.length).toBe(before);
  });
});

describe("ending and unlinking", () => {
  it("ends the room on the server and forgets it on the device", async () => {
    const { actions, world, links } = setup();
    const created = await actions.createRoom({
      eventName: "夏",
      items: items(2),
      nickname: "ほすと",
    });
    await actions.closeRoom(created.roomId);
    expect(world.rooms.get(created.roomId)?.status).toBe("closed");
    expect(world.invites.size).toBe(0);
    expect(links.size).toBe(0);
  });

  // 2026-12-27（2回目）の監査の5番：この端末で終了・退出した時の停止は、画面へ「共有が
  // 止まりました」と知らせない。そのための印を、サーバーへ送る前に付ける。
  it("marks the room as ended by this device before the server is asked, and keeps the mark", async () => {
    const { actions, world, store } = setup();
    const created = await actions.createRoom({
      eventName: "夏",
      items: items(2),
      nickname: "ほすと",
    });
    // 印は tab の間ずっと残る。ほかの試験が同じ id の room を終了しているので、先に消す。
    beginOwnRoomStop(created.roomId)();
    expect(isOwnRoomStop(created.roomId)).toBe(false);
    const markedWhenForgotten: boolean[] = [];
    vi.mocked(store.removeRoom).mockImplementationOnce(async (roomId) => {
      markedWhenForgotten.push(isOwnRoomStop(roomId));
    });
    await actions.closeRoom(created.roomId);
    expect(world.rooms.get(created.roomId)?.status).toBe("closed");
    expect(markedWhenForgotten).toEqual([true]);
    expect(isOwnRoomStop(created.roomId)).toBe(true);
  });

  it("takes the mark back when the room could not be ended or left", async () => {
    const { actions, world } = setup();
    const created = await actions.createRoom({
      eventName: "夏",
      items: items(2),
      nickname: "ほすと",
    });
    beginOwnRoomStop(created.roomId)();
    world.failNext("closeRoom", new SharingServerError("network"));
    await expect(actions.closeRoom(created.roomId)).rejects.toMatchObject({
      code: "network",
    });
    expect(world.rooms.get(created.roomId)?.status).not.toBe("closed");
    expect(isOwnRoomStop(created.roomId)).toBe(false);

    // 退出も同じ（host は退出できないので、断られる）。
    await expect(actions.leaveRoom(created.roomId)).rejects.toBeInstanceOf(
      SharingServerError,
    );
    expect(isOwnRoomStop(created.roomId)).toBe(false);
  });

  // 結び付けの解除は、この端末の記録だけを消す。サーバーへは何も送らない。
  it("unlinks on this device only, also without a login", async () => {
    const { actions, world, links, signInAs } = setup();
    const created = await actions.createRoom({
      eventName: "夏",
      items: items(2),
      nickname: "ほすと",
    });
    signInAs(null);
    const before = world.calls.length;
    await actions.unlinkRoom(created.roomId);
    await actions.unlinkRoom(created.roomId);
    expect(world.calls.length).toBe(before);
    expect(links.size).toBe(0);
    expect(world.rooms.get(created.roomId)?.status).toBe("open");
    // loginし直せば、サーバーの一覧から見つけ直せる。
    signInAs("host");
    expect((await actions.listAccountRooms()).joinedRoomIds).toEqual([
      created.roomId,
    ]);
  });
});

// ---- maps and per-day settings (M4b) -----------------------------------------

const MAP1 = "1日目マップ";
const MAP2 = "2日目マップ";
const dayMap = (value: string): DayMapData => ({
  maxRow: 1,
  maxCol: 2,
  blocks: [],
  mergedCells: [],
  cells: [1, 2].map((col) => ({
    row: 1,
    col,
    value: `${value}${col}`,
    backgroundColor: null,
    borders: { top: null, right: null, bottom: null, left: null },
  })),
});
const hall = (id: string, name: string): HallDefinition => ({
  id,
  name,
  vertices: [],
  blockNames: ["あ"],
});
const manyHalls = (count: number) =>
  Array.from({ length: count }, (_, index) => hall(`h${index}`, `H${index}`));
/** An event with one item on each of the first two days. */
const eventSource = (
  maps: Record<string, DayMapData>,
  patch: Partial<SharedEventSource> = {},
): SharedEventSource => ({
  items: [
    shoppingItem("item-0"),
    shoppingItem("item-1", { eventDate: "2日目" }),
  ],
  maps,
  hallDefinitions: {},
  consistency: undefined,
  executeModeItems: {},
  ...patch,
});
/** The real codec, with the calls of `pack` recorded. */
const recordingCodec = (
  pack: MapCodec["pack"] = packMap,
): MapCodec & { packed: DayMapData[] } => {
  const packed: DayMapData[] = [];
  return {
    ...inPlaceMapCodec,
    packed,
    pack: (map) => {
      packed.push(map);
      return pack(map);
    },
  };
};
const NAME_REASON = "地図の名前が40文字を超えています";
const HALLS_REASON =
  "ホールの数（50件まで）または大きさが、共有できる範囲を超えています";
const SIZE_REASON = "地図が大きすぎます（圧縮後で約3.6 MBまで）";
const COUNT_REASON = "1つの共有で配れる地図は6枚までです";
const skippedDayNote = (day: string) =>
  `「${day}」は、共有できる日の数（10日）または名前の長さを超えるため、その日の設定と回る順番を共有しません。`;

describe("prepareSharedContent", () => {
  // 配る地図は、日が使う地図を先に、残りを名前の順に並べる。
  it("packs the maps in the order a room takes them, with their halls and the settings of the days", async () => {
    const maps = {
      [MAP2]: dayMap("B"),
      会場全体: dayMap("W"),
      [MAP1]: dayMap("A"),
      A案内: dayMap("I"),
    };
    const source = eventSource(maps, {
      hallDefinitions: { [MAP1]: [hall("east", "東"), hall("west", "西")] },
    });
    const prepared = await prepareSharedContent(source, inPlaceMapCodec);

    const order = [MAP1, MAP2, "A案内", "会場全体"];
    expect(selectShareableMaps(source).mapKeys).toEqual(order);
    expect(prepared.content.maps.map((map) => map.mapKey)).toEqual(order);
    for (const map of prepared.content.maps) {
      expect(map.packed).toEqual(
        await packMap(maps[map.mapKey as keyof typeof maps]),
      );
      expect(map.halls).toEqual(
        toSharedHalls(source.hallDefinitions[map.mapKey]),
      );
    }
    expect(prepared.content.maps[0]?.halls.map((entry) => entry.id)).toEqual([
      "east",
      "west",
    ]);
    expect(prepared.maps).toEqual(
      prepared.content.maps.map((map) => ({
        mapKey: map.mapKey,
        hallCount: map.halls.length,
        compressedBytes: map.packed.compressedBytes,
      })),
    );
    expect(prepared.maps.map((map) => map.hallCount)).toEqual([2, 0, 0, 0]);
    expect(prepared.maps.every((map) => map.compressedBytes > 0)).toBe(true);
    expect(prepared.excluded).toEqual([]);
    expect(prepared.notes).toEqual([]);
    expect(prepared.dayCount).toBe(2);
    expect(prepared.content.layout).toEqual({
      "1日目": { selectedMapKey: MAP1, simpleHalls: [], assignments: {} },
      "2日目": { selectedMapKey: MAP2, simpleHalls: [], assignments: {} },
    });
  });

  it("leaves out a map whose name is too long or whose halls are too many, and says why", async () => {
    const longName = "あ".repeat(41);
    const source = eventSource(
      { [longName]: dayMap("L"), [MAP1]: dayMap("A"), [MAP2]: dayMap("B") },
      { hallDefinitions: { [MAP1]: manyHalls(50), [MAP2]: manyHalls(51) } },
    );
    const codec = recordingCodec();
    const prepared = await prepareSharedContent(source, codec);

    expect(prepared.content.maps.map((map) => map.mapKey)).toEqual([MAP1]);
    expect(prepared.maps).toMatchObject([{ mapKey: MAP1, hallCount: 50 }]);
    expect(prepared.excluded).toEqual([
      { mapKey: MAP2, reason: HALLS_REASON },
      { mapKey: longName, reason: NAME_REASON },
    ]);
    // A map that is left out is not packed.
    expect(codec.packed).toEqual([source.maps[MAP1]]);
    // The day whose map is left out names no map.
    expect(prepared.content.layout["2日目"]?.selectedMapKey).toBeNull();
    expect(prepared.content.layout["1日目"]?.selectedMapKey).toBe(MAP1);
    expect(prepared.dayCount).toBe(2);
  });

  it("leaves out the seventh map, after the maps the days use", async () => {
    const maps: Record<string, DayMapData> = { [MAP1]: dayMap("A") };
    for (let index = 1; index <= 6; index += 1)
      maps[`地図${index}`] = dayMap(`M${index}`);
    const codec = recordingCodec();
    const prepared = await prepareSharedContent(eventSource(maps), codec);

    expect(prepared.content.maps.map((map) => map.mapKey)).toEqual([
      MAP1,
      "地図1",
      "地図2",
      "地図3",
      "地図4",
      "地図5",
    ]);
    expect(prepared.excluded).toEqual([
      { mapKey: "地図6", reason: COUNT_REASON },
    ]);
    expect(codec.packed).toHaveLength(6);
    expect(codec.packed).not.toContain(maps["地図6"]);
  });

  it("leaves out only the map the codec finds too large", async () => {
    const maps: Record<string, DayMapData> = {
      [MAP1]: dayMap("A"),
      [MAP2]: dayMap("B"),
    };
    for (let index = 1; index <= 5; index += 1)
      maps[`地図${index}`] = dayMap(`M${index}`);
    const codec = recordingCodec(async (map) => {
      if (map === maps[MAP2]) throw new MapCodecError("too-large");
      return packMap(map);
    });
    const prepared = await prepareSharedContent(eventSource(maps), codec);

    expect(prepared.excluded).toEqual([{ mapKey: MAP2, reason: SIZE_REASON }]);
    // It does not take one of the six places: the other six are all packed.
    expect(prepared.content.maps.map((map) => map.mapKey)).toEqual([
      MAP1,
      "地図1",
      "地図2",
      "地図3",
      "地図4",
      "地図5",
    ]);
    expect(codec.packed).toHaveLength(7);
    expect(prepared.content.layout["2日目"]?.selectedMapKey).toBeNull();
    expect(prepared.content.layout["1日目"]?.selectedMapKey).toBe(MAP1);
  });

  it("gives the codec's own reason for another failure, and passes on what is not the codec's", async () => {
    const maps = { [MAP1]: dayMap("A"), [MAP2]: dayMap("B") };
    const unsupported = recordingCodec(async (map) => {
      if (map === maps[MAP1]) throw new MapCodecError("unsupported");
      return packMap(map);
    });
    const prepared = await prepareSharedContent(eventSource(maps), unsupported);
    expect(prepared.excluded).toEqual([
      {
        mapKey: MAP1,
        reason: "このブラウザでは、地図の圧縮と展開を行えません",
      },
    ]);
    expect(prepared.content.maps.map((map) => map.mapKey)).toEqual([MAP2]);

    const failure = new Error("worker lost");
    await expect(
      prepareSharedContent(
        eventSource(maps),
        recordingCodec(() => Promise.reject(failure)),
      ),
    ).rejects.toBe(failure);
  });

  it("counts the days it shares and notes the days it does not", async () => {
    const days = Array.from(
      { length: 12 },
      (_, index) => `${String(index + 1).padStart(2, "0")}日目`,
    );
    const longDay = "い".repeat(41);
    const source = eventSource(
      {},
      {
        items: [...days, longDay].map((eventDate, index) =>
          shoppingItem(`item-${index}`, { eventDate }),
        ),
      },
    );
    const prepared = await prepareSharedContent(source, inPlaceMapCodec);

    expect(prepared.dayCount).toBe(10);
    expect(Object.keys(prepared.content.layout)).toEqual(days.slice(0, 10));
    expect(prepared.notes).toEqual([
      skippedDayNote("11日目"),
      skippedDayNote("12日目"),
      skippedDayNote(longDay),
    ]);
    expect(prepared.content.maps).toEqual([]);
    expect(prepared.excluded).toEqual([]);
  });

  it("notes simple halls that do not fit, before the days that are not shared", async () => {
    const source = eventSource(
      {},
      {
        hallDefinitions: {
          "__mapless__:1日目": manyHalls(51),
          "__mapless__:2日目": [hall("s-1", "簡易ホール")],
        },
      },
    );
    const prepared = await prepareSharedContent(source, inPlaceMapCodec);
    expect(prepared.notes).toEqual([
      "「1日目」の簡易ホールが、共有できる範囲を超えています。",
    ]);
    expect(prepared.dayCount).toBe(2);
    expect(prepared.content.layout["1日目"]?.simpleHalls).toEqual([]);
    expect(prepared.content.layout["2日目"]?.simpleHalls).toEqual([
      { id: "s-1", name: "簡易ホール", vertices: [], blockNames: ["あ"] },
    ]);
  });
});

describe("creating a room with maps and per-day settings", () => {
  const source = () =>
    eventSource(
      { [MAP1]: dayMap("A"), [MAP2]: dayMap("B") },
      { hallDefinitions: { [MAP1]: [hall("east", "東")] } },
    );
  function setupWithCodec() {
    const world = createFakeSharingWorld(() => 1_000_000);
    const device = fakeStore();
    const codec = recordingCodec();
    const actions = createSharingRoomActions({
      session: () => ({ uid: "host", server: world.serverFor("host") }),
      store: device.store,
      now: () => 1_000_000,
      random: countingRandom(),
      codec,
    });
    return { world, ...device, actions, codec };
  }
  const mapKeysOf = (
    world: ReturnType<typeof createFakeSharingWorld>,
    roomId: string,
  ) =>
    [...(world.maps.get(roomId)?.values() ?? [])]
      .map((entry) => entry.catalog.mapKey)
      .sort();

  it("packs with the codec it was given, and sends nothing", async () => {
    const { world, actions, codec } = setupWithCodec();
    const event = source();
    const prepared = await actions.prepareSharedContent(event);
    expect(prepared).toEqual(
      await prepareSharedContent(event, inPlaceMapCodec),
    );
    expect(codec.packed).toEqual([event.maps[MAP1], event.maps[MAP2]]);
    expect(world.calls).toEqual([]);
  });

  // 作成の進み具合は、品目の次に地図を、3番目の引数で知らせる。
  it("passes what is shared through, and reports the maps as the third argument of the progress", async () => {
    const { world, actions, log } = setupWithCodec();
    const event = source();
    const prepared = await actions.prepareSharedContent(event);
    const progress = vi.fn();
    const created = await actions.createRoom(
      {
        eventName: "夏の即売会",
        items: event.items,
        nickname: "ほすと",
        shared: prepared.content,
      },
      progress,
    );

    expect(progress.mock.calls).toEqual([
      [2, 2],
      [2, 2, { sent: 1, total: 2 }],
      [2, 2, { sent: 2, total: 2 }],
    ]);
    expect(world.rooms.get(created.roomId)).toMatchObject({ status: "open" });
    expect(world.rooms.get(created.roomId)?.mapIds).toHaveLength(2);
    expect(mapKeysOf(world, created.roomId)).toEqual([MAP1, MAP2]);
    expect(
      [...(world.maps.get(created.roomId)?.values() ?? [])].find(
        (entry) => entry.catalog.mapKey === MAP1,
      )?.catalog,
    ).toMatchObject({
      contentHash: prepared.content.maps[0]?.packed.contentHash,
      halls: [{ id: "east", name: "東", vertices: [], blockNames: ["あ"] }],
    });
    expect(world.layouts.get(created.roomId)).toEqual({
      days: prepared.content.layout,
      rowVersion: 1,
    });
    expect(log).toEqual([`link:${created.roomId}:0`, "replicas:2"]);
    expect(world.invites.has(created.invite.inviteId)).toBe(true);
  });

  it("creates a room without maps when nothing is handed over, and reports no map", async () => {
    const { world, actions } = setupWithCodec();
    const progress = vi.fn();
    const created = await actions.createRoom(
      { eventName: "夏の即売会", items: items(2), nickname: "ほすと" },
      progress,
    );
    expect(progress.mock.calls).toEqual([[2, 2]]);
    expect(world.rooms.get(created.roomId)?.mapIds).toEqual([]);
    expect(world.layouts.get(created.roomId)).toEqual({
      days: {},
      rowVersion: 1,
    });
  });

  it("resumes with what is shared, and reports the maps in the same way", async () => {
    const { world, actions, links, replicas } = setupWithCodec();
    const event = source();
    const prepared = await actions.prepareSharedContent(event);
    // The first map arrived although its answer was lost.
    world.failNext("putMap", new SharingServerError("network"), {
      after: true,
    });
    await expect(
      actions.createRoom({
        eventName: "夏の即売会",
        items: event.items,
        nickname: "ほすと",
        shared: prepared.content,
      }),
    ).rejects.toMatchObject({ code: "network" });
    const roomId = [...links.values()][0]!.roomId;
    expect(world.rooms.get(roomId)?.status).toBe("initializing");
    expect(mapKeysOf(world, roomId)).toEqual([MAP1]);
    const sentBefore = world.calls.filter((call) =>
      call.endsWith(" putMap"),
    ).length;

    const progress = vi.fn();
    await actions.resumeCreation(
      roomId,
      event.items,
      progress,
      prepared.content,
    );
    // The items were all registered: only the maps are reported.
    expect(progress.mock.calls).toEqual([
      [2, 2, { sent: 1, total: 2 }],
      [2, 2, { sent: 2, total: 2 }],
    ]);
    expect(
      world.calls.filter((call) => call.endsWith(" putMap")).length -
        sentBefore,
    ).toBe(1);
    expect(world.rooms.get(roomId)?.status).toBe("open");
    expect(mapKeysOf(world, roomId)).toEqual([MAP1, MAP2]);
    expect(world.rooms.get(roomId)?.mapIds).toHaveLength(2);
    expect(replicas.get(roomId)).toHaveLength(2);
  });
});

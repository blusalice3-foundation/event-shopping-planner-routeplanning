import { describe, expect, it, vi } from "vitest";
import {
  countingRandom,
  createFakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import { SharingServerError } from "../domain/serverErrors";
import type { NewRoomLink, ReplicaRecord, RoomLinkRecord } from "../types";
import {
  createSharingRoomActions,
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
    const { world, actions, links, replicas, log } = setup();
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

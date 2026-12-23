import { describe, expect, it, vi } from "vitest";
import {
  countingRandom,
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import type { DayMapData, HallDefinition } from "../../../types/map";
import { packMap } from "../domain/mapCodec";
import { mapBodyWrite } from "../domain/mapWrites";
import { ROOM_SETTINGS } from "../domain/roomDocuments";
import { SharingServerError } from "../domain/serverErrors";
import {
  routeDayId,
  toSharedHalls,
  type SharedLayoutDays,
  type SharedRoute,
} from "../domain/sharedMap";
import {
  MEMBER_HANDOFF_WRITE_SIZE,
  closeRoom,
  createRoom,
  fetchRoom,
  issueInvite,
  joinRoom,
  leaveRoom,
  listAccountRooms,
  listRoomInvites,
  previewInvite,
  removeMember,
  resumeRoomCreation,
  revokeRoomInvites,
  type RoomMapUpload,
  type RoomServiceContext,
  type RoomSharedContent,
} from "./roomService";

const items = (count: number) =>
  Array.from({ length: count }, (_, index) => shoppingItem(`item-${index}`));

function setup(start = 1_000_000) {
  const clock = { now: start };
  const world = createFakeSharingWorld(() => clock.now);
  const random = countingRandom();
  const contextOf = (uid: string): RoomServiceContext => ({
    server: world.serverFor(uid),
    uid,
    now: () => clock.now,
    random,
  });
  return { clock, world, contextOf, host: contextOf("host") };
}

const callsOf = (world: FakeSharingWorld, method: string) =>
  world.calls.filter((call) => call.endsWith(` ${method}`)).length;

async function openRoom(host: RoomServiceContext, count = 3) {
  const created = await createRoom(host, {
    eventLabel: "夏の即売会",
    items: items(count),
    nickname: " ほすと ",
  });
  return {
    roomId: created.roomId,
    invite: await issueInvite(host, created.roomId),
  };
}

describe("createRoom", () => {
  // 初期の品目は100件ずつ登録し、件数の照合が済むまで公開しない。
  it("registers the items 100 at a time and opens the room after the count matches", async () => {
    const { world, host } = setup();
    const order: string[] = [];
    const created = await createRoom(
      host,
      { eventLabel: "夏の即売会", items: items(250), nickname: " ほすと " },
      {
        onRoomCreated: async (roomId) => {
          order.push(`created:${world.rooms.get(roomId)?.status}`);
          order.push(`items:${world.items.get(roomId)?.size ?? 0}`);
        },
        onProgress: (registered, total) =>
          order.push(`progress:${registered}/${total}`),
      },
    );
    expect(order).toEqual([
      "created:initializing",
      "items:0",
      "progress:100/250",
      "progress:200/250",
      "progress:250/250",
    ]);
    expect(callsOf(world, "createItems")).toBe(3);
    const calls = world.calls.map((call) => call.split(" ")[1]);
    expect(calls.indexOf("countItems")).toBeLessThan(calls.indexOf("openRoom"));
    expect(calls.lastIndexOf("createItems")).toBeLessThan(
      calls.indexOf("countItems"),
    );
    expect(world.rooms.get(created.roomId)).toMatchObject({
      status: "open",
      itemCount: 250,
      hostUid: "host",
      memberUids: ["host"],
      maxMembers: ROOM_SETTINGS.maxMembers,
      expiresAt: 1_000_000 + ROOM_SETTINGS.lifetimeMs,
    });
    expect(world.members.get(created.roomId)?.get("host")).toMatchObject({
      nickname: "ほすと",
      role: "host",
      color: "c1",
    });
    expect(world.users.get("host")).toEqual({
      hostedRoomIds: [created.roomId],
      joinedRoomIds: [created.roomId],
    });
    expect(created.items).toHaveLength(250);
    expect(created.items[0]).toMatchObject({ itemId: "item-0", rowVersion: 1 });
    expect(created.roomId).toMatch(/^[A-Za-z0-9_-]{20}$/);
  });

  // 件数が合わない間は、共有ルームを公開しない。
  it("leaves the room closed to others when the count does not match", async () => {
    const { world, host } = setup();
    const server = world.serverFor("host");
    const short: RoomServiceContext = {
      ...host,
      server: { ...server, countItems: async () => 2 },
    };
    await expect(
      createRoom(short, {
        eventLabel: "夏の即売会",
        items: items(3),
        nickname: "ほすと",
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    const [room] = [...world.rooms.values()];
    expect(room?.status).toBe("initializing");
    expect(callsOf(world, "openRoom")).toBe(0);
  });

  it("sends nothing when the request cannot be shared", async () => {
    const { world, host } = setup();
    const request = { eventLabel: "夏", items: items(1), nickname: "ほすと" };
    await expect(
      createRoom(host, { ...request, nickname: "  " }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      createRoom(host, { ...request, eventLabel: "あ".repeat(101) }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      createRoom(host, {
        ...request,
        items: [shoppingItem("a/b")],
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      createRoom(host, { ...request, items: items(3001) }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(world.calls).toEqual([]);
  });

  it("stops at a closed gate, an unknown protocol and the room limits", async () => {
    const { world, host } = setup();
    const request = { eventLabel: "夏", items: items(1), nickname: "ほすと" };
    world.gate = null;
    await expect(createRoom(host, request)).rejects.toMatchObject({
      code: "sharing_disabled",
    });
    world.gate = {
      protocolVersions: ["sharing-fs-v4"],
      createEnabled: false,
      joinEnabled: true,
      writesEnabled: true,
    };
    await expect(createRoom(host, request)).rejects.toMatchObject({
      code: "sharing_disabled",
    });
    world.gate = {
      ...world.gate,
      createEnabled: true,
      protocolVersions: ["v2"],
    };
    await expect(createRoom(host, request)).rejects.toMatchObject({
      code: "protocol_mismatch",
    });
    // SHR-NFR-004：サーバーが前の版（sharing-fs-v1、sharing-fs-v2）だけを受け付ける間は、作らない。
    for (const protocolVersions of [
      ["sharing-fs-v1"],
      ["sharing-fs-v1", "sharing-fs-v2"],
      ["sharing-fs-v1", "sharing-fs-v2", "sharing-fs-v3"],
    ]) {
      world.gate = { ...world.gate, protocolVersions };
      await expect(createRoom(host, request)).rejects.toMatchObject({
        code: "protocol_mismatch",
      });
    }
    expect(world.calls).not.toContain("host createRoom");
    world.gate = { ...world.gate, protocolVersions: ["sharing-fs-v4"] };
    world.users.set("host", {
      hostedRoomIds: ["a", "b"],
      joinedRoomIds: ["a", "b"],
    });
    await expect(createRoom(host, request)).rejects.toMatchObject({
      code: "room_limit",
    });
    world.users.set("host", {
      hostedRoomIds: [],
      joinedRoomIds: ["a", "b", "c", "d", "e"],
    });
    await expect(createRoom(host, request)).rejects.toMatchObject({
      code: "room_limit",
    });
    expect(world.rooms.size).toBe(0);
  });
});

describe("resumeRoomCreation", () => {
  const interrupted = async () => {
    const env = setup();
    env.world.failNext("createItems", new SharingServerError("network"));
    let roomId = "";
    await expect(
      createRoom(
        env.host,
        { eventLabel: "夏", items: items(150), nickname: "ほすと" },
        {
          onRoomCreated: async (id) => {
            roomId = id;
          },
        },
      ),
    ).rejects.toMatchObject({ code: "network" });
    return { ...env, roomId };
  };

  // 作成の応答を失っても、同じ内容で再開できる。登録済みの品目は書き直さない。
  it("writes only what is missing and then opens the room", async () => {
    const { world, host, roomId } = await interrupted();
    expect(world.rooms.get(roomId)?.status).toBe("initializing");
    // The first batch arrived although its answer was lost.
    const first = items(150).slice(0, 100);
    await world.serverFor("host").createItems(
      roomId,
      "host",
      first.map((item) => ({
        itemId: item.id,
        operationId: "create-lost-answer",
        fields: {
          circle: item.circle,
          eventDate: item.eventDate,
          block: item.block,
          number: item.number,
          title: item.title,
          quantity: item.quantity,
          priorityLevel: "none",
          purchaseStatus: item.purchaseStatus,
          limitedPurchasedQuantity: null,
          price: item.price,
          remarks: item.remarks,
          url: "",
          protectionLevel: null,
          source: null,
          sheetIdentityFingerprint: null,
        },
      })),
    );
    const before = callsOf(world, "createItems");
    const progress = vi.fn();
    const resumed = await resumeRoomCreation(host, roomId, items(150), {
      onProgress: progress,
    });
    expect(callsOf(world, "createItems") - before).toBe(1);
    expect(progress).toHaveBeenCalledExactlyOnceWith(150, 150);
    expect(world.rooms.get(roomId)).toMatchObject({
      status: "open",
      itemCount: 150,
    });
    expect(resumed.items).toHaveLength(150);
  });

  // 登録済みの内容がこの端末のイベントと違うときは、続きを書かない。
  it("refuses when the registered items are not this event's", async () => {
    const { world, host, roomId } = await interrupted();
    await resumeRoomCreation(host, roomId, items(150)).catch(() => {});
    world.rooms.set(roomId, {
      ...world.rooms.get(roomId)!,
      status: "initializing",
      itemCount: 0,
    });
    const changed = items(150);
    changed[0] = { ...changed[0]!, title: "別の題名" };
    await expect(
      resumeRoomCreation(host, roomId, changed),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      resumeRoomCreation(host, roomId, items(149)),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(world.rooms.get(roomId)?.status).toBe("initializing");
  });

  it("returns the room's items when it is already open, and refuses an ended room", async () => {
    const { clock, world, host, contextOf } = setup();
    const { roomId } = await openRoom(host);
    const before = world.calls.length;
    const resumed = await resumeRoomCreation(host, roomId, []);
    expect(resumed.items.map((item) => item.itemId)).toEqual([
      "item-0",
      "item-1",
      "item-2",
    ]);
    expect(
      world.calls.slice(before).some((call) => call.endsWith("createItems")),
    ).toBe(false);
    await expect(
      resumeRoomCreation(contextOf("other"), roomId, []),
    ).rejects.toMatchObject({ code: "member_inactive" });
    clock.now += ROOM_SETTINGS.lifetimeMs;
    await expect(resumeRoomCreation(host, roomId, [])).rejects.toMatchObject({
      code: "room_expired",
    });
    await world.serverFor("host").closeRoom(roomId);
    await expect(resumeRoomCreation(host, roomId, [])).rejects.toMatchObject({
      code: "room_closed",
    });
  });
});

describe("invites", () => {
  it("are issued for an open room only, and end with the room", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    expect(invite).toMatchObject({
      roomId,
      hostUid: "host",
      eventLabel: "夏の即売会",
      hostNickname: "ほすと",
      itemCount: 3,
      maxMembers: 5,
      expiresAt: world.rooms.get(roomId)?.expiresAt,
    });
    expect(invite.inviteId).toMatch(/^[A-Za-z0-9_-]{32}$/);
    await expect(issueInvite(contextOf("guest"), roomId)).rejects.toMatchObject(
      {
        code: "member_inactive",
      },
    );
    world.rooms.set(roomId, {
      ...world.rooms.get(roomId)!,
      status: "initializing",
    });
    await expect(issueInvite(host, roomId)).rejects.toMatchObject({
      code: "room_initializing",
    });
    world.rooms.set(roomId, { ...world.rooms.get(roomId)!, status: "closed" });
    await expect(issueInvite(host, roomId)).rejects.toMatchObject({
      code: "room_closed",
    });
  });

  // 検証計画8.4：参加の書込と重なって拒否された招待の作成は、roomを読み直して1回だけ送り直す。
  it("sends a refused invite once more, after reading the room again", async () => {
    const { world, host } = setup();
    const { roomId } = await openRoom(host);
    const sentBefore = callsOf(world, "createInvite");
    const readsBefore = callsOf(world, "getRoom");
    world.failNext("createInvite", new SharingServerError("not_authorized"));
    const invite = await issueInvite(host, roomId);
    expect(callsOf(world, "createInvite") - sentBefore).toBe(2);
    expect(callsOf(world, "getRoom") - readsBefore).toBe(2);
    expect(
      (await listRoomInvites(host, roomId)).map((entry) => entry.inviteId),
    ).toContain(invite.inviteId);
  });

  it("tells the host when the invite is refused a second time", async () => {
    const { host } = setup();
    const { roomId } = await openRoom(host);
    const createInvite = vi.fn(() =>
      Promise.reject(new SharingServerError("not_authorized")),
    );
    const refusing: RoomServiceContext = {
      ...host,
      server: new Proxy(host.server, {
        get: (target, property) =>
          property === "createInvite"
            ? createInvite
            : Reflect.get(target, property),
      }),
    };
    await expect(issueInvite(refusing, roomId)).rejects.toMatchObject({
      code: "not_authorized",
    });
    expect(createInvite).toHaveBeenCalledTimes(2);
  });

  it("does not send a refused invite again for a room that has ended meanwhile, or after another failure", async () => {
    const { world, host } = setup();
    const { roomId } = await openRoom(host);
    const createInvite = vi.fn(() => {
      world.rooms.set(roomId, {
        ...world.rooms.get(roomId)!,
        status: "closed",
      });
      return Promise.reject(new SharingServerError("not_authorized"));
    });
    const ending: RoomServiceContext = {
      ...host,
      server: new Proxy(host.server, {
        get: (target, property) =>
          property === "createInvite"
            ? createInvite
            : Reflect.get(target, property),
      }),
    };
    await expect(issueInvite(ending, roomId)).rejects.toMatchObject({
      code: "room_closed",
    });
    expect(createInvite).toHaveBeenCalledTimes(1);

    const other = setup();
    const opened = await openRoom(other.host);
    const sentBefore = callsOf(other.world, "createInvite");
    other.world.failNext("createInvite", new SharingServerError("network"));
    await expect(issueInvite(other.host, opened.roomId)).rejects.toMatchObject({
      code: "network",
    });
    expect(callsOf(other.world, "createInvite") - sentBefore).toBe(1);
  });

  // 招待のURLは端末へ保存しない。ホストはサーバーから読み直す。
  it("are found again from the server, newest first, and can be revoked", async () => {
    const { clock, host } = setup();
    const { roomId, invite } = await openRoom(host);
    clock.now += 10;
    const second = await issueInvite(host, roomId);
    expect(
      (await listRoomInvites(host, roomId)).map((entry) => entry.inviteId),
    ).toEqual([second.inviteId, invite.inviteId]);
    expect(await listRoomInvites(host, "another-room")).toEqual([]);
    await revokeRoomInvites(host, roomId);
    expect(await listRoomInvites(host, roomId)).toEqual([]);
  });
});

describe("previewInvite and joinRoom", () => {
  it("shows the invite and joins with a nickname", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    const guest = contextOf("guest");
    const preview = await previewInvite(guest, invite.inviteId);
    expect(preview).toMatchObject({
      alreadyMember: false,
      invite: {
        eventLabel: "夏の即売会",
        hostNickname: "ほすと",
        itemCount: 3,
      },
    });
    // 参加の前は、利用者について何も書き込まない。
    expect(world.calls.filter((call) => call.startsWith("guest ")).length).toBe(
      3,
    );
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);

    await expect(joinRoom(guest, invite.inviteId, " ")).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(await joinRoom(guest, invite.inviteId, " げすと ")).toEqual({
      roomId,
      role: "member",
    });
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
    expect(world.members.get(roomId)?.get("guest")).toMatchObject({
      nickname: "げすと",
      role: "member",
    });
    expect(await listAccountRooms(guest)).toEqual({
      hostedRoomIds: [],
      joinedRoomIds: [roomId],
    });
  });

  // 別の端末で同じアカウントへloginすると、参加中の共有ルームを取り直せる。
  it("lets an account that is already in the room back in without joining again", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    await joinRoom(contextOf("guest"), invite.inviteId, "げすと");
    world.gate = { ...world.gate!, joinEnabled: false };
    const before = callsOf(world, "joinRoom");
    const secondDevice = contextOf("guest");
    expect(
      (await previewInvite(secondDevice, invite.inviteId)).alreadyMember,
    ).toBe(true);
    expect(await joinRoom(secondDevice, invite.inviteId, "")).toEqual({
      roomId,
      role: "member",
    });
    expect(await joinRoom(host, invite.inviteId, "")).toEqual({
      roomId,
      role: "host",
    });
    expect(callsOf(world, "joinRoom")).toBe(before);
    expect((await fetchRoom(secondDevice, roomId)).items).toHaveLength(3);
  });

  // 全拒否のrulesの間（緊急停止）は、「メンバーではなくなっています」ではなく、受付の停止として伝える。
  it("reports the operator's stop while the server lets nothing through", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    const guest = contextOf("guest");
    await joinRoom(guest, invite.inviteId, "げすと");

    world.down = () => new SharingServerError("not_authorized");
    const stopped = { code: "sharing_disabled" };
    // A member, and the host too, cannot read the room: it is not over for
    // them, so the way to drop it from the list is not what they are shown.
    await expect(fetchRoom(guest, roomId)).rejects.toMatchObject(stopped);
    await expect(fetchRoom(host, roomId)).rejects.toMatchObject(stopped);
    await expect(
      previewInvite(contextOf("other"), invite.inviteId),
    ).rejects.toMatchObject(stopped);
    await expect(
      createRoom(contextOf("other"), {
        eventLabel: "冬",
        items: items(1),
        nickname: "べつ",
      }),
    ).rejects.toMatchObject(stopped);

    // With the rules back, an account that is not in the room is told so.
    world.down = null;
    await expect(
      fetchRoom(contextOf("stranger"), roomId),
    ).rejects.toMatchObject({ code: "member_inactive" });
    expect((await fetchRoom(guest, roomId)).role).toBe("member");
  });

  it("keeps a failure to reach the server apart from a stop", async () => {
    const { world, host, contextOf } = setup();
    const { roomId } = await openRoom(host);
    // The room is refused, and the gate cannot be read for another reason:
    // nothing says that the server lets nothing through.
    world.failNext("getRuntimeGate", new SharingServerError("network"));
    await expect(
      fetchRoom(contextOf("stranger"), roomId),
    ).rejects.toMatchObject({ code: "member_inactive" });
  });

  // 完了条件：招待の無効・期限切れ・満員・受付停止を区別して表示できる。
  it("tells an invalid, an expired, a full and a stopped invite apart", async () => {
    const { clock, world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    const guest = contextOf("guest");
    await expect(
      previewInvite(guest, "no-such-invite-0123456789"),
    ).rejects.toMatchObject({ code: "invite_invalid" });

    world.gate = { ...world.gate!, joinEnabled: false };
    await expect(
      joinRoom(guest, invite.inviteId, "げすと"),
    ).rejects.toMatchObject({
      code: "sharing_disabled",
    });
    world.gate = { ...world.gate, joinEnabled: true };

    for (const uid of ["m1", "m2", "m3", "m4"])
      await joinRoom(contextOf(uid), invite.inviteId, uid);
    await expect(
      joinRoom(guest, invite.inviteId, "げすと"),
    ).rejects.toMatchObject({
      code: "room_full",
    });

    // The host revoked the invite while the join was on its way.
    await leaveRoom(contextOf("m4"), roomId);
    const joining = world.serverFor("guest");
    const racing: RoomServiceContext = {
      ...guest,
      server: {
        ...joining,
        joinRoom: async (input) => {
          world.invites.delete(input.inviteId);
          return joining.joinRoom(input);
        },
      },
    };
    await expect(
      joinRoom(racing, invite.inviteId, "げすと"),
    ).rejects.toMatchObject({
      code: "invite_invalid",
    });

    const fresh = await issueInvite(host, roomId);
    clock.now = fresh.expiresAt;
    await expect(previewInvite(guest, fresh.inviteId)).rejects.toMatchObject({
      code: "invite_expired",
    });
  });

  // 作成の途中の共有ルームへは参加できない。
  it("cannot join a room that is still being created", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    world.rooms.set(roomId, {
      ...world.rooms.get(roomId)!,
      status: "initializing",
    });
    await expect(
      joinRoom(contextOf("guest"), invite.inviteId, "げすと"),
    ).rejects.toMatchObject({ code: "room_full" });
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);
  });

  it("refuses a sixth room and passes a network failure on unchanged", async () => {
    const { world, host, contextOf } = setup();
    const { invite } = await openRoom(host);
    world.users.set("busy", {
      hostedRoomIds: [],
      joinedRoomIds: ["a", "b", "c", "d", "e"],
    });
    await expect(
      joinRoom(contextOf("busy"), invite.inviteId, "いそがしい"),
    ).rejects.toMatchObject({ code: "room_limit" });
    world.failNext("joinRoom", new SharingServerError("network"));
    await expect(
      joinRoom(contextOf("guest"), invite.inviteId, "げすと"),
    ).rejects.toMatchObject({ code: "network" });
  });

  it("gives a member a colour nobody else in the room has", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    // The character code 105 picks c1, the colour the host already has.
    const uid = String.fromCharCode(105);
    await joinRoom(contextOf(uid), invite.inviteId, "げすと");
    const colors = [...(world.members.get(roomId)?.values() ?? [])].map(
      (member) => member.color,
    );
    expect(new Set(colors).size).toBe(colors.length);
    expect(colors).toContain("c1");
  });
});

describe("fetchRoom", () => {
  it("gives a member the content of an open room only", async () => {
    const { clock, world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    const guest = contextOf("guest");
    await joinRoom(guest, invite.inviteId, "げすと");
    expect(await fetchRoom(guest, roomId)).toMatchObject({
      phase: "open",
      role: "member",
      items: [{ itemId: "item-0" }, { itemId: "item-1" }, { itemId: "item-2" }],
      members: [{ uid: "host" }, { uid: "guest" }],
    });
    world.items.get(roomId)!.set("item-1", {
      ...world.items.get(roomId)!.get("item-1")!,
      deleted: true,
    });
    expect((await fetchRoom(host, roomId)).items).toHaveLength(2);
    clock.now += ROOM_SETTINGS.lifetimeMs;
    expect(await fetchRoom(guest, roomId)).toMatchObject({
      phase: "expired",
      items: null,
      members: null,
    });
    expect((await fetchRoom(host, roomId)).role).toBe("host");
    await expect(
      fetchRoom(contextOf("stranger"), roomId),
    ).rejects.toMatchObject({
      code: "member_inactive",
    });
  });

  // 参加した端末が保存するもの：削除済みを含む全件と、サーバーの時刻（protocol 5.3）。
  it("hands over every record with the server's time, the deleted ones too", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    const guest = contextOf("guest");
    await joinRoom(guest, invite.inviteId, "げすと");
    const deleted = {
      ...world.items.get(roomId)!.get("item-1")!,
      deleted: true,
      rowVersion: 2,
    };
    world.items.get(roomId)!.set("item-1", deleted);

    const snapshot = await fetchRoom(guest, roomId);
    expect(snapshot.items?.map((item) => item.itemId)).toEqual([
      "item-0",
      "item-2",
    ]);
    expect(snapshot.records).toHaveLength(3);
    expect(snapshot.records?.[1]).toEqual(deleted);
    expect(snapshot.records?.every((record) => record.updatedAt !== null)).toBe(
      true,
    );
  });

  // 共有ルームの画面は品目を表示しないので、開くたびに全件を読むことはしない。
  it("reads no item when the items are not asked for", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    const guest = contextOf("guest");
    await joinRoom(guest, invite.inviteId, "げすと");
    world.calls.length = 0;

    expect(await fetchRoom(guest, roomId, { items: false })).toMatchObject({
      phase: "open",
      role: "member",
      items: null,
      records: null,
      members: [{ uid: "host" }, { uid: "guest" }],
    });
    expect(await fetchRoom(host, roomId, { items: false })).toMatchObject({
      role: "host",
      items: null,
      records: null,
      members: [{ uid: "host" }, { uid: "guest" }],
    });
    expect(world.calls).toEqual([
      "guest getRoom",
      "guest listMembers",
      "host getRoom",
      "host listMembers",
    ]);
  });

  it("reports a room that does not exist and other failures as they are", async () => {
    const { host } = setup();
    const missing: RoomServiceContext = {
      ...host,
      server: { ...host.server, getRoom: async () => null },
    };
    await expect(fetchRoom(missing, "gone")).rejects.toMatchObject({
      code: "room_not_found",
    });
    const offline: RoomServiceContext = {
      ...host,
      server: {
        ...host.server,
        getRoom: () => Promise.reject(new SharingServerError("network")),
      },
    };
    await expect(fetchRoom(offline, "room")).rejects.toMatchObject({
      code: "network",
    });
  });
});

describe("leaveRoom and closeRoom", () => {
  it("lets a member leave, and not the host", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host);
    const guest = contextOf("guest");
    await joinRoom(guest, invite.inviteId, "げすと");
    await expect(leaveRoom(host, roomId)).rejects.toMatchObject({
      code: "host_must_close_room",
    });
    await leaveRoom(guest, roomId);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);
    expect(world.members.get(roomId)?.has("guest")).toBe(false);
    expect(await listAccountRooms(guest)).toEqual({
      hostedRoomIds: [],
      joinedRoomIds: [],
    });
    // 既にメンバーでない共有ルームは、自分の一覧からだけ外す。
    world.users.set("guest", {
      hostedRoomIds: [],
      joinedRoomIds: [roomId, "x"],
    });
    await leaveRoom(guest, roomId);
    expect(world.users.get("guest")?.joinedRoomIds).toEqual(["x"]);
    const before = world.calls.length;
    await leaveRoom(guest, roomId);
    expect(
      world.calls
        .slice(before)
        .some((call) => call.includes("setUserRoomLists")),
    ).toBe(false);
  });

  // 終了は、招待→終了→品目→メンバー→自分の一覧の順。途中で止まっても、やり直せば終わる。
  it("ends a room in an order that can be repeated", async () => {
    const { world, host, contextOf } = setup();
    const { roomId, invite } = await openRoom(host, 150);
    await joinRoom(contextOf("guest"), invite.inviteId, "げすと");
    world.failNext("deleteMembers", new SharingServerError("network"));
    await expect(closeRoom(host, roomId)).rejects.toMatchObject({
      code: "network",
    });
    expect(world.rooms.get(roomId)?.status).toBe("closed");
    expect(world.invites.size).toBe(0);
    expect(world.items.get(roomId)?.size).toBe(0);
    expect(world.users.get("host")?.hostedRoomIds).toEqual([roomId]);

    const closes = callsOf(world, "closeRoom");
    await closeRoom(host, roomId);
    expect(callsOf(world, "closeRoom")).toBe(closes);
    expect(world.members.get(roomId)?.size).toBe(0);
    expect(world.users.get("host")).toEqual({
      hostedRoomIds: [],
      joinedRoomIds: [],
    });
    await closeRoom(host, roomId);
    await expect(closeRoom(contextOf("guest"), roomId)).rejects.toMatchObject({
      code: "not_authorized",
    });
  });

  // 作成の途中で止まった共有ルームも、終了できる。
  it("ends a room that never opened", async () => {
    const { world, host } = setup();
    world.failNext("createItems", new SharingServerError("network"));
    let roomId = "";
    await createRoom(
      host,
      { eventLabel: "夏", items: items(2), nickname: "ほすと" },
      {
        onRoomCreated: async (id) => {
          roomId = id;
        },
      },
    ).catch(() => {});
    await closeRoom(host, roomId);
    expect(world.rooms.get(roomId)?.status).toBe("closed");
    expect(world.users.get("host")?.hostedRoomIds).toEqual([]);
  });
});

// ---- maps, per-day settings and routes (M4b) ---------------------------------

const MAP1 = "1日目マップ";
const MAP2 = "2日目マップ";
const MAPS_MISMATCH =
  "サーバーに登録された地図が、このイベントの地図と一致しません。共有ルームは公開していません。";
const MAPS_TOO_MANY =
  "共有できる範囲を超える地図があるため、共有を始められません。";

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
  blockNames: ["A"],
});
const upload = async (
  mapKey: string,
  value: string,
  halls: HallDefinition[] = [],
): Promise<RoomMapUpload> => ({
  mapKey,
  halls: toSharedHalls(halls) ?? [],
  packed: await packMap(dayMap(value)),
});
const LAYOUT: SharedLayoutDays = {
  "1日目": {
    selectedMapKey: MAP1,
    simpleHalls: [],
    assignments: { "item-0": { kind: "map", mapKey: MAP1, hallId: "east" } },
  },
  "2日目": {
    selectedMapKey: null,
    simpleHalls: [
      { id: "s-1", name: "簡易ホール", vertices: [], blockNames: ["A"] },
    ],
    assignments: {},
  },
};
const sharedContent = async (): Promise<RoomSharedContent> => ({
  maps: [
    await upload(MAP1, "A", [hall("east", "東")]),
    await upload(MAP2, "B"),
  ],
  layout: LAYOUT,
});
const heldMaps = (world: FakeSharingWorld, roomId: string) => [
  ...(world.maps.get(roomId)?.values() ?? []),
];
const heldMap = (world: FakeSharingWorld, roomId: string, mapKey: string) =>
  heldMaps(world, roomId).find((entry) => entry.catalog.mapKey === mapKey);
const methodsOf = (world: FakeSharingWorld) =>
  world.calls.map((call) => call.split(" ")[1]);
const route = (dayKey: string, itemIds: string[]): SharedRoute => ({
  dayKey,
  itemIds,
  hallOrder: [{ hall: null, priority: "none" }],
  hallVisitLists: [{ group: { hall: null, priority: "none" }, itemIds }],
});
const routeCount = (world: FakeSharingWorld, roomId: string, uid: string) =>
  world.routes.get(roomId)?.get(uid)?.size ?? 0;

describe("createRoom with maps and per-day settings", () => {
  // 地図と日ごとの設定を登録し、照合が済むまで公開しない（protocol 5.1）。
  it("sends the maps and the settings, verifies them, and only then opens the room", async () => {
    const { world, host } = setup();
    const shared = await sharedContent();
    const seen: string[] = [];
    const created = await createRoom(
      host,
      { eventLabel: "夏の即売会", items: items(3), nickname: "ほすと", shared },
      {
        onProgress: (registered, total) =>
          seen.push(`items:${registered}/${total}`),
        onMapProgress: (sent, total) =>
          seen.push(
            `maps:${sent}/${total}:${[...world.rooms.values()][0]?.status}`,
          ),
      },
    );
    expect(seen).toEqual([
      "items:3/3",
      "maps:1/2:initializing",
      "maps:2/2:initializing",
    ]);

    const room = world.rooms.get(created.roomId)!;
    expect(room).toMatchObject({ status: "open", itemCount: 3 });
    expect(room.mapIds).toHaveLength(2);
    expect(new Set(room.mapIds).size).toBe(2);
    expect(
      heldMaps(world, created.roomId)
        .map((entry) => entry.catalog.mapId)
        .sort(),
    ).toEqual([...room.mapIds].sort());
    for (const map of shared.maps) {
      const held = heldMap(world, created.roomId, map.mapKey);
      expect(held?.catalog).toMatchObject({
        mapKey: map.mapKey,
        contentVersion: 1,
        contentHash: map.packed.contentHash,
        partCount: map.packed.parts.length,
        compressedBytes: map.packed.compressedBytes,
        expandedBytes: map.packed.expandedBytes,
        halls: map.halls,
        rowVersion: 1,
      });
      expect(
        [...(held?.parts.values() ?? [])].map((part) => [
          part.partIndex,
          part.contentVersion,
          [...part.data],
        ]),
      ).toEqual(map.packed.parts.map((data, index) => [index, 1, [...data]]));
    }
    expect(heldMap(world, created.roomId, MAP1)?.catalog.halls).toEqual([
      { id: "east", name: "東", vertices: [], blockNames: ["A"] },
    ]);
    expect(world.layouts.get(created.roomId)).toEqual({
      days: LAYOUT,
      rowVersion: 1,
    });

    // Items, then the settings and the maps, then the check, then the opening.
    const calls = methodsOf(world);
    expect(callsOf(world, "putMap")).toBe(2);
    expect(callsOf(world, "putLayout")).toBe(1);
    expect(calls.indexOf("countItems")).toBeLessThan(
      calls.indexOf("putLayout"),
    );
    expect(calls.indexOf("countItems")).toBeLessThan(calls.indexOf("putMap"));
    expect(calls.indexOf("putLayout")).toBeLessThan(calls.indexOf("openRoom"));
    expect(calls.lastIndexOf("putMap")).toBeLessThan(
      calls.lastIndexOf("listMaps"),
    );
    expect(calls.lastIndexOf("listMaps")).toBeLessThan(
      calls.indexOf("openRoom"),
    );
  });

  it("writes settings that name no day, and no map, when nothing is shared", async () => {
    const { world, host } = setup();
    const mapProgress = vi.fn();
    const created = await createRoom(
      host,
      { eventLabel: "夏の即売会", items: items(2), nickname: "ほすと" },
      { onMapProgress: mapProgress },
    );
    expect(world.layouts.get(created.roomId)).toEqual({
      days: {},
      rowVersion: 1,
    });
    expect(world.rooms.get(created.roomId)).toMatchObject({
      status: "open",
      mapIds: [],
    });
    expect(heldMaps(world, created.roomId)).toEqual([]);
    expect(callsOf(world, "putMap")).toBe(0);
    expect(mapProgress).not.toHaveBeenCalled();
    const calls = methodsOf(world);
    expect(calls.indexOf("putLayout")).toBeLessThan(calls.indexOf("openRoom"));
  });

  // 照合が合わない間は、共有ルームを公開しない。
  it.each([
    {
      name: "another hash",
      tamper: (world: FakeSharingWorld, roomId: string, mapId: string) => {
        const entry = world.maps.get(roomId)!.get(mapId)!;
        entry.catalog = { ...entry.catalog, contentHash: "0".repeat(64) };
      },
    },
    {
      name: "another number of parts",
      tamper: (world: FakeSharingWorld, roomId: string, mapId: string) => {
        const entry = world.maps.get(roomId)!.get(mapId)!;
        entry.catalog = { ...entry.catalog, partCount: 2 };
      },
    },
    {
      name: "no catalog at all",
      tamper: (world: FakeSharingWorld, roomId: string, mapId: string) => {
        world.maps.get(roomId)!.delete(mapId);
      },
    },
  ])(
    "does not open the room when the server ends up with $name for a map",
    async ({ tamper }) => {
      const { world, host } = setup();
      const server = world.serverFor("host");
      const tampering: RoomServiceContext = {
        ...host,
        server: {
          ...server,
          putMap: async (roomId, uid, map) => {
            await server.putMap(roomId, uid, map);
            // Changed on the server between the write and the check.
            if (map.mapKey === MAP2) tamper(world, roomId, map.mapId);
          },
        },
      };
      await expect(
        createRoom(tampering, {
          eventLabel: "夏の即売会",
          items: items(3),
          nickname: "ほすと",
          shared: await sharedContent(),
        }),
      ).rejects.toMatchObject({
        code: "invalid_request",
        message: MAPS_MISMATCH,
      });
      const [room] = [...world.rooms.values()];
      expect(room?.status).toBe("initializing");
      expect(callsOf(world, "openRoom")).toBe(0);
    },
  );

  it("does not open the room when the server holds a map that was not sent", async () => {
    const { world, host } = setup();
    const server = world.serverFor("host");
    const stray = await upload("迷子の地図", "Z");
    let added = false;
    const racing: RoomServiceContext = {
      ...host,
      server: {
        ...server,
        putMap: async (roomId, uid, map) => {
          await server.putMap(roomId, uid, map);
          if (added) return;
          added = true;
          await server.putMap(
            roomId,
            uid,
            mapBodyWrite(null, stray.mapKey, [], stray.packed, () => "stray"),
          );
        },
      },
    };
    await expect(
      createRoom(racing, {
        eventLabel: "夏の即売会",
        items: items(1),
        nickname: "ほすと",
        shared: { maps: [await upload(MAP1, "A")], layout: {} },
      }),
    ).rejects.toMatchObject({
      code: "invalid_request",
      message: MAPS_MISMATCH,
    });
    expect([...world.rooms.values()][0]?.status).toBe("initializing");
  });

  it("sends nothing when the maps or the days are more than a room holds", async () => {
    const { world, host } = setup();
    const request = { eventLabel: "夏", items: items(1), nickname: "ほすと" };
    const one = await upload(MAP1, "A");
    const refused = { code: "invalid_request", message: MAPS_TOO_MANY };
    const day = { selectedMapKey: null, simpleHalls: [], assignments: {} };

    // Seven maps.
    await expect(
      createRoom(host, {
        ...request,
        shared: {
          maps: Array.from({ length: 7 }, (_, index) => ({
            ...one,
            mapKey: `地図${index + 1}`,
          })),
          layout: {},
        },
      }),
    ).rejects.toMatchObject(refused);
    // One name twice.
    await expect(
      createRoom(host, {
        ...request,
        shared: { maps: [one, one], layout: {} },
      }),
    ).rejects.toMatchObject(refused);
    // A body of no part, and of five.
    for (const parts of [
      [],
      Array.from({ length: 5 }, () => one.packed.parts[0]!),
    ])
      await expect(
        createRoom(host, {
          ...request,
          shared: {
            maps: [{ ...one, packed: { ...one.packed, parts } }],
            layout: {},
          },
        }),
      ).rejects.toMatchObject(refused);
    // Eleven days.
    await expect(
      createRoom(host, {
        ...request,
        shared: {
          maps: [],
          layout: Object.fromEntries(
            Array.from({ length: 11 }, (_, index) => [`${index + 1}日目`, day]),
          ),
        },
      }),
    ).rejects.toMatchObject(refused);
    expect(world.calls).toEqual([]);

    // Six maps and ten days are taken.
    const created = await createRoom(host, {
      ...request,
      shared: {
        maps: await Promise.all(
          Array.from({ length: 6 }, (_, index) =>
            upload(`地図${index + 1}`, `M${index}`),
          ),
        ),
        layout: Object.fromEntries(
          Array.from({ length: 10 }, (_, index) => [`${index + 1}日目`, day]),
        ),
      },
    });
    expect(world.rooms.get(created.roomId)?.mapIds).toHaveLength(6);
    expect(world.rooms.get(created.roomId)?.status).toBe("open");
  });
});

describe("resumeRoomCreation with maps and per-day settings", () => {
  /** A creation that stopped at `method`, whose own effect still arrived. */
  const interruptedAt = async (
    method: "putMap" | "openRoom" | "putLayout",
    shared: RoomSharedContent,
    after = true,
  ) => {
    const env = setup();
    env.world.failNext(method, new SharingServerError("network"), { after });
    let roomId = "";
    await expect(
      createRoom(
        env.host,
        { eventLabel: "夏", items: items(3), nickname: "ほすと", shared },
        {
          onRoomCreated: async (id) => {
            roomId = id;
          },
        },
      ),
    ).rejects.toMatchObject({ code: "network" });
    expect(env.world.rooms.get(roomId)?.status).toBe("initializing");
    return { ...env, roomId };
  };

  // 途中で止まった作成は、残りの地図だけを送って再開できる。登録済みの地図は送り直さない。
  it("sends the maps that are missing and does not send a map twice", async () => {
    const shared: RoomSharedContent = {
      maps: [
        await upload(MAP1, "A", [hall("east", "東")]),
        await upload(MAP2, "B"),
        await upload("会場全体", "C"),
      ],
      layout: LAYOUT,
    };
    // The first map arrived although its answer was lost.
    const { world, host, roomId } = await interruptedAt("putMap", shared);
    expect(
      heldMaps(world, roomId).map((entry) => entry.catalog.mapKey),
    ).toEqual([MAP1]);
    const [firstId] = world.rooms.get(roomId)!.mapIds;
    const before = {
      putMap: callsOf(world, "putMap"),
      putLayout: callsOf(world, "putLayout"),
      createItems: callsOf(world, "createItems"),
    };

    const mapProgress = vi.fn();
    const resumed = await resumeRoomCreation(
      host,
      roomId,
      items(3),
      { onMapProgress: mapProgress },
      shared,
    );
    expect(callsOf(world, "putMap") - before.putMap).toBe(2);
    expect(callsOf(world, "putLayout")).toBe(before.putLayout);
    expect(callsOf(world, "createItems")).toBe(before.createItems);
    expect(callsOf(world, "deleteMap")).toBe(0);
    expect(mapProgress.mock.calls).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);

    const room = world.rooms.get(roomId)!;
    expect(room).toMatchObject({ status: "open", itemCount: 3 });
    expect(room.mapIds).toHaveLength(3);
    expect(new Set(room.mapIds).size).toBe(3);
    expect(room.mapIds[0]).toBe(firstId);
    expect(
      heldMaps(world, roomId)
        .map((entry) => entry.catalog.mapKey)
        .sort(),
    ).toEqual([MAP1, MAP2, "会場全体"].sort());
    // The map that was already there is as the first write left it.
    expect(heldMap(world, roomId, MAP1)?.catalog).toMatchObject({
      mapId: firstId,
      contentVersion: 1,
      rowVersion: 1,
      contentHash: shared.maps[0]!.packed.contentHash,
    });
    expect(world.layouts.get(roomId)).toEqual({ days: LAYOUT, rowVersion: 1 });
    expect(resumed.items).toHaveLength(3);
  });

  it("writes the settings when the creation stopped before them", async () => {
    const shared = await sharedContent();
    const { world, host, roomId } = await interruptedAt(
      "putLayout",
      shared,
      false,
    );
    expect(world.layouts.has(roomId)).toBe(false);
    expect(heldMaps(world, roomId)).toEqual([]);

    await resumeRoomCreation(host, roomId, items(3), {}, shared);
    expect(world.layouts.get(roomId)).toEqual({ days: LAYOUT, rowVersion: 1 });
    expect(world.rooms.get(roomId)).toMatchObject({ status: "open" });
    expect(world.rooms.get(roomId)?.mapIds).toHaveLength(2);
  });

  // 別の地図で作りかけた共有ルームに残った地図は、消してから公開する。
  it("deletes catalogs that are not shared any more and brings the others in line", async () => {
    const first: RoomSharedContent = {
      maps: [
        await upload(MAP1, "A", [hall("east", "東")]),
        await upload(MAP2, "B"),
        await upload("旧マップ", "C"),
      ],
      layout: LAYOUT,
    };
    // Everything arrived; only the opening did not happen.
    const { world, host, roomId } = await interruptedAt(
      "openRoom",
      first,
      false,
    );
    expect(heldMaps(world, roomId)).toHaveLength(3);
    const strayId = heldMap(world, roomId, "旧マップ")!.catalog.mapId;
    const keptIds = [MAP1, MAP2].map(
      (mapKey) => heldMap(world, roomId, mapKey)!.catalog.mapId,
    );
    const before = callsOf(world, "putMap");

    // The event changed meanwhile: new halls, a new body, one map fewer.
    const nextLayout: SharedLayoutDays = {
      "1日目": { selectedMapKey: MAP1, simpleHalls: [], assignments: {} },
    };
    const next: RoomSharedContent = {
      maps: [
        await upload(MAP1, "A", [hall("east", "東"), hall("west", "西")]),
        await upload(MAP2, "B2"),
      ],
      layout: nextLayout,
    };
    const mapProgress = vi.fn();
    await resumeRoomCreation(
      host,
      roomId,
      items(3),
      { onMapProgress: mapProgress },
      next,
    );

    expect(callsOf(world, "deleteMap")).toBe(1);
    expect(callsOf(world, "putMap") - before).toBe(2);
    expect(heldMap(world, roomId, "旧マップ")).toBeUndefined();
    const room = world.rooms.get(roomId)!;
    expect(room.status).toBe("open");
    expect(room.mapIds).not.toContain(strayId);
    expect([...room.mapIds].sort()).toEqual([...keptIds].sort());
    // Only the halls changed: the body is kept.
    expect(heldMap(world, roomId, MAP1)?.catalog).toMatchObject({
      mapId: keptIds[0],
      contentVersion: 1,
      rowVersion: 2,
      contentHash: first.maps[0]!.packed.contentHash,
      halls: next.maps[0]!.halls,
    });
    // Another body: a new content version under the same ID.
    expect(heldMap(world, roomId, MAP2)?.catalog).toMatchObject({
      mapId: keptIds[1],
      contentVersion: 2,
      rowVersion: 2,
      contentHash: next.maps[1]!.packed.contentHash,
      partCount: next.maps[1]!.packed.parts.length,
    });
    expect(
      [...(heldMap(world, roomId, MAP2)?.parts.values() ?? [])].map((part) => [
        part.contentVersion,
        [...part.data],
      ]),
    ).toEqual(next.maps[1]!.packed.parts.map((data) => [2, [...data]]));
    expect(world.layouts.get(roomId)).toEqual({
      days: nextLayout,
      rowVersion: 2,
    });
    expect(mapProgress.mock.calls).toEqual([
      [1, 2],
      [2, 2],
    ]);
    // The stray map is deleted before the check, the check before the opening.
    const calls = methodsOf(world);
    expect(calls.lastIndexOf("deleteMap")).toBeLessThan(
      calls.lastIndexOf("listMaps"),
    );
    expect(calls.lastIndexOf("listMaps")).toBeLessThan(
      calls.lastIndexOf("openRoom"),
    );
  });

  it("does not open the room when a map on the server is still not the event's", async () => {
    const shared = await sharedContent();
    const { world, host, roomId } = await interruptedAt(
      "openRoom",
      shared,
      false,
    );
    const server = world.serverFor("host");
    const lossy: RoomServiceContext = {
      ...host,
      server: {
        ...server,
        // The second read of the catalogs misses one.
        listMaps: async (id) => {
          const maps = await server.listMaps(id);
          return callsOf(world, "listMaps") > 1 ? maps.slice(1) : maps;
        },
      },
    };
    world.calls.length = 0;
    await expect(
      resumeRoomCreation(lossy, roomId, items(3), {}, shared),
    ).rejects.toMatchObject({
      code: "invalid_request",
      message: MAPS_MISMATCH,
    });
    expect(world.rooms.get(roomId)?.status).toBe("initializing");
    expect(callsOf(world, "openRoom")).toBe(0);
  });

  it("sends nothing when the maps are more than a room holds", async () => {
    const { world, host, roomId } = await interruptedAt(
      "openRoom",
      await sharedContent(),
      false,
    );
    const one = await upload(MAP1, "A");
    world.calls.length = 0;
    await expect(
      resumeRoomCreation(
        host,
        roomId,
        items(3),
        {},
        {
          maps: [one, one],
          layout: {},
        },
      ),
    ).rejects.toMatchObject({
      code: "invalid_request",
      message: MAPS_TOO_MANY,
    });
    expect(world.calls).toEqual([]);
  });
});

describe("fetchRoom and the names of the room's maps", () => {
  const withMaps = async () => {
    const env = setup();
    const created = await createRoom(env.host, {
      eventLabel: "夏の即売会",
      items: items(3),
      nickname: "ほすと",
      shared: await sharedContent(),
    });
    const invite = await issueInvite(env.host, created.roomId);
    const guest = env.contextOf("guest");
    await joinRoom(guest, invite.inviteId, "げすと");
    return { ...env, roomId: created.roomId, guest };
  };

  // 結び付ける前に、端末のどの地図が置き換わるかを示すために読む。
  it("lists them when the items are read", async () => {
    const { host, guest, roomId } = await withMaps();
    expect((await fetchRoom(guest, roomId)).mapKeys).toEqual([MAP1, MAP2]);
    expect((await fetchRoom(host, roomId)).mapKeys).toEqual([MAP1, MAP2]);
  });

  it("gives null, and reads no catalog, when the items are not asked for", async () => {
    const { world, guest, roomId } = await withMaps();
    world.calls.length = 0;
    const snapshot = await fetchRoom(guest, roomId, { items: false });
    expect(snapshot.mapKeys).toBeNull();
    expect(snapshot.items).toBeNull();
    expect(world.calls).toEqual(["guest getRoom", "guest listMembers"]);
  });

  it("gives an empty list, and reads no catalog, for a room without maps", async () => {
    const { world, host } = setup();
    const { roomId } = await openRoom(host);
    world.calls.length = 0;
    expect((await fetchRoom(host, roomId)).mapKeys).toEqual([]);
    expect(callsOf(world, "listMaps")).toBe(0);
  });

  it("leaves out a catalog that cannot be read, and gives null when the content cannot be read", async () => {
    const { clock, host, guest, roomId } = await withMaps();
    const partly: RoomServiceContext = {
      ...host,
      server: {
        ...host.server,
        listMaps: async (id) => {
          const [first, ...rest] = await host.server.listMaps(id);
          return [{ mapId: first!.mapId, catalog: null }, ...rest];
        },
      },
    };
    expect((await fetchRoom(partly, roomId)).mapKeys).toEqual([MAP2]);
    clock.now += ROOM_SETTINGS.lifetimeMs;
    expect(await fetchRoom(guest, roomId)).toMatchObject({
      phase: "expired",
      items: null,
      mapKeys: null,
    });
  });
});

describe("leaveRoom, closeRoom and what a room holds besides the items", () => {
  /** An open room with maps, two members besides the host, and their routes. */
  const withRoutes = async () => {
    const env = setup();
    const created = await createRoom(env.host, {
      eventLabel: "夏の即売会",
      items: items(3),
      nickname: "ほすと",
      shared: await sharedContent(),
    });
    const roomId = created.roomId;
    const invite = await issueInvite(env.host, roomId);
    const guest = env.contextOf("guest");
    const other = env.contextOf("other");
    await joinRoom(guest, invite.inviteId, "げすと");
    await joinRoom(other, invite.inviteId, "べつ");
    const day1 = await routeDayId("1日目");
    const day2 = await routeDayId("2日目");
    await guest.server.putRoute(
      roomId,
      "guest",
      day1,
      route("1日目", ["item-0"]),
      1,
    );
    await guest.server.putRoute(roomId, "guest", day2, route("2日目", []), 1);
    await other.server.putRoute(
      roomId,
      "other",
      day1,
      route("1日目", ["item-1"]),
      1,
    );
    await env.host.server.putRoute(
      roomId,
      "host",
      day1,
      route("1日目", ["item-2", "item-0"]),
      1,
    );
    env.world.calls.length = 0;
    return { ...env, roomId, guest, other, day1, day2 };
  };

  // 退出するメンバーの回る順番は、退出と同時にサーバーから消す（SHR-ROUTE-008）。
  it("takes the leaving member's own routes off the server, and nobody else's", async () => {
    const { world, guest, roomId, day1 } = await withRoutes();
    expect(routeCount(world, roomId, "guest")).toBe(2);

    await leaveRoom(guest, roomId);
    expect(routeCount(world, roomId, "guest")).toBe(0);
    expect(routeCount(world, roomId, "other")).toBe(1);
    expect(routeCount(world, roomId, "host")).toBe(1);
    expect(world.routes.get(roomId)?.get("host")?.get(day1)).toMatchObject({
      dayKey: "1日目",
      itemIds: ["item-2", "item-0"],
    });
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
    // Read first, then deleted in the write that leaves the room.
    expect(world.calls.indexOf("guest listRoutes")).toBeGreaterThanOrEqual(0);
    expect(world.calls.indexOf("guest listRoutes")).toBeLessThan(
      world.calls.indexOf("guest leaveRoom"),
    );
    expect(callsOf(world, "deleteRoutes")).toBe(0);
    // The maps and the settings stay with the room.
    expect(heldMaps(world, roomId)).toHaveLength(2);
    expect(world.layouts.has(roomId)).toBe(true);
  });

  it("still leaves a room whose routes it can no longer list", async () => {
    const { world, guest, roomId } = await withRoutes();
    await world.serverFor("host").closeRoom(roomId);
    await leaveRoom(guest, roomId);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
    expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([]);
  });

  it("passes a failure of reading the routes on, and does not leave", async () => {
    const { world, guest, roomId } = await withRoutes();
    world.failNext("listRoutes", new SharingServerError("network"));
    await expect(leaveRoom(guest, roomId)).rejects.toMatchObject({
      code: "network",
    });
    expect(world.rooms.get(roomId)?.memberUids).toContain("guest");
    expect(routeCount(world, roomId, "guest")).toBe(2);
  });

  /**
   * Handoffs of every kind that names the guest, and one between the others:
   * the guest holds an offer of its own, is named as the taker of one, and
   * accepted an offer to anyone (it is in `respondedByUid` only).
   */
  const withHandoffs = async () => {
    const env = await withRoutes();
    const { roomId, guest, other, host } = env;
    await guest.server.proposeHandoff(roomId, "guest", {
      kind: "give",
      itemId: "item-0",
      dayKey: "1日目",
      takerUid: "host",
    });
    await other.server.proposeHandoff(roomId, "other", {
      kind: "give",
      itemId: "item-1",
      dayKey: "1日目",
      takerUid: "guest",
    });
    await host.server.proposeHandoff(roomId, "host", {
      kind: "give",
      itemId: "item-2",
      dayKey: "1日目",
      takerUid: null,
    });
    await guest.server.changeHandoff(roomId, "guest", "host_item-2", "accept");
    await other.server.proposeHandoff(roomId, "other", {
      kind: "take",
      itemId: "item-0",
      dayKey: "1日目",
      holderUid: "host",
    });
    env.world.calls.length = 0;
    return env;
  };
  const handoffIds = (world: FakeSharingWorld, roomId: string) =>
    [...(world.handoffs.get(roomId)?.keys() ?? [])].sort();

  // 退出する人が関わる申し出は、退出と同じ書込でサーバーから消す（SHR-HAND-016）。
  it("takes the handoffs the leaving member is a party of off the server in the write that leaves, and nobody else's", async () => {
    const { world, guest, roomId } = await withHandoffs();
    expect(handoffIds(world, roomId)).toEqual([
      "guest_item-0",
      "host_item-0",
      "host_item-2",
      "other_item-1",
    ]);

    await leaveRoom(guest, roomId);

    // What stays is the offer between the host and the other member.
    expect(handoffIds(world, roomId)).toEqual(["host_item-0"]);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
    // Listed first, then deleted in the write that leaves the room.
    expect(methodsOf(world)).toEqual([
      "getUserRoomLists",
      "getRoom",
      "listRoutes",
      "listHandoffs",
      "listPauses",
      "leaveRoom",
    ]);
  });

  it("lists the handoffs again and leaves at the second try when the write that names them is refused", async () => {
    const { world, guest, roomId } = await withHandoffs();
    // Another party's device deleted one of them in between: the server
    // takes a member's delete only of a document that is there.
    world.failNext("leaveRoom", new SharingServerError("not_authorized"));
    await leaveRoom(guest, roomId);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
    expect(handoffIds(world, roomId)).toEqual(["host_item-0"]);
    expect(callsOf(world, "listHandoffs")).toBe(2);
    expect(callsOf(world, "leaveRoom")).toBe(2);
  });

  it("does not try a second time after another failure, after a second refusal, or when it named no handoff", async () => {
    const first = await withHandoffs();
    first.world.failNext("leaveRoom", new SharingServerError("network"));
    await expect(leaveRoom(first.guest, first.roomId)).rejects.toMatchObject({
      code: "network",
    });
    expect(callsOf(first.world, "leaveRoom")).toBe(1);
    expect(first.world.rooms.get(first.roomId)?.memberUids).toContain("guest");
    expect(handoffIds(first.world, first.roomId)).toHaveLength(4);

    const second = await withRoutes();
    second.world.failNext(
      "leaveRoom",
      new SharingServerError("not_authorized"),
    );
    await expect(leaveRoom(second.guest, second.roomId)).rejects.toMatchObject({
      code: "not_authorized",
    });
    expect(callsOf(second.world, "leaveRoom")).toBe(1);
  });

  it("passes a failure of reading the handoffs on, and does not leave", async () => {
    const { world, guest, roomId } = await withHandoffs();
    world.failNext("listHandoffs", new SharingServerError("network"));
    await expect(leaveRoom(guest, roomId)).rejects.toMatchObject({
      code: "network",
    });
    expect(world.rooms.get(roomId)?.memberUids).toContain("guest");
    expect(handoffIds(world, roomId)).toHaveLength(4);
  });

  it("deletes the handoffs beyond what one write holds before it leaves", async () => {
    const { world, guest, roomId } = await withRoutes();
    const extra = 30;
    for (let index = 0; index < MEMBER_HANDOFF_WRITE_SIZE + extra; index += 1)
      await guest.server.proposeHandoff(roomId, "guest", {
        kind: "give",
        itemId: `many-${index}`,
        dayKey: "1日目",
        takerUid: null,
      });
    world.calls.length = 0;

    await leaveRoom(guest, roomId);
    expect(handoffIds(world, roomId)).toEqual([]);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
    expect(callsOf(world, "deleteHandoffs")).toBe(1);
    const calls = methodsOf(world);
    expect(calls.indexOf("deleteHandoffs")).toBeLessThan(
      calls.indexOf("leaveRoom"),
    );
  });

  /**
   * Marks of every kind: the guest is marked for two days (one by itself,
   * and taken off again; one by the host), the guest marked the other
   * member, and the host is marked by the other member.
   */
  const withPauses = async () => {
    const env = await withRoutes();
    const { roomId, guest, other, host, day1, day2 } = env;
    await guest.server.setPause(
      roomId,
      "guest",
      `guest_${day1}`,
      "guest",
      "1日目",
    );
    await guest.server.clearPause(roomId, "guest", `guest_${day1}`);
    await host.server.setPause(
      roomId,
      "host",
      `guest_${day2}`,
      "guest",
      "2日目",
    );
    await guest.server.setPause(
      roomId,
      "guest",
      `other_${day1}`,
      "other",
      "1日目",
    );
    await other.server.setPause(
      roomId,
      "other",
      `host_${day1}`,
      "host",
      "1日目",
    );
    env.world.calls.length = 0;
    return env;
  };
  const pauseIds = (world: FakeSharingWorld, roomId: string) =>
    [...(world.pauses.get(roomId)?.keys() ?? [])].sort();

  // 退出する人の中断の印は、退出と同じ書込で消す。その人が付けた印は、残す（SHR-TAKE-024、SHR-DEC-203）。
  it("takes the leaving member's own marks off the server in the write that leaves, and keeps the marks it set", async () => {
    const { world, guest, roomId, day1, day2 } = await withPauses();
    expect(pauseIds(world, roomId)).toEqual(
      [
        `guest_${day1}`,
        `guest_${day2}`,
        `host_${day1}`,
        `other_${day1}`,
      ].sort(),
    );

    await leaveRoom(guest, roomId);

    expect(pauseIds(world, roomId)).toEqual(
      [`host_${day1}`, `other_${day1}`].sort(),
    );
    // The mark the guest set on the other member stands, and still names it.
    expect(world.pauses.get(roomId)?.get(`other_${day1}`)).toMatchObject({
      setByUid: "guest",
      clearedByUid: null,
    });
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
    expect(callsOf(world, "leaveRoom")).toBe(1);
    expect(callsOf(world, "deletePauses")).toBe(0);
  });

  it("lists the marks again and leaves at the second try when the write that names them is refused", async () => {
    const { world, guest, roomId, day1 } = await withPauses();
    world.failNext("leaveRoom", new SharingServerError("not_authorized"));
    await leaveRoom(guest, roomId);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
    expect(pauseIds(world, roomId)).toEqual(
      [`host_${day1}`, `other_${day1}`].sort(),
    );
    expect(callsOf(world, "listPauses")).toBe(2);
    expect(callsOf(world, "leaveRoom")).toBe(2);
  });

  it("passes a failure of reading the marks on, and does not leave", async () => {
    const { world, guest, roomId } = await withPauses();
    world.failNext("listPauses", new SharingServerError("network"));
    await expect(leaveRoom(guest, roomId)).rejects.toMatchObject({
      code: "network",
    });
    expect(world.rooms.get(roomId)?.memberUids).toContain("guest");
    expect(pauseIds(world, roomId)).toHaveLength(4);
  });

  // removeされた人の印は、removeと同じ書込で消す。その人が付けた印は、残す（SHR-TAKE-024）。
  it("takes the marks of a member the host removes off the server in the same write, and keeps the marks that member set", async () => {
    const { world, host, roomId, day1 } = await withPauses();
    await removeMember(host, roomId, "guest");
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
    expect(pauseIds(world, roomId)).toEqual(
      [`host_${day1}`, `other_${day1}`].sort(),
    );
    expect(callsOf(world, "removeMember")).toBe(1);
    expect(callsOf(world, "deletePauses")).toBe(0);
  });

  // 終了は、印を全部消してから、メンバーを消す（protocol 5.12、SHR-TAKE-024）。
  it("ends a room: every mark goes before the members, standing or taken off", async () => {
    const { world, host, roomId } = await withPauses();
    await closeRoom(host, roomId);
    expect(pauseIds(world, roomId)).toEqual([]);
    expect(world.members.get(roomId)?.size).toBe(0);
    const calls = methodsOf(world);
    expect(calls.indexOf("deletePauses")).toBeLessThan(
      calls.indexOf("deleteMembers"),
    );
    // Asked once more, it finds nothing left to delete.
    world.calls.length = 0;
    await closeRoom(host, roomId);
    expect(callsOf(world, "deletePauses")).toBe(0);
  });

  it.each(["listPauses", "deletePauses"] as const)(
    "finishes an ending that stopped at %s when it is asked again",
    async (method) => {
      const { world, host, roomId } = await withPauses();
      world.failNext(method, new SharingServerError("network"));
      await expect(closeRoom(host, roomId)).rejects.toMatchObject({
        code: "network",
      });
      expect(world.members.get(roomId)?.size).toBe(3);

      await closeRoom(host, roomId);
      expect(pauseIds(world, roomId)).toEqual([]);
      expect(world.members.get(roomId)?.size).toBe(0);
    },
  );

  // 終了は、申し出を全部消してから、メンバーを消す（protocol 5.7、SHR-HAND-016）。
  it("ends a room: every handoff goes before the members, whoever it names", async () => {
    const { world, host, roomId } = await withHandoffs();
    await closeRoom(host, roomId);
    expect(handoffIds(world, roomId)).toEqual([]);
    expect(world.members.get(roomId)?.size).toBe(0);
    const calls = methodsOf(world);
    expect(calls.indexOf("closeRoom")).toBeLessThan(
      calls.indexOf("listHandoffs"),
    );
    expect(calls.indexOf("deleteHandoffs")).toBeLessThan(
      calls.indexOf("deleteMembers"),
    );
    // Asked once more, it finds nothing left to delete.
    world.calls.length = 0;
    await closeRoom(host, roomId);
    expect(callsOf(world, "deleteHandoffs")).toBe(0);
  });

  it.each(["listHandoffs", "deleteHandoffs"] as const)(
    "finishes an ending that stopped at %s when it is asked again",
    async (method) => {
      const { world, host, roomId } = await withHandoffs();
      world.failNext(method, new SharingServerError("network"));
      await expect(closeRoom(host, roomId)).rejects.toMatchObject({
        code: "network",
      });
      expect(world.rooms.get(roomId)?.status).toBe("closed");
      expect(world.members.get(roomId)?.size).toBe(3);

      await closeRoom(host, roomId);
      expect(handoffIds(world, roomId)).toEqual([]);
      expect(world.members.get(roomId)?.size).toBe(0);
      expect(world.users.get("host")).toEqual({
        hostedRoomIds: [],
        joinedRoomIds: [],
      });
    },
  );

  // 終了は、地図（部品を含む）・日ごとの設定・全員の回る順番を消してから、メンバーを消す（protocol 5.7）。
  it("ends a room: the maps with their parts, the settings and every member's routes go before the members", async () => {
    const { world, host, roomId } = await withRoutes();
    expect(heldMaps(world, roomId).every((entry) => entry.parts.size > 0)).toBe(
      true,
    );
    // SHR-DEV-004：表の場所（ホストだけの文書）も、終了で消える。
    await host.server.putHostState(
      roomId,
      {
        spreadsheetUrl: "https://docs.google.com/spreadsheets/d/abc/edit",
        spreadsheetSheetName: "1日目",
        lastImportDate: "2026-12-05T08:42:00.000Z",
      },
      1,
    );

    await closeRoom(host, roomId);
    expect(world.rooms.get(roomId)?.status).toBe("closed");
    expect(world.maps.get(roomId)?.size).toBe(0);
    expect(world.layouts.has(roomId)).toBe(false);
    expect(world.hostStates.has(roomId)).toBe(false);
    expect(callsOf(world, "deleteHostState")).toBe(1);
    for (const uid of ["host", "guest", "other"])
      expect(routeCount(world, roomId, uid)).toBe(0);
    expect(world.members.get(roomId)?.size).toBe(0);
    expect(world.items.get(roomId)?.size).toBe(0);

    expect(callsOf(world, "deleteMap")).toBe(2);
    expect(callsOf(world, "deleteLayout")).toBe(1);
    expect(callsOf(world, "deleteRoutes")).toBe(3);
    const calls = methodsOf(world);
    expect(calls.indexOf("closeRoom")).toBeLessThan(calls.indexOf("deleteMap"));
    for (const method of ["deleteMap", "deleteLayout", "deleteRoutes"])
      expect(calls.lastIndexOf(method)).toBeLessThan(
        calls.indexOf("deleteMembers"),
      );
  });

  it("deletes a catalog the room's list does not name, and asks for no route a member does not have", async () => {
    const { world, host, roomId, guest, day1, day2 } = await withRoutes();
    const stray = await upload("迷子の地図", "Z");
    await host.server.putMap(
      roomId,
      "host",
      mapBodyWrite(null, stray.mapKey, [], stray.packed, () => "stray"),
    );
    const room = world.rooms.get(roomId)!;
    world.rooms.set(roomId, {
      ...room,
      mapIds: room.mapIds.filter((mapId) => mapId !== "stray"),
    });
    await guest.server.deleteRoutes(roomId, "guest", [day1, day2]);
    world.calls.length = 0;

    await closeRoom(host, roomId);
    expect(world.maps.get(roomId)?.size).toBe(0);
    expect(callsOf(world, "deleteMap")).toBe(3);
    // Only the host and the other member still had routes.
    expect(callsOf(world, "deleteRoutes")).toBe(2);
  });

  it("finishes an ending that stopped between the maps and the members", async () => {
    const { world, host, roomId } = await withRoutes();
    world.failNext("deleteLayout", new SharingServerError("network"));
    await expect(closeRoom(host, roomId)).rejects.toMatchObject({
      code: "network",
    });
    expect(world.rooms.get(roomId)?.status).toBe("closed");
    expect(world.maps.get(roomId)?.size).toBe(0);
    expect(world.layouts.has(roomId)).toBe(true);
    expect(world.members.get(roomId)?.size).toBe(3);
    expect(routeCount(world, roomId, "guest")).toBe(2);

    await closeRoom(host, roomId);
    expect(world.layouts.has(roomId)).toBe(false);
    for (const uid of ["host", "guest", "other"])
      expect(routeCount(world, roomId, uid)).toBe(0);
    expect(world.members.get(roomId)?.size).toBe(0);
    expect(world.users.get("host")).toEqual({
      hostedRoomIds: [],
      joinedRoomIds: [],
    });
  });

  // M5：終了の削除は、どの段で止まっても、もう一度呼べば終わる。
  it.each([
    "deleteInvite",
    "closeRoom",
    "deleteItems",
    "deleteMap",
    "deleteLayout",
    "deleteHostState",
    "deleteRoutes",
    "deleteMembers",
    "setUserRoomLists",
  ] as const)(
    "finishes an ending that stopped at %s when it is asked again",
    async (method) => {
      const { world, host, roomId } = await withRoutes();
      await issueInvite(host, roomId);
      world.failNext(method, new SharingServerError("network"));
      await expect(closeRoom(host, roomId)).rejects.toMatchObject({
        code: "network",
      });

      await closeRoom(host, roomId);
      expect(world.rooms.get(roomId)?.status).toBe("closed");
      expect(world.invites.size).toBe(0);
      expect(world.items.get(roomId)?.size).toBe(0);
      expect(world.maps.get(roomId)?.size).toBe(0);
      expect(world.layouts.has(roomId)).toBe(false);
      for (const uid of ["host", "guest", "other"])
        expect(routeCount(world, roomId, uid)).toBe(0);
      expect(world.members.get(roomId)?.size).toBe(0);
      expect(world.users.get("host")).toEqual({
        hostedRoomIds: [],
        joinedRoomIds: [],
      });
      // Asked once more, it finds nothing left to do and fails at nothing.
      await closeRoom(host, roomId);
    },
  );

  // M5（plan 9.3 No. 8、protocol 5.7）：hostがmemberを外す。
  describe("removeMember", () => {
    it("takes the member, its routes and nobody else's out of the room in one write", async () => {
      const { world, host, guest, roomId, day1 } = await withRoutes();
      const invites = world.invites.size;

      await removeMember(host, roomId, "guest");

      expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
      expect(world.members.get(roomId)?.has("guest")).toBe(false);
      expect(routeCount(world, roomId, "guest")).toBe(0);
      expect(routeCount(world, roomId, "other")).toBe(1);
      expect(world.routes.get(roomId)?.get("host")?.get(day1)).toMatchObject({
        itemIds: ["item-2", "item-0"],
      });
      // The routes, the handoffs and the pause marks are read first and go
      // in the write that removes the member.
      expect(methodsOf(world)).toEqual([
        "getRoom",
        "listRoutes",
        "listHandoffs",
        "listPauses",
        "removeMember",
      ]);
      // The invite is left as it is: the host decides about it.
      expect(world.invites.size).toBe(invites);
      // The member reads nothing of the room any more.
      await expect(guest.server.listItems(roomId)).rejects.toMatchObject({
        code: "not_authorized",
      });
      await expect(fetchRoom(guest, roomId)).rejects.toMatchObject({
        code: "member_inactive",
      });
      // The member's own list is corrected by the member, the next time.
      expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([roomId]);
      await leaveRoom(guest, roomId);
      expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([]);
    });

    // 外される人が関わる申し出は、外す書込と一緒にサーバーから消す（SHR-HAND-016）。
    it("takes the handoffs the member is a party of out in the same write, and nobody else's", async () => {
      const { world, host, roomId } = await withHandoffs();
      await removeMember(host, roomId, "guest");
      expect(handoffIds(world, roomId)).toEqual(["host_item-0"]);
      expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "other"]);
      expect(callsOf(world, "deleteHandoffs")).toBe(0);
      // A handoff that went meanwhile does not stop the host.
      const again = await withHandoffs();
      const stale = again.world.serverFor("host");
      await stale.removeMember(
        again.roomId,
        "guest",
        [],
        ["guest_item-0", "gone_item-9"],
      );
      expect(again.world.rooms.get(again.roomId)?.memberUids).toEqual([
        "host",
        "other",
      ]);
    });

    it("passes a failure of reading the handoffs on, and leaves the member in", async () => {
      const { world, host, roomId } = await withHandoffs();
      world.failNext("listHandoffs", new SharingServerError("network"));
      await expect(removeMember(host, roomId, "guest")).rejects.toMatchObject({
        code: "network",
      });
      expect(world.rooms.get(roomId)?.memberUids).toContain("guest");
      expect(handoffIds(world, roomId)).toHaveLength(4);
    });

    it("is not an error for a member that is no longer in the room, and writes nothing", async () => {
      const { world, host, guest, roomId } = await withRoutes();
      await leaveRoom(guest, roomId);
      world.calls.length = 0;
      await removeMember(host, roomId, "guest");
      expect(callsOf(world, "removeMember")).toBe(0);
    });

    it("is the host's alone, and never takes the host out", async () => {
      const { world, host, other, roomId } = await withRoutes();
      await expect(removeMember(other, roomId, "guest")).rejects.toMatchObject({
        code: "not_authorized",
      });
      await expect(removeMember(host, roomId, "host")).rejects.toMatchObject({
        code: "host_must_close_room",
      });
      expect(world.rooms.get(roomId)?.memberUids).toEqual([
        "host",
        "guest",
        "other",
      ]);
      expect(callsOf(world, "removeMember")).toBe(0);
    });

    it("passes a failure on, and leaves the member in", async () => {
      const { world, host, roomId } = await withRoutes();
      world.failNext("listRoutes", new SharingServerError("network"));
      await expect(removeMember(host, roomId, "guest")).rejects.toMatchObject({
        code: "network",
      });
      world.failNext("removeMember", new SharingServerError("network"));
      await expect(removeMember(host, roomId, "guest")).rejects.toMatchObject({
        code: "network",
      });
      expect(world.rooms.get(roomId)?.memberUids).toContain("guest");
      expect(routeCount(world, roomId, "guest")).toBe(2);
    });

    it("lets the member join again with the invite, which is why the host is told to replace it", async () => {
      const { world, host, guest, roomId } = await withRoutes();
      const invite = await issueInvite(host, roomId);
      await removeMember(host, roomId, "guest");
      await leaveRoom(guest, roomId);
      await joinRoom(guest, invite.inviteId, "げすと");
      expect(world.rooms.get(roomId)?.memberUids).toContain("guest");

      // With the invite stopped, the removed member stays out.
      await removeMember(host, roomId, "guest");
      await leaveRoom(guest, roomId);
      await revokeRoomInvites(host, roomId);
      await expect(
        joinRoom(guest, invite.inviteId, "げすと"),
      ).rejects.toMatchObject({ code: "invite_invalid" });
    });

    // 2026-12-15（M6の端末での確認で見つかった）：外された人の一覧には、共有ルームが残っている。
    // その一覧だけで「参加済み」と決めると、招待を開いても参加し直せない。
    it("lets the member join again while the room is still in its own list", async () => {
      const { world, host, guest, roomId } = await withRoutes();
      const invite = await issueInvite(host, roomId);
      await removeMember(host, roomId, "guest");
      expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([roomId]);

      // The list is not proof: the room says the account is not in it.
      expect((await previewInvite(guest, invite.inviteId)).alreadyMember).toBe(
        false,
      );
      const before = callsOf(world, "joinRoom");
      expect(await joinRoom(guest, invite.inviteId, "げすと")).toEqual({
        roomId,
        role: "member",
      });
      expect(callsOf(world, "joinRoom")).toBe(before + 1);
      expect(world.rooms.get(roomId)?.memberUids).toContain("guest");
      // The room is listed once, as before.
      expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([roomId]);
      expect((await previewInvite(guest, invite.inviteId)).alreadyMember).toBe(
        true,
      );
    });

    it("does not count the room it is listed in against the limit of rooms when it joins again", async () => {
      const { world, host, guest, roomId } = await withRoutes();
      const invite = await issueInvite(host, roomId);
      await removeMember(host, roomId, "guest");
      // The list is full, with the room in it.
      const others = Array.from(
        { length: ROOM_SETTINGS.joinedRoomLimit - 1 },
        (_, index) => `other-room-${index}`,
      );
      world.users.set("guest", {
        hostedRoomIds: [],
        joinedRoomIds: [roomId, ...others],
      });
      await joinRoom(guest, invite.inviteId, "げすと");
      expect(world.rooms.get(roomId)?.memberUids).toContain("guest");
      expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([
        roomId,
        ...others,
      ]);
    });

    it("passes on a failure to read the room when the invite is opened", async () => {
      const { world, host, guest, roomId } = await withRoutes();
      const invite = await issueInvite(host, roomId);
      world.failNext("getRoom", new SharingServerError("network"));
      await expect(previewInvite(guest, invite.inviteId)).rejects.toMatchObject(
        { code: "network" },
      );
    });
  });
});

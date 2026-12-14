import { describe, expect, it, vi } from "vitest";
import {
  countingRandom,
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import { ROOM_SETTINGS } from "../domain/roomDocuments";
import { SharingServerError } from "../domain/serverErrors";
import {
  closeRoom,
  createRoom,
  fetchRoom,
  issueInvite,
  joinRoom,
  leaveRoom,
  listAccountRooms,
  listRoomInvites,
  previewInvite,
  resumeRoomCreation,
  revokeRoomInvites,
  type RoomServiceContext,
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
      protocolVersions: ["sharing-fs-v1"],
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
    world.gate = { ...world.gate, protocolVersions: ["sharing-fs-v1"] };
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

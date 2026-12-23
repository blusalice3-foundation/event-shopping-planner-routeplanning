/**
 * The room operations against the repository's own rules, in the Firestore
 * emulator. Run with `npm run test:sharing-client`; without the emulator the
 * suite is skipped. Synthetic data only; no login is involved (the emulator
 * is given the account ID directly).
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
  updateDoc,
  type Firestore,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ShoppingItem } from "../../../types/item";
import { pauseIdOf } from "../domain/pauses";
import { ROOM_SETTINGS } from "../domain/roomDocuments";
import { SHARING_LIMITS } from "../domain/shareability";
import { routeDayId } from "../domain/sharedMap";
import { createFirebaseSharingApi } from "./firebaseSharingApi";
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
  removeMember,
  resumeRoomCreation,
  revokeRoomInvites,
  type RoomServiceContext,
} from "./roomService";
import type { SharingServerApi } from "./sharingServerApi";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

const items = (count: number): ShoppingItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    circle: `サークル${index}`,
    eventDate: "1日目",
    block: "あ",
    number: `${index}a`,
    title: `新刊${index}`,
    price: index % 3 === 0 ? null : 500,
    purchaseStatus: "None",
    quantity: 1,
    remarks: "",
    url: "https://example.invalid/not-shared",
  }));

describe.skipIf(!emulatorHost)("room operations under the real rules", () => {
  let environment: RulesTestEnvironment;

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
  const countOf = async (path: string) => {
    let size = -1;
    await admin(async (db) => {
      size = (await getDocs(collection(db, path))).size;
    });
    return size;
  };
  const setGate = (over: Record<string, unknown> = {}) =>
    admin((db) =>
      setDoc(doc(db, "sharingConfig/runtime"), {
        protocolVersions: ["sharing-fs-v4"],
        createEnabled: true,
        joinEnabled: true,
        writesEnabled: true,
        reason: "test",
        updatedAt: Timestamp.now(),
        ...over,
      }),
    );
  const serverOf = (uid: string): SharingServerApi =>
    createFirebaseSharingApi(
      environment.authenticatedContext(uid).firestore() as unknown as Firestore,
    );
  const contextOf = (
    uid: string,
    server: SharingServerApi = serverOf(uid),
  ): RoomServiceContext => ({
    server,
    uid,
    now: Date.now,
    random: (length) => crypto.getRandomValues(new Uint8Array(length)),
  });
  const openRoomOf = async (host: RoomServiceContext, count = 3) => {
    const created = await createRoom(host, {
      eventLabel: "夏の即売会",
      items: items(count),
      nickname: "ほすと",
    });
    const invite = await issueInvite(host, created.roomId);
    return { roomId: created.roomId, invite };
  };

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
    await environment.clearFirestore();
    await setGate();
  });

  it("registers the items in batches and opens the room only after the count matches", async () => {
    const host = contextOf("host");
    const outsider = contextOf("outsider");
    const progress: number[] = [];
    let seenWhileCreating: Record<string, unknown> | undefined;
    const created = await createRoom(
      host,
      { eventLabel: "夏の即売会", items: items(250), nickname: " ほすと " },
      {
        onRoomCreated: async (roomId) => {
          seenWhileCreating = await read(`sharingRooms/${roomId}`);
          // A room that is being created accepts no invite and no member.
          await expect(issueInvite(host, roomId)).rejects.toMatchObject({
            code: "room_initializing",
          });
          await expect(
            outsider.server.joinRoom({
              roomId,
              inviteId: "made-up-invite-0123456789abcdef",
              uid: "outsider",
              nickname: "そと",
              color: "c2",
              lists: { hostedRoomIds: [], joinedRoomIds: [roomId] },
            }),
          ).rejects.toMatchObject({ code: "not_authorized" });
        },
        onProgress: (registered) => progress.push(registered),
      },
    );
    expect(seenWhileCreating).toMatchObject({
      status: "initializing",
      itemCount: 0,
    });
    expect(progress).toEqual([100, 200, 250]);
    expect(created.items).toHaveLength(250);
    expect(await read(`sharingRooms/${created.roomId}`)).toMatchObject({
      status: "open",
      itemCount: 250,
      eventLabel: "夏の即売会",
      maxMembers: ROOM_SETTINGS.maxMembers,
      memberUids: ["host"],
    });
    expect(await countOf(`sharingRooms/${created.roomId}/items`)).toBe(250);
    const stored = await read(`sharingRooms/${created.roomId}/items/item-1`);
    // Only the shared fields and the server's bookkeeping leave the device.
    expect(Object.keys(stored ?? {}).sort()).toEqual(
      [
        "block",
        "circle",
        // sharing-fs-v3: who added the item (the host, for a room's first items).
        "createdByUid",
        "deleted",
        "eventDate",
        "lastOperationId",
        "lastOperationKind",
        "limitedPurchasedQuantity",
        "number",
        "price",
        "priorityLevel",
        "protectionLevel",
        "purchaseStatus",
        "purchaseUpdatedAt",
        "purchaseUpdatedByUid",
        "quantity",
        "remarks",
        "rowVersion",
        "sheetIdentityFingerprint",
        "source",
        "title",
        "updatedAt",
        "updatedByUid",
        "url",
      ].sort(),
    );
    expect(stored?.createdByUid).toBe("host");
    expect(
      await read(`sharingRooms/${created.roomId}/members/host`),
    ).toMatchObject({ nickname: "ほすと", role: "host", addedItemIds: [] });
    expect(await listAccountRooms(host)).toEqual({
      hostedRoomIds: [created.roomId],
      joinedRoomIds: [created.roomId],
    });
  });

  // SHR-DEC-002: a room holds 600 items. The rules hold the same number.
  it("opens a room with as many items as a room holds, and lets a member read them all", async () => {
    const limit = SHARING_LIMITS.roomItemCount;
    expect(limit).toBe(600);
    const host = contextOf("host");
    const progress: number[] = [];
    const created = await createRoom(
      host,
      { eventLabel: "夏の即売会", items: items(limit), nickname: "ほすと" },
      { onProgress: (registered) => progress.push(registered) },
    );
    expect(progress).toEqual([100, 200, 300, 400, 500, 600]);
    expect(await read(`sharingRooms/${created.roomId}`)).toMatchObject({
      status: "open",
      itemCount: limit,
    });
    expect(await countOf(`sharingRooms/${created.roomId}/items`)).toBe(limit);

    const invite = await issueInvite(host, created.roomId);
    const member = contextOf("member");
    expect((await previewInvite(member, invite.inviteId)).invite).toMatchObject(
      { itemCount: limit },
    );
    await joinRoom(member, invite.inviteId, "めんばー");
    const snapshot = await fetchRoom(member, created.roomId);
    expect(snapshot.phase).toBe("open");
    expect(snapshot.items).toHaveLength(limit);
    expect(snapshot.records).toHaveLength(limit);

    // One more than a room holds: refused on the device, nothing is written.
    await expect(
      createRoom(contextOf("other"), {
        eventLabel: "多すぎる",
        items: items(limit + 1),
        nickname: "べつ",
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(await read("sharingUsers/other")).toBeUndefined();
  }, 120_000);

  it("shows the invite, joins once and reads the room from a second device", async () => {
    const host = contextOf("host");
    const { roomId, invite } = await openRoomOf(host, 3);
    expect(invite.inviteId).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(
      (await listRoomInvites(host, roomId)).map((i) => i.inviteId),
    ).toEqual([invite.inviteId]);

    const member = contextOf("member");
    const preview = await previewInvite(member, invite.inviteId);
    expect(preview.alreadyMember).toBe(false);
    expect(preview.invite).toMatchObject({
      roomId,
      eventLabel: "夏の即売会",
      hostNickname: "ほすと",
      itemCount: 3,
      maxMembers: ROOM_SETTINGS.maxMembers,
    });
    expect(await joinRoom(member, invite.inviteId, "めんばー")).toEqual({
      roomId,
      role: "member",
    });
    const snapshot = await fetchRoom(member, roomId);
    expect(snapshot.phase).toBe("open");
    expect(snapshot.role).toBe("member");
    expect(snapshot.items?.map((item) => item.itemId).sort()).toEqual([
      "item-0",
      "item-1",
      "item-2",
    ]);
    expect(snapshot.members?.map((entry) => entry.nickname).sort()).toEqual([
      "ほすと",
      "めんばー",
    ]);
    // The two people are told apart by colour.
    expect(new Set(snapshot.members?.map((entry) => entry.color)).size).toBe(2);
    // What a joining device stores: every record, with the server's time.
    expect(snapshot.records).toHaveLength(3);
    for (const record of snapshot.records ?? [])
      expect(record.updatedAt).toEqual({
        seconds: expect.any(Number),
        nanoseconds: expect.any(Number),
      });
    // The room screen reads the room and its members, not the items.
    expect(await fetchRoom(member, roomId, { items: false })).toMatchObject({
      phase: "open",
      role: "member",
      items: null,
      records: null,
      members: [{}, {}],
    });

    // The same account on another device: the server lists the room, and
    // opening the invite again does not join twice.
    const otherDevice = contextOf("member");
    expect((await listAccountRooms(otherDevice)).joinedRoomIds).toEqual([
      roomId,
    ]);
    expect(
      (await previewInvite(otherDevice, invite.inviteId)).alreadyMember,
    ).toBe(true);
    expect(await joinRoom(otherDevice, invite.inviteId, "")).toEqual({
      roomId,
      role: "member",
    });
    expect((await fetchRoom(otherDevice, roomId)).room.memberUids).toEqual([
      "host",
      "member",
    ]);
  });

  it("tells an unknown invite, an expired invite, a closed gate and a full room apart", async () => {
    const host = contextOf("host");
    const { roomId, invite } = await openRoomOf(host, 1);
    const guest = contextOf("guest");

    await expect(
      previewInvite(guest, "no-such-invite-0123456789abcdef"),
    ).rejects.toMatchObject({ code: "invite_invalid" });

    await admin((db) =>
      setDoc(doc(db, "sharingInvites/expired-invite-0123456789abcdef"), {
        roomId,
        hostUid: "host",
        eventLabel: "夏の即売会",
        hostNickname: "ほすと",
        itemCount: 1,
        maxMembers: 5,
        createdAt: Timestamp.fromMillis(Date.now() - 7_200_000),
        expiresAt: Timestamp.fromMillis(Date.now() - 3_600_000),
      }),
    );
    await expect(
      joinRoom(guest, "expired-invite-0123456789abcdef", "げすと"),
    ).rejects.toMatchObject({ code: "invite_expired" });

    await setGate({ joinEnabled: false });
    await expect(
      joinRoom(guest, invite.inviteId, "げすと"),
    ).rejects.toMatchObject({ code: "sharing_disabled" });
    await setGate();

    for (let index = 1; index < ROOM_SETTINGS.maxMembers; index += 1)
      await joinRoom(
        contextOf(`member-${index}`),
        invite.inviteId,
        `m${index}`,
      );
    await expect(
      joinRoom(guest, invite.inviteId, "げすと"),
    ).rejects.toMatchObject({ code: "room_full" });
    expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([]);

    // The host's own switch is reported the same way: the room cannot be
    // read from outside, so the two cannot be told apart.
    await admin((db) =>
      updateDoc(doc(db, `sharingRooms/${roomId}`), {
        memberUids: ["host"],
        acceptingMembers: false,
      }),
    );
    await expect(
      joinRoom(guest, invite.inviteId, "げすと"),
    ).rejects.toMatchObject({ code: "room_full" });
  });

  it("resumes an interrupted creation by writing only the missing items", async () => {
    const real = serverOf("host");
    let calls = 0;
    const failing: SharingServerApi = {
      ...real,
      createItems: (roomId, uid, entries) => {
        calls += 1;
        return calls === 2
          ? Promise.reject(new Error("connection lost"))
          : real.createItems(roomId, uid, entries);
      },
    };
    const local = items(230);
    let roomId = "";
    await expect(
      createRoom(
        contextOf("host", failing),
        { eventLabel: "夏の即売会", items: local, nickname: "ほすと" },
        {
          onRoomCreated: (id) => {
            roomId = id;
            return Promise.resolve();
          },
        },
      ),
    ).rejects.toThrow("connection lost");
    expect(await read(`sharingRooms/${roomId}`)).toMatchObject({
      status: "initializing",
    });
    expect(await countOf(`sharingRooms/${roomId}/items`)).toBe(100);

    // After a new login the server still lists the room for the account.
    const host = contextOf("host");
    expect((await listAccountRooms(host)).hostedRoomIds).toEqual([roomId]);
    expect((await fetchRoom(host, roomId)).phase).toBe("initializing");

    // The event changed in the meantime: nothing is overwritten or merged.
    const changed = local.map((item, index) =>
      index === 5 ? { ...item, title: "差し替え" } : item,
    );
    await expect(
      resumeRoomCreation(host, roomId, changed),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(await countOf(`sharingRooms/${roomId}/items`)).toBe(100);

    const progress: number[] = [];
    const resumed = await resumeRoomCreation(host, roomId, local, {
      onProgress: (registered) => progress.push(registered),
    });
    expect(progress).toEqual([200, 230]);
    expect(resumed.items).toHaveLength(230);
    expect(await read(`sharingRooms/${roomId}`)).toMatchObject({
      status: "open",
      itemCount: 230,
    });
  });

  // 2026-12-15（M6の端末での確認で見つかった）：外された人の一覧には、共有ルームが残る。
  // 一覧を先に直さなくても、招待を開けば、参加し直せる。一覧だけを直すこともできる。
  it("lets a member the host took out join again with the room still in its list, or drop it from the list", async () => {
    const host = contextOf("host");
    const { roomId, invite } = await openRoomOf(host);
    const guest = contextOf("guest");
    await joinRoom(guest, invite.inviteId, "げすと");

    await removeMember(host, roomId, "guest");
    expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([roomId]);
    await expect(fetchRoom(guest, roomId)).rejects.toMatchObject({
      code: "member_inactive",
    });

    // The list is not proof of being in the room.
    expect((await previewInvite(guest, invite.inviteId)).alreadyMember).toBe(
      false,
    );
    expect(await joinRoom(guest, invite.inviteId, "げすと")).toEqual({
      roomId,
      role: "member",
    });
    expect((await fetchRoom(host, roomId)).room.memberUids).toEqual([
      "host",
      "guest",
    ]);
    expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([roomId]);
    expect((await previewInvite(guest, invite.inviteId)).alreadyMember).toBe(
      true,
    );
    expect((await fetchRoom(guest, roomId)).role).toBe("member");

    // Taken out again: the account corrects its list, and nothing else.
    await removeMember(host, roomId, "guest");
    await leaveRoom(guest, roomId);
    expect((await listAccountRooms(guest)).joinedRoomIds).toEqual([]);
    expect((await fetchRoom(host, roomId)).room.memberUids).toEqual(["host"]);
  });

  it("lets a member leave, keeps the host in, and ends the room with its content", async () => {
    const host = contextOf("host");
    const { roomId, invite } = await openRoomOf(host, 120);
    const leaver = contextOf("leaver");
    const stayer = contextOf("stayer");
    await joinRoom(leaver, invite.inviteId, "でる");
    await joinRoom(stayer, invite.inviteId, "のこる");

    await expect(leaveRoom(host, roomId)).rejects.toMatchObject({
      code: "host_must_close_room",
    });
    await leaveRoom(leaver, roomId);
    expect((await listAccountRooms(leaver)).joinedRoomIds).toEqual([]);
    await expect(fetchRoom(leaver, roomId)).rejects.toMatchObject({
      code: "member_inactive",
    });
    expect((await fetchRoom(host, roomId)).room.memberUids).toEqual([
      "host",
      "stayer",
    ]);

    // SHR-DEV-004：表の場所は、ホストだけが読み書きし、版を 1つずつ進める。
    const sheet = {
      spreadsheetUrl: "https://docs.google.com/spreadsheets/d/abc/edit",
      spreadsheetSheetName: "1日目",
      lastImportDate: "2026-12-05T08:42:00.000Z",
    };
    expect(await host.server.getHostState(roomId)).toBeNull();
    await host.server.putHostState(roomId, sheet, 1);
    expect(await host.server.getHostState(roomId)).toEqual({
      ...sheet,
      rowVersion: 1,
    });
    await host.server.putHostState(
      roomId,
      { ...sheet, spreadsheetSheetName: "2日目" },
      2,
    );
    await expect(
      host.server.putHostState(roomId, sheet, 2),
    ).rejects.toMatchObject({ code: "not_authorized" });
    await expect(stayer.server.getHostState(roomId)).rejects.toMatchObject({
      code: "not_authorized",
    });
    await expect(
      stayer.server.putHostState(roomId, sheet, 3),
    ).rejects.toMatchObject({ code: "not_authorized" });
    expect(await host.server.getHostState(roomId)).toEqual({
      ...sheet,
      spreadsheetSheetName: "2日目",
      rowVersion: 2,
    });

    await closeRoom(host, roomId);
    expect(await read(`sharingRooms/${roomId}`)).toMatchObject({
      status: "closed",
    });
    expect(await countOf(`sharingRooms/${roomId}/hostState`)).toBe(0);
    expect(await countOf(`sharingRooms/${roomId}/items`)).toBe(0);
    expect(await countOf(`sharingRooms/${roomId}/members`)).toBe(0);
    expect(await countOf("sharingInvites")).toBe(0);
    expect(await listAccountRooms(host)).toEqual({
      hostedRoomIds: [],
      joinedRoomIds: [],
    });
    await expect(
      previewInvite(contextOf("late"), invite.inviteId),
    ).rejects.toMatchObject({ code: "invite_invalid" });
    // Ending again finds nothing left to do.
    await closeRoom(host, roomId);

    // The member who stayed sees that the room ended and drops it.
    const ended = await fetchRoom(stayer, roomId);
    expect(ended.phase).toBe("closed");
    expect(ended.items).toBeNull();
    await leaveRoom(stayer, roomId);
    expect((await listAccountRooms(stayer)).joinedRoomIds).toEqual([]);
  });

  // SHR-HAND-016：退出、remove、終了で、申し出の文書がサーバーから消える（実際のrules）。
  it("takes the handoffs off the server with a member who leaves or is taken out, and all of them when the room ends", async () => {
    const host = contextOf("host");
    const { roomId, invite } = await openRoomOf(host, 3);
    const [a, b, c, d] = ["a", "b", "c", "d"].map((uid) => contextOf(uid));
    for (const [index, member] of [a, b, c, d].entries())
      await joinRoom(member, invite.inviteId, `め${index}`);
    const handoffIds = async (): Promise<string[]> => {
      let ids: string[] = [];
      await admin(async (db) => {
        ids = (
          await getDocs(collection(db, `sharingRooms/${roomId}/handoffs`))
        ).docs.map((entry) => entry.id);
      });
      return ids.sort();
    };
    const give = (itemId: string, takerUid: string | null) =>
      ({ kind: "give", itemId, dayKey: "1日目", takerUid }) as const;

    // "a" holds an offer of its own, is named by "b"'s offer, and accepted
    // the host's offer to anyone (it is in `respondedByUid` only).
    await a.server.proposeHandoff(roomId, "a", give("item-0", "host"));
    await b.server.proposeHandoff(roomId, "b", give("item-1", "a"));
    await host.server.proposeHandoff(roomId, "host", give("item-2", null));
    await a.server.changeHandoff(roomId, "a", "host_item-2", "accept");
    // Between the others.
    await c.server.proposeHandoff(roomId, "c", {
      kind: "take",
      itemId: "item-0",
      dayKey: "1日目",
      holderUid: "host",
    });
    await b.server.proposeHandoff(roomId, "b", give("item-2", "c"));
    await b.server.proposeHandoff(roomId, "b", give("item-0", "host"));
    await d.server.proposeHandoff(roomId, "d", give("item-0", "host"));
    expect(await handoffIds()).toEqual([
      "a_item-0",
      "b_item-0",
      "b_item-1",
      "b_item-2",
      "d_item-0",
      "host_item-0",
      "host_item-2",
    ]);

    await leaveRoom(a, roomId);
    expect(await handoffIds()).toEqual([
      "b_item-0",
      "b_item-2",
      "d_item-0",
      "host_item-0",
    ]);
    expect((await fetchRoom(host, roomId)).room.memberUids).toEqual([
      "host",
      "b",
      "c",
      "d",
    ]);

    // A handoff that went between the list and the write: the rules refuse
    // a member's delete of a document that is not there, and with it the
    // whole write. The handoffs are listed again and the member leaves.
    const real = serverOf("d");
    let lists = 0;
    const stale = contextOf("d", {
      ...real,
      listHandoffs: async (room) => {
        const entries = await real.listHandoffs(room);
        lists += 1;
        const [first] = entries.filter((entry) => entry.handoff);
        return lists === 1 && first?.handoff
          ? [
              ...entries,
              {
                handoffId: "d_item-9",
                handoff: {
                  ...first.handoff,
                  handoffId: "d_item-9",
                  itemId: "item-9",
                  holderUid: "d",
                  createdByUid: "d",
                },
              },
            ]
          : entries;
      },
    });
    await leaveRoom(stale, roomId);
    expect(lists).toBe(2);
    expect(await handoffIds()).toEqual(["b_item-0", "b_item-2", "host_item-0"]);
    expect((await fetchRoom(host, roomId)).room.memberUids).toEqual([
      "host",
      "b",
      "c",
    ]);

    // The host takes "c" out: the handoffs that name "c" go in that write.
    await removeMember(host, roomId, "c");
    expect(await handoffIds()).toEqual(["b_item-0"]);
    // "b" can offer the item again that "c" was offered.
    await b.server.proposeHandoff(roomId, "b", give("item-2", "host"));

    await closeRoom(host, roomId);
    expect(await handoffIds()).toEqual([]);
    expect(await countOf(`sharingRooms/${roomId}/members`)).toBe(0);
    // Ending again finds nothing left to do.
    await closeRoom(host, roomId);
  });

  // SHR-TAKE-024：退出、remove、終了で、中断の印の文書がサーバーから消える（実際のrules）。
  // 印を付けた人がいなくなっても、その印は残る（SHR-DEC-203）。
  it("takes the pause marks off the server with the member they are of, keeps the marks that member set, and takes all of them when the room ends", async () => {
    const host = contextOf("host");
    const { roomId, invite } = await openRoomOf(host, 3);
    const [a, b, c] = ["a", "b", "c"].map((uid) => contextOf(uid));
    for (const [index, member] of [a, b, c].entries())
      await joinRoom(member, invite.inviteId, `め${index}`);
    const day1 = await routeDayId("1日目");
    const day2 = await routeDayId("2日目");
    // Written without the rules: what is tried here is how the marks go.
    const mark = (
      memberUid: string,
      dayKey: string,
      dayId: string,
      by: string,
    ) =>
      admin((db) =>
        setDoc(
          doc(
            db,
            `sharingRooms/${roomId}/pauses/${pauseIdOf(memberUid, dayId)}`,
          ),
          {
            memberUid,
            dayKey,
            setByUid: by,
            createdAt: Timestamp.now(),
            clearedByUid: null,
            clearedAt: null,
          },
        ),
      );
    const pauseIds = async (): Promise<string[]> => {
      let ids: string[] = [];
      await admin(async (db) => {
        ids = (
          await getDocs(collection(db, `sharingRooms/${roomId}/pauses`))
        ).docs.map((entry) => entry.id);
      });
      return ids.sort();
    };
    // "a" is marked for two days (by itself, and by "b") and marked "b";
    // "c" is marked by the host, and the host by "c".
    await mark("a", "1日目", day1, "a");
    await mark("a", "2日目", day2, "b");
    await mark("b", "1日目", day1, "a");
    await mark("c", "1日目", day1, "host");
    await mark("host", "1日目", day1, "c");
    expect(await a.server.listPauses(roomId)).toHaveLength(5);

    await leaveRoom(a, roomId);
    expect(await pauseIds()).toEqual(
      [
        pauseIdOf("b", day1),
        pauseIdOf("c", day1),
        pauseIdOf("host", day1),
      ].sort(),
    );
    expect((await fetchRoom(host, roomId)).room.memberUids).toEqual([
      "host",
      "b",
      "c",
    ]);

    // A member cannot take another member's mark with it.
    await expect(
      b.server.leaveRoom({
        roomId,
        uid: "b",
        lists: { hostedRoomIds: [], joinedRoomIds: [] },
        pauseIds: [pauseIdOf("c", day1)],
      }),
    ).rejects.toMatchObject({ code: "not_authorized" });
    expect((await fetchRoom(host, roomId)).room.memberUids).toContain("b");

    // The host takes "c" out: the mark of "c" goes in that write, and the
    // mark "c" set on the host stays.
    await removeMember(host, roomId, "c");
    expect(await pauseIds()).toEqual(
      [pauseIdOf("b", day1), pauseIdOf("host", day1)].sort(),
    );

    await closeRoom(host, roomId);
    expect(await pauseIds()).toEqual([]);
    expect(await countOf(`sharingRooms/${roomId}/members`)).toBe(0);
    // Ending again finds nothing left to do.
    await closeRoom(host, roomId);
  });

  it("ends a room that never opened and replaces an invite", async () => {
    const real = serverOf("host");
    const failing: SharingServerApi = {
      ...real,
      createItems: () => Promise.reject(new Error("connection lost")),
    };
    let stuck = "";
    await expect(
      createRoom(
        contextOf("host", failing),
        { eventLabel: "夏の即売会", items: items(2), nickname: "ほすと" },
        {
          onRoomCreated: (id) => {
            stuck = id;
            return Promise.resolve();
          },
        },
      ),
    ).rejects.toThrow("connection lost");
    const host = contextOf("host");
    await closeRoom(host, stuck);
    expect((await listAccountRooms(host)).hostedRoomIds).toEqual([]);

    const { roomId, invite } = await openRoomOf(host, 1);
    await revokeRoomInvites(host, roomId);
    const next = await issueInvite(host, roomId);
    expect(next.inviteId).not.toBe(invite.inviteId);
    await expect(
      joinRoom(contextOf("guest"), invite.inviteId, "げすと"),
    ).rejects.toMatchObject({ code: "invite_invalid" });
    await joinRoom(contextOf("guest"), next.inviteId, "げすと");
  });

  it("refuses a third room and a closed creation gate before writing anything", async () => {
    const host = contextOf("host");
    await openRoomOf(host, 1);
    await openRoomOf(host, 1);
    await expect(
      createRoom(host, {
        eventLabel: "3つ目",
        items: items(1),
        nickname: "ほすと",
      }),
    ).rejects.toMatchObject({ code: "room_limit" });

    await setGate({ createEnabled: false });
    await expect(
      createRoom(contextOf("other"), {
        eventLabel: "止まっている",
        items: items(1),
        nickname: "べつ",
      }),
    ).rejects.toMatchObject({ code: "sharing_disabled" });
    await setGate({ protocolVersions: ["sharing-fs-v9"] });
    await expect(
      createRoom(contextOf("other"), {
        eventLabel: "版が違う",
        items: items(1),
        nickname: "べつ",
      }),
    ).rejects.toMatchObject({ code: "protocol_mismatch" });
    expect(await read("sharingUsers/other")).toBeUndefined();
  });
});

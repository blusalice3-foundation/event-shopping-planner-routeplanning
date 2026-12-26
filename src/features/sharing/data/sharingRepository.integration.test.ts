// @vitest-environment jsdom
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveRoomLink } from "../domain/roomLink";
import {
  MEMBER_ADDS_RECORD_LIMIT,
  PLACEMENT_FILTER_ROOM_LIMIT,
  SHARING_DEVICE_SETTINGS_KEY,
  SHARING_PLACEMENT_FILTER_KEY,
  handoffRecordKey,
  mapsSeededRecord,
  memberAddsKey,
  placementSnapshotKey,
  type MapStateRecord,
  type OutboxRecord,
  type ReplicaRecord,
  type RouteStateRecord,
} from "../types";
import {
  SHARING_STORES,
  openSharingDatabase,
  runSharingTransaction,
  sharingRequest,
} from "./sharingDb";
import {
  createSharingRepository,
  type SharingRepository,
} from "./sharingRepository";

let db: IDBDatabase;
let repository: SharingRepository;
let clock: number;

beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  clock = 100;
  db = await openSharingDatabase();
  repository = createSharingRepository(db, () => clock);
});
afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
});

const replica = (roomId: string, itemId: string): ReplicaRecord => ({
  schemaVersion: 1,
  roomId,
  itemId,
  rowVersion: 1,
  item: null,
});

const countAll = (
  store: (typeof SHARING_STORES)[keyof typeof SHARING_STORES],
) =>
  runSharingTransaction(db, [store], "readonly", (transaction) =>
    sharingRequest(transaction.objectStore(store).count()),
  );

describe("room links", () => {
  it("stores a link by room ID", async () => {
    const saved = await repository.saveRoomLink({
      roomId: "room",
      eventName: "即売会",
      uid: "uid-1",
      role: "host",
    });
    expect(saved).toEqual({
      schemaVersion: 1,
      roomId: "room",
      eventName: "即売会",
      state: "linked",
      uid: "uid-1",
      role: "host",
      linkedAt: 100,
      updatedAt: 100,
    });
    expect(await repository.listRoomLinks()).toEqual([saved]);
  });

  // 1つのlocal eventに結び付けられるroomは、同時に1つまで。
  it("refuses a second room for the same event and a second link for a room", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await expect(
      repository.saveRoomLink({ roomId: "other", eventName: "即売会" }),
    ).rejects.toMatchObject({ code: "room-link-conflict" });
    await expect(
      repository.saveRoomLink({ roomId: "room", eventName: "別のイベント" }),
    ).rejects.toMatchObject({ code: "room-link-conflict" });
    expect(await repository.listRoomLinks()).toHaveLength(1);
  });

  // 完了条件：room linkが、event renameの後も同じeventを指す。
  it("follows a rename of the linked event", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.saveRoomLink({ roomId: "other", eventName: "別" });
    clock = 200;
    const changed = await repository.applyEventIdentityChange({
      kind: "rename",
      previousName: "即売会",
      nextName: "冬の即売会",
    });
    expect(changed).toMatchObject([
      { roomId: "room", eventName: "冬の即売会", state: "linked" },
    ]);
    const links = await repository.listRoomLinks();
    expect(links.find((link) => link.roomId === "room")).toMatchObject({
      eventName: "冬の即売会",
      state: "linked",
      linkedAt: 100,
      updatedAt: 200,
    });
    expect(links.find((link) => link.roomId === "other")).toMatchObject({
      eventName: "別",
      updatedAt: 100,
    });
  });

  it("stops the link when the linked event is deleted, and keeps the record", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    const changed = await repository.applyEventIdentityChange({
      kind: "delete",
      name: "即売会",
    });
    expect(changed).toMatchObject([{ roomId: "room", state: "event-deleted" }]);
    expect(await repository.listRoomLinks()).toMatchObject([
      { roomId: "room", eventName: "即売会", state: "event-deleted" },
    ]);
    // 削除済みのeventの名前は、別のroomが使える。
    await repository.saveRoomLink({ roomId: "new", eventName: "即売会" });
  });

  it("ignores a rename or delete of an event that is not linked", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    expect(
      await repository.applyEventIdentityChange({
        kind: "rename",
        previousName: "別",
        nextName: "別2",
      }),
    ).toEqual([]);
    expect(
      await repository.applyEventIdentityChange({ kind: "delete", name: "別" }),
    ).toEqual([]);
    expect(await repository.listRoomLinks()).toMatchObject([
      { eventName: "即売会", state: "linked", updatedAt: 100 },
    ]);
  });

  // 完了条件：共有moduleが動いていない間のrenameの後は、item IDの一致で結び直せる。
  it("relinks by item ID after a rename it did not see", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.putReplicas([replica("room", "a"), replica("room", "b")]);
    // ここで、共有moduleが動いていない版がeventを改名した（room linkは古い名前のまま）。
    const events = { 冬の即売会: ["a", "b", "c"], 無関係: ["z"] };
    const links = await repository.listRoomLinks();
    const resolution = resolveRoomLink(
      links[0]!,
      await repository.listReplicaItemIds("room"),
      events,
      links,
    );
    expect(resolution).toMatchObject({
      status: "stopped",
      cause: "event-not-found",
      candidates: [{ eventName: "冬の即売会", matchedItemCount: 2 }],
    });

    clock = 300;
    await repository.relinkRoom("room", "冬の即売会");

    const relinked = await repository.listRoomLinks();
    expect(relinked).toMatchObject([
      {
        roomId: "room",
        eventName: "冬の即売会",
        state: "linked",
        updatedAt: 300,
      },
    ]);
    expect(
      resolveRoomLink(relinked[0]!, ["a", "b"], events, relinked).status,
    ).toBe("linked");
  });

  it("relinks a stopped link and refuses an event another room holds", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.saveRoomLink({ roomId: "other", eventName: "別" });
    await repository.applyEventIdentityChange({
      kind: "delete",
      name: "即売会",
    });
    await expect(repository.relinkRoom("room", "別")).rejects.toMatchObject({
      code: "room-link-conflict",
    });
    await expect(repository.relinkRoom("missing", "新")).rejects.toMatchObject({
      code: "room-link-conflict",
    });
    await repository.relinkRoom("room", "復元した即売会");
    expect(
      (await repository.listRoomLinks()).find((link) => link.roomId === "room"),
    ).toMatchObject({ eventName: "復元した即売会", state: "linked" });
  });

  // 監査 2番（D4）：roomが終わったことを、結び付けに残す。
  it("records that a room is over, takes the record back, and writes only a change", async () => {
    const saved = await repository.saveRoomLink({
      roomId: "room",
      eventName: "即売会",
      role: "member",
    });
    await repository.saveRoomLink({ roomId: "other", eventName: "別" });
    const stored = async () =>
      (await repository.listRoomLinks()).find((link) => link.roomId === "room");

    expect(await repository.setRoomEnded("room", false)).toBe(false);
    expect(await repository.setRoomEnded("missing", true)).toBe(false);
    expect(await stored()).toEqual(saved);

    expect(await repository.setRoomEnded("room", true)).toBe(true);
    expect(await stored()).toEqual({ ...saved, ended: true });
    expect(await repository.setRoomEnded("room", true)).toBe(false);
    // The other room is not touched.
    expect(
      (await repository.listRoomLinks()).find(
        (link) => link.roomId === "other",
      ),
    ).not.toHaveProperty("ended");

    // The mark stays with the room when its event is renamed.
    await repository.applyEventIdentityChange({
      kind: "rename",
      previousName: "即売会",
      nextName: "冬の即売会",
    });
    expect(await stored()).toMatchObject({
      eventName: "冬の即売会",
      ended: true,
    });

    expect(await repository.setRoomEnded("room", false)).toBe(true);
    expect(await stored()).not.toHaveProperty("ended");
  });

  it("marks a dangling link when another event is renamed onto its name", async () => {
    await repository.saveRoomLink({ roomId: "stale", eventName: "後" });
    await repository.saveRoomLink({ roomId: "room", eventName: "前" });
    await repository.applyEventIdentityChange({
      kind: "rename",
      previousName: "前",
      nextName: "後",
    });
    const links = await repository.listRoomLinks();
    expect(links.find((link) => link.roomId === "room")).toMatchObject({
      eventName: "後",
      state: "linked",
    });
    expect(links.find((link) => link.roomId === "stale")).toMatchObject({
      eventName: "後",
      state: "event-missing",
    });
  });

  it("removes a room with everything stored for it, and nothing of another room", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.saveRoomLink({ roomId: "other", eventName: "別" });
    await repository.putReplicas([
      replica("room", "a"),
      replica("room", "b"),
      replica("other", "a"),
    ]);
    await repository.removeRoom("room");
    expect(await repository.listRoomLinks()).toMatchObject([
      { roomId: "other" },
    ]);
    expect(await repository.listReplicaItemIds("room")).toEqual([]);
    expect(await repository.listReplicaItemIds("other")).toEqual(["a"]);
    expect(await countAll(SHARING_STORES.replicas)).toBe(1);
  });

  it("keeps item IDs that contain a separator apart", async () => {
    await repository.putReplicas([
      replica("room", "a:b"),
      replica("room:a", "b"),
    ]);
    expect(await repository.listReplicaItemIds("room")).toEqual(["a:b"]);
    expect(await repository.listReplicaItemIds("room:a")).toEqual(["b"]);
  });
});

// M5（design 10.2）：サーバーが確定していない購入の記録の変更。
describe("the outbox", () => {
  const outboxRecord = (
    roomId: string,
    operationId: string,
    overrides: Partial<OutboxRecord> = {},
  ): OutboxRecord => ({
    schemaVersion: 1,
    operationId,
    roomId,
    uid: "member",
    itemId: "a",
    kind: "purchase",
    fields: {
      purchaseStatus: "Purchased",
      limitedPurchasedQuantity: null,
      price: 500,
      remarks: "",
    },
    expectedVersion: 1,
    state: "queued",
    blockedCode: null,
    createdAt: 100,
    attempts: 0,
    lastAttemptAt: null,
    ...overrides,
  });

  it("stores the records of a room and hands them back as they are", async () => {
    const first = outboxRecord("room", "op-1");
    const second = outboxRecord("room", "op-2", { itemId: "b" });
    await repository.putOutbox([first, second, outboxRecord("other", "op-9")]);
    expect(
      [...(await repository.listOutbox("room"))].sort((a, b) =>
        String((a as OutboxRecord).operationId).localeCompare(
          (b as OutboxRecord).operationId,
        ),
      ),
    ).toEqual([first, second]);
    expect(await repository.listOutbox("none")).toEqual([]);
  });

  it("replaces a record by its operation ID, and removes the named ones in the same step", async () => {
    await repository.putOutbox([
      outboxRecord("room", "op-1"),
      outboxRecord("room", "op-2"),
    ]);
    const sent = outboxRecord("room", "op-1", {
      state: "outcome_unknown",
      attempts: 1,
      lastAttemptAt: 150,
    });
    await repository.putOutbox([sent], ["op-2", "op-unknown"]);
    expect(await repository.listOutbox("room")).toEqual([sent]);
    await repository.putOutbox([], ["op-1"]);
    expect(await repository.listOutbox("room")).toEqual([]);
  });

  it("hands a record it does not know the shape of back untouched", async () => {
    const strange = { operationId: "op-x", roomId: "room", schemaVersion: 7 };
    await runSharingTransaction(
      db,
      [SHARING_STORES.outbox],
      "readwrite",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.outbox).put(strange),
        ),
    );
    expect(await repository.listOutbox("room")).toEqual([strange]);
  });

  // 結び付けを外すと、その共有の未送信の記録も端末から消える（他の共有のものは残る）。
  it("goes with its room when the room is removed from the device", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.saveRoomLink({ roomId: "other", eventName: "別" });
    await repository.putOutbox([
      outboxRecord("room", "op-1"),
      outboxRecord("other", "op-2"),
    ]);
    await repository.removeRoom("room");
    expect(await repository.listOutbox("room")).toEqual([]);
    expect(await repository.listOutbox("other")).toHaveLength(1);
  });

  it("survives the database being opened again", async () => {
    const kept = outboxRecord("room", "op-1", { state: "sending" });
    await repository.putOutbox([kept]);
    db.close();
    db = await openSharingDatabase();
    repository = createSharingRepository(db, () => clock);
    expect(await repository.listOutbox("room")).toEqual([kept]);
  });
});

describe("records this version cannot read", () => {
  const putRaw = (value: unknown) =>
    runSharingTransaction(
      db,
      [SHARING_STORES.roomLinks],
      "readwrite",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.roomLinks).put(value),
        ),
    );

  // 認識できない記録は、推測で直さない。共有だけを使えない状態にする。
  it("makes sharing unavailable instead of guessing, and keeps the record", async () => {
    const unknown = { roomId: "room", schemaVersion: 2, event: "即売会" };
    await putRaw(unknown);
    await expect(repository.listRoomLinks()).rejects.toMatchObject({
      code: "sharing-database-unavailable",
    });
    await expect(
      repository.saveRoomLink({ roomId: "new", eventName: "新" }),
    ).rejects.toMatchObject({ code: "sharing-database-unavailable" });
    await expect(
      repository.applyEventIdentityChange({ kind: "delete", name: "即売会" }),
    ).rejects.toMatchObject({ code: "sharing-database-unavailable" });
    expect(
      await runSharingTransaction(
        db,
        [SHARING_STORES.roomLinks],
        "readonly",
        (transaction) =>
          sharingRequest(
            transaction.objectStore(SHARING_STORES.roomLinks).getAll(),
          ),
      ),
    ).toEqual([unknown]);
  });
});

// SHR-UX-008：通知を止める設定を、共有用の保存領域へ保存する。
describe("the settings of the device", () => {
  const readRaw = () =>
    runSharingTransaction(
      db,
      [SHARING_STORES.roomState],
      "readonly",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.roomState).getAll(),
        ),
    );
  const putRaw = (value: unknown) =>
    runSharingTransaction(
      db,
      [SHARING_STORES.roomState],
      "readwrite",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.roomState).put(value),
        ),
    );

  it("are the defaults while nothing was stored", async () => {
    expect(await repository.readDeviceSettings()).toEqual({
      noticesMuted: false,
    });
    expect(await readRaw()).toEqual([]);
  });

  it("are stored in one record and read back", async () => {
    await repository.saveDeviceSettings({ noticesMuted: true });
    expect(await repository.readDeviceSettings()).toEqual({
      noticesMuted: true,
    });
    clock = 200;
    await repository.saveDeviceSettings({ noticesMuted: false });
    expect(await repository.readDeviceSettings()).toEqual({
      noticesMuted: false,
    });
    expect(await readRaw()).toEqual([
      {
        schemaVersion: 1,
        roomId: SHARING_DEVICE_SETTINGS_KEY,
        noticesMuted: false,
        updatedAt: 200,
      },
    ]);
  });

  it("stay when a room is removed", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.saveDeviceSettings({ noticesMuted: true });
    await repository.removeRoom("room");
    expect(await repository.readDeviceSettings()).toEqual({
      noticesMuted: true,
    });
    expect(await repository.listRoomLinks()).toEqual([]);
  });

  // 認識できない記録は、推測で直さない。設定は「選んでいない」として扱い、共有は使える。
  it("count as not chosen when the record cannot be read, and the record is kept", async () => {
    const unknown = {
      roomId: SHARING_DEVICE_SETTINGS_KEY,
      schemaVersion: 2,
      muted: "yes",
    };
    await putRaw(unknown);
    expect(await repository.readDeviceSettings()).toEqual({
      noticesMuted: false,
    });
    await repository.saveDeviceSettings({ noticesMuted: true });
    expect(await readRaw()).toEqual([unknown]);
    expect(await repository.listRoomLinks()).toEqual([]);
  });
});

// SHR-DEC-034：他の member の route の控えと、候補列の filter の選択を、共有用の
// 保存領域（既存の store）へ保存する。DB の版は上げない。
describe("what a device keeps for the marks of other members' execute lists", () => {
  const readRaw = () =>
    runSharingTransaction(
      db,
      [SHARING_STORES.roomState],
      "readonly",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.roomState).getAll(),
        ),
    );
  const putRaw = (value: unknown) =>
    runSharingTransaction(
      db,
      [SHARING_STORES.roomState],
      "readwrite",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.roomState).put(value),
        ),
    );
  const copy = { uid: "me", asOf: 50, members: [], routes: [] };

  it("has no copy and no hidden room while nothing was stored", async () => {
    expect(await repository.readPlacementSnapshot("room")).toBeNull();
    expect(await repository.readPlacementFilterRooms()).toEqual([]);
  });

  it("stores the copy of a room in one record, replaces it and deletes it", async () => {
    await repository.savePlacementSnapshot("room", copy);
    await repository.savePlacementSnapshot("other", { ...copy, asOf: 60 });
    expect(await repository.readPlacementSnapshot("room")).toEqual(copy);
    expect(await readRaw()).toEqual([
      {
        schemaVersion: 1,
        roomId: placementSnapshotKey("other"),
        room: "other",
        snapshot: { ...copy, asOf: 60 },
        updatedAt: 100,
      },
      {
        schemaVersion: 1,
        roomId: placementSnapshotKey("room"),
        room: "room",
        snapshot: copy,
        updatedAt: 100,
      },
    ]);

    clock = 200;
    await repository.savePlacementSnapshot("room", { ...copy, asOf: 150 });
    expect(await repository.readPlacementSnapshot("room")).toEqual({
      ...copy,
      asOf: 150,
    });
    await repository.savePlacementSnapshot("room", null);
    expect(await repository.readPlacementSnapshot("room")).toBeNull();
    expect(await repository.readPlacementSnapshot("other")).toEqual({
      ...copy,
      asOf: 60,
    });
  });

  it("does not use a copy this version cannot read", async () => {
    await putRaw({
      roomId: placementSnapshotKey("room"),
      schemaVersion: 2,
      room: "room",
      snapshot: copy,
    });
    expect(await repository.readPlacementSnapshot("room")).toBeNull();
  });

  it("removes the copy with the room, and keeps the choice to hide", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.savePlacementSnapshot("room", copy);
    await repository.savePlacementSnapshot("other", copy);
    await repository.savePlacementFilterRoom("room", true);

    await repository.removeRoom("room");

    expect(await repository.readPlacementSnapshot("room")).toBeNull();
    expect(await repository.readPlacementSnapshot("other")).toEqual(copy);
    expect(await repository.readPlacementFilterRooms()).toEqual(["room"]);
  });

  it("stores the rooms whose candidate list hides other members' items", async () => {
    await repository.savePlacementFilterRoom("one", true);
    await repository.savePlacementFilterRoom("two", true);
    await repository.savePlacementFilterRoom("one", true);
    expect(await repository.readPlacementFilterRooms()).toEqual(["two", "one"]);

    clock = 300;
    await repository.savePlacementFilterRoom("two", false);
    expect(await repository.readPlacementFilterRooms()).toEqual(["one"]);
    expect(await readRaw()).toEqual([
      {
        schemaVersion: 1,
        roomId: SHARING_PLACEMENT_FILTER_KEY,
        hiddenRoomIds: ["one"],
        updatedAt: 300,
      },
    ]);
    // The settings of the device are another record.
    expect(await repository.readDeviceSettings()).toEqual({
      noticesMuted: false,
    });
  });

  it("forgets the oldest rooms beyond the limit", async () => {
    for (let index = 0; index < PLACEMENT_FILTER_ROOM_LIMIT + 2; index += 1)
      await repository.savePlacementFilterRoom(`room-${index}`, true);
    const rooms = await repository.readPlacementFilterRooms();
    expect(rooms).toHaveLength(PLACEMENT_FILTER_ROOM_LIMIT);
    expect(rooms[0]).toBe("room-2");
    expect(rooms.at(-1)).toBe(`room-${PLACEMENT_FILTER_ROOM_LIMIT + 1}`);
  });

  it("counts as nothing hidden when the record cannot be read, and keeps the record", async () => {
    const unknown = {
      roomId: SHARING_PLACEMENT_FILTER_KEY,
      schemaVersion: 2,
      hidden: "all",
    };
    await putRaw(unknown);
    expect(await repository.readPlacementFilterRooms()).toEqual([]);
    await repository.savePlacementFilterRoom("room", true);
    expect(await readRaw()).toEqual([unknown]);
  });
});

// SHR-DEC-066：memberが1件ずつ追加し、roomがまだ受け取っていないitemのIDを、
// 既存のstore（sharingRoomState）へ保存する。DBの版は上げない。
describe("the adds of a member the room has not confirmed", () => {
  const readRaw = () =>
    runSharingTransaction(
      db,
      [SHARING_STORES.roomState],
      "readonly",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.roomState).getAll(),
        ),
    );
  const putRaw = (value: unknown) =>
    runSharingTransaction(
      db,
      [SHARING_STORES.roomState],
      "readwrite",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.roomState).put(value),
        ),
    );

  it("are none while nothing was stored", async () => {
    expect(await repository.readMemberAdds("room", "me")).toEqual([]);
  });

  it("are stored in one record per room, replaced, and deleted when empty", async () => {
    await repository.saveMemberAdds("room", "me", ["x"]);
    await repository.saveMemberAdds("other", "me", ["p", "q"]);
    expect(await repository.readMemberAdds("room", "me")).toEqual(["x"]);
    expect(await readRaw()).toEqual([
      {
        schemaVersion: 1,
        roomId: memberAddsKey("other"),
        room: "other",
        uid: "me",
        itemIds: ["p", "q"],
        updatedAt: 100,
      },
      {
        schemaVersion: 1,
        roomId: memberAddsKey("room"),
        room: "room",
        uid: "me",
        itemIds: ["x"],
        updatedAt: 100,
      },
    ]);
    // The key holds "/", which no room ID does.
    expect(memberAddsKey("room")).toBe("memberAdds/room");

    clock = 200;
    await repository.saveMemberAdds("room", "me", ["x", "y"]);
    expect(await repository.readMemberAdds("room", "me")).toEqual(["x", "y"]);
    await repository.saveMemberAdds("room", "me", []);
    expect(await repository.readMemberAdds("room", "me")).toEqual([]);
    expect(await repository.readMemberAdds("other", "me")).toEqual(["p", "q"]);
    expect(await readRaw()).toHaveLength(1);
  });

  it("are not those of another account", async () => {
    await repository.saveMemberAdds("room", "me", ["x"]);
    expect(await repository.readMemberAdds("room", "someone")).toEqual([]);
    // The account that adds next replaces the record.
    await repository.saveMemberAdds("room", "someone", ["z"]);
    expect(await repository.readMemberAdds("room", "me")).toEqual([]);
    expect(await repository.readMemberAdds("room", "someone")).toEqual(["z"]);
  });

  it("keeps no more than a member can add to a room", async () => {
    const many = Array.from(
      { length: MEMBER_ADDS_RECORD_LIMIT + 3 },
      (_, index) => `item-${index}`,
    );
    await repository.saveMemberAdds("room", "me", many);
    const stored = await repository.readMemberAdds("room", "me");
    expect(stored).toHaveLength(MEMBER_ADDS_RECORD_LIMIT);
    expect(stored.at(-1)).toBe(`item-${MEMBER_ADDS_RECORD_LIMIT + 2}`);
  });

  it("does not use a record this version cannot read", async () => {
    for (const unknown of [
      { schemaVersion: 2, room: "room", uid: "me", itemIds: ["x"] },
      { schemaVersion: 1, room: "other", uid: "me", itemIds: ["x"] },
      { schemaVersion: 1, room: "room", uid: "me", itemIds: "x" },
      { schemaVersion: 1, room: "room", uid: "me", itemIds: ["x", 3] },
      { schemaVersion: 1, room: "room", itemIds: ["x"] },
    ]) {
      await putRaw({ ...unknown, roomId: memberAddsKey("room") });
      expect(await repository.readMemberAdds("room", "me")).toEqual([]);
    }
  });

  it("go with the room when the device takes it off", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.saveMemberAdds("room", "me", ["x"]);
    await repository.saveMemberAdds("other", "me", ["y"]);

    await repository.removeRoom("room");

    expect(await repository.readMemberAdds("room", "me")).toEqual([]);
    expect(await repository.readMemberAdds("other", "me")).toEqual(["y"]);
  });
});

describe("what a device keeps about the handoffs of a room (SHR-DEC-063)", () => {
  const readRaw = () =>
    runSharingTransaction(
      db,
      [SHARING_STORES.roomState],
      "readonly",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.roomState).getAll(),
        ),
    );
  const putRaw = (value: unknown) =>
    runSharingTransaction(
      db,
      [SHARING_STORES.roomState],
      "readwrite",
      (transaction) =>
        sharingRequest(
          transaction.objectStore(SHARING_STORES.roomState).put(value),
        ),
    );
  /** As the sync session hands it over; the repository does not look inside. */
  const record = {
    uid: "me",
    applied: { "holder_item-1": 2 },
    copy: { receivedAt: 90, handoffs: [], people: [] },
  };

  it("is none while nothing was stored", async () => {
    expect(await repository.readHandoffRecord("room")).toBeNull();
  });

  it("is stored in one record per room, replaced, and deleted with null", async () => {
    await repository.saveHandoffRecord("room", record);
    await repository.saveHandoffRecord("other", { ...record, uid: "you" });
    expect(await repository.readHandoffRecord("room")).toEqual(record);
    expect(await readRaw()).toEqual([
      {
        schemaVersion: 1,
        roomId: handoffRecordKey("other"),
        room: "other",
        record: { ...record, uid: "you" },
        updatedAt: 100,
      },
      {
        schemaVersion: 1,
        roomId: handoffRecordKey("room"),
        room: "room",
        record,
        updatedAt: 100,
      },
    ]);
    // The key holds "/", which no room ID does.
    expect(handoffRecordKey("room")).toBe("handoffs/room");

    await repository.saveHandoffRecord("room", { ...record, applied: {} });
    expect(await repository.readHandoffRecord("room")).toEqual({
      ...record,
      applied: {},
    });
    await repository.saveHandoffRecord("room", null);
    expect(await repository.readHandoffRecord("room")).toBeNull();
    expect(await repository.readHandoffRecord("other")).toEqual({
      ...record,
      uid: "you",
    });
    expect(await readRaw()).toHaveLength(1);
  });

  it("does not use a record this version cannot read", async () => {
    for (const unknown of [
      { schemaVersion: 2, room: "room", record },
      { schemaVersion: 1, room: "other", record },
      { schemaVersion: 1, record },
    ]) {
      await putRaw({ ...unknown, roomId: handoffRecordKey("room") });
      expect(await repository.readHandoffRecord("room")).toBeNull();
    }
  });

  it("goes with the room when the device takes it off", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.saveHandoffRecord("room", record);
    await repository.saveHandoffRecord("other", record);

    await repository.removeRoom("room");

    expect(await repository.readHandoffRecord("room")).toBeNull();
    expect(await repository.readHandoffRecord("other")).toEqual(record);
  });
});

describe("what a device keeps about the maps and routes of a room", () => {
  const mapState = (
    roomId: string,
    mapId: string,
    over: Partial<MapStateRecord> = {},
  ): MapStateRecord => ({
    schemaVersion: 1,
    roomId,
    mapId,
    mapKey: `${mapId}マップ`,
    contentVersion: 1,
    contentHash: "a".repeat(64),
    state: "applied",
    ...over,
  });
  const routeState = (
    roomId: string,
    dayKey: string,
    over: Partial<RouteStateRecord> = {},
  ): RouteStateRecord => ({
    schemaVersion: 1,
    roomId,
    dayKey,
    rowVersion: 1,
    sent: '{"dayKey":"1日目"}',
    unsent: false,
    ...over,
  });

  it("stores the state of each map by room, replaces it and removes it", async () => {
    await repository.putMapStates([
      mapState("room", "map-1"),
      mapState("room", "map-2"),
      mapState("other", "map-1"),
    ]);
    expect(
      (await repository.listMapStates("room")).map((record) => record.mapId),
    ).toEqual(["map-1", "map-2"]);

    const refused = mapState("room", "map-1", {
      contentVersion: 2,
      state: "rejected",
      failure: "corrupt",
    });
    await repository.putMapStates(
      [refused],
      [
        { roomId: "room", mapId: "map-2" },
        { roomId: "room", mapId: "absent" },
      ],
    );
    expect(await repository.listMapStates("room")).toEqual([refused]);
    expect(await repository.listMapStates("other")).toEqual([
      mapState("other", "map-1"),
    ]);
  });

  it("stores the state of the route of each day by room, and replaces it", async () => {
    await repository.putRouteStates([
      routeState("room", "1日目"),
      routeState("room", "2日目", { rowVersion: 0, sent: null, unsent: true }),
      routeState("other", "1日目"),
    ]);
    const next = routeState("room", "1日目", { rowVersion: 2, unsent: true });
    await repository.putRouteStates([next]);
    expect(await repository.listRouteStates("room")).toEqual([
      next,
      routeState("room", "2日目", { rowVersion: 0, sent: null, unsent: true }),
    ]);
    expect(await repository.listRouteStates("other")).toHaveLength(1);
  });

  // 認識できない記録は使わない。その地図や route は、server と比べ直される。
  it("leaves out a record this version cannot read", async () => {
    await repository.putMapStates([mapState("room", "map-1")]);
    await repository.putRouteStates([routeState("room", "1日目")]);
    await runSharingTransaction(
      db,
      [SHARING_STORES.mapState, SHARING_STORES.routeState],
      "readwrite",
      async (transaction) => {
        await sharingRequest(
          transaction.objectStore(SHARING_STORES.mapState).put({
            ...mapState("room", "map-2"),
            schemaVersion: 2,
          }),
        );
        await sharingRequest(
          transaction.objectStore(SHARING_STORES.mapState).put({
            ...mapState("room", "map-3"),
            state: "pending",
          }),
        );
        await sharingRequest(
          transaction.objectStore(SHARING_STORES.routeState).put({
            ...routeState("room", "2日目"),
            rowVersion: -1,
          }),
        );
      },
    );
    expect(
      (await repository.listMapStates("room")).map((record) => record.mapId),
    ).toEqual(["map-1"]);
    expect(
      (await repository.listRouteStates("room")).map((record) => record.dayKey),
    ).toEqual(["1日目"]);
  });

  // 退出・終了・結び付けの解除で、その room の記録を端末から消す。
  it("removes them with the room, and keeps those of another room", async () => {
    await repository.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await repository.saveRoomLink({ roomId: "other", eventName: "別" });
    await repository.putMapStates([
      mapState("room", "map-1"),
      mapState("other", "map-1"),
    ]);
    await repository.putRouteStates([
      routeState("room", "1日目"),
      routeState("other", "1日目"),
    ]);
    await repository.removeRoom("room");
    expect(await repository.listMapStates("room")).toEqual([]);
    expect(await repository.listRouteStates("room")).toEqual([]);
    expect(await countAll(SHARING_STORES.mapState)).toBe(1);
    expect(await countAll(SHARING_STORES.routeState)).toBe(1);
  });

  // room を作った端末は、結び付けと同時に「地図を揃えた」印を持つ。取り込んだ端末は持たない。
  it("stores the mark of the device that made the room with its link, and removes it with the room", async () => {
    await repository.saveRoomLink({
      roomId: "made",
      eventName: "即売会",
      role: "host",
      mapsSeeded: true,
    });
    await repository.saveRoomLink({
      roomId: "taken",
      eventName: "別",
      role: "host",
    });
    expect(await repository.listMapStates("made")).toEqual([
      mapsSeededRecord("made"),
    ]);
    expect(await repository.listMapStates("taken")).toEqual([]);

    await repository.removeRoom("made");
    expect(await repository.listMapStates("made")).toEqual([]);
    expect(await countAll(SHARING_STORES.mapState)).toBe(0);
  });
});

describe("a database that was closed", () => {
  it("reports sharing as unavailable", async () => {
    db.close();
    await expect(repository.listRoomLinks()).rejects.toMatchObject({
      code: "sharing-database-unavailable",
    });
    await expect(
      repository.saveRoomLink({ roomId: "room", eventName: "即売会" }),
    ).rejects.toMatchObject({ code: "sharing-database-unavailable" });
  });
});

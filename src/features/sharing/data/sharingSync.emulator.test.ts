/**
 * The sync of the items against the repository's own rules, in the
 * Firestore emulator: the listener, the transaction, the count check, and
 * two sync sessions that converge. Run with `npm run test:sharing-client`;
 * without the emulator the suite is skipped. Synthetic data only; no login
 * is involved (the emulator is given the account ID directly).
 */
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  Timestamp,
  doc,
  getDoc,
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
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import type { ShoppingItem } from "../../../types/item";
import type { MemberDocument } from "../domain/roomDocuments";
import {
  compareServerTime,
  type ServerItemRecord,
  type ServerTime,
} from "../domain/sharedItem";
import { purchaseFieldsOf, type ItemOperation } from "../domain/syncOperations";
import { createFirebaseSharingApi } from "./firebaseSharingApi";
import {
  createRoom,
  issueInvite,
  joinRoom,
  type RoomServiceContext,
} from "./roomService";
import type { SharingServerApi } from "./sharingServerApi";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
const EVENT = "夏の即売会";

const items = (count: number): ShoppingItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    circle: `サークル${index}`,
    eventDate: "1日目",
    block: "あ",
    number: `${index}a`,
    title: `新刊${index}`,
    price: 500,
    purchaseStatus: "None",
    quantity: 3,
    remarks: "",
  }));

describe.skipIf(!emulatorHost)("item sync under the real rules", () => {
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
  const setGate = (over: Record<string, unknown> = {}) =>
    admin((db) =>
      setDoc(doc(db, "sharingConfig/runtime"), {
        protocolVersions: ["sharing-fs-v1"],
        createEnabled: true,
        joinEnabled: true,
        writesEnabled: true,
        reason: "test",
        updatedAt: Timestamp.now(),
        ...over,
      }),
    );
  /** One connection per account, as one device has. */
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
  /** An open room of `host` with `member` in it. */
  const openRoom = async (source: ShoppingItem[]): Promise<string> => {
    const host = contextOf("host");
    const created = await createRoom(host, {
      eventLabel: EVENT,
      items: source,
      nickname: "ほすと",
    });
    const invite = await issueInvite(host, created.roomId);
    await joinRoom(contextOf("member"), invite.inviteId, "めんばー");
    return created.roomId;
  };
  let operationCount = 0;
  const purchase = (
    record: ServerItemRecord,
    over: Partial<ReturnType<typeof purchaseFieldsOf>>,
  ): ItemOperation => ({
    kind: "purchase",
    operationId: `operation-${++operationCount}`,
    itemId: record.itemId,
    expectedVersion: record.rowVersion,
    fields: { ...purchaseFieldsOf(record.fields), ...over },
  });
  const recordOf = async (
    roomId: string,
    itemId: string,
  ): Promise<ServerItemRecord> => {
    const found = (await serverOf("host").listItems(roomId)).find(
      (record) => record.itemId === itemId,
    );
    if (!found) throw new Error(`no item ${itemId}`);
    return found;
  };
  const latest = (records: readonly ServerItemRecord[]): ServerTime => {
    let time: ServerTime | null = null;
    for (const record of records)
      if (
        record.updatedAt &&
        (!time || compareServerTime(record.updatedAt, time) > 0)
      )
        time = record.updatedAt;
    if (!time) throw new Error("no time");
    return time;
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
    servers = new Map();
    stops = [];
    await environment.clearFirestore();
    await setGate();
  });
  afterEach(() => {
    for (const stop of stops) stop();
  });

  describe("the listener and the transaction", () => {
    it("delivers the whole room once, then only what changed", async () => {
      const roomId = await openRoom(items(3));
      const deliveries: ServerItemRecord[][] = [];
      stops.push(
        serverOf("host").watchItems(roomId, null, {
          next: (records) => deliveries.push(records),
          error: (error) => {
            throw error;
          },
        }),
      );
      await vi.waitFor(() => expect(deliveries).toHaveLength(1));
      expect(deliveries[0].map((record) => record.itemId).sort()).toEqual([
        "item-0",
        "item-1",
        "item-2",
      ]);
      expect(deliveries[0].every((record) => record.updatedAt !== null)).toBe(
        true,
      );

      const results = await serverOf("member").commitItemOperations(
        roomId,
        "member",
        [
          purchase(deliveries[0][0], {
            purchaseStatus: "Purchased",
            price: 700,
          }),
        ],
      );
      expect(results.map((result) => result.outcome)).toEqual(["applied"]);
      await vi.waitFor(() => expect(deliveries).toHaveLength(2));
      expect(deliveries[1]).toHaveLength(1);
      expect(deliveries[1][0]).toMatchObject({
        itemId: deliveries[0][0].itemId,
        rowVersion: 2,
        updatedByUid: "member",
        purchaseUpdatedByUid: "member",
        lastOperationKind: "purchase",
        fields: { purchaseStatus: "Purchased", price: 700 },
      });
      expect(deliveries[1][0].updatedAt).not.toBeNull();
      expect(deliveries[1][0].purchaseUpdatedAt).not.toBeNull();
    });

    it("listens from a time and receives nothing that is not later", async () => {
      const roomId = await openRoom(items(3));
      const all = await serverOf("host").listItems(roomId);
      const deliveries: ServerItemRecord[][] = [];
      stops.push(
        serverOf("member").watchItems(roomId, latest(all), {
          next: (records) => deliveries.push(records),
          error: (error) => {
            throw error;
          },
        }),
      );
      // Items written in one batch share their time: none is delivered again.
      await vi.waitFor(() => expect(deliveries).toHaveLength(1));
      expect(deliveries[0]).toEqual([]);

      await serverOf("host").commitItemOperations(roomId, "host", [
        purchase(all[1], { purchaseStatus: "SoldOut" }),
      ]);
      await vi.waitFor(() => expect(deliveries).toHaveLength(2));
      expect(deliveries[1].map((record) => record.itemId)).toEqual([
        all[1].itemId,
      ]);
    });

    it("counts the items and sums their versions on the server", async () => {
      const roomId = await openRoom(items(4));
      expect(await serverOf("member").summarizeItems(roomId)).toEqual({
        count: 4,
        versionSum: 4,
      });
      await serverOf("member").commitItemOperations(roomId, "member", [
        purchase(await recordOf(roomId, "item-2"), {
          purchaseStatus: "Purchased",
        }),
      ]);
      expect(await serverOf("host").summarizeItems(roomId)).toEqual({
        count: 4,
        versionSum: 5,
      });
    });

    // 完了条件：古い版に基づく上書きが拒否される。1回分は全部成功か全部失敗。
    it("writes nothing of a batch when one change was made on an old version", async () => {
      const roomId = await openRoom(items(3));
      const before = await serverOf("host").listItems(roomId);
      const [first, second] = before;
      await serverOf("host").commitItemOperations(roomId, "host", [
        purchase(first, { purchaseStatus: "SoldOut" }),
      ]);
      const results = await serverOf("member").commitItemOperations(
        roomId,
        "member",
        [
          purchase(first, { purchaseStatus: "Purchased" }),
          purchase(second, { purchaseStatus: "Purchased" }),
        ],
      );
      expect(results.map((result) => result.outcome)).toEqual([
        "conflict",
        "not-attempted",
      ]);
      expect(results[0].server).toMatchObject({
        rowVersion: 2,
        fields: { purchaseStatus: "SoldOut" },
      });
      expect((await recordOf(roomId, second.itemId)).rowVersion).toBe(1);
      expect((await recordOf(roomId, first.itemId)).fields.purchaseStatus).toBe(
        "SoldOut",
      );
    });

    // 完了条件：権限のない構造変更が拒否される。
    it("refuses a member's change of the content, an addition and a removal", async () => {
      const roomId = await openRoom(items(2));
      const [first] = await serverOf("host").listItems(roomId);
      const member = serverOf("member");
      await expect(
        member.commitItemOperations(roomId, "member", [
          {
            kind: "content",
            operationId: "operation-content",
            itemId: first.itemId,
            expectedVersion: first.rowVersion,
            fields: {
              circle: first.fields.circle,
              eventDate: first.fields.eventDate,
              block: first.fields.block,
              number: first.fields.number,
              title: "書き換え",
              quantity: first.fields.quantity,
              priorityLevel: first.fields.priorityLevel,
            },
          },
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        member.commitItemOperations(roomId, "member", [
          {
            kind: "delete",
            operationId: "operation-delete",
            itemId: first.itemId,
            expectedVersion: first.rowVersion,
          },
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        member.commitItemOperations(roomId, "member", [
          {
            kind: "create",
            operationId: "operation-create",
            itemId: "item-new",
            expectedVersion: 0,
            fields: { ...first.fields, title: "追加" },
          },
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect(await recordOf(roomId, first.itemId)).toMatchObject({
        rowVersion: 1,
        deleted: false,
        fields: { title: first.fields.title },
      });
      expect((await serverOf("host").listItems(roomId)).length).toBe(2);
    });

    // 完了条件：ほかのルームへの更新が拒否される。
    it("refuses a write to a room the account is not in", async () => {
      const roomId = await openRoom(items(1));
      const [first] = await serverOf("host").listItems(roomId);
      await expect(
        serverOf("outsider").commitItemOperations(roomId, "outsider", [
          purchase(first, { purchaseStatus: "Purchased" }),
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect((await recordOf(roomId, first.itemId)).rowVersion).toBe(1);
    });

    it("writes the host's edit, addition and removal", async () => {
      const roomId = await openRoom(items(2));
      const [first, second] = await serverOf("host").listItems(roomId);
      const results = await serverOf("host").commitItemOperations(
        roomId,
        "host",
        [
          {
            kind: "content",
            operationId: "operation-edit",
            itemId: first.itemId,
            expectedVersion: 1,
            fields: {
              circle: first.fields.circle,
              eventDate: first.fields.eventDate,
              block: first.fields.block,
              number: first.fields.number,
              title: "新刊セット",
              quantity: 2,
              priorityLevel: "highest",
            },
          },
          {
            kind: "delete",
            operationId: "operation-remove",
            itemId: second.itemId,
            expectedVersion: 1,
          },
          {
            kind: "create",
            operationId: "operation-add-1",
            itemId: "item-added",
            expectedVersion: 0,
            fields: { ...first.fields, circle: "追加したサークル" },
          },
        ],
      );
      expect(results.map((result) => result.outcome)).toEqual([
        "applied",
        "applied",
        "applied",
      ]);
      const after = await serverOf("member").listItems(roomId);
      expect(
        after
          .map((record) => [record.itemId, record.deleted, record.rowVersion])
          .sort(),
      ).toEqual([
        ["item-0", false, 2],
        ["item-1", true, 2],
        ["item-added", false, 1],
      ]);
    });

    it("follows the room and its members, and records that the app is open", async () => {
      const roomId = await openRoom(items(1));
      const member = serverOf("member");
      const rooms: Array<string | null> = [];
      const memberLists: MemberDocument[][] = [];
      stops.push(
        member.watchRoom(roomId, {
          next: (room) => rooms.push(room?.status ?? null),
          error: () => rooms.push("error"),
        }),
        member.watchMembers(roomId, {
          next: (list) => memberLists.push(list),
          error: (error) => {
            throw error;
          },
        }),
      );
      await vi.waitFor(() => {
        expect(rooms).toEqual(["open"]);
        expect(memberLists).toHaveLength(1);
      });
      expect(memberLists[0].map((entry) => entry.uid).sort()).toEqual([
        "host",
        "member",
      ]);
      const seenBefore = memberLists[0].find(
        (entry) => entry.uid === "member",
      )?.lastSeenAt;

      await new Promise((resolve) => setTimeout(resolve, 20));
      await member.touchMember(roomId, "member");
      await vi.waitFor(() => expect(memberLists.length).toBeGreaterThan(1));
      const seenAfter = memberLists
        .at(-1)
        ?.find((entry) => entry.uid === "member")?.lastSeenAt;
      expect(seenAfter).toBeGreaterThan(seenBefore ?? Infinity);
      // The record of another member is not this account's to touch.
      await expect(member.touchMember(roomId, "host")).rejects.toMatchObject({
        code: "not_authorized",
      });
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
    ): SyncDevice => {
      const device = createSyncDevice(world, realClock, {
        uid,
        role: uid,
        items: source,
        replicas: replicasOf(source, roomId),
        roomId,
        eventName: EVENT,
      });
      stops.push(() => device.sync.stop());
      return device;
    };
    const live = (...devices: SyncDevice[]) =>
      vi.waitFor(
        () => {
          for (const device of devices) {
            expect(device.room().phase).toBe("live");
            expect(device.room().pendingCount).toBe(0);
          }
        },
        { timeout: 15_000, interval: 50 },
      );

    // 完了条件：2つ以上の端末の購入記録が収束する。
    it("converge on purchase records and on the host's changes of the list", async () => {
      const source = items(5);
      const roomId = await openRoom(source);
      const a = deviceOf("host", roomId, source);
      const b = deviceOf("member", roomId, source);
      await live(a, b);

      b.edit("item-0", {
        purchaseStatus: "LimitedPurchase",
        limitedPurchasedQuantity: 2,
        price: 800,
        remarks: "限定2つまで",
      });
      a.edit("item-1", { purchaseStatus: "SoldOut" });
      await vi.waitFor(
        () => {
          expect(a.fields("item-0")).toMatchObject({
            purchaseStatus: "LimitedPurchase",
            limitedPurchasedQuantity: 2,
            price: 800,
            remarks: "限定2つまで",
          });
          expect(b.fields("item-1")?.purchaseStatus).toBe("SoldOut");
        },
        { timeout: 15_000, interval: 50 },
      );
      await live(a, b);
      expect(a.room().marks.get("item-0")).toMatchObject({
        uid: "member",
        self: false,
      });
      expect(b.room().marks.get("item-0")).toMatchObject({ self: true });

      a.edit("item-2", { title: "新刊セット", quantity: 5 });
      a.add({ ...source[0], id: "item-added", circle: "追加したサークル" });
      a.remove("item-4");
      await vi.waitFor(
        () => {
          expect(b.fields("item-2")).toMatchObject({
            title: "新刊セット",
            quantity: 5,
          });
          expect(b.fields("item-added")?.circle).toBe("追加したサークル");
          expect(b.item("item-4")).toBeUndefined();
        },
        { timeout: 15_000, interval: 50 },
      );
      await live(a, b);
      for (const id of ["item-0", "item-1", "item-2", "item-3", "item-added"])
        expect(a.fields(id)).toEqual(b.fields(id));
      expect(a.room().attention).toEqual([]);
      expect(b.room().attention).toEqual([]);
      expect((await read(`sharingRooms/${roomId}/items/item-4`))?.deleted).toBe(
        true,
      );
    });

    it("leave one of two different changes of an item for its user to decide", async () => {
      const source = items(2);
      const roomId = await openRoom(source);
      const a = deviceOf("host", roomId, source);
      const b = deviceOf("member", roomId, source);
      await live(a, b);

      a.edit("item-0", { purchaseStatus: "Purchased" });
      b.edit("item-0", { purchaseStatus: "SoldOut" });
      await vi.waitFor(
        () => {
          expect(a.room().pendingCount + b.room().pendingCount).toBe(0);
          expect(a.room().attention.length + b.room().attention.length).toBe(1);
          expect(a.fields("item-0")).toEqual(b.fields("item-0"));
        },
        { timeout: 20_000, interval: 50 },
      );
      const loser = a.room().attention.length ? a : b;
      const stored = (await read(`sharingRooms/${roomId}/items/item-0`))
        ?.purchaseStatus;
      expect(a.fields("item-0")?.purchaseStatus).toBe(stored);
      expect(loser.room().attention[0]).toMatchObject({
        kind: "conflict",
        itemId: "item-0",
        canReapply: true,
      });

      loser.sync.resolveAttention(roomId, "item-0", "reapply");
      const wanted = loser === a ? "Purchased" : "SoldOut";
      await vi.waitFor(
        () => {
          expect(a.fields("item-0")?.purchaseStatus).toBe(wanted);
          expect(b.fields("item-0")?.purchaseStatus).toBe(wanted);
          expect(loser.room().attention).toEqual([]);
        },
        { timeout: 15_000, interval: 50 },
      );
    });

    it("undo a member's change of the content, which the rules would refuse", async () => {
      const source = items(2);
      const roomId = await openRoom(source);
      const b = deviceOf("member", roomId, source);
      await live(b);
      b.edit("item-1", { title: "勝手に改題", purchaseStatus: "Purchased" });
      await vi.waitFor(
        () => {
          expect(b.fields("item-1")).toMatchObject({
            title: "新刊1",
            purchaseStatus: "Purchased",
          });
          expect(b.room().pendingCount).toBe(0);
        },
        { timeout: 15_000, interval: 50 },
      );
      expect(await read(`sharingRooms/${roomId}/items/item-1`)).toMatchObject({
        title: "新刊1",
        purchaseStatus: "Purchased",
        rowVersion: 2,
      });
    });

    it("stop sending while the server has turned writes off, and say so", async () => {
      const source = items(1);
      const roomId = await openRoom(source);
      const b = deviceOf("member", roomId, source);
      await live(b);
      await setGate({ writesEnabled: false });
      b.edit("item-0", { purchaseStatus: "Purchased" });
      await vi.waitFor(
        () => {
          expect(b.room().phase).toBe("stopped");
          expect(b.room().stopCode).toBe("sharing_disabled");
        },
        { timeout: 30_000, interval: 100 },
      );
      expect(
        (await read(`sharingRooms/${roomId}/items/item-0`))?.rowVersion,
      ).toBe(1);
    });
  });
});

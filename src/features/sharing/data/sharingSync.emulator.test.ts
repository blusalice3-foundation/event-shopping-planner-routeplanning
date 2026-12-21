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
import {
  contentFieldsOf,
  purchaseFieldsOf,
  type ItemOperation,
} from "../domain/syncOperations";
import { createFirebaseSharingApi } from "./firebaseSharingApi";
import {
  createRoom,
  issueInvite,
  joinRoom,
  removeMember,
  type RoomServiceContext,
} from "./roomService";
import type { OutboxRecord } from "../types";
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
        protocolVersions: ["sharing-fs-v3"],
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
  /** A purchase that also raises the protection (SHR-DEV-003). */
  const raising = (
    record: ServerItemRecord,
    over: Partial<ReturnType<typeof purchaseFieldsOf>>,
  ): ItemOperation => ({
    kind: "purchase",
    raise: true,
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

    // SHR-DEV-001／SHR-DEV-003：4項目は品目と一緒に保存され、member の購入の記録は保護を1段だけ上げられる。
    it("keeps the four restored fields, and raises the protection with a member's purchase", async () => {
      const source: ShoppingItem[] = [
        {
          ...items(1)[0],
          url: "https://example.invalid/page",
          source: "spreadsheet",
          sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
        },
        { ...items(2)[1], protectionLevel: "full" },
      ];
      const roomId = await openRoom(source);
      const [first, second] = await serverOf("member").listItems(roomId);
      expect(first.fields).toMatchObject({
        url: "https://example.invalid/page",
        protectionLevel: null,
        source: "spreadsheet",
        sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
      });
      expect(second.fields).toMatchObject({
        url: "",
        protectionLevel: "full",
        source: null,
        sheetIdentityFingerprint: null,
      });

      const member = serverOf("member");
      const results = await member.commitItemOperations(roomId, "member", [
        raising(first, { purchaseStatus: "Purchased" }),
        raising(second, { purchaseStatus: "Purchased" }),
      ]);
      expect(results.map((result) => result.outcome)).toEqual([
        "applied",
        "applied",
      ]);
      // Raised from "none"; a level that is set stays as it is.
      expect((await recordOf(roomId, first.itemId)).fields).toMatchObject({
        purchaseStatus: "Purchased",
        protectionLevel: "deletable",
        url: "https://example.invalid/page",
      });
      expect((await recordOf(roomId, second.itemId)).fields).toMatchObject({
        purchaseStatus: "Purchased",
        protectionLevel: "full",
      });

      // Only the host changes the URL and the level by themselves.
      const now = await recordOf(roomId, first.itemId);
      await expect(
        member.commitItemOperations(roomId, "member", [
          {
            kind: "content",
            operationId: "operation-url",
            itemId: now.itemId,
            expectedVersion: now.rowVersion,
            fields: { ...contentFieldsOf(now.fields), url: "" },
          },
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      const [changed] = await serverOf("host").commitItemOperations(
        roomId,
        "host",
        [
          {
            kind: "content",
            operationId: "operation-host-url",
            itemId: now.itemId,
            expectedVersion: now.rowVersion,
            fields: {
              ...contentFieldsOf(now.fields),
              url: "",
              protectionLevel: "none",
            },
          },
        ],
      );
      expect(changed.outcome).toBe("applied");
      expect((await recordOf(roomId, first.itemId)).fields).toMatchObject({
        url: "",
        protectionLevel: "none",
        purchaseStatus: "Purchased",
      });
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
            fields: { ...contentFieldsOf(first.fields), title: "書き換え" },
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
              ...contentFieldsOf(first.fields),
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

  // M5：再読み込みの後に残ったoutboxを、同じoperation IDで続ける（protocol 4.3、5.4）。
  describe("the outbox after a reload", () => {
    const realClock = {
      now: Date.now,
      schedule(work: () => void, ms: number): () => void {
        const timer = setTimeout(work, ms);
        return () => clearTimeout(timer);
      },
    };
    const world = { serverFor: serverOf };
    const bought = {
      purchaseStatus: "Purchased",
      limitedPurchasedQuantity: null,
      price: 700,
      remarks: "",
    } as const;
    const stored = (
      roomId: string,
      state: OutboxRecord["state"],
      blockedCode: string | null = null,
    ): OutboxRecord => ({
      schemaVersion: 1,
      operationId: "kept-operation",
      roomId,
      uid: "member",
      itemId: "item-0",
      kind: "purchase",
      fields: bought,
      expectedVersion: 1,
      state,
      blockedCode,
      createdAt: Date.now(),
      attempts: state === "queued" ? 0 : 1,
      lastAttemptAt: state === "queued" ? null : Date.now(),
    });
    /** The member's device after a reload: the change is on its screen. */
    const reloaded = (
      roomId: string,
      source: ShoppingItem[],
      record: OutboxRecord,
    ): SyncDevice => {
      const device = createSyncDevice(world, realClock, {
        uid: "member",
        role: "member",
        items: source.map((item) =>
          item.id === "item-0"
            ? { ...item, purchaseStatus: "Purchased", price: 700 }
            : item,
        ),
        replicas: replicasOf(source, roomId),
        outbox: new Map([[record.operationId, record]]),
        roomId,
        eventName: EVENT,
      });
      stops.push(() => device.sync.stop());
      return device;
    };
    const settled = (device: SyncDevice) =>
      vi.waitFor(
        () => {
          expect(device.room().phase).toBe("live");
          expect(device.room().pendingCount).toBe(0);
          expect(device.outbox()).toEqual([]);
        },
        { timeout: 15_000, interval: 50 },
      );

    it("sends a change that had not left the device, once, under its own ID", async () => {
      const source = items(2);
      const roomId = await openRoom(source);
      const b = reloaded(roomId, source, stored(roomId, "queued"));
      await settled(b);

      expect(await read(`sharingRooms/${roomId}/items/item-0`)).toMatchObject({
        purchaseStatus: "Purchased",
        price: 700,
        rowVersion: 2,
        lastOperationId: "kept-operation",
      });
      expect(b.room().attention).toEqual([]);
      expect(b.room().unknownCount).toBe(0);
    });

    // 完了条件：重複side effectが無い。
    it("finds that a change without an answer had been applied, and applies it no second time", async () => {
      const source = items(2);
      const roomId = await openRoom(source);
      // The request reached the server; its answer never reached the device.
      await serverOf("member").commitItemOperations(roomId, "member", [
        {
          kind: "purchase",
          operationId: "kept-operation",
          itemId: "item-0",
          expectedVersion: 1,
          fields: bought,
        },
      ]);
      const b = reloaded(roomId, source, stored(roomId, "outcome_unknown"));
      await settled(b);

      expect(await read(`sharingRooms/${roomId}/items/item-0`)).toMatchObject({
        purchaseStatus: "Purchased",
        rowVersion: 2,
        lastOperationId: "kept-operation",
      });
      expect(b.room().attention).toEqual([]);
      expect(b.fields("item-0")).toMatchObject(bought);
    });

    it("applies a change without an answer that had not reached the server", async () => {
      const source = items(2);
      const roomId = await openRoom(source);
      const b = reloaded(roomId, source, stored(roomId, "sending"));
      await settled(b);
      expect(await read(`sharingRooms/${roomId}/items/item-0`)).toMatchObject({
        purchaseStatus: "Purchased",
        rowVersion: 2,
        lastOperationId: "kept-operation",
      });
    });

    // 完了条件：退出、終了、期限切れ後に、outboxを自動送信しない。
    it("sends nothing for a member the host took out, and says why it stopped", async () => {
      const source = items(2);
      const roomId = await openRoom(source);
      await removeMember(contextOf("host"), roomId, "member");
      const b = reloaded(roomId, source, stored(roomId, "queued"));
      await vi.waitFor(
        () => {
          expect(b.room().phase).toBe("stopped");
        },
        { timeout: 15_000, interval: 50 },
      );
      expect(["member_inactive", "not_authorized"]).toContain(
        b.room().stopCode,
      );
      expect(await read(`sharingRooms/${roomId}/items/item-0`)).toMatchObject({
        purchaseStatus: "None",
        rowVersion: 1,
      });
      // The device's own event keeps the change.
      expect(b.fields("item-0")?.purchaseStatus).toBe("Purchased");
    });

    // plan 9.3 No. 2。
    it("reads the server's switch at the start, receives nothing while it is closed, and goes on when asked after it opened", async () => {
      const source = items(2);
      const roomId = await openRoom(source);
      await setGate({ writesEnabled: false });
      const b = reloaded(roomId, source, stored(roomId, "queued"));
      await vi.waitFor(
        () => {
          expect(b.room()).toMatchObject({
            phase: "stopped",
            stopCode: "sharing_disabled",
          });
        },
        { timeout: 15_000, interval: 50 },
      );
      // Another member's change does not arrive meanwhile.
      await setGate();
      await serverOf("host").commitItemOperations(roomId, "host", [
        purchase(await recordOf(roomId, "item-1"), {
          purchaseStatus: "SoldOut",
        }),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(b.fields("item-1")?.purchaseStatus).toBe("None");
      expect(b.outbox()).toEqual([
        expect.objectContaining({ operationId: "kept-operation" }),
      ]);

      await b.sync.refresh(roomId);
      await settled(b);
      expect(b.fields("item-1")?.purchaseStatus).toBe("SoldOut");
      expect(await read(`sharingRooms/${roomId}/items/item-0`)).toMatchObject({
        purchaseStatus: "Purchased",
        lastOperationId: "kept-operation",
      });
    });
  });
});

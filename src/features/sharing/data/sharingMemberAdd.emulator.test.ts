/**
 * What a member who is not the host adds to a room (`sharing-fs-v3`; plan
 * chapter 11, stage 2; requirements SHR-ADD-001 to SHR-ADD-012), against the
 * repository's own rules in the Firestore emulator: the client's write of an
 * item together with the member's own list, the 50 items of one member, the
 * changes of an item by its creator, and two sync sessions that converge.
 * Run with `npm run test:sharing-client`; without the emulator the suite is
 * skipped. Synthetic data only; no login is involved.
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
  updateDoc,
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
import { SHARING_PROTOCOL_VERSION } from "../domain/roomDocuments";
import { SHARING_LIMITS } from "../domain/shareability";
import {
  toSharedItemFields,
  type ServerItemRecord,
  type SharedItemFields,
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
  leaveRoom,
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
/** An item as the app's own "add" makes it. */
const appItem = (
  id: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  ...items(1)[0],
  id,
  circle: "追加したサークル",
  title: "追加した本",
  source: "app",
  protectionLevel: "full",
  ...overrides,
});

describe.skipIf(!emulatorHost)("a member's adds under the real rules", () => {
  let environment: RulesTestEnvironment;
  let servers: Map<string, SharingServerApi>;
  let stops: Array<() => void>;
  let operationCount = 0;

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
  /** An open room of `host` with `member` and `third` in it. */
  const openRoom = async (source: ShoppingItem[]): Promise<string> => {
    const host = contextOf("host");
    const created = await createRoom(host, {
      eventLabel: EVENT,
      items: source,
      nickname: "ほすと",
    });
    const invite = await issueInvite(host, created.roomId);
    await joinRoom(contextOf("member"), invite.inviteId, "めんばー");
    await joinRoom(contextOf("third"), invite.inviteId, "さーど");
    return created.roomId;
  };
  const create = (
    itemId: string,
    over: Partial<SharedItemFields> = {},
  ): ItemOperation => ({
    kind: "create",
    operationId: `operation-${++operationCount}`,
    itemId,
    expectedVersion: 0,
    fields: { ...toSharedItemFields(appItem(itemId)), ...over },
  });
  const content = (
    record: ServerItemRecord,
    over: Partial<ReturnType<typeof contentFieldsOf>>,
  ): ItemOperation => ({
    kind: "content",
    operationId: `operation-${++operationCount}`,
    itemId: record.itemId,
    expectedVersion: record.rowVersion,
    fields: { ...contentFieldsOf(record.fields), ...over },
  });
  const remove = (record: ServerItemRecord): ItemOperation => ({
    kind: "delete",
    operationId: `operation-${++operationCount}`,
    itemId: record.itemId,
    expectedVersion: record.rowVersion,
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
  const memberOf = (roomId: string, uid: string) =>
    read(`sharingRooms/${roomId}/members/${uid}`);
  const itemOf = (roomId: string, itemId: string) =>
    read(`sharingRooms/${roomId}/items/${itemId}`);
  /** The member's list as if it had added `count` items before. */
  const fillOwnList = (roomId: string, uid: string, count: number) =>
    admin((db) =>
      updateDoc(doc(db, `sharingRooms/${roomId}/members/${uid}`), {
        addedItemIds: Array.from(
          { length: count },
          (_, index) => `old-${index}`,
        ),
      }),
    );
  /** A member's request: it tells the client that it writes as a member. */
  const asMember = (uid: string, roomId: string, operations: ItemOperation[]) =>
    serverOf(uid).commitItemOperations(roomId, uid, operations, "member");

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
        protocolVersions: [SHARING_PROTOCOL_VERSION],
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

  describe("the room the client makes", () => {
    // 完了の形：clientが、v3のrulesでroomを作れる。
    it("is of sharing-fs-v4, with the list of every member and the creator of every item", async () => {
      const roomId = await openRoom(items(2));
      expect((await read(`sharingRooms/${roomId}`))?.protocolVersion).toBe(
        "sharing-fs-v4",
      );
      for (const uid of ["host", "member", "third"])
        expect((await memberOf(roomId, uid))?.addedItemIds).toEqual([]);
      for (const itemId of ["item-0", "item-1"])
        expect((await itemOf(roomId, itemId))?.createdByUid).toBe("host");
      // 読むclientにも、追加した人が届く。
      expect(
        (await serverOf("member").listItems(roomId)).map(
          (record) => record.createdByUid,
        ),
      ).toEqual(["host", "host"]);
    });
  });

  describe("the write of an add", () => {
    // SHR-ADD-001、SHR-ADD-005：itemの作成と、本人の一覧への追加が、同じ書込。
    it("creates the item and puts its ID into the member's own list", async () => {
      const roomId = await openRoom(items(2));
      const seenBefore = (await memberOf(roomId, "member"))
        ?.lastSeenAt as Timestamp;
      await new Promise((resolve) => setTimeout(resolve, 20));
      const results = await asMember("member", roomId, [create("item-new")]);

      expect(results.map((result) => result.outcome)).toEqual(["applied"]);
      expect(results[0].server).toMatchObject({
        itemId: "item-new",
        rowVersion: 1,
        createdByUid: "member",
      });
      expect(await itemOf(roomId, "item-new")).toMatchObject({
        createdByUid: "member",
        updatedByUid: "member",
        rowVersion: 1,
        deleted: false,
        source: "app",
        sheetIdentityFingerprint: null,
        title: "追加した本",
        // 購入していない追加には、購入の記録の印が無い。
        purchaseUpdatedByUid: null,
        purchaseUpdatedAt: null,
      });
      const member = await memberOf(roomId, "member");
      expect(member?.addedItemIds).toEqual(["item-new"]);
      expect((member?.lastSeenAt as Timestamp).toMillis()).toBeGreaterThan(
        seenBefore.toMillis(),
      );
      expect((await memberOf(roomId, "third"))?.addedItemIds).toEqual([]);
      // ほかのmemberにも、追加した人と一緒に届く。
      expect(await recordOf(roomId, "item-new")).toMatchObject({
        createdByUid: "member",
        fields: { title: "追加した本", source: "app" },
      });
    });

    // 設計19.2：購入済みとして追加したitemは、購入の記録の印を本人のものとして持つ。
    it("carries the purchase record of an item that is added as bought", async () => {
      const roomId = await openRoom(items(1));
      const [result] = await asMember("member", roomId, [
        create("item-new", { purchaseStatus: "Purchased", price: 800 }),
      ]);
      expect(result.outcome).toBe("applied");
      const stored = await itemOf(roomId, "item-new");
      expect(stored).toMatchObject({
        purchaseStatus: "Purchased",
        price: 800,
        purchaseUpdatedByUid: "member",
      });
      expect(stored?.purchaseUpdatedAt).toBeInstanceOf(Timestamp);
    });

    // 答えが届かなかった追加を同じIDで送り直しても、二重には追加されない。
    it("is confirmed, and written no second time, when it is sent again under the same ID", async () => {
      const roomId = await openRoom(items(1));
      const operation = create("item-new");
      await asMember("member", roomId, [operation]);
      const [again] = await asMember("member", roomId, [operation]);
      expect(again.outcome).toBe("confirmed");
      expect((await memberOf(roomId, "member"))?.addedItemIds).toEqual([
        "item-new",
      ]);
      expect((await itemOf(roomId, "item-new"))?.rowVersion).toBe(1);
    });

    // SHR-ADD-001：memberの追加は、1回の書込で1件まで。
    it("refuses a member's request with two adds before it writes anything", async () => {
      const roomId = await openRoom(items(1));
      await expect(
        asMember("member", roomId, [create("item-x"), create("item-y")]),
      ).rejects.toMatchObject({ code: "invalid_request" });
      expect(await itemOf(roomId, "item-x")).toBeUndefined();
      expect(await itemOf(roomId, "item-y")).toBeUndefined();
      expect((await memberOf(roomId, "member"))?.addedItemIds).toEqual([]);
    });

    it("writes an add together with purchase records of other items", async () => {
      const roomId = await openRoom(items(2));
      const first = await recordOf(roomId, "item-0");
      const results = await asMember("member", roomId, [
        create("item-new"),
        {
          kind: "purchase",
          operationId: `operation-${++operationCount}`,
          itemId: first.itemId,
          expectedVersion: first.rowVersion,
          fields: {
            ...purchaseFieldsOf(first.fields),
            purchaseStatus: "Purchased",
          },
        },
      ]);
      expect(results.map((result) => result.outcome)).toEqual([
        "applied",
        "applied",
      ]);
      expect((await memberOf(roomId, "member"))?.addedItemIds).toEqual([
        "item-new",
      ]);
      expect((await itemOf(roomId, "item-0"))?.purchaseStatus).toBe(
        "Purchased",
      );
    });

    // SHR-ADD-002：表・fileからのitem（アプリで追加したもの以外）は、memberからは作れない。rulesが断る。
    it("is refused by the rules for an item that did not come from the app's own add", async () => {
      const roomId = await openRoom(items(1));
      for (const over of [
        { source: null },
        { source: "spreadsheet" as const },
        {
          source: "spreadsheet" as const,
          sheetIdentityFingerprint: "sheet-v1:3:0123456789abcdef",
        },
      ])
        await expect(
          asMember("member", roomId, [create("item-new", over)]),
        ).rejects.toMatchObject({ code: "not_authorized" });
      expect(await itemOf(roomId, "item-new")).toBeUndefined();
      expect((await memberOf(roomId, "member"))?.addedItemIds).toEqual([]);
    });

    // 一覧への追加を伴わない作成（hostとして送った書込）は、memberからは通らない。
    it("is refused by the rules without the write of the member's own list", async () => {
      const roomId = await openRoom(items(1));
      await expect(
        serverOf("member").commitItemOperations(roomId, "member", [
          create("item-new"),
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect(await itemOf(roomId, "item-new")).toBeUndefined();
    });

    // hostの追加は、今までどおり。何件でも1回で書け、hostの一覧には入らない。
    it("leaves the host's adds as they were", async () => {
      const roomId = await openRoom(items(1));
      const results = await serverOf("host").commitItemOperations(
        roomId,
        "host",
        [
          create("item-x"),
          create("item-y", { source: null }),
          create("item-z", { purchaseStatus: "Purchased" }),
        ],
        "host",
      );
      expect(results.map((result) => result.outcome)).toEqual([
        "applied",
        "applied",
        "applied",
      ]);
      expect(await itemOf(roomId, "item-z")).toMatchObject({
        createdByUid: "host",
        purchaseUpdatedByUid: null,
        purchaseUpdatedAt: null,
      });
      expect((await memberOf(roomId, "host"))?.addedItemIds).toEqual([]);
    });
  });

  describe("the 50 items of one member", () => {
    // SHR-ADD-005：50件目までは追加でき、51件目は断られる（削除したitemも数える）。
    it("takes the 50th add and answers the 51st as invalid, writing nothing", async () => {
      const roomId = await openRoom(items(1));
      await fillOwnList(
        roomId,
        "member",
        SHARING_LIMITS.memberAddedItemCount - 1,
      );
      const [last] = await asMember("member", roomId, [create("item-50")]);
      expect(last.outcome).toBe("applied");
      expect((await memberOf(roomId, "member"))?.addedItemIds).toHaveLength(50);

      const [over] = await asMember("member", roomId, [create("item-51")]);
      expect(over).toMatchObject({ outcome: "invalid", server: null });
      expect(await itemOf(roomId, "item-51")).toBeUndefined();
      expect((await memberOf(roomId, "member"))?.addedItemIds).toHaveLength(50);

      // 自分のitemを削除しても、数は戻らない。
      const [removed] = await asMember("member", roomId, [
        remove(await recordOf(roomId, "item-50")),
      ]);
      expect(removed.outcome).toBe("applied");
      const [still] = await asMember("member", roomId, [create("item-52")]);
      expect(still.outcome).toBe("invalid");
      // ほかのmemberの数とは別。購入の記録は、上限に達した後も変えられる。
      const [other] = await asMember("third", roomId, [create("item-third")]);
      expect(other.outcome).toBe("applied");
      const first = await recordOf(roomId, "item-0");
      const [purchase] = await asMember("member", roomId, [
        {
          kind: "purchase",
          operationId: `operation-${++operationCount}`,
          itemId: first.itemId,
          expectedVersion: first.rowVersion,
          fields: {
            ...purchaseFieldsOf(first.fields),
            purchaseStatus: "Purchased",
          },
        },
      ]);
      expect(purchase.outcome).toBe("applied");
    });
  });

  describe("an item a member added", () => {
    const withOwnItem = async () => {
      const roomId = await openRoom(items(2));
      await asMember("member", roomId, [create("item-new")]);
      return roomId;
    };

    // SHR-ADD-004：追加した人は、内容を変えられ、削除できる。
    it("is changed and deleted by the member that added it", async () => {
      const roomId = await withOwnItem();
      const [changed] = await asMember("member", roomId, [
        content(await recordOf(roomId, "item-new"), {
          title: "改題",
          quantity: 2,
          url: "https://example.invalid/page",
        }),
      ]);
      expect(changed.outcome).toBe("applied");
      expect(await itemOf(roomId, "item-new")).toMatchObject({
        title: "改題",
        quantity: 2,
        url: "https://example.invalid/page",
        rowVersion: 2,
        createdByUid: "member",
      });

      const [removed] = await asMember("member", roomId, [
        remove(await recordOf(roomId, "item-new")),
      ]);
      expect(removed.outcome).toBe("applied");
      expect(await itemOf(roomId, "item-new")).toMatchObject({
        deleted: true,
        rowVersion: 3,
        createdByUid: "member",
      });
      expect((await memberOf(roomId, "member"))?.addedItemIds).toEqual([
        "item-new",
      ]);
    });

    // SHR-ADD-004：ほかのmemberは、内容を変えられず、削除もできない。購入の記録は変えられる。
    it("is not changed or deleted by another member, who still records a purchase", async () => {
      const roomId = await withOwnItem();
      const record = await recordOf(roomId, "item-new");
      await expect(
        asMember("third", roomId, [content(record, { title: "他人の改題" })]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        asMember("third", roomId, [remove(record)]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      const [purchase] = await asMember("third", roomId, [
        {
          kind: "purchase",
          operationId: `operation-${++operationCount}`,
          itemId: record.itemId,
          expectedVersion: record.rowVersion,
          fields: {
            ...purchaseFieldsOf(record.fields),
            purchaseStatus: "Purchased",
          },
        },
      ]);
      expect(purchase.outcome).toBe("applied");
      expect(await itemOf(roomId, "item-new")).toMatchObject({
        title: "追加した本",
        deleted: false,
        purchaseStatus: "Purchased",
        purchaseUpdatedByUid: "third",
        createdByUid: "member",
      });
    });

    // 今までどおり：memberは、hostが登録したitemの内容を変えられず、削除もできない。
    it("does not let its creator change what the host registered", async () => {
      const roomId = await withOwnItem();
      const record = await recordOf(roomId, "item-0");
      await expect(
        asMember("member", roomId, [content(record, { title: "書き換え" })]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        asMember("member", roomId, [remove(record)]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect(await itemOf(roomId, "item-0")).toMatchObject({
        title: "新刊0",
        deleted: false,
        rowVersion: 1,
      });
    });

    // SHR-DEC-057：追加した人でも、取り込み元は変えられない。
    it("keeps where it came from, also for the member that added it", async () => {
      const roomId = await withOwnItem();
      const record = await recordOf(roomId, "item-new");
      await expect(
        asMember("member", roomId, [
          content(record, { source: "spreadsheet" }),
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect((await itemOf(roomId, "item-new"))?.source).toBe("app");
    });

    // SHR-ADD-004：hostは、memberが追加したitemも変更・削除できる。追加した人は変わらない。
    it("is changed by the host, and stays the member's own", async () => {
      const roomId = await withOwnItem();
      const [changed] = await serverOf("host").commitItemOperations(
        roomId,
        "host",
        [content(await recordOf(roomId, "item-new"), { title: "hostの改題" })],
        "host",
      );
      expect(changed.outcome).toBe("applied");
      expect(await itemOf(roomId, "item-new")).toMatchObject({
        title: "hostの改題",
        createdByUid: "member",
        updatedByUid: "host",
      });
      const [again] = await asMember("member", roomId, [
        content(await recordOf(roomId, "item-new"), { title: "memberの改題" }),
      ]);
      expect(again.outcome).toBe("applied");
    });

    // SHR-ADD-010：追加した人がroomを抜けても、itemは残る。hostは、今までどおり変えられる。
    it("stays in the room after the member that added it has left", async () => {
      const roomId = await withOwnItem();
      await leaveRoom(contextOf("member"), roomId);
      expect(await memberOf(roomId, "member")).toBeUndefined();
      expect(await recordOf(roomId, "item-new")).toMatchObject({
        deleted: false,
        createdByUid: "member",
      });
      const [changed] = await serverOf("host").commitItemOperations(
        roomId,
        "host",
        [content(await recordOf(roomId, "item-new"), { title: "残った本" })],
        "host",
      );
      expect(changed.outcome).toBe("applied");
      // 抜けたaccountは、もう変えられない。
      await expect(
        asMember("member", roomId, [
          content(await recordOf(roomId, "item-new"), { title: "抜けた後" }),
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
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
      uid: "host" | "member" | "third",
      roomId: string,
      source: ShoppingItem[],
    ): SyncDevice => {
      const device = createSyncDevice(world, realClock, {
        uid,
        role: uid === "host" ? "host" : "member",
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
    const eventually = (check: () => void) =>
      vi.waitFor(check, { timeout: 15_000, interval: 50 });

    // SHR-ADD-001、SHR-ADD-002、SHR-ADD-004：memberの追加・変更・削除が、ほかの端末へ届く。
    it("converge on a member's add, its change and its removal", async () => {
      const source = items(2);
      const roomId = await openRoom(source);
      const a = deviceOf("host", roomId, source);
      const b = deviceOf("member", roomId, source);
      const c = deviceOf("third", roomId, source);
      await live(a, b, c);
      expect(b.room().memberAdd).toBe("open");

      b.add(appItem("item-new"));
      await eventually(() => {
        expect(a.fields("item-new")?.title).toBe("追加した本");
        expect(c.fields("item-new")?.title).toBe("追加した本");
      });
      await live(a, b, c);
      expect(await itemOf(roomId, "item-new")).toMatchObject({
        createdByUid: "member",
        rowVersion: 1,
      });
      expect((await memberOf(roomId, "member"))?.addedItemIds).toEqual([
        "item-new",
      ]);
      expect(b.room().ownItemIds).toEqual(new Set(["item-new"]));
      expect(c.room().ownItemIds).toEqual(new Set());
      expect(b.room().attention).toEqual([]);

      b.edit("item-new", { title: "改題した本", quantity: 2 });
      await eventually(() => {
        expect(a.fields("item-new")).toMatchObject({
          title: "改題した本",
          quantity: 2,
        });
        expect(c.fields("item-new")?.title).toBe("改題した本");
      });

      // ほかのmemberの端末は、内容の変更を送らずに戻す。購入の記録は送る。
      // 2つを1つの保存に入れる。内容を戻す書込が、購入の記録の送信より先に終わっても、
      // このitemは、この後の削除に従う（実行計画11.8の「見つけた既存の問題」）。
      c.edit("item-new", { title: "他人の改題", purchaseStatus: "Purchased" });
      await eventually(() => {
        expect(c.fields("item-new")).toMatchObject({
          title: "改題した本",
          purchaseStatus: "Purchased",
        });
        expect(b.fields("item-new")?.purchaseStatus).toBe("Purchased");
        expect(a.fields("item-new")?.purchaseStatus).toBe("Purchased");
      });
      await live(a, b, c);
      expect(await itemOf(roomId, "item-new")).toMatchObject({
        title: "改題した本",
        purchaseStatus: "Purchased",
        purchaseUpdatedByUid: "third",
        createdByUid: "member",
      });

      b.remove("item-new");
      await eventually(() => {
        expect(a.item("item-new")).toBeUndefined();
        expect(c.item("item-new")).toBeUndefined();
      });
      await live(a, b, c);
      expect((await itemOf(roomId, "item-new"))?.deleted).toBe(true);
      expect(b.room().ownItemIds).toEqual(new Set());
      for (const device of [a, b, c])
        expect(device.room().attention).toEqual([]);
      // Three devices and four rounds: more than the default five seconds.
    }, 60_000);

    // SHR-ADD-005：50件に達したaccountの端末は、追加を始めない。
    it("do not start an add of an account that has added its 50 items", async () => {
      const source = items(1);
      const roomId = await openRoom(source);
      await fillOwnList(roomId, "member", SHARING_LIMITS.memberAddedItemCount);
      const b = deviceOf("member", roomId, source);
      await live(b);
      await eventually(() => expect(b.room().memberAdd).toBe("own-limit"));

      // 保存の前の検査で断る：何も保存しない。
      expect(b.add(appItem("item-new"))).toBe("own-limit");
      expect(b.item("item-new")).toBeUndefined();
      expect(await itemOf(roomId, "item-new")).toBeUndefined();
      expect(b.room().attention).toEqual([]);
    });

    // SHR-DEC-067：続けて入った1件ずつの追加は、1件ずつ順に書く（rulesは、1回の書込で1件）。
    it("write two adds of a member that land together one after the other", async () => {
      const source = items(1);
      const roomId = await openRoom(source);
      const a = deviceOf("host", roomId, source);
      const b = deviceOf("member", roomId, source);
      await live(a, b);

      expect(b.add(appItem("item-x"))).toBe("open");
      expect(b.add(appItem("item-y"))).toBe("open");
      await eventually(() => {
        expect(a.item("item-x")).toBeDefined();
        expect(a.item("item-y")).toBeDefined();
      });
      await live(a, b);
      expect((await memberOf(roomId, "member"))?.addedItemIds).toEqual([
        "item-x",
        "item-y",
      ]);
      for (const itemId of ["item-x", "item-y"])
        expect(await itemOf(roomId, itemId)).toMatchObject({
          createdByUid: "member",
          rowVersion: 1,
        });
      expect(b.room().ownItemIds).toEqual(new Set(["item-x", "item-y"]));
      expect(b.room().attention).toEqual([]);
      expect(b.memberAdds.size).toBe(0);
    }, 30_000);

    // SHR-DEC-066：送る前にtabが閉じた追加は、開き直した後に、memberの追加として送れる。
    it("send a member's add that was recorded on the device after a reload", async () => {
      const source = items(1);
      const roomId = await openRoom(source);
      const a = deviceOf("host", roomId, source);
      // 前のtabが、検査を通して保存したが、送る前に閉じた。
      const kept = [...source, appItem("item-late")];
      const again = createSyncDevice(world, realClock, {
        uid: "member",
        role: "member",
        items: kept,
        replicas: replicasOf(source, roomId),
        memberAdds: new Map([
          [roomId, { uid: "member", itemIds: ["item-late"] }],
        ]),
        roomId,
        eventName: EVENT,
      });
      stops.push(() => again.sync.stop());
      await live(a, again);
      await eventually(() =>
        expect(again.room().attention).toEqual([
          expect.objectContaining({
            itemId: "item-late",
            kind: "held",
            canReapply: true,
          }),
        ]),
      );
      expect(await itemOf(roomId, "item-late")).toBeUndefined();

      again.sync.resolveAttention(roomId, "item-late", "reapply");
      await eventually(() => expect(a.item("item-late")).toBeDefined());
      await live(a, again);
      expect(await itemOf(roomId, "item-late")).toMatchObject({
        createdByUid: "member",
      });
      expect((await memberOf(roomId, "member"))?.addedItemIds).toEqual([
        "item-late",
      ]);
      expect(again.room().attention).toEqual([]);
      expect(again.memberAdds.size).toBe(0);
    }, 30_000);
  });
});

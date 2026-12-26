/**
 * The content of an item a member holds for another member (`sharing-fs-v4`;
 * requirements SHR-DEC-262 to 268), against the repository's own rules in the
 * Firestore emulator: the client's write that names whom the item is held
 * from, and sync sessions of a member who received an item or took it over.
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
  SHARED_DAY,
  sharedDayHostStores,
} from "../../../test/sharingSharedDayFixtures";
import {
  createPlacementStores,
  createSyncDevice,
  replicasOf,
  type SharedStores,
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import type { ShoppingItem } from "../../../types/item";
import { handoffIdOf } from "../domain/handoffs";
import { inPlaceMapCodec } from "../domain/mapCodec";
import { pauseIdOf } from "../domain/pauses";
import { SHARING_PROTOCOL_VERSION } from "../domain/roomDocuments";
import type { ServerItemRecord } from "../domain/sharedItem";
import { routeDayId } from "../domain/sharedMap";
import { contentFieldsOf, type ItemOperation } from "../domain/syncOperations";
import { createFirebaseSharingApi } from "./firebaseSharingApi";
import {
  createRoom,
  issueInvite,
  joinRoom,
  type RoomServiceContext,
} from "./roomService";
import { prepareSharedContent } from "./sharingRoomActions";
import type { SharingServerApi } from "./sharingServerApi";
import { MEMBER_CONTENT_NOTICE } from "./sharingSync";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
const EVENT = "夏の即売会";
const DAY = SHARED_DAY;

const items = (count: number): ShoppingItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    circle: `サークル${index}`,
    eventDate: DAY,
    block: "あ",
    number: `${String(index + 1).padStart(2, "0")}a`,
    title: `新刊${index}`,
    price: 500,
    purchaseStatus: "None",
    quantity: 1,
    remarks: "",
  }));

describe.skipIf(!emulatorHost)("held items under the real rules", () => {
  let environment: RulesTestEnvironment;
  let servers: Map<string, SharingServerApi>;
  let stops: Array<() => void>;
  let dayId = "";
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
  const itemOf = (roomId: string, itemId: string) =>
    read(`sharingRooms/${roomId}/items/${itemId}`);
  const handoffOf = (roomId: string, holderUid: string, itemId: string) =>
    read(`sharingRooms/${roomId}/handoffs/${handoffIdOf(holderUid, itemId)}`);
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
  /**
   * An open room of `host` with `member` and `third` in it; its settings
   * name the day, and the host's execute list holds the first two items.
   */
  const openRoom = async (source: ShoppingItem[]): Promise<string> => {
    const host = contextOf("host");
    const stores = sharedDayHostStores(["item-0", "item-1"]);
    const prepared = await prepareSharedContent(
      {
        items: source,
        maps: stores.maps ?? {},
        hallDefinitions: {},
        consistency: stores.consistency,
        executeModeItems: stores.executeModeItems ?? {},
      },
      inPlaceMapCodec,
    );
    const created = await createRoom(host, {
      eventLabel: EVENT,
      items: source,
      nickname: "ほすと",
      shared: prepared.content,
    });
    const invite = await issueInvite(host, created.roomId);
    await joinRoom(contextOf("member"), invite.inviteId, "めんばー");
    await joinRoom(contextOf("third"), invite.inviteId, "さーど");
    return created.roomId;
  };
  /** The third member marks the host as paused; the member takes over. */
  const takenOver = async (roomId: string, itemIds: string[]) => {
    const pauseId = pauseIdOf("host", dayId);
    await serverOf("third").setPause(roomId, "third", pauseId, "host", DAY);
    const result = await serverOf("member").takeOverItems(roomId, "member", {
      holderUid: "host",
      dayKey: DAY,
      pauseId,
      itemIds,
    });
    expect(result.outcome).toBe("written");
  };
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
  const content = (
    record: ServerItemRecord,
    over: Partial<ReturnType<typeof contentFieldsOf>>,
    heldFromUid?: string,
  ): ItemOperation => ({
    kind: "content",
    operationId: `operation-${++operationCount}`,
    itemId: record.itemId,
    expectedVersion: record.rowVersion,
    fields: { ...contentFieldsOf(record.fields), ...over },
    ...(heldFromUid === undefined ? {} : { heldFromUid }),
  });
  /** A member's request: it tells the client that it writes as a member. */
  const asMember = (uid: string, roomId: string, operations: ItemOperation[]) =>
    serverOf(uid).commitItemOperations(roomId, uid, operations, "member");

  beforeAll(async () => {
    setLogLevel("silent");
    dayId = await routeDayId(DAY);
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

  describe("the client's write", () => {
    // SHR-DEC-262、264、268：引き継いだ人は、持ち主の名前を付けて、内容を変えられる。
    it("changes the content of an item the account took over, with the name of whom it is held from", async () => {
      const roomId = await openRoom(items(3));
      await takenOver(roomId, ["item-0"]);

      const [changed] = await asMember("member", roomId, [
        content(
          await recordOf(roomId, "item-0"),
          { title: "正しい題", number: "21a", quantity: 2, url: "example.com" },
          "host",
        ),
      ]);

      expect(changed.outcome).toBe("applied");
      expect(await itemOf(roomId, "item-0")).toMatchObject({
        title: "正しい題",
        number: "21a",
        quantity: 2,
        url: "example.com",
        heldFromUid: "host",
        createdByUid: "host",
        updatedByUid: "member",
        lastOperationKind: "content",
      });
    });

    // SHR-DEC-268：名前が無い、名前が違う、持っていないitem、持っていない人は、断られる。
    it("is refused without the name, with a wrong name, for another item and for another account", async () => {
      const roomId = await openRoom(items(3));
      await takenOver(roomId, ["item-0"]);
      const held = await recordOf(roomId, "item-0");
      const other = await recordOf(roomId, "item-1");
      const refused = { code: "not_authorized" };

      await expect(
        asMember("member", roomId, [content(held, { title: "改題" })]),
      ).rejects.toMatchObject(refused);
      await expect(
        asMember("member", roomId, [content(held, { title: "改題" }, "third")]),
      ).rejects.toMatchObject(refused);
      await expect(
        asMember("member", roomId, [content(other, { title: "改題" }, "host")]),
      ).rejects.toMatchObject(refused);
      await expect(
        asMember("third", roomId, [content(held, { title: "改題" }, "host")]),
      ).rejects.toMatchObject(refused);

      expect(await itemOf(roomId, "item-0")).toMatchObject({ title: "新刊0" });
      expect((await itemOf(roomId, "item-0"))?.heldFromUid).toBeUndefined();
      expect(await itemOf(roomId, "item-1")).toMatchObject({ title: "新刊1" });
    });

    // SHR-DEC-265、266：参加日と保護設定は、持っている人には変えられない。
    it("is refused for the day and the protection level", async () => {
      const roomId = await openRoom(items(3));
      await takenOver(roomId, ["item-0"]);
      const held = await recordOf(roomId, "item-0");

      await expect(
        asMember("member", roomId, [
          content(held, { eventDate: "2日目" }, "host"),
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        asMember("member", roomId, [
          content(held, { protectionLevel: "full" }, "host"),
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });

      expect(await itemOf(roomId, "item-0")).toMatchObject({
        eventDate: DAY,
        title: "新刊0",
      });
    });

    // SHR-DEC-267：用を済ませた後、返した後は、変えられない。
    it("is refused once the takeover is ended or given back", async () => {
      const roomId = await openRoom(items(3));
      await takenOver(roomId, ["item-0", "item-1"]);
      await serverOf("member").changeHandoff(
        roomId,
        "member",
        handoffIdOf("host", "item-0"),
        "done",
      );
      await serverOf("member").changeHandoff(
        roomId,
        "member",
        handoffIdOf("host", "item-1"),
        "return",
      );
      expect((await handoffOf(roomId, "host", "item-0"))?.status).toBe("done");
      expect((await handoffOf(roomId, "host", "item-1"))?.status).toBe(
        "cancelled",
      );

      for (const itemId of ["item-0", "item-1"])
        await expect(
          asMember("member", roomId, [
            content(await recordOf(roomId, itemId), { title: "改題" }, "host"),
          ]),
        ).rejects.toMatchObject({ code: "not_authorized" });
    });

    // 受け渡しで受け取った人も、同じ。hostと作成者の書込には、名前を付けない。
    it("changes the content of an item the account received, and leaves the host's write as it was", async () => {
      const roomId = await openRoom(items(3));
      await serverOf("host").proposeHandoff(roomId, "host", {
        kind: "give",
        itemId: "item-1",
        dayKey: DAY,
        takerUid: "third",
      });
      await serverOf("third").changeHandoff(
        roomId,
        "third",
        handoffIdOf("host", "item-1"),
        "accept",
      );

      const [changed] = await asMember("third", roomId, [
        content(
          await recordOf(roomId, "item-1"),
          { circle: "正しい名前" },
          "host",
        ),
      ]);
      expect(changed.outcome).toBe("applied");
      expect(await itemOf(roomId, "item-1")).toMatchObject({
        circle: "正しい名前",
        heldFromUid: "host",
      });

      // The host changes it afterwards: the name stays, and gives nothing.
      const [byHost] = await serverOf("host").commitItemOperations(
        roomId,
        "host",
        [content(await recordOf(roomId, "item-1"), { title: "hostの改題" })],
        "host",
      );
      expect(byHost.outcome).toBe("applied");
      expect(await itemOf(roomId, "item-1")).toMatchObject({
        title: "hostの改題",
        circle: "正しい名前",
        heldFromUid: "host",
      });
      await expect(
        asMember("member", roomId, [
          content(await recordOf(roomId, "item-1"), { title: "改題" }),
        ]),
      ).rejects.toMatchObject({ code: "not_authorized" });
    });
  });

  describe("sync sessions", () => {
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
      shared: SharedStores,
    ): SyncDevice => {
      const device = createSyncDevice(world, realClock, {
        uid,
        role: uid === "host" ? "host" : "member",
        items: source,
        replicas: replicasOf(source, roomId),
        roomId,
        eventName: EVENT,
        shared,
        placements: createPlacementStores(),
        handoffs: {},
      });
      stops.push(() => device.sync.stop());
      return device;
    };
    const wait = (check: () => void | Promise<void>) =>
      vi.waitFor(check, { timeout: 20_000, interval: 50 });
    const ready = (...devices: SyncDevice[]) =>
      wait(() => {
        for (const device of devices) {
          expect(device.room().phase).toBe("live");
          expect(device.room().pauses?.live).toBe(true);
          expect(device.room().handoffs?.source).toBe("live");
          expect(device.room().routes?.watched.size).toBe(2);
        }
      });
    const heldBy = (device: SyncDevice): string[] =>
      device.room().handoffs?.entrusted.map((handoff) => handoff.itemId) ?? [];
    const noticesOf = (device: SyncDevice): string[] =>
      device.sync.getState().notices.map((notice) => notice.text);

    // SHR-DEC-262、264〜267：引き継いだ人の端末は、内容の変更を送る。参加日は戻す。
    // 持っていない人の変更は、今までどおり戻す。用を済ませた後は、変えられない。
    it("send the edits of whoever took the item over, and of nobody else", async () => {
      const source = items(3);
      const roomId = await openRoom(source);
      const a = deviceOf(
        "host",
        roomId,
        source,
        sharedDayHostStores(["item-0", "item-1"]),
      );
      const b = deviceOf("member", roomId, source, {});
      const c = deviceOf("third", roomId, source, {});
      await ready(a, b, c);
      await c.sync.setPause(roomId, "host", DAY);
      await wait(() => expect(b.room().handoffs?.paused).toHaveLength(1));
      await b.sync.takeOver(roomId, "host", DAY, ["item-0"]);
      await wait(() => expect(heldBy(b)).toEqual(["item-0"]));

      b.edit("item-0", { title: "正しい題", number: "21a" });
      await wait(async () => {
        expect(await itemOf(roomId, "item-0")).toMatchObject({
          title: "正しい題",
          number: "21a",
          heldFromUid: "host",
          updatedByUid: "member",
        });
        expect(a.item("item-0")).toMatchObject({
          title: "正しい題",
          number: "21a",
        });
        expect(c.item("item-0")).toMatchObject({ title: "正しい題" });
      });
      expect(b.room().attention).toEqual([]);
      expect(noticesOf(b)).not.toContain(MEMBER_CONTENT_NOTICE);

      // 監査 4番（2026-12-26）：実行・集中モードで予定数量を変えると、アプリが保護設定を
      // 上げる。数量は rules を通り、保護設定は room の値のままになる。
      b.edit("item-0", { quantity: 4, protectionLevel: "deletable" });
      await wait(async () => {
        const stored = await itemOf(roomId, "item-0");
        expect(stored).toMatchObject({ quantity: 4, updatedByUid: "member" });
        expect(stored?.protectionLevel ?? null).toBeNull();
        expect(b.fields("item-0")).toMatchObject({
          quantity: 4,
          protectionLevel: null,
        });
        expect(a.item("item-0")).toMatchObject({ quantity: 4 });
      });
      expect(b.room().attention).toEqual([]);
      expect(noticesOf(b)).not.toContain(MEMBER_CONTENT_NOTICE);

      // The day stays the room's.
      b.edit("item-0", { eventDate: "2日目" });
      await wait(() => {
        expect(b.item("item-0")).toMatchObject({ eventDate: DAY });
        expect(noticesOf(b)).toContain(MEMBER_CONTENT_NOTICE);
      });
      expect(await itemOf(roomId, "item-0")).toMatchObject({ eventDate: DAY });

      // Whoever does not hold the item changes nothing of its content.
      c.edit("item-0", { title: "持っていない人の改題" });
      await wait(() => {
        expect(c.item("item-0")).toMatchObject({ title: "正しい題" });
        expect(noticesOf(c)).toContain(MEMBER_CONTENT_NOTICE);
      });

      // An edit made with the purchase that deals with the item goes too;
      // after that the item is not the member's to change.
      b.edit("item-0", { title: "買った本の題", purchaseStatus: "Purchased" });
      await wait(async () => {
        expect(await itemOf(roomId, "item-0")).toMatchObject({
          title: "買った本の題",
          purchaseStatus: "Purchased",
        });
        expect((await handoffOf(roomId, "host", "item-0"))?.status).toBe(
          "done",
        );
        expect(heldBy(b)).toEqual([]);
      });
      expect(b.room().attention).toEqual([]);
      b.edit("item-0", { title: "後からの改題" });
      expect(b.item("item-0")).toMatchObject({ title: "後からの改題" });
      await wait(() =>
        expect(b.item("item-0")).toMatchObject({ title: "買った本の題" }),
      );
      expect(await itemOf(roomId, "item-0")).toMatchObject({
        title: "買った本の題",
      });
      expect(b.room().attention).toEqual([]);
    }, 120_000);
  });
});

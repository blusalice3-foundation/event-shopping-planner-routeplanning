/**
 * Taking over the route of a member who is marked as paused (`sharing-fs-v4`;
 * protocol 4.6, 5.12; requirements SHR-TAKE-007 to 027, as far as stage 3
 * goes), against the repository's own rules in the Firestore emulator: the
 * client's write that takes several items over at once, the steps of a
 * takeover, and sync sessions that put the items into the taker's list and
 * tidy up. Run with `npm run test:sharing-client`; without the emulator the
 * suite is skipped. Synthetic data only; no login is involved.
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
import { handoffIdOf, type HandoffStep } from "../domain/handoffs";
import { inPlaceMapCodec } from "../domain/mapCodec";
import { pauseIdOf } from "../domain/pauses";
import { SHARING_PROTOCOL_VERSION } from "../domain/roomDocuments";
import { routeDayId } from "../domain/sharedMap";
import { TAKEOVER_BATCH_LIMIT } from "../domain/takeovers";
import {
  takeoverKeptText,
  takeoverTakenBackText,
} from "../domain/takeoverTexts";
import { createFirebaseSharingApi } from "./firebaseSharingApi";
import {
  createRoom,
  issueInvite,
  joinRoom,
  type RoomServiceContext,
} from "./roomService";
import { prepareSharedContent } from "./sharingRoomActions";
import type { SharingServerApi } from "./sharingServerApi";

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

describe.skipIf(!emulatorHost)("takeovers under the real rules", () => {
  let environment: RulesTestEnvironment;
  let servers: Map<string, SharingServerApi>;
  let stops: Array<() => void>;
  let dayId = "";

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
  const stored = (roomId: string, holderUid: string, itemId: string) =>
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
  const pauseId = (memberUid: string): string => pauseIdOf(memberUid, dayId);
  const mark = (uid: string, roomId: string, memberUid: string) =>
    serverOf(uid).setPause(roomId, uid, pauseId(memberUid), memberUid, DAY);
  const unmark = (uid: string, roomId: string, memberUid: string) =>
    serverOf(uid).clearPause(roomId, uid, pauseId(memberUid));
  const takeOver = (
    uid: string,
    roomId: string,
    itemIds: string[],
    holderUid = "host",
  ) =>
    serverOf(uid).takeOverItems(roomId, uid, {
      holderUid,
      dayKey: DAY,
      pauseId: pauseId(holderUid),
      itemIds,
    });
  const step = (
    uid: string,
    roomId: string,
    holderUid: string,
    itemId: string,
    change: HandoffStep,
  ) =>
    serverOf(uid).changeHandoff(
      roomId,
      uid,
      handoffIdOf(holderUid, itemId),
      change,
    );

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

  describe("the client's writes", () => {
    // SHR-TAKE-007〜009：印がある人の分を、まとめて1回の書込で引き継ぐ。
    it("take every asked item over in one write", async () => {
      const roomId = await openRoom(items(3));
      await mark("third", roomId, "host");

      const result = await takeOver("member", roomId, ["item-0", "item-1"]);

      expect(result.outcome).toBe("written");
      for (const itemId of ["item-0", "item-1"]) {
        const record = await stored(roomId, "host", itemId);
        expect(Object.keys(record ?? {}).sort()).toEqual([
          "createdAt",
          "createdByUid",
          "dayKey",
          "holderKept",
          "holderUid",
          "itemId",
          "kind",
          "respondedByUid",
          "rowVersion",
          "status",
          "takerUid",
          "updatedAt",
        ]);
        expect(record).toMatchObject({
          itemId,
          dayKey: DAY,
          holderUid: "host",
          takerUid: "member",
          kind: "takeover",
          status: "accepted",
          createdByUid: "member",
          respondedByUid: "member",
          holderKept: false,
          rowVersion: 1,
        });
        expect(record?.createdAt).toBeInstanceOf(Timestamp);
        expect(record?.createdAt).toEqual(record?.updatedAt);
      }
      expect(await stored(roomId, "host", "item-2")).toBeUndefined();

      // Asked again, nothing is written.
      const again = await takeOver("member", roomId, ["item-0", "item-1"]);
      expect(again).toMatchObject({ outcome: "written" });
      expect((await stored(roomId, "host", "item-0"))?.rowVersion).toBe(1);
    });

    // SHR-TAKE-010、SHR-DEC-196：印が無い、または1件でも先に取られていたら、何も書かない。
    it("write nothing without a mark, or when one of the items is taken", async () => {
      const roomId = await openRoom(items(3));

      expect(await takeOver("member", roomId, ["item-0"])).toMatchObject({
        outcome: "changed",
        paused: false,
      });
      expect(await stored(roomId, "host", "item-0")).toBeUndefined();

      await mark("third", roomId, "host");
      await takeOver("third", roomId, ["item-0"]);
      const lost = await takeOver("member", roomId, ["item-0", "item-1"]);
      expect(lost).toMatchObject({ outcome: "changed", paused: true });
      if (lost.outcome !== "changed") throw new Error("not changed");
      expect(
        lost.entries.map((entry) => entry.handoff?.takerUid ?? null),
      ).toEqual(["third", null]);
      expect(await stored(roomId, "host", "item-1")).toBeUndefined();
      expect(await stored(roomId, "host", "item-0")).toMatchObject({
        takerUid: "third",
        rowVersion: 1,
      });

      // SHR-TAKE-018: no new takeover once the mark is taken off.
      await unmark("host", roomId, "host");
      expect(await takeOver("member", roomId, ["item-1"])).toMatchObject({
        outcome: "changed",
        paused: false,
      });
      expect(await stored(roomId, "host", "item-1")).toBeUndefined();
    });

    // 4.6：終わった申し出の文書での引き継ぎ、自分の「引き受ける」の切り替え、渡す申し出の受諾。
    it("use the document of an ended offer, turn an own offer to take, and accept an offer to give", async () => {
      const roomId = await openRoom(items(3));
      // item-0: an offer the third member declined.
      await serverOf("host").proposeHandoff(roomId, "host", {
        kind: "give",
        itemId: "item-0",
        dayKey: DAY,
        takerUid: "third",
      });
      await step("third", roomId, "host", "item-0", "decline");
      // item-1: the member's own open offer to take.
      await serverOf("member").proposeHandoff(roomId, "member", {
        kind: "take",
        itemId: "item-1",
        dayKey: DAY,
        holderUid: "host",
      });
      // item-2: an open offer of the host to the member.
      await serverOf("host").proposeHandoff(roomId, "host", {
        kind: "give",
        itemId: "item-2",
        dayKey: DAY,
        takerUid: "member",
      });
      await mark("third", roomId, "host");

      const result = await takeOver("member", roomId, [
        "item-0",
        "item-1",
        "item-2",
      ]);

      expect(result.outcome).toBe("written");
      expect(await stored(roomId, "host", "item-0")).toMatchObject({
        kind: "takeover",
        status: "accepted",
        takerUid: "member",
        createdByUid: "member",
        respondedByUid: "member",
        holderKept: false,
        rowVersion: 3,
      });
      expect(await stored(roomId, "host", "item-1")).toMatchObject({
        kind: "takeover",
        status: "accepted",
        takerUid: "member",
        createdByUid: "member",
        respondedByUid: "member",
        rowVersion: 2,
      });
      expect(await stored(roomId, "host", "item-2")).toMatchObject({
        kind: "give",
        status: "accepted",
        createdByUid: "host",
        respondedByUid: "member",
        rowVersion: 2,
      });
    });

    // SHR-TAKE-017、SHR-TAKE-021：本人が「残す」と記し、引き継いだ人が返し、ほかの人が引き継ぎ直す。
    it("mark a takeover as kept, give it back, and take it over again", async () => {
      const roomId = await openRoom(items(2));
      await mark("third", roomId, "host");
      await takeOver("member", roomId, ["item-0"]);

      expect(
        await step("host", roomId, "host", "item-0", "keep"),
      ).toMatchObject({ outcome: "written" });
      expect(await stored(roomId, "host", "item-0")).toMatchObject({
        status: "accepted",
        holderKept: true,
        rowVersion: 2,
      });
      // Only whoever took it over gives it back.
      expect(
        await step("third", roomId, "host", "item-0", "return"),
      ).toMatchObject({ outcome: "forbidden" });

      expect(
        await step("member", roomId, "host", "item-0", "return"),
      ).toMatchObject({ outcome: "written" });
      expect(await stored(roomId, "host", "item-0")).toMatchObject({
        kind: "takeover",
        status: "cancelled",
        respondedByUid: null,
        rowVersion: 3,
      });

      expect(await takeOver("third", roomId, ["item-0"])).toMatchObject({
        outcome: "written",
      });
      expect(await stored(roomId, "host", "item-0")).toMatchObject({
        status: "accepted",
        takerUid: "third",
        createdByUid: "third",
        respondedByUid: "third",
        holderKept: false,
        rowVersion: 4,
      });
    });

    // SHR-TAKE-018：印が外れた後も、返せる。用を済ませられる。
    it("give back and end a takeover after the mark is taken off", async () => {
      const roomId = await openRoom(items(2));
      await mark("third", roomId, "host");
      await takeOver("member", roomId, ["item-0", "item-1"]);
      await unmark("host", roomId, "host");

      expect(
        await step("member", roomId, "host", "item-0", "return"),
      ).toMatchObject({ outcome: "written" });
      expect(
        await step("member", roomId, "host", "item-1", "done"),
      ).toMatchObject({ outcome: "written" });
      expect((await stored(roomId, "host", "item-0"))?.status).toBe(
        "cancelled",
      );
      expect((await stored(roomId, "host", "item-1"))?.status).toBe("done");
    });

    // SHR-DEC-189：中断した人が受託中だったitemの、元の申し出を、引き継いだ人が済ませる。
    it("end the handoff the paused member held the item by, only after taking the item over", async () => {
      const roomId = await openRoom(items(3));
      await serverOf("third").proposeHandoff(roomId, "third", {
        kind: "give",
        itemId: "item-2",
        dayKey: DAY,
        takerUid: "host",
      });
      await step("host", roomId, "third", "item-2", "accept");
      await mark("third", roomId, "host");

      // Not before the item is taken over from whoever received it.
      await expect(
        step("member", roomId, "third", "item-2", "finish"),
      ).rejects.toMatchObject({ code: "not_authorized" });

      await takeOver("member", roomId, ["item-2"]);
      // Nor by anyone else.
      await expect(
        step("third", roomId, "third", "item-2", "finish"),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect(
        await step("member", roomId, "third", "item-2", "finish"),
      ).toMatchObject({ outcome: "written" });

      expect(await stored(roomId, "third", "item-2")).toMatchObject({
        kind: "give",
        status: "done",
        respondedByUid: "host",
        rowVersion: 3,
      });
      expect(await stored(roomId, "host", "item-2")).toMatchObject({
        kind: "takeover",
        status: "accepted",
      });
    });

    // 5.12：1回の書込は100件まで。
    it("take a hundred items over in one write, and not more", async () => {
      const source = items(TAKEOVER_BATCH_LIMIT + 1);
      const roomId = await openRoom(source);
      await mark("third", roomId, "host");
      const ids = source.map((item) => item.id);

      await expect(takeOver("member", roomId, ids)).rejects.toMatchObject({
        code: "invalid_request",
      });
      expect(await stored(roomId, "host", "item-0")).toBeUndefined();

      const result = await takeOver(
        "member",
        roomId,
        ids.slice(0, TAKEOVER_BATCH_LIMIT),
      );
      expect(result.outcome).toBe("written");
      if (result.outcome !== "written") throw new Error("not written");
      expect(result.handoffs).toHaveLength(TAKEOVER_BATCH_LIMIT);
      expect(await stored(roomId, "host", "item-99")).toMatchObject({
        kind: "takeover",
        takerUid: "member",
      });
      expect(await stored(roomId, "host", "item-100")).toBeUndefined();
    }, 60_000);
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
    const listOf = (device: SyncDevice): readonly string[] =>
      device.source().executeModeItems[DAY] ?? [];
    /** Connected, with the marks, the handoffs and every other route. */
    const ready = (...devices: SyncDevice[]) =>
      wait(() => {
        for (const device of devices) {
          expect(device.room().phase).toBe("live");
          expect(device.room().pauses?.live).toBe(true);
          expect(device.room().handoffs?.source).toBe("live");
          expect(device.room().routes?.watched.size).toBe(2);
        }
      });
    const textsOf = (device: SyncDevice, roomId: string): string[] =>
      device.sync
        .getState()
        .notices.filter((notice) => notice.roomId === roomId)
        .map((notice) => notice.text);
    const routeOf = async (roomId: string, uid: string) =>
      (await read(`sharingRooms/${roomId}/members/${uid}/routes/${dayId}`))
        ?.itemIds;
    const three = async (source: ShoppingItem[], memberList: string[] = []) => {
      const roomId = await openRoom(source);
      const a = deviceOf(
        "host",
        roomId,
        source,
        sharedDayHostStores(["item-0", "item-1"]),
      );
      const b = deviceOf("member", roomId, source, {
        executeModeItems: { [DAY]: memberList },
      });
      const c = deviceOf("third", roomId, source, {});
      await ready(a, b, c);
      return { roomId, a, b, c };
    };

    // SHR-TAKE-007〜012、022：引き継いだ分が、引き継いだ人の実行列へ入り、ほかの人へ通知され、
    // 持ち主の実行列は変わらない。誰が買っても用が済み、返すと、実行列から外れる。
    it("put what was taken over into the taker's list, tell of it, end it and give it back", async () => {
      const { roomId, a, b, c } = await three(items(3), ["item-2"]);

      await c.sync.setPause(roomId, "host", DAY);
      await wait(() => {
        for (const device of [a, b, c])
          expect(device.room().handoffs?.paused).toEqual([
            { memberUid: "host", dayKey: DAY, left: 2, untaken: 2 },
          ]);
      });

      const outcome = await b.sync.takeOver(roomId, "host", DAY, [
        "item-0",
        "item-1",
      ]);
      expect(outcome.changed).toBeNull();
      expect(outcome.taken).toHaveLength(2);

      await wait(async () => {
        expect(listOf(b)).toEqual(["item-2", "item-0", "item-1"]);
        expect(await routeOf(roomId, "member")).toEqual([
          "item-2",
          "item-0",
          "item-1",
        ]);
        expect(textsOf(c, roomId)).toContain(
          `めんばーさんが、ほすとさんの${DAY}の残り2件を引き継ぎました。これで、全部引き継がれました。`,
        );
        expect(textsOf(a, roomId)).toContain(
          `めんばーさんが、あなたの${DAY}の残り2件を引き継ぎました。これで、全部引き継がれました。`,
        );
        for (const device of [a, b, c])
          expect(device.room().handoffs?.paused).toEqual([
            { memberUid: "host", dayKey: DAY, left: 2, untaken: 0 },
          ]);
      });
      // The holder's list stays: the holder is asked once back.
      expect(listOf(a)).toEqual(["item-0", "item-1"]);
      expect(await routeOf(roomId, "host")).toEqual(["item-0", "item-1"]);
      expect(
        b.room().handoffs?.entrusted.map((handoff) => handoff.itemId),
      ).toEqual(["item-0", "item-1"]);
      // Whoever took them over: kept in the panel, not said on the screen
      // (SHR-DEC-241).
      expect(
        b.sync
          .getState()
          .notices.filter((notice) => notice.text.includes("引き継ぎました")),
      ).toMatchObject([
        {
          roomId,
          announce: false,
          own: true,
          text: `あなたが、ほすとさんの${DAY}の残り2件を引き継ぎました。これで、全部引き継がれました。`,
        },
      ]);

      // SHR-DEC-197: the holder buys one of them; the takeover ends.
      a.edit("item-0", { purchaseStatus: "Purchased" });
      await wait(async () => {
        expect((await stored(roomId, "host", "item-0"))?.status).toBe("done");
        expect(
          b.room().handoffs?.entrusted.map((handoff) => handoff.itemId),
        ).toEqual(["item-1"]);
      });
      expect(listOf(b)).toEqual(["item-2", "item-0", "item-1"]);

      // SHR-TAKE-021: given back, it leaves the taker's list and is left.
      const back = await b.sync.giveBackTakeovers(roomId, [
        handoffIdOf("host", "item-1"),
      ]);
      expect(back.failed).toEqual([]);
      await wait(async () => {
        expect(await stored(roomId, "host", "item-1")).toMatchObject({
          status: "cancelled",
          rowVersion: 2,
        });
        expect(listOf(b)).toEqual(["item-2", "item-0"]);
        expect(await routeOf(roomId, "member")).toEqual(["item-2", "item-0"]);
        expect(c.room().handoffs?.paused).toEqual([
          { memberUid: "host", dayKey: DAY, left: 1, untaken: 1 },
        ]);
        expect(textsOf(c, roomId)).toContain(
          `めんばーさんが、ほすとさんの${DAY}の分を1件返しました。ほすとさんの、引き継がれていない残りは、1件です。`,
        );
      });
    }, 90_000);

    // SHR-TAKE-020、021：持ち主の端末は、引き継がれた分を尋ねる対象として示す。「残す」は記録に残り、
    // 引き継いだ人へ通知される。「外す」は、serverの記録を変えない。印が外れた後に返された分は、
    // 持ち主の実行列へ入り直す。
    it("ask the holder about what was taken over, keep or release it, and take back what is given back", async () => {
      const { roomId, a, b, c } = await three(items(3));
      const idOf = (itemId: string) => handoffIdOf("host", itemId);
      const asked = (device: SyncDevice) =>
        device.room().handoffs?.unanswered.map((handoff) => handoff.itemId);

      await c.sync.setPause(roomId, "host", DAY);
      await wait(() => {
        expect(b.room().handoffs?.paused).toHaveLength(1);
      });
      await b.sync.takeOver(roomId, "host", DAY, ["item-0", "item-1"]);
      await wait(() => {
        expect(asked(a)).toEqual(["item-0", "item-1"]);
      });
      // Only the holder is asked.
      expect(asked(b)).toEqual([]);
      expect(asked(c)).toEqual([]);

      // "全部残す" for the one: the record says so, and the taker is told.
      expect(
        await a.sync.answerTakenOver(roomId, [idOf("item-0")], "keep"),
      ).toEqual({ answered: [idOf("item-0")], later: [] });
      await wait(async () => {
        expect(await stored(roomId, "host", "item-0")).toMatchObject({
          status: "accepted",
          holderKept: true,
        });
        expect(asked(a)).toEqual(["item-1"]);
        expect(textsOf(b, roomId)).toContain(takeoverKeptText("ほすとさん", 1));
      });
      expect(listOf(a)).toEqual(["item-0", "item-1"]);

      // "全部外す" for the other: it leaves the holder's list and route; the
      // record on the server stays as it is.
      expect(
        await a.sync.answerTakenOver(roomId, [idOf("item-1")], "release"),
      ).toEqual({ answered: [idOf("item-1")], later: [] });
      await wait(async () => {
        expect(listOf(a)).toEqual(["item-0"]);
        expect(await routeOf(roomId, "host")).toEqual(["item-0"]);
        expect(asked(a)).toEqual([]);
      });
      expect(await stored(roomId, "host", "item-1")).toMatchObject({
        status: "accepted",
        holderKept: false,
        rowVersion: 1,
      });

      // The holder is back; what the taker gives back then comes into the
      // holder's list again, and the holder is told.
      await a.sync.clearPause(roomId, "host", DAY);
      await wait(() => {
        expect(b.room().handoffs?.paused).toEqual([]);
      });
      const back = await b.sync.giveBackTakeovers(roomId, [idOf("item-1")]);
      expect(back.failed).toEqual([]);
      await wait(async () => {
        expect(listOf(a)).toEqual(["item-0", "item-1"]);
        expect(await routeOf(roomId, "host")).toEqual(["item-0", "item-1"]);
        expect(textsOf(a, roomId)).toContain(takeoverTakenBackText(1));
        // The one that was not given back stays with the taker.
        expect(listOf(b)).toEqual(["item-0"]);
      });
    }, 90_000);

    // SHR-DEC-196：2つの端末が同時に引き継いでも、取れるのは1つ。負けた端末は、実行列を変えない。
    it("let one of two devices take an item over at once", async () => {
      const { roomId, a, b, c } = await three(items(2));
      await a.sync.setPause(roomId, "host", DAY);
      await wait(() => {
        for (const device of [b, c])
          expect(device.room().handoffs?.paused).toHaveLength(1);
      });

      const [first, second] = await Promise.all([
        b.sync.takeOver(roomId, "host", DAY, ["item-0"]),
        c.sync.takeOver(roomId, "host", DAY, ["item-0"]),
      ]);

      expect([first.taken.length, second.taken.length].sort()).toEqual([0, 1]);
      const [winner, loser] = first.taken.length ? [b, c] : [c, b];
      const lost = first.taken.length ? second : first;
      expect(lost).toEqual({
        taken: [],
        changed: { paused: true },
        placed: false,
        ordered: false,
      });
      await wait(() => expect(listOf(winner)).toEqual(["item-0"]));
      expect(listOf(loser)).toEqual([]);
      expect(loser.handoffMoves).toEqual([]);
      expect(await stored(roomId, "host", "item-0")).toMatchObject({
        takerUid: winner === b ? "member" : "third",
        rowVersion: 1,
      });
    }, 60_000);

    // SHR-DEC-198：返事待ちの「引き受ける」は、印を知った申し出人の端末が、引き継ぎにする。
    it("turn an open offer to take into a takeover once the holder is marked", async () => {
      const { roomId, a, b, c } = await three(items(2));
      // An offer to take is made from what this device knows of the
      // holder's list: the holder's route has to have arrived.
      await wait(() =>
        expect(b.room().routes?.watched.get("host")?.[0]?.itemIds).toEqual([
          "item-0",
          "item-1",
        ]),
      );
      await b.sync.proposeHandoff(roomId, {
        kind: "take",
        itemId: "item-0",
        dayKey: DAY,
        holderUid: "host",
      });
      await wait(() => {
        expect(a.room().handoffs?.incoming).toHaveLength(1);
        expect(listOf(b)).toEqual(["item-0"]);
      });

      await c.sync.setPause(roomId, "host", DAY);

      await wait(async () => {
        expect(await stored(roomId, "host", "item-0")).toMatchObject({
          kind: "takeover",
          status: "accepted",
          takerUid: "member",
          respondedByUid: "member",
          rowVersion: 2,
        });
        expect(a.room().handoffs?.incoming).toEqual([]);
        expect(
          b.room().handoffs?.entrusted.map((handoff) => handoff.itemId),
        ).toEqual(["item-0"]);
      });
      expect(listOf(b)).toEqual(["item-0"]);
      expect(listOf(a)).toEqual(["item-0", "item-1"]);
    }, 60_000);

    // SHR-DEC-189：中断した人が受けていたitemを引き継ぐと、元の申し出を、引き継いだ人の端末が済ませる。
    it("end the handoff the paused member had received the item by", async () => {
      const source = items(3);
      const roomId = await openRoom(source);
      const a = deviceOf(
        "host",
        roomId,
        source,
        sharedDayHostStores(["item-0", "item-1"]),
      );
      const b = deviceOf("member", roomId, source, {});
      const c = deviceOf("third", roomId, source, {
        executeModeItems: { [DAY]: ["item-2"] },
      });
      await ready(a, b, c);
      await c.sync.proposeHandoff(roomId, {
        kind: "give",
        itemId: "item-2",
        dayKey: DAY,
        takerUid: "host",
      });
      await wait(() => expect(a.room().handoffs?.incoming).toHaveLength(1));
      await a.sync.answerHandoff(
        roomId,
        handoffIdOf("third", "item-2"),
        "accept",
      );
      await wait(() => {
        expect(listOf(a)).toEqual(["item-0", "item-1", "item-2"]);
        expect(listOf(c)).toEqual([]);
      });
      await c.sync.setPause(roomId, "host", DAY);
      await wait(() =>
        expect(b.room().handoffs?.paused).toEqual([
          { memberUid: "host", dayKey: DAY, left: 3, untaken: 3 },
        ]),
      );

      await b.sync.takeOver(roomId, "host", DAY, ["item-2"]);

      await wait(async () => {
        expect(await stored(roomId, "third", "item-2")).toMatchObject({
          kind: "give",
          status: "done",
        });
        expect(await stored(roomId, "host", "item-2")).toMatchObject({
          kind: "takeover",
          status: "accepted",
          takerUid: "member",
        });
        expect(a.room().handoffs?.entrusted).toEqual([]);
      });
      expect(listOf(b)).toEqual(["item-2"]);
    }, 60_000);
  });
});

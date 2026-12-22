/**
 * The handoffs of items between the members of a room (`sharing-fs-v3`;
 * protocol 3.13, 4.5, 5.11; requirements SHR-HAND-001 to 018), against the
 * repository's own rules in the Firestore emulator: the client's writes of
 * an offer and of every step, who may delete a handoff, two accounts that
 * accept the same offer at once, and sync sessions that follow the handoffs.
 * What happens to the handoffs when a member leaves, is taken out or the
 * room ends belongs to a later stage (plan 11.3, stage 10).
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
import {
  handoffIdOf,
  type HandoffDocument,
  type HandoffOffer,
} from "../domain/handoffs";
import { inPlaceMapCodec } from "../domain/mapCodec";
import { SHARING_PROTOCOL_VERSION } from "../domain/roomDocuments";
import { routeDayId } from "../domain/sharedMap";
import { createFirebaseSharingApi } from "./firebaseSharingApi";
import {
  createRoom,
  issueInvite,
  joinRoom,
  type RoomServiceContext,
} from "./roomService";
import { prepareSharedContent } from "./sharingRoomActions";
import type { HandoffEntry, SharingServerApi } from "./sharingServerApi";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
const EVENT = "夏の即売会";
const DAY = SHARED_DAY;

const items = (count: number): ShoppingItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    circle: `サークル${index}`,
    eventDate: DAY,
    block: "あ",
    number: `0${index + 1}a`,
    title: `新刊${index}`,
    price: 500,
    purchaseStatus: "None",
    quantity: 1,
    remarks: "",
  }));
const give = (
  itemId: string,
  takerUid: string | null = "member",
): HandoffOffer => ({ kind: "give", itemId, dayKey: DAY, takerUid });
const ID_0 = handoffIdOf("host", "item-0");

describe.skipIf(!emulatorHost)("handoffs under the real rules", () => {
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
  const stored = (roomId: string, handoffId: string) =>
    read(`sharingRooms/${roomId}/handoffs/${handoffId}`);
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
  const propose = (uid: string, roomId: string, offer: HandoffOffer) =>
    serverOf(uid).proposeHandoff(roomId, uid, offer);
  const step = (
    uid: string,
    roomId: string,
    handoffId: string,
    change: "accept" | "decline" | "cancel" | "done",
  ) => serverOf(uid).changeHandoff(roomId, uid, handoffId, change);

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

  describe("the client's writes", () => {
    // SHR-HAND-001〜004：申し出の作成、受諾、用を済ませる、が、実物のrulesを通る。
    it("create an offer, accept it and mark it as dealt with", async () => {
      const roomId = await openRoom(items(2));

      const created = await propose("host", roomId, give("item-0"));
      expect(created).toMatchObject({
        outcome: "written",
        handoff: { handoffId: ID_0, status: "open", rowVersion: 1 },
      });
      const first = await stored(roomId, ID_0);
      expect(first).toMatchObject({
        itemId: "item-0",
        dayKey: DAY,
        holderUid: "host",
        takerUid: "member",
        kind: "give",
        status: "open",
        createdByUid: "host",
        respondedByUid: null,
        holderKept: false,
        rowVersion: 1,
      });
      expect(Object.keys(first ?? {}).sort()).toEqual([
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
      expect(first?.createdAt).toBeInstanceOf(Timestamp);

      // Not for the third member to answer: nothing is sent.
      expect(await step("third", roomId, ID_0, "accept")).toMatchObject({
        outcome: "forbidden",
      });
      expect(await step("member", roomId, ID_0, "accept")).toMatchObject({
        outcome: "written",
        handoff: {
          status: "accepted",
          respondedByUid: "member",
          rowVersion: 2,
        },
      });
      expect(await step("member", roomId, ID_0, "done")).toMatchObject({
        outcome: "written",
        handoff: { status: "done", rowVersion: 3 },
      });
      const last = await stored(roomId, ID_0);
      expect(last).toMatchObject({
        status: "done",
        respondedByUid: "member",
        rowVersion: 3,
      });
      // The offer's own time stays; the time of the last change moves on.
      expect((last?.createdAt as Timestamp).toMillis()).toBe(
        (first?.createdAt as Timestamp).toMillis(),
      );
      // Every member of the room reads the handoffs.
      const read: HandoffEntry[] = await serverOf("third").listHandoffs(roomId);
      expect(read).toHaveLength(1);
      expect(read[0].handoff).toMatchObject({
        handoffId: ID_0,
        status: "done",
        createdAt: (first?.createdAt as Timestamp).toMillis(),
      });
      expect(
        (await serverOf("member").getHandoff(roomId, ID_0)).handoff?.status,
      ).toBe("done");
      expect(
        (await serverOf("member").getHandoff(roomId, "host_absent")).handoff,
      ).toBeNull();
    });

    // 4.5：断られた／取り消された申し出の文書は、次の申し出で開き直す（種類が変わってもよい）。
    it("open the document of an ended offer again, also as an offer to take", async () => {
      const roomId = await openRoom(items(2));
      await propose("host", roomId, give("item-0"));
      expect(await step("member", roomId, ID_0, "decline")).toMatchObject({
        outcome: "written",
        handoff: { status: "declined", rowVersion: 2 },
      });

      const again = await propose("third", roomId, {
        kind: "take",
        itemId: "item-0",
        dayKey: DAY,
        holderUid: "host",
      });
      expect(again).toMatchObject({
        outcome: "written",
        handoff: { status: "open", rowVersion: 3 },
      });
      expect(await stored(roomId, ID_0)).toMatchObject({
        kind: "take",
        status: "open",
        takerUid: "third",
        createdByUid: "third",
        respondedByUid: null,
        rowVersion: 3,
      });
      // While it is open, no other offer for the same holder and item.
      expect(await propose("host", roomId, give("item-0"))).toMatchObject({
        outcome: "settled",
        handoff: { status: "open", createdByUid: "third" },
      });

      expect(await step("host", roomId, ID_0, "cancel")).toMatchObject({
        outcome: "forbidden",
      });
      expect(await step("third", roomId, ID_0, "cancel")).toMatchObject({
        outcome: "written",
        handoff: { status: "cancelled", rowVersion: 4 },
      });
      // An offer to take, accepted by the holder and dealt with by the taker.
      await propose("member", roomId, {
        kind: "take",
        itemId: "item-0",
        dayKey: DAY,
        holderUid: "host",
      });
      expect(await step("host", roomId, ID_0, "accept")).toMatchObject({
        outcome: "written",
        handoff: { status: "accepted", respondedByUid: "host", rowVersion: 6 },
      });
      expect(await step("member", roomId, ID_0, "done")).toMatchObject({
        outcome: "written",
        handoff: { status: "done", rowVersion: 7 },
      });
    });

    // SHR-DEC-065：相手は、その時点のroomのmemberでなければならない。rulesが断る。
    it("are refused by the rules for an offer to someone who is no member", async () => {
      const roomId = await openRoom(items(1));
      await expect(
        propose("host", roomId, give("item-0", "stranger")),
      ).rejects.toMatchObject({ code: "not_authorized" });
      await expect(
        propose("stranger", roomId, {
          kind: "take",
          itemId: "item-0",
          dayKey: DAY,
          holderUid: "host",
        }),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect(await stored(roomId, ID_0)).toBeUndefined();
    });

    // 3.13：削除できるのは、hostと、その申し出の当事者。
    it("delete a handoff as a party of it or as the host, and not otherwise", async () => {
      const roomId = await openRoom(items(2));
      await propose("host", roomId, give("item-0"));
      await expect(
        serverOf("third").deleteHandoffs(roomId, [ID_0]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect(await stored(roomId, ID_0)).toBeDefined();
      await serverOf("member").deleteHandoffs(roomId, [ID_0]);
      expect(await stored(roomId, ID_0)).toBeUndefined();

      // A handoff the host is no party of.
      const other = handoffIdOf("member", "item-1");
      await propose("member", roomId, give("item-1", "third"));
      await serverOf("host").deleteHandoffs(roomId, [other]);
      expect(await stored(roomId, other)).toBeUndefined();
    });

    // SHR-HAND-012：「誰でも」の申し出を2人が同時に受けても、成立するのは1人。
    it("let one of two accounts accept an offer to anyone", async () => {
      const roomId = await openRoom(items(1));
      await propose("host", roomId, give("item-0", null));

      const results = await Promise.allSettled([
        step("member", roomId, ID_0, "accept"),
        step("third", roomId, ID_0, "accept"),
      ]);

      const won = results.filter(
        (result) =>
          result.status === "fulfilled" && result.value.outcome === "written",
      );
      expect(won).toHaveLength(1);
      const now = await stored(roomId, ID_0);
      expect(now).toMatchObject({
        status: "accepted",
        takerUid: null,
        rowVersion: 2,
      });
      expect(["member", "third"]).toContain(now?.respondedByUid);
      // Whoever lost learns it from the document.
      const loser = now?.respondedByUid === "member" ? "third" : "member";
      expect(await step(loser, roomId, ID_0, "accept")).toMatchObject({
        outcome: "settled",
        handoff: { status: "accepted", respondedByUid: now?.respondedByUid },
      });
    });

    it("hand the handoffs of a room to a listener", async () => {
      const roomId = await openRoom(items(1));
      const seen: HandoffEntry[][] = [];
      stops.push(
        serverOf("third").watchHandoffs(roomId, {
          next: (entries) => seen.push(entries),
          error: () => {},
        }),
      );
      await propose("host", roomId, give("item-0"));
      await vi.waitFor(
        () =>
          expect(seen.at(-1)?.[0]?.handoff).toMatchObject({
            handoffId: ID_0,
            status: "open",
          }),
        { timeout: 15_000, interval: 50 },
      );
      expect(typeof seen.at(-1)?.[0]?.handoff?.createdAt).toBe("number");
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
    const listOf = (device: SyncDevice): readonly string[] =>
      device.source().executeModeItems[DAY] ?? [];
    const idsOf = (handoffs: readonly HandoffDocument[] | undefined) =>
      (handoffs ?? []).map((handoff) => handoff.handoffId);
    /** Connected, with the day's settings and every other member's route. */
    const ready = (...devices: SyncDevice[]) =>
      wait(() => {
        for (const device of devices) {
          expect(device.room().phase).toBe("live");
          expect(device.room().handoffs?.source).toBe("live");
          expect(device.room().routes?.watched.size).toBe(2);
        }
      });
    const routeOf = async (roomId: string, uid: string) =>
      (
        await read(
          `sharingRooms/${roomId}/members/${uid}/routes/${await routeDayId(DAY)}`,
        )
      )?.itemIds;

    // SHR-HAND-001〜007：渡す申し出が成立すると、受けた端末の実行列へ入り、渡した端末の実行列から外れる。
    it("move an item from the holder's list to the list of whoever accepted", async () => {
      const source = items(3);
      const roomId = await openRoom(source);
      const a = deviceOf(
        "host",
        roomId,
        source,
        sharedDayHostStores(["item-0", "item-1"]),
      );
      const b = deviceOf("member", roomId, source, {
        executeModeItems: { [DAY]: ["item-2"] },
      });
      const c = deviceOf("third", roomId, source, {});
      await ready(a, b, c);

      await a.sync.proposeHandoff(roomId, give("item-0"));
      await wait(() => {
        expect(idsOf(b.room().handoffs?.incoming)).toEqual([ID_0]);
        expect(idsOf(a.room().handoffs?.outgoing)).toEqual([ID_0]);
        expect(c.room().handoffs?.openByItem.has("item-0")).toBe(true);
      });

      await b.sync.answerHandoff(roomId, ID_0, "accept");
      await wait(async () => {
        expect(listOf(b)).toEqual(["item-2", "item-0"]);
        expect(listOf(a)).toEqual(["item-1"]);
        expect(idsOf(b.room().handoffs?.entrusted)).toEqual([ID_0]);
        // Each side sends its own route; nobody writes another's.
        expect(await routeOf(roomId, "member")).toEqual(["item-2", "item-0"]);
        expect(await routeOf(roomId, "host")).toEqual(["item-1"]);
      });
      // The item's own document is not touched.
      expect(
        (await read(`sharingRooms/${roomId}/items/item-0`))?.rowVersion,
      ).toBe(1);

      await b.sync.answerHandoff(roomId, ID_0, "done");
      await wait(() => expect(b.room().handoffs?.entrusted).toEqual([]));
      expect((await stored(roomId, ID_0))?.status).toBe("done");
      expect(listOf(b)).toEqual(["item-2", "item-0"]);
      expect(a.handoffMoves).toHaveLength(1);
      expect(b.handoffMoves).toHaveLength(1);
    }, 60_000);

    // SHR-HAND-012：2つの端末が同時に受けても、成立するのは1つ。負けた端末は、実行列を変えない。
    it("give an offer to anyone to one of two devices that accept at once", async () => {
      const source = items(2);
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
      await a.sync.proposeHandoff(roomId, give("item-0", null));
      await wait(() => {
        expect(idsOf(b.room().handoffs?.incoming)).toEqual([ID_0]);
        expect(idsOf(c.room().handoffs?.incoming)).toEqual([ID_0]);
      });

      const [first, second] = await Promise.allSettled([
        b.sync.answerHandoff(roomId, ID_0, "accept"),
        c.sync.answerHandoff(roomId, ID_0, "accept"),
      ]);

      const failed = [first, second].filter(
        (result) => result.status === "rejected",
      );
      expect(failed).toHaveLength(1);
      expect((failed[0] as PromiseRejectedResult).reason).toMatchObject({
        code: "handoff_already_settled",
      });
      const winner = first.status === "fulfilled" ? b : c;
      const loser = winner === b ? c : b;
      await wait(() => {
        expect(listOf(winner)).toEqual(["item-0"]);
        expect(listOf(a)).toEqual(["item-1"]);
        expect(loser.room().handoffs?.incoming).toEqual([]);
      });
      expect(listOf(loser)).toEqual([]);
      expect(loser.handoffMoves).toEqual([]);
      expect((await stored(roomId, ID_0))?.rowVersion).toBe(2);
    }, 60_000);

    // 5.11：対象のitemが削除された申し出は、当事者の端末が削除する。
    it("delete the offer of an item that was deleted", async () => {
      const source = items(2);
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
      await a.sync.proposeHandoff(roomId, give("item-0"));
      await wait(() =>
        expect(idsOf(b.room().handoffs?.incoming)).toEqual([ID_0]),
      );

      a.remove("item-0");

      await wait(async () => {
        expect(await stored(roomId, ID_0)).toBeUndefined();
        expect(b.room().handoffs?.incoming).toEqual([]);
        expect(c.room().handoffs?.openByItem.size).toBe(0);
      });
    }, 60_000);
  });
});

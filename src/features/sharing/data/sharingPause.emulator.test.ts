/**
 * The pause marks of the members of a room (`sharing-fs-v4`; protocol 3.14,
 * 5.12; requirements SHR-TAKE-001 to 006), against the repository's own
 * rules in the Firestore emulator: the client's writes that set a mark, take
 * it off and set it again, who may delete a mark, and sync sessions that
 * follow the marks. What happens to the marks when a member leaves, is taken
 * out or the room ends belongs to a later stage (plan 11, stage 7).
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
import { inPlaceMapCodec } from "../domain/mapCodec";
import { pauseIdOf } from "../domain/pauses";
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
import type { PauseEntry, SharingServerApi } from "./sharingServerApi";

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

describe.skipIf(!emulatorHost)("pause marks under the real rules", () => {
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
  const idOf = (memberUid: string): string => pauseIdOf(memberUid, dayId);
  const stored = (roomId: string, memberUid: string) =>
    read(`sharingRooms/${roomId}/pauses/${idOf(memberUid)}`);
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
  const set = (uid: string, roomId: string, memberUid: string, day = DAY) =>
    serverOf(uid).setPause(roomId, uid, idOf(memberUid), memberUid, day);
  const clear = (uid: string, roomId: string, memberUid: string) =>
    serverOf(uid).clearPause(roomId, uid, idOf(memberUid));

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
    // SHR-TAKE-001〜004：印を付ける、外す、付け直す、が、実物のrulesを通る。
    it("set a mark, take it off and set it again", async () => {
      const roomId = await openRoom(items(2));

      const created = await set("member", roomId, "host");
      expect(created).toMatchObject({
        outcome: "written",
        pause: {
          pauseId: idOf("host"),
          memberUid: "host",
          dayKey: DAY,
          setByUid: "member",
          clearedByUid: null,
        },
      });
      const first = await stored(roomId, "host");
      expect(Object.keys(first ?? {}).sort()).toEqual([
        "clearedAt",
        "clearedByUid",
        "createdAt",
        "dayKey",
        "memberUid",
        "setByUid",
      ]);
      expect(first).toMatchObject({
        memberUid: "host",
        dayKey: DAY,
        setByUid: "member",
        clearedByUid: null,
        clearedAt: null,
      });
      expect(first?.createdAt).toBeInstanceOf(Timestamp);

      // While it stands nothing is written: whoever set it first stays named.
      expect(await set("third", roomId, "host")).toMatchObject({
        outcome: "same-state",
        pause: { setByUid: "member" },
      });
      expect(await stored(roomId, "host")).toEqual(first);

      // SHR-TAKE-003: whoever takes it off is named.
      expect(await clear("third", roomId, "host")).toMatchObject({
        outcome: "written",
        pause: { clearedByUid: "third" },
      });
      const cleared = await stored(roomId, "host");
      expect(cleared).toMatchObject({
        setByUid: "member",
        clearedByUid: "third",
        createdAt: first?.createdAt,
      });
      expect(cleared?.clearedAt).toBeInstanceOf(Timestamp);
      expect(await clear("member", roomId, "host")).toMatchObject({
        outcome: "same-state",
      });
      expect(await stored(roomId, "host")).toEqual(cleared);

      // Set again in the same document, by someone else.
      expect(await set("host", roomId, "host")).toMatchObject({
        outcome: "written",
        pause: { setByUid: "host", clearedByUid: null },
      });
      expect(await stored(roomId, "host")).toMatchObject({
        setByUid: "host",
        clearedByUid: null,
        clearedAt: null,
      });
    });

    it("leave nothing to take off where there is no mark", async () => {
      const roomId = await openRoom(items(1));
      expect(await clear("member", roomId, "host")).toEqual({
        outcome: "same-state",
        pause: null,
      });
      expect(await stored(roomId, "host")).toBeUndefined();
    });

    // 3.14：印を付けられるのは、roomのmemberへ、共有している日についてだけ。
    it("are refused by the rules for someone who is no member, and for a day the room does not share", async () => {
      const roomId = await openRoom(items(1));
      await expect(set("host", roomId, "stranger")).rejects.toMatchObject({
        code: "not_authorized",
      });
      await expect(set("stranger", roomId, "host")).rejects.toMatchObject({
        code: "not_authorized",
      });
      const other = "9日目";
      await expect(
        serverOf("member").setPause(
          roomId,
          "member",
          pauseIdOf("host", await routeDayId(other)),
          "host",
          other,
        ),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect(await serverOf("host").listPauses(roomId)).toEqual([]);
    });

    // 3.14：削除（片付け）ができるのは、hostと、印の付いた本人。
    it("delete a mark as the marked member or as the host, and not otherwise", async () => {
      const roomId = await openRoom(items(1));
      await set("host", roomId, "member");
      await expect(
        serverOf("third").deletePauses(roomId, [idOf("member")]),
      ).rejects.toMatchObject({ code: "not_authorized" });
      expect(await stored(roomId, "member")).toBeDefined();
      await serverOf("member").deletePauses(roomId, [idOf("member")]);
      expect(await stored(roomId, "member")).toBeUndefined();

      await set("member", roomId, "third");
      await serverOf("host").deletePauses(roomId, [idOf("third")]);
      expect(await stored(roomId, "third")).toBeUndefined();
    });

    it("hand the marks of a room to a listener", async () => {
      const roomId = await openRoom(items(1));
      const seen: PauseEntry[][] = [];
      stops.push(
        serverOf("third").watchPauses(roomId, {
          next: (entries) => seen.push(entries),
          error: () => {},
        }),
      );
      await set("member", roomId, "host");
      await vi.waitFor(
        () =>
          expect(seen.at(-1)?.[0]?.pause).toMatchObject({
            pauseId: idOf("host"),
            setByUid: "member",
            clearedByUid: null,
          }),
        { timeout: 15_000, interval: 50 },
      );
      expect(typeof seen.at(-1)?.[0]?.pause?.createdAt).toBe("number");
      expect(await serverOf("host").listPauses(roomId)).toMatchObject([
        { pauseId: idOf("host"), pause: { memberUid: "host" } },
      ]);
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
    /** Connected, with the marks and every other member's route. */
    const ready = (...devices: SyncDevice[]) =>
      wait(() => {
        for (const device of devices) {
          expect(device.room().phase).toBe("live");
          expect(device.room().pauses?.live).toBe(true);
          expect(device.room().routes?.watched.size).toBe(2);
        }
      });
    const daysOf = (device: SyncDevice, uid: string): string[] =>
      (device.room().pauses?.byMember.get(uid) ?? []).map(
        (pause) => pause.dayKey,
      );
    const textsOf = (device: SyncDevice, roomId: string): string[] =>
      device.sync
        .getState()
        .notices.filter((notice) => notice.roomId === roomId)
        .map((notice) => notice.text);

    // SHR-TAKE-001〜005：付けた印が全員の端末に出て、付いた本人と、ほかの人に通知され、
    // 中断した人の分は候補列のfilterで隠れなくなる。外すと、元へ戻る。
    it("show a mark on every device, tell of it, and stop hiding the member's items", async () => {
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
      await wait(() =>
        expect([...(c.room().placements?.hideable ?? [])].sort()).toEqual([
          "item-0",
          "item-1",
          "item-2",
        ]),
      );

      await b.sync.setPause(roomId, "host", DAY);
      await wait(() => {
        for (const device of [a, b, c])
          expect(daysOf(device, "host")).toEqual([DAY]);
        expect(textsOf(a, roomId)).toEqual([
          `めんばーさんが、あなたを${DAY}の中断にしました。戻ったら、「中断を外す」を押してください。`,
        ]);
        expect(textsOf(c, roomId)).toEqual([
          `めんばーさんが、ほすとさんを${DAY}の中断にしました。残りを引き継げます。`,
        ]);
        // SHR-DEC-184: what the paused member holds is not hidden.
        expect([...(c.room().placements?.hideable ?? [])]).toEqual(["item-2"]);
        expect(c.room().placements?.byItem.get("item-0")).toMatchObject([
          { uid: "host", paused: true },
        ]);
      });
      // Whoever set it: kept in the panel, not said on the screen
      // (SHR-DEC-241).
      await wait(() => {
        expect(
          b.sync
            .getState()
            .notices.filter((notice) => notice.roomId === roomId),
        ).toMatchObject([
          {
            announce: false,
            own: true,
            text: `あなたが、ほすとさんを${DAY}の中断にしました。`,
          },
        ]);
      });
      // The marked member's notice carries the day (SHR-DEC-235).
      expect(
        a.sync.getState().notices.filter((notice) => notice.roomId === roomId),
      ).toMatchObject([{ announce: true, pauseDayKey: DAY }]);
      expect(await stored(roomId, "host")).toMatchObject({
        setByUid: "member",
        clearedByUid: null,
      });

      await a.sync.clearPause(roomId, "host", DAY);
      await wait(() => {
        for (const device of [a, b, c])
          expect(daysOf(device, "host")).toEqual([]);
        // After its own step, kept in the panel.
        expect(textsOf(b, roomId)).toEqual([
          `あなたが、ほすとさんを${DAY}の中断にしました。`,
          `ほすとさんが、${DAY}の中断を外しました。`,
        ]);
        // Whoever took it off: kept in the panel as well.
        expect(textsOf(a, roomId).at(-1)).toBe(
          `あなたが、${DAY}の中断を外しました。`,
        );
        expect([...(c.room().placements?.hideable ?? [])].sort()).toEqual([
          "item-0",
          "item-1",
          "item-2",
        ]);
      });
      expect(await stored(roomId, "host")).toMatchObject({
        clearedByUid: "host",
      });
    }, 60_000);

    // 2つの端末が同時に印を付けても、文書は1つで、先に付けた人の名前が残る。
    it("keep one mark when two devices set it at once", async () => {
      const source = items(1);
      const roomId = await openRoom(source);
      const b = deviceOf("member", roomId, source, {});
      const c = deviceOf("third", roomId, source, {});
      await ready(b, c);

      const results = await Promise.allSettled([
        b.sync.setPause(roomId, "host", DAY),
        c.sync.setPause(roomId, "host", DAY),
      ]);

      // At least one went through; the other went through as well, or was
      // told that the mark changed meanwhile.
      expect(results.some((result) => result.status === "fulfilled")).toBe(
        true,
      );
      const mark = await stored(roomId, "host");
      expect(mark).toMatchObject({ memberUid: "host", clearedByUid: null });
      expect(["member", "third"]).toContain(mark?.setByUid);
      await wait(() => {
        for (const device of [b, c])
          expect(daysOf(device, "host")).toEqual([DAY]);
      });
    }, 60_000);
  });
});

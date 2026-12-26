/**
 * M5 (plan 5.6): the outbox, an answer that is lost, the stops of a room, the
 * waits, and how a lost connection is noticed. Verification chapter 10.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  ROOM_ID,
  createManualClock,
  createSyncDevice,
  replicasOf,
  seedRoom,
  serverFields,
  type ManualClock,
  type SyncDevice,
  type SyncDeviceOptions,
} from "../../../test/sharingSyncHarness";
import type { ShoppingItem } from "../../../types/item";
import { SharingServerError } from "../domain/serverErrors";
import { describeRoomSync } from "../domain/syncState";
import type { OutboxRecord } from "../types";
import {
  OFFLINE_CONTENT_NOTICE,
  PROBE_INTERVAL_MS,
  PROBE_TIMEOUT_MS,
  QUOTA_RETRY_MS,
  SEND_TIMEOUT_MS,
} from "./sharingSync";

const ITEMS: ShoppingItem[] = [
  shoppingItem("a"),
  shoppingItem("b", { quantity: 3 }),
  shoppingItem("c"),
];

let clock: ManualClock;
let world: FakeSharingWorld;

beforeEach(() => {
  clock = createManualClock();
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS, ["member", "third"]);
});

const device = (
  uid: string,
  options: Partial<SyncDeviceOptions> = {},
): SyncDevice =>
  createSyncDevice(world, clock, {
    uid,
    role: uid === "host" ? "host" : "member",
    items: ITEMS,
    ...options,
  });
const commits = (uid: string): number =>
  world.calls.filter((call) => call === `${uid} commitItemOperations`).length;
const network = (): SharingServerError => new SharingServerError("network");
const serverItem = (itemId: string) => world.items.get(ROOM_ID)?.get(itemId);
/** The same device after the page was loaded again. */
const reloaded = (
  before: SyncDevice,
  uid: string,
  options: Partial<SyncDeviceOptions> = {},
): SyncDevice => {
  // The tab ends without a word: what the database holds is all that is left.
  const outbox = new Map(before.outboxStore);
  const replicas = before.stored();
  const items = before.items();
  before.sync.stop();
  return device(uid, { outbox, replicas, items, ...options });
};
/** A stored record of the outbox, as an earlier session left it. */
const record = (overrides: Partial<OutboxRecord> = {}): OutboxRecord => ({
  schemaVersion: 1,
  operationId: "old-op-1",
  roomId: ROOM_ID,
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
  createdAt: clock.now() - 1_000,
  attempts: 0,
  lastAttemptAt: null,
  ...overrides,
});

describe("the outbox of the sharing database", () => {
  it("keeps a purchase change that cannot be sent, and removes it when the server confirmed it", async () => {
    const b = device("member");
    await clock.settle();
    expect(b.outbox()).toEqual([]);

    world.failNext("commitItemOperations", network());
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(b.room()).toMatchObject({
      phase: "reconnecting",
      pendingCount: 1,
      unknownCount: 0,
    });
    expect(b.outbox()).toEqual([
      expect.objectContaining({
        operationId: "member-op-1",
        roomId: ROOM_ID,
        uid: "member",
        itemId: "a",
        kind: "purchase",
        state: "queued",
        blockedCode: null,
        attempts: 1,
        expectedVersion: 1,
        fields: expect.objectContaining({ purchaseStatus: "Purchased" }),
      }),
    ]);

    await clock.settle(2_000);
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    expect(b.outbox()).toEqual([]);
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
  });

  it("says that an operation is on its way before the request leaves", async () => {
    const b = device("member");
    await clock.settle();
    const release = world.holdNext("commitItemOperations");
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    // The request waits for its answer; the stored record already says so.
    expect(b.outbox()).toEqual([
      expect.objectContaining({ operationId: "member-op-1", state: "sending" }),
    ]);
    release();
    await clock.settle();
    expect(b.outbox()).toEqual([]);
  });

  // 完了条件：outboxが、offline、reloadをまたいで重複副作用なく再開する。
  it("sends an unsent change once after the page was loaded again, under the same ID", async () => {
    const first = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", network());
    first.edit("a", { purchaseStatus: "Purchased", remarks: "列長い" });
    await clock.settle();

    const second = reloaded(first, "member");
    await clock.settle();

    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      remarks: "列長い",
    });
    expect(second.room()).toMatchObject({
      phase: "live",
      pendingCount: 0,
      attention: [],
    });
    expect(second.outbox()).toEqual([]);
    expect(second.applied).toEqual([]);
  });

  it("asks the server again after a reload when the answer of a request never came, and applies nothing twice", async () => {
    const first = device("member");
    await clock.settle();
    // Written by the server; the answer is lost, and the tab ends.
    world.failNext("commitItemOperations", network(), { after: true });
    first.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(first.outbox()).toEqual([
      expect.objectContaining({ state: "outcome_unknown", attempts: 1 }),
    ]);

    const second = reloaded(first, "member");
    await clock.settle();

    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(second.room()).toMatchObject({
      phase: "live",
      pendingCount: 0,
      unknownCount: 0,
      attention: [],
    });
    expect(second.outbox()).toEqual([]);
    expect(second.fields("a")?.purchaseStatus).toBe("Purchased");
  });

  it("treats a record that was on its way when the tab ended as one without an answer", async () => {
    const b = device("member", {
      items: [
        shoppingItem("a", { purchaseStatus: "Purchased" }),
        ...ITEMS.slice(1),
      ],
      replicas: replicasOf(ITEMS),
      outbox: new Map([
        ["old-op-1", record({ state: "sending", attempts: 1 })],
      ]),
    });
    // The first request of the new session does not get through.
    world.failNext("commitItemOperations", network());
    await clock.settle();
    expect(b.room()).toMatchObject({ pendingCount: 1, unknownCount: 1 });

    await clock.settle(2_000);
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "old-op-1",
    });
    expect(b.room()).toMatchObject({ pendingCount: 0, unknownCount: 0 });
  });

  it("keeps the order of two changes of one item across a reload", async () => {
    const first = device("member");
    await clock.settle();
    // The first request leaves and gets no answer; the next does not leave.
    world.failNext("commitItemOperations", network(), { sent: true });
    first.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    world.failNext("commitItemOperations", network());
    first.edit("a", { purchaseStatus: "SoldOut" });
    await clock.settle();
    expect(
      first
        .outbox()
        .map((entry) => entry.state)
        .sort(),
    ).toEqual(["outcome_unknown", "queued"]);

    const second = reloaded(first, "member");
    await clock.settle();

    expect(serverFields(world, "a")?.purchaseStatus).toBe("SoldOut");
    expect(serverItem("a")?.rowVersion).toBe(3);
    expect(second.room()).toMatchObject({ pendingCount: 0, attention: [] });
    expect(second.outbox()).toEqual([]);
  });

  it("shows a change the outbox does not account for before anything is sent", async () => {
    // The tab ended after the item was saved and before the outbox was.
    const b = device("member", {
      items: [
        shoppingItem("a", { purchaseStatus: "SoldOut" }),
        ...ITEMS.slice(1),
      ],
      replicas: replicasOf(ITEMS),
      outbox: new Map([["old-op-1", record()]]),
    });
    await clock.settle();

    expect(commits("member")).toBe(0);
    expect(serverItem("a")?.rowVersion).toBe(1);
    expect(b.room().attention).toEqual([
      expect.objectContaining({ itemId: "a", kind: "held", canReapply: true }),
    ]);
    expect(b.outbox()).toEqual([]);
  });

  // 設計10.2：開始時に、端末のeventを（保存してあるserver replica＋outbox）と比べる。serverへ
  // つながる前でも、そこから後の購入の記録はoutboxへ入る。
  describe("a session that starts while the server cannot be reached", () => {
    const startedOffline = async (
      options: Partial<SyncDeviceOptions> = {},
    ): Promise<SyncDevice> => {
      world.down = network;
      const b = device("member", { replicas: replicasOf(ITEMS), ...options });
      await clock.settle();
      return b;
    };

    it("collects a purchase recorded before the first connection, and sends it once the server is reached", async () => {
      const b = await startedOffline();
      expect(b.room().phase).not.toBe("live");

      b.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle();
      expect(b.room()).toMatchObject({ pendingCount: 1, attention: [] });
      expect(b.outbox()).toEqual([
        expect.objectContaining({ itemId: "a", state: "queued", attempts: 0 }),
      ]);
      expect(commits("member")).toBe(0);

      world.down = null;
      await clock.settle(120_000);
      expect(serverItem("a")).toMatchObject({
        rowVersion: 2,
        lastOperationId: "member-op-1",
      });
      expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
      expect(b.room()).toMatchObject({
        phase: "live",
        pendingCount: 0,
        attention: [],
      });
      expect(b.outbox()).toEqual([]);
      expect(commits("member")).toBe(1);
    });

    // 会場で、つながらないまま、再読み込みが2回続く場合。
    it("keeps such a purchase over another reload before the server was ever reached", async () => {
      const first = await startedOffline();
      first.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle();
      const [kept] = first.outbox();

      const second = reloaded(first, "member");
      await clock.settle();
      second.edit("b", { purchaseStatus: "SoldOut" });
      await clock.settle();
      expect(second.room()).toMatchObject({ pendingCount: 2, attention: [] });
      expect(
        second
          .outbox()
          .map((entry) => entry.itemId)
          .sort(),
      ).toEqual(["a", "b"]);

      world.down = null;
      await clock.settle(120_000);
      expect(serverItem("a")).toMatchObject({
        rowVersion: 2,
        lastOperationId: kept?.operationId,
      });
      expect(serverFields(world, "b")?.purchaseStatus).toBe("SoldOut");
      expect(second.room()).toMatchObject({ pendingCount: 0, attention: [] });
      expect(second.outbox()).toEqual([]);
    });

    it("shows what differs from the stored records at once, and asks again of the server when it is reached", async () => {
      // Changed before this session; the outbox holds nothing of it.
      const b = await startedOffline({
        items: [
          shoppingItem("a", { purchaseStatus: "SoldOut" }),
          shoppingItem("b", { quantity: 3, remarks: "列長い" }),
          ...ITEMS.slice(2),
        ],
      });
      expect(
        b
          .room()
          .attention.map((entry) => [entry.itemId, entry.kind])
          .sort(),
      ).toEqual([
        ["a", "held"],
        ["b", "held"],
      ]);
      expect(b.room().pendingCount).toBe(0);

      // Meanwhile the server came to hold what the device holds of `b`.
      world.down = null;
      await world.serverFor("third").commitItemOperations(ROOM_ID, "third", [
        {
          kind: "purchase",
          operationId: "third-op-1",
          itemId: "b",
          expectedVersion: 1,
          fields: {
            purchaseStatus: "None",
            limitedPurchasedQuantity: null,
            price: null,
            remarks: "列長い",
          },
        },
      ]);
      await clock.settle(120_000);
      expect(b.room().phase).toBe("live");
      expect(b.room().attention.map((entry) => entry.itemId)).toEqual(["a"]);
      expect(commits("member")).toBe(0);
    });

    it("conflicts, instead of overwriting, when another member changed the item meanwhile", async () => {
      const b = await startedOffline();
      b.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle();

      world.down = null;
      await world.serverFor("third").commitItemOperations(ROOM_ID, "third", [
        {
          kind: "purchase",
          operationId: "third-op-1",
          itemId: "a",
          expectedVersion: 1,
          fields: {
            purchaseStatus: "SoldOut",
            limitedPurchasedQuantity: null,
            price: null,
            remarks: "",
          },
        },
      ]);
      await clock.settle(120_000);
      expect(serverFields(world, "a")?.purchaseStatus).toBe("SoldOut");
      expect(b.room().attention).toEqual([
        expect.objectContaining({ itemId: "a", kind: "conflict" }),
      ]);
      expect(b.fields("a")?.purchaseStatus).toBe("SoldOut");
    });

    it("waits for the server's first answer when the device holds no record of the room", async () => {
      world.down = network;
      const b = device("member", { replicas: [] });
      await clock.settle();
      b.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle();
      // Nothing to compare with yet: the change is not collected.
      expect(b.room().pendingCount).toBe(0);
      expect(b.outbox()).toEqual([]);

      world.down = null;
      await clock.settle(120_000);
      expect(b.room().attention).toEqual([
        expect.objectContaining({ itemId: "a", kind: "held" }),
      ]);
      expect(commits("member")).toBe(0);
    });
  });

  it("does not send another account's record, and leaves it where it is", async () => {
    const theirs = record({ uid: "third", operationId: "third-op-9" });
    const b = device("member", {
      outbox: new Map([["third-op-9", theirs]]),
    });
    await clock.settle();
    b.edit("b", { purchaseStatus: "Purchased" });
    await clock.settle();

    expect(serverItem("a")?.rowVersion).toBe(1);
    expect(b.room()).toMatchObject({ pendingCount: 0, isolatedCount: 0 });
    expect(b.outbox()).toEqual([theirs]);
  });

  it("neither sends nor removes a record it cannot read", async () => {
    const broken = { ...record(), schemaVersion: 99 };
    const b = device("member", { outbox: new Map([["old-op-1", broken]]) });
    await clock.settle();

    expect(commits("member")).toBe(0);
    expect(b.room().isolatedCount).toBe(1);
    expect(b.outbox()).toEqual([broken]);
  });

  it("gives up a record from before the device took the room in", async () => {
    // The link of the harness dates from time 1.
    const b = device("member", {
      outbox: new Map([["old-op-1", record({ createdAt: 0 })]]),
    });
    await clock.settle();
    expect(commits("member")).toBe(0);
    expect(b.outbox()).toEqual([]);
  });

  it("goes on in memory when the outbox cannot be written", async () => {
    let refuse = true;
    const b = device("member", { refuseOutbox: () => refuse });
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
    refuse = false;
  });

  // SHR-DEC（logout）：未送信の変更は端末に残り、同じaccountで再開する。
  it("keeps the unsent changes over a logout, and sends them when the same account is back", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", network());
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();

    b.setSession(null);
    await clock.settle(5_000);
    expect(b.sync.getState().rooms).toEqual([]);
    expect(commits("member")).toBe(1);
    expect(b.outbox()).toEqual([
      expect.objectContaining({ operationId: "member-op-1", uid: "member" }),
    ]);

    b.setSession("member");
    await clock.settle();
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(b.outbox()).toEqual([]);
  });
});

describe("an answer that is lost", () => {
  // 完了条件：outcome_unknownを、成功、通常pendingとして表示しない。
  it("is shown as neither sent nor simply waiting", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", network(), { after: true });
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();

    const view = b.room();
    expect(view).toMatchObject({ pendingCount: 1, unknownCount: 1 });
    const status = describeRoomSync(view);
    expect(status.label).toBe("接続待ち（結果不明 1件）");
    expect(status.tone).toBe("offline");
    expect(status.detail).toContain("確かめられていない");

    await clock.settle(2_000);
    expect(describeRoomSync(b.room()).label).toBe("同期済み");
  });

  it("counts a request that left the device and failed as one without an answer", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", network(), { sent: true });
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(b.room()).toMatchObject({ pendingCount: 1, unknownCount: 1 });
    expect(b.outbox()).toEqual([
      expect.objectContaining({ state: "outcome_unknown" }),
    ]);

    await clock.settle(2_000);
    expect(serverItem("a")?.rowVersion).toBe(2);
    expect(b.room()).toMatchObject({ pendingCount: 0, unknownCount: 0 });
  });

  it("gives up waiting for an answer, sends again, and takes the late answer for what it is", async () => {
    const b = device("member");
    await clock.settle();
    const release = world.holdNext("commitItemOperations");
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(SEND_TIMEOUT_MS - 1);
    expect(b.room()).toMatchObject({ phase: "live", unknownCount: 0 });

    await clock.settle(1);
    expect(b.room()).toMatchObject({
      phase: "reconnecting",
      pendingCount: 1,
      unknownCount: 1,
    });

    // The first request reaches the server after all, and is answered.
    release();
    await clock.settle();
    expect(b.room()).toMatchObject({ pendingCount: 0, unknownCount: 0 });
    await clock.settle(5_000);
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(b.room()).toMatchObject({ phase: "live", attention: [] });
  });

  it("keeps the mark of an unknown outcome while later tries fail before they are sent", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", network(), { after: true });
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    world.failNext("commitItemOperations", network());
    await clock.settle(2_000);
    expect(b.room()).toMatchObject({ pendingCount: 1, unknownCount: 1 });
    await clock.settle(4_000);
    expect(b.room()).toMatchObject({ pendingCount: 0, unknownCount: 0 });
    expect(serverItem("a")?.rowVersion).toBe(2);
  });
});

describe("a room that ends for the device", () => {
  // 完了条件：退出、終了、期限切れ後に、outboxを自動送信しない。
  it("does not send what it holds after the room was closed, however long it waits", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", network());
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    const room = world.rooms.get(ROOM_ID)!;
    world.rooms.set(ROOM_ID, {
      ...room,
      status: "closed",
      closedAt: clock.now(),
    });

    await clock.settle(2_000);
    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "room_closed",
    });
    expect(b.outbox()).toEqual([
      expect.objectContaining({
        operationId: "member-op-1",
        state: "blocked",
        blockedCode: "room_closed",
      }),
    ]);
    expect(describeRoomSync(b.room()).detail).toContain(
      "送っていない変更が1件あります",
    );

    // The room is open again on the server (it cannot be, by the rules; the
    // device must not send even then).
    world.rooms.set(ROOM_ID, room);
    b.edit("b", { purchaseStatus: "Purchased" });
    b.hint("online");
    await clock.settle(QUOTA_RETRY_MS);
    expect(serverItem("a")?.rowVersion).toBe(1);
    expect(serverItem("b")?.rowVersion).toBe(1);
    // The device keeps what the user entered.
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(b.fields("b")?.purchaseStatus).toBe("Purchased");
  });

  it("starts from the beginning when the user asks to connect again, and shows the differences first", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", network());
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    const room = world.rooms.get(ROOM_ID)!;
    world.rooms.set(ROOM_ID, {
      ...room,
      status: "closed",
      closedAt: clock.now(),
    });
    await clock.settle(2_000);
    expect(b.room().phase).toBe("stopped");
    world.rooms.set(ROOM_ID, room);
    const sentBefore = commits("member");

    await b.sync.refresh(ROOM_ID);
    await clock.settle();

    expect(b.room().phase).toBe("live");
    expect(serverItem("a")?.rowVersion).toBe(1);
    expect(commits("member")).toBe(sentBefore);
    expect(b.room().attention).toEqual([
      expect.objectContaining({ itemId: "a", kind: "held" }),
    ]);
    // The old operation is gone for good; a new one carries the user's word.
    expect(b.outbox()).toEqual([]);
    b.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle();
    expect(serverItem("a")).toMatchObject({ rowVersion: 2 });
    expect(serverItem("a")?.lastOperationId).not.toBe("member-op-1");
  });

  it("stops for a member the host took out, and sends nothing of that member afterwards", async () => {
    const b = device("member");
    await clock.settle();
    await world.serverFor("host").removeMember(ROOM_ID, "member", []);
    await clock.settle();
    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "member_inactive",
    });

    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(QUOTA_RETRY_MS);
    expect(commits("member")).toBe(0);
    expect(b.outbox()).toEqual([]);
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
  });

  it("stops when the room has expired", async () => {
    const b = device("member");
    await clock.settle();
    const room = world.rooms.get(ROOM_ID)!;
    world.rooms.set(ROOM_ID, { ...room, expiresAt: clock.now() - 1 });
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(5_000);
    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "room_expired",
    });
    expect(serverItem("a")?.rowVersion).toBe(1);
    await clock.settle(QUOTA_RETRY_MS);
    expect(serverItem("a")?.rowVersion).toBe(1);
  });

  // 監査 1番（2026-12-26）：終わったルームの端末を、サーバーへ届かない状態で開き直す。
  describe("a session that starts from a link that says the room is over", () => {
    const changed = (): ShoppingItem[] => [
      // Another member's item, with its content changed on this device.
      shoppingItem("a", { title: "この端末で変えた題" }),
      // `b` was deleted on this device; `d` was added on it.
      shoppingItem("c"),
      shoppingItem("d"),
    ];
    const notices = (b: SyncDevice): string[] =>
      b.sync.getState().notices.map((notice) => notice.text);

    it("leaves what the device changes as it is while the server cannot be reached", async () => {
      world.down = network;
      const b = device("member", { ended: true });
      await clock.settle();

      b.replace(changed());
      await clock.settle(QUOTA_RETRY_MS);

      expect(b.items().map((item) => item.id)).toEqual(["a", "c", "d"]);
      expect(b.item("a")?.title).toBe("この端末で変えた題");
      expect(b.room().attention).toEqual([]);
      expect(b.room().pendingCount).toBe(0);
      expect(notices(b)).toEqual([]);
      expect(b.outbox()).toEqual([]);
      expect(commits("member")).toBe(0);
    });

    it("leaves what the device changed before it was opened again as it is", async () => {
      world.down = network;
      const b = device("member", {
        ended: true,
        replicas: replicasOf(ITEMS),
        items: changed(),
      });
      await clock.settle(QUOTA_RETRY_MS);

      expect(b.items().map((item) => item.id)).toEqual(["a", "c", "d"]);
      expect(b.item("a")?.title).toBe("この端末で変えた題");
      expect(b.room().attention).toEqual([]);
      expect(notices(b)).toEqual([]);
    });

    it("stops once the server says that the room is over, and keeps the changes", async () => {
      const room = world.rooms.get(ROOM_ID)!;
      world.rooms.set(ROOM_ID, {
        ...room,
        status: "closed",
        closedAt: clock.now(),
      });
      world.down = network;
      const b = device("member", { ended: true });
      await clock.settle();
      b.replace(changed());
      await clock.settle();

      world.down = null;
      b.hint("online");
      await clock.settle(120_000);

      expect(b.room()).toMatchObject({
        phase: "stopped",
        stopCode: "room_closed",
        attention: [],
      });
      expect(b.items().map((item) => item.id)).toEqual(["a", "c", "d"]);
      expect(b.item("a")?.title).toBe("この端末で変えた題");
      expect(notices(b)).toEqual([]);
      expect(commits("member")).toBe(0);
    });

    it("compares the event with the room once the server says that the room goes on", async () => {
      world.down = network;
      const b = device("member", { ended: true });
      await clock.settle();
      b.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle();
      expect(b.room().attention).toEqual([]);

      world.down = null;
      b.hint("online");
      await clock.settle(120_000);

      expect(b.room().phase).toBe("live");
      // Shown, and not sent: the device may have changed it while it was out.
      expect(b.room().attention).toEqual([
        expect.objectContaining({ itemId: "a", kind: "held" }),
      ]);
      expect(serverItem("a")?.rowVersion).toBe(1);
      expect(commits("member")).toBe(0);
    });

    // 終わる前に送り残した操作が、止まったことを記録できないまま残っていた場合。
    it("does not send as it is what waited in the outbox when the room ended", async () => {
      const b = device("member", {
        ended: true,
        items: [
          shoppingItem("a", { purchaseStatus: "Purchased" }),
          ...ITEMS.slice(1),
        ],
        replicas: replicasOf(ITEMS),
        outbox: new Map([["old-op-1", record()]]),
      });
      await clock.settle(120_000);

      expect(b.room().phase).toBe("live");
      expect(commits("member")).toBe(0);
      expect(serverItem("a")?.rowVersion).toBe(1);
      expect(b.room().attention).toEqual([
        expect.objectContaining({ itemId: "a", kind: "held" }),
      ]);
      expect(b.outbox()).toEqual([]);
    });
  });

  it("does not send a record an earlier session left blocked for good, and shows the difference", async () => {
    const b = device("member", {
      items: [
        shoppingItem("a", { purchaseStatus: "Purchased" }),
        ...ITEMS.slice(1),
      ],
      replicas: replicasOf(ITEMS),
      outbox: new Map([
        [
          "old-op-1",
          record({
            state: "blocked",
            blockedCode: "member_inactive",
            attempts: 1,
          }),
        ],
      ]),
    });
    await clock.settle();

    expect(commits("member")).toBe(0);
    expect(b.room().attention).toEqual([
      expect.objectContaining({ itemId: "a", kind: "held" }),
    ]);
    // Compared with the server and shown: the record has done its part.
    expect(b.room().isolatedCount).toBe(0);
    expect(b.outbox()).toEqual([]);
  });
});

describe("the server's switch (plan 9.3 No. 2)", () => {
  it("reads the switch once at the start, and neither sends nor receives while it is closed", async () => {
    world.gate = { ...world.gate!, writesEnabled: false };
    const b = device("member");
    await clock.settle();

    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "sharing_disabled",
    });
    expect(world.calls.filter((call) => call.includes(" watch"))).toEqual([]);
    expect(world.calls.filter((call) => call.endsWith("getRoom"))).toEqual([]);
    expect(describeRoomSync(b.room()).detail).toContain("運用側で止めています");
  });

  it("goes on with the same operations when the switch is open again", async () => {
    const b = device("member");
    await clock.settle();
    const gateReads = (): number =>
      world.calls.filter((call) => call === "member getRuntimeGate").length;
    expect(gateReads()).toBe(1);

    // Closed while the session runs: the server refuses the write.
    world.gate = { ...world.gate!, writesEnabled: false };
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(5_000);
    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "sharing_disabled",
      pendingCount: 1,
    });
    expect(b.outbox()).toEqual([
      expect.objectContaining({
        operationId: "member-op-1",
        state: "blocked",
        blockedCode: "sharing_disabled",
      }),
    ]);

    world.gate = { ...world.gate!, writesEnabled: true };
    await b.sync.refresh(ROOM_ID);
    await clock.settle();
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(b.outbox()).toEqual([]);
  });

  it("names the operator's stop while the server lets nothing through, and goes on after it", async () => {
    const b = device("member");
    await clock.settle();

    // The rules that deny everything: no read, no write, no listener. The
    // switch itself cannot be read either.
    const refused = (): SharingServerError =>
      new SharingServerError("not_authorized");
    world.down = refused;
    world.breakListeners(refused());
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(5_000);
    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "sharing_disabled",
      pendingCount: 1,
    });
    // Not the text for a member who was taken out, and no advice to drop
    // the room from the account's list.
    const shown = describeRoomSync(b.room()).detail;
    expect(shown).toContain("運用側で止めています");
    expect(shown).not.toContain("メンバーではなくなっています");
    expect(shown).not.toContain("一覧から外せます");

    // The rules of the sharing are back: the same operation is sent.
    world.down = null;
    await b.sync.refresh(ROOM_ID);
    await clock.settle();
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(b.outbox()).toEqual([]);
  });

  it("goes on after a reload with what a closed switch kept back", async () => {
    const first = device("member");
    await clock.settle();
    world.gate = { ...world.gate!, writesEnabled: false };
    first.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(5_000);
    expect(first.room().phase).toBe("stopped");

    world.gate = { ...world.gate!, writesEnabled: true };
    const second = reloaded(first, "member");
    await clock.settle();
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(second.room()).toMatchObject({ phase: "live", attention: [] });
  });

  it("stops for a protocol the server no longer knows", async () => {
    world.gate = { ...world.gate!, protocolVersions: ["sharing-fs-v9"] };
    const b = device("member");
    await clock.settle();
    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "protocol_mismatch",
    });
  });

  // SHR-NFR-004：前の版（sharing-fs-v1〜v3）のルームは、新しいアプリでは追わない。送りも受け取りもしない。
  it.each(["sharing-fs-v1", "sharing-fs-v2", "sharing-fs-v3"])(
    "does not follow a room of the version before (%s)",
    async (protocolVersion) => {
      const room = world.rooms.get(ROOM_ID);
      if (!room) throw new Error("fixture");
      world.rooms.set(ROOM_ID, { ...room, protocolVersion });
      // The server takes every version: only the room's own one stops it.
      world.gate = {
        ...world.gate!,
        protocolVersions: [
          "sharing-fs-v1",
          "sharing-fs-v2",
          "sharing-fs-v3",
          "sharing-fs-v4",
        ],
      };
      const b = device("member");
      await clock.settle();
      // Named as a room of an earlier version, not as an app to update
      // (SHR-DEC-143).
      expect(b.room()).toMatchObject({
        phase: "stopped",
        stopCode: "room_outdated",
      });
      b.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle(5_000);
      expect(world.calls).not.toContain("member commitItemOperations");
      expect(world.calls).not.toContain("member watchItems");
      expect(serverItem("a")).toMatchObject({ rowVersion: 1 });
    },
  );

  // SHR-NFR-004：サーバーが前の版だけを受け付ける間は、新しい版のルームへも書き込まない。
  it.each([
    [["sharing-fs-v1"]],
    [["sharing-fs-v1", "sharing-fs-v2"]],
    [["sharing-fs-v1", "sharing-fs-v2", "sharing-fs-v3"]],
  ])(
    "stops while the server accepts only the versions before (%j)",
    async (protocolVersions) => {
      world.gate = { ...world.gate!, protocolVersions };
      const b = device("member");
      await clock.settle();
      b.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle(5_000);
      expect(b.room()).toMatchObject({
        phase: "stopped",
        stopCode: "protocol_mismatch",
      });
      expect(serverItem("a")).toMatchObject({ rowVersion: 1 });
    },
  );
});

describe("the free quota (plan 9.3 No. 3)", () => {
  const quota = (): SharingServerError =>
    new SharingServerError("quota_exceeded");

  it("waits ten minutes before it attaches the listeners again, and says why", async () => {
    const b = device("member");
    await clock.settle();
    const watches = (): number =>
      world.calls.filter((call) => call === "member watchItems").length;
    expect(watches()).toBe(1);

    world.breakListeners(quota());
    await clock.settle();
    const view = b.room();
    expect(view.phase).toBe("reconnecting");
    expect(view.quotaRetryAt).toBe(clock.now() + QUOTA_RETRY_MS);
    expect(describeRoomSync(view)).toMatchObject({
      tone: "offline",
      label: "上限のため待機中",
    });

    // Neither the time of an ordinary retry nor a hint cuts the wait short.
    b.hint("online");
    b.hint("visible");
    await clock.settle(QUOTA_RETRY_MS - 1_000);
    expect(watches()).toBe(1);

    await clock.settle(1_000);
    expect(watches()).toBe(2);
    expect(b.room()).toMatchObject({ phase: "live", quotaRetryAt: null });
  });

  it("waits as long after a send met the quota, and keeps the change", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", quota());
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(b.room()).toMatchObject({ phase: "reconnecting", pendingCount: 1 });
    expect(describeRoomSync(b.room()).label).toBe(
      "上限のため待機中（未送信 1件）",
    );

    await clock.settle(QUOTA_RETRY_MS - 1_000);
    expect(commits("member")).toBe(1);
    await clock.settle(1_000);
    expect(commits("member")).toBe(2);
    expect(b.room()).toMatchObject({
      phase: "live",
      pendingCount: 0,
      quotaRetryAt: null,
    });
  });
});

describe("the wait before a retry (plan 9.3 No. 4)", () => {
  const firstRetryAfter = async (random: number): Promise<number> => {
    const b = device("member", { random: () => random });
    await clock.settle();
    world.failNext("commitItemOperations", network());
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    const before = commits("member");
    const start = clock.now();
    for (let waited = 0; waited < 5_000; waited += 100) {
      await clock.settle(100);
      if (commits("member") > before) break;
    }
    b.sync.stop();
    return clock.now() - start;
  };

  it("is a fifth shorter at one end of its range", async () => {
    expect(await firstRetryAfter(0)).toBe(1_600);
  });

  it("is a fifth longer at the other end", async () => {
    expect(await firstRetryAfter(1)).toBe(2_400);
  });
});

describe("noticing that the server cannot be reached", () => {
  it("asks the server at once when the browser says the connection is gone", async () => {
    const b = device("member");
    await clock.settle();
    const reads = world.calls.filter((call) => call.endsWith("getRoom")).length;
    world.failNext("getRoom", network());
    b.hint("offline");
    await clock.settle();

    expect(world.calls.filter((call) => call.endsWith("getRoom"))).toHaveLength(
      reads + 1,
    );
    expect(b.room().phase).toBe("reconnecting");
    expect(describeRoomSync(b.room()).label).toBe("接続待ち");
  });

  it("stays as it is when the server answers the question", async () => {
    const b = device("member");
    await clock.settle();
    b.hint("offline");
    await clock.settle();
    expect(b.room().phase).toBe("live");
  });

  it("gives up the question after a while, and waits for the connection", async () => {
    const b = device("member");
    await clock.settle();
    world.holdNext("getRoom");
    b.hint("offline");
    await clock.settle(PROBE_TIMEOUT_MS - 1);
    expect(b.room().phase).toBe("live");
    await clock.settle(1);
    expect(b.room().phase).toBe("reconnecting");
  });

  it("connects again at once when the browser says the connection is back", async () => {
    const b = device("member");
    await clock.settle();
    // Several failures in a row: the next try is far away.
    for (let round = 0; round < 4; round += 1) {
      world.failNext("getRoom", network());
      if (round === 0) world.breakListeners();
      await clock.settle(round === 0 ? 0 : 2_000 * 2 ** (round - 1));
    }
    expect(b.room().phase).toBe("reconnecting");
    const reads = world.calls.filter((call) => call.endsWith("getRoom")).length;

    b.hint("online");
    await clock.settle();
    expect(world.calls.filter((call) => call.endsWith("getRoom"))).toHaveLength(
      reads + 1,
    );
    expect(b.room().phase).toBe("live");
  });

  it("asks the server when the user comes back to the app, but not every time", async () => {
    const b = device("member");
    await clock.settle();
    const reads = (): number =>
      world.calls.filter((call) => call.endsWith("getRoom")).length;
    const before = reads();
    await clock.settle(60_000);
    b.hint("visible");
    await clock.settle();
    expect(reads()).toBe(before + 1);
    b.hint("visible");
    await clock.settle();
    expect(reads()).toBe(before + 1);
  });

  // 2026-12-14の決定（計画5.6）：画面を開いている間、90秒ごとにroomを1回読んで確かめる。
  describe("the check every 90 seconds", () => {
    const reads = (): number =>
      world.calls.filter((call) => call.endsWith("getRoom")).length;

    it("reads the room once every 90 seconds while the room is connected", async () => {
      const b = device("member");
      await clock.settle();
      const before = reads();
      await clock.settle(PROBE_INTERVAL_MS - 1);
      expect(reads()).toBe(before);
      await clock.settle(1);
      expect(reads()).toBe(before + 1);
      await clock.settle(PROBE_INTERVAL_MS);
      expect(reads()).toBe(before + 2);
      expect(b.room().phase).toBe("live");
    });

    it("notices within the interval and the time of one read that the server is gone", async () => {
      const b = device("member");
      await clock.settle();
      // The connection goes without a word: nothing fails by itself.
      world.holdNext("getRoom");
      await clock.settle(PROBE_INTERVAL_MS + PROBE_TIMEOUT_MS - 1);
      expect(b.room().phase).toBe("live");
      await clock.settle(1);
      expect(b.room().phase).toBe("reconnecting");
      expect(describeRoomSync(b.room()).label).toBe("接続待ち");
    });

    it("does not read while the app is not on screen", async () => {
      let shown = false;
      device("member", { visible: () => shown });
      await clock.settle();
      const before = reads();
      await clock.settle(3 * PROBE_INTERVAL_MS);
      expect(reads()).toBe(before);
      shown = true;
      await clock.settle(PROBE_INTERVAL_MS);
      expect(reads()).toBe(before + 1);
    });

    it("does not read for a room that has ended for the device", async () => {
      const b = device("member");
      await clock.settle();
      const room = world.rooms.get(ROOM_ID)!;
      world.rooms.set(ROOM_ID, {
        ...room,
        status: "closed",
        closedAt: clock.now(),
      });
      await clock.settle(PROBE_INTERVAL_MS);
      expect(b.room()).toMatchObject({
        phase: "stopped",
        stopCode: "room_closed",
      });
      const before = reads();
      await clock.settle(3 * PROBE_INTERVAL_MS);
      expect(reads()).toBe(before);
    });

    // 無料枠の超過の後の10分待ちの間は、確かめる通信も行わない（計画9.3のNo. 3）。
    it("does not read while the room waits after the free quota ran out", async () => {
      const b = device("member");
      await clock.settle();
      world.failNext(
        "commitItemOperations",
        new SharingServerError("quota_exceeded"),
      );
      b.edit("a", { purchaseStatus: "Purchased" });
      await clock.settle();
      expect(b.room().quotaRetryAt).not.toBeNull();
      const before = reads();
      await clock.settle(QUOTA_RETRY_MS - 1_000);
      expect(reads()).toBe(before);
    });
  });

  it("takes a heartbeat that does not reach the server as a lost connection", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("touchMember", network());
    await clock.settle(2 * 60_000);
    expect(b.room().phase).toBe("reconnecting");
    await clock.settle(2_000);
    expect(b.room().phase).toBe("live");
  });

  it("sends what waited as soon as the connection is back", async () => {
    const b = device("member");
    await clock.settle();
    // The device is offline for a long while.
    world.down = network;
    world.staleListeners();
    b.hint("offline");
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle(10 * 60_000);
    expect(b.room()).toMatchObject({
      phase: "reconnecting",
      pendingCount: 1,
      unknownCount: 0,
    });
    expect(b.outbox()).toEqual([
      expect.objectContaining({ operationId: "member-op-1", state: "queued" }),
    ]);
    const tries = commits("member");

    world.down = null;
    b.hint("online");
    await clock.settle();
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
    expect(commits("member")).toBe(tries + 1);
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
  });

  // 完了条件：outboxが、sleepをまたいで重複副作用なく再開する。
  it("goes on after a sleep: the timers ran late, and the user comes back", async () => {
    const b = device("member");
    await clock.settle();
    world.down = network;
    world.staleListeners();
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    // Asleep: nothing runs, and the clock is far ahead afterwards.
    await clock.settle(3 * 60 * 60_000);
    world.down = null;
    b.hint("visible");
    await clock.settle();
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
  });
});

describe("the login", () => {
  const expired = (): SharingServerError =>
    new SharingServerError("not_authenticated");

  it("sends again after the login was renewed, under the same ID", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", expired());
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(b.room()).toMatchObject({ phase: "reconnecting", pendingCount: 1 });

    await clock.settle(2_000);
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
  });

  it("stops when the login stays refused, and goes on when the account logs in again", async () => {
    const b = device("member");
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    for (let round = 0; round < 4; round += 1) {
      world.failNext("commitItemOperations", expired());
      await clock.settle(round === 0 ? 0 : 2_000 * 2 ** (round - 1));
    }
    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "not_authenticated",
      pendingCount: 1,
    });
    expect(b.outbox()).toEqual([
      expect.objectContaining({
        state: "blocked",
        blockedCode: "not_authenticated",
      }),
    ]);

    // The account is the same: the session is told that the login changed.
    b.setSession("member");
    await clock.settle();
    expect(serverItem("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
  });
});

describe("the host's changes of the content while the server cannot be reached", () => {
  // SHR-OFF-001：自動で待たせるのは購入記録だけ。
  it("does not send them by itself, and sends them when the host says so", async () => {
    const a = device("host");
    await clock.settle();
    world.failNext("getRoom", network());
    a.hint("offline");
    await clock.settle();
    expect(a.room().phase).toBe("reconnecting");

    a.edit("a", { title: "新刊セット", purchaseStatus: "Purchased" });
    a.edit("b", { purchaseStatus: "Purchased" });
    await clock.settle(2_000);

    expect(a.room().phase).toBe("live");
    // The purchase record of the other item went by itself.
    expect(serverFields(world, "b")?.purchaseStatus).toBe("Purchased");
    expect(serverFields(world, "a")).toMatchObject({
      title: "新刊a",
      purchaseStatus: "None",
    });
    expect(a.room().attention).toEqual([
      expect.objectContaining({
        itemId: "a",
        kind: "offline",
        canReapply: true,
      }),
    ]);
    expect(a.sync.getState().notices.map((notice) => notice.text)).toContain(
      OFFLINE_CONTENT_NOTICE,
    );
    // Nothing of it is kept in the outbox.
    expect(a.outbox()).toEqual([]);

    a.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle();
    expect(serverFields(world, "a")).toMatchObject({
      title: "新刊セット",
      purchaseStatus: "Purchased",
    });
    expect(a.room().attention).toEqual([]);
  });

  it("takes the server's content back when the host gives the change up", async () => {
    const a = device("host");
    await clock.settle();
    world.failNext("getRoom", network());
    a.hint("offline");
    await clock.settle();
    a.edit("a", { title: "新刊セット" });
    await clock.settle(2_000);

    a.sync.resolveAttention(ROOM_ID, "a", "discard");
    await clock.settle();
    expect(a.fields("a")?.title).toBe("新刊a");
    expect(serverFields(world, "a")?.title).toBe("新刊a");
    expect(a.room().attention).toEqual([]);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import {
  countingRandom,
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  EVENT_NAME,
  ROOM_ID,
  createDeviceSettingsStore,
  createManualClock,
  createSyncDevice,
  replicasOf,
  seedRoom,
  serverFields,
  type ManualClock,
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import type { ShoppingItem } from "../../../types/item";
import { SharingServerError } from "../domain/serverErrors";
import {
  ROOM_IDENTITY_MISMATCH_TEXT,
  describeRoomSync,
} from "../domain/syncState";
import type { ReplicaRecord, RoomLinkRecord } from "../types";
import { createSharingRoomActions } from "./sharingRoomActions";
import { MEMBER_CONTENT_NOTICE, UNSHAREABLE_NOTICE } from "./sharingSync";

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

const host = (items: readonly ShoppingItem[] = ITEMS): SyncDevice =>
  createSyncDevice(world, clock, { uid: "host", role: "host", items });
const member = (
  uid = "member",
  items: readonly ShoppingItem[] = ITEMS,
): SyncDevice => createSyncDevice(world, clock, { uid, role: "member", items });
const commits = (uid: string): number =>
  world.calls.filter((call) => call === `${uid} commitItemOperations`).length;

describe("two devices in one room", () => {
  // 完了条件：2つ以上の端末の購入記録が収束する。
  it("brings a purchase change of one device to the other", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    expect(a.room().phase).toBe("live");
    expect(b.room().phase).toBe("live");

    b.edit("a", { purchaseStatus: "Purchased", price: 700, remarks: "列長い" });
    await clock.settle();

    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      price: 700,
      remarks: "列長い",
    });
    expect(a.fields("a")).toEqual(b.fields("a"));
    expect(a.fields("a")).toEqual(serverFields(world, "a"));
    // One write, and nothing comes back as a change of its own.
    expect(commits("member")).toBe(1);
    expect(commits("host")).toBe(0);
    expect(b.applied).toEqual([]);
    expect(a.room().pendingCount).toBe(0);
    expect(b.room().pendingCount).toBe(0);
  });

  // 完了条件：受信した変更で、protectionLevel の自動変更や確認が起きない。
  it("applies a received change as plain values of the shared fields", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.edit("b", {
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 2,
    });
    await clock.settle();

    expect(a.applied).toHaveLength(1);
    expect(a.applied[0].additions).toEqual([]);
    expect(a.applied[0].removals).toEqual([]);
    expect(a.applied[0].updates).toEqual([
      {
        itemId: "b",
        fields: {
          ...serverFields(world, "b"),
          purchaseStatus: "LimitedPurchase",
          limitedPurchasedQuantity: 2,
        },
      },
    ]);
    expect(Object.keys(a.applied[0].updates[0].fields).sort()).toEqual(
      [
        "block",
        "circle",
        "eventDate",
        "limitedPurchasedQuantity",
        "number",
        "price",
        "priorityLevel",
        "protectionLevel",
        "purchaseStatus",
        "quantity",
        "remarks",
        "sheetIdentityFingerprint",
        "source",
        "title",
        "url",
      ].sort(),
    );
  });

  it("brings the host's edit, addition and removal to a member", async () => {
    const a = host();
    const b = member();
    await clock.settle();

    a.edit("a", { title: "新刊セット", quantity: 2 });
    a.add(shoppingItem("d", { circle: "追加したサークル" }));
    a.remove("c");
    await clock.settle();

    expect(b.fields("a")).toMatchObject({ title: "新刊セット", quantity: 2 });
    expect(b.fields("d")).toMatchObject({ circle: "追加したサークル" });
    expect(b.item("c")).toBeUndefined();
    expect(world.items.get(ROOM_ID)?.get("c")?.deleted).toBe(true);
    expect(b.items().map((item) => item.id)).toEqual(["a", "b", "d"]);
    expect(b.room().attention).toEqual([]);
  });

  it("sends a content change and a purchase change of one item in an order that stays valid", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.edit("b", {
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 2,
    });
    await clock.settle();
    // The planned quantity drops below the limited count: the purchase
    // record has to change first.
    a.edit("b", { quantity: 2, limitedPurchasedQuantity: 1 });
    await clock.settle();

    expect(serverFields(world, "b")).toMatchObject({
      quantity: 2,
      limitedPurchasedQuantity: 1,
    });
    expect(b.fields("b")).toEqual(serverFields(world, "b"));
    expect(a.room().attention).toEqual([]);
  });

  it("shows who last changed the purchase record", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.edit("a", { purchaseStatus: "SoldOut" });
    await clock.settle();

    expect(a.room().marks.get("a")).toMatchObject({
      uid: "member",
      nickname: "メンバー1",
      self: false,
    });
    expect(b.room().marks.get("a")).toMatchObject({
      uid: "member",
      self: true,
    });
    // The host changes the content afterwards: the purchase record is
    // still the member's.
    a.edit("a", { title: "新刊セット" });
    await clock.settle();
    expect(b.fields("a")?.title).toBe("新刊セット");
    expect(a.room().marks.get("a")).toMatchObject({ uid: "member" });
    expect(b.room().marks.get("a")).toMatchObject({ uid: "member" });
    // Back to "not purchased": nobody is shown.
    a.edit("a", { purchaseStatus: "None" });
    await clock.settle();
    expect(a.room().marks.has("a")).toBe(false);
    expect(b.room().marks.has("a")).toBe(false);
  });
});

describe("changes that meet", () => {
  // 完了条件：古い版に基づく上書きが拒否される。
  it("refuses the later one of two different changes and shows both values", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    b.edit("a", { purchaseStatus: "SoldOut" });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    // The device shows what the server confirmed, and keeps its own change
    // for the user to decide.
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(b.room().attention).toHaveLength(1);
    expect(b.room().attention[0]).toMatchObject({
      kind: "conflict",
      itemId: "a",
      canReapply: true,
      serverChangedByUid: "host",
    });
    expect(b.room().attention[0].server?.purchaseStatus).toBe("Purchased");
    expect(b.room().attention[0].changes).toEqual([
      {
        kind: "purchase",
        fields: expect.objectContaining({ purchaseStatus: "SoldOut" }),
      },
    ]);
    expect(a.room().attention).toEqual([]);
  });

  it("sends the device's change again on top of the server's value when asked", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    b.edit("a", { purchaseStatus: "SoldOut" });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    b.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle();

    expect(serverFields(world, "a")?.purchaseStatus).toBe("SoldOut");
    expect(a.fields("a")?.purchaseStatus).toBe("SoldOut");
    expect(b.fields("a")?.purchaseStatus).toBe("SoldOut");
    expect(b.room().attention).toEqual([]);
  });

  it("keeps the server's value when the device's change is discarded", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    b.edit("a", { purchaseStatus: "SoldOut" });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();
    const before = commits("member");

    b.sync.resolveAttention(ROOM_ID, "a", "discard");
    await clock.settle();

    expect(b.room().attention).toEqual([]);
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    expect(commits("member")).toBe(before);
  });

  it("counts two changes to the same value as a success for both", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    expect(a.room().attention).toEqual([]);
    expect(b.room().attention).toEqual([]);
    expect(world.items.get(ROOM_ID)?.get("a")?.rowVersion).toBe(2);
    expect(a.room().pendingCount + b.room().pendingCount).toBe(0);
    expect(b.stored().find((record) => record.itemId === "a")?.rowVersion).toBe(
      2,
    );
  });

  it("keeps a change of another field made on a newer version than the device had", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    world.holdListeners();
    a.edit("a", { title: "改題" });
    await clock.settle();
    // The member's device has not seen the new title yet.
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    // Refused (the version moved), then decided by the user.
    expect(b.room().attention).toHaveLength(1);
    b.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle();
    expect(serverFields(world, "a")).toMatchObject({
      title: "改題",
      purchaseStatus: "Purchased",
    });
    expect(a.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
  });

  // 2026-12-13の決定：送り直すのは、端末が変えた項目だけ。
  it("sends again only the fields the device changed, and keeps the other member's status", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    // The member's device has not seen the status; it writes a memo only.
    b.edit("a", { remarks: "列長い" });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    expect(b.room().attention).toHaveLength(1);
    // The status is not listed as a change of this device.
    expect(b.room().attention[0].changes).toEqual([
      { kind: "purchase", fields: { remarks: "列長い" } },
    ]);
    expect(b.fields("a")).toMatchObject({
      purchaseStatus: "Purchased",
      remarks: "",
    });

    b.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle();

    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      remarks: "列長い",
    });
    expect(a.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.room().attention).toEqual([]);
  });

  it("asks nothing when the server already holds what the device changed", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased", remarks: "列長い" });
    await clock.settle();
    b.edit("a", { remarks: "列長い" });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    expect(b.room().attention).toEqual([]);
    expect(
      b.sync.getState().notices.filter((notice) => notice.tone === "warning"),
    ).toEqual([]);
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      remarks: "列長い",
    });
    expect(b.room().pendingCount).toBe(0);
  });

  it("sends the whole record again when the touched fields do not fit the server's", async () => {
    const limited = ITEMS.map((item) =>
      item.id === "b"
        ? {
            ...item,
            purchaseStatus: "LimitedPurchase" as const,
            limitedPurchasedQuantity: 1,
          }
        : item,
    );
    seedRoom(world, limited, ["member", "third"]);
    const a = host(limited);
    const b = member("member", limited);
    await clock.settle();
    world.holdListeners();
    a.edit("b", {
      purchaseStatus: "Purchased",
      limitedPurchasedQuantity: undefined,
    });
    await clock.settle();
    b.edit("b", { limitedPurchasedQuantity: 2 });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    expect(serverFields(world, "b")?.purchaseStatus).toBe("Purchased");
    expect(b.room().attention).toHaveLength(1);
    // The count alone cannot stand on a plain purchase: the record as the
    // device had it is offered, as before.
    expect(b.room().attention[0].changes).toEqual([
      {
        kind: "purchase",
        fields: expect.objectContaining({
          purchaseStatus: "LimitedPurchase",
          limitedPurchasedQuantity: 2,
        }),
      },
    ]);
    b.sync.resolveAttention(ROOM_ID, "b", "reapply");
    await clock.settle();
    expect(serverFields(world, "b")).toMatchObject({
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 2,
    });
    expect(a.fields("b")).toEqual(serverFields(world, "b"));
  });
});

describe("an unreliable listener", () => {
  // 完了条件：listener の切断・重複・順序入れ替えの後、再取得で収束する。
  it("converges when deliveries arrive twice and in reverse order", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    a.edit("a", { purchaseStatus: "SoldOut" });
    await clock.settle();
    a.edit("b", { remarks: "委託あり" });
    await clock.settle();
    world.releaseListeners({ reverse: true, duplicate: true });
    await clock.settle();

    for (const id of ["a", "b", "c"]) {
      expect(b.fields(id)).toEqual(serverFields(world, id));
      expect(a.fields(id)).toEqual(serverFields(world, id));
    }
    expect(b.fields("a")?.purchaseStatus).toBe("SoldOut");
    expect(b.room().attention).toEqual([]);
  });

  // SHR-SYNC-005：listener が付いていることを、同期済みの根拠にしない。
  it("is not up to date while its listener has only the cache", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    expect(b.room().phase).toBe("live");
    const before = b.fields("c");

    world.staleListeners();
    await clock.settle();
    // The listener is still attached, but nothing it holds is the server's.
    expect(world.listenerCount()).toBeGreaterThan(0);
    expect(b.room().phase).toBe("reconnecting");
    expect(b.fields("c")).toEqual(before);

    // The next snapshot of the server brings the device up to date again.
    a.edit("c", { purchaseStatus: "Purchased" });
    await clock.settle(2_000);
    expect(b.room().phase).toBe("live");
    expect(b.fields("c")?.purchaseStatus).toBe("Purchased");
    expect(b.fields("c")).toEqual(serverFields(world, "c"));
  });

  it("attaches again after the connection was lost and catches up", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    world.breakListeners();
    await clock.settle();
    expect(b.room().phase).toBe("reconnecting");
    expect(a.room().phase).toBe("reconnecting");

    // While both are away from the listener, a third device changes an item.
    await world.serverFor("third").commitItemOperations(ROOM_ID, "third", [
      {
        operationId: "third-1",
        itemId: "c",
        expectedVersion: 1,
        kind: "purchase",
        fields: {
          purchaseStatus: "Absent",
          limitedPurchasedQuantity: null,
          price: 500,
          remarks: "",
        },
      },
    ]);
    await clock.settle(2_000);

    expect(b.room().phase).toBe("live");
    expect(b.fields("c")?.purchaseStatus).toBe("Absent");
    expect(a.fields("c")?.purchaseStatus).toBe("Absent");
  });

  it("reads everything again when the count check finds a difference", async () => {
    const b = member();
    await clock.settle();
    // A change the listener never delivered.
    const record = world.items.get(ROOM_ID)?.get("a");
    if (!record) throw new Error("fixture");
    world.items.get(ROOM_ID)?.set("a", {
      ...record,
      rowVersion: 2,
      fields: { ...record.fields, purchaseStatus: "Late" },
      updatedAt: { seconds: 1, nanoseconds: 0 },
      updatedByUid: "host",
      purchaseUpdatedByUid: "host",
    });
    const before = world.calls.filter((call) =>
      call.endsWith("listItems"),
    ).length;

    await b.sync.refresh(ROOM_ID);
    await clock.settle();

    expect(
      world.calls.filter((call) => call.endsWith("listItems")).length,
    ).toBe(before + 1);
    expect(b.fields("a")?.purchaseStatus).toBe("Late");
  });

  it("does not read everything when the check agrees", async () => {
    const b = member();
    await clock.settle();
    await b.sync.refresh(ROOM_ID);
    await clock.settle();
    expect(world.calls.filter((call) => call.endsWith("listItems"))).toEqual(
      [],
    );
    expect(
      world.calls.filter((call) => call.endsWith("summarizeItems")),
    ).toHaveLength(2);
  });

  it("sends an operation whose answer was lost again under the same ID", async () => {
    const b = member();
    await clock.settle();
    world.failNext("commitItemOperations", new SharingServerError("network"), {
      after: true,
    });
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(b.room().phase).toBe("reconnecting");
    expect(b.room().pendingCount).toBe(1);

    await clock.settle(2_000);

    expect(commits("member")).toBe(2);
    // Applied once: the second request was recognised by its ID.
    expect(world.items.get(ROOM_ID)?.get("a")).toMatchObject({
      rowVersion: 2,
      lastOperationId: "member-op-1",
    });
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
    expect(b.room().attention).toEqual([]);
    expect(b.stored().find((record) => record.itemId === "a")?.rowVersion).toBe(
      2,
    );
  });

  it("keeps a change made while the answer of an earlier one is unknown", async () => {
    const b = member();
    await clock.settle();
    world.failNext("commitItemOperations", new SharingServerError("network"));
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    b.edit("a", { purchaseStatus: "SoldOut" });
    await clock.settle(2_000);

    expect(serverFields(world, "a")?.purchaseStatus).toBe("SoldOut");
    expect(b.fields("a")?.purchaseStatus).toBe("SoldOut");
    expect(b.room().pendingCount).toBe(0);
    expect(b.room().attention).toEqual([]);
  });
});

describe("many changes at once", () => {
  const many = Array.from({ length: 250 }, (_, index) =>
    shoppingItem(`i${String(index).padStart(3, "0")}`),
  );

  beforeEach(() => {
    seedRoom(world, many, ["member"]);
  });

  // 一括変更を上限（100件）で分け、対象ごとの結果を扱う。
  it("sends 250 changes in batches of at most 100", async () => {
    const a = host(many);
    const b = member("member", many);
    await clock.settle();
    b.editMany(
      Object.fromEntries(
        many.map((item) => [item.id, { purchaseStatus: "Purchased" as const }]),
      ),
    );
    await clock.settle();

    expect(commits("member")).toBe(3);
    expect(
      many.every((item) => a.fields(item.id)?.purchaseStatus === "Purchased"),
    ).toBe(true);
    expect(b.room().pendingCount).toBe(0);
    expect(b.sync.getState().notices).toEqual([]);
  });

  it("reports the items of a bulk change that could not be synced", async () => {
    const a = host(many);
    const b = member("member", many);
    await clock.settle();
    world.holdListeners();
    a.edit("i005", { purchaseStatus: "SoldOut" });
    await clock.settle();
    b.editMany(
      Object.fromEntries(
        many.map((item) => [item.id, { purchaseStatus: "Purchased" as const }]),
      ),
    );
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    // The batch with the refused item is not written in part: its other
    // items are sent again and succeed.
    expect(serverFields(world, "i005")?.purchaseStatus).toBe("SoldOut");
    expect(b.fields("i005")?.purchaseStatus).toBe("SoldOut");
    expect(
      many
        .filter((item) => item.id !== "i005")
        .every(
          (item) =>
            serverFields(world, item.id)?.purchaseStatus === "Purchased",
        ),
    ).toBe(true);
    expect(b.room().attention.map((entry) => entry.itemId)).toEqual(["i005"]);
    expect(b.sync.getState().notices.map((notice) => notice.text)).toEqual([
      expect.stringContaining("250件の変更のうち、249件を同期しました。1件は"),
    ]);
  });
});

describe("what a device may not change", () => {
  // 完了条件：権限のない構造変更が拒否される。
  it("undoes a member's change of the content and keeps the purchase record", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.edit("a", { title: "勝手な改題", purchaseStatus: "Purchased" });
    await clock.settle();

    expect(b.fields("a")).toMatchObject({
      title: "新刊a",
      purchaseStatus: "Purchased",
    });
    expect(serverFields(world, "a")).toMatchObject({
      title: "新刊a",
      purchaseStatus: "Purchased",
    });
    expect(a.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.sync.getState().notices.map((notice) => notice.text)).toEqual([
      MEMBER_CONTENT_NOTICE,
    ]);
  });

  // 内容を戻す書込が、購入の記録の送信より先に終わっても、そのitemは、その後もserverに従う
  // （実行計画11.8の「見つけた既存の問題」）。
  describe("when the content is undone before the purchase record is sent", () => {
    const undoneWhileReconnecting = async (): Promise<{
      a: SyncDevice;
      b: SyncDevice;
    }> => {
      const a = host();
      const b = member();
      await clock.settle();
      world.failNext("getRoom", new SharingServerError("network"));
      b.hint("offline");
      await clock.settle();
      expect(b.room().phase).toBe("reconnecting");
      // The purchase record waits; the content is undone at once.
      b.edit("a", { title: "勝手な改題", purchaseStatus: "Purchased" });
      await clock.settle(5_000);
      expect(b.room().phase).toBe("live");
      expect(b.fields("a")).toMatchObject({
        title: "新刊a",
        purchaseStatus: "Purchased",
      });
      expect(serverFields(world, "a")).toMatchObject({
        title: "新刊a",
        purchaseStatus: "Purchased",
      });
      expect(b.room().pendingCount).toBe(0);
      expect(b.room().attention).toEqual([]);
      return { a, b };
    };

    it("follows a later change of the content by the host", async () => {
      const { a, b } = await undoneWhileReconnecting();
      a.edit("a", { title: "hostの改題" });
      await clock.settle();

      expect(serverFields(world, "a")?.title).toBe("hostの改題");
      expect(b.fields("a")).toMatchObject({
        title: "hostの改題",
        purchaseStatus: "Purchased",
      });
      expect(b.stored().find((record) => record.itemId === "a")).toMatchObject({
        rowVersion: world.items.get(ROOM_ID)?.get("a")?.rowVersion,
      });
    });

    it("follows a later delete by the host", async () => {
      const { a, b } = await undoneWhileReconnecting();
      a.remove("a");
      await clock.settle();

      expect(world.items.get(ROOM_ID)?.get("a")?.deleted).toBe(true);
      expect(b.item("a")).toBeUndefined();
      expect(b.room().attention).toEqual([]);
    });

    it("sends a later purchase change of the same device", async () => {
      const { a, b } = await undoneWhileReconnecting();
      b.edit("a", { purchaseStatus: "None" });
      await clock.settle();

      expect(serverFields(world, "a")?.purchaseStatus).toBe("None");
      expect(a.fields("a")?.purchaseStatus).toBe("None");
      expect(b.fields("a")).toMatchObject({
        title: "新刊a",
        purchaseStatus: "None",
      });
    });
  });

  it("undoes a member's addition and removal", async () => {
    const b = member();
    await clock.settle();
    b.add(shoppingItem("x"));
    b.remove("c");
    await clock.settle();

    expect(
      b
        .items()
        .map((item) => item.id)
        .sort(),
    ).toEqual(["a", "b", "c"]);
    expect(world.items.get(ROOM_ID)?.has("x")).toBe(false);
    expect(world.items.get(ROOM_ID)?.get("c")?.deleted).toBe(false);
    expect(commits("member")).toBe(0);
  });

  it("reverts a change the server refuses without a reason", async () => {
    // The link says "host", the server knows better.
    const b = createSyncDevice(world, clock, {
      uid: "member",
      role: "host",
      items: ITEMS,
    });
    await clock.settle();
    b.edit("a", { title: "権限のない改題" });
    await clock.settle();

    expect(serverFields(world, "a")?.title).toBe("新刊a");
    expect(b.fields("a")?.title).toBe("新刊a");
    expect(b.room().attention).toHaveLength(1);
    expect(b.room().attention[0]).toMatchObject({
      kind: "failed",
      canReapply: false,
    });
    expect(b.room().phase).toBe("live");
  });

  it("does not send a host's value over a limit of the room", async () => {
    const a = host();
    await clock.settle();
    a.edit("a", { quantity: 1000 });
    await clock.settle();

    expect(commits("host")).toBe(0);
    expect(a.room().attention[0]).toMatchObject({
      kind: "unshareable",
      itemId: "a",
      canReapply: false,
    });
    expect(a.sync.getState().notices.map((notice) => notice.text)).toEqual([
      UNSHAREABLE_NOTICE,
    ]);
    // Corrected by the user: the item is sent again.
    a.edit("a", { quantity: 5 });
    await clock.settle();
    expect(serverFields(world, "a")?.quantity).toBe(5);
    expect(a.room().attention).toEqual([]);
  });
});

describe("after a restart", () => {
  it("applies what changed on the server while the device was away, without a notice", async () => {
    const record = world.items.get(ROOM_ID)?.get("a");
    if (!record) throw new Error("fixture");
    world.items.get(ROOM_ID)?.set("a", {
      ...record,
      rowVersion: 2,
      fields: { ...record.fields, purchaseStatus: "Purchased" },
      updatedAt: { seconds: Math.floor(clock.now() / 1000), nanoseconds: 5 },
      updatedByUid: "host",
      purchaseUpdatedByUid: "host",
    });
    const b = member();
    await clock.settle();

    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(b.room().attention).toEqual([]);
    expect(b.sync.getState().notices).toEqual([]);
    expect(b.stored().find((record) => record.itemId === "a")).toMatchObject({
      rowVersion: 2,
      updatedAt: { seconds: Math.floor(clock.now() / 1000), nanoseconds: 5 },
    });
  });

  it("holds a change of the device that was never sent until the user decides", async () => {
    const local = ITEMS.map((item) =>
      item.id === "a"
        ? { ...item, purchaseStatus: "Purchased" as const }
        : item,
    );
    const b = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: local,
      replicas: replicasOf(ITEMS),
    });
    await clock.settle();

    expect(commits("member")).toBe(0);
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(b.room().attention).toHaveLength(1);
    expect(b.room().attention[0]).toMatchObject({
      kind: "held",
      itemId: "a",
      canReapply: true,
    });

    b.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle();
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    expect(b.room().attention).toEqual([]);
  });

  it("takes the server's value for a held change that is discarded", async () => {
    const local = ITEMS.map((item) =>
      item.id === "a"
        ? { ...item, purchaseStatus: "Purchased" as const }
        : item,
    );
    const b = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: local,
      replicas: replicasOf(ITEMS),
    });
    await clock.settle();
    b.sync.resolveAttention(ROOM_ID, "a", "discard");
    await clock.settle();

    expect(b.fields("a")?.purchaseStatus).toBe("None");
    expect(commits("member")).toBe(0);
    expect(b.room().attention).toEqual([]);
  });

  /** The server's item "a" at version 2, as another member left it. */
  const moveServer = (patch: Partial<ShoppingItem>): void => {
    const record = world.items.get(ROOM_ID)?.get("a");
    if (!record) throw new Error("fixture");
    world.items.get(ROOM_ID)?.set("a", {
      ...record,
      rowVersion: 2,
      fields: { ...record.fields, ...patch },
      updatedAt: { seconds: Math.floor(clock.now() / 1000), nanoseconds: 5 },
      updatedByUid: "host",
      purchaseUpdatedByUid: "host",
    });
  };

  // 2026-12-13の決定：送り直すのは、端末が変えた項目だけ（開き直した後も）。
  it("sends only what the device changed before the restart, and keeps the other member's status", async () => {
    moveServer({ purchaseStatus: "Purchased" });
    const local = ITEMS.map((item) =>
      item.id === "a" ? { ...item, remarks: "列長い" } : item,
    );
    const b = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: local,
      // The item as it last agreed with the server: no memo, not purchased.
      replicas: replicasOf(ITEMS),
    });
    await clock.settle();

    expect(b.room().attention).toHaveLength(1);
    expect(b.room().attention[0]).toMatchObject({
      kind: "held",
      canReapply: true,
      changes: [{ kind: "purchase", fields: { remarks: "列長い" } }],
    });
    expect(commits("member")).toBe(0);

    b.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle();

    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      remarks: "列長い",
    });
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.room().attention).toEqual([]);
    expect(commits("member")).toBe(1);
  });

  it("follows the server when it already holds what the device changed before the restart", async () => {
    // The change arrived, the answer did not; another member went on.
    moveServer({ purchaseStatus: "Purchased", remarks: "列長い" });
    const local = ITEMS.map((item) =>
      item.id === "a" ? { ...item, remarks: "列長い" } : item,
    );
    const b = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: local,
      replicas: replicasOf(ITEMS),
    });
    await clock.settle();

    expect(b.room().attention).toEqual([]);
    expect(commits("member")).toBe(0);
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
  });

  it("offers the whole difference when the device holds no record of the last agreement", async () => {
    moveServer({ purchaseStatus: "Purchased" });
    const local = ITEMS.map((item) =>
      item.id === "a" ? { ...item, remarks: "列長い" } : item,
    );
    const b = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: local,
      replicas: [],
    });
    await clock.settle();

    expect(b.room().attention).toHaveLength(1);
    expect(b.room().attention[0].changes).toEqual([
      {
        kind: "purchase",
        fields: expect.objectContaining({
          purchaseStatus: "None",
          remarks: "列長い",
        }),
      },
    ]);
  });

  // 申し送り：受信の起点。保存した版より後だけを聞き、件数と版の合計で照合する。
  it("listens from the latest stored time and reads only what changed", async () => {
    const first = member();
    await clock.settle();
    const stored = first.stored();
    first.sync.stop();
    expect(stored.every((record) => record.updatedAt)).toBe(true);
    world.calls.length = 0;

    await world.serverFor("host").commitItemOperations(ROOM_ID, "host", [
      {
        operationId: "host-1",
        itemId: "b",
        expectedVersion: 1,
        kind: "purchase",
        fields: {
          purchaseStatus: "Purchased",
          limitedPurchasedQuantity: null,
          price: 500,
          remarks: "",
        },
      },
    ]);
    const second = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: first.items(),
      replicas: stored,
    });
    await clock.settle();

    expect(second.fields("b")?.purchaseStatus).toBe("Purchased");
    expect(world.calls.filter((call) => call.endsWith("listItems"))).toEqual(
      [],
    );
    expect(second.applied).toHaveLength(1);
    expect(second.applied[0].updates.map((update) => update.itemId)).toEqual([
      "b",
    ]);
  });

  // 参加で保存した記録（サーバーの時刻と、削除済みの品目を持つ）から始める端末は、
  // 最初の同期でも、参加の後に変わった分だけを受け取る。全件を読み直さない。
  it("starts from the records of the join, and reads nothing of the room again", async () => {
    const a = host();
    await clock.settle();
    a.remove("c");
    await clock.settle(1_000);
    expect(world.items.get(ROOM_ID)?.get("c")?.deleted).toBe(true);

    // The join: the room is read once, and what was read is stored.
    let joinedWith: ReplicaRecord[] = [];
    const actions = createSharingRoomActions({
      session: () => ({ uid: "member", server: world.serverFor("member") }),
      store: {
        links: () => [],
        saveRoomLink: async (_link, records = []) => {
          joinedWith = [...records];
          return {} as RoomLinkRecord;
        },
        putReplicas: async () => {},
        removeRoom: async () => {},
      },
      now: clock.now,
      random: countingRandom(),
    });
    const snapshot = await actions.loadRoom(ROOM_ID);
    await actions.attachRoom(snapshot, EVENT_NAME);
    expect(joinedWith.map((record) => record.itemId)).toEqual(["a", "b", "c"]);
    const newest = world.items.get(ROOM_ID)!.get("c")!.updatedAt;

    world.calls.length = 0;
    const cursors: unknown[] = [];
    const b = createSyncDevice(
      {
        serverFor(uid) {
          const server = world.serverFor(uid);
          return {
            ...server,
            watchItems(roomId, after, handlers) {
              cursors.push(after);
              return server.watchItems(roomId, after, handlers);
            },
          };
        },
      },
      clock,
      {
        uid: "member",
        role: "member",
        // The event the room was taken in as: the items the room holds now.
        items: ITEMS.filter((item) => item.id !== "c"),
        replicas: joinedWith,
      },
    );
    await clock.settle();

    expect(b.room().phase).toBe("live");
    expect(b.room().attention).toEqual([]);
    expect(cursors).toEqual([newest]);
    expect(world.calls.filter((call) => call === "member listItems")).toEqual(
      [],
    );
    expect(b.applied).toEqual([]);
    expect(b.items().map((item) => item.id)).toEqual(["a", "b"]);

    a.edit("b", { purchaseStatus: "Purchased" });
    await clock.settle(1_000);
    expect(b.fields("b")?.purchaseStatus).toBe("Purchased");
    expect(b.applied).toHaveLength(1);
    expect(world.calls.filter((call) => call === "member listItems")).toEqual(
      [],
    );
  });
});

describe("the room and the account", () => {
  it("follows no room while signed out, and starts when an account signs in", async () => {
    const b = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: ITEMS,
      signedIn: false,
    });
    await clock.settle();
    expect(b.sync.getState().rooms).toEqual([]);
    expect(world.calls).toEqual([]);

    b.setSession("member");
    await clock.settle();
    expect(b.room().phase).toBe("live");
  });

  it("follows no room of another account", async () => {
    const b = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: ITEMS,
      signedIn: false,
    });
    b.setSession("third");
    await clock.settle();
    expect(b.sync.getState().rooms).toEqual([]);
  });

  it("stops when the room is closed", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    await world.serverFor("host").closeRoom(ROOM_ID);
    await clock.settle();

    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "room_closed",
    });
    expect(a.room()).toMatchObject({
      phase: "stopped",
      stopCode: "room_closed",
    });
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(commits("member")).toBe(0);
  });

  it("stops when the member is no longer in the room", async () => {
    const b = member();
    await clock.settle();
    await world.serverFor("member").leaveRoom({
      roomId: ROOM_ID,
      uid: "member",
      lists: { hostedRoomIds: [], joinedRoomIds: [] },
    });
    await clock.settle();
    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "member_inactive",
    });
  });

  it("stops sending when the server has turned writes off", async () => {
    const b = member();
    await clock.settle();
    if (world.gate) world.gate = { ...world.gate, writesEnabled: false };
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();

    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "sharing_disabled",
    });
    // The device's change stays on the device.
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(serverFields(world, "a")?.purchaseStatus).toBe("None");
  });

  it("ends the session when the room link is removed", async () => {
    const b = member();
    await clock.settle();
    b.setLinks([]);
    await clock.settle();
    expect(b.sync.getState().rooms).toEqual([]);
    expect(world.listenerCount()).toBe(0);
  });

  // 2026-12-13の決定：担当が別のtabへ移ったtabは、閉じたときと同じく送受信を止める。
  it("ends the session when another tab takes the role, and holds what was not sent until the role returns", async () => {
    const b = member();
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    b.setLock({ role: "follower", takenOver: false, movedAway: true });
    await clock.settle();

    expect(b.sync.getState().rooms).toEqual([]);
    expect(world.listenerCount()).toBe(0);
    expect(commits("member")).toBe(0);

    b.setLock({ role: "owner", takenOver: true });
    await clock.settle();

    expect(b.room().phase).toBe("live");
    expect(b.room().attention).toMatchObject([
      { itemId: "a", kind: "held", canReapply: true },
    ]);
    expect(commits("member")).toBe(0);
  });
  it("tells the others that the app is open, every two minutes", async () => {
    member();
    await clock.settle();
    const touches = () =>
      world.calls.filter((call) => call === "member touchMember").length;
    expect(touches()).toBe(0);
    await clock.settle(2 * 60_000);
    expect(touches()).toBe(1);
    await clock.settle(2 * 60_000);
    expect(touches()).toBe(2);
  });

  // 無料枠の超過（quota_exceeded）は10分おきに送り直す。account の room 数の上限
  // （room_limit）は別の code で、この待ちに入らない。
  it("waits ten minutes after the server reported that the free tier is used up", async () => {
    const b = member();
    await clock.settle();
    world.failNext(
      "commitItemOperations",
      new SharingServerError("quota_exceeded"),
    );
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(b.room()).toMatchObject({ phase: "reconnecting", pendingCount: 1 });
    expect(commits("member")).toBe(1);

    await clock.settle(10 * 60_000 - 1);
    expect(commits("member")).toBe(1);
    await clock.settle(1);
    expect(commits("member")).toBe(2);
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    expect(b.room()).toMatchObject({ phase: "live", pendingCount: 0 });
  });

  it("does not wait for the free tier when the account has too many rooms", async () => {
    const b = member();
    await clock.settle();
    world.failNext(
      "commitItemOperations",
      new SharingServerError("room_limit"),
    );
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(b.room()).toMatchObject({
      phase: "stopped",
      stopCode: "room_limit",
    });

    await clock.settle(10 * 60_000);
    expect(commits("member")).toBe(1);
    expect(b.room().phase).toBe("stopped");
  });
});

// 設計5.1：結び付け先のeventが、roomのitemを1件も含まない場合は、送受信を止める。
describe("an event that holds none of the room's items", () => {
  const OTHER: ShoppingItem[] = [shoppingItem("x"), shoppingItem("y")];
  const ids = (device: SyncDevice): string[] =>
    device.items().map((item) => item.id);
  const serverIds = (): string[] =>
    [...(world.items.get(ROOM_ID)?.values() ?? [])].map(
      (record) => `${record.itemId}${record.deleted ? " (deleted)" : ""}`,
    );
  const callsOf = (uid: string): string[] =>
    world.calls.filter((call) => call.startsWith(`${uid} `));
  const stoppedForItsEvent = {
    phase: "stopped",
    stopCode: null,
    linkStop: "identity-mismatch",
    attention: [],
  };

  it("does not ask the server when the session starts with such an event", async () => {
    const a = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: OTHER,
      replicas: replicasOf(ITEMS),
    });
    await clock.settle();

    expect(a.room()).toMatchObject(stoppedForItsEvent);
    expect(world.calls).toEqual([]);
    expect(world.listenerCount()).toBe(0);
    expect(describeRoomSync(a.room())).toMatchObject({
      tone: "attention",
      label: "共有停止中",
      detail: expect.stringContaining(ROOM_IDENTITY_MISMATCH_TEXT),
    });

    // A change made on that event is not a change of the room.
    a.add(shoppingItem("n"));
    await clock.settle(10 * 60_000);
    expect(world.calls).toEqual([]);
    expect(serverIds()).toEqual(["a", "b", "c"]);
    expect(ids(a)).toEqual(["x", "y", "n"]);
  });

  it("stops when the event is replaced while the room is followed", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    expect(world.listenerCount()).toBe(6);

    a.replace(OTHER);
    await clock.settle();

    expect(a.room()).toMatchObject(stoppedForItsEvent);
    // Nothing of the other event went out, and the room is as it was.
    expect(commits("host")).toBe(0);
    expect(serverIds()).toEqual(["a", "b", "c"]);
    expect(ids(b)).toEqual(["a", "b", "c"]);
    expect(b.sync.getState().notices).toEqual([]);
    // Only the member's listeners are left.
    expect(world.listenerCount()).toBe(3);

    // Nothing arrives either, and nothing made after that is sent.
    world.calls.length = 0;
    b.edit("a", { purchaseStatus: "Purchased" });
    a.add(shoppingItem("n"));
    await clock.settle(10 * 60_000);
    expect(ids(a)).toEqual(["x", "y", "n"]);
    expect(a.applied).toEqual([]);
    expect(callsOf("host")).toEqual([]);

    // The user's "connect again" looks at the event first.
    await a.sync.refresh(ROOM_ID);
    await clock.settle();
    expect(a.room()).toMatchObject(stoppedForItsEvent);
    expect(callsOf("host")).toEqual([]);
  });

  it("starts anew when the event holds the room's items again, and asks before it sends what differs", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    a.replace(OTHER);
    await clock.settle();
    b.edit("b", { purchaseStatus: "Purchased" });
    await clock.settle();

    // The backup that is restored holds an older title of one item.
    a.replace([ITEMS[0], ITEMS[1], { ...ITEMS[2], title: "復元した題名" }]);
    await clock.settle();

    expect(a.room()).toMatchObject({
      phase: "live",
      stopCode: null,
      linkStop: null,
    });
    // What the member changed meanwhile has arrived.
    expect(a.fields("b")?.purchaseStatus).toBe("Purchased");
    // What differs on this device is shown, not sent.
    expect(a.room().attention).toMatchObject([
      { itemId: "c", kind: "held", canReapply: true },
    ]);
    expect(commits("host")).toBe(0);
    expect(serverFields(world, "c")?.title).toBe(ITEMS[2].title);
    expect(b.fields("c")?.title).toBe(ITEMS[2].title);
  });

  it("stops on a member's device as well, and brings nothing of the room into the other event", async () => {
    const b = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: OTHER,
      replicas: replicasOf(ITEMS),
    });
    const a = host();
    await clock.settle();
    a.add(shoppingItem("n"));
    a.edit("a", { title: "新しい題名" });
    await clock.settle();

    expect(b.room()).toMatchObject(stoppedForItsEvent);
    expect(callsOf("member")).toEqual([]);
    expect(ids(b)).toEqual(["x", "y"]);
    expect(b.applied).toEqual([]);
    expect(b.sync.getState().notices).toEqual([]);
  });

  it("leaves a member's replaced event as it is", async () => {
    const b = member();
    await clock.settle();
    b.replace(OTHER);
    await clock.settle();

    expect(b.room()).toMatchObject(stoppedForItsEvent);
    expect(ids(b)).toEqual(["x", "y"]);
    expect(b.applied).toEqual([]);
    expect(commits("member")).toBe(0);
    expect(world.listenerCount()).toBe(0);
  });

  it("decides with the server's items when the device stored none", async () => {
    const a = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: OTHER,
      replicas: [],
    });
    await clock.settle();

    expect(a.room()).toMatchObject(stoppedForItsEvent);
    expect(world.listenerCount()).toBe(0);
    expect(commits("host")).toBe(0);
    expect(a.applied).toEqual([]);
    expect(ids(a)).toEqual(["x", "y"]);
  });

  it("stops at the start when the event is not on the device, and starts when it is there again", async () => {
    const a = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
    });
    a.replace(null);
    await clock.settle();

    expect(a.room()).toMatchObject({
      phase: "stopped",
      stopCode: null,
      linkStop: "event-not-found",
    });
    expect(world.calls).toEqual([]);
    expect(describeRoomSync(a.room()).detail).toContain(
      "共有ルームと結び付いたイベントが見つかりません",
    );

    a.replace(ITEMS);
    await clock.settle();
    expect(a.room()).toMatchObject({ phase: "live", linkStop: null });
  });

  it("keeps following an event that holds one of the room's items", async () => {
    const a = host();
    const b = member();
    await clock.settle();

    // One commit that removes two items and adds another.
    a.replace([ITEMS[0], shoppingItem("x")]);
    await clock.settle();
    expect(a.room()).toMatchObject({ phase: "live", linkStop: null });
    expect(ids(b)).toEqual(["a", "x"]);

    // The last item of the first registration goes; the one added since stays.
    a.remove("a");
    await clock.settle();
    expect(a.room()).toMatchObject({ phase: "live", linkStop: null });
    expect(b.room()).toMatchObject({ phase: "live", linkStop: null });
    expect(ids(b)).toEqual(["x"]);
  });

  it("counts an item this device is still sending as the room's", async () => {
    const a = host();
    await clock.settle();
    world.failNext("commitItemOperations", new SharingServerError("network"));
    a.add(shoppingItem("n"));
    await clock.settle();
    expect(a.room().phase).toBe("reconnecting");

    a.replace([shoppingItem("n")]);
    await clock.settle(2_000);

    expect(a.room()).toMatchObject({ phase: "live", linkStop: null });
    // The deletions were made while the server could not be reached: they
    // wait for the host's word (SHR-OFF-001), and the event stays the room's.
    expect(serverIds()).toEqual(["a", "b", "c", "n"]);
    expect(a.room().attention.map((entry) => entry.kind)).toEqual([
      "offline",
      "offline",
      "offline",
    ]);
    for (const itemId of ["a", "b", "c"])
      a.sync.resolveAttention(ROOM_ID, itemId, "reapply");
    await clock.settle();
    expect(a.room().attention).toEqual([]);
    expect(serverIds()).toEqual([
      "a (deleted)",
      "b (deleted)",
      "c (deleted)",
      "n",
    ]);
  });

  // 規則のとおり、品目が無くなったeventも「1件も含まない」に当たる。
  it("stops when the host deletes the last item, and does not send that deletion", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    a.remove("a");
    a.remove("b");
    await clock.settle();
    expect(a.room().phase).toBe("live");
    expect(ids(b)).toEqual(["c"]);

    a.remove("c");
    await clock.settle();

    expect(a.room()).toMatchObject(stoppedForItsEvent);
    expect(serverIds()).toEqual(["a (deleted)", "b (deleted)", "c"]);
    expect(ids(b)).toEqual(["c"]);
  });

  it("fits any event while the room holds no item", async () => {
    world.items.set(ROOM_ID, new Map());
    const a = host([]);
    await clock.settle();
    expect(a.room()).toMatchObject({ phase: "live", linkStop: null });

    a.add(shoppingItem("n"));
    await clock.settle();
    expect(a.room()).toMatchObject({ phase: "live", linkStop: null });
    expect(serverIds()).toEqual(["n"]);
  });
});

describe("notices", () => {
  it("tells what another member changed, and who joined and left", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(a.sync.getState().notices.map((notice) => notice.text)).toEqual([
      "メンバー1さんが「サークルa / 新刊a」を「購入済」にしました。",
    ]);
    // The device that made the change is not told about it.
    expect(b.sync.getState().notices).toEqual([]);

    await world.serverFor("third").leaveRoom({
      roomId: ROOM_ID,
      uid: "third",
      lists: { hostedRoomIds: [], joinedRoomIds: [] },
    });
    await clock.settle();
    expect(a.sync.getState().notices.map((notice) => notice.text)).toContain(
      "メンバー2さんが退出しました。",
    );
  });

  it("sums up several changes that arrive together", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.editMany({
      a: { purchaseStatus: "Purchased" },
      b: { purchaseStatus: "SoldOut" },
    });
    await clock.settle();
    expect(a.sync.getState().notices.map((notice) => notice.text)).toEqual([
      "メンバー1さんが2件のアイテムを変更しました。",
    ]);
  });

  // SHR-DEC-258：まとめて届いた削除は、「変更」にまとめず、削除として知らせる。
  it("tells deletions that arrive together as deletions", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    a.remove("a");
    a.remove("b");
    await clock.settle();
    // Without execute lists on the device, nothing left one: the panel only.
    expect(b.sync.getState().notices).toMatchObject([
      { text: "ホストさんが2件のアイテムを削除しました。" },
    ]);
    expect(b.sync.getState().notices[0]?.announce).toBeUndefined();
  });

  // SHR-DEC-146：循環クリックで購入状態を進めても、同じ人・同じアイテムのお知らせは、最後の1件だけを残す。
  it("keeps only the last of the statuses one member steps an item through", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.edit("b", { purchaseStatus: "SoldOut" });
    await clock.settle();
    for (const purchaseStatus of ["Purchased", "SoldOut", "Absent"] as const) {
      b.edit("a", { purchaseStatus });
      await clock.settle();
    }
    // The notice about the other item stays; of item "a", only the last.
    expect(a.sync.getState().notices.map((notice) => notice.text)).toEqual([
      "メンバー1さんが「サークルb / 新刊b」を「売切」にしました。",
      "メンバー1さんが「サークルa / 新刊a」を「欠席」にしました。",
    ]);
    // Going back to a status that was told before: it is the last one again.
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(a.sync.getState().notices.map((notice) => notice.text)).toEqual([
      "メンバー1さんが「サークルb / 新刊b」を「売切」にしました。",
      "メンバー1さんが「サークルa / 新刊a」を「購入済」にしました。",
    ]);
    // Each one is a new notice (the unread mark follows the ids).
    const ids = a.sync.getState().notices.map((notice) => notice.id);
    expect(ids[1]).toBeGreaterThan(ids[0]);
  });

  it("does not replace the notice of another member about the same item", async () => {
    const a = host();
    const b = member();
    const c = member("third");
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    c.edit("a", { purchaseStatus: "SoldOut" });
    await clock.settle();
    expect(a.sync.getState().notices.map((notice) => notice.text)).toEqual([
      "メンバー1さんが「サークルa / 新刊a」を「購入済」にしました。",
      "メンバー2さんが「サークルa / 新刊a」を「売切」にしました。",
    ]);
  });

  // SHR-DEC-145：限数の買えた数の変更は、「金額またはメモ」とは言わない。
  it("tells the count bought of a limited item as such", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.edit("b", {
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 1,
    });
    await clock.settle();
    b.edit("b", { limitedPurchasedQuantity: 2 });
    await clock.settle();
    b.edit("b", { price: 700 });
    await clock.settle();
    expect(a.sync.getState().notices.map((notice) => notice.text)).toEqual([
      "メンバー1さんが「サークルb / 新刊b」を「限数」にしました。",
      "メンバー1さんが「サークルb / 新刊b」の購入数を 2/3 に変更しました。",
      "メンバー1さんが「サークルb / 新刊b」の金額またはメモを変更しました。",
    ]);
  });

  // 2026-12-16：止める設定は、未読の印だけを止める。通知そのものは残す。
  it("keeps the notices of others' changes while the unread mark is turned off", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.edit("b", { purchaseStatus: "SoldOut" });
    await clock.settle();
    a.sync.setNoticesMuted(true);
    // Turning the mark off removes nothing that was already noted.
    expect(a.sync.getState().notices).toHaveLength(1);
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(a.sync.getState()).toMatchObject({
      notices: [{ tone: "info" }, { tone: "info" }],
      noticesMuted: true,
    });
    expect(a.fields("a")?.purchaseStatus).toBe("Purchased");
  });

  // SHR-UX-008：通知を止める設定は、この端末に保存し、次に開いたときも有効にする。
  it("keeps the choice to turn the notices off for the next start on the device", async () => {
    const settings = createDeviceSettingsStore();
    const first = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
      settings,
    });
    await clock.settle();
    first.sync.setNoticesMuted(true);
    await clock.settle();
    expect(settings.stored).toEqual({ noticesMuted: true });
    first.sync.stop();

    const second = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
      settings,
    });
    const b = member();
    await clock.settle();
    expect(second.sync.getState().noticesMuted).toBe(true);
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(second.sync.getState().notices).toHaveLength(1);
    expect(second.sync.getState().noticesMuted).toBe(true);
    expect(second.fields("a")?.purchaseStatus).toBe("Purchased");

    second.sync.setNoticesMuted(false);
    await clock.settle();
    expect(settings.stored).toEqual({ noticesMuted: false });
  });

  it("lets a choice made in the tab stand over the stored one", async () => {
    const settings = createDeviceSettingsStore({ noticesMuted: true });
    const a = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
      settings,
    });
    // Before the stored settings have been read.
    a.sync.setNoticesMuted(false);
    await clock.settle();
    expect(a.sync.getState().noticesMuted).toBe(false);
    expect(settings.stored).toEqual({ noticesMuted: false });
  });

  it("turns the notices off for the tab when the choice cannot be stored", async () => {
    const settings = createDeviceSettingsStore();
    settings.refuseStore = true;
    const a = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
      settings,
    });
    const b = member();
    await clock.settle();
    a.sync.setNoticesMuted(true);
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(a.sync.getState()).toMatchObject({
      notices: [{ tone: "info" }],
      noticesMuted: true,
    });
    expect(settings.stored).toEqual({ noticesMuted: false });
    expect(a.room().phase).toBe("live");
  });

  it("removes a notice the user closed", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    const [notice] = a.sync.getState().notices;
    a.sync.dismissNotice(notice.id);
    await clock.settle();
    expect(a.sync.getState().notices).toEqual([]);
  });
});

describe("the application refuses a change from outside for a while", () => {
  it("tries again later and shows nothing", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    a.refuseApply = true;
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(a.fields("a")?.purchaseStatus).toBe("None");

    a.refuseApply = false;
    await clock.settle(2_000);
    expect(a.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(a.room().attention).toEqual([]);
  });

  it("sends a change of the device made while a received one is waiting", async () => {
    const a = host();
    const b = member();
    await clock.settle();
    a.refuseApply = true;
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    // The host's device still shows the old state and changes another field.
    a.edit("a", { title: "改題" });
    await clock.settle();
    a.refuseApply = false;
    await clock.settle(2_000);

    // The content change was made on an older version: the user decides.
    expect(a.room().attention).toHaveLength(1);
    a.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle(2_000);
    expect(serverFields(world, "a")).toMatchObject({
      title: "改題",
      purchaseStatus: "Purchased",
    });
    expect(a.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
  });
});

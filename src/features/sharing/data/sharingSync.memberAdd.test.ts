/**
 * What a member who is not the host adds to a room, and changes and deletes
 * of it afterwards (`sharing-fs-v3`; plan chapter 11, stage 2; requirements
 * SHR-ADD-001 to SHR-ADD-012). The server is the fake one, which refuses
 * what the rules refuse; the rules themselves are tested in the emulator.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  EVENT_NAME,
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
import { SHARING_LIMITS } from "../domain/shareability";
import { describeItemAddedBy } from "../domain/syncState";
import {
  MEMBER_CONTENT_NOTICE,
  OFFLINE_CONTENT_NOTICE,
  UNSHAREABLE_NOTICE,
} from "./sharingSync";

const ITEMS: ShoppingItem[] = [
  shoppingItem("a"),
  shoppingItem("b", { quantity: 3 }),
  shoppingItem("c"),
];

/** An item as the app's own "add" makes it. */
const added = (
  id: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem =>
  shoppingItem(id, { source: "app", protectionLevel: "full", ...overrides });

let clock: ManualClock;
let world: FakeSharingWorld;
/** Every request that writes items, in order: who sent which operations. */
let requests: Array<{ uid: string; role: unknown; operations: string[] }>;

beforeEach(() => {
  clock = createManualClock();
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS, ["member", "third"]);
  requests = [];
});

const device = (
  uid: string,
  options: Partial<SyncDeviceOptions> = {},
): SyncDevice =>
  createSyncDevice(
    {
      serverFor(account) {
        const server = world.serverFor(account);
        return {
          ...server,
          commitItemOperations(roomId, author, operations, role) {
            requests.push({
              uid: account,
              role,
              operations: operations.map(
                (operation) => `${operation.kind} ${operation.itemId}`,
              ),
            });
            return server.commitItemOperations(
              roomId,
              author,
              operations,
              role,
            );
          },
        };
      },
    },
    clock,
    {
      uid,
      role: uid === "host" ? "host" : "member",
      items: ITEMS,
      ...options,
    },
  );
const serverItem = (itemId: string) => world.items.get(ROOM_ID)?.get(itemId);
const memberDocument = (uid: string) => {
  const member = world.members.get(ROOM_ID)?.get(uid);
  if (!member) throw new Error("fixture");
  return member;
};
const ids = (target: SyncDevice): string[] =>
  target
    .items()
    .map((item) => item.id)
    .sort();
const notices = (target: SyncDevice): string[] =>
  target.sync.getState().notices.map((notice) => notice.text);
const network = (): SharingServerError => new SharingServerError("network");
/** The room as if `uid` had already added `count` items (and deleted them). */
const fillOwnList = (uid: string, count: number): void => {
  world.members.get(ROOM_ID)?.set(uid, {
    ...memberDocument(uid),
    addedItemIds: Array.from({ length: count }, (_, index) => `old-${index}`),
  });
};

describe("a member's add", () => {
  // SHR-ADD-001、SHR-ADD-002：memberが1件追加すると、roomへ送られ、全員へ届く。
  it("goes to the room in one request of its own, and reaches every device", async () => {
    const a = device("host");
    const b = device("member");
    const c = device("third");
    await clock.settle();
    b.add(added("x", { title: "追加した本" }));
    await clock.settle();

    expect(requests).toEqual([
      { uid: "member", role: "member", operations: ["create x"] },
    ]);
    expect(serverItem("x")).toMatchObject({
      rowVersion: 1,
      deleted: false,
      createdByUid: "member",
      updatedByUid: "member",
      lastOperationKind: "create",
      // 購入していない追加には、購入の記録の印を付けない。
      purchaseUpdatedByUid: null,
      purchaseUpdatedAt: null,
    });
    expect(serverFields(world, "x")).toMatchObject({
      title: "追加した本",
      source: "app",
      sheetIdentityFingerprint: null,
    });
    // SHR-ADD-005：同じ書込で、本人のmember文書の一覧へIDが入る。
    expect(memberDocument("member").addedItemIds).toEqual(["x"]);
    expect(memberDocument("third").addedItemIds).toEqual([]);
    for (const other of [a, c]) {
      expect(other.fields("x")).toEqual(serverFields(world, "x"));
      expect(ids(other)).toEqual(["a", "b", "c", "x"]);
    }
    expect(ids(b)).toEqual(["a", "b", "c", "x"]);
    expect(b.room()).toMatchObject({
      phase: "live",
      attention: [],
      pendingCount: 0,
    });
    expect(notices(b)).toEqual([]);
  });

  // SHR-ADD-004：自分が追加したitemを、端末が見分けられる。
  it("is known as the account's own on its device, and on no other", async () => {
    const a = device("host");
    const b = device("member");
    const c = device("third");
    await clock.settle();
    expect(b.room().ownItemIds).toEqual(new Set());
    expect(b.room().memberAdd).toBe("open");
    const before = b.room().ownItemIds;
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    // 追加が無ければ、同じobjectのまま（画面を描き直さない）。
    expect(b.room().ownItemIds).toBe(before);

    // serverの答えの前から、自分のitemとして扱う（追加した直後に直せるように）。
    const release = world.holdNext("commitItemOperations");
    b.add(added("x"));
    await clock.settle();
    expect(serverItem("x")).toBeUndefined();
    expect(b.room().ownItemIds).toEqual(new Set(["x"]));
    release();
    await clock.settle();
    expect(b.room().ownItemIds).toEqual(new Set(["x"]));
    expect(b.room().ownItemIds).toBe(b.room().ownItemIds);
    expect(c.room().ownItemIds).toEqual(new Set());
    // hostの端末には、この区別が無い（どのitemも変えられる）。
    expect(a.room().ownItemIds).toBeUndefined();
    expect(a.room().memberAdd).toBeUndefined();
    // 端末の記録にも、追加した人を持つ。
    expect(b.stored().find((record) => record.itemId === "x")).toMatchObject({
      createdByUid: "member",
    });
    expect(c.stored().find((record) => record.itemId === "x")).toMatchObject({
      createdByUid: "member",
    });
  });

  // SHR-ADD-009：誰が追加したかを、どの端末（hostを含む）も、画面へ出せる。
  it("tells every device who added each item of the room", async () => {
    const a = device("host");
    const b = device("member");
    const c = device("third");
    await clock.settle();
    const seeded = [
      ["a", "host"],
      ["b", "host"],
      ["c", "host"],
    ];
    for (const target of [a, b, c])
      expect([...(target.room().creators ?? [])].sort()).toEqual(seeded);
    const before = a.room().creators;

    // 購入の記録が変わっても、追加した人は変わらない（同じobjectのまま）。
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    expect(a.room().creators).toBe(before);

    b.add(added("x"));
    await clock.settle();
    for (const target of [a, b, c]) {
      expect(target.room().creators?.get("x")).toBe("member");
      expect(describeItemAddedBy(target.room(), "a")).toBe(
        target === a ? "追加した人: 自分" : "追加した人: ホストさん",
      );
    }
    expect(describeItemAddedBy(a.room(), "x")).toBe(
      "追加した人: メンバー1さん",
    );
    expect(describeItemAddedBy(b.room(), "x")).toBe("追加した人: 自分");
    expect(describeItemAddedBy(c.room(), "x")).toBe(
      "追加した人: メンバー1さん",
    );

    // 削除したitemは、数えない。
    b.remove("x");
    await clock.settle();
    for (const target of [a, b, c])
      expect([...(target.room().creators ?? [])].sort()).toEqual(seeded);
  });

  // 設計19.2：購入済みとして追加したitemは、購入の記録も本人のものとして送る。
  it("carries the purchase record when the item is added as bought", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    b.add(added("x", { purchaseStatus: "Purchased", price: 800 }));
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
    ]);
    expect(serverItem("x")).toMatchObject({
      createdByUid: "member",
      purchaseUpdatedByUid: "member",
    });
    expect(serverItem("x")?.purchaseUpdatedAt).not.toBeNull();
    expect(a.fields("x")).toMatchObject({
      purchaseStatus: "Purchased",
      price: 800,
    });
    expect(b.room().attention).toEqual([]);
  });

  // 計画書13章：追加と、購入の記録の変更を、同期が1回で見ても、追加は単独の書込で送る。
  it("is sent alone, before a purchase change found in the same look", async () => {
    const b = device("member");
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    expect(b.add(added("x"))).toBe("open");
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
      ["purchase a"],
    ]);
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    expect(serverItem("x")?.createdByUid).toBe("member");
    expect(b.room()).toMatchObject({ attention: [], pendingCount: 0 });
  });

  // SHR-ADD-001：続けて追加した2件は、1件ずつ送る。
  it("sends two adds made one after the other in two requests", async () => {
    const b = device("member");
    await clock.settle();
    b.add(added("x"));
    await clock.settle();
    b.add(added("y"));
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
      ["create y"],
    ]);
    expect(memberDocument("member").addedItemIds).toEqual(["x", "y"]);
    expect(b.room().ownItemIds).toEqual(new Set(["x", "y"]));
  });

  // SHR-ADD-002：2件以上を1回で追加したもの（まとめての追加）は、送らずに戻す。
  it("is undone when several items arrive in one save", async () => {
    const b = device("member");
    await clock.settle();
    b.replace([...ITEMS, added("x"), added("y")]);
    await clock.settle();

    expect(ids(b)).toEqual(["a", "b", "c"]);
    expect(requests).toEqual([]);
    expect(serverItem("x")).toBeUndefined();
    expect(memberDocument("member").addedItemIds).toEqual([]);
    expect(notices(b)).toContain(MEMBER_CONTENT_NOTICE);
    expect(b.room().ownItemIds).toEqual(new Set());
  });

  // SHR-ADD-002：アプリで追加したもの以外（表・fileからのitem）は、memberからは送らない。
  it("is undone when the item did not come from the app's own add", async () => {
    const b = device("member");
    await clock.settle();
    for (const item of [
      shoppingItem("x"),
      shoppingItem("y", { source: "spreadsheet" }),
    ]) {
      b.add(item);
      await clock.settle();
    }

    expect(ids(b)).toEqual(["a", "b", "c"]);
    expect(requests).toEqual([]);
    expect(b.room().ownItemIds).toEqual(new Set());
  });

  // SHR-DATA-010：上限を超える値のitemは、追加でも送らない（hostの追加と同じ）。
  it("is not sent with a value over a limit of the room", async () => {
    const b = device("member");
    await clock.settle();
    b.add(added("x", { quantity: 1000 }));
    await clock.settle();

    expect(requests).toEqual([]);
    expect(b.room().attention).toEqual([
      expect.objectContaining({
        itemId: "x",
        kind: "unshareable",
        canReapply: false,
      }),
    ]);
    expect(notices(b)).toEqual([UNSHAREABLE_NOTICE]);
    // 利用者が直せば、送る。
    b.edit("x", { quantity: 5 });
    await clock.settle();
    expect(serverFields(world, "x")?.quantity).toBe(5);
    expect(b.room().attention).toEqual([]);
  });
});

describe("what a member does with an item it added", () => {
  const withOwnItem = async () => {
    const a = device("host");
    const b = device("member");
    const c = device("third");
    await clock.settle();
    b.add(added("x"));
    await clock.settle();
    requests = [];
    return { a, b, c };
  };

  // SHR-ADD-004：自分が追加したitemの内容を変えられる。
  it("changes its content, with the purchase record in an order that stays valid", async () => {
    const { a, b, c } = await withOwnItem();
    b.edit("x", { title: "改題", quantity: 2, purchaseStatus: "Purchased" });
    await clock.settle();

    expect(serverFields(world, "x")).toMatchObject({
      title: "改題",
      quantity: 2,
      purchaseStatus: "Purchased",
    });
    expect(serverItem("x")).toMatchObject({
      createdByUid: "member",
      purchaseUpdatedByUid: "member",
    });
    for (const other of [a, c])
      expect(other.fields("x")).toEqual(serverFields(world, "x"));
    expect(b.room().attention).toEqual([]);
    expect(notices(b)).toEqual([]);
    expect(
      requests.every(
        (request) => request.uid === "member" && request.role === "member",
      ),
    ).toBe(true);
  });

  // SHR-ADD-004：自分が追加したitemを削除できる。削除しても、50件の数には残る。
  it("deletes it, and the item stays counted against the account", async () => {
    const { a, b, c } = await withOwnItem();
    b.remove("x");
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["delete x"],
    ]);
    expect(serverItem("x")).toMatchObject({ deleted: true, rowVersion: 2 });
    for (const other of [a, b, c]) expect(ids(other)).toEqual(["a", "b", "c"]);
    expect(memberDocument("member").addedItemIds).toEqual(["x"]);
    expect(b.room().ownItemIds).toEqual(new Set());
    expect(b.room().attention).toEqual([]);
  });

  // 追加した直後（serverの答えの前）の変更も、自分のitemの変更として送る。
  it("changes it before the server has answered the add", async () => {
    const b = device("member");
    await clock.settle();
    const release = world.holdNext("commitItemOperations");
    b.add(added("x"));
    await clock.settle();
    b.edit("x", { title: "すぐに直した題" });
    await clock.settle();
    release();
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
      ["content x"],
    ]);
    expect(serverFields(world, "x")?.title).toBe("すぐに直した題");
    expect(b.fields("x")).toEqual(serverFields(world, "x"));
    expect(b.room().attention).toEqual([]);
  });

  // SHR-ADD-004：ほかのmemberは、そのitemの内容を変えられず、削除もできない。購入の記録は変えられる。
  it("is not changed or deleted by another member, who still records a purchase", async () => {
    const { b, c } = await withOwnItem();
    c.edit("x", { title: "他人の改題", purchaseStatus: "Purchased" });
    await clock.settle();
    expect(serverFields(world, "x")).toMatchObject({
      title: "新刊x",
      purchaseStatus: "Purchased",
    });
    expect(c.fields("x")).toEqual(serverFields(world, "x"));
    expect(notices(c)).toContain(MEMBER_CONTENT_NOTICE);

    c.remove("x");
    await clock.settle();
    expect(serverItem("x")?.deleted).toBe(false);
    expect(ids(c)).toEqual(["a", "b", "c", "x"]);
    expect(requests.map((request) => request.operations)).toEqual([
      ["purchase x"],
    ]);
    expect(b.fields("x")?.purchaseStatus).toBe("Purchased");
  });

  // 今までどおり：memberは、hostが登録したitemの内容を変えられず、削除もできない。
  it("does not make the member's device change what the host registered", async () => {
    const { b } = await withOwnItem();
    b.edit("a", { title: "勝手な改題" });
    b.remove("c");
    await clock.settle();

    expect(b.fields("a")?.title).toBe("新刊a");
    expect(ids(b)).toEqual(["a", "b", "c", "x"]);
    expect(requests).toEqual([]);
    expect(notices(b)).toContain(MEMBER_CONTENT_NOTICE);
  });

  // SHR-ADD-004：hostは、memberが追加したitemも、今までどおり変更・削除できる。追加した人は変わらない。
  it("is changed by the host, and stays the member's own", async () => {
    const { a, b } = await withOwnItem();
    a.edit("x", { title: "hostの改題" });
    await clock.settle();
    expect(serverItem("x")).toMatchObject({
      createdByUid: "member",
      updatedByUid: "host",
    });
    expect(b.fields("x")?.title).toBe("hostの改題");
    expect(b.room().ownItemIds).toEqual(new Set(["x"]));

    b.edit("x", { title: "memberの改題" });
    await clock.settle();
    expect(serverFields(world, "x")?.title).toBe("memberの改題");
    expect(a.fields("x")?.title).toBe("memberの改題");

    a.remove("x");
    await clock.settle();
    expect(serverItem("x")?.deleted).toBe(true);
    expect(ids(b)).toEqual(["a", "b", "c"]);
  });

  // SHR-DEC-057：自分のitemでも、取り込み元は変えない（rulesが断る）。送らずに戻す。
  it("does not send a change of where the item came from", async () => {
    const { b } = await withOwnItem();
    b.edit("x", { source: "spreadsheet", title: "改題" });
    await clock.settle();

    expect(requests).toEqual([]);
    expect(serverFields(world, "x")).toMatchObject({
      source: "app",
      title: "新刊x",
    });
    expect(b.fields("x")).toEqual(serverFields(world, "x"));
  });

  // SHR-ADD-004：再読み込みの後も、端末の記録から、自分のitemを見分ける（serverの答えを待たない）。
  it("is still the account's own after the page was loaded again", async () => {
    const { a, b } = await withOwnItem();
    // The item's last operation is the host's: the IDs of the device that
    // stands for the reload start anew in this harness, and must not meet
    // the ID of the add.
    a.edit("x", { remarks: "hostのメモ" });
    await clock.settle();
    const replicas = b.stored();
    const items = b.items();
    b.sync.stop();
    world.down = network;
    const again = device("member", { replicas, items });
    await clock.settle();
    expect(again.room().ownItemIds).toEqual(new Set(["x"]));

    world.down = null;
    await clock.settle(120_000);
    expect(again.room()).toMatchObject({ phase: "live", attention: [] });
    again.edit("x", { title: "再読み込みの後の改題" });
    await clock.settle();
    expect(serverFields(world, "x")?.title).toBe("再読み込みの後の改題");
  });

  // SHR-ADD-010：追加した人がroomを抜けても、itemは残る。
  it("stays in the room after the account that added it has left", async () => {
    const { a, b, c } = await withOwnItem();
    const room = world.rooms.get(ROOM_ID);
    if (!room) throw new Error("fixture");
    world.rooms.set(ROOM_ID, {
      ...room,
      memberUids: room.memberUids.filter((uid) => uid !== "member"),
    });
    world.members.get(ROOM_ID)?.delete("member");
    world.announce(ROOM_ID);
    await clock.settle(5_000);

    expect(b.room().phase).toBe("stopped");
    expect(serverItem("x")).toMatchObject({
      deleted: false,
      createdByUid: "member",
    });
    for (const other of [a, c]) expect(other.fields("x")).not.toBeNull();
    // hostは、そのitemを今までどおり変えられる。
    a.edit("x", { title: "抜けた後の改題" });
    await clock.settle();
    expect(c.fields("x")?.title).toBe("抜けた後の改題");
  });
});

describe("the limits of a member's adds", () => {
  // SHR-ADD-005：1人50件（削除したitemも数える）。達していれば、追加を始めない。
  it("does not start an add once the account has added its 50 items", async () => {
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount - 1);
    const b = device("member");
    await clock.settle();
    expect(b.room().memberAdd).toBe("open");
    b.add(added("x"));
    await clock.settle();
    expect(serverItem("x")?.createdByUid).toBe("member");
    expect(memberDocument("member").addedItemIds).toHaveLength(50);
    expect(b.room().memberAdd).toBe("own-limit");

    // 保存の前の検査で断る：何も保存しない。
    requests = [];
    expect(b.add(added("y"))).toBe("own-limit");
    await clock.settle();
    expect(requests).toEqual([]);
    expect(serverItem("y")).toBeUndefined();
    expect(ids(b)).toEqual(["a", "b", "c", "x"]);
    expect(b.room().attention).toEqual([]);
    expect(notices(b)).toEqual([]);
    // ほかのmemberの数とは別。
    const c = device("third");
    await clock.settle();
    expect(c.room().memberAdd).toBe("open");
  });

  // 画面の入口は、同期の状態の`memberAdd`を読む。開いている間に上限へ達したら、その値が変わる。
  it("says so to the screens as soon as the limit is reached while the room is open", async () => {
    const b = device("member");
    await clock.settle();
    expect(b.room().memberAdd).toBe("open");
    // ほかの端末で、同じaccountが49件を追加した（その知らせが、開いている間に届く）。
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount - 1);
    world.announce(ROOM_ID);
    await clock.settle();
    expect(b.room().memberAdd).toBe("open");

    const release = world.holdNext("commitItemOperations");
    expect(b.add(added("x"))).toBe("open");
    await clock.settle();
    // serverの答えの前から、50件目として数える。
    expect(b.room().memberAdd).toBe("own-limit");
    release();
    await clock.settle();
    expect(memberDocument("member").addedItemIds).toHaveLength(50);
    expect(b.room().memberAdd).toBe("own-limit");
  });

  // SHR-DEC-069：検査を通った後で、端末が上限に先に気付いたとき。itemを消さず、「要確認」に示す。
  it("keeps the item and asks the user when the limit is learned after the check", async () => {
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount - 1);
    const b = device("member");
    await clock.settle();
    // ほかの端末で、同じaccountが50件目を追加した。その知らせが、保存と同期の間に届く。
    world.holdListeners();
    expect(b.add(added("y"))).toBe("open");
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount);
    world.announce(ROOM_ID);
    world.releaseListeners();
    await clock.settle();

    expect(requests).toEqual([]);
    expect(serverItem("y")).toBeUndefined();
    expect(ids(b)).toEqual(["a", "b", "c", "y"]);
    expect(b.room().attention).toEqual([
      expect.objectContaining({
        itemId: "y",
        kind: "unshareable",
        canReapply: false,
      }),
    ]);
    expect(notices(b)).toEqual([UNSHAREABLE_NOTICE]);
  });

  // SHR-ADD-005：送る前の追加も数える（49件の後の1件は、送る前に直しても送れる）。
  it("counts an add that waits to be sent, but not against itself", async () => {
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount - 1);
    const b = device("member");
    await clock.settle();
    // 1つめの書込（購入の記録）が終わるまで、追加は送る前のまま待つ。
    const release = world.holdNext("commitItemOperations");
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    b.add(added("x"));
    await clock.settle();
    expect(requests.map((request) => request.operations)).toEqual([
      ["purchase a"],
    ]);
    expect(b.room().memberAdd).toBe("own-limit");
    b.edit("x", { title: "送る前に直した題" });
    await clock.settle();
    expect(b.room().attention).toEqual([]);
    release();
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["purchase a"],
      ["create x"],
    ]);
    expect(serverFields(world, "x")?.title).toBe("送る前に直した題");
    expect(b.room().attention).toEqual([]);
    expect(memberDocument("member").addedItemIds).toHaveLength(50);
  });

  // SHR-ADD-005、設計19.2：serverが断った追加（51件目）は、今の拒否と同じ。端末のitemを消し、「要確認」に示す。
  it("removes the item and asks the user when the server refuses the 51st", async () => {
    const b = device("member");
    await clock.settle();
    // ほかの端末で、同じaccountが50件を追加した。この端末は、まだ知らない。
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount);
    b.add(added("x"));
    await clock.settle(5_000);

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
    ]);
    expect(serverItem("x")).toBeUndefined();
    expect(ids(b)).toEqual(["a", "b", "c"]);
    expect(b.room().attention).toEqual([
      expect.objectContaining({
        itemId: "x",
        kind: "failed",
        canReapply: false,
      }),
    ]);
    expect(b.room().ownItemIds).toEqual(new Set());
    expect(b.room().phase).toBe("live");
    expect(memberDocument("member").addedItemIds).toHaveLength(50);
  });

  // SHR-ADD-005：roomの600件。達していれば、追加を始めない。
  it("does not start an add while the room holds its 600 items", async () => {
    const many = Array.from(
      { length: SHARING_LIMITS.roomItemCount },
      (_, index) => shoppingItem(`i${String(index).padStart(3, "0")}`),
    );
    seedRoom(world, many, ["member"]);
    const b = device("member", { items: many });
    await clock.settle();
    expect(b.room().memberAdd).toBe("room-limit");
    expect(b.add(added("x"))).toBe("room-limit");
    await clock.settle();

    expect(requests).toEqual([]);
    expect(serverItem("x")).toBeUndefined();
    expect(b.item("x")).toBeUndefined();
    expect(b.room().attention).toEqual([]);
  });

  // roomが止まっている間は、追加できる状態として示さない。
  it("says that the room is not ready for an add once it has stopped", async () => {
    const b = device("member");
    await clock.settle();
    expect(b.room().memberAdd).toBe("open");
    const room = world.rooms.get(ROOM_ID);
    if (!room) throw new Error("fixture");
    world.rooms.set(ROOM_ID, { ...room, status: "closed", closedAt: 1 });
    world.announce(ROOM_ID);
    await clock.settle(5_000);

    expect(b.room().phase).toBe("stopped");
    expect(b.room().memberAdd).toBe("unready");
  });
});

describe("a member's add while the server cannot be reached", () => {
  const offline = async (target: SyncDevice): Promise<void> => {
    world.failNext("getRoom", network());
    target.hint("offline");
    await clock.settle();
    expect(target.room().phase).toBe("reconnecting");
  };

  // SHR-ADD-007：つながっていない間の追加は、hostの内容の変更と同じ。自動では送らず、outboxにも入れない。
  it("is not sent by itself, and is sent when the member says so", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    await offline(b);
    b.add(added("x"));
    await clock.settle(2_000);

    expect(b.room().phase).toBe("live");
    expect(serverItem("x")).toBeUndefined();
    expect(b.room().attention).toEqual([
      expect.objectContaining({
        itemId: "x",
        kind: "offline",
        canReapply: true,
      }),
    ]);
    expect(notices(b)).toContain(OFFLINE_CONTENT_NOTICE);
    expect(b.outbox()).toEqual([]);
    expect(ids(b)).toEqual(["a", "b", "c", "x"]);

    b.sync.resolveAttention(ROOM_ID, "x", "reapply");
    await clock.settle();
    expect(serverItem("x")).toMatchObject({
      createdByUid: "member",
      deleted: false,
    });
    expect(memberDocument("member").addedItemIds).toEqual(["x"]);
    expect(a.fields("x")).toEqual(serverFields(world, "x"));
    expect(b.room().attention).toEqual([]);
  });

  it("is taken back when the member gives it up", async () => {
    const b = device("member");
    await clock.settle();
    await offline(b);
    b.add(added("x"));
    await clock.settle(2_000);

    b.sync.resolveAttention(ROOM_ID, "x", "discard");
    await clock.settle();
    expect(ids(b)).toEqual(["a", "b", "c"]);
    expect(serverItem("x")).toBeUndefined();
    expect(requests).toEqual([]);
    expect(b.room().attention).toEqual([]);
    expect(b.room().ownItemIds).toEqual(new Set());
  });

  // SHR-ADD-007：自分のitemの内容の変更・削除も、つながっていない間は自動では送らない。
  it("holds a change and a delete of the member's own item in the same way", async () => {
    const b = device("member");
    await clock.settle();
    b.add(added("x"));
    await clock.settle();
    b.add(added("y"));
    await clock.settle();
    requests = [];
    await offline(b);
    b.edit("x", { title: "つながらない間の改題" });
    b.remove("y");
    await clock.settle(2_000);

    expect(requests).toEqual([]);
    expect(b.outbox()).toEqual([]);
    expect(
      b
        .room()
        .attention.map((entry) => [entry.itemId, entry.kind, entry.canReapply]),
    ).toEqual([
      ["x", "offline", true],
      ["y", "offline", true],
    ]);

    b.sync.resolveAttention(ROOM_ID, "x", "reapply");
    b.sync.resolveAttention(ROOM_ID, "y", "reapply");
    await clock.settle();
    expect(serverFields(world, "x")?.title).toBe("つながらない間の改題");
    expect(serverItem("y")?.deleted).toBe(true);
    expect(b.room().attention).toEqual([]);
  });

  // 答えが届かなかった追加は、同じIDで送り直す。二重には追加されない。
  it("sends an add whose answer was lost again under the same ID", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", network(), { after: true });
    b.add(added("x"));
    await clock.settle(60_000);

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
      ["create x"],
    ]);
    expect(serverItem("x")).toMatchObject({ rowVersion: 1, deleted: false });
    expect(memberDocument("member").addedItemIds).toEqual(["x"]);
    expect(b.room()).toMatchObject({ attention: [], pendingCount: 0 });
    expect(ids(b)).toEqual(["a", "b", "c", "x"]);
  });
});

// SHR-DEC-067：1件ずつの追加は、保存の前の検査が通した印で見分ける。続けて入っても、1件ずつ順に送る。
describe("several adds of a member, one after the other", () => {
  it("sends two adds found in one look, each in a request of its own", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    expect(b.add(added("x"))).toBe("open");
    expect(b.add(added("y"))).toBe("open");
    await clock.settle();

    expect(requests).toEqual([
      { uid: "member", role: "member", operations: ["create x"] },
      { uid: "member", role: "member", operations: ["create y"] },
    ]);
    expect(memberDocument("member").addedItemIds).toEqual(["x", "y"]);
    expect(b.room().ownItemIds).toEqual(new Set(["x", "y"]));
    expect(b.room()).toMatchObject({ attention: [], pendingCount: 0 });
    expect(notices(b)).toEqual([]);
    expect(ids(a)).toEqual(["a", "b", "c", "x", "y"]);
    // serverが答えた追加は、端末の控えに残さない。
    expect(b.memberAdds.size).toBe(0);
  });

  it("sends three adds and a purchase change of one look, the adds first", async () => {
    const b = device("member");
    await clock.settle();
    b.add(added("x"));
    b.edit("a", { purchaseStatus: "Purchased" });
    b.add(added("y"));
    b.add(added("z"));
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
      ["create y"],
      ["create z"],
      ["purchase a"],
    ]);
    expect(memberDocument("member").addedItemIds).toEqual(["x", "y", "z"]);
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    expect(b.room()).toMatchObject({ attention: [], pendingCount: 0 });
  });

  // SHR-ADD-002：まとめての追加（検査を通していない複数のitem）は、今までどおり戻す。
  it("still undoes several items of one save, beside an add of its own", async () => {
    const b = device("member");
    await clock.settle();
    b.add(added("x"));
    b.replace([...b.items(), added("y"), added("z")]);
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
    ]);
    expect(ids(b)).toEqual(["a", "b", "c", "x"]);
    expect(serverItem("y")).toBeUndefined();
    expect(serverItem("z")).toBeUndefined();
    expect(memberDocument("member").addedItemIds).toEqual(["x"]);
    expect(notices(b)).toContain(MEMBER_CONTENT_NOTICE);
    expect(b.room().ownItemIds).toEqual(new Set(["x"]));
  });

  // 検査を通していない1件（検査を回った保存）は、1件でも送らない。
  it("does not send a single new item that was not put to the check", async () => {
    const b = device("member");
    await clock.settle();
    b.replace([...b.items(), added("y")]);
    await clock.settle();

    expect(requests).toEqual([]);
    expect(ids(b)).toEqual(["a", "b", "c"]);
    expect(notices(b)).toContain(MEMBER_CONTENT_NOTICE);
  });

  // SHR-ADD-005：通した追加は、その場で数える（画面の状態の遅れに左右されない）。
  it("counts what it let through at once: the 51st is refused before it is saved", async () => {
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount - 2);
    const b = device("member");
    await clock.settle();
    expect(b.add(added("x"))).toBe("open");
    expect(b.add(added("y"))).toBe("open");
    expect(b.add(added("z"))).toBe("own-limit");
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
      ["create y"],
    ]);
    expect(ids(b)).toEqual(["a", "b", "c", "x", "y"]);
    expect(memberDocument("member").addedItemIds).toHaveLength(50);
    expect(b.room().attention).toEqual([]);
  });

  it("counts what it let through against the room's 600 items as well", async () => {
    const many = Array.from(
      { length: SHARING_LIMITS.roomItemCount - 1 },
      (_, index) => shoppingItem(`i${String(index).padStart(3, "0")}`),
    );
    seedRoom(world, many, ["member"]);
    const b = device("member", { items: many });
    await clock.settle();
    expect(b.add(added("x"))).toBe("open");
    expect(b.add(added("y"))).toBe("room-limit");
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["create x"],
    ]);
    expect(b.item("y")).toBeUndefined();
  });

  // 同じ保存について2回聞かれても、2件とは数えない。
  it("answers again for the same item without counting it twice", async () => {
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount - 1);
    const b = device("member");
    await clock.settle();
    expect(b.sync.admitMemberAdd(EVENT_NAME, "x")).toBe("open");
    expect(b.sync.admitMemberAdd(EVENT_NAME, "x")).toBe("open");
    expect(b.sync.admitMemberAdd(EVENT_NAME, "y")).toBe("own-limit");
    // ほかのevent、hostの端末には、答えない。
    expect(b.sync.admitMemberAdd("別のイベント", "x")).toBe("unready");
    const a = device("host");
    await clock.settle();
    expect(a.sync.admitMemberAdd(EVENT_NAME, "q")).toBe("unready");
  });

  // 検査を通ったのに保存されなかった追加（保存の失敗）は、数に残さない。
  it("gives the place back when an add it let through was never saved", async () => {
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount - 1);
    const b = device("member");
    await clock.settle();
    expect(b.sync.admitMemberAdd(EVENT_NAME, "ghost")).toBe("open");
    expect(b.add(added("y"))).toBe("own-limit");
    await clock.settle(61_000);
    expect(b.add(added("y"))).toBe("open");
    await clock.settle();

    expect(serverItem("y")?.createdByUid).toBe("member");
    expect(b.memberAdds.size).toBe(0);
  });

  // roomの状態が分からない間（始まる前、止まった後）は、通さない。
  it("lets nothing through before the event was compared, or after the room stopped", async () => {
    const b = device("member");
    expect(b.add(added("x"))).toBe("unready");
    await clock.settle();
    const room = world.rooms.get(ROOM_ID);
    if (!room) throw new Error("fixture");
    world.rooms.set(ROOM_ID, { ...room, status: "closed", closedAt: 1 });
    world.announce(ROOM_ID);
    await clock.settle(5_000);
    expect(b.add(added("x"))).toBe("unready");
    expect(ids(b)).toEqual(["a", "b", "c"]);
  });
});

// SHR-DEC-066：送る前の追加の印を端末に保存し、tabを開き直した後も、memberの追加として送れる。
describe("a member's add after the tab was opened again", () => {
  const offline = async (target: SyncDevice): Promise<void> => {
    world.failNext("getRoom", network());
    target.hint("offline");
    await clock.settle();
    expect(target.room().phase).toBe("reconnecting");
  };
  /** The same device after a reload: its event and its sharing database. */
  const reloaded = (before: SyncDevice): SyncDevice => {
    before.sync.stop();
    return device("member", {
      replicas: before.stored(),
      items: before.items(),
      memberAdds: before.memberAdds,
    });
  };

  it("is still the account's add when it was made without the server", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    await offline(b);
    b.add(added("x", { title: "つながらない間の本" }));
    await clock.settle(2_000);
    expect(b.memberAdds.get(ROOM_ID)).toEqual({
      uid: "member",
      itemIds: ["x"],
    });
    requests = [];

    const again = reloaded(b);
    await clock.settle(2_000);
    expect(again.room().phase).toBe("live");
    expect(requests).toEqual([]);
    // 自動では送らない（前のsessionの変更と同じ）。「送り直す」を選べる。
    expect(again.room().attention).toEqual([
      expect.objectContaining({
        itemId: "x",
        kind: "held",
        canReapply: true,
      }),
    ]);
    expect(again.room().ownItemIds).toEqual(new Set(["x"]));
    // 送る前に、内容を直せる（自分のitemとして扱う）。
    again.edit("x", { title: "直した題" });
    await clock.settle();
    expect(requests).toEqual([]);

    again.sync.resolveAttention(ROOM_ID, "x", "reapply");
    await clock.settle();
    expect(requests).toEqual([
      { uid: "member", role: "member", operations: ["create x"] },
    ]);
    expect(serverItem("x")).toMatchObject({
      createdByUid: "member",
      deleted: false,
    });
    expect(serverFields(world, "x")?.title).toBe("直した題");
    expect(memberDocument("member").addedItemIds).toEqual(["x"]);
    expect(a.fields("x")).toEqual(serverFields(world, "x"));
    expect(again.room().attention).toEqual([]);
    expect(again.memberAdds.size).toBe(0);
  });

  it("is taken back, and forgotten, when the member gives it up", async () => {
    const b = device("member");
    await clock.settle();
    await offline(b);
    b.add(added("x"));
    await clock.settle(2_000);
    const again = reloaded(b);
    await clock.settle(2_000);

    again.sync.resolveAttention(ROOM_ID, "x", "discard");
    await clock.settle();
    expect(ids(again)).toEqual(["a", "b", "c"]);
    expect(serverItem("x")).toBeUndefined();
    expect(again.room().attention).toEqual([]);
    expect(again.room().ownItemIds).toEqual(new Set());
    expect(again.memberAdds.size).toBe(0);
  });

  // 答えが届く前にtabが閉じた追加：serverが受け取っていれば、そのまま一致する。
  it("agrees with the room when the server had taken the add", async () => {
    const b = device("member");
    await clock.settle();
    world.failNext("commitItemOperations", network(), { after: true });
    b.add(added("x"));
    await clock.settle();
    expect(serverItem("x")?.createdByUid).toBe("member");
    requests = [];

    const again = reloaded(b);
    await clock.settle(2_000);
    expect(requests).toEqual([]);
    expect(again.room()).toMatchObject({ phase: "live", attention: [] });
    expect(again.room().ownItemIds).toEqual(new Set(["x"]));
    expect(memberDocument("member").addedItemIds).toEqual(["x"]);
    expect(again.memberAdds.size).toBe(0);
  });

  // 続けて追加した2件のうち、送る前にtabが閉じたものも、開き直した後に送れる。
  it("keeps every add that had not been sent, and counts them", async () => {
    fillOwnList("member", SHARING_LIMITS.memberAddedItemCount - 2);
    const b = device("member");
    await clock.settle();
    await offline(b);
    b.add(added("x"));
    b.add(added("y"));
    await clock.settle(2_000);

    const again = reloaded(b);
    await clock.settle(2_000);
    expect(
      again
        .room()
        .attention.map((entry) => [entry.itemId, entry.kind, entry.canReapply]),
    ).toEqual([
      ["x", "held", true],
      ["y", "held", true],
    ]);
    // 送る前の2件も、50件の数に入る。
    expect(again.room().memberAdd).toBe("own-limit");
    expect(again.add(added("z"))).toBe("own-limit");
    again.sync.resolveAttention(ROOM_ID, "x", "reapply");
    again.sync.resolveAttention(ROOM_ID, "y", "reapply");
    await clock.settle();
    expect(memberDocument("member").addedItemIds.slice(-2)).toEqual(["x", "y"]);
    expect(again.room().attention).toEqual([]);
  });

  // 控えのitemが、端末のeventから無くなっていれば、控えを捨てる。
  it("drops a recorded add whose item is gone from the event", async () => {
    const b = device("member", {
      memberAdds: new Map([[ROOM_ID, { uid: "member", itemIds: ["gone"] }]]),
    });
    await clock.settle();
    expect(b.memberAdds.size).toBe(0);
    expect(b.room().memberAdd).toBe("open");
  });

  // ほかのaccountの控えは、使わない。
  it("does not use the record of another account", async () => {
    const b = device("member", {
      items: [...ITEMS, added("x")],
      replicas: replicasOf(ITEMS),
      memberAdds: new Map([[ROOM_ID, { uid: "third", itemIds: ["x"] }]]),
    });
    await clock.settle();
    expect(b.room().attention).toEqual([
      expect.objectContaining({ itemId: "x", canReapply: false }),
    ]);
    expect(b.room().ownItemIds).toEqual(new Set());
  });
});

describe("an item a member's device holds beside the room", () => {
  /** The device took the room in for an event that already held `x`. */
  const withExtraItem = (): SyncDevice =>
    device("member", {
      items: [...ITEMS, added("x")],
      replicas: replicasOf(ITEMS),
    });

  // SHR-ADD-011：既にあるeventをroomへ結び付けた端末にだけあるitemは、今までどおり、送らない。
  it("is shown and cannot be sent, as before", async () => {
    const b = withExtraItem();
    await clock.settle();

    expect(requests).toEqual([]);
    expect(b.room().attention).toEqual([
      expect.objectContaining({
        itemId: "x",
        kind: "held",
        canReapply: false,
      }),
    ]);
    expect(b.room().ownItemIds).toEqual(new Set());
    // 内容を直しても、送らない。
    b.edit("x", { title: "直した題" });
    await clock.settle();
    expect(requests).toEqual([]);
    expect(serverItem("x")).toBeUndefined();

    // 「送り直す」は選べない。選ばれても、送らない。
    b.sync.resolveAttention(ROOM_ID, "x", "reapply");
    await clock.settle();
    expect(requests).toEqual([]);
    expect(serverItem("x")).toBeUndefined();
    expect(memberDocument("member").addedItemIds).toEqual([]);
  });

  // 必要なitemは、結び付けた後に、1件ずつ追加する。
  it("does not stop the member from adding another item afterwards", async () => {
    const b = withExtraItem();
    await clock.settle();
    expect(b.room().memberAdd).toBe("open");
    b.add(added("y"));
    await clock.settle();

    expect(requests.map((request) => request.operations)).toEqual([
      ["create y"],
    ]);
    expect(serverItem("y")?.createdByUid).toBe("member");
    expect(serverItem("x")).toBeUndefined();
    expect(b.room().ownItemIds).toEqual(new Set(["y"]));
  });
});

describe("the host's device", () => {
  // hostの追加・変更・削除は、今までどおり。追加したitemには、hostが追加した人として付く。
  it("adds several items at once as before, as their creator", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    a.replace([...ITEMS, shoppingItem("x"), added("y"), added("z")]);
    await clock.settle();

    expect(requests).toEqual([
      {
        uid: "host",
        role: "host",
        operations: ["create x", "create y", "create z"],
      },
    ]);
    for (const itemId of ["x", "y", "z"])
      expect(serverItem(itemId)).toMatchObject({
        createdByUid: "host",
        purchaseUpdatedByUid: null,
      });
    expect(memberDocument("host").addedItemIds).toEqual([]);
    expect(ids(b)).toEqual(["a", "b", "c", "x", "y", "z"]);
    expect(b.room().ownItemIds).toEqual(new Set());
  });
});

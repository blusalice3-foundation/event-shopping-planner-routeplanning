/**
 * The item fields a device is restored from (SHR-DEV-001 to SHR-DEV-003):
 * the URL, the protection level and the sheet provenance travel with the
 * item, only the host changes them, and the one step the app makes by itself
 * (the protection from "none" to "deletable" when a purchase is recorded)
 * goes with the purchase update of any member.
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
import { toLocalItem } from "../domain/sharedItem";
import { MEMBER_CONTENT_NOTICE } from "./sharingSync";

const FINGERPRINT = "sheet-v1:3:0123456789abcdef";
const ITEMS: ShoppingItem[] = [
  {
    ...shoppingItem("a"),
    url: "https://example.invalid/a",
    source: "spreadsheet",
    sheetIdentityFingerprint: FINGERPRINT,
  },
  { ...shoppingItem("b"), source: "app" },
  { ...shoppingItem("c"), protectionLevel: "full" },
];
/** The same items as a device holds them that never had the four fields. */
const BARE: ShoppingItem[] = ["a", "b", "c"].map((id) => shoppingItem(id));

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
const record = (itemId: string) => world.items.get(ROOM_ID)?.get(itemId);
const notices = (target: SyncDevice): string[] =>
  target.sync.getState().notices.map((notice) => notice.text);

describe("the item fields a device is restored from", () => {
  // SHR-DEV-001：URL、保護設定、追加した方法、表との照合用の値が、サーバーにある。
  it("are part of the room's items", () => {
    expect(serverFields(world, "a")).toMatchObject({
      url: "https://example.invalid/a",
      protectionLevel: null,
      source: "spreadsheet",
      sheetIdentityFingerprint: FINGERPRINT,
    });
    expect(serverFields(world, "b")).toMatchObject({
      url: "",
      source: "app",
      sheetIdentityFingerprint: null,
    });
    expect(serverFields(world, "c")?.protectionLevel).toBe("full");
  });

  // SHR-DEV-001：ルームを取り込んで作ったイベントの品目に、4項目が入る。
  it("come with the items a device takes in", async () => {
    const taken = [...(world.items.get(ROOM_ID)?.values() ?? [])].map((entry) =>
      toLocalItem(entry.itemId, entry.fields),
    );
    const b = device("member", { items: taken });
    await clock.settle();

    expect(b.item("a")).toMatchObject({
      url: "https://example.invalid/a",
      source: "spreadsheet",
      sheetIdentityFingerprint: FINGERPRINT,
    });
    expect("protectionLevel" in (b.item("a") ?? {})).toBe(false);
    expect(b.item("b")).toMatchObject({ source: "app" });
    expect("url" in (b.item("b") ?? {})).toBe(false);
    expect(b.item("c")?.protectionLevel).toBe("full");
    expect(b.room().attention).toEqual([]);
  });

  it("reach every member when the host changes them", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    a.edit("b", {
      url: "https://example.invalid/b",
      protectionLevel: "deletable",
    });
    a.edit("a", { url: undefined });
    await clock.settle();

    expect(serverFields(world, "b")).toMatchObject({
      url: "https://example.invalid/b",
      protectionLevel: "deletable",
    });
    expect(serverFields(world, "a")?.url).toBe("");
    expect(record("b")?.lastOperationKind).toBe("content");
    expect(b.fields("b")).toEqual(serverFields(world, "b"));
    expect(b.item("b")?.url).toBe("https://example.invalid/b");
    expect("url" in (b.item("a") ?? {})).toBe(false);
  });

  // SHR-DEV-002：既にあるイベントへ結び付けた member の端末は、4項目をサーバーの値にする。確認は出さない。
  it("replace what a member's existing event held, without a question", async () => {
    const local = BARE.map((item) =>
      item.id === "b"
        ? {
            ...item,
            url: "https://example.invalid/own",
            protectionLevel: "none" as const,
          }
        : item,
    );
    const b = device("member", { items: local, replicas: replicasOf(ITEMS) });
    await clock.settle();

    expect(b.room().attention).toEqual([]);
    expect(b.sync.getState().notices).toEqual([]);
    expect(commits("member")).toBe(0);
    for (const id of ["a", "b", "c"])
      expect(b.fields(id)).toEqual(serverFields(world, id));
    expect("url" in (b.item("b") ?? {})).toBe(false);
    expect(b.item("b")?.source).toBe("app");
  });

  // 購入の記録の違いは、これまでどおり利用者に確かめる。送り直しても、4項目はサーバーの値になる。
  it("leave a member's own purchase record to the user", async () => {
    const local = BARE.map((item) =>
      item.id === "a"
        ? { ...item, purchaseStatus: "Purchased" as const, url: "x" }
        : item,
    );
    const b = device("member", { items: local, replicas: replicasOf(ITEMS) });
    await clock.settle();

    expect(b.room().attention).toEqual([
      expect.objectContaining({ itemId: "a", kind: "held", canReapply: true }),
    ]);
    b.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle();
    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      url: "https://example.invalid/a",
    });
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.room().attention).toEqual([]);
  });

  // host の端末では、これまでの品目の内容と同じく、違いを利用者に確かめる。
  it("are put to the user on a host's device that held other values", async () => {
    const a = device("host", { items: BARE, replicas: replicasOf(ITEMS) });
    await clock.settle();

    expect(commits("host")).toBe(0);
    expect(
      a
        .room()
        .attention.map((entry) => entry.itemId)
        .sort(),
    ).toEqual(["a", "b", "c"]);
    a.sync.resolveAttention(ROOM_ID, "a", "discard");
    await clock.settle();
    expect(a.fields("a")).toEqual(serverFields(world, "a"));
    expect(serverFields(world, "a")?.url).toBe("https://example.invalid/a");
  });

  // SHR-DEV-003：member は URL と保護設定を変えられない。変えた分は戻す。
  it("are undone when a member's device changes them", async () => {
    const b = device("member");
    await clock.settle();
    b.edit("a", { url: "https://example.invalid/mine", title: "改題" });
    await clock.settle();

    expect(commits("member")).toBe(0);
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(notices(b)).toEqual([MEMBER_CONTENT_NOTICE]);
  });
});

describe("the protection a purchase raises", () => {
  // SHR-DEV-003：member の購入の記録と保護の引き上げが、1回の書き込みで届く。
  it("goes to the server with a member's purchase, in one write", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased", protectionLevel: "deletable" });
    await clock.settle();

    expect(commits("member")).toBe(1);
    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      protectionLevel: "deletable",
    });
    expect(record("a")).toMatchObject({
      rowVersion: 2,
      lastOperationKind: "purchase",
      purchaseUpdatedByUid: "member",
    });
    expect(a.item("a")?.protectionLevel).toBe("deletable");
    expect(a.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(b.applied).toEqual([]);
    expect(b.sync.getState().notices).toEqual([]);
  });

  it("goes with the host's purchase as well", async () => {
    const a = device("host");
    await clock.settle();
    a.edit("a", { price: 800, protectionLevel: "deletable" });
    await clock.settle();

    expect(commits("host")).toBe(1);
    expect(record("a")).toMatchObject({
      rowVersion: 2,
      lastOperationKind: "purchase",
    });
    expect(serverFields(world, "a")?.protectionLevel).toBe("deletable");
  });

  // host が保護設定だけを手で変えたときは、購入の記録を付けた人を変えない。
  it("is a change of the content when the host sets the level by hand", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    a.edit("a", { protectionLevel: "deletable" });
    await clock.settle();

    expect(record("a")).toMatchObject({
      rowVersion: 3,
      lastOperationKind: "content",
      purchaseUpdatedByUid: "member",
    });
    expect(b.item("a")?.protectionLevel).toBe("deletable");
  });

  // 送る前に購入の記録を元へ戻したときは、上がった保護も黙って戻す。
  it("is undone without a word when the purchase is taken back before it is sent", async () => {
    const b = device("member");
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased", protectionLevel: "deletable" });
    b.edit("a", { purchaseStatus: "None" });
    await clock.settle();

    expect(commits("member")).toBe(0);
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect("protectionLevel" in (b.item("a") ?? {})).toBe(false);
    expect(b.sync.getState().notices).toEqual([]);
    expect(b.room().attention).toEqual([]);
  });

  // 同じ購入の記録を先に送った人がいたら、保護はサーバーの値に従う。要確認にしない。
  it("follows the room's level when another member recorded the same purchase first", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased" });
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased", protectionLevel: "deletable" });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    expect(record("a")?.rowVersion).toBe(2);
    expect(serverFields(world, "a")?.protectionLevel).toBeNull();
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(a.room().attention).toEqual([]);
    expect(b.room().attention).toEqual([]);
    expect(b.sync.getState().notices).toEqual([]);
  });

  // host が先に保護設定を変えていたら、送り直しても、その設定を変えない。
  it("leaves a level the host set meanwhile when the purchase is sent again", async () => {
    const a = device("host");
    const b = device("member");
    await clock.settle();
    world.holdListeners();
    a.edit("a", { protectionLevel: "full" });
    await clock.settle();
    b.edit("a", { purchaseStatus: "Purchased", protectionLevel: "deletable" });
    await clock.settle();
    world.releaseListeners();
    await clock.settle();

    expect(b.room().attention).toEqual([
      expect.objectContaining({
        itemId: "a",
        kind: "conflict",
        canReapply: true,
      }),
    ]);
    b.sync.resolveAttention(ROOM_ID, "a", "reapply");
    await clock.settle();
    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      protectionLevel: "full",
    });
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(a.fields("a")).toEqual(serverFields(world, "a"));
  });

  // SHR-OFF-001：保護の引き上げは、購入の記録と一緒に outbox に残り、再読込の後も同じ操作として届く。
  it("stays in the outbox with its purchase and arrives after a reload", async () => {
    const first = device("member");
    await clock.settle();
    world.gate = { ...world.gate!, writesEnabled: false };
    first.edit("a", {
      purchaseStatus: "Purchased",
      protectionLevel: "deletable",
    });
    await clock.settle(5_000);
    expect(first.outbox()).toEqual([
      expect.objectContaining({ itemId: "a", kind: "purchase", raise: true }),
    ]);

    world.gate = { ...world.gate!, writesEnabled: true };
    first.sync.stop();
    const second = device("member", {
      items: first.items(),
      replicas: first.stored(),
      outbox: first.outboxStore,
    });
    await clock.settle();

    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      protectionLevel: "deletable",
    });
    expect(second.room()).toMatchObject({ phase: "live", attention: [] });
    expect(second.fields("a")).toEqual(serverFields(world, "a"));
  });

  // 送っていない購入の記録が残った端末は、利用者に確かめる。保護の違いだけでは確かめない。
  it("is asked about only together with a purchase that was never sent", async () => {
    const raisedOnly = ITEMS.map((item) =>
      item.id === "a"
        ? { ...item, protectionLevel: "deletable" as const }
        : item,
    );
    const b = device("member", {
      items: raisedOnly,
      replicas: replicasOf(ITEMS),
    });
    await clock.settle();
    expect(b.room().attention).toEqual([]);
    expect(b.fields("a")).toEqual(serverFields(world, "a"));
    expect(commits("member")).toBe(0);
  });
});

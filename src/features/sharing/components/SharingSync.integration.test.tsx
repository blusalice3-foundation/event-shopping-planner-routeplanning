/**
 * What the screen shows about the sync of a shared event: the line of its
 * state, the list of changes to decide, the notices, and the mark of who
 * last changed a purchase record. The sync session is the real one, on the
 * fake server and a clock the test moves.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import { idleSharingSyncBridge } from "../../../test/sharingFixtures";
import {
  EVENT_NAME,
  ROOM_ID,
  createManualClock,
  createSyncDevice,
  seedRoom,
  serverFields,
  type ManualClock,
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import type { ShoppingItem } from "../../../types/item";
import type { SharingBridge } from "../bridge/sharingBridge";
import { SharingServerError } from "../domain/serverErrors";
import type { SharingClientState } from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord } from "../types";
import SharingPurchaseMark, { SharingMarkScope } from "./SharingPurchaseMark";
import SharingSyncStrip from "./SharingSyncStrip";

const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { circle: "サークルA", title: "新刊A" }),
  shoppingItem("b", { quantity: 3 }),
];

const link = (uid: string): RoomLinkRecord => ({
  schemaVersion: 1,
  roomId: ROOM_ID,
  eventName: EVENT_NAME,
  state: "linked",
  uid,
  role: uid === "host" ? "host" : "member",
  linkedAt: 1,
  updatedAt: 1,
});

const clientState = (
  over: Partial<SharingClientState> = {},
): SharingClientState => ({
  connection: "ready",
  auth: { status: "signed-out" },
  signInNotice: null,
  pendingInvite: null,
  inviteNotice: null,
  ...over,
});

/** The sync members of the bridge, answered by a device's session. */
const bridgeOf = (device: SyncDevice): SharingBridge =>
  ({
    ...idleSharingSyncBridge,
    getSyncState: () => device.sync.getState(),
    subscribeSync: (listener: () => void) => device.sync.subscribe(listener),
    resolveAttention: device.sync.resolveAttention,
    dismissNotice: device.sync.dismissNotice,
    setNoticesMuted: device.sync.setNoticesMuted,
    refreshRoom: (roomId: string) => device.sync.refresh(roomId),
  }) as unknown as SharingBridge;

let clock: ManualClock;
let world: FakeSharingWorld;
let a: SyncDevice;
let b: SyncDevice;

const settle = (ms = 0) => act(() => clock.settle(ms));

beforeEach(async () => {
  clock = createManualClock();
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS, ["member"]);
  a = createSyncDevice(world, clock, {
    uid: "host",
    role: "host",
    items: ITEMS,
  });
  b = createSyncDevice(world, clock, {
    uid: "member",
    role: "member",
    items: ITEMS,
  });
  await clock.settle();
});

const renderStrip = (device: SyncDevice, uid: string) => {
  const onOpenSharing = vi.fn();
  render(
    <SharingSyncStrip
      link={link(uid)}
      client={clientState({ auth: { status: "signed-in", uid } as never })}
      onOpenSharing={onOpenSharing}
      bridge={bridgeOf(device)}
    />,
  );
  return { onOpenSharing };
};

/** Two different changes of one item; the member's is the later one. */
const makeConflict = async () => {
  world.holdListeners();
  a.edit("a", { purchaseStatus: "Purchased" });
  await settle();
  b.edit("a", { purchaseStatus: "SoldOut" });
  await settle();
  world.releaseListeners();
  await settle();
};

describe("the line of the sync state", () => {
  it("says in words that the device is up to date, and who is in the room", () => {
    renderStrip(b, "member");
    const strip = screen.getByTestId("sharing-sync-strip");
    expect(strip).toHaveAttribute("data-sync-tone", "synced");
    expect(within(strip).getByRole("status")).toHaveTextContent(
      "共有：同期済み",
    );
    const members = within(strip).getByRole("list", { name: "メンバー" });
    expect(within(members).getAllByRole("listitem")).toHaveLength(2);
    expect(members).toHaveTextContent("自分");
    expect(members).toHaveTextContent("ホストさん");
    // Nothing to decide and nothing to announce: neither control is offered.
    expect(screen.queryByTestId("sharing-attention-open")).toBeNull();
    expect(screen.queryByTestId("sharing-notices-muted")).toBeNull();
  });

  it("counts the changes that are waiting while the server cannot be reached", async () => {
    renderStrip(b, "member");
    world.failNext("commitItemOperations", new SharingServerError("network"));
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    const strip = screen.getByTestId("sharing-sync-strip");
    expect(strip).toHaveAttribute("data-sync-tone", "offline");
    expect(strip).toHaveTextContent("接続待ち（未送信 1件）");
    expect(strip).toHaveTextContent("サーバーと通信できていません");

    await settle(10_000);
    expect(screen.getByTestId("sharing-sync-strip")).toHaveAttribute(
      "data-sync-tone",
      "synced",
    );
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
  });

  it("says why nothing is followed when the account is signed out", () => {
    const onOpenSharing = vi.fn();
    render(
      <SharingSyncStrip
        link={{ ...link("member"), roomId: "another-room" }}
        client={clientState()}
        onOpenSharing={onOpenSharing}
        bridge={bridgeOf(b)}
      />,
    );
    const strip = screen.getByTestId("sharing-sync-strip");
    expect(strip).toHaveTextContent("共有：同期していません");
    expect(strip).toHaveTextContent("ログインしていないため");
    fireEvent.click(within(strip).getByRole("button", { name: "共有を開く" }));
    expect(onOpenSharing).toHaveBeenCalledTimes(1);
  });

  it("shows why a room stopped and offers to connect again", async () => {
    renderStrip(b, "member");
    await act(() => world.serverFor("host").closeRoom(ROOM_ID));
    await settle();
    const strip = screen.getByTestId("sharing-sync-strip");
    expect(strip).toHaveAttribute("data-sync-phase", "stopped");
    expect(strip).toHaveTextContent("共有停止中");
    expect(strip).toHaveTextContent("この共有ルームは終了しています。");
    expect(
      within(strip).getByRole("button", { name: "もう一度つなぐ" }),
    ).toBeInTheDocument();
  });
});

// M5：届いたかどうか分からない変更、上限による待機、前の接続で送れなかった変更。
describe("the line of the sync state while the outcome is not known", () => {
  const network = () => new SharingServerError("network");

  // 完了条件：outcome_unknownを、成功、通常pendingとして表示しない。
  it("names a change that was sent and got no answer, and is in sync only after the server confirmed it", async () => {
    renderStrip(b, "member");
    world.failNext("commitItemOperations", network(), { after: true });
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();

    const strip = screen.getByTestId("sharing-sync-strip");
    expect(strip).toHaveAttribute("data-sync-tone", "offline");
    expect(strip).toHaveAttribute("data-sync-unknown", "1");
    expect(strip).toHaveTextContent("接続待ち（結果不明 1件）");
    expect(strip).not.toHaveTextContent("同期済み");
    expect(strip).not.toHaveTextContent("未送信");
    expect(screen.getByTestId("sharing-sync-detail")).toHaveTextContent(
      "届いたかどうかを確かめられていない",
    );
    // The device's own screen keeps the change meanwhile.
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");

    await settle(2_000);
    expect(screen.getByTestId("sharing-sync-strip")).toHaveAttribute(
      "data-sync-tone",
      "synced",
    );
    expect(screen.getByTestId("sharing-sync-strip")).toHaveAttribute(
      "data-sync-unknown",
      "0",
    );
    expect(screen.queryByTestId("sharing-sync-detail")).toBeNull();
    expect(world.items.get(ROOM_ID)?.get("a")?.rowVersion).toBe(2);
  });

  // plan 9.3 No. 3。
  it("says that the free quota ran out and when it tries next, and tries once when asked", async () => {
    renderStrip(b, "member");
    await act(async () => {
      world.breakListeners(new SharingServerError("quota_exceeded"));
    });
    await settle();
    const strip = screen.getByTestId("sharing-sync-strip");
    expect(strip).toHaveAttribute("data-sync-tone", "offline");
    expect(strip).toHaveTextContent("上限のため待機中");
    const detail = screen.getByTestId("sharing-sync-detail");
    expect(detail).toHaveTextContent("上限に達した");
    expect(detail).toHaveTextContent(/次に試す時刻：\d{1,2}:\d{2}ごろ。/);

    // Waiting does nothing for a long while; the user may ask for one try.
    await settle(60_000);
    expect(screen.getByTestId("sharing-sync-strip")).toHaveTextContent(
      "上限のため待機中",
    );
    fireEvent.click(screen.getByTestId("sharing-sync-refresh"));
    await settle();
    expect(screen.getByTestId("sharing-sync-strip")).toHaveAttribute(
      "data-sync-tone",
      "synced",
    );
  });

  it("says that changes an earlier connection could not send are still on the device, and sends none", async () => {
    world.down = network;
    const before = world.calls.filter((call) =>
      call.endsWith(" commitItemOperations"),
    ).length;
    const c = createSyncDevice(world, clock, {
      uid: "member",
      role: "member",
      items: [shoppingItem("a", { purchaseStatus: "Purchased" }), ITEMS[1]!],
      outbox: new Map([
        [
          "old-op",
          {
            schemaVersion: 1,
            operationId: "old-op",
            roomId: ROOM_ID,
            uid: "member",
            itemId: "a",
            kind: "purchase",
            fields: {
              purchaseStatus: "Purchased",
              limitedPurchasedQuantity: null,
              price: null,
              remarks: "",
            },
            expectedVersion: 1,
            state: "blocked",
            blockedCode: "room_closed",
            createdAt: 5,
            attempts: 1,
            lastAttemptAt: 6,
          },
        ],
      ]),
    });
    renderStrip(c, "member");
    await settle(5_000);
    const note = screen.getByTestId("sharing-sync-isolated");
    expect(note).toHaveTextContent(
      "前に送れなかった購入の記録の変更が1件残っています。自動では送りません。",
    );
    expect(
      world.calls.filter((call) => call.endsWith(" commitItemOperations")),
    ).toHaveLength(before);
    c.sync.stop();
  });
});

// M5（SHR-OFF-001）：つながっていない間の、品目の内容の変更は、自動では送らない。
describe("a change of the content the host made while the server could not be reached", () => {
  it("is listed to decide, and is sent when the host says so", async () => {
    renderStrip(a, "host");
    world.failNext("getRoom", new SharingServerError("network"));
    act(() => a.hint("offline"));
    await settle();
    expect(screen.getByTestId("sharing-sync-strip")).toHaveTextContent(
      "接続待ち",
    );

    act(() => a.edit("a", { title: "新刊セット" }));
    await settle(2_000);
    const strip = screen.getByTestId("sharing-sync-strip");
    expect(strip).toHaveAttribute("data-sync-tone", "attention");
    expect(strip).toHaveTextContent("要確認 1件");
    expect(serverFields(world, "a")?.title).toBe("新刊A");

    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    const entry = within(
      screen.getByRole("dialog", { name: "要確認の変更" }),
    ).getByTestId("sharing-attention-item");
    expect(entry).toHaveTextContent(
      "サーバーとつながっていない間に行った、品目の内容の変更です",
    );
    expect(entry).toHaveTextContent("自動では送りません。");
    fireEvent.click(
      within(entry).getByRole("button", { name: "この端末の変更を送る" }),
    );
    await settle();
    expect(serverFields(world, "a")?.title).toBe("新刊セット");
    expect(b.fields("a")?.title).toBe("新刊セット");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("sharing-sync-strip")).toHaveAttribute(
      "data-sync-tone",
      "synced",
    );
  });
});

describe("a change that met another member's change", () => {
  it("shows both values and sends the device's change again when asked", async () => {
    renderStrip(b, "member");
    await makeConflict();
    const strip = screen.getByTestId("sharing-sync-strip");
    expect(strip).toHaveAttribute("data-sync-tone", "attention");
    expect(strip).toHaveTextContent("要確認 1件");

    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    const dialog = screen.getByRole("dialog", { name: "要確認の変更" });
    const entry = within(dialog).getByTestId("sharing-attention-item");
    expect(entry).toHaveTextContent("サークルA");
    const row = within(entry).getByRole("row", { name: /購入の状態/ });
    const cells = within(row).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent("売切");
    expect(cells[1]).toHaveTextContent("購入済");
    expect(entry).toHaveTextContent(
      "サーバーの購入記録を最後に変えた人：ホストさん",
    );

    fireEvent.click(
      within(entry).getByRole("button", {
        name: "この端末の変更をもう一度送る",
      }),
    );
    await settle();
    expect(serverFields(world, "a")?.purchaseStatus).toBe("SoldOut");
    expect(a.fields("a")?.purchaseStatus).toBe("SoldOut");
    // The list is empty, so it closes by itself.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("sharing-sync-strip")).toHaveAttribute(
      "data-sync-tone",
      "synced",
    );
  });

  // 2026-12-13の決定：再送は、この端末が変えた項目だけにする（protocol 4.3）。
  it("lists only the field the device changed, and sends only that one again", async () => {
    renderStrip(b, "member");
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased" });
    await settle();
    b.edit("a", { remarks: "列が長い" });
    await settle();
    world.releaseListeners();
    await settle();

    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    const entry = screen.getByTestId("sharing-attention-item");
    const cells = within(
      within(entry).getByRole("row", { name: /備考/ }),
    ).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent("列が長い");
    expect(cells[1]).toHaveTextContent("（空）");
    // The status was the other member's change, not this device's.
    expect(within(entry).queryByRole("row", { name: /購入の状態/ })).toBeNull();

    fireEvent.click(
      within(entry).getByRole("button", {
        name: "この端末の変更をもう一度送る",
      }),
    );
    await settle();
    expect(serverFields(world, "a")).toMatchObject({
      purchaseStatus: "Purchased",
      remarks: "列が長い",
    });
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(a.fields("a")?.remarks).toBe("列が長い");
  });
  it("keeps the server's value when the device's change is discarded", async () => {
    renderStrip(b, "member");
    await makeConflict();
    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "サーバーの内容にする（この端末の変更を捨てる）",
      }),
    );
    await settle();
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes with Escape and leaves the change to decide", async () => {
    renderStrip(b, "member");
    await makeConflict();
    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    const dialog = screen.getByRole("dialog", { name: "要確認の変更" });
    expect(
      within(dialog).getByRole("heading", { name: "要確認の変更（1件）" }),
    ).toHaveFocus();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(b.room().attention).toHaveLength(1);
  });
});

describe("notices of what the others did", () => {
  it("announces another member's change, and can be closed and turned off", async () => {
    renderStrip(a, "host");
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    const notices = screen.getByTestId("sharing-sync-notices");
    expect(notices).toHaveAttribute("aria-live", "polite");
    expect(within(notices).getAllByRole("listitem")).toHaveLength(1);
    expect(notices).toHaveTextContent("メンバー1さん");

    fireEvent.click(within(notices).getByRole("button", { name: /閉じる/ }));
    await settle();
    expect(within(notices).queryAllByRole("listitem")).toHaveLength(0);

    act(() => b.edit("b", { purchaseStatus: "SoldOut" }));
    await settle();
    fireEvent.click(screen.getByTestId("sharing-notices-muted"));
    await settle();
    expect(a.sync.getState().noticesMuted).toBe(true);
    act(() => b.edit("b", { purchaseStatus: "None" }));
    await settle();
    // The change itself still arrives.
    expect(a.fields("b")?.purchaseStatus).toBe("None");
    expect(
      within(screen.getByTestId("sharing-sync-notices")).queryByText(/未購入/),
    ).toBeNull();
  });

  it("keeps the newest two in sight and the older ones one press away", async () => {
    renderStrip(a, "host");
    for (const status of ["Purchased", "SoldOut", "Absent"] as const) {
      act(() => b.edit("a", { purchaseStatus: status }));
      await settle();
    }
    const notices = screen.getByTestId("sharing-sync-notices");
    expect(a.sync.getState().notices).toHaveLength(3);
    expect(within(notices).getAllByRole("listitem")).toHaveLength(2);
    expect(notices).toHaveTextContent("欠席");
    expect(notices).not.toHaveTextContent("購入済");

    fireEvent.click(screen.getByRole("button", { name: "前の通知 1件を表示" }));
    expect(within(notices).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "通知をすべて閉じる" }));
    await settle();
    expect(within(notices).queryAllByRole("listitem")).toHaveLength(0);
  });
});

describe("the keyboard focus on the line (SHR-UX-006)", () => {
  it("stays on the button that checks again while the check runs", async () => {
    let finish = (): void => {};
    const refreshRoom = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <SharingSyncStrip
        link={link("member")}
        client={clientState()}
        onOpenSharing={vi.fn()}
        bridge={{ ...bridgeOf(b), refreshRoom } as unknown as SharingBridge}
      />,
    );
    const button = screen.getByTestId("sharing-sync-refresh");
    button.focus();
    fireEvent.click(button);
    // Not disabled: a disabled button would give the focus up.
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
    // A second press while the check runs asks nothing more.
    fireEvent.click(button);
    expect(refreshRoom).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish();
      await Promise.resolve();
    });
    expect(button).toHaveAttribute("aria-disabled", "false");
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(refreshRoom).toHaveBeenCalledTimes(2);
  });

  it("moves to the next notice, then to the line, when a notice is closed", async () => {
    renderStrip(a, "host");
    for (const status of ["Purchased", "SoldOut"] as const) {
      act(() => b.edit("a", { purchaseStatus: status }));
      await settle();
    }
    const notices = screen.getByTestId("sharing-sync-notices");
    const closeButtons = () =>
      within(notices).getAllByRole("button", { name: /閉じる/ });
    expect(closeButtons()).toHaveLength(2);

    closeButtons()[0].focus();
    fireEvent.click(closeButtons()[0]);
    await settle();
    expect(closeButtons()).toHaveLength(1);
    expect(closeButtons()[0]).toHaveFocus();

    fireEvent.click(closeButtons()[0]);
    await settle();
    expect(within(notices).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByTestId("sharing-sync-refresh")).toHaveFocus();
  });

  it("keeps the checkbox of the notices when they are turned back on", async () => {
    renderStrip(a, "host");
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    // Turning the notices off also takes the ones in sight away.
    fireEvent.click(screen.getByTestId("sharing-notices-muted"));
    await settle();
    expect(a.sync.getState().notices).toHaveLength(0);

    // No notice is in sight and the notices are on again: before, the
    // checkbox went away here and took the focus with it.
    const checkbox = screen.getByTestId("sharing-notices-muted");
    checkbox.focus();
    fireEvent.click(checkbox);
    await settle();
    expect(a.sync.getState().noticesMuted).toBe(false);
    expect(screen.getByTestId("sharing-notices-muted")).toBe(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toHaveFocus();
  });

  it("goes to the line when the last change to decide is settled", async () => {
    renderStrip(b, "member");
    await makeConflict();
    const opener = screen.getByTestId("sharing-attention-open");
    opener.focus();
    fireEvent.click(opener);
    const send = screen.getByRole("button", {
      name: "この端末の変更をもう一度送る",
    });
    send.focus();
    fireEvent.click(send);
    await settle();
    // The list closed and the button that opened it is gone with the last
    // change: the focus is on a control that stays.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("sharing-attention-open")).toBeNull();
    expect(screen.getByTestId("sharing-sync-refresh")).toHaveFocus();
  });

  it("goes back to the button that opened the list when it is closed", async () => {
    renderStrip(b, "member");
    await makeConflict();
    const opener = screen.getByTestId("sharing-attention-open");
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });
});

describe("the mark of who last changed a purchase record", () => {
  it("appears on the item, without drawing the rows again", async () => {
    const draws: Record<string, number> = { a: 0, b: 0 };
    // A row of the list: drawn again only when its own properties change.
    const Row = React.memo(function Row({ itemId }: { itemId: string }) {
      draws[itemId] += 1;
      return (
        <li data-testid={`row-${itemId}`}>
          <SharingPurchaseMark itemId={itemId} />
        </li>
      );
    });
    render(
      <SharingMarkScope eventName={EVENT_NAME} bridge={bridgeOf(a)}>
        <ul>
          <Row itemId="a" />
          <Row itemId="b" />
        </ul>
      </SharingMarkScope>,
    );
    expect(screen.queryAllByTestId("sharing-purchase-mark")).toHaveLength(0);
    const before = { ...draws };

    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    const mark = within(screen.getByTestId("row-a")).getByTestId(
      "sharing-purchase-mark",
    );
    expect(mark).toHaveAttribute("data-member-uid", "member");
    expect(mark).toHaveTextContent("購入記録を最後に変えたのはメンバー1さん");
    expect(
      within(screen.getByTestId("row-b")).queryByTestId(
        "sharing-purchase-mark",
      ),
    ).toBeNull();

    // The host's own change is marked as its own.
    act(() => a.edit("b", { purchaseStatus: "SoldOut" }));
    await settle();
    expect(
      within(screen.getByTestId("row-b")).getByTestId("sharing-purchase-mark"),
    ).toHaveTextContent("購入記録を最後に変えたのは自分");

    // Back to "not bought": the mark goes away.
    act(() => b.edit("a", { purchaseStatus: "None" }));
    await settle();
    expect(
      within(screen.getByTestId("row-a")).queryByTestId(
        "sharing-purchase-mark",
      ),
    ).toBeNull();
    expect(draws).toEqual(before);
  });

  it("draws nothing and listens to nothing for an event that is not shared", () => {
    const subscribeSync = vi.fn(() => () => {});
    const bridge = {
      ...idleSharingSyncBridge,
      subscribeSync,
    } as unknown as SharingBridge;
    render(
      <SharingMarkScope eventName="別のイベント" bridge={bridge}>
        <ul>
          {["a", "b", "c"].map((itemId) => (
            <li key={itemId}>
              <SharingPurchaseMark itemId={itemId} />
            </li>
          ))}
        </ul>
      </SharingMarkScope>,
    );
    expect(screen.queryAllByTestId("sharing-purchase-mark")).toHaveLength(0);
    // One listener for the whole list (the scope), none per row.
    expect(subscribeSync).toHaveBeenCalledTimes(1);
  });
});

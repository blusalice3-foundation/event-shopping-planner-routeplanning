/**
 * What the screen shows about the sync of a shared event: the icon of its
 * state, the panel the icon opens (the state in words, the list of changes
 * to decide, the notices), and the mark of who last changed a purchase
 * record. The sync session is the real one, on the fake server and a clock
 * the test moves.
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
import { StatusSlot, StatusSlotFooterCover } from "../../app-shell/statusSlots";
import type { SharingBridge } from "../bridge/sharingBridge";
import { MEMBER_CONTENT_NOTICE } from "../data/sharingSync";
import { beginOwnRoomStop } from "../domain/ownRoomStop";
import { SharingServerError } from "../domain/serverErrors";
import {
  EMPTY_SYNC_STATE,
  type RoomSyncView,
  type SharingSyncState,
} from "../domain/syncState";
import type { SharingClientState } from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord } from "../types";
import SharingPurchaseMark, { SharingMarkScope } from "./SharingPurchaseMark";
import SharingSyncIndicator, {
  SHARING_STOPPED_NOTICE,
  type SharingSyncScreenMode,
} from "./SharingSyncIndicator";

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

/** The sync members of the bridge, with a state the test publishes. */
function stateBridge(initial: SharingSyncState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const bridge = {
    ...idleSharingSyncBridge,
    getSyncState: () => state,
    subscribeSync(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as SharingBridge;
  return {
    bridge,
    publish(next: SharingSyncState) {
      state = next;
      act(() => {
        for (const listener of [...listeners]) listener();
      });
    },
  };
}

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

interface IndicatorOptions {
  mode?: SharingSyncScreenMode;
  link?: RoomLinkRecord;
  client?: SharingClientState;
  bridge?: SharingBridge;
  onStopped?: (message: string) => void;
  /** What the screen around the icon holds: the free places it is drawn into. */
  around?: React.ReactNode;
}

/** The icon of the event, as the account `uid` sees it on `device`. */
const renderIndicator = (
  device: SyncDevice,
  uid: string,
  options: IndicatorOptions = {},
) => {
  const onOpenSharing = vi.fn();
  const bridge = options.bridge ?? bridgeOf(device);
  const tree = (over: IndicatorOptions = {}) => {
    const now = { ...options, ...over };
    return (
      <>
        {now.around}
        <SharingSyncIndicator
          link={now.link ?? link(uid)}
          client={
            now.client ?? clientState({ auth: { status: "signed-in", uid } })
          }
          mode={now.mode ?? "edit"}
          onOpenSharing={onOpenSharing}
          onStopped={now.onStopped}
          bridge={now.bridge ?? bridge}
        />
      </>
    );
  };
  const view = render(tree());
  return {
    onOpenSharing,
    /** The screen around the icon changes (its mode, its free places). */
    update: (over: IndicatorOptions) => view.rerender(tree(over)),
    /** The icon leaves the screen, as when another event is opened. */
    unmount: view.unmount,
  };
};

const icon = () => screen.getByTestId("sharing-sync-icon");
const queryPanel = () => screen.queryByTestId("sharing-sync-panel");
/** Presses the icon, unless its panel is open already. */
const openPanel = (): HTMLElement => {
  if (!queryPanel()) fireEvent.click(icon());
  return screen.getByTestId("sharing-sync-panel");
};
const queryAttentionDialog = () =>
  screen.queryByRole("dialog", { name: "要確認の変更" });
const attentionDialog = () =>
  screen.getByRole("dialog", { name: "要確認の変更" });
/** The texts of the notices of a section, from the top. */
const noticeTexts = (section: HTMLElement): (string | null | undefined)[] =>
  within(section)
    .getAllByRole("listitem")
    .map((entry) => entry.firstElementChild?.textContent);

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

describe("the icon of the sync state and its panel", () => {
  it("says in words that the device is up to date, and who is in the room", () => {
    renderIndicator(b, "member");
    expect(icon()).toHaveAttribute("data-sync-tone", "synced");
    expect(icon()).toHaveAttribute("data-sync-phase", "live");
    expect(icon()).toHaveAccessibleName("共有の状態：同期済み");
    expect(icon()).toHaveAttribute("aria-expanded", "false");
    // Nothing is told until the icon is pressed, and nothing is marked on it.
    expect(queryPanel()).toBeNull();
    expect(screen.queryByTestId("sharing-sync-unread-mark")).toBeNull();
    expect(screen.queryByTestId("sharing-sync-warning-mark")).toBeNull();
    expect(screen.queryByTestId("sharing-sync-count")).toBeNull();

    const panel = openPanel();
    expect(screen.getByRole("dialog", { name: "共有の状態" })).toBe(panel);
    expect(icon()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("sharing-sync-status")).toHaveTextContent(
      "共有：同期済み",
    );
    // The explanation stands in the panel also while all is in order.
    expect(screen.getByTestId("sharing-sync-detail")).toHaveTextContent(
      "サーバーが確定した内容と一致しています。",
    );
    const members = within(panel).getByRole("list", { name: "メンバー" });
    expect(within(members).getAllByRole("listitem")).toHaveLength(2);
    expect(members).toHaveTextContent("自分");
    expect(members).toHaveTextContent("ホストさん");
    // Nothing to decide and nothing the others did: neither is offered.
    expect(screen.queryByTestId("sharing-attention-open")).toBeNull();
    expect(within(panel).queryByRole("region", { name: "注意" })).toBeNull();
    expect(
      within(panel).queryByRole("region", { name: "お知らせ" }),
    ).toBeNull();
    // The setting of the unread mark is always there.
    expect(
      within(panel).getByRole("checkbox", {
        name: "ほかの人の変更・参加・退出では、未読の印を付けない",
      }),
    ).not.toBeChecked();
  });

  // 2026-12-16の決定：読み上げ用の領域は置かない。
  it("announces nothing by itself, closed or open", async () => {
    renderIndicator(a, "host");
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    const live = '[role="status"], [role="alert"], [aria-live]';
    expect(document.querySelector(live)).toBeNull();
    openPanel();
    expect(screen.getByTestId("sharing-sync-notices")).toHaveTextContent(
      "メンバー1さん",
    );
    expect(document.querySelector(live)).toBeNull();
  });

  it("counts the changes that are waiting while the server cannot be reached", async () => {
    renderIndicator(b, "member");
    world.failNext("commitItemOperations", new SharingServerError("network"));
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    expect(icon()).toHaveAttribute("data-sync-tone", "offline");
    expect(icon()).toHaveAttribute("data-sync-pending", "1");
    expect(icon()).toHaveAccessibleName("共有の状態：接続待ち（未送信 1件）");
    expect(screen.getByTestId("sharing-sync-count")).toHaveTextContent(/^1$/);
    const panel = openPanel();
    expect(panel).toHaveTextContent("接続待ち（未送信 1件）");
    expect(panel).toHaveTextContent("サーバーと通信できていません");

    await settle(10_000);
    expect(icon()).toHaveAttribute("data-sync-tone", "synced");
    expect(icon()).toHaveAttribute("data-sync-pending", "0");
    expect(screen.queryByTestId("sharing-sync-count")).toBeNull();
    // The open panel follows the state.
    expect(screen.getByTestId("sharing-sync-status")).toHaveTextContent(
      "共有：同期済み",
    );
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
  });

  it("says why nothing is followed when the account is signed out", () => {
    const { onOpenSharing } = renderIndicator(b, "member", {
      link: { ...link("member"), roomId: "another-room" },
      client: clientState(),
    });
    expect(icon()).toHaveAttribute("data-sync-tone", "offline");
    expect(icon()).not.toHaveAttribute("data-sync-phase");
    expect(icon()).toHaveAccessibleName("共有の状態：同期していません");
    const panel = openPanel();
    expect(panel).toHaveTextContent("共有：同期していません");
    expect(screen.getByTestId("sharing-sync-detail")).toHaveTextContent(
      "ログインしていないため",
    );
    expect(screen.queryByTestId("sharing-sync-members")).toBeNull();
    expect(screen.queryByTestId("sharing-sync-refresh")).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "共有を開く" }));
    expect(onOpenSharing).toHaveBeenCalledTimes(1);
    // The sharing screen takes over: the panel is out of its way.
    expect(queryPanel()).toBeNull();
  });

  it.each([
    [
      "the sharing part could not be loaded",
      clientState({ connection: "failed" }),
      "共有の部品を読み込めませんでした。",
    ],
    [
      "another account is signed in",
      clientState({ auth: { status: "signed-in", uid: "someone-else" } }),
      "別のアカウントでログインしているため、同期を止めています。",
    ],
    [
      "the server is being reached",
      clientState({ auth: { status: "signed-in", uid: "member" } }),
      "サーバーへ接続しています。",
    ],
  ])("says why nothing is followed when %s", (_name, client, text) => {
    renderIndicator(b, "member", {
      link: { ...link("member"), roomId: "another-room" },
      client,
    });
    openPanel();
    expect(screen.getByTestId("sharing-sync-detail")).toHaveTextContent(text);
  });

  it("shows why a room stopped and offers to connect again", async () => {
    const { onOpenSharing } = renderIndicator(b, "member");
    await act(() => world.serverFor("host").closeRoom(ROOM_ID));
    await settle();
    expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
    expect(icon()).toHaveAttribute("data-sync-tone", "attention");
    const panel = openPanel();
    expect(panel).toHaveTextContent("共有停止中");
    expect(panel).toHaveTextContent("この共有ルームは終了しています。");
    expect(
      within(panel).getByRole("button", { name: "もう一度つなぐ" }),
    ).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "共有を開く" }));
    expect(onOpenSharing).toHaveBeenCalledTimes(1);
    expect(queryPanel()).toBeNull();
  });
});

// 止まったことは、帯が無いので見落としやすい。止まった時に1度だけ、画面へ知らせる。
describe("the word that a room stopped", () => {
  const OTHER: ShoppingItem[] = [shoppingItem("x"), shoppingItem("y")];

  it("is said once when a room that was followed stops, and not again while it stays stopped", async () => {
    const onStopped = vi.fn<(message: string) => void>();
    const { update } = renderIndicator(b, "member", { onStopped });
    expect(onStopped).not.toHaveBeenCalled();
    // Other changes of the state are not a stop.
    world.failNext("commitItemOperations", new SharingServerError("network"));
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    expect(icon()).toHaveAttribute("data-sync-phase", "reconnecting");
    await settle(10_000);
    expect(icon()).toHaveAttribute("data-sync-phase", "live");
    expect(onStopped).not.toHaveBeenCalled();

    await act(() => world.serverFor("host").closeRoom(ROOM_ID));
    await settle();
    expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(onStopped).toHaveBeenLastCalledWith(SHARING_STOPPED_NOTICE);

    // Drawn again, looked at, asked again, time passing: it stays stopped.
    update({ mode: "execute" });
    update({ onStopped, mode: "focus" });
    openPanel();
    fireEvent.click(screen.getByTestId("sharing-sync-refresh"));
    await settle();
    act(() => b.edit("b", { purchaseStatus: "SoldOut" }));
    await settle(60_000);
    expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
    expect(onStopped).toHaveBeenCalledTimes(1);
  });

  it("is not said for a room that was stopped already when the screen opened", async () => {
    await world.serverFor("host").closeRoom(ROOM_ID);
    await clock.settle();
    expect(b.room().phase).toBe("stopped");

    const onStopped = vi.fn<(message: string) => void>();
    const { update } = renderIndicator(b, "member", { onStopped });
    expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
    update({ mode: "execute" });
    await settle(60_000);
    expect(onStopped).not.toHaveBeenCalled();
  });

  it("is not said when a room that was not followed turns up stopped", async () => {
    await world.serverFor("host").closeRoom(ROOM_ID);
    await clock.settle();
    const stopped = b.room();
    expect(stopped.phase).toBe("stopped");

    const onStopped = vi.fn<(message: string) => void>();
    const fake = stateBridge(EMPTY_SYNC_STATE);
    renderIndicator(b, "member", { onStopped, bridge: fake.bridge });
    expect(icon()).not.toHaveAttribute("data-sync-phase");
    fake.publish({ ...EMPTY_SYNC_STATE, rooms: [stopped] });
    expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
    expect(onStopped).not.toHaveBeenCalled();
  });

  it("is said again when the room is followed again and stops again", async () => {
    const onStopped = vi.fn<(message: string) => void>();
    renderIndicator(a, "host", { onStopped });
    // The event is replaced by one that holds none of the room's items.
    act(() => a.replace(OTHER));
    await settle();
    expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
    expect(onStopped).toHaveBeenCalledTimes(1);

    act(() => a.replace(ITEMS));
    await settle();
    expect(icon()).toHaveAttribute("data-sync-phase", "live");
    expect(onStopped).toHaveBeenCalledTimes(1);

    act(() => a.replace(OTHER));
    await settle();
    expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
    expect(onStopped).toHaveBeenCalledTimes(2);
    expect(onStopped).toHaveBeenLastCalledWith(SHARING_STOPPED_NOTICE);
  });

  it("needs nobody to listen", async () => {
    renderIndicator(b, "member");
    await act(() => world.serverFor("host").closeRoom(ROOM_ID));
    await settle();
    expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
  });

  // 2026-12-27（2回目）の監査の5番：ルームを作った直後は、準備中のルームへつなごうとして
  // いったん止まり、準備が済むと自動でつなぎ直す。この停止は、知らせない。
  it("is not said for the stop of a room that is still being set up, and is said for a stop after it", () => {
    const onStopped = vi.fn<(message: string) => void>();
    const followed = a.room();
    const fake = stateBridge({ ...EMPTY_SYNC_STATE, rooms: [followed] });
    const publish = (over: Partial<RoomSyncView>) =>
      fake.publish({
        ...EMPTY_SYNC_STATE,
        rooms: [{ ...followed, ...over }],
      });
    renderIndicator(a, "host", { onStopped, bridge: fake.bridge });
    publish({ phase: "starting" });

    publish({ phase: "stopped", stopCode: "room_initializing" });
    // The icon still shows the stop: a setup that does not finish stays visible.
    expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
    expect(onStopped).not.toHaveBeenCalled();

    publish({ phase: "starting", stopCode: null });
    publish({ phase: "live", stopCode: null });
    expect(onStopped).not.toHaveBeenCalled();

    publish({ phase: "stopped", stopCode: "room_closed" });
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(onStopped).toHaveBeenLastCalledWith(SHARING_STOPPED_NOTICE);
  });

  // 同じ5番：この端末で「共有を終了する」「退出する」を押した時の停止は、利用者が頼んだ
  // ものなので、知らせない。
  it("is not said for a room this device itself is ending", async () => {
    const onStopped = vi.fn<(message: string) => void>();
    renderIndicator(a, "host", { onStopped });
    const failed = beginOwnRoomStop(ROOM_ID);
    try {
      await act(() => world.serverFor("host").closeRoom(ROOM_ID));
      await settle();
      expect(icon()).toHaveAttribute("data-sync-phase", "stopped");
      expect(onStopped).not.toHaveBeenCalled();
    } finally {
      failed();
    }
  });
});

// M5：届いたかどうか分からない変更、上限による待機、前の接続で送れなかった変更。
describe("the sync state while the outcome is not known", () => {
  const network = () => new SharingServerError("network");

  // 完了条件：outcome_unknownを、成功、通常pendingとして表示しない。
  it("names a change that was sent and got no answer, and is in sync only after the server confirmed it", async () => {
    renderIndicator(b, "member");
    world.failNext("commitItemOperations", network(), { after: true });
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();

    expect(icon()).toHaveAttribute("data-sync-tone", "offline");
    expect(icon()).toHaveAttribute("data-sync-unknown", "1");
    const panel = openPanel();
    expect(panel).toHaveTextContent("接続待ち（結果不明 1件）");
    expect(panel).not.toHaveTextContent("同期済み");
    expect(panel).not.toHaveTextContent("未送信");
    expect(screen.getByTestId("sharing-sync-detail")).toHaveTextContent(
      "届いたかどうかを確かめられていない",
    );
    // The device's own screen keeps the change meanwhile.
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");

    await settle(2_000);
    expect(icon()).toHaveAttribute("data-sync-tone", "synced");
    expect(icon()).toHaveAttribute("data-sync-unknown", "0");
    expect(screen.getByTestId("sharing-sync-status")).toHaveTextContent(
      "共有：同期済み",
    );
    expect(screen.getByTestId("sharing-sync-detail")).not.toHaveTextContent(
      "届いたかどうか",
    );
    expect(world.items.get(ROOM_ID)?.get("a")?.rowVersion).toBe(2);
  });

  // plan 9.3 No. 3。
  it("says that the free quota ran out and when it tries next, and tries once when asked", async () => {
    renderIndicator(b, "member");
    await act(async () => {
      world.breakListeners(new SharingServerError("quota_exceeded"));
    });
    await settle();
    expect(icon()).toHaveAttribute("data-sync-tone", "offline");
    const panel = openPanel();
    expect(panel).toHaveTextContent("上限のため待機中");
    const detail = screen.getByTestId("sharing-sync-detail");
    expect(detail).toHaveTextContent("上限に達した");
    expect(detail).toHaveTextContent(/次に試す時刻：\d{1,2}:\d{2}ごろ。/);

    // Waiting does nothing for a long while; the user may ask for one try.
    await settle(60_000);
    expect(screen.getByTestId("sharing-sync-status")).toHaveTextContent(
      "上限のため待機中",
    );
    fireEvent.click(screen.getByTestId("sharing-sync-refresh"));
    await settle();
    expect(icon()).toHaveAttribute("data-sync-tone", "synced");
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
    renderIndicator(c, "member");
    await settle(5_000);
    openPanel();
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
    renderIndicator(a, "host");
    world.failNext("getRoom", new SharingServerError("network"));
    act(() => a.hint("offline"));
    await settle();
    expect(openPanel()).toHaveTextContent("接続待ち");

    act(() => a.edit("a", { title: "新刊セット" }));
    await settle(2_000);
    expect(icon()).toHaveAttribute("data-sync-tone", "attention");
    expect(openPanel()).toHaveTextContent("要確認 1件");
    expect(screen.getByTestId("sharing-sync-count")).toHaveTextContent(/^1$/);
    expect(serverFields(world, "a")?.title).toBe("新刊A");

    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    const entry = within(attentionDialog()).getByTestId(
      "sharing-attention-item",
    );
    expect(entry).toHaveTextContent(
      "サーバーとつながっていない間に行った、アイテムの内容の変更です",
    );
    expect(entry).toHaveTextContent("自動では送りません。");
    fireEvent.click(
      within(entry).getByRole("button", { name: "この端末の変更を送る" }),
    );
    await settle();
    expect(serverFields(world, "a")?.title).toBe("新刊セット");
    expect(b.fields("a")?.title).toBe("新刊セット");
    expect(queryAttentionDialog()).toBeNull();
    expect(icon()).toHaveAttribute("data-sync-tone", "synced");
    expect(screen.queryByTestId("sharing-sync-count")).toBeNull();
  });
});

describe("a change that met another member's change", () => {
  it("shows both values and sends the device's change again when asked", async () => {
    renderIndicator(b, "member");
    await makeConflict();
    expect(icon()).toHaveAttribute("data-sync-tone", "attention");
    expect(icon()).toHaveAccessibleName("共有の状態：要確認 1件");
    expect(screen.getByTestId("sharing-sync-count")).toHaveTextContent(/^1$/);
    expect(openPanel()).toHaveTextContent("要確認 1件");

    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    const dialog = attentionDialog();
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
    // The list is empty, so it closes by itself. The panel stays.
    expect(queryAttentionDialog()).toBeNull();
    expect(queryPanel()).not.toBeNull();
    expect(icon()).toHaveAttribute("data-sync-tone", "synced");
    expect(screen.queryByTestId("sharing-sync-count")).toBeNull();
  });

  // 2026-12-13の決定：再送は、この端末が変えた項目だけにする（protocol 4.3）。
  it("lists only the field the device changed, and sends only that one again", async () => {
    renderIndicator(b, "member");
    world.holdListeners();
    a.edit("a", { purchaseStatus: "Purchased" });
    await settle();
    b.edit("a", { remarks: "列が長い" });
    await settle();
    world.releaseListeners();
    await settle();

    openPanel();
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
    renderIndicator(b, "member");
    await makeConflict();
    openPanel();
    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "サーバーの内容にする（この端末の変更を捨てる）",
      }),
    );
    await settle();
    expect(serverFields(world, "a")?.purchaseStatus).toBe("Purchased");
    expect(b.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(queryAttentionDialog()).toBeNull();
  });

  it("closes with Escape and leaves the change to decide", async () => {
    renderIndicator(b, "member");
    await makeConflict();
    openPanel();
    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    const dialog = attentionDialog();
    expect(
      within(dialog).getByRole("heading", { name: "要確認の変更（1件）" }),
    ).toHaveFocus();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(queryAttentionDialog()).toBeNull();
    // Only the list closed: the panel it was opened from is still there.
    expect(queryPanel()).not.toBeNull();
    expect(b.room().attention).toHaveLength(1);
  });
});

describe("the number on the icon", () => {
  /** The room as the member follows it, with a change to decide. */
  const roomWithConflict = async (): Promise<RoomSyncView> => {
    await makeConflict();
    const room = b.room();
    expect(room.attention).toHaveLength(1);
    return room;
  };
  const count = () => screen.queryByTestId("sharing-sync-count");

  it("is the number of changes to decide, or else of changes not confirmed yet", async () => {
    const room = await roomWithConflict();
    const [attention] = room.attention;
    const stateOf = (over: Partial<RoomSyncView>): SharingSyncState => ({
      ...EMPTY_SYNC_STATE,
      rooms: [{ ...room, attention: [], pendingCount: 0, ...over }],
    });
    const fake = stateBridge(stateOf({}));
    renderIndicator(b, "member", { bridge: fake.bridge });
    expect(count()).toBeNull();

    fake.publish(stateOf({ pendingCount: 3 }));
    expect(count()).toHaveTextContent(/^3$/);

    // What has to be decided comes before what is merely waiting.
    fake.publish(
      stateOf({
        pendingCount: 3,
        attention: [attention, { ...attention, itemId: "b" }],
      }),
    );
    expect(count()).toHaveTextContent(/^2$/);
    expect(icon()).toHaveAttribute("data-sync-pending", "3");

    fake.publish(stateOf({ pendingCount: 120 }));
    expect(count()).toHaveTextContent(/^99\+$/);

    fake.publish(stateOf({}));
    expect(count()).toBeNull();
  });
});

describe("notices of what the others did", () => {
  const notices = () => screen.getByTestId("sharing-sync-notices");
  const news = () =>
    within(notices()).getByRole("region", { name: "お知らせ" });
  const warnings = () =>
    within(notices()).getByRole("region", { name: "注意" });
  const queryNews = () =>
    within(notices()).queryByRole("region", { name: "お知らせ" });
  const queryWarnings = () =>
    within(notices()).queryByRole("region", { name: "注意" });
  const unreadMark = () => screen.queryByTestId("sharing-sync-unread-mark");
  const warningMark = () => screen.queryByTestId("sharing-sync-warning-mark");
  const closePanel = () =>
    fireEvent.click(screen.getByTestId("sharing-sync-close"));

  it("lists another member's change, which can be closed", async () => {
    renderIndicator(a, "host");
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    openPanel();
    expect(within(news()).getByRole("heading")).toHaveTextContent(
      /^お知らせ（1件）$/,
    );
    expect(noticeTexts(news())).toEqual([
      "メンバー1さんが「サークルA / 新刊A」を「購入済」にしました。",
    ]);
    expect(within(news()).getByRole("listitem")).toHaveAttribute(
      "data-notice-tone",
      "info",
    );
    // With one notice there is nothing to close "all" of.
    expect(screen.queryByTestId("sharing-notices-clear")).toBeNull();

    fireEvent.click(within(news()).getByRole("button", { name: /閉じる/ }));
    await settle();
    expect(queryNews()).toBeNull();
    expect(a.sync.getState().notices).toHaveLength(0);
    // The change itself stays.
    expect(a.fields("a")?.purchaseStatus).toBe("Purchased");
  });

  it("lists every notice, the newest first, apart from what this device has to know", async () => {
    renderIndicator(b, "member");
    // A member may not change the content: this device is told so.
    act(() => b.edit("a", { title: "勝手な改題" }));
    await settle();
    // Three changes that each keep their own notice (the statuses one member
    // steps one item through would leave only the last: SHR-DEC-146).
    for (const change of [
      () => a.edit("a", { purchaseStatus: "Purchased" }),
      () => a.edit("b", { purchaseStatus: "SoldOut" }),
      () => a.edit("a", { price: 700 }),
    ]) {
      act(change);
      await settle();
    }
    expect(b.sync.getState().notices).toHaveLength(4);

    openPanel();
    expect(within(warnings()).getByRole("heading")).toHaveTextContent(
      /^注意（1件）$/,
    );
    expect(noticeTexts(warnings())).toEqual([MEMBER_CONTENT_NOTICE]);
    expect(within(warnings()).getByRole("listitem")).toHaveAttribute(
      "data-notice-tone",
      "warning",
    );
    expect(within(news()).getByRole("heading")).toHaveTextContent(
      /^お知らせ（3件）$/,
    );
    // All of them, with no older ones behind another press.
    expect(noticeTexts(news())).toEqual([
      expect.stringContaining("金額またはメモ"),
      expect.stringContaining("「売切」"),
      expect.stringContaining("「購入済」"),
    ]);
    // What this device has to know comes first.
    expect(
      warnings().compareDocumentPosition(news()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("closes all the news at once and leaves what this device has to know", async () => {
    renderIndicator(b, "member");
    act(() => b.edit("a", { title: "勝手な改題" }));
    await settle();
    for (const [itemId, status] of [
      ["a", "Purchased"],
      ["b", "SoldOut"],
    ] as const) {
      act(() => a.edit(itemId, { purchaseStatus: status }));
      await settle();
    }
    openPanel();
    const clear = screen.getByTestId("sharing-notices-clear");
    expect(clear).toHaveAccessibleName("お知らせをすべて閉じる");
    fireEvent.click(clear);
    await settle();
    expect(queryNews()).toBeNull();
    expect(noticeTexts(warnings())).toEqual([MEMBER_CONTENT_NOTICE]);
    expect(b.sync.getState().notices.map((notice) => notice.tone)).toEqual([
      "warning",
    ]);
    expect(warningMark()).not.toBeNull();

    // A warning is closed by itself.
    fireEvent.click(within(warnings()).getByRole("button", { name: /閉じる/ }));
    await settle();
    expect(queryWarnings()).toBeNull();
    expect(warningMark()).toBeNull();
  });

  it("marks news that arrived while the panel was closed, until the panel has shown it", async () => {
    renderIndicator(a, "host");
    expect(unreadMark()).toBeNull();
    expect(icon()).toHaveAttribute("data-sync-unread", "false");

    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    expect(unreadMark()).not.toBeNull();
    expect(icon()).toHaveAttribute("data-sync-unread", "true");
    expect(icon()).toHaveAccessibleName(
      "共有の状態：同期済み。未読のお知らせがあります",
    );
    // News is not a warning.
    expect(warningMark()).toBeNull();

    openPanel();
    expect(unreadMark()).toBeNull();
    expect(icon()).toHaveAttribute("data-sync-unread", "false");
    // Read, not removed: it is still listed, also after the panel closed.
    closePanel();
    expect(unreadMark()).toBeNull();
    expect(a.sync.getState().notices).toHaveLength(1);

    // The next one is news again (about another item: a second status of the
    // same item would take the place of the first notice, SHR-DEC-146).
    act(() => b.edit("b", { purchaseStatus: "SoldOut" }));
    await settle();
    expect(unreadMark()).not.toBeNull();
    openPanel();
    expect(noticeTexts(news())).toHaveLength(2);
    expect(unreadMark()).toBeNull();

    // What arrives while the panel is open is shown at once: never unread.
    act(() => b.edit("a", { price: 700 }));
    await settle();
    expect(noticeTexts(news())).toHaveLength(3);
    closePanel();
    expect(unreadMark()).toBeNull();
  });

  // 2026-12-16の決定：止める設定は、未読の印だけを止める。お知らせは残す。
  it("keeps the news and only leaves the mark out while the setting is on", async () => {
    renderIndicator(a, "host");
    act(() => b.edit("b", { purchaseStatus: "SoldOut" }));
    await settle();
    openPanel();
    const checkbox = screen.getByTestId("sharing-notices-muted");
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    await settle();
    expect(a.sync.getState().noticesMuted).toBe(true);
    expect(screen.getByTestId("sharing-notices-muted")).toBeChecked();
    // Turning the mark off takes nothing away that is listed.
    expect(noticeTexts(news())).toHaveLength(1);
    closePanel();

    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    // The change itself still arrives, and is noted; it is only not marked.
    expect(a.fields("a")?.purchaseStatus).toBe("Purchased");
    expect(a.sync.getState().notices).toHaveLength(2);
    expect(unreadMark()).toBeNull();
    expect(icon()).toHaveAttribute("data-sync-unread", "false");
    expect(icon()).toHaveAccessibleName("共有の状態：同期済み");

    openPanel();
    expect(noticeTexts(news())).toEqual([
      expect.stringContaining("「購入済」"),
      expect.stringContaining("「売切」"),
    ]);
    expect(screen.getByTestId("sharing-notices-muted")).toBeChecked();
  });

  it("takes the mark away when the setting is turned on, and gives it back for unread news when turned off", async () => {
    renderIndicator(a, "host");
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    expect(unreadMark()).not.toBeNull();

    act(() => a.sync.setNoticesMuted(true));
    await settle();
    expect(unreadMark()).toBeNull();
    expect(a.sync.getState().notices).toHaveLength(1);

    // The panel has not shown the news yet: it is still unread.
    act(() => a.sync.setNoticesMuted(false));
    await settle();
    expect(unreadMark()).not.toBeNull();
  });

  // アイコンは、イベントを切り替えると画面から外れる。戻ったときに、読んだものへ
  // もう一度印を付けない。どこまで読んだかは、同じ接続（bridge）の間だけ覚えている。
  it("does not mark again what the panel had shown when the icon comes back to the screen", async () => {
    const bridge = bridgeOf(a);
    const first = renderIndicator(a, "host", { bridge });
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    expect(unreadMark()).not.toBeNull();
    openPanel();
    expect(unreadMark()).toBeNull();
    first.unmount();
    expect(screen.queryByTestId("sharing-sync-icon")).toBeNull();

    const second = renderIndicator(a, "host", { bridge });
    expect(a.sync.getState().notices).toHaveLength(1);
    expect(unreadMark()).toBeNull();
    expect(icon()).toHaveAttribute("data-sync-unread", "false");
    expect(icon()).toHaveAccessibleName("共有の状態：同期済み");

    // What arrives after that is news again …
    act(() => b.edit("a", { purchaseStatus: "SoldOut" }));
    await settle();
    expect(unreadMark()).not.toBeNull();
    expect(icon()).toHaveAttribute("data-sync-unread", "true");

    // … and stays unread over a return to the screen until the panel shows it.
    second.unmount();
    const third = renderIndicator(a, "host", { bridge });
    expect(unreadMark()).not.toBeNull();
    openPanel();
    expect(unreadMark()).toBeNull();
    third.unmount();
    renderIndicator(a, "host", { bridge });
    expect(unreadMark()).toBeNull();
    expect(icon()).toHaveAttribute("data-sync-unread", "false");
  });

  it("remembers what was read for its own connection only", async () => {
    const first = renderIndicator(a, "host", { bridge: bridgeOf(a) });
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    openPanel();
    expect(unreadMark()).toBeNull();
    first.unmount();

    // Another connection object has shown nothing yet.
    renderIndicator(a, "host", { bridge: bridgeOf(a) });
    expect(unreadMark()).not.toBeNull();
    expect(icon()).toHaveAttribute("data-sync-unread", "true");
  });

  it("marks what this device has to know for as long as it is listed, whatever the setting", async () => {
    renderIndicator(b, "member");
    expect(warningMark()).toBeNull();
    expect(icon()).toHaveAttribute("data-sync-warning", "false");

    act(() => b.edit("a", { title: "勝手な改題" }));
    await settle();
    expect(warningMark()).not.toBeNull();
    expect(icon()).toHaveAttribute("data-sync-warning", "true");
    expect(icon()).toHaveAccessibleName("共有の状態：同期済み。注意があります");
    // Its own mark, in another corner than the one of unread news.
    expect(unreadMark()).toBeNull();

    // Looking at it does not settle it, and the setting is about news only.
    openPanel();
    expect(noticeTexts(warnings())).toEqual([MEMBER_CONTENT_NOTICE]);
    fireEvent.click(screen.getByTestId("sharing-notices-muted"));
    await settle();
    closePanel();
    expect(warningMark()).not.toBeNull();

    // With news beside it, both marks are on the icon.
    act(() => b.sync.setNoticesMuted(false));
    act(() => a.edit("b", { purchaseStatus: "Purchased" }));
    await settle();
    expect(warningMark()).not.toBeNull();
    expect(unreadMark()).not.toBeNull();
    expect(icon()).toHaveAccessibleName(
      "共有の状態：同期済み。注意があります。未読のお知らせがあります",
    );

    openPanel();
    fireEvent.click(within(warnings()).getByRole("button", { name: /閉じる/ }));
    await settle();
    expect(warningMark()).toBeNull();
    expect(icon()).toHaveAttribute("data-sync-warning", "false");
  });
});

describe("where the icon is drawn", () => {
  const header = <StatusSlot name="header" />;
  const footer = <StatusSlot name="footer" />;
  const slotOf = (name: "header" | "footer") =>
    document.querySelector<HTMLElement>(`[data-status-slot="${name}"]`);
  const floating = () => screen.queryByTestId("sharing-sync-floating");

  it("is in the header in edit mode", () => {
    renderIndicator(b, "member", { mode: "edit", around: header });
    expect(icon()).toHaveAttribute("data-sync-place", "header");
    expect(slotOf("header")).toContainElement(icon());
    expect(floating()).toBeNull();
    // The panel opens on the side of its icon.
    expect(openPanel()).toHaveAttribute("data-sync-place", "header");
  });

  it("is in the header in edit mode, and in the footer in execute and focus mode, when both have room", () => {
    const { update } = renderIndicator(b, "member", {
      mode: "edit",
      around: (
        <>
          {header}
          {footer}
        </>
      ),
    });
    expect(icon()).toHaveAttribute("data-sync-place", "header");
    expect(slotOf("header")).toContainElement(icon());

    update({ mode: "execute" });
    expect(icon()).toHaveAttribute("data-sync-place", "footer");
    expect(slotOf("footer")).toContainElement(icon());
    expect(slotOf("header")).toBeEmptyDOMElement();
    expect(openPanel()).toHaveAttribute("data-sync-place", "footer");

    update({ mode: "focus" });
    expect(icon()).toHaveAttribute("data-sync-place", "footer");
    expect(slotOf("footer")).toContainElement(icon());
    expect(screen.getAllByTestId("sharing-sync-icon")).toHaveLength(1);
    expect(floating()).toBeNull();
  });

  it("takes the other place where the one of its mode is not on the screen", () => {
    const { update } = renderIndicator(b, "member", {
      mode: "execute",
      around: header,
    });
    expect(icon()).toHaveAttribute("data-sync-place", "header");
    expect(slotOf("header")).toContainElement(icon());

    update({ mode: "edit", around: footer });
    expect(icon()).toHaveAttribute("data-sync-place", "footer");
    expect(slotOf("footer")).toContainElement(icon());
    expect(floating()).toBeNull();
  });

  it("leaves the footer while a bar covers it, and comes back afterwards", () => {
    const { update } = renderIndicator(b, "member", {
      mode: "execute",
      around: (
        <>
          {header}
          {footer}
          <StatusSlotFooterCover />
        </>
      ),
    });
    expect(icon()).toHaveAttribute("data-sync-place", "header");
    expect(slotOf("header")).toContainElement(icon());
    expect(slotOf("footer")).toBeEmptyDOMElement();

    update({
      around: (
        <>
          {header}
          {footer}
        </>
      ),
    });
    expect(icon()).toHaveAttribute("data-sync-place", "footer");
    expect(slotOf("footer")).toContainElement(icon());
  });

  it("floats in a corner where the screen has neither place", () => {
    const { update } = renderIndicator(b, "member", { mode: "execute" });
    expect(icon()).toHaveAttribute("data-sync-place", "floating");
    expect(floating()).toContainElement(icon());
    expect(floating()?.parentElement).toBe(document.body);
    expect(openPanel()).toHaveAttribute("data-sync-place", "floating");

    // A covered footer with no header is no place either.
    update({
      around: (
        <>
          {footer}
          <StatusSlotFooterCover />
        </>
      ),
    });
    expect(icon()).toHaveAttribute("data-sync-place", "floating");
    expect(floating()).toContainElement(icon());

    // A place appears: the icon moves into it.
    update({ around: footer });
    expect(icon()).toHaveAttribute("data-sync-place", "footer");
    expect(floating()).toBeNull();
  });

  it("tells the same state wherever it is drawn", async () => {
    renderIndicator(b, "member", { mode: "execute", around: footer });
    await makeConflict();
    expect(icon()).toHaveAttribute("data-sync-tone", "attention");
    expect(within(icon()).getByTestId("sharing-sync-count")).toHaveTextContent(
      /^1$/,
    );
    expect(openPanel()).toHaveTextContent("共有：要確認 1件");
  });
});

// ヘッダーの上に別の行（利用するマップの行）があると、画面の上から数えた位置では、パネルが
// ヘッダーと自分のアイコンに重なる。ヘッダーにあるときは、ヘッダー自身の下の場所へ描く。
describe("where the panel is drawn", () => {
  const footer = <StatusSlot name="footer" />;
  /** The header as the app shell builds it: the place of its panel first. */
  const headerWithPanelPlace = (
    <header>
      <StatusSlot
        name="headerPanel"
        className="absolute inset-x-0 top-full block h-0"
      />
      <StatusSlot name="header" />
    </header>
  );
  const slotOf = (name: "header" | "headerPanel" | "footer") => {
    const slot = document.querySelector<HTMLElement>(
      `[data-status-slot="${name}"]`,
    );
    if (!slot) throw new Error(`the screen has no place "${name}"`);
    return slot;
  };

  it("hangs on the header while the icon is in the header", () => {
    renderIndicator(b, "member", {
      mode: "edit",
      around: headerWithPanelPlace,
    });
    expect(icon()).toHaveAttribute("data-sync-place", "header");
    expect(slotOf("header")).toContainElement(icon());
    // Nothing is in the place of the panel until the icon is pressed.
    expect(slotOf("headerPanel")).toBeEmptyDOMElement();

    const panel = openPanel();
    expect(panel.parentElement).toBe(slotOf("headerPanel"));
    expect(panel).toHaveAttribute("data-sync-panel-host", "header");
    expect(panel).toHaveAttribute("data-sync-place", "header");
    // Placed from the header, not from the top of the screen.
    expect(panel).toHaveClass("absolute");
    expect(panel).not.toHaveClass("fixed");
    expect(panel).toHaveFocus();
    expect(screen.getAllByTestId("sharing-sync-panel")).toHaveLength(1);
  });

  it("is placed on the screen where the header has no place for it", () => {
    renderIndicator(b, "member", {
      mode: "edit",
      around: <StatusSlot name="header" />,
    });
    expect(icon()).toHaveAttribute("data-sync-place", "header");
    const panel = openPanel();
    expect(panel.parentElement).toBe(document.body);
    expect(panel).toHaveAttribute("data-sync-panel-host", "screen");
    expect(panel).toHaveAttribute("data-sync-place", "header");
    expect(panel).toHaveClass("fixed");
    expect(panel).not.toHaveClass("absolute");
  });

  it("is placed on the screen while the icon is in the footer, whatever the header offers", () => {
    renderIndicator(b, "member", {
      mode: "execute",
      around: (
        <>
          {headerWithPanelPlace}
          {footer}
        </>
      ),
    });
    expect(icon()).toHaveAttribute("data-sync-place", "footer");
    const panel = openPanel();
    expect(panel.parentElement).toBe(document.body);
    expect(panel).toHaveAttribute("data-sync-panel-host", "screen");
    expect(panel).toHaveAttribute("data-sync-place", "footer");
    expect(panel).toHaveClass("fixed");
    expect(panel).not.toHaveClass("absolute");
    expect(slotOf("headerPanel")).toBeEmptyDOMElement();
  });

  it("is placed on the screen when the header has a place for the panel but none for the icon", () => {
    // The header without its bar of controls (only a notice is in it).
    renderIndicator(b, "member", {
      mode: "edit",
      around: (
        <header>
          <StatusSlot name="headerPanel" />
        </header>
      ),
    });
    expect(icon()).toHaveAttribute("data-sync-place", "floating");
    const panel = openPanel();
    expect(panel.parentElement).toBe(document.body);
    expect(panel).toHaveAttribute("data-sync-panel-host", "screen");
    expect(panel).toHaveClass("fixed");
    expect(slotOf("headerPanel")).toBeEmptyDOMElement();
  });

  // ヘッダーは、この場所が空でない間だけ、前面へ上がる。閉じたら、空へ戻す。
  it("leaves the place in the header empty again when it closes", () => {
    renderIndicator(b, "member", {
      mode: "edit",
      around: headerWithPanelPlace,
    });
    const outside = document.createElement("button");
    document.body.append(outside);

    openPanel();
    expect(slotOf("headerPanel")).not.toBeEmptyDOMElement();
    fireEvent.click(screen.getByTestId("sharing-sync-close"));
    expect(queryPanel()).toBeNull();
    expect(slotOf("headerPanel")).toBeEmptyDOMElement();

    openPanel();
    expect(slotOf("headerPanel")).not.toBeEmptyDOMElement();
    fireEvent.keyDown(screen.getByTestId("sharing-sync-panel"), {
      key: "Escape",
    });
    expect(slotOf("headerPanel")).toBeEmptyDOMElement();

    openPanel();
    fireEvent.pointerDown(outside);
    expect(slotOf("headerPanel")).toBeEmptyDOMElement();

    openPanel();
    fireEvent.click(icon());
    expect(slotOf("headerPanel")).toBeEmptyDOMElement();
    outside.remove();
  });

  it("closes the same way from the header: its button and Escape give the focus back to the icon", () => {
    renderIndicator(b, "member", {
      mode: "edit",
      around: headerWithPanelPlace,
    });
    const panel = openPanel();
    expect(panel).toHaveAttribute("data-sync-panel-host", "header");
    const close = screen.getByTestId("sharing-sync-close");
    close.focus();
    fireEvent.click(close);
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveFocus();
    expect(icon()).toHaveAttribute("aria-expanded", "false");

    fireEvent.keyDown(openPanel(), { key: "Escape" });
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveFocus();

    // Also from a control inside of it.
    openPanel();
    const refresh = screen.getByTestId("sharing-sync-refresh");
    refresh.focus();
    fireEvent.keyDown(refresh, { key: "Escape" });
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveFocus();
  });

  it("closes from the header when the screen is pressed anywhere else, and not when it is pressed itself", () => {
    renderIndicator(b, "member", {
      mode: "edit",
      around: headerWithPanelPlace,
    });
    const outside = document.createElement("button");
    document.body.append(outside);

    const panel = openPanel();
    expect(panel).toHaveAttribute("data-sync-panel-host", "header");
    fireEvent.pointerDown(panel);
    fireEvent.pointerDown(screen.getByTestId("sharing-sync-refresh"));
    fireEvent.pointerDown(screen.getByTestId("sharing-notices-muted"));
    fireEvent.pointerDown(icon());
    expect(queryPanel()).not.toBeNull();

    // The rest of the header is "anywhere else" as well.
    fireEvent.pointerDown(slotOf("header"));
    expect(queryPanel()).toBeNull();

    openPanel();
    fireEvent.pointerDown(outside);
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveAttribute("aria-expanded", "false");
    outside.remove();
  });

  it("has the list of changes to decide over it, which does not close it when pressed", async () => {
    renderIndicator(b, "member", {
      mode: "edit",
      around: headerWithPanelPlace,
    });
    await makeConflict();
    const panel = openPanel();
    expect(panel).toHaveAttribute("data-sync-panel-host", "header");
    const opener = screen.getByTestId("sharing-attention-open");
    opener.focus();
    fireEvent.click(opener);
    const dialog = attentionDialog();
    // Over the whole screen, not inside the header.
    expect(slotOf("headerPanel")).not.toContainElement(dialog);
    expect(dialog.closest("header")).toBeNull();
    expect(
      within(dialog).getByRole("heading", { name: "要確認の変更（1件）" }),
    ).toHaveFocus();

    fireEvent.pointerDown(dialog);
    fireEvent.pointerDown(within(dialog).getByRole("heading", { level: 2 }));
    fireEvent.pointerDown(
      within(dialog).getByRole("button", {
        name: "この端末の変更をもう一度送る",
      }),
    );
    expect(queryPanel()).not.toBeNull();
    expect(queryAttentionDialog()).not.toBeNull();

    // Escape closes the list only, and the focus is back in the panel.
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(queryAttentionDialog()).toBeNull();
    expect(screen.getByTestId("sharing-sync-panel")).toBe(panel);
    expect(panel.parentElement).toBe(slotOf("headerPanel"));
    expect(opener).toHaveFocus();
  });

  it("stays open and moves to the screen when the icon falls back from the header to the footer", () => {
    const { update } = renderIndicator(b, "member", {
      mode: "edit",
      around: (
        <>
          {headerWithPanelPlace}
          {footer}
        </>
      ),
    });
    expect(openPanel().parentElement).toBe(slotOf("headerPanel"));

    // The header leaves the screen (its places with it).
    update({ around: footer });
    expect(icon()).toHaveAttribute("data-sync-place", "footer");
    expect(slotOf("footer")).toContainElement(icon());
    expect(icon()).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByTestId("sharing-sync-panel");
    expect(screen.getAllByTestId("sharing-sync-panel")).toHaveLength(1);
    expect(panel.parentElement).toBe(document.body);
    expect(panel).toHaveAttribute("data-sync-panel-host", "screen");
    expect(panel).toHaveAttribute("data-sync-place", "footer");
    expect(panel).toHaveClass("fixed");
    expect(panel).not.toHaveClass("absolute");
    expect(panel).toHaveTextContent("共有：同期済み");
    // The focus the panel had is on a control of the panel in its new place,
    // not lost with the header the panel was hanging on.
    expect(screen.getByTestId("sharing-sync-refresh")).toHaveFocus();

    // Closed from the panel, the icon in its new place gets the focus.
    fireEvent.keyDown(document.activeElement ?? panel, { key: "Escape" });
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveFocus();
  });

  it("stays open and moves under the header when the header comes back", () => {
    const { update } = renderIndicator(b, "member", {
      mode: "edit",
      around: footer,
    });
    expect(openPanel().parentElement).toBe(document.body);

    update({
      around: (
        <>
          {headerWithPanelPlace}
          {footer}
        </>
      ),
    });
    expect(icon()).toHaveAttribute("data-sync-place", "header");
    const panel = screen.getByTestId("sharing-sync-panel");
    expect(screen.getAllByTestId("sharing-sync-panel")).toHaveLength(1);
    expect(panel.parentElement).toBe(slotOf("headerPanel"));
    expect(panel).toHaveAttribute("data-sync-panel-host", "header");
    expect(panel).toHaveClass("absolute");
    // The focus the panel had is on a control of the panel in its new place.
    expect(screen.getByTestId("sharing-sync-refresh")).toHaveFocus();
  });
});

describe("opening and closing the panel", () => {
  it("opens with the icon and takes the keyboard focus", () => {
    renderIndicator(b, "member");
    const panel = openPanel();
    expect(panel).toHaveFocus();
    expect(panel.parentElement).toBe(document.body);
    // The same button closes it again.
    fireEvent.click(icon());
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveAttribute("aria-expanded", "false");
  });

  it("closes with its button and gives the focus back to the icon", () => {
    renderIndicator(b, "member");
    openPanel();
    const close = screen.getByTestId("sharing-sync-close");
    expect(close).toHaveAccessibleName("閉じる（共有の状態）");
    close.focus();
    fireEvent.click(close);
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveFocus();
    expect(icon()).toHaveAttribute("aria-expanded", "false");
  });

  it("closes with Escape and gives the focus back to the icon", () => {
    renderIndicator(b, "member");
    const panel = openPanel();
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveFocus();

    // Also from a control inside of it.
    openPanel();
    const refresh = screen.getByTestId("sharing-sync-refresh");
    refresh.focus();
    fireEvent.keyDown(refresh, { key: "Escape" });
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveFocus();
  });

  it("closes when the screen is pressed anywhere else, and not when it is pressed itself", () => {
    renderIndicator(b, "member");
    const outside = document.createElement("button");
    document.body.append(outside);

    const panel = openPanel();
    fireEvent.pointerDown(screen.getByTestId("sharing-sync-refresh"));
    fireEvent.pointerDown(panel);
    expect(queryPanel()).not.toBeNull();
    // The press on the icon is the icon's own business (it closes on click).
    fireEvent.pointerDown(icon());
    expect(queryPanel()).not.toBeNull();

    fireEvent.pointerDown(outside);
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveAttribute("aria-expanded", "false");

    openPanel();
    fireEvent.pointerDown(document.body);
    expect(queryPanel()).toBeNull();
    outside.remove();
  });

  it("stays open while the list of changes to decide, which lies over it, is pressed", async () => {
    renderIndicator(b, "member");
    await makeConflict();
    openPanel();
    fireEvent.click(screen.getByTestId("sharing-attention-open"));
    const dialog = attentionDialog();
    fireEvent.pointerDown(dialog);
    fireEvent.pointerDown(within(dialog).getByRole("heading", { level: 2 }));
    fireEvent.pointerDown(
      within(dialog).getByRole("button", {
        name: "この端末の変更をもう一度送る",
      }),
    );
    expect(queryPanel()).not.toBeNull();
    expect(queryAttentionDialog()).not.toBeNull();
  });
});

describe("the keyboard focus in the panel (SHR-UX-006)", () => {
  it("stays on the button that checks again while the check runs", async () => {
    let finish = (): void => {};
    const refreshRoom = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    renderIndicator(b, "member", {
      client: clientState(),
      bridge: { ...bridgeOf(b), refreshRoom } as unknown as SharingBridge,
    });
    openPanel();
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

  it("moves to the next notice, then to the button that checks again, when a notice is closed", async () => {
    renderIndicator(a, "host");
    for (const [itemId, status] of [
      ["a", "Purchased"],
      ["b", "SoldOut"],
    ] as const) {
      act(() => b.edit(itemId, { purchaseStatus: status }));
      await settle();
    }
    openPanel();
    const notices = screen.getByTestId("sharing-sync-notices");
    const closeButtons = () =>
      within(notices).getAllByRole("button", { name: /^閉じる/ });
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

  it("moves from a warning that is closed to the notice that is left", async () => {
    renderIndicator(b, "member");
    act(() => b.edit("a", { title: "勝手な改題" }));
    await settle();
    act(() => a.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    openPanel();
    const notices = screen.getByTestId("sharing-sync-notices");
    const closeButtons = () =>
      within(notices).getAllByRole("button", { name: /^閉じる/ });
    expect(closeButtons()).toHaveLength(2);

    // The warning is the first of the two.
    closeButtons()[0].focus();
    fireEvent.click(closeButtons()[0]);
    await settle();
    expect(b.sync.getState().notices.map((notice) => notice.tone)).toEqual([
      "info",
    ]);
    expect(closeButtons()).toHaveLength(1);
    expect(closeButtons()[0]).toHaveFocus();
  });

  it("moves to the button that checks again when all the news is closed at once", async () => {
    renderIndicator(a, "host");
    for (const [itemId, status] of [
      ["a", "Purchased"],
      ["b", "SoldOut"],
    ] as const) {
      act(() => b.edit(itemId, { purchaseStatus: status }));
      await settle();
    }
    openPanel();
    const clear = screen.getByTestId("sharing-notices-clear");
    clear.focus();
    fireEvent.click(clear);
    await settle();
    expect(screen.queryByTestId("sharing-notices-clear")).toBeNull();
    expect(screen.getByTestId("sharing-sync-refresh")).toHaveFocus();
  });

  it("keeps the checkbox of the unread mark, and the focus on it, when it is turned on and off", async () => {
    renderIndicator(a, "host");
    act(() => b.edit("a", { purchaseStatus: "Purchased" }));
    await settle();
    openPanel();
    const checkbox = screen.getByTestId("sharing-notices-muted");
    checkbox.focus();
    fireEvent.click(checkbox);
    await settle();
    expect(a.sync.getState().noticesMuted).toBe(true);
    expect(screen.getByTestId("sharing-notices-muted")).toBe(checkbox);
    expect(checkbox).toBeChecked();
    expect(checkbox).toHaveFocus();

    // Also with no notice left in the panel.
    fireEvent.click(
      within(screen.getByTestId("sharing-sync-notices")).getByRole("button", {
        name: /^閉じる/,
      }),
    );
    await settle();
    expect(a.sync.getState().notices).toHaveLength(0);
    checkbox.focus();
    fireEvent.click(checkbox);
    await settle();
    expect(a.sync.getState().noticesMuted).toBe(false);
    expect(screen.getByTestId("sharing-notices-muted")).toBe(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toHaveFocus();
  });

  it("goes to the button that checks again when the last change to decide is settled", async () => {
    renderIndicator(b, "member");
    await makeConflict();
    openPanel();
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
    expect(queryAttentionDialog()).toBeNull();
    expect(screen.queryByTestId("sharing-attention-open")).toBeNull();
    expect(screen.getByTestId("sharing-sync-refresh")).toHaveFocus();
  });

  it("goes back to the button that opened the list when it is closed", async () => {
    renderIndicator(b, "member");
    await makeConflict();
    openPanel();
    const opener = screen.getByTestId("sharing-attention-open");
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(attentionDialog(), { key: "Escape" });
    expect(queryAttentionDialog()).toBeNull();
    expect(opener).toHaveFocus();
    // From there, Escape closes the panel and the icon has the focus.
    fireEvent.keyDown(opener, { key: "Escape" });
    expect(queryPanel()).toBeNull();
    expect(icon()).toHaveFocus();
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

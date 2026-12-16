/**
 * The ways into sharing outside the panel: the line above the event list,
 * the "share" entry of an event, what the app does by itself at startup,
 * and the small parts of the panel (login state, QR code).
 */
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import EventListScreen from "../../../components/EventListScreen";
import { fakeSharingClient } from "../../../test/sharingFakes";
import type {
  SharingBridge,
  SharingBridgeState,
} from "../bridge/sharingBridge";
import type { SharingClientState } from "../data/sharingClient";
import type { watchSharingAddress } from "../data/sharingLaunch";
import { useSharingStartup } from "../hooks/useSharingBridgeState";
import type { SharingSession } from "../hooks/useSharingSession";
import type {
  RoomLinkRecord,
  SharingRuntimeState,
  SharingTabRole,
} from "../types";
import InviteQr from "./InviteQr";
import SharingAccountRow from "./SharingAccountRow";
import SignInPanel from "./SignInPanel";

const link = (roomId: string, eventName: string): RoomLinkRecord => ({
  schemaVersion: 1,
  roomId,
  eventName,
  state: "linked",
  uid: "uid",
  role: "host",
  linkedAt: 1,
  updatedAt: 1,
});

const runtime = (
  links: RoomLinkRecord[] = [],
  role: SharingTabRole = "owner",
): SharingRuntimeState => ({
  database: "ready",
  databaseMessage: null,
  lock: { role, takenOver: false },
  links,
  replicaItemIds: {},
});

const bridgeState = (
  over: Partial<SharingBridgeState> = {},
): SharingBridgeState => ({
  status: "running",
  runtime: runtime(),
  blockedEvents: new Set(),
  staleEvents: new Set(),
  ...over,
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

describe("SharingAccountRow", () => {
  const renderRow = (
    bridge: SharingBridgeState,
    client: SharingClientState,
  ) => {
    const onOpen = vi.fn();
    const onSignOut = vi.fn();
    render(
      <SharingAccountRow
        bridge={bridge}
        client={client}
        onOpen={onOpen}
        onSignOut={onSignOut}
      />,
    );
    return { onOpen, onSignOut };
  };

  // 共有を使っていない端末では、起動時に何も読み込まない。状態は「開くと確かめる」と表示する。
  it("does not guess the login state before the connection is loaded", () => {
    const { onOpen } = renderRow(
      bridgeState(),
      clientState({ connection: "idle", auth: { status: "unknown" } }),
    );
    expect(screen.getByTestId("sharing-account-row-state")).toHaveTextContent(
      "ログインの状態は、共有を開くと確かめます",
    );
    expect(screen.queryByRole("button", { name: "ログアウト" })).toBeNull();
    expect(screen.queryByTestId("sharing-account-row-rooms")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "共有を開く" }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("says that it is checking while the connection loads", () => {
    renderRow(
      bridgeState(),
      clientState({ connection: "loading", auth: { status: "unknown" } }),
    );
    expect(screen.getByTestId("sharing-account-row-state")).toHaveTextContent(
      "ログインの状態を確かめています…",
    );
  });

  it("offers the login to a signed-out user through the panel, where it is explained", () => {
    const { onOpen } = renderRow(bridgeState(), clientState());
    expect(screen.getByTestId("sharing-account-row-state")).toHaveTextContent(
      "ログインしていません",
    );
    fireEvent.click(screen.getByRole("button", { name: "Googleでログイン" }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("shows the login, the shared events and the logout", () => {
    const { onSignOut } = renderRow(
      bridgeState({
        runtime: runtime([
          link("a", "夏の即売会"),
          { ...link("b", "消えたイベント"), state: "event-deleted" },
          link("c", "冬の即売会"),
        ]),
      }),
      clientState({ auth: { status: "signed-in", uid: "uid" } }),
    );
    expect(screen.getByTestId("sharing-account-row-state")).toHaveTextContent(
      "ログイン中",
    );
    expect(screen.getByTestId("sharing-account-row-rooms")).toHaveTextContent(
      "共有中: 夏の即売会、冬の即売会",
    );
    fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("is absent from a build without sharing", () => {
    renderRow(bridgeState({ status: "off", runtime: null }), clientState());
    expect(screen.queryByTestId("sharing-account-row")).toBeNull();
  });
});

describe("EventListScreen", () => {
  const renderList = (
    over: Partial<React.ComponentProps<typeof EventListScreen>> = {},
  ) =>
    render(
      <EventListScreen
        eventNames={["夏の即売会"]}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onExport={vi.fn()}
        {...over}
      />,
    );

  it("puts the sharing line above the list and a share entry in each event's menu", () => {
    const onShare = vi.fn();
    renderList({
      sharingRow: <p data-testid="row">共有の1行</p>,
      onShare,
    });
    const row = screen.getByTestId("row");
    const heading = screen.getByRole("heading", {
      name: "保存済みの即売会リスト",
    });
    expect(
      row.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "メニュー" }));
    const menu = screen.getByRole("dialog", { name: "夏の即売会の操作" });
    fireEvent.click(within(menu).getByRole("button", { name: /共有/ }));
    expect(onShare).toHaveBeenCalledExactlyOnceWith("夏の即売会");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the sharing line on a device without events too", () => {
    renderList({ eventNames: [], sharingRow: <p data-testid="row">共有</p> });
    expect(screen.getByTestId("row")).toBeVisible();
    expect(screen.getByText("保存されたリストはありません")).toBeVisible();
  });

  // 共有が無効な版では、入口を出さない。
  it("has no sharing entry in a build without sharing", () => {
    renderList();
    fireEvent.click(screen.getByRole("button", { name: "メニュー" }));
    const menu = screen.getByRole("dialog", { name: "夏の即売会の操作" });
    expect(within(menu).queryByRole("button", { name: /共有/ })).toBeNull();
  });
});

describe("useSharingStartup", () => {
  const fakeBridge = (state: SharingBridgeState): SharingBridge =>
    ({
      start: vi.fn(),
      getState: () => state,
      subscribe: () => () => {},
    }) as unknown as SharingBridge;

  // 共有を使っていない端末では、起動しても何も読み込まず、画面も開かない。
  it("does nothing on a device that does not use sharing", async () => {
    const fake = fakeSharingClient();
    const open = vi.fn();
    renderHook(() =>
      useSharingStartup(open, fakeBridge(bridgeState()), fake.client),
    );
    await act(async () => {});
    expect(open).not.toHaveBeenCalled();
    expect(fake.client.connect).not.toHaveBeenCalled();
  });

  // loginの戻りや招待のURLで開かれたときは、共有の画面を開く。
  it("opens the panel and connects when the address carried sharing work", async () => {
    const fake = fakeSharingClient();
    vi.mocked(fake.client.hasLaunchWork).mockReturnValue(true);
    const open = vi.fn();
    renderHook(() =>
      useSharingStartup(open, fakeBridge(bridgeState()), fake.client),
    );
    await act(async () => {});
    expect(open).toHaveBeenCalledOnce();
    expect(fake.client.connect).toHaveBeenCalledOnce();
  });

  // アプリを開いたままのタブで招待のURLを開いたときも、共有の画面を開く。
  it("opens the panel and connects when an invite arrives while the app is open", async () => {
    const fake = fakeSharingClient();
    const open = vi.fn();
    let arrive!: Parameters<typeof watchSharingAddress>[0];
    const stop = vi.fn();
    const watch = vi.fn((onFragment: typeof arrive) => {
      arrive = onFragment;
      return stop;
    });
    const view = renderHook(() =>
      useSharingStartup(open, fakeBridge(bridgeState()), fake.client, watch),
    );
    await act(async () => {});
    expect(open).not.toHaveBeenCalled();

    // 共有に関係のない変化では、何もしない。
    await act(async () => arrive({ kind: "none" }));
    expect(open).not.toHaveBeenCalled();
    expect(fake.client.connect).not.toHaveBeenCalled();

    await act(async () => arrive({ kind: "invite", secret: "s".repeat(32) }));
    expect(fake.client.getState().pendingInvite).toBe("s".repeat(32));
    expect(open).toHaveBeenCalledOnce();
    expect(fake.client.connect).toHaveBeenCalledOnce();

    view.unmount();
    expect(stop).toHaveBeenCalledOnce();
  });

  // 共有中のイベントがある端末では、担当のタブがloginの状態を確かめる。
  it("connects, without opening the panel, where this tab is in charge of a shared event", async () => {
    const fake = fakeSharingClient();
    const open = vi.fn();
    renderHook(() =>
      useSharingStartup(
        open,
        fakeBridge(bridgeState({ runtime: runtime([link("a", "夏")]) })),
        fake.client,
      ),
    );
    await act(async () => {});
    expect(open).not.toHaveBeenCalled();
    expect(fake.client.connect).toHaveBeenCalledOnce();
  });

  it("leaves the connection to the tab in charge", async () => {
    const fake = fakeSharingClient();
    renderHook(() =>
      useSharingStartup(
        vi.fn(),
        fakeBridge(
          bridgeState({ runtime: runtime([link("a", "夏")], "follower") }),
        ),
        fake.client,
      ),
    );
    await act(async () => {});
    expect(fake.client.connect).not.toHaveBeenCalled();
  });

  it("does not try again by itself after the connection failed", async () => {
    const fake = fakeSharingClient({}, () =>
      Promise.reject(new Error("offline")),
    );
    renderHook(() =>
      useSharingStartup(
        vi.fn(),
        fakeBridge(bridgeState({ runtime: runtime([link("a", "夏")]) })),
        fake.client,
      ),
    );
    await act(async () => {});
    expect(fake.client.connect).toHaveBeenCalledOnce();
    expect(fake.client.getState().connection).toBe("failed");
  });
});

describe("SignInPanel", () => {
  const session = (client: SharingClientState) => {
    const value = {
      client,
      startSignIn: vi.fn(),
      signOut: vi.fn(() => Promise.resolve()),
      dismissNotices: vi.fn(),
    };
    return value as typeof value & SharingSession;
  };

  // loginの前に、Googleへ渡るものと渡らないものを表示する。
  it("explains the login before it starts", () => {
    const value = session(clientState());
    render(<SignInPanel session={value} />);
    expect(screen.getByTestId("sharing-auth-state")).toHaveTextContent(
      "ログインしていません。",
    );
    expect(screen.getByTestId("sharing-privacy-notice")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Googleでログイン" }));
    expect(value.startSignIn).toHaveBeenCalledOnce();
  });

  it("shows a login that did not complete until the user closes the note", () => {
    const value = session(
      clientState({ signInNotice: "ログインを取りやめました。" }),
    );
    render(<SignInPanel session={value} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("ログインを取りやめました。");
    fireEvent.click(within(alert).getByRole("button", { name: "閉じる" }));
    expect(value.dismissNotices).toHaveBeenCalledOnce();
  });

  // メールアドレスと名前は受け取っていないので、表示できるのは「ログイン中」だけ。
  it("shows a login without a name or an address, and logs out", async () => {
    const value = session(
      clientState({ auth: { status: "signed-in", uid: "uid-123" } }),
    );
    render(<SignInPanel session={value} />);
    const state = screen.getByTestId("sharing-auth-state");
    expect(state).toHaveTextContent("ログイン中です");
    expect(state).not.toHaveTextContent("uid-123");
    fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
    await act(async () => {});
    expect(value.signOut).toHaveBeenCalledOnce();
  });

  it("shows why a logout failed", async () => {
    const value = session(
      clientState({ auth: { status: "signed-in", uid: "uid" } }),
    );
    value.signOut.mockRejectedValueOnce(
      new Error("ログアウトできませんでした。"),
    );
    render(<SignInPanel session={value} />);
    fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "ログアウトできませんでした。",
    );
  });

  it("says that it is checking until the stored session has been read", () => {
    render(
      <SignInPanel
        session={session(
          clientState({ connection: "loading", auth: { status: "unknown" } }),
        )}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "ログインの状態を確かめています…",
    );
  });
});

describe("InviteQr", () => {
  // QRコードはSVGで描く。canvasも、data:のアドレスも、外部のサービスも使わない。
  it("draws the symbol as SVG with a quiet zone", async () => {
    const { container } = render(
      <InviteQr text="https://app.example/#join=abcdefghijklmnopqrstuvwxyzABCDEF" />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "QRコードを用意しています…",
    );
    const svg = await screen.findByRole("img", { name: "招待のQRコード" });
    const size = Number(svg.getAttribute("viewBox")?.split(" ")[2]);
    expect(size).toBeGreaterThanOrEqual(21 + 8);
    expect(svg.querySelector("path")?.getAttribute("d")).toMatch(
      /^M4 4h7v1h-7z/,
    );
    expect(container.querySelector("canvas, img")).toBeNull();
    expect(container.innerHTML).not.toContain("data:");
    expect(container.innerHTML).not.toContain("style=");
  });

  it("points to the link when the code cannot be drawn", async () => {
    render(
      <InviteQr
        text="x"
        loadEncoder={() => Promise.reject(new Error("offline"))}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "QRコードを表示できませんでした。上のURLを使ってください。",
    );
  });
});

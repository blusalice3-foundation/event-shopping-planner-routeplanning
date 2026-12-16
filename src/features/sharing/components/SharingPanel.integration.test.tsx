import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type React from "react";
import { describe, expect, it, vi } from "vitest";
import { MutationConfirmationDialog } from "../../app-shell/components/MutationConfirmationDialog";
import { isTopModal } from "../../../utils/modalFocusBoundary";
import type {
  SharingBridge,
  SharingBridgeState,
} from "../bridge/sharingBridge";
import {
  fakeRoomActions,
  fakeSharingClient,
  shoppingItem,
  type FakeSharingClient,
} from "../../../test/sharingFakes";
import { idleSharingSyncBridge } from "../../../test/sharingFixtures";
import { editBlockedEventNames } from "../domain/roomLink";
import type {
  RoomLinkRecord,
  RoomLinkState,
  SharingRuntimeState,
  SharingTabRole,
} from "../types";
import SharingPanel from "./SharingPanel";
import SharingStatus from "./SharingStatus";

const link = (
  roomId: string,
  eventName: string,
  state: RoomLinkState = "linked",
): RoomLinkRecord => ({
  schemaVersion: 1,
  roomId,
  eventName,
  state,
  uid: null,
  role: null,
  linkedAt: 1,
  updatedAt: 1,
});

const runtimeState = (
  patch: Partial<SharingRuntimeState> = {},
  role: SharingTabRole = "owner",
): SharingRuntimeState => ({
  database: "ready",
  databaseMessage: null,
  lock: { role, takenOver: false },
  links: [],
  replicaItemIds: {},
  ...patch,
});

/** A bridge whose state the test sets. */
function fakeBridge(initial: Partial<SharingBridgeState> = {}) {
  let state: SharingBridgeState = {
    status: "running",
    runtime: runtimeState(),
    blockedEvents: new Set(),
    staleEvents: new Set(),
    ...initial,
  };
  const listeners = new Set<() => void>();
  const bridge: SharingBridge = {
    ...idleSharingSyncBridge,
    start: vi.fn(),
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    editGuard: {
      blockedEventNames: () => state.blockedEvents,
      blockedReason: () => "理由",
    },
    onEditBlocked: () => () => {},
    notifyEventIdentityChange: vi.fn(),
    relinkRoom: vi.fn(() => Promise.resolve()),
    removeRoom: vi.fn(() => Promise.resolve()),
    saveRoomLink: vi.fn((input) =>
      Promise.resolve(link(input.roomId, input.eventName)),
    ),
    putReplicas: vi.fn(() => Promise.resolve()),
    listOutbox: vi.fn(() => Promise.resolve([])),
    refresh: vi.fn(() => Promise.resolve()),
    takeOverLock: vi.fn(),
  };
  return {
    bridge,
    set(runtime: SharingRuntimeState) {
      state = {
        status: "running",
        runtime,
        blockedEvents: editBlockedEventNames(runtime.links, runtime.lock),
        staleEvents: new Set(),
      };
      act(() => {
        for (const listener of listeners) listener();
      });
    },
  };
}

const settle = () => act(async () => {});

/** The panel over a fake bridge and a fake connection (signed out once loaded). */
function renderPanel(
  bridge: SharingBridge,
  fake: FakeSharingClient = fakeSharingClient(),
  eventLists: Record<string, { id: string }[]> = {},
) {
  const onClose = vi.fn();
  render(
    <SharingPanel
      eventLists={Object.fromEntries(
        Object.entries(eventLists).map(([name, items]) => [
          name,
          items.map((item) => shoppingItem(item.id)),
        ]),
      )}
      onClose={onClose}
      dependencies={{
        bridge,
        client: fake.client,
        actions: fakeRoomActions(),
      }}
    />,
  );
  return { onClose, client: fake.client };
}

describe("SharingPanel", () => {
  it("starts local sharing, and loads the connection only in the tab in charge", async () => {
    const fake = fakeBridge();
    const { client } = renderPanel(fake.bridge);
    await settle();
    const dialog = screen.getByRole("dialog", { name: "共有" });
    expect(fake.bridge.start).toHaveBeenCalled();
    expect(client.connect).toHaveBeenCalledOnce();
    expect(
      within(dialog).getByText("このタブが共有の送受信を担当します。"),
    ).toBeVisible();
    expect(
      within(dialog).getByText(/共有中のイベントはありません。/),
    ).toBeVisible();
  });

  // lockを取れないtabでは理由を表示する。接続の部品も読み込まない。
  it("explains a tab that does not hold the lock and loads nothing there", async () => {
    const fake = fakeBridge({ runtime: runtimeState({}, "follower") });
    const { client } = renderPanel(fake.bridge);
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent(
      "別のタブが共有の送受信を担当しています。このタブでは、共有中のイベントを編集できません",
    );
    expect(client.connect).not.toHaveBeenCalled();
  });

  it("loads the connection once the tab takes the lock over", async () => {
    const fake = fakeBridge({ runtime: runtimeState({}, "follower") });
    const { client } = renderPanel(fake.bridge);
    await settle();
    fake.set({
      ...runtimeState(),
      lock: { role: "owner", takenOver: true },
    });
    await settle();
    expect(client.connect).toHaveBeenCalledOnce();
    expect(screen.getByText(/担当が別のタブから移りました。/)).toBeVisible();
  });

  // 2026-12-13の決定：招待を開いたtabへ、担当を移す。
  it("takes the role when an invite is open in a tab that is not in charge", async () => {
    const fake = fakeBridge({ runtime: runtimeState({}, "follower") });
    renderPanel(fake.bridge, fakeSharingClient({ pendingInvite: "secret" }));
    await settle();
    expect(fake.bridge.takeOverLock).toHaveBeenCalledOnce();
    expect(screen.getByTestId("sharing-invite-waiting")).toBeVisible();

    fake.set({ ...runtimeState(), lock: { role: "owner", takenOver: true } });
    await settle();
    expect(fake.bridge.takeOverLock).toHaveBeenCalledOnce();
  });

  it("leaves the role alone without an invite, and in the tab in charge", async () => {
    const follower = fakeBridge({ runtime: runtimeState({}, "follower") });
    renderPanel(follower.bridge);
    const owner = fakeBridge();
    renderPanel(owner.bridge, fakeSharingClient({ pendingInvite: "secret" }));
    await settle();
    expect(follower.bridge.takeOverLock).not.toHaveBeenCalled();
    expect(owner.bridge.takeOverLock).not.toHaveBeenCalled();
  });

  it("does not take the role back in the tab it was taken from, and says where it went", async () => {
    const fake = fakeBridge({
      runtime: {
        ...runtimeState(),
        lock: { role: "follower", takenOver: false, movedAway: true },
      },
    });
    renderPanel(fake.bridge, fakeSharingClient({ pendingInvite: "secret" }));
    await settle();
    expect(fake.bridge.takeOverLock).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        /担当が別のタブへ移りました。別のタブが共有の送受信を担当しています。/,
      ),
    ).toBeVisible();
  });
  // 安全なlockを提供できないbrowserでは共有sessionを開始しない。
  it("does not start sharing in a browser without a lock", async () => {
    const fake = fakeBridge({ runtime: runtimeState({}, "unsupported") });
    const { client } = renderPanel(fake.bridge);
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "このブラウザでは複数のタブの調整ができないため、共有を開始できません。",
    );
    expect(client.connect).not.toHaveBeenCalled();
  });

  // 共有databaseが利用できない場合は、共有だけを使えない状態にする。
  it("shows that only sharing is unavailable when its storage cannot be used", async () => {
    const fake = fakeBridge({
      runtime: runtimeState({
        database: "unavailable",
        databaseMessage: "共有用の保存領域を開けませんでした。",
      }),
    });
    const { client } = renderPanel(fake.bridge);
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "共有用の保存領域を利用できないため、共有を使えません。買い物リストなどの他の機能は、そのまま使えます。（共有用の保存領域を開けませんでした。）",
    );
    expect(client.connect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "もう一度試す" }));
    expect(fake.bridge.refresh).toHaveBeenCalledOnce();
  });

  it("offers to load again when the runtime or the connection failed to load", async () => {
    const failed = fakeBridge({ status: "failed", runtime: null });
    const first = render(
      <SharingPanel
        eventLists={{}}
        onClose={vi.fn()}
        dependencies={{
          bridge: failed.bridge,
          client: fakeSharingClient().client,
        }}
      />,
    );
    vi.mocked(failed.bridge.start).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));
    expect(failed.bridge.start).toHaveBeenCalledOnce();
    first.unmount();

    const fake = fakeBridge();
    const failing = fakeSharingClient({}, () =>
      Promise.reject(new Error("offline")),
    );
    const { client } = renderPanel(fake.bridge, failing);
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "接続に必要な部品を読み込めませんでした。",
    );
    fireEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));
    await settle();
    expect(client.connect).toHaveBeenCalledTimes(2);
  });

  it("shows a preparing state until the runtime has read its storage", async () => {
    const fake = fakeBridge({ status: "starting", runtime: null });
    renderPanel(fake.bridge);
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent(
      "共有の準備をしています…",
    );
  });

  it("lists a linked event", async () => {
    const fake = fakeBridge({
      runtime: runtimeState({
        links: [link("room", "冬の即売会")],
        replicaItemIds: { room: ["a"] },
      }),
    });
    renderPanel(fake.bridge, undefined, { 冬の即売会: [{ id: "a" }] });
    await settle();
    const row = screen.getByText("冬の即売会").closest("li");
    expect(row).toHaveTextContent("共有中");
    expect(screen.queryByTestId("sharing-room-link-stopped")).toBeNull();
  });

  // 共有moduleが動いていない間に改名されたeventは、利用者の確認のうえで結び直す。
  it("relinks to the single matching event only after the user confirms", async () => {
    const fake = fakeBridge({
      runtime: runtimeState({
        links: [link("room", "旧い名前")],
        replicaItemIds: { room: ["a", "b"] },
      }),
    });
    renderPanel(fake.bridge, undefined, {
      新しい名前: [{ id: "a" }, { id: "b" }, { id: "c" }],
      無関係: [{ id: "z" }],
    });
    await settle();
    const row = screen.getByTestId("sharing-room-link-stopped");
    expect(row).toHaveTextContent("結び付けていたイベントが見つからないため");
    expect(row).toHaveTextContent("「新しい名前」 （一致する品目 2件）");

    fireEvent.click(
      within(row).getByRole("button", { name: "このイベントへ結び直す" }),
    );
    expect(fake.bridge.relinkRoom).not.toHaveBeenCalled();
    expect(row).toHaveTextContent(
      "この共有を「新しい名前」へ結び直します。よろしいですか？",
    );
    fireEvent.click(within(row).getByRole("button", { name: "やめる" }));
    expect(fake.bridge.relinkRoom).not.toHaveBeenCalled();

    fireEvent.click(
      within(row).getByRole("button", { name: "このイベントへ結び直す" }),
    );
    fireEvent.click(within(row).getByRole("button", { name: "結び直す" }));
    await settle();
    expect(fake.bridge.relinkRoom).toHaveBeenCalledExactlyOnceWith(
      "room",
      "新しい名前",
    );
  });

  // 候補が複数ある場合は、自動で結び付けない。利用者が選び、確認したものだけを結び付ける。
  it("links none of several matching events until the user chooses one and confirms", async () => {
    const fake = fakeBridge({
      runtime: runtimeState({
        links: [link("room", "旧い名前")],
        replicaItemIds: { room: ["a", "b"] },
      }),
    });
    renderPanel(fake.bridge, undefined, {
      元: [{ id: "a" }, { id: "b" }],
      複製: [{ id: "a" }],
    });
    await settle();
    const row = screen.getByTestId("sharing-room-link-stopped");
    expect(row).toHaveTextContent(
      "共有していた品目を含むイベントが複数あるため、自動では結び付けません。 結び付けるイベントを選んでください。",
    );
    expect(row).toHaveTextContent("元（一致する品目 2件）");
    expect(row).toHaveTextContent("複製（一致する品目 1件）");
    expect(
      within(row)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["「元」へ結び直す", "「複製」へ結び直す", "共有ルームを開く"]);
    expect(fake.bridge.relinkRoom).not.toHaveBeenCalled();

    // 選んだだけでは結び付けない。やめると、選ぶ前へ戻る。
    fireEvent.click(
      within(row).getByRole("button", { name: "「複製」へ結び直す" }),
    );
    expect(fake.bridge.relinkRoom).not.toHaveBeenCalled();
    expect(row).toHaveTextContent(
      "この共有を「複製」へ結び直します。よろしいですか？",
    );
    expect(
      within(row).queryByRole("button", { name: "「元」へ結び直す" }),
    ).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "やめる" }));
    expect(fake.bridge.relinkRoom).not.toHaveBeenCalled();

    fireEvent.click(
      within(row).getByRole("button", { name: "「元」へ結び直す" }),
    );
    fireEvent.click(within(row).getByRole("button", { name: "結び直す" }));
    await settle();
    expect(fake.bridge.relinkRoom).toHaveBeenCalledExactlyOnceWith(
      "room",
      "元",
    );
  });

  it("stops asking for confirmation when the chosen event is no longer a candidate", async () => {
    const fake = fakeBridge({
      runtime: runtimeState({
        links: [link("room", "旧い名前"), link("other", "別の共有")],
        replicaItemIds: { room: ["a"], other: [] },
      }),
    });
    renderPanel(fake.bridge, undefined, {
      元: [{ id: "a" }],
      複製: [{ id: "a" }],
    });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "「複製」へ結び直す" }));
    expect(screen.getByRole("group", { name: "結び直しの確認" })).toBeVisible();

    // 別の共有が「複製」へ結び付いた（別のタブでの操作）。
    fake.set(
      runtimeState({
        links: [link("room", "旧い名前"), link("other", "複製")],
        replicaItemIds: { room: ["a"], other: [] },
      }),
    );
    expect(screen.queryByRole("group", { name: "結び直しの確認" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "このイベントへ結び直す" }),
    ).toBeVisible();
  });

  // 担当のtabが改名・削除した後の、古い表示のtabでは、候補を示さず再読み込みを求める。
  it("asks for a reload instead of offering a relink when this tab is out of date", async () => {
    const fake = fakeBridge({
      runtime: runtimeState(
        {
          links: [link("room", "新しい名前"), link("fine", "別の共有")],
          replicaItemIds: { room: ["a"], fine: ["z"] },
        },
        "follower",
      ),
      blockedEvents: new Set(["旧い名前", "新しい名前", "別の共有"]),
      staleEvents: new Set(["旧い名前"]),
    });
    renderPanel(fake.bridge, undefined, {
      旧い名前: [{ id: "a" }],
      別の共有: [{ id: "z" }],
    });
    await settle();
    expect(screen.getByTestId("sharing-reload-needed")).toHaveTextContent(
      "別のタブで、共有中のイベントの結び付けが変わりました（名前の変更、削除など）。 このタブの表示は古くなっています。このタブを再読み込みしてください。",
    );
    const row = screen.getByTestId("sharing-room-link-stopped");
    expect(row).toHaveTextContent("新しい名前");
    expect(row).toHaveTextContent(
      "このタブの表示が古いため、結び付けの状態を確かめられません。このタブを再読み込みしてください。",
    );
    expect(screen.queryByRole("button", { name: /結び直す/ })).toBeNull();
    expect(screen.getByText("別の共有").closest("li")).toHaveTextContent(
      "共有中",
    );
  });

  it("offers no relink when no event matches, and shows a deleted event", async () => {
    const fake = fakeBridge({
      runtime: runtimeState({
        links: [
          link("room", "旧い名前"),
          link("gone", "削除したイベント", "event-deleted"),
        ],
        replicaItemIds: { room: ["a"], gone: ["g"] },
      }),
    });
    renderPanel(fake.bridge, undefined, { 別: [{ id: "z" }] });
    await settle();
    const rows = screen.getAllByTestId("sharing-room-link-stopped");
    expect(rows[0]).toHaveTextContent(
      "共有していた品目を含むイベントが、この端末に見つかりません。",
    );
    expect(rows[1]).toHaveTextContent(
      "結び付けていたイベントが削除されたため、送受信を止めています。",
    );
    expect(screen.queryByRole("button", { name: /結び直す/ })).toBeNull();
  });

  it("shows why a relink failed", async () => {
    const fake = fakeBridge({
      runtime: runtimeState({
        links: [link("room", "旧い名前")],
        replicaItemIds: { room: ["a"] },
      }),
    });
    vi.mocked(fake.bridge.relinkRoom).mockRejectedValue(
      new Error("「新」は既に別の共有ルームに結び付いています。"),
    );
    renderPanel(fake.bridge, undefined, { 新: [{ id: "a" }] });
    await settle();
    fireEvent.click(
      screen.getByRole("button", { name: "このイベントへ結び直す" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "結び直す" }));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "「新」は既に別の共有ルームに結び付いています。",
    );
  });

  it("closes from the button and from Escape", async () => {
    const fake = fakeBridge();
    const { onClose } = renderPanel(fake.bridge);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    fireEvent.keyDown(screen.getByRole("dialog", { name: "共有" }), {
      key: "Escape",
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // 中身は段階を追って出るので、開いた直後のfocusは見出しへ置く
  // （招待のURLの入力欄へ入ると、端末の文字入力が開いてしまう）。
  it("starts with the focus on its heading, whatever has been loaded", async () => {
    const fake = fakeBridge();
    renderPanel(fake.bridge);
    const heading = screen.getByRole("heading", { name: "共有", level: 2 });
    expect(heading).toHaveFocus();
    await settle();
    expect(screen.getByLabelText("招待のURL")).toBeVisible();
    expect(heading).toHaveFocus();
  });

  // 共有の取り込みはイベントを保存する。その保存の確認（アプリ共通のdialog）は、
  // 共有の画面の上に出る。下に出ると、押せないまま取り込みが止まる。
  it("lets the application's save confirmation come up over the panel", async () => {
    const fake = fakeBridge();
    const client = fakeSharingClient().client;
    const confirm = vi.fn();
    const application = (pending: boolean) =>
      ({
        confirmations: pending
          ? [
              {
                token: "t",
                confirmation: {
                  title: "保存の確認",
                  details: ["ユーザー登録"],
                  comparison: "c",
                },
              },
            ]
          : [],
        isConfirmationBusy: false,
        cancel: vi.fn(),
        confirm,
        choose: vi.fn(),
      }) as unknown as React.ComponentProps<
        typeof MutationConfirmationDialog
      >["application"];
    // The order in the application: the confirmation is the earlier element.
    const tree = (pending: boolean) => (
      <>
        <style>{`
          .z-\\[21000\\] { position: fixed; z-index: 21000; }
          .z-\\[20000\\] { position: fixed; z-index: 20000; }
        `}</style>
        <MutationConfirmationDialog application={application(pending)} />
        <SharingPanel
          eventLists={{}}
          onClose={vi.fn()}
          dependencies={{
            bridge: fake.bridge,
            client,
            actions: fakeRoomActions(),
          }}
        />
      </>
    );
    const view = render(tree(false));
    await settle();
    const panel = screen.getByRole("dialog", { name: "共有" });
    expect(isTopModal(panel)).toBe(true);

    view.rerender(tree(true));
    const confirmation = screen.getByRole("dialog", { name: "保存の確認" });
    expect(isTopModal(confirmation)).toBe(true);
    expect(confirmation).toContainElement(
      document.activeElement as HTMLElement,
    );
    // 共有の画面は、確認へ移ったfocusを引き戻さない。
    const save = within(confirmation).getByRole("button", {
      name: "確認して保存",
    });
    act(() => save.focus());
    expect(save).toHaveFocus();
    fireEvent.click(save);
    expect(confirm).toHaveBeenCalledWith("t");

    view.rerender(tree(false));
    expect(isTopModal(panel)).toBe(true);
    expect(panel).toContainElement(document.activeElement as HTMLElement);
  });

  it("says so in a build without sharing", async () => {
    const fake = fakeBridge({ status: "off", runtime: null });
    const { client } = renderPanel(fake.bridge);
    await settle();
    expect(screen.getByText("この版では共有を利用できません。")).toBeVisible();
    expect(client.connect).not.toHaveBeenCalled();
  });
});

// SHR-NFR-005：診断情報は、利用者が求めたときに作り、画面へ表示する。どこへも送らない。
describe("the diagnostics of sharing", () => {
  const ROOM = "Rm7Qx2ZkLw9TfB4cVn1H";
  const EVENT = "秘密のイベント名";
  const UID = "uid-SECRET-9f3a";
  const storedChange = {
    schemaVersion: 1,
    operationId: "op-SECRET-5c1d",
    roomId: ROOM,
    uid: UID,
    itemId: "item-SECRET-0042",
    kind: "purchase",
    fields: {
      purchaseStatus: "Purchased",
      limitedPurchasedQuantity: null,
      price: 500,
      remarks: "備考シークレット",
    },
    expectedVersion: 1,
    state: "queued",
    blockedCode: null,
    createdAt: Date.UTC(2026, 11, 14, 1, 2, 3),
    attempts: 0,
    lastAttemptAt: null,
  };
  const sharedBridge = () => {
    const fake = fakeBridge({
      runtime: runtimeState({
        links: [{ ...link(ROOM, EVENT), uid: UID, role: "member" }],
        replicaItemIds: { [ROOM]: ["item-SECRET-0042"] },
      }),
    });
    vi.mocked(fake.bridge.listOutbox).mockResolvedValue([storedChange]);
    return fake;
  };
  const show = async () => {
    fireEvent.click(screen.getByTestId("sharing-diagnostics-show"));
    await settle();
    return screen.getByTestId("sharing-diagnostics-text");
  };

  it("shows states and counts when asked, without names, accounts or contents", async () => {
    const fake = sharedBridge();
    renderPanel(
      fake.bridge,
      fakeSharingClient({ auth: { status: "signed-in", uid: UID } }),
      { [EVENT]: [{ id: "item-SECRET-0042" }] },
    );
    await settle();
    // Nothing is made, and the outbox is not read, until the user asks.
    expect(screen.queryByTestId("sharing-diagnostics-text")).toBeNull();
    const before = vi.mocked(fake.bridge.listOutbox).mock.calls.length;

    const output = await show();
    expect(vi.mocked(fake.bridge.listOutbox).mock.calls.length).toBe(
      before + 1,
    );
    const text = output.textContent ?? "";
    expect(text).toContain("protocol: sharing-fs-v1");
    expect(text).toContain("共有の部品: running");
    expect(text).toContain("保存領域: ready");
    expect(text).toContain("タブの役割: owner");
    expect(text).toContain("接続: ready");
    expect(text).toContain("ログイン: signed-in");
    expect(text).toContain("[Rm7Qx2…] 役割: member / 結び付け: linked");
    expect(text).toContain("同期: このタブでは送受信していません");
    expect(text).toContain(
      "保存中の変更: queued 1, sending 0, outcome_unknown 0, blocked 0, unreadable 0 / 最も古いもの: 2026-12-14T01:02:03.000Z",
    );
    for (const secret of [
      ROOM,
      EVENT,
      UID,
      "op-SECRET-5c1d",
      "item-SECRET-0042",
      "備考シークレット",
    ])
      expect(text).not.toContain(secret);
    // The text can be reached and scrolled with the keyboard.
    expect(output).toHaveFocus();
    expect(
      screen.getByRole("button", { name: "診断情報を作り直す" }),
    ).toBeVisible();
  });

  it("copies the text only when the user says so, and says when it cannot", async () => {
    const fake = sharedBridge();
    renderPanel(fake.bridge);
    await settle();
    const output = await show();

    // This browser has no clipboard.
    fireEvent.click(screen.getByTestId("sharing-diagnostics-copy"));
    await settle();
    expect(
      screen.getByText(
        "コピーできませんでした。上の文字を選んでコピーしてください。",
      ),
    ).toBeVisible();

    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      fireEvent.click(screen.getByTestId("sharing-diagnostics-copy"));
      await settle();
      expect(writeText).toHaveBeenCalledExactlyOnceWith(output.textContent);
      expect(screen.getByText("コピーしました。")).toBeVisible();
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("is there when the storage of sharing cannot be used", async () => {
    const fake = fakeBridge({
      runtime: runtimeState({
        database: "unavailable",
        databaseMessage: "保存領域を開けません",
      }),
    });
    renderPanel(fake.bridge);
    await settle();
    const text = (await show()).textContent ?? "";
    expect(text).toContain("保存領域: unavailable");
    expect(text).toContain("共有ルーム: 0件");
    expect(fake.bridge.listOutbox).not.toHaveBeenCalled();
  });

  it("reports a room whose stored changes cannot be read", async () => {
    const fake = sharedBridge();
    vi.mocked(fake.bridge.listOutbox).mockRejectedValue(new Error("closed"));
    renderPanel(fake.bridge);
    await settle();
    const text = (await show()).textContent ?? "";
    expect(text).toContain("保存中の変更: 読み取れませんでした");
  });
});

describe("SharingStatus", () => {
  // lockを持たないtabでは「別のtabで共有中」と表示し、内容が古い可能性があることを示す。
  it("says the event is shared in another tab and may be out of date", () => {
    render(<SharingStatus eventName="冬の即売会" />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "別のタブで共有中：このタブでは「冬の即売会」を編集できません。表示が古い可能性があります。",
    );
  });

  // 担当のtabが改名・削除したeventを、古い名前のまま表示しているtabでは、再読み込みを求める。
  it("asks for a reload when another tab changed the event's room link", () => {
    render(<SharingStatus eventName="冬の即売会" reloadNeeded />);
    const notice = screen.getByTestId("sharing-reload-notice");
    expect(notice).toHaveTextContent("再読み込みが必要");
    expect(notice).toHaveTextContent(
      "別のタブで「冬の即売会」の共有の結び付けが変わりました（名前の変更、削除など）。",
    );
    expect(notice).toHaveTextContent(
      "このタブの表示は古いため、編集できません。このタブを再読み込みしてください。",
    );
    expect(screen.queryByTestId("sharing-read-only-notice")).toBeNull();
  });
});

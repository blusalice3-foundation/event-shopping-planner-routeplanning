/**
 * The sharing panel from the user's side: creating a room, the invite,
 * joining, taking a room in, resuming and ending. The server is the
 * in-memory fake; the room operations and the screens are the real ones.
 */
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  countingRandom,
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { fakeSharingClient, shoppingItem } from "../../../test/sharingFakes";
import { idleSharingSyncBridge } from "../../../test/sharingFixtures";
import type { ShoppingItem } from "../../../types/item";
import type {
  SharingBridge,
  SharingBridgeState,
} from "../bridge/sharingBridge";
import { removeMember } from "../data/roomService";
import type { HandoffDocument, RoomHandoffView } from "../domain/handoffs";
import { parseInviteText } from "../domain/inviteLink";
import type { PauseDocument, RoomPauseView } from "../domain/pauses";
import { ROOM_SETTINGS, type MemberDocument } from "../domain/roomDocuments";
import { SharingServerError } from "../domain/serverErrors";
import {
  EMPTY_SYNC_STATE,
  type RoomSyncView,
  type SharingSyncState,
} from "../domain/syncState";
import type {
  ReplicaRecord,
  RoomLinkRecord,
  SharingRuntimeState,
  SharingTabRole,
} from "../types";
import type { MemberRemaining } from "../domain/takeovers";
import SharingPanel, { type SharingPanelIntent } from "./SharingPanel";

const EVENT = "夏の即売会";
const items = (count: number, prefix = "item") =>
  Array.from({ length: count }, (_, index) =>
    shoppingItem(`${prefix}-${index}`),
  );

/** The sharing records of one device, behind the bridge's interface. */
function fakeDevice(role: SharingTabRole = "owner") {
  let runtime: SharingRuntimeState = {
    database: "ready",
    databaseMessage: null,
    lock: { role, takenOver: false },
    links: [],
    replicaItemIds: {},
  };
  const listeners = new Set<() => void>();
  let state: SharingBridgeState;
  const publish = (next: SharingRuntimeState) => {
    runtime = next;
    state = {
      status: "running",
      runtime,
      blockedEvents: new Set(),
      staleEvents: new Set(),
    };
    for (const listener of [...listeners]) listener();
  };
  publish(runtime);
  const putReplicas = (records: readonly ReplicaRecord[]) => {
    const [first] = records;
    if (!first) return;
    publish({
      ...runtime,
      replicaItemIds: {
        ...runtime.replicaItemIds,
        [first.roomId]: records.map((record) => record.itemId),
      },
    });
  };
  // The sync state is empty until a test publishes one.
  let sync: SharingSyncState = EMPTY_SYNC_STATE;
  const syncListeners = new Set<() => void>();
  const publishSync = (next: SharingSyncState) => {
    sync = next;
    for (const listener of [...syncListeners]) listener();
  };
  // The outbox store of the sharing database, as a test fills it.
  let outbox: readonly unknown[] = [];
  const bridge: SharingBridge = {
    ...idleSharingSyncBridge,
    getSyncState: () => sync,
    subscribeSync(listener) {
      syncListeners.add(listener);
      return () => syncListeners.delete(listener);
    },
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
    refresh: vi.fn(() => Promise.resolve()),
    takeOverLock: vi.fn(),
    saveRoomLink: vi.fn(async (input, replicas = []) => {
      const record: RoomLinkRecord = {
        schemaVersion: 1,
        ...input,
        state: "linked",
        linkedAt: 1,
        updatedAt: 1,
      };
      publish({
        ...runtime,
        links: [
          ...runtime.links.filter((link) => link.roomId !== input.roomId),
          record,
        ],
      });
      putReplicas(replicas);
      return record;
    }),
    putReplicas: vi.fn(async (records) => putReplicas(records)),
    listOutbox: vi.fn(async () => outbox),
    removeRoom: vi.fn(async (roomId) => {
      const { [roomId]: _dropped, ...rest } = runtime.replicaItemIds;
      publish({
        ...runtime,
        links: runtime.links.filter((link) => link.roomId !== roomId),
        replicaItemIds: rest,
      });
    }),
  };
  return {
    bridge,
    links: () => runtime.links,
    runtime: () => runtime,
    publishSync,
    setOutbox(records: readonly unknown[]) {
      outbox = records;
    },
    /** The tab's role changes, as when another tab takes the lock. */
    setLock: (lock: SharingRuntimeState["lock"]) =>
      publish({ ...runtime, lock }),
    /** The device learns that a room is over for it (`RoomLinkRecord.ended`). */
    markEnded: (roomId: string) =>
      publish({
        ...runtime,
        links: runtime.links.map((link) =>
          link.roomId === roomId ? { ...link, ended: true as const } : link,
        ),
      }),
  };
}

interface PanelOptions {
  world: FakeSharingWorld;
  /** Null: connected and signed out. */
  uid: string | null;
  eventLists?: Record<string, ShoppingItem[]>;
  intent?: SharingPanelIntent;
  invite?: string | null;
  role?: SharingTabRole;
}

function renderPanel(options: PanelOptions) {
  const device = fakeDevice(options.role);
  const fake = fakeSharingClient({
    connection: "ready",
    auth: options.uid
      ? { status: "signed-in", uid: options.uid }
      : { status: "signed-out" },
    pendingInvite: options.invite ?? null,
  });
  const uid = options.uid;
  const client = {
    ...fake.client,
    session: () => (uid ? { uid, server: options.world.serverFor(uid) } : null),
  };
  const onCreateLocalEvent = vi.fn(
    async (name: string, _items: ShoppingItem[]) => name,
  );
  const view = render(
    <SharingPanel
      eventLists={options.eventLists ?? {}}
      intent={options.intent ?? null}
      onClose={vi.fn()}
      onCreateLocalEvent={onCreateLocalEvent}
      dependencies={{ bridge: device.bridge, client }}
    />,
  );
  return { ...view, device, client, fake, onCreateLocalEvent };
}

const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

/** A room `host` created and opened from another device, with an invite. */
async function hostedRoom(world: FakeSharingWorld, count = 3) {
  const first = renderPanel({
    world,
    uid: "host",
    eventLists: { [EVENT]: items(count) },
    intent: { eventName: EVENT },
  });
  type(/ニックネーム/, "ほすと");
  click("共有を始める");
  const url = await screen.findByTestId("sharing-invite-url");
  const secret = parseInviteText((url as HTMLInputElement).value);
  if (!secret) throw new Error("no invite on screen");
  const [link] = first.device.links();
  first.unmount();
  return { roomId: link?.roomId ?? "", secret };
}

afterEach(() => vi.unstubAllGlobals());

/** What is left of a member's list of a day: `count` items nobody took over. */
const untaken = (
  memberUid: string,
  dayKey: string,
  count: number,
): MemberRemaining => {
  const itemIds = Array.from({ length: count }, (_, index) => `left-${index}`);
  return {
    memberUid,
    dayKey,
    left: itemIds,
    takenBy: new Map(),
    untaken: itemIds,
    offered: new Map(),
  };
};

describe("creating a room", () => {
  // 作成前に、共有する項目・人数の上限・期限・残るリスクを表示する。
  it("shows what will be shared before anything is sent, then creates and shows the invite", async () => {
    const world = createFakeSharingWorld();
    const { device } = renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(3) },
      intent: { eventName: EVENT },
    });
    const dialog = await screen.findByTestId("sharing-create-room");
    expect(dialog).toHaveTextContent(`「${EVENT}」の共有を始める`);
    expect(dialog).toHaveTextContent("3件（上限600件）");
    expect(dialog).toHaveTextContent("あなたを含めて5人まで");
    expect(dialog).toHaveTextContent("始めてから72時間");
    expect(within(dialog).getByTestId("sharing-privacy-notice")).toBeVisible();
    // ここまでにサーバーへ送ったのは、自分の共有ルームの一覧の読み取りだけ。
    expect(
      world.calls.filter((call) => !call.endsWith(" getUserRoomLists")),
    ).toEqual([]);

    // ニックネームを入れるまでは始められない。
    expect(screen.getByRole("button", { name: "共有を始める" })).toBeDisabled();
    type(/ニックネーム/, "ほすと");
    click("共有を始める");

    const detail = await screen.findByTestId("sharing-room-detail");
    await waitFor(() =>
      expect(screen.getByTestId("sharing-room-phase")).toHaveTextContent(
        "共有中です。",
      ),
    );
    expect(detail).toHaveTextContent("1人（上限5人）");
    expect(detail).toHaveTextContent("ほすと（共有を始めた人）");
    const [link] = device.links();
    expect(link).toMatchObject({ eventName: EVENT, role: "host", uid: "host" });
    expect(world.rooms.get(link!.roomId)).toMatchObject({
      status: "open",
      itemCount: 3,
    });

    // 招待：QRコードと、同じ内容のコピーできる文字列。
    const url = (await screen.findByTestId(
      "sharing-invite-url",
    )) as HTMLInputElement;
    const [invite] = [...world.invites.values()];
    expect(url.value).toBe(
      `${window.location.origin}/#join=${invite?.inviteId}`,
    );
    expect(url.readOnly).toBe(true);
    expect(await screen.findByTestId("sharing-invite-qr")).toBeVisible();
    // 秘密は、端末の記録にも、アドレスにも入らない。
    expect(JSON.stringify(device.runtime())).not.toContain(invite!.inviteId);
    expect(window.location.href).not.toContain(invite!.inviteId);
    // 共有ルームの画面は品目を表示しないので、サーバーから品目を読まない。
    expect(world.calls.filter((call) => call.endsWith(" listItems"))).toEqual(
      [],
    );
  });

  // 2026-12-13の決定：開いたままの画面でも、参加者の増減が分かる。
  it("shows a member who joins or leaves while the room screen stays open, without reading the room again", async () => {
    const world = createFakeSharingWorld();
    const { device } = renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(3) },
      intent: { eventName: EVENT },
    });
    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    const detail = await screen.findByTestId("sharing-room-detail");
    await waitFor(() => expect(detail).toHaveTextContent("1人（上限5人）"));
    const [link] = device.links();
    const member = (
      uid: string,
      nickname: string,
      role: MemberDocument["role"],
    ): MemberDocument => ({
      uid,
      nickname,
      color: "c1",
      role,
      joinedAt: 1,
      addedItemIds: [],
    });
    const following = (members: MemberDocument[]): SharingSyncState => {
      const room: RoomSyncView = {
        roomId: link!.roomId,
        eventName: EVENT,
        role: "host",
        uid: "host",
        phase: "live",
        stopCode: null,
        linkStop: null,
        pendingCount: 0,
        unknownCount: 0,
        isolatedCount: 0,
        quotaRetryAt: null,
        attention: [],
        members,
        marks: new Map(),
        lastConfirmedAt: 1,
      };
      return { ...EMPTY_SYNC_STATE, rooms: [room] };
    };
    const readsBefore = world.calls.length;
    const list = () =>
      within(within(detail).getByRole("list", { name: "参加者" }))
        .getAllByRole("listitem")
        .map((entry) => entry.textContent);

    // The sync session of this tab receives the member list as it changes.
    act(() =>
      device.publishSync(
        following([
          member("guest", "げすと", "member"),
          member("host", "ほすと", "host"),
        ]),
      ),
    );
    expect(detail).toHaveTextContent("2人（上限5人）");
    // The host has a button to take the other member out.
    expect(list()).toEqual(["げすと外す", "ほすと（共有を始めた人）"]);
    // The invite and the buttons of the screen stay as they were.
    expect(screen.getByTestId("sharing-invite-url")).toBeVisible();

    act(() =>
      device.publishSync(following([member("host", "ほすと", "host")])),
    );
    expect(detail).toHaveTextContent("1人（上限5人）");
    expect(list()).toEqual(["ほすと（共有を始めた人）"]);

    // A list that has not arrived yet (empty), and a tab that no longer
    // follows the room: what the screen read when it opened is shown.
    act(() => device.publishSync(following([])));
    expect(list()).toEqual(["ほすと（共有を始めた人）"]);
    act(() => device.publishSync(EMPTY_SYNC_STATE));
    expect(detail).toHaveTextContent("1人（上限5人）");
    expect(list()).toEqual(["ほすと（共有を始めた人）"]);

    // Nothing of this asked the server for anything.
    expect(world.calls.slice(readsBefore)).toEqual([]);
  });

  it("copies the invite link, and makes a new one on request", async () => {
    const world = createFakeSharingWorld();
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(1) },
      intent: { eventName: EVENT },
    });
    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    const url = (await screen.findByTestId(
      "sharing-invite-url",
    )) as HTMLInputElement;
    const first = url.value;
    // 読み上げに渡る場所は先に置いてあり、押した後に文が入る。
    const copyStatus = within(screen.getByTestId("sharing-invite"))
      .getAllByRole("status")
      .find((element) => element.tagName === "SPAN");
    expect(copyStatus).toBeEmptyDOMElement();
    click("URLをコピー");
    expect(await screen.findByText("コピーしました。")).toBe(copyStatus);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(first);

    click("招待を作り直す");
    const confirm = screen.getByRole("group", {
      name: "招待の作り直しの確認",
    });
    expect(confirm).toHaveTextContent(
      "今までの招待のURLとQRコードは使えなくなります",
    );
    fireEvent.click(within(confirm).getByRole("button", { name: "やめる" }));
    expect(world.invites.size).toBe(1);
    click("招待を作り直す");
    click("作り直す");
    await waitFor(() =>
      expect(
        (screen.getByTestId("sharing-invite-url") as HTMLInputElement).value,
      ).not.toBe(first),
    );
    expect(world.invites.size).toBe(1);
    expect(parseInviteText(first)).not.toBe([...world.invites.keys()][0]);
  });

  it("does not offer to start while an item cannot be shared", async () => {
    const world = createFakeSharingWorld();
    renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: [shoppingItem("a/b"), shoppingItem("ok")] },
      intent: { eventName: EVENT },
    });
    const dialog = await screen.findByTestId("sharing-create-room");
    expect(dialog).toHaveTextContent(
      "共有できない内容のアイテムが1件あります。",
    );
    expect(dialog).toHaveTextContent("1件目: アイテムのIDを共有に使えません");
    type(/ニックネーム/, "ほすと");
    expect(screen.getByRole("button", { name: "共有を始める" })).toBeDisabled();
    click("やめる");
    expect(screen.queryByTestId("sharing-create-room")).toBeNull();
    expect(world.calls.some((call) => call.endsWith("createRoom"))).toBe(false);
  });

  // 完了条件：作成の応答を失っても、共有ルームを見つけて再開または終了できる。
  it("finds an interrupted creation again and resumes it", async () => {
    const world = createFakeSharingWorld();
    world.failNext("createItems", new SharingServerError("network"));
    const { device } = renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(3) },
      intent: { eventName: EVENT },
    });
    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "サーバーと通信できませんでした。",
    );
    expect(screen.getByTestId("sharing-create-room")).toHaveTextContent(
      "「共有中のイベント」の一覧から再開または終了できます。",
    );
    const [link] = device.links();
    expect(world.rooms.get(link!.roomId)?.status).toBe("initializing");

    click("やめる");
    click("共有ルームを開く");
    await waitFor(() =>
      expect(screen.getByTestId("sharing-room-phase")).toHaveTextContent(
        "作成の途中です（まだ誰も参加できません）。",
      ),
    );
    expect(screen.queryByTestId("sharing-invite")).toBeNull();
    click("作成を再開する");
    await waitFor(() =>
      expect(screen.getByTestId("sharing-room-phase")).toHaveTextContent(
        "共有中です。",
      ),
    );
    expect(world.rooms.get(link!.roomId)).toMatchObject({
      status: "open",
      itemCount: 3,
    });
  });

  it("ends an interrupted creation after a confirmation", async () => {
    const world = createFakeSharingWorld();
    world.failNext("createItems", new SharingServerError("network"));
    const { device } = renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(3) },
      intent: { eventName: EVENT },
    });
    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    await screen.findByRole("alert");
    const roomId = device.links()[0]!.roomId;
    click("やめる");
    click("共有ルームを開く");
    await screen.findByText("作成の途中です（まだ誰も参加できません）。");

    click("共有を終了する");
    const confirm = screen.getByRole("group", { name: "確認" });
    expect(confirm).toHaveTextContent("サーバーの共有の内容は削除され");
    fireEvent.click(within(confirm).getByRole("button", { name: "やめる" }));
    expect(world.rooms.get(roomId)?.status).toBe("initializing");
    click("共有を終了する");
    click("終了する");
    await waitFor(() => expect(device.links()).toEqual([]));
    expect(world.rooms.get(roomId)?.status).toBe("closed");
    expect(world.users.get("host")?.hostedRoomIds).toEqual([]);
    expect(screen.getByText("共有中のイベントはありません。")).toBeVisible();
  });
});

describe("joining by invite", () => {
  // 参加の前に、イベント名・招待した人・品目数・期限・人数の上限を表示する。
  it("previews the room, joins, and takes it in as a new event", async () => {
    const world = createFakeSharingWorld();
    const { roomId, secret } = await hostedRoom(world);
    const { device, client, onCreateLocalEvent } = renderPanel({
      world,
      uid: "guest",
      invite: secret,
    });
    const preview = await screen.findByTestId("sharing-join-preview");
    expect(preview).toHaveTextContent(`イベント${EVENT}`);
    expect(preview).toHaveTextContent("招待した人ほすと");
    expect(preview).toHaveTextContent("アイテム3件");
    expect(preview).toHaveTextContent("人数の上限5人");
    expect(preview).toHaveTextContent(/期限.+あと/);
    // 参加するまでは、参加者として記録されない。
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);
    expect(screen.getByRole("button", { name: "参加する" })).toBeDisabled();

    type(/ニックネーム/, "げすと");
    click("参加する");
    const attach = await screen.findByTestId("sharing-attach-room");
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
    // 招待の秘密は、使い終わったら手放す。
    expect(client.setPendingInvite).toHaveBeenCalledWith(null);
    expect(attach).toHaveTextContent("共有のアイテムは3件です。");
    expect(device.links()).toEqual([]);

    click(`新しいイベント「${EVENT}」として取り込む`);
    await screen.findByTestId("sharing-room-detail");
    expect(onCreateLocalEvent).toHaveBeenCalledOnce();
    const [name, taken] = onCreateLocalEvent.mock.calls[0]!;
    expect(name).toBe(EVENT);
    expect(taken.map((item) => item.id)).toEqual([
      "item-0",
      "item-1",
      "item-2",
    ]);
    expect(taken[0]).toMatchObject({ title: "新刊item-0", quantity: 1 });
    expect(device.links()).toMatchObject([
      { roomId, eventName: EVENT, role: "member", uid: "guest" },
    ]);
    expect(device.runtime().replicaItemIds[roomId]).toEqual([
      "item-0",
      "item-1",
      "item-2",
    ]);
  });

  // 調査報告書 2026-12-25 の 6番：取り込み済みの端末で、残っている招待をもう一度開いて進めても、
  // 取り込みの画面へは進ませない（進むと、同じ内容のイベントが、もう1つ作られていた）。
  it("opens the room instead of taking it in again on a device that already holds it", async () => {
    const world = createFakeSharingWorld();
    const { roomId, secret } = await hostedRoom(world);
    const { device, client, onCreateLocalEvent } = renderPanel({
      world,
      uid: "guest",
      invite: secret,
    });
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    await screen.findByTestId("sharing-attach-room");
    click(`新しいイベント「${EVENT}」として取り込む`);
    await screen.findByTestId("sharing-room-detail");
    expect(screen.queryByTestId("sharing-already-taken-in")).toBeNull();
    click("戻る");

    act(() => client.setPendingInvite(secret));
    await screen.findByTestId("sharing-join-preview");
    // 「この端末へ取り込めます」「この端末へ取り込む」は出さない。
    expect(screen.getByTestId("sharing-join-already-held")).toHaveTextContent(
      `この共有は、この端末の「${EVENT}」へ、既に取り込んでいます。`,
    );
    expect(
      screen.queryByRole("button", { name: "この端末へ取り込む" }),
    ).toBeNull();
    click("この共有ルームを開く");

    await screen.findByTestId("sharing-room-detail");
    expect(screen.getByTestId("sharing-already-taken-in")).toHaveTextContent(
      `この共有は、この端末の「${EVENT}」へ、既に取り込んでいます。`,
    );
    expect(screen.queryByTestId("sharing-attach-room")).toBeNull();
    expect(onCreateLocalEvent).toHaveBeenCalledOnce();
    expect(device.links()).toMatchObject([{ roomId, eventName: EVENT }]);
    // 知らせは、その画面を離れると消える。
    click("戻る");
    click("共有ルームを開く");
    await screen.findByTestId("sharing-room-detail");
    expect(screen.queryByTestId("sharing-already-taken-in")).toBeNull();
  });

  // 監査 6番（2026-12-26。D2）：外された人が、同じ端末で参加し直したときは、止まっている
  // 同期を、参加が済んだ時点で始め直す（同期のパネルの「もう一度つなぐ」と同じ処理）。
  it("starts the sync of a room again once a member who was taken out has joined it again", async () => {
    const world = createFakeSharingWorld();
    const { roomId, secret } = await hostedRoom(world);
    const { device, client } = renderPanel({
      world,
      uid: "guest",
      invite: secret,
    });
    const refreshRoom = vi.spyOn(device.bridge, "refreshRoom");
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    await screen.findByTestId("sharing-attach-room");
    click(`新しいイベント「${EVENT}」として取り込む`);
    await screen.findByTestId("sharing-room-detail");
    // 初めての参加では、取り込みの後に、同期が自分で始まる。
    expect(refreshRoom).not.toHaveBeenCalled();
    click("戻る");

    await world.serverFor("host").removeMember(roomId, "guest", []);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);

    act(() => client.setPendingInvite(secret));
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    await screen.findByTestId("sharing-room-detail");
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
    expect(screen.getByTestId("sharing-already-taken-in")).toBeVisible();
    expect(refreshRoom).toHaveBeenCalledExactlyOnceWith(roomId);
  });

  // 監査 3番（2026-12-26。D1）：前の共有ルームが終わった後、同じイベントの新しいルームへ
  // 参加したときは、元のイベント（終わったルームに結び付いたまま）を、結び付け先に選べる。
  // 結び付けると、終わったルームの結び付けは、この端末から外れる。そのことを、先に文で知らせる。
  it("offers the event of a room that is over, and takes that room off the device when it is chosen", async () => {
    const world = createFakeSharingWorld();
    const first = await hostedRoom(world);
    const second = await hostedRoom(world);
    const { device, client, onCreateLocalEvent } = renderPanel({
      world,
      uid: "guest",
      invite: first.secret,
      eventLists: { [EVENT]: items(3) },
    });
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    await screen.findByTestId("sharing-attach-room");
    // 終わった共有に結び付いていないイベントには、その文を出さない。
    expect(screen.queryByTestId("sharing-attach-ended-room")).toBeNull();
    click(`「${EVENT}」へ結び付ける`);
    await screen.findByTestId("sharing-room-detail");
    click("戻る");
    expect(device.links()).toMatchObject([{ roomId: first.roomId }]);

    act(() => device.markEnded(first.roomId));
    act(() => client.setPendingInvite(second.secret));
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    const attach = await screen.findByTestId("sharing-attach-room");
    expect(attach).not.toHaveTextContent("別のイベントとして取り込みます");
    expect(
      within(attach).getByTestId("sharing-attach-ended-room"),
    ).toHaveTextContent(
      "このイベントは、終わった共有に結び付いています。結び付けると、終わった共有は、この端末の一覧から外れます。",
    );
    click(`「${EVENT}」へ結び付ける`);
    await screen.findByTestId("sharing-room-detail");
    expect(device.links()).toMatchObject([
      { roomId: second.roomId, eventName: EVENT, role: "member" },
    ]);
    expect(device.links()).toHaveLength(1);
    expect(onCreateLocalEvent).not.toHaveBeenCalled();
  });

  // 同じ決定（D1）：終わった共有ルームに結び付いたままのイベントでは、共有を始められる。
  it("lets the event of a room that is over be shared again, and takes that room off the device", async () => {
    const world = createFakeSharingWorld();
    const first = await hostedRoom(world);
    const { device } = renderPanel({
      world,
      uid: "guest",
      invite: first.secret,
      eventLists: { [EVENT]: items(3) },
    });
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    await screen.findByTestId("sharing-attach-room");
    click(`「${EVENT}」へ結び付ける`);
    await screen.findByTestId("sharing-room-detail");
    click("戻る");
    // 続いているルームに結び付いたイベントでは、始められない。
    expect(
      screen.getByText("共有を始められるイベントがありません。"),
    ).toBeVisible();

    act(() => device.markEnded(first.roomId));
    expect(screen.getByTestId("sharing-create-ended-room")).toHaveTextContent(
      "終わった共有に結び付いています。共有を始めると、終わった共有は、この端末の一覧から外れます。",
    );
    click("共有を始める");
    type(/ニックネーム/, "げすと");
    click("共有を始める");
    await screen.findByTestId("sharing-invite-url");
    expect(device.links()).toHaveLength(1);
    expect(device.links()[0]).toMatchObject({ eventName: EVENT, role: "host" });
    expect(device.links()[0]?.roomId).not.toBe(first.roomId);
  });

  // 完了条件：同名のイベントを、IDの確認なしにmergeしない。
  it("never merges an event for its name alone", async () => {
    const world = createFakeSharingWorld();
    const { secret } = await hostedRoom(world);
    const { device, onCreateLocalEvent } = renderPanel({
      world,
      uid: "guest",
      invite: secret,
      eventLists: { [EVENT]: items(3, "other") },
    });
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    const attach = await screen.findByTestId("sharing-attach-room");
    expect(attach).toHaveTextContent(
      "同じ名前のイベントがこの端末にありますが、共有のアイテムを1件も含んでいないため、別のイベントとして取り込みます。",
    );
    expect(screen.queryByRole("button", { name: /へ結び付ける/ })).toBeNull();
    click(`新しいイベント「${EVENT}（共有）」として取り込む`);
    await screen.findByTestId("sharing-room-detail");
    expect(onCreateLocalEvent.mock.calls[0]?.[0]).toBe(`${EVENT}（共有）`);
    expect(device.links()[0]?.eventName).toBe(`${EVENT}（共有）`);
  });

  // 品目IDが一致するイベントは候補として示し、利用者が選んだときだけ結び付ける。
  it("offers an event that holds the room's items and links it only when chosen", async () => {
    const world = createFakeSharingWorld();
    const { roomId, secret } = await hostedRoom(world);
    const { device, onCreateLocalEvent } = renderPanel({
      world,
      uid: "guest",
      invite: secret,
      eventLists: { 手元の写し: items(2), 無関係: items(2, "x") },
    });
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    const attach = await screen.findByTestId("sharing-attach-room");
    expect(attach).toHaveTextContent("手元の写し（一致するアイテム 2件）");
    expect(attach).not.toHaveTextContent("無関係（");
    expect(attach).toHaveTextContent("自動では結び付けません");
    // SHR-DEV-002：結び付けたイベントの URL と保護設定は、共有の内容になる。
    expect(
      screen.getByTestId("sharing-attach-replaced-values"),
    ).toHaveTextContent(
      "結び付けると、そのイベントのアイテムの URL と保護設定は、共有の内容に置き換わります。",
    );
    expect(device.links()).toEqual([]);
    click("「手元の写し」へ結び付ける");
    await screen.findByTestId("sharing-room-detail");
    expect(onCreateLocalEvent).not.toHaveBeenCalled();
    expect(device.links()).toMatchObject([{ roomId, eventName: "手元の写し" }]);
  });

  // 完了条件：招待の無効・期限切れ・満員・受付停止を区別して表示できる。
  it("says whether an invite is invalid, expired, full or stopped", async () => {
    const world = createFakeSharingWorld();
    const { roomId, secret } = await hostedRoom(world);
    const shown = async (prepare: () => void, join = false) => {
      prepare();
      const view = renderPanel({ world, uid: "late", invite: secret });
      if (join) {
        await screen.findByTestId("sharing-join-preview");
        type(/ニックネーム/, "おそい");
        click("参加する");
      }
      const text = (await screen.findByRole("alert")).textContent;
      view.unmount();
      return text;
    };
    const texts = [
      await shown(() => {
        world.gate = { ...world.gate!, joinEnabled: false };
      }),
      await shown(() => {
        world.gate = { ...world.gate!, joinEnabled: true };
        world.rooms.set(roomId, {
          ...world.rooms.get(roomId)!,
          memberUids: ["host", "a", "b", "c", "d"],
        });
      }, true),
      await shown(() => {
        world.invites.set(secret, {
          ...world.invites.get(secret)!,
          expiresAt: Date.now() - 1,
        });
      }),
      await shown(() => {
        world.invites.delete(secret);
      }),
    ];
    expect(texts[0]).toContain("共有の受付を、運用側で止めています。");
    expect(texts[1]).toContain("人数が上限に達しているため");
    expect(texts[2]).toContain("この招待は期限が切れています。");
    expect(texts[3]).toContain("この招待は無効です。");
    expect(new Set(texts).size).toBe(4);
    expect(world.rooms.get(roomId)?.memberUids).not.toContain("late");
  });

  it("asks a signed-out user to log in first, and keeps the invite meanwhile", async () => {
    const world = createFakeSharingWorld();
    const { client } = renderPanel({
      world,
      uid: null,
      invite: "x".repeat(32),
    });
    const waiting = await screen.findByTestId("sharing-invite-waiting");
    expect(waiting).toHaveTextContent("共有への招待を開いています。");
    expect(waiting).toHaveTextContent("ログインしてください");
    expect(screen.queryByTestId("sharing-join-room")).toBeNull();
    expect(world.calls).toEqual([]);
    click("Googleでログイン");
    expect(client.startSignIn).toHaveBeenCalledOnce();
    click("招待を閉じる");
    expect(client.setPendingInvite).toHaveBeenCalledWith(null);
  });

  it("joins only in the tab that is in charge of sharing", async () => {
    const world = createFakeSharingWorld();
    renderPanel({
      world,
      uid: "guest",
      invite: "x".repeat(32),
      role: "follower",
    });
    expect(
      await screen.findByTestId("sharing-invite-waiting"),
    ).toHaveTextContent(
      "参加の操作は、共有を担当しているタブで行ってください。",
    );
    expect(world.calls).toEqual([]);
  });

  it("opens an invite the user pastes", async () => {
    const world = createFakeSharingWorld();
    const { client } = renderPanel({ world, uid: "guest" });
    await screen.findByText("招待を受け取った場合");
    expect(screen.getByRole("button", { name: "招待を開く" })).toBeDisabled();
    type(/招待のURL/, "https://app.example/");
    click("招待を開く");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "招待のURLとして読み取れませんでした。",
    );
    const secret = "A".repeat(32);
    type(/招待のURL/, ` https://app.example/#join=${secret} `);
    click("招待を開く");
    expect(client.setPendingInvite).toHaveBeenCalledExactlyOnceWith(secret);
  });
});

describe("a room on another device of the same account", () => {
  // 完了条件：別の端末で同じアカウントへloginすると、参加中の共有ルームを取り直せる。
  it("is listed from the server and can be taken in", async () => {
    const world = createFakeSharingWorld();
    const { roomId } = await hostedRoom(world);
    const { device, onCreateLocalEvent } = renderPanel({ world, uid: "host" });
    const row = await screen.findByTestId("sharing-account-room");
    expect(row).toHaveTextContent("共有ルーム 1（あなたが始めた共有）");
    fireEvent.click(within(row).getByRole("button", { name: "開く" }));
    const detail = await screen.findByTestId("sharing-room-detail");
    expect(detail).toHaveTextContent(
      "この共有ルームは、まだこの端末のイベントに結び付いていません。",
    );
    await screen.findByText(`「${EVENT}」の共有`);
    // ホストは、新しい端末でも招待を読み直せる。
    expect(await screen.findByTestId("sharing-invite-url")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "この端末の結び付けを外す" }),
    ).toBeNull();
    // 共有ルームの画面は、品目を読まない。読むのは、取り込みの画面の1回だけ。
    const itemReads = () =>
      world.calls.filter((call) => call.endsWith(" listItems"));
    expect(itemReads()).toEqual([]);
    click("この端末へ取り込む");
    await screen.findByTestId("sharing-attach-room");
    click(`新しいイベント「${EVENT}」として取り込む`);
    await waitFor(() =>
      expect(device.links()).toMatchObject([{ roomId, role: "host" }]),
    );
    expect(onCreateLocalEvent).toHaveBeenCalledOnce();
    await screen.findByTestId("sharing-room-detail");
    await screen.findByText("共有中です。");
    expect(itemReads()).toEqual(["host listItems"]);
  });

  it("is not listed again once this device has it", async () => {
    const world = createFakeSharingWorld();
    renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(2) },
      intent: { eventName: EVENT },
    });
    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    await screen.findByTestId("sharing-invite-url");
    click("戻る");
    await screen.findByText("共有中のイベント");
    await act(async () => {});
    expect(screen.queryByTestId("sharing-account-room")).toBeNull();
    expect(screen.getByTestId("sharing-room-link")).toHaveTextContent(EVENT);
    // 共有中のイベントは、もう一度「共有を始める」の一覧には出ない。
    expect(
      screen.getByText("共有を始められるイベントがありません。"),
    ).toBeVisible();
  });

  it("says so when the list cannot be read, and tries again", async () => {
    const world = createFakeSharingWorld();
    world.failNext("getUserRoomLists", new SharingServerError("network"));
    renderPanel({ world, uid: "host" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "サーバーと通信できませんでした。",
    );
    click("もう一度確かめる");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("leaving a room on this device", () => {
  const joinedDevice = async (world: FakeSharingWorld) => {
    const { roomId, secret } = await hostedRoom(world);
    const view = renderPanel({ world, uid: "guest", invite: secret });
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    await screen.findByTestId("sharing-attach-room");
    click(`新しいイベント「${EVENT}」として取り込む`);
    await screen.findByTestId("sharing-room-detail");
    await screen.findByText("共有中です。");
    return { ...view, roomId };
  };

  // 参加した端末が品目を読むのは、取り込みの1回だけ。その後に出る共有ルームの画面は読まない。
  it("reads the room's items once, when the room is taken in", async () => {
    const world = createFakeSharingWorld();
    await joinedDevice(world);
    expect(world.calls.filter((call) => call === "guest listItems")).toEqual([
      "guest listItems",
    ]);
  });

  // 結び付けの解除は、この端末の記録だけを消す。
  it("unlinks on this device only, after a confirmation", async () => {
    const world = createFakeSharingWorld();
    const { device, roomId } = await joinedDevice(world);
    // 参加者には、招待も終了も出さない。
    expect(screen.queryByTestId("sharing-invite")).toBeNull();
    expect(screen.queryByRole("button", { name: "共有を終了する" })).toBeNull();
    const before = world.calls.length;
    click("この端末の結び付けを外す");
    expect(screen.getByRole("group", { name: "確認" })).toHaveTextContent(
      "この端末の結び付けだけを外します。サーバーの共有はそのまま残り",
    );
    click("結び付けを外す");
    await waitFor(() => expect(device.links()).toEqual([]));
    // サーバーへ送るのは、一覧へ戻った画面の読み取りだけ。
    await screen.findByTestId("sharing-account-room");
    expect(world.calls.slice(before)).toEqual(["guest getUserRoomLists"]);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
    // loginしていれば、サーバーの一覧から取り直せる。
    expect(await screen.findByTestId("sharing-account-room")).toBeVisible();
  });

  it("leaves the room after a confirmation", async () => {
    const world = createFakeSharingWorld();
    const { device, roomId } = await joinedDevice(world);
    click("退出する");
    expect(screen.getByRole("group", { name: "確認" })).toHaveTextContent(
      "共有から退出します。",
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "確認" })).getByRole("button", {
        name: "退出する",
      }),
    );
    await waitFor(() => expect(device.links()).toEqual([]));
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);
    expect(world.users.get("guest")?.joinedRoomIds).toEqual([]);
  });

  // M5（SHR-OFF-006、SHR-UX-001）：出る前に、送られない変更の件数を示す。
  it("says before leaving how many changes the server has not confirmed", async () => {
    const world = createFakeSharingWorld();
    const { device, roomId } = await joinedDevice(world);
    const stored = (operationId: string, state: string) => ({
      schemaVersion: 1,
      operationId,
      roomId,
      uid: "guest",
      itemId: "item-0",
      kind: "purchase",
      fields: {
        purchaseStatus: "Purchased",
        limitedPurchasedQuantity: null,
        price: 500,
        remarks: "",
      },
      expectedVersion: 1,
      state,
      blockedCode: null,
      createdAt: 5,
      attempts: 1,
      lastAttemptAt: 6,
    });
    device.setOutbox([
      stored("op-1", "queued"),
      stored("op-2", "queued"),
      stored("op-3", "outcome_unknown"),
    ]);

    click("退出する");
    const confirm = screen.getByRole("group", { name: "確認" });
    await waitFor(() =>
      expect(confirm).toHaveTextContent(
        "まだ送っていない購入の記録の変更が2件、送ったが、届いたかどうかを確かめられていない変更が1件あります。",
      ),
    );
    expect(confirm).toHaveTextContent(
      "続けると、これらはサーバーへ送られません（この端末のイベントには残ります）。",
    );
    expect(confirm).toHaveTextContent("共有から退出します。");
    fireEvent.click(within(confirm).getByRole("button", { name: "やめる" }));

    // The same is said before the room is taken off this device alone.
    click("この端末の結び付けを外す");
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "確認" })).toHaveTextContent(
        "まだ送っていない購入の記録の変更が2件",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "やめる" }));

    // With nothing waiting, the question is as short as before.
    device.setOutbox([]);
    click("退出する");
    await act(async () => {});
    expect(screen.getByRole("group", { name: "確認" })).not.toHaveTextContent(
      "この端末には",
    );
  });

  // M5（protocol 4.4）：通信できないときは、この端末だけ共有をやめる方法を示す。勝手には行わない。
  it("names the way to stop on this device alone when the server cannot be reached", async () => {
    const world = createFakeSharingWorld();
    const { device, roomId } = await joinedDevice(world);
    world.down = () => new SharingServerError("network");
    click("退出する");
    fireEvent.click(
      within(screen.getByRole("group", { name: "確認" })).getByRole("button", {
        name: "退出する",
      }),
    );
    const note = await screen.findByTestId("sharing-offline-fallback");
    expect(note).toHaveTextContent(
      "サーバーと通信できないため、退出できませんでした。",
    );
    expect(note).toHaveTextContent("「この端末の結び付けを外す」を使えます");
    expect(note).toHaveTextContent("「Excel形式で出力」");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "サーバーと通信できませんでした。",
    );
    // Nothing was done by itself: the room is still linked, here and there.
    expect(device.links()).toHaveLength(1);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);

    // The way named works without the server.
    click("この端末の結び付けを外す");
    click("結び付けを外す");
    await waitFor(() => expect(device.links()).toEqual([]));
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
  });

  // 計画5.6（2026-12-14の決定）：送れる場面では、未送信を送ってから、外す・退出する。
  describe("a way out while the device still holds unsent changes", () => {
    const followed = (
      roomId: string,
      over: Partial<RoomSyncView> = {},
    ): SharingSyncState => ({
      ...EMPTY_SYNC_STATE,
      rooms: [
        {
          roomId,
          eventName: EVENT,
          role: "member",
          uid: "guest",
          phase: "live",
          stopCode: null,
          linkStop: null,
          pendingCount: 0,
          unknownCount: 0,
          isolatedCount: 0,
          quotaRetryAt: null,
          attention: [],
          members: [],
          marks: new Map(),
          lastConfirmedAt: 1,
          ...over,
        },
      ],
    });
    const queued = (roomId: string) => ({
      schemaVersion: 1,
      operationId: "op-1",
      roomId,
      uid: "guest",
      itemId: "item-0",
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
      createdAt: 5,
      attempts: 0,
      lastAttemptAt: null,
    });
    const confirmGroup = () => screen.getByRole("group", { name: "確認" });

    // SHR-DEC-132：受け渡しの途中のものがある人には、件数と、退出するとどうなるかを、確認に足す。
    it("says before leaving what of the handoffs goes with the member", async () => {
      const world = createFakeSharingWorld();
      const { device, roomId } = await joinedDevice(world);
      const handoff = (patch: Partial<HandoffDocument>): HandoffDocument => ({
        handoffId: `${patch.holderUid ?? "guest"}_${patch.itemId ?? "item-0"}`,
        itemId: "item-0",
        dayKey: "1日目",
        holderUid: "guest",
        takerUid: "host",
        kind: "give",
        status: "open",
        createdByUid: "guest",
        respondedByUid: null,
        holderKept: false,
        rowVersion: 1,
        createdAt: 1,
        updatedAt: 1,
        ...patch,
      });
      const handoffs = (
        lists: Partial<RoomHandoffView>,
      ): Partial<RoomSyncView> => ({
        handoffs: {
          source: "live",
          asOf: 1,
          incoming: [],
          outgoing: [],
          entrusted: [],
          leaving: new Set(),
          openByItem: new Map(),
          acceptedByItem: new Map(),
          paused: [],
          takenOver: new Map(),
          unanswered: [],
          dropped: [],
          setAside: [],
          activity: {},
          people: new Map(),
          refused: { handoff_already_settled: 0, handoff_target_gone: 0 },
          ...lists,
        },
      });
      const note = () => screen.queryByTestId("sharing-confirm-note");
      const held = [
        handoff({
          holderUid: "host",
          itemId: "item-1",
          createdByUid: "host",
          takerUid: "guest",
          status: "accepted",
          respondedByUid: "guest",
        }),
        handoff({
          holderUid: "host",
          itemId: "item-2",
          createdByUid: "host",
          takerUid: null,
          status: "accepted",
          respondedByUid: "guest",
        }),
      ];

      // An offer of its own, and two items it holds in trust.
      act(() =>
        device.publishSync(
          followed(
            roomId,
            handoffs({ outgoing: [handoff({})], entrusted: held }),
          ),
        ),
      );
      click("退出する");
      expect(confirmGroup()).toHaveTextContent("共有から退出します。");
      expect(note()).toHaveTextContent(
        "受け渡しの申し出が1件、受託アイテムが2件あります。退出すると、申し出は無くなります。受託アイテムは、渡した人の実行リストへは自動では戻りません（この端末の実行リストには残ります）。",
      );
      // The question and the note both describe the group and the button
      // the focus is on.
      const cancel = within(confirmGroup()).getByRole("button", {
        name: "やめる",
      });
      expect(cancel).toHaveFocus();
      expect(cancel).toHaveAccessibleDescription(
        /よろしいですか？ 受け渡しの申し出が1件/,
      );
      // Nothing of it is a region that is read out by itself.
      expect(note()).not.toHaveAttribute("role");
      expect(note()).not.toHaveAttribute("aria-live");
      fireEvent.click(cancel);

      // Offers only: one for this account alone counts, one to anyone by
      // somebody else stays in the room and does not.
      act(() =>
        device.publishSync(
          followed(
            roomId,
            handoffs({
              incoming: [
                handoff({
                  holderUid: "host",
                  itemId: "item-1",
                  createdByUid: "host",
                  takerUid: "guest",
                }),
                handoff({
                  holderUid: "host",
                  itemId: "item-2",
                  createdByUid: "host",
                  takerUid: null,
                }),
              ],
            }),
          ),
        ),
      );
      click("退出する");
      expect(note()).toHaveTextContent(
        "受け渡しの申し出が1件あります。退出すると、申し出は無くなります。",
      );
      expect(note()).not.toHaveTextContent("受託アイテム");
      fireEvent.click(
        within(confirmGroup()).getByRole("button", { name: "やめる" }),
      );

      // Items held in trust only.
      act(() =>
        device.publishSync(followed(roomId, handoffs({ entrusted: held }))),
      );
      click("退出する");
      expect(note()).toHaveTextContent(
        "受託アイテムが2件あります。退出すると、渡した人の実行リストへは自動では戻りません（この端末の実行リストには残ります）。",
      );
      fireEvent.click(
        within(confirmGroup()).getByRole("button", { name: "やめる" }),
      );

      // Nothing under way, and a tab that does not follow the room: the
      // question is as it was. Neither does the other way out say it.
      act(() => device.publishSync(followed(roomId, handoffs({}))));
      click("退出する");
      expect(confirmGroup()).toHaveTextContent("共有から退出します。");
      expect(note()).toBeNull();
      fireEvent.click(
        within(confirmGroup()).getByRole("button", { name: "やめる" }),
      );
      act(() =>
        device.publishSync(
          followed(roomId, handoffs({ outgoing: [handoff({})] })),
        ),
      );
      click("この端末の結び付けを外す");
      expect(note()).toBeNull();
      fireEvent.click(
        within(confirmGroup()).getByRole("button", { name: "やめる" }),
      );
      act(() => device.publishSync(EMPTY_SYNC_STATE));
      click("退出する");
      expect(note()).toBeNull();
    });

    // SHR-TAKE-025：hostが中断していて、その残りを引き継いだ人にも、hostだけの操作は出ない。
    it("offers nothing that is the host's to a member who took the paused host's list over", async () => {
      const world = createFakeSharingWorld();
      const { device, roomId } = await joinedDevice(world);
      device.bridge.remainingOf = (_room, memberUid, dayKey) =>
        memberUid === "host"
          ? {
              ...untaken("host", dayKey, 2),
              untaken: [],
              takenBy: new Map([
                ["left-0", "guest"],
                ["left-1", "guest"],
              ]),
            }
          : null;
      act(() =>
        device.publishSync(
          followed(roomId, {
            pauses: {
              live: true,
              asOf: 1,
              byMember: new Map([
                [
                  "host",
                  [
                    {
                      pauseId: "host_1日目",
                      memberUid: "host",
                      dayKey: "1日目",
                      setByUid: "guest",
                      createdAt: 1,
                      clearedByUid: null,
                      clearedAt: null,
                    },
                  ],
                ],
              ]),
              people: new Map(),
            } satisfies RoomPauseView,
          }),
        ),
      );

      const detail = screen.getByTestId("sharing-room-detail");
      // What a member has is there.
      expect(
        within(detail).getByRole("button", { name: "退出する" }),
      ).toBeInTheDocument();
      // What only the host has is not: taking a member out, ending the room,
      // the invite.
      for (const entry of within(detail).getAllByTestId("sharing-room-member"))
        expect(within(entry).queryByRole("button")).toBeNull();
      expect(
        within(detail).queryByRole("button", { name: /さんを外す$/ }),
      ).toBeNull();
      expect(within(detail).queryByRole("button", { name: /終了/ })).toBeNull();
      expect(within(detail).queryByTestId("sharing-invite")).toBeNull();
    });
    // SHR-TAKE-024、SHR-DEC-172：引き継がれていない残りがある人には、件数を確認に足し、
    // 表示中の日の残りがあれば、「中断する」を出す。押すと、印が付き、退出はしない。
    it("says before leaving what is left that nobody took over, and offers the pause mark instead", async () => {
      const world = createFakeSharingWorld();
      const view = await joinedDevice(world);
      const { device, roomId, client } = view;
      let left: Record<string, number> = { "1日目": 3, "2日目": 2 };
      device.bridge.remainingOf = (_room, memberUid, dayKey) =>
        memberUid === "guest" && left[dayKey]
          ? untaken(memberUid, dayKey, left[dayKey])
          : null;
      const mark = (dayKey: string): PauseDocument => ({
        pauseId: `guest_${dayKey}`,
        memberUid: "guest",
        dayKey,
        setByUid: "guest",
        createdAt: 1,
        clearedByUid: null,
        clearedAt: null,
      });
      const setPause = vi.fn(
        async (_room: string, _member: string, dayKey: string) => mark(dayKey),
      );
      device.bridge.setPause = setPause;
      const pauses = (
        live: boolean,
        marks: readonly PauseDocument[] = [],
      ): Partial<RoomSyncView> => ({
        pauses: {
          live,
          asOf: 1,
          byMember: new Map(marks.length ? [["guest", marks]] : []),
          people: new Map(),
        } satisfies RoomPauseView,
      });
      // The event has items of two days; the screen behind the panel shows one.
      const eventLists = {
        [EVENT]: [
          shoppingItem("item-0"),
          shoppingItem("item-9", { eventDate: "2日目" }),
        ],
      };
      const onClose = vi.fn();
      const dependencies = { bridge: device.bridge, client };
      const show = (dayKey: string | null, eventName = EVENT) =>
        view.rerender(
          <SharingPanel
            eventLists={eventLists}
            onClose={onClose}
            dependencies={dependencies}
            shownDay={dayKey === null ? null : { eventName, dayKey }}
          />,
        );
      const note = () => screen.queryByTestId("sharing-confirm-note");
      const pauseButton = () => screen.queryByTestId("sharing-leave-pause");
      const cancel = () =>
        fireEvent.click(
          within(confirmGroup()).getByRole("button", { name: "やめる" }),
        );

      act(() => device.publishSync(followed(roomId, pauses(true))));
      show("1日目");
      click("退出する");
      expect(confirmGroup()).toHaveTextContent("共有から退出します。");
      expect(note()).toHaveTextContent(
        "引き継がれていない残りが5件あります（1日目：3件、2日目：2件）。退出すると、ほかの参加者は、この残りを引き継げなくなります。1日目の残り3件を引き継いでもらうには、退出せずに「中断する」を選んでください。",
      );
      expect(pauseButton()).toHaveTextContent("中断する");
      // The focus stays on the answer that changes nothing.
      expect(
        within(confirmGroup()).getByRole("button", { name: "やめる" }),
      ).toHaveFocus();

      // The mark instead of leaving: set for the day on the screen.
      fireEvent.click(pauseButton()!);
      await waitFor(() =>
        expect(screen.getByTestId("sharing-leave-paused")).toHaveTextContent(
          "1日目を、中断にしました。退出は、していません。",
        ),
      );
      expect(setPause).toHaveBeenCalledTimes(1);
      expect(setPause).toHaveBeenCalledWith(roomId, "guest", "1日目");
      expect(screen.queryByRole("group", { name: "確認" })).toBeNull();
      expect(world.rooms.get(roomId)?.memberUids).toContain("guest");
      expect(world.calls).not.toContain("guest leaveRoom");
      // Not a region that is read out by itself.
      expect(screen.getByTestId("sharing-leave-paused")).not.toHaveAttribute(
        "role",
      );

      // The mark stands: the count is still said, the button is not offered.
      act(() =>
        device.publishSync(followed(roomId, pauses(true, [mark("1日目")]))),
      );
      click("退出する");
      expect(screen.queryByTestId("sharing-leave-paused")).toBeNull();
      expect(note()).toHaveTextContent("引き継がれていない残りが5件あります");
      expect(note()).not.toHaveTextContent("「中断する」");
      expect(pauseButton()).toBeNull();
      cancel();

      // Another day on the screen, without a mark: offered for that day.
      show("2日目");
      click("退出する");
      expect(note()).toHaveTextContent(
        "2日目の残り2件を引き継いでもらうには、退出せずに「中断する」を選んでください。",
      );
      expect(pauseButton()).not.toBeNull();
      cancel();

      // No day of this event on the screen, a day with nothing left, and a
      // room whose marks cannot be changed now: the count without the button.
      for (const prepare of [
        () => show(null),
        () => show("1日目", "別のイベント"),
        () => {
          show("3日目");
        },
        () => {
          show("2日目");
          act(() => device.publishSync(followed(roomId, pauses(false))));
        },
      ]) {
        prepare();
        click("退出する");
        expect(note()).toHaveTextContent("引き継がれていない残りが5件あります");
        expect(pauseButton()).toBeNull();
        cancel();
      }

      // One day only: named without the count of each day.
      left = { "2日目": 4 };
      act(() => device.publishSync(followed(roomId, pauses(true))));
      click("退出する");
      expect(note()).toHaveTextContent(
        "引き継がれていない残りが4件あります（2日目）。",
      );
      expect(pauseButton()).not.toBeNull();
      cancel();

      // Nothing left, or not known: the question is as it was. Neither does
      // the other way out say it.
      left = {};
      click("退出する");
      expect(note()).toBeNull();
      expect(pauseButton()).toBeNull();
      cancel();
      left = { "2日目": 4 };
      click("この端末の結び付けを外す");
      expect(note()).toBeNull();
      expect(pauseButton()).toBeNull();
    });

    it("says why when the mark could not be set, and stays at the question", async () => {
      const world = createFakeSharingWorld();
      const view = await joinedDevice(world);
      const { device, roomId, client } = view;
      device.bridge.remainingOf = (_room, memberUid, dayKey) =>
        untaken(memberUid, dayKey, 1);
      device.bridge.setPause = vi.fn(() =>
        Promise.reject(new SharingServerError("network")),
      );
      view.rerender(
        <SharingPanel
          eventLists={{ [EVENT]: [shoppingItem("item-0")] }}
          onClose={vi.fn()}
          dependencies={{ bridge: device.bridge, client }}
          shownDay={{ eventName: EVENT, dayKey: "1日目" }}
        />,
      );
      act(() =>
        device.publishSync(
          followed(roomId, {
            pauses: {
              live: true,
              asOf: 1,
              byMember: new Map(),
              people: new Map(),
            },
          }),
        ),
      );
      click("退出する");
      fireEvent.click(screen.getByTestId("sharing-leave-pause"));
      expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement();
      expect(confirmGroup()).toBeInTheDocument();
      expect(screen.queryByTestId("sharing-leave-paused")).toBeNull();
      expect(world.rooms.get(roomId)?.memberUids).toContain("guest");
    });

    // 場面③：通信でき、roomも開いている。
    it("sends them first when the room is connected, then takes the room off the device", async () => {
      const world = createFakeSharingWorld();
      const { device, roomId } = await joinedDevice(world);
      device.setOutbox([queued(roomId)]);
      act(() => device.publishSync(followed(roomId, { pendingCount: 1 })));

      click("この端末の結び付けを外す");
      await waitFor(() =>
        expect(confirmGroup()).toHaveTextContent(
          "まだ送っていない購入の記録の変更が1件あります。続けると、先にこれらをサーバーへ送ります。",
        ),
      );
      expect(confirmGroup()).not.toHaveTextContent("サーバーへ送られません");
      click("結び付けを外す");

      // Nothing is taken off while the change is on its way.
      await waitFor(() =>
        expect(
          screen.getByText("送っていない変更を、サーバーへ送っています…"),
        ).toBeVisible(),
      );
      expect(device.links()).toHaveLength(1);
      expect(device.bridge.removeRoom).not.toHaveBeenCalled();

      act(() => device.publishSync(followed(roomId, { pendingCount: 0 })));
      await waitFor(() => expect(device.links()).toEqual([]));
      // The server's room is as it was: only this device let go of it.
      expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
    });

    it("leaves only after they were sent, and says so when they could not be", async () => {
      const world = createFakeSharingWorld();
      const { device, roomId } = await joinedDevice(world);
      device.setOutbox([queued(roomId)]);
      act(() => device.publishSync(followed(roomId, { pendingCount: 1 })));

      click("退出する");
      await waitFor(() =>
        expect(confirmGroup()).toHaveTextContent(
          "続けると、先にこれらをサーバーへ送ります。",
        ),
      );
      fireEvent.click(
        within(confirmGroup()).getByRole("button", { name: "退出する" }),
      );
      await screen.findByText("送っていない変更を、サーバーへ送っています…");

      // The connection goes while the change is on its way.
      act(() =>
        device.publishSync(
          followed(roomId, { pendingCount: 1, phase: "reconnecting" }),
        ),
      );
      await waitFor(() =>
        expect(confirmGroup()).toHaveTextContent(
          "送っていない変更を、サーバーへ送り切れませんでした。",
        ),
      );
      // The member has not left, here or on the server.
      expect(device.links()).toHaveLength(1);
      expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
      expect(
        screen.queryByText("送っていない変更を、サーバーへ送っています…"),
      ).toBeNull();

      // Going on without sending is the user's own choice.
      act(() => device.publishSync(followed(roomId, { pendingCount: 1 })));
      click("送らずに退出する");
      await waitFor(() => expect(device.links()).toEqual([]));
      expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);
    });

    it("does not go on by itself when a change turned into a question meanwhile", async () => {
      const world = createFakeSharingWorld();
      const { device, roomId } = await joinedDevice(world);
      device.setOutbox([queued(roomId)]);
      act(() => device.publishSync(followed(roomId, { pendingCount: 1 })));
      click("この端末の結び付けを外す");
      await waitFor(() =>
        expect(confirmGroup()).toHaveTextContent(
          "先にこれらをサーバーへ送ります",
        ),
      );
      click("結び付けを外す");
      await screen.findByText("送っていない変更を、サーバーへ送っています…");

      act(() =>
        device.publishSync(
          followed(roomId, {
            pendingCount: 0,
            attention: [{ itemId: "item-0" } as RoomSyncView["attention"][0]],
          }),
        ),
      );
      await waitFor(() =>
        expect(confirmGroup()).toHaveTextContent("送り切れませんでした"),
      );
      expect(device.links()).toHaveLength(1);
      expect(
        screen.getByRole("button", { name: "送らずに結び付けを外す" }),
      ).toBeVisible();
      // Stepping back leaves everything as it was.
      click("やめる");
      expect(device.links()).toHaveLength(1);
      expect(
        screen.getByRole("button", { name: "この端末の結び付けを外す" }),
      ).toBeVisible();
    });

    // 場面①：通信できない。送れないので、待てば自動で送られることを示して、確認のうえ外す。
    it("says that waiting would send them, when the room waits for the connection", async () => {
      const world = createFakeSharingWorld();
      const { device, roomId } = await joinedDevice(world);
      device.setOutbox([queued(roomId)]);
      act(() =>
        device.publishSync(
          followed(roomId, { pendingCount: 1, phase: "reconnecting" }),
        ),
      );
      click("この端末の結び付けを外す");
      await waitFor(() =>
        expect(confirmGroup()).toHaveTextContent(
          "続けると、これらはサーバーへ送られません（この端末のイベントには残ります）。外さずに待てば、まだ送っていない購入の記録の変更は、通信が戻ったときに自動で送られます。",
        ),
      );
      click("結び付けを外す");
      await waitFor(() => expect(device.links()).toEqual([]));
    });

    // 場面②：roomがもう終わっている。送れないので、確認のうえ外す。
    it("takes a room that has ended off the device without waiting", async () => {
      const world = createFakeSharingWorld();
      const { device, roomId } = await joinedDevice(world);
      device.setOutbox([{ ...queued(roomId), state: "blocked" }]);
      act(() =>
        device.publishSync(
          followed(roomId, {
            pendingCount: 1,
            phase: "stopped",
            stopCode: "room_closed",
          }),
        ),
      );
      click("この端末の結び付けを外す");
      await waitFor(() =>
        expect(confirmGroup()).toHaveTextContent(
          "続けると、これらはサーバーへ送られません（この端末のイベントには残ります）。",
        ),
      );
      expect(confirmGroup()).not.toHaveTextContent("外さずに待てば");
      click("結び付けを外す");
      await waitFor(() => expect(device.links()).toEqual([]));
    });

    // 「要確認」が残っている間は、先にそれを示す。確かめずに進むのは、利用者が選んだときだけ。
    it("names the changes that wait for an answer first, and asks the question only after a go-on", async () => {
      const world = createFakeSharingWorld();
      const { device, roomId } = await joinedDevice(world);
      device.setOutbox([queued(roomId)]);
      act(() =>
        device.publishSync(
          followed(roomId, {
            pendingCount: 1,
            attention: [{ itemId: "item-1" } as RoomSyncView["attention"][0]],
          }),
        ),
      );
      click("退出する");
      expect(confirmGroup()).toHaveTextContent(
        "「要確認」に、確認待ちの変更が1件あります。退出する前に、確かめてください",
      );
      expect(confirmGroup()).toHaveTextContent(
        "確かめずに退出すると、これらはサーバーへ送られません（この端末のイベントには残ります）。",
      );
      // The question itself, and its button, are not on screen yet.
      expect(confirmGroup()).not.toHaveTextContent("共有から退出します。");
      expect(
        within(confirmGroup()).queryByRole("button", { name: "退出する" }),
      ).toBeNull();
      // Stepping back does nothing, and the next time starts from the top.
      click("やめる");
      expect(device.links()).toHaveLength(1);
      click("退出する");
      expect(confirmGroup()).toHaveTextContent("確かめてください");

      click("確かめずに進む");
      expect(device.links()).toHaveLength(1);
      expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
      await waitFor(() =>
        expect(confirmGroup()).toHaveTextContent(
          "続けると、先にこれらをサーバーへ送ります。確認待ちの変更が1件あります。これらはサーバーへ送られません（この端末のイベントには残ります）。",
        ),
      );
      expect(
        within(confirmGroup()).getByRole("button", { name: "退出する" }),
      ).toBeVisible();
    });

    it("goes straight to the question when the waiting changes cannot be answered and sent now", async () => {
      const world = createFakeSharingWorld();
      const { device, roomId } = await joinedDevice(world);
      act(() =>
        device.publishSync(
          followed(roomId, {
            phase: "reconnecting",
            attention: [{ itemId: "item-1" } as RoomSyncView["attention"][0]],
          }),
        ),
      );
      click("この端末の結び付けを外す");
      expect(confirmGroup()).not.toHaveTextContent("確かめてください");
      expect(confirmGroup()).toHaveTextContent(
        "この端末には、確認待ちの変更が1件あります。続けると、これらはサーバーへ送られません（この端末のイベントには残ります）。",
      );
      expect(
        screen.getByRole("button", { name: "結び付けを外す" }),
      ).toBeVisible();
    });

    // hostの終了も同じ扱い：参加者の端末に残る内容へ、hostの最後の変更を届けてから終了する。
    describe("the host ending the room", () => {
      const hostDevice = async (world: FakeSharingWorld) => {
        const view = renderPanel({
          world,
          uid: "host",
          eventLists: { [EVENT]: items(3) },
          intent: { eventName: EVENT },
        });
        type(/ニックネーム/, "ほすと");
        click("共有を始める");
        await screen.findByTestId("sharing-room-detail");
        await screen.findByText("共有中です。");
        const [link] = view.device.links();
        return { ...view, roomId: link!.roomId };
      };
      const hosted = (roomId: string, over: Partial<RoomSyncView> = {}) =>
        followed(roomId, { role: "host", uid: "host", ...over });

      it("sends the unsent changes first, then ends the room", async () => {
        const world = createFakeSharingWorld();
        const { device, roomId } = await hostDevice(world);
        device.setOutbox([{ ...queued(roomId), uid: "host" }]);
        act(() => device.publishSync(hosted(roomId, { pendingCount: 1 })));

        click("共有を終了する");
        await waitFor(() =>
          expect(confirmGroup()).toHaveTextContent(
            "まだ送っていない購入の記録の変更が1件あります。続けると、先にこれらをサーバーへ送ります。共有を終了します。",
          ),
        );
        click("終了する");
        await screen.findByText("送っていない変更を、サーバーへ送っています…");
        expect(world.rooms.get(roomId)?.status).toBe("open");

        act(() => device.publishSync(hosted(roomId, { pendingCount: 0 })));
        await waitFor(() =>
          expect(world.rooms.get(roomId)?.status).toBe("closed"),
        );
      });

      it("does not end the room when they could not be sent, unless the host says so", async () => {
        const world = createFakeSharingWorld();
        const { device, roomId } = await hostDevice(world);
        act(() => device.publishSync(hosted(roomId, { pendingCount: 2 })));

        click("共有を終了する");
        // Changes of the items' content are not in the outbox: no count.
        await waitFor(() =>
          expect(confirmGroup()).toHaveTextContent(
            "この端末には、まだ送っていない変更があります。続けると、先にこれをサーバーへ送ります。",
          ),
        );
        click("終了する");
        await screen.findByText("送っていない変更を、サーバーへ送っています…");
        act(() =>
          device.publishSync(
            hosted(roomId, { pendingCount: 2, phase: "reconnecting" }),
          ),
        );
        await waitFor(() =>
          expect(confirmGroup()).toHaveTextContent(
            "送っていない変更を、サーバーへ送り切れませんでした。",
          ),
        );
        expect(confirmGroup()).toHaveTextContent(
          "送らずに終了することもできます",
        );
        expect(world.rooms.get(roomId)?.status).toBe("open");

        click("送らずに終了する");
        await waitFor(() =>
          expect(world.rooms.get(roomId)?.status).toBe("closed"),
        );
      });

      it("names the changes that wait for an answer before the host ends the room", async () => {
        const world = createFakeSharingWorld();
        const { device, roomId } = await hostDevice(world);
        act(() =>
          device.publishSync(
            hosted(roomId, {
              attention: [
                { itemId: "item-0" } as RoomSyncView["attention"][0],
                { itemId: "item-1" } as RoomSyncView["attention"][0],
              ],
            }),
          ),
        );
        click("共有を終了する");
        expect(confirmGroup()).toHaveTextContent(
          "「要確認」に、確認待ちの変更が2件あります。終了する前に、確かめてください",
        );
        expect(screen.queryByRole("button", { name: "終了する" })).toBeNull();
        click("確かめずに進む");
        await waitFor(() =>
          expect(confirmGroup()).toHaveTextContent("共有を終了します。"),
        );
        expect(world.rooms.get(roomId)?.status).toBe("open");
        click("終了する");
        await waitFor(() =>
          expect(world.rooms.get(roomId)?.status).toBe("closed"),
        );
      });
    });
  });

  it("shows a room that has expired, and why its state cannot be read without a login", async () => {
    const world = createFakeSharingWorld();
    const { roomId } = await joinedDevice(world);
    click("戻る");
    world.rooms.set(roomId, {
      ...world.rooms.get(roomId)!,
      expiresAt: Date.now() - ROOM_SETTINGS.lifetimeMs,
    });
    click("共有ルームを開く");
    await waitFor(() =>
      expect(screen.getByTestId("sharing-room-phase")).toHaveTextContent(
        "期限が切れています。",
      ),
    );
    expect(screen.getByRole("button", { name: "一覧から外す" })).toBeVisible();
    // The event stays usable, and the way to keep a copy of it is named.
    expect(screen.getByTestId("sharing-room-ended-guide")).toHaveTextContent(
      "この端末のイベントは、そのまま見たり、変更したりできます。",
    );
    expect(screen.getByTestId("sharing-room-ended-guide")).toHaveTextContent(
      "「Excel形式で出力」",
    );
  });

  // SHR-DEC-148：終わったroomを一覧から外すときの確認は、退出の文ではない。
  it("asks about the list, not about leaving, when a member drops a room that is over", async () => {
    const world = createFakeSharingWorld();
    const { roomId } = await joinedDevice(world);
    click("戻る");
    world.rooms.set(roomId, {
      ...world.rooms.get(roomId)!,
      expiresAt: Date.now() - ROOM_SETTINGS.lifetimeMs,
    });
    click("共有ルームを開く");
    await waitFor(() =>
      expect(screen.getByTestId("sharing-room-phase")).toHaveTextContent(
        "期限が切れています。",
      ),
    );
    click("一覧から外す");
    const group = screen.getByRole("group", { name: "確認" });
    expect(group).toHaveTextContent(
      "この共有ルームを、このアカウントの共有ルームの一覧から外します。この端末のイベントはそのまま残ります。よろしいですか？",
    );
    expect(group).not.toHaveTextContent("共有から退出します。");
    expect(
      within(group).queryByRole("button", { name: "退出する" }),
    ).toBeNull();
    fireEvent.click(
      within(group).getByRole("button", { name: "一覧から外す" }),
    );
    await waitFor(() =>
      expect(world.users.get("guest")?.joinedRoomIds).toEqual([]),
    );
  });

  // SHR-DEC-143：前の版で作られたままのroomは、「共有中です。」と言わない。
  it("says that a room of an earlier version cannot be continued, in place of its state", async () => {
    const world = createFakeSharingWorld();
    const { roomId } = await joinedDevice(world);
    click("戻る");
    world.rooms.set(roomId, {
      ...world.rooms.get(roomId)!,
      protocolVersion: "sharing-fs-v2",
    });
    click("共有ルームを開く");
    await waitFor(() =>
      expect(screen.getByTestId("sharing-room-phase")).toHaveTextContent(
        "この共有ルームは、前の版のアプリで作られたため、いまのアプリでは続けられません。作成した人が「共有を終了する」で終了してから、新しく共有を始めてください。この端末のイベントは、そのまま残ります。",
      ),
    );
    expect(screen.getByTestId("sharing-room-phase")).not.toHaveTextContent(
      "共有中です。",
    );
  });

  // 2026-12-15（M6の端末での確認で見つかった）：hostに外された人は、共有ルームを読めない。
  // それでも、自分の一覧からは外せる。招待を開けば、一覧に残ったままでも、参加し直せる。
  describe("after the host took the member out", () => {
    /** The guest joined on a device that is gone, and the host took it out. */
    const removedGuest = async (world: FakeSharingWorld) => {
      const { roomId, secret } = await hostedRoom(world);
      const joined = renderPanel({ world, uid: "guest", invite: secret });
      await screen.findByTestId("sharing-join-preview");
      type(/ニックネーム/, "げすと");
      click("参加する");
      await screen.findByTestId("sharing-attach-room");
      joined.unmount();
      await removeMember(
        {
          server: world.serverFor("host"),
          uid: "host",
          now: Date.now,
          random: countingRandom(),
        },
        roomId,
        "guest",
      );
      expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);
      expect(world.users.get("guest")?.joinedRoomIds).toEqual([roomId]);
      return { roomId, secret };
    };

    it("offers to drop the room from the account's list, and corrects only the list", async () => {
      const world = createFakeSharingWorld();
      const { roomId } = await removedGuest(world);
      renderPanel({ world, uid: "guest" });
      await screen.findByTestId("sharing-account-room");
      click("開く");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "この共有ルームのメンバーではなくなっています",
      );
      expect(screen.getByTestId("sharing-room-not-in-room")).toHaveTextContent(
        "一覧から消すには、「一覧から外す」を押してください。",
      );
      const before = world.calls.length;
      click("一覧から外す");
      expect(screen.getByRole("group", { name: "確認" })).toHaveTextContent(
        "この共有ルームを、このアカウントの共有ルームの一覧から外します。",
      );
      click("一覧から外す");
      await waitFor(() =>
        expect(world.users.get("guest")?.joinedRoomIds).toEqual([]),
      );
      // Nothing of the room is written: the account is not in it.
      expect(
        world.calls.slice(before).filter((call) => call === "guest leaveRoom"),
      ).toEqual([]);
      expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);
      await waitFor(() =>
        expect(screen.queryByTestId("sharing-account-room")).toBeNull(),
      );
    });

    it("asks for a nickname and joins again when the invite is opened, with the room still in the list", async () => {
      const world = createFakeSharingWorld();
      const { roomId, secret } = await removedGuest(world);
      renderPanel({ world, uid: "guest", invite: secret });
      const preview = await screen.findByTestId("sharing-join-preview");
      expect(preview).not.toHaveTextContent("既に参加しています");
      type(/ニックネーム/, "げすと");
      click("参加する");
      await screen.findByTestId("sharing-attach-room");
      expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
      expect(world.users.get("guest")?.joinedRoomIds).toEqual([roomId]);
    });

    // 全拒否のrulesの間（緊急停止）は、memberのままなので、「一覧から外す」を案内しない。
    it("does not offer to drop the room while the server lets nothing through", async () => {
      const world = createFakeSharingWorld();
      const { roomId, secret } = await hostedRoom(world);
      const joined = renderPanel({ world, uid: "guest", invite: secret });
      await screen.findByTestId("sharing-join-preview");
      type(/ニックネーム/, "げすと");
      click("参加する");
      await screen.findByTestId("sharing-attach-room");
      joined.unmount();

      renderPanel({ world, uid: "guest" });
      await screen.findByTestId("sharing-account-room");
      world.down = () => new SharingServerError("not_authorized");
      click("開く");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "共有の受付を、運用側で止めています",
      );
      expect(screen.queryByTestId("sharing-room-not-in-room")).toBeNull();
      expect(screen.queryByRole("button", { name: "一覧から外す" })).toBeNull();
      expect(world.users.get("guest")?.joinedRoomIds).toEqual([roomId]);
    });
  });
});

// M5（plan 9.3 No. 7、No. 8）。
describe("the host stops the invite and takes a member out", () => {
  /** The host's room screen, with one more member in the room. */
  const hostWithGuest = async (world: FakeSharingWorld) => {
    const view = renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(2) },
      intent: { eventName: EVENT },
    });
    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    await screen.findByTestId("sharing-invite-url");
    const [link] = view.device.links();
    const roomId = link!.roomId;
    const room = world.rooms.get(roomId)!;
    world.rooms.set(roomId, {
      ...room,
      memberUids: [...room.memberUids, "guest"],
    });
    world.members.get(roomId)!.set("guest", {
      uid: "guest",
      nickname: "げすと",
      color: "c2",
      role: "member",
      addedItemIds: [],
      joinedAt: 2,
    });
    click("戻る");
    click("共有ルームを開く");
    await screen.findByText("げすと");
    await screen.findByTestId("sharing-invite-url");
    return { ...view, roomId };
  };

  it("stops the invite after a confirmation, without making a new one", async () => {
    const world = createFakeSharingWorld();
    const { roomId } = await hostWithGuest(world);
    click("招待を止める");
    const confirm = screen.getByRole("group", { name: "招待を止める確認" });
    expect(confirm).toHaveTextContent(
      "新しい人は参加できなくなります。今の参加者は、そのまま共有を続けられます。",
    );
    fireEvent.click(within(confirm).getByRole("button", { name: "やめる" }));
    expect(world.invites.size).toBe(1);
    expect(screen.getByRole("button", { name: "招待を止める" })).toHaveFocus();

    click("招待を止める");
    fireEvent.click(
      within(screen.getByRole("group", { name: "招待を止める確認" })).getByRole(
        "button",
        { name: "止める" },
      ),
    );
    expect(await screen.findByTestId("sharing-invite-none")).toHaveTextContent(
      "使える招待がありません。新しい人は参加できません。",
    );
    expect(world.invites.size).toBe(0);
    expect(screen.queryByTestId("sharing-invite-url")).toBeNull();
    expect(screen.queryByRole("button", { name: "招待を止める" })).toBeNull();
    // The members stay, and a new invite can be made.
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
    // As after any button that gives way to its result, the focus is on the
    // panel's heading, inside the dialog.
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "共有" })).toHaveFocus(),
    );
    fireEvent.click(screen.getByRole("button", { name: "招待を作る" }));
    await screen.findByTestId("sharing-invite-url");
    expect(world.invites.size).toBe(1);
  });

  it("takes a member out after a confirmation, and says what to do about the invite", async () => {
    const world = createFakeSharingWorld();
    const { roomId } = await hostWithGuest(world);
    // Only the other member has the button.
    const own = screen
      .getAllByTestId("sharing-room-member")
      .find((entry) => entry.textContent?.includes("ほすと"));
    expect(within(own!).queryByRole("button")).toBeNull();
    const ask = screen.getByRole("button", { name: "げすとさんを外す" });
    fireEvent.click(ask);
    const confirm = screen.getByRole("group", { name: "参加者を外す確認" });
    expect(confirm).toHaveTextContent(
      "「げすと」さんを、この共有から外します。",
    );
    expect(confirm).toHaveTextContent(
      "その人の端末のイベントはそのまま残ります。",
    );
    const cancel = within(confirm).getByRole("button", { name: "やめる" });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host", "guest"]);
    expect(
      screen.getByRole("button", { name: "げすとさんを外す" }),
    ).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "げすとさんを外す" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "参加者を外す確認" })).getByRole(
        "button",
        { name: "外す" },
      ),
    );
    const note = await screen.findByTestId("sharing-member-removed");
    expect(note).toHaveTextContent("参加者を外しました。");
    expect(note).toHaveTextContent(
      "招待のURLやQRコードを持っていると、それを使ってもう一度参加できます。",
    );
    expect(note).toHaveTextContent("「招待を作り直す」");
    expect(note).toHaveTextContent("「招待を止める」");
    await waitFor(() => expect(note).toHaveFocus());
    expect(world.rooms.get(roomId)?.memberUids).toEqual(["host"]);
    expect(world.members.get(roomId)?.has("guest")).toBe(false);
    await waitFor(() =>
      expect(screen.getAllByTestId("sharing-room-member")).toHaveLength(1),
    );
    expect(screen.getByTestId("sharing-room-detail")).toHaveTextContent(
      "1人（上限5人）",
    );
    // The invite is not touched by the removal itself.
    expect(world.invites.size).toBe(1);
  });

  // SHR-TAKE-024、SHR-DEC-190：外す人に、引き継がれていない残りがあれば、件数を確認に足す。
  it("says before taking a member out what of the member's lists nobody took over", async () => {
    const world = createFakeSharingWorld();
    const { device } = await hostWithGuest(world);
    let count = 3;
    device.bridge.remainingOf = (_room, memberUid, dayKey) =>
      memberUid === "guest" && count > 0
        ? untaken(memberUid, dayKey, count)
        : null;
    const ask = () =>
      fireEvent.click(screen.getByRole("button", { name: "げすとさんを外す" }));
    const confirm = () =>
      screen.getByRole("group", { name: "参加者を外す確認" });

    ask();
    expect(confirm()).toHaveTextContent(
      "「げすと」さんを、この共有から外します。",
    );
    expect(
      within(confirm()).getByTestId("sharing-confirm-note"),
    ).toHaveTextContent(
      "「げすと」さんの残りのうち、引き継がれていないものが3件あります（1日目）。外すと、ほかの参加者は、この残りを引き継げなくなります。",
    );
    const cancel = within(confirm()).getByRole("button", { name: "やめる" });
    expect(cancel).toHaveFocus();
    expect(cancel).toHaveAccessibleDescription(
      /よろしいですか？ 「げすと」さんの残り/,
    );
    fireEvent.click(cancel);

    // Nothing left, or not known: the question is as it was.
    count = 0;
    ask();
    expect(within(confirm()).queryByTestId("sharing-confirm-note")).toBeNull();
  });

  it("offers neither to a member", async () => {
    const world = createFakeSharingWorld();
    const { secret } = await hostedRoom(world);
    renderPanel({ world, uid: "guest", invite: secret });
    await screen.findByTestId("sharing-join-preview");
    type(/ニックネーム/, "げすと");
    click("参加する");
    await screen.findByTestId("sharing-attach-room");
    click(`新しいイベント「${EVENT}」として取り込む`);
    await screen.findByTestId("sharing-room-detail");
    await screen.findByText("共有中です。");
    expect(screen.getAllByTestId("sharing-room-member")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /さんを外す$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "招待を止める" })).toBeNull();
  });

  it("has no violation while it asks about the invite and about a member", async () => {
    const world = createFakeSharingWorld();
    await hostWithGuest(world);
    const violations = async () => {
      const result = await axe.run(document.body, {
        resultTypes: ["violations"],
        rules: { "color-contrast": { enabled: false } },
      });
      return result.violations
        .filter(({ impact }) =>
          ["moderate", "serious", "critical"].includes(impact ?? ""),
        )
        .map(({ id, nodes }) => ({
          id,
          targets: nodes.map(({ target }) => target.join(" ")),
        }));
    };
    click("招待を止める");
    expect(await violations()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
    fireEvent.click(screen.getByRole("button", { name: "げすとさんを外す" }));
    expect(await violations()).toEqual([]);
  });
});

// 画面が切り替わると、focusのあったbuttonが消える。focusがdialogの外（ページ）へ落ちると、
// Escが効かず、読み上げも止まる。
describe("where the focus goes when the panel changes what it shows", () => {
  /** A click the way a keyboard makes one: the button has the focus first. */
  const press = (
    name: string | RegExp,
    within_: HTMLElement = document.body,
  ) => {
    const button = within(within_).getByRole("button", { name });
    act(() => button.focus());
    fireEvent.click(button);
  };
  const heading = () => screen.getByRole("heading", { name: "共有", level: 2 });

  it("goes to the heading when one screen gives way to the next", async () => {
    const world = createFakeSharingWorld();
    renderPanel({ world, uid: "host", eventLists: { [EVENT]: items(2) } });
    await waitFor(() => expect(heading()).toHaveFocus());

    // 前の画面をscrollしていても、次の画面は先頭から見せる。
    const contents = heading().nextElementSibling as HTMLElement;
    contents.scrollTop = 300;
    press("共有を始める");
    await screen.findByTestId("sharing-create-room");
    await waitFor(() => expect(heading()).toHaveFocus());
    expect(contents.scrollTop).toBe(0);

    type(/ニックネーム/, "ほすと");
    press("共有を始める");
    await screen.findByTestId("sharing-invite-url");
    await waitFor(() => expect(heading()).toHaveFocus());

    press("戻る");
    await screen.findByTestId("sharing-room-link");
    await waitFor(() => expect(heading()).toHaveFocus());
    // dialogの中にあるので、Escが届く。
    expect(screen.getByRole("dialog", { name: "共有" })).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it("does not take the focus from a field the user is in", async () => {
    const world = createFakeSharingWorld();
    renderPanel({ world, uid: "host", eventLists: { [EVENT]: items(2) } });
    const field = await screen.findByLabelText("招待のURL");
    act(() => field.focus());
    // 一覧の読み込みが終わって、画面の内容が変わる。
    await screen.findByText("共有中のイベントはありません。");
    await act(async () => {});
    expect(field).toHaveFocus();
  });

  it("goes to a question when it opens, and back to the button that asked when it is called off", async () => {
    const world = createFakeSharingWorld();
    renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(1) },
      intent: { eventName: EVENT },
    });
    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    await screen.findByTestId("sharing-invite-url");

    press("共有を終了する");
    // 何も変えない答えにfocusを置く。質問は、そのbuttonの説明として読まれる。
    const question = screen.getByRole("group", { name: "確認" });
    const no = within(question).getByRole("button", { name: "やめる" });
    expect(no).toHaveFocus();
    expect(no).toHaveAccessibleDescription(/共有を終了します。/);
    expect(question).toHaveAccessibleDescription(/共有を終了します。/);
    press("やめる", question);
    expect(
      screen.getByRole("button", { name: "共有を終了する" }),
    ).toHaveFocus();

    press("招待を作り直す");
    const invite = screen.getByRole("group", { name: "招待の作り直しの確認" });
    expect(
      within(invite).getByRole("button", { name: "やめる" }),
    ).toHaveFocus();
    press("やめる", invite);
    expect(
      screen.getByRole("button", { name: "招待を作り直す" }),
    ).toHaveFocus();

    // 答えた後は、次の画面の見出しへ移る。
    press("共有を終了する");
    press("終了する", screen.getByRole("group", { name: "確認" }));
    await screen.findByText("共有中のイベントはありません。");
    await waitFor(() => expect(heading()).toHaveFocus());
  });
});

// 読み上げに使われる名前・役割・構造を、axeの規則で検査する（中程度以上の違反が0件）。
// 色の対比は、jsdomでは計算できないので対象外。実際の読み上げは、手動の確認で確かめる。
describe("what a screen reader is given on each screen", () => {
  const violations = async () => {
    const result = await axe.run(document.body, {
      resultTypes: ["violations"],
      rules: { "color-contrast": { enabled: false } },
    });
    return result.violations
      .filter(({ impact }) =>
        ["moderate", "serious", "critical"].includes(impact ?? ""),
      )
      .map(({ id, nodes }) => ({
        id,
        targets: nodes.map(({ target }) => target.join(" ")),
      }));
  };

  it("has no violation before a login and on the list after it", async () => {
    const world = createFakeSharingWorld();
    const signedOut = renderPanel({ world, uid: null });
    await screen.findByRole("button", { name: "Googleでログイン" });
    expect(await violations()).toEqual([]);
    signedOut.unmount();

    renderPanel({ world, uid: "host", eventLists: { [EVENT]: items(2) } });
    await screen.findByText("共有中のイベントはありません。");
    expect(await violations()).toEqual([]);
  });

  it("has no violation while a room is created, shown, and asked about", async () => {
    const world = createFakeSharingWorld();
    renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(2) },
      intent: { eventName: EVENT },
    });
    await screen.findByTestId("sharing-create-room");
    expect(await violations()).toEqual([]);

    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    await screen.findByTestId("sharing-invite-qr");
    await screen.findByText("共有中です。");
    expect(await violations()).toEqual([]);
    // 参加者の一覧は、listとして読まれる。
    const members = screen.getByRole("list", { name: "参加者" });
    expect(within(members).getAllByRole("listitem")).toHaveLength(1);
    // 招待のQRは、名前のある画像として読まれる。
    expect(screen.getByRole("img", { name: "招待のQRコード" })).toBeVisible();

    click("共有を終了する");
    screen.getByRole("group", { name: "確認" });
    expect(await violations()).toEqual([]);
  });

  it("has no violation on the join preview, on taking a room in, and on a refused invite", async () => {
    const world = createFakeSharingWorld();
    const { secret } = await hostedRoom(world);
    const guest = renderPanel({ world, uid: "guest", invite: secret });
    await screen.findByTestId("sharing-join-preview");
    expect(await violations()).toEqual([]);

    type(/ニックネーム/, "げすと");
    click("参加する");
    await screen.findByTestId("sharing-attach-room");
    expect(await violations()).toEqual([]);
    guest.unmount();

    renderPanel({
      world,
      uid: "other",
      invite: "0123456789abcdefghijklmnopqrstuv",
    });
    // 断られた理由は、すぐに読み上げられる（alert）。
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "この招待は無効です",
    );
    expect(await violations()).toEqual([]);
  });
});

describe("a room view without a login", () => {
  it("asks for a login and still lets the device forget the room", async () => {
    const world = createFakeSharingWorld();
    const view = renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(1) },
      intent: { eventName: EVENT },
    });
    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    await screen.findByTestId("sharing-invite-url");
    const calls = world.calls.length;
    act(() => view.fake.set({ auth: { status: "signed-out" } }));
    expect(screen.getByTestId("sharing-room-detail")).toHaveTextContent(
      "サーバーの状態を確かめるには、ログインしてください。",
    );
    expect(screen.queryByTestId("sharing-invite-url")).toBeNull();
    click("この端末の結び付けを外す");
    click("結び付けを外す");
    await waitFor(() => expect(view.device.links()).toEqual([]));
    expect(world.calls.length).toBe(calls);
  });
});

// 2026-12-14の決定（実行計画9.3のNo. 9）：担当でないtabでは、共有ルームの画面は
// 見られるが、この端末の結び付けは外せない。
describe("a room view in a tab that is not in charge of sharing", () => {
  const unlinkButton = () =>
    screen.getByRole("button", { name: "この端末の結び付けを外す" });

  it("opens from the event's entry, says which tab is in charge, and does not let the device forget the room", async () => {
    const world = createFakeSharingWorld();
    const view = renderPanel({
      world,
      uid: null,
      role: "follower",
      eventLists: { [EVENT]: items(1) },
      intent: { eventName: EVENT },
    });
    await act(async () => {
      await view.device.bridge.saveRoomLink({
        roomId: "room-of-another-tab",
        eventName: EVENT,
        uid: "host",
        role: "host",
      });
    });
    const detail = await screen.findByTestId("sharing-room-detail");
    expect(detail).toHaveTextContent(`「${EVENT}」の共有`);
    expect(screen.getByTestId("sharing-room-other-tab")).toHaveTextContent(
      "別のタブが共有を担当しています。",
    );
    // この理由が、ログインを求める文の代わりに出る。
    expect(detail).not.toHaveTextContent("ログインしてください");
    expect(unlinkButton()).toBeDisabled();
    expect(unlinkButton()).toHaveAccessibleDescription(
      /別のタブが共有を担当しています。/,
    );
    fireEvent.click(unlinkButton());
    expect(screen.queryByRole("group", { name: "確認" })).toBeNull();
    expect(view.device.bridge.removeRoom).not.toHaveBeenCalled();
    expect(view.device.links()).toHaveLength(1);
    expect(world.calls).toEqual([]);
    // 画面から戻ることはできる。
    click("戻る");
    expect(await screen.findByText("共有中のイベント")).toBeVisible();
  });

  it("stops reading the server and withdraws an open question when the role moves to another tab, and works again when it returns", async () => {
    const world = createFakeSharingWorld();
    const view = renderPanel({
      world,
      uid: "host",
      eventLists: { [EVENT]: items(1) },
      intent: { eventName: EVENT },
    });
    type(/ニックネーム/, "ほすと");
    click("共有を始める");
    await screen.findByTestId("sharing-invite-url");
    click("この端末の結び付けを外す");
    expect(screen.getByRole("group", { name: "確認" })).toBeVisible();
    const calls = world.calls.length;

    // 別のtabが担当を取った（招待をそのtabで開いた、など）。loginは残っている。
    act(() =>
      view.device.setLock({
        role: "follower",
        takenOver: false,
        movedAway: true,
      }),
    );
    expect(screen.queryByRole("group", { name: "確認" })).toBeNull();
    expect(screen.getByTestId("sharing-room-other-tab")).toHaveTextContent(
      "別のタブが共有を担当しています。",
    );
    expect(unlinkButton()).toBeDisabled();
    // サーバーから読んだ内容と、サーバーを変える操作は出さない。
    expect(screen.queryByTestId("sharing-invite-url")).toBeNull();
    expect(screen.queryByRole("button", { name: "共有を終了する" })).toBeNull();
    expect(view.device.bridge.removeRoom).not.toHaveBeenCalled();
    expect(view.device.links()).toHaveLength(1);
    expect(world.calls.length).toBe(calls);

    // 担当が戻ると、読み直して、操作できる。
    act(() => view.device.setLock({ role: "owner", takenOver: true }));
    await screen.findByTestId("sharing-invite-url");
    expect(screen.queryByTestId("sharing-room-other-tab")).toBeNull();
    expect(unlinkButton()).toBeEnabled();
    // 取り下げた確認は、戻らない。
    expect(screen.queryByRole("group", { name: "確認" })).toBeNull();
  });
});

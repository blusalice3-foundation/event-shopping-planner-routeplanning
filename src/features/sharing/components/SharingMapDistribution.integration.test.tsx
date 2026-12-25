/**
 * Maps in the screens that start a room and take one in (M4b): what the host
 * is told before a room is created, and the question before the maps of a
 * room replace maps of the same name on this device. The server is the
 * in-memory fake and the room operations are the real ones. Only the packing
 * of a map is a fake, so that a test decides which map is too large.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import axe from "axe-core";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import {
  countingRandom,
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import {
  fakeRoomActions,
  fakeSharingClient,
  shoppingItem,
} from "../../../test/sharingFakes";
import { idleSharingSyncBridge } from "../../../test/sharingFixtures";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import type {
  SharingBridge,
  SharingBridgeState,
} from "../bridge/sharingBridge";
import { createSharingRoomActions } from "../data/sharingRoomActions";
import { MapCodecError, type MapCodec } from "../domain/mapCodec";
import {
  MAP_LIMITS,
  MAP_SHARE_PROBLEM_TEXT,
  type SharedEventSource,
} from "../domain/sharedMap";
import {
  useSharingSession,
  type SharedContentPreparation,
  type SharingRoomActions,
  type SharingSession,
} from "../hooks/useSharingSession";
import type { RoomLinkRecord, SharingRuntimeState } from "../types";
import { SharingServerError } from "../domain/serverErrors";
import CreateRoomDialog from "./CreateRoomDialog";
import { AttachRoomView } from "./JoinRoomDialog";
import SharingPanel from "./SharingPanel";

const EVENT = "夏の即売会";
/** The event of the member's device that holds the same items. */
const LOCAL = "手元の即売会";
const DAY = "1日目";
const MAP1 = "1日目マップ";
const MAP2 = "2日目マップ";
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
];
const ITEM_IDS = ITEMS.map((item) => item.id);
const borders = { top: null, right: null, bottom: null, left: null };

/** A small map with one block; `mark` makes two maps differ in content. */
const dayMap = (mark = "入口"): DayMapData => ({
  maxRow: 4,
  maxCol: 4,
  cells: [1, 2, 3].map((col) => ({
    row: 2,
    col,
    value: col === 1 ? mark : col - 1,
    backgroundColor: null,
    borders,
  })),
  mergedCells: [],
  blocks: [
    {
      name: "あ",
      startRow: 2,
      startCol: 1,
      endRow: 2,
      endCol: 3,
      numberCells: [
        { row: 2, col: 2, value: 1 },
        { row: 2, col: 3, value: 2 },
      ],
    },
  ],
});
const hall = (id: string, name: string): HallDefinition => ({
  id,
  name,
  vertices: [],
  blockNames: ["あ"],
});

/** The maps and halls of an event as the application hands them over. */
const sourceOf = (
  maps: Record<string, DayMapData> = {},
  hallDefinitions: Record<string, HallDefinition[]> = {},
): SharedEventSource => ({
  items: ITEMS,
  maps,
  hallDefinitions,
  consistency: undefined,
  executeModeItems: {},
});

const PACKED_BYTES = 2 * 1024;

/**
 * Packs without compressing: every map comes out 2 KB, and a map named in
 * `tooLarge` is refused as the real codec refuses a map a room cannot hold.
 */
function fakeCodec(tooLarge: readonly DayMapData[] = []): MapCodec {
  let count = 0;
  return {
    digest: () => Promise.reject(new Error("digest was not expected here")),
    pack(map) {
      if (tooLarge.includes(map))
        return Promise.reject(new MapCodecError("too-large"));
      count += 1;
      return Promise.resolve({
        contentHash: count.toString(16).padStart(64, "0"),
        expandedBytes: 4 * PACKED_BYTES,
        compressedBytes: PACKED_BYTES,
        parts: [new Uint8Array(PACKED_BYTES).fill(count)],
      });
    },
    unpack: () => Promise.reject(new Error("unpack was not expected here")),
  };
}

const random = countingRandom();

/**
 * One signed-in device: the bridge that keeps its room links, and the real
 * room operations on the fake server. `actions` replaces the operations with
 * the test's own.
 */
function fakeDevice(
  world: FakeSharingWorld,
  uid: string,
  options: { codec?: MapCodec; actions?: SharingRoomActions } = {},
) {
  let runtime: SharingRuntimeState = {
    database: "ready",
    databaseMessage: null,
    lock: { role: "owner", takenOver: false },
    links: [],
    replicaItemIds: {},
  };
  let state: SharingBridgeState;
  const listeners = new Set<() => void>();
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
    refresh: vi.fn(() => Promise.resolve()),
    takeOverLock: vi.fn(),
    saveRoomLink: vi.fn((input) => {
      const record: RoomLinkRecord = {
        schemaVersion: 1,
        uid: null,
        role: null,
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
      return Promise.resolve(record);
    }),
    putReplicas: vi.fn(() => Promise.resolve()),
    listOutbox: vi.fn(() => Promise.resolve([])),
    removeRoom: vi.fn(() => Promise.resolve()),
  };
  const real = createSharingRoomActions({
    session: () => ({ uid, server: world.serverFor(uid) }),
    store: {
      links: () => runtime.links,
      saveRoomLink: bridge.saveRoomLink,
      putReplicas: bridge.putReplicas,
      removeRoom: bridge.removeRoom,
    },
    now: Date.now,
    random,
    codec: options.codec ?? fakeCodec(),
  });
  // The real operations, with a record of how the screens called them.
  const prepare = vi.fn(real.prepareSharedContent);
  const create = vi.fn(real.createRoom);
  const attach = vi.fn(real.attachRoom);
  const actions: SharingRoomActions = options.actions ?? {
    ...real,
    prepareSharedContent: prepare,
    createRoom: create,
    attachRoom: attach,
  };
  const { client } = fakeSharingClient({
    connection: "ready",
    auth: { status: "signed-in", uid },
  });
  return {
    bridge,
    client,
    actions,
    real,
    prepare,
    create,
    attach,
    links: () => runtime.links,
  };
}
type FakeDevice = ReturnType<typeof fakeDevice>;

const NO_EVENTS = {};

/** Gives a screen the session the sharing panel would give it. */
function WithSession({
  device,
  children,
}: {
  device: FakeDevice;
  children: (session: SharingSession) => React.ReactNode;
}) {
  const session = useSharingSession(NO_EVENTS, {
    bridge: device.bridge,
    client: device.client,
    actions: device.actions,
  });
  // The dialog of the sharing panel gives its screens a landmark.
  return <main>{children(session)}</main>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

// 読み上げに使われる名前・役割・構造を、axeの規則で検査する（中程度以上の違反が0件）。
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

const itemTexts = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((entry) => entry.textContent);

describe("the maps of a room that is about to be created", () => {
  function renderCreate(
    device: FakeDevice,
    mapSource: SharedEventSource | null,
  ) {
    const onCreated = vi.fn<(roomId: string) => void>();
    const onCancel = vi.fn();
    render(
      <WithSession device={device}>
        {(session) => (
          <CreateRoomDialog
            eventName={EVENT}
            items={ITEMS}
            mapSource={mapSource}
            session={session}
            onCreated={onCreated}
            onCancel={onCancel}
          />
        )}
      </WithSession>,
    );
    return { onCreated, onCancel };
  }
  const section = () => screen.getByTestId("sharing-create-maps");
  /** Shown once the maps are packed. */
  const packed = (text: string | RegExp) => within(section()).findByText(text);
  const start = (nickname = "ほすと") => {
    fireEvent.change(screen.getByLabelText(/ニックネーム/), {
      target: { value: nickname },
    });
    fireEvent.click(screen.getByRole("button", { name: "共有を始める" }));
  };

  // 作成前に、配る地図を表示する。この時点では、サーバーへ何も送らない。
  it("lists the maps that will be distributed, before anything is sent", async () => {
    const world = createFakeSharingWorld();
    const host = fakeDevice(world, "host");
    renderCreate(
      host,
      sourceOf(
        { [MAP2]: dayMap("出口"), [MAP1]: dayMap() },
        { [MAP1]: [hall("hall-east", "東"), hall("hall-west", "西")] },
      ),
    );
    expect(section()).toHaveAccessibleName("地図とホール");
    expect(within(section()).getByRole("status")).toHaveTextContent(
      "地図を準備しています…",
    );

    await packed(/次の地図と、そのブロックとホールの定義、日ごとの設定/);
    expect(section()).toHaveTextContent("参加者全員へ配られます。");
    // The map a day of the event uses comes first.
    expect(itemTexts(within(section()).getByRole("list"))).toEqual([
      `${MAP1}（ホール2件、約2 KB）`,
      `${MAP2}（ホール0件、約2 KB）`,
    ]);
    expect(within(section()).queryByRole("alert")).toBeNull();
    expect(within(section()).queryByRole("status")).toBeNull();
    expect(world.calls).toEqual([]);
    expect(await violations()).toEqual([]);
  });

  // 配れない地図は、理由を付けて表示する。その地図なしで共有を始められる。
  it("lists a map that cannot be distributed with the reason, and creates the room without it", async () => {
    const world = createFakeSharingWorld();
    const long = "長".repeat(MAP_LIMITS.mapKeyMax + 1);
    const huge = dayMap("巨大");
    const host = fakeDevice(world, "host", { codec: fakeCodec([huge]) });
    const { onCreated } = renderCreate(
      host,
      sourceOf({ [MAP1]: dayMap(), [MAP2]: huge, [long]: dayMap("長") }),
    );

    const excluded = await within(section()).findByRole("alert");
    expect(excluded).toHaveTextContent(
      "次の地図は配りません。このまま、これらの地図なしで共有を始められます。",
    );
    const reasons = itemTexts(within(excluded).getByRole("list"));
    expect(reasons).toHaveLength(2);
    expect(reasons).toContain(`${long}: 地図の名前が40文字を超えています`);
    expect(reasons).toContain(`${MAP2}: ${MAP_SHARE_PROBLEM_TEXT.size}`);
    expect(MAP_SHARE_PROBLEM_TEXT.size).toMatch(/^地図が大きすぎます/);
    // Only the map that fits is among those to distribute.
    const [sent] = within(section()).getAllByRole("list");
    expect(itemTexts(sent)).toEqual([`${MAP1}（ホール0件、約2 KB）`]);
    expect(await violations()).toEqual([]);

    start();
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    const [roomId] = onCreated.mock.calls[0];
    expect(world.rooms.get(roomId)).toMatchObject({ status: "open" });
    expect(
      [...(world.maps.get(roomId)?.values() ?? [])].map(
        (entry) => entry.catalog.mapKey,
      ),
    ).toEqual([MAP1]);
  });

  it("says so when every map of the event is left out", async () => {
    const world = createFakeSharingWorld();
    const huge = dayMap("巨大");
    const host = fakeDevice(world, "host", { codec: fakeCodec([huge]) });
    renderCreate(host, sourceOf({ [MAP1]: huge }));
    await packed(/配る地図はありません。/);
    expect(within(section()).getByRole("alert")).toHaveTextContent(
      `${MAP1}: ${MAP_SHARE_PROBLEM_TEXT.size}`,
    );
  });

  // 作成のときに、表示した内容（準備した地図と日ごとの設定）をそのまま渡す。
  it("hands the prepared maps and settings to the creation", async () => {
    const world = createFakeSharingWorld();
    const host = fakeDevice(world, "host");
    const source = sourceOf(
      { [MAP1]: dayMap(), [MAP2]: dayMap("出口") },
      { [MAP1]: [hall("hall-east", "東")] },
    );
    const { onCreated } = renderCreate(host, source);
    await packed(/次の地図と/);
    expect(host.prepare).toHaveBeenCalledTimes(1);
    expect(host.prepare).toHaveBeenCalledWith(source);

    start();
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    const prepared = (await host.prepare.mock.results[0]
      .value) as SharedContentPreparation;
    expect(host.create).toHaveBeenCalledTimes(1);
    const [input] = host.create.mock.calls[0];
    expect(input).toMatchObject({ eventName: EVENT, nickname: "ほすと" });
    expect(input.items).toBe(ITEMS);
    expect(input.shared).toBe(prepared.content);
    expect(prepared.content.maps.map((map) => map.mapKey)).toEqual([
      MAP1,
      MAP2,
    ]);

    // The room is open with both maps, the halls and the settings of the day.
    const [roomId] = onCreated.mock.calls[0];
    const room = world.rooms.get(roomId);
    expect(room).toMatchObject({ status: "open", itemCount: ITEMS.length });
    expect(room?.mapIds).toHaveLength(2);
    const held = [...(world.maps.get(roomId)?.values() ?? [])];
    expect(held.map((entry) => entry.catalog.mapKey)).toEqual([MAP1, MAP2]);
    expect(held[0].catalog.halls.map((entry) => entry.id)).toEqual([
      "hall-east",
    ]);
    expect(world.layouts.get(roomId)?.days).toEqual({
      [DAY]: { selectedMapKey: MAP1, simpleHalls: [], assignments: {} },
    });
    expect(host.links()).toEqual([
      expect.objectContaining({ roomId, eventName: EVENT, role: "host" }),
    ]);
  });

  // 地図が無いイベントでも、共有を始められる。
  it("creates a room for an event whose maps the screen was not given", async () => {
    const world = createFakeSharingWorld();
    const host = fakeDevice(world, "host");
    const { onCreated } = renderCreate(host, null);
    await packed(/配る地図はありません。/);
    expect(within(section()).queryByRole("list")).toBeNull();
    expect(within(section()).queryByRole("alert")).toBeNull();
    expect(host.prepare).not.toHaveBeenCalled();

    start();
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    const [roomId] = onCreated.mock.calls[0];
    expect(host.create.mock.calls[0][0].shared).toBeUndefined();
    expect(world.rooms.get(roomId)).toMatchObject({
      status: "open",
      itemCount: ITEMS.length,
      mapIds: [],
    });
    expect(world.maps.get(roomId)?.size ?? 0).toBe(0);
  });

  it("creates a room for an event without maps, with the settings of its days", async () => {
    const world = createFakeSharingWorld();
    const host = fakeDevice(world, "host");
    const { onCreated } = renderCreate(host, sourceOf());
    await packed(
      "配る地図はありません。日ごとの設定（簡易ホール、ホールへの割り当て）は、参加者全員へ配られます。",
    );
    expect(within(section()).queryByRole("alert")).toBeNull();

    start();
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    const [roomId] = onCreated.mock.calls[0];
    expect(host.create.mock.calls[0][0].shared).toEqual({
      maps: [],
      layout: {
        [DAY]: { selectedMapKey: null, simpleHalls: [], assignments: {} },
      },
    });
    expect(world.rooms.get(roomId)).toMatchObject({
      status: "open",
      mapIds: [],
    });
    expect(world.layouts.get(roomId)?.days).toEqual({
      [DAY]: { selectedMapKey: null, simpleHalls: [], assignments: {} },
    });
  });

  // 作成の途中は、品目の登録と地図の送信の進み具合を、文で表示する。
  it("tells how far the items and then the maps are while the room is created", async () => {
    const creation = deferred<{ roomId: string; invite: never }>();
    let report: Parameters<SharingRoomActions["createRoom"]>[1];
    const createRoom = vi.fn<SharingRoomActions["createRoom"]>(
      (_input, onProgress) => {
        report = onProgress;
        return creation.promise;
      },
    );
    const host = fakeDevice(createFakeSharingWorld(), "host", {
      actions: fakeRoomActions({ createRoom }),
    });
    const { onCreated } = renderCreate(host, sourceOf());
    await packed(/配る地図はありません。/);

    start();
    await waitFor(() => expect(createRoom).toHaveBeenCalledTimes(1));
    const dialog = screen.getByTestId("sharing-create-room");
    const progress = within(dialog).getByRole("status");
    expect(progress).toHaveTextContent("共有ルームを作っています…");
    expect(screen.getByRole("button", { name: "共有を始める" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "やめる" })).toBeDisabled();

    act(() => report?.(1, 3));
    expect(progress).toHaveTextContent("アイテムを登録しています… 1 / 3件");
    act(() => report?.(3, 3, { sent: 0, total: 2 }));
    expect(progress).toHaveTextContent("地図を送っています… 0 / 2枚");
    act(() => report?.(3, 3, { sent: 2, total: 2 }));
    expect(progress).toHaveTextContent("地図を送っています… 2 / 2枚");
    expect(onCreated).not.toHaveBeenCalled();

    await act(async () => {
      creation.resolve({ roomId: "room-x", invite: undefined as never });
      await creation.promise;
    });
    expect(onCreated).toHaveBeenCalledWith("room-x");
    expect(progress).toHaveTextContent("");
  });

  it("waits for the maps when the button is pressed before they are packed", async () => {
    const packing = deferred<SharedContentPreparation>();
    const content = { maps: [], layout: {} };
    const createRoom = vi.fn<SharingRoomActions["createRoom"]>(() =>
      Promise.resolve({ roomId: "room-x", invite: undefined as never }),
    );
    const host = fakeDevice(createFakeSharingWorld(), "host", {
      actions: fakeRoomActions({
        prepareSharedContent: vi.fn(() => packing.promise),
        createRoom,
      }),
    });
    const { onCreated } = renderCreate(host, sourceOf({ [MAP1]: dayMap() }));
    expect(within(section()).getByRole("status")).toHaveTextContent(
      "地図を準備しています…",
    );

    start();
    await act(async () => {});
    expect(createRoom).not.toHaveBeenCalled();

    await act(async () => {
      packing.resolve({
        content,
        maps: [],
        excluded: [],
        notes: [],
        dayCount: 0,
      });
      await packing.promise;
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("room-x"));
    expect(createRoom).toHaveBeenCalledTimes(1);
    expect(createRoom.mock.calls[0][0].shared).toBe(content);
  });

  it("says that the maps could not be prepared, and creates the room without them", async () => {
    const createRoom = vi.fn<SharingRoomActions["createRoom"]>(() =>
      Promise.resolve({ roomId: "room-x", invite: undefined as never }),
    );
    const host = fakeDevice(createFakeSharingWorld(), "host", {
      actions: fakeRoomActions({
        prepareSharedContent: vi.fn(() =>
          Promise.reject(new Error("the worker stopped")),
        ),
        createRoom,
      }),
    });
    const { onCreated } = renderCreate(host, sourceOf({ [MAP1]: dayMap() }));
    expect(await within(section()).findByRole("alert")).toHaveTextContent(
      "地図を準備できませんでした。このまま始めると、地図なしで共有を始めます（アイテムの共有は行えます）。",
    );

    start();
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("room-x"));
    expect(createRoom.mock.calls[0][0].shared).toBeUndefined();
  });

  it("shows what else is not distributed", async () => {
    const note = "「11日目」は、共有できる日の数を超えるため、共有しません。";
    const host = fakeDevice(createFakeSharingWorld(), "host", {
      actions: fakeRoomActions({
        prepareSharedContent: vi.fn(() =>
          Promise.resolve({
            content: { maps: [], layout: {} },
            maps: [],
            excluded: [],
            notes: [note],
            dayCount: 10,
          }),
        ),
      }),
    });
    renderCreate(host, sourceOf());
    expect(await within(section()).findByRole("alert")).toHaveTextContent(note);
  });
});

describe("the maps of a room that is taken in", () => {
  /** A room `host` created with `mapKeys`, which `member` has joined. */
  async function joinedRoom(
    world: FakeSharingWorld,
    mapKeys: readonly string[],
  ) {
    const host = fakeDevice(world, "host");
    const prepared = await host.real.prepareSharedContent(
      sourceOf(
        Object.fromEntries(
          mapKeys.map((key, index) => [key, dayMap(`共有${index}`)]),
        ),
      ),
    );
    const { roomId, invite } = await host.real.createRoom({
      eventName: EVENT,
      items: ITEMS,
      nickname: "ほすと",
      shared: prepared.content,
    });
    const member = fakeDevice(world, "member");
    await member.real.joinRoom(invite.inviteId, "めんばー");
    return { roomId, member };
  }

  function renderAttach(
    member: FakeDevice,
    roomId: string,
    readEventMaps?: (eventName: string) => SharedEventSource | null,
  ) {
    const onDone = vi.fn();
    const onCancel = vi.fn();
    const onCreateLocalEvent = vi.fn((name: string) => Promise.resolve(name));
    render(
      <WithSession device={member}>
        {(session) => (
          <AttachRoomView
            roomId={roomId}
            session={session}
            events={{ [LOCAL]: ITEM_IDS, ほかのイベント: ["other-1"] }}
            readEventMaps={readEventMaps}
            onCreateLocalEvent={onCreateLocalEvent}
            onDone={onDone}
            onCancel={onCancel}
          />
        )}
      </WithSession>,
    );
    return { onDone, onCancel, onCreateLocalEvent };
  }

  /** The maps of the member's events: `LOCAL` holds `mapKeys`. */
  const localMaps = (mapKeys: readonly string[]) =>
    vi.fn((eventName: string) =>
      eventName === LOCAL
        ? sourceOf(
            Object.fromEntries(mapKeys.map((key) => [key, dayMap("手元")])),
          )
        : null,
    );
  const trigger = () =>
    screen.findByRole("button", { name: `「${LOCAL}」へ結び付ける` });
  const question = () =>
    screen.queryByRole("group", { name: "地図の置き換えの確認" });

  it("shows the maps of the room before it is taken in", async () => {
    const world = createFakeSharingWorld();
    const { roomId, member } = await joinedRoom(world, [MAP1, MAP2]);
    renderAttach(member, roomId, localMaps([]));
    const view = await screen.findByTestId("sharing-attach-room");
    expect(within(view).getByTestId("sharing-attach-maps")).toHaveTextContent(
      `共有の地図は2枚です（${MAP1}、${MAP2}）。取り込みの後に、地図、ホール、日ごとの設定を受け取ります。`,
    );
    expect(view).toHaveTextContent("共有のアイテムは3件です。");
    expect(view).toHaveTextContent(`${LOCAL}（一致するアイテム 3件）`);
    // An event without an item of the room is not offered.
    expect(
      screen.queryByRole("button", { name: /ほかのイベント」へ結び付ける/ }),
    ).toBeNull();
  });

  it("says nothing of maps for a room that has none", async () => {
    const world = createFakeSharingWorld();
    const { roomId, member } = await joinedRoom(world, []);
    const readEventMaps = localMaps([MAP1]);
    const { onDone } = renderAttach(member, roomId, readEventMaps);
    await screen.findByTestId("sharing-attach-room");
    expect(screen.queryByTestId("sharing-attach-maps")).toBeNull();

    // Nothing of the device is replaced, so nothing is asked.
    fireEvent.click(await trigger());
    expect(question()).toBeNull();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(member.attach).toHaveBeenCalledTimes(1);
  });

  // 同じ名前の地図があるイベントへ結び付ける前に、置き換えを確認する。
  it("asks before the maps of the room replace maps of the same name, and attaches only after the answer", async () => {
    const world = createFakeSharingWorld();
    const { roomId, member } = await joinedRoom(world, [MAP1, MAP2]);
    const readEventMaps = localMaps([MAP1, "手元だけの地図"]);
    const { onDone } = renderAttach(member, roomId, readEventMaps);

    const button = await trigger();
    fireEvent.click(button);
    const group = screen.getByRole("group", { name: "地図の置き換えの確認" });
    expect(readEventMaps).toHaveBeenCalledWith(LOCAL);
    // Only the map both sides have is named.
    expect(group).toHaveAccessibleDescription(
      `「${LOCAL}」には、共有の地図と同じ名前の地図があります（${MAP1}）。結び付けると、これらの地図と、そのブロックとホールの定義は、共有の内容に置き換わります。元には戻せません。`,
    );
    // The answer that changes nothing has the focus.
    const no = within(group).getByRole("button", { name: "やめる" });
    expect(no).toHaveFocus();
    expect(no).toHaveAccessibleDescription(/元には戻せません。/);
    expect(button).toBeDisabled();
    expect(await violations()).toEqual([]);
    // Nothing is linked while the question is open.
    await act(async () => {});
    expect(member.attach).not.toHaveBeenCalled();
    expect(member.links()).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();

    fireEvent.click(
      within(group).getByRole("button", { name: "置き換えて結び付ける" }),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(member.attach).toHaveBeenCalledTimes(1);
    const [snapshot, eventName] = member.attach.mock.calls[0];
    expect(snapshot.room.roomId).toBe(roomId);
    expect(snapshot.mapKeys).toEqual([MAP1, MAP2]);
    expect(eventName).toBe(LOCAL);
    expect(member.links()).toEqual([
      expect.objectContaining({
        roomId,
        eventName: LOCAL,
        uid: "member",
        role: "member",
        state: "linked",
      }),
    ]);
    expect(question()).toBeNull();
  });

  it("names every map that would be replaced", async () => {
    const world = createFakeSharingWorld();
    const { roomId, member } = await joinedRoom(world, [MAP1, MAP2]);
    renderAttach(member, roomId, localMaps([MAP2, MAP1]));
    fireEvent.click(await trigger());
    expect(
      screen.getByRole("group", { name: "地図の置き換えの確認" }),
    ).toHaveAccessibleDescription(
      new RegExp(`同じ名前の地図があります（${MAP1}、${MAP2}）`),
    );
  });

  // 「やめる」では結び付けず、押したbuttonへfocusを戻す。
  it("does not attach when the answer is no, and gives the focus back to the button", async () => {
    const world = createFakeSharingWorld();
    const { roomId, member } = await joinedRoom(world, [MAP1]);
    const { onDone, onCancel } = renderAttach(
      member,
      roomId,
      localMaps([MAP1]),
    );
    const button = await trigger();
    fireEvent.click(button);
    const group = screen.getByRole("group", { name: "地図の置き換えの確認" });
    fireEvent.click(within(group).getByRole("button", { name: "やめる" }));

    expect(question()).toBeNull();
    expect(button).toBeEnabled();
    expect(button).toHaveFocus();
    await act(async () => {});
    expect(member.attach).not.toHaveBeenCalled();
    expect(member.links()).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
    // The screen stays: only the question was answered.
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByTestId("sharing-attach-room")).toBeInTheDocument();

    // The question comes again with the next press.
    fireEvent.click(button);
    expect(question()).not.toBeNull();
    expect(member.attach).not.toHaveBeenCalled();
  });

  // 「置き換えて結び付ける」の後に結び付けが失敗しても、focusを画面の外（body）に残さない
  // （実行計画5.7の「M5までから引き継ぐ確認」）。共有の画面全体で確かめる。
  it("keeps the focus inside the sharing panel when attaching fails after the question, and lets the user try again", async () => {
    const world = createFakeSharingWorld();
    const { roomId, member } = await joinedRoom(world, [MAP1]);
    member.attach.mockRejectedValueOnce(new SharingServerError("network"));
    render(
      <SharingPanel
        eventLists={{ [LOCAL]: ITEMS }}
        onClose={vi.fn()}
        readEventMaps={localMaps([MAP1])}
        dependencies={{
          bridge: member.bridge,
          client: member.client,
          actions: member.actions,
        }}
      />,
    );
    const panel = screen.getByTestId("sharing-panel");
    // The room the account joined is not linked on this device yet.
    fireEvent.click(await within(panel).findByRole("button", { name: "開く" }));
    fireEvent.click(
      await within(panel).findByRole("button", { name: "この端末へ取り込む" }),
    );
    fireEvent.click(await trigger());
    const confirm = within(
      screen.getByRole("group", { name: "地図の置き換えの確認" }),
    ).getByRole("button", { name: "置き換えて結び付ける" });
    confirm.focus();
    fireEvent.click(confirm);

    // The failure is shown, and nothing was linked.
    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      "サーバーと通信できませんでした。",
    );
    expect(member.attach).toHaveBeenCalledTimes(1);
    expect(member.links()).toEqual([]);
    expect(question()).toBeNull();
    // The button that had the focus is gone. The focus is on the panel's
    // heading: inside the dialog, where Escape and Tab go on working.
    expect(document.activeElement).not.toBe(document.body);
    expect(panel).toContainElement(document.activeElement as HTMLElement);
    expect(
      within(panel).getByRole("heading", { level: 2, name: "共有" }),
    ).toHaveFocus();

    // The same button asks again, and the second try links the room.
    const again = await trigger();
    expect(again).toBeEnabled();
    fireEvent.click(again);
    fireEvent.click(
      within(
        screen.getByRole("group", { name: "地図の置き換えの確認" }),
      ).getByRole("button", { name: "置き換えて結び付ける" }),
    );
    await waitFor(() =>
      expect(member.links()).toEqual([
        expect.objectContaining({ roomId, eventName: LOCAL, state: "linked" }),
      ]),
    );
    expect(
      await within(panel).findByTestId("sharing-room-detail"),
    ).toBeVisible();
  });

  it.each([
    ["has only maps of other names", localMaps(["手元だけの地図"])],
    ["has no map", localMaps([])],
    ["has maps the screen cannot read", vi.fn(() => null)],
  ])(
    "attaches without a question when the event %s",
    async (_case, readEventMaps) => {
      const world = createFakeSharingWorld();
      const { roomId, member } = await joinedRoom(world, [MAP1, MAP2]);
      const { onDone } = renderAttach(member, roomId, readEventMaps);
      fireEvent.click(await trigger());
      expect(readEventMaps).toHaveBeenCalledWith(LOCAL);
      expect(question()).toBeNull();
      expect(member.attach).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
      expect(question()).toBeNull();
      expect(member.links()).toEqual([
        expect.objectContaining({ roomId, eventName: LOCAL }),
      ]);
    },
  );

  it("does not ask when the room is taken in as a new event", async () => {
    const world = createFakeSharingWorld();
    const { roomId, member } = await joinedRoom(world, [MAP1]);
    const readEventMaps = localMaps([MAP1]);
    const { onDone, onCreateLocalEvent } = renderAttach(
      member,
      roomId,
      readEventMaps,
    );
    await trigger();
    fireEvent.click(
      screen.getByRole("button", {
        name: `新しいイベント「${EVENT}」として取り込む`,
      }),
    );
    expect(question()).toBeNull();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onCreateLocalEvent).toHaveBeenCalledWith(EVENT, expect.any(Array));
    expect(member.links()).toEqual([
      expect.objectContaining({ roomId, eventName: EVENT }),
    ]);
  });

  // 調査報告書 2026-12-25 の 6番：結び付け済みのルームでは、取り込みを出さない。出すと、先に
  // 新しいイベントを作り、その後の結び付けが断られて、重複したイベントだけが残っていた。
  it("offers no take-in for a room this device already holds", async () => {
    const world = createFakeSharingWorld();
    const { roomId, member } = await joinedRoom(world, [MAP1]);
    const first = renderAttach(member, roomId, localMaps([]));
    await trigger();
    fireEvent.click(
      screen.getByRole("button", {
        name: `新しいイベント「${EVENT}」として取り込む`,
      }),
    );
    await waitFor(() => expect(first.onDone).toHaveBeenCalledTimes(1));
    cleanup();

    const again = renderAttach(member, roomId, localMaps([]));
    const note = await screen.findByTestId("sharing-attach-already-linked");
    expect(note).toHaveTextContent(
      `この共有は、この端末の「${EVENT}」へ、既に取り込んでいます。`,
    );
    expect(
      screen.queryByRole("button", { name: /として取り込む$/ }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /へ結び付ける$/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "共有ルームを開く" }));
    expect(again.onDone).toHaveBeenCalledTimes(1);
    expect(again.onCreateLocalEvent).not.toHaveBeenCalled();
    expect(member.links()).toHaveLength(1);
  });
});

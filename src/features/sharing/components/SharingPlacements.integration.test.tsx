/**
 * What the screens show of the items other members hold in their execute
 * lists (SHR-DEC-034): the square marks on the rows, what a pressed mark
 * tells, and the state of the filter of the candidate list. The sync session
 * is the real one, on the fake server and a clock the test moves.
 */
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_HIDDEN_ITEM_IDS } from "../../../app/ports/MemberPlacementPort";
import {
  createFakeSharingWorld,
  type FakeSharingWorld,
} from "../../../test/sharingFakeServer";
import { shoppingItem } from "../../../test/sharingFakes";
import { idleSharingSyncBridge } from "../../../test/sharingFixtures";
import {
  SHARED_DAY,
  sharedDayHostStores,
  sharedDayMemberStores,
} from "../../../test/sharingSharedDayFixtures";
import {
  EVENT_NAME,
  ROOM_ID,
  createManualClock,
  createPlacementStores,
  createSyncDevice,
  seedRoom,
  trackDigests,
  type ManualClock,
  type SyncDevice,
} from "../../../test/sharingSyncHarness";
import type { ShoppingItem } from "../../../types/item";
import type {
  SharingBridge,
  SharingBridgeState,
} from "../bridge/sharingBridge";
import { SHARED_SEND_DELAY_MS } from "../data/sharingMapRouteSync";
import { PLACEMENT_BATCH_MS, PLACEMENT_CHECK_MS } from "../data/sharingSync";
import { MEMBER_UNCONFIRMED_MS } from "../domain/otherMemberPlacements";
import { SharingServerError } from "../domain/serverErrors";
import CellItemsPopup from "../../../components/map/CellItemsPopup";
import {
  useMapMemberPlacements,
  usePlacementFilterState,
} from "../hooks/useSharingBridgeState";
import type { SharingRuntimeState } from "../types";
import SharingPlacementMark from "./SharingPlacementMark";
import SharingPurchaseMark, { SharingMarkScope } from "./SharingPurchaseMark";

const ITEMS: ShoppingItem[] = ["a", "b", "c", "d"].map((id) =>
  shoppingItem(id),
);

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};

beforeEach(() => {
  clock = createManualClock();
  untrack = trackDigests(clock);
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS, ["member", "third", "fourth"]);
});
afterEach(() => untrack());

const host = (execute: string[] = []): SyncDevice =>
  createSyncDevice(world, clock, {
    uid: "host",
    role: "host",
    items: ITEMS,
    shared: sharedDayHostStores(execute),
    placements: createPlacementStores(),
  });
const member = (uid: string, execute: string[]): SyncDevice =>
  createSyncDevice(world, clock, {
    uid,
    role: "member",
    items: ITEMS,
    shared: sharedDayMemberStores(execute),
  });
const setExecute = (device: SyncDevice, execute: string[]): void =>
  device.save((draft) => {
    draft.executeModeItems[EVENT_NAME] = { [SHARED_DAY]: execute };
  });
const settle = (ms = 0) => act(() => clock.settle(ms));
const settleMarks = () =>
  settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);

const runtimeState = (
  role: SharingRuntimeState["lock"]["role"],
): SharingRuntimeState => ({
  database: "ready",
  databaseMessage: null,
  lock: { role, takenOver: false },
  links: [
    {
      schemaVersion: 1,
      roomId: ROOM_ID,
      eventName: EVENT_NAME,
      state: "linked",
      uid: "host",
      role: "host",
      linkedAt: 1,
      updatedAt: 1,
    },
  ],
  replicaItemIds: {},
});
const bridgeState = (
  role: SharingRuntimeState["lock"]["role"],
): SharingBridgeState => ({
  status: "running",
  runtime: runtimeState(role),
  blockedEvents: new Set(),
  staleEvents: new Set(),
});

/** The bridge of the tab in charge, answered by a device's session. */
const bridgeOf = (device: SyncDevice): SharingBridge =>
  ({
    ...idleSharingSyncBridge,
    getState: () => bridgeState("owner"),
    subscribe: () => () => {},
    getSyncState: () => device.sync.getState(),
    subscribeSync: (listener: () => void) => device.sync.subscribe(listener),
    setHideOthers: (roomId: string, hidden: boolean) =>
      device.sync.setHideOthers(roomId, hidden),
  }) as unknown as SharingBridge;

const rowMark = (itemId: string): HTMLElement | null =>
  within(screen.getByTestId(`row-${itemId}`)).queryByTestId(
    "sharing-placement-mark",
  );

describe("the marks of other members on the rows", () => {
  const draws: Record<string, number> = {};
  // A row of the list: drawn again only when its own properties change.
  const Row = React.memo(function Row({
    itemId,
    max,
  }: {
    itemId: string;
    max: number;
  }) {
    draws[itemId] = (draws[itemId] ?? 0) + 1;
    return (
      <li data-testid={`row-${itemId}`}>
        <SharingPlacementMark itemId={itemId} max={max} />
        <SharingPurchaseMark itemId={itemId} />
      </li>
    );
  });
  const renderRows = (device: SyncDevice, max = 2) =>
    render(
      <SharingMarkScope eventName={EVENT_NAME} bridge={bridgeOf(device)}>
        <ul>
          {ITEMS.map((item) => (
            <Row key={item.id} itemId={item.id} max={max} />
          ))}
        </ul>
      </SharingMarkScope>,
    );

  it("appear, change and go without drawing the rows again", async () => {
    const a = host();
    const b = member("member", ["c"]);
    await clock.settle();
    renderRows(a);
    await settleMarks();
    const before = { ...draws };

    const mark = rowMark("c");
    expect(mark).toHaveAccessibleName(
      "メンバー1さんの実行リストに入っています",
    );
    expect(mark).toHaveAttribute("data-member-uids", "member");
    expect(mark).toHaveAttribute("title", mark?.getAttribute("aria-label"));
    expect(mark).toHaveTextContent(/^メ$/);
    expect(rowMark("a")).toBeNull();

    act(() => setExecute(b, ["a"]));
    await settleMarks();
    expect(rowMark("c")).toBeNull();
    expect(rowMark("a")).not.toBeNull();
    expect(draws).toEqual(before);
  });

  it("is a square beside the round mark of the purchase record", async () => {
    const a = host();
    const b = member("member", ["c"]);
    await clock.settle();
    renderRows(a);
    act(() => b.edit("c", { purchaseStatus: "Purchased" }));
    await settleMarks();

    const row = screen.getByTestId("row-c");
    const placement = within(row).getByTestId("sharing-placement-mark");
    const purchase = within(row).getByTestId("sharing-purchase-mark");
    // The placement comes first: it is drawn to the left.
    expect(
      placement.compareDocumentPosition(purchase) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(placement.querySelector("[data-placement-state]")).toHaveClass(
      "rounded-[3px]",
    );
    expect(purchase).toHaveClass("rounded-full");
    // Still marked after the item was bought (proposal 7.2).
    expect(placement).toHaveAccessibleName(
      "メンバー1さんの実行リストに入っています",
    );
  });

  it("shows as many members as the row has room for, and the rest as a count", async () => {
    const a = host();
    member("member", ["c"]);
    member("third", ["c"]);
    member("fourth", ["c"]);
    await clock.settle();
    const wide = renderRows(a, 2);
    await settleMarks();

    let mark = rowMark("c");
    expect(mark?.querySelectorAll("[data-placement-state]")).toHaveLength(2);
    expect(mark).toHaveTextContent("+1");
    expect(mark).toHaveAccessibleName(
      "メンバー1さんの実行リストに入っています、メンバー2さんの実行リストに入っています、メンバー3さんの実行リストに入っています",
    );

    wide.unmount();
    renderRows(a, 1);
    mark = rowMark("c");
    expect(mark?.querySelectorAll("[data-placement-state]")).toHaveLength(1);
    expect(mark).toHaveTextContent("+2");
  });

  it("says in words that an item of the own execute list is held twice", async () => {
    const a = host(["c"]);
    member("member", ["c", "d"]);
    await clock.settle();
    renderRows(a);
    await settleMarks();

    expect(rowMark("c")).toHaveTextContent("重複");
    expect(rowMark("c")).toHaveAttribute("data-placement-overlap", "true");
    expect(rowMark("c")).toHaveAccessibleName(
      "メンバー1さんの実行リストにも入っています",
    );
    expect(rowMark("d")).not.toHaveTextContent("重複");

    act(() => setExecute(a, []));
    await settle();
    expect(rowMark("c")).not.toHaveTextContent("重複");
  });

  it("draws a member who was not confirmed for fifteen minutes dashed, in words too", async () => {
    const a = host();
    const b = member("member", ["c"]);
    await clock.settle();
    renderRows(a);
    await settleMarks();
    expect(
      rowMark("c")?.querySelector("[data-placement-state]"),
    ).toHaveAttribute("data-placement-state", "usual");

    b.sync.stop();
    await settle(MEMBER_UNCONFIRMED_MS + 3 * 60_000 + PLACEMENT_CHECK_MS);
    const square = rowMark("c")?.querySelector("[data-placement-state]");
    expect(square).toHaveAttribute("data-placement-state", "unconfirmed");
    expect(square).toHaveClass("border-dashed");
    expect(rowMark("c")).toHaveAccessibleName(
      "メンバー1さんの実行リストに入っています（15分以上確認できていません）",
    );
  });

  it("tells who, and when, when a mark is pressed, and gives the focus back", async () => {
    const a = host();
    member("member", ["c"]);
    await clock.settle();
    const onRowClick = vi.fn();
    render(
      <SharingMarkScope eventName={EVENT_NAME} bridge={bridgeOf(a)}>
        <div data-testid="row-c" onClick={onRowClick}>
          <SharingPlacementMark itemId="c" max={2} />
        </div>
      </SharingMarkScope>,
    );
    await settleMarks();
    const mark = rowMark("c")!;
    expect(mark).toHaveAttribute("aria-expanded", "false");
    expect(mark).toHaveAttribute("data-no-long-press");

    mark.focus();
    fireEvent.click(mark);
    // The press is the mark's own: the row is not selected or opened.
    expect(onRowClick).not.toHaveBeenCalled();
    expect(mark).toHaveAttribute("aria-expanded", "true");
    const details = screen.getByRole("dialog", { name: "他の人の実行リスト" });
    expect(details).toHaveTextContent(
      "メンバー1さんの実行リストに入っています",
    );
    expect(details).toHaveTextContent(/回る順番の最終更新 \d{2}:\d{2}/);
    expect(details).toHaveTextContent(/最後に確認できた時刻 \d{2}:\d{2}/);
    expect(details).toHaveTextContent(
      "印が付いていても、自分の実行リストへ入れられます。",
    );
    expect(
      within(details).getByRole("button", { name: "閉じる" }),
    ).toHaveFocus();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mark).toHaveFocus();
    expect(onRowClick).not.toHaveBeenCalled();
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
              <SharingPlacementMark itemId={itemId} max={2} />
            </li>
          ))}
        </ul>
      </SharingMarkScope>,
    );
    expect(screen.queryAllByTestId("sharing-placement-mark")).toHaveLength(0);
    // One listener for the whole list (the scope), none per row.
    expect(subscribeSync).toHaveBeenCalledTimes(1);
  });
});

describe("the state of the filter of the candidate list", () => {
  const stateOf = (bridge: SharingBridge, eventName: string | null) =>
    renderHook(() => usePlacementFilterState(eventName, bridge));

  it("is absent for an event that is not shared, and hides nothing", async () => {
    const a = host();
    await clock.settle();
    const { result } = stateOf(bridgeOf(a), "別のイベント");
    expect(result.current).toEqual({
      roomId: null,
      availability: "absent",
      chosen: false,
      hiddenItemIds: NO_HIDDEN_ITEM_IDS,
      hideableItemIds: NO_HIDDEN_ITEM_IDS,
    });
    expect(stateOf(bridgeOf(a), null).result.current.availability).toBe(
      "absent",
    );
  });

  it("hides what confirmed members hold once the user chose to, and only then", async () => {
    const a = host();
    const b = member("member", ["c", "d"]);
    await clock.settle();
    const { result } = stateOf(bridgeOf(a), EVENT_NAME);
    await settleMarks();
    expect(result.current).toMatchObject({
      roomId: ROOM_ID,
      availability: "ready",
      chosen: false,
    });
    // Not chosen: the very same empty set, whatever the marks are.
    expect(result.current.hiddenItemIds).toBe(NO_HIDDEN_ITEM_IDS);
    // What the button would hide is known before it is pressed.
    expect([...result.current.hideableItemIds].sort()).toEqual(["c", "d"]);

    act(() => a.sync.setHideOthers(ROOM_ID, true));
    await settle();
    expect(result.current.chosen).toBe(true);
    expect([...result.current.hiddenItemIds].sort()).toEqual(["c", "d"]);
    const hidden = result.current.hiddenItemIds;

    // Heartbeats alone change nothing of the set.
    await settle(5 * 60_000);
    expect(result.current.hiddenItemIds).toBe(hidden);

    act(() => setExecute(b, ["d"]));
    await settleMarks();
    expect([...result.current.hiddenItemIds]).toEqual(["d"]);

    act(() => a.sync.setHideOthers(ROOM_ID, false));
    await settle();
    expect(result.current.hiddenItemIds).toBe(NO_HIDDEN_ITEM_IDS);
  });

  it("no longer hides what only an unconfirmed member holds", async () => {
    const a = host();
    const b = member("member", ["c"]);
    member("third", ["d"]);
    await clock.settle();
    const { result } = stateOf(bridgeOf(a), EVENT_NAME);
    act(() => a.sync.setHideOthers(ROOM_ID, true));
    await settleMarks();
    expect([...result.current.hiddenItemIds].sort()).toEqual(["c", "d"]);

    b.sync.stop();
    await settle(MEMBER_UNCONFIRMED_MS + 3 * 60_000 + PLACEMENT_CHECK_MS);
    expect([...result.current.hiddenItemIds]).toEqual(["d"]);
  });

  it("keeps hiding the same items while this device cannot reach the server", async () => {
    const a = host();
    member("member", ["c"]);
    await clock.settle();
    const { result } = stateOf(bridgeOf(a), EVENT_NAME);
    act(() => a.sync.setHideOthers(ROOM_ID, true));
    await settleMarks();
    const hidden = result.current.hiddenItemIds;

    world.down = () => new SharingServerError("network");
    world.staleListeners();
    await settle(MEMBER_UNCONFIRMED_MS + 10 * 60_000);
    expect(result.current.availability).toBe("ready");
    expect(result.current.hiddenItemIds).toBe(hidden);
  });

  it("waits until something is known of the other members", async () => {
    world.holdListeners();
    const a = host();
    const { result } = stateOf(bridgeOf(a), EVENT_NAME);
    await settle();
    expect(result.current.availability).toBe("waiting");
    act(() => a.sync.setHideOthers(ROOM_ID, true));
    await settle();
    // Chosen, and nothing is hidden while nothing is known.
    expect(result.current.chosen).toBe(true);
    expect(result.current.hiddenItemIds).toBe(NO_HIDDEN_ITEM_IDS);

    act(() => world.releaseListeners());
    await settleMarks();
    expect(result.current.availability).toBe("ready");
  });

  it("is gone, with nothing hidden, once the room is over", async () => {
    const a = host();
    member("member", ["c"]);
    await clock.settle();
    const { result } = stateOf(bridgeOf(a), EVENT_NAME);
    act(() => a.sync.setHideOthers(ROOM_ID, true));
    await settleMarks();
    expect(result.current.hiddenItemIds.size).toBe(1);

    await act(() => world.serverFor("host").closeRoom(ROOM_ID));
    await settle(PLACEMENT_BATCH_MS + 1_000);
    expect(result.current.availability).toBe("absent");
    expect(result.current.hiddenItemIds).toBe(NO_HIDDEN_ITEM_IDS);
  });

  it("says that another tab is in charge, and hides nothing there", () => {
    const bridge = {
      ...idleSharingSyncBridge,
      getState: () => bridgeState("follower"),
      subscribe: () => () => {},
    } as unknown as SharingBridge;
    const { result } = stateOf(bridge, EVENT_NAME);
    expect(result.current).toEqual({
      roomId: null,
      availability: "other-tab",
      chosen: false,
      hiddenItemIds: NO_HIDDEN_ITEM_IDS,
      hideableItemIds: NO_HIDDEN_ITEM_IDS,
    });
    expect(stateOf(bridge, "別のイベント").result.current.availability).toBe(
      "absent",
    );
  });

  it("is absent on a device that shares its items only", async () => {
    const a = createSyncDevice(world, clock, {
      uid: "host",
      role: "host",
      items: ITEMS,
    });
    await clock.settle();
    const { result } = stateOf(bridgeOf(a), EVENT_NAME);
    expect(result.current.availability).toBe("absent");
  });
});

describe("the marks for the map", () => {
  const marksOf = (
    bridge: SharingBridge,
    eventName: string | null,
    exceptUid: string | null = null,
  ) =>
    renderHook(
      (props: { exceptUid: string | null }) =>
        useMapMemberPlacements(eventName, props.exceptUid, bridge),
      { initialProps: { exceptUid } },
    );

  it("are none for an event that is not shared, and while nothing is held", async () => {
    const a = host();
    member("member", []);
    await clock.settle();
    await settleMarks();
    expect(marksOf(bridgeOf(a), "別のイベント").result.current).toBeNull();
    expect(marksOf(bridgeOf(a), null).result.current).toBeNull();
    expect(marksOf(bridgeOf(a), EVENT_NAME).result.current).toBeNull();
  });

  it("name who holds an item, with what a canvas needs to draw them", async () => {
    const a = host();
    member("member", ["c", "d"]);
    member("third", ["d"]);
    await clock.settle();
    const { result } = marksOf(bridgeOf(a), EVENT_NAME);
    await settleMarks();
    const marks = result.current!;
    expect([...marks.byItem.keys()].sort()).toEqual(["c", "d"]);
    expect(marks.byItem.get("d")?.map((entry) => entry.uid)).toEqual([
      "member",
      "third",
    ]);
    const first = marks.byItem.get("c")![0];
    expect(first).toMatchObject({
      uid: "member",
      nickname: "メンバー1",
      initial: "メ",
      unconfirmed: false,
    });
    expect(first.color).toMatch(/^#[0-9a-f]{6}$/);

    // Heartbeats and the checks of the members leave the object as it is:
    // the map is not drawn again for them.
    await settle(5 * 60_000);
    expect(result.current).toBe(marks);
  });

  it("leave out the member whose route the map shows", async () => {
    const a = host();
    member("member", ["c", "d"]);
    member("third", ["d"]);
    await clock.settle();
    const { result, rerender } = marksOf(bridgeOf(a), EVENT_NAME, "member");
    await settleMarks();
    // `c` is held by that member alone: no mark at all.
    expect([...result.current!.byItem.keys()]).toEqual(["d"]);
    expect(result.current!.byItem.get("d")?.map((entry) => entry.uid)).toEqual([
      "third",
    ]);
    rerender({ exceptUid: null });
    expect([...result.current!.byItem.keys()].sort()).toEqual(["c", "d"]);
    rerender({ exceptUid: "third" });
    expect(result.current!.byItem.get("d")?.map((entry) => entry.uid)).toEqual([
      "member",
    ]);
  });

  it("tell an unconfirmed member apart, and end with the room", async () => {
    const a = host();
    const b = member("member", ["c"]);
    await clock.settle();
    const { result } = marksOf(bridgeOf(a), EVENT_NAME);
    await settleMarks();
    expect(result.current!.byItem.get("c")![0].unconfirmed).toBe(false);

    b.sync.stop();
    await settle(MEMBER_UNCONFIRMED_MS + 3 * 60_000 + PLACEMENT_CHECK_MS);
    expect(result.current!.byItem.get("c")![0].unconfirmed).toBe(true);

    await act(() => world.serverFor("host").closeRoom(ROOM_ID));
    await settle(PLACEMENT_BATCH_MS + 1_000);
    expect(result.current).toBeNull();
  });
});

describe("the list of a map cell", () => {
  it("shows the same marks on its rows, and a pressed mark adds nothing to the route", async () => {
    const a = host();
    member("member", ["c"]);
    await clock.settle();
    const onAddToVisitList = vi.fn();
    render(
      <SharingMarkScope eventName={EVENT_NAME} bridge={bridgeOf(a)}>
        <CellItemsPopup
          isOpen
          onClose={() => {}}
          blockName="A"
          number={1}
          items={ITEMS.filter((item) => item.id === "b" || item.id === "c")}
          executeModeItemIds={new Set()}
          onAddToVisitList={onAddToVisitList}
          onRemoveFromVisitList={() => {}}
          onBatchAddToVisitList={() => {}}
        />
      </SharingMarkScope>,
    );
    await settleMarks();
    const list = screen.getByRole("dialog", { name: /アイテム一覧/ });
    const marks = within(list).getAllByTestId("sharing-placement-mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveAttribute("data-member-uids", "member");

    fireEvent.pointerDown(marks[0]);
    fireEvent.pointerUp(marks[0]);
    fireEvent.click(marks[0]);
    expect(onAddToVisitList).not.toHaveBeenCalled();
    expect(screen.getByTestId("sharing-placement-details")).toBeInTheDocument();
  });
});

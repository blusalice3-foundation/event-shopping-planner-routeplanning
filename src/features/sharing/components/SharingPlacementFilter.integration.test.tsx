/**
 * The filter of the candidate list (SHR-DEC-034): the line with its button,
 * and when the list takes a change over. A change other members cause waits
 * while the user drags, chooses the end of a range or has a dialog open; the
 * user's own switch does not wait. The sync session is the real one, on the
 * fake server and a clock the test moves.
 */
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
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
import { PLACEMENT_BATCH_MS } from "../data/sharingSync";
import { useCandidatePlacementFilter } from "../hooks/useCandidatePlacementFilter";
import type { PlacementFilterState } from "../hooks/useSharingBridgeState";
import SharingPlacementFilterRow, {
  PLACEMENT_FILTER_HINT,
  PLACEMENT_FILTER_OTHER_TAB,
  PLACEMENT_FILTER_WAITING,
} from "./SharingPlacementFilterRow";
import { CREATE_ROOM_PRIVACY, JOIN_ROOM_PRIVACY } from "./privacyTexts";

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
  seedRoom(world, ITEMS, ["member"]);
});
afterEach(() => {
  untrack();
  document.body.replaceChildren();
});

const host = (): SyncDevice =>
  createSyncDevice(world, clock, {
    uid: "host",
    role: "host",
    items: ITEMS,
    shared: sharedDayHostStores([]),
    placements: createPlacementStores(),
  });
const member = (execute: string[]): SyncDevice =>
  createSyncDevice(world, clock, {
    uid: "member",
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

const OWNER_STATE = {
  status: "running",
  runtime: {
    database: "ready",
    databaseMessage: null,
    lock: { role: "owner", takenOver: false },
    links: [],
    replicaItemIds: {},
  },
  blockedEvents: new Set(),
  staleEvents: new Set(),
} as unknown as SharingBridgeState;

const bridgeOf = (device: SyncDevice): SharingBridge =>
  ({
    ...idleSharingSyncBridge,
    getState: () => OWNER_STATE,
    subscribe: () => () => {},
    getSyncState: () => device.sync.getState(),
    subscribeSync: (listener: () => void) => device.sync.subscribe(listener),
    setHideOthers: (roomId: string, hidden: boolean) =>
      device.sync.setHideOthers(roomId, hidden),
  }) as unknown as SharingBridge;

const sorted = (ids: ReadonlySet<string>): string[] => [...ids].sort();

describe("when the candidate list takes the filter over", () => {
  /** A host that hides what the member holds (`c`), and the member. */
  const hiding = async (selecting = false) => {
    const a = host();
    const b = member(["c"]);
    await clock.settle();
    const bridge = bridgeOf(a);
    const hook = renderHook(
      (props: { selecting: boolean }) =>
        useCandidatePlacementFilter(EVENT_NAME, props.selecting, bridge),
      { initialProps: { selecting } },
    );
    act(() => hook.result.current.setHidden(true));
    await settleMarks();
    expect(sorted(hook.result.current.hiddenItemIds)).toEqual(["c"]);
    return { a, b, ...hook };
  };

  it("hides nothing, with the shared empty set, for an event that is not shared", async () => {
    const a = host();
    await clock.settle();
    const { result } = renderHook(() =>
      useCandidatePlacementFilter("別のイベント", false, bridgeOf(a)),
    );
    expect(result.current.hiddenItemIds).toBe(NO_HIDDEN_ITEM_IDS);
    // Nothing to switch: the call is ignored.
    act(() => result.current.setHidden(true));
    expect(result.current.hiddenItemIds).toBe(NO_HIDDEN_ITEM_IDS);
  });

  it("follows the other members at once while the user does nothing", async () => {
    const { b, result } = await hiding();
    act(() => setExecute(b, ["c", "d"]));
    await settleMarks();
    expect(sorted(result.current.hiddenItemIds)).toEqual(["c", "d"]);
    act(() => setExecute(b, []));
    await settleMarks();
    expect(result.current.hiddenItemIds.size).toBe(0);
  });

  it("waits for the end of a drag", async () => {
    const { b, result } = await hiding();
    act(() => result.current.reportDrag(true));
    act(() => setExecute(b, ["d"]));
    await settleMarks();
    // Known, and not shown yet: the rows stay where they are.
    expect(sorted(result.current.state.hiddenItemIds)).toEqual(["d"]);
    expect(sorted(result.current.hiddenItemIds)).toEqual(["c"]);

    act(() => result.current.reportDrag(false));
    await waitFor(() =>
      expect(sorted(result.current.hiddenItemIds)).toEqual(["d"]),
    );
  });

  it("waits while the end of a range is being chosen", async () => {
    const { b, result, rerender } = await hiding(true);
    act(() => setExecute(b, ["c", "d"]));
    await settleMarks();
    expect(sorted(result.current.hiddenItemIds)).toEqual(["c"]);

    rerender({ selecting: false });
    await waitFor(() =>
      expect(sorted(result.current.hiddenItemIds)).toEqual(["c", "d"]),
    );
  });

  it("waits while a dialog or a menu of a row is open", async () => {
    const { b, result } = await hiding();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    act(() => setExecute(b, ["c", "d"]));
    await settleMarks();
    expect(sorted(result.current.hiddenItemIds)).toEqual(["c"]);

    dialog.remove();
    await waitFor(() =>
      expect(sorted(result.current.hiddenItemIds)).toEqual(["c", "d"]),
    );
  });

  it("takes the latest of several held changes", async () => {
    const { b, result } = await hiding();
    act(() => result.current.reportDrag(true));
    act(() => setExecute(b, ["c", "d"]));
    await settleMarks();
    act(() => setExecute(b, ["a"]));
    await settleMarks();
    expect(sorted(result.current.hiddenItemIds)).toEqual(["c"]);
    act(() => result.current.reportDrag(false));
    await waitFor(() =>
      expect(sorted(result.current.hiddenItemIds)).toEqual(["a"]),
    );
  });

  it("applies the user's own switch at once, whatever the user is doing", async () => {
    const { result } = await hiding(true);
    act(() => result.current.reportDrag(true));
    // The session tells its listeners in a microtask; nothing else is awaited.
    await act(async () => result.current.setHidden(false));
    expect(result.current.hiddenItemIds).toBe(NO_HIDDEN_ITEM_IDS);
    await act(async () => result.current.setHidden(true));
    expect(sorted(result.current.hiddenItemIds)).toEqual(["c"]);
  });

  it("stops hiding at once when the room is over, even during a drag", async () => {
    const { result } = await hiding();
    act(() => result.current.reportDrag(true));
    await act(() => world.serverFor("host").closeRoom(ROOM_ID));
    await settle(PLACEMENT_BATCH_MS + 1_000);
    expect(result.current.state.availability).toBe("absent");
    expect(result.current.hiddenItemIds).toBe(NO_HIDDEN_ITEM_IDS);
  });
});

// The same judgment holds back an item that leaves the execute list because
// it was handed over (SHR-HAND-016): the app hands this function on.
describe("whether the user is in the middle of an operation", () => {
  const filter = (selecting = false) => {
    const a = host();
    return renderHook(
      (props: { selecting: boolean }) =>
        useCandidatePlacementFilter(EVENT_NAME, props.selecting, bridgeOf(a)),
      { initialProps: { selecting } },
    );
  };

  it("is no while the user does nothing, also for an event that is not shared", () => {
    expect(filter().result.current.userIsOperating()).toBe(false);
    const a = host();
    const { result } = renderHook(() =>
      useCandidatePlacementFilter("別のイベント", false, bridgeOf(a)),
    );
    expect(result.current.userIsOperating()).toBe(false);
  });

  it("is yes during a drag", () => {
    const { result } = filter();
    act(() => result.current.reportDrag(true));
    expect(result.current.userIsOperating()).toBe(true);
    act(() => result.current.reportDrag(false));
    expect(result.current.userIsOperating()).toBe(false);
  });

  it("is yes while the end of a range is being chosen", () => {
    const { result, rerender } = filter(true);
    expect(result.current.userIsOperating()).toBe(true);
    rerender({ selecting: false });
    expect(result.current.userIsOperating()).toBe(false);
  });

  it.each(["dialog", "alertdialog", "menu"])(
    "is yes while a %s is open",
    (role) => {
      const { result } = filter();
      const open = document.createElement("div");
      open.setAttribute("role", role);
      document.body.append(open);
      try {
        expect(result.current.userIsOperating()).toBe(true);
      } finally {
        open.remove();
      }
      expect(result.current.userIsOperating()).toBe(false);
    },
  );

  it("stays the same function, so that the app can hand it on once", () => {
    const { result, rerender } = filter();
    const first = result.current.userIsOperating;
    act(() => result.current.reportDrag(true));
    rerender({ selecting: true });
    expect(result.current.userIsOperating).toBe(first);
    // Asked through the function handed on earlier: the answer of this moment.
    expect(first()).toBe(true);
  });
});

describe("the line of the filter in the candidate frame", () => {
  const state = (
    patch: Partial<PlacementFilterState> = {},
  ): PlacementFilterState => ({
    roomId: ROOM_ID,
    availability: "ready",
    chosen: false,
    hiddenItemIds: NO_HIDDEN_ITEM_IDS,
    hideableItemIds: NO_HIDDEN_ITEM_IDS,
    ...patch,
  });
  const show = (
    filter: PlacementFilterState,
    props: { hiddenCount?: number; listEmpty?: boolean } = {},
  ) => {
    const onChange = vi.fn();
    const view = render(
      <SharingPlacementFilterRow
        state={filter}
        hiddenCount={props.hiddenCount ?? 0}
        listEmpty={props.listEmpty ?? false}
        onChange={onChange}
        source={idleSharingSyncBridge}
      />,
    );
    return { onChange, ...view };
  };
  const button = () =>
    screen.getByTestId<HTMLButtonElement>("sharing-placement-filter-button");

  it("is not drawn while the filter is absent", () => {
    const { container } = show(state({ availability: "absent" }));
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the switch with the number it hides, and tells its state", () => {
    const { onChange, rerender } = show(state(), { hiddenCount: 12 });
    expect(button()).toHaveTextContent("他の人の分を隠す（12件）");
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(button()).toHaveAttribute("title", PLACEMENT_FILTER_HINT);
    expect(button()).toHaveAccessibleName(`${PLACEMENT_FILTER_HINT}（12件）`);
    fireEvent.click(button());
    expect(onChange).toHaveBeenLastCalledWith(true);

    rerender(
      <SharingPlacementFilterRow
        state={state({ chosen: true })}
        hiddenCount={12}
        listEmpty={false}
        onChange={onChange}
        source={idleSharingSyncBridge}
      />,
    );
    expect(button()).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button());
    expect(onChange).toHaveBeenLastCalledWith(false);
    // Rows are left: no line about an empty list.
    expect(screen.queryByTestId("sharing-placement-filter-empty")).toBeNull();
  });

  it.each([
    ["other-tab", PLACEMENT_FILTER_OTHER_TAB],
    ["waiting", PLACEMENT_FILTER_WAITING],
  ] as const)("cannot be pressed and says why (%s)", (availability, reason) => {
    const { onChange } = show(state({ availability, chosen: true }), {
      hiddenCount: 3,
      listEmpty: true,
    });
    expect(button()).toBeDisabled();
    // No number: nothing is hidden while the filter does not work.
    expect(button()).toHaveTextContent(/^他の人の分を隠す$/);
    expect(
      screen.getByTestId("sharing-placement-filter-note"),
    ).toHaveTextContent(reason);
    fireEvent.click(button());
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("sharing-placement-filter-empty")).toBeNull();
  });

  it("explains an empty candidate list and offers to show the rows again", () => {
    const { onChange } = show(state({ chosen: true }), {
      hiddenCount: 5,
      listEmpty: true,
    });
    const empty = screen.getByTestId("sharing-placement-filter-empty");
    expect(empty).toHaveTextContent(
      "候補の5件は、他の人の実行リストにあるため隠しています",
    );
    fireEvent.click(screen.getByRole("button", { name: "表示する" }));
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("does not blame the filter for a list that is empty without it", () => {
    show(state({ chosen: true }), { hiddenCount: 0, listEmpty: true });
    expect(screen.queryByTestId("sharing-placement-filter-empty")).toBeNull();
    show(state({ chosen: false }), { hiddenCount: 4, listEmpty: true });
    expect(screen.queryByTestId("sharing-placement-filter-empty")).toBeNull();
  });

  it("holds no region that is read out by itself", () => {
    const { container } = show(state({ chosen: true }), {
      hiddenCount: 5,
      listEmpty: true,
    });
    expect(
      container.querySelector("[aria-live], [role=status], [role=alert]"),
    ).toBeNull();
  });

  it("tells when the other members' lists were last received", async () => {
    const a = host();
    member(["c"]);
    await clock.settle();
    await settleMarks();
    render(
      <SharingPlacementFilterRow
        state={state({ hideableItemIds: new Set(["c"]) })}
        hiddenCount={1}
        listEmpty={false}
        onChange={() => {}}
        source={bridgeOf(a)}
      />,
    );
    expect(
      screen.getByTestId("sharing-placement-filter-note"),
    ).toHaveTextContent(/^最後の受信 \d{1,2}:\d{2}$/);
  });
});

describe("the privacy texts", () => {
  it("tell that items in the execute list are shown to the members as marks", () => {
    const sentence =
      "実行リストに入れたアイテムは、同じルームのメンバーの画面に印として表示されます。";
    expect(CREATE_ROOM_PRIVACY.points).toContain(sentence);
    expect(JOIN_ROOM_PRIVACY.points).toContain(sentence);
  });
});

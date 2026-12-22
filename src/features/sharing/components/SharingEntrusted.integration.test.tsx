/**
 * The items an account holds in trust and the screen that decides where a
 * received item is visited (SHR-HAND-007 to 010; design 19.5, 19.6): the
 * mark of the icon, the entry of the panel, the window, and the list of the
 * visits with its buttons. The sync session is the real one, on the fake
 * server and a clock the test moves; the execute list is changed by the
 * application's own planner.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import React from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { ExternalRoutePort } from "../../../app/ports/ExternalRoutePort";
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
import {
  planExternalRouteItems,
  readExternalRoutePlaces,
} from "../../consistency/domain/externalRoutes";
import type {
  SharingBridge,
  SharingBridgeState,
} from "../bridge/sharingBridge";
import { HANDOFF_PURCHASE_SETTLE_MS } from "../data/sharingHandoffSync";
import { SHARED_SEND_DELAY_MS } from "../data/sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "../data/sharingSync";
import { handoffIdOf, type HandoffDocument } from "../domain/handoffs";
import {
  ENTRUSTED_LEAVING_TEXT,
  ENTRUSTED_NONE_TEXT,
  HANDOFF_OFFLINE_TEXT,
  PLACE_ABSENT_TEXT,
  PLACE_HELP_LABEL,
  PLACE_HERE_NOTE_TEXT,
  PLACE_LIST_HINT_TEXT,
  PLACE_MARKS_NOTE_TEXT,
  PLACE_NO_SLOT_TEXT,
  PLACE_TITLE,
  entrustedIconNote,
  handoffAddedText,
  placeDoneText,
  placeItemToggleLabel,
  placeJoinedText,
  placeNamesToggleLabel,
} from "../domain/handoffTexts";
import { SharingServerError } from "../domain/serverErrors";
import { readEntrustedRequests, requestPlace } from "../hooks/entrustedRequest";
import type { SharingClientState } from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord, SharingRuntimeState } from "../types";
import SharingEntrustedHost from "./SharingEntrustedHost";
import { SharingMarkScope } from "./SharingPurchaseMark";
import SharingSyncIndicator from "./SharingSyncIndicator";

// The map is drawn on a canvas: here it is two buttons for each item of the
// route, which choose the place in front of that item and after it.
vi.mock("./SharingPlaceMap", () => ({
  default: (props: {
    places: { itemIds: string[] };
    itemId: string;
    hereItemId: string | null;
    enabled: boolean;
    onPick: (anchorItemId: string, position: "before" | "after") => void;
  }) => (
    <div
      data-testid="fake-place-map"
      data-here={props.hereItemId ?? ""}
      data-enabled={props.enabled}
    >
      {props.places.itemIds
        .filter((id) => id !== props.itemId)
        .flatMap((id) =>
          (["before", "after"] as const).map((position) => (
            <button
              key={`${position}-${id}`}
              type="button"
              onClick={() => props.onPick(id, position)}
            >
              {position} {id}
            </button>
          )),
        )}
    </div>
  ),
}));

// あ-01a, あ-02a (x and y share it), あ-03a, い-01a.
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "03a" }),
  shoppingItem("d", { number: "04a" }),
  shoppingItem("e", { number: "05a", priorityLevel: "priority" }),
  shoppingItem("x", { number: "02a" }),
];
const A_LABEL = "サークルa / 新刊a";

// The screen is loaded when it is first asked for.
beforeAll(async () => {
  await import("./SharingPlaceScreen");
});

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};
let host: SyncDevice;
let member: SyncDevice;
/** Brings what the device holds onto the screen. */
let refresh: () => void = () => {};
let lastVisit: string | null = null;
/** The layout the application is set to. */
let layout: "pc" | "smartphone" = "pc";
/** What the icon asked to be said on the screen for a moment. */
let announced: string[] = [];

const settle = (ms = 0) =>
  act(async () => {
    await clock.settle(ms);
    refresh();
  });
const settleAll = () =>
  settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);

const device = (uid: string, execute: string[]): SyncDevice =>
  createSyncDevice(world, clock, {
    uid,
    role: uid === "host" ? "host" : "member",
    items: ITEMS,
    shared:
      uid === "host"
        ? sharedDayHostStores(execute)
        : sharedDayMemberStores(execute),
    placements: createPlacementStores(),
    handoffs: {},
  });

beforeEach(async () => {
  clock = createManualClock();
  untrack = trackDigests(clock);
  world = createFakeSharingWorld(clock.now);
  seedRoom(world, ITEMS, ["member", "third"]);
  host = device("host", ["a", "x"]);
  member = device("member", ["b", "c", "d", "e"]);
  device("third", []);
  refresh = () => {};
  lastVisit = null;
  layout = "pc";
  announced = [];
  await clock.settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);
});
afterEach(() => untrack());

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
const clientState = (uid: string): SharingClientState => ({
  connection: "ready",
  auth: { status: "signed-in", uid },
  signInNotice: null,
  pendingInvite: null,
  inviteNotice: null,
});
const runtimeState = (uid: string): SharingRuntimeState => ({
  database: "ready",
  databaseMessage: null,
  lock: { role: "owner", takenOver: false },
  links: [link(uid)],
  replicaItemIds: {},
});
const bridgeState = (uid: string): SharingBridgeState => ({
  status: "running",
  runtime: runtimeState(uid),
  blockedEvents: new Set(),
  staleEvents: new Set(),
});
const bridgeOf = (target: SyncDevice, uid: string): SharingBridge =>
  ({
    ...idleSharingSyncBridge,
    getState: () => bridgeState(uid),
    subscribe: () => () => {},
    getSyncState: () => target.sync.getState(),
    subscribeSync: (listener: () => void) => target.sync.subscribe(listener),
    dismissNotice: target.sync.dismissNotice,
    setNoticesMuted: target.sync.setNoticesMuted,
    refreshRoom: (roomId: string) => target.sync.refresh(roomId),
    proposeHandoff: target.sync.proposeHandoff,
    answerHandoff: target.sync.answerHandoff,
    handoffDayOf: target.sync.handoffDayOf,
    handoffItemLabel: target.sync.handoffItemLabel,
    lastPurchaseChangedItem: target.sync.lastPurchaseChangedItem,
    keepEntrusted: target.sync.keepEntrusted,
  }) as unknown as SharingBridge;

/** The icon of the event and what the application mounts beside it. */
function Screen({ target, uid }: { target: SyncDevice; uid: string }) {
  const bridge = React.useMemo(() => bridgeOf(target, uid), [target, uid]);
  const [shown, setShown] = React.useState(() => ({
    items: [...target.items()],
    revision: 0,
  }));
  refresh = () =>
    setShown((before) => ({
      items: [...target.items()],
      revision: before.revision + 1,
    }));
  const changeRouteItems = React.useCallback<
    ExternalRoutePort["changeRouteItems"]
  >(
    async (name, day, changes) => {
      const planned = planExternalRouteItems(
        structuredClone(target.snapshot()),
        name,
        day,
        changes,
      );
      if (!planned.plan.skipCommit)
        target.save((draft) => Object.assign(draft, planned.plan.snapshot));
      refresh();
      return planned.outcomes;
    },
    [target],
  );
  const readPlaces = React.useCallback(
    (name: string, day: string) =>
      readExternalRoutePlaces(target.snapshot(), name, day),
    [target],
  );
  return (
    <SharingMarkScope eventName={EVENT_NAME} bridge={bridge}>
      <SharingSyncIndicator
        link={link(uid)}
        client={clientState(uid)}
        mode="edit"
        onOpenSharing={() => {}}
        onAnnounce={(text) => announced.push(text)}
        bridge={bridge}
      />
      <SharingEntrustedHost
        roomId={ROOM_ID}
        eventName={EVENT_NAME}
        items={shown.items}
        onUpdateItem={(item) => {
          target.edit(item.id, item);
          refresh();
        }}
        layoutMode={layout}
        purchaseStatusControlMode="cycle"
        skipLimitedPurchaseForSingleQuantity={false}
        readPlaces={readPlaces}
        revision={shown.revision}
        changeRouteItems={changeRouteItems}
        lastChangedVisit={() => lastVisit}
        bridge={bridge}
      />
    </SharingMarkScope>
  );
}

const icon = () => screen.getByTestId("sharing-sync-icon");
const openPanel = (): HTMLElement => {
  if (!screen.queryByTestId("sharing-sync-panel")) fireEvent.click(icon());
  return screen.getByTestId("sharing-sync-panel");
};
const press = async (element: Element | null): Promise<void> => {
  if (!element) throw new Error("the control is not on the screen");
  // A press on a button gives it the keyboard focus.
  if (element instanceof HTMLElement) element.focus();
  fireEvent.click(element);
  await settleAll();
  // What is loaded when it is first shown.
  await act(async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });
};
const serverHandoff = (
  holderUid: string,
  itemId: string,
): HandoffDocument | undefined =>
  world.handoffs.get(ROOM_ID)?.get(handoffIdOf(holderUid, itemId));
const listOf = (target: SyncDevice): readonly string[] =>
  target.source().executeModeItems[SHARED_DAY] ?? [];
/** The host gives an item to the member, who accepts on the device. */
const receive = async (itemId: string): Promise<void> => {
  await act(async () => {
    await host.sync.proposeHandoff(ROOM_ID, {
      kind: "give",
      itemId,
      dayKey: SHARED_DAY,
      takerUid: "member",
    });
    await clock.settle(1_000);
    await member.sync.answerHandoff(
      ROOM_ID,
      handoffIdOf("host", itemId),
      "accept",
    );
  });
  await settleAll();
};
const entrustedWindow = () => screen.getByTestId("sharing-entrusted-window");
const openWindow = async (): Promise<HTMLElement> => {
  await press(within(openPanel()).getByTestId("sharing-entrusted-open"));
  return entrustedWindow();
};
const rowAction = (action: string): HTMLElement | null =>
  entrustedWindow().querySelector<HTMLElement>(
    `[data-entrusted-action="${action}"]`,
  );
const placeScreen = () => screen.getByTestId("sharing-place-screen");
/** The screen is asked for, as a step of a handoff does. */
const ask = async (itemIds: string[]): Promise<void> => {
  act(() => requestPlace({ roomId: ROOM_ID, itemIds }));
  await settleAll();
  await act(async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });
};
const toList = async (): Promise<void> => {
  const button = placeScreen().querySelector('[data-place-switch="list"]');
  if (button) await press(button);
};
const routeRows = (): string[] =>
  [...placeScreen().querySelectorAll("[data-place-row]")].map(
    (row) => row.querySelector(".font-bold")?.textContent ?? "",
  );
const chosenSlot = (): Element | null =>
  placeScreen().querySelector("[data-place-chosen]");
const placeAction = (action: string): HTMLElement =>
  placeScreen().querySelector<HTMLElement>(`[data-place-action="${action}"]`)!;

describe("the items held in trust", () => {
  it("are not marked while there is none, and the panel has no entry", () => {
    render(<Screen target={member} uid="member" />);
    expect(icon()).toHaveAttribute("data-sync-entrusted", "0");
    expect(screen.queryByTestId("sharing-sync-entrusted-mark")).toBeNull();
    expect(
      within(openPanel()).queryByTestId("sharing-entrusted-open"),
    ).toBeNull();
  });

  it("are counted on the icon in words, and listed in a window the panel opens", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");

    expect(screen.getByTestId("sharing-sync-entrusted-mark")).toHaveTextContent(
      "託1",
    );
    expect(icon().getAttribute("aria-label")).toContain(entrustedIconNote(1));
    const entry = within(openPanel()).getByTestId("sharing-entrusted-open");
    expect(entry).toHaveTextContent("受託アイテム（1件）");

    const opened = await openWindow();
    expect(opened).toHaveAccessibleName("受託アイテム");
    expect(opened).toHaveAttribute("aria-modal", "true");
    // The panel gives way to the window.
    expect(screen.queryByTestId("sharing-sync-panel")).toBeNull();
    const row = within(opened).getByRole("listitem");
    expect(row).toHaveTextContent("サークルa");
    expect(row).toHaveTextContent("新刊a");
    expect(row).toHaveTextContent("ホストさんから受け取りました");
    expect(rowAction("place")).toHaveAccessibleName(
      `位置を決める（${A_LABEL}）`,
    );
    expect(rowAction("give")).toHaveAccessibleName(
      `別のメンバーへ渡す（${A_LABEL}）`,
    );
    expect(rowAction("finish")).toHaveAccessibleName(
      `受託を終える（${A_LABEL}）`,
    );
    // The keyboard is inside the window.
    expect(opened.contains(document.activeElement)).toBe(true);
    // No region that is read aloud.
    expect(opened.querySelector('[role="status"], [aria-live]')).toBeNull();
  });

  const pressStatus = (): Promise<void> =>
    press(
      within(entrustedWindow()).getByRole("button", {
        name: /^Current status: /,
      }),
    );

  it("lose an item whose purchase state deals with it once the window is closed, and say so until then (SHR-DEC-118)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    expect(screen.queryByTestId("sharing-entrusted-leaving")).toBeNull();

    // One press of the control goes on to 購入済.
    await pressStatus();
    await settle(60_000);

    // However long the window stays open, the item stays in it.
    expect(member.item("a")?.purchaseStatus).toBe("Purchased");
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(within(entrustedWindow()).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTestId("sharing-entrusted-leaving")).toHaveTextContent(
      ENTRUSTED_LEAVING_TEXT,
    );
    expect(screen.getByTestId("sharing-sync-entrusted-mark")).toHaveTextContent(
      "託1",
    );

    await press(screen.getByTestId("sharing-entrusted-close"));
    await settleAll();

    expect(serverHandoff("host", "a")?.status).toBe("done");
    expect(screen.queryByTestId("sharing-sync-entrusted-mark")).toBeNull();
    expect(
      within(screen.getByTestId("sharing-sync-panel")).queryByTestId(
        "sharing-entrusted-open",
      ),
    ).toBeNull();
    // The item stays in the list.
    expect(listOf(member)).toContain("a");
  });

  it("keep an item that only passed 購入済 on the way to 後回し (SHR-DEC-118)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();

    // 未購入 → 購入済 → 売切 → 欠席 → 後回し.
    for (const purchaseStatus of ["Purchased", "SoldOut", "Absent"]) {
      await pressStatus();
      expect(member.item("a")?.purchaseStatus).toBe(purchaseStatus);
      expect(screen.getByTestId("sharing-entrusted-leaving")).toBeVisible();
    }
    await pressStatus();
    expect(member.item("a")?.purchaseStatus).toBe("Postpone");
    expect(screen.queryByTestId("sharing-entrusted-leaving")).toBeNull();

    await press(screen.getByTestId("sharing-entrusted-close"));
    await settle(60_000);

    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(screen.getByTestId("sharing-sync-entrusted-mark")).toHaveTextContent(
      "託1",
    );
    expect(
      within(screen.getByTestId("sharing-sync-panel")).getByTestId(
        "sharing-entrusted-open",
      ),
    ).toHaveTextContent("受託アイテム（1件）");
  });

  it("lose an item a moment after its purchase state is changed in the lists (SHR-DEC-119)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");

    act(() => member.edit("a", { purchaseStatus: "Purchased" }));
    await settle(HANDOFF_PURCHASE_SETTLE_MS - 1);
    expect(screen.getByTestId("sharing-sync-entrusted-mark")).toHaveTextContent(
      "託1",
    );

    await settle(1);
    expect(screen.queryByTestId("sharing-sync-entrusted-mark")).toBeNull();
    await settleAll();
    expect(serverHandoff("host", "a")?.status).toBe("done");
  });

  it("keep an item that is put off or set back to 未購入 (SHR-DEC-107)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();

    for (const purchaseStatus of ["Postpone", "Late", "None"] as const) {
      act(() => member.edit("a", { purchaseStatus }));
      await settleAll();
      expect(member.item("a")?.purchaseStatus).toBe(purchaseStatus);
      expect(within(entrustedWindow()).getAllByRole("listitem")).toHaveLength(
        1,
      );
      expect(serverHandoff("host", "a")?.status).toBe("accepted");
    }
    expect(screen.getByTestId("sharing-sync-entrusted-mark")).toHaveTextContent(
      "託1",
    );
  });

  it("lose an item at once when the window is closed while the room is not connected (SHR-DEC-108)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    world.down = () => new SharingServerError("network");
    act(() => world.staleListeners());
    await settleAll();
    expect(within(entrustedWindow()).getAllByRole("listitem")).toHaveLength(1);

    await pressStatus();
    expect(within(entrustedWindow()).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTestId("sharing-entrusted-leaving")).toBeVisible();
    await press(screen.getByTestId("sharing-entrusted-close"));

    // The server has not been told, and the item is out of the count of the
    // icon and of the panel all the same.
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
    expect(screen.queryByTestId("sharing-sync-entrusted-mark")).toBeNull();
    expect(icon()).toHaveAttribute("data-sync-entrusted", "0");
    expect(
      within(screen.getByTestId("sharing-sync-panel")).queryByTestId(
        "sharing-entrusted-open",
      ),
    ).toBeNull();
    expect(listOf(member)).toContain("a");

    world.down = null;
    act(() => member.hint("online"));
    await settle(60_000);
    expect(serverHandoff("host", "a")?.status).toBe("done");
  });

  it("lose an item with 受託を終える, without a change of the purchase record", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();

    await press(rowAction("finish"));

    expect(serverHandoff("host", "a")?.status).toBe("done");
    expect(member.item("a")?.purchaseStatus).toBe("None");
    expect(listOf(member)).toContain("a");
    expect(entrustedWindow()).toHaveTextContent(ENTRUSTED_NONE_TEXT);
  });

  it("say why 受託を終える could not be done while the room is not connected", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    world.down = () => new SharingServerError("network");
    act(() => world.staleListeners());
    await settleAll();

    await press(rowAction("finish"));

    expect(screen.getByTestId("sharing-entrusted-failure")).toHaveTextContent(
      HANDOFF_OFFLINE_TEXT,
    );
    expect(screen.getByTestId("sharing-entrusted-kept")).toBeVisible();
    expect(within(entrustedWindow()).getAllByRole("listitem")).toHaveLength(1);
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
  });

  it("can be handed on to another member from the window", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();

    await press(rowAction("give"));

    const dialog = screen.getByTestId("sharing-handoff-give-dialog");
    expect(dialog).toHaveTextContent(A_LABEL);
    fireEvent.click(within(dialog).getByRole("radio", { name: /メンバー2/ }));
    await press(within(dialog).getByRole("button", { name: "申し出る" }));
    expect(serverHandoff("member", "a")).toMatchObject({
      status: "open",
      takerUid: "third",
    });
  });

  it("close with Escape, back to the panel and the entry that opened them (SHR-DEC-105)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    const opened = await openWindow();
    expect(screen.queryByTestId("sharing-sync-panel")).toBeNull();

    fireEvent.keyDown(opened.querySelector("h2")!, { key: "Escape" });
    await settle();

    expect(screen.queryByTestId("sharing-entrusted-window")).toBeNull();
    expect(readEntrustedRequests()).toEqual({
      window: null,
      place: null,
      takeover: null,
    });
    const panel = screen.getByTestId("sharing-sync-panel");
    expect(icon()).toHaveAttribute("aria-expanded", "true");
    expect(document.activeElement).toBe(
      within(panel).getByTestId("sharing-entrusted-open"),
    );
    // Escape closes the panel from there, as ever.
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("sharing-sync-panel")).toBeNull();
    expect(document.activeElement).toBe(icon());
  });

  it("close with 閉じる, back to the panel itself once nothing is held in trust", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("finish"));
    expect(entrustedWindow()).toHaveTextContent(ENTRUSTED_NONE_TEXT);

    await press(screen.getByTestId("sharing-entrusted-close"));

    expect(screen.queryByTestId("sharing-entrusted-window")).toBeNull();
    const panel = screen.getByTestId("sharing-sync-panel");
    // The entry went with the last item: the focus is on the panel.
    expect(within(panel).queryByTestId("sharing-entrusted-open")).toBeNull();
    expect(document.activeElement).toBe(panel);
  });

  it("stay closed, and the panel with them, while the screen that places an item is open over them", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));

    fireEvent.keyDown(placeScreen().querySelector("h2")!, { key: "Escape" });
    await settle();

    // Back in the window: the panel is not opened by that.
    expect(entrustedWindow()).toBeVisible();
    expect(screen.queryByTestId("sharing-sync-panel")).toBeNull();
  });
});

describe("the screen that decides the place of a received item", () => {
  it("opens once an offer was accepted in the panel, for the received item", async () => {
    render(<Screen target={member} uid="member" />);
    await act(async () => {
      await host.sync.proposeHandoff(ROOM_ID, {
        kind: "give",
        itemId: "a",
        dayKey: SHARED_DAY,
        takerUid: "member",
      });
    });
    await settleAll();
    const accept = within(openPanel())
      .getByTestId("sharing-handoffs")
      .querySelector('[data-handoff-step="accept"]');

    await press(accept);

    const opened = placeScreen();
    expect(opened).toHaveAccessibleName(PLACE_TITLE);
    expect(opened).toHaveAttribute("aria-modal", "true");
    expect(opened).toHaveAttribute("data-place-state", "free");
    expect(
      within(opened).getByTestId("sharing-place-chooser"),
    ).toHaveTextContent(A_LABEL);
    expect(screen.queryByTestId("sharing-sync-panel")).toBeNull();
    expect(opened.contains(document.activeElement)).toBe(true);
    expect(opened.querySelector('[role="status"], [aria-live]')).toBeNull();
    // The day has a map: the map comes first, and the list can be chosen.
    expect(opened).toHaveAttribute("data-place-mode", "map");
    expect(screen.getByTestId("fake-place-map")).toBeVisible();
    // The screen says that the item is in the list: the notice of it is
    // kept for the panel, and not said over the screen (SHR-DEC-116).
    expect(
      member.sync
        .getState()
        .notices.filter((notice) => notice.addedItemId === "a"),
    ).toHaveLength(1);
    expect(announced).not.toContain(handoffAddedText(A_LABEL));
  });

  it("is told of on the screen where the item came in without the screen (SHR-DEC-116)", async () => {
    render(<Screen target={member} uid="member" />);
    // Accepted on another device of the account: no screen opens here.
    await receive("a");
    expect(screen.queryByTestId("sharing-place-screen")).toBeNull();
    expect(announced).toContain(handoffAddedText(A_LABEL));
  });

  it("is not opened by a declined offer", async () => {
    render(<Screen target={member} uid="member" />);
    await act(async () => {
      await host.sync.proposeHandoff(ROOM_ID, {
        kind: "give",
        itemId: "a",
        dayKey: SHARED_DAY,
        takerUid: "member",
      });
    });
    await settleAll();
    await press(
      within(openPanel())
        .getByTestId("sharing-handoffs")
        .querySelector('[data-handoff-step="decline"]'),
    );
    expect(screen.queryByTestId("sharing-place-screen")).toBeNull();
  });

  it("shows the visits of the list without the item, and where it may go", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    // The handoff put the item behind the last visit of its group.
    expect(listOf(member)).toEqual(["b", "c", "d", "a", "e"]);
    await openWindow();
    await press(rowAction("place"));
    await toList();

    expect(placeScreen()).toHaveAttribute("data-place-mode", "list");
    expect(routeRows()).toEqual(["あ-02a", "あ-03a", "あ-04a", "あ-05a"]);
    // The visit with a priority is of another group: nothing goes there.
    expect(
      [...placeScreen().querySelectorAll("[data-place-row]")].map((row) =>
        row.getAttribute("data-place-allowed"),
      ),
    ).toEqual(["true", "true", "true", "false"]);
    expect(placeScreen().querySelectorAll("[data-place-slot]")).toHaveLength(4);
    // Where the item is now.
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "3");
    expect(chosenSlot()).toHaveAttribute("data-place-current", "true");
    expect(placeAction("confirm")).toHaveAttribute("aria-disabled", "true");
    // The numbers count the item where it is now, as the execute list and
    // the map do (SHR-DEC-154): it is the fourth visit.
    const numbers = (): string[] =>
      [...placeScreen().querySelectorAll("[data-place-row]")].map(
        (row) => row.textContent?.match(/^\d+\./)?.[0] ?? "",
      );
    expect(numbers()).toEqual(["1.", "2.", "3.", "5."]);
    expect(chosenSlot()).toHaveTextContent("4.");
    // Another place is looked at: the numbers stay, and so does the mark of
    // where the item is.
    await press(placeAction("up"));
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "2");
    expect(chosenSlot()).not.toHaveTextContent("4.");
    expect(numbers()).toEqual(["1.", "2.", "3.", "5."]);
    expect(
      placeScreen().querySelector('[data-place-current="true"]'),
    ).toHaveTextContent("4.");
  });

  it("places the item with 上へ and この位置に決める", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();

    await press(placeAction("up"));
    await press(placeAction("up"));
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "1");
    expect(chosenSlot()).toHaveTextContent(A_LABEL);
    // Nothing is changed before the place is confirmed.
    expect(listOf(member)).toEqual(["b", "c", "d", "a", "e"]);
    await press(placeAction("confirm"));

    expect(listOf(member)).toEqual(["b", "a", "c", "d", "e"]);
    expect(screen.getByTestId("sharing-place-message")).toHaveTextContent(
      placeDoneText(A_LABEL),
    );
    expect(chosenSlot()).toHaveAttribute("data-place-current", "true");
    // The handoff goes on: placing is not dealing with the item.
    expect(serverHandoff("host", "a")?.status).toBe("accepted");
  });

  it("does not go past the first and the last place", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();

    for (let count = 0; count < 6; count++) await press(placeAction("down"));
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "3");
    for (let count = 0; count < 6; count++) await press(placeAction("up"));
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "0");
    await press(placeAction("confirm"));
    expect(listOf(member)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("places the item at the place that is pressed", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();

    await press(placeScreen().querySelector('[data-place-slot="2"]'));
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "2");
    await press(placeAction("confirm"));
    expect(listOf(member)).toEqual(["b", "c", "a", "d", "e"]);
  });

  it("chooses the place next to a pressed row: in front of it on its upper half, after it on its lower half (SHR-DEC-155)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();
    const row = (index: number): HTMLElement => {
      const found = placeScreen().querySelector<HTMLElement>(
        `[data-place-row="${index}"]`,
      )!;
      found.getBoundingClientRect = () => ({ top: 100, height: 20 }) as DOMRect;
      return found;
    };
    const pressAt = async (index: number, clientY: number): Promise<void> => {
      fireEvent.click(row(index), { clientY });
      await settleAll();
    };

    // あ-03a is the second row: its upper half is the place in front of it.
    await pressAt(1, 104);
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "1");
    await pressAt(1, 116);
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "2");
    // Nothing is changed before the place is confirmed.
    expect(listOf(member)).toEqual(["b", "c", "d", "a", "e"]);
    // The row of another group: only its upper half borders a place.
    await pressAt(3, 116);
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "2");
    await pressAt(3, 104);
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "3");
    await pressAt(0, 104);
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "0");
    await press(placeAction("confirm"));
    expect(listOf(member)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("shows the dragged tag where the finger is, without a style attribute (the CSP allows none)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();
    // jsdom has no layout: nothing is under the finger.
    const original = document.elementFromPoint;
    document.elementFromPoint = () => null;
    try {
      const handle = within(placeScreen()).getByTestId("sharing-place-handle");
      fireEvent.pointerDown(handle, { clientX: 300, clientY: 200, button: 0 });
      expect(screen.queryByTestId("sharing-place-ghost")).toBeNull();
      fireEvent.pointerMove(handle, { clientX: 120.5, clientY: 80 });

      const ghost = screen.getByTestId("sharing-place-ghost");
      expect(ghost).toHaveAttribute("data-layout-left", "120.5px");
      // A little above the finger.
      expect(ghost).toHaveAttribute("data-layout-top", "72px");
      expect(ghost).toHaveClass("esp-layout-left", "esp-layout-top", "fixed");
      expect(ghost).not.toHaveAttribute("style");

      fireEvent.pointerMove(handle, { clientX: 60, clientY: 40 });
      expect(screen.getByTestId("sharing-place-ghost")).toHaveAttribute(
        "data-layout-top",
        "32px",
      );
      fireEvent.pointerCancel(handle);
      expect(screen.queryByTestId("sharing-place-ghost")).toBeNull();
    } finally {
      document.elementFromPoint = original;
    }
    await settleAll();
  });

  it("goes on taking presses after a place was decided, also where the effects of a mount run twice", async () => {
    // StrictMode, as the development server mounts the application.
    render(
      <React.StrictMode>
        <Screen target={member} uid="member" />
      </React.StrictMode>,
    );
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();

    await press(placeAction("up"));
    await press(placeAction("confirm"));
    expect(listOf(member)).toEqual(["b", "c", "a", "d", "e"]);
    // The answer came back to the screen: it says so and is not busy.
    expect(screen.getByTestId("sharing-place-message")).toHaveTextContent(
      placeDoneText(A_LABEL),
    );
    expect(placeAction("up")).toHaveAttribute("aria-disabled", "false");

    await press(placeAction("up"));
    await press(placeAction("confirm"));
    expect(listOf(member)).toEqual(["b", "a", "c", "d", "e"]);
  });

  it("shows as such the buttons that cannot be pressed, and says what happened below the list", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();

    // No place is chosen yet: the button is there for the keyboard, dimmed.
    expect(placeAction("confirm")).toHaveAttribute("aria-disabled", "true");
    for (const action of ["up", "down", "confirm"] as const)
      expect(placeAction(action).className).toContain(
        "aria-disabled:opacity-50",
      );
    await press(placeAction("up"));
    await press(placeAction("confirm"));
    const position = screen
      .getByTestId("sharing-place-route")
      .compareDocumentPosition(screen.getByTestId("sharing-place-message"));
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("places the item after the visit chosen on the map", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));

    await press(
      within(screen.getByTestId("fake-place-map")).getByRole("button", {
        name: "after b",
      }),
    );

    expect(listOf(member)).toEqual(["b", "a", "c", "d", "e"]);
    expect(screen.getByTestId("sharing-place-message")).toHaveTextContent(
      placeDoneText(A_LABEL),
    );
  });

  it("places the item in front of the visit chosen on the map, also the first one (SHR-DEC-109)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    const fakeMap = () => within(screen.getByTestId("fake-place-map"));

    await press(fakeMap().getByRole("button", { name: "before d" }));
    expect(listOf(member)).toEqual(["b", "c", "a", "d", "e"]);

    await press(fakeMap().getByRole("button", { name: "before b" }));
    expect(listOf(member)).toEqual(["a", "b", "c", "d", "e"]);
    expect(screen.getByTestId("sharing-place-message")).toHaveTextContent(
      placeDoneText(A_LABEL),
    );
  });

  it("marks the visit of the item whose purchase state the account changed last, in whatever mode (SHR-DEC-114)", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    const hereRow = () =>
      screen
        .getByTestId("sharing-place-here")
        .closest("[data-place-row]")
        ?.getAttribute("data-place-row");
    // Nothing was changed yet: the first visit that is not dealt with.
    expect(screen.getByTestId("fake-place-map")).toHaveAttribute(
      "data-here",
      "b",
    );
    await toList();
    expect(hereRow()).toBe("0");

    // What focus mode recorded, while the account changed nothing here.
    const places = readExternalRoutePlaces(
      member.snapshot(),
      EVENT_NAME,
      SHARED_DAY,
    );
    lastVisit = places?.visits.find((visit) => visit.space === "あ-04a")
      ?.focusKey as string;
    await settle();
    expect(hereRow()).toBe("2");

    // A change of the purchase state in the lists tells more than that.
    act(() => member.edit("c", { purchaseStatus: "Purchased" }));
    await settleAll();
    expect(hereRow()).toBe("1");
    // Putting an item off is a change at its space as well.
    act(() => member.edit("b", { purchaseStatus: "Postpone" }));
    await settleAll();
    expect(hereRow()).toBe("0");
    // A price alone is not.
    act(() => member.edit("d", { price: 300 }));
    await settleAll();
    expect(hereRow()).toBe("0");
    // What another member changed is not where this user is.
    act(() => host.edit("d", { purchaseStatus: "Purchased" }));
    await settleAll();
    expect(member.item("d")?.purchaseStatus).toBe("Purchased");
    expect(hereRow()).toBe("0");
  });

  it("gives no choice for an item whose space is in the list already", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("x");
    await openWindow();
    await press(rowAction("place"));
    await toList();

    expect(placeScreen()).toHaveAttribute("data-place-state", "joined");
    expect(screen.getByTestId("sharing-place-state")).toHaveTextContent(
      placeJoinedText("あ-02a"),
    );
    expect(placeScreen().querySelectorAll("[data-place-slot]")).toHaveLength(0);
    expect(placeAction("up")).toHaveAttribute("aria-disabled", "true");
    // The item is visited with the space it shares.
    expect(listOf(member).slice(0, 2)).toEqual(["b", "x"]);
  });

  it("says so when no other visit is of the item's hall and priority", async () => {
    render(<Screen target={member} uid="member" />);
    await ask(["e"]);
    await toList();
    expect(screen.getByTestId("sharing-place-state")).toHaveTextContent(
      PLACE_NO_SLOT_TEXT,
    );
    expect(placeAction("confirm")).toHaveAttribute("aria-disabled", "true");
  });

  it("waits for an item the list does not hold yet, and takes items that are added while it is open", async () => {
    render(<Screen target={member} uid="member" />);
    await ask(["a"]);
    expect(placeScreen()).toHaveAttribute("data-place-state", "absent");
    expect(screen.getByTestId("sharing-place-state")).toHaveTextContent(
      PLACE_ABSENT_TEXT,
    );

    // The item comes in, and another one is received meanwhile.
    await receive("a");
    expect(placeScreen()).toHaveAttribute("data-place-state", "free");
    await ask(["x", "a"]);
    const chooser = within(placeScreen()).getByTestId("sharing-place-chooser");
    expect(
      [...chooser.querySelectorAll("[data-place-item]")].map((entry) =>
        entry.getAttribute("data-place-item"),
      ),
    ).toEqual(["a", "x"]);
    // The first one stays chosen; the other can be chosen.
    expect(
      within(chooser).getByRole("button", { name: new RegExp(A_LABEL) }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("closes with Escape, back to the window it was opened from", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));

    fireEvent.keyDown(placeScreen().querySelector("h2")!, { key: "Escape" });
    await settle();

    expect(screen.queryByTestId("sharing-place-screen")).toBeNull();
    expect(document.activeElement).toBe(rowAction("place"));
    // Nothing was decided: the item stays where the handoff put it.
    expect(listOf(member)).toEqual(["b", "c", "d", "a", "e"]);
  });
});

describe("the list of the visits on the narrow screen (SHR-DEC-113)", () => {
  const openList = async (): Promise<void> => {
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();
  };
  const row = (index: number): HTMLElement =>
    placeScreen().querySelector<HTMLElement>(`[data-place-row="${index}"]`)!;

  it("shows the names and the explanations in full on the wide screen", async () => {
    render(<Screen target={member} uid="member" />);
    await openList();

    expect(row(0)).toHaveTextContent("あ-02a");
    expect(row(0)).toHaveTextContent("サークルb");
    expect(
      within(placeScreen()).getByTestId("sharing-place-chooser"),
    ).toHaveTextContent(A_LABEL);
    expect(placeScreen()).toHaveTextContent(PLACE_LIST_HINT_TEXT);
    expect(placeScreen()).toHaveTextContent(PLACE_HERE_NOTE_TEXT);
    expect(placeScreen().querySelector("[data-place-names]")).toBeNull();
    expect(placeScreen().querySelector("[data-place-label]")).toBeNull();
    expect(
      placeScreen().querySelector('[data-place-action="help"]'),
    ).toBeNull();
  });

  it("shows the spaces in full, and the names of the circles on a press", async () => {
    layout = "smartphone";
    render(<Screen target={member} uid="member" />);
    await openList();

    expect(routeRows()).toEqual(["あ-02a", "あ-03a", "あ-04a", "あ-05a"]);
    expect(row(0)).not.toHaveTextContent("サークルb");
    const toggle = within(row(0)).getByRole("button", {
      name: placeNamesToggleLabel("あ-02a"),
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await press(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(row(0)).getByTestId("sharing-place-names")).toHaveTextContent(
      "サークルb",
    );
    // Only the row that was pressed.
    expect(row(1)).not.toHaveTextContent("サークルc");
    // The focus stays on the button, which closes the names again.
    expect(document.activeElement).toBe(toggle);
    await press(toggle);
    expect(within(row(0)).queryByTestId("sharing-place-names")).toBeNull();
  });

  it("says in words, for whoever cannot see the marks, what a mark stands for", async () => {
    layout = "smartphone";
    render(<Screen target={member} uid="member" />);
    await openList();

    // The place the user last was at: the mark alone, named in words.
    const here = screen.getByTestId("sharing-place-here");
    expect(here).toHaveTextContent("📍現在地の目安");
    expect(here.querySelector(".sr-only")).toHaveTextContent("現在地の目安");
    // The visit of another priority: marked, not by its colour alone.
    expect(row(3)).toHaveAttribute("data-place-allowed", "false");
    expect(row(3)).toHaveTextContent("✕");
    expect(row(3).querySelector(".sr-only")).toHaveTextContent(
      "ホールまたは優先度が違う",
    );
    await press(
      within(row(3)).getByRole("button", {
        name: placeNamesToggleLabel("あ-05a"),
      }),
    );
    expect(within(row(3)).getByTestId("sharing-place-names")).toHaveTextContent(
      "サークルe（ホールまたは優先度が違う）",
    );
  });

  it("shows the name of the received item on a press, and keeps it in the name of its button", async () => {
    layout = "smartphone";
    render(<Screen target={member} uid="member" />);
    await openList();
    const chooser = within(placeScreen()).getByTestId("sharing-place-chooser");

    expect(chooser).toHaveTextContent("あ-01a");
    expect(
      within(chooser).queryByTestId("sharing-place-item-label"),
    ).toBeNull();
    expect(
      within(chooser).getByRole("button", { name: new RegExp(A_LABEL) }),
    ).toHaveAttribute("aria-pressed", "true");

    const toggle = within(chooser).getByRole("button", {
      name: placeItemToggleLabel("あ-01a"),
    });
    await press(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      within(chooser).getByTestId("sharing-place-item-label"),
    ).toHaveTextContent(A_LABEL);
  });

  it("opens the explanations with ？ 使い方", async () => {
    layout = "smartphone";
    render(<Screen target={member} uid="member" />);
    await openList();

    expect(screen.queryByTestId("sharing-place-help")).toBeNull();
    expect(placeScreen()).not.toHaveTextContent(PLACE_LIST_HINT_TEXT);
    const help = within(placeScreen()).getByRole("button", {
      name: PLACE_HELP_LABEL,
    });
    expect(help).toHaveAttribute("aria-expanded", "false");

    await press(help);
    expect(help).toHaveAttribute("aria-expanded", "true");
    const notes = screen.getByTestId("sharing-place-help");
    expect(notes).toHaveTextContent(PLACE_LIST_HINT_TEXT);
    expect(notes).toHaveTextContent(PLACE_HERE_NOTE_TEXT);
    expect(notes).toHaveTextContent(PLACE_MARKS_NOTE_TEXT);
    await press(help);
    expect(screen.queryByTestId("sharing-place-help")).toBeNull();
  });

  it("places an item with the buttons as on the wide screen", async () => {
    layout = "smartphone";
    render(<Screen target={member} uid="member" />);
    await openList();

    await press(placeAction("up"));
    await press(placeAction("up"));
    expect(chosenSlot()).toHaveAttribute("data-place-slot", "1");
    await press(placeAction("confirm"));
    expect(listOf(member)).toEqual(["b", "a", "c", "d", "e"]);
  });

  it("keeps the names in full where the map is shown", async () => {
    layout = "smartphone";
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));

    expect(placeScreen()).toHaveAttribute("data-place-mode", "map");
    expect(
      within(placeScreen()).getByTestId("sharing-place-chooser"),
    ).toHaveTextContent(A_LABEL);
    expect(placeScreen().querySelector("[data-place-label]")).toBeNull();
  });
});

describe("the names, roles and structure of the screens", () => {
  const violations = async (): Promise<string[]> => {
    const result = await axe.run(document.body, {
      rules: { "color-contrast": { enabled: false } },
    });
    return result.violations.map(
      (violation) =>
        `${violation.id}: ${violation.nodes
          .map((node) => node.html)
          .join(" | ")}`,
    );
  };

  it("have no violation in the window of the items held in trust", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    vi.useRealTimers();
    expect(await violations()).toEqual([]);
  });

  it("have no violation in the screen that places an item, as a list", async () => {
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();
    await press(placeAction("up"));
    expect(await violations()).toEqual([]);
  });

  it("have no violation in the list of the narrow screen, with what it folds away opened", async () => {
    layout = "smartphone";
    render(<Screen target={member} uid="member" />);
    await receive("a");
    await openWindow();
    await press(rowAction("place"));
    await toList();
    expect(await violations()).toEqual([]);
    await press(placeScreen().querySelector("[data-place-names]"));
    await press(placeScreen().querySelector("[data-place-label]"));
    await press(placeAction("help"));
    expect(await violations()).toEqual([]);
  });
});

/**
 * The screen that takes over what is left of a paused member's execute list
 * (SHR-TAKE-009 to 014, 017; design 20.5, 20.6), and the two ways into it: the
 * answer after a member is marked, and the member's marks in the panel. The sync
 * session is the real one, on the fake server and a clock the test moves; the
 * execute list is changed by the application's own planner.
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
import { SHARED_SEND_DELAY_MS } from "../data/sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "../data/sharingSync";
import { handoffIdOf, type HandoffDocument } from "../domain/handoffs";
import { SharingServerError } from "../domain/serverErrors";
import {
  TAKEOVER_CAUTION_TEXT,
  TAKEOVER_CHANGED_TEXT,
  TAKEOVER_MARK_GONE_TEXT,
  TAKEOVER_METHOD_LEAD_TEXT,
  TAKEOVER_NOTHING_TEXT,
  TAKEOVER_OFFERED_TEXT,
  TAKEOVER_OFFLINE_TEXT,
  TAKEOVER_UNDO_NOTE_TEXT,
  takeoverDoneText,
  takeoverTitleText,
  takeoverUndoneText,
} from "../domain/takeoverTexts";
import { TAKEOVER_METHOD_STORAGE_KEY } from "../domain/takeoverPlan";
import type { TakeoverOrderVisit } from "../domain/takeoverOrder";
import {
  closeTakeover,
  readEntrustedRequests,
  requestTakeover,
} from "../hooks/entrustedRequest";
import type { SharingClientState } from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord, SharingRuntimeState } from "../types";
import SharingEntrustedHost from "./SharingEntrustedHost";
import { SharingMarkScope } from "./SharingPurchaseMark";
import SharingSyncIndicator from "./SharingSyncIndicator";

// The map is drawn on a canvas: here it is one button for each item that is
// left, which presses the item's space.
vi.mock("./SharingTakeoverMap", () => ({
  default: (props: {
    items: readonly { id: string }[];
    free: ReadonlySet<string>;
    chosen: readonly string[];
    enabled: boolean;
    onToggle: (itemIds: readonly string[]) => void;
  }) => (
    <div
      data-testid="fake-takeover-map"
      data-chosen={props.chosen.join(",")}
      data-enabled={props.enabled}
    >
      {props.items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() =>
            props.onToggle(props.free.has(item.id) ? [item.id] : [])
          }
        >
          space {item.id}
        </button>
      ))}
    </div>
  ),
}));

// The same of the map that shows the order: the visits that are still to be
// gone to, in their order, and one button that names the cell of space 1 as
// the place the way starts at.
vi.mock("./SharingTakeoverRouteMap", () => ({
  default: (props: {
    visits: readonly TakeoverOrderVisit[] | null;
    start: { row: number; col: number } | null;
    picking: boolean;
    onPick: (cell: { row: number; col: number }) => void;
  }) => (
    <div
      data-testid="fake-route-map"
      data-visits={(props.visits ?? [])
        .filter((visit) => !visit.done && visit.cell)
        .map((visit) => visit.itemIds.join("+"))
        .join(",")}
      data-start={props.start ? `${props.start.row}-${props.start.col}` : ""}
      data-picking={props.picking}
    >
      <button type="button" onClick={() => props.onPick({ row: 2, col: 2 })}>
        cell of space 1
      </button>
    </div>
  ),
}));

const DAY = SHARED_DAY;
const HOLDER = "ホストさん";
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  // The member's own item, marked as one to go to early.
  shoppingItem("c", { number: "02b", remarks: "優先" }),
  // The map of the day has no space 3.
  shoppingItem("d", { number: "03a", remarks: "委託無" }),
];

// The screen is loaded when it is first asked for, and so is its second step.
beforeAll(async () => {
  await import("./SharingTakeoverScreen");
  await import("./SharingTakeoverMethod");
});

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};
let host: SyncDevice;
let member: SyncDevice;
let third: SyncDevice;
/** Brings what the device holds onto the screen. */
let refresh: () => void = () => {};
let layout: "pc" | "smartphone" = "pc";
let announced: string[] = [];
/**
 * Runs once, between the press that takes over and the request it sends:
 * what another member did that the screen has not heard of.
 */
let meanwhile: (() => Promise<unknown>) | null = null;
/** What the screen asked the session to take over, request by request. */
let requests: Array<Parameters<SharingBridge["takeOver"]>> = [];
/** True: the device reads the day as one without a map. */
let mapless = false;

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
  host = device("host", ["a", "b", "d"]);
  member = device("member", ["c"]);
  third = device("third", []);
  refresh = () => {};
  layout = "pc";
  announced = [];
  meanwhile = null;
  requests = [];
  mapless = false;
  window.localStorage.removeItem(TAKEOVER_METHOD_STORAGE_KEY);
  await clock.settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);
});
afterEach(() => {
  act(() => closeTakeover());
  untrack();
});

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
    handoffItemLabel: target.sync.handoffItemLabel,
    keepEntrusted: target.sync.keepEntrusted,
    setPause: target.sync.setPause,
    clearPause: target.sync.clearPause,
    remainingOf: target.sync.remainingOf,
    takeOver: async (...request: Parameters<SharingBridge["takeOver"]>) => {
      requests.push(request);
      const first = meanwhile;
      meanwhile = null;
      if (first) await first();
      return target.sync.takeOver(...request);
    },
    giveBackTakeovers: target.sync.giveBackTakeovers,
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
    (name: string, day: string) => {
      const read = readExternalRoutePlaces(target.snapshot(), name, day);
      return read && mapless ? { ...read, mapData: null } : read;
    },
    [target],
  );
  return (
    <SharingMarkScope eventName={EVENT_NAME} bridge={bridge}>
      <SharingSyncIndicator
        link={link(uid)}
        client={clientState(uid)}
        mode="edit"
        dayKey={DAY}
        onOpenSharing={() => {}}
        onAnnounce={(text) => announced.push(text)}
        bridge={bridge}
      />
      <SharingEntrustedHost
        roomId={ROOM_ID}
        eventName={EVENT_NAME}
        items={shown.items}
        onUpdateItem={() => {}}
        layoutMode={layout}
        purchaseStatusControlMode="cycle"
        skipLimitedPurchaseForSingleQuantity={false}
        readPlaces={readPlaces}
        revision={shown.revision}
        changeRouteItems={changeRouteItems}
        lastChangedVisit={() => null}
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
const openMember = (uid: string): HTMLElement => {
  const button = openPanel().querySelector<HTMLElement>(
    `[data-testid="sharing-sync-member"][data-member-uid="${uid}"]`,
  );
  if (!button) throw new Error(`no button of ${uid}`);
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  return within(openPanel()).getByTestId("sharing-sync-member-detail");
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
  target.source().executeModeItems[DAY] ?? [];
const pause = async (by: SyncDevice, memberUid: string): Promise<void> => {
  await act(async () => {
    await by.sync.setPause(ROOM_ID, memberUid, DAY);
  });
  await settleAll();
};
/** The host is marked as paused, and the member's screen takes its list. */
const opened = async (): Promise<HTMLElement> => {
  await pause(third, "host");
  render(<Screen target={member} uid="member" />);
  await settleAll();
  await press(within(openMember("host")).getByTestId("sharing-takeover-open"));
  return screen.getByTestId("sharing-takeover-screen");
};
const takeoverScreen = () => screen.getByTestId("sharing-takeover-screen");
const count = () => screen.getByTestId("sharing-takeover-count");
const confirmButton = () => screen.getByTestId("sharing-takeover-confirm");
/** Where the day has a map: on to the choice of the order. */
const nextButton = () => screen.getByTestId("sharing-takeover-next");
/** Through both steps, with the order the screen proposes. */
const takeChosen = async (): Promise<void> => {
  await press(nextButton());
  await press(confirmButton());
};
const methodOf = (value: "keep" | "reorder"): HTMLElement => {
  const block = takeoverScreen().querySelector<HTMLElement>(
    `[data-testid="sharing-takeover-method"][data-method="${value}"]`,
  );
  if (!block) throw new Error(`no method ${value}`);
  return block;
};
const rowOf = (itemId: string): HTMLElement => {
  const row = takeoverScreen().querySelector<HTMLElement>(
    `[data-testid="sharing-takeover-item"][data-item-id="${itemId}"]`,
  );
  if (!row) throw new Error(`no row of ${itemId}`);
  return row;
};
const openHall = (): void => {
  const toggle = screen.getByTestId("sharing-takeover-hall-toggle");
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
};

describe("the ways into the screen", () => {
  it("opens from the marks of the member in the panel, while something is left", async () => {
    await pause(third, "host");
    render(<Screen target={member} uid="member" />);
    await settleAll();

    const detail = openMember("host");
    const button = within(detail).getByTestId("sharing-takeover-open");
    expect(button).toHaveTextContent("このルートを引き継ぐ");
    await press(button);

    expect(takeoverScreen()).toHaveAccessibleName(
      takeoverTitleText(HOLDER, DAY),
    );
    // The panel gives way to the screen.
    expect(screen.queryByTestId("sharing-sync-panel")).toBeNull();
    expect(readEntrustedRequests().takeover).toEqual({
      roomId: ROOM_ID,
      holderUid: "host",
      dayKey: DAY,
    });
  });

  it("is not offered for the account's own mark, nor once everything is taken", async () => {
    await pause(third, "host");
    await pause(third, "member");
    render(<Screen target={member} uid="member" />);
    await settleAll();

    expect(
      within(openMember("member")).queryByTestId("sharing-takeover-open"),
    ).toBeNull();

    await act(async () => {
      await third.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b", "d"]);
    });
    await settleAll();
    expect(
      within(openMember("host")).queryByTestId("sharing-takeover-open"),
    ).toBeNull();
  });

  it("opens from the answer after a member is marked", async () => {
    render(<Screen target={member} uid="member" />);
    await settleAll();

    await press(within(openMember("host")).getByTestId("sharing-pause-set"));
    await press(screen.getByTestId("sharing-pause-submit"));

    expect(
      screen.getByTestId("sharing-pause-result-remaining"),
    ).toHaveTextContent(`${HOLDER}の、この日の残りは、3件です。`);
    const button = screen.getByTestId("sharing-pause-takeover");
    expect(button).toHaveTextContent("残りを引き継ぐ");
    await press(button);

    expect(screen.queryByTestId("sharing-pause-dialog")).toBeNull();
    expect(takeoverScreen()).toHaveAttribute("data-holder-uid", "host");
  });

  it("leads nowhere after the account marks itself, or when nothing is left", async () => {
    render(<Screen target={member} uid="member" />);
    await settleAll();

    await press(within(openMember("member")).getByTestId("sharing-pause-set"));
    await press(screen.getByTestId("sharing-pause-submit"));
    expect(screen.getByTestId("sharing-pause-result")).toBeInTheDocument();
    expect(screen.queryByTestId("sharing-pause-takeover")).toBeNull();
    expect(screen.queryByTestId("sharing-pause-result-remaining")).toBeNull();
    await press(screen.getByTestId("sharing-pause-close"));

    // The third member's list is empty.
    await press(within(openMember("third")).getByTestId("sharing-pause-set"));
    await press(screen.getByTestId("sharing-pause-submit"));
    expect(
      screen.getByTestId("sharing-pause-result-remaining"),
    ).toHaveTextContent("この日の残りは、ありません。");
    expect(screen.queryByTestId("sharing-pause-takeover")).toBeNull();
  });
});

describe("choosing what is taken over", () => {
  it("starts with everything chosen, and says when the list was last sent and seen", async () => {
    const dialog = await opened();

    expect(dialog).toHaveAttribute("data-takeover-phase", "choose");
    expect(count()).toHaveTextContent("選択中 3件");
    expect(nextButton()).toHaveTextContent("次へ（3件の入れ方を選ぶ）");
    expect(nextButton()).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByTestId("sharing-takeover-all")).toBeChecked();
    expect(screen.getByTestId("sharing-takeover-times")).toHaveTextContent(
      new RegExp(`^${HOLDER}のルートの最終更新 \\d\\d:\\d\\d／最終確認 `),
    );
    expect(screen.getByTestId("sharing-takeover-times")).toHaveTextContent(
      TAKEOVER_CAUTION_TEXT,
    );
    // The heading has the keyboard focus.
    expect(document.activeElement).toBe(
      within(dialog).getByRole("heading", { level: 2 }),
    );
  });

  it("lists the items of a hall when it is opened, and takes single ones out", async () => {
    await opened();

    const hall = screen.getByTestId("sharing-takeover-hall");
    expect(hall).toHaveTextContent("ホール未定義 3件");
    const toggle = screen.getByTestId("sharing-takeover-hall-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("sharing-takeover-item")).toBeNull();

    openHall();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      screen
        .getAllByTestId("sharing-takeover-item")
        .map((row) => row.getAttribute("data-item-id")),
    ).toEqual(["a", "b", "d"]);
    expect(rowOf("a")).toHaveTextContent("あ-01a サークルa / 新刊a");

    fireEvent.click(within(rowOf("b")).getByRole("checkbox"));
    expect(count()).toHaveTextContent("選択中 2件");
    expect(nextButton()).toHaveTextContent("次へ（2件の入れ方を選ぶ）");
    expect(screen.getByTestId("sharing-takeover-all")).toHaveAttribute(
      "data-check-state",
      "some",
    );
    expect(screen.getByTestId("sharing-takeover-hall-box")).toHaveAttribute(
      "data-check-state",
      "some",
    );

    // The box of the hall chooses all of it again; once more, none of it.
    fireEvent.click(screen.getByTestId("sharing-takeover-hall-box"));
    expect(count()).toHaveTextContent("選択中 3件");
    fireEvent.click(screen.getByTestId("sharing-takeover-all"));
    expect(count()).toHaveTextContent("選択中 0件");
    // With nothing chosen there is no order to ask for.
    expect(screen.queryByTestId("sharing-takeover-next")).toBeNull();
    expect(confirmButton()).toHaveAttribute("aria-disabled", "true");

    // Nothing is taken with nothing chosen.
    await press(confirmButton());
    expect(serverHandoff("host", "a")).toBeUndefined();
    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "choose");
  });

  it("shows what somebody has taken, and does not offer it", async () => {
    await pause(third, "host");
    await act(async () => {
      await third.sync.takeOver(ROOM_ID, "host", DAY, ["b"]);
    });
    await settleAll();
    render(<Screen target={member} uid="member" />);
    await settleAll();
    await press(
      within(openMember("host")).getByTestId("sharing-takeover-open"),
    );

    expect(screen.getByTestId("sharing-takeover-hall")).toHaveTextContent(
      "ホール未定義 2件（ほかに、引継済1件）",
    );
    openHall();
    expect(rowOf("b")).toHaveAttribute("data-item-state", "taken");
    expect(rowOf("b")).toHaveTextContent(/引継済（.+さん）/);
    expect(within(rowOf("b")).queryByRole("checkbox")).toBeNull();
    expect(count()).toHaveTextContent("選択中 2件");
    // Nothing is skipped: no line says so.
    expect(screen.queryByTestId("sharing-takeover-skipped")).toBeNull();
  });

  it("shows an item with an open offer, says why it is skipped, and does not offer it", async () => {
    // The host had offered `d` to the third member before the mark.
    await act(async () => {
      await host.sync.proposeHandoff(ROOM_ID, {
        kind: "give",
        itemId: "d",
        dayKey: DAY,
        takerUid: "third",
      });
    });
    await settleAll();
    await opened();

    expect(count()).toHaveTextContent("選択中 2件");
    // How many are skipped is said before a hall is opened (RTO-DEC-73):
    // above the list, and in the heading of the hall.
    const skipped = screen.getByTestId("sharing-takeover-skipped");
    expect(skipped).toHaveTextContent(
      "受け渡しの申し出がある1件は、引き継ぎでは飛ばします。",
    );
    expect(
      skipped.compareDocumentPosition(
        screen.getByTestId("sharing-takeover-all"),
      ),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(skipped.closest('[role="status"], [aria-live]')).toBeNull();
    expect(screen.getByTestId("sharing-takeover-hall")).toHaveTextContent(
      "ホール未定義 2件（ほかに、申し出あり1件）",
    );
    openHall();
    expect(rowOf("d")).toHaveAttribute("data-item-state", "offered");
    expect(rowOf("d")).toHaveTextContent(TAKEOVER_OFFERED_TEXT);
    expect(within(rowOf("d")).queryByRole("checkbox")).toBeNull();

    // Taking everything leaves it to its parties.
    await takeChosen();
    await settleAll();
    expect(serverHandoff("host", "a")).toMatchObject({ kind: "takeover" });
    expect(serverHandoff("host", "d")).toMatchObject({
      kind: "give",
      status: "open",
    });
  });

  it("counts the taken and the skipped items of a hall side by side", async () => {
    await act(async () => {
      await host.sync.proposeHandoff(ROOM_ID, {
        kind: "give",
        itemId: "d",
        dayKey: DAY,
        takerUid: "third",
      });
    });
    await settleAll();
    await pause(third, "host");
    await act(async () => {
      await third.sync.takeOver(ROOM_ID, "host", DAY, ["b"]);
    });
    await settleAll();
    render(<Screen target={member} uid="member" />);
    await settleAll();
    await press(
      within(openMember("host")).getByTestId("sharing-takeover-open"),
    );

    expect(screen.getByTestId("sharing-takeover-skipped")).toHaveTextContent(
      "受け渡しの申し出がある1件は、引き継ぎでは飛ばします。",
    );
    expect(screen.getByTestId("sharing-takeover-hall")).toHaveTextContent(
      "ホール未定義 1件（ほかに、引継済1件、申し出あり1件）",
    );
    expect(count()).toHaveTextContent("選択中 1件");
  });

  it("chooses on the map as well, where the day has one", async () => {
    await opened();

    const toMap = takeoverScreen().querySelector<HTMLElement>(
      '[data-takeover-switch="map"]',
    );
    expect(toMap).toHaveAttribute("aria-pressed", "false");
    await press(toMap);

    expect(takeoverScreen()).toHaveAttribute("data-takeover-mode", "map");
    const map = screen.getByTestId("fake-takeover-map");
    expect(map).toHaveAttribute("data-chosen", "a,b,d");
    fireEvent.click(within(map).getByText("space b"));
    expect(screen.getByTestId("fake-takeover-map")).toHaveAttribute(
      "data-chosen",
      "a,d",
    );
    expect(count()).toHaveTextContent("選択中 2件");

    // The choice is the same one in the list.
    await press(
      takeoverScreen().querySelector('[data-takeover-switch="list"]'),
    );
    openHall();
    expect(within(rowOf("b")).getByRole("checkbox")).not.toBeChecked();
    expect(within(rowOf("a")).getByRole("checkbox")).toBeChecked();
  });
});

describe("taking over", () => {
  it("takes the chosen items into the execute list, and says so", async () => {
    await opened();
    openHall();
    fireEvent.click(within(rowOf("b")).getByRole("checkbox"));

    await takeChosen();

    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "done");
    expect(screen.getByTestId("sharing-takeover-result")).toHaveTextContent(
      takeoverDoneText(HOLDER, 2),
    );
    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "takeover",
      status: "accepted",
      takerUid: "member",
    });
    expect(serverHandoff("host", "b")).toBeUndefined();
    expect([...listOf(member)].sort()).toEqual(["a", "c", "d"]);
    // The holder's own list is not touched.
    expect(listOf(host)).toEqual(["a", "b", "d"]);
    expect(document.activeElement).toBe(
      within(takeoverScreen()).getByRole("heading", { level: 2 }),
    );

    await press(screen.getByTestId("sharing-takeover-finish"));
    expect(screen.queryByTestId("sharing-takeover-screen")).toBeNull();
    expect(readEntrustedRequests().takeover).toBeNull();
  });

  it("takes nothing when somebody was first, and shows what can still be taken", async () => {
    await opened();
    await press(nextButton());
    // The request names all three: the screen has not heard of it yet.
    meanwhile = () => third.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);

    await press(confirmButton());

    // The order is asked for again, for what can still be taken.
    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "method");
    expect(screen.getByTestId("sharing-takeover-said")).toHaveTextContent(
      TAKEOVER_CHANGED_TEXT,
    );
    expect(serverHandoff("host", "a")).toMatchObject({ takerUid: "third" });
    expect(serverHandoff("host", "b")).toBeUndefined();
    expect(listOf(member)).toEqual(["c"]);
    expect(confirmButton()).toHaveTextContent("この順で2件を引き継ぐ");
    await press(screen.getByTestId("sharing-takeover-back"));
    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "choose");
    expect(count()).toHaveTextContent("選択中 2件");
    openHall();
    expect(rowOf("a")).toHaveAttribute("data-item-state", "taken");

    // Confirmed again, the rest is taken.
    await takeChosen();
    expect(screen.getByTestId("sharing-takeover-result")).toHaveTextContent(
      takeoverDoneText(HOLDER, 2),
    );
    expect(requests.at(-1)![3]).toEqual(["b", "d"]);
    expect([...listOf(member)].sort()).toEqual(["b", "c", "d"]);
  });

  it("takes nothing once the mark is off, and says why", async () => {
    await opened();

    await act(async () => {
      await host.sync.clearPause(ROOM_ID, "host", DAY);
    });
    await settleAll();

    expect(screen.getByTestId("sharing-takeover-blocked")).toHaveTextContent(
      TAKEOVER_MARK_GONE_TEXT,
    );
    expect(nextButton()).toHaveAttribute("aria-disabled", "true");
    await press(nextButton());
    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "choose");
    expect(serverHandoff("host", "a")).toBeUndefined();
    expect(listOf(member)).toEqual(["c"]);
  });

  it("takes nothing while the room is not connected", async () => {
    await opened();

    world.down = () => new SharingServerError("network");
    act(() => world.staleListeners());
    await settleAll();

    expect(screen.getByTestId("sharing-takeover-blocked")).toHaveTextContent(
      TAKEOVER_OFFLINE_TEXT,
    );
    // What is left is not known: there is nothing to ask the order of.
    expect(screen.queryByTestId("sharing-takeover-next")).toBeNull();
    expect(confirmButton()).toHaveAttribute("aria-disabled", "true");
    await press(confirmButton());
    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "choose");
    expect(listOf(member)).toEqual(["c"]);
  });

  it("says that nothing is left once the others have taken everything", async () => {
    await opened();

    await act(async () => {
      await third.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b", "d"]);
    });
    await settleAll();

    expect(screen.getByTestId("sharing-takeover-blocked")).toHaveTextContent(
      TAKEOVER_NOTHING_TEXT,
    );
    expect(count()).toHaveTextContent("選択中 0件");
  });
});

describe("choosing where the taken items go", () => {
  const routeMap = () => screen.getByTestId("fake-route-map");
  const toView = (value: "method" | "route") =>
    press(takeoverScreen().querySelector(`[data-takeover-view="${value}"]`));
  const stepsOf = (value: "keep" | "reorder") =>
    within(methodOf(value)).getByTestId("sharing-takeover-steps");

  it("asks for the order where the day has a map, and says what each way costs", async () => {
    await opened();
    await press(nextButton());

    const dialog = takeoverScreen();
    expect(dialog).toHaveAttribute("data-takeover-phase", "method");
    expect(dialog).toHaveTextContent(TAKEOVER_METHOD_LEAD_TEXT);
    expect(document.activeElement).toBe(
      within(dialog).getByRole("heading", { level: 2 }),
    );
    // Method A the first time (RTO-ASM-13).
    expect(within(methodOf("keep")).getByRole("radio")).toBeChecked();
    expect(within(methodOf("reorder")).getByRole("radio")).not.toBeChecked();
    // The way starts at the member's own visit: space 2. `a` is at space 1,
    // one step away; `b` is at space 2 as well.
    expect(screen.getByTestId("sharing-takeover-start")).toHaveAttribute(
      "data-start-source",
      "first",
    );
    expect(screen.getByTestId("sharing-takeover-start")).toHaveTextContent(
      "歩き始める場所：あ-02b（まだ回っていない最初の訪問先）",
    );
    expect(stepsOf("keep")).toHaveAttribute("data-steps", "2");
    expect(stepsOf("reorder")).toHaveAttribute("data-steps", "1");
    expect(stepsOf("reorder")).toHaveTextContent("歩く距離の目安：約1セル分");
    // `d` has no place on the map.
    expect(screen.getByTestId("sharing-takeover-loose")).toHaveTextContent(
      "地図に場所が無い1件は、それぞれのホールの最後へ入れます。",
    );
    // The member's own 優先 comes later with method A, not with method B.
    expect(methodOf("keep")).toHaveTextContent(
      "「優先」1件：遅くなる1件、最大+2",
    );
    expect(methodOf("reorder")).toHaveTextContent(
      "「優先」1件：遅くなりません",
    );
    expect(methodOf("keep")).toHaveTextContent("「委託無」引き継いで入る1件");
    expect(confirmButton()).toHaveTextContent("この順で3件を引き継ぐ");
    expect(confirmButton()).toHaveAttribute("aria-disabled", "false");
    // Nothing is written by coming here.
    expect(requests).toEqual([]);
  });

  it("lists the turns of the marked items, as they are counted from now on", async () => {
    await opened();
    await press(nextButton());

    const toggle = screen.getByTestId("sharing-takeover-shifts-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await press(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const rows = screen.getAllByTestId("sharing-takeover-shift-entry");
    expect(rows.map((row) => row.getAttribute("data-item-id"))).toEqual([
      "c",
      "d",
    ]);
    expect(rows[0]).toHaveTextContent(
      "あ-02b サークルc / 新刊c（優先）：1番目→3番目",
    );
    expect(rows[1]).toHaveTextContent("（委託無）：4番目に入ります");

    // The list follows the method that is chosen.
    fireEvent.click(within(methodOf("reorder")).getByRole("radio"));
    expect(
      screen.getAllByTestId("sharing-takeover-shift-entry")[0],
    ).toHaveTextContent("（優先）：1番目のまま");
  });

  it("shows the order on the map before anything is written", async () => {
    await opened();
    await press(nextButton());
    await toView("route");

    expect(routeMap()).toHaveAttribute("data-visits", "a,b,c");
    expect(routeMap()).toHaveAttribute("data-start", "2-3");
    expect(routeMap()).toHaveAttribute("data-picking", "false");

    await toView("method");
    fireEvent.click(within(methodOf("reorder")).getByRole("radio"));
    await toView("route");
    expect(routeMap()).toHaveAttribute("data-visits", "c,b,a");
    expect(requests).toEqual([]);
  });

  it("puts the taken items into the order of the method that is chosen", async () => {
    await opened();
    await press(nextButton());
    fireEvent.click(within(methodOf("reorder")).getByRole("radio"));
    await press(confirmButton());

    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "done");
    expect(screen.queryByTestId("sharing-takeover-unordered")).toBeNull();
    expect(requests.at(-1)![4]).toEqual({
      order: ["c", "b", "a", "d"],
      groups: ["c"],
    });
    expect(listOf(member)).toEqual(["c", "b", "a", "d"]);
    // The method is the one offered first the next time, on this device.
    expect(window.localStorage.getItem(TAKEOVER_METHOD_STORAGE_KEY)).toContain(
      "reorder",
    );
  });

  it("works the order out again from the place the user names on the map", async () => {
    await opened();
    await press(nextButton());

    await press(screen.getByTestId("sharing-takeover-start-pick"));
    // The map is shown, and a press names a cell instead of choosing items.
    expect(routeMap()).toHaveAttribute("data-picking", "true");
    await press(within(routeMap()).getByText("cell of space 1"));
    expect(routeMap()).toHaveAttribute("data-picking", "false");
    expect(routeMap()).toHaveAttribute("data-start", "2-2");

    await toView("method");
    const start = screen.getByTestId("sharing-takeover-start");
    expect(start).toHaveAttribute("data-start-source", "picked");
    expect(start).toHaveTextContent(
      "歩き始める場所：あ-01a（地図で選びました）",
    );
    // From space 1: `a` at once, then one step to space 2.
    expect(stepsOf("keep")).toHaveAttribute("data-steps", "1");
    expect(stepsOf("reorder")).toHaveAttribute("data-steps", "1");

    await press(screen.getByTestId("sharing-takeover-start-reset"));
    expect(screen.getByTestId("sharing-takeover-start")).toHaveAttribute(
      "data-start-source",
      "first",
    );
    expect(stepsOf("keep")).toHaveAttribute("data-steps", "2");
    expect(screen.queryByTestId("sharing-takeover-start-reset")).toBeNull();
  });

  it("goes back to the choice of the items, and keeps it", async () => {
    await opened();
    openHall();
    fireEvent.click(within(rowOf("d")).getByRole("checkbox"));
    await press(nextButton());
    expect(confirmButton()).toHaveTextContent("この順で2件を引き継ぐ");
    expect(screen.queryByTestId("sharing-takeover-loose")).toBeNull();

    await press(screen.getByTestId("sharing-takeover-back"));

    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "choose");
    expect(count()).toHaveTextContent("選択中 2件");
    expect(requests).toEqual([]);
  });

  it("is not asked for where the map has no place for what is chosen", async () => {
    await opened();
    openHall();
    fireEvent.click(within(rowOf("a")).getByRole("checkbox"));
    fireEvent.click(within(rowOf("b")).getByRole("checkbox"));

    // Only `d` is chosen: it goes to the end of its hall.
    expect(screen.queryByTestId("sharing-takeover-next")).toBeNull();
    expect(confirmButton()).toHaveTextContent("1件を引き継ぐ");
    await press(confirmButton());

    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "done");
    expect(requests.at(-1)![4]).toBeUndefined();
    expect(listOf(member)).toEqual(["c", "d"]);
  });

  it("is not asked for on a day without a map (SHR-DEC-208)", async () => {
    mapless = true;
    await opened();

    // No map to choose on, and no order to work out.
    expect(screen.queryByTestId("sharing-takeover-next")).toBeNull();
    expect(confirmButton()).toHaveTextContent("3件を引き継ぐ");
    await press(confirmButton());

    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "done");
    expect(requests.at(-1)![4]).toBeUndefined();
    expect(listOf(member)[0]).toBe("c");
    expect([...listOf(member)].sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("gives the items back and puts the list into its order from before", async () => {
    member.save((draft) => {
      draft.executeModeItems[EVENT_NAME]![DAY] = ["c"];
    });
    await opened();
    await press(nextButton());
    await press(confirmButton());
    // Method A: the taken visits come first here.
    expect(listOf(member)).toEqual(["a", "b", "c", "d"]);
    const undo = screen.getByTestId("sharing-takeover-undo");

    await press(undo);

    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "choose");
    expect(listOf(member)).toEqual(["c"]);
    expect(serverHandoff("host", "a")).toMatchObject({ status: "cancelled" });
  });

  it("keeps an item the list held already where the list is put back to", async () => {
    // The member goes for `b` as well, before its own `c`.
    member.save((draft) => {
      draft.executeModeItems[EVENT_NAME]![DAY] = ["b", "c"];
    });
    await opened();
    await press(nextButton());
    fireEvent.click(within(methodOf("reorder")).getByRole("radio"));
    await press(confirmButton());
    expect([...listOf(member)].sort()).toEqual(["a", "b", "c", "d"]);
    expect(screen.getByTestId("sharing-takeover-undo")).toBeInTheDocument();

    await press(screen.getByTestId("sharing-takeover-undo"));

    expect(listOf(member)).toEqual(["b", "c"]);
  });
});

describe("taking it back right after", () => {
  it("gives the taken items back and leaves the list as it was", async () => {
    await opened();
    await takeChosen();
    expect([...listOf(member)].sort()).toEqual(["a", "b", "c", "d"]);

    const undo = screen.getByTestId("sharing-takeover-undo");
    expect(undo).toHaveTextContent("元に戻す");
    expect(screen.getByTestId("sharing-takeover-undo-note")).toHaveTextContent(
      TAKEOVER_UNDO_NOTE_TEXT,
    );
    await press(undo);

    expect(takeoverScreen()).toHaveAttribute("data-takeover-phase", "choose");
    expect(screen.getByTestId("sharing-takeover-said")).toHaveTextContent(
      takeoverUndoneText(3),
    );
    expect(listOf(member)).toEqual(["c"]);
    expect(serverHandoff("host", "a")).toMatchObject({ status: "cancelled" });
    // Everything can be taken again.
    expect(count()).toHaveTextContent("選択中 3件");
  });

  it("is offered no longer once a purchase state of the list changes", async () => {
    await opened();
    await takeChosen();
    expect(screen.getByTestId("sharing-takeover-undo")).toBeInTheDocument();

    act(() => member.edit("c", { purchaseStatus: "Purchased" }));
    await settleAll();

    expect(screen.queryByTestId("sharing-takeover-undo")).toBeNull();
    expect(screen.queryByTestId("sharing-takeover-undo-note")).toBeNull();
    expect(screen.getByTestId("sharing-takeover-result")).toBeInTheDocument();
  });

  it("is offered no longer once the order of the list changes", async () => {
    member.save((draft) => {
      draft.executeModeItems[EVENT_NAME]![DAY] = ["c", "b"];
    });
    await opened();
    openHall();
    fireEvent.click(within(rowOf("b")).getByRole("checkbox"));
    await takeChosen();
    expect(screen.getByTestId("sharing-takeover-undo")).toBeInTheDocument();

    act(() =>
      member.save((draft) => {
        const list = draft.executeModeItems[EVENT_NAME]![DAY]!;
        draft.executeModeItems[EVENT_NAME]![DAY] = [
          ...list.filter((id) => id !== "c"),
          "c",
        ];
      }),
    );
    await settleAll();

    expect(screen.queryByTestId("sharing-takeover-undo")).toBeNull();
  });
});

describe("the names, roles and structure of the screen", () => {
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

  it("has no violation while choosing, in the list of a hall, and after taking", async () => {
    const dialog = await opened();
    expect(await violations()).toEqual([]);
    // Nothing of the screen is a live region (AGENTS.md, 2026-12-16).
    expect(dialog.querySelector('[role="status"], [aria-live]')).toBeNull();

    openHall();
    expect(await violations()).toEqual([]);

    await press(nextButton());
    expect(await violations()).toEqual([]);
    await press(screen.getByTestId("sharing-takeover-shifts-toggle"));
    expect(await violations()).toEqual([]);
    expect(
      takeoverScreen().querySelector('[role="status"], [aria-live]'),
    ).toBeNull();

    await press(confirmButton());
    expect(await violations()).toEqual([]);
    expect(
      takeoverScreen().querySelector('[role="status"], [aria-live]'),
    ).toBeNull();
  });

  it("closes with Escape, and with the button of a phone's layout", async () => {
    layout = "smartphone";
    await opened();

    fireEvent.keyDown(takeoverScreen(), { key: "Escape" });
    await settleAll();
    expect(screen.queryByTestId("sharing-takeover-screen")).toBeNull();

    act(() =>
      requestTakeover({ roomId: ROOM_ID, holderUid: "host", dayKey: DAY }),
    );
    await settleAll();
    await press(screen.getByTestId("sharing-takeover-close"));
    expect(screen.queryByTestId("sharing-takeover-screen")).toBeNull();
  });
});

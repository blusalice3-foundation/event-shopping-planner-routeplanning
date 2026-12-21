/**
 * The screens of the handoffs of items between the members (SHR-HAND-001 to
 * 018): the entries that make an offer, the section of the panel that
 * answers one, the marks, the notices the screen says, and what is refused
 * while the room is not connected. The sync session is the real one, on the
 * fake server and a clock the test moves.
 */
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import axe from "axe-core";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { HANDOFF_GIVE_BUTTON_LABEL } from "../domain/handoffMarks";
import { handoffIdOf, type HandoffDocument } from "../domain/handoffs";
import {
  HANDOFF_GIVE_NOTHING_TEXT,
  HANDOFF_ICON_NOTE,
  HANDOFF_KEPT_TEXT,
  HANDOFF_NONE_TEXT,
  HANDOFF_OFFLINE_TEXT,
  HANDOFF_OPEN_ALREADY_TEXT,
  HANDOFF_TAKEN_FIRST_TEXT,
  HANDOFF_TAKE_OWN_TEXT,
  handoffAddedText,
  handoffGiveSentText,
  handoffGiveSkippedText,
  handoffRemovedText,
  handoffTakeSentText,
} from "../domain/handoffTexts";
import { MEMBER_UNCONFIRMED_MS } from "../domain/otherMemberPlacements";
import {
  hostEntrusted,
  readEntrustedRequests,
} from "../hooks/entrustedRequest";
import { SharingServerError } from "../domain/serverErrors";
import {
  useMapMemberPlacements,
  usePlacementFilterState,
  type SharingClientState,
} from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord, SharingRuntimeState } from "../types";
import SharingHandoffMark, {
  SharingHandoffGiveButton,
  SharingHandoffGiveEntry,
} from "./SharingHandoffMark";
import SharingPlacementMark from "./SharingPlacementMark";
import { SharingMarkScope } from "./SharingPurchaseMark";
import SharingSyncIndicator from "./SharingSyncIndicator";

const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
  shoppingItem("d", { number: "03a" }),
];
const A_LABEL = "サークルa / 新刊a";
const A_ID = handoffIdOf("host", "a");

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};
let host: SyncDevice;
let member: SyncDevice;
let third: SyncDevice;

const settle = (ms = 0) => act(() => clock.settle(ms));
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
  host = device("host", ["a", "b"]);
  member = device("member", ["c"]);
  third = device("third", []);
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

/** The bridge of the tab in charge, answered by a device's session. */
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
    setHideOthers: (roomId: string, hidden: boolean) =>
      target.sync.setHideOthers(roomId, hidden),
    proposeHandoff: target.sync.proposeHandoff,
    answerHandoff: target.sync.answerHandoff,
    handoffDayOf: target.sync.handoffDayOf,
    handoffItemLabel: target.sync.handoffItemLabel,
  }) as unknown as SharingBridge;

interface ScreenOptions {
  onAnnounce?: (message: string) => void;
  /** What the screen holds besides the icon, inside the scope of the room. */
  rows?: React.ReactNode;
}

/** The icon of the event with the rows around it, as `uid` sees them. */
const renderScreen = (
  target: SyncDevice,
  uid: string,
  options: ScreenOptions = {},
) => {
  const bridge = bridgeOf(target, uid);
  render(
    <SharingMarkScope eventName={EVENT_NAME} bridge={bridge}>
      {options.rows}
      <SharingSyncIndicator
        link={link(uid)}
        client={clientState(uid)}
        mode="edit"
        onOpenSharing={() => {}}
        onAnnounce={options.onAnnounce}
        bridge={bridge}
      />
    </SharingMarkScope>,
  );
  return bridge;
};

const icon = () => screen.getByTestId("sharing-sync-icon");
const openPanel = (): HTMLElement => {
  if (!screen.queryByTestId("sharing-sync-panel")) fireEvent.click(icon());
  return screen.getByTestId("sharing-sync-panel");
};
const section = (): HTMLElement =>
  within(openPanel()).getByTestId("sharing-handoffs");
const stepButton = (
  step: "accept" | "decline" | "cancel",
): HTMLElement | null =>
  section().querySelector<HTMLElement>(`[data-handoff-step="${step}"]`);
const press = async (element: HTMLElement | null): Promise<void> => {
  if (!element) throw new Error("the control is not on the screen");
  fireEvent.click(element);
  await settleAll();
};
const serverHandoff = (
  holderUid: string,
  itemId: string,
): HandoffDocument | undefined =>
  world.handoffs.get(ROOM_ID)?.get(handoffIdOf(holderUid, itemId));
const listOf = (target: SyncDevice): readonly string[] =>
  target.source().executeModeItems[SHARED_DAY] ?? [];
const giveA = async (takerUid: string | null = "member"): Promise<void> => {
  await act(async () => {
    await host.sync.proposeHandoff(ROOM_ID, {
      kind: "give",
      itemId: "a",
      dayKey: SHARED_DAY,
      takerUid,
    });
  });
  await settleAll();
};
const offline = async (): Promise<void> => {
  world.down = () => new SharingServerError("network");
  act(() => world.staleListeners());
  await settleAll();
};

describe("the section of the panel", () => {
  it("says that there is no offer, and how one is made", () => {
    renderScreen(member, "member");
    expect(section()).toHaveTextContent(HANDOFF_NONE_TEXT);
    expect(section()).toHaveAccessibleName("受け渡し");
    expect(icon()).toHaveAttribute("data-sync-handoffs", "0");
    expect(screen.queryByTestId("sharing-sync-handoff-mark")).toBeNull();
  });

  it("shows an offer to answer with 受ける and 断る, and marks the icon", async () => {
    renderScreen(member, "member");
    await giveA();

    expect(screen.getByTestId("sharing-sync-handoff-mark")).toHaveTextContent(
      "渡",
    );
    expect(icon().getAttribute("aria-label")).toContain(HANDOFF_ICON_NOTE);
    const list = within(section()).getByTestId("sharing-handoffs-incoming");
    expect(list).toHaveTextContent(
      `ホストさんが、「${A_LABEL}」を、あなたに渡したいと申し出ています。`,
    );
    expect(stepButton("accept")).toHaveAccessibleName(`受ける（${A_LABEL}）`);
    expect(stepButton("decline")).toHaveAccessibleName(`断る（${A_LABEL}）`);
    expect(stepButton("cancel")).toBeNull();
    // No region that is read aloud is added for the handoffs.
    expect(section().querySelector('[role="status"], [aria-live]')).toBeNull();
  });

  it("marks the icon whatever the setting of the unread mark says", async () => {
    renderScreen(member, "member");
    act(() => member.sync.setNoticesMuted(true));
    await giveA();

    expect(screen.queryByTestId("sharing-sync-unread-mark")).toBeNull();
    expect(screen.getByTestId("sharing-sync-handoff-mark")).toBeVisible();
  });

  it("moves the item when the offer is accepted", async () => {
    renderScreen(member, "member");
    await giveA();

    await press(stepButton("accept"));

    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      respondedByUid: "member",
    });
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(listOf(host)).toEqual(["b"]);
    expect(section()).toHaveTextContent(HANDOFF_NONE_TEXT);
    expect(screen.queryByTestId("sharing-sync-handoff-mark")).toBeNull();
    // The focus is not lost with the button that went away.
    expect(document.activeElement).not.toBe(document.body);
  });

  it("changes no list when the offer is declined", async () => {
    renderScreen(member, "member");
    await giveA();

    await press(stepButton("decline"));

    expect(serverHandoff("host", "a")?.status).toBe("declined");
    expect(listOf(member)).toEqual(["c"]);
    expect(listOf(host)).toEqual(["a", "b"]);
    expect(section()).toHaveTextContent(HANDOFF_NONE_TEXT);
  });

  it("shows no 断る for an offer to anyone", async () => {
    renderScreen(third, "third");
    await giveA(null);

    expect(section()).toHaveTextContent("誰かに渡したいと申し出ています");
    expect(stepButton("accept")).not.toBeNull();
    expect(stepButton("decline")).toBeNull();
  });

  it("lets whoever made an offer cancel it", async () => {
    renderScreen(host, "host");
    await giveA();

    const list = within(section()).getByTestId("sharing-handoffs-outgoing");
    expect(list).toHaveTextContent(
      `「${A_LABEL}」を、メンバー1さんへ渡すと申し出ています。`,
    );
    // An offer of one's own does not mark the icon.
    expect(screen.queryByTestId("sharing-sync-handoff-mark")).toBeNull();
    await press(stepButton("cancel"));

    expect(serverHandoff("host", "a")?.status).toBe("cancelled");
    expect(listOf(host)).toEqual(["a", "b"]);
    expect(section()).toHaveTextContent(HANDOFF_NONE_TEXT);
  });

  it("tells the second of two who accept an offer to anyone that someone was first", async () => {
    renderScreen(third, "third");
    await giveA(null);
    section();
    // The other member's answer has not reached this device yet.
    world.holdListeners();
    await act(async () => {
      await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    });

    await press(stepButton("accept"));

    expect(
      within(section()).getByTestId("sharing-handoffs-failure"),
    ).toHaveTextContent(HANDOFF_TAKEN_FIRST_TEXT);
    expect(listOf(third)).toEqual([]);
    act(() => world.releaseListeners());
    await settleAll();
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(stepButton("accept")).toBeNull();
  });

  it("refuses a step while the room is not connected, and keeps showing the list", async () => {
    renderScreen(member, "member");
    await giveA();
    section();
    await offline();

    expect(section()).toHaveAttribute("data-handoff-source", "kept");
    expect(section()).toHaveTextContent(HANDOFF_KEPT_TEXT);
    expect(stepButton("accept")).not.toBeNull();
    await press(stepButton("accept"));

    expect(
      within(section()).getByTestId("sharing-handoffs-failure"),
    ).toHaveTextContent(HANDOFF_OFFLINE_TEXT);
    expect(serverHandoff("host", "a")?.status).toBe("open");
    expect(listOf(member)).toEqual(["c"]);
    // Nothing waits to be sent later.
    expect(member.outbox()).toEqual([]);
  });
});

describe("what the screen says for a moment", () => {
  it("says an offer that arrives while the event is open, once", async () => {
    const onAnnounce = vi.fn();
    renderScreen(member, "member", { onAnnounce });
    await giveA();

    expect(onAnnounce).toHaveBeenCalledExactlyOnceWith(
      `ホストさんから、「${A_LABEL}」を渡したいという申し出が届きました。`,
    );
    // The panel keeps it among the notices.
    expect(openPanel()).toHaveTextContent("申し出が届きました");
  });

  it("does not say again what arrived before the screen opened", async () => {
    await giveA();
    const onAnnounce = vi.fn();

    renderScreen(member, "member", { onAnnounce });
    await settleAll();

    expect(onAnnounce).not.toHaveBeenCalled();
    expect(screen.getByTestId("sharing-sync-handoff-mark")).toBeVisible();
  });

  it("says that a handed-over item left the execute list, not that the offer was accepted", async () => {
    const onAnnounce = vi.fn();
    renderScreen(host, "host", { onAnnounce });
    await giveA();
    await act(async () => {
      await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    });
    await settleAll();

    expect(listOf(host)).toEqual(["b"]);
    expect(onAnnounce).toHaveBeenCalledExactlyOnceWith(
      handoffRemovedText(A_LABEL),
    );
    expect(openPanel()).toHaveTextContent(
      `メンバー1さんが、「${A_LABEL}」を受けました。`,
    );
  });
});

describe("the mark of a row", () => {
  const rows = (
    <ul>
      {ITEMS.map((item) => (
        <li key={item.id} data-testid={`row-${item.id}`}>
          <SharingHandoffMark itemId={item.id} />
        </li>
      ))}
    </ul>
  );
  const markOf = (itemId: string): HTMLElement | null =>
    within(screen.getByTestId(`row-${itemId}`)).queryByTestId(
      "sharing-handoff-mark",
    );

  it("marks an item with an open offer in words, and tells whose it is", async () => {
    renderScreen(member, "member", { rows });
    expect(markOf("a")).toBeNull();

    await giveA();

    expect(markOf("a")).toHaveAttribute("data-handoff-mark", "incoming");
    expect(markOf("a")).toHaveTextContent("受渡!");
    expect(markOf("a")).toHaveTextContent(
      "あなた宛ての、受け渡しの申し出があります",
    );
    expect(markOf("b")).toBeNull();
  });

  it("tells one's own offer and an offer between others apart by more than colour", async () => {
    renderScreen(host, "host", { rows });
    await giveA();
    const own = markOf("a");
    expect(own).toHaveAttribute("data-handoff-mark", "outgoing");
    expect(own).not.toHaveClass("border-dashed");
    expect(own?.querySelector("[aria-hidden]")).toHaveTextContent(/^受渡$/);
  });

  it("marks an offer between other members with a dashed frame", async () => {
    renderScreen(third, "third", { rows });
    await giveA();
    expect(markOf("a")).toHaveAttribute("data-handoff-mark", "other");
    expect(markOf("a")).toHaveClass("border-dashed");
  });

  it("goes away when the offer is over", async () => {
    renderScreen(member, "member", { rows });
    await giveA();
    await act(async () => {
      await host.sync.answerHandoff(ROOM_ID, A_ID, "cancel");
    });
    await settleAll();
    expect(markOf("a")).toBeNull();
  });
});

describe("メンバーへ渡す", () => {
  const giveButton = (): HTMLElement | null =>
    screen.queryByTestId("sharing-handoff-give");
  const dialog = (): HTMLElement =>
    screen.getByTestId("sharing-handoff-give-dialog");
  const queryDialog = () => screen.queryByTestId("sharing-handoff-give-dialog");
  const radio = (name: string | RegExp): HTMLElement =>
    within(dialog()).getByRole("radio", { name });
  const submit = (): HTMLElement =>
    within(dialog()).getByTestId("sharing-handoff-give-submit");

  it("is not offered outside a shared event that this tab follows", () => {
    render(
      <>
        <SharingHandoffGiveButton itemIds={["a"]} className="x" />
        <SharingHandoffGiveEntry itemId="a" className="x" />
      </>,
    );
    expect(giveButton()).toBeNull();
    expect(screen.queryByTestId("sharing-handoff-give-entry")).toBeNull();
  });

  it("asks whom to hand the chosen items to, and makes the offer", async () => {
    renderScreen(host, "host", {
      rows: <SharingHandoffGiveButton itemIds={["a", "c"]} className="x" />,
    });
    expect(giveButton()).toHaveTextContent(HANDOFF_GIVE_BUTTON_LABEL);

    giveButton()?.focus();
    fireEvent.click(giveButton()!);

    expect(dialog()).toHaveAccessibleName("アイテムをメンバーへ渡す");
    expect(dialog()).toHaveFocus();
    // Only what is in this device's own execute list can be handed over.
    expect(
      within(dialog()).getByTestId("sharing-handoff-give-items"),
    ).toHaveTextContent(A_LABEL);
    expect(dialog()).toHaveTextContent(handoffGiveSkippedText(1));
    expect(within(dialog()).getAllByRole("radio")).toHaveLength(3);
    expect(radio("メンバー1さん")).not.toBeChecked();
    expect(radio(/誰でも/)).not.toBeChecked();
    // Nobody is chosen yet.
    expect(submit()).toBeDisabled();

    fireEvent.click(radio("メンバー1さん"));
    expect(submit()).toBeEnabled();
    await press(submit());

    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "give",
      status: "open",
      takerUid: "member",
    });
    expect(
      within(dialog()).getByTestId("sharing-handoff-give-result"),
    ).toHaveTextContent(handoffGiveSentText(1));
    // Nothing of this device changes until the other side accepts.
    expect(listOf(host)).toEqual(["a", "b"]);
    const close = within(dialog()).getByTestId("sharing-handoff-give-close");
    expect(close).toHaveFocus();
    fireEvent.click(close);
    expect(queryDialog()).toBeNull();
    // The focus goes back to where the dialog was asked for.
    expect(giveButton()).toHaveFocus();
  });

  it("offers an item to anyone", async () => {
    renderScreen(host, "host", {
      rows: <SharingHandoffGiveButton itemIds={["a", "b"]} className="x" />,
    });
    fireEvent.click(giveButton()!);
    fireEvent.click(radio(/誰でも/));
    await press(submit());

    expect(serverHandoff("host", "a")).toMatchObject({ takerUid: null });
    expect(serverHandoff("host", "b")).toMatchObject({ takerUid: null });
    expect(dialog()).toHaveTextContent(handoffGiveSentText(2));
  });

  it("marks a member who was not confirmed for a while, and still lets it be chosen", async () => {
    renderScreen(host, "host", {
      rows: <SharingHandoffGiveButton itemIds={["a"]} className="x" />,
    });
    third.sync.stop();
    await settle(MEMBER_UNCONFIRMED_MS + 3 * 60_000 + PLACEMENT_CHECK_MS);

    fireEvent.click(giveButton()!);

    const unconfirmed = within(dialog()).getAllByTestId(
      "sharing-handoff-unconfirmed",
    );
    expect(unconfirmed).toHaveLength(1);
    expect(unconfirmed[0]).toHaveTextContent("未確認");
    expect(radio(/メンバー2さん/)).toBeEnabled();
    expect(dialog()).toHaveTextContent("選ぶことはできます");
    fireEvent.click(radio(/メンバー2さん/));
    await press(submit());
    expect(serverHandoff("host", "a")).toMatchObject({ takerUid: "third" });
  });

  it("lists what could not be offered, with the reason", async () => {
    renderScreen(host, "host", {
      rows: <SharingHandoffGiveButton itemIds={["a", "b"]} className="x" />,
    });
    await giveA("member");

    fireEvent.click(giveButton()!);
    fireEvent.click(radio(/メンバー2さん/));
    await press(submit());

    // `b` was offered; `a` still has the offer to the other member.
    expect(serverHandoff("host", "a")).toMatchObject({ takerUid: "member" });
    expect(serverHandoff("host", "b")).toMatchObject({ takerUid: "third" });
    expect(dialog()).toHaveTextContent(handoffGiveSentText(1));
    const failures = within(dialog()).getByTestId(
      "sharing-handoff-give-failures",
    );
    expect(failures).toHaveTextContent(`「${A_LABEL}」`);
    expect(failures).toHaveTextContent(HANDOFF_OPEN_ALREADY_TEXT);
  });

  it("refuses the offer while the room is not connected", async () => {
    renderScreen(host, "host", {
      rows: <SharingHandoffGiveButton itemIds={["a"]} className="x" />,
    });
    await offline();

    fireEvent.click(giveButton()!);
    expect(
      within(dialog()).getByTestId("sharing-handoff-give-kept"),
    ).toHaveTextContent(HANDOFF_KEPT_TEXT);
    fireEvent.click(radio("メンバー1さん"));
    await press(submit());

    expect(
      within(dialog()).getByTestId("sharing-handoff-give-failures"),
    ).toHaveTextContent(HANDOFF_OFFLINE_TEXT);
    expect(serverHandoff("host", "a")).toBeUndefined();
  });

  it("says so when none of the chosen items is in the own execute list", () => {
    renderScreen(host, "host", {
      rows: <SharingHandoffGiveButton itemIds={["c", "d"]} className="x" />,
    });
    fireEvent.click(giveButton()!);

    expect(dialog()).toHaveTextContent(HANDOFF_GIVE_NOTHING_TEXT);
    expect(
      within(dialog()).queryByTestId("sharing-handoff-give-submit"),
    ).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(queryDialog()).toBeNull();
  });

  it("is in the menu of a row only for an item of the own execute list", () => {
    const onRequested = vi.fn();
    renderScreen(host, "host", {
      rows: (
        <>
          <div data-testid="menu-a">
            <SharingHandoffGiveEntry
              itemId="a"
              className="x"
              onRequested={onRequested}
            />
          </div>
          <div data-testid="menu-c">
            <SharingHandoffGiveEntry itemId="c" className="x" />
          </div>
        </>
      ),
    });
    expect(
      within(screen.getByTestId("menu-c")).queryByRole("button"),
    ).toBeNull();
    const entry = within(screen.getByTestId("menu-a")).getByRole("button", {
      name: HANDOFF_GIVE_BUTTON_LABEL,
    });

    fireEvent.click(entry);

    expect(onRequested).toHaveBeenCalledOnce();
    expect(
      within(dialog()).getByTestId("sharing-handoff-give-items"),
    ).toHaveTextContent(A_LABEL);
    // The menu is gone by now: the focus goes to the icon of the sync state.
    fireEvent.click(within(dialog()).getByTestId("sharing-handoff-give-close"));
    expect(icon()).toHaveFocus();
  });
});

describe("このアイテムを引き受ける", () => {
  const rows = (
    <div data-testid="row-a">
      <SharingPlacementMark itemId="a" max={2} />
    </div>
  );
  const openDetails = async (): Promise<HTMLElement> => {
    fireEvent.click(screen.getByTestId("sharing-placement-mark"));
    const details = screen.getByTestId("sharing-placement-details");
    // The control is loaded when the details are opened.
    await within(details).findByTestId("sharing-handoff-take");
    return details;
  };

  it("offers to take the item over, and puts it into the own execute list at once", async () => {
    renderScreen(member, "member", { rows });
    const details = await openDetails();
    const button = within(details).getByRole("button", {
      name: "ホストさんから、このアイテムを引き受ける",
    });

    button.focus();
    await press(button);

    expect(serverHandoff("host", "a")).toMatchObject({
      kind: "take",
      status: "open",
      takerUid: "member",
      createdByUid: "member",
    });
    expect(listOf(member)).toEqual(["c", "a"]);
    // The holder's list changes only when the holder agrees.
    expect(listOf(host)).toEqual(["a", "b"]);
    const message = within(details).getByTestId("sharing-handoff-take-message");
    expect(message).toHaveTextContent(handoffTakeSentText("ホストさん"));
    expect(message).toHaveFocus();
    expect(
      within(details).queryByTestId("sharing-handoff-take-button"),
    ).toBeNull();
    // Nothing draws the screen that places an item here: none is asked for.
    expect(readEntrustedRequests().place).toBeNull();
  });

  it("asks for the place of the item to be decided, where the application draws that screen", async () => {
    const unhost = hostEntrusted();
    try {
      renderScreen(member, "member", { rows });
      const details = await openDetails();
      await press(within(details).getByTestId("sharing-handoff-take-button"));
      expect(listOf(member)).toEqual(["c", "a"]);
      expect(readEntrustedRequests().place).toEqual({
        roomId: ROOM_ID,
        itemIds: ["a"],
      });
    } finally {
      unhost();
    }
    expect(readEntrustedRequests().place).toBeNull();
  });

  it("is not followed by that screen when the offer could not be made", async () => {
    const unhost = hostEntrusted();
    try {
      renderScreen(member, "member", { rows });
      const details = await openDetails();
      await offline();
      await press(within(details).getByTestId("sharing-handoff-take-button"));
      expect(listOf(member)).toEqual(["c"]);
      expect(readEntrustedRequests().place).toBeNull();
    } finally {
      unhost();
    }
  });

  it("says that the item came in, and hands the focus to the mark of the row's new place when the row moves", async () => {
    // As in the lists: the row of an item is in the column of the candidates
    // until the item is in the own execute list, then in the other column.
    function MovingRow() {
      const [, bump] = React.useReducer((count: number) => count + 1, 0);
      React.useEffect(() => member.sync.subscribe(bump), []);
      const column = listOf(member).includes("a") ? "execute" : "candidate";
      return (
        <div key={column} data-testid={`column-${column}`}>
          <SharingPlacementMark itemId="a" max={2} />
        </div>
      );
    }
    const onAnnounce = vi.fn();
    renderScreen(member, "member", { rows: <MovingRow />, onAnnounce });
    const details = await openDetails();

    await press(within(details).getByTestId("sharing-handoff-take-button"));

    expect(listOf(member)).toEqual(["c", "a"]);
    // The pressed mark went with the row, and the dialog with it.
    expect(screen.queryByTestId("sharing-placement-details")).toBeNull();
    expect(screen.queryByTestId("column-candidate")).toBeNull();
    const moved = within(screen.getByTestId("column-execute")).getByTestId(
      "sharing-placement-mark",
    );
    expect(moved).toHaveFocus();
    expect(onAnnounce.mock.calls).toEqual([[handoffAddedText(A_LABEL)]]);
    expect(openPanel()).toHaveTextContent(handoffAddedText(A_LABEL));
  });

  it("does not move the focus to a mark that appears while something else holds it", async () => {
    renderScreen(member, "member", { rows });
    const details = await openDetails();
    await press(within(details).getByTestId("sharing-handoff-take-button"));
    // The row stayed (as in a list that shows one column): the answer has it.
    const message = within(details).getByTestId("sharing-handoff-take-message");
    expect(message).toHaveFocus();

    render(
      <SharingMarkScope
        eventName={EVENT_NAME}
        bridge={bridgeOf(member, "member")}
      >
        <div data-testid="another-row">
          <SharingPlacementMark itemId="a" max={2} />
        </div>
      </SharingMarkScope>,
    );
    await settle();
    expect(message).toHaveFocus();
  });

  it("lets the holder agree in the panel, and takes the item out of the holder's list", async () => {
    renderScreen(host, "host");
    await act(async () => {
      await member.sync.proposeHandoff(ROOM_ID, {
        kind: "take",
        itemId: "a",
        dayKey: SHARED_DAY,
        holderUid: "host",
      });
    });
    await settleAll();

    expect(section()).toHaveTextContent(
      `メンバー1さんが、「${A_LABEL}」を引き受けると申し出ています。`,
    );
    expect(stepButton("accept")).toHaveAccessibleName(`任せる（${A_LABEL}）`);
    expect(stepButton("decline")).not.toBeNull();
    await press(stepButton("accept"));

    expect(listOf(host)).toEqual(["b"]);
    expect(listOf(member)).toEqual(["c", "a"]);
  });

  it("says that the offer is open instead of the button", async () => {
    renderScreen(member, "member", { rows });
    await act(async () => {
      await member.sync.proposeHandoff(ROOM_ID, {
        kind: "take",
        itemId: "a",
        dayKey: SHARED_DAY,
        holderUid: "host",
      });
    });
    await settleAll();

    const details = await openDetails();
    expect(
      within(details).getByTestId("sharing-handoff-take-state"),
    ).toHaveTextContent(HANDOFF_TAKE_OWN_TEXT);
    expect(
      within(details).queryByTestId("sharing-handoff-take-button"),
    ).toBeNull();
  });

  it("refuses the offer while the room is not connected", async () => {
    renderScreen(member, "member", { rows });
    await offline();
    const details = await openDetails();

    await press(within(details).getByTestId("sharing-handoff-take-button"));

    expect(
      within(details).getByTestId("sharing-handoff-take-message"),
    ).toHaveTextContent(HANDOFF_OFFLINE_TEXT);
    expect(serverHandoff("host", "a")).toBeUndefined();
    expect(listOf(member)).toEqual(["c"]);
    // The offer can be tried again once the room is connected.
    expect(
      within(details).getByTestId("sharing-handoff-take-button"),
    ).toBeVisible();
  });
});

describe("the filter of the candidate list", () => {
  it("does not hide an item with an offer this account can answer", async () => {
    const bridge = bridgeOf(host, "host");
    const { result } = renderHook(() =>
      usePlacementFilterState(EVENT_NAME, bridge),
    );
    act(() => host.sync.setHideOthers(ROOM_ID, true));
    await settleAll();
    expect([...result.current.hiddenItemIds]).toEqual(["c"]);
    const hidden = result.current.hiddenItemIds;

    // The member offers `c` to the host: the host has to see the row.
    await act(async () => {
      await member.sync.proposeHandoff(ROOM_ID, {
        kind: "give",
        itemId: "c",
        dayKey: SHARED_DAY,
        takerUid: "host",
      });
    });
    await settleAll();
    expect([...result.current.hiddenItemIds]).toEqual([]);
    expect([...result.current.hideableItemIds]).toEqual([]);

    await act(async () => {
      await host.sync.answerHandoff(
        ROOM_ID,
        handoffIdOf("member", "c"),
        "decline",
      );
    });
    await settleAll();
    expect([...result.current.hiddenItemIds]).toEqual(["c"]);
    // Without an offer the set is the one of the marks, not a copy.
    expect(result.current.hiddenItemIds).toBe(hidden);
  });

  it("keeps hiding an item whose offer is between other members", async () => {
    const bridge = bridgeOf(third, "third");
    const { result } = renderHook(() =>
      usePlacementFilterState(EVENT_NAME, bridge),
    );
    act(() => third.sync.setHideOthers(ROOM_ID, true));
    await settleAll();
    await giveA("member");

    expect([...result.current.hiddenItemIds].sort()).toEqual(["a", "b", "c"]);
  });
});

describe("the marks of the map", () => {
  it("tells the map which items have an open offer, and what it is to this account", async () => {
    const { result } = renderHook(() =>
      useMapMemberPlacements(EVENT_NAME, null, bridgeOf(member, "member")),
    );
    expect(result.current?.handoffByItem).toBeUndefined();
    const before = result.current;

    await giveA();

    expect([...(result.current?.handoffByItem ?? [])]).toEqual([
      ["a", "incoming"],
    ]);
    // The squares of who holds what are the same as before.
    expect([...(result.current?.byItem.keys() ?? [])].sort()).toEqual(
      [...(before?.byItem.keys() ?? [])].sort(),
    );
    await act(async () => {
      await host.sync.answerHandoff(ROOM_ID, A_ID, "cancel");
    });
    await settleAll();
    expect(result.current?.handoffByItem).toBeUndefined();
  });
});

// 名前・役割・構造を、axeの規則で検査する（中程度以上の違反が0件）。
describe("the names, roles and structure of the screens", () => {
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

  it("have no violation in the panel with offers to answer and offers made, and in the marks of the rows", async () => {
    renderScreen(member, "member", {
      // The rows of the lists are inside the main part of the page.
      rows: (
        <main>
          <ul>
            <li>
              <SharingHandoffMark itemId="a" />
            </li>
            <li>
              <SharingHandoffMark itemId="c" />
            </li>
          </ul>
        </main>
      ),
    });
    await giveA();
    await act(async () => {
      await member.sync.proposeHandoff(ROOM_ID, {
        kind: "give",
        itemId: "c",
        dayKey: SHARED_DAY,
        takerUid: null,
      });
    });
    await settleAll();
    expect(stepButton("accept")).not.toBeNull();
    expect(stepButton("cancel")).not.toBeNull();
    expect(screen.getAllByTestId("sharing-handoff-mark")).toHaveLength(2);

    expect(await violations()).toEqual([]);
  });

  it("have no violation in the dialog that hands items over", async () => {
    renderScreen(host, "host", {
      rows: <SharingHandoffGiveButton itemIds={["a", "b"]} className="" />,
    });
    fireEvent.click(screen.getByTestId("sharing-handoff-give"));
    expect(screen.getByTestId("sharing-handoff-give-dialog")).toBeVisible();

    expect(await violations()).toEqual([]);
  });

  it("have no violation in the details of a mark with このアイテムを引き受ける", async () => {
    renderScreen(member, "member", {
      rows: <SharingPlacementMark itemId="a" max={2} />,
    });
    fireEvent.click(screen.getByTestId("sharing-placement-mark"));
    await within(screen.getByTestId("sharing-placement-details")).findByTestId(
      "sharing-handoff-take-button",
    );

    expect(await violations()).toEqual([]);
  });
});

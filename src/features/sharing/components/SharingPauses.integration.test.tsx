/**
 * The screens of the pause marks (SHR-TAKE-001 to 006): the members of the
 * panel, where a mark is set and taken off, the question before a mark, the
 * line on the paused member's own screen, and the marks of the rows. The
 * sync session is the real one, on the fake server and a clock the test
 * moves.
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
import { TAKEOVER_NOTICE_WAIT_MS } from "../data/sharingHandoffSync";
import { SHARED_SEND_DELAY_MS } from "../data/sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "../data/sharingSync";
import { handoffIdOf } from "../domain/handoffs";
import { memberTimeText } from "../domain/memberDisplay";
import { pauseIdOf, pauseOfDay, type PauseDocument } from "../domain/pauses";
import {
  PAUSE_NO_DAY_NOTE,
  PAUSE_OFFLINE_NOTE,
  PAUSE_OFFLINE_TEXT,
  PAUSE_OWN_LINE_TEXT,
} from "../domain/pauseTexts";
import { SharingServerError } from "../domain/serverErrors";
import { routeDayId } from "../domain/sharedMap";
import { TAKEOVER_ICON_NOTE } from "../domain/takeoverTexts";
import { showReturnQuestion } from "../hooks/returnQuestionShown";
import {
  useOwnPause,
  useRoomHandoffs,
  useRoomPauses,
  type SharingClientState,
} from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord, SharingRuntimeState } from "../types";
import SharingPauseLine from "./SharingPauseLine";
import SharingPlacementMark from "./SharingPlacementMark";
import { SharingMarkScope } from "./SharingPurchaseMark";
import SharingSyncIndicator from "./SharingSyncIndicator";

const DAY = SHARED_DAY;
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
];

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};
let host: SyncDevice;
let member: SyncDevice;
let third: SyncDevice;
let dayId = "";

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
  dayId = await routeDayId(DAY);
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
    setPause: target.sync.setPause,
    clearPause: target.sync.clearPause,
    remainingOf: target.sync.remainingOf,
  }) as unknown as SharingBridge;

interface ScreenOptions {
  onAnnounce?: (message: string) => void;
  /** The day on the screen; "" while no day is shown. */
  dayKey?: string;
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
        dayKey={options.dayKey ?? DAY}
        onOpenSharing={() => {}}
        onAnnounce={options.onAnnounce}
        bridge={bridge}
      />
    </SharingMarkScope>,
  );
  return bridge;
};

const openPanel = (): HTMLElement => {
  if (!screen.queryByTestId("sharing-sync-panel"))
    fireEvent.click(screen.getByTestId("sharing-sync-icon"));
  return screen.getByTestId("sharing-sync-panel");
};
const memberButton = (uid: string): HTMLElement => {
  const button = openPanel().querySelector<HTMLElement>(
    `[data-testid="sharing-sync-member"][data-member-uid="${uid}"]`,
  );
  if (!button) throw new Error(`no button of ${uid}`);
  return button;
};
/** Opens the marks of a member in the panel. */
const openMember = (uid: string): HTMLElement => {
  const button = memberButton(uid);
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  return within(openPanel()).getByTestId("sharing-sync-member-detail");
};
const serverPause = (memberUid: string): PauseDocument | undefined =>
  world.pauses.get(ROOM_ID)?.get(pauseIdOf(memberUid, dayId));
const pause = async (
  by: SyncDevice,
  memberUid: string,
  dayKey = DAY,
): Promise<void> => {
  await act(async () => {
    await by.sync.setPause(ROOM_ID, memberUid, dayKey);
  });
  await settleAll();
};
const offline = async (): Promise<void> => {
  world.down = () => new SharingServerError("network");
  act(() => world.staleListeners());
  await settleAll();
};

describe("the members of the panel", () => {
  it("lists the members as buttons that open their marks", () => {
    renderScreen(member, "member");

    const list = within(openPanel()).getByTestId("sharing-sync-members");
    expect(list).toHaveAccessibleName("メンバー");
    expect(within(list).getAllByTestId("sharing-sync-member")).toHaveLength(3);
    expect(memberButton("host")).toHaveAttribute("aria-expanded", "false");
    expect(memberButton("host")).toHaveTextContent("ホストさん");
    expect(memberButton("member")).toHaveTextContent("自分");
    expect(screen.queryByTestId("sharing-sync-member-detail")).toBeNull();
    expect(screen.queryByTestId("sharing-sync-member-paused")).toBeNull();

    const detail = openMember("host");
    expect(memberButton("host")).toHaveAttribute("aria-expanded", "true");
    expect(detail).toHaveAccessibleName("ホストさんの中断の印");
    expect(detail).toHaveTextContent(`表示中の日：${DAY}`);
    expect(within(detail).getByTestId("sharing-pause-set")).toHaveTextContent(
      "中断にする",
    );
    expect(within(detail).queryByTestId("sharing-pause-clear")).toBeNull();

    // The same button closes it again; another member's replaces it.
    fireEvent.click(memberButton("host"));
    expect(screen.queryByTestId("sharing-sync-member-detail")).toBeNull();
    openMember("host");
    fireEvent.click(memberButton("third"));
    expect(screen.getByTestId("sharing-sync-member-detail")).toHaveAttribute(
      "data-member-uid",
      "third",
    );
    expect(memberButton("host")).toHaveAttribute("aria-expanded", "false");
  });

  it("asks, sets the mark, and says what came of it", async () => {
    renderScreen(member, "member");
    fireEvent.click(
      within(openMember("host")).getByTestId("sharing-pause-set"),
    );

    const dialog = screen.getByTestId("sharing-pause-dialog");
    expect(dialog).toHaveAccessibleName("メンバーを中断にする");
    expect(dialog).toHaveFocus();
    expect(
      within(dialog).getByTestId("sharing-pause-question"),
    ).toHaveTextContent(
      `ホストさんを、${DAY}の中断にします。ほかのメンバーが、ホストさんの残りを引き継げるようになります。ホストさんにも通知されます。`,
    );
    // The host's screen was seen a moment ago (SHR-DEC-174).
    expect(within(dialog).getByTestId("sharing-pause-seen")).toHaveTextContent(
      "ホストさんは、最近アプリの画面を見ています。",
    );
    expect(serverPause("host")).toBeUndefined();

    fireEvent.click(within(dialog).getByTestId("sharing-pause-submit"));
    await settleAll();

    expect(serverPause("host")).toMatchObject({
      setByUid: "member",
      clearedByUid: null,
    });
    expect(
      within(dialog).getByTestId("sharing-pause-result"),
    ).toHaveTextContent(`ホストさんを、${DAY}の中断にしました。`);
    expect(within(dialog).queryByTestId("sharing-pause-submit")).toBeNull();
    const close = within(dialog).getByTestId("sharing-pause-close");
    expect(close).toHaveTextContent("閉じる");
    expect(close).toHaveFocus();

    fireEvent.click(close);
    await settle();

    expect(screen.queryByTestId("sharing-pause-dialog")).toBeNull();
    // The panel stayed open behind the question, and shows the mark.
    const panel = screen.getByTestId("sharing-sync-panel");
    expect(
      within(memberButton("host")).getByTestId("sharing-sync-member-paused"),
    ).toHaveTextContent("中断");
    const line = within(panel).getByTestId("sharing-sync-pause-line");
    expect(line).toHaveTextContent(
      `${DAY}：中断（あなたが${memberTimeText(serverPause("host")?.createdAt ?? null)}に設定）`,
    );
    expect(within(panel).queryByTestId("sharing-pause-set")).toBeNull();
    // Nothing that is read aloud is added for the marks.
    expect(
      panel.querySelector(
        '[data-testid="sharing-sync-member-detail"] [role="status"], [data-testid="sharing-sync-member-detail"] [aria-live]',
      ),
    ).toBeNull();
  });

  it("leaves the mark unset when the question is answered with やめる", () => {
    renderScreen(member, "member");
    const set = within(openMember("host")).getByTestId("sharing-pause-set");
    fireEvent.click(set);

    fireEvent.click(screen.getByTestId("sharing-pause-close"));

    expect(screen.queryByTestId("sharing-pause-dialog")).toBeNull();
    expect(world.calls.filter((call) => call.includes("setPause"))).toEqual([]);
    expect(screen.getByTestId("sharing-sync-panel")).toBeVisible();
  });

  it("closes the question with Escape, and leaves the panel open", async () => {
    renderScreen(member, "member");
    const set = within(openMember("host")).getByTestId("sharing-pause-set");
    fireEvent.click(set);

    fireEvent.keyDown(screen.getByTestId("sharing-pause-dialog"), {
      key: "Escape",
    });
    await settle();

    expect(screen.queryByTestId("sharing-pause-dialog")).toBeNull();
    expect(screen.getByTestId("sharing-sync-panel")).toBeVisible();
    expect(set).toHaveFocus();
  });

  it("lets a member pause themselves from their own entry", async () => {
    renderScreen(member, "member");
    const set = within(openMember("member")).getByTestId("sharing-pause-set");
    expect(set).toHaveTextContent("中断する");
    fireEvent.click(set);

    const dialog = screen.getByTestId("sharing-pause-dialog");
    expect(dialog).toHaveAccessibleName("巡回を中断する");
    expect(
      within(dialog).getByTestId("sharing-pause-question"),
    ).toHaveTextContent(
      `あなたを、${DAY}の中断にします。ほかのメンバーが、あなたの残りを引き継げるようになります。`,
    );
    expect(within(dialog).queryByTestId("sharing-pause-seen")).toBeNull();
    fireEvent.click(within(dialog).getByTestId("sharing-pause-submit"));
    await settleAll();

    expect(serverPause("member")).toMatchObject({ setByUid: "member" });
    expect(
      within(dialog).getByTestId("sharing-pause-result"),
    ).toHaveTextContent(
      `${DAY}を、中断にしました。戻ったら、「中断を外す」を押してください。`,
    );
  });

  it("shows who set a mark, and takes it off without a question", async () => {
    const onAnnounce = vi.fn();
    renderScreen(third, "third", { onAnnounce });
    await pause(member, "host");
    onAnnounce.mockClear();

    const detail = openMember("host");
    expect(
      within(detail).getByTestId("sharing-sync-pause-line"),
    ).toHaveTextContent(
      `${DAY}：中断（メンバー1さんが${memberTimeText(serverPause("host")?.createdAt ?? null)}に設定）`,
    );
    const clear = within(detail).getByTestId("sharing-pause-clear");
    expect(clear).toHaveAccessibleName(`中断を外す（${DAY}）`);

    fireEvent.click(clear);
    await settleAll();

    expect(serverPause("host")).toMatchObject({ clearedByUid: "third" });
    expect(onAnnounce).toHaveBeenCalledWith(
      `ホストさんの、${DAY}の中断を外しました。`,
    );
    expect(screen.queryByTestId("sharing-sync-member-paused")).toBeNull();
    // The entry of the day is back.
    expect(
      within(openMember("host")).getByTestId("sharing-pause-set"),
    ).toBeVisible();
  });

  it("says the notice of a mark on the screen, and keeps it in the panel", async () => {
    const onAnnounce = vi.fn();
    renderScreen(host, "host", { onAnnounce });

    await pause(member, "host");

    const text = `メンバー1さんが、あなたを${DAY}の中断にしました。戻ったら、「中断を外す」を押してください。`;
    // Said with the button that takes the mark off, not as a notice that
    // goes after a few seconds (SHR-DEC-235).
    expect(onAnnounce).not.toHaveBeenCalledWith(text);
    expect(screen.getByTestId("sharing-pause-off-card")).toHaveTextContent(
      text,
    );
    expect(openPanel()).toHaveTextContent(text);
  });

  // SHR-DEC-235: whatever day the screen shows.
  it("takes the mark off from the card that says it, on another day's screen", async () => {
    const onAnnounce = vi.fn();
    renderScreen(host, "host", { onAnnounce, dayKey: "2日目" });
    await pause(member, "host");

    const card = screen.getByTestId("sharing-pause-off-card");
    expect(card.querySelector("[role=status], [aria-live]")).toBeNull();
    fireEvent.click(within(card).getByTestId("sharing-pause-off-card-clear"));
    await settleAll();

    expect(serverPause("host")).toMatchObject({ clearedByUid: "host" });
    expect(onAnnounce).toHaveBeenCalledWith(`${DAY}の中断を外しました。`);
    // The card goes with the mark.
    expect(screen.queryByTestId("sharing-pause-off-card")).toBeNull();
  });

  it("closes the card without taking the mark off, and keeps the button in the panel", async () => {
    renderScreen(host, "host", { dayKey: "2日目" });
    await pause(member, "host");

    fireEvent.click(screen.getByTestId("sharing-pause-off-card-close"));
    expect(screen.queryByTestId("sharing-pause-off-card")).toBeNull();
    expect(serverPause("host")).toMatchObject({ clearedByUid: null });

    const off = openPanel().querySelector<HTMLElement>(
      "[data-notice-pause-off]",
    );
    expect(off).toHaveAccessibleName(`中断を外す（${DAY}）`);
    fireEvent.click(off as HTMLElement);
    await settleAll();

    expect(serverPause("host")).toMatchObject({ clearedByUid: "host" });
    // The notice stays; the step that is over is offered no longer.
    expect(openPanel()).toHaveTextContent(`あなたを${DAY}の中断にしました`);
    expect(openPanel().querySelector("[data-notice-pause-off]")).toBeNull();
  });

  // SHR-DEC-256: the card lay over the text of the question.
  it("does not draw the card over a question put to the person who came back", async () => {
    renderScreen(host, "host", { dayKey: "2日目" });
    await pause(member, "host");
    expect(screen.getByTestId("sharing-pause-off-card")).toBeVisible();

    let over = (): void => {};
    act(() => {
      over = showReturnQuestion();
    });

    expect(screen.queryByTestId("sharing-pause-off-card")).toBeNull();
    expect(serverPause("host")).toMatchObject({ clearedByUid: null });
    // The notice of the panel keeps its button.
    expect(
      openPanel().querySelector("[data-notice-pause-off]"),
    ).toHaveAccessibleName(`中断を外す（${DAY}）`);

    // The question is closed with the mark still on: the card is back.
    act(() => over());

    expect(screen.getByTestId("sharing-pause-off-card")).toHaveTextContent(
      `あなたを${DAY}の中断にしました`,
    );
  });

  it("does not offer the button of the notice while the server cannot be reached", async () => {
    renderScreen(host, "host", { dayKey: "2日目" });
    await pause(member, "host");
    await offline();

    const clear = screen.getByTestId("sharing-pause-off-card-clear");
    expect(clear).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("sharing-pause-off-card-note")).toHaveTextContent(
      PAUSE_OFFLINE_NOTE,
    );
    fireEvent.click(clear);
    await settleAll();
    expect(serverPause("host")).toMatchObject({ clearedByUid: null });
  });

  // SHR-DEC-241.
  it("keeps what this account did itself in the panel, without marking it as unread", async () => {
    const onAnnounce = vi.fn();
    renderScreen(member, "member", { onAnnounce });
    // What was there before is read.
    const icon = screen.getByTestId("sharing-sync-icon");
    openPanel();
    fireEvent.click(icon);
    expect(screen.queryByTestId("sharing-sync-panel")).toBeNull();
    expect(icon).not.toHaveAccessibleName(/未読/);
    onAnnounce.mockClear();

    await pause(member, "host");

    expect(onAnnounce).not.toHaveBeenCalled();
    expect(icon).not.toHaveAccessibleName(/未読/);
    const own = openPanel().querySelector("[data-notice-own]");
    expect(own).toHaveTextContent(
      `あなたが、ホストさんを${DAY}の中断にしました。`,
    );
    // Nobody else marked this account: nothing to take off from the notice.
    expect(screen.queryByTestId("sharing-pause-off-card")).toBeNull();
    expect(openPanel().querySelector("[data-notice-pause-off]")).toBeNull();
  });

  it("lists the marks of every day, and offers only the day on the screen", async () => {
    renderScreen(member, "member", { dayKey: "" });
    await pause(third, "host");

    const detail = openMember("host");

    expect(
      within(detail).getAllByTestId("sharing-sync-pause-line"),
    ).toHaveLength(1);
    expect(within(detail).queryByTestId("sharing-pause-set")).toBeNull();
    expect(detail).toHaveTextContent(PAUSE_NO_DAY_NOTE);
    // A mark of another day can be taken off from here all the same.
    expect(within(detail).getByTestId("sharing-pause-clear")).toBeVisible();
  });

  // SHR-DEC-217: the marks are changed only while the room is connected.
  it("does not change a mark while the room is not connected", async () => {
    renderScreen(third, "third");
    await pause(member, "host");
    await offline();
    const before = world.calls.length;

    const detail = openMember("host");
    const clear = within(detail).getByTestId("sharing-pause-clear");
    expect(clear).toHaveAttribute("aria-disabled", "true");
    expect(within(detail).getByTestId("sharing-pause-note")).toHaveTextContent(
      PAUSE_OFFLINE_NOTE,
    );
    fireEvent.click(clear);
    await settleAll();
    expect(serverPause("host")).toMatchObject({ clearedByUid: null });

    const set = within(openMember("member")).getByTestId("sharing-pause-set");
    expect(set).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(set);
    expect(screen.queryByTestId("sharing-pause-dialog")).toBeNull();
    expect(
      world.calls
        .slice(before)
        .filter((call) => /setPause|clearPause/.test(call)),
    ).toEqual([]);
  });

  it("says why when the connection is lost while the question is open", async () => {
    renderScreen(member, "member");
    fireEvent.click(
      within(openMember("host")).getByTestId("sharing-pause-set"),
    );
    await offline();

    const dialog = screen.getByTestId("sharing-pause-dialog");
    expect(
      within(dialog).getByTestId("sharing-pause-blocked"),
    ).toHaveTextContent(PAUSE_OFFLINE_TEXT);
    expect(within(dialog).getByTestId("sharing-pause-submit")).toBeDisabled();
    expect(serverPause("host")).toBeUndefined();
  });
});

describe("the line of the paused member's own screen", () => {
  const ownPause = (): PauseDocument => {
    const own = pauseOfDay(host.room().pauses, "host", DAY);
    if (!own) throw new Error("the host is not paused");
    return own;
  };

  it("says that the day is paused, and explains when asked", async () => {
    await pause(member, "host");
    render(
      <SharingPauseLine
        roomId={ROOM_ID}
        pause={ownPause()}
        bridge={bridgeOf(host, "host")}
      />,
    );

    const line = screen.getByTestId("sharing-pause-line");
    expect(line).toHaveTextContent(`${PAUSE_OWN_LINE_TEXT}（${DAY}）`);
    expect(screen.queryByTestId("sharing-pause-line-detail")).toBeNull();
    // No region that is read aloud (AGENTS.md, 2026-12-16).
    expect(line.querySelector('[role="status"], [aria-live]')).toBeNull();
    expect(line).not.toHaveAttribute("role");

    const toggle = screen.getByTestId("sharing-pause-line-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("sharing-pause-line-detail")).toHaveTextContent(
      `${DAY}：中断（メンバー1さんが${memberTimeText(serverPause("host")?.createdAt ?? null)}に設定）。ほかのメンバーが、あなたの残りを引き継げます。`,
    );
  });

  it("takes the mark off with one press", async () => {
    await pause(member, "host");
    const onSaid = vi.fn();
    render(
      <SharingPauseLine
        roomId={ROOM_ID}
        pause={ownPause()}
        onSaid={onSaid}
        bridge={bridgeOf(host, "host")}
      />,
    );

    fireEvent.click(screen.getByTestId("sharing-pause-line-clear"));
    await settleAll();

    expect(serverPause("host")).toMatchObject({ clearedByUid: "host" });
    expect(onSaid).toHaveBeenCalledWith(`${DAY}の中断を外しました。`);
    expect(pauseOfDay(host.room().pauses, "host", DAY)).toBeNull();
  });

  it("does not take the mark off while the room is not connected", async () => {
    await pause(member, "host");
    const own = ownPause();
    await offline();
    render(
      <SharingPauseLine
        roomId={ROOM_ID}
        pause={own}
        bridge={bridgeOf(host, "host")}
      />,
    );

    const clear = screen.getByTestId("sharing-pause-line-clear");
    expect(clear).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(clear);
    await settleAll();

    expect(serverPause("host")).toMatchObject({ clearedByUid: null });
    fireEvent.click(screen.getByTestId("sharing-pause-line-toggle"));
    expect(screen.getByTestId("sharing-pause-line-detail")).toHaveTextContent(
      PAUSE_OFFLINE_NOTE,
    );
  });
});

describe("the mark of a row", () => {
  // SHR-TAKE-004, SHR-DEC-215: a dashed frame and 止.
  it("shows that the member who holds the item is paused", async () => {
    renderScreen(member, "member", {
      rows: (
        <>
          <SharingPlacementMark itemId="a" max={2} />
          <SharingPlacementMark itemId="c" max={2} />
        </>
      ),
    });
    const mark = (): HTMLElement =>
      screen.getByTestId("sharing-placement-mark");
    expect(mark()).not.toHaveAttribute("data-paused-uids");
    expect(mark()).not.toHaveTextContent("止");

    await pause(third, "host");

    expect(mark()).toHaveAttribute("data-paused-uids", "host");
    expect(mark()).toHaveTextContent("止");
    expect(mark().getAttribute("aria-label")).toContain("ホストさん（中断中）");

    await act(async () => {
      await host.sync.clearPause(ROOM_ID, "host", DAY);
    });
    await settleAll();

    expect(mark()).not.toHaveAttribute("data-paused-uids");
    expect(mark()).not.toHaveTextContent("止");
  });
});

// 名前・役割・構造を、axeの規則で検査する（中程度以上の違反が0件）。
describe("what is left of a paused member's list (SHR-DEC-179, SHR-DEC-214)", () => {
  const takeOver = async (by: SyncDevice, itemIds: string[]): Promise<void> => {
    await act(async () => {
      await by.sync.takeOver(ROOM_ID, "host", DAY, itemIds);
    });
    await settleAll();
  };
  const icon = (): HTMLElement => screen.getByTestId("sharing-sync-icon");

  it("is counted in the question, beside the mark, and on the icon while nobody took it over", async () => {
    renderScreen(third, "third");
    expect(icon()).toHaveAttribute("data-sync-untaken", "false");
    expect(screen.queryByTestId("sharing-sync-untaken-mark")).toBeNull();

    fireEvent.click(
      within(openMember("host")).getByTestId("sharing-pause-set"),
    );
    const dialog = screen.getByTestId("sharing-pause-dialog");
    expect(
      within(dialog).getByTestId("sharing-pause-remaining"),
    ).toHaveTextContent("ホストさんの、この日の残りは、2件です。");
    fireEvent.click(within(dialog).getByTestId("sharing-pause-submit"));
    await settleAll();
    fireEvent.click(within(dialog).getByTestId("sharing-pause-close"));
    await settle();

    const remaining = (): HTMLElement =>
      within(openMember("host")).getByTestId("sharing-sync-pause-remaining");
    expect(remaining()).toHaveTextContent(
      "残り2件（まだ、誰も引き継いでいません）",
    );
    expect(icon()).toHaveAttribute("data-sync-untaken", "true");
    expect(icon().getAttribute("aria-label")).toContain(TAKEOVER_ICON_NOTE);
    const mark = screen.getByTestId("sharing-sync-untaken-mark");
    expect(mark).toHaveTextContent("止");
    // A shape, not only a colour; and nothing that is read aloud by itself.
    expect(mark.className).toContain("border-dashed");
    expect(mark).toHaveAttribute("aria-hidden", "true");

    await takeOver(member, ["a"]);
    expect(remaining()).toHaveTextContent(
      "残り2件（うち1件は、まだ引き継がれていません）",
    );
    expect(icon()).toHaveAttribute("data-sync-untaken", "true");

    await takeOver(member, ["b"]);
    expect(remaining()).toHaveTextContent(
      "残り2件（全部、引き継がれています）",
    );
    expect(icon()).toHaveAttribute("data-sync-untaken", "false");
    expect(screen.queryByTestId("sharing-sync-untaken-mark")).toBeNull();
    expect(icon().getAttribute("aria-label")).not.toContain(TAKEOVER_ICON_NOTE);
    // The mark of the member stays until it is taken off.
    expect(
      within(memberButton("host")).getByTestId("sharing-sync-member-paused"),
    ).toBeInTheDocument();
  });

  it("says in the question to oneself how much is left", () => {
    renderScreen(member, "member");
    fireEvent.click(
      within(openMember("member")).getByTestId("sharing-pause-set"),
    );
    expect(screen.getByTestId("sharing-pause-remaining")).toHaveTextContent(
      "あなたの、この日の残りは、1件です。",
    );
  });

  it("says that nothing is left when the list is empty (RTO-ASM-14)", () => {
    renderScreen(member, "member");
    fireEvent.click(
      within(openMember("third")).getByTestId("sharing-pause-set"),
    );
    expect(screen.getByTestId("sharing-pause-remaining")).toHaveTextContent(
      "メンバー2さんの、この日の残りは、ありません。",
    );
    expect(screen.getByTestId("sharing-pause-submit")).toBeEnabled();
  });

  it("does not mark the icon for another day than the one on the screen", async () => {
    await pause(third, "host");
    renderScreen(member, "member", { dayKey: "2日目" });
    expect(icon()).toHaveAttribute("data-sync-untaken", "false");
  });

  it("marks the icon for any day while no day is on the screen", async () => {
    await pause(third, "host");
    renderScreen(member, "member", { dayKey: "" });
    expect(icon()).toHaveAttribute("data-sync-untaken", "true");
  });
});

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

  it("have no violation in the members of the panel, with a mark", async () => {
    renderScreen(third, "third");
    await pause(member, "host");
    openMember("host");

    expect(await violations()).toEqual([]);
  });

  it("have no violation in the question before a mark", async () => {
    renderScreen(member, "member");
    fireEvent.click(
      within(openMember("host")).getByTestId("sharing-pause-set"),
    );
    expect(screen.getByTestId("sharing-pause-dialog")).toBeVisible();

    expect(await violations()).toEqual([]);
  });

  it("have no violation in the line of the paused member", async () => {
    await pause(member, "host");
    const own = pauseOfDay(host.room().pauses, "host", DAY);
    if (!own) throw new Error("the host is not paused");
    render(
      <main>
        <SharingPauseLine
          roomId={ROOM_ID}
          pause={own}
          bridge={bridgeOf(host, "host")}
        />
      </main>,
    );
    fireEvent.click(screen.getByTestId("sharing-pause-line-toggle"));

    expect(await violations()).toEqual([]);
  });
});

// SHR-TAKE-022：引き継いだこと、返したことは、画面に1回出て、panelのお知らせに残る。
describe("the notices of a takeover (SHR-TAKE-022)", () => {
  const said = (onAnnounce: ReturnType<typeof vi.fn>, about: RegExp) =>
    onAnnounce.mock.calls
      .map(([text]) => String(text))
      .filter((text) => about.test(text));

  it("says once on the screen what was taken over and given back, and keeps it in the panel", async () => {
    const onAnnounce = vi.fn();
    renderScreen(third, "third", { onAnnounce });
    await pause(third, "host");

    await act(async () => {
      await member.sync.takeOver(ROOM_ID, "host", DAY, ["a", "b"]);
    });
    await settle(TAKEOVER_NOTICE_WAIT_MS);
    await settleAll();
    const taken = said(onAnnounce, /引き継ぎました/);
    // Two records, one notice with the number.
    expect(taken).toHaveLength(1);
    expect(taken[0]).toBe(
      `メンバー1さんが、ホストさんの${DAY}の残り2件を引き継ぎました。これで、全部引き継がれました。`,
    );
    expect(openPanel()).toHaveTextContent(taken[0]!);

    await act(async () => {
      await member.sync.giveBackTakeovers(ROOM_ID, [handoffIdOf("host", "a")]);
    });
    await settle(TAKEOVER_NOTICE_WAIT_MS);
    await settleAll();
    const back = said(onAnnounce, /返しました/);
    expect(back).toHaveLength(1);
    expect(back[0]).toMatch(/1件/);
    expect(openPanel()).toHaveTextContent(back[0]!);
  });
});

// SHR-TAKE-026、SHR-TAKE-027：roomを追っていないtab（別のtabが送受信を担当している）と、
// 共有していないeventでは、印も引き継ぎも、何も出さない。
describe("a tab that does not follow the room, and an event that is not shared", () => {
  /** As in a tab another tab keeps the room for: nothing of the room is known here. */
  const followerBridge = (uid: string): SharingBridge =>
    ({
      ...idleSharingSyncBridge,
      getState: (): SharingBridgeState => ({
        ...bridgeState(uid),
        runtime: {
          ...runtimeState(uid),
          lock: { role: "follower", takenOver: false },
        },
      }),
      subscribe: () => () => {},
    }) as unknown as SharingBridge;

  it("offers no mark and no takeover in a tab that is not in charge of the room", async () => {
    // The host is paused, with two items left: a tab in charge would say so.
    await pause(third, "host");
    const bridge = followerBridge("member");
    render(
      <SharingMarkScope eventName={EVENT_NAME} bridge={bridge}>
        <ul>
          <li>
            <SharingPlacementMark itemId="a" max={2} />
          </li>
        </ul>
        <SharingSyncIndicator
          link={link("member")}
          client={clientState("member")}
          mode="edit"
          dayKey={DAY}
          onOpenSharing={() => {}}
          bridge={bridge}
        />
      </SharingMarkScope>,
    );

    expect(screen.queryByTestId("sharing-placement-mark")).toBeNull();
    expect(screen.queryByTestId("sharing-sync-untaken-mark")).toBeNull();
    const icon = screen.getByTestId("sharing-sync-icon");
    expect(icon).toHaveAttribute("data-sync-untaken", "false");
    fireEvent.click(icon);
    for (const testId of [
      "sharing-pause-set",
      "sharing-pause-clear",
      "sharing-takeover-open",
      "sharing-sync-pause-remaining",
    ])
      expect(screen.queryByTestId(testId)).toBeNull();

    expect(
      renderHook(() => useRoomPauses(ROOM_ID, bridge)).result.current,
    ).toBeNull();
    expect(
      renderHook(() => useOwnPause(ROOM_ID, "host", DAY, bridge)).result
        .current,
    ).toBeNull();
    expect(
      renderHook(() => useRoomHandoffs(ROOM_ID, bridge)).result.current,
    ).toBeNull();
  });

  it("knows no mark and no takeover for an event that is not shared", async () => {
    await pause(member, "host");
    await act(async () => {
      await member.sync.takeOver(ROOM_ID, "host", DAY, ["a"]);
    });
    await settleAll();
    // The device follows a room in which the host is paused and an item is
    // taken over; the event on the screen is another one, without a room.
    const bridge = bridgeOf(host, "host");
    expect(
      renderHook(() => useRoomPauses(ROOM_ID, bridge)).result.current?.byMember
        .size,
    ).toBe(1);
    expect(
      renderHook(() => useRoomPauses(null, bridge)).result.current,
    ).toBeNull();
    expect(
      renderHook(() => useOwnPause(null, "host", DAY, bridge)).result.current,
    ).toBeNull();
    expect(
      renderHook(() => useRoomHandoffs(null, bridge)).result.current,
    ).toBeNull();

    render(
      <SharingMarkScope eventName="別のイベント" bridge={bridge}>
        <ul>
          <li>
            <SharingPlacementMark itemId="a" max={2} />
          </li>
        </ul>
      </SharingMarkScope>,
    );
    // The rows of that event carry no mark of the paused member. (The icon
    // of the sync state is not placed for an event without a room.)
    expect(screen.queryByTestId("sharing-placement-mark")).toBeNull();
  });
});

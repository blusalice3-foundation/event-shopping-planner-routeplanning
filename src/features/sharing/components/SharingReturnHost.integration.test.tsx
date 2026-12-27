/**
 * What the takeover of a paused member's route asks the users afterwards
 * (SHR-TAKE-005, 018, 020, 021; design 20.7, 20.8): the member whose items
 * were taken over, the member who is marked as paused and goes on, whoever
 * took an item over and takes it out of the list, and giving items back from
 * the window of the items held in trust. The sync session is the real one,
 * on the fake server and a clock the test moves; the execute list is changed
 * by the application's own planner.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
import type { SharingBridge } from "../bridge/sharingBridge";
import {
  HANDOFF_PURCHASE_SETTLE_MS,
  TAKEOVER_NOTICE_WAIT_MS,
} from "../data/sharingHandoffSync";
import { SHARED_SEND_DELAY_MS } from "../data/sharingMapRouteSync";
import { PLACEMENT_BATCH_MS } from "../data/sharingSync";
import { handoffIdOf, type HandoffDocument } from "../domain/handoffs";
import {
  ENTRUSTED_ASIDE_LEAD_TEXT,
  ENTRUSTED_ASIDE_OFFLINE_TEXT,
  ENTRUSTED_ASIDE_ROW_TEXT,
  ENTRUSTED_ASIDE_TITLE,
  entrustedAsideFinishedText,
  entrustedAsideFromText,
  entrustedAsidePutBackText,
} from "../domain/handoffTexts";
import { pauseOfDay } from "../domain/pauses";
import { PAUSE_OFFLINE_NOTE, pauseClearDoneText } from "../domain/pauseTexts";
import { SharingServerError } from "../domain/serverErrors";
import {
  PAUSE_BACK_TITLE,
  TAKEN_OVER_TITLE,
  TAKEOVER_DROPPED_OFFLINE_TEXT,
  TAKEOVER_DROPPED_TITLE,
  TAKEOVER_OFFLINE_TEXT,
  pauseBackText,
  takenOverByText,
  takenOverClearPauseLabel,
  takenOverKeptText,
  takenOverLeadText,
  takenOverReleasedText,
  takeoverDroppedText,
  takeoverFinishConfirmText,
  takeoverGiveBackConfirmLabel,
  takeoverGiveBackLabel,
  takeoverGiveBackTitle,
  takeoverPutBackText,
  takeoverReturnedText,
} from "../domain/takeoverTexts";
import {
  closeEntrustedWindow,
  requestEntrustedWindow,
} from "../hooks/entrustedRequest";
import { forgetPauseBackAsked } from "../hooks/pauseBackAsked";
import { returnQuestionShown } from "../hooks/returnQuestionShown";
import SharingEntrustedHost from "./SharingEntrustedHost";
import SharingReturnHost, {
  RETURN_QUESTION_CHECK_MS,
} from "./SharingReturnHost";

const DAY = SHARED_DAY;
const HOLDER = "ホストさん";
const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
  shoppingItem("d", { number: "03a" }),
];

let clock: ManualClock;
let world: FakeSharingWorld;
let untrack: () => void = () => {};
let host: SyncDevice;
let member: SyncDevice;
let third: SyncDevice;
let refresh: () => void = () => {};
let said: string[] = [];
/** The user is in the middle of an operation on the lists. */
let operating = false;

const settle = (ms = 0) =>
  act(async () => {
    await clock.settle(ms);
    refresh();
  });
const settleAll = () =>
  settle(
    SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + TAKEOVER_NOTICE_WAIT_MS + 1_000,
  );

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
  said = [];
  operating = false;
  forgetPauseBackAsked();
  await clock.settle(SHARED_SEND_DELAY_MS + PLACEMENT_BATCH_MS + 1_000);
});
afterEach(() => {
  act(() => closeEntrustedWindow());
  untrack();
});

const bridgeOf = (target: SyncDevice): SharingBridge =>
  ({
    ...idleSharingSyncBridge,
    subscribe: () => () => {},
    getSyncState: () => target.sync.getState(),
    subscribeSync: (listener: () => void) => target.sync.subscribe(listener),
    handoffItemLabel: target.sync.handoffItemLabel,
    keepEntrusted: target.sync.keepEntrusted,
    answerHandoff: target.sync.answerHandoff,
    setPause: target.sync.setPause,
    clearPause: target.sync.clearPause,
    giveBackTakeovers: target.sync.giveBackTakeovers,
    answerTakenOver: target.sync.answerTakenOver,
    putBackTakeovers: target.sync.putBackTakeovers,
  }) as unknown as SharingBridge;

/** What the application mounts for the questions, on one device. */
function Screen({
  target,
  uid,
  day = DAY,
}: {
  target: SyncDevice;
  uid: string;
  /** The day on the screen. */
  day?: string;
}) {
  const bridge = React.useMemo(() => bridgeOf(target), [target]);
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
  const pause = pauseOfDay(target.room().pauses ?? null, uid, day);
  return (
    <>
      <button type="button" data-testid="sharing-sync-icon">
        icon
      </button>
      <SharingReturnHost
        roomId={ROOM_ID}
        dayKey={day}
        pause={pause}
        userIsOperating={() => operating}
        onSaid={(text) => said.push(text)}
        bridge={bridge}
      />
      <SharingEntrustedHost
        roomId={ROOM_ID}
        eventName={EVENT_NAME}
        items={shown.items}
        onUpdateItem={() => {}}
        layoutMode="pc"
        purchaseStatusControlMode="cycle"
        skipLimitedPurchaseForSingleQuantity={false}
        readPlaces={(name, day) =>
          readExternalRoutePlaces(target.snapshot(), name, day)
        }
        revision={shown.revision}
        changeRouteItems={changeRouteItems}
        lastChangedVisit={() => null}
        bridge={bridge}
      />
    </>
  );
}

const press = async (element: Element | null): Promise<void> => {
  if (!element) throw new Error("the control is not on the screen");
  if (element instanceof HTMLElement) element.focus();
  fireEvent.click(element);
  await settleAll();
};
const serverHandoff = (
  holderUid: string,
  itemId: string,
): HandoffDocument | undefined =>
  world.handoffs.get(ROOM_ID)?.get(handoffIdOf(holderUid, itemId));
const listOf = (target: SyncDevice): readonly string[] =>
  target.source().executeModeItems[DAY] ?? [];
const setList = (target: SyncDevice, list: string[]): void =>
  target.save((draft) => {
    draft.executeModeItems[EVENT_NAME] = { [DAY]: list };
  });
const marked = (): boolean =>
  pauseOfDay(third.room().pauses ?? null, "host", DAY) !== null;
/** The host is marked as paused, and the member takes `itemIds` over. */
const taken = async (itemIds: string[]): Promise<void> => {
  await act(async () => {
    await third.sync.setPause(ROOM_ID, "host", DAY);
  });
  await settleAll();
  await act(async () => {
    await member.sync.takeOver(ROOM_ID, "host", DAY, itemIds);
  });
  await settleAll();
};
/** Time passes on the screen itself (the look at whether a question may open). */
const wait = () =>
  act(async () => {
    await new Promise((done) =>
      setTimeout(done, RETURN_QUESTION_CHECK_MS + 100),
    );
  });
const violations = async (): Promise<string[]> => {
  const result = await axe.run(document.body, {
    rules: { "color-contrast": { enabled: false } },
  });
  return result.violations.map(
    (violation) =>
      `${violation.id}: ${violation.nodes.map((node) => node.html).join(" | ")}`,
  );
};

describe("the member whose items were taken over (SHR-TAKE-020)", () => {
  it("is asked once, with who took what, and takes them out of the own list", async () => {
    await taken(["a", "b"]);
    render(<Screen target={host} uid="host" />);
    await settleAll();

    const dialog = screen.getByRole("dialog", { name: TAKEN_OVER_TITLE });
    expect(dialog).toHaveTextContent(takenOverLeadText(DAY, 2));
    expect(dialog).toHaveTextContent(takenOverByText("メンバー1さん", 2));
    expect(
      [...dialog.querySelectorAll("[data-item-id]")].map((row) =>
        row.getAttribute("data-item-id"),
      ),
    ).toEqual(["a", "b"]);
    // The mark comes off only where the member asks for it (RTO-DEC-84).
    const check = within(dialog).getByLabelText(takenOverClearPauseLabel(DAY));
    expect(check).not.toBeChecked();
    expect(await violations()).toEqual([]);
    expect(dialog.querySelector('[role="status"], [aria-live]')).toBeNull();

    await press(screen.getByTestId("sharing-taken-over-release"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listOf(host)).toEqual(["d"]);
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      holderKept: false,
    });
    expect(marked()).toBe(true);
    expect(said).toEqual([takenOverReleasedText(2)]);
  });

  // SHR-DEC-256: the card of the pause mark gives way for that long.
  it("says that a question is on the screen, for as long as it is", async () => {
    expect(returnQuestionShown()).toBe(false);
    await taken(["a", "b"]);
    render(<Screen target={host} uid="host" />);
    await settleAll();

    expect(
      screen.getByRole("dialog", { name: TAKEN_OVER_TITLE }),
    ).toBeVisible();
    expect(returnQuestionShown()).toBe(true);

    await press(screen.getByTestId("sharing-taken-over-later"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(returnQuestionShown()).toBe(false);
  });

  it("takes the mark off with the answer once the box is checked", async () => {
    await taken(["a", "b"]);
    render(<Screen target={host} uid="host" />);
    await settleAll();

    const check = screen.getByTestId("sharing-taken-over-clear-pause");
    fireEvent.click(check);
    expect(check).toBeChecked();
    await press(screen.getByTestId("sharing-taken-over-release"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listOf(host)).toEqual(["d"]);
    expect(marked()).toBe(false);
    expect(said).toEqual([
      takenOverReleasedText(2),
      pauseClearDoneText("あなた", DAY, true),
    ]);
  });

  it("starts with the box unchecked each time the question is put", async () => {
    await taken(["a"]);
    render(<Screen target={host} uid="host" />);
    await settleAll();

    fireEvent.click(screen.getByTestId("sharing-taken-over-clear-pause"));
    await press(screen.getByTestId("sharing-taken-over-later"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(marked()).toBe(true);

    await act(async () => {
      await third.sync.takeOver(ROOM_ID, "host", DAY, ["b"]);
    });
    await settleAll();

    expect(
      screen.getByTestId("sharing-taken-over-clear-pause"),
    ).not.toBeChecked();
  });

  it("keeps them, and the mark, when that is the answer", async () => {
    await taken(["a", "b"]);
    render(<Screen target={host} uid="host" />);
    await settleAll();

    await press(screen.getByTestId("sharing-taken-over-keep"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listOf(host)).toEqual(["a", "b", "d"]);
    expect(serverHandoff("host", "a")).toMatchObject({ holderKept: true });
    expect(serverHandoff("host", "b")).toMatchObject({ holderKept: true });
    expect(marked()).toBe(true);
    expect(said).toEqual([takenOverKeptText(2)]);

    // The question about the mark was put in the same dialog: what the
    // member does afterwards does not ask it again.
    act(() => host.edit("d", { purchaseStatus: "Purchased" }));
    await settleAll();
    await wait();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is asked again about what is taken over later, also after putting the question off", async () => {
    await taken(["a"]);
    render(<Screen target={host} uid="host" />);
    await settleAll();

    await press(screen.getByTestId("sharing-taken-over-later"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listOf(host)).toEqual(["a", "b", "d"]);

    await act(async () => {
      await third.sync.takeOver(ROOM_ID, "host", DAY, ["b"]);
    });
    await settleAll();

    const dialog = screen.getByRole("dialog", { name: TAKEN_OVER_TITLE });
    expect(dialog).toHaveTextContent(takenOverLeadText(DAY, 2));
  });

  it("is not asked in the middle of an operation, and is asked once it is over", async () => {
    operating = true;
    await taken(["a"]);
    render(<Screen target={host} uid="host" />);
    await settleAll();
    await wait();
    expect(screen.queryByRole("dialog")).toBeNull();

    operating = false;
    await wait();
    expect(
      screen.getByRole("dialog", { name: TAKEN_OVER_TITLE }),
    ).toBeInTheDocument();
  });
});

describe("while another day is on the screen (SHR-DEC-200, SHR-DEC-216)", () => {
  it("asks neither about what was taken over nor about the mark of the day", async () => {
    await taken(["a"]);
    render(<Screen target={host} uid="host" day="2日目" />);
    await settleAll();
    act(() => host.edit("b", { purchaseStatus: "Purchased" }));
    await settleAll();
    await wait();

    expect(screen.queryByRole("dialog")).toBeNull();
    // The day the mark is of asks both, one after the other.
    expect(host.room().handoffs?.unanswered).toHaveLength(1);
    expect(host.room().handoffs?.activity[DAY]).toBe(1);
  });
});

describe("the member who is marked as paused and goes on (SHR-TAKE-005)", () => {
  const paused = async (): Promise<void> => {
    await act(async () => {
      await third.sync.setPause(ROOM_ID, "host", DAY);
    });
    await settleAll();
    render(<Screen target={host} uid="host" />);
    await settleAll();
  };

  it("is asked once whether the mark comes off, and takes it off there", async () => {
    await paused();
    await wait();
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => host.edit("a", { purchaseStatus: "Purchased" }));
    await settleAll();

    const dialog = screen.getByRole("dialog", { name: PAUSE_BACK_TITLE });
    expect(dialog).toHaveTextContent(pauseBackText(DAY));
    expect(await violations()).toEqual([]);

    await press(screen.getByTestId("sharing-pause-back-clear"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(marked()).toBe(false);
    expect(said).toEqual([pauseClearDoneText("あなた", DAY, true)]);
  });

  it("cannot take the mark off there while the server is not reached, and reads why", async () => {
    await paused();
    act(() => host.edit("a", { purchaseStatus: "Purchased" }));
    await settleAll();
    world.down = () => new SharingServerError("network");
    act(() => world.staleListeners());
    await settleAll();

    const dialog = screen.getByRole("dialog", { name: PAUSE_BACK_TITLE });
    expect(screen.getByTestId("sharing-pause-back-offline")).toHaveTextContent(
      PAUSE_OFFLINE_NOTE,
    );
    expect(dialog.querySelector('[role="status"], [aria-live]')).toBeNull();
    const clear = screen.getByTestId("sharing-pause-back-clear");
    expect(clear).toHaveAttribute("aria-disabled", "true");
    expect(await violations()).toEqual([]);

    // The press does nothing: no request, and so no failure to tell.
    await press(clear);
    expect(
      screen.getByRole("dialog", { name: PAUSE_BACK_TITLE }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("sharing-pause-back-failure")).toBeNull();
    expect(said).toEqual([]);

    // Connected again, the same button takes the mark off.
    world.down = null;
    await act(async () => {
      await host.sync.refresh(ROOM_ID);
    });
    await settleAll();
    expect(screen.queryByTestId("sharing-pause-back-offline")).toBeNull();
    expect(screen.getByTestId("sharing-pause-back-clear")).toHaveAttribute(
      "aria-disabled",
      "false",
    );
    await press(screen.getByTestId("sharing-pause-back-clear"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(marked()).toBe(false);
  });

  it("can leave the mark on while the server is not reached", async () => {
    await paused();
    act(() => host.edit("a", { purchaseStatus: "Purchased" }));
    await settleAll();
    world.down = () => new SharingServerError("network");
    act(() => world.staleListeners());
    await settleAll();

    const stay = screen.getByTestId("sharing-pause-back-stay");
    expect(stay).toHaveAttribute("aria-disabled", "false");
    await press(stay);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is not asked again once the mark was left on, until it is set anew", async () => {
    await paused();
    act(() => setList(host, ["b", "a", "d"]));
    await settleAll();
    await press(screen.getByTestId("sharing-pause-back-stay"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(marked()).toBe(true);

    act(() => host.edit("a", { purchaseStatus: "Purchased" }));
    await settleAll();
    await wait();
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => {
      await third.sync.clearPause(ROOM_ID, "host", DAY);
    });
    await settleAll();
    await act(async () => {
      await clock.settle(2_000);
      await third.sync.setPause(ROOM_ID, "host", DAY);
    });
    await settleAll();
    await wait();
    // Nothing was done since the new mark.
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => host.edit("b", { purchaseStatus: "Purchased" }));
    await settleAll();
    expect(
      screen.getByRole("dialog", { name: PAUSE_BACK_TITLE }),
    ).toBeInTheDocument();
  });
});

describe("an item that was taken over and is taken out of the list (SHR-TAKE-018)", () => {
  const dropped = async (): Promise<HTMLElement> => {
    await taken(["a", "b"]);
    render(<Screen target={member} uid="member" />);
    await settleAll();
    expect(listOf(member)).toEqual(["c", "a", "b"]);
    act(() => setList(member, ["c", "b"]));
    await settleAll();
    return screen.getByRole("dialog", { name: TAKEOVER_DROPPED_TITLE });
  };

  it("goes back to its holder after the question", async () => {
    const dialog = await dropped();
    expect(dialog).toHaveTextContent(takeoverDroppedText(HOLDER, 1));
    expect(dialog.querySelector('[data-item-id="a"]')).not.toBeNull();
    expect(await violations()).toEqual([]);

    await press(screen.getByTestId("sharing-takeover-dropped-return"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(serverHandoff("host", "a")).toMatchObject({ status: "cancelled" });
    expect(serverHandoff("host", "b")).toMatchObject({ status: "accepted" });
    expect(listOf(member)).toEqual(["c", "b"]);
    expect(said).toEqual([takeoverReturnedText(1)]);
  });

  it("comes into the list again where it was when the user does not give it back", async () => {
    await dropped();

    await press(screen.getByTestId("sharing-takeover-dropped-put-back"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listOf(member)).toEqual(["c", "a", "b"]);
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      rowVersion: 1,
    });
    expect(said).toEqual([takeoverPutBackText(1)]);
  });

  it("can only be put back while the server is not reached", async () => {
    await taken(["a", "b"]);
    render(<Screen target={member} uid="member" />);
    await settleAll();
    world.down = () => new SharingServerError("network");
    world.staleListeners();
    await settleAll();
    act(() => setList(member, ["c", "b"]));
    await settleAll();

    const dialog = screen.getByRole("dialog", { name: TAKEOVER_DROPPED_TITLE });
    expect(dialog).toHaveTextContent(TAKEOVER_DROPPED_OFFLINE_TEXT);
    const back = screen.getByTestId("sharing-takeover-dropped-return");
    expect(back).toHaveAttribute("aria-disabled", "true");
    await press(back);
    expect(serverHandoff("host", "a")).toMatchObject({ status: "accepted" });

    // Escape is the answer that changes nothing for the others.
    fireEvent.keyDown(dialog, { key: "Escape" });
    await settleAll();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listOf(member)).toEqual(["c", "a", "b"]);
  });
});

describe("giving back from the items held in trust (SHR-TAKE-021)", () => {
  const openWindow = async (): Promise<HTMLElement> => {
    await taken(["a", "b"]);
    render(<Screen target={member} uid="member" />);
    await settleAll();
    act(() => requestEntrustedWindow({ roomId: ROOM_ID }));
    await settleAll();
    return screen.getByTestId("sharing-entrusted-window");
  };

  it("gives back the items that stay chosen, all of them to begin with", async () => {
    const entrusted = await openWindow();
    const open = within(entrusted).getByRole("button", {
      name: takeoverGiveBackLabel(HOLDER, 2),
    });

    await press(open);
    const dialog = screen.getByRole("dialog", {
      name: takeoverGiveBackTitle(HOLDER),
    });
    const boxes = within(dialog).getAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect(box).toBeChecked();
    expect(
      within(dialog).getByRole("button", {
        name: takeoverGiveBackConfirmLabel(2),
      }),
    ).toBeInTheDocument();
    expect(await violations()).toEqual([]);

    // Not `b`.
    fireEvent.click(
      dialog.querySelector('[data-item-id="b"] input') as HTMLElement,
    );
    await press(
      within(dialog).getByRole("button", {
        name: takeoverGiveBackConfirmLabel(1),
      }),
    );

    expect(
      screen.queryByRole("dialog", { name: takeoverGiveBackTitle(HOLDER) }),
    ).toBeNull();
    expect(serverHandoff("host", "a")).toMatchObject({ status: "cancelled" });
    expect(serverHandoff("host", "b")).toMatchObject({ status: "accepted" });
    expect(listOf(member)).toEqual(["c", "b"]);
    expect(screen.getByTestId("sharing-entrusted-said")).toHaveTextContent(
      takeoverReturnedText(1),
    );
    // Nothing asks whether the item goes back: it was given back.
    expect(
      screen.queryByRole("dialog", { name: TAKEOVER_DROPPED_TITLE }),
    ).toBeNull();
    expect(
      within(screen.getByTestId("sharing-entrusted-window")).getByRole(
        "button",
        { name: takeoverGiveBackLabel(HOLDER, 1) },
      ),
    ).toBeInTheDocument();
  });

  it("gives an item back when its trust is ended, after a question", async () => {
    const entrusted = await openWindow();
    const finish = entrusted.querySelector(
      '[data-item-id="a"] [data-entrusted-action="finish"]',
    );

    await press(finish);
    const dialog = screen.getByTestId("sharing-takeover-give-back");
    expect(dialog).toHaveTextContent(takeoverFinishConfirmText(HOLDER));
    expect(within(dialog).queryAllByRole("checkbox")).toEqual([]);
    // Nothing is written before the answer.
    expect(serverHandoff("host", "a")).toMatchObject({ status: "accepted" });

    await press(screen.getByTestId("sharing-takeover-give-back-confirm"));

    expect(screen.queryByTestId("sharing-takeover-give-back")).toBeNull();
    expect(serverHandoff("host", "a")).toMatchObject({ status: "cancelled" });
    expect(listOf(member)).toEqual(["c", "b"]);
  });

  it("leaves everything as it is when the user does not give back", async () => {
    const entrusted = await openWindow();
    await press(
      entrusted.querySelector(
        '[data-item-id="a"] [data-entrusted-action="finish"]',
      ),
    );

    await press(screen.getByTestId("sharing-takeover-give-back-cancel"));

    expect(screen.queryByTestId("sharing-takeover-give-back")).toBeNull();
    expect(serverHandoff("host", "a")).toMatchObject({ status: "accepted" });
    expect(listOf(member)).toEqual(["c", "a", "b"]);
  });

  it("is not done while the server is not reached", async () => {
    const entrusted = await openWindow();
    world.down = () => new SharingServerError("network");
    world.staleListeners();
    await settleAll();

    await press(
      within(entrusted).getByRole("button", {
        name: takeoverGiveBackLabel(HOLDER, 2),
      }),
    );

    const dialog = screen.getByTestId("sharing-takeover-give-back");
    expect(dialog).toHaveTextContent(TAKEOVER_OFFLINE_TEXT);
    const confirm = screen.getByTestId("sharing-takeover-give-back-confirm");
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    await press(confirm);
    expect(serverHandoff("host", "a")).toMatchObject({ status: "accepted" });
    expect(listOf(member)).toEqual(["c", "a", "b"]);
  });

  it("does not offer what a change of the purchase state deals with", async () => {
    await openWindow();
    act(() => member.edit("a", { purchaseStatus: "Purchased" }));
    await settle(HANDOFF_PURCHASE_SETTLE_MS / 2);

    expect(
      within(screen.getByTestId("sharing-entrusted-window")).getByRole(
        "button",
        { name: takeoverGiveBackLabel(HOLDER, 1) },
      ),
    ).toBeInTheDocument();
  });
});

// 監査 2026-12-27（2回目）の4番（D2：案A）：通常の受け渡しで受け取ったアイテムを、
// 実行リストから外した時の質問。「受託を終える」「実行リストへ戻す」「後で決める」。
describe("an item that was received and is taken out of the list", () => {
  const A_ID = handoffIdOf("host", "a");
  /** The host gave `a` to the member, who accepted; the member's screen. */
  const received = async (): Promise<void> => {
    await act(async () => {
      await host.sync.proposeHandoff(ROOM_ID, {
        kind: "give",
        itemId: "a",
        dayKey: DAY,
        takerUid: "member",
      });
    });
    await settleAll();
    await act(async () => {
      await member.sync.answerHandoff(ROOM_ID, A_ID, "accept");
    });
    await settleAll();
    render(<Screen target={member} uid="member" />);
    await settleAll();
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  };
  const aside = async (): Promise<HTMLElement> => {
    await received();
    act(() => setList(member, ["c"]));
    await settleAll();
    return screen.getByRole("dialog", { name: ENTRUSTED_ASIDE_TITLE });
  };
  const hostWasTold = (): string[] =>
    host.sync
      .getState()
      .notices.filter((notice) => notice.text.includes("の受託を終えました"))
      .map((notice) => notice.text);

  it("is asked about, with whom it is from, and ends the trust with the one answer", async () => {
    const dialog = await aside();
    expect(dialog).toHaveTextContent(ENTRUSTED_ASIDE_LEAD_TEXT);
    expect(dialog).toHaveTextContent(entrustedAsideFromText(HOLDER, 1));
    expect(dialog.querySelector('[data-item-id="a"]')).not.toBeNull();
    expect(await violations()).toEqual([]);
    // Nothing is written before the answer.
    expect(serverHandoff("host", "a")).toMatchObject({ status: "accepted" });

    await press(screen.getByTestId("sharing-entrusted-aside-finish"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(serverHandoff("host", "a")).toMatchObject({ status: "done" });
    expect(listOf(member)).toEqual(["c"]);
    expect(said).toEqual([entrustedAsideFinishedText(1)]);
    // The giver is told that nobody goes for the item now.
    expect(hostWasTold()).toHaveLength(1);
  });

  it("comes into the list again with the other answer, and stays held in trust", async () => {
    await aside();

    await press(screen.getByTestId("sharing-entrusted-aside-put-back"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listOf(member)).toEqual(["c", "a"]);
    expect(serverHandoff("host", "a")).toMatchObject({
      status: "accepted",
      rowVersion: 2,
    });
    expect(said).toEqual([entrustedAsidePutBackText(1)]);
    expect(hostWasTold()).toEqual([]);
  });

  it("can be put off: the window of the items held in trust then says what can be done", async () => {
    const dialog = await aside();

    fireEvent.keyDown(dialog, { key: "Escape" });
    await settleAll();
    await wait();
    // Not asked again for the same item.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listOf(member)).toEqual(["c"]);
    expect(serverHandoff("host", "a")).toMatchObject({ status: "accepted" });

    act(() => requestEntrustedWindow({ roomId: ROOM_ID }));
    await settleAll();
    const entrusted = screen.getByTestId("sharing-entrusted-window");
    expect(
      within(entrusted).getByTestId("sharing-entrusted-aside-row"),
    ).toHaveTextContent(ENTRUSTED_ASIDE_ROW_TEXT);
    // Out of the list there is no place to decide.
    expect(
      entrusted.querySelector(
        '[data-item-id="a"] [data-entrusted-action="place"]',
      ),
    ).toBeNull();

    await press(
      entrusted.querySelector(
        '[data-item-id="a"] [data-entrusted-action="put-back"]',
      ),
    );

    expect(listOf(member)).toEqual(["c", "a"]);
    expect(screen.queryByTestId("sharing-entrusted-aside-row")).toBeNull();
    expect(
      screen
        .getByTestId("sharing-entrusted-window")
        .querySelector('[data-item-id="a"] [data-entrusted-action="place"]'),
    ).not.toBeNull();
  });

  it("can only be put back or put off while the server is not reached", async () => {
    await received();
    world.down = () => new SharingServerError("network");
    world.staleListeners();
    await settleAll();
    act(() => setList(member, ["c"]));
    await settleAll();

    const dialog = screen.getByRole("dialog", { name: ENTRUSTED_ASIDE_TITLE });
    expect(dialog).toHaveTextContent(ENTRUSTED_ASIDE_OFFLINE_TEXT);
    const finish = screen.getByTestId("sharing-entrusted-aside-finish");
    expect(finish).toHaveAttribute("aria-disabled", "true");
    await press(finish);
    expect(serverHandoff("host", "a")).toMatchObject({ status: "accepted" });

    await press(screen.getByTestId("sharing-entrusted-aside-put-back"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listOf(member)).toEqual(["c", "a"]);
  });

  it("waits until the user's operation on the lists is over", async () => {
    await received();
    operating = true;
    act(() => setList(member, ["c"]));
    await settleAll();
    await wait();
    expect(screen.queryByRole("dialog")).toBeNull();

    operating = false;
    await wait();
    expect(
      screen.getByRole("dialog", { name: ENTRUSTED_ASIDE_TITLE }),
    ).toBeInTheDocument();
  });
});

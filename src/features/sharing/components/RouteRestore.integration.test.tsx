/**
 * The account's own route, brought back from the room (SHR-DEV-005): the
 * button of the room screen that asks the server for it, and the question
 * that is asked when the route of a day differs between the server and this
 * device. The sync state is the test's own.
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
import { describe, expect, it, vi } from "vitest";
import { idleSharingSyncBridge } from "../../../test/sharingFixtures";
import { StatusSlot } from "../../app-shell/statusSlots";
import type { SharingBridge } from "../bridge/sharingBridge";
import { MEMBER_COLORS } from "../domain/roomDocuments";
import {
  EMPTY_SYNC_STATE,
  ROUTE_RESTORE_OUTCOME_TEXT,
  ROUTE_RESTORE_QUESTION_TEXT,
  ROUTE_RESTORED_TEXT,
  type RoomSyncView,
  type RouteRestoreChoice,
  type RouteRestoreOutcome,
  type SharingSyncState,
} from "../domain/syncState";
import RouteRestore, {
  ROUTE_RESTORE_BUTTON_LABEL,
  ROUTE_RESTORE_DEVICE_LABEL,
  ROUTE_RESTORE_SERVER_LABEL,
} from "./RouteRestore";
import SharingSyncIndicator from "./SharingSyncIndicator";

const ROOM = "room-1";
const EVENT = "夏の即売会";
const DAY1 = "1日目";
const DAY2 = "2日目";

const roomOf = (
  restoreDays: readonly string[] = [],
  over: Partial<RoomSyncView> = {},
): RoomSyncView => ({
  roomId: ROOM,
  eventName: EVENT,
  role: "member",
  uid: "member",
  phase: "live",
  stopCode: null,
  linkStop: null,
  pendingCount: 0,
  unknownCount: 0,
  isolatedCount: 0,
  quotaRetryAt: null,
  attention: [],
  members: [
    {
      uid: "member",
      nickname: "めんばー",
      color: MEMBER_COLORS[0],
      role: "member",
      joinedAt: 1,
      lastSeenAt: Date.now(),
      addedItemIds: [],
    },
  ],
  marks: new Map(),
  lastConfirmedAt: null,
  maps: {
    working: false,
    done: 0,
    total: 0,
    unsent: false,
    problems: [],
    settled: true,
  },
  routes: {
    unsent: false,
    problem: null,
    watched: new Map(),
    restoreDays,
    // As the sync session tells them: two items on the server, and as many
    // on this device as the day has letters before its number (one).
    restoreCounts: Object.fromEntries(
      restoreDays.map((day, index) => [
        day,
        { server: index + 2, device: index + 1 },
      ]),
    ),
  },
  ...over,
});
const stateOf = (...rooms: RoomSyncView[]): SharingSyncState => ({
  ...EMPTY_SYNC_STATE,
  rooms,
});

/** The bridge with a sync state the test publishes and answers it chooses. */
function fakeBridge(initial: SharingSyncState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const restoreRoutes = vi.fn(
    (_roomId: string): Promise<RouteRestoreOutcome> => Promise.resolve("same"),
  );
  const answerRouteRestore = vi.fn(
    (
      _roomId: string,
      _dayKey: string,
      _choice: RouteRestoreChoice,
    ): Promise<void> => Promise.resolve(),
  );
  const bridge = {
    ...idleSharingSyncBridge,
    getSyncState: () => state,
    subscribeSync(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    restoreRoutes,
    answerRouteRestore,
  } as unknown as SharingBridge;
  return {
    bridge,
    restoreRoutes,
    answerRouteRestore,
    publish(next: SharingSyncState) {
      state = next;
      act(() => {
        for (const listener of [...listeners]) listener();
      });
    },
  };
}

/** The part as the room screen shows it. */
function renderOnRoomScreen(initial: SharingSyncState = stateOf(roomOf())) {
  const fake = fakeBridge(initial);
  render(
    <main>
      <RouteRestore
        roomId={ROOM}
        source={fake.bridge}
        actions={fake.bridge}
        withButton
        buttonClassName="button"
        primaryButtonClassName="primary"
      />
    </main>,
  );
  return fake;
}

const button = () => screen.getByTestId("sharing-route-restore-button");
const result = () => screen.getByTestId("sharing-route-restore-result");
const question = () => screen.queryByTestId("sharing-route-restore-question");
/** The part of the question about one day. */
const dayGroup = (day: string) =>
  screen.getByRole("group", { name: `「${day}」の回る順番` });
const answerButton = (day: string, label: string) =>
  within(dayGroup(day)).getByRole("button", { name: label });

describe("the button that asks the server for the routes", () => {
  it("is named as the plan names it and asks for the routes of the room", async () => {
    const fake = renderOnRoomScreen();
    expect(button()).toHaveTextContent(ROUTE_RESTORE_BUTTON_LABEL);
    expect(button()).toBeEnabled();
    expect(question()).toBeNull();

    fireEvent.click(button());
    expect(fake.restoreRoutes).toHaveBeenCalledWith(ROOM);
    await waitFor(() =>
      expect(result()).toHaveTextContent(ROUTE_RESTORE_OUTCOME_TEXT.same),
    );
  });

  it.each<RouteRestoreOutcome>([
    "restored",
    "asked",
    "same",
    "none",
    "unavailable",
  ])("says what came of it: %s", async (outcome) => {
    const fake = renderOnRoomScreen();
    fake.restoreRoutes.mockResolvedValueOnce(outcome);
    fireEvent.click(button());
    await waitFor(() =>
      expect(result()).toHaveTextContent(ROUTE_RESTORE_OUTCOME_TEXT[outcome]),
    );
    expect(result()).toHaveAttribute("role", "status");
  });

  it("tells that the routes were brought back, and how to use them", async () => {
    const fake = renderOnRoomScreen();
    fake.restoreRoutes.mockResolvedValueOnce("restored");
    fireEvent.click(button());
    await waitFor(() =>
      expect(result()).toHaveTextContent(
        "回る順番を戻しました。実行モードに切り替えると使えます。",
      ),
    );
  });

  it("asks once while the answer is on its way", async () => {
    const fake = renderOnRoomScreen();
    let answer: (outcome: RouteRestoreOutcome) => void = () => {};
    fake.restoreRoutes.mockReturnValueOnce(
      new Promise<RouteRestoreOutcome>((resolve) => {
        answer = resolve;
      }),
    );
    fireEvent.click(button());
    expect(button()).toBeDisabled();
    fireEvent.click(button());
    expect(fake.restoreRoutes).toHaveBeenCalledTimes(1);

    await act(async () => answer("none"));
    expect(button()).toBeEnabled();
    expect(result()).toHaveTextContent(ROUTE_RESTORE_OUTCOME_TEXT.none);
  });

  it("cannot be used while the room is not connected", () => {
    renderOnRoomScreen(stateOf(roomOf([], { phase: "reconnecting" })));
    expect(button()).toBeDisabled();
    expect(screen.getByTestId("sharing-route-restore")).toHaveTextContent(
      "サーバーとつながっているときに使えます。",
    );
  });

  it("cannot be used while this tab does not follow the room", () => {
    renderOnRoomScreen(EMPTY_SYNC_STATE);
    expect(button()).toBeDisabled();
  });

  it("cannot be used where the room shares no routes", () => {
    renderOnRoomScreen(stateOf(roomOf([], { routes: undefined })));
    expect(button()).toBeDisabled();
  });
});

describe("the question about a route that differs on both sides", () => {
  // 2026-12-25：質問は、日ごとに答える。日ごとに、server と端末の件数を出す。
  it("offers the two answers for each day, with the numbers of both sides, in place of the button", () => {
    renderOnRoomScreen(stateOf(roomOf([DAY1, DAY2])));
    expect(question()).toHaveTextContent(ROUTE_RESTORE_QUESTION_TEXT);
    const group = screen.getByRole("group", { name: "回る順番の選択" });
    expect(
      within(group)
        .getAllByTestId("sharing-route-restore-day")
        .map((entry) => entry.getAttribute("data-day")),
    ).toEqual([DAY1, DAY2]);
    for (const day of [DAY1, DAY2])
      expect(
        within(dayGroup(day))
          .getAllByRole("button")
          .map((entry) => entry.textContent),
      ).toEqual([ROUTE_RESTORE_SERVER_LABEL, ROUTE_RESTORE_DEVICE_LABEL]);
    expect(dayGroup(DAY1)).toHaveTextContent(
      "「1日目」サーバー：2件／この端末：1件",
    );
    expect(dayGroup(DAY2)).toHaveTextContent(
      "「2日目」サーバー：3件／この端末：2件",
    );
    expect(screen.queryByTestId("sharing-route-restore-button")).toBeNull();
  });

  it("follows the numbers as the sync session tells them", () => {
    const fake = renderOnRoomScreen(stateOf(roomOf([DAY1])));
    const room = roomOf([DAY1]);
    fake.publish(
      stateOf({
        ...room,
        routes: {
          ...room.routes!,
          restoreCounts: { [DAY1]: { server: 2, device: 5 } },
        },
      }),
    );
    expect(dayGroup(DAY1)).toHaveTextContent("サーバー：2件／この端末：5件");
  });

  it("shows the day without numbers while the sync session tells none", () => {
    const room = roomOf([DAY1]);
    renderOnRoomScreen(
      stateOf({
        ...room,
        routes: { ...room.routes!, restoreCounts: undefined },
      }),
    );
    expect(dayGroup(DAY1)).toHaveTextContent(/^「1日目」/);
    expect(screen.queryByTestId("sharing-route-restore-counts")).toBeNull();
  });

  it("takes the server's route of the answered day, and goes on with the next day", async () => {
    const fake = renderOnRoomScreen(stateOf(roomOf([DAY1, DAY2])));
    fireEvent.click(answerButton(DAY1, ROUTE_RESTORE_SERVER_LABEL));
    expect(fake.answerRouteRestore).toHaveBeenCalledTimes(1);
    expect(fake.answerRouteRestore).toHaveBeenCalledWith(ROOM, DAY1, "server");

    // The other day is still asked about.
    fake.publish(stateOf(roomOf([DAY2])));
    await waitFor(() =>
      expect(result()).toHaveTextContent(`「1日目」：${ROUTE_RESTORED_TEXT}`),
    );
    expect(question()).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "「1日目」の回る順番" }),
    ).toBeNull();
    // The buttons of the answered day are gone: the keyboard goes on from
    // the first answer of the next day.
    expect(answerButton(DAY2, ROUTE_RESTORE_SERVER_LABEL)).toHaveFocus();

    fireEvent.click(answerButton(DAY2, ROUTE_RESTORE_DEVICE_LABEL));
    expect(fake.answerRouteRestore).toHaveBeenLastCalledWith(
      ROOM,
      DAY2,
      "device",
    );
    fake.publish(stateOf(roomOf()));
    await waitFor(() =>
      expect(result()).toHaveTextContent(
        "「2日目」：この端末の回る順番のままにしました。この並びを、サーバーへ送ります。",
      ),
    );
    expect(question()).toBeNull();
    // No day is left: the keyboard goes on from the result.
    expect(result()).toHaveFocus();
    expect(button()).toBeInTheDocument();
  });

  it("keeps the device's route and says that it is sent", async () => {
    const fake = renderOnRoomScreen(stateOf(roomOf([DAY1])));
    fireEvent.click(screen.getByTestId("sharing-route-restore-device"));
    expect(fake.answerRouteRestore).toHaveBeenCalledWith(ROOM, DAY1, "device");
    fake.publish(stateOf(roomOf()));
    await waitFor(() =>
      expect(result()).toHaveTextContent(
        "「1日目」：この端末の回る順番のままにしました。この並びを、サーバーへ送ります。",
      ),
    );
  });

  it("keeps asking when the routes could not be saved", async () => {
    const fake = renderOnRoomScreen(stateOf(roomOf([DAY1])));
    fake.answerRouteRestore.mockRejectedValueOnce(new Error("refused"));
    fireEvent.click(screen.getByTestId("sharing-route-restore-server"));
    await waitFor(() =>
      expect(result()).toHaveTextContent(
        "回る順番を、この端末へ保存できませんでした。もう一度試してください。",
      ),
    );
    expect(question()).toBeInTheDocument();
    expect(screen.getByTestId("sharing-route-restore-server")).toBeEnabled();
    expect(result()).toHaveFocus();
  });

  it("appears when the sync session finds a day that differs", () => {
    const fake = renderOnRoomScreen();
    expect(question()).toBeNull();
    fake.publish(stateOf(roomOf([DAY1])));
    expect(question()).toBeInTheDocument();
  });

  it("gives no violation to report", async () => {
    renderOnRoomScreen(stateOf(roomOf([DAY1, DAY2])));
    const found = await axe.run(document.body, {
      resultTypes: ["violations"],
      rules: { "color-contrast": { enabled: false } },
    });
    expect(
      found.violations
        .filter(({ impact }) =>
          ["moderate", "serious", "critical"].includes(impact ?? ""),
        )
        .map(({ id }) => id),
    ).toEqual([]);
  });
});

describe("in the panel of the sync state", () => {
  function renderPanel(initial: SharingSyncState) {
    const fake = fakeBridge(initial);
    render(
      <main>
        <StatusSlot name="header" />
        <SharingSyncIndicator
          link={{
            schemaVersion: 1,
            roomId: ROOM,
            eventName: EVENT,
            state: "linked",
            uid: "member",
            role: "member",
            linkedAt: 1,
            updatedAt: 1,
          }}
          client={{
            connection: "ready",
            auth: { status: "signed-in", uid: "member" },
            signInNotice: null,
            pendingInvite: null,
            inviteNotice: null,
          }}
          mode="edit"
          onOpenSharing={vi.fn()}
          bridge={fake.bridge}
        />
      </main>,
    );
    fireEvent.click(screen.getByTestId("sharing-sync-icon"));
    return fake;
  }

  it("shows the question where the event is on the screen", () => {
    const fake = renderPanel(stateOf(roomOf([DAY1])));
    const panel = screen.getByTestId("sharing-sync-panel");
    expect(screen.getByTestId("sharing-sync-icon")).toHaveAttribute(
      "data-sync-tone",
      "attention",
    );
    expect(screen.getByTestId("sharing-sync-status")).toHaveTextContent(
      "共有：回る順番を選択",
    );
    expect(
      within(panel).getByTestId("sharing-route-restore-question"),
    ).toHaveTextContent(ROUTE_RESTORE_QUESTION_TEXT);

    fireEvent.click(within(panel).getByTestId("sharing-route-restore-device"));
    expect(fake.answerRouteRestore).toHaveBeenCalledWith(ROOM, DAY1, "device");
  });

  it("offers no button there and takes no room while nothing is asked", () => {
    renderPanel(stateOf(roomOf()));
    expect(screen.queryByTestId("sharing-route-restore")).toBeNull();
    expect(screen.queryByText(ROUTE_RESTORE_BUTTON_LABEL)).toBeNull();
    expect(screen.getByTestId("sharing-sync-status")).toHaveTextContent(
      "共有：同期済み",
    );
  });
});

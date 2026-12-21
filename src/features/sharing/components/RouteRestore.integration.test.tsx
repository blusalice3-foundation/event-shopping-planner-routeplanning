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
  routes: { unsent: false, problem: null, watched: new Map(), restoreDays },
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
    (_roomId: string, _choice: RouteRestoreChoice): Promise<void> =>
      Promise.resolve(),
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
  it("names the days and offers the two answers, in place of the button", () => {
    renderOnRoomScreen(stateOf(roomOf([DAY1, DAY2])));
    expect(question()).toHaveTextContent(ROUTE_RESTORE_QUESTION_TEXT);
    expect(screen.getByTestId("sharing-route-restore-days")).toHaveTextContent(
      "並びが違う日：「1日目」「2日目」",
    );
    const group = screen.getByRole("group", { name: "回る順番の選択" });
    expect(
      within(group)
        .getAllByRole("button")
        .map((entry) => entry.textContent),
    ).toEqual([ROUTE_RESTORE_SERVER_LABEL, ROUTE_RESTORE_DEVICE_LABEL]);
    expect(screen.queryByTestId("sharing-route-restore-button")).toBeNull();
  });

  it("takes the server's routes with one answer for every day", async () => {
    const fake = renderOnRoomScreen(stateOf(roomOf([DAY1, DAY2])));
    fireEvent.click(screen.getByTestId("sharing-route-restore-server"));
    expect(fake.answerRouteRestore).toHaveBeenCalledTimes(1);
    expect(fake.answerRouteRestore).toHaveBeenCalledWith(ROOM, "server");

    fake.publish(stateOf(roomOf()));
    await waitFor(() =>
      expect(result()).toHaveTextContent(ROUTE_RESTORED_TEXT),
    );
    expect(question()).toBeNull();
    // The buttons of the question are gone: the keyboard goes on from the result.
    expect(result()).toHaveFocus();
    expect(button()).toBeInTheDocument();
  });

  it("keeps the device's routes and says that they are sent", async () => {
    const fake = renderOnRoomScreen(stateOf(roomOf([DAY1])));
    fireEvent.click(screen.getByTestId("sharing-route-restore-device"));
    expect(fake.answerRouteRestore).toHaveBeenCalledWith(ROOM, "device");
    fake.publish(stateOf(roomOf()));
    await waitFor(() =>
      expect(result()).toHaveTextContent(
        "この端末の回る順番のままにしました。この並びを、サーバーへ送ります。",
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
  });

  it("appears when the sync session finds a day that differs", () => {
    const fake = renderOnRoomScreen();
    expect(question()).toBeNull();
    fake.publish(stateOf(roomOf([DAY1])));
    expect(question()).toBeInTheDocument();
  });

  it("gives no violation to report", async () => {
    renderOnRoomScreen(stateOf(roomOf([DAY1])));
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
    expect(fake.answerRouteRestore).toHaveBeenCalledWith(ROOM, "device");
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

/**
 * The part of the panel of the sync state that tells about the maps, halls,
 * per-day settings and routes of a room (M4b): what is being sent or
 * received, what waits, and what could not be handled. The sync state is the
 * test's own, so every state can be put on the screen.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { idleSharingSyncBridge } from "../../../test/sharingFixtures";
import { StatusSlot } from "../../app-shell/statusSlots";
import type { SharingBridge } from "../bridge/sharingBridge";
import { MEMBER_COLORS, type MemberDocument } from "../domain/roomDocuments";
import {
  EMPTY_SYNC_STATE,
  type RoomMapShareView,
  type RoomRouteShareView,
  type RoomSyncView,
  type SharingSyncState,
} from "../domain/syncState";
import type { SharingClientState } from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord, SharingRole } from "../types";
import SharingSyncIndicator from "./SharingSyncIndicator";

const ROOM = "room-1";
const EVENT = "夏の即売会";

const UNSENT_MAPS =
  "未送信：地図、ブロック、ホール、日ごとの設定の変更が、まだ他の参加者へ届いていません。通信が戻ると送ります。";
const UNSENT_ROUTE =
  "未送信：あなたの回る順番の変更が、まだ他の参加者へ届いていません。";

const memberOf = (
  uid: string,
  nickname: string,
  index: number,
): MemberDocument => ({
  uid,
  nickname,
  color: MEMBER_COLORS[index % MEMBER_COLORS.length],
  role: index === 0 ? "host" : "member",
  joinedAt: 1,
  lastSeenAt: Date.now(),
  addedItemIds: [],
});

const mapsOf = (over: Partial<RoomMapShareView> = {}): RoomMapShareView => ({
  working: false,
  done: 0,
  total: 0,
  unsent: false,
  problems: [],
  settled: true,
  ...over,
});

const routesOf = (
  over: Partial<RoomRouteShareView> = {},
): RoomRouteShareView => ({
  unsent: false,
  problem: null,
  watched: new Map(),
  restoreDays: [],
  ...over,
});

/** A room that is up to date, as the device of `role` follows it. */
const roomOf = (
  role: SharingRole,
  over: Partial<RoomSyncView> = {},
): RoomSyncView => ({
  roomId: ROOM,
  eventName: EVENT,
  role,
  uid: role,
  phase: "live",
  stopCode: null,
  linkStop: null,
  pendingCount: 0,
  unknownCount: 0,
  isolatedCount: 0,
  quotaRetryAt: null,
  attention: [],
  members: [memberOf("host", "ほすと", 0), memberOf("member", "めんばー", 1)],
  marks: new Map(),
  lastConfirmedAt: null,
  ...over,
});

const stateOf = (...rooms: RoomSyncView[]): SharingSyncState => ({
  ...EMPTY_SYNC_STATE,
  rooms,
});

/** The sync members of the bridge, with a state the test publishes. */
function fakeSyncBridge(initial: SharingSyncState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const bridge = {
    ...idleSharingSyncBridge,
    getSyncState: () => state,
    subscribeSync(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as SharingBridge;
  return {
    bridge,
    publish(next: SharingSyncState) {
      state = next;
      act(() => {
        for (const listener of [...listeners]) listener();
      });
    },
  };
}

const linkOf = (role: SharingRole): RoomLinkRecord => ({
  schemaVersion: 1,
  roomId: ROOM,
  eventName: EVENT,
  state: "linked",
  uid: role,
  role,
  linkedAt: 1,
  updatedAt: 1,
});

const clientOf = (uid: string): SharingClientState => ({
  connection: "ready",
  auth: { status: "signed-in", uid },
  signInNotice: null,
  pendingInvite: null,
  inviteNotice: null,
});

/**
 * The icon of the event, over the room as `role` follows it, with its panel
 * open: the part about the maps and routes is in the panel.
 */
function renderStrip(role: SharingRole, over: Partial<RoomSyncView> = {}) {
  const fake = fakeSyncBridge(stateOf(roomOf(role, over)));
  // The header of the page has the place of the icon and is a landmark; here
  // `main` stands for it.
  render(
    <main>
      <StatusSlot name="header" />
      <SharingSyncIndicator
        link={linkOf(role)}
        client={clientOf(role)}
        mode="edit"
        onOpenSharing={vi.fn()}
        bridge={fake.bridge}
      />
    </main>,
  );
  fireEvent.click(screen.getByTestId("sharing-sync-icon"));
  return {
    /** The room changes, as when the sync session publishes a new state. */
    publish: (next: Partial<RoomSyncView>) =>
      fake.publish(stateOf(roomOf(role, next))),
    publishState: fake.publish,
  };
}

const icon = () => screen.getByTestId("sharing-sync-icon");
const panel = () => screen.getByTestId("sharing-sync-panel");
const mapStatus = () => within(panel()).getByTestId("sharing-map-status");
const queryMapStatus = () => screen.queryByTestId("sharing-map-status");
/** The line of what is being sent or received, and of what waits. */
const statusLine = (): HTMLElement => {
  const line = mapStatus().querySelector<HTMLElement>(":scope > p");
  if (!line) throw new Error("the part about the maps has no line");
  return line;
};
const queryStatusLine = () => mapStatus().querySelector(":scope > p");

// SHR-DEC-147：アプリは、画面が前面にある間だけ自分を知らせる。「開いていない」
// とは言わず、「画面を見ていない」と言う。
describe("the members of the panel", () => {
  it("says whether each member looked at the app's screen recently", () => {
    renderStrip("host", {
      members: [
        memberOf("host", "ほすと", 0),
        memberOf("member", "めんばー", 1),
        { ...memberOf("third", "さーど", 2), lastSeenAt: 1 },
      ],
    });
    const members = within(panel()).getByTestId("sharing-sync-members");
    const titles = Array.from(members.querySelectorAll("li")).map((entry) =>
      entry.getAttribute("title"),
    );
    expect(titles).toEqual([
      "自分（最近アプリの画面を見ています）",
      "めんばーさん（最近アプリの画面を見ています）",
      "さーどさん（しばらくアプリの画面を見ていません）",
    ]);
    expect(members).toHaveTextContent(
      "さーどさん（しばらくアプリの画面を見ていません）",
    );
  });
});

describe("maps being sent or received", () => {
  it("tells the host how many maps have been sent, of how many", () => {
    renderStrip("host", {
      maps: mapsOf({ working: true, done: 1, total: 3, settled: false }),
    });
    expect(statusLine()).toHaveTextContent(/^地図を送っています… 1 \/ 3枚$/);
  });

  it("tells a member how many maps have been received, and follows the count", () => {
    const { publish } = renderStrip("member", {
      maps: mapsOf({ working: true, done: 0, total: 2, settled: false }),
    });
    const line = statusLine();
    expect(line).toHaveTextContent(/^地図を受け取っています… 0 \/ 2枚$/);

    publish({
      maps: mapsOf({ working: true, done: 1, total: 2, settled: false }),
    });
    // The open panel follows the state, in the same line.
    expect(line).toBeInTheDocument();
    expect(line).toHaveTextContent(/^地図を受け取っています… 1 \/ 2枚$/);

    publish({ maps: mapsOf() });
    expect(queryMapStatus()).toBeNull();
  });

  it("leaves the count out while it is not known how many maps there are", () => {
    renderStrip("member", {
      maps: mapsOf({ working: true, done: 0, total: 0, settled: false }),
    });
    expect(statusLine()).toHaveTextContent(/^地図を受け取っています…$/);
  });
});

describe("changes that have not reached the others", () => {
  it("says that changes of maps and settings are not sent yet", () => {
    renderStrip("host", { maps: mapsOf({ unsent: true }) });
    expect(statusLine()).toHaveTextContent(UNSENT_MAPS);
    expect(mapStatus()).not.toHaveTextContent(UNSENT_ROUTE);
  });

  it("says that a change of the route is not sent yet", () => {
    renderStrip("member", { routes: routesOf({ unsent: true }) });
    expect(statusLine()).toHaveTextContent(UNSENT_ROUTE);
    expect(mapStatus()).not.toHaveTextContent("地図、ブロック、ホール");
  });

  it("says both when both wait", () => {
    renderStrip("host", {
      maps: mapsOf({ unsent: true }),
      routes: routesOf({ unsent: true }),
    });
    const line = statusLine();
    expect(line).toHaveTextContent(UNSENT_MAPS);
    expect(line).toHaveTextContent(UNSENT_ROUTE);
  });

  it("shows the sending in place of the waiting once the maps are being sent", () => {
    renderStrip("host", {
      maps: mapsOf({ working: true, done: 0, total: 1, unsent: true }),
      routes: routesOf({ unsent: true }),
    });
    const line = statusLine();
    expect(line).toHaveTextContent("地図を送っています… 0 / 1枚");
    expect(line).not.toHaveTextContent("地図、ブロック、ホール");
    // The route is another matter: it still waits.
    expect(line).toHaveTextContent(UNSENT_ROUTE);
  });
});

describe("what could not be sent or taken in", () => {
  const MAP_PROBLEMS = [
    "地図「1日目マップ」は共有していません（地図が大きすぎます）。",
    "地図「2日目マップ」を受け取れませんでした。",
  ];
  const ROUTE_PROBLEM = "回る順番を送れませんでした。";

  it("lists every problem of the maps and of the route", () => {
    renderStrip("host", {
      maps: mapsOf({ problems: MAP_PROBLEMS }),
      routes: routesOf({ problem: ROUTE_PROBLEM }),
    });
    const list = within(mapStatus()).getByRole("list", {
      name: "地図と回る順番の問題",
    });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((entry) => entry.textContent),
    ).toEqual([...MAP_PROBLEMS, ROUTE_PROBLEM].map((text) => `注意：${text}`));
    // Nothing is being sent and nothing waits: no line beside the list.
    expect(queryStatusLine()).toBeNull();
    // The icon and the heading of the panel say that something is wrong.
    expect(icon()).toHaveAttribute("data-sync-tone", "attention");
    expect(screen.getByTestId("sharing-sync-status")).toHaveTextContent(
      "共有：地図・回る順番を確認",
    );
  });

  it("lists the problem of the route alone", () => {
    renderStrip("member", { routes: routesOf({ problem: ROUTE_PROBLEM }) });
    expect(within(mapStatus()).getAllByRole("listitem")).toHaveLength(1);
    expect(mapStatus()).toHaveTextContent(`注意：${ROUTE_PROBLEM}`);
  });

  it("shows the problems together with what is being sent", () => {
    renderStrip("host", {
      maps: mapsOf({
        working: true,
        done: 1,
        total: 2,
        problems: [MAP_PROBLEMS[0]],
      }),
    });
    expect(statusLine()).toHaveTextContent("地図を送っています… 1 / 2枚");
    expect(within(mapStatus()).getByRole("listitem")).toHaveTextContent(
      MAP_PROBLEMS[0],
    );
  });
});

describe("while there is nothing to tell", () => {
  it("is not on the screen where the session shares no maps and routes", () => {
    renderStrip("member");
    expect(icon()).toHaveAttribute("data-sync-tone", "synced");
    expect(panel()).toHaveTextContent("共有：同期済み");
    expect(queryMapStatus()).toBeNull();
  });

  it("is not on the screen while maps and routes are in order", () => {
    renderStrip("host", {
      maps: mapsOf({ done: 2, total: 2 }),
      // A route that is followed is not a state to tell about here.
      routes: routesOf({ watched: new Map([["member", []]]) }),
    });
    expect(queryMapStatus()).toBeNull();
  });

  it("comes and goes with the state of the room", () => {
    const { publish, publishState } = renderStrip("host", { maps: mapsOf() });
    expect(queryMapStatus()).toBeNull();

    publish({ maps: mapsOf({ unsent: true }) });
    expect(mapStatus()).toHaveTextContent(UNSENT_MAPS);

    publish({ maps: mapsOf() });
    expect(queryMapStatus()).toBeNull();

    // The room is no longer followed: the panel says so, without this part.
    publish({ maps: mapsOf({ unsent: true }) });
    publishState(EMPTY_SYNC_STATE);
    expect(panel()).toHaveTextContent("共有：同期していません");
    expect(queryMapStatus()).toBeNull();
  });
});

// 状態は、色だけでなく文で伝える（狭い画面でも、色の見分けにくい人にも同じ内容）。
describe("how the state is told", () => {
  it("tells every state in words that stand in the page", () => {
    renderStrip("host", {
      maps: mapsOf({ unsent: true, problems: ["地図を送れませんでした。"] }),
      routes: routesOf({ unsent: true }),
    });
    const status = mapStatus();
    // The waiting changes start with the word for it …
    const line = statusLine();
    expect(line.textContent).toMatch(/^未送信：/);
    expect(line.textContent?.match(/未送信：/g)).toHaveLength(2);
    // … and a problem with the word for a caution, as text of its own.
    const [problem] = within(status).getAllByRole("listitem");
    const mark = within(problem).getByText("注意：");
    expect(mark.tagName).toBe("STRONG");
    expect(problem).toHaveTextContent("注意：地図を送れませんでした。");
    // No part of it is an image, a title or a hidden label only.
    expect(status.querySelector("img, svg, [title], [aria-hidden]")).toBeNull();
    expect(status).toBeVisible();
  });

  it("is not on the screen until the icon is pressed", () => {
    renderStrip("host", { maps: mapsOf({ unsent: true }) });
    expect(mapStatus()).toHaveTextContent(UNSENT_MAPS);
    fireEvent.click(screen.getByTestId("sharing-sync-close"));
    expect(queryMapStatus()).toBeNull();
    // The icon alone still tells that something waits, not that all is sent.
    expect(icon()).toHaveAttribute("data-sync-tone", "working");
    expect(icon()).toHaveAccessibleName("共有の状態：未送信あり");
  });

  it("gives a screen reader no violation to report in a state with everything", async () => {
    renderStrip("host", {
      maps: mapsOf({
        working: true,
        done: 1,
        total: 3,
        unsent: true,
        problems: ["地図「2日目マップ」は共有していません。"],
      }),
      routes: routesOf({
        unsent: true,
        problem: "回る順番を送れませんでした。",
      }),
    });
    expect(mapStatus()).toBeInTheDocument();
    const result = await axe.run(document.body, {
      resultTypes: ["violations"],
      rules: { "color-contrast": { enabled: false } },
    });
    expect(
      result.violations
        .filter(({ impact }) =>
          ["moderate", "serious", "critical"].includes(impact ?? ""),
        )
        .map(({ id, nodes }) => ({
          id,
          targets: nodes.map(({ target }) => target.join(" ")),
        })),
    ).toEqual([]);
  });
});

// 1番（2026-12-25。protocol 5.8）：host の別の端末が room の地図・ホール・日ごとの設定を
// 書き換えた後で、内容の違う端末を開いたとき。どちらを残すかを、同期のパネルで尋ねる。
describe("the question about the room's maps on a second device of the host", () => {
  const QUESTION = { maps: mapsOf({ unsent: true, overwriteQuestion: true }) };
  /** The panel of a host's device, with the spy that takes the answer. */
  function renderAsked(over: Partial<RoomSyncView> = QUESTION) {
    const fake = fakeSyncBridge(stateOf(roomOf("host", over)));
    const answerMapOverwrite = vi.fn();
    Object.assign(fake.bridge, { answerMapOverwrite });
    render(
      <main>
        <StatusSlot name="header" />
        <SharingSyncIndicator
          link={linkOf("host")}
          client={clientOf("host")}
          mode="edit"
          onOpenSharing={vi.fn()}
          bridge={fake.bridge}
        />
      </main>,
    );
    fireEvent.click(screen.getByTestId("sharing-sync-icon"));
    return {
      answerMapOverwrite,
      publish: (next: Partial<RoomSyncView>) =>
        fake.publish(stateOf(roomOf("host", next))),
    };
  }
  const question = () => within(panel()).getByTestId("sharing-map-overwrite");

  it("asks which state stays, and does not say that the change waits for the network", () => {
    renderAsked();
    expect(icon()).toHaveAccessibleName("共有の状態：地図の内容を選択");
    expect(question()).toHaveTextContent(
      "共有ルームの地図・ホール・日ごとの設定が、この端末の内容と違います",
    );
    expect(
      within(question()).getByRole("button", {
        name: "ルームの内容を受け取る",
      }),
    ).toBeEnabled();
    expect(
      within(question()).getByRole("button", {
        name: "この端末の内容で書き換える",
      }),
    ).toBeEnabled();
    expect(queryMapStatus()).toBeNull();
    // No live region in the panel of the sync state for it.
    expect(question().querySelector("[role=status], [aria-live]")).toBeNull();
  });

  it("hands the answer over, and says what follows once the question is gone", () => {
    const { answerMapOverwrite, publish } = renderAsked();
    fireEvent.click(
      within(question()).getByRole("button", {
        name: "ルームの内容を受け取る",
      }),
    );
    expect(answerMapOverwrite).toHaveBeenCalledExactlyOnceWith(ROOM, "server");

    publish({ maps: mapsOf({ working: true, total: 2 }) });
    const said = within(panel()).getByTestId("sharing-map-overwrite-answered");
    expect(said).toHaveTextContent(
      "ルームの地図・ホール・日ごとの設定を、この端末へ受け取ります。",
    );
    expect(said).toHaveFocus();
    expect(
      screen.queryByTestId("sharing-map-overwrite-question"),
    ).not.toBeInTheDocument();
  });

  it("hands over the choice of the device's own state", () => {
    const { answerMapOverwrite } = renderAsked();
    fireEvent.click(
      within(question()).getByRole("button", {
        name: "この端末の内容で書き換える",
      }),
    );
    expect(answerMapOverwrite).toHaveBeenCalledExactlyOnceWith(ROOM, "device");
  });

  it("shows nothing while nothing is asked", () => {
    renderAsked({ maps: mapsOf({ unsent: true }) });
    expect(screen.queryByTestId("sharing-map-overwrite")).toBeNull();
    expect(statusLine()).toHaveTextContent(UNSENT_MAPS);
  });

  it("has no accessibility violation of moderate impact or more", async () => {
    renderAsked();
    const result = await axe.run(document.body, {
      resultTypes: ["violations"],
      rules: { "color-contrast": { enabled: false } },
    });
    expect(
      result.violations
        .filter(({ impact }) =>
          ["moderate", "serious", "critical"].includes(impact ?? ""),
        )
        .map(({ id, nodes }) => ({
          id,
          targets: nodes.map(({ target }) => target.join(" ")),
        })),
    ).toEqual([]);
  });
});

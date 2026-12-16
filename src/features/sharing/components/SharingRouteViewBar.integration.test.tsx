/**
 * The choice of whose route the map shows (M4b): this device's own, or that
 * of another member of the room. The routes arrive through the sync state,
 * which is the test's own here; the bar turns a received route into what the
 * map screen draws.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import type { ExternalRouteView } from "../../../app/ports/RouteViewPort";
import { shoppingItem } from "../../../test/sharingFakes";
import { idleSharingSyncBridge } from "../../../test/sharingFixtures";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import { encodeHallGroup } from "../../consistency/domain/projection";
import type { SharingBridge } from "../bridge/sharingBridge";
import { MEMBER_COLORS, type MemberDocument } from "../domain/roomDocuments";
import {
  EMPTY_SYNC_STATE,
  type ReceivedRoute,
  type RoomSyncView,
  type SharingSyncState,
} from "../domain/syncState";
import SharingRouteViewBar, { ROUTE_VIEW_REFUSAL } from "./SharingRouteViewBar";

const ROOM = "room-1";
const EVENT = "夏の即売会";
const DAY1 = "1日目";
const DAY2 = "2日目";
const MAP = "1日目マップ";
const SELF = "me";

const ITEMS: ShoppingItem[] = [
  shoppingItem("a", { number: "01a" }),
  shoppingItem("b", { number: "02a" }),
  shoppingItem("c", { number: "02b" }),
  shoppingItem("d", { eventDate: DAY2, number: "01a" }),
  shoppingItem("e", { eventDate: DAY2, number: "02a" }),
];
const HALLS: Record<string, HallDefinition[]> = {
  [MAP]: [
    { id: "hall-east", name: "東", vertices: [] },
    { id: "hall-west", name: "西", vertices: [] },
  ],
};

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
  lastSeenAt: 1,
});
const ME = memberOf(SELF, "じぶん", 0);
const BEE = memberOf("uid-b", "びー", 1);
const CEE = memberOf("uid-c", "しー", 2);

const routeOf = (
  dayKey: string,
  itemIds: string[],
  over: Partial<ReceivedRoute> = {},
): ReceivedRoute => ({
  dayKey,
  itemIds,
  hallOrder: [],
  hallVisitLists: [],
  updatedAt: Date.UTC(2026, 11, 14, 3, 5),
  ...over,
});

/** The time of a route as the bar writes it (in the zone of the machine). */
const timeText = (time: number): string =>
  new Date(time).toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** The room as this device follows it, with the routes it has received. */
const roomOf = (
  members: readonly MemberDocument[],
  watched: ReadonlyMap<string, readonly ReceivedRoute[] | null> = new Map(),
): RoomSyncView => ({
  roomId: ROOM,
  eventName: EVENT,
  role: "host",
  uid: SELF,
  phase: "live",
  stopCode: null,
  linkStop: null,
  pendingCount: 0,
  unknownCount: 0,
  isolatedCount: 0,
  quotaRetryAt: null,
  attention: [],
  members,
  marks: new Map(),
  lastConfirmedAt: null,
  routes: { unsent: false, problem: null, watched },
});

/** The sync members of the bridge, with a state the test publishes. */
function fakeRouteBridge(room: RoomSyncView | null) {
  const stateOf = (view: RoomSyncView | null): SharingSyncState => ({
    ...EMPTY_SYNC_STATE,
    rooms: view ? [view] : [],
  });
  let state = stateOf(room);
  const listeners = new Set<() => void>();
  const watchRoutes =
    vi.fn<(roomId: string, memberUids: readonly string[]) => void>();
  const bridge = {
    ...idleSharingSyncBridge,
    getSyncState: () => state,
    subscribeSync(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watchRoutes,
  } as unknown as SharingBridge;
  return {
    bridge,
    watchRoutes,
    /** The room changes, as when the sync session publishes a new state. */
    publish(next: RoomSyncView | null) {
      state = stateOf(next);
      act(() => {
        for (const listener of [...listeners]) listener();
      });
    },
  };
}

interface BarOptions {
  room?: RoomSyncView | null;
  day?: string;
  mapData?: DayMapData | null;
}

function renderBar(options: BarOptions = {}) {
  const fake = fakeRouteBridge(
    options.room === undefined ? roomOf([ME, BEE, CEE]) : options.room,
  );
  const onChange = vi.fn<(view: ExternalRouteView | null) => void>();
  const bar = (day: string) => (
    // The page around the bar gives it a landmark; here `main` stands for it.
    <main>
      <SharingRouteViewBar
        roomId={ROOM}
        selfUid={SELF}
        eventName={EVENT}
        day={day}
        items={ITEMS}
        mapData={options.mapData ?? null}
        hallDefinitions={HALLS}
        onChange={onChange}
        bridge={fake.bridge}
      />
    </main>
  );
  const view = render(bar(options.day ?? DAY1));
  return {
    ...fake,
    onChange,
    unmount: view.unmount,
    /** The map screen shows another day. */
    showDay: (day: string) => view.rerender(bar(day)),
    /** The newest route the map screen was given. */
    shown: (): ExternalRouteView | null => {
      const last = onChange.mock.lastCall;
      if (!last) throw new Error("the map screen was told nothing");
      return last[0];
    },
  };
}

const bar = () => screen.getByTestId("sharing-route-view");
const select = () =>
  screen.getByTestId<HTMLSelectElement>("sharing-route-member");
const choose = (uid: string) =>
  fireEvent.change(select(), { target: { value: uid } });
const statusText = () => within(bar()).getByRole("status").textContent ?? "";

/** What the map screen draws when the member's route has nothing to show. */
const emptyView = (day = DAY1): ExternalRouteView => ({
  eventName: EVENT,
  day,
  executeItemIds: [],
  hallRouteSettings: { hallOrder: [], hallVisitLists: [] },
  refusal: ROUTE_VIEW_REFUSAL,
  list: closedList(),
});
/** The list of the member's visits, as the map screen is told while it is closed. */
const closedList = (nickname = "びー"): ExternalRouteView["list"] => ({
  heading: `${nickname}さんの回る順番（表示のみ）`,
  open: false,
  onOpenChange: expect.any(
    Function,
  ) as ExternalRouteView["list"]["onOpenChange"],
});

describe("with nobody else in the room", () => {
  it("shows nothing and leaves the map with the device's own route", () => {
    const { onChange, watchRoutes, publish } = renderBar({
      room: roomOf([ME]),
    });
    expect(screen.queryByTestId("sharing-route-view")).toBeNull();
    expect(screen.queryByTestId("sharing-route-member")).toBeNull();
    expect(onChange.mock.calls.every(([view]) => view === null)).toBe(true);
    expect(watchRoutes.mock.calls.every(([, uids]) => uids.length === 0)).toBe(
      true,
    );

    // A member joins: the choice is offered, on the device's own route.
    publish(roomOf([ME, BEE]));
    expect(bar()).toHaveAttribute("data-route-view", "self");
    expect(select()).toHaveValue("");
  });

  it("shows nothing while the room is not followed", () => {
    const { onChange } = renderBar({ room: null });
    expect(screen.queryByTestId("sharing-route-view")).toBeNull();
    expect(onChange.mock.calls.every(([view]) => view === null)).toBe(true);
  });
});

describe("the choice of a member", () => {
  it("offers oneself and every other member by nickname", () => {
    const { onChange } = renderBar();
    expect(screen.getByRole("combobox", { name: "回る順番を表示する人" })).toBe(
      select(),
    );
    expect(
      within(select())
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["自分", "びーさん", "しーさん"]);
    expect(select()).toHaveValue("");
    // The device's own route: nothing is said, and nothing is offered to undo.
    expect(bar()).toHaveAttribute("data-route-view", "self");
    expect(statusText()).toBe("");
    expect(screen.queryByTestId("sharing-route-self")).toBeNull();
    expect(onChange.mock.calls.every(([view]) => view === null)).toBe(true);
  });

  it("follows only the chosen member", () => {
    const { watchRoutes } = renderBar();
    choose(BEE.uid);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, [BEE.uid]);
    expect(select()).toHaveValue(BEE.uid);

    choose(CEE.uid);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, [CEE.uid]);
    // Never the account's own routes, and never two members at once.
    for (const [roomId, uids] of watchRoutes.mock.calls) {
      expect(roomId).toBe(ROOM);
      expect(uids.length).toBeLessThanOrEqual(1);
      expect(uids).not.toContain(SELF);
    }
  });

  // 受け取る前に、自分の回る順番を、その人のものとして表示しない。
  it("draws no route at all until the member's route has arrived", () => {
    const { publish, shown } = renderBar();
    choose(BEE.uid);
    expect(bar()).toHaveAttribute("data-route-view", "member");
    expect(statusText()).toBe(
      "【びーさんの回る順番を表示中。あなたの回る順番ではありません】びーさんの回る順番を受け取っています…",
    );
    expect(shown()).toEqual(emptyView());

    // The member is followed, and the server has not answered yet.
    publish(roomOf([ME, BEE, CEE], new Map([[BEE.uid, null]])));
    expect(statusText()).toContain("びーさんの回る順番を受け取っています…");
    expect(shown()).toEqual(emptyView());
  });

  it("says so when the member has shared no route for the day", () => {
    const { publish, shown } = renderBar();
    choose(BEE.uid);
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY2, ["d"])]]])),
    );
    expect(statusText()).toBe(
      "【びーさんの回る順番を表示中。あなたの回る順番ではありません】びーさんは、この日の回る順番をまだ共有していません。",
    );
    expect(shown()).toEqual(emptyView());
  });
});

describe("a received route", () => {
  const east = {
    hall: { kind: "map", mapKey: MAP, hallId: "hall-east" },
    priority: "none",
  } as const;
  const west = {
    hall: { kind: "map", mapKey: MAP, hallId: "hall-west" },
    priority: "priority",
  } as const;

  it("is drawn in the member's order, with whose it is and how old", () => {
    const route = routeOf(DAY1, ["c", "a", "b"], {
      hallOrder: [west, east],
      hallVisitLists: [{ group: east, itemIds: ["b", "a"] }],
    });
    const { publish, shown } = renderBar();
    choose(BEE.uid);
    publish(roomOf([ME, BEE, CEE], new Map([[BEE.uid, [route]]])));

    expect(shown()).toEqual({
      eventName: EVENT,
      day: DAY1,
      executeItemIds: ["c", "a", "b"],
      hallRouteSettings: {
        hallOrder: [encodeHallGroup(west), encodeHallGroup(east)],
        hallVisitLists: [
          { hallId: encodeHallGroup(east), itemIds: ["b", "a"] },
        ],
      },
      refusal: ROUTE_VIEW_REFUSAL,
      list: closedList(),
    });

    expect(bar()).toHaveAttribute("data-route-view", "member");
    const updated = timeText(route.updatedAt!);
    expect(updated).toMatch(/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}/);
    expect(statusText()).toBe(
      `【びーさんの回る順番を表示中。あなたの回る順番ではありません】3件。最後の更新 ${updated}（その後の変更が、まだ届いていないことがあります）。`,
    );
    // Whose route it is stands out as text, not as a colour.
    expect(
      within(bar()).getByText(/びー\s*さんの回る順番を表示中/).tagName,
    ).toBe("STRONG");
  });

  it("says that the time is not known while the server's time has not arrived", () => {
    const { publish } = renderBar();
    choose(BEE.uid);
    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([[BEE.uid, [routeOf(DAY1, ["a"], { updatedAt: null })]]]),
      ),
    );
    expect(statusText()).toContain(
      "1件。更新された時刻は分かりません（その後の変更が、まだ届いていないことがあります）。",
    );
  });

  it("follows the route as it changes", () => {
    const { publish, shown } = renderBar();
    choose(BEE.uid);
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, ["a"])]]])),
    );
    expect(shown()?.executeItemIds).toEqual(["a"]);

    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([[BEE.uid, [routeOf(DAY1, ["b", "a", "c"])]]]),
      ),
    );
    expect(shown()?.executeItemIds).toEqual(["b", "a", "c"]);
    expect(statusText()).toContain("3件。");
  });

  // この端末に無い品目は、件数を表示して、回る順番から外す。
  it("counts the items this device does not hold and leaves them out", () => {
    const { publish, shown } = renderBar();
    choose(BEE.uid);
    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([
          [
            BEE.uid,
            [
              routeOf(DAY1, ["c", "gone-1", "a", "gone-2"], {
                hallVisitLists: [{ group: east, itemIds: ["gone-1", "a"] }],
              }),
            ],
          ],
        ]),
      ),
    );
    expect(shown()?.executeItemIds).toEqual(["c", "a"]);
    expect(shown()?.hallRouteSettings.hallVisitLists).toEqual([
      { hallId: encodeHallGroup(east), itemIds: ["a"] },
    ]);
    expect(statusText()).toContain("2件。");
    expect(statusText()).toContain(
      "この端末で場所を決められない品目が2件あり、地図と一覧には出ていません。",
    );
  });

  it("says nothing of missing items while every item of the route is held", () => {
    const { publish } = renderBar();
    choose(BEE.uid);
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, ["a", "b"])]]])),
    );
    expect(statusText()).not.toContain("場所を決められない");
  });

  it("counts an item whose place the map of the day does not have", () => {
    const borders = { top: null, right: null, bottom: null, left: null };
    // One block "あ" with the numbers 1 and 2.
    const mapData: DayMapData = {
      maxRow: 4,
      maxCol: 4,
      cells: [1, 2, 3].map((col) => ({
        row: 2,
        col,
        value: col === 1 ? "入口" : col - 1,
        backgroundColor: null,
        borders,
      })),
      mergedCells: [],
      blocks: [
        {
          name: "あ",
          startRow: 2,
          startCol: 1,
          endRow: 2,
          endCol: 3,
          numberCells: [
            { row: 2, col: 2, value: 1 },
            { row: 2, col: 3, value: 2 },
          ],
        },
      ],
    };
    const fake = fakeRouteBridge(roomOf([ME, BEE]));
    const onChange = vi.fn<(view: ExternalRouteView | null) => void>();
    const elsewhere = shoppingItem("z", { block: "ん", number: "09a" });
    render(
      <SharingRouteViewBar
        roomId={ROOM}
        selfUid={SELF}
        eventName={EVENT}
        day={DAY1}
        items={[...ITEMS, elsewhere]}
        mapData={mapData}
        hallDefinitions={HALLS}
        onChange={onChange}
        bridge={fake.bridge}
      />,
    );
    choose(BEE.uid);
    fake.publish(
      roomOf(
        [ME, BEE],
        new Map([[BEE.uid, [routeOf(DAY1, ["a", "z", "gone"])]]]),
      ),
    );
    // "a" is on the map; "z" is held but has no place on it; "gone" is not held.
    expect(statusText()).toContain(
      "この端末で場所を決められない品目が2件あり、地図と一覧には出ていません。",
    );
    // Only what the device does not hold is taken out of the list.
    expect(onChange.mock.lastCall?.[0]?.executeItemIds).toEqual(["a", "z"]);
  });

  it("follows the route of the day on the screen", () => {
    const { publish, shown, showDay } = renderBar();
    choose(BEE.uid);
    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([
          [BEE.uid, [routeOf(DAY1, ["c", "a"]), routeOf(DAY2, ["e", "d"])]],
        ]),
      ),
    );
    expect(shown()).toMatchObject({ day: DAY1, executeItemIds: ["c", "a"] });

    showDay(DAY2);
    expect(shown()).toMatchObject({ day: DAY2, executeItemIds: ["e", "d"] });
    expect(select()).toHaveValue(BEE.uid);
    expect(bar()).toHaveAttribute("data-route-view", "member");

    // A day the member has shared nothing for: no route, not the other day's.
    showDay("3日目");
    expect(shown()).toEqual(emptyView("3日目"));
    expect(statusText()).toContain(
      "びーさんは、この日の回る順番をまだ共有していません。",
    );
  });
});

// 他の参加者の回る順番を、地図のほかに、一覧でも見られる（SHR-ROUTE-002）。一覧は地図の
// 画面が描く。帯は、開いているかどうかと見出しを渡す。
describe("the list of a member's visits", () => {
  const withRoute = () => {
    const rendered = renderBar();
    choose(BEE.uid);
    rendered.publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, ["c", "a"])]]])),
    );
    return rendered;
  };
  const listButton = () => screen.getByTestId("sharing-route-list");

  it("is offered only when a route of the member is shown", () => {
    const { publish } = renderBar();
    expect(screen.queryByTestId("sharing-route-list")).toBeNull();
    choose(BEE.uid);
    expect(screen.queryByTestId("sharing-route-list")).toBeNull();
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, ["c"])]]])),
    );
    expect(listButton()).toHaveTextContent("一覧で見る");
    expect(listButton()).toHaveAttribute("aria-expanded", "false");
  });

  it("opens and closes with its button, and says whose route it is", () => {
    const { shown } = withRoute();
    fireEvent.click(listButton());
    expect(shown()?.list).toMatchObject({
      heading: "びーさんの回る順番（表示のみ）",
      open: true,
    });
    expect(listButton()).toHaveTextContent("一覧を閉じる");
    expect(listButton()).toHaveAttribute("aria-expanded", "true");
    // The route itself is the same.
    expect(shown()).toMatchObject({ executeItemIds: ["c", "a"] });

    fireEvent.click(listButton());
    expect(shown()?.list.open).toBe(false);
  });

  it("is opened by the map screen, and gives the focus back when the list closes itself", () => {
    const { shown } = withRoute();
    act(() => shown()?.list.onOpenChange(true));
    expect(shown()?.list.open).toBe(true);
    expect(listButton()).toHaveAttribute("aria-expanded", "true");

    act(() => shown()?.list.onOpenChange(false));
    expect(shown()?.list.open).toBe(false);
    expect(listButton()).toHaveFocus();
  });

  it("closes when the choice goes back to one's own route", () => {
    const { shown, onChange } = withRoute();
    fireEvent.click(listButton());
    choose("");
    expect(onChange).toHaveBeenLastCalledWith(null);
    // Chosen again: the list does not come back open by itself.
    choose(BEE.uid);
    expect(shown()?.list.open).toBe(false);
  });

  it("names the member whose route is chosen", () => {
    const { publish, shown } = renderBar();
    choose(CEE.uid);
    publish(
      roomOf([ME, BEE, CEE], new Map([[CEE.uid, [routeOf(DAY1, ["a"])]]])),
    );
    expect(shown()?.list.heading).toBe("しーさんの回る順番（表示のみ）");
  });
});

describe("going back to one's own route", () => {
  const withRoute = () => {
    const rendered = renderBar();
    choose(BEE.uid);
    rendered.publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, ["c", "a"])]]])),
    );
    return rendered;
  };

  it("gives the map its own route back and stops following the member", () => {
    const { onChange, watchRoutes } = withRoute();
    const back = screen.getByTestId("sharing-route-self");
    expect(back).toHaveAccessibleName("自分の回る順番へ戻す");
    onChange.mockClear();
    watchRoutes.mockClear();

    fireEvent.click(back);
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    expect(bar()).toHaveAttribute("data-route-view", "self");
    expect(select()).toHaveValue("");
    expect(statusText()).toBe("");
    expect(screen.queryByTestId("sharing-route-self")).toBeNull();
  });

  // 「自分の回る順番へ戻す」をkeyboardで押すと、そのbuttonが画面から消える。focusは、
  // ページの先頭（body）へ落とさず、残るcontrol（表示する人の選択）へ移す。
  it("keeps the keyboard focus in the bar when the button that had it goes away", () => {
    withRoute();
    const back = screen.getByTestId("sharing-route-self");
    back.focus();
    expect(back).toHaveFocus();
    fireEvent.click(back);
    expect(screen.queryByTestId("sharing-route-self")).toBeNull();
    expect(select()).toHaveFocus();
  });

  it("moves the focus the same way when the chosen member leaves the room", () => {
    const { publish } = withRoute();
    const list = screen.getByTestId("sharing-route-list");
    list.focus();
    publish(roomOf([ME, CEE]));
    expect(screen.queryByTestId("sharing-route-list")).toBeNull();
    expect(select()).toHaveFocus();
  });

  it("leaves the focus alone when it is outside the bar", () => {
    withRoute();
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    fireEvent.click(screen.getByTestId("sharing-route-self"));
    expect(outside).toHaveFocus();
    outside.remove();
  });

  it("does the same when oneself is chosen in the list", () => {
    const { onChange, watchRoutes } = withRoute();
    choose("");
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    expect(bar()).toHaveAttribute("data-route-view", "self");
  });

  it("goes back by itself when the chosen member leaves the room", () => {
    const { onChange, watchRoutes, publish } = withRoute();
    publish(roomOf([ME, CEE]));
    expect(bar()).toHaveAttribute("data-route-view", "self");
    expect(select()).toHaveValue("");
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    expect(
      within(select())
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["自分", "しーさん"]);
  });

  it("stops following and gives the route back when the bar goes away", () => {
    const { onChange, watchRoutes, unmount } = withRoute();
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, [BEE.uid]);
    expect(onChange.mock.lastCall?.[0]).not.toBeNull();

    unmount();
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

// 読み上げに使われる名前・役割・構造を、axeの規則で検査する（中程度以上の違反が0件）。
describe("what a screen reader is given", () => {
  it("has no violation while a member's route is shown", async () => {
    const { publish } = renderBar();
    choose(BEE.uid);
    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([[BEE.uid, [routeOf(DAY1, ["c", "gone", "a"])]]]),
      ),
    );
    expect(bar()).toHaveAttribute("data-route-view", "member");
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

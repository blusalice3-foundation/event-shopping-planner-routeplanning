/**
 * The choice of whose route the map shows (M4b): this device's own, or that
 * of another member of the room, with one button that goes on to the next
 * person at each press. The routes arrive through the sync state, which is
 * the test's own here; the button turns a received route into what the map
 * screen draws.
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
import {
  MEMBER_COLOR_CLASSES,
  MEMBER_COLOR_HEX,
} from "../domain/memberDisplay";
import { MEMBER_COLORS, type MemberDocument } from "../domain/roomDocuments";
import {
  EMPTY_SYNC_STATE,
  type ReceivedRoute,
  type RoomSyncView,
  type SharingSyncState,
} from "../domain/syncState";
import SharingRouteViewButton, {
  ROUTE_VIEW_ALL_REFUSAL,
  ROUTE_VIEW_REFUSAL,
} from "./SharingRouteViewButton";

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
  addedItemIds: [],
});
const ME = memberOf(SELF, "じぶん", 0);
const BEE = memberOf("uid-b", "びー", 1);
const CEE = memberOf("uid-c", "しー", 2);
/** A nickname whose first character is two code units long (a pair). */
const FOX = memberOf("uid-d", "🦊きつね", 3);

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

/** The time of a route as the button writes it (in the zone of the machine). */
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
  routes: { unsent: false, problem: null, watched, restoreDays: [] },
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

interface ButtonOptions {
  room?: RoomSyncView | null;
  day?: string;
  mapData?: DayMapData | null;
  items?: readonly ShoppingItem[];
}

function renderButton(options: ButtonOptions = {}) {
  const fake = fakeRouteBridge(
    options.room === undefined ? roomOf([ME, BEE, CEE]) : options.room,
  );
  const onChange = vi.fn<(view: ExternalRouteView | null) => void>();
  const button = (day: string) => (
    // The map screen is a landmark of the page; here `main` stands for it.
    // The button draws itself into the corner of the screen, outside of it.
    <main>
      <SharingRouteViewButton
        roomId={ROOM}
        selfUid={SELF}
        eventName={EVENT}
        day={day}
        items={options.items ?? ITEMS}
        mapData={options.mapData ?? null}
        hallDefinitions={HALLS}
        onChange={onChange}
        bridge={fake.bridge}
      />
    </main>
  );
  const view = render(button(options.day ?? DAY1));
  return {
    ...fake,
    onChange,
    unmount: view.unmount,
    /** The map screen shows another day. */
    showDay: (day: string) => view.rerender(button(day)),
    /** The newest route the map screen was given. */
    shown: (): ExternalRouteView | null => {
      const last = onChange.mock.lastCall;
      if (!last) throw new Error("the map screen was told nothing");
      return last[0];
    },
  };
}

const corner = () => screen.getByTestId("sharing-route-view");
const queryCorner = () => screen.queryByTestId("sharing-route-view");
const toggle = () => within(corner()).getByTestId("sharing-route-toggle");
/** One press: on to the next person. */
const press = () => fireEvent.click(toggle());
/** The colour and the first character of the person whose route is shown. */
const chip = () => within(toggle()).getByTestId("sharing-route-chip");
/** What is known about the member's route, in short words (not drawn). */
const stateText = () => toggle().getAttribute("data-route-state");
/** The mark at the corner of the button: how many visits, or why none. */
const markText = () =>
  within(toggle()).getByTestId("sharing-route-state").textContent;
const queryMark = () => screen.queryByTestId("sharing-route-state");
const listButton = () => screen.getByTestId("sharing-route-list");
const queryListButton = () => screen.queryByTestId("sharing-route-list");

/**
 * What the button says of itself while `shown` is on the map. The button
 * draws no words: for a member, what is known about the route is said here.
 */
const nameOf = (shown: string, next: string, state = "受信中…"): string =>
  `回る順番を表示している人：${shown}${
    shown === "自分"
      ? ""
      : `（表示のみ・${state}。あなたの回る順番ではありません）`
  }。押すと、${next}へ切り替えます`;
/** The tooltip of the button: the same without the reminder. */
const titleOf = (shown: string, next: string, state = "受信中…"): string =>
  `回る順番を表示している人：${shown}${
    shown === "自分" ? "" : `（表示のみ・${state}）`
  }。押すと、${next}へ切り替えます`;
/** The classes of the colour a member has in the room. */
const colourOf = (member: MemberDocument): string[] =>
  MEMBER_COLOR_CLASSES[member.color].split(" ");
/** What is known about a received route, as the list of the visits says it. */
const noteOf = (count: number, updated: string, missing = ""): string =>
  `${count}件。${updated}（その後の変更が、まだ届いていないことがあります）。${missing}`;

/** The list of the member's visits, as the map screen is told while it is closed. */
type RouteList = NonNullable<ExternalRouteView["list"]>;
const closedList = (nickname = "びー", note?: string): RouteList => ({
  heading: `${nickname}さんの回る順番（表示のみ）`,
  ...(note === undefined ? {} : { note }),
  open: false,
  onOpenChange: expect.any(Function) as RouteList["onOpenChange"],
});
/** What the map screen draws when the member's route has nothing to show. */
// `ownerId` names whose route it is: the map leaves that member's marks out.
const emptyView = (day = DAY1, ownerId = BEE.uid): ExternalRouteView => ({
  eventName: EVENT,
  day,
  ownerId,
  executeItemIds: [],
  hallRouteSettings: { hallOrder: [], hallVisitLists: [] },
  refusal: ROUTE_VIEW_REFUSAL,
  list: closedList(),
});

describe("with nobody else in the room", () => {
  it("shows nothing and leaves the map with the device's own route", () => {
    const { onChange, watchRoutes, publish } = renderButton({
      room: roomOf([ME]),
    });
    expect(queryCorner()).toBeNull();
    expect(screen.queryByTestId("sharing-route-toggle")).toBeNull();
    expect(onChange.mock.calls.every(([view]) => view === null)).toBe(true);
    expect(watchRoutes.mock.calls.every(([, uids]) => uids.length === 0)).toBe(
      true,
    );

    // A member joins: the choice is offered, on the device's own route.
    publish(roomOf([ME, BEE]));
    expect(corner()).toHaveAttribute("data-route-view", "self");
    expect(toggle()).toHaveAccessibleName(nameOf("自分", "びーさん"));
  });

  it("shows nothing while the room is not followed", () => {
    const { onChange } = renderButton({ room: null });
    expect(queryCorner()).toBeNull();
    expect(onChange.mock.calls.every(([view]) => view === null)).toBe(true);
  });

  it("goes away again when the last other member leaves", () => {
    const { onChange, watchRoutes, publish } = renderButton({
      room: roomOf([ME, BEE]),
    });
    press();
    expect(corner()).toHaveAttribute("data-route-view", "member");
    publish(roomOf([ME]));
    expect(queryCorner()).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
  });
});

describe("the choice of a member", () => {
  it("is one button in the corner of the screen that says whose route is shown", () => {
    const { onChange } = renderButton();
    // Drawn by itself, not into the map screen around it.
    expect(corner().parentElement).toBe(document.body);
    expect(within(corner()).getAllByRole("button")).toEqual([toggle()]);
    // No list to choose from, and no button of its own to go back.
    expect(screen.queryByRole("combobox")).toBeNull();
    // The device's own route: nothing more is said, and no route is given.
    expect(corner()).toHaveAttribute("data-route-view", "self");
    expect(corner()).not.toHaveAttribute("data-route-member");
    expect(toggle()).toHaveTextContent(/^自$/);
    expect(toggle()).toHaveAccessibleName(nameOf("自分", "びーさん"));
    expect(toggle()).not.toHaveClass("border-dashed");
    expect(toggle()).not.toHaveAttribute("data-route-state");
    expect(queryMark()).toBeNull();
    expect(queryListButton()).toBeNull();
    expect(onChange.mock.calls.every(([view]) => view === null)).toBe(true);
  });

  it("goes from oneself through every other member in the order of the room, and back", () => {
    const { onChange } = renderButton();

    press();
    expect(corner()).toHaveAttribute("data-route-view", "member");
    expect(corner()).toHaveAttribute("data-route-member", BEE.uid);
    expect(chip()).toHaveTextContent(/^び$/);
    expect(toggle()).toHaveAccessibleName(nameOf("びーさん", "しーさん"));
    // Whose route it is stands out as a character, a dashed frame and a mark
    // at the corner, not as a colour alone.
    expect(toggle()).toHaveClass("border-dashed");
    expect(stateText()).toBe("受信中…");
    expect(queryMark()).not.toBeNull();
    expect(onChange.mock.lastCall?.[0]?.list?.heading).toBe(
      "びーさんの回る順番（表示のみ）",
    );

    press();
    expect(corner()).toHaveAttribute("data-route-member", CEE.uid);
    expect(chip()).toHaveTextContent(/^し$/);
    expect(toggle()).toHaveAccessibleName(nameOf("しーさん", "全員"));
    expect(toggle()).toHaveClass("border-dashed");

    // After the last member: everyone at once, and then oneself again.
    press();
    expect(corner()).toHaveAttribute("data-route-view", "all");
    expect(corner()).not.toHaveAttribute("data-route-member");

    press();
    expect(corner()).toHaveAttribute("data-route-view", "self");
    expect(corner()).not.toHaveAttribute("data-route-member");
    expect(toggle()).toHaveTextContent(/^自$/);
    expect(toggle()).toHaveAccessibleName(nameOf("自分", "びーさん"));
    expect(toggle()).not.toHaveClass("border-dashed");
    expect(toggle()).not.toHaveAttribute("data-route-state");
    expect(queryMark()).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith(null);

    // Round again.
    press();
    expect(corner()).toHaveAttribute("data-route-member", BEE.uid);
  });

  it("follows the order of the room as members join", () => {
    const { publish } = renderButton({ room: roomOf([ME, CEE]) });
    expect(toggle()).toHaveAccessibleName(nameOf("自分", "しーさん"));
    press();
    expect(toggle()).toHaveAccessibleName(nameOf("しーさん", "全員"));

    // Another member joins behind the one on the screen.
    publish(roomOf([ME, CEE, BEE]));
    expect(corner()).toHaveAttribute("data-route-member", CEE.uid);
    expect(toggle()).toHaveAccessibleName(nameOf("しーさん", "びーさん"));
    press();
    expect(corner()).toHaveAttribute("data-route-member", BEE.uid);
    expect(toggle()).toHaveAccessibleName(nameOf("びーさん", "全員"));
  });

  it("follows only the members whose routes are on the screen", () => {
    const { watchRoutes } = renderButton();
    press();
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, [BEE.uid]);

    press();
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, [CEE.uid]);
    // One member at a time, until everyone is chosen.
    for (const [, uids] of watchRoutes.mock.calls)
      expect(uids.length).toBeLessThanOrEqual(1);

    // Everyone: all the other members, in the order of the room.
    press();
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, [BEE.uid, CEE.uid]);

    press();
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    // Never the account's own routes.
    for (const [roomId, uids] of watchRoutes.mock.calls) {
      expect(roomId).toBe(ROOM);
      expect(uids).not.toContain(SELF);
    }
  });

  // 受け取る前に、自分の回る順番を、その人のものとして表示しない。
  it("draws no route at all until the member's route has arrived", () => {
    const { publish, shown } = renderButton();
    press();
    expect(corner()).toHaveAttribute("data-route-view", "member");
    expect(stateText()).toBe("受信中…");
    expect(shown()).toEqual(emptyView());
    expect(shown()?.list?.note).toBeUndefined();
    expect(queryListButton()).toBeNull();

    // The member is followed, and the server has not answered yet.
    publish(roomOf([ME, BEE, CEE], new Map([[BEE.uid, null]])));
    expect(stateText()).toBe("受信中…");
    expect(shown()).toEqual(emptyView());
  });

  it("says so when the member has shared no route for the day", () => {
    const { publish, shown } = renderButton();
    press();
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY2, ["d"])]]])),
    );
    expect(stateText()).toBe("この日は未共有");
    expect(shown()).toEqual(emptyView());
    expect(shown()?.list?.note).toBeUndefined();
    expect(queryListButton()).toBeNull();
  });
});

// 2026-12-16：ボタンは小さくする。名前は書かず、その人の色と、名前の最初の1文字だけを
// 描く。名前と状態は、ボタンの名前（aria-label）と title へ入れる。
describe("what the button draws", () => {
  it("draws oneself as the character for it, in one's own colour, with no name", () => {
    renderButton();
    expect(chip()).toHaveTextContent(/^自$/);
    expect(chip()).toHaveClass(...colourOf(ME));
    expect(chip()).toHaveAttribute("aria-hidden", "true");
    // Nothing but the chip: no name, no mark, no frame of a member.
    expect(toggle().textContent).toBe("自");
    expect(toggle()).not.toHaveTextContent("自分");
    expect(toggle()).not.toHaveTextContent("じぶん");
    expect(queryMark()).toBeNull();
    expect(toggle()).not.toHaveAttribute("data-route-state");
    expect(toggle()).not.toHaveClass("border-dashed");
    // Round, and large enough to press.
    expect(toggle()).toHaveClass("h-11", "w-11", "rounded-full");
    // The words are in the name of the button and in its tooltip.
    expect(toggle()).toHaveAccessibleName(
      "回る順番を表示している人：自分。押すと、びーさんへ切り替えます",
    );
    expect(toggle()).toHaveAttribute("title", titleOf("自分", "びーさん"));
  });

  it("draws each member as the first character of the nickname, in that member's colour", () => {
    renderButton({ room: roomOf([ME, BEE, CEE, FOX]) });
    const own = colourOf(ME);

    press();
    expect(chip()).toHaveTextContent(/^び$/);
    expect(chip()).toHaveClass(...colourOf(BEE));
    expect(chip()).not.toHaveClass(own[0]);
    expect(chip()).toHaveAttribute("aria-hidden", "true");
    // The chip and the mark at the corner, and no name.
    expect(toggle().textContent).toBe("び…");
    expect(toggle()).not.toHaveTextContent("びー");
    expect(toggle()).toHaveClass("border-dashed");
    expect(toggle()).toHaveClass("h-11", "w-11", "rounded-full");

    press();
    expect(chip()).toHaveTextContent(/^し$/);
    expect(chip()).toHaveClass(...colourOf(CEE));
    expect(chip()).not.toHaveClass(colourOf(BEE)[0]);
    expect(toggle().textContent).toBe("し…");
    expect(toggle()).toHaveClass("border-dashed");

    // A first character of two code units is drawn whole, not as half a pair.
    press();
    expect(corner()).toHaveAttribute("data-route-member", FOX.uid);
    expect(chip().textContent).toBe("🦊");
    expect(chip().textContent).toHaveLength(2);
    expect(chip()).toHaveClass(...colourOf(FOX));
    expect(chip()).not.toHaveClass(colourOf(CEE)[0]);
    expect(toggle().textContent).toBe("🦊…");
    expect(toggle()).toHaveAccessibleName(nameOf("🦊きつねさん", "全員"));

    // Everyone: a character of its own, in no member's colour.
    press();
    expect(chip()).toHaveTextContent(/^全$/);
    for (const member of [ME, BEE, CEE, FOX])
      expect(chip()).not.toHaveClass(colourOf(member)[0]);
    expect(toggle()).toHaveClass("border-dashed");

    press();
    expect(chip()).toHaveTextContent(/^自$/);
    expect(chip()).toHaveClass(...own);
    expect(toggle()).not.toHaveClass("border-dashed");
    // The four colours on the way round were four different ones.
    expect(
      new Set([ME, BEE, CEE, FOX].map((member) => colourOf(member)[0])).size,
    ).toBe(4);
  });

  it("draws oneself in a plain colour while one's own member record has not arrived", () => {
    renderButton({ room: roomOf([BEE, CEE]) });
    expect(chip()).toHaveTextContent(/^自$/);
    expect(chip()).toHaveClass("bg-slate-200", "text-slate-900");
    expect(toggle()).toHaveAccessibleName(nameOf("自分", "びーさん"));
  });

  it("says the state of a member's route in the name of the button, and marks it at the corner", () => {
    const { publish } = renderButton();
    const mark = () => within(toggle()).getByTestId("sharing-route-state");

    // Chosen, and nothing has arrived yet.
    press();
    expect(stateText()).toBe("受信中…");
    expect(markText()).toBe("…");
    expect(mark()).toHaveAttribute("aria-hidden", "true");
    expect(toggle()).toHaveAccessibleName(
      "回る順番を表示している人：びーさん（表示のみ・受信中…。あなたの回る順番ではありません）。押すと、しーさんへ切り替えます",
    );
    expect(toggle()).toHaveAttribute(
      "title",
      "回る順番を表示している人：びーさん（表示のみ・受信中…）。押すと、しーさんへ切り替えます",
    );
    publish(roomOf([ME, BEE, CEE], new Map([[BEE.uid, null]])));
    expect(stateText()).toBe("受信中…");
    expect(markText()).toBe("…");

    // The member shares routes, but none for the day on the screen.
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY2, ["d"])]]])),
    );
    expect(stateText()).toBe("この日は未共有");
    expect(markText()).toBe("－");
    expect(toggle().textContent).toBe("び－");
    expect(toggle()).toHaveAccessibleName(
      "回る順番を表示している人：びーさん（表示のみ・この日は未共有。あなたの回る順番ではありません）。押すと、しーさんへ切り替えます",
    );
    expect(toggle()).toHaveAttribute(
      "title",
      titleOf("びーさん", "しーさん", "この日は未共有"),
    );
    // No route at all for the member reads the same.
    publish(roomOf([ME, BEE, CEE], new Map([[BEE.uid, []]])));
    expect(stateText()).toBe("この日は未共有");
    expect(markText()).toBe("－");

    // A route for the day: the number of its visits.
    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([[BEE.uid, [routeOf(DAY1, ["c", "a", "b"])]]]),
      ),
    );
    expect(stateText()).toBe("3件");
    expect(markText()).toBe("3");
    expect(toggle().textContent).toBe("び3");
    expect(toggle()).toHaveAccessibleName(
      "回る順番を表示している人：びーさん（表示のみ・3件。あなたの回る順番ではありません）。押すと、しーさんへ切り替えます",
    );
    expect(toggle()).toHaveAttribute(
      "title",
      titleOf("びーさん", "しーさん", "3件"),
    );
    // A route with no visit is a route: its number is 0.
    publish(roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, [])]]])));
    expect(stateText()).toBe("0件");
    expect(markText()).toBe("0");

    // Back at oneself (past the other member and everyone) there is no state
    // and no mark.
    press();
    press();
    press();
    expect(toggle()).not.toHaveAttribute("data-route-state");
    expect(queryMark()).toBeNull();
    expect(toggle().textContent).toBe("自");
  });

  it("shortens the mark above 99 visits, and says the whole number in the name", () => {
    const many = Array.from({ length: 100 }, (_, index) =>
      shoppingItem(`n${index}`, { eventDate: DAY1 }),
    );
    const ids = many.map((item) => item.id);
    const { publish, shown } = renderButton({
      room: roomOf([ME, BEE]),
      items: many,
    });
    press();

    publish(
      roomOf(
        [ME, BEE],
        new Map([[BEE.uid, [routeOf(DAY1, ids.slice(0, 99))]]]),
      ),
    );
    expect(shown()?.executeItemIds).toHaveLength(99);
    expect(markText()).toBe("99");
    expect(stateText()).toBe("99件");

    publish(roomOf([ME, BEE], new Map([[BEE.uid, [routeOf(DAY1, ids)]]])));
    expect(shown()?.executeItemIds).toHaveLength(100);
    expect(markText()).toBe("99+");
    expect(toggle().textContent).toBe("び99+");
    expect(stateText()).toBe("100件");
    expect(toggle()).toHaveAccessibleName(nameOf("びーさん", "全員", "100件"));
    expect(shown()?.list?.note).toMatch(/^100件。/);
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
    const { publish, shown } = renderButton();
    press();
    publish(roomOf([ME, BEE, CEE], new Map([[BEE.uid, [route]]])));

    const updated = timeText(route.updatedAt!);
    expect(updated).toMatch(/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}/);
    // The button says it in short; the list of the visits is given the rest.
    expect(shown()).toEqual({
      eventName: EVENT,
      day: DAY1,
      ownerId: BEE.uid,
      executeItemIds: ["c", "a", "b"],
      hallRouteSettings: {
        hallOrder: [encodeHallGroup(west), encodeHallGroup(east)],
        hallVisitLists: [
          { hallId: encodeHallGroup(east), itemIds: ["b", "a"] },
        ],
      },
      refusal: ROUTE_VIEW_REFUSAL,
      list: closedList("びー", noteOf(3, `最後の更新 ${updated}`)),
    });

    expect(corner()).toHaveAttribute("data-route-view", "member");
    expect(stateText()).toBe("3件");
    expect(markText()).toBe("3");
    // Whose route it is and that it is only shown: in the name of the
    // button, with a character and a dashed frame on it, not as a colour.
    expect(toggle()).toHaveAccessibleName(
      nameOf("びーさん", "しーさん", "3件"),
    );
    expect(chip()).toHaveTextContent(/^び$/);
    expect(toggle()).toHaveClass("border-dashed");
    // The long explanation is not in the corner of the screen.
    expect(corner()).not.toHaveTextContent("最後の更新");
    expect(corner()).not.toHaveTextContent("びー");
  });

  it("tells how to go back in the words shown when a change is refused", () => {
    const { shown } = renderButton();
    press();
    expect(shown()?.refusal).toBe(ROUTE_VIEW_REFUSAL);
    expect(ROUTE_VIEW_REFUSAL).toContain(
      "ほかの人の回る順番を表示している間は、実行リストと回る順番を変更できません。",
    );
    // The way back is the button in the corner, not a button of its own.
    expect(ROUTE_VIEW_REFUSAL).toContain("地図の右下のボタン");
  });

  it("says that the time is not known while the server's time has not arrived", () => {
    const { publish, shown } = renderButton();
    press();
    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([[BEE.uid, [routeOf(DAY1, ["a"], { updatedAt: null })]]]),
      ),
    );
    expect(shown()?.list?.note).toBe(noteOf(1, "更新された時刻は分かりません"));
    expect(stateText()).toBe("1件");
  });

  it("follows the route as it changes", () => {
    const { publish, shown } = renderButton();
    press();
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, ["a"])]]])),
    );
    expect(shown()?.executeItemIds).toEqual(["a"]);
    expect(stateText()).toBe("1件");

    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([[BEE.uid, [routeOf(DAY1, ["b", "a", "c"])]]]),
      ),
    );
    expect(shown()?.executeItemIds).toEqual(["b", "a", "c"]);
    expect(stateText()).toBe("3件");
    expect(shown()?.list?.note).toMatch(/^3件。/);
  });

  // この端末に無い品目は、件数を表示して、回る順番から外す。
  it("counts the items this device does not hold and leaves them out", () => {
    const { publish, shown } = renderButton();
    press();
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
    expect(stateText()).toBe("2件");
    expect(shown()?.list?.note).toMatch(/^2件。/);
    expect(shown()?.list?.note).toContain(
      "この端末で場所を決められないアイテムが2件あり、地図と一覧には出ていません。",
    );
  });

  // SHR-TAKE-019: 引き継がれた分は、中断した人の線と一覧から除く。
  it("leaves out what another member took over from the member, and says how many", () => {
    const watched = new Map([
      [
        BEE.uid,
        [
          routeOf(DAY1, ["c", "a", "b"], {
            hallVisitLists: [{ group: east, itemIds: ["b", "a"] }],
          }),
        ],
      ],
    ]);
    const taken = (
      takenOver: ReadonlyMap<string, ReadonlySet<string>>,
    ): RoomSyncView => ({
      ...roomOf([ME, BEE, CEE], watched),
      handoffs: {
        source: "live",
        asOf: null,
        incoming: [],
        outgoing: [],
        entrusted: [],
        leaving: new Set(),
        openByItem: new Map(),
        acceptedByItem: new Map(),
        paused: [],
        takenOver,
        unanswered: [],
        dropped: [],
        setAside: [],
        activity: {},
        people: new Map(),
        refused: { handoff_already_settled: 0, handoff_target_gone: 0 },
      },
    });
    const { publish, shown } = renderButton();
    press();
    // What was taken over from someone else does not touch this line.
    publish(taken(new Map([[CEE.uid, new Set(["a"])]])));
    expect(shown()?.executeItemIds).toEqual(["c", "a", "b"]);
    expect(shown()?.list?.note).not.toContain("引き継いだ");

    publish(taken(new Map([[BEE.uid, new Set(["a"])]])));
    expect(shown()?.executeItemIds).toEqual(["c", "b"]);
    expect(shown()?.hallRouteSettings.hallVisitLists).toEqual([
      { hallId: encodeHallGroup(east), itemIds: ["b"] },
    ]);
    expect(stateText()).toBe("2件");
    expect(shown()?.list?.note).toMatch(/^2件。/);
    expect(shown()?.list?.note).toContain(
      "ほかのメンバーが引き継いだ1件は、出していません。",
    );
    expect(shown()?.list?.note).not.toContain("場所を決められない");

    // Given back (or dealt with): the item is on the line again.
    publish(taken(new Map()));
    expect(shown()?.executeItemIds).toEqual(["c", "a", "b"]);
  });

  it("says nothing of missing items while every item of the route is held", () => {
    const { publish, shown } = renderButton();
    press();
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, ["a", "b"])]]])),
    );
    expect(shown()?.list?.note).toMatch(/^2件。/);
    expect(shown()?.list?.note).not.toContain("場所を決められない");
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
    const elsewhere = shoppingItem("z", { block: "ん", number: "09a" });
    const { publish, shown } = renderButton({
      room: roomOf([ME, BEE]),
      items: [...ITEMS, elsewhere],
      mapData,
    });
    press();
    publish(
      roomOf(
        [ME, BEE],
        new Map([[BEE.uid, [routeOf(DAY1, ["a", "z", "gone"])]]]),
      ),
    );
    // "a" is on the map; "z" is held but has no place on it; "gone" is not held.
    expect(shown()?.list?.note).toContain(
      "この端末で場所を決められないアイテムが2件あり、地図と一覧には出ていません。",
    );
    // Only what the device does not hold is taken out of the list.
    expect(shown()?.executeItemIds).toEqual(["a", "z"]);
    expect(stateText()).toBe("2件");
  });

  it("follows the route of the day on the screen", () => {
    const { publish, shown, showDay } = renderButton();
    press();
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
    expect(corner()).toHaveAttribute("data-route-view", "member");
    expect(corner()).toHaveAttribute("data-route-member", BEE.uid);
    expect(stateText()).toBe("2件");

    // A day the member has shared nothing for: no route, not the other day's.
    showDay("3日目");
    expect(shown()).toEqual(emptyView("3日目"));
    expect(stateText()).toBe("この日は未共有");
  });
});

// 他の参加者の回る順番を、地図のほかに、一覧でも見られる（SHR-ROUTE-002）。一覧は地図の
// 画面が描く。ボタンは、開いているかどうか、見出し、説明を渡す。
describe("the list of a member's visits", () => {
  const withRoute = (members: readonly MemberDocument[] = [ME, BEE, CEE]) => {
    const rendered = renderButton({ room: roomOf(members) });
    press();
    rendered.publish(
      roomOf(members, new Map([[BEE.uid, [routeOf(DAY1, ["c", "a"])]]])),
    );
    return rendered;
  };

  it("is offered only when a route of the member is shown", () => {
    const { publish, showDay } = renderButton();
    expect(queryListButton()).toBeNull();
    press();
    expect(queryListButton()).toBeNull();
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, ["c"])]]])),
    );
    expect(listButton()).toHaveTextContent(/^一覧$/);
    expect(listButton()).toHaveAttribute("aria-expanded", "false");
    expect(within(corner()).getAllByRole("button")).toEqual([
      listButton(),
      toggle(),
    ]);

    // A day without a route of the member has no list either.
    showDay(DAY2);
    expect(queryListButton()).toBeNull();
  });

  it("opens and closes with its button, and says whose route it is", () => {
    const { shown } = withRoute();
    fireEvent.click(listButton());
    expect(shown()?.list).toMatchObject({
      heading: "びーさんの回る順番（表示のみ）",
      note: expect.stringMatching(/^2件。最後の更新 /) as string,
      open: true,
    });
    expect(listButton()).toHaveTextContent(/^一覧を閉じる$/);
    expect(listButton()).toHaveAttribute("aria-expanded", "true");
    // The route itself is the same.
    expect(shown()).toMatchObject({ executeItemIds: ["c", "a"] });

    fireEvent.click(listButton());
    expect(shown()?.list?.open).toBe(false);
    expect(listButton()).toHaveTextContent(/^一覧$/);
  });

  it("is opened by the map screen, and gives the focus back when the list closes itself", () => {
    const { shown } = withRoute();
    act(() => shown()?.list?.onOpenChange(true));
    expect(shown()?.list?.open).toBe(true);
    expect(listButton()).toHaveAttribute("aria-expanded", "true");

    act(() => shown()?.list?.onOpenChange(false));
    expect(shown()?.list?.open).toBe(false);
    expect(listButton()).toHaveFocus();
  });

  it("gives the focus to the button that stays when the list closes itself without its own button", () => {
    const { shown, showDay } = withRoute();
    act(() => shown()?.list?.onOpenChange(true));
    // The day changes to one without a route: the button of the list is gone.
    showDay(DAY2);
    expect(queryListButton()).toBeNull();
    act(() => shown()?.list?.onOpenChange(false));
    expect(toggle()).toHaveFocus();
  });

  it("closes when the choice goes back to one's own route", () => {
    const { shown, onChange } = withRoute([ME, BEE]);
    fireEvent.click(listButton());
    expect(shown()?.list?.open).toBe(true);
    // On to everyone: no list of one member, and no button for it.
    press();
    expect(corner()).toHaveAttribute("data-route-view", "all");
    expect(shown()?.list).toBeNull();
    expect(queryListButton()).toBeNull();
    press();
    expect(onChange).toHaveBeenLastCalledWith(null);
    // Chosen again: the list does not come back open by itself.
    press();
    expect(corner()).toHaveAttribute("data-route-member", BEE.uid);
    expect(shown()?.list?.open).toBe(false);
    expect(listButton()).toHaveAttribute("aria-expanded", "false");
  });

  it("names the member whose route is chosen", () => {
    const { publish, shown } = renderButton();
    press();
    press();
    publish(
      roomOf([ME, BEE, CEE], new Map([[CEE.uid, [routeOf(DAY1, ["a"])]]])),
    );
    expect(shown()?.list?.heading).toBe("しーさんの回る順番（表示のみ）");
    expect(stateText()).toBe("1件");
  });
});

describe("going back to one's own route", () => {
  const withRoute = (members: readonly MemberDocument[] = [ME, BEE]) => {
    const rendered = renderButton({ room: roomOf(members) });
    press();
    rendered.publish(
      roomOf(members, new Map([[BEE.uid, [routeOf(DAY1, ["c", "a"])]]])),
    );
    return rendered;
  };

  it("gives the map its own route back and stops following the member", () => {
    const { onChange, watchRoutes } = withRoute();
    expect(toggle()).toHaveAccessibleName(nameOf("びーさん", "全員", "2件"));
    onChange.mockClear();
    watchRoutes.mockClear();

    // Past everyone, back to oneself.
    press();
    press();
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    expect(corner()).toHaveAttribute("data-route-view", "self");
    expect(corner()).not.toHaveAttribute("data-route-member");
    expect(toggle()).not.toHaveClass("border-dashed");
    expect(queryMark()).toBeNull();
    expect(queryListButton()).toBeNull();
  });

  it("passes the last member of the round before it is back at oneself", () => {
    const { onChange, watchRoutes } = withRoute([ME, BEE, CEE]);
    press();
    expect(corner()).toHaveAttribute("data-route-member", CEE.uid);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, [CEE.uid]);
    // Nothing of the member before is shown under the next one's name.
    expect(onChange.mock.lastCall?.[0]).toEqual({
      ...emptyView(DAY1, CEE.uid),
      list: closedList("しー"),
    });
    expect(queryListButton()).toBeNull();

    press();
    expect(corner()).toHaveAttribute("data-route-view", "all");
    press();
    expect(corner()).toHaveAttribute("data-route-view", "self");
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
  });

  // 一覧のbuttonは、ほかの人の回る順番が表示されている間だけある。keyboardのfocusが
  // 乗ったまま画面から消えるときは、ページの先頭（body）へ落とさず、残るbuttonへ移す。
  it("keeps the keyboard focus in the corner when the button that had it goes away", () => {
    const { publish } = withRoute();
    listButton().focus();
    expect(listButton()).toHaveFocus();
    // The member's route for the day is gone: only another day's is left.
    publish(roomOf([ME, BEE], new Map([[BEE.uid, [routeOf(DAY2, ["d"])]]])));
    expect(queryListButton()).toBeNull();
    expect(toggle()).toHaveFocus();
  });

  it("moves the focus the same way when the chosen member leaves the room", () => {
    const { publish } = withRoute([ME, BEE, CEE]);
    listButton().focus();
    publish(roomOf([ME, CEE]));
    expect(queryListButton()).toBeNull();
    expect(toggle()).toHaveFocus();
  });

  it("keeps the focus on the button through the whole round", () => {
    withRoute([ME, BEE, CEE]);
    toggle().focus();
    for (let presses = 0; presses < 5; presses += 1) {
      press();
      expect(toggle()).toHaveFocus();
    }
  });

  it("leaves the focus alone when it is outside the corner", () => {
    withRoute();
    const outside = document.createElement("button");
    document.body.append(outside);
    listButton().focus();
    outside.focus();
    press();
    expect(queryListButton()).toBeNull();
    expect(outside).toHaveFocus();
    outside.remove();
  });

  it("goes back by itself when the chosen member leaves the room", () => {
    const { onChange, watchRoutes, publish } = withRoute([ME, BEE, CEE]);
    publish(roomOf([ME, CEE]));
    expect(corner()).toHaveAttribute("data-route-view", "self");
    expect(corner()).not.toHaveAttribute("data-route-member");
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    // The round is now oneself and the member that is left.
    expect(toggle()).toHaveAccessibleName(nameOf("自分", "しーさん"));
    press();
    expect(toggle()).toHaveAccessibleName(nameOf("しーさん", "全員"));
  });

  it("stops following and gives the route back when the button goes away", () => {
    const { onChange, watchRoutes, unmount } = withRoute();
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, [BEE.uid]);
    expect(onChange.mock.lastCall?.[0]).not.toBeNull();

    unmount();
    expect(queryCorner()).toBeNull();
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

// 全員の回る順番を一度に表示する（SHR-ROUTE-010）。地図の経路は自分のもののままで、他の人の
// 経路を重ねて描く。1人1色で、自分だけが実線、他の人は、人ごとに種類の違う破線。
describe("everyone at once", () => {
  const east = {
    hall: { kind: "map", mapKey: MAP, hallId: "hall-east" },
    priority: "none",
  } as const;
  const legend = () => within(corner()).getByTestId("sharing-route-legend");
  const legendItems = () => within(legend()).getAllByRole("listitem");
  /** Round to everyone: past every other member of the room. */
  const pressToAll = (others: number) => {
    for (let presses = 0; presses <= others; presses += 1) press();
    expect(corner()).toHaveAttribute("data-route-view", "all");
  };
  const nameOfAll = (state: string): string =>
    `回る順番を表示している人：全員（表示のみ・${state}。この間は、回る順番を変更できません）。押すと、自分へ切り替えます`;

  it("comes after the last member, and says that it is shown only", () => {
    renderButton();
    pressToAll(2);
    expect(corner()).not.toHaveAttribute("data-route-member");
    expect(chip()).toHaveTextContent(/^全$/);
    // Not one's own route alone: the dashed frame and the words, not a colour.
    expect(toggle()).toHaveClass("border-dashed");
    expect(stateText()).toBe("1人分・受信中2人");
    expect(markText()).toBe("…");
    expect(toggle()).toHaveAccessibleName(nameOfAll("1人分・受信中2人"));
    expect(toggle()).toHaveAttribute(
      "title",
      "回る順番を表示している人：全員（表示のみ・1人分・受信中2人）。押すと、自分へ切り替えます",
    );
    expect(queryListButton()).toBeNull();
  });

  it("is offered with one other member too", () => {
    renderButton({ room: roomOf([ME, BEE]) });
    press();
    expect(toggle()).toHaveAccessibleName(nameOf("びーさん", "全員"));
    press();
    expect(corner()).toHaveAttribute("data-route-view", "all");
    press();
    expect(corner()).toHaveAttribute("data-route-view", "self");
  });

  it("keeps the map on the device's own route and gives the routes of the others with it", () => {
    const { publish, shown } = renderButton();
    pressToAll(2);
    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([
          [BEE.uid, [routeOf(DAY1, ["c", "gone", "a"], { hallOrder: [east] })]],
          [CEE.uid, [routeOf(DAY1, ["b"])]],
        ]),
      ),
    );
    expect(shown()).toEqual({
      eventName: EVENT,
      day: DAY1,
      // Not used: the route of the map stays the device's own.
      executeItemIds: [],
      hallRouteSettings: { hallOrder: [], hallVisitLists: [] },
      refusal: ROUTE_VIEW_ALL_REFUSAL,
      list: null,
      together: {
        self: { color: MEMBER_COLOR_HEX[ME.color], mark: "自" },
        others: [
          {
            ownerId: BEE.uid,
            color: MEMBER_COLOR_HEX[BEE.color],
            mark: "び",
            pattern: 0,
            executeItemIds: ["c", "a"],
            hallOrder: [encodeHallGroup(east)],
          },
          {
            ownerId: CEE.uid,
            color: MEMBER_COLOR_HEX[CEE.color],
            mark: "し",
            pattern: 1,
            executeItemIds: ["b"],
            hallOrder: [],
          },
        ],
      },
    });
    // No member is left out of the marks of the map: no route has an owner.
    expect(shown()?.ownerId).toBeUndefined();
    expect(stateText()).toBe("3人分");
    expect(markText()).toBe("3");
    expect(toggle()).toHaveAccessibleName(nameOfAll("3人分"));
  });

  it("tells how to go back in the words shown when a change is refused", () => {
    const { shown } = renderButton();
    pressToAll(2);
    expect(shown()?.refusal).toBe(ROUTE_VIEW_ALL_REFUSAL);
    expect(ROUTE_VIEW_ALL_REFUSAL).toContain(
      "全員の回る順番を表示している間は、実行リストと回る順番を変更できません",
    );
    expect(ROUTE_VIEW_ALL_REFUSAL).toContain("地図の右下のボタン");
  });

  // 届いていない人・その日を共有していない人は、線を出さない。線の種類と、ずらす位置は、
  // その人のために空けておく（後から届いても、他の人の線が動かない）。
  it("keeps the place of a member whose route is not there, without a line", () => {
    const { publish, shown } = renderButton();
    pressToAll(2);
    // Nothing has arrived for anyone.
    expect(shown()?.together?.others).toEqual([
      expect.objectContaining({
        ownerId: BEE.uid,
        pattern: 0,
        executeItemIds: [],
      }),
      expect.objectContaining({
        ownerId: CEE.uid,
        pattern: 1,
        executeItemIds: [],
      }),
    ]);

    // The first member shares nothing for the day; the second has a route.
    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([
          [BEE.uid, [routeOf(DAY2, ["d"])]],
          [CEE.uid, [routeOf(DAY1, ["a", "b"])]],
        ]),
      ),
    );
    expect(shown()?.together?.others).toEqual([
      expect.objectContaining({
        ownerId: BEE.uid,
        pattern: 0,
        executeItemIds: [],
      }),
      expect.objectContaining({
        ownerId: CEE.uid,
        pattern: 1,
        executeItemIds: ["a", "b"],
      }),
    ]);
    expect(stateText()).toBe("2人分・この日は未共有1人");
    expect(markText()).toBe("2");
  });

  it("says which line is whose beside the button, not by colour alone", () => {
    const { publish } = renderButton({ room: roomOf([ME, BEE, CEE, FOX]) });
    pressToAll(3);
    publish(
      roomOf(
        [ME, BEE, CEE, FOX],
        new Map<string, readonly ReceivedRoute[] | null>([
          [BEE.uid, [routeOf(DAY1, ["c", "a"])]],
          [CEE.uid, [routeOf(DAY2, ["d"])]],
          [FOX.uid, null],
        ]),
      ),
    );
    expect(legend()).toHaveAccessibleName("線の見分け方");
    expect(legendItems().map((item) => item.textContent)).toEqual([
      "自自分：実線",
      "びびーさん：破線・2件",
      "ししーさん：この日は未共有",
      "🦊🦊きつねさん：受信中",
    ]);
    const [own, bee, cee, fox] = legendItems();
    // The device's own line is the only unbroken one.
    expect(own.querySelector("line")).not.toHaveAttribute("stroke-dasharray");
    expect(own.querySelector("line")).toHaveAttribute(
      "stroke",
      MEMBER_COLOR_HEX[ME.color],
    );
    expect(bee.querySelector("line")).toHaveAttribute("stroke-dasharray");
    expect(bee.querySelector("line")).toHaveAttribute(
      "stroke",
      MEMBER_COLOR_HEX[BEE.color],
    );
    // Every member has a kind of line of its own.
    const dashes = [bee, cee, fox].map((item) =>
      item.querySelector("line")?.getAttribute("stroke-dasharray"),
    );
    expect(new Set(dashes).size).toBe(3);
    // A member without a line is an outline, in no colour of a line.
    expect(bee).toHaveAttribute("data-route-legend-state", "shown");
    expect(cee).toHaveAttribute("data-route-legend-state", "none");
    expect(fox).toHaveAttribute("data-route-legend-state", "waiting");
    expect(cee.querySelector("line")).toHaveAttribute("stroke", "currentColor");
    expect(cee.firstElementChild).toHaveClass("border-dashed");
    expect(bee.firstElementChild).toHaveClass(...colourOf(BEE));
    // The legend is not a control: the buttons of the corner are the same.
    expect(within(corner()).getAllByRole("button")).toEqual([toggle()]);
  });

  it("has no legend while one person's route is shown", () => {
    renderButton();
    expect(screen.queryByTestId("sharing-route-legend")).toBeNull();
    press();
    expect(screen.queryByTestId("sharing-route-legend")).toBeNull();
  });

  it("follows the day on the screen", () => {
    const { publish, shown, showDay } = renderButton({
      room: roomOf([ME, BEE]),
    });
    pressToAll(1);
    publish(
      roomOf(
        [ME, BEE],
        new Map([
          [BEE.uid, [routeOf(DAY1, ["c", "a"]), routeOf(DAY2, ["e", "d"])]],
        ]),
      ),
    );
    expect(shown()).toMatchObject({ day: DAY1 });
    expect(shown()?.together?.others[0].executeItemIds).toEqual(["c", "a"]);
    showDay(DAY2);
    expect(shown()).toMatchObject({ day: DAY2 });
    expect(shown()?.together?.others[0].executeItemIds).toEqual(["e", "d"]);
    expect(corner()).toHaveAttribute("data-route-view", "all");
  });

  it("follows the members as they join and leave, and goes back by itself with nobody left", () => {
    const { publish, shown, onChange, watchRoutes } = renderButton();
    pressToAll(2);
    publish(roomOf([ME, CEE]));
    expect(corner()).toHaveAttribute("data-route-view", "all");
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, [CEE.uid]);
    expect(
      shown()?.together?.others.map(({ ownerId, pattern }) => [
        ownerId,
        pattern,
      ]),
    ).toEqual([[CEE.uid, 0]]);

    publish(roomOf([ME]));
    expect(queryCorner()).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    // A member joins again: the choice is back at oneself.
    publish(roomOf([ME, BEE]));
    expect(corner()).toHaveAttribute("data-route-view", "self");
  });

  it("stops following and gives the route back when the button goes away", () => {
    const { onChange, watchRoutes, unmount } = renderButton();
    pressToAll(2);
    expect(onChange.mock.lastCall?.[0]).not.toBeNull();
    unmount();
    expect(watchRoutes).toHaveBeenLastCalledWith(ROOM, []);
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

// 読み上げに使われる名前・役割・構造を、axeの規則で検査する（中程度以上の違反が0件）。
describe("what a screen reader is given", () => {
  it("has no violation while the routes of everyone are shown", async () => {
    const { publish } = renderButton();
    press();
    press();
    press();
    publish(
      roomOf([ME, BEE, CEE], new Map([[BEE.uid, [routeOf(DAY1, ["c", "a"])]]])),
    );
    expect(corner()).toHaveAttribute("data-route-view", "all");
    expect(screen.getByTestId("sharing-route-legend")).toBeInTheDocument();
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

  it("has no violation while a member's route is shown", async () => {
    const { publish } = renderButton();
    press();
    publish(
      roomOf(
        [ME, BEE, CEE],
        new Map([[BEE.uid, [routeOf(DAY1, ["c", "gone", "a"])]]]),
      ),
    );
    expect(corner()).toHaveAttribute("data-route-view", "member");
    expect(listButton()).toBeInTheDocument();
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

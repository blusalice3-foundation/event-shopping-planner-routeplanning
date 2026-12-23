import React from "react";
import { createPortal } from "react-dom";
import type { ExternalRouteView } from "../../../app/ports/RouteViewPort";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import { routeBrokenLine } from "../../../utils/routeLinePatterns";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import {
  MEMBER_COLOR_CLASSES,
  MEMBER_COLOR_HEX,
  MEMBER_OUTLINE_CLASSES,
  memberInitial,
} from "../domain/memberDisplay";
import { routeOfDay, toViewedRoute } from "../domain/routeView";
import {
  useRoomHandoffs,
  useRoomMembers,
  useRoomWatchedRoutes,
  useWatchedRoutes,
} from "../hooks/useSharingBridgeState";

/** Shown when the execute list is changed while another route is on screen. */
export const ROUTE_VIEW_REFUSAL =
  "ほかの人の回る順番を表示している間は、実行リストと回る順番を変更できません。地図の右下のボタンで、表示を自分の回る順番へ戻してから操作してください。";

/** The same while the routes of everyone are on screen. */
export const ROUTE_VIEW_ALL_REFUSAL =
  "全員の回る順番を表示している間は、実行リストと回る順番を変更できません（訪問先リストも開けません）。地図の右下のボタンで、表示を自分の回る順番へ戻してから操作してください。";

/** The character of the device's own route, on the button and on the map. */
const SELF_MARK = "自";
/** The colour of the device's own line while its member record is not known. */
const SELF_LINE_COLOR = "#1976D2";

/** Whose route is on the map: one's own (null), a member's, or everyone's. */
type RouteChoice = { readonly uid: string } | "all" | null;

const NO_HALL_ORDER: string[] = [];
const NO_EXECUTE_ITEMS: string[] = [];

const listButtonClass =
  "min-h-11 rounded-full border border-slate-400 bg-white px-3 text-xs font-bold text-slate-900 shadow-md hover:bg-slate-100 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700";

const timeText = (time: number): string =>
  new Date(time).toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * A sample of a line of the map, for the legend: the kind of the line, in
 * the colour of the route (null: a member without a line, in a plain grey).
 * `dash` is in widths of the line; null is the unbroken line.
 */
const LegendLine: React.FC<{
  readonly color: string | null;
  readonly dash: readonly number[] | null;
}> = ({ color, dash }) => (
  <svg
    aria-hidden="true"
    focusable="false"
    width="30"
    height="4"
    viewBox="0 0 30 4"
    className={color ? undefined : "text-slate-400"}
  >
    <line
      x1="2"
      y1="2"
      x2="28"
      y2="2"
      stroke={color ?? "currentColor"}
      strokeWidth="2"
      strokeLinecap="round"
      strokeDasharray={dash?.map((length) => length * 2).join(" ")}
    />
  </svg>
);

export type SharingRouteViewButtonProps = {
  /** The room of the event on the screen. This tab follows it. */
  readonly roomId: string;
  /** The account this device is in the room with. */
  readonly selfUid: string | null;
  readonly eventName: string;
  /** The day of the map on the screen. */
  readonly day: string;
  readonly items: readonly ShoppingItem[];
  /** The map of the day on this device. */
  readonly mapData: DayMapData | null;
  /** The halls of the event, by map name and by simple-hall key. */
  readonly hallDefinitions: Readonly<Record<string, readonly HallDefinition[]>>;
  /**
   * The route to draw in place of this device's own, or null for its own.
   * Called again whenever the route, the day or the choice changes.
   */
  readonly onChange: (view: ExternalRouteView | null) => void;
  readonly bridge?: SharingBridge;
};

/**
 * The choice of whose route the map shows (SHR-ROUTE-002): this device's own
 * or that of another member of the room, on the map and as a list. One
 * button in the lower right corner of the map screen: each press goes on to
 * the next person (self, then the other members in the order of the room,
 * then everyone at once, then self again), and the button always shows whose
 * route is on the screen by that person's colour and the first character of
 * the name.
 * Everyone at once (SHR-ROUTE-010): the device's own route and those of all
 * other members, each in its member's colour. The device's own is the only
 * unbroken line, and a legend beside the button says which line is whose.
 * Only the routes on the screen are followed, and only while they are
 * chosen. The device's own execute list is never written.
 */
const SharingRouteViewButton: React.FC<SharingRouteViewButtonProps> = ({
  roomId,
  selfUid,
  eventName,
  day,
  items,
  mapData,
  hallDefinitions,
  onChange,
  bridge = sharingBridge,
}) => {
  const members = useRoomMembers(roomId, bridge);
  const [choice, setChoice] = React.useState<RouteChoice>(null);
  const others = React.useMemo(
    () => (members ?? []).filter((member) => member.uid !== selfUid),
    [members, selfUid],
  );
  const self = (members ?? []).find((entry) => entry.uid === selfUid) ?? null;
  const chosenUid = choice !== null && choice !== "all" ? choice.uid : null;
  // A member who left the room is no longer chosen.
  const member = others.find((entry) => entry.uid === chosenUid) ?? null;
  const memberUid = member?.uid ?? null;
  const memberName = member?.nickname ?? null;
  // Everyone: only while there is someone else.
  const all = choice === "all" && others.length > 0;
  React.useEffect(() => {
    if (
      choice !== null &&
      members !== null &&
      (choice === "all" ? others.length === 0 : memberUid === null)
    )
      setChoice(null);
  }, [choice, memberUid, members, others.length]);

  // Only the members on the screen are followed (one, or all the others),
  // and no one once the button is gone.
  const watchedUids = all
    ? others.map((entry) => entry.uid).join("\n")
    : (memberUid ?? "");
  React.useEffect(() => {
    bridge.watchRoutes(roomId, watchedUids ? watchedUids.split("\n") : []);
    return () => bridge.watchRoutes(roomId, []);
  }, [bridge, roomId, watchedUids]);

  // Everyone: what is known about the route of each other member, in the
  // order of the room. That order is also the kind of the member's line.
  const watched = useRoomWatchedRoutes(roomId, all, bridge);
  // What somebody took over from a member is left out of that member's
  // line and list (SHR-TAKE-019).
  const takenOver = useRoomHandoffs(roomId, bridge)?.takenOver;
  const layers = React.useMemo(
    () =>
      all
        ? others.map((entry, pattern) => {
            const received = watched?.get(entry.uid);
            const route = routeOfDay(received, day);
            return {
              member: entry,
              pattern,
              waiting: received === undefined || received === null,
              viewed: route
                ? toViewedRoute(route, {
                    day,
                    items,
                    mapData,
                    hallDefinitions,
                    takenOver: takenOver?.get(entry.uid),
                  })
                : null,
            };
          })
        : [],
    [all, day, hallDefinitions, items, mapData, others, takenOver, watched],
  );
  const shownCount = layers.filter((layer) => layer.viewed).length;
  const waitingCount = layers.filter((layer) => layer.waiting).length;
  const unsharedCount = layers.length - shownCount - waitingCount;

  const routes = useWatchedRoutes(roomId, memberUid, bridge);
  const route = routeOfDay(routes, day);
  const viewed = React.useMemo(
    () =>
      memberUid !== null && route
        ? toViewedRoute(route, {
            day,
            items,
            mapData,
            hallDefinitions,
            takenOver: takenOver?.get(memberUid),
          })
        : null,
    [day, hallDefinitions, items, mapData, memberUid, route, takenOver],
  );

  // What is known about the route on the screen: in short on the button,
  // and in full above the list.
  let short = "";
  let note: string | undefined;
  if (member) {
    if (routes === undefined || routes === null) short = "受信中…";
    else if (!viewed) short = "この日は未共有";
    else {
      short = `${viewed.executeItemIds.length}件`;
      note = `${viewed.executeItemIds.length}件。${
        viewed.updatedAt === null
          ? "更新された時刻は分かりません"
          : `最後の更新 ${timeText(viewed.updatedAt)}`
      }（その後の変更が、まだ届いていないことがあります）。${
        viewed.missingItemCount > 0
          ? `この端末で場所を決められないアイテムが${viewed.missingItemCount}件あり、地図と一覧には出ていません。`
          : ""
      }${
        viewed.takenOverCount > 0
          ? `ほかのメンバーが引き継いだ${viewed.takenOverCount}件は、出していません。`
          : ""
      }`;
    }
  } else if (all) {
    // Oneself and the members whose route is on the map; then who is missing.
    short = `${shownCount + 1}人分${
      waitingCount > 0 ? `・受信中${waitingCount}人` : ""
    }${unsharedCount > 0 ? `・この日は未共有${unsharedCount}人` : ""}`;
  }

  // The list of the member's visits beside the map. It closes with the choice.
  const [listOpen, setListOpen] = React.useState(false);
  const listButtonRef = React.useRef<HTMLButtonElement>(null);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (memberUid === null) setListOpen(false);
  }, [memberUid]);
  const changeListOpen = React.useCallback((open: boolean): void => {
    setListOpen(open);
    // Closed from the list itself: the focus comes back to where it is opened.
    if (!open) (listButtonRef.current ?? toggleRef.current)?.focus();
  }, []);

  // Everyone: the device's own route stays the route of the map, and the
  // routes of the others are drawn with it. A member with nothing received,
  // or with no route for the day, keeps the place and the kind of line, and
  // has no line.
  const selfColor = self ? MEMBER_COLOR_HEX[self.color] : SELF_LINE_COLOR;
  const together = React.useMemo<ExternalRouteView["together"]>(
    () =>
      all
        ? {
            self: { color: selfColor, mark: SELF_MARK },
            others: layers.map((layer) => ({
              ownerId: layer.member.uid,
              color: MEMBER_COLOR_HEX[layer.member.color],
              mark: memberInitial(layer.member.nickname),
              pattern: layer.pattern,
              executeItemIds: layer.viewed?.executeItemIds ?? NO_EXECUTE_ITEMS,
              hallOrder:
                layer.viewed?.hallRouteSettings.hallOrder ?? NO_HALL_ORDER,
            })),
          }
        : undefined,
    [all, layers, selfColor],
  );

  // While another member is chosen, the map never shows this device's own
  // route under that member's name: with nothing received it shows none.
  const view = React.useMemo<ExternalRouteView | null>(
    () =>
      together
        ? {
            eventName,
            day,
            executeItemIds: [],
            hallRouteSettings: { hallOrder: [], hallVisitLists: [] },
            refusal: ROUTE_VIEW_ALL_REFUSAL,
            list: null,
            together,
          }
        : memberUid === null
          ? null
          : {
              eventName,
              day,
              ownerId: memberUid,
              executeItemIds: viewed?.executeItemIds ?? [],
              hallRouteSettings: viewed?.hallRouteSettings ?? {
                hallOrder: [],
                hallVisitLists: [],
              },
              refusal: ROUTE_VIEW_REFUSAL,
              list: {
                heading: `${memberName ?? ""}さんの回る順番（表示のみ）`,
                note,
                open: listOpen,
                onOpenChange: changeListOpen,
              },
            },
    [
      changeListOpen,
      day,
      eventName,
      listOpen,
      memberName,
      memberUid,
      note,
      together,
      viewed,
    ],
  );
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  React.useEffect(() => {
    onChangeRef.current(view);
  }, [view]);
  React.useEffect(() => () => onChangeRef.current(null), []);

  // The button of the list leaves with the choice of a member. When it had
  // the keyboard focus, the focus moves to the button that stays, instead of
  // falling back to the top of the document.
  const focusedRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    const focused = focusedRef.current;
    if (!focused || focused.isConnected) return;
    focusedRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    toggleRef.current?.focus();
  });

  if (others.length === 0) return null;
  // Self, then the others in the order of the room, then everyone at once,
  // then self again.
  const nextChoice: RouteChoice = all
    ? null
    : member === null
      ? { uid: others[0].uid }
      : others.indexOf(member) + 1 < others.length
        ? { uid: others[others.indexOf(member) + 1].uid }
        : "all";
  const nextMember =
    nextChoice !== null && nextChoice !== "all"
      ? others.find((entry) => entry.uid === nextChoice.uid)
      : undefined;
  const nextName = nextMember
    ? `${nextMember.nickname}さん`
    : nextChoice === "all"
      ? "全員"
      : "自分";
  const name = member ? `${member.nickname}さん` : all ? "全員" : "自分";
  const shown = member ?? self;
  // Not one's own route alone: the frame, the mark and the words say so.
  const viewing = member !== null || all;
  const said = all
    ? `（表示のみ・${short}。この間は、回る順番を変更できません）`
    : member
      ? `（表示のみ・${short}。あなたの回る順番ではありません）`
      : "";
  return createPortal(
    <div
      data-testid="sharing-route-view"
      data-route-view={all ? "all" : member ? "member" : "self"}
      data-route-member={memberUid ?? undefined}
      // The lower right corner, where the mark of the save state is; just
      // above that mark while it is shown. The open list lies over the right
      // of the screen (20rem wide): on a wide screen the buttons stay to the
      // left of it, on a narrow one the list covers them and is closed with
      // its own button.
      className={`fixed bottom-[calc(max(var(--footer-height,0px),var(--bottom-overlay-inset,0px))_+_1rem)] z-[35] flex items-center gap-2 [html:has([data-save-status-pill])_&]:bottom-[calc(max(var(--footer-height,0px),var(--bottom-overlay-inset,0px))_+_3.5rem)] ${
        member && listOpen ? "right-4 sm:right-[21rem]" : "right-4"
      }`}
      onFocusCapture={(event) => {
        focusedRef.current = event.target;
      }}
      onBlurCapture={(event) => {
        // Forgotten only when the user moved away from a control that is
        // still there. A browser may also report a blur for a control that
        // is being removed, and that one must be kept for the effect above.
        const left: HTMLElement = event.target;
        window.setTimeout(() => {
          if (
            focusedRef.current === left &&
            left.isConnected &&
            document.activeElement !== left
          )
            focusedRef.current = null;
        }, 0);
      }}
    >
      {member && viewed && (
        <button
          ref={listButtonRef}
          type="button"
          className={listButtonClass}
          aria-expanded={listOpen}
          onClick={() => setListOpen((open) => !open)}
          data-testid="sharing-route-list"
        >
          {listOpen ? "一覧を閉じる" : "一覧"}
        </button>
      )}
      {/* Everyone: which line is whose. The same colour and character as at
          the first visit of the route on the map, and the kind of the line
          under it. A member without a line is drawn as an outline. */}
      {all && (
        // A named section: the corner is drawn outside the map screen, and
        // words that are not a control have to lie in a part of the page
        // with a name (the buttons need none).
        <section
          aria-label="線の見分け方"
          data-testid="sharing-route-legend"
          className="rounded-full border border-slate-400 bg-white px-2.5 py-1 shadow-md dark:border-slate-500 dark:bg-slate-800"
        >
          <ul className="flex items-center gap-1.5">
            <li
              className="flex flex-col items-center gap-0.5"
              title="自分：実線"
              data-route-legend="self"
            >
              <span
                aria-hidden="true"
                className={`inline-flex h-6 w-6 items-center justify-center overflow-hidden rounded-full text-xs font-bold leading-none ${
                  self
                    ? MEMBER_COLOR_CLASSES[self.color]
                    : "bg-slate-200 text-slate-900"
                }`}
              >
                {SELF_MARK}
              </span>
              <LegendLine color={selfColor} dash={null} />
              <span className="sr-only">自分：実線</span>
            </li>
            {layers.map((layer) => {
              const line = routeBrokenLine(layer.pattern);
              const words = `${layer.member.nickname}さん：${
                layer.viewed
                  ? `${line.name}・${layer.viewed.executeItemIds.length}件`
                  : layer.waiting
                    ? "受信中"
                    : "この日は未共有"
              }`;
              return (
                <li
                  key={layer.member.uid}
                  className="flex flex-col items-center gap-0.5"
                  title={words}
                  data-route-legend={layer.member.uid}
                  data-route-legend-state={
                    layer.viewed ? "shown" : layer.waiting ? "waiting" : "none"
                  }
                >
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-6 w-6 items-center justify-center overflow-hidden rounded-full text-xs font-bold leading-none ${
                      layer.viewed
                        ? MEMBER_COLOR_CLASSES[layer.member.color]
                        : `border-2 border-dashed bg-white text-slate-700 dark:bg-slate-800 dark:text-slate-200 ${MEMBER_OUTLINE_CLASSES[layer.member.color]}`
                    }`}
                  >
                    {memberInitial(layer.member.nickname)}
                  </span>
                  <LegendLine
                    color={
                      layer.viewed ? MEMBER_COLOR_HEX[layer.member.color] : null
                    }
                    dash={line.dash}
                  />
                  <span className="sr-only">{words}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {/* Small on purpose (2026-12-16): the colour and the first character
          of the name only. The whole name and the state are in the name of
          the button and in its tooltip, and above the list. */}
      <button
        ref={toggleRef}
        type="button"
        aria-label={`回る順番を表示している人：${name}${said}。押すと、${nextName}へ切り替えます`}
        title={`回る順番を表示している人：${name}${
          viewing ? `（表示のみ・${short}）` : ""
        }。押すと、${nextName}へ切り替えます`}
        onClick={() => setChoice(nextChoice)}
        data-testid="sharing-route-toggle"
        data-route-state={viewing ? short : undefined}
        // The dashed frame, the character and the mark at the corner say
        // whose route it is without resting on colour (SHR-ROUTE-009).
        className={`relative inline-flex h-11 w-11 touch-manipulation select-none items-center justify-center rounded-full shadow-md [-webkit-tap-highlight-color:transparent] ${
          viewing
            ? "border-2 border-dashed border-slate-900 bg-amber-50 hover:bg-amber-100 dark:border-slate-100 dark:bg-slate-700 dark:hover:bg-slate-600"
            : "border border-slate-400 bg-white hover:bg-slate-100 dark:border-slate-500 dark:bg-slate-800 dark:hover:bg-slate-700"
        }`}
      >
        <span
          aria-hidden="true"
          data-testid="sharing-route-chip"
          className={`inline-flex h-8 w-8 items-center justify-center overflow-hidden rounded-full text-sm font-bold leading-none ${
            all
              ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
              : shown
                ? MEMBER_COLOR_CLASSES[shown.color]
                : "bg-slate-200 text-slate-900"
          }`}
        >
          {all ? "全" : member ? memberInitial(member.nickname) : SELF_MARK}
        </span>
        {/* The corner: how many routes are on the map (everyone). */}
        {all && (
          <span
            aria-hidden="true"
            data-testid="sharing-route-state"
            className="pointer-events-none absolute -bottom-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-900 px-1 text-[10px] font-bold leading-none text-white dark:bg-slate-100 dark:text-slate-900"
          >
            {waitingCount > 0 ? "…" : shownCount + 1}
          </span>
        )}
        {/* The corner: how many visits are shown, or why none is. */}
        {member && (
          <span
            aria-hidden="true"
            data-testid="sharing-route-state"
            className="pointer-events-none absolute -bottom-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-900 px-1 text-[10px] font-bold leading-none text-white dark:bg-slate-100 dark:text-slate-900"
          >
            {routes === undefined || routes === null
              ? "…"
              : viewed
                ? viewed.executeItemIds.length > 99
                  ? "99+"
                  : viewed.executeItemIds.length
                : "－"}
          </span>
        )}
      </button>
    </div>,
    document.body,
  );
};

export default SharingRouteViewButton;

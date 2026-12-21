import React from "react";
import { createPortal } from "react-dom";
import type { ExternalRouteView } from "../../../app/ports/RouteViewPort";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import { MEMBER_COLOR_CLASSES, memberInitial } from "../domain/memberDisplay";
import { routeOfDay, toViewedRoute } from "../domain/routeView";
import {
  useRoomMembers,
  useWatchedRoutes,
} from "../hooks/useSharingBridgeState";

/** Shown when the execute list is changed while another route is on screen. */
export const ROUTE_VIEW_REFUSAL =
  "ほかの人の回る順番を表示している間は、実行リストと回る順番を変更できません。地図の右下のボタンで、表示を自分の回る順番へ戻してから操作してください。";

const listButtonClass =
  "min-h-11 rounded-full border border-slate-400 bg-white px-3 text-xs font-bold text-slate-900 shadow-md hover:bg-slate-100 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700";

const timeText = (time: number): string =>
  new Date(time).toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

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
 * then self again), and the button always shows whose route is on the screen
 * by that person's colour and the first character of the name.
 * Only the chosen member's routes are followed, and only while they are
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
  const [chosen, setChosen] = React.useState<string | null>(null);
  const others = React.useMemo(
    () => (members ?? []).filter((member) => member.uid !== selfUid),
    [members, selfUid],
  );
  const self = (members ?? []).find((entry) => entry.uid === selfUid) ?? null;
  // A member who left the room is no longer chosen.
  const member = others.find((entry) => entry.uid === chosen) ?? null;
  const memberUid = member?.uid ?? null;
  const memberName = member?.nickname ?? null;
  React.useEffect(() => {
    if (chosen !== null && members !== null && memberUid === null)
      setChosen(null);
  }, [chosen, memberUid, members]);

  // Only the chosen member is followed, and no one once the button is gone.
  React.useEffect(() => {
    bridge.watchRoutes(roomId, memberUid === null ? [] : [memberUid]);
    return () => bridge.watchRoutes(roomId, []);
  }, [bridge, memberUid, roomId]);

  const routes = useWatchedRoutes(roomId, memberUid, bridge);
  const route = routeOfDay(routes, day);
  const viewed = React.useMemo(
    () =>
      memberUid !== null && route
        ? toViewedRoute(route, { day, items, mapData, hallDefinitions })
        : null,
    [day, hallDefinitions, items, mapData, memberUid, route],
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
      }`;
    }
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

  // While another member is chosen, the map never shows this device's own
  // route under that member's name: with nothing received it shows none.
  const view = React.useMemo<ExternalRouteView | null>(
    () =>
      memberUid === null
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
  // Self, then the others in the order of the room, then self again.
  const next = member === null ? others[0] : others[others.indexOf(member) + 1];
  const nextName = next ? `${next.nickname}さん` : "自分";
  const name = member ? `${member.nickname}さん` : "自分";
  const shown = member ?? self;
  return createPortal(
    <div
      data-testid="sharing-route-view"
      data-route-view={member ? "member" : "self"}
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
      {/* Small on purpose (2026-12-16): the colour and the first character
          of the name only. The whole name and the state are in the name of
          the button and in its tooltip, and above the list. */}
      <button
        ref={toggleRef}
        type="button"
        aria-label={`回る順番を表示している人：${name}${
          member ? `（表示のみ・${short}。あなたの回る順番ではありません）` : ""
        }。押すと、${nextName}へ切り替えます`}
        title={`回る順番を表示している人：${name}${
          member ? `（表示のみ・${short}）` : ""
        }。押すと、${nextName}へ切り替えます`}
        onClick={() => setChosen(next?.uid ?? null)}
        data-testid="sharing-route-toggle"
        data-route-state={member ? short : undefined}
        // The dashed frame, the character and the mark at the corner say
        // whose route it is without resting on colour (SHR-ROUTE-009).
        className={`relative inline-flex h-11 w-11 touch-manipulation select-none items-center justify-center rounded-full shadow-md [-webkit-tap-highlight-color:transparent] ${
          member
            ? "border-2 border-dashed border-slate-900 bg-amber-50 hover:bg-amber-100 dark:border-slate-100 dark:bg-slate-700 dark:hover:bg-slate-600"
            : "border border-slate-400 bg-white hover:bg-slate-100 dark:border-slate-500 dark:bg-slate-800 dark:hover:bg-slate-700"
        }`}
      >
        <span
          aria-hidden="true"
          data-testid="sharing-route-chip"
          className={`inline-flex h-8 w-8 items-center justify-center overflow-hidden rounded-full text-sm font-bold leading-none ${
            shown
              ? MEMBER_COLOR_CLASSES[shown.color]
              : "bg-slate-200 text-slate-900"
          }`}
        >
          {member ? memberInitial(member.nickname) : "自"}
        </span>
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

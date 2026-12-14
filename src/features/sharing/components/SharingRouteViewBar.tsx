import React from "react";
import type { ExternalRouteView } from "../../../app/ports/RouteViewPort";
import type { ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import { routeOfDay, toViewedRoute } from "../domain/routeView";
import {
  useRoomMembers,
  useWatchedRoutes,
} from "../hooks/useSharingBridgeState";

/** Shown when the execute list is changed while another route is on screen. */
export const ROUTE_VIEW_REFUSAL =
  "ほかの人の回る順番を表示している間は、実行リストと回る順番を変更できません。「自分の回る順番へ戻す」を押してから操作してください。";

const SELF = "";
const smallButton =
  "min-h-8 rounded border border-slate-400 bg-white px-2 py-1 text-xs font-bold text-slate-900 hover:bg-slate-100";

const timeText = (time: number): string =>
  new Date(time).toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export type SharingRouteViewBarProps = {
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
 * or that of another member of the room, on the map and as a list. Only the
 * chosen member's routes are followed, and only while they are chosen. The
 * device's own execute list is never written.
 */
const SharingRouteViewBar: React.FC<SharingRouteViewBarProps> = ({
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
  // A member who left the room is no longer chosen.
  const member = others.find((entry) => entry.uid === chosen) ?? null;
  const memberUid = member?.uid ?? null;
  const memberName = member?.nickname ?? null;
  React.useEffect(() => {
    if (chosen !== null && members !== null && memberUid === null)
      setChosen(null);
  }, [chosen, memberUid, members]);

  // Only the chosen member is followed, and no one once the bar is gone.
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

  // The list of the member's visits beside the map. It closes with the choice.
  const [listOpen, setListOpen] = React.useState(false);
  const listButtonRef = React.useRef<HTMLButtonElement>(null);
  const selectRef = React.useRef<HTMLSelectElement>(null);
  React.useEffect(() => {
    if (memberUid === null) setListOpen(false);
  }, [memberUid]);
  const changeListOpen = React.useCallback((open: boolean): void => {
    setListOpen(open);
    // Closed from the list itself: the focus comes back to where it is opened.
    if (!open) (listButtonRef.current ?? selectRef.current)?.focus();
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
            executeItemIds: viewed?.executeItemIds ?? [],
            hallRouteSettings: viewed?.hallRouteSettings ?? {
              hallOrder: [],
              hallVisitLists: [],
            },
            refusal: ROUTE_VIEW_REFUSAL,
            list: {
              heading: `${memberName ?? ""}さんの回る順番（表示のみ）`,
              open: listOpen,
              onOpenChange: changeListOpen,
            },
          },
    [changeListOpen, day, eventName, listOpen, memberName, memberUid, viewed],
  );
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  React.useEffect(() => {
    onChangeRef.current(view);
  }, [view]);
  React.useEffect(() => () => onChangeRef.current(null), []);

  // A button of the bar leaves with the choice of a member. When it had the
  // keyboard focus, the focus moves to the list of members, which stays,
  // instead of falling back to the top of the document.
  const focusedRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    const focused = focusedRef.current;
    if (!focused || focused.isConnected) return;
    focusedRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    selectRef.current?.focus();
  });

  const selectId = React.useId();
  if (others.length === 0) return null;
  let state: string;
  if (!member) state = "";
  else if (routes === undefined || routes === null)
    state = `${member.nickname}さんの回る順番を受け取っています…`;
  else if (!viewed)
    state = `${member.nickname}さんは、この日の回る順番をまだ共有していません。`;
  else
    state = `${viewed.executeItemIds.length}件。${
      viewed.updatedAt === null
        ? "更新された時刻は分かりません"
        : `最後の更新 ${timeText(viewed.updatedAt)}`
    }（その後の変更が、まだ届いていないことがあります）。${
      viewed.missingItemCount > 0
        ? `この端末で場所を決められない品目が${viewed.missingItemCount}件あり、地図と一覧には出ていません。`
        : ""
    }`;
  return (
    <div
      data-testid="sharing-route-view"
      data-route-view={member ? "member" : "self"}
      // The dashed frame and the bracketed sentence say whose route it is
      // without resting on colour (SHR-ROUTE-009).
      // The open list lies over the right of the screen (20rem wide): the
      // controls of the bar stay to the left of it where the screen is wide
      // enough. On a narrow screen the list covers the bar, and is closed
      // with its own button.
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-1 pl-5 text-xs text-slate-900 ${
        member && listOpen ? "pr-3 sm:pr-[21rem]" : "pr-3"
      } ${
        member
          ? "border-y-2 border-dashed border-slate-900 bg-amber-50"
          : "border-b border-slate-300 bg-slate-50"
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
      <label htmlFor={selectId} className="font-bold">
        回る順番を表示する人
      </label>
      <select
        ref={selectRef}
        id={selectId}
        className="min-h-8 rounded border border-slate-400 bg-white px-2 py-1 text-xs text-slate-900"
        value={member?.uid ?? SELF}
        onChange={(event) =>
          setChosen(event.target.value === SELF ? null : event.target.value)
        }
        data-testid="sharing-route-member"
      >
        <option value={SELF}>自分</option>
        {others.map((entry) => (
          <option key={entry.uid} value={entry.uid}>
            {entry.nickname}さん
          </option>
        ))}
      </select>
      {/* Kept in the page, so that a change of its text is announced. */}
      <p role="status" className="m-0 min-w-0 flex-1">
        {member && (
          <>
            <strong className="font-bold">
              【{member.nickname}
              さんの回る順番を表示中。あなたの回る順番ではありません】
            </strong>
            {state}
          </>
        )}
      </p>
      {member && viewed && (
        <button
          ref={listButtonRef}
          type="button"
          className={smallButton}
          aria-expanded={listOpen}
          onClick={() => setListOpen((open) => !open)}
          data-testid="sharing-route-list"
        >
          {listOpen ? "一覧を閉じる" : "一覧で見る"}
        </button>
      )}
      {member && (
        <button
          type="button"
          className={smallButton}
          onClick={() => setChosen(null)}
          data-testid="sharing-route-self"
        >
          自分の回る順番へ戻す
        </button>
      )}
    </div>
  );
};

export default SharingRouteViewBar;

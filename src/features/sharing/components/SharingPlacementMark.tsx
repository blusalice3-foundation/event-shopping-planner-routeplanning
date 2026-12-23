import React from "react";
import { createPortal } from "react-dom";
import {
  MEMBER_COLOR_CLASSES,
  MEMBER_OUTLINE_CLASSES,
  memberInitial,
  memberTimeText,
  PAUSED_MARK_LETTER,
} from "../domain/memberDisplay";
import {
  placementMarkLabel,
  placementRouteKey,
  type MemberPlacementMark,
} from "../domain/otherMemberPlacements";
import {
  useItemPlacementMarks,
  useItemPlacementOverlap,
  useRoomPlacements,
} from "../hooks/useSharingBridgeState";

import { readEntrustedRequests } from "../hooks/entrustedRequest";
import { claimTakenRow } from "../hooks/handoffGiveRequest";
import { requestModalSafeFocus } from "../../../utils/modalFocusBoundary";
import { useFollowedRoom, type FollowedRoom } from "./SharingPurchaseMark";

// "このアイテムを引き受ける" is loaded when the details of a mark are opened: the
// rows are part of the startup bundle, the handoffs are not.
const SharingHandoffTake = React.lazy(() => import("./SharingHandoffTake"));

/**
 * The square of one member: "plans to go there". The round mark beside it
 * (`SharingPurchaseMark`) is "last changed the purchase record"; the two are
 * told apart by their shape, not by colour.
 */
export function PlacementSquare({
  mark,
}: {
  mark: Pick<
    MemberPlacementMark,
    "nickname" | "color" | "unconfirmed" | "paused"
  >;
}) {
  // A paused member (SHR-DEC-215): a dashed frame and "止" beside the
  // initial. Told by the shape and the letter, not by the colour.
  const outlined = mark.unconfirmed || mark.paused === true;
  return (
    <span
      aria-hidden="true"
      data-placement-state={
        mark.paused ? "paused" : mark.unconfirmed ? "unconfirmed" : "usual"
      }
      className={`inline-flex h-5 min-w-5 flex-none items-center justify-center rounded-[3px] px-1 text-[11px] font-bold leading-none ${
        outlined
          ? `border border-dashed bg-white text-slate-700 dark:bg-slate-800 dark:text-slate-200 ${MEMBER_OUTLINE_CLASSES[mark.color]}`
          : MEMBER_COLOR_CLASSES[mark.color]
      }`}
    >
      {memberInitial(mark.nickname)}
      {mark.paused && (
        <span className="ml-0.5 text-[10px]">{PAUSED_MARK_LETTER}</span>
      )}
    </span>
  );
}

/** What is known about the marks of one item, shown when a mark is pressed. */
function PlacementDetails({
  room,
  itemId,
  marks,
  overlap,
  onClose,
}: {
  room: FollowedRoom;
  itemId: string;
  marks: readonly MemberPlacementMark[];
  overlap: boolean;
  onClose: () => void;
}) {
  const view = useRoomPlacements(room.roomId, room.bridge);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    closeRef.current?.focus();
  }, []);
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/20 p-4"
      data-no-long-press
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="他の人の実行リスト"
        data-testid="sharing-placement-details"
        className="flex max-h-full w-full max-w-sm flex-col gap-2 overflow-y-auto rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-800 shadow-2xl dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
      >
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {marks.map((mark) => (
            <li key={mark.uid} className="flex items-start gap-2">
              <PlacementSquare mark={mark} />
              <div className="min-w-0 flex-1">
                <p className="m-0 font-semibold">
                  {placementMarkLabel(mark, overlap)}
                </p>
                <p className="m-0 text-xs text-slate-600 dark:text-slate-300">
                  回る順番の最終更新{" "}
                  {memberTimeText(
                    view?.routeUpdatedAt.get(
                      placementRouteKey(mark.uid, mark.dayKey),
                    ),
                  )}
                  {" ／ "}最後に確認できた時刻{" "}
                  {memberTimeText(view?.confirmedAt.get(mark.uid))}
                </p>
                <React.Suspense fallback={null}>
                  <SharingHandoffTake room={room} itemId={itemId} mark={mark} />
                </React.Suspense>
              </div>
            </li>
          ))}
        </ul>
        <p className="m-0 text-xs text-slate-600 dark:text-slate-300">
          {view?.source === "restored"
            ? "この端末が最後に受け取った内容です。"
            : "相手が最後に送った内容です。"}
          {view?.asOf != null &&
            `（この端末の最後の受信 ${memberTimeText(view.asOf)}）`}
          印が付いていても、自分の実行リストへ入れられます。
        </p>
        <div className="flex justify-end">
          <button
            ref={closeRef}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onClose();
            }}
            className="rounded-md bg-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Marks({
  room,
  itemId,
  max,
}: {
  room: FollowedRoom;
  itemId: string;
  max: number;
}) {
  const marks = useItemPlacementMarks(room.roomId, itemId, room.bridge);
  const overlap = useItemPlacementOverlap(room.roomId, itemId, room.bridge);
  const [open, setOpen] = React.useState(false);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const close = React.useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);
  // The row of an item that was just taken over moved here from the other
  // column: its mark takes the focus the pressed mark lost (SHR-HAND-005).
  // While the screen that decides the item's place is open, the focus stays
  // in that screen, and comes here once it is closed (SHR-HAND-007).
  const marked = marks.length > 0;
  React.useEffect(() => {
    if (!marked || !buttonRef.current) return;
    const covered = readEntrustedRequests().place !== null;
    if (!claimTakenRow(itemId, covered)) return;
    if (covered)
      requestModalSafeFocus(
        () => buttonRef.current,
        () => buttonRef.current?.isConnected === true,
      );
    else buttonRef.current.focus();
  }, [itemId, marked]);
  if (!marks.length) return null;
  const shown = marks.slice(0, max);
  const rest = marks.length - shown.length;
  const label = marks
    .map((mark) => placementMarkLabel(mark, overlap))
    .join("、");
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-testid="sharing-placement-mark"
        data-no-long-press
        data-member-uids={marks.map((mark) => mark.uid).join(" ")}
        data-paused-uids={
          marks.some((mark) => mark.paused)
            ? marks
                .filter((mark) => mark.paused)
                .map((mark) => mark.uid)
                .join(" ")
            : undefined
        }
        data-placement-overlap={overlap ? "true" : undefined}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
        className="relative z-10 inline-flex flex-none items-center gap-0.5 rounded-[4px] p-0.5 transition-colors hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 dark:hover:bg-slate-700"
      >
        {shown.map((mark) => (
          <PlacementSquare key={mark.uid} mark={mark} />
        ))}
        {rest > 0 && (
          <span
            aria-hidden="true"
            className="text-[11px] font-bold leading-none text-slate-700 dark:text-slate-200"
          >
            +{rest}
          </span>
        )}
        {overlap && (
          <span
            aria-hidden="true"
            className="rounded-[3px] border border-slate-700 px-0.5 text-[10px] font-bold leading-4 text-slate-800 dark:border-slate-200 dark:text-slate-100"
          >
            重複
          </span>
        )}
      </button>
      {open && (
        <PlacementDetails
          room={room}
          itemId={itemId}
          marks={marks}
          overlap={overlap}
          onClose={close}
        />
      )}
    </>
  );
}

/**
 * The other members who hold an item in their execute lists (SHR-DEC-034),
 * for a row of the shopping list. Outside a followed room it reads one
 * context value and draws nothing; inside one, only this mark is drawn again
 * when the item's marks change.
 *
 * `max` is the number of members drawn as squares; the rest is a count.
 */
const SharingPlacementMark: React.FC<{ itemId: string; max: number }> = ({
  itemId,
  max,
}) => {
  const room = useFollowedRoom();
  return room === null ? null : <Marks room={room} itemId={itemId} max={max} />;
};

export default SharingPlacementMark;

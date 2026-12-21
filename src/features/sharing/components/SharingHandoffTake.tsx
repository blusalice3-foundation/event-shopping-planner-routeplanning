import React from "react";
import { handoffIdOf } from "../domain/handoffs";
import {
  describeHandoffFailure,
  HANDOFF_TAKE_LABEL,
  HANDOFF_TAKE_OFFERED_TEXT,
  HANDOFF_TAKE_OPEN_TEXT,
  HANDOFF_TAKE_OWN_TEXT,
  handoffMemberName,
  handoffTakeButtonName,
  handoffTakeSentText,
} from "../domain/handoffTexts";
import type { MemberPlacementMark } from "../domain/otherMemberPlacements";
import { useRoomHandoffs } from "../hooks/useSharingBridgeState";
import {
  awaitPlace,
  readEntrustedRequests,
  requestPlace,
} from "../hooks/entrustedRequest";
import { requestModalSafeFocus } from "../../../utils/modalFocusBoundary";
import { expectTakenRow, forgetTakenRow } from "../hooks/handoffGiveRequest";
import type { FollowedRoom } from "./SharingPurchaseMark";

/**
 * "このアイテムを引き受ける" for one member who holds an item in an execute
 * list (SHR-HAND-002): an offer to take the item over. The item goes into
 * this device's execute list at once; the member's own list changes when the
 * member agrees.
 *
 * While an offer for that member's item is open, it says so instead of the
 * button. A press while the room is not connected is refused with the
 * reason (SHR-HAND-015).
 */
export default function SharingHandoffTake({
  room,
  itemId,
  mark,
}: {
  room: FollowedRoom;
  itemId: string;
  mark: Pick<MemberPlacementMark, "uid" | "nickname" | "dayKey">;
}) {
  const handoffs = useRoomHandoffs(room.roomId, room.bridge);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const messageRef = React.useRef<HTMLParagraphElement>(null);
  const moveFocus = React.useRef(false);
  const alive = React.useRef(true);
  // Set again on every mount: under StrictMode the effects of a mount run
  // twice, and a flag that is only cleared would stay cleared.
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The button leaves once the offer is made: the focus goes to the answer.
  // While the screen that decides the item's place is open, the focus stays
  // in that screen, and comes here once it is closed.
  React.useEffect(() => {
    if (!moveFocus.current || message === null) return;
    moveFocus.current = false;
    if (readEntrustedRequests().place)
      requestModalSafeFocus(
        () => messageRef.current,
        () => messageRef.current?.isConnected === true,
      );
    else messageRef.current?.focus({ preventScroll: true });
  }, [message]);
  // The session does not follow handoffs (or knows nothing of them yet).
  if (!handoffs) return null;
  const holder = `${mark.nickname}さん`;
  const open = handoffs.openByItem
    .get(itemId)
    ?.find((handoff) => handoff.handoffId === handoffIdOf(mark.uid, itemId));
  const take = (): void => {
    if (busy) return;
    setBusy(true);
    // In the lists the row moves to the other column once the item is in
    // this device's execute list, and this control goes with it.
    expectTakenRow(itemId);
    const placeAwaited = awaitPlace(itemId);
    void room.bridge
      .proposeHandoff(room.roomId, {
        kind: "take",
        itemId,
        dayKey: mark.dayKey,
        holderUid: mark.uid,
      })
      .then(
        () => {
          // The item is in this device's execute list now, at a provisional
          // place: where it is visited is decided next (SHR-HAND-007).
          requestPlace({ roomId: room.roomId, itemIds: [itemId] });
          return handoffTakeSentText(holder);
        },
        (error: unknown) => {
          forgetTakenRow(itemId);
          return describeHandoffFailure(error, null, handoffs.people);
        },
      )
      // Not before the screen was asked for: from then on the screen tells.
      .finally(placeAwaited)
      .then((text) => {
        if (!alive.current) return;
        moveFocus.current = true;
        setBusy(false);
        setMessage(text);
      });
  };
  const state = !open
    ? null
    : handoffs.outgoing.includes(open)
      ? HANDOFF_TAKE_OWN_TEXT
      : handoffs.incoming.includes(open)
        ? `${handoffMemberName(handoffs.people, open.createdByUid)}${HANDOFF_TAKE_OFFERED_TEXT}`
        : HANDOFF_TAKE_OPEN_TEXT;
  return (
    <div className="mt-1" data-testid="sharing-handoff-take">
      {message !== null && (
        <p
          ref={messageRef}
          tabIndex={-1}
          className="m-0 text-xs outline-none"
          data-testid="sharing-handoff-take-message"
        >
          {message}
        </p>
      )}
      {state !== null ? (
        message === null && (
          <p className="m-0 text-xs" data-testid="sharing-handoff-take-state">
            {state}
          </p>
        )
      ) : (
        <button
          type="button"
          // Not `disabled` while the offer is sent: a disabled button gives
          // up the keyboard focus. A second press is ignored instead.
          aria-disabled={busy}
          aria-label={handoffTakeButtonName(holder)}
          data-testid="sharing-handoff-take-button"
          onClick={(event) => {
            event.stopPropagation();
            take();
          }}
          className="mt-1 min-h-8 rounded-md border border-slate-400 bg-white px-2 py-1 text-xs font-bold text-slate-900 transition-colors hover:bg-slate-100 aria-disabled:opacity-50 dark:border-slate-500 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600"
        >
          {HANDOFF_TAKE_LABEL}
        </button>
      )}
    </div>
  );
}

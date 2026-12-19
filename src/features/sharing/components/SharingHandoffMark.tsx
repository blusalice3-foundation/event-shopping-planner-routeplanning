import React, { useLayoutEffect, useSyncExternalStore } from "react";
import {
  entrustedRemaining,
  entrustedRemainingLabel,
  entrustedRemainingText,
  HANDOFF_GIVE_AFTER_CHECK_LABEL,
  HANDOFF_GIVE_BUTTON_LABEL,
  HANDOFF_MARK_LABEL,
  HANDOFF_MARK_TEXT,
  type HandoffMarkKind,
} from "../domain/handoffMarks";
import {
  useItemHandoffMark,
  useItemHeldInTrust,
} from "../hooks/useSharingBridgeState";
import {
  handoffGiveHosted,
  requestHandoffGive,
  subscribeHandoffGive,
} from "../hooks/handoffGiveRequest";
import { useFollowedRoom, type FollowedRoom } from "./SharingPurchaseMark";

// The kinds differ by more than colour: an offer to this account is filled
// and ends with "!", an offer between other members has a dashed frame.
const MARK_CLASS: Readonly<Record<HandoffMarkKind, string>> = {
  incoming:
    "border border-amber-700 bg-amber-500 text-slate-950 dark:border-amber-300 dark:bg-amber-400",
  outgoing:
    "border border-slate-700 bg-white text-slate-900 dark:border-slate-200 dark:bg-slate-900 dark:text-slate-100",
  other:
    "border border-dashed border-slate-500 bg-white text-slate-700 dark:border-slate-400 dark:bg-slate-900 dark:text-slate-200",
};

function Mark({ room, itemId }: { room: FollowedRoom; itemId: string }) {
  const mark = useItemHandoffMark(room.roomId, itemId, room.bridge);
  if (!mark) return null;
  const label = HANDOFF_MARK_LABEL[mark];
  return (
    <span
      data-testid="sharing-handoff-mark"
      data-handoff-mark={mark}
      title={label}
      className={`relative z-10 inline-flex h-5 flex-none items-center justify-center rounded px-1 text-[11px] font-bold leading-none ${MARK_CLASS[mark]}`}
    >
      <span aria-hidden="true">
        {HANDOFF_MARK_TEXT}
        {mark === "incoming" ? "!" : ""}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * The mark of a row whose item has an open offer of a handoff
 * (SHR-HAND-011). Outside a followed room it reads one context value and
 * draws nothing; inside one, only this mark is drawn again when the offers
 * of the item change.
 */
const SharingHandoffMark: React.FC<{ itemId: string }> = ({ itemId }) => {
  const room = useFollowedRoom();
  return room === null ? null : <Mark room={room} itemId={itemId} />;
};

export default SharingHandoffMark;

const useGiveHosted = (): boolean =>
  useSyncExternalStore(
    subscribeHandoffGive,
    handoffGiveHosted,
    handoffGiveHosted,
  );

/**
 * "メンバーへ渡す" for the items chosen in this device's execute list
 * (SHR-HAND-001): it opens the dialog that asks whom to hand them to. Drawn
 * only while the event is shared and followed by this tab. The dialog tells
 * which of the items can be handed over.
 */
export function SharingHandoffGiveButton({
  itemIds,
  className,
  onRequested,
}: {
  itemIds: readonly string[];
  className: string;
  /** Called after the dialog was asked for (a menu closes itself). */
  onRequested?: () => void;
}) {
  const room = useFollowedRoom();
  const hosted = useGiveHosted();
  if (room === null || !hosted || itemIds.length === 0) return null;
  return (
    <button
      type="button"
      data-testid="sharing-handoff-give"
      className={className}
      onClick={(event) => {
        requestHandoffGive({
          roomId: room.roomId,
          itemIds,
          returnFocus: event.currentTarget.isConnected
            ? event.currentTarget
            : null,
        });
        onRequested?.();
      }}
    >
      {HANDOFF_GIVE_BUTTON_LABEL}
    </button>
  );
}

/**
 * The same entry for the menu of one row: drawn only when the item is in an
 * execute list of this device, of a day the room shares.
 */
export function SharingHandoffGiveEntry({
  itemId,
  className,
  onRequested,
}: {
  itemId: string;
  className: string;
  onRequested?: () => void;
}) {
  const room = useFollowedRoom();
  const hosted = useGiveHosted();
  if (room === null || !hosted) return null;
  // Read when the menu is drawn: a menu is open for a moment only.
  if (room.bridge.handoffDayOf(room.roomId, itemId) === null) return null;
  return (
    <button
      type="button"
      data-testid="sharing-handoff-give-entry"
      className={className}
      onClick={() => {
        // The menu goes away with the press: the focus has nowhere to return.
        requestHandoffGive({
          roomId: room.roomId,
          itemIds: [itemId],
          returnFocus: null,
        });
        onRequested?.();
      }}
    >
      {HANDOFF_GIVE_BUTTON_LABEL}
    </button>
  );
}

// ── an item held in trust (SHR-HAND-012, SHR-HAND-013) ─────────────────

interface RemainingProps {
  itemId: string;
  purchaseStatus: string;
  quantity: number;
  limitedPurchasedQuantity?: number;
}

function Remaining({
  room,
  itemId,
  remaining,
  planned,
}: {
  room: FollowedRoom;
  itemId: string;
  remaining: number;
  planned: number;
}) {
  const held = useItemHeldInTrust(room.roomId, itemId, room.bridge);
  if (!held) return null;
  const label = entrustedRemainingLabel(planned, remaining);
  return (
    <span
      data-testid="sharing-entrusted-remaining"
      data-remaining={remaining}
      title={label}
      className="relative z-10 inline-flex h-5 flex-none items-center justify-center whitespace-nowrap rounded border border-purple-800 bg-purple-700 px-1 text-[11px] font-bold leading-none text-white dark:border-purple-200 dark:bg-purple-300 dark:text-slate-950"
    >
      <span aria-hidden="true">{entrustedRemainingText(remaining)}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * The mark of a row whose item this account holds in trust and which is
 * bought in part: how many are left to buy (SHR-HAND-012). Outside a
 * followed room, and for an item that is not bought in part, it reads one
 * context value and draws nothing; otherwise only this mark is drawn again
 * when the trust of the item changes.
 */
export const SharingEntrustedRemainingMark: React.FC<RemainingProps> = ({
  itemId,
  purchaseStatus,
  quantity,
  limitedPurchasedQuantity,
}) => {
  const room = useFollowedRoom();
  if (room === null) return null;
  const remaining = entrustedRemaining({
    purchaseStatus,
    quantity,
    limitedPurchasedQuantity,
  });
  return remaining === null ? null : (
    <Remaining
      room={room}
      itemId={itemId}
      remaining={remaining}
      planned={quantity}
    />
  );
};

function Probe({
  room,
  itemId,
  onChange,
}: {
  room: FollowedRoom;
  itemId: string;
  onChange: (held: boolean) => void;
}) {
  const held = useItemHeldInTrust(room.roomId, itemId, room.bridge);
  // Before the screen is painted: the form is not shown in its other shape.
  useLayoutEffect(() => {
    onChange(held);
    return () => onChange(false);
  }, [held, onChange]);
  return null;
}

/**
 * Tells a form whether the item it changes is held in trust by this account
 * (SHR-HAND-012): the form that takes the number bought then asks for the
 * number bought this time. It draws nothing. Mount it only while the form is
 * open; outside a followed room it reads one context value.
 */
export function SharingHeldInTrustProbe({
  itemId,
  onChange,
}: {
  itemId: string;
  /** Called with the answer, and with false when the probe goes away. */
  onChange: (held: boolean) => void;
}) {
  const room = useFollowedRoom();
  return room === null ? null : (
    <Probe room={room} itemId={itemId} onChange={onChange} />
  );
}

/**
 * "記録後誰かに渡す", for the screen that records the answer about a later
 * sale right after an item was bought in part (SHR-HAND-013): it has the
 * screen record its answers, then opens the dialog that asks whom to hand
 * the items to. Drawn only while the event is shared and followed by this
 * tab, and only when one of the items is bought in part and in an execute
 * list of this device, of a day the room shares.
 */
export function SharingHandoffAfterCheckButton({
  items,
  className,
  onRecord,
}: {
  /** The items the answers are recorded for. */
  items: readonly { id: string; purchaseStatus: string }[];
  className: string;
  /** Records the answers and closes the screen. */
  onRecord: () => void;
}) {
  const room = useFollowedRoom();
  const hosted = useGiveHosted();
  if (room === null || !hosted) return null;
  // Read when the screen is drawn: it is open for a moment only.
  const itemIds = items
    .filter(
      (item) =>
        item.purchaseStatus === "LimitedPurchase" &&
        room.bridge.handoffDayOf(room.roomId, item.id) !== null,
    )
    .map((item) => item.id);
  if (itemIds.length === 0) return null;
  return (
    <button
      type="button"
      data-testid="sharing-handoff-after-check"
      className={className}
      onClick={() => {
        onRecord();
        // The screen goes away with the press: the focus has nowhere to
        // return to.
        requestHandoffGive({
          roomId: room.roomId,
          itemIds,
          returnFocus: null,
        });
      }}
    >
      {HANDOFF_GIVE_AFTER_CHECK_LABEL}
    </button>
  );
}

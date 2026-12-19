import React from "react";
import { CarriedOverItemsContext } from "../../../app/state/carriedOverItems";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import { MEMBER_COLOR_CLASSES, memberInitial } from "../domain/memberDisplay";
import {
  useFollowedRoomScope,
  usePurchaseMark,
} from "../hooks/useSharingBridgeState";

export type FollowedRoom = { roomId: string; bridge: SharingBridge };

const FollowedRoomContext = React.createContext<FollowedRoom | null>(null);

/**
 * The followed room of the rows around, or null outside one. The value
 * changes only when the event starts or stops being followed.
 */
export const useFollowedRoom = (): FollowedRoom | null =>
  React.useContext(FollowedRoomContext);

/**
 * Tells the rows below which followed room their items belong to, and the
 * screens below which items this account holds in trust in it (SHR-HAND-014:
 * the footers, the list of the spaces and the focus mode count such an item
 * that is bought in part as still to buy). It reads the sync state itself,
 * through one subscription, so the component that renders it is not drawn
 * again when the sync state changes, and neither are the rows: the room
 * changes only when the event starts or stops being followed, and only what
 * reads the set of the items held is drawn again when that set changes.
 */
export function SharingMarkScope({
  eventName,
  bridge = sharingBridge,
  children,
}: {
  eventName: string | null;
  bridge?: SharingBridge;
  children: React.ReactNode;
}) {
  const { roomId, entrusted } = useFollowedRoomScope(eventName, bridge);
  const value = React.useMemo(
    () => (roomId === null ? null : { roomId, bridge }),
    [roomId, bridge],
  );
  return (
    <FollowedRoomContext.Provider value={value}>
      <CarriedOverItemsContext.Provider value={entrusted}>
        {children}
      </CarriedOverItemsContext.Provider>
    </FollowedRoomContext.Provider>
  );
}
function Mark({ room, itemId }: { room: FollowedRoom; itemId: string }) {
  const mark = usePurchaseMark(room.roomId, itemId, room.bridge);
  if (!mark) return null;
  const label = mark.self
    ? "購入記録を最後に変えたのは自分"
    : `購入記録を最後に変えたのは${mark.nickname}さん`;
  return (
    <span
      data-testid="sharing-purchase-mark"
      data-member-uid={mark.uid}
      title={label}
      className={`relative z-10 inline-flex h-5 min-w-5 flex-none items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none ${
        MEMBER_COLOR_CLASSES[mark.color]
      } ${mark.self ? "ring-2 ring-slate-900 ring-offset-1 dark:ring-white" : ""}`}
    >
      <span aria-hidden="true">
        {mark.self ? "自" : memberInitial(mark.nickname)}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * Who last changed the purchase record of an item (SHR-UX-007), for a row
 * of the shopping list. Outside a followed room it reads one context value
 * and draws nothing; inside one, only this mark is drawn again when the
 * item's record changes hands.
 */
const SharingPurchaseMark: React.FC<{ itemId: string }> = ({ itemId }) => {
  const room = React.useContext(FollowedRoomContext);
  return room === null ? null : <Mark room={room} itemId={itemId} />;
};

export default SharingPurchaseMark;

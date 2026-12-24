import React from "react";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import {
  deletionHeldCountNote,
  deletionHolders,
  deletionHoldersNote,
} from "../domain/itemDeletionTexts";
import {
  useEventPlacementCount,
  useItemPlacementMarks,
  useRoomHandoffs,
} from "../hooks/useSharingBridgeState";
import { useFollowedRoom, type FollowedRoom } from "./SharingPurchaseMark";

// Not by colour alone: the line starts with a sign and stands in a frame.
function Line({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <p
      data-testid="sharing-delete-note"
      className="mt-3 rounded-md border border-amber-600 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:border-amber-400 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <span aria-hidden="true">⚠ </span>
      {text}
    </p>
  );
}

function Note({ room, itemId }: { room: FollowedRoom; itemId: string }) {
  const marks = useItemPlacementMarks(room.roomId, itemId, room.bridge);
  const accepted = useRoomHandoffs(
    room.roomId,
    room.bridge,
  )?.acceptedByItem.get(itemId);
  return <Line text={deletionHoldersNote(deletionHolders(marks, accepted))} />;
}

/**
 * The same for an update from the sheet, which deletes several items at once:
 * how many of them other members hold in an execute list (SHR-DEC-259). It
 * finds the room by the event the update is for.
 */
export function SharingDeleteCountNote({
  eventName,
  itemIds,
  bridge = sharingBridge,
}: {
  eventName: string | null;
  itemIds: readonly string[];
  bridge?: SharingBridge;
}) {
  const held = useEventPlacementCount(eventName, itemIds, bridge);
  return <Line text={deletionHeldCountNote(itemIds.length, held)} />;
}

/**
 * The line the confirmation of a deletion adds while other members hold the
 * item in an execute list (SHR-DEC-259): who, and whether they hold it in
 * trust or took it over. The deletion is not stopped. Outside a followed room
 * it reads one context value and draws nothing.
 */
const SharingDeleteNote: React.FC<{ itemId: string }> = ({ itemId }) => {
  const room = useFollowedRoom();
  return room === null ? null : <Note room={room} itemId={itemId} />;
};

export default SharingDeleteNote;

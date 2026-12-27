/**
 * The rooms this device itself is ending or leaving.
 *
 * A room that stops is said once on the screen ("共有が止まりました"), because
 * from then on nothing is sent or received and the icon alone is easy to
 * miss. When the user pressed "end sharing" or "leave" on this device, the
 * stop is what they asked for: the session sees the room end a moment before
 * the link leaves the device, and the notice must not be said for it
 * (second audit of 2026-12-27, item 5).
 *
 * Kept for the life of the tab and not stored: a room that was ended or left
 * does not come back under the same id, and a failed try takes its mark back.
 */
const stopping = new Set<string>();

/**
 * Marks the room as being ended or left by this device. Returns the way to
 * take the mark back, for a try that failed: the room goes on then, and a
 * later stop is news again.
 */
export function beginOwnRoomStop(roomId: string): () => void {
  stopping.add(roomId);
  return () => {
    stopping.delete(roomId);
  };
}

/** Whether this device itself is ending or leaving the room, or has. */
export function isOwnRoomStop(roomId: string): boolean {
  return stopping.has(roomId);
}

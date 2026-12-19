/**
 * The mark of an item with an open offer of a handoff (SHR-HAND-011), for
 * the rows of the lists and the cells of the map. Kept small and apart from
 * the rest of the handoffs: the rows are part of the startup bundle.
 *
 * The user confirmed the wording (SHR-DEC-100; plan 11.21).
 */
import type { RoomHandoffView } from "./handoffs";

/** What an open offer on an item is to this account. */
export type HandoffMarkKind =
  /** This account can answer it. */
  | "incoming"
  /** This account made it. */
  | "outgoing"
  /** It is between other members. */
  | "other";

/** The letters of the mark; an offer to this account adds `!`. */
export const HANDOFF_MARK_TEXT = "受渡";
export const HANDOFF_MARK_LABEL: Readonly<Record<HandoffMarkKind, string>> = {
  incoming: "あなた宛ての、受け渡しの申し出があります",
  outgoing: "あなたが、受け渡しを申し出ています",
  other: "ほかのメンバーどうしの、受け渡しの申し出があります",
};

export const HANDOFF_GIVE_BUTTON_LABEL = "メンバーへ渡す";

/** The mark of one item; null without an open offer. */
export function handoffMarkOf(
  view: Pick<RoomHandoffView, "incoming" | "outgoing" | "openByItem">,
  itemId: string,
): HandoffMarkKind | null {
  if (!view.openByItem.has(itemId)) return null;
  if (view.incoming.some((handoff) => handoff.itemId === itemId))
    return "incoming";
  return view.outgoing.some((handoff) => handoff.itemId === itemId)
    ? "outgoing"
    : "other";
}

const NO_HANDOFF_MARKS: ReadonlyMap<string, HandoffMarkKind> = new Map();

/** The marks of every item with an open offer (the same empty map for none). */
export function handoffMarksOf(
  view: Pick<RoomHandoffView, "incoming" | "outgoing" | "openByItem"> | null,
): ReadonlyMap<string, HandoffMarkKind> {
  if (!view || view.openByItem.size === 0) return NO_HANDOFF_MARKS;
  const marks = new Map<string, HandoffMarkKind>();
  for (const itemId of view.openByItem.keys()) {
    const mark = handoffMarkOf(view, itemId);
    if (mark) marks.set(itemId, mark);
  }
  return marks;
}

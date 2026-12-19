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
/**
 * The same, offered where the answer about a later sale is recorded for an
 * item that was just bought in part (SHR-HAND-013, SHR-DEC-124).
 */
export const HANDOFF_GIVE_AFTER_CHECK_LABEL = "記録後誰かに渡す";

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

// ── an item held in trust that is bought in part (SHR-HAND-012) ─────────

/** What of an item tells how many of it are left to buy. */
export interface EntrustedQuantities {
  purchaseStatus: string;
  /** The planned number. */
  quantity: number;
  /** The number bought so far, of an item bought in part. */
  limitedPurchasedQuantity?: number | null;
}

/**
 * How many of an item are left to buy: the planned number less the number
 * bought, for an item bought in part ("限数") whose number is known. Null
 * for every other item.
 */
export function entrustedRemaining(item: EntrustedQuantities): number | null {
  if (item.purchaseStatus !== "LimitedPurchase") return null;
  const planned =
    Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 1;
  const bought = item.limitedPurchasedQuantity;
  return typeof bought === "number" &&
    Number.isInteger(bought) &&
    bought > 0 &&
    bought < planned
    ? planned - bought
    : null;
}

/** The letters of the mark of such an item (SHR-DEC-121): "託 残り3". */
export const entrustedRemainingText = (remaining: number): string =>
  `託 残り${remaining}`;
export const entrustedRemainingLabel = (
  planned: number,
  remaining: number,
): string => `受託アイテムです。予定${planned}のうち、残りは${remaining}です`;

/** Whether this account holds the item in trust now. */
export const heldInTrust = (
  view: Pick<RoomHandoffView, "entrusted"> | null | undefined,
  itemId: string,
): boolean =>
  !!view && view.entrusted.some((handoff) => handoff.itemId === itemId);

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

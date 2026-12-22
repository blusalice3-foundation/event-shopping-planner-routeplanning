/**
 * Taking over the route of a member who is marked as paused (protocol 5.12;
 * SHR-TAKE-007 to 027): what is left of a member's execute list of a day,
 * which of it somebody has taken already, and which of it a device may take
 * now. Everything here is a pure function of what a device knows: the routes
 * the server delivered, the handoffs it uses, and its own items.
 *
 * The record of a takeover is a handoff document (`kind: "takeover"`); its
 * shape and steps are in `handoffs.ts`.
 */
import {
  handoffAnswerableBy,
  handoffReceiverUid,
  purchaseStateSettlesItem,
  type HandoffDocument,
} from "./handoffs";

/** The most items one write takes over (protocol 6.3). */
export const TAKEOVER_BATCH_LIMIT = 100;

/** What taking items of a paused member's execute list over came to. */
export interface TakeoverOutcome {
  /**
   * The records this request made, and those that were this account's
   * already (written ones without the server's times).
   */
  taken: readonly HandoffDocument[];
  /**
   * Not null: a part of the request was not taken, and nothing of that part
   * was written (somebody was first, or the mark was taken off: `paused`
   * false). The screen shows what can still be taken, and asks again.
   */
  changed: { paused: boolean } | null;
  /**
   * Whether the taken items are in this device's execute list by now. False:
   * they come in a moment later (the day is not compared yet).
   */
  placed: boolean;
  /**
   * Whether the list is in the order that was asked for (`TakeoverPlacement`)
   * by now. False without one, and when the items come in later: they go to
   * the end of their halls then.
   */
  ordered: boolean;
}

/**
 * The order the taken items come into this device's execute list in (design
 * 20.6): worked out on the screen, before the takeover is written.
 */
export interface TakeoverPlacement {
  /** The items of the day's list after the takeover, in their order. */
  order: readonly string[];
  /**
   * One item for each hall and priority, in the order the groups are gone
   * through (SHR-DEC-218).
   */
  groups: readonly string[];
}

/**
 * The day's list as it was before a takeover: giving the taken items back
 * right after puts it into this order again (SHR-DEC-222).
 */
export interface TakeoverRestore {
  dayKey: string;
  order: readonly string[];
}

/** What giving takeovers back came to. */
export interface GiveBackOutcome {
  /** The records that are given back now, as written. */
  returned: readonly HandoffDocument[];
  /** The handoffs that could not be given back. */
  failed: readonly string[];
}

/**
 * What the holder answers about the items somebody took over from their own
 * list (SHR-TAKE-020): `release` takes them out of the holder's list, `keep`
 * leaves them in it and tells whoever took them over.
 */
export type TakenOverAnswer = "release" | "keep";

/** What the holder's answer came to. */
export interface TakenOverAnswerOutcome {
  /** The records the answer is recorded for: they are not asked about again. */
  answered: readonly string[];
  /**
   * The records the list could not be changed for now (a day the user has
   * to settle first): they are asked about again.
   */
  later: readonly string[];
}

/** What a device knows of one member's execute list of one day. */
export interface RemainingInput {
  memberUid: string;
  dayKey: string;
  /** The member's execute list of the day, in order. */
  routeItemIds: readonly string[];
  /** The handoffs the device uses (`usableHandoffs`). */
  handoffs: readonly HandoffDocument[];
  /**
   * The purchase state of an item on this device; null when the device does
   * not have the item.
   */
  purchaseStatus(itemId: string): string | null;
}

/** What is left of a member's execute list of a day (SHR-DEC-179). */
export interface MemberRemaining {
  memberUid: string;
  dayKey: string;
  /**
   * The items that are not dealt with ("購入済", "売切", "欠席"), in the
   * order of the execute list; after them the items of takeovers that were
   * given back and are in the list no longer.
   */
  left: readonly string[];
  /**
   * Of `left`: the items somebody else has received and not dealt with (an
   * accepted handoff of any kind, whoever its holder is), with who has them.
   */
  takenBy: ReadonlyMap<string, string>;
  /** `left` without the taken ones: what still wants someone. */
  untaken: readonly string[];
  /**
   * Of `untaken`: the items with an open offer of the member as the holder.
   * The parties of the offer come first (SHR-DEC-188): a takeover leaves them
   * out, but for an offer to give that whoever takes over can answer.
   */
  offered: ReadonlyMap<string, HandoffDocument>;
}

/**
 * What is left of one member's execute list of one day, and who has taken
 * which of it (protocol 5.12, "残りと、引き継げるitem").
 */
export function describeRemaining(input: RemainingInput): MemberRemaining {
  const { memberUid, dayKey, handoffs } = input;
  const listed = new Set(input.routeItemIds);
  // Given back after the holder took them out of the list: still to be done.
  const returned = handoffs
    .filter(
      (handoff) =>
        handoff.kind === "takeover" &&
        handoff.status === "cancelled" &&
        handoff.holderUid === memberUid &&
        handoff.dayKey === dayKey &&
        !listed.has(handoff.itemId),
    )
    .map((handoff) => handoff.itemId);
  const left = [...input.routeItemIds, ...returned].filter((itemId) => {
    const status = input.purchaseStatus(itemId);
    return status !== null && !purchaseStateSettlesItem(status);
  });
  const wanted = new Set(left);
  const takenBy = new Map<string, string>();
  const offered = new Map<string, HandoffDocument>();
  for (const handoff of handoffs) {
    if (!wanted.has(handoff.itemId)) continue;
    if (handoff.status === "accepted") {
      const receiver = handoffReceiverUid(handoff);
      if (receiver !== null && receiver !== memberUid)
        takenBy.set(handoff.itemId, receiver);
    } else if (handoff.status === "open" && handoff.holderUid === memberUid)
      offered.set(handoff.itemId, handoff);
  }
  const untaken = left.filter((itemId) => !takenBy.has(itemId));
  for (const itemId of [...offered.keys()])
    if (takenBy.has(itemId)) offered.delete(itemId);
  return { memberUid, dayKey, left, takenBy, untaken, offered };
}

/**
 * The items of `remaining` that `uid` can take over now, in order: the
 * untaken ones, without those with an open offer `uid` cannot answer. An
 * open offer to give that `uid` can answer, and an open offer to take that
 * `uid` made itself, are taken with the rest (protocol 5.12).
 */
export function takeableItems(
  remaining: MemberRemaining,
  uid: string,
): string[] {
  if (uid === remaining.memberUid) return [];
  return remaining.untaken.filter((itemId) => {
    const offer = remaining.offered.get(itemId);
    if (!offer) return true;
    return offer.kind === "give"
      ? handoffAnswerableBy(offer, uid)
      : offer.createdByUid === uid;
  });
}

/** The items of `remaining` a takeover by `uid` leaves out: an offer is open. */
export const skippedForOffers = (
  remaining: MemberRemaining,
  uid: string,
): string[] => {
  const takeable = new Set(takeableItems(remaining, uid));
  return remaining.untaken.filter(
    (itemId) => remaining.offered.has(itemId) && !takeable.has(itemId),
  );
};

/** `items` in parts of at most `TAKEOVER_BATCH_LIMIT`, in order. */
export function takeoverBatches<T>(items: readonly T[]): T[][] {
  const parts: T[][] = [];
  for (let start = 0; start < items.length; start += TAKEOVER_BATCH_LIMIT)
    parts.push(items.slice(start, start + TAKEOVER_BATCH_LIMIT));
  return parts;
}

/**
 * The takeover records `uid` holds (accepted, taken by `uid`): what "まとめて
 * 返す" lists, and what leaves the items held in trust when it is given back.
 */
export const takeoversHeldBy = (
  handoffs: readonly HandoffDocument[],
  uid: string,
): HandoffDocument[] =>
  handoffs.filter(
    (handoff) =>
      handoff.kind === "takeover" &&
      handoff.status === "accepted" &&
      handoff.takerUid === uid,
  );

/**
 * The open offers to take that `uid` made whose holder is marked as paused
 * for the day of the offer: the device of `uid` makes them takeovers
 * (SHR-DEC-198).
 */
export const takesToConvert = (
  handoffs: readonly HandoffDocument[],
  uid: string,
  paused: (memberUid: string, dayKey: string) => boolean,
): HandoffDocument[] =>
  handoffs.filter(
    (handoff) =>
      handoff.kind === "take" &&
      handoff.status === "open" &&
      handoff.createdByUid === uid &&
      paused(handoff.holderUid, handoff.dayKey),
  );

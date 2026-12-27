/**
 * The handoff of an item of an execute list between two members of a room
 * (protocol 3.13, 4.5, 5.11; SHR-HAND-001 to 018): the document, who may take
 * which step, and what a device works out from the documents it watches.
 * Everything here is a pure function; the server and the sharing database
 * are reached by `data/sharingHandoffSync.ts`.
 *
 * One document stands for one holder and one item (`{holderUid}_{itemId}`).
 * An offer that has ended is opened again in the same document, so its
 * `rowVersion` only ever grows, by exactly one with each write.
 */
import {
  MEMBER_COLORS,
  ROOM_SETTINGS,
  type MemberColor,
} from "./roomDocuments";
import { SharingServerError } from "./serverErrors";
import { SHARING_LIMITS } from "./shareability";
import { MAP_LIMITS } from "./sharedMap";

/**
 * `give`: the holder offers the item. `take`: another member asks for it.
 * `takeover`: another member took the item over from a holder who is marked
 * as paused, without the holder's answer (`sharing-fs-v4`, protocol 4.6); such
 * a record is made accepted, and is never open or declined.
 */
export type HandoffKind = "give" | "take" | "takeover";

export type HandoffStatus =
  /** Offered; nobody has answered. */
  | "open"
  /** Agreed; whoever received the item has not dealt with it yet. */
  | "accepted"
  | "declined"
  | "cancelled"
  /** Whoever received the item has dealt with it. */
  | "done";

const KINDS: readonly HandoffKind[] = ["give", "take", "takeover"];
const STATUSES: readonly HandoffStatus[] = [
  "open",
  "accepted",
  "declined",
  "cancelled",
  "done",
];
/** The statuses of an offer that is over: such a document is opened again. */
const ENDED: readonly HandoffStatus[] = ["declined", "cancelled", "done"];

export interface HandoffDocument {
  /** `{holderUid}_{itemId}`: the document's ID. */
  handoffId: string;
  itemId: string;
  /** The day of the execute list, in the form the routes use (3.10, 3.11). */
  dayKey: string;
  /** Whose execute list the item leaves. */
  holderUid: string;
  /** Who is to receive it. Null: anyone (an offer to give only). */
  takerUid: string | null;
  kind: HandoffKind;
  status: HandoffStatus;
  /** Who made the offer: the holder of `give`, the taker of `take`. */
  createdByUid: string;
  /** Who accepted or declined. Null while open, and when cancelled. */
  respondedByUid: string | null;
  /**
   * The holder told that the item stays in their own execute list as well
   * (`sharing-fs-v4`, protocol 3.13). Only the record of a takeover carries
   * it; in every other handoff it is false.
   */
  holderKept: boolean;
  rowVersion: number;
  /**
   * When the offer was opened (again), and when it was last written, in
   * milliseconds of the server's time. Null where the device does not know
   * them yet: in what a write of this device returns.
   */
  createdAt: number | null;
  updatedAt: number | null;
}

export const handoffIdOf = (holderUid: string, itemId: string): string =>
  `${holderUid}_${itemId}`;

type Raw = Readonly<Record<string, unknown>>;
const isRaw = (value: unknown): value is Raw =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 1;
const isTime = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isFinite(value));
const utf8Bytes = (text: string): number =>
  new TextEncoder().encode(text).length;

const DOCUMENT_KEYS: readonly string[] = [
  "itemId",
  "dayKey",
  "holderUid",
  "takerUid",
  "kind",
  "status",
  "createdByUid",
  "respondedByUid",
  "holderKept",
  "rowVersion",
  "createdAt",
  "updatedAt",
];

/** Whether the parts of a document fit together as the rules ask (3.13). */
function coherent(
  value: Omit<HandoffDocument, "createdAt" | "updatedAt">,
): boolean {
  const { holderUid, takerUid, kind, status, respondedByUid } = value;
  if (value.handoffId !== handoffIdOf(holderUid, value.itemId)) return false;
  if (utf8Bytes(value.handoffId) > SHARING_LIMITS.itemIdMaxBytes) return false;
  if (value.dayKey.length < 1 || value.dayKey.length > MAP_LIMITS.dayKeyMax)
    return false;
  // "Anyone" is for an offer to give only. Nobody hands over to oneself.
  if (takerUid === null ? kind !== "give" : takerUid === holderUid)
    return false;
  if (value.createdByUid !== (kind === "give" ? holderUid : takerUid))
    return false;
  // Nobody has answered an open offer, and a cancelled one.
  if (
    respondedByUid === null
      ? status !== "open" && status !== "cancelled"
      : status === "open" || status === "cancelled"
  )
    return false;
  if (kind === "takeover") {
    // A takeover stands at once, by whoever took the item over; it is given
    // back (cancelled) or dealt with (done), and nothing else.
    if (status === "open" || status === "declined") return false;
    if (respondedByUid !== null && respondedByUid !== takerUid) return false;
  } else if (value.holderKept) {
    // Only the record of a takeover tells that the holder keeps the item.
    return false;
  }
  return Number.isInteger(value.rowVersion) && value.rowVersion >= 1;
}

/**
 * A handoff document as the server holds it, with its times in milliseconds
 * (null where the server has not set them yet). Null: not in the known
 * shape; such a document is not used.
 */
export function parseHandoffDocument(
  handoffId: string,
  value: unknown,
): HandoffDocument | null {
  if (!isRaw(value)) return null;
  if (
    Object.keys(value).length !== DOCUMENT_KEYS.length ||
    !DOCUMENT_KEYS.every((key) =>
      Object.prototype.hasOwnProperty.call(value, key),
    )
  )
    return null;
  const { itemId, dayKey, holderUid, takerUid, kind, status } = value;
  const { createdByUid, respondedByUid, holderKept, rowVersion } = value;
  const { createdAt, updatedAt } = value;
  if (
    !isText(itemId) ||
    !isText(dayKey) ||
    !isText(holderUid) ||
    !(takerUid === null || isText(takerUid)) ||
    !KINDS.includes(kind as HandoffKind) ||
    !STATUSES.includes(status as HandoffStatus) ||
    !isText(createdByUid) ||
    !(respondedByUid === null || isText(respondedByUid)) ||
    typeof holderKept !== "boolean" ||
    typeof rowVersion !== "number" ||
    !isTime(createdAt) ||
    !isTime(updatedAt)
  )
    return null;
  const handoff: HandoffDocument = {
    handoffId,
    itemId,
    dayKey,
    holderUid,
    takerUid,
    kind: kind as HandoffKind,
    status: status as HandoffStatus,
    createdByUid,
    respondedByUid,
    holderKept,
    rowVersion,
    createdAt,
    updatedAt,
  };
  return coherent(handoff) ? handoff : null;
}

/**
 * Who received the item of an offer that was accepted: whoever accepted an
 * offer to give (the taker field is not rewritten when "anyone" accepts,
 * SHR-DEC-062), the taker of an offer to take. Null while nobody has.
 */
export const handoffReceiverUid = (handoff: HandoffDocument): string | null =>
  handoff.status !== "accepted" && handoff.status !== "done"
    ? null
    : handoff.kind === "give"
      ? handoff.respondedByUid
      : handoff.takerUid;

/**
 * The member `uid` received the item from, by a handoff the server holds as
 * accepted and not done; null when there is none. The server reads the
 * handoff of that member and the item as the proof that `uid` may change the
 * content of the item (protocol 3.5; SHR-DEC-262, 268): an edit that is sent
 * names this member.
 */
export const acceptedHolderUid = (
  view: Pick<RoomHandoffView, "acceptedByItem"> | null | undefined,
  uid: string,
  itemId: string,
): string | null =>
  view?.acceptedByItem
    .get(itemId)
    ?.find((handoff) => handoffReceiverUid(handoff) === uid)?.holderUid ?? null;

const entrustedHolders = new WeakMap<
  readonly HandoffDocument[],
  ReadonlyMap<string, string>
>();

/**
 * The member this device's account holds the item from, or null when it
 * holds it from nobody: the item is one of those it received and has not
 * dealt with (`entrusted`), and no change of this device's user that deals
 * with it waits to be judged (`leaving`). While it holds the item, the
 * account changes the content of an item it did not add, but not the day and
 * not the protection level, and does not delete it (SHR-DEC-262 to 267). The
 * screens and the check before saving ask this; what the server takes is
 * told by `acceptedHolderUid`.
 */
export const entrustedHolderUid = (
  view: Pick<RoomHandoffView, "entrusted" | "leaving"> | null | undefined,
  itemId: string,
): string | null => {
  if (!view || view.leaving.has(itemId)) return null;
  let holders = entrustedHolders.get(view.entrusted);
  if (!holders) {
    holders = new Map(
      view.entrusted.map((handoff) => [handoff.itemId, handoff.holderUid]),
    );
    entrustedHolders.set(view.entrusted, holders);
  }
  return holders.get(itemId) ?? null;
};

/**
 * The ordinary handoffs (not takeovers) whose item `uid` received and has not
 * dealt with: accepted, and not done.
 */
export const receivedHeldBy = (
  handoffs: readonly HandoffDocument[],
  uid: string,
): HandoffDocument[] =>
  handoffs.filter(
    (handoff) =>
      handoff.kind !== "takeover" &&
      handoff.status === "accepted" &&
      handoffReceiverUid(handoff) === uid,
  );

/** The accounts a handoff names: the holder, the taker, whoever answered. */
export const handoffParties = (handoff: HandoffDocument): string[] => [
  ...new Set(
    [handoff.holderUid, handoff.takerUid, handoff.respondedByUid].filter(
      (uid): uid is string => uid !== null,
    ),
  ),
];

/** Who may accept or decline an open offer (4.5). */
const answers = (handoff: HandoffDocument, uid: string): boolean =>
  handoff.kind === "give"
    ? handoff.takerUid === uid ||
      (handoff.takerUid === null && handoff.holderUid !== uid)
    : handoff.holderUid === uid;

// ── the steps ──────────────────────────────────────────────────────────

/** A new offer, as the account that makes it describes it. */
export type HandoffOffer =
  /** "Hand over": the account's own item; `takerUid` null means anyone. */
  | { kind: "give"; itemId: string; dayKey: string; takerUid: string | null }
  /** "Take over": an item of `holderUid`'s execute list. */
  | { kind: "take"; itemId: string; dayKey: string; holderUid: string };

export const offerHolderUid = (uid: string, offer: HandoffOffer): string =>
  offer.kind === "give" ? uid : offer.holderUid;

/** The other side an offer names; null for an offer to anyone. */
export const offerCounterpartUid = (offer: HandoffOffer): string | null =>
  offer.kind === "give" ? offer.takerUid : offer.holderUid;

export const offerHandoffId = (uid: string, offer: HandoffOffer): string =>
  handoffIdOf(offerHolderUid(uid, offer), offer.itemId);

/**
 * What an account does with an offer that exists. The last three belong to
 * the takeover of a paused member's route (protocol 4.6):
 * - `return`: whoever took an item over gives it back;
 * - `keep`: the holder tells that the item stays in their own list as well;
 * - `finish`: "done", by whoever took the item over from the one who had
 *   received it (the rules look at that takeover; SHR-DEC-189).
 */
export type HandoffStep =
  | "accept"
  | "decline"
  | "cancel"
  | "done"
  | "return"
  | "keep"
  | "finish";

export type HandoffDecision =
  /** `handoff` is what has to be written (its times are the server's to set). */
  | { outcome: "write"; handoff: HandoffDocument; create: boolean }
  /** The document already is what the step wants, by this account. */
  | { outcome: "same-state"; handoff: HandoffDocument }
  /** The offer is in a state the step cannot start from (SHR-DEC-060, 064). */
  | { outcome: "settled"; handoff: HandoffDocument }
  /** There is no such document. */
  | { outcome: "gone" }
  /** The state would allow the step, but not for this account. */
  | { outcome: "forbidden"; handoff: HandoffDocument }
  /** Not an offer anybody can make (to oneself, a day that is too long). */
  | { outcome: "invalid" };

/**
 * What a new offer of `uid` does to the document of its holder and item
 * (protocol 5.11): created, opened again when the last offer has ended, and
 * not written while an offer is open or accepted (SHR-DEC-060).
 */
export function decideHandoffOffer(
  current: HandoffDocument | null,
  uid: string,
  offer: HandoffOffer,
): HandoffDecision {
  const holderUid = offerHolderUid(uid, offer);
  const takerUid = offer.kind === "give" ? offer.takerUid : uid;
  const opened: HandoffDocument = {
    handoffId: handoffIdOf(holderUid, offer.itemId),
    itemId: offer.itemId,
    dayKey: offer.dayKey,
    holderUid,
    takerUid,
    kind: offer.kind,
    status: "open",
    createdByUid: uid,
    respondedByUid: null,
    holderKept: false,
    rowVersion: current ? current.rowVersion + 1 : 1,
    createdAt: null,
    updatedAt: null,
  };
  if (
    uid === "" ||
    offer.itemId === "" ||
    holderUid === "" ||
    takerUid === "" ||
    !coherent(opened)
  )
    return { outcome: "invalid" };
  if (!current) return { outcome: "write", handoff: opened, create: true };
  if (ENDED.includes(current.status))
    return { outcome: "write", handoff: opened, create: false };
  return current.status === "open" &&
    current.createdByUid === uid &&
    current.kind === opened.kind &&
    current.takerUid === opened.takerUid &&
    current.dayKey === opened.dayKey
    ? { outcome: "same-state", handoff: current }
    : { outcome: "settled", handoff: current };
}

/** An item of a paused member's execute list that `uid` takes over. */
export interface TakeoverTarget {
  itemId: string;
  dayKey: string;
  holderUid: string;
}

/**
 * What taking an item over does to the document of its holder and item
 * (protocol 4.6, 5.12): the record is created, or made in the document of an
 * offer that has ended; an open offer to take that `uid` made itself becomes
 * the record (SHR-DEC-198). An open offer to give that `uid` can answer is
 * accepted as it is (it stays an ordinary handoff; SHR-TAKE-011). Any other
 * open offer, and an item somebody received and has not dealt with, is
 * settled: the item is not taken.
 */
export function decideTakeover(
  current: HandoffDocument | null,
  uid: string,
  target: TakeoverTarget,
): HandoffDecision {
  const record: HandoffDocument = {
    handoffId: handoffIdOf(target.holderUid, target.itemId),
    itemId: target.itemId,
    dayKey: target.dayKey,
    holderUid: target.holderUid,
    takerUid: uid,
    kind: "takeover",
    status: "accepted",
    createdByUid: uid,
    respondedByUid: uid,
    holderKept: false,
    rowVersion: current ? current.rowVersion + 1 : 1,
    createdAt: null,
    updatedAt: null,
  };
  if (
    uid === "" ||
    target.itemId === "" ||
    target.holderUid === "" ||
    !coherent(record)
  )
    return { outcome: "invalid" };
  if (!current) return { outcome: "write", handoff: record, create: true };
  if (ENDED.includes(current.status))
    return { outcome: "write", handoff: record, create: false };
  if (current.status === "open") {
    if (current.dayKey !== target.dayKey)
      return { outcome: "settled", handoff: current };
    if (current.kind === "take" && current.createdByUid === uid)
      return {
        outcome: "write",
        create: false,
        handoff: {
          ...current,
          kind: "takeover",
          status: "accepted",
          respondedByUid: uid,
          rowVersion: current.rowVersion + 1,
          updatedAt: null,
        },
      };
    return current.kind === "give" && answers(current, uid)
      ? decideHandoffStep(current, uid, "accept")
      : { outcome: "settled", handoff: current };
  }
  // Accepted: this account's own, or somebody was first.
  return handoffReceiverUid(current) === uid && current.dayKey === target.dayKey
    ? { outcome: "same-state", handoff: current }
    : { outcome: "settled", handoff: current };
}

/**
 * What a step of `uid` does to an offer (protocol 4.5). Of two members who
 * accept an offer to anyone, the second finds it settled.
 */
export function decideHandoffStep(
  current: HandoffDocument | null,
  uid: string,
  step: HandoffStep,
): HandoffDecision {
  if (!current) return { outcome: "gone" };
  const next = (
    status: HandoffStatus,
    respondedByUid: string | null,
  ): HandoffDecision => ({
    outcome: "write",
    create: false,
    handoff: {
      ...current,
      status,
      respondedByUid,
      rowVersion: current.rowVersion + 1,
      updatedAt: null,
    },
  });
  const settled: HandoffDecision = { outcome: "settled", handoff: current };
  const same: HandoffDecision = { outcome: "same-state", handoff: current };
  const forbidden: HandoffDecision = { outcome: "forbidden", handoff: current };
  if (step === "return") {
    if (current.kind !== "takeover") return settled;
    if (current.status === "cancelled")
      return current.takerUid === uid ? same : settled;
    if (current.status !== "accepted") return settled;
    return current.takerUid === uid ? next("cancelled", null) : forbidden;
  }
  if (step === "keep") {
    if (current.kind !== "takeover" || current.status !== "accepted")
      return settled;
    if (current.holderUid !== uid) return forbidden;
    return current.holderKept
      ? same
      : {
          outcome: "write",
          create: false,
          handoff: {
            ...current,
            holderKept: true,
            rowVersion: current.rowVersion + 1,
            updatedAt: null,
          },
        };
  }
  if (step === "finish") {
    // Whether this account took the item over from whoever received it is
    // the rules' to judge: they read that takeover.
    if (current.status === "done") return same;
    return current.status === "accepted"
      ? next("done", current.respondedByUid)
      : settled;
  }
  if (step === "done") {
    if (current.status === "done")
      return handoffReceiverUid(current) === uid ? same : settled;
    if (current.status !== "accepted") return settled;
    return handoffReceiverUid(current) === uid
      ? next("done", current.respondedByUid)
      : forbidden;
  }
  if (step === "cancel") {
    if (current.status === "cancelled")
      return current.createdByUid === uid ? same : settled;
    if (current.status !== "open") return settled;
    return current.createdByUid === uid ? next("cancelled", null) : forbidden;
  }
  const wanted: HandoffStatus = step === "accept" ? "accepted" : "declined";
  if (current.status !== "open")
    return current.respondedByUid === uid &&
      (current.status === wanted ||
        (step === "accept" && current.status === "done"))
      ? same
      : settled;
  if (!answers(current, uid)) return forbidden;
  // An offer to anyone cannot be declined: nobody in particular was asked.
  if (step === "decline" && current.takerUid === null) return forbidden;
  return next(wanted, uid);
}

/**
 * Why no new offer can be made for a holder and an item now (SHR-DEC-060):
 * an offer is open, or an accepted one has not been dealt with. Null when
 * one can.
 */
export const handoffProposalBlock = (
  current: HandoffDocument | null,
): "open" | "accepted" | null =>
  current?.status === "open" || current?.status === "accepted"
    ? current.status
    : null;

/** Said when an offer names a day the room's per-day settings do not hold. */
export const HANDOFF_DAY_NOT_SHARED_TEXT =
  "この日は、まだルームで共有されていないため、受け渡しできません。ホストの端末が通信できるときに、共有されます。";
/** Said when the item is not (known to be) in the holder's execute list. */
export const HANDOFF_NOT_IN_LIST_TEXT =
  "このアイテムが、渡す人の実行リストに入っていることを、確かめられませんでした。";

/**
 * A step that was not taken, with what the offer is now (null: it does not
 * exist). The screens choose their sentence from `code` and `handoff`.
 */
export class HandoffRefusedError extends SharingServerError {
  constructor(
    code: HandoffRefusalCode,
    readonly handoff: HandoffDocument | null,
  ) {
    super(code);
    this.name = "HandoffRefusedError";
  }
}

// ── what a device uses ─────────────────────────────────────────────────

export interface HandoffUseContext {
  /** The members of the room now. */
  activeUids: ReadonlySet<string>;
  /** Whether this device has the item. */
  itemExists(itemId: string): boolean;
  /**
   * The days the room's per-day settings name (3.10). Without it the day is
   * not looked at (a kept copy holds only what passed when it was made).
   */
  days?: ReadonlySet<string>;
}

/**
 * The handoffs a device uses (protocol 5.11): those whose parties are all
 * members of the room, whose item the device has, and whose day the room's
 * settings name (the rules check none of the three; SHR-DEC-062).
 */
export const usableHandoffs = (
  handoffs: readonly HandoffDocument[],
  context: HandoffUseContext,
): HandoffDocument[] =>
  handoffs.filter(
    (handoff) =>
      handoffParties(handoff).every((uid) => context.activeUids.has(uid)) &&
      context.itemExists(handoff.itemId) &&
      (context.days === undefined || context.days.has(handoff.dayKey)),
  );

/**
 * The handoffs this account is a party of whose item was deleted: a device
 * of a party deletes such a document (protocol 5.11).
 */
export const orphanedHandoffIds = (
  handoffs: readonly HandoffDocument[],
  uid: string,
  itemDeleted: (itemId: string) => boolean,
): string[] =>
  handoffs
    .filter(
      (handoff) =>
        handoffParties(handoff).includes(uid) && itemDeleted(handoff.itemId),
    )
    .map((handoff) => handoff.handoffId);

/**
 * The handoffs this account is a party of that stand in the way of a new
 * offer (open, or accepted and not dealt with) and name someone who is not a
 * member of the room any more. No device uses such a document, and the one
 * who left cannot answer it: a device of the party who stayed deletes it, so
 * that the item can be offered again (SHR-HAND-016, SHR-DEC-092). Nothing
 * while this account is not among the members itself.
 */
export const departedHandoffIds = (
  handoffs: readonly HandoffDocument[],
  uid: string,
  activeUids: ReadonlySet<string>,
): string[] =>
  activeUids.has(uid)
    ? handoffs
        .filter((handoff) => {
          const parties = handoffParties(handoff);
          return (
            handoffProposalBlock(handoff) !== null &&
            parties.includes(uid) &&
            parties.some((party) => !activeUids.has(party))
          );
        })
        .map((handoff) => handoff.handoffId)
    : [];

/**
 * The handoffs none of whose parties is a member of the room any more: they
 * left before the write that takes a member out deleted its handoffs, or
 * could not list them then. No party is there to delete such a document; the
 * host's device does (the rules let the host delete any; SHR-HAND-016,
 * SHR-DEC-092).
 */
export const abandonedHandoffIds = (
  handoffs: readonly HandoffDocument[],
  activeUids: ReadonlySet<string>,
): string[] =>
  handoffs
    .filter((handoff) =>
      handoffParties(handoff).every((party) => !activeUids.has(party)),
    )
    .map((handoff) => handoff.handoffId);

/** A member as the lists of handoffs name it. */
export interface HandoffPerson {
  uid: string;
  nickname: string;
  color: MemberColor;
}

/** What the screens read about the handoffs of one room. */
export interface RoomHandoffView {
  /**
   * `live`: worked out from what the server delivered in this connection.
   * `kept`: from what the device last received (while the server is not
   * reached, and after a restart before it is; SHR-DEC-063). Nothing is
   * written and no execute list is changed from a kept list.
   */
  source: "live" | "kept";
  /** When the list was received; null when not known. */
  asOf: number | null;
  /**
   * The open offers this account can answer (SHR-HAND-011): to give it an
   * item (it is named, or the offer is to anyone and another member's), and
   * to take an item of its own execute list.
   */
  incoming: readonly HandoffDocument[];
  /** The open offers this account made; it can cancel them. */
  outgoing: readonly HandoffDocument[];
  /**
   * The accepted handoffs whose item this account received and has not
   * dealt with (SHR-HAND-009): the "受託アイテム". Without the ones this
   * device's user has dealt with while the server has not been told yet
   * (SHR-DEC-108).
   */
  entrusted: readonly HandoffDocument[];
  /**
   * The items held in trust whose purchase state this device's user changed
   * to one that deals with them, and whose trust is not ended yet: that is
   * judged a moment after the last change, or, while the window of the items
   * held in trust is open, when it is closed (SHR-DEC-118, SHR-DEC-119).
   */
  leaving: ReadonlySet<string>;
  /** Every open offer of the room, by item: for the mark of a row. */
  openByItem: ReadonlyMap<string, readonly HandoffDocument[]>;
  /**
   * Every accepted handoff of the room that is not dealt with, by item: who
   * holds an item in trust or took it over, whoever that is. The
   * confirmation of a deletion names them (SHR-DEC-259).
   */
  acceptedByItem: ReadonlyMap<string, readonly HandoffDocument[]>;
  /**
   * For each pause mark that stands: how much of the member's execute list
   * of that day is left, and how much of it nobody has taken over yet
   * (SHR-TAKE-004; protocol 5.12). Without the marks whose list this device
   * does not know. Empty from a kept list.
   */
  paused: readonly PausedRemaining[];
  /**
   * By holder: the items somebody took over from that member and has not
   * dealt with or given back, unless the holder keeps them as well; and the
   * items of a member who is marked as paused that somebody received by an
   * ordinary handoff (SHR-DEC-243). They are left out of the holder's line on
   * the map (SHR-TAKE-019).
   */
  takenOver: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * The items of this account's own execute lists somebody took over, which
   * its user has not been asked about on this device yet (SHR-TAKE-020): the
   * question is put once for the day that is shown. Empty from a kept list.
   */
  unanswered: readonly HandoffDocument[];
  /**
   * The items this account took over that this device's execute list holds
   * no longer, while nothing of them is dealt with (SHR-TAKE-018): the user
   * took them out, and is asked whether they go back to their holder. Also
   * from the server's list while it is not reached; empty before it was.
   */
  dropped: readonly HandoffDocument[];
  /**
   * The items this account received by an ordinary handoff that this device's
   * execute list holds no longer, while nothing of them is dealt with: the
   * user took them out, and nobody goes for them now. The user is asked
   * whether the trust ends (the giver can then hand the item over again) or
   * the item comes back into the list. Also from the server's list while it
   * is not reached; empty before it was.
   */
  setAside: readonly HandoffDocument[];
  /**
   * By day this account is marked as paused for: how often its user changed
   * a purchase state or the execute list of that day, or made a step of a
   * handoff, since the mark was seen (SHR-TAKE-005). Only days with a count.
   */
  activity: Readonly<Record<string, number>>;
  /** The members the lists name, by account. */
  people: ReadonlyMap<string, HandoffPerson>;
  /**
   * How many steps of this account were refused in this session, by the code
   * that tells why (SHR-DEC-064): for the diagnostics only.
   */
  refused: Readonly<Record<HandoffRefusalCode, number>>;
}

/** Nothing is taken over: the same map every time. */
export const NO_TAKEN_OVER: ReadonlyMap<
  string,
  ReadonlySet<string>
> = new Map();

/** What is left of a paused member's execute list of a day, as counts. */
export interface PausedRemaining {
  memberUid: string;
  dayKey: string;
  /** Not dealt with ("購入済", "売切", "欠席" are). */
  left: number;
  /** Of them: taken by nobody yet. */
  untaken: number;
}

export const NO_PAUSED_REMAINING: readonly PausedRemaining[] = [];

/** Nothing to ask about: the same list every time. */
export const NO_UNANSWERED: readonly HandoffDocument[] = [];
export const NO_DROPPED: readonly HandoffDocument[] = [];
export const NO_SET_ASIDE: readonly HandoffDocument[] = [];
export const NO_ACTIVITY: Readonly<Record<string, number>> = {};

/** The two codes a refused step of a handoff is told apart by. */
export type HandoffRefusalCode =
  | "handoff_already_settled"
  | "handoff_target_gone";

export const NO_HANDOFF_REFUSALS: Readonly<Record<HandoffRefusalCode, number>> =
  { handoff_already_settled: 0, handoff_target_gone: 0 };

/** Whether `uid` may accept or decline an open offer (protocol 4.5). */
export const handoffAnswerableBy = (
  handoff: HandoffDocument,
  uid: string,
): boolean => answers(handoff, uid);

const byOpening = (a: HandoffDocument, b: HandoffDocument): number =>
  (a.createdAt ?? Number.MAX_SAFE_INTEGER) -
    (b.createdAt ?? Number.MAX_SAFE_INTEGER) ||
  (a.handoffId < b.handoffId ? -1 : a.handoffId > b.handoffId ? 1 : 0);

/**
 * The lists of one account, from the handoffs its device uses. They are
 * worked out anew from the documents each time, so nothing of them is lost
 * with a reload (SHR-HAND-009, SHR-HAND-011). `finishing`: what this device
 * still owes the server a "done" for; those are held in trust no longer.
 * `paused`: whether a member is marked as paused for a day, as far as the
 * device knows.
 */
export function describeHandoffs(
  usable: readonly HandoffDocument[],
  uid: string,
  finishing: HandoffFinishing = {},
  paused: (memberUid: string, dayKey: string) => boolean = () => false,
): Pick<
  RoomHandoffView,
  | "incoming"
  | "outgoing"
  | "entrusted"
  | "openByItem"
  | "acceptedByItem"
  | "takenOver"
> {
  const ordered = [...usable].sort(byOpening);
  const openByItem = new Map<string, HandoffDocument[]>();
  const acceptedByItem = new Map<string, HandoffDocument[]>();
  let takenOver: Map<string, Set<string>> | null = null;
  for (const handoff of ordered) {
    if (handoff.status === "accepted") {
      const list = acceptedByItem.get(handoff.itemId) ?? [];
      list.push(handoff);
      acceptedByItem.set(handoff.itemId, list);
    }
    if (
      handoff.status === "accepted" &&
      (handoff.kind === "takeover"
        ? !handoff.holderKept
        : // An ordinary handoff takes the item out of the holder's list, but
          // the device of a member who is away has not done so yet: somebody
          // else has the item all the same (SHR-DEC-243).
          paused(handoff.holderUid, handoff.dayKey))
    ) {
      takenOver ??= new Map();
      const items = takenOver.get(handoff.holderUid) ?? new Set<string>();
      items.add(handoff.itemId);
      takenOver.set(handoff.holderUid, items);
    }
    if (handoff.status !== "open") continue;
    const list = openByItem.get(handoff.itemId) ?? [];
    list.push(handoff);
    openByItem.set(handoff.itemId, list);
  }
  return {
    incoming: ordered.filter(
      (handoff) => handoff.status === "open" && answers(handoff, uid),
    ),
    outgoing: ordered.filter(
      (handoff) => handoff.status === "open" && handoff.createdByUid === uid,
    ),
    entrusted: ordered.filter(
      (handoff) =>
        handoff.status === "accepted" &&
        handoffReceiverUid(handoff) === uid &&
        finishing[handoff.handoffId] !== handoff.rowVersion,
    ),
    openByItem,
    acceptedByItem,
    takenOver: takenOver ?? NO_TAKEN_OVER,
  };
}

// ── the device's own execute list ──────────────────────────────────────

/**
 * By handoff: the `rowVersion` up to which this device has done its own
 * side's change of the execute list (protocol 5.11). It is what keeps an
 * item the holder put back into the list after handing it over from being
 * taken out again.
 */
export type HandoffApplied = Readonly<Record<string, number>>;

/** A change this device has to make to its own execute list. */
export interface HandoffMove {
  handoffId: string;
  /** The version of the document the move was worked out from. */
  rowVersion: number;
  itemId: string;
  dayKey: string;
  /** `add`: at a temporary position. `remove`: without asking. */
  move: "add" | "remove";
}

/**
 * The version of the document with which this account's own change of the
 * execute list fell due, and the change; null when the handoff asks nothing
 * of this account's list (protocol 5.11, the table of the device's part).
 *
 * Every write advances the version by one and the steps of one offer follow
 * each other (open, accepted, done), so the version of an earlier step is
 * known from the present one.
 */
function ownMove(
  handoff: HandoffDocument,
  uid: string,
): { move: "add" | "remove"; dueVersion: number } | null {
  const { status, rowVersion } = handoff;
  if (handoff.kind === "takeover") {
    // The holder's list is not touched while the takeover stands: the holder
    // is asked once they are back (protocol 5.12). An item that is given
    // back comes into the holder's list again, should it have left it
    // (SHR-TAKE-021); the device waits with that while the holder is marked
    // as paused (`holderTakesBack`).
    if (handoff.holderUid === uid)
      return status === "cancelled"
        ? { move: "add", dueVersion: rowVersion }
        : null;
    // Whoever took the item over holds it from the write on; the holder's
    // answer ("I keep it") is one more write.
    if (handoff.takerUid !== uid || status !== "accepted") return null;
    return {
      move: "add",
      dueVersion: rowVersion - (handoff.holderKept ? 1 : 0),
    };
  }
  if (handoff.holderUid === uid)
    // The item left this account's list when the offer was accepted, also
    // when whoever received it has dealt with it since.
    return status === "accepted"
      ? { move: "remove", dueVersion: rowVersion }
      : status === "done"
        ? { move: "remove", dueVersion: rowVersion - 1 }
        : null;
  if (handoff.kind === "give")
    return status === "accepted" && handoff.respondedByUid === uid
      ? { move: "add", dueVersion: rowVersion }
      : null;
  // Whoever asks to take an item over holds it from the moment of asking
  // (SHR-HAND-005); the holder's agreement changes nothing of this list.
  if (handoff.takerUid !== uid) return null;
  return status === "open"
    ? { move: "add", dueVersion: rowVersion }
    : status === "accepted"
      ? { move: "add", dueVersion: rowVersion - 1 }
      : null;
}

/**
 * The changes this device still has to make to its own execute list: one
 * for each handoff and version, never again once it is recorded as done.
 */
export function dueHandoffMoves(
  usable: readonly HandoffDocument[],
  uid: string,
  applied: HandoffApplied,
): HandoffMove[] {
  const moves: HandoffMove[] = [];
  for (const handoff of usable) {
    const own = ownMove(handoff, uid);
    if (!own || (applied[handoff.handoffId] ?? 0) >= own.dueVersion) continue;
    moves.push({
      handoffId: handoff.handoffId,
      rowVersion: handoff.rowVersion,
      itemId: handoff.itemId,
      dayKey: handoff.dayKey,
      move: own.move,
    });
  }
  return moves;
}

/**
 * Whether the move is the holder's own list taking in an item that was taken
 * over from it and given back (protocol 5.12).
 */
export const holderTakesBack = (
  handoff: HandoffDocument,
  uid: string,
): boolean =>
  handoff.kind === "takeover" &&
  handoff.status === "cancelled" &&
  handoff.holderUid === uid;

/**
 * By takeover record: the `rowVersion` at which the holder's device asked
 * its user what becomes of the item in their own list (protocol 5.12).
 */
export type HandoffAsked = Readonly<Record<string, number>>;

/**
 * The takeovers of `uid`'s own items the device has not asked about yet
 * (SHR-TAKE-020): standing, and not asked about at the version at which the
 * item was taken over. One that is given back and taken over again has a new
 * version, and is asked about again.
 *
 * "The holder keeps it" is one more write to the same record, so the version
 * the question belongs to is the one before it. That the holder keeps the
 * item is the answer of one device: another device of the same account asks
 * about its own list all the same (SHR-DEC-202).
 */
export const takeoversToAnswer = (
  usable: readonly HandoffDocument[],
  uid: string,
  asked: HandoffAsked,
): HandoffDocument[] =>
  usable.filter(
    (handoff) =>
      handoff.kind === "takeover" &&
      handoff.status === "accepted" &&
      handoff.holderUid === uid &&
      (asked[handoff.handoffId] ?? 0) <
        handoff.rowVersion - (handoff.holderKept ? 1 : 0),
  );

/**
 * The record without the handoffs the server no longer holds. A document
 * that is deleted and made again starts at version 1; an entry of its
 * earlier life would hide what the new one asks for.
 */
export function pruneHandoffApplied(
  applied: HandoffApplied,
  presentIds: ReadonlySet<string>,
): HandoffApplied {
  const kept = Object.entries(applied).filter(([id]) => presentIds.has(id));
  return kept.length === Object.keys(applied).length
    ? applied
    : Object.fromEntries(kept);
}

/**
 * The accepted handoffs this account received whose item it has handed on
 * since (SHR-DEC-059): its device marks them as done. A handoff counts as
 * handed on when a later offer of the same item with this account as the
 * holder was accepted; one that was declined or cancelled leaves it as it is.
 */
export function handoffsToFinish(
  usable: readonly HandoffDocument[],
  uid: string,
): HandoffDocument[] {
  const passedOn = usable.filter(
    (handoff) =>
      handoff.holderUid === uid &&
      (handoff.status === "accepted" || handoff.status === "done"),
  );
  return usable.filter(
    (received) =>
      received.status === "accepted" &&
      handoffReceiverUid(received) === uid &&
      passedOn.some(
        (later) =>
          later.itemId === received.itemId &&
          // Opened after this account received the item. Times the server
          // has not told yet decide nothing.
          later.createdAt !== null &&
          received.updatedAt !== null &&
          later.createdAt > received.updatedAt,
      ),
  );
}

/**
 * The accepted handoffs whose item somebody else received, and which this
 * account took over from that member since (protocol 5.12, SHR-DEC-189): the
 * member held the item in trust when they were marked as paused. The device
 * of whoever took the item over marks such a handoff as done (step `finish`).
 */
export function inheritedHandoffsToFinish(
  usable: readonly HandoffDocument[],
  uid: string,
): HandoffDocument[] {
  const taken = new Set(
    usable
      .filter(
        (handoff) =>
          handoff.kind === "takeover" &&
          handoff.status === "accepted" &&
          handoff.takerUid === uid,
      )
      .map((handoff) => handoff.handoffId),
  );
  if (!taken.size) return [];
  return usable.filter((received) => {
    if (received.status !== "accepted") return false;
    const receiver = handoffReceiverUid(received);
    return (
      receiver !== null &&
      receiver !== uid &&
      // The record of the same item with the receiver as its holder.
      received.holderUid !== receiver &&
      taken.has(handoffIdOf(receiver, received.itemId))
    );
  });
}

/**
 * By handoff: the `rowVersion` of an accepted handoff whose item the account
 * that received it has dealt with since: it changed the purchase record of
 * the item (SHR-HAND-010). Its device marks such a handoff as done once the
 * server can be reached; what is owed is kept across a reload.
 */
export type HandoffFinishing = Readonly<Record<string, number>>;

/**
 * The purchase states that deal with an item: nothing of it is left to buy
 * (SHR-DEC-107, SHR-DEC-122). "限数" is not one of them: a part of the
 * planned number is still to be bought, and the item stays in trust until
 * the whole number is bought (then it is "購入済").
 */
const DEALT_PURCHASE_STATES: readonly string[] = [
  "Purchased",
  "SoldOut",
  "Absent",
];

/** Whether nothing of an item in this purchase state is left to buy. */
export const purchaseStateSettlesItem = (purchaseStatus: string): boolean =>
  DEALT_PURCHASE_STATES.includes(purchaseStatus);

/**
 * An item's purchase state with the number bought of it: what tells whether
 * the user changed the purchase of the item (the price and the note do not).
 */
export interface PurchaseStanding {
  purchaseStatus: string;
  limitedPurchasedQuantity?: number | null;
}

/**
 * Whether a change of the purchase record deals with an item held in trust
 * (SHR-HAND-010, SHR-DEC-107, SHR-DEC-122): the item was put into a state
 * that settles it (bought, sold out, absent). Buying a part of it ("限数"),
 * putting it off ("後回し", "遅参") or back to "未購入" is not that, and
 * neither is a price or a note.
 */
export function purchaseDealsWithItem(
  before: PurchaseStanding,
  after: PurchaseStanding,
): boolean {
  return (
    DEALT_PURCHASE_STATES.includes(after.purchaseStatus) &&
    before.purchaseStatus !== after.purchaseStatus
  );
}

const entrustedTo = (handoff: HandoffDocument, uid: string): boolean =>
  handoff.status === "accepted" && handoffReceiverUid(handoff) === uid;

/**
 * `finishing` with the handoffs of one item this account holds in trust
 * added. The same object when there is nothing to add.
 */
export function noteHandoffsFinished(
  finishing: HandoffFinishing,
  handoffs: readonly HandoffDocument[],
  uid: string,
  itemId: string,
): HandoffFinishing {
  const owed = handoffs.filter(
    (handoff) =>
      handoff.itemId === itemId &&
      entrustedTo(handoff, uid) &&
      finishing[handoff.handoffId] !== handoff.rowVersion,
  );
  return owed.length
    ? {
        ...finishing,
        ...Object.fromEntries(
          owed.map((handoff) => [handoff.handoffId, handoff.rowVersion]),
        ),
      }
    : finishing;
}

/**
 * What of `finishing` still holds for the handoffs the server delivered: the
 * handoff is accepted, this account received it, and it has the version the
 * note was made for. The same object when all of it holds.
 */
export function pruneHandoffFinishing(
  finishing: HandoffFinishing,
  handoffs: readonly HandoffDocument[],
  uid: string,
): HandoffFinishing {
  const byId = new Map(handoffs.map((handoff) => [handoff.handoffId, handoff]));
  const kept = Object.entries(finishing).filter(([id, version]) => {
    const handoff = byId.get(id);
    return (
      !!handoff && entrustedTo(handoff, uid) && handoff.rowVersion === version
    );
  });
  return kept.length === Object.keys(finishing).length
    ? finishing
    : Object.fromEntries(kept);
}

/** The handoffs in use that `finishing` asks to be marked as done. */
export const dueHandoffFinishes = (
  finishing: HandoffFinishing,
  usable: readonly HandoffDocument[],
  uid: string,
): HandoffDocument[] =>
  usable.filter(
    (handoff) =>
      entrustedTo(handoff, uid) &&
      finishing[handoff.handoffId] === handoff.rowVersion,
  );

// ── what the device keeps (design 5.2, SHR-DEC-063) ────────────────────

/** The handoffs a device last received, as far as it used them. */
export interface HandoffCopy {
  receivedAt: number;
  handoffs: HandoffDocument[];
  /** The members of the room at that time. */
  people: HandoffPerson[];
}

/**
 * The one record a device keeps about the handoffs of a room (store
 * `sharingRoomState`, key `handoffs/{roomId}`).
 */
export interface HandoffDeviceRecord {
  /** The account it was made for; another account's record is not used. */
  uid: string;
  applied: Record<string, number>;
  /** Null: nothing was received yet. */
  copy: HandoffCopy | null;
  /**
   * The handoffs this device still has to mark as done (`HandoffFinishing`).
   * Left out while there is none (and in records written before stage 7).
   */
  finishing?: Record<string, number>;
  /**
   * By takeover record: the `rowVersion` with which this device took an item
   * over that its own execute list held already. Such an item stays in the
   * list when the takeover is given back. Left out while there is none.
   */
  heldBefore?: Record<string, number>;
  /**
   * By takeover record of this account's own items: the `rowVersion` at
   * which the user was asked what becomes of the item in their own list
   * (`HandoffAsked`). Left out while there is none.
   */
  asked?: Record<string, number>;
}

export const HANDOFF_RECORD_LIMITS = {
  /** Five members and 600 items: no room has more handoffs in use. */
  handoffs: ROOM_SETTINGS.maxMembers * SHARING_LIMITS.roomItemCount,
  applied: 2 * ROOM_SETTINGS.maxMembers * SHARING_LIMITS.roomItemCount,
  people: 20,
} as const;

/** The kept copy, cut to what the record holds: this account's own first. */
export function buildHandoffCopy(
  usable: readonly HandoffDocument[],
  uid: string,
  people: readonly HandoffPerson[],
  receivedAt: number,
): HandoffCopy {
  const own = usable.filter((handoff) => handoffParties(handoff).includes(uid));
  const others = usable.filter(
    (handoff) => !handoffParties(handoff).includes(uid),
  );
  return {
    receivedAt,
    handoffs: [...own, ...others]
      .slice(0, HANDOFF_RECORD_LIMITS.handoffs)
      .map((handoff) => ({ ...handoff })),
    people: people
      .slice(0, HANDOFF_RECORD_LIMITS.people)
      .map(({ uid: account, nickname, color }) => ({
        uid: account,
        nickname,
        color,
      })),
  };
}

function parsePerson(value: unknown): HandoffPerson | null {
  if (!isRaw(value)) return null;
  const { uid, nickname, color } = value;
  return isText(uid) &&
    typeof nickname === "string" &&
    MEMBER_COLORS.includes(color as MemberColor)
    ? { uid, nickname, color: color as MemberColor }
    : null;
}

function parseCopy(value: unknown): HandoffCopy | null {
  if (!isRaw(value)) return null;
  const { receivedAt, handoffs, people } = value;
  if (
    typeof receivedAt !== "number" ||
    !Number.isFinite(receivedAt) ||
    !Array.isArray(handoffs) ||
    handoffs.length > HANDOFF_RECORD_LIMITS.handoffs ||
    !Array.isArray(people) ||
    people.length > HANDOFF_RECORD_LIMITS.people
  )
    return null;
  const read: HandoffDocument[] = [];
  for (const entry of handoffs) {
    if (!isRaw(entry) || typeof entry.handoffId !== "string") return null;
    const { handoffId, ...fields } = entry;
    const handoff = parseHandoffDocument(handoffId, fields);
    if (!handoff) return null;
    read.push(handoff);
  }
  const persons: HandoffPerson[] = [];
  for (const entry of people) {
    const person = parsePerson(entry);
    if (!person) return null;
    persons.push(person);
  }
  return { receivedAt, handoffs: read, people: persons };
}

/**
 * The record as stored. Null: not in the known shape; such a record counts
 * as absent (the device then asks the server before it shows anything).
 */
export function parseHandoffDeviceRecord(
  value: unknown,
): HandoffDeviceRecord | null {
  if (!isRaw(value)) return null;
  const { uid, applied, copy, finishing, heldBefore, asked } = value;
  if (!isText(uid) || !isRaw(applied)) return null;
  const versions = (
    record: Record<string, unknown>,
    limit: number,
  ): Record<string, number> | null => {
    const entries = Object.entries(record);
    return entries.length <= limit &&
      entries.every(
        ([, version]) =>
          typeof version === "number" &&
          Number.isInteger(version) &&
          version >= 1,
      )
      ? (Object.fromEntries(entries) as Record<string, number>)
      : null;
  };
  const done = versions(applied, HANDOFF_RECORD_LIMITS.applied);
  if (!done) return null;
  const kept = copy === null || copy === undefined ? null : parseCopy(copy);
  if (copy !== null && copy !== undefined && !kept) return null;
  let owed: Record<string, number> | null = {};
  if (finishing !== null && finishing !== undefined) {
    owed = isRaw(finishing)
      ? versions(finishing, HANDOFF_RECORD_LIMITS.handoffs)
      : null;
    if (!owed) return null;
  }
  let held: Record<string, number> | null = {};
  if (heldBefore !== null && heldBefore !== undefined) {
    held = isRaw(heldBefore)
      ? versions(heldBefore, HANDOFF_RECORD_LIMITS.handoffs)
      : null;
    if (!held) return null;
  }
  let answered: Record<string, number> | null = {};
  if (asked !== null && asked !== undefined) {
    answered = isRaw(asked)
      ? versions(asked, HANDOFF_RECORD_LIMITS.handoffs)
      : null;
    if (!answered) return null;
  }
  return {
    uid,
    applied: done,
    copy: kept,
    ...(Object.keys(owed).length ? { finishing: owed } : {}),
    ...(Object.keys(held).length ? { heldBefore: held } : {}),
    ...(Object.keys(answered).length ? { asked: answered } : {}),
  };
}

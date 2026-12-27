/**
 * The handoffs of one room on this device (protocol 5.11; SHR-HAND-001 to
 * 018): watches the room's handoff documents while the room is followed,
 * works out what the screens show, writes the steps the user takes, and
 * keeps a copy of what it last received together with the record of what it
 * already did to its own execute list (design 5.2, 19.3; SHR-DEC-063).
 *
 * Nothing here goes through the outbox: every write is made while the room
 * is connected, or not at all (SHR-HAND-015). From a kept copy nothing is
 * written and no execute list is changed.
 */
import type {
  ExternalRouteItemOutcome,
  ExternalRoutePort,
} from "../../../app/ports/ExternalRoutePort";
import {
  buildHandoffCopy,
  decideHandoffOffer,
  decideHandoffStep,
  decideTakeover,
  describeHandoffs,
  dueHandoffMoves,
  dueHandoffFinishes,
  handoffIdOf,
  handoffsToFinish,
  holderTakesBack,
  inheritedHandoffsToFinish,
  noteHandoffsFinished,
  NO_ACTIVITY,
  NO_DROPPED,
  NO_PAUSED_REMAINING,
  NO_SET_ASIDE,
  NO_UNANSWERED,
  receivedHeldBy,
  purchaseDealsWithItem,
  purchaseStateSettlesItem,
  HANDOFF_DAY_NOT_SHARED_TEXT,
  HANDOFF_NOT_IN_LIST_TEXT,
  HandoffRefusedError,
  NO_HANDOFF_REFUSALS,
  offerCounterpartUid,
  offerHandoffId,
  offerHolderUid,
  abandonedHandoffIds,
  departedHandoffIds,
  orphanedHandoffIds,
  parseHandoffDeviceRecord,
  pruneHandoffApplied,
  pruneHandoffFinishing,
  takeoversToAnswer,
  type HandoffFinishing,
  type PurchaseStanding,
  usableHandoffs,
  type HandoffDecision,
  type HandoffDeviceRecord,
  type HandoffDocument,
  type HandoffOffer,
  type HandoffPerson,
  type HandoffRefusalCode,
  type HandoffStep,
  type PausedRemaining,
  type RoomHandoffView,
} from "../domain/handoffs";
import {
  handoffAddedText,
  handoffDepartureNotices,
  handoffEndedUnheldNoticesBetween,
  handoffNoticesBetween,
  handoffRemovedText,
} from "../domain/handoffTexts";
import type { PauseDocument } from "../domain/pauses";
import type { MemberDocument } from "../domain/roomDocuments";
import {
  isSharingServerError,
  SharingServerError,
} from "../domain/serverErrors";
import {
  describeRemaining,
  takeoverBatches,
  takeoversHeldBy,
  takesToConvert,
  type GiveBackOutcome,
  type MemberRemaining,
  type TakenOverAnswer,
  type TakenOverAnswerOutcome,
  type TakeoverOutcome,
  type TakeoverPlacement,
  type TakeoverRestore,
} from "../domain/takeovers";
import {
  takeoverAddedText,
  takeoverNoticesBetween,
  takeoverTakenBackText,
} from "../domain/takeoverTexts";
import type { SharingRuntime } from "../types";
import type {
  HandoffEntry,
  HandoffWriteResult,
  SharingServerApi,
  TakeoverWriteResult,
} from "./sharingServerApi";

/** What could not be done now (a move, a cleanup) is tried again after this. */
export const HANDOFF_RETRY_MS = 5_000;
/**
 * While the user is in the middle of an operation, an item that leaves the
 * list waits; whether the operation is over is looked at this often (the
 * candidate filter's interval).
 */
export const HANDOFF_HOLD_CHECK_MS = 250;
/**
 * An offer that names someone who is no member of the room has to stay so
 * for this long before the device of the party who stayed deletes it
 * (SHR-DEC-092): the lists of the members and of the handoffs arrive apart,
 * and an offer of someone who has just joined may be there before its maker.
 */
export const HANDOFF_GONE_WAIT_MS = 10_000;
/**
 * A change of an item's purchase state is judged this long after the last
 * one (SHR-DEC-119): with the control that goes on to the next state at each
 * press, the states in between are passed, not chosen.
 */
export const HANDOFF_PURCHASE_SETTLE_MS = 3_000;
/**
 * What became of takeovers is told this long after the first change that was
 * seen: several items are given back, or kept, with one write each, and the
 * writes arrive apart. One notice then names them all (SHR-TAKE-022).
 */
export const TAKEOVER_NOTICE_WAIT_MS = 1_500;
/** The kept copy is written again at least this often while lists arrive. */
export const HANDOFF_COPY_GAP_MS = 2 * 60_000;
/** How many takeovers are given back at the same time. */
const GIVE_BACK_AT_ONCE = 8;

/**
 * What a change of this device's execute list came to. `later`: not now (a
 * day the user has to settle first); the move is asked for again.
 */
export type HandoffMoveOutcome = ExternalRouteItemOutcome;

/**
 * The application's way to put one item into this device's execute list of
 * a day, or to take it out, and to tell whether the user is in the middle of
 * an operation. The session asks for one move for each handoff and version.
 * Without it the session works the moves out and makes none.
 */
export type HandoffRoutePort = Pick<
  ExternalRoutePort,
  "changeRouteItems" | "userIsOperating"
>;

export type HandoffStore = Pick<
  SharingRuntime,
  "readHandoffRecord" | "storeHandoffRecord"
>;

export interface HandoffDependencies {
  store: HandoffStore;
  routes?: HandoffRoutePort;
}

/** What the sync session lends to the handoffs of one room. */
export interface HandoffRoom {
  roomId: string;
  eventName: string;
  uid: string;
  server: SharingServerApi;
  /** The room is followed and the server can be reached. */
  live: () => boolean;
  /**
   * Tells the user something once; `announce`: also on the screen.
   * `addedItemId`: the notice says that this item came into this device's
   * execute list by a handoff. `own`: it records what this account did
   * itself (SHR-DEC-241).
   */
  notify: (
    text: string,
    announce: boolean,
    addedItemId?: string,
    own?: boolean,
  ) => void;
  /** How the lists and notices name an item (circle and title). */
  itemLabel: (itemId: string) => string;
  now: () => number;
  /** Runs `work` after `ms` unless the room has ended by then. */
  later: (work: () => void, ms: number) => void;
  publish: () => void;
  /** A listener ended: the room's connection decides what follows. */
  listenerFailed: (error: unknown) => void;
  /** The members of the room; null until the server has told. */
  members: () => readonly MemberDocument[] | null;
  /** What the room knows of an item. */
  itemState: (itemId: string) => "here" | "deleted" | "unknown";
  /** Whether the event on this device holds the item. */
  hasItem: (itemId: string) => boolean;
  /** The days the room's per-day settings name; null until known. */
  days: () => ReadonlySet<string> | null;
  /** The route of the day was compared with the server's (SHR-DEV-005). */
  routeCompared: (dayKey: string) => boolean;
  /**
   * Whether a member's execute list of a day holds the item: this device's
   * own list, or the route the server delivered. Null: not known.
   */
  holds: (uid: string, dayKey: string, itemId: string) => boolean | null;
  /**
   * A member's execute list of a day, in order: this device's own list, or
   * the route the server delivered. Null: not known.
   */
  routeItems: (uid: string, dayKey: string) => readonly string[] | null;
  /**
   * The purchase state of an item on this device; null when the device has
   * not got the item.
   */
  purchaseStatus: (itemId: string) => string | null;
  /** Whether the item, as this device has it, is one of the day. */
  itemOfDay: (itemId: string, dayKey: string) => boolean;
  /** The pause marks that stand, as far as the device uses them. */
  pauses: () => readonly PauseDocument[];
  /**
   * Why the server refused a write that the document itself allows: the
   * room, the membership, or the other side an offer names.
   */
  refusalCause: (
    error: unknown,
    counterpartUid: string | null,
  ) => Promise<SharingServerError>;
}

export interface HandoffSession {
  /** Attaches the listener; returns the function that detaches it. */
  connect(): () => void;
  /** Something the lists are worked out from may have changed. */
  changed(): void;
  /**
   * The room stopped. `ended`: it is over for this device; what was kept
   * about its handoffs is deleted.
   */
  stopped(ended: boolean): void;
  view(): RoomHandoffView | null;
  /** A new offer of this account. Rejects with a `SharingServerError`. */
  propose(offer: HandoffOffer): Promise<HandoffDocument>;
  /** A step of this account on an offer. Rejects likewise. */
  answer(handoffId: string, step: HandoffStep): Promise<HandoffDocument>;
  /**
   * What is left of a member's execute list of a day, and who has taken
   * which of it (protocol 5.12), from the server's list of this connection.
   * Null while that, or the member's list, is not known.
   */
  remainingOf(memberUid: string, dayKey: string): MemberRemaining | null;
  /**
   * This account takes items of the execute list of a member who is marked
   * as paused for the day over (SHR-TAKE-007 to 012): the records are
   * written, all of one part (100 items) or none of it, and the items are
   * put into this device's execute list: in the order of `placement`, or,
   * without one, after the last item of their hall. Rejects with a
   * `SharingServerError` while the room is not connected.
   */
  takeOver(
    holderUid: string,
    dayKey: string,
    itemIds: readonly string[],
    placement?: TakeoverPlacement,
  ): Promise<TakeoverOutcome>;
  /**
   * This account gives items it took over back (SHR-DEC-212): each record is
   * written, and then the item leaves this device's execute list, unless the
   * list held it before the takeover. With `restore`, the list of that day
   * is put into the order it names afterwards (SHR-DEC-222). Rejects while
   * the room is not connected.
   */
  giveBack(
    handoffIds: readonly string[],
    restore?: TakeoverRestore,
  ): Promise<GiveBackOutcome>;
  /**
   * The answer of this device's user about items of their own list somebody
   * took over (SHR-TAKE-020). `release`: the items leave this device's
   * execute list; the records stay as they are. `keep`: the list stays, and
   * each record is told that the holder keeps the item (a write that is not
   * tried again when it fails: only the notice to whoever took the item over
   * is missing then). Either way the device does not ask about these records
   * again. Works without a connection, but for the writes of `keep`.
   */
  answerTakenOver(
    handoffIds: readonly string[],
    answer: TakenOverAnswer,
  ): Promise<TakenOverAnswerOutcome>;
  /**
   * The items this account took over and its user took out of the execute
   * list come into it again, where they were (SHR-TAKE-018: the user did not
   * want them to go back to their holder). Resolves with whether the list
   * holds them all again.
   */
  putBack(handoffIds: readonly string[]): Promise<boolean>;
  /**
   * This device's user changed the purchase state of an item (or the number
   * bought), from `before` to `after`; `before` null: the item is back at
   * what the server holds, which only matters to a change that is not judged
   * yet. The change is judged from the state before the first press to the
   * state the item rests at: `HANDOFF_PURCHASE_SETTLE_MS` after the last
   * change, or, while the window of the items held in trust is open, when it
   * is closed (SHR-DEC-118, SHR-DEC-119). If the item is dealt with by then
   * (SHR-DEC-107, SHR-DEC-122), a handoff the account holds it in trust by is marked as
   * done (SHR-HAND-010): at once, or, while the server cannot be reached,
   * once it can. This device shows the item as held in trust no longer from
   * that moment on (SHR-DEC-108).
   */
  purchaseChanged(
    itemId: string,
    before: PurchaseStanding | null,
    after: PurchaseStanding,
  ): void;
  /**
   * The window of the items held in trust is open (`kept`), or was closed:
   * while it is open no change is judged, and all of them are when it is
   * closed (SHR-DEC-118).
   */
  keepEntrusted(kept: boolean): void;
}

/** The refusals after which the document is read to find out what happened. */
const REFUSALS: readonly string[] = [
  "not_authorized",
  "revision_conflict",
  "invalid_request",
];

const offline = (): SharingServerError => {
  const error = new SharingServerError("network");
  error.notApplied = true;
  return error;
};

const resultOf = (decision: HandoffDecision): HandoffWriteResult =>
  decision.outcome === "write"
    ? { outcome: "written", handoff: decision.handoff }
    : decision;

const NO_MARKS: readonly string[] = [];

const signatureOf = (
  source: string,
  handoffs: readonly HandoffDocument[],
  people: readonly HandoffPerson[],
  refused: Readonly<Record<HandoffRefusalCode, number>> = NO_HANDOFF_REFUSALS,
  finishing: HandoffFinishing = {},
  leaving: ReadonlySet<string> = new Set(),
  paused: readonly PausedRemaining[] = NO_PAUSED_REMAINING,
  unanswered: readonly HandoffDocument[] = NO_UNANSWERED,
  dropped: readonly HandoffDocument[] = NO_DROPPED,
  activity: Readonly<Record<string, number>> = NO_ACTIVITY,
  marks: readonly string[] = NO_MARKS,
  setAside: readonly HandoffDocument[] = NO_SET_ASIDE,
): string =>
  JSON.stringify([
    source,
    marks,
    unanswered.map((handoff) => handoff.handoffId),
    dropped.map((handoff) => handoff.handoffId),
    setAside.map((handoff) => handoff.handoffId),
    activity,
    paused.map((entry) => [
      entry.memberUid,
      entry.dayKey,
      entry.left,
      entry.untaken,
    ]),
    [refused.handoff_already_settled, refused.handoff_target_gone],
    Object.entries(finishing).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    [...leaving].sort(),
    handoffs.map((handoff) => [
      handoff.handoffId,
      handoff.rowVersion,
      handoff.kind,
      handoff.status,
      handoff.createdAt,
      handoff.updatedAt,
    ]),
    people.map(({ uid, nickname, color }) => [uid, nickname, color]),
  ]);

export function createHandoffSession(
  room: HandoffRoom,
  dependencies: HandoffDependencies,
): HandoffSession {
  const { roomId, eventName, uid, server } = room;
  const { store } = dependencies;
  const application = dependencies.routes ?? null;
  /** The changes of this device's execute lists this session is making. */
  let ownWrites = 0;
  /**
   * By day this account is marked as paused for: the mark, the list of the
   * day as last looked at, and how often the user did something.
   */
  const pausedDays = new Map<
    string,
    { since: number | null; list: string; count: number }
  >();
  const ownList = (dayKey: string): string =>
    (room.routeItems(uid, dayKey) ?? []).join("\n");
  /** The execute lists through which this session's own changes are told apart. */
  const routes: HandoffRoutePort | null = application
    ? {
        userIsOperating: () => application.userIsOperating(),
        changeRouteItems: (name, dayKey, changes) => {
          ownWrites += 1;
          return application
            .changeRouteItems(name, dayKey, changes)
            .finally(() => {
              // What this session did to the lists is not the user's doing.
              for (const [day, seen] of pausedDays) seen.list = ownList(day);
              ownWrites -= 1;
              queueMicrotask(recompute);
            });
        },
      }
    : null;

  /** What the listener last delivered; null before the first delivery. */
  let entries: readonly HandoffEntry[] | null = null;
  let receivedAt: number | null = null;
  /** `entries` came in this connection, and the listener is attached. */
  let fresh = false;
  /** The room is over for this device. */
  let over = false;
  let record: HandoffDeviceRecord = { uid, applied: {}, copy: null };
  /** The stored record has been read (or could not be). */
  let recordRead = false;
  /** What of the record the sharing database holds, as a text. */
  let storedText: string | null = null;
  let storing: Promise<void> = Promise.resolve();
  /** The content of the kept copy, and the time it names. */
  let keptText: string | null = null;
  let keptAt = 0;
  let current: RoomHandoffView | null = null;
  let currentText = "";
  let scheduled = false;
  let moving = false;
  /** A look at whether the user's operation is over is on its way. */
  let holding = false;
  /** The moves that wait for a later try, by handoff and version. */
  const waiting = new Set<string>();
  /** The cleanups and closings in progress, by handoff (and version). */
  const tidying = new Set<string>();
  /**
   * The handoffs that name someone who is no member of the room, by handoff:
   * `due` once that has held for `HANDOFF_GONE_WAIT_MS` in this connection.
   */
  const departed = new Map<string, { due: boolean }>();
  /**
   * The list the user was last told about: what arrives and what becomes of
   * an offer is said once, from the lists of this session only. Null until
   * the first list of the session is in (what stood before is not news).
   */
  let told: readonly HandoffDocument[] | null = null;
  /**
   * The same for what became of takeovers, which is told a moment after the
   * first change (`TAKEOVER_NOTICE_WAIT_MS`): the list as it was before the
   * changes that are not told yet.
   */
  let toldTakeovers: readonly HandoffDocument[] | null = null;
  /** The wait for the notices of takeovers: on its way, and over. */
  let takeoverNoticesWaiting = false;
  let takeoverNoticesDue = false;
  /**
   * The handoffs the user was told about that the device uses no longer,
   * with the time until which a member who left may explain it (the member
   * list and the handoffs arrive apart; SHR-DEC-131).
   */
  const vanished = new Map<
    string,
    { handoff: HandoffDocument; until: number }
  >();
  /** The last known name of everyone seen in the room in this session. */
  const seenNames = new Map<string, HandoffPerson>();
  /**
   * The changes of a purchase state that are not judged yet, by item: the
   * state before the first of them, the state the item is at, and the count
   * of the changes (a wait that an older change began judges nothing).
   */
  const unsettled = new Map<
    string,
    { from: PurchaseStanding; to: PurchaseStanding; turn: number }
  >();
  /** The window of the items held in trust is open: nothing is judged. */
  let keeping = false;
  /**
   * The takeovers whose items a request of this session is putting into the
   * execute list itself: the moves worked out from the list wait for it.
   */
  const placing = new Set<string>();
  /**
   * The takeovers this account holds whose item somebody has dealt with, by
   * record and version: `due` once that has held for
   * `HANDOFF_PURCHASE_SETTLE_MS` (SHR-DEC-197).
   */
  const dealt = new Map<string, { due: boolean }>();
  /** The steps of this account that were refused, for the diagnostics. */
  let refused: Readonly<Record<HandoffRefusalCode, number>> =
    NO_HANDOFF_REFUSALS;
  const refuse = (
    code: HandoffRefusalCode,
    handoff: HandoffDocument | null,
  ): HandoffRefusedError => {
    refused = { ...refused, [code]: refused[code] + 1 };
    queueMicrotask(recompute);
    return new HandoffRefusedError(code, handoff);
  };

  const persist = (): void => {
    if (!recordRead || over) return;
    const text = JSON.stringify(record);
    if (text === storedText) return;
    storedText = text;
    const snapshot = structuredClone(record);
    // Without the record the device shows no handoff before the server has
    // answered, and may repeat a move it has made; sharing goes on.
    storing = storing
      .then(() => store.storeHandoffRecord(roomId, snapshot))
      .catch(() => {
        storedText = null;
      });
  };

  void store
    .readHandoffRecord(roomId)
    .then(parseHandoffDeviceRecord, () => null)
    .then((stored) => {
      // Another account's record is not this account's to use.
      if (stored && stored.uid === uid && !over) {
        storedText = JSON.stringify(stored);
        if (!record.copy && stored.copy) {
          keptText = signatureOf(
            "copy",
            stored.copy.handoffs,
            stored.copy.people,
          );
          keptAt = stored.copy.receivedAt;
        }
        const finishing = { ...stored.finishing, ...record.finishing };
        const heldBefore = { ...stored.heldBefore, ...record.heldBefore };
        const asked = { ...stored.asked, ...record.asked };
        record = {
          uid,
          // What this session has done meanwhile stands.
          applied: { ...stored.applied, ...record.applied },
          copy: record.copy ?? stored.copy,
          ...(Object.keys(finishing).length ? { finishing } : {}),
          ...(Object.keys(heldBefore).length ? { heldBefore } : {}),
          ...(Object.keys(asked).length ? { asked } : {}),
        };
      }
      recordRead = true;
      // What was worked out before the record was read is stored now.
      persist();
      recompute();
    });

  const readable = (): HandoffDocument[] =>
    (entries ?? []).flatMap((entry) => (entry.handoff ? [entry.handoff] : []));

  /** Nothing of the item is left to buy, as far as this device knows. */
  const settled = (itemId: string): boolean => {
    const status = room.purchaseStatus(itemId);
    return status !== null && purchaseStateSettlesItem(status);
  };

  /** What is left of a member's execute list of a day; null: not known. */
  const remaining = (
    memberUid: string,
    dayKey: string,
    usable: readonly HandoffDocument[],
  ): MemberRemaining | null => {
    const routeItemIds = room.routeItems(memberUid, dayKey);
    return routeItemIds
      ? describeRemaining({
          memberUid,
          dayKey,
          routeItemIds,
          handoffs: usable,
          purchaseStatus: room.purchaseStatus,
        })
      : null;
  };

  /** The counts of what is left, for each mark that stands. */
  const pausedOf = (usable: readonly HandoffDocument[]): PausedRemaining[] =>
    room
      .pauses()
      .flatMap((mark) => {
        const left = remaining(mark.memberUid, mark.dayKey, usable);
        return left
          ? [
              {
                memberUid: mark.memberUid,
                dayKey: mark.dayKey,
                left: left.left.length,
                untaken: left.untaken.length,
              },
            ]
          : [];
      })
      .sort((a, b) =>
        a.memberUid !== b.memberUid
          ? a.memberUid < b.memberUid
            ? -1
            : 1
          : a.dayKey < b.dayKey
            ? -1
            : a.dayKey > b.dayKey
              ? 1
              : 0,
      );

  /** The record with what the list held before; without the field when nothing. */
  const setHeldBefore = (held: Readonly<Record<string, number>>): void => {
    const { heldBefore: _before, ...rest } = record;
    record = Object.keys(held).length
      ? { ...rest, heldBefore: { ...held } }
      : rest;
  };

  /** The record with what was asked about; without the field when nothing. */
  const setAsked = (asked: Readonly<Record<string, number>>): void => {
    const { asked: _before, ...rest } = record;
    record = Object.keys(asked).length
      ? { ...rest, asked: { ...asked } }
      : rest;
  };

  /** This account is marked as paused for the day. */
  const ownPause = (dayKey: string): boolean =>
    room
      .pauses()
      .some((mark) => mark.memberUid === uid && mark.dayKey === dayKey);

  /**
   * The takeovers of this account's own items its user is still to be asked
   * about: those whose item this device's list of the day holds.
   */
  const unansweredOf = (
    usable: readonly HandoffDocument[],
  ): readonly HandoffDocument[] => {
    if (!recordRead) return NO_UNANSWERED;
    const open = takeoversToAnswer(usable, uid, record.asked ?? {}).filter(
      (handoff) =>
        room.routeCompared(handoff.dayKey) &&
        room.holds(uid, handoff.dayKey, handoff.itemId) === true,
    );
    return open.length ? open : NO_UNANSWERED;
  };

  /**
   * Follows the days this account is marked as paused for: a change of the
   * day's execute list that this session did not make is the user's.
   */
  const trackOwnPauses = (): void => {
    const marks = room.pauses().filter((mark) => mark.memberUid === uid);
    const days = new Set(marks.map((mark) => mark.dayKey));
    for (const day of [...pausedDays.keys()])
      if (!days.has(day)) pausedDays.delete(day);
    for (const mark of marks) {
      const list = ownList(mark.dayKey);
      const seen = pausedDays.get(mark.dayKey);
      // A mark that is set again is a new one: asked about once more.
      if (!seen || seen.since !== mark.createdAt)
        pausedDays.set(mark.dayKey, {
          since: mark.createdAt,
          list,
          count: seen && seen.since === null ? seen.count : 0,
        });
      else if (seen.list !== list) {
        if (ownWrites === 0) seen.count += 1;
        seen.list = list;
      }
    }
  };
  /** The user made a step of a handoff of the day. */
  const acted = (dayKey: string): void => {
    trackOwnPauses();
    const seen = pausedDays.get(dayKey);
    if (!seen) return;
    seen.count += 1;
    recomputeSoon();
  };
  const activityOf = (): Readonly<Record<string, number>> => {
    const counted = [...pausedDays].filter(([, seen]) => seen.count > 0);
    return counted.length
      ? Object.fromEntries(counted.map(([day, seen]) => [day, seen.count]))
      : NO_ACTIVITY;
  };

  /** The takeovers this session is giving back, by record. */
  const returning = new Set<string>();
  /**
   * By day: this device's execute list as it was while it held everything
   * this account took over (what a list is put back to; SHR-TAKE-018).
   */
  const heldLists = new Map<string, readonly string[]>();
  /** What the user took out of the list: taken over, and received. */
  interface TakenOut {
    dropped: readonly HandoffDocument[];
    setAside: readonly HandoffDocument[];
  }
  const NOTHING_OUT: TakenOut = { dropped: NO_DROPPED, setAside: NO_SET_ASIDE };
  let lastOut: TakenOut = NOTHING_OUT;
  /**
   * The items this account took over (`dropped`) or received by an ordinary
   * handoff (`setAside`) that its list holds no longer, with nothing of them
   * dealt with: the user took them out.
   */
  const takenOutOf = (usable: readonly HandoffDocument[]): TakenOut => {
    if (!recordRead) return NOTHING_OUT;
    // While a list is being changed by this session, what was found stands.
    if (moving || ownWrites > 0) return lastOut;
    const inList = (handoff: HandoffDocument): boolean =>
      record.finishing?.[handoff.handoffId] !== handoff.rowVersion &&
      room.routeCompared(handoff.dayKey) &&
      room.hasItem(handoff.itemId) &&
      !settled(handoff.itemId);
    const takeovers = takeoversHeldBy(usable, uid).filter(
      (handoff) =>
        !placing.has(handoff.handoffId) &&
        !returning.has(handoff.handoffId) &&
        // This device has put the item into its list.
        (record.applied[handoff.handoffId] ?? 0) >=
          handoff.rowVersion - (handoff.holderKept ? 1 : 0) &&
        inList(handoff),
    );
    // This device's own change of the list for the handoff is still to come.
    const due = new Set(
      dueHandoffMoves(usable, uid, record.applied).map(
        (move) => move.handoffId,
      ),
    );
    // Handed on, or taken over from this account: the list lost the item by
    // that, and this trust is being ended by a device (SHR-DEC-059, 189).
    const passedOn = new Set(
      handoffsToFinish(usable, uid).map((handoff) => handoff.handoffId),
    );
    const received = receivedHeldBy(usable, uid).filter(
      (handoff) =>
        !due.has(handoff.handoffId) &&
        !passedOn.has(handoff.handoffId) &&
        // A change of the purchase state that is not judged yet may end it.
        !unsettled.has(handoff.itemId) &&
        inList(handoff),
    );
    const out = (handoff: HandoffDocument): boolean =>
      room.holds(uid, handoff.dayKey, handoff.itemId) === false;
    const dropped = takeovers.filter(out);
    const setAside = received.filter(out);
    const held = [...takeovers, ...received];
    const outDays = new Set(
      [...dropped, ...setAside].map((handoff) => handoff.dayKey),
    );
    const days = new Set(held.map((handoff) => handoff.dayKey));
    for (const day of [...heldLists.keys()])
      if (!days.has(day)) heldLists.delete(day);
    for (const day of days) {
      if (outDays.has(day)) continue;
      const list = room.routeItems(uid, day);
      if (list) heldLists.set(day, list);
    }
    lastOut =
      dropped.length || setAside.length
        ? {
            dropped: dropped.length ? dropped : NO_DROPPED,
            setAside: setAside.length ? setAside : NO_SET_ASIDE,
          }
        : NOTHING_OUT;
    return lastOut;
  };

  /**
   * Of the items held in trust: those a change that is not judged yet deals
   * with, as it stands.
   */
  const leavingOf = (
    entrusted: readonly HandoffDocument[],
  ): ReadonlySet<string> =>
    new Set(
      entrusted
        .filter((handoff) => {
          const change = unsettled.get(handoff.itemId);
          if (change) return purchaseDealsWithItem(change.from, change.to);
          // What was taken over leaves whoever dealt with it (SHR-DEC-197).
          return handoff.kind === "takeover" && settled(handoff.itemId);
        })
        .map((handoff) => handoff.itemId),
    );

  /** The record with what is still owed; without the field when nothing is. */
  const setFinishing = (finishing: HandoffFinishing): void => {
    const { finishing: _before, ...rest } = record;
    record = Object.keys(finishing).length
      ? { ...rest, finishing: { ...finishing } }
      : rest;
  };

  /** The offers of the room whose item this device takes in or gives away. */
  const runMoves = (usable: readonly HandoffDocument[]): void => {
    if (!routes || moving) return;
    // What was given back to this account comes into its list again, but
    // not while the account is marked as paused: until then it counts as
    // what is left, and somebody else may take it over (protocol 5.12).
    const backs = new Set(
      usable
        .filter((handoff) => holderTakesBack(handoff, uid))
        .map((handoff) => handoff.handoffId),
    );
    const ready = dueHandoffMoves(usable, uid, record.applied).filter(
      (move) =>
        // A day this device has not compared with the server waits.
        room.routeCompared(move.dayKey) &&
        !waiting.has(`${move.handoffId}:${move.rowVersion}`) &&
        !placing.has(move.handoffId) &&
        !(backs.has(move.handoffId) && ownPause(move.dayKey)),
    );
    // The item this account gave away leaves its list without a question,
    // but not under the hand: not during a drag, the choice of a range, or
    // an open dialog or menu (the judgment SHR-MARK-006 uses). What this
    // account receives comes in at once: it follows the user's own step.
    const operating =
      ready.some((move) => move.move === "remove") && routes.userIsOperating();
    if (operating && !holding) {
      holding = true;
      room.later(() => {
        holding = false;
        recompute();
      }, HANDOFF_HOLD_CHECK_MS);
    }
    const due = ready.find((move) => !operating || move.move !== "remove");
    if (!due) return;
    // What was taken over comes in together, with one notice: the takeovers
    // of one day this device has not put into its list itself (after a
    // restart, or on another device of the account).
    const takeovers = new Set(
      takeoversHeldBy(usable, uid).map((handoff) => handoff.handoffId),
    );
    const group = takeovers.has(due.handoffId)
      ? takeovers
      : backs.has(due.handoffId)
        ? backs
        : null;
    const together =
      due.move === "add" && group
        ? ready.filter(
            (move) =>
              move.move === "add" &&
              move.dayKey === due.dayKey &&
              group.has(move.handoffId),
          )
        : [due];
    // An item that was given back and is dealt with by now stays out.
    const wanted = together.filter(
      (move) => !(backs.has(move.handoffId) && settled(move.itemId)),
    );
    const keyOf = (move: (typeof together)[number]): string =>
      `${move.handoffId}:${move.rowVersion}`;
    const retry = (keys: readonly string[]): void => {
      for (const key of keys) waiting.add(key);
      room.later(() => {
        for (const key of keys) waiting.delete(key);
        recompute();
      }, HANDOFF_RETRY_MS);
    };
    moving = true;
    void (
      wanted.length
        ? routes.changeRouteItems(
            eventName,
            due.dayKey,
            wanted.map((move) => ({ kind: move.move, itemId: move.itemId })),
          )
        : Promise.resolve([])
    )
      .then(
        (outcomes) => {
          const applied = { ...record.applied };
          const held = { ...record.heldBefore };
          const later: string[] = [];
          let added = 0;
          let back = 0;
          together.forEach((move) => {
            const at = wanted.indexOf(move);
            // Left out above: nothing to do for this version.
            const outcome = at < 0 ? "unchanged" : outcomes[at];
            if (outcome === undefined || outcome === "later") {
              later.push(keyOf(move));
              return;
            }
            if (backs.has(move.handoffId)) {
              if (outcome === "moved") back += 1;
            } else if (takeovers.has(move.handoffId)) {
              if (outcome === "moved") added += 1;
              // The list held the item already, and not by the offer to
              // take that became this takeover (one write before).
              else if (
                outcome === "unchanged" &&
                applied[move.handoffId] !== move.rowVersion - 1
              )
                held[move.handoffId] = move.rowVersion;
            } else if (outcome === "moved")
              // The item left the list without a question: said afterwards
              // (SHR-HAND-006; in focus mode the place on the screen
              // changes). Or it came in: its row appears, or moves from the
              // candidates (and takes the pressed mark with it, after
              // "引き受ける").
              room.notify(
                move.move === "remove"
                  ? handoffRemovedText(room.itemLabel(move.itemId))
                  : handoffAddedText(room.itemLabel(move.itemId)),
                true,
                move.move === "add" ? move.itemId : undefined,
              );
            // Done once for this version, whatever became of the list since.
            applied[move.handoffId] = move.rowVersion;
          });
          if (added > 0) room.notify(takeoverAddedText(added), true);
          if (back > 0) room.notify(takeoverTakenBackText(back), true);
          record = { ...record, applied };
          setHeldBefore(held);
          persist();
          if (later.length) retry(later);
        },
        () => retry(together.map(keyOf)),
      )
      .then(() => {
        moving = false;
        // The next move, worked out from what holds by now.
        recompute();
      });
  };

  /** Once at a time for one key; the key is free again after a while. */
  const tidy = (key: string, work: () => Promise<unknown>): void => {
    if (tidying.has(key)) return;
    tidying.add(key);
    void work().then(
      () => {},
      () => {},
    );
    // Whether it worked shows in what the listener delivers. Should the
    // document still ask for it after a while, it is tried again.
    room.later(() => tidying.delete(key), HANDOFF_RETRY_MS);
  };

  /**
   * An offer in the way of a new one whose other side left the room is
   * deleted by the device of the party who stayed, once that has held for a
   * while (SHR-DEC-092).
   */
  const clearDeparted = (
    activeUids: ReadonlySet<string>,
    host: boolean,
  ): void => {
    // Those this account is a party of; the host's device also takes those
    // no party is left to delete (SHR-HAND-016).
    const found = new Set([
      ...departedHandoffIds(readable(), uid, activeUids),
      ...(host ? abandonedHandoffIds(readable(), activeUids) : []),
    ]);
    for (const handoffId of [...departed.keys()])
      if (!found.has(handoffId)) departed.delete(handoffId);
    for (const handoffId of found) {
      const seen = departed.get(handoffId);
      if (seen?.due)
        tidy(`delete:${handoffId}`, () =>
          server.deleteHandoffs(roomId, [handoffId]),
        );
      else if (!seen) {
        const mark = { due: false };
        departed.set(handoffId, mark);
        room.later(() => {
          // Only what was seen all the while (not after a new connection).
          if (departed.get(handoffId) !== mark) return;
          mark.due = true;
          recompute();
        }, HANDOFF_GONE_WAIT_MS);
      }
    }
  };

  /**
   * Tells the user about the handoffs that went because the other side left
   * the room or was taken out of it (SHR-DEC-131). A handoff the device uses
   * no longer waits a while for the member list to explain it: the two
   * arrive apart, in either order.
   */
  const tellDepartures = (
    usable: readonly HandoffDocument[],
    activeUids: ReadonlySet<string>,
  ): void => {
    const now = room.now();
    const used = new Set(usable.map((handoff) => handoff.handoffId));
    for (const handoff of told ?? [])
      if (!used.has(handoff.handoffId) && !vanished.has(handoff.handoffId))
        vanished.set(handoff.handoffId, {
          handoff,
          until: now + HANDOFF_GONE_WAIT_MS,
        });
    for (const [handoffId, entry] of [...vanished])
      if (used.has(handoffId) || entry.until < now) vanished.delete(handoffId);
    if (!vanished.size) return;
    const { notices, explained } = handoffDepartureNotices(
      [...vanished.values()].map((entry) => entry.handoff),
      activeUids,
      uid,
      seenNames,
      room.itemLabel,
    );
    for (const handoffId of explained) vanished.delete(handoffId);
    for (const notice of notices) room.notify(notice.text, notice.announce);
  };

  /** What a device does by itself once the server's list is in. */
  const act = (
    usable: readonly HandoffDocument[],
    activeUids: ReadonlySet<string>,
    host: boolean,
  ): void => {
    if (!recordRead) return;
    const present = new Set((entries ?? []).map((entry) => entry.handoffId));
    const pruned = pruneHandoffApplied(record.applied, present);
    if (pruned !== record.applied) {
      record = { ...record, applied: { ...pruned } };
      persist();
    }
    if (record.asked) {
      const kept = Object.entries(record.asked).filter(([id]) =>
        present.has(id),
      );
      if (kept.length !== Object.keys(record.asked).length) {
        setAsked(Object.fromEntries(kept));
        persist();
      }
    }
    // An offer whose item was deleted is deleted by a party's device.
    for (const handoffId of orphanedHandoffIds(
      readable(),
      uid,
      (itemId) => room.itemState(itemId) === "deleted",
    ))
      tidy(`delete:${handoffId}`, () =>
        server.deleteHandoffs(roomId, [handoffId]),
      );
    clearDeparted(activeUids, host);
    // An item this account received and handed on (SHR-DEC-059).
    for (const handoff of handoffsToFinish(usable, uid))
      tidy(`done:${handoff.handoffId}:${handoff.rowVersion}`, () =>
        server.changeHandoff(roomId, uid, handoff.handoffId, "done"),
      );
    // An item this account took over from the member who had received it:
    // the handoff that member held it by is over (SHR-DEC-189).
    for (const handoff of inheritedHandoffsToFinish(usable, uid))
      tidy(`finish:${handoff.handoffId}:${handoff.rowVersion}`, () =>
        server.changeHandoff(roomId, uid, handoff.handoffId, "finish"),
      );
    // An offer to take this account made, whose holder is marked as paused
    // since: it becomes a takeover without the holder's answer
    // (SHR-DEC-198). The item is in this device's list from the offer on.
    const marks = room.pauses();
    const markOf = (memberUid: string, dayKey: string) =>
      marks.find(
        (mark) => mark.memberUid === memberUid && mark.dayKey === dayKey,
      );
    for (const handoff of takesToConvert(
      usable,
      uid,
      (memberUid, dayKey) => markOf(memberUid, dayKey) !== undefined,
    )) {
      const mark = markOf(handoff.holderUid, handoff.dayKey);
      if (!mark) continue;
      tidy(`convert:${handoff.handoffId}:${handoff.rowVersion}`, async () => {
        const result = await server.takeOverItems(roomId, uid, {
          holderUid: handoff.holderUid,
          dayKey: handoff.dayKey,
          pauseId: mark.pauseId,
          itemIds: [handoff.itemId],
        });
        if (result.outcome !== "written") return;
        // Nothing of this device's list changes with it.
        const applied = { ...record.applied };
        for (const written of result.handoffs)
          applied[written.handoffId] = written.rowVersion;
        record = { ...record, applied };
        persist();
        for (const written of result.handoffs)
          takeIn(written.handoffId, written);
      });
    }
    // What this account took over is dealt with whoever changed the item's
    // purchase state (SHR-DEC-197), judged a moment after it was first seen
    // so, and not while the window of the items held in trust is open.
    const held = takeoversHeldBy(usable, uid);
    const seen = new Set<string>();
    let owedMore = false;
    for (const handoff of held) {
      if (
        !settled(handoff.itemId) ||
        unsettled.has(handoff.itemId) ||
        record.finishing?.[handoff.handoffId] === handoff.rowVersion
      )
        continue;
      const key = `${handoff.handoffId}:${handoff.rowVersion}`;
      seen.add(key);
      const mark = dealt.get(key);
      if (!mark) {
        const fresh = { due: false };
        dealt.set(key, fresh);
        room.later(() => {
          if (dealt.get(key) !== fresh) return;
          fresh.due = true;
          recompute();
        }, HANDOFF_PURCHASE_SETTLE_MS);
      } else if (mark.due && !keeping) {
        setFinishing({
          ...record.finishing,
          [handoff.handoffId]: handoff.rowVersion,
        });
        owedMore = true;
      }
    }
    for (const key of [...dealt.keys()]) if (!seen.has(key)) dealt.delete(key);
    if (owedMore) {
      persist();
      // The lists are worked out again without what is owed a "done" now.
      recomputeSoon();
    }
    // What the list held before a takeover matters only while that stands.
    if (record.heldBefore) {
      const standing = new Set(held.map((handoff) => handoff.handoffId));
      const kept = Object.entries(record.heldBefore).filter(([id]) =>
        standing.has(id),
      );
      if (kept.length !== Object.keys(record.heldBefore).length) {
        setHeldBefore(Object.fromEntries(kept));
        persist();
      }
    }
    // An item this account received and has dealt with since: it changed
    // the purchase record, maybe while the server could not be reached
    // (SHR-HAND-010). What no longer holds is forgotten.
    if (record.finishing) {
      const owed = pruneHandoffFinishing(record.finishing, readable(), uid);
      if (owed !== record.finishing) {
        setFinishing(owed);
        persist();
      }
      for (const handoff of dueHandoffFinishes(owed, usable, uid))
        tidy(`done:${handoff.handoffId}:${handoff.rowVersion}`, () =>
          server.changeHandoff(roomId, uid, handoff.handoffId, "done"),
        );
    }
    runMoves(usable);
  };

  function recompute(): void {
    scheduled = false;
    if (over) return;
    const members = room.members();
    const days = room.days();
    let next: RoomHandoffView | null = null;
    let text = "";
    if (entries && members && days) {
      const live = fresh && room.live();
      const activeUids = new Set(members.map((member) => member.uid));
      const usable = usableHandoffs(readable(), {
        activeUids,
        itemExists: (itemId) => room.itemState(itemId) === "here",
        days,
      });
      const people: HandoffPerson[] = members.map(
        ({ uid: account, nickname, color }) => ({
          uid: account,
          nickname,
          color,
        }),
      );
      const source = live ? "live" : "kept";
      const names = new Map(people.map((person) => [person.uid, person]));
      for (const person of people) seenNames.set(person.uid, person);
      // The marks themselves: what is left out of a line follows them, also
      // while what is left of a list cannot be counted.
      const marks = room
        .pauses()
        .map((mark) => `${mark.memberUid}\n${mark.dayKey}`)
        .sort();
      const marked = new Set(marks);
      const lists = describeHandoffs(
        usable,
        uid,
        record.finishing,
        (memberUid, dayKey) => marked.has(`${memberUid}\n${dayKey}`),
      );
      const leaving = leavingOf(lists.entrusted);
      const paused = live ? pausedOf(usable) : NO_PAUSED_REMAINING;
      const unanswered = live ? unansweredOf(usable) : NO_UNANSWERED;
      const { dropped, setAside } = takenOutOf(usable);
      trackOwnPauses();
      const activity = activityOf();
      text = signatureOf(
        source,
        usable,
        people,
        refused,
        record.finishing,
        leaving,
        paused,
        unanswered,
        dropped,
        activity,
        marks,
        setAside,
      );
      if (text !== currentText)
        next = {
          source,
          asOf: receivedAt,
          ...lists,
          paused,
          unanswered,
          dropped,
          setAside,
          activity,
          leaving,
          people: names,
          refused,
        };
      if (live) {
        for (const notice of handoffNoticesBetween(
          told,
          usable,
          uid,
          names,
          room.itemLabel,
        ))
          room.notify(notice.text, notice.announce);
        // The receiver ended a trust with the item in nobody's list: the
        // giver is told, and can go for it or hand it over again.
        for (const notice of handoffEndedUnheldNoticesBetween(
          told,
          usable,
          uid,
          names,
          room.itemLabel,
          (handoff, receiverUid) =>
            !settled(handoff.itemId) &&
            room.holds(receiverUid, handoff.dayKey, handoff.itemId) === false &&
            room.holds(uid, handoff.dayKey, handoff.itemId) !== true,
        ))
          room.notify(notice.text, notice.announce);
        const aboutTakeovers = takeoverNoticesBetween(
          toldTakeovers,
          usable,
          uid,
          names,
          room.itemLabel,
          (memberUid, dayKey) =>
            remaining(memberUid, dayKey, usable)?.untaken.length ?? null,
        );
        if (!aboutTakeovers.length) toldTakeovers = usable;
        else if (takeoverNoticesDue) {
          takeoverNoticesDue = false;
          for (const notice of aboutTakeovers)
            room.notify(notice.text, notice.announce, undefined, notice.own);
          toldTakeovers = usable;
        } else if (!takeoverNoticesWaiting) {
          takeoverNoticesWaiting = true;
          room.later(() => {
            takeoverNoticesWaiting = false;
            if (over) return;
            takeoverNoticesDue = true;
            recompute();
          }, TAKEOVER_NOTICE_WAIT_MS);
        }
        tellDepartures(usable, activeUids);
        told = usable;
        // What the device shows before the server answers the next time.
        // Written when its content changed, and otherwise only now and then
        // (for the time it names).
        const copy = buildHandoffCopy(
          usable,
          uid,
          people,
          receivedAt ?? room.now(),
        );
        const copyText = signatureOf("copy", copy.handoffs, copy.people);
        if (
          copyText !== keptText ||
          copy.receivedAt - keptAt >= HANDOFF_COPY_GAP_MS
        ) {
          keptText = copyText;
          keptAt = copy.receivedAt;
          record = { ...record, copy };
          persist();
        }
        act(
          usable,
          activeUids,
          members.some(
            (member) => member.uid === uid && member.role === "host",
          ),
        );
      }
    } else if (record.copy) {
      // Nothing was received in this session yet: the kept copy, without
      // the items this device no longer has.
      const usable = record.copy.handoffs.filter((handoff) =>
        room.hasItem(handoff.itemId),
      );
      const lists = describeHandoffs(usable, uid, record.finishing);
      const leaving = leavingOf(lists.entrusted);
      text = signatureOf(
        "kept",
        usable,
        record.copy.people,
        refused,
        record.finishing,
        leaving,
      );
      if (text !== currentText)
        next = {
          source: "kept",
          asOf: record.copy.receivedAt,
          ...lists,
          paused: NO_PAUSED_REMAINING,
          unanswered: NO_UNANSWERED,
          dropped: NO_DROPPED,
          setAside: NO_SET_ASIDE,
          activity: NO_ACTIVITY,
          leaving,
          people: new Map(
            record.copy.people.map((person) => [person.uid, person]),
          ),
          refused,
        };
    }
    if (text === currentText) return;
    currentText = text;
    current = next;
    room.publish();
  }

  /** Puts what a write or a read told about one handoff into the list. */
  const takeIn = (handoffId: string, handoff: HandoffDocument | null): void => {
    if (!entries) return;
    const others = entries.filter((entry) => entry.handoffId !== handoffId);
    const known = entries.find((entry) => entry.handoffId === handoffId);
    // The listener may have delivered the same or a later version already.
    if (
      handoff &&
      known?.handoff &&
      known.handoff.rowVersion >= handoff.rowVersion
    )
      return;
    entries = handoff ? [...others, { handoffId, handoff }] : others;
    recompute();
  };

  /**
   * Sends a write. A refusal may be the rules' answer to a write that lost
   * against another one: the document is read, and decides (protocol 5.11).
   */
  const write = async (
    handoffId: string,
    send: () => Promise<HandoffWriteResult>,
    decide: (current: HandoffDocument | null) => HandoffDecision,
    counterpartUid: string | null,
  ): Promise<HandoffDocument> => {
    let result: HandoffWriteResult;
    try {
      result = await send();
    } catch (error) {
      if (!isSharingServerError(error) || !REFUSALS.includes(error.code))
        throw error;
      let entry: HandoffEntry;
      try {
        entry = await server.getHandoff(roomId, handoffId);
      } catch (failure) {
        throw isSharingServerError(failure, "not_authorized")
          ? await room.refusalCause(failure, counterpartUid)
          : failure;
      }
      const decision = decide(entry.handoff);
      // The document allows the write: something else refused it.
      if (decision.outcome === "write")
        throw await room.refusalCause(error, counterpartUid);
      result = resultOf(decision);
    }
    switch (result.outcome) {
      case "written":
      case "same-state":
        takeIn(handoffId, result.handoff);
        return result.handoff;
      case "settled":
        takeIn(handoffId, result.handoff);
        throw refuse("handoff_already_settled", result.handoff);
      case "gone":
        takeIn(handoffId, null);
        throw refuse("handoff_target_gone", null);
      case "forbidden":
        throw new SharingServerError("not_authorized");
      default:
        throw new SharingServerError("invalid_request");
    }
  };

  /** Writes are made from the server's list of this connection only. */
  const writable = (): boolean => fresh && room.live() && !over;

  const recomputeSoon = (): void => {
    if (scheduled || over) return;
    scheduled = true;
    queueMicrotask(recompute);
  };

  /**
   * The user dealt with the item: the handoffs the account holds it in trust
   * by are owed a "done" from now on.
   */
  const finish = (itemId: string): void => {
    // As far as this device knows the handoffs: the server's list of this
    // session, or else what was kept of the last one.
    const known = entries ? readable() : (record.copy?.handoffs ?? []);
    const before = record.finishing ?? {};
    const owed = noteHandoffsFinished(before, known, uid, itemId);
    if (owed === before) return;
    setFinishing(owed);
    persist();
  };

  /** Judges the changes of these items as they stand, and forgets them. */
  const settle = (itemIds: readonly string[]): void => {
    for (const itemId of itemIds) {
      const change = unsettled.get(itemId);
      if (!change) continue;
      unsettled.delete(itemId);
      if (purchaseDealsWithItem(change.from, change.to)) finish(itemId);
    }
    recomputeSoon();
  };

  return {
    connect() {
      over = false;
      const release = server.watchHandoffs(roomId, {
        next: (delivered) => {
          entries = delivered;
          receivedAt = room.now();
          fresh = true;
          recompute();
        },
        error: (error) => {
          fresh = false;
          departed.clear();
          room.listenerFailed(error);
        },
      });
      return () => {
        fresh = false;
        // Who is no member is looked at anew in the next connection.
        departed.clear();
        release();
        recompute();
      };
    },
    changed: recomputeSoon,
    stopped(ended) {
      fresh = false;
      departed.clear();
      if (!ended) {
        recompute();
        return;
      }
      // The room is over: nothing of its handoffs is shown or kept.
      over = true;
      unsettled.clear();
      dealt.clear();
      placing.clear();
      entries = null;
      told = null;
      toldTakeovers = null;
      takeoverNoticesDue = false;
      pausedDays.clear();
      heldLists.clear();
      returning.clear();
      lastOut = NOTHING_OUT;
      vanished.clear();
      record = { uid, applied: {}, copy: null };
      storedText = null;
      keptText = null;
      keptAt = 0;
      storing = storing
        .then(() => store.storeHandoffRecord(roomId, null))
        .catch(() => {});
      if (current) {
        current = null;
        currentText = "";
        room.publish();
      }
    },
    view: () => current,
    purchaseChanged(itemId, before, after) {
      if (over) return;
      const pending = unsettled.get(itemId);
      if (!pending && !before) return;
      const change = {
        from: pending?.from ?? (before as PurchaseStanding),
        to: after,
        turn: (pending?.turn ?? 0) + 1,
      };
      unsettled.set(itemId, change);
      // The user's own change (not one that came back from the server): of
      // any item of a day this account is marked as paused for, in its
      // execute list or not (SHR-DEC-245).
      if (before) {
        trackOwnPauses();
        for (const [day, seen] of pausedDays)
          if (room.itemOfDay(itemId, day)) seen.count += 1;
      }
      recomputeSoon();
      room.later(() => {
        // A later change waits for its own time, and an open window for
        // its closing.
        if (!keeping && unsettled.get(itemId)?.turn === change.turn)
          settle([itemId]);
      }, HANDOFF_PURCHASE_SETTLE_MS);
    },
    keepEntrusted(kept) {
      if (keeping === kept) return;
      keeping = kept;
      if (!kept && !over) settle([...unsettled.keys()]);
    },
    async propose(offer) {
      const members = room.members();
      const days = room.days();
      if (!writable() || !members || !days) throw offline();
      if (decideHandoffOffer(null, uid, offer).outcome === "invalid")
        throw new SharingServerError("invalid_request");
      const holderUid = offerHolderUid(uid, offer);
      const counterpartUid = offerCounterpartUid(offer);
      const handoffId = offerHandoffId(uid, offer);
      const active = new Set(members.map((member) => member.uid));
      if (
        !active.has(holderUid) ||
        (counterpartUid !== null && !active.has(counterpartUid)) ||
        room.itemState(offer.itemId) !== "here"
      )
        throw refuse("handoff_target_gone", null);
      if (!days.has(offer.dayKey))
        throw new SharingServerError(
          "invalid_request",
          HANDOFF_DAY_NOT_SHARED_TEXT,
        );
      if (room.holds(holderUid, offer.dayKey, offer.itemId) !== true)
        throw new SharingServerError(
          "invalid_request",
          HANDOFF_NOT_IN_LIST_TEXT,
        );
      const made = await write(
        handoffId,
        () => server.proposeHandoff(roomId, uid, offer),
        (existing) => decideHandoffOffer(existing, uid, offer),
        counterpartUid,
      );
      acted(made.dayKey);
      return made;
    },
    async answer(handoffId, step) {
      if (!writable()) throw offline();
      const made = await write(
        handoffId,
        () => server.changeHandoff(roomId, uid, handoffId, step),
        (existing) => decideHandoffStep(existing, uid, step),
        null,
      );
      acted(made.dayKey);
      return made;
    },
    remainingOf(memberUid, dayKey) {
      const members = room.members();
      const days = room.days();
      if (
        !entries ||
        !fresh ||
        !room.live() ||
        !members ||
        !days ||
        !days.has(dayKey)
      )
        return null;
      return remaining(
        memberUid,
        dayKey,
        usableHandoffs(readable(), {
          activeUids: new Set(members.map((member) => member.uid)),
          itemExists: (itemId) => room.itemState(itemId) === "here",
          days,
        }),
      );
    },
    async takeOver(holderUid, dayKey, itemIds, placement) {
      const members = room.members();
      const days = room.days();
      if (!writable() || !members || !days) throw offline();
      if (
        holderUid === uid ||
        itemIds.length < 1 ||
        new Set(itemIds).size !== itemIds.length
      )
        throw new SharingServerError("invalid_request");
      if (
        !members.some((member) => member.uid === holderUid) ||
        itemIds.some((itemId) => room.itemState(itemId) !== "here")
      )
        throw refuse("handoff_target_gone", null);
      if (!days.has(dayKey))
        throw new SharingServerError(
          "invalid_request",
          HANDOFF_DAY_NOT_SHARED_TEXT,
        );
      const mark = room
        .pauses()
        .find(
          (entry) => entry.memberUid === holderUid && entry.dayKey === dayKey,
        );
      // The mark was taken off since the screen was opened.
      if (!mark)
        return {
          taken: [],
          changed: { paused: false },
          placed: false,
          ordered: false,
        };
      const target = (itemId: string) => ({ itemId, dayKey, holderUid });
      const taken: HandoffDocument[] = [];
      /** Offers to take of this account: their items are in the list. */
      const converted = new Set<string>();
      let changed: TakeoverOutcome["changed"] = null;
      let failure: unknown = null;
      for (const part of takeoverBatches(itemIds)) {
        const ids = part.map((itemId) => handoffIdOf(holderUid, itemId));
        const before = new Map(
          readable().map((handoff) => [handoff.handoffId, handoff]),
        );
        for (const id of ids) {
          placing.add(id);
          const last = before.get(id);
          if (last?.status === "open" && last.kind === "take")
            converted.add(id);
        }
        let result: TakeoverWriteResult;
        try {
          result = await server.takeOverItems(roomId, uid, {
            holderUid,
            dayKey,
            pauseId: mark.pauseId,
            itemIds: part,
          });
        } catch (error) {
          for (const id of ids) placing.delete(id);
          if (!isSharingServerError(error) || !REFUSALS.includes(error.code)) {
            failure = error;
            break;
          }
          // The rules' answer to a write that lost against another one:
          // the documents are read, and decide.
          let read: readonly HandoffEntry[];
          try {
            read = await Promise.all(
              ids.map((id) => server.getHandoff(roomId, id)),
            );
          } catch (unread) {
            failure = isSharingServerError(unread, "not_authorized")
              ? await room.refusalCause(unread, holderUid)
              : unread;
            break;
          }
          for (const entry of read) takeIn(entry.handoffId, entry.handoff);
          const open = read.every((entry, at) => {
            const { outcome } = decideTakeover(
              entry.handoff,
              uid,
              target(part[at]),
            );
            return outcome === "write" || outcome === "same-state";
          });
          const paused = room
            .pauses()
            .some(
              (entry) =>
                entry.memberUid === holderUid && entry.dayKey === dayKey,
            );
          // The documents allow the write: something else refused it.
          if (open && paused)
            failure = await room.refusalCause(error, holderUid);
          else changed = { paused };
          break;
        }
        if (result.outcome === "changed") {
          for (const id of ids) placing.delete(id);
          for (const entry of result.entries)
            takeIn(entry.handoffId, entry.handoff);
          changed = { paused: result.paused };
          break;
        }
        for (const handoff of result.handoffs) {
          taken.push(handoff);
          takeIn(handoff.handoffId, handoff);
        }
      }
      // What is taken comes into this device's list, also when a later part
      // was not: after the last item of its hall (as an item received), and
      // then into the order that was asked for, as one saved change.
      let placed = false;
      let ordered = false;
      if (taken.length && routes && room.routeCompared(dayKey)) {
        try {
          const outcomes = await routes.changeRouteItems(eventName, dayKey, [
            ...taken.map((handoff) => ({
              kind: "add" as const,
              itemId: handoff.itemId,
            })),
            ...(placement
              ? [
                  {
                    kind: "order" as const,
                    itemIds: placement.order,
                    groupItemIds: placement.groups,
                  },
                ]
              : []),
          ]);
          const arranged = placement ? outcomes[taken.length] : undefined;
          ordered = arranged === "moved" || arranged === "unchanged";
          const applied = { ...record.applied };
          const held = { ...record.heldBefore };
          placed = true;
          taken.forEach((handoff, at) => {
            const outcome = outcomes[at];
            if (outcome === undefined || outcome === "later") {
              placed = false;
              return;
            }
            if (outcome === "refused") placed = false;
            if (outcome === "unchanged" && !converted.has(handoff.handoffId))
              held[handoff.handoffId] = handoff.rowVersion;
            applied[handoff.handoffId] = handoff.rowVersion;
          });
          record = { ...record, applied };
          setHeldBefore(held);
          persist();
        } catch {
          // The moves worked out from the list put them in later.
          placed = false;
          ordered = false;
        }
      }
      for (const handoff of taken) placing.delete(handoff.handoffId);
      recompute();
      // Whoever takes over is there: should this account be marked as paused
      // for the day itself, its user is asked about the mark (SHR-DEC-234).
      if (taken.length) acted(dayKey);
      if (failure !== null && !taken.length) throw failure;
      return {
        taken,
        // A later part failed otherwise: the screen reads what stands now.
        changed: changed ?? (failure !== null ? { paused: true } : null),
        placed,
        ordered,
      };
    },
    async giveBack(handoffIds, restore) {
      if (!writable()) throw offline();
      const ids = [...new Set(handoffIds)];
      // As it stands now: the record forgets it once the takeover is over.
      const kept = new Set(Object.keys(record.heldBefore ?? {}));
      for (const handoffId of ids) returning.add(handoffId);
      try {
        const outcome = await giveBackNow(ids, kept, restore);
        // Giving back is the user's step as well (SHR-DEC-234).
        for (const dayKey of new Set(
          outcome.returned.map((handoff) => handoff.dayKey),
        ))
          acted(dayKey);
        return outcome;
      } finally {
        for (const handoffId of ids) returning.delete(handoffId);
        recomputeSoon();
      }
    },
    async putBack(handoffIds) {
      const ids = new Set(handoffIds);
      // What this account took over, and what it received by a handoff.
      const targets = [
        ...takeoversHeldBy(readable(), uid),
        ...receivedHeldBy(readable(), uid),
      ].filter((handoff) => ids.has(handoff.handoffId));
      if (!routes || !targets.length) return targets.length === 0;
      let whole = true;
      for (const dayKey of new Set(targets.map((handoff) => handoff.dayKey))) {
        const group = targets.filter((handoff) => handoff.dayKey === dayKey);
        const before = heldLists.get(dayKey);
        const outcomes = await routes
          .changeRouteItems(eventName, dayKey, [
            ...group.map((handoff) => ({
              kind: "add" as const,
              itemId: handoff.itemId,
            })),
            // Where they were, as far as the list is still the same.
            ...(before ? [{ kind: "order" as const, itemIds: before }] : []),
          ])
          .catch(() => []);
        group.forEach((_, at) => {
          const outcome = outcomes[at];
          if (outcome !== "moved" && outcome !== "unchanged") whole = false;
        });
      }
      recompute();
      return whole;
    },
    async answerTakenOver(handoffIds, answer) {
      const ids = new Set(handoffIds);
      // As the records stand now: one that is over needs no answer.
      const targets = readable().filter(
        (handoff) =>
          ids.has(handoff.handoffId) &&
          handoff.kind === "takeover" &&
          handoff.status === "accepted" &&
          handoff.holderUid === uid,
      );
      const answered: HandoffDocument[] = [];
      const later: string[] = [];
      if (answer === "keep") answered.push(...targets);
      else {
        const byDay = new Map<string, HandoffDocument[]>();
        for (const handoff of targets)
          byDay.set(handoff.dayKey, [
            ...(byDay.get(handoff.dayKey) ?? []),
            handoff,
          ]);
        for (const [dayKey, group] of byDay) {
          const outcomes = routes
            ? await routes
                .changeRouteItems(
                  eventName,
                  dayKey,
                  group.map((handoff) => ({
                    kind: "remove" as const,
                    itemId: handoff.itemId,
                  })),
                )
                .catch(() => [])
            : [];
          group.forEach((handoff, at) => {
            const outcome = outcomes[at];
            if (outcome === undefined || outcome === "later")
              later.push(handoff.handoffId);
            else answered.push(handoff);
          });
        }
      }
      if (answered.length) {
        const asked = { ...record.asked };
        for (const handoff of answered)
          asked[handoff.handoffId] = handoff.rowVersion;
        setAsked(asked);
        persist();
      }
      recompute();
      // Whoever took the items over is told that the holder keeps them. A
      // write that fails is not tried again: only that notice is missing.
      if (answer === "keep" && writable())
        for (let start = 0; start < answered.length; start += GIVE_BACK_AT_ONCE)
          await Promise.allSettled(
            answered.slice(start, start + GIVE_BACK_AT_ONCE).map((handoff) =>
              write(
                handoff.handoffId,
                () =>
                  server.changeHandoff(roomId, uid, handoff.handoffId, "keep"),
                (existing) => decideHandoffStep(existing, uid, "keep"),
                handoff.takerUid,
              ),
            ),
          );
      return {
        answered: answered.map((handoff) => handoff.handoffId),
        later,
      };
    },
  };

  async function giveBackNow(
    ids: readonly string[],
    kept: ReadonlySet<string>,
    restore: TakeoverRestore | undefined,
  ): Promise<GiveBackOutcome> {
    {
      const returned: HandoffDocument[] = [];
      const failed: string[] = [];
      let failure: unknown = null;
      for (let start = 0; start < ids.length; start += GIVE_BACK_AT_ONCE) {
        const results = await Promise.allSettled(
          ids.slice(start, start + GIVE_BACK_AT_ONCE).map((handoffId) =>
            write(
              handoffId,
              () => server.changeHandoff(roomId, uid, handoffId, "return"),
              (existing) => decideHandoffStep(existing, uid, "return"),
              null,
            ),
          ),
        );
        results.forEach((result, at) => {
          if (result.status === "fulfilled") returned.push(result.value);
          else {
            failed.push(ids[start + at]);
            failure ??= result.reason;
          }
        });
        // Not reached any more: the rest is not tried.
        if (!writable()) {
          failed.push(...ids.slice(start + GIVE_BACK_AT_ONCE));
          break;
        }
      }
      if (!returned.length && failure !== null) throw failure;
      // Out of this device's list, once the record is written.
      const byDay = new Map<string, string[]>();
      for (const handoff of returned) {
        if (kept.has(handoff.handoffId)) continue;
        byDay.set(handoff.dayKey, [
          ...(byDay.get(handoff.dayKey) ?? []),
          handoff.itemId,
        ]);
      }
      if (routes)
        for (const dayKey of new Set([
          ...byDay.keys(),
          ...(restore ? [restore.dayKey] : []),
        ]))
          await routes
            .changeRouteItems(eventName, dayKey, [
              ...(byDay.get(dayKey) ?? []).map((itemId) => ({
                kind: "remove" as const,
                itemId,
              })),
              // The list as it was before the takeover.
              ...(restore?.dayKey === dayKey
                ? [{ kind: "order" as const, itemIds: restore.order }]
                : []),
            ])
            .catch(() => {
              // The user takes them out by hand; the record stands.
            });
      return { returned, failed };
    }
  }
}

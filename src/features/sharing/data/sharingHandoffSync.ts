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
  describeHandoffs,
  dueHandoffMoves,
  dueHandoffFinishes,
  handoffsToFinish,
  noteHandoffsFinished,
  purchaseDealsWithItem,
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
  type RoomHandoffView,
} from "../domain/handoffs";
import {
  handoffAddedText,
  handoffDepartureNotices,
  handoffNoticesBetween,
  handoffRemovedText,
} from "../domain/handoffTexts";
import type { MemberDocument } from "../domain/roomDocuments";
import {
  isSharingServerError,
  SharingServerError,
} from "../domain/serverErrors";
import type { SharingRuntime } from "../types";
import type {
  HandoffEntry,
  HandoffWriteResult,
  SharingServerApi,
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
/** The kept copy is written again at least this often while lists arrive. */
export const HANDOFF_COPY_GAP_MS = 2 * 60_000;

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
   * execute list by a handoff.
   */
  notify: (text: string, announce: boolean, addedItemId?: string) => void;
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

const signatureOf = (
  source: string,
  handoffs: readonly HandoffDocument[],
  people: readonly HandoffPerson[],
  refused: Readonly<Record<HandoffRefusalCode, number>> = NO_HANDOFF_REFUSALS,
  finishing: HandoffFinishing = {},
  leaving: ReadonlySet<string> = new Set(),
): string =>
  JSON.stringify([
    source,
    [refused.handoff_already_settled, refused.handoff_target_gone],
    Object.entries(finishing).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    [...leaving].sort(),
    handoffs.map((handoff) => [
      handoff.handoffId,
      handoff.rowVersion,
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
  const routes = dependencies.routes ?? null;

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
        record = {
          uid,
          // What this session has done meanwhile stands.
          applied: { ...stored.applied, ...record.applied },
          copy: record.copy ?? stored.copy,
          ...(Object.keys(finishing).length ? { finishing } : {}),
        };
      }
      recordRead = true;
      // What was worked out before the record was read is stored now.
      persist();
      recompute();
    });

  const readable = (): HandoffDocument[] =>
    (entries ?? []).flatMap((entry) => (entry.handoff ? [entry.handoff] : []));

  /**
   * Of the items held in trust: those a change that is not judged yet deals
   * with, as it stands.
   */
  const leavingOf = (
    entrusted: readonly HandoffDocument[],
  ): ReadonlySet<string> =>
    new Set(
      entrusted
        .map((handoff) => handoff.itemId)
        .filter((itemId) => {
          const change = unsettled.get(itemId);
          return change && purchaseDealsWithItem(change.from, change.to);
        }),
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
    const ready = dueHandoffMoves(usable, uid, record.applied).filter(
      (move) =>
        // A day this device has not compared with the server waits.
        room.routeCompared(move.dayKey) &&
        !waiting.has(`${move.handoffId}:${move.rowVersion}`),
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
    const key = `${due.handoffId}:${due.rowVersion}`;
    const retry = (): void => {
      waiting.add(key);
      room.later(() => {
        waiting.delete(key);
        recompute();
      }, HANDOFF_RETRY_MS);
    };
    moving = true;
    void routes
      .changeRouteItems(eventName, due.dayKey, [
        { kind: due.move, itemId: due.itemId },
      ])
      .then(([outcome]) => {
        if (outcome === undefined || outcome === "later") {
          retry();
          return;
        }
        // The item left the list without a question: said afterwards
        // (SHR-HAND-006; in focus mode the place on the screen changes).
        if (outcome === "moved" && due.move === "remove")
          room.notify(handoffRemovedText(room.itemLabel(due.itemId)), true);
        // The item came in: its row appears, or moves from the candidates
        // (and takes the pressed mark with it, after "引き受ける").
        if (outcome === "moved" && due.move === "add")
          room.notify(
            handoffAddedText(room.itemLabel(due.itemId)),
            true,
            due.itemId,
          );
        // Done once for this version, whatever became of the list since.
        record = {
          ...record,
          applied: { ...record.applied, [due.handoffId]: due.rowVersion },
        };
        persist();
      }, retry)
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
      const lists = describeHandoffs(usable, uid, record.finishing);
      const leaving = leavingOf(lists.entrusted);
      text = signatureOf(
        source,
        usable,
        people,
        refused,
        record.finishing,
        leaving,
      );
      if (text !== currentText)
        next = {
          source,
          asOf: receivedAt,
          ...lists,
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
      entries = null;
      told = null;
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
      return write(
        handoffId,
        () => server.proposeHandoff(roomId, uid, offer),
        (existing) => decideHandoffOffer(existing, uid, offer),
        counterpartUid,
      );
    },
    async answer(handoffId, step) {
      if (!writable()) throw offline();
      return write(
        handoffId,
        () => server.changeHandoff(roomId, uid, handoffId, step),
        (existing) => decideHandoffStep(existing, uid, step),
        null,
      );
    },
  };
}

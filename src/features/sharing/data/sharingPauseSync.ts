/**
 * The pause marks of one followed room (`sharing-fs-v4`; protocol 3.14,
 * 5.12; SHR-TAKE-001 to 006): the listener, the list the screens read, what
 * the user is told when a mark is set or taken off, and the two writes.
 *
 * A mark is set and taken off only while the room is connected: nothing is
 * kept for later (SHR-DEC-217). The device keeps no copy of the marks
 * either: what it shows without a connection is what it received while this
 * session was running, and after a restart nothing until the server answers.
 */
import type { HandoffPerson } from "../domain/handoffs";
import {
  describePauses,
  pauseIdOf,
  pauseStands,
  usablePauses,
  type PauseDocument,
  type RoomPauseView,
} from "../domain/pauses";
import {
  PAUSE_DAY_NOT_SHARED_TEXT,
  PAUSE_MEMBER_GONE_TEXT,
  pauseNoticesBetween,
  type PauseNotice,
} from "../domain/pauseTexts";
import type { MemberDocument } from "../domain/roomDocuments";
import {
  SharingServerError,
  isSharingServerError,
} from "../domain/serverErrors";
import { routeDayId } from "../domain/sharedMap";
import type {
  PauseEntry,
  PauseWriteResult,
  SharingServerApi,
} from "./sharingServerApi";

/** What the sync session lends to the pause marks of one room. */
export interface PauseRoom {
  roomId: string;
  uid: string;
  server: SharingServerApi;
  /** The room is followed and the server can be reached. */
  live: () => boolean;
  /**
   * Tells the user something once; `announce`: also on the screen. `about`:
   * what the notice is, where the screens treat it differently.
   */
  notify: (
    text: string,
    announce: boolean,
    about?: Pick<PauseNotice, "own" | "pauseDayKey">,
  ) => void;
  now: () => number;
  publish: () => void;
  /** A listener ended: the room's connection decides what follows. */
  listenerFailed: (error: unknown) => void;
  /** The members of the room; null until the server has told. */
  members: () => readonly MemberDocument[] | null;
  /** The days the room's per-day settings name; null until known. */
  days: () => ReadonlySet<string> | null;
  /** Which marks stand changed: what is worked out from them follows. */
  marksChanged: () => void;
  /**
   * Why the server refused a write that the document itself allows: the
   * room, the membership of this account, or that of the marked member.
   */
  refusalCause: (
    error: unknown,
    memberUid: string,
  ) => Promise<SharingServerError>;
}

export interface PauseSession {
  /** Attaches the listener; returns the function that detaches it. */
  connect(): () => void;
  /** The members or the days of the room may have changed. */
  changed(): void;
  /** The room stopped. `ended`: it is over for this device. */
  stopped(ended: boolean): void;
  view(): RoomPauseView | null;
  /**
   * This account marks a member (or itself) as paused for a day. Resolves
   * with the mark as it stands. Rejects with a `SharingServerError`:
   * `network` while the room is not connected.
   */
  set(memberUid: string, dayKey: string): Promise<PauseDocument>;
  /**
   * This account takes the mark off. Resolves with the document, or null
   * when there was no mark. Rejects likewise.
   */
  clear(memberUid: string, dayKey: string): Promise<PauseDocument | null>;
}

/** The refusals whose reason is looked for (the room, the membership). */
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

export function createPauseSession(room: PauseRoom): PauseSession {
  const { roomId, uid, server } = room;

  /** What the listener last delivered; null before the first delivery. */
  let entries: readonly PauseEntry[] | null = null;
  let receivedAt: number | null = null;
  /** `entries` came in this connection, and the listener is attached. */
  let fresh = false;
  /** The room is over for this device. */
  let over = false;
  let current: RoomPauseView | null = null;
  let currentText = "";
  /** Which marks stand, as a text: what the placements depend on. */
  let marksText = "";
  let scheduled = false;
  /**
   * The list the user was last told about: a mark that is set or taken off
   * is said once, from the lists of this session only. Null until the first
   * list of the session is in (what stood before is not news).
   */
  let told: readonly PauseDocument[] | null = null;
  /** The ID of each day (`routeDayId`); "" for a day it could not be made for. */
  const dayIds = new Map<string, string>();
  let resolving = false;

  const recomputeSoon = (): void => {
    if (scheduled || over) return;
    scheduled = true;
    queueMicrotask(recompute);
  };

  const resolveDays = (dayKeys: readonly string[]): void => {
    if (resolving) return;
    resolving = true;
    void Promise.all(
      dayKeys.map(async (dayKey) => {
        let dayId = "";
        try {
          dayId = await routeDayId(dayKey);
        } catch {
          // Without the ID no mark of that day is used.
        }
        dayIds.set(dayKey, dayId);
      }),
    ).then(() => {
      resolving = false;
      recomputeSoon();
    });
  };

  const show = (next: RoomPauseView | null, text: string): void => {
    if (text === currentText) return;
    current = next;
    currentText = text;
    const marks = next
      ? JSON.stringify(
          [...next.byMember].map(([memberUid, pauses]) => [
            memberUid,
            pauses.map((pause) => pause.dayKey),
          ]),
        )
      : "";
    room.publish();
    if (marks !== marksText) {
      marksText = marks;
      room.marksChanged();
    }
  };

  function recompute(): void {
    scheduled = false;
    if (over) return;
    const members = room.members();
    const days = room.days();
    // Before the first list, and while the members or the days are not
    // known, what is shown stays as it is.
    if (!entries || !members || !days) return;
    const missing = [...days].filter((dayKey) => !dayIds.has(dayKey));
    if (missing.length) {
      resolveDays(missing);
      return;
    }
    const live = fresh && room.live();
    const usable = usablePauses(
      entries.flatMap((entry) => (entry.pause ? [entry.pause] : [])),
      {
        activeUids: new Set(members.map((member) => member.uid)),
        dayIds: new Map(
          [...days].flatMap((dayKey) => {
            const dayId = dayIds.get(dayKey);
            return dayId ? [[dayKey, dayId] as const] : [];
          }),
        ),
      },
    );
    const people: HandoffPerson[] = members.map(
      ({ uid: account, nickname, color }) => ({
        uid: account,
        nickname,
        color,
      }),
    );
    const names = new Map(people.map((person) => [person.uid, person]));
    if (live) {
      for (const notice of pauseNoticesBetween(told, usable, uid, names))
        room.notify(notice.text, notice.announce, {
          ...(notice.own ? { own: true } : {}),
          ...(notice.pauseDayKey === undefined
            ? {}
            : { pauseDayKey: notice.pauseDayKey }),
        });
      told = usable;
    }
    const byMember = describePauses(usable);
    show(
      { live, asOf: receivedAt, byMember, people: names },
      JSON.stringify([
        live,
        [...byMember].map(([memberUid, pauses]) => [
          memberUid,
          pauses.map((pause) => [
            pause.dayKey,
            pause.setByUid,
            pause.createdAt,
          ]),
        ]),
        people.map(({ uid: account, nickname, color }) => [
          account,
          nickname,
          color,
        ]),
      ]),
    );
  }

  /** Writes are made from the server's list of this connection only. */
  const writable = (): boolean => fresh && room.live() && !over;

  /**
   * What a write of this device returned goes into the list at once; the
   * times the server set follow with the listener.
   */
  const takeIn = (pause: PauseDocument): void => {
    if (over) return;
    const at = room.now();
    const known: PauseDocument = pauseStands(pause)
      ? { ...pause, createdAt: pause.createdAt ?? at }
      : { ...pause, clearedAt: pause.clearedAt ?? at };
    entries = [
      ...(entries ?? []).filter((entry) => entry.pauseId !== pause.pauseId),
      { pauseId: pause.pauseId, pause: known },
    ];
    recompute();
  };

  const write = async (
    memberUid: string,
    send: () => Promise<PauseWriteResult>,
  ): Promise<PauseDocument | null> => {
    let result: PauseWriteResult;
    try {
      result = await send();
    } catch (error) {
      if (!isSharingServerError(error) || !REFUSALS.includes(error.code))
        throw error;
      throw await room.refusalCause(error, memberUid);
    }
    if (result.pause) takeIn(result.pause);
    return result.pause;
  };

  /** The mark's ID, after the checks every write starts with. */
  const target = async (memberUid: string, dayKey: string): Promise<string> => {
    const members = room.members();
    const days = room.days();
    if (!writable() || !members || !days) throw offline();
    if (!members.some((member) => member.uid === memberUid))
      throw new SharingServerError("invalid_request", PAUSE_MEMBER_GONE_TEXT);
    if (!days.has(dayKey))
      throw new SharingServerError(
        "invalid_request",
        PAUSE_DAY_NOT_SHARED_TEXT,
      );
    return pauseIdOf(memberUid, await routeDayId(dayKey));
  };

  return {
    connect() {
      over = false;
      const release = server.watchPauses(roomId, {
        next: (delivered) => {
          entries = delivered;
          receivedAt = room.now();
          fresh = true;
          recompute();
        },
        error: (error) => {
          fresh = false;
          room.listenerFailed(error);
        },
      });
      return () => {
        fresh = false;
        release();
        recompute();
      };
    },
    changed: recomputeSoon,
    stopped(ended) {
      fresh = false;
      if (!ended) {
        recompute();
        return;
      }
      // The room is over: nothing of its marks is shown.
      over = true;
      entries = null;
      told = null;
      show(null, "");
    },
    view: () => current,
    async set(memberUid, dayKey) {
      const pauseId = await target(memberUid, dayKey);
      const pause = await write(memberUid, () =>
        server.setPause(roomId, uid, pauseId, memberUid, dayKey),
      );
      // Setting a mark always leaves a document.
      if (!pause) throw new SharingServerError("invalid_request");
      return pause;
    },
    async clear(memberUid, dayKey) {
      const pauseId = await target(memberUid, dayKey);
      return write(memberUid, () => server.clearPause(roomId, uid, pauseId));
    },
  };
}

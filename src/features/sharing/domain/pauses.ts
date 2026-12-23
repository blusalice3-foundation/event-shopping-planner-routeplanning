/**
 * The pause mark of a member for one day (`sharing-fs-v4`; protocol 3.14,
 * 4.6, 5.12; SHR-TAKE-001 to 006): the document, which marks a device uses,
 * and what the screens read about them. Everything here is a pure function;
 * the server is reached by `data/sharingPauseSync.ts`.
 *
 * One document stands for one member and one day (`{memberUid}_{dayId}`,
 * the day ID being that of the member's route). Taking the mark off leaves
 * the document, which then tells who did it and when; setting the mark again
 * rewrites the same document.
 */
import type { HandoffPerson } from "./handoffs";
import { MAP_LIMITS } from "./sharedMap";

export interface PauseDocument {
  /** `{memberUid}_{dayId}`: the document's ID. */
  pauseId: string;
  /** Whose rounds are interrupted. */
  memberUid: string;
  /** The day, in the form the routes use (3.10, 3.11). */
  dayKey: string;
  /** Who set the mark (the member, or anyone else in the room). */
  setByUid: string;
  /**
   * When the mark was set (again), in milliseconds of the server's time.
   * Null where the device does not know it yet: in what a write of this
   * device returns.
   */
  createdAt: number | null;
  /** Who took the mark off. Null: the mark stands. */
  clearedByUid: string | null;
  /** When it was taken off; null while it stands, and where not known yet. */
  clearedAt: number | null;
}

export const pauseIdOf = (memberUid: string, dayId: string): string =>
  `${memberUid}_${dayId}`;

type Raw = Readonly<Record<string, unknown>>;
const isRaw = (value: unknown): value is Raw =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 1;
const isTime = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isFinite(value));

const DOCUMENT_KEYS: readonly string[] = [
  "memberUid",
  "dayKey",
  "setByUid",
  "createdAt",
  "clearedByUid",
  "clearedAt",
];
/** The ID of a day: SHA-256 as lower-case hex (`routeDayId`). */
const DAY_ID = /^[0-9a-f]{64}$/;

/**
 * A pause mark as the server holds it, with its times in milliseconds (null
 * where the server has not set them yet). Null: not in the known shape; such
 * a document is not used. Whether the ID names the day of `dayKey` is looked
 * at by `usablePauses` (working the day's ID out takes a moment).
 */
export function parsePauseDocument(
  pauseId: string,
  value: unknown,
): PauseDocument | null {
  if (!isRaw(value)) return null;
  if (
    Object.keys(value).length !== DOCUMENT_KEYS.length ||
    !DOCUMENT_KEYS.every((key) =>
      Object.prototype.hasOwnProperty.call(value, key),
    )
  )
    return null;
  const { memberUid, dayKey, setByUid, createdAt, clearedByUid, clearedAt } =
    value;
  if (
    !isText(memberUid) ||
    !isText(dayKey) ||
    dayKey.length > MAP_LIMITS.dayKeyMax ||
    !isText(setByUid) ||
    !isTime(createdAt) ||
    !(clearedByUid === null || isText(clearedByUid)) ||
    !isTime(clearedAt) ||
    // A mark that stands names nobody who took it off, and no time of it.
    (clearedByUid === null && clearedAt !== null)
  )
    return null;
  if (
    !pauseId.startsWith(`${memberUid}_`) ||
    !DAY_ID.test(pauseId.slice(memberUid.length + 1))
  )
    return null;
  return {
    pauseId,
    memberUid,
    dayKey,
    setByUid,
    createdAt,
    clearedByUid,
    clearedAt,
  };
}

/** Whether the mark stands (it was not taken off). */
export const pauseStands = (pause: PauseDocument): boolean =>
  pause.clearedByUid === null;

export interface PauseUseContext {
  /** The members of the room now. */
  activeUids: ReadonlySet<string>;
  /** The days the room's per-day settings name, with the ID of each. */
  dayIds: ReadonlyMap<string, string>;
}

/**
 * The documents a device uses (protocol 5.12): those whose member is in the
 * room, whose day the room's settings name, and whose ID is that of the
 * member and the day. Both the marks that stand and those taken off.
 */
export const usablePauses = (
  pauses: readonly PauseDocument[],
  context: PauseUseContext,
): PauseDocument[] =>
  pauses.filter(
    (pause) =>
      context.activeUids.has(pause.memberUid) &&
      context.dayIds.get(pause.dayKey) !== undefined &&
      pause.pauseId ===
        pauseIdOf(pause.memberUid, context.dayIds.get(pause.dayKey) as string),
  );

/** What the screens read about the pause marks of one room. */
export interface RoomPauseView {
  /**
   * The list is the server's of this connection: a mark can be set and taken
   * off. False: shown as last received, and nothing can be changed.
   */
  live: boolean;
  /** When the list was received from the server. */
  asOf: number | null;
  /**
   * The marks that stand, by member, each member's by the name of the day.
   * The same object until its content changes.
   */
  byMember: ReadonlyMap<string, readonly PauseDocument[]>;
  /** The members of the room, by account: for the names. */
  people: ReadonlyMap<string, HandoffPerson>;
}

/** The marks that stand, by member; each member's days in the order of their names. */
export function describePauses(
  usable: readonly PauseDocument[],
): ReadonlyMap<string, readonly PauseDocument[]> {
  const byMember = new Map<string, PauseDocument[]>();
  for (const pause of usable) {
    if (!pauseStands(pause)) continue;
    const list = byMember.get(pause.memberUid) ?? [];
    list.push(pause);
    byMember.set(pause.memberUid, list);
  }
  for (const list of byMember.values())
    list.sort((a, b) =>
      a.dayKey < b.dayKey ? -1 : a.dayKey > b.dayKey ? 1 : 0,
    );
  return byMember;
}

const NO_PAUSES: readonly PauseDocument[] = [];

/** The marks of one member that stand. */
export const pausesOfMember = (
  view: Pick<RoomPauseView, "byMember"> | null | undefined,
  memberUid: string,
): readonly PauseDocument[] => view?.byMember.get(memberUid) ?? NO_PAUSES;

/** The mark of a member for a day, while it stands; null otherwise. */
export const pauseOfDay = (
  view: Pick<RoomPauseView, "byMember"> | null | undefined,
  memberUid: string,
  dayKey: string | null | undefined,
): PauseDocument | null =>
  dayKey
    ? (pausesOfMember(view, memberUid).find(
        (pause) => pause.dayKey === dayKey,
      ) ?? null)
    : null;

/** What a request to set or to take off a mark came to. */
export type PauseDecision =
  /** `pause` is what has to be written (its times are the server's to set). */
  | { outcome: "write"; pause: PauseDocument; create: boolean }
  /** The mark already is as the request wants it; nothing is written. */
  | { outcome: "same-state"; pause: PauseDocument | null };

/**
 * What setting the mark does to the document (protocol 5.12): made when
 * there is none, set again when it was taken off, and left as it is while
 * the mark stands (whoever set it first stays named).
 */
export function decidePauseSet(
  current: PauseDocument | null,
  uid: string,
  pauseId: string,
  memberUid: string,
  dayKey: string,
): PauseDecision {
  if (current && pauseStands(current))
    return { outcome: "same-state", pause: current };
  return {
    outcome: "write",
    create: !current,
    pause: {
      pauseId,
      memberUid,
      dayKey,
      setByUid: uid,
      createdAt: null,
      clearedByUid: null,
      clearedAt: null,
    },
  };
}

/** What taking the mark off does: nothing when it does not stand. */
export function decidePauseClear(
  current: PauseDocument | null,
  uid: string,
): PauseDecision {
  if (!current || !pauseStands(current))
    return { outcome: "same-state", pause: current };
  return {
    outcome: "write",
    create: false,
    pause: { ...current, clearedByUid: uid, clearedAt: null },
  };
}

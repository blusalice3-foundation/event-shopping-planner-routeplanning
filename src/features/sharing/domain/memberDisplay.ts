/**
 * How a member of a room is shown in a narrow place: a colour and the first
 * character of the nickname. The colour never stands alone; the character
 * and a text for assistive technology go with it.
 */
import type { MemberColor, MemberDocument } from "./roomDocuments";
import { MEMBER_SEEN_RECENTLY_MS } from "./syncState";

/** Background and text classes with a contrast of at least 4.5:1. */
export const MEMBER_COLOR_CLASSES: Readonly<Record<MemberColor, string>> = {
  c1: "bg-sky-700 text-white",
  c2: "bg-emerald-700 text-white",
  c3: "bg-amber-800 text-white",
  c4: "bg-fuchsia-700 text-white",
  c5: "bg-slate-600 text-white",
};

/**
 * The border of a mark that is drawn as an outline (a member who was not
 * confirmed for a while): the member's colour, with the text in a neutral
 * colour so that it stays readable.
 */
export const MEMBER_OUTLINE_CLASSES: Readonly<Record<MemberColor, string>> = {
  c1: "border-sky-700 dark:border-sky-400",
  c2: "border-emerald-700 dark:border-emerald-400",
  c3: "border-amber-800 dark:border-amber-500",
  c4: "border-fuchsia-700 dark:border-fuchsia-400",
  c5: "border-slate-600 dark:border-slate-300",
};

/** The same colours for a canvas (the map), as `MEMBER_COLOR_CLASSES`. */
export const MEMBER_COLOR_HEX: Readonly<Record<MemberColor, string>> = {
  c1: "#0369a1",
  c2: "#047857",
  c3: "#92400e",
  c4: "#a21caf",
  c5: "#475569",
};

/** The letter the marks of a paused member's items carry (SHR-DEC-215). */
export const PAUSED_MARK_LETTER = "止";

/** A time of the same day as the screens show it; "不明" when not known. */
export const memberTimeText = (time: number | null | undefined): string =>
  typeof time === "number"
    ? new Date(time).toLocaleTimeString("ja-JP", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "不明";

/** The first character of the nickname (a whole character, not half a pair). */
export const memberInitial = (nickname: string): string =>
  Array.from(nickname.trim())[0] ?? "？";

/** Whether the member's app reported itself recently. A hint, not a fact. */
export const memberSeenRecently = (
  member: Pick<MemberDocument, "lastSeenAt">,
  now: number,
): boolean =>
  member.lastSeenAt !== undefined &&
  now - member.lastSeenAt <= MEMBER_SEEN_RECENTLY_MS;

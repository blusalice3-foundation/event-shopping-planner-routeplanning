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

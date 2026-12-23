/**
 * What the screens say about the pause marks (SHR-TAKE-001 to 006): the
 * labels, the questions, the notices, and the sentences for a step that was
 * not taken. Plain functions: the screens and the sync session both read
 * them.
 *
 * The user confirmed the wording on 2026-12-23 (SHR-DEC-204). The list of
 * the texts: docs/sharing-feature-route-takeover-texts-20261223.md.
 */
import { handoffMemberName, type HandoffNames } from "./handoffTexts";
import { memberTimeText } from "./memberDisplay";
import { pauseStands, type PauseDocument } from "./pauses";
import { describeSharingFailure, isSharingServerError } from "./serverErrors";

/** To mark another member. */
export const PAUSE_SET_LABEL = "中断にする";
/** To mark oneself. */
export const PAUSE_SET_SELF_LABEL = "中断する";
export const PAUSE_CLEAR_LABEL = "中断を外す";
export const PAUSE_CANCEL_LABEL = "やめる";
export const PAUSE_CLOSE_LABEL = "閉じる";
/** The tag beside a paused member in the list of the members. */
export const PAUSE_TAG_TEXT = "中断";
/** What the button of a member in that list opens. */
export const pauseMemberButtonText = (name: string): string =>
  `${name}の中断の印`;

/** Said in place of the name of whoever set a mark and left the room since. */
export const PAUSE_SETTER_GONE_TEXT = "退出したメンバー";

/** The answer to a step tried while the room is not connected (SHR-DEC-217). */
export const PAUSE_OFFLINE_TEXT =
  "サーバーとつながっていないため、いまは中断の操作ができません。つながってから、もう一度お試しください。";
/** While the device cannot change a mark, beside the button. */
export const PAUSE_OFFLINE_NOTE =
  "サーバーとつながっていないため、いまは変えられません。通信できるときに行えます。";
/** Before the server has told which marks stand. */
export const PAUSE_WAITING_NOTE = "サーバーの確認を待っています。";
/** While no day is on the screen. */
export const PAUSE_NO_DAY_NOTE =
  "日を表示しているときに、その日を中断にできます。";
/** Said when the day on the screen is not one the room shares. */
export const PAUSE_DAY_NOT_SHARED_TEXT =
  "この日は、まだルームで共有されていないため、中断にできません。ホストの端末が通信できるときに、共有されます。";
/** Said when the member is no longer in the room. */
export const PAUSE_MEMBER_GONE_TEXT =
  "このメンバーは、ルームにいないため、中断にできません。";

const setterName = (names: HandoffNames, uid: string): string =>
  names.get(uid) ? handoffMemberName(names, uid) : PAUSE_SETTER_GONE_TEXT;

/** The line of a member's row: "1日目：中断（Bさんが10:50に設定）". */
export const pauseMemberLineText = (
  pause: PauseDocument,
  names: HandoffNames,
  selfUid: string,
): string =>
  `${pause.dayKey}：中断（${
    pause.setByUid === selfUid ? "あなた" : setterName(names, pause.setByUid)
  }が${memberTimeText(pause.createdAt)}に設定）`;

export const pauseSetTitleText = (self: boolean): string =>
  self ? "巡回を中断する" : "メンバーを中断にする";

/** What the question before a mark says (plan 6.1). */
export const pauseSetQuestionText = (
  name: string,
  dayKey: string,
  self: boolean,
): string =>
  self
    ? `あなたを、${dayKey}の中断にします。ほかのメンバーが、あなたの残りを引き継げるようになります。`
    : `${name}を、${dayKey}の中断にします。ほかのメンバーが、${name}の残りを引き継げるようになります。${name}にも通知されます。`;

/** Added to the question when the member seems to be using the app (SHR-DEC-174). */
export const pauseSeenRecentlyText = (name: string): string =>
  `${name}は、最近アプリの画面を見ています。`;

export const pauseSetDoneText = (
  name: string,
  dayKey: string,
  self: boolean,
): string =>
  self
    ? `${dayKey}を、中断にしました。戻ったら、「${PAUSE_CLEAR_LABEL}」を押してください。`
    : `${name}を、${dayKey}の中断にしました。`;

export const pauseClearDoneText = (
  name: string,
  dayKey: string,
  self: boolean,
): string =>
  self
    ? `${dayKey}の中断を外しました。`
    : `${name}の、${dayKey}の中断を外しました。`;

/** The line the paused member's own screen keeps (SHR-DEC-213). */
export const PAUSE_OWN_LINE_TEXT = "中断中です";
export const pauseOwnDetailText = (
  pause: PauseDocument,
  names: HandoffNames,
  selfUid: string,
): string =>
  `${pauseMemberLineText(pause, names, selfUid)}。ほかのメンバーが、あなたの残りを引き継げます。購入の記録と実行リストは、今までどおり使えます。戻ったら、印を外してください。`;

/** Something the user is told once. */
export interface PauseNotice {
  text: string;
  /** Also said on the screen for a moment, not only kept in the panel. */
  announce: boolean;
  /** What this account did itself: kept in the panel only (SHR-DEC-241). */
  own?: boolean;
  /**
   * Another member marked this account as paused for this day: the notice
   * carries the button that takes the mark off (SHR-DEC-235).
   */
  pauseDayKey?: string;
}

/** What the panel keeps of a mark this account set itself (SHR-DEC-241). */
export const pauseOwnSetText = (
  member: string,
  dayKey: string,
  self: boolean,
): string =>
  self
    ? `あなたが、${dayKey}の巡回を中断しました。`
    : `あなたが、${member}を${dayKey}の中断にしました。`;

/** What the panel keeps of a mark this account took off itself. */
export const pauseOwnClearedText = (
  member: string,
  dayKey: string,
  self: boolean,
): string =>
  self
    ? `あなたが、${dayKey}の中断を外しました。`
    : `あなたが、${member}の${dayKey}の中断を外しました。`;

/**
 * What changed between two lists of the marks a device uses (SHR-TAKE-003):
 * a mark that was set, and one that was taken off, with who did it. What
 * this account did itself is not said on the screen (its screen says it at
 * once), but the panel keeps it, also on another device of the account
 * (SHR-DEC-241). A mark whose document is gone tells nothing: the member
 * left the room. `previous` null (nothing known before): nothing is told.
 */
export function pauseNoticesBetween(
  previous: readonly PauseDocument[] | null,
  next: readonly PauseDocument[],
  uid: string,
  names: HandoffNames,
): PauseNotice[] {
  if (!previous) return [];
  const before = new Map(previous.map((pause) => [pause.pauseId, pause]));
  const notices: PauseNotice[] = [];
  for (const pause of next) {
    const last = before.get(pause.pauseId);
    const day = pause.dayKey;
    const member = handoffMemberName(names, pause.memberUid);
    if (pauseStands(pause)) {
      // Set, or set again since the last list.
      if (last && pauseStands(last) && last.createdAt === pause.createdAt)
        continue;
      if (pause.setByUid === uid) {
        notices.push({
          announce: false,
          own: true,
          text: pauseOwnSetText(member, day, pause.memberUid === uid),
        });
        continue;
      }
      const by = handoffMemberName(names, pause.setByUid);
      notices.push({
        announce: true,
        ...(pause.memberUid === uid ? { pauseDayKey: day } : {}),
        text:
          pause.memberUid === uid
            ? `${by}が、あなたを${day}の中断にしました。戻ったら、「${PAUSE_CLEAR_LABEL}」を押してください。`
            : pause.setByUid === pause.memberUid
              ? `${member}が、${day}の巡回を中断しました。残りを引き継げます。`
              : `${by}が、${member}を${day}の中断にしました。残りを引き継げます。`,
      });
      continue;
    }
    // Taken off: told only for a mark that was seen standing.
    if (!last || !pauseStands(last)) continue;
    if (pause.clearedByUid === uid) {
      notices.push({
        announce: false,
        own: true,
        text: pauseOwnClearedText(member, day, pause.memberUid === uid),
      });
      continue;
    }
    const by = handoffMemberName(names, pause.clearedByUid);
    notices.push({
      announce: true,
      text:
        pause.memberUid === uid
          ? `${by}が、あなたの${day}の中断を外しました。`
          : pause.clearedByUid === pause.memberUid
            ? `${member}が、${day}の中断を外しました。`
            : `${by}が、${member}の${day}の中断を外しました。`,
    });
  }
  return notices;
}

/** The sentence for a step on a mark that was not taken. */
export function describePauseFailure(error: unknown): string {
  return isSharingServerError(error, "network")
    ? PAUSE_OFFLINE_TEXT
    : describeSharingFailure(error);
}

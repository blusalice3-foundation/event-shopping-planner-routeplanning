/**
 * What the screens and the notices say about taking over the route of a
 * member who is marked as paused (SHR-TAKE-007 to 027). Plain functions: the
 * screens and the sync session both read them.
 *
 * The wording is the draft of the plan; the user confirms it on the screens
 * (SHR-DEC-204).
 */
import type { HandoffDocument } from "./handoffs";
import {
  handoffMemberName,
  type HandoffNames,
  type HandoffNotice,
} from "./handoffTexts";

/** In the name of the icon of the sync state (SHR-TAKE-004). */
export const TAKEOVER_ICON_NOTE =
  "中断したメンバーの、引き継がれていない残りがあります";

/** After the tag of a paused member, in the panel of the sync state. */
export const pausedRemainingText = (left: number, untaken: number): string =>
  left === 0
    ? "残りは、ありません"
    : untaken === 0
      ? `残り${left}件（全部、引き継がれています）`
      : untaken === left
        ? `残り${left}件（まだ、誰も引き継いでいません）`
        : `残り${left}件（うち${untaken}件は、まだ引き継がれていません）`;

/** In the question before a member is marked as paused. */
export const pauseRemainingCountText = (name: string, left: number): string =>
  left === 0
    ? `${name}の、この日の残りは、ありません。`
    : `${name}の、この日の残りは、${left}件です。`;

/** The mark of the icon of the sync state (SHR-DEC-215). */
export const TAKEOVER_ICON_MARK = "止";

const who = (names: HandoffNames, account: string, uid: string): string =>
  account === uid ? "あなた" : handoffMemberName(names, account);

const takenText = (
  taker: string,
  holder: string,
  dayKey: string,
  count: number,
  untaken: number | null,
): string =>
  `${taker}が、${holder}の${dayKey}の残り${count}件を引き継ぎました。` +
  (untaken === null
    ? ""
    : untaken === 0
      ? "残りは、ありません。"
      : `まだ${untaken}件あります。`);

const returnedText = (
  taker: string,
  holder: string,
  dayKey: string,
  count: number,
  untaken: number | null,
): string =>
  `${taker}が、${holder}の${dayKey}の分を${count}件返しました。` +
  (untaken === null
    ? ""
    : `${holder}の、引き継がれていない残りは、${untaken}件です。`);

export const takeoverConvertedText = (holder: string, label: string): string =>
  `${holder}が中断中のため、「${label}」は、返事を待たずに引き継ぎました。`;

export const takeoverKeptText = (holder: string, count: number): string =>
  `${holder}が戻り、あなたが引き継いだ${count}件を、自分の実行リストにも残しました。二重に買わないよう、${holder}と連絡を取ってください。`;

/** The takeover the document is the standing record of, or null. */
const standing = (handoff: HandoffDocument | undefined): boolean =>
  handoff?.kind === "takeover" && handoff.status === "accepted";

/**
 * What changed for `uid` between two lists of the handoffs its device uses,
 * as far as takeovers go (SHR-TAKE-022): who took how many items of whom,
 * and who gave how many back, one notice for each of whoever took, whoever
 * held and day. What `uid` did itself is not told: its own screen shows it.
 * `previous` null (nothing known before): nothing is told.
 *
 * `untakenOf`: how many items of a member's day nobody has taken yet, as the
 * device works it out from `next`; null when not known.
 */
export function takeoverNoticesBetween(
  previous: readonly HandoffDocument[] | null,
  next: readonly HandoffDocument[],
  uid: string,
  names: HandoffNames,
  labelOf: (itemId: string) => string,
  untakenOf: (memberUid: string, dayKey: string) => number | null,
): HandoffNotice[] {
  if (!previous) return [];
  const before = new Map(previous.map((entry) => [entry.handoffId, entry]));
  const notices: HandoffNotice[] = [];
  const groups = new Map<
    string,
    {
      event: "taken" | "returned" | "kept";
      takerUid: string;
      holderUid: string;
      dayKey: string;
      count: number;
    }
  >();
  const count = (
    event: "taken" | "returned" | "kept",
    handoff: HandoffDocument,
  ): void => {
    const takerUid = handoff.takerUid ?? "";
    const key = JSON.stringify([
      event,
      takerUid,
      handoff.holderUid,
      handoff.dayKey,
    ]);
    const group = groups.get(key) ?? {
      event,
      takerUid,
      holderUid: handoff.holderUid,
      dayKey: handoff.dayKey,
      count: 0,
    };
    group.count += 1;
    groups.set(key, group);
  };
  for (const handoff of next) {
    if (handoff.kind !== "takeover") continue;
    const last = before.get(handoff.handoffId);
    if (last && last.rowVersion >= handoff.rowVersion) continue;
    if (handoff.status === "accepted") {
      if (standing(last)) {
        // The same takeover, one write later: the holder keeps the item.
        if (handoff.holderKept && !last?.holderKept && handoff.takerUid === uid)
          count("kept", handoff);
        continue;
      }
      if (handoff.takerUid !== uid) count("taken", handoff);
      else if (last?.status === "open" && last.kind === "take")
        // This account's own offer, made a takeover by its device.
        notices.push({
          announce: false,
          text: takeoverConvertedText(
            handoffMemberName(names, handoff.holderUid),
            labelOf(handoff.itemId),
          ),
        });
    } else if (
      handoff.status === "cancelled" &&
      standing(last) &&
      handoff.takerUid !== uid
    )
      count("returned", handoff);
  }
  for (const group of groups.values()) {
    const taker = handoffMemberName(names, group.takerUid);
    const holder = who(names, group.holderUid, uid);
    const untaken = untakenOf(group.holderUid, group.dayKey);
    notices.push({
      announce: true,
      text:
        group.event === "taken"
          ? takenText(taker, holder, group.dayKey, group.count, untaken)
          : group.event === "returned"
            ? returnedText(taker, holder, group.dayKey, group.count, untaken)
            : takeoverKeptText(
                handoffMemberName(names, group.holderUid),
                group.count,
              ),
    });
  }
  return notices;
}

// ── what a request came to (the screens of stage 4 and 6 use them) ────────

export const TAKEOVER_MARK_GONE_TEXT = "中断の印が外れたので、引き継げません。";
export const TAKEOVER_CHANGED_TEXT =
  "ほかのメンバーが先に引き継いだアイテムがあるため、何も引き継いでいません。いま引き継げる分を、確かめてください。";
export const TAKEOVER_OWN_TEXT = "自分の分は、引き継げません。";
export const takeoverDoneText = (holder: string, count: number): string =>
  `${holder}の残り${count}件を引き継ぎ、あなたの実行リストへ入れました。`;
export const takeoverDoneLaterText = (holder: string, count: number): string =>
  `${holder}の残り${count}件を引き継ぎました。あなたの実行リストへは、まもなく入ります。`;
export const takeoverAddedText = (count: number): string =>
  `引き継いだ${count}件を、あなたの実行リストへ入れました。`;
export const takeoverReturnedText = (count: number): string =>
  `${count}件を返し、あなたの実行リストから外しました。`;
export const takeoverReturnFailedText = (count: number): string =>
  `${count}件は、返せませんでした。`;

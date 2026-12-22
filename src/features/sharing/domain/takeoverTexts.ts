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
import { describeSharingFailure, isSharingServerError } from "./serverErrors";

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

// ── the screen that takes a list over (SHR-TAKE-009, 010, 017) ────────────

export const TAKEOVER_OPEN_LABEL = "残りを引き継ぐ";
export const TAKEOVER_ROUTE_LABEL = "このルートを引き継ぐ";
export const takeoverTitleText = (holder: string, dayKey: string): string =>
  `${holder}の${dayKey}の残りを引き継ぐ`;
export const TAKEOVER_LEAD_TEXT =
  "引き継ぐアイテムを選んでください。引き継いだアイテムは、あなたの実行リストへ入り、ほかのメンバーには「取得済み」と表示されます。";
/** `updated`, `seen`: the times as the screens write them ("10:42", "不明"). */
export const takeoverTimesText = (
  holder: string,
  updated: string,
  seen: string,
): string => `${holder}のルートの最終更新 ${updated}／最終確認 ${seen}`;
export const TAKEOVER_CAUTION_TEXT =
  "送られていない購入の記録があると、二重に買うことがあります。";
export const TAKEOVER_BY_LIST_LABEL = "一覧で選ぶ";
export const TAKEOVER_BY_MAP_LABEL = "地図で選ぶ";
export const takeoverAllLabel = (count: number): string => `全部（${count}件）`;
/** The heading of a hall: its items that can be taken, and the taken ones. */
export const takeoverHallLabel = (
  name: string,
  free: number,
  taken: number,
): string =>
  `${name} ${free}件${taken > 0 ? `（ほかに、取得済み${taken}件）` : ""}`;
export const takeoverHallToggleLabel = (name: string): string =>
  `${name}のアイテムを表示`;
export const takeoverTakenText = (taker: string): string =>
  `取得済み（${taker}）`;
export const TAKEOVER_OFFERED_TEXT =
  "受け渡しの申し出があるので、引き継ぎでは飛ばします";
export const takeoverSelectedText = (count: number): string =>
  `選択中 ${count}件`;
export const takeoverConfirmLabel = (count: number): string =>
  `${count}件を引き継ぐ`;
export const TAKEOVER_NOTHING_TEXT = "引き継げる残りは、ありません。";
export const TAKEOVER_UNKNOWN_TEXT =
  "残りを、まだ確かめられません。通信できる状態で、少し待ってください。";
export const TAKEOVER_OFFLINE_TEXT = "通信できるときに行えます。";
export const TAKEOVER_UNDO_LABEL = "元に戻す";
export const takeoverUndoneText = (count: number): string =>
  `引き継いだ${count}件を返し、元に戻しました。`;
export const TAKEOVER_UNDO_NOTE_TEXT =
  "実行リストか購入状態を変えるまで、元に戻せます。";
export const TAKEOVER_MAP_HINT_TEXT =
  "マスを押すと、そのスペースのアイテムを選ぶ・外すができます。番号のあるマスが、選択中です。";
export const takeoverMapMissingText = (count: number): string =>
  `地図に場所が無いアイテムが${count}件あります（一覧で選べます）。`;
/** What a press on a space of the map did. */
export const takeoverMapPressText = (
  space: string,
  count: number,
  chosen: boolean,
): string =>
  `「${space}」の${count}件を、${chosen ? "選びました" : "外しました"}。`;
export const takeoverMapNoneText = (space: string): string =>
  `「${space}」に、引き継げるアイテムはありません（取得済み、または、受け渡しの申し出があります）。`;
export const TAKEOVER_NO_HALL_TEXT = "ホール未定義";
export const TAKEOVER_PART_TEXT =
  "ほかのメンバーが先に引き継いだアイテムがあったため、一部だけを引き継ぎました。";
export const TAKEOVER_CLOSE_LABEL = "閉じる";

/** The sentence for a takeover, or a giving back, that was not done. */
export function describeTakeoverFailure(error: unknown): string {
  return isSharingServerError(error, "network")
    ? TAKEOVER_OFFLINE_TEXT
    : describeSharingFailure(error);
}
export const TAKEOVER_MAP_ZOOM_IN_LABEL = "地図を拡大";
export const TAKEOVER_MAP_ZOOM_OUT_LABEL = "地図を縮小";

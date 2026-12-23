/**
 * What the screens and the notices say about taking over the route of a
 * member who is marked as paused (SHR-TAKE-007 to 027). Plain functions: the
 * screens and the sync session both read them.
 *
 * The user confirmed the wording on 2026-12-23 (SHR-DEC-204). The list of
 * the texts: docs/sharing-feature-route-takeover-texts-20261223.md.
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
      ? "これで、全部引き継がれました。"
      : `引き継がれていない残りは、あと${untaken}件です。`);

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

/** The holder's list took items in again that were given back (SHR-TAKE-021). */
export const takeoverTakenBackText = (count: number): string =>
  `返された${count}件を、あなたの実行リストへ入れ直しました。`;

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
      if (
        handoff.takerUid === uid &&
        last?.status === "open" &&
        last.kind === "take"
      )
        // This account's own offer, made a takeover by its device.
        notices.push({
          announce: false,
          text: takeoverConvertedText(
            handoffMemberName(names, handoff.holderUid),
            labelOf(handoff.itemId),
          ),
        });
      else count("taken", handoff);
      // The holder kept it before this device told of the takeover (the
      // differences of a moment are told together): that is told as well.
      if (handoff.holderKept && handoff.takerUid === uid)
        count("kept", handoff);
    } else if (handoff.status === "cancelled" && standing(last))
      count("returned", handoff);
  }
  for (const group of groups.values()) {
    // What this account did itself is kept in the panel, and not said on the
    // screen: its own screen shows it at once (SHR-DEC-241).
    const own = group.takerUid === uid && group.event !== "kept";
    const taker = own ? "あなた" : handoffMemberName(names, group.takerUid);
    const holder = who(names, group.holderUid, uid);
    const untaken = untakenOf(group.holderUid, group.dayKey);
    notices.push({
      announce: !own,
      ...(own ? { own: true } : {}),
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
  "引き継ぐアイテムを選んでください。引き継いだアイテムは、あなたの実行リストへ入り、ほかのメンバーには「引継済」と表示されます。";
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
/**
 * The heading of a hall: its items that can be taken, then the taken ones
 * and the ones a takeover skips for an open offer (`offered`; SHR-DEC-188).
 */
export const takeoverHallLabel = (
  name: string,
  free: number,
  taken: number,
  offered = 0,
): string => {
  const others = [
    taken > 0 ? `引継済${taken}件` : null,
    offered > 0 ? `申し出あり${offered}件` : null,
  ].filter((part) => part !== null);
  return `${name} ${free}件${
    others.length > 0 ? `（ほかに、${others.join("、")}）` : ""
  }`;
};
export const takeoverHallToggleLabel = (name: string): string =>
  `${name}のアイテムを表示`;
export const takeoverTakenText = (taker: string): string =>
  `引継済（${taker}）`;
export const TAKEOVER_OFFERED_TEXT =
  "受け渡しの申し出があるので、引き継ぎでは飛ばします";
/** Above the list, while a takeover skips items for an open offer. */
export const takeoverSkippedText = (count: number): string =>
  `受け渡しの申し出がある${count}件は、引き継ぎでは飛ばします。`;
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
  "セルを押すと、そのスペースのアイテムを選ぶ・外すができます。番号のあるセルが、選択中です。";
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
  `「${space}」に、引き継げるアイテムはありません（引継済、または、受け渡しの申し出があります）。`;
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

// ---- The order the taken items come into the list in (design 20.6) ----

/** On the button that goes on to the choice of the order. */
export const takeoverNextLabel = (count: number): string =>
  `次へ（${count}件の入れ方を選ぶ）`;
export const TAKEOVER_METHOD_LEAD_TEXT =
  "引き継ぐアイテムを、自分の実行リストのどこへ入れるかを選びます。";
export const TAKEOVER_METHOD_LEGEND = "入れ方";
export const TAKEOVER_METHOD_LABELS = {
  keep: "自分の順を保つ",
  reorder: "距離が短くなる順に並べ直す",
} as const;
export const TAKEOVER_METHOD_NOTES = {
  keep: "自分の訪問先の順は、変えません。引き継ぐ訪問先を、歩く距離が増えにくい所へ入れます。",
  reorder:
    "まだ回っていない訪問先を、引き継ぐ分と合わせて並べ直します。全部のアイテムが済んだ訪問先は、動かしません。",
} as const;
/**
 * The postponed and the late visits are gone to after the others (SHR-DEC-226
 * to 228). The label of the option, what it does, and how the texts of the
 * two methods read while it is on.
 */
export const TAKEOVER_LATER_LABEL = "後回し・遅参は、後でまとめて回る";
export const TAKEOVER_LATER_NOTE_TEXT =
  "後回し・遅参の訪問先を、各ホールの最後へ寄せます（自分の分も動きます）。距離は、未購入、後回し、遅参の順に回るものとして計算した、いまの時点での見込みです。";
export const TAKEOVER_METHOD_NOTES_LATER = {
  keep: "未購入の訪問先の中では、自分の順を変えません。引き継ぐ訪問先を、歩く距離が増えにくい所へ入れます。",
  reorder:
    "まだ回っていない訪問先を、引き継ぐ分と合わせて並べ直します。全部のアイテムが済んだ訪問先は、動かしません。",
} as const;
const TAKEOVER_LEG_NAMES = [
  ["normal", "未購入"],
  ["postponed", "後回し"],
  ["late", "遅参"],
] as const;
/**
 * The steps of each phase, under the steps of the whole way. A phase the way
 * goes to no visit in is left out; with none left, there is no text.
 */
export const takeoverLegsText = (
  legs: { normal: number; postponed: number; late: number },
  stops: { normal: number; postponed: number; late: number },
): string => {
  const parts = TAKEOVER_LEG_NAMES.filter(([phase]) => stops[phase] > 0).map(
    ([phase, name]) => `${name}：約${legs[phase]}セル分`,
  );
  return parts.length > 0 ? `（${parts.join("、")}）` : "";
};
export const TAKEOVER_ROUTE_HINT_LATER_TEXT =
  "番号は、これから回る順です（未購入、後回し、遅参の順）。線は、歩く道の目安です。";
export const TAKEOVER_CALCULATING_TEXT = "計算中…";
export const TAKEOVER_ORDER_FAILED_TEXT =
  "入れる順を、計算できませんでした。引き継ぐアイテムは、それぞれのホールの最後へ入れます。";
export const takeoverStepsText = (steps: number): string =>
  `歩く距離の目安：約${steps}セル分`;
export const takeoverUnreachedText = (count: number): string =>
  `道が見つからない区間が${count}か所あります（距離の目安には、含めていません）。`;
export const TAKEOVER_UNSETTLED_TEXT =
  "時間内に、並べ直しが終わりませんでした。そこまでの順です。";
/** The places of the items marked 優先 or 委託無 (SHR-DEC-183, 195, 211). */
export const takeoverShiftText = (summary: {
  tag: string;
  count: number;
  later: number;
  most: number;
  entering: number;
}): string => {
  const own =
    summary.count === 0
      ? null
      : summary.later === 0
        ? `${summary.count}件：遅くなりません`
        : `${summary.count}件：遅くなる${summary.later}件、最大+${summary.most}`;
  const entering =
    summary.entering === 0 ? null : `引き継いで入る${summary.entering}件`;
  return `「${summary.tag}」${[own, entering].filter((part) => part !== null).join("／")}`;
};
export const TAKEOVER_NO_SHIFT_TEXT =
  "備考に「優先」「委託無」のあるアイテムは、ありません。";
export const TAKEOVER_SHIFTS_TOGGLE_LABEL =
  "「優先」「委託無」のアイテムの順を見る";
export const TAKEOVER_SHIFTS_NOTE_TEXT =
  "順番は、これから回る訪問先を、1番目から数えたものです。";
export const takeoverShiftEntryText = (
  row: string,
  tag: string,
  before: number | null,
  after: number,
): string =>
  before === null
    ? `${row}（${tag}）：${after}番目に入ります`
    : before === after
      ? `${row}（${tag}）：${after}番目のまま`
      : `${row}（${tag}）：${before}番目→${after}番目`;

/** Where the way starts (SHR-DEC-209). */
export const takeoverStartText = (
  space: string | null,
  source: "last" | "first" | "picked",
): string =>
  source === "picked"
    ? `歩き始める場所：${space ?? "地図で選んだ場所"}（地図で選びました）`
    : source === "last"
      ? `歩き始める場所：${space ?? ""}（最後に購入状態を変えた場所）`
      : `歩き始める場所：${space ?? ""}（まだ回っていない最初の訪問先）`;
export const TAKEOVER_START_UNKNOWN_TEXT =
  "歩き始める場所：分かりません（最初の訪問先から数えます）";
export const TAKEOVER_START_PICK_LABEL = "地図で変える";
export const TAKEOVER_START_RESET_LABEL = "目安へ戻す";
export const TAKEOVER_START_PICKING_TEXT =
  "歩き始める場所にするセルを、押してください。";
export const TAKEOVER_START_CANCEL_LABEL = "変えない";

/** The halls in the order they are gone through (SHR-DEC-218). */
export const TAKEOVER_GROUPS_HEADING = "ホールを回る順";
export const takeoverGroupLabel = (hall: string, priority: string): string =>
  priority === "highest"
    ? `${hall}（最優先）`
    : priority === "priority"
      ? `${hall}（優先）`
      : hall;
export const takeoverFreshGroupText = (
  name: string,
  turn: number,
  total: number,
): string =>
  turn === total
    ? `${name}は、最後（${turn}番目）に回ります。`
    : `${name}は、${turn}番目に回ります。`;
export const TAKEOVER_GROUP_FRESH_TAG = "引き継ぎで加わる";
export const TAKEOVER_GROUP_EARLIER_TEXT = "前へ";
export const TAKEOVER_GROUP_LATER_TEXT = "後ろへ";
export const takeoverGroupEarlierLabel = (name: string): string =>
  `${name}を、前へ`;
export const takeoverGroupLaterLabel = (name: string): string =>
  `${name}を、後ろへ`;

export const takeoverLooseText = (count: number): string =>
  `地図に場所が無い${count}件は、それぞれのホールの最後へ入れます。`;
export const TAKEOVER_BACK_LABEL = "選び直す";
export const takeoverOrderedConfirmLabel = (count: number): string =>
  `この順で${count}件を引き継ぐ`;
export const TAKEOVER_BY_METHOD_LABEL = "入れ方を選ぶ";
export const TAKEOVER_BY_ROUTE_LABEL = "地図で確かめる";
export const TAKEOVER_ROUTE_HINT_TEXT =
  "番号は、これから回る順です。線は、歩く道の目安です。";
export const TAKEOVER_ROUTE_START_NOTE_TEXT =
  "枠で囲んだセルが、歩き始める場所です。";
/** Right after a takeover whose order could not be applied at once. */
export const TAKEOVER_ORDER_LATER_TEXT =
  "入れる順は、反映できませんでした。引き継いだアイテムは、それぞれのホールの最後に入ります。";

// ---- The member whose items were taken over is back (SHR-TAKE-020) ----

export const TAKEN_OVER_TITLE = "引き継がれたアイテム";
export const takenOverLeadText = (dayKey: string, count: number): string =>
  `あなたの${dayKey}の実行リストのうち、${count}件が引き継がれました。あなたの実行リストから、外しますか？`;
export const takenOverByText = (taker: string, count: number): string =>
  `${taker}が引き継いだもの（${count}件）`;
export const TAKEN_OVER_RELEASE_LABEL = "全部外す";
export const TAKEN_OVER_KEEP_LABEL = "全部残す";
export const TAKEN_OVER_RELEASE_NOTE =
  "「全部外す」：引き継いだ人に任せます。あなたの実行リストから外れます。";
export const TAKEN_OVER_KEEP_NOTE =
  "「全部残す」：あなたの実行リストに残します。引き継いだ人の実行リストにも残るので、二重に買わないよう、連絡を取ってください。";
export const takenOverClearPauseLabel = (dayKey: string): string =>
  `${dayKey}の中断も外す`;
export const TAKEN_OVER_LATER_LABEL = "後で決める";
export const takenOverReleasedText = (count: number): string =>
  `引き継がれた${count}件を、あなたの実行リストから外しました。`;
export const takenOverKeptText = (count: number): string =>
  `引き継がれた${count}件を、あなたの実行リストに残しました。`;
export const takenOverLaterText = (count: number): string =>
  `${count}件は、いま外せませんでした。少し待って、もう一度押すか、「後で決める」を押してください。`;
export const TAKEN_OVER_PAUSE_KEPT_TEXT =
  "中断は、外せませんでした。同期のパネルのメンバー欄から、外せます。";

// ---- The member who is marked as paused does something (SHR-TAKE-005) ----

export const PAUSE_BACK_TITLE = "戻りましたか？";
export const pauseBackText = (dayKey: string): string =>
  `あなたは、${dayKey}の中断中になっています。中断を外しますか？ 外すと、ほかのメンバーは、あなたの残りを新しく引き継げなくなります。`;
export const PAUSE_BACK_STAY_LABEL = "中断のままにする";

// ---- An item that was taken over leaves the list by hand (SHR-TAKE-018) ----

export const TAKEOVER_DROPPED_TITLE = "引き継いだアイテムを返します";
export const takeoverDroppedText = (holder: string, count: number): string =>
  `${holder}から引き継いだ${count}件を、実行リストから外しました。${holder}へ返します。ほかのメンバーが引き継げるようになります。`;
export const TAKEOVER_DROPPED_RETURN_LABEL = "返す";
export const TAKEOVER_DROPPED_PUT_BACK_LABEL = "返さずに、実行リストへ戻す";
export const TAKEOVER_DROPPED_OFFLINE_TEXT =
  "通信できないため、いまは返せません。実行リストへ戻してください。";
export const takeoverPutBackText = (count: number): string =>
  `${count}件を、実行リストへ戻しました。`;
export const TAKEOVER_PUT_BACK_PARTLY_TEXT =
  "実行リストへ戻せなかったアイテムがあります。もう一度、試してください。";

// ---- Giving back from the items held in trust (SHR-TAKE-021) ----

export const takeoverGiveBackLabel = (holder: string, count: number): string =>
  `${holder}から引き継いだ残りを、まとめて返す（${count}件）`;
export const takeoverGiveBackTitle = (holder: string): string =>
  `${holder}へ返すアイテムを選ぶ`;
export const takeoverGiveBackLeadText = (holder: string): string =>
  `返したアイテムは、あなたの実行リストから外れ、${holder}の分へ戻ります。${holder}の「受ける」は要りません。${holder}が中断中の間は、ほかのメンバーが引き継げます。`;
export const takeoverGiveBackConfirmLabel = (count: number): string =>
  `選んだ${count}件を返す`;
export const TAKEOVER_GIVE_BACK_CANCEL_LABEL = "返さない";
export const takeoverFinishConfirmText = (holder: string): string =>
  `${holder}へ返します。ほかのメンバーが引き継げるようになります。あなたの実行リストからも外れます。`;
export const TAKEOVER_FINISH_CONFIRM_LABEL = "返す";
export const takeoverFromText = (holder: string): string =>
  `${holder}から引き継いだアイテム`;

// ---- leaving the room, and being taken out of it (SHR-TAKE-024) -----------

/** What is left of a member's list of one day that nobody has taken over. */
export interface UntakenOfDay {
  dayKey: string;
  count: number;
}

const untakenTotal = (days: readonly UntakenOfDay[]): number =>
  days.reduce((sum, day) => sum + day.count, 0);

/** "1日目" for one day; "1日目：5件、2日目：3件" for more. */
const untakenDaysText = (days: readonly UntakenOfDay[]): string =>
  days.length === 1
    ? (days[0]?.dayKey ?? "")
    : days.map((day) => `${day.dayKey}：${day.count}件`).join("、");

/**
 * What the question before leaving a room adds for a member with items left
 * that nobody has taken over (SHR-DEC-172, SHR-DEC-190). `pauseDay`: the day
 * the button "中断する" beside the question marks; null when there is no
 * such button. Empty when nothing is left.
 */
export const takeoverLeaveNote = (
  days: readonly UntakenOfDay[],
  pauseDay: UntakenOfDay | null,
): string => {
  const total = untakenTotal(days);
  if (total < 1) return "";
  return `引き継がれていない残りが${total}件あります（${untakenDaysText(days)}）。退出すると、ほかの参加者は、この残りを引き継げなくなります。${
    pauseDay
      ? `${pauseDay.dayKey}の残り${pauseDay.count}件を引き継いでもらうには、退出せずに「中断する」を選んでください。`
      : ""
  }`;
};

/** The button beside the question before leaving. */
export const TAKEOVER_LEAVE_PAUSE_LABEL = "中断する";

/** Said after the button: the mark is set, and the member is still in the room. */
export const takeoverLeavePausedText = (dayKey: string): string =>
  `${dayKey}を、中断にしました。退出は、していません。ほかの参加者が、あなたの残りを引き継げます。戻ったら、「中断を外す」を押してください。`;

/**
 * What the question before the host takes a member out adds while items of
 * that member are left that nobody has taken over. Empty when nothing is.
 */
export const takeoverRemoveNote = (
  nickname: string,
  days: readonly UntakenOfDay[],
): string => {
  const total = untakenTotal(days);
  return total < 1
    ? ""
    : `「${nickname}」さんの残りのうち、引き継がれていないものが${total}件あります（${untakenDaysText(days)}）。外すと、ほかの参加者は、この残りを引き継げなくなります。`;
};

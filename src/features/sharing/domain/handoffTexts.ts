/**
 * What the screens say about the handoffs of items between the members
 * (SHR-HAND-001 to 018): the lines of the lists, the notices, and the
 * sentences for a step that was not taken. Plain functions: the screens and
 * the sync session both read them.
 *
 * The wording is a draft the user confirms (plan 11.16).
 */
import {
  HandoffRefusedError,
  handoffAnswerableBy,
  handoffParties,
  handoffReceiverUid,
  type HandoffDocument,
  type HandoffPerson,
  type HandoffStep,
} from "./handoffs";
import { describeSharingFailure, isSharingServerError } from "./serverErrors";

/** How the lists name a member. */
export type HandoffNames = ReadonlyMap<string, Pick<HandoffPerson, "nickname">>;

/** Said in place of the name of someone the lists do not know (any more). */
export const HANDOFF_UNKNOWN_MEMBER_TEXT = "ほかのメンバー";

export const handoffMemberName = (
  names: HandoffNames,
  uid: string | null,
): string => {
  const person = uid === null ? undefined : names.get(uid);
  return person ? `${person.nickname}さん` : HANDOFF_UNKNOWN_MEMBER_TEXT;
};

// ── the screens ────────────────────────────────────────────────────────

export const HANDOFF_SECTION_TITLE = "受け渡し";
export const HANDOFF_INCOMING_TITLE = "あなたへの申し出";
export const HANDOFF_OUTGOING_TITLE = "あなたが出した申し出";
export const HANDOFF_NONE_TEXT = "受け渡しの申し出は、ありません。";
export const HANDOFF_HOW_TEXT =
  "渡すには、実行リストのアイテムを選んで「メンバーへ渡す」を押します。引き受けるには、ほかの人の実行リストにあるアイテムの四角い印を押します。";
/** While the lists are those the device last received (SHR-HAND-015). */
export const HANDOFF_KEPT_TEXT =
  "サーバーとつながっていないため、最後に受け取った内容を表示しています。つながるまで、申し出る・受ける・断る・取り消すことはできません。";
/** The answer to a step tried while the room is not connected. */
export const HANDOFF_OFFLINE_TEXT =
  "サーバーとつながっていないため、いまは受け渡しの操作ができません。つながってから、もう一度お試しください。";

export const HANDOFF_ACCEPT_LABEL = "受ける";
/** To agree to an offer to take over an item of one's own list. */
export const HANDOFF_ACCEPT_TAKE_LABEL = "任せる";
export const HANDOFF_DECLINE_LABEL = "断る";
export const HANDOFF_CANCEL_LABEL = "取り消す";

export const HANDOFF_GIVE_TITLE = "アイテムをメンバーへ渡す";
export const HANDOFF_GIVE_LEAD =
  "渡す相手を選んでください。相手が受けると、相手の実行リストへ入り、あなたの実行リストから外れます。相手が受けるまで、あなたの実行リストは変わりません。";
export const HANDOFF_GIVE_TO_LABEL = "渡す相手";
export const HANDOFF_GIVE_ANYONE_LABEL = "誰でも（最初に受けた1人）";
export const HANDOFF_GIVE_UNCONFIRMED_MARK = "未確認";
export const HANDOFF_GIVE_UNCONFIRMED_NOTE =
  "「未確認」は、15分以上、アプリを開いていることを確かめられていない人です。選ぶことはできます。";
export const HANDOFF_GIVE_SUBMIT_LABEL = "申し出る";
export const HANDOFF_GIVE_NO_MEMBER_TEXT =
  "ほかのメンバーがいないため、渡す相手がいません。";
export const HANDOFF_GIVE_NOTHING_TEXT =
  "選んだアイテムに、あなたの実行リスト（共有している日）に入っているものがありません。";
export const handoffGiveCountText = (count: number): string =>
  `渡すアイテム（${count}件）`;
export const handoffGiveSkippedText = (count: number): string =>
  `選んだうち${count}件は、あなたの実行リスト（共有している日）に入っていないため、渡せません。`;
export const handoffGiveSentText = (count: number): string =>
  `${count}件の申し出を送りました。相手が受けると、あなたの実行リストから外れます。`;
export const handoffGiveFailedText = (count: number): string =>
  `${count}件は、申し出を送れませんでした。`;

export const HANDOFF_TAKE_LABEL = "このアイテムを引き受ける";
export const handoffTakeButtonName = (holder: string): string =>
  `${holder}から、このアイテムを引き受ける`;
/** In place of the button, while an offer for the member's item is open. */
export const HANDOFF_TAKE_OWN_TEXT =
  "引き受けると申し出ています（相手の返事を待っています。共有の状態のパネルで取り消せます）。";
/** Follows the name of the member who offers the item to this account. */
export const HANDOFF_TAKE_OFFERED_TEXT =
  "から、このアイテムを渡したいという申し出が届いています（共有の状態のパネルで受けられます）。";
export const HANDOFF_TAKE_OPEN_TEXT =
  "このアイテムには、ほかの人への受け渡しの申し出があります。";
export const handoffTakeSentText = (holder: string): string =>
  `${holder}へ、引き受けると申し出ました。このアイテムは、あなたの実行リストへ入ります。${holder}が任せると、${holder}の実行リストから外れます。`;

/** Added to the name of the icon of the sync state (SHR-HAND-011). */
export const HANDOFF_ICON_NOTE = "あなた宛ての、受け渡しの申し出があります";

// ── the lines of the lists ─────────────────────────────────────────────

/** An offer this account can answer, as one line. */
export function handoffIncomingText(
  handoff: HandoffDocument,
  names: HandoffNames,
  label: string,
): string {
  const from = handoffMemberName(names, handoff.createdByUid);
  if (handoff.kind === "take")
    return `${from}が、「${label}」を引き受けると申し出ています。任せると、あなたの実行リストから外れます（${from}の実行リストには、もう入っています）。`;
  return handoff.takerUid === null
    ? `${from}が、「${label}」を、誰かに渡したいと申し出ています（最初に受けた1人へ渡ります）。`
    : `${from}が、「${label}」を、あなたに渡したいと申し出ています。`;
}

/** An offer this account made, as one line. */
export function handoffOutgoingText(
  handoff: HandoffDocument,
  names: HandoffNames,
  label: string,
): string {
  if (handoff.kind === "take")
    return `「${label}」を、${handoffMemberName(names, handoff.holderUid)}から引き受けると申し出ています。`;
  return handoff.takerUid === null
    ? `「${label}」を、誰かへ渡すと申し出ています。`
    : `「${label}」を、${handoffMemberName(names, handoff.takerUid)}へ渡すと申し出ています。`;
}

// ── a step that was not taken ──────────────────────────────────────────

export const HANDOFF_TAKEN_FIRST_TEXT = "先に受けた人がいます。";
export const HANDOFF_WITHDRAWN_TEXT = "この申し出は、取り消されています。";
export const HANDOFF_DECLINED_ALREADY_TEXT =
  "この申し出は、すでに断られています。";
export const HANDOFF_OPEN_ALREADY_TEXT =
  "このアイテムには、まだ返事のない受け渡しの申し出があります。その申し出が決まるか、取り消されてから、もう一度お試しください。";
/**
 * The open offer in the way names someone who is not a member of the room
 * any more: this device does not show it, so it cannot be cancelled here.
 * A device of the party who is still in the room deletes it after a moment
 * (SHR-DEC-092).
 */
export const HANDOFF_OPEN_WITH_GONE_TEXT =
  "このアイテムには、ルームにいない人との受け渡しの申し出が残っています。自動で片付けますので、少し待ってから、もう一度お試しください。";
export const handoffHandedAlreadyText = (receiver: string): string =>
  `このアイテムは、${receiver}へ受け渡し済みです。${receiver}が用を済ませるまで、もう一度渡すことはできません（自分の実行リストへ入れることは、できます）。`;

/**
 * The sentence for a failed step of a handoff. `step` is what was tried:
 * null for a new offer. The codes decide, never the text of the error
 * (SHR-DEC-064).
 */
export function describeHandoffFailure(
  error: unknown,
  step: HandoffStep | null,
  names: HandoffNames,
): string {
  if (isSharingServerError(error, "network")) return HANDOFF_OFFLINE_TEXT;
  if (
    error instanceof HandoffRefusedError &&
    error.code === "handoff_already_settled" &&
    error.handoff
  ) {
    const { status } = error.handoff;
    if (step === null) {
      if (status === "open")
        return handoffParties(error.handoff).every((uid) => names.has(uid))
          ? HANDOFF_OPEN_ALREADY_TEXT
          : HANDOFF_OPEN_WITH_GONE_TEXT;
      if (status === "accepted")
        return handoffHandedAlreadyText(
          handoffMemberName(names, handoffReceiverUid(error.handoff)),
        );
    } else {
      if (status === "accepted" || status === "done")
        return HANDOFF_TAKEN_FIRST_TEXT;
      if (status === "cancelled") return HANDOFF_WITHDRAWN_TEXT;
      if (status === "declined") return HANDOFF_DECLINED_ALREADY_TEXT;
    }
  }
  return describeSharingFailure(error);
}

// ── the notices ────────────────────────────────────────────────────────

/** Something the user is told once (SHR-HAND-011, plan 11.15). */
export interface HandoffNotice {
  text: string;
  /** Also said on the screen for a moment, not only kept in the panel. */
  announce: boolean;
}

export const handoffRemovedText = (label: string): string =>
  `「${label}」を渡したので、あなたの実行リストから外しました。`;

/** The item came into this device's list by a handoff (SHR-HAND-004, 005). */
export const handoffAddedText = (label: string): string =>
  `受け渡しにより、「${label}」をあなたの実行リストへ入れました。`;

/**
 * What changed for `uid` between two lists of the handoffs its device uses:
 * an offer that arrived, and what became of the offers it made or was asked.
 * A handoff counts once for each version, so the same list twice tells
 * nothing. `previous` null (nothing known before): nothing is told.
 */
export function handoffNoticesBetween(
  previous: readonly HandoffDocument[] | null,
  next: readonly HandoffDocument[],
  uid: string,
  names: HandoffNames,
  labelOf: (itemId: string) => string,
): HandoffNotice[] {
  if (!previous) return [];
  const before = new Map(previous.map((entry) => [entry.handoffId, entry]));
  const notices: HandoffNotice[] = [];
  for (const handoff of next) {
    const last = before.get(handoff.handoffId);
    if (last && last.rowVersion >= handoff.rowVersion) continue;
    const label = labelOf(handoff.itemId);
    const from = handoffMemberName(names, handoff.createdByUid);
    if (handoff.status === "open") {
      if (handoff.createdByUid === uid || !handoffAnswerableBy(handoff, uid))
        continue;
      notices.push({
        announce: true,
        text:
          handoff.kind === "take"
            ? `${from}から、「${label}」を引き受けるという申し出が届きました。`
            : handoff.takerUid === null
              ? `${from}から、「${label}」を誰かに渡したいという申し出が届きました。`
              : `${from}から、「${label}」を渡したいという申し出が届きました。`,
      });
      continue;
    }
    // What became of an offer that was open the last time it was seen.
    if (last?.status !== "open") continue;
    const by = handoffMemberName(names, handoff.respondedByUid);
    if (last.createdByUid === uid) {
      if (handoff.respondedByUid === uid) continue;
      if (handoff.status === "accepted" || handoff.status === "done")
        notices.push({
          announce: false,
          text:
            handoff.kind === "take"
              ? `${by}が、「${label}」をあなたに任せました。`
              : `${by}が、「${label}」を受けました。`,
        });
      else if (handoff.status === "declined")
        // The item stays this account's to buy: also said on the screen
        // (SHR-DEC-091).
        notices.push({
          announce: true,
          text: `${by}が、「${label}」の受け渡しを断りました。`,
        });
    } else if (handoff.status === "cancelled" && handoffAnswerableBy(last, uid))
      notices.push({
        announce: false,
        text: `${from}が、「${label}」の受け渡しの申し出を取り消しました。`,
      });
  }
  return notices;
}

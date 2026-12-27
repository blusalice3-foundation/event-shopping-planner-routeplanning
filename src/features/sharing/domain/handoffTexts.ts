/**
 * What the screens say about the handoffs of items between the members
 * (SHR-HAND-001 to 018): the lines of the lists, the notices, and the
 * sentences for a step that was not taken. Plain functions: the screens and
 * the sync session both read them.
 *
 * The user confirmed the wording (SHR-DEC-100, SHR-DEC-103; plan 11.21, 11.23).
 */
import {
  HandoffRefusedError,
  handoffAnswerableBy,
  handoffParties,
  handoffReceiverUid,
  type HandoffDocument,
  type HandoffPerson,
  type HandoffStep,
  type RoomHandoffView,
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
  /** What this account did itself: kept in the panel only (SHR-DEC-241). */
  own?: boolean;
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

/**
 * The receiver ended the trust of an item that is in nobody's execute list
 * (it took the item out and chose "受託を終える"): what the giver is told.
 */
export const handoffEndedUnheldText = (
  receiver: string,
  label: string,
): string =>
  `${receiver}が、「${label}」の受託を終えました。${receiver}の実行リストには入っていません。回るときは、あなたの実行リストへ入れ直すか、別のメンバーへ渡してください。`;

/**
 * What `uid` is told about the items it handed over whose trust ended between
 * two lists (accepted, then done) while nobody goes for them: `unheld` says
 * so for a handoff and its receiver. Also said on the screen: the item is the
 * giver's to look after again. A handoff counts once for each version.
 */
export function handoffEndedUnheldNoticesBetween(
  previous: readonly HandoffDocument[] | null,
  next: readonly HandoffDocument[],
  uid: string,
  names: HandoffNames,
  labelOf: (itemId: string) => string,
  unheld: (handoff: HandoffDocument, receiverUid: string) => boolean,
): HandoffNotice[] {
  if (!previous) return [];
  const before = new Map(previous.map((entry) => [entry.handoffId, entry]));
  const notices: HandoffNotice[] = [];
  for (const handoff of next) {
    if (
      handoff.kind === "takeover" ||
      handoff.status !== "done" ||
      handoff.holderUid !== uid
    )
      continue;
    const last = before.get(handoff.handoffId);
    if (
      !last ||
      last.status !== "accepted" ||
      last.rowVersion >= handoff.rowVersion
    )
      continue;
    const receiverUid = handoffReceiverUid(handoff);
    if (receiverUid === null || receiverUid === uid) continue;
    if (!unheld(handoff, receiverUid)) continue;
    notices.push({
      announce: true,
      text: handoffEndedUnheldText(
        handoffMemberName(names, receiverUid),
        labelOf(handoff.itemId),
      ),
    });
  }
  return notices;
}

// What a member who stayed is told when the other side of a handoff left the
// room or was taken out of it (SHR-DEC-131; the user chose the texts on
// 2026-12-19).

export const handoffOfferGoneText = (name: string, label: string): string =>
  `${name}がルームからいなくなったため、「${label}」の受け渡しの申し出は、無くなりました。`;
export const handoffReceiverGoneText = (name: string, label: string): string =>
  `「${label}」を受け取った${name}が、ルームからいなくなりました。このアイテムは、あなたの実行リストへ自動では戻りません。必要なときは、入れ直してください。`;
export const handoffGiverGoneText = (name: string, label: string): string =>
  `「${label}」を渡した${name}が、ルームからいなくなりました。受託アイテムから外れますが、あなたの実行リストには残ります。`;

/**
 * What the question before leaving a room adds for a member with handoffs
 * under way (SHR-DEC-132; the user chose the texts on 2026-12-19): the
 * offers that name the member (they go with it), and the items it holds in
 * trust. Empty without either.
 */
export const handoffLeaveNote = (offers: number, entrusted: number): string => {
  if (offers > 0 && entrusted > 0)
    return `受け渡しの申し出が${offers}件、受託アイテムが${entrusted}件あります。退出すると、申し出は無くなります。受託アイテムは、渡した人の実行リストへは自動では戻りません（この端末の実行リストには残ります）。`;
  if (offers > 0)
    return `受け渡しの申し出が${offers}件あります。退出すると、申し出は無くなります。`;
  if (entrusted > 0)
    return `受託アイテムが${entrusted}件あります。退出すると、渡した人の実行リストへは自動では戻りません（この端末の実行リストには残ります）。`;
  return "";
};

/**
 * The open offers of a room's lists that name `uid` (it made them, or they
 * are for it alone), and the items it holds in trust: what leaving the room
 * ends. An offer to anyone by somebody else does not name `uid` and stays.
 */
export const handoffsLeavingWith = (
  view: Pick<RoomHandoffView, "incoming" | "outgoing" | "entrusted"> | null,
  uid: string | null,
): { offers: number; entrusted: number } =>
  view && uid !== null
    ? {
        offers:
          view.outgoing.length +
          view.incoming.filter((handoff) =>
            handoffParties(handoff).includes(uid),
          ).length,
        entrusted: view.entrusted.length,
      }
    : { offers: 0, entrusted: 0 };

/**
 * What `uid` is told about handoffs its device used and uses no longer
 * (`gone`), as far as a party who is not a member of the room any more
 * explains it. `explained`: those handoffs, whether something is told about
 * them or not; the others may still be explained once the member list
 * arrives. `names` holds the last known name of whoever left.
 *
 * - An open offer `uid` made to the one who left: the item stays `uid`'s to
 *   buy, so it is also said on the screen.
 * - An open offer `uid` could answer, by the one who left: in the panel.
 * - An item `uid` handed over, received by the one who left and not dealt
 *   with: it is in nobody's execute list now; also said on the screen.
 * - An item `uid` holds in trust, handed over by the one who left: in the
 *   panel.
 *
 * The notices about an item that is in nobody's list now come last: the
 * screen shows one notice at a time, and a later one takes the place of an
 * earlier one, so the one that asks the user to do something stays.
 */
export function handoffDepartureNotices(
  gone: readonly HandoffDocument[],
  activeUids: ReadonlySet<string>,
  uid: string,
  names: HandoffNames,
  labelOf: (itemId: string) => string,
): { notices: HandoffNotice[]; explained: string[] } {
  const notices: HandoffNotice[] = [];
  const unheld: HandoffNotice[] = [];
  const explained: string[] = [];
  if (!activeUids.has(uid)) return { notices, explained };
  for (const handoff of gone) {
    const left = handoffParties(handoff).filter(
      (party) => !activeUids.has(party),
    );
    if (!left.length) continue;
    explained.push(handoff.handoffId);
    const label = labelOf(handoff.itemId);
    if (handoff.status === "open") {
      if (handoff.createdByUid === uid)
        notices.push({
          announce: true,
          text: handoffOfferGoneText(handoffMemberName(names, left[0]), label),
        });
      else if (
        left.includes(handoff.createdByUid) &&
        handoffAnswerableBy(handoff, uid)
      )
        notices.push({
          announce: false,
          text: handoffOfferGoneText(
            handoffMemberName(names, handoff.createdByUid),
            label,
          ),
        });
    } else if (handoff.status === "accepted") {
      const receiver = handoffReceiverUid(handoff);
      if (handoff.holderUid === uid && receiver && left.includes(receiver))
        unheld.push({
          announce: true,
          text: handoffReceiverGoneText(
            handoffMemberName(names, receiver),
            label,
          ),
        });
      else if (receiver === uid && left.includes(handoff.holderUid))
        notices.push({
          announce: false,
          text: handoffGiverGoneText(
            handoffMemberName(names, handoff.holderUid),
            label,
          ),
        });
    }
  }
  return { notices: [...notices, ...unheld], explained };
}

// ── 受託アイテム (SHR-HAND-009, SHR-HAND-010; design 19.6) ─────────────
//
// The texts of stage 7: the user confirmed them on 2026-12-19 (SHR-DEC-103).

export const ENTRUSTED_TITLE = "受託アイテム";
export const ENTRUSTED_ICON_MARK = "託";
export const entrustedCountLabel = (count: number): string =>
  `${ENTRUSTED_TITLE}（${count}件）`;
export const entrustedIconNote = (count: number): string =>
  `${ENTRUSTED_TITLE}が${count}件あります`;
export const ENTRUSTED_LEAD_TEXT =
  "メンバーから受け取って、まだ用を済ませていないアイテムです。購入状態を「購入済」「売切」「欠席」にしたアイテムは、この一覧を閉じたときに、一覧から外れます（実行リストには残ります）。「限数」のアイテムは、予定の数を買い終える（「購入済」になる）か、別のメンバーへ渡すまで、一覧に残ります。「後回し」「遅参」でも外れません。";
/** On a row whose item leaves the window when it is closed (SHR-DEC-118). */
export const ENTRUSTED_LEAVING_TEXT = "閉じると、この一覧から外れます";
export const ENTRUSTED_NONE_TEXT = "受託アイテムは、ありません。";
export const entrustedFromText = (giver: string): string =>
  `${giver}から受け取りました`;
export const ENTRUSTED_PLACE_LABEL = "位置を決める";
export const ENTRUSTED_FINISH_LABEL = "受託を終える";
export const ENTRUSTED_GIVE_LABEL = "別のメンバーへ渡す";
export const ENTRUSTED_FINISH_HINT_TEXT =
  "「受託を終える」は、買えなかったときなどに押します。この一覧から外れ、実行リストには残ります。";
export const ENTRUSTED_MISSING_TEXT =
  "このアイテムは、この端末のイベントに見つかりません。";
export const ENTRUSTED_KEPT_TEXT =
  "購入状態を変えて一覧から外れたことは、つながった後に、メンバーへ伝わります。";

// ── 受け取ったアイテムを、実行リストから外したとき ─────────────────────
//
// Second audit of 2026-12-27, item 4 (D2: plan A): an item received by a
// handoff that its receiver takes out of the execute list is in nobody's
// list. The receiver is asked what becomes of it.

export const ENTRUSTED_ASIDE_TITLE =
  "受け取ったアイテムが、実行リストから外れています";
export const ENTRUSTED_ASIDE_LEAD_TEXT =
  "受け取ったアイテムを実行リストから外すと、誰も回らなくなります。回らないときは「受託を終える」を、回るときは「実行リストへ戻す」を選んでください。";
export const entrustedAsideFromText = (giver: string, count: number): string =>
  `${giver}から受け取ったアイテム（${count}件）`;
export const ENTRUSTED_ASIDE_FINISH_NOTE =
  "「受託を終える」を選ぶと、渡した人の画面に知らせが出て、渡した人が、自分で回るか、別のメンバーへ渡し直せるようになります。";
export const ENTRUSTED_ASIDE_PUT_BACK_LABEL = "実行リストへ戻す";
export const ENTRUSTED_ASIDE_LATER_LABEL = "後で決める";
export const ENTRUSTED_ASIDE_OFFLINE_TEXT =
  "通信できないため、いまは受託を終えられません。「実行リストへ戻す」は選べます。";
export const entrustedAsideFinishedText = (count: number): string =>
  `${count}件の受託を終えました。`;
export const entrustedAsideFinishFailedText = (count: number): string =>
  `${count}件は、受託を終えられませんでした。`;
export const entrustedAsidePutBackText = (count: number): string =>
  `${count}件を、実行リストへ戻しました。`;
export const ENTRUSTED_ASIDE_PUT_BACK_PARTLY_TEXT =
  "実行リストへ戻せなかったアイテムがあります。もう一度、試してください。";
/** On a row of the items held in trust whose item is out of the list. */
export const ENTRUSTED_ASIDE_ROW_TEXT =
  "実行リストから外れています。回るときは「実行リストへ戻す」を、回らないときは「受託を終える」を押してください。";

// ── 位置を決める画面 (SHR-HAND-007, SHR-HAND-008; design 19.5) ─────────

export const PLACE_TITLE = "受け取ったアイテムの位置を決める";
export const PLACE_LEAD_TEXT =
  "受け取ったアイテムは、仮の位置で実行リストに入っています。回る順番の中の位置を決めてください。決めずに閉じても、仮の位置のまま実行リストに残ります。";
export const PLACE_BY_MAP_LABEL = "地図で決める";
export const PLACE_BY_LIST_LABEL = "スペース一覧で決める";
export const PLACE_ITEMS_TITLE = "受け取ったアイテム";
export const PLACE_ROUTE_TITLE = "実行リストのスペースの並び";

export const PLACE_ABSENT_TEXT =
  "実行リストへ入るのを待っています。入ると、位置を決められます。";
export const placeJoinedText = (space: string): string =>
  `同じスペース（${space}）のアイテムが実行リストにあるので、そのスペースと一緒に回ります。位置は選べません。`;
export const PLACE_NO_SLOT_TEXT =
  "同じホール・優先度のスペースが実行リストにほかに無いので、位置は選べません。";
export const PLACE_OTHER_GROUP_TEXT = "ホールまたは優先度が違う";
export const PLACE_OTHER_GROUP_NOTE_TEXT =
  "薄い行は、受け取ったアイテムとホールまたは優先度が違うスペースです。その並びの中へは入れられません。";
export const PLACE_LIST_HINT_TEXT =
  "右のアイテムを、左の並びの入れたい位置へドラッグします。左の並びを押すか、「上へ」「下へ」で位置を選び、「この位置に決める」を押しても決められます。";
export const PLACE_MAP_HINT_TEXT =
  "順路の線を押すと、その間へ入ります。番号を押すと、そのスペースの前か後かを選べます。";
/** A press on the received item itself, or on a line that ends at it. */
export const PLACE_MAP_NOW_TEXT =
  "そこは、受け取ったアイテムのいまの位置です。別の線か番号を押すと、位置を変えられます。";
/** A visit of the route, as the questions of the map name it. */
export const placeMapVisitLabel = (order: number, space: string): string =>
  space === "" ? `${order}番` : `${order}番（${space}）`;
export const placeMapSideText = (visit: string): string =>
  `${visit}の前と後の、どちらへ入れますか？`;
export const PLACE_MAP_BEFORE_LABEL = "前へ";
export const PLACE_MAP_AFTER_LABEL = "後へ";
export const PLACE_MAP_CANCEL_LABEL = "やめる";
export const PLACE_UP_LABEL = "上へ";
export const PLACE_DOWN_LABEL = "下へ";
export const PLACE_CONFIRM_LABEL = "この位置に決める";
export const PLACE_SLOT_TEXT = "ここへ入れる";
export const PLACE_SLOT_NOW_TEXT = "いまの位置（仮）";
export const PLACE_HERE_TEXT = "現在地の目安";
export const PLACE_HERE_NOTE_TEXT =
  "「現在地の目安」（📍）は、あなたが最後に購入状態を変えたアイテムのスペースです（まだ無いときは、最初の未購入のスペース）。";
/** The narrow screen: what is folded away, and what opens it (SHR-DEC-113). */
export const PLACE_HELP_LABEL = "？ 使い方";
export const PLACE_MARKS_NOTE_TEXT =
  "ⓘ を押すと、サークル名やアイテム名を表示します。✕ は、入れられない並びのスペースです。";
export const placeNamesToggleLabel = (space: string): string =>
  `${space}のサークル名を表示`;
export const placeItemToggleLabel = (space: string): string =>
  `${space}のアイテム名を表示`;
export const PLACE_RECEIVED_MARK = "受";
export const placeDoneText = (label: string): string =>
  `「${label}」の位置を決めました。`;
export const placeSameText = (label: string): string =>
  `「${label}」は、もうその位置にあります。`;
export const PLACE_REFUSED_TEXT =
  "その位置へは入れられませんでした。実行リストが変わった可能性があります。もう一度、位置を選んでください。";
export const PLACE_LATER_TEXT =
  "同じ日が2つ保存されているため、いまは位置を変えられません。日の統合を済ませてから、もう一度お試しください。";
export const PLACE_FAILED_TEXT =
  "位置の変更を保存できませんでした。もう一度お試しください。";
export const PLACE_MAP_NO_CELL_TEXT =
  "このアイテムの場所が、地図に見つかりません。スペース一覧で決めてください。";
export const PLACE_MAP_NO_ROUTE_TEXT =
  "同じホールの順路に、スペースが2つ以上ありません。スペース一覧で決めてください。";
export const PLACE_MAP_WAIT_TEXT = "順路を計算しています。";
export const PLACE_MAP_HERE_LEGEND_TEXT = "橙の実線の枠：現在地の目安";
export const PLACE_MAP_RECEIVED_LEGEND_TEXT =
  "紫の破線の枠：受け取ったアイテムのスペース";
export const PLACE_MAP_SAME_PLACE_TEXT =
  "同じ場所に複数のスペースがあります。どのスペースの前後へ入れるかを選んでください：";
export const PLACE_MAP_ZOOM_IN_LABEL = "地図を拡大する";
export const PLACE_MAP_ZOOM_OUT_LABEL = "地図を縮小する";
export const PLACE_JOINED_MARK_TEXT = "一緒に回る";
export const PLACE_NOTHING_TEXT = "位置を決めるアイテムは、ありません。";

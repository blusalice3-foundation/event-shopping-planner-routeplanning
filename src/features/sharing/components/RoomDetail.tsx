import React from "react";
import type { ShoppingItem } from "../../../types/item";
import { buildInviteUrl } from "../domain/inviteLink";
import type { OutboxSummary } from "../domain/outbox";
import {
  isRoomOfEarlierProtocol,
  type RoomPhase,
} from "../domain/roomDocuments";
import {
  describeSharingFailure,
  isSharingServerError,
  ROOM_OUTDATED_TEXT,
} from "../domain/serverErrors";
import { handoffLeaveNote, handoffsLeavingWith } from "../domain/handoffTexts";
import { pauseOfDay } from "../domain/pauses";
import type { SharedEventSource } from "../domain/sharedMap";
import { waitForRoomSent, XLSX_EXPORT_GUIDE_TEXT } from "../domain/syncState";
import {
  TAKEOVER_LEAVE_PAUSE_LABEL,
  takeoverLeaveNote,
  takeoverLeavePausedText,
  takeoverRemoveNote,
  type UntakenOfDay,
} from "../domain/takeoverTexts";
import { useRoomPauses } from "../hooks/useSharingBridgeState";
import {
  useRoomAttentionCount,
  useRoomCanSend,
  useRoomHandoffs,
  useRoomMembers,
  useRoomUnsentFate,
  type RoomUnsentFate,
  type SharingSession,
} from "../hooks/useSharingSession";
import type { RoomLinkRecord } from "../types";
import InviteQr from "./InviteQr";
import { formatDateTime, formatRemaining } from "./privacyTexts";
import RouteRestore from "./RouteRestore";
import {
  buttonClass,
  cardClass,
  ConfirmGroup,
  dangerButtonClass,
  ErrorNote,
  headingClass,
  inputClass,
  noteClass,
  primaryButtonClass,
  useAsyncAction,
  useLoaded,
  useReturnFocus,
  warningClass,
} from "./sharingUi";

const PHASE_TEXT: Readonly<Record<RoomPhase, string>> = {
  initializing: "作成の途中です（まだ誰も参加できません）。",
  open: "共有中です。",
  closed: "終了しています。",
  expired: "期限が切れています。",
};

/** Why a tab that is not in charge of sharing cannot change a room. */
const OTHER_TAB_IN_CHARGE_TEXT = "別のタブが共有を担当しています。";

type Confirm = "close" | "leave" | "unlink" | null;
type InviteConfirm = "replace-invite" | "revoke-invite" | null;

const CONFIRM_TEXT: Readonly<
  Record<Exclude<Confirm | InviteConfirm, null>, string>
> = {
  close:
    "共有を終了します。サーバーの共有の内容は削除され、参加者は使えなくなります。この端末のイベントはそのまま残ります。よろしいですか？",
  leave:
    "共有から退出します。この端末のイベントはそのまま残り、他の参加者の変更は届かなくなります。よろしいですか？",
  unlink:
    "この端末の結び付けだけを外します。サーバーの共有はそのまま残り、ログインすれば、もう一度この端末へ取り込めます。この端末のイベントはそのまま残ります。よろしいですか？",
  "replace-invite":
    "招待を作り直します。今までの招待のURLとQRコードは使えなくなります。よろしいですか？",
  "revoke-invite":
    "招待を止めます。今の招待のURLとQRコードは使えなくなり、新しい人は参加できなくなります。今の参加者は、そのまま共有を続けられます。よろしいですか？",
};

/**
 * For a room this account is no longer in (the host took it out, or the room
 * is gone): the room cannot be read, and what is left is the entry in the
 * account's list. Only the list is corrected (protocol 5.7).
 */
const DROP_FROM_LIST_LABEL = "一覧から外す";
const DROP_FROM_LIST_TEXT =
  "この共有ルームを、このアカウントの共有ルームの一覧から外します。この端末のイベントはそのまま残ります。よろしいですか？";
const NOT_IN_ROOM_GUIDE_TEXT =
  "一覧から消すには、「一覧から外す」を押してください。もう一度参加するには、作成した人から招待を受け取って開いてください。";

/** Shown after a member was taken out: the invite the member may still hold. */
const REMOVED_MEMBER_TEXT =
  "外した人が招待のURLやQRコードを持っていると、それを使ってもう一度参加できます。参加させない場合は、「招待を作り直す」（新しい招待を、参加してほしい人へ渡し直す）か、「招待を止める」を行ってください。";

/** The way to stop sharing on this device when the server cannot be reached. */
const offlineFallbackText = (kind: "close" | "leave"): string =>
  `サーバーと通信できないため、${
    kind === "close" ? "共有を終了" : "退出"
  }できませんでした。通信できるようになってから、もう一度行ってください。この端末だけ先に共有をやめるには、「この端末の結び付けを外す」を使えます。その場合、サーバーの共有と、ほかの人の共有は、そのまま残ります${
    kind === "close"
      ? "（通信できるようになったら、ログインして、共有を終了してください）"
      : ""
  }。この端末のイベントは、そのまま使えます。${XLSX_EXPORT_GUIDE_TEXT}`;

const NOT_SENT_TEXT =
  "サーバーへ送られません（この端末のイベントには残ります）。";

/**
 * What the device holds for the room that the server has not confirmed, and
 * what becomes of it when the user goes on (plan 5.6, the decision of
 * 2026-12-14): where the room can send, the unsent changes are sent first.
 * That holds for ending the room too: the members' devices keep what they
 * received, so the host's last changes should reach them before the end.
 * A change that waits for the user's answer, and a record this version
 * cannot read, are never sent by going on.
 */
const unconfirmedText = (
  outbox: OutboxSummary | null,
  attentionCount: number,
  fate: RoomUnsentFate,
  kind: Exclude<Confirm, null>,
): string => {
  const unsent = outbox?.unsent ?? 0;
  const unknown = outbox?.unknown ?? 0;
  const unreadable = outbox?.unreadable ?? 0;
  const waiting = [
    ...(unsent > 0 ? [`まだ送っていない購入の記録の変更が${unsent}件`] : []),
    ...(unknown > 0
      ? [`送ったが、届いたかどうかを確かめられていない変更が${unknown}件`]
      : []),
  ];
  const held = [
    ...(attentionCount > 0 ? [`確認待ちの変更が${attentionCount}件`] : []),
    ...(unreadable > 0
      ? [`このアプリの版では読めない変更の記録が${unreadable}件`]
      : []),
  ];
  if (fate !== "send-first") {
    const all = [...waiting, ...held];
    if (!all.length) return "";
    return `この端末には、${all.join("、")}あります。続けると、これらは${NOT_SENT_TEXT}${
      fate === "sent-later" && kind === "unlink" && waiting.length
        ? "外さずに待てば、まだ送っていない購入の記録の変更は、通信が戻ったときに自動で送られます。"
        : ""
    }`;
  }
  return `${
    waiting.length
      ? `この端末には、${waiting.join("、")}あります。続けると、先にこれらをサーバーへ送ります。`
      : "この端末には、まだ送っていない変更があります。続けると、先にこれをサーバーへ送ります。"
  }${
    held.length ? `${held.join("、")}あります。これらは${NOT_SENT_TEXT}` : ""
  }`;
};

const ACTION_LABEL: Readonly<Record<Exclude<Confirm, null>, string>> = {
  close: "終了する",
  leave: "退出する",
  unlink: "結び付けを外す",
};

/** Shown when the unsent changes could not be sent before a way out. */
const unsentLeftText = (kind: Exclude<Confirm, null>): string =>
  `送っていない変更を、サーバーへ送り切れませんでした。通信の状態と、同期の表示（「要確認」を含む）を確かめて、もう一度お試しください。送らずに${ACTION_LABEL[kind]}こともできます。その場合、送れなかった変更は${NOT_SENT_TEXT}`;

/**
 * Shown before the question itself, while the room is connected and changes
 * wait for the user's answer (plan 5.6, the decision of 2026-12-14): they
 * can still be answered and sent, and are not sent by going on.
 */
const attentionFirstText = (
  kind: Exclude<Confirm, null>,
  count: number,
): string =>
  `「要確認」に、確認待ちの変更が${count}件あります。${ACTION_LABEL[kind]}前に、確かめてください（「やめる」を押してこの画面を閉じ、イベントの画面の、同期の表示にある「要確認を開く」から確かめられます）。確かめずに${ACTION_LABEL[kind]}と、これらは${NOT_SENT_TEXT}`;

function InviteSection({
  roomId,
  session,
}: {
  roomId: string;
  session: SharingSession;
}) {
  const [confirming, setConfirming] = React.useState<InviteConfirm>(null);
  const [copied, setCopied] = React.useState(false);
  const action = useAsyncAction();
  const { state, reload } = useLoaded(
    () => session.actions.loadInvite(roomId),
    roomId,
  );
  const fieldRef = React.useRef<HTMLInputElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  useReturnFocus(confirming, containerRef);
  // The invite is read again after it changed, and this part is drawn anew.
  // The panel then puts the focus on its heading, as after any button that
  // gives way to its result.
  const changed = () => {
    setConfirming(null);
    setCopied(false);
    reload();
  };
  const replace = () =>
    action.run(async () => {
      await session.actions.replaceInvite(roomId);
      changed();
    });
  const revoke = () =>
    action.run(async () => {
      await session.actions.revokeInvite(roomId);
      changed();
    });
  if (state.status === "loading")
    return (
      <p role="status" className={noteClass}>
        招待を確かめています…
      </p>
    );
  if (state.status === "failed")
    return (
      <>
        <ErrorNote message={describeSharingFailure(state.error)} />
        <button type="button" className={buttonClass} onClick={reload}>
          もう一度確かめる
        </button>
      </>
    );
  const invite = state.value;
  // The link exists only on screen: it is rebuilt from the server's answer
  // each time and is not written to this device.
  const url = invite
    ? buildInviteUrl(window.location.origin, invite.inviteId)
    : null;
  const copy = () => {
    if (!url) return;
    const select = () => {
      fieldRef.current?.focus();
      fieldRef.current?.select();
    };
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (!clipboard) {
      select();
      return;
    }
    clipboard.writeText(url).then(() => setCopied(true), select);
  };
  return (
    <div ref={containerRef} data-testid="sharing-invite">
      {url ? (
        <>
          <p className={noteClass}>
            このURLまたはQRコードを、参加してほしい相手にだけ渡してください。受け取った人は誰でも参加できます。
          </p>
          <label className="my-2 block text-sm font-bold">
            招待のURL
            <input
              ref={fieldRef}
              className={inputClass}
              readOnly
              value={url}
              data-testid="sharing-invite-url"
              onFocus={(event) => event.target.select()}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={primaryButtonClass} onClick={copy}>
              URLをコピー
            </button>
            {/* 先に置いておき、後から文を入れる（読み上げに確実に渡すため）。 */}
            <span role="status" className="text-sm">
              {copied && "コピーしました。"}
            </span>
          </div>
          <InviteQr text={url} />
        </>
      ) : (
        <p className={noteClass} data-testid="sharing-invite-none">
          使える招待がありません。新しい人は参加できません。
        </p>
      )}
      {confirming ? (
        <ConfirmGroup
          label={
            confirming === "revoke-invite"
              ? "招待を止める確認"
              : "招待の作り直しの確認"
          }
          text={CONFIRM_TEXT[confirming]}
          confirmLabel={confirming === "revoke-invite" ? "止める" : "作り直す"}
          busy={action.busy}
          onConfirm={confirming === "revoke-invite" ? revoke : replace}
          onCancel={() => setConfirming(null)}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={buttonClass}
            disabled={action.busy}
            data-confirm-trigger="replace-invite"
            onClick={url ? () => setConfirming("replace-invite") : replace}
          >
            {url ? "招待を作り直す" : "招待を作る"}
          </button>
          {url && (
            <button
              type="button"
              className={buttonClass}
              disabled={action.busy}
              data-confirm-trigger="revoke-invite"
              onClick={() => setConfirming("revoke-invite")}
            >
              招待を止める
            </button>
          )}
        </div>
      )}
      <ErrorNote message={action.error} />
    </div>
  );
}

/**
 * One room: its state on the server, the invite, the members, the time left
 * and the ways out (leave, end, or forget it on this device only).
 */
const RoomDetail: React.FC<{
  roomId: string;
  /** Null for a room this device has not taken in yet. */
  link: RoomLinkRecord | null;
  /** The items of the linked event, when the link still points at one. */
  eventItems: readonly ShoppingItem[] | null;
  /** Reads the maps of a local event, for a creation that is resumed. */
  readEventMaps?: (eventName: string) => SharedEventSource | null;
  /**
   * The day on the screen behind this one, while it shows the linked event;
   * null otherwise. The day a pause mark is set for (SHR-DEC-173).
   */
  shownDay?: string | null;
  session: SharingSession;
  onBack(): void;
  /** Starts taking the room in on this device. */
  onAttach?(): void;
}> = ({
  roomId,
  link,
  eventItems,
  readEventMaps,
  shownDay = null,
  session,
  onBack,
  onAttach,
}) => {
  const [confirm, setConfirm] = React.useState<Confirm>(null);
  /** The member the host is asked about taking out. */
  const [removing, setRemoving] = React.useState<string | null>(null);
  const [removedNote, setRemovedNote] = React.useState(false);
  const removedNoteRef = React.useRef<HTMLParagraphElement>(null);
  const [fallback, setFallback] = React.useState<"close" | "leave" | null>(
    null,
  );
  const [outbox, setOutbox] = React.useState<OutboxSummary | null>(null);
  const [progress, setProgress] = React.useState<string | null>(null);
  const action = useAsyncAction();
  const sectionRef = React.useRef<HTMLElement>(null);
  useReturnFocus(confirm ?? (removing && `remove:${removing}`), sectionRef);
  // What the device still holds for the room is read when a way out is
  // asked about, so the question can say what would not be sent.
  const { outboxSummary } = session;
  React.useEffect(() => {
    setOutbox(null);
    if (!confirm) return;
    let live = true;
    outboxSummary(roomId).then(
      (summary) => {
        if (live) setOutbox(summary);
      },
      // Without the count the question is asked as before.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [confirm, outboxSummary, roomId]);
  const attentionCount = useRoomAttentionCount(roomId, session.syncSource);
  const unsentFate = useRoomUnsentFate(roomId, session.syncSource);
  // What leaving ends of the handoffs, as far as this tab knows them: said
  // with the question (SHR-DEC-132). Nothing where the tab does not follow
  // the room.
  const handoffs = useRoomHandoffs(roomId, session.syncSource);
  const ownUid =
    session.client.auth.status === "signed-in" ? session.client.auth.uid : null;
  const leaving = handoffsLeavingWith(handoffs, ownUid);
  // What is left of a member's execute lists that nobody has taken over
  // (SHR-TAKE-024): said with the question before the member leaves or is
  // taken out, since the lists go with the member and cannot be taken over
  // afterwards. Known only where this tab follows the room and is connected;
  // nothing is said otherwise. The days are those the event's items name: a
  // day without an item has nothing left.
  const dayKeys = React.useMemo(
    () => [...new Set((eventItems ?? []).map((item) => item.eventDate))].sort(),
    [eventItems],
  );
  const untakenOf = (memberUid: string): UntakenOfDay[] =>
    dayKeys.flatMap((dayKey) => {
      const count =
        session.takeover.remainingOf(roomId, memberUid, dayKey)?.untaken
          .length ?? 0;
      return count > 0 ? [{ dayKey, count }] : [];
    });
  const pauses = useRoomPauses(roomId, session.syncSource);
  const ownUntaken =
    confirm === "leave" && ownUid !== null ? untakenOf(ownUid) : [];
  // Instead of leaving, the member can be marked as paused for the day on
  // the screen (SHR-DEC-172): offered while that day has something left, the
  // mark does not stand yet, and it can be set now.
  const pauseDay =
    (pauses?.live === true &&
    ownUid !== null &&
    !pauseOfDay(pauses, ownUid, shownDay)
      ? ownUntaken.find((day) => day.dayKey === shownDay)
      : undefined) ?? null;
  /** Said after the member chose the mark instead of leaving. */
  const [pausedNote, setPausedNote] = React.useState<string | null>(null);
  /**
   * The way out that was asked for and could not send the unsent changes
   * first: the user may try again, or go on without sending.
   */
  const [unsentLeft, setUnsentLeft] = React.useState<Confirm>(null);
  React.useEffect(() => {
    if (confirm !== unsentLeft) setUnsentLeft(null);
  }, [confirm, unsentLeft]);
  /**
   * The way out for which the user chose to go on without answering the
   * changes that wait in the attention list.
   */
  const [attentionPassed, setAttentionPassed] = React.useState<Confirm>(null);
  React.useEffect(() => {
    if (confirm !== attentionPassed) setAttentionPassed(null);
  }, [confirm, attentionPassed]);
  const canSend = useRoomCanSend(roomId, session.syncSource);
  // While the room is connected, the changes that wait for an answer are
  // named first: the question itself comes after the user's "go on".
  const attentionFirst =
    confirm !== null &&
    canSend &&
    attentionCount > 0 &&
    attentionPassed !== confirm &&
    unsentLeft !== confirm;
  // Another tab sends and receives for this device. This tab shows the room
  // screen, but it neither reads the server nor changes what the device
  // stores for the room: the tab in charge would not learn of it in time.
  const otherTabInCharge = session.bridge.runtime?.lock.role === "follower";
  const signedIn =
    session.client.auth.status === "signed-in" && !otherTabInCharge;
  // This screen shows none of the room's items, so it does not read them:
  // that would cost one read for each, every time the screen opens. A linked
  // room has them on the device; a room that is not linked yet has them read
  // by the screen that takes it in (`AttachRoomView`).
  const { state, reload } = useLoaded(
    signedIn ? () => session.actions.loadRoom(roomId, { items: false }) : null,
    `${roomId}:${signedIn}`,
  );
  // A question that was open when the role moved to another tab is withdrawn.
  React.useEffect(() => {
    if (!otherTabInCharge) return;
    setConfirm(null);
    setRemoving(null);
  }, [otherTabInCharge]);
  const otherTabNoteId = React.useId();
  // What was read while logged in is not shown after a logout: the invite
  // link among it is a secret.
  const snapshot = signedIn && state.status === "ready" ? state.value : null;
  // The account is no longer in the room: the room cannot be read, so none
  // of the ways out that need what was read is offered. The entry in the
  // account's list can still be dropped.
  const notInRoom =
    signedIn &&
    state.status === "failed" &&
    isSharingServerError(state.error, "member_inactive");
  // The button of a member reads "一覧から外す" for a room that is not open
  // (ended, expired): there is nothing to leave any more, and the question
  // asks about the list too (SHR-DEC-148).
  const dropOnly =
    notInRoom || (snapshot?.role === "member" && snapshot.phase !== "open");
  // The room is read once, when this screen opens. While this tab follows
  // the room, its sync session receives the member list as it changes; that
  // list is shown, so a member who joins or leaves appears without reading
  // the room again. A member list this device may not read
  // (`members` is null) stays hidden.
  const followedMembers = useRoomMembers(roomId, session.syncSource);
  const members = snapshot?.members
    ? (followedMembers ?? snapshot.members)
    : null;
  const memberCount =
    snapshot?.members && followedMembers
      ? followedMembers.length
      : (snapshot?.room.memberUids.length ?? 0);
  const run = (kind: Exclude<Confirm, null>, withoutSending = false) =>
    action.run(async () => {
      setFallback(null);
      // Every way out sends first what the room can send now (plan 5.6):
      // afterwards it could not be sent, and the other devices keep what
      // they received until then.
      if (unsentFate === "send-first" && !withoutSending) {
        setProgress("送っていない変更を、サーバーへ送っています…");
        let sent: boolean;
        try {
          sent = await waitForRoomSent(session.syncSource, roomId);
        } finally {
          setProgress(null);
        }
        if (!sent) {
          setUnsentLeft(kind);
          return;
        }
      }
      try {
        if (kind === "close") await session.actions.closeRoom(roomId);
        else if (kind === "leave") await session.actions.leaveRoom(roomId);
        else await session.actions.unlinkRoom(roomId);
      } catch (error) {
        // The server cannot be reached: the way to stop on this device alone
        // is named (protocol 4.4). Nothing is done without the user.
        // The question is withdrawn, so that the button named is on screen.
        if (
          kind !== "unlink" &&
          link &&
          isSharingServerError(error, "network")
        ) {
          setFallback(kind);
          setConfirm(null);
        }
        throw error;
      }
      onBack();
    });
  const ask = (kind: Exclude<Confirm, null>) => {
    setRemoving(null);
    setPausedNote(null);
    setConfirm(kind);
  };
  const pauseInstead = (dayKey: string) => {
    if (ownUid === null) return;
    action.run(async () => {
      await session.takeover.setPause(roomId, ownUid, dayKey);
      setConfirm(null);
      setPausedNote(takeoverLeavePausedText(dayKey));
    });
  };
  const remove = (memberUid: string) =>
    action.run(async () => {
      await session.actions.removeMember(roomId, memberUid);
      setRemoving(null);
      setRemovedNote(true);
      // A room this tab follows receives the new member list by itself.
      if (!followedMembers) reload();
    });
  // The button that asked goes with the member: the focus goes to the note
  // that says what to do about the invite. It goes there whatever holds it
  // at that moment: the member list this tab follows loses the member a
  // little before or after the server's answer, and the button that asked
  // may be on screen again in between.
  React.useLayoutEffect(() => {
    if (removedNote) removedNoteRef.current?.focus();
  }, [removedNote]);
  const canRemove =
    snapshot?.role === "host" && snapshot.phase === "open" && !otherTabInCharge;
  const resume = () => {
    if (!eventItems) return;
    action.run(async () => {
      setProgress("作成を再開しています…");
      try {
        // The maps are packed again from what the device holds now.
        const source = link ? (readEventMaps?.(link.eventName) ?? null) : null;
        const prepared = source
          ? await session.actions.prepareSharedContent(source)
          : null;
        await session.actions.resumeCreation(
          roomId,
          eventItems,
          (registered, total, maps) =>
            setProgress(
              maps
                ? `地図を送っています… ${maps.sent} / ${maps.total}枚`
                : `アイテムを登録しています… ${registered} / ${total}件`,
            ),
          prepared?.content,
        );
        reload();
      } finally {
        setProgress(null);
      }
    });
  };
  const membersHeadingId = React.useId();
  return (
    <section
      ref={sectionRef}
      aria-label="共有ルーム"
      data-testid="sharing-room-detail"
    >
      <h3 className={headingClass}>
        「{link?.eventName ?? snapshot?.room.eventLabel ?? "共有ルーム"}」の共有
      </h3>
      {!link && (
        <p className={noteClass}>
          この共有ルームは、まだこの端末のイベントに結び付いていません。
        </p>
      )}
      {otherTabInCharge ? (
        <p
          id={otherTabNoteId}
          role="status"
          className={warningClass}
          data-testid="sharing-room-other-tab"
        >
          {OTHER_TAB_IN_CHARGE_TEXT}
          このタブでは、サーバーの状態の確認と、結び付けの解除はできません。担当のタブで行ってください。
        </p>
      ) : (
        !signedIn && (
          <p className={warningClass}>
            サーバーの状態を確かめるには、ログインしてください。
          </p>
        )
      )}
      {signedIn && state.status === "loading" && (
        <p role="status" className={noteClass}>
          共有の状態を確かめています…
        </p>
      )}
      {signedIn && state.status === "failed" && (
        <>
          <ErrorNote message={describeSharingFailure(state.error)} />
          {notInRoom && (
            <p className={noteClass} data-testid="sharing-room-not-in-room">
              {NOT_IN_ROOM_GUIDE_TEXT}
            </p>
          )}
          <button type="button" className={buttonClass} onClick={reload}>
            もう一度確かめる
          </button>
        </>
      )}
      {snapshot && (
        <>
          <dl className={cardClass}>
            <div className="flex gap-2">
              <dt className="font-bold">状態</dt>
              {/* A room of an earlier version is open on the server, but this
                  app does not follow it: "共有中です。" would be wrong
                  (SHR-DEC-143). */}
              <dd className="min-w-0" data-testid="sharing-room-phase">
                {snapshot.phase === "open" &&
                isRoomOfEarlierProtocol(snapshot.room.protocolVersion)
                  ? ROOM_OUTDATED_TEXT
                  : PHASE_TEXT[snapshot.phase]}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">期限</dt>
              <dd>
                {formatDateTime(snapshot.room.expiresAt)}（
                {formatRemaining(snapshot.room.expiresAt, Date.now())}）
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">人数</dt>
              <dd>
                {memberCount}人（上限
                {snapshot.room.maxMembers}人）
              </dd>
            </div>
          </dl>
          {members && (
            <>
              <h4 id={membersHeadingId} className={headingClass}>
                参加者
              </h4>
              <ul
                aria-labelledby={membersHeadingId}
                className="my-1 list-disc pl-5 text-sm"
              >
                {members.map((member) => (
                  <li
                    key={member.uid}
                    className="my-1"
                    data-testid="sharing-room-member"
                  >
                    {member.nickname}
                    {member.role === "host" && "（共有を始めた人）"}
                    {canRemove &&
                      member.role !== "host" &&
                      (removing === member.uid ? (
                        <ConfirmGroup
                          label="参加者を外す確認"
                          text={`「${member.nickname}」さんを、この共有から外します。外した人には、共有の内容が届かなくなり、その人の端末のイベントはそのまま残ります。その人が共有していた回る順番は、サーバーから削除されます。よろしいですか？`}
                          note={takeoverRemoveNote(
                            member.nickname,
                            untakenOf(member.uid),
                          )}
                          confirmLabel="外す"
                          confirmClassName={dangerButtonClass}
                          busy={action.busy}
                          onConfirm={() => remove(member.uid)}
                          onCancel={() => setRemoving(null)}
                        />
                      ) : (
                        <button
                          type="button"
                          className={`${buttonClass} ml-2`}
                          disabled={action.busy || confirm !== null}
                          aria-label={`${member.nickname}さんを外す`}
                          data-confirm-trigger={`remove:${member.uid}`}
                          onClick={() => {
                            setRemovedNote(false);
                            setRemoving(member.uid);
                          }}
                        >
                          外す
                        </button>
                      ))}
                  </li>
                ))}
              </ul>
            </>
          )}
          {snapshot.role === "host" && snapshot.phase === "initializing" && (
            <div className={cardClass}>
              <p className="my-1">
                この共有ルームは、アイテムの登録が終わる前に止まっています。再開するか、終了してください。
              </p>
              {eventItems ? (
                <button
                  type="button"
                  className={primaryButtonClass}
                  disabled={action.busy}
                  onClick={resume}
                >
                  作成を再開する
                </button>
              ) : (
                <p className="my-1">
                  結び付けていたイベントがこの端末に無いため、再開できません。
                </p>
              )}
            </div>
          )}
          {snapshot.role === "host" && snapshot.phase === "open" && (
            <>
              <h4 className={headingClass}>招待</h4>
              <InviteSection roomId={roomId} session={session} />
            </>
          )}
          {link && snapshot.phase === "open" && (
            <>
              <h4 className={headingClass}>自分の回る順番</h4>
              <RouteRestore
                roomId={roomId}
                source={session.syncSource}
                actions={session.routeRestore}
                withButton
                buttonClassName={buttonClass}
                primaryButtonClassName={primaryButtonClass}
                className={cardClass}
              />
            </>
          )}
        </>
      )}
      {/*
        Outside the part that is drawn again when the room is read again: the
        focus rests here after a member was taken out.
      */}
      {removedNote && (
        <p
          ref={removedNoteRef}
          tabIndex={-1}
          role="status"
          className={warningClass}
          data-testid="sharing-member-removed"
        >
          参加者を外しました。{REMOVED_MEMBER_TEXT}
        </p>
      )}
      {link &&
        (snapshot?.phase === "closed" || snapshot?.phase === "expired") && (
          <p className={noteClass} data-testid="sharing-room-ended-guide">
            この共有では、送受信を行いません。この端末のイベントは、そのまま見たり、変更したりできます。
            {XLSX_EXPORT_GUIDE_TEXT}
          </p>
        )}
      {/* 先に置いておき、後から文を入れる（読み上げに確実に渡すため）。 */}
      <p role="status" className={progress ? noteClass : undefined}>
        {progress}
      </p>
      <ErrorNote message={action.error} />
      {fallback && link && (
        <p className={warningClass} data-testid="sharing-offline-fallback">
          {offlineFallbackText(fallback)}
        </p>
      )}
      {pausedNote && (
        <p className={noteClass} data-testid="sharing-leave-paused">
          {pausedNote}
        </p>
      )}
      {confirm && !otherTabInCharge ? (
        <ConfirmGroup
          label="確認"
          text={
            attentionFirst
              ? attentionFirstText(confirm, attentionCount)
              : unsentLeft === confirm
                ? unsentLeftText(confirm)
                : `${unconfirmedText(outbox, attentionCount, unsentFate, confirm)}${
                    confirm === "leave" && dropOnly
                      ? DROP_FROM_LIST_TEXT
                      : CONFIRM_TEXT[confirm]
                  }`
          }
          note={
            confirm === "leave" &&
            !dropOnly &&
            !attentionFirst &&
            unsentLeft !== confirm
              ? `${handoffLeaveNote(leaving.offers, leaving.entrusted)}${takeoverLeaveNote(ownUntaken, pauseDay)}`
              : ""
          }
          other={
            confirm === "leave" &&
            !dropOnly &&
            !attentionFirst &&
            unsentLeft !== confirm &&
            pauseDay
              ? {
                  label: TAKEOVER_LEAVE_PAUSE_LABEL,
                  testId: "sharing-leave-pause",
                  onClick: () => pauseInstead(pauseDay.dayKey),
                }
              : undefined
          }
          confirmLabel={
            attentionFirst
              ? "確かめずに進む"
              : unsentLeft === confirm
                ? `送らずに${ACTION_LABEL[confirm]}`
                : confirm === "leave" && dropOnly
                  ? DROP_FROM_LIST_LABEL
                  : ACTION_LABEL[confirm]
          }
          confirmClassName={
            attentionFirst
              ? buttonClass
              : confirm === "unlink" && unsentLeft !== "unlink"
                ? primaryButtonClass
                : dangerButtonClass
          }
          busy={action.busy}
          onConfirm={() =>
            attentionFirst
              ? setAttentionPassed(confirm)
              : run(confirm, unsentLeft === confirm)
          }
          onCancel={() => setConfirm(null)}
        />
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {snapshot?.role === "host" && (
            <button
              type="button"
              className={buttonClass}
              disabled={action.busy}
              data-confirm-trigger="close"
              onClick={() => ask("close")}
            >
              共有を終了する
            </button>
          )}
          {snapshot?.role === "member" && (
            <button
              type="button"
              className={buttonClass}
              disabled={action.busy}
              data-confirm-trigger="leave"
              onClick={() => ask("leave")}
            >
              {snapshot.phase === "open" ? "退出する" : DROP_FROM_LIST_LABEL}
            </button>
          )}
          {notInRoom && (
            <button
              type="button"
              className={buttonClass}
              disabled={action.busy}
              data-confirm-trigger="leave"
              onClick={() => ask("leave")}
            >
              {DROP_FROM_LIST_LABEL}
            </button>
          )}
          {/* The member list is read exactly when the items can be. */}
          {!link && onAttach && snapshot?.members && (
            <button
              type="button"
              className={primaryButtonClass}
              disabled={action.busy}
              onClick={onAttach}
            >
              この端末へ取り込む
            </button>
          )}
          {link && (
            <button
              type="button"
              className={buttonClass}
              disabled={action.busy || otherTabInCharge}
              aria-describedby={otherTabInCharge ? otherTabNoteId : undefined}
              data-confirm-trigger="unlink"
              onClick={() => ask("unlink")}
            >
              この端末の結び付けを外す
            </button>
          )}
          <button
            type="button"
            className={buttonClass}
            disabled={action.busy}
            onClick={onBack}
          >
            戻る
          </button>
        </div>
      )}
    </section>
  );
};

export default RoomDetail;

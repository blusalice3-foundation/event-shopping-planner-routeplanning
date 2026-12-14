import React from "react";
import type { ShoppingItem } from "../../../types/item";
import { buildInviteUrl } from "../domain/inviteLink";
import type { RoomPhase } from "../domain/roomDocuments";
import { describeSharingFailure } from "../domain/serverErrors";
import type { SharedEventSource } from "../domain/sharedMap";
import {
  useRoomMembers,
  type SharingSession,
} from "../hooks/useSharingSession";
import type { RoomLinkRecord } from "../types";
import InviteQr from "./InviteQr";
import { formatDateTime, formatRemaining } from "./privacyTexts";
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

type Confirm = "close" | "leave" | "unlink" | "replace-invite" | null;

const CONFIRM_TEXT: Readonly<Record<Exclude<Confirm, null>, string>> = {
  close:
    "共有を終了します。サーバーの共有の内容は削除され、参加者は使えなくなります。この端末のイベントはそのまま残ります。よろしいですか？",
  leave:
    "共有から退出します。この端末のイベントはそのまま残り、他の参加者の変更は届かなくなります。よろしいですか？",
  unlink:
    "この端末の結び付けだけを外します。サーバーの共有はそのまま残り、ログインすれば、もう一度この端末へ取り込めます。この端末のイベントはそのまま残ります。よろしいですか？",
  "replace-invite":
    "招待を作り直します。今までの招待のURLとQRコードは使えなくなります。よろしいですか？",
};

function InviteSection({
  roomId,
  session,
}: {
  roomId: string;
  session: SharingSession;
}) {
  const [confirming, setConfirming] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const action = useAsyncAction();
  const { state, reload } = useLoaded(
    () => session.actions.loadInvite(roomId),
    roomId,
  );
  const fieldRef = React.useRef<HTMLInputElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  useReturnFocus(confirming ? "replace-invite" : null, containerRef);
  const replace = () =>
    action.run(async () => {
      await session.actions.replaceInvite(roomId);
      setConfirming(false);
      setCopied(false);
      reload();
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
        <p className={noteClass}>使える招待がありません。</p>
      )}
      {confirming ? (
        <ConfirmGroup
          label="招待の作り直しの確認"
          text={CONFIRM_TEXT["replace-invite"]}
          confirmLabel="作り直す"
          busy={action.busy}
          onConfirm={replace}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <button
          type="button"
          className={buttonClass}
          disabled={action.busy}
          data-confirm-trigger="replace-invite"
          onClick={url ? () => setConfirming(true) : replace}
        >
          {url ? "招待を作り直す" : "招待を作る"}
        </button>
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
  session: SharingSession;
  onBack(): void;
  /** Starts taking the room in on this device. */
  onAttach?(): void;
}> = ({
  roomId,
  link,
  eventItems,
  readEventMaps,
  session,
  onBack,
  onAttach,
}) => {
  const [confirm, setConfirm] = React.useState<Confirm>(null);
  const [progress, setProgress] = React.useState<string | null>(null);
  const action = useAsyncAction();
  const sectionRef = React.useRef<HTMLElement>(null);
  useReturnFocus(confirm, sectionRef);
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
    if (otherTabInCharge) setConfirm(null);
  }, [otherTabInCharge]);
  const otherTabNoteId = React.useId();
  // What was read while logged in is not shown after a logout: the invite
  // link among it is a secret.
  const snapshot = signedIn && state.status === "ready" ? state.value : null;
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
  const run = (kind: Exclude<Confirm, null | "replace-invite">) =>
    action.run(async () => {
      if (kind === "close") await session.actions.closeRoom(roomId);
      else if (kind === "leave") await session.actions.leaveRoom(roomId);
      else await session.actions.unlinkRoom(roomId);
      onBack();
    });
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
                : `品目を登録しています… ${registered} / ${total}件`,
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
              <dd data-testid="sharing-room-phase">
                {PHASE_TEXT[snapshot.phase]}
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
                  <li key={member.uid}>
                    {member.nickname}
                    {member.role === "host" && "（共有を始めた人）"}
                  </li>
                ))}
              </ul>
            </>
          )}
          {snapshot.role === "host" && snapshot.phase === "initializing" && (
            <div className={cardClass}>
              <p className="my-1">
                この共有ルームは、品目の登録が終わる前に止まっています。再開するか、終了してください。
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
        </>
      )}
      {/* 先に置いておき、後から文を入れる（読み上げに確実に渡すため）。 */}
      <p role="status" className={progress ? noteClass : undefined}>
        {progress}
      </p>
      <ErrorNote message={action.error} />
      {confirm && confirm !== "replace-invite" && !otherTabInCharge ? (
        <ConfirmGroup
          label="確認"
          text={CONFIRM_TEXT[confirm]}
          confirmLabel={
            confirm === "close"
              ? "終了する"
              : confirm === "leave"
                ? "退出する"
                : "結び付けを外す"
          }
          confirmClassName={
            confirm === "unlink" ? primaryButtonClass : dangerButtonClass
          }
          busy={action.busy}
          onConfirm={() => run(confirm)}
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
              onClick={() => setConfirm("close")}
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
              onClick={() => setConfirm("leave")}
            >
              {snapshot.phase === "open" ? "退出する" : "一覧から外す"}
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
              onClick={() => setConfirm("unlink")}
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

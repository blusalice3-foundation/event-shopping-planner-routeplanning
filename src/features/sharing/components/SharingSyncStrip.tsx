import React from "react";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import {
  MEMBER_COLOR_CLASSES,
  memberInitial,
  memberSeenRecently,
} from "../domain/memberDisplay";
import {
  describeRoomSync,
  type RoomSyncView,
  type SyncStatusTone,
} from "../domain/syncState";
import {
  useSharingSyncState,
  type SharingClientState,
} from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord } from "../types";
import SharingSyncAttention from "./SharingSyncAttention";

const TONE_CLASS: Readonly<Record<SyncStatusTone, string>> = {
  synced: "border-emerald-300 bg-emerald-50",
  working: "border-sky-300 bg-sky-50",
  offline: "border-slate-400 bg-slate-100",
  attention: "border-amber-400 bg-amber-50",
};
/** A mark beside the label, so the state does not rest on colour alone. */
const TONE_MARK: Readonly<Record<SyncStatusTone, string>> = {
  synced: "✓",
  working: "…",
  offline: "×",
  attention: "！",
};
const NOTICES_IN_SIGHT = 2;
const smallButton =
  "min-h-8 rounded border border-slate-400 bg-white px-2 py-1 text-xs font-bold text-slate-900 hover:bg-slate-100 disabled:opacity-50 aria-disabled:opacity-50";

const timeText = (time: number): string =>
  new Date(time).toLocaleTimeString("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
  });

/** Why no room is followed for a linked event, in the user's words. */
function waitingText(link: RoomLinkRecord, client: SharingClientState): string {
  if (client.connection === "failed")
    return "共有の部品を読み込めませんでした。通信の状態を確かめて、共有の画面を開いてください。";
  if (client.auth.status === "signed-out")
    return "ログインしていないため、同期を止めています。共有の画面からログインしてください。";
  if (client.auth.status === "signed-in" && client.auth.uid !== link.uid)
    return "このイベントを共有したときとは別のアカウントでログインしているため、同期を止めています。";
  return "サーバーへ接続しています。";
}

function Members({ view }: { view: RoomSyncView }) {
  const now = Date.now();
  return (
    <ul
      className="m-0 flex list-none flex-wrap items-center gap-1 p-0"
      aria-label="メンバー"
      data-testid="sharing-sync-members"
    >
      {view.members.map((member) => {
        const self = member.uid === view.uid;
        const seen = self || memberSeenRecently(member, now);
        const label = `${self ? "自分" : `${member.nickname}さん`}（${
          seen ? "最近アプリを開いています" : "しばらくアプリを開いていません"
        }）`;
        return (
          <li
            key={member.uid}
            title={label}
            className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none ${
              MEMBER_COLOR_CLASSES[member.color]
            } ${seen ? "" : "opacity-60 outline-dashed outline-1 outline-offset-1 outline-slate-500"}`}
          >
            <span aria-hidden="true">
              {self ? "自" : memberInitial(member.nickname)}
            </span>
            <span className="sr-only">{label}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The maps, halls, per-day settings and routes of the room: what is being
 * sent or received, what waits, and what could not be handled. Nothing is
 * shown while all of it is in order.
 */
function SharedMapStatus({ view }: { view: RoomSyncView }) {
  const { maps, routes } = view;
  if (!maps && !routes) return null;
  const host = view.role === "host";
  const lines: string[] = [];
  if (maps?.working)
    lines.push(
      `地図を${host ? "送って" : "受け取って"}います…${
        maps.total > 0 ? ` ${maps.done} / ${maps.total}枚` : ""
      }`,
    );
  else if (maps?.unsent)
    lines.push(
      "未送信：地図、ブロック、ホール、日ごとの設定の変更が、まだ他の参加者へ届いていません。通信が戻ると送ります。",
    );
  if (routes?.unsent)
    lines.push(
      "未送信：あなたの回る順番の変更が、まだ他の参加者へ届いていません。",
    );
  const problems = [
    ...(maps?.problems ?? []),
    ...(routes?.problem ? [routes.problem] : []),
  ];
  if (!lines.length && !problems.length) return null;
  return (
    <div data-testid="sharing-map-status" className="mt-1">
      {lines.length > 0 && (
        <p role="status" className="m-0">
          {lines.join(" ")}
        </p>
      )}
      {problems.length > 0 && (
        <ul className="m-0 list-none p-0" aria-label="地図と回る順番の問題">
          {problems.map((problem) => (
            <li key={problem} className="my-0.5">
              <strong className="font-bold">注意：</strong>
              {problem}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export type SharingSyncStripProps = {
  /** The link of the event on the screen. This tab is in charge of it. */
  readonly link: RoomLinkRecord;
  /** The connection to the server side, to say why nothing is followed. */
  readonly client: SharingClientState;
  readonly onOpenSharing: () => void;
  readonly bridge?: SharingBridge;
};

/**
 * The state of the sync of the event on the screen (design chapter 13):
 * whether this device is up to date, how many changes are waiting, who is
 * in the room, what needs a decision, and what the others just did. It
 * reads the sync state itself, so the screen around it is not drawn again
 * when that changes.
 */
const SharingSyncStrip: React.FC<SharingSyncStripProps> = ({
  link,
  client,
  onOpenSharing,
  bridge = sharingBridge,
}) => {
  const state = useSharingSyncState(bridge);
  const [attentionOpen, setAttentionOpen] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [allNotices, setAllNotices] = React.useState(false);
  const [muteTouched, setMuteTouched] = React.useState(false);
  const controlsRef = React.useRef<HTMLDivElement>(null);
  const refreshRef = React.useRef<HTMLButtonElement>(null);
  const noticesRef = React.useRef<HTMLDivElement>(null);
  const view = state.rooms.find((room) => room.roomId === link.roomId);
  const attentionCount = view?.attention.length ?? 0;
  React.useEffect(() => {
    if (attentionCount === 0) setAttentionOpen(false);
  }, [attentionCount]);
  // A control of the line can leave while it has the keyboard focus: the
  // button that closes a notice goes with its notice, and the one that opens
  // the list goes with the last change to decide. The focus then moves to a
  // control that stays, instead of falling back to the top of the document.
  const focusedRef = React.useRef<{
    readonly element: HTMLElement;
    readonly inNotices: boolean;
  } | null>(null);
  React.useEffect(() => {
    const focused = focusedRef.current;
    if (!focused || focused.element.isConnected) return;
    focusedRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const next =
      (focused.inNotices
        ? noticesRef.current?.querySelector<HTMLElement>("button")
        : null) ?? refreshRef.current;
    next?.focus({ preventScroll: true });
  });

  if (!view)
    return (
      <div
        role="status"
        data-testid="sharing-sync-strip"
        data-sync-tone="offline"
        className={`flex flex-wrap items-center gap-2 border-b py-1 pl-5 pr-3 text-xs text-slate-900 ${TONE_CLASS.offline}`}
      >
        <strong className="font-bold">
          <span aria-hidden="true">{TONE_MARK.offline} </span>
          共有：同期していません
        </strong>
        <span>{waitingText(link, client)}</span>
        <button type="button" className={smallButton} onClick={onOpenSharing}>
          共有を開く
        </button>
      </div>
    );

  const status = describeRoomSync(view);
  // The newest notices stay in sight; the older ones are one press away, so
  // that a busy room does not push the list off the screen.
  const shownNotices = allNotices
    ? state.notices
    : state.notices.slice(-NOTICES_IN_SIGHT);
  const olderCount = state.notices.length - shownNotices.length;
  const refresh = (): void => {
    if (refreshing) return;
    setRefreshing(true);
    void bridge
      .refreshRoom(view.roomId)
      .catch(() => {})
      .then(() => setRefreshing(false));
  };
  return (
    <div
      data-testid="sharing-sync-strip"
      data-sync-tone={status.tone}
      data-sync-phase={view.phase}
      data-sync-pending={view.pendingCount}
      data-sync-unknown={view.unknownCount}
      className={`border-b py-1 pl-5 pr-3 text-xs text-slate-900 ${TONE_CLASS[status.tone]}`}
      onFocusCapture={(event) => {
        focusedRef.current = {
          element: event.target,
          inNotices: noticesRef.current?.contains(event.target) ?? false,
        };
      }}
      onBlurCapture={(event) => {
        // Forgotten only when the user moved away from a control that is
        // still there. A browser may also report a blur for a control that
        // is being removed, and that one must be kept for the effect above.
        const left: HTMLElement = event.target;
        window.setTimeout(() => {
          if (
            focusedRef.current?.element === left &&
            left.isConnected &&
            document.activeElement !== left
          )
            focusedRef.current = null;
        }, 0);
      }}
    >
      <div
        ref={controlsRef}
        className="flex flex-wrap items-center gap-x-3 gap-y-1"
      >
        <p role="status" className="m-0" title={status.detail}>
          <strong className="font-bold">
            <span aria-hidden="true">{TONE_MARK[status.tone]} </span>共有：
            {status.label}
          </strong>
          <span className="sr-only">。{status.detail}</span>
        </p>
        <Members view={view} />
        {view.lastConfirmedAt !== null && (
          <span>サーバー確認 {timeText(view.lastConfirmedAt)}</span>
        )}
        {attentionCount > 0 && (
          <button
            type="button"
            className={smallButton}
            onClick={() => setAttentionOpen(true)}
            data-testid="sharing-attention-open"
          >
            要確認を開く
          </button>
        )}
        {/* Not `disabled` while the check runs: a disabled button gives up
            the keyboard focus. A second press is ignored instead. */}
        <button
          ref={refreshRef}
          type="button"
          className={smallButton}
          aria-disabled={refreshing}
          onClick={refresh}
          data-testid="sharing-sync-refresh"
        >
          {view.phase === "stopped" ? "もう一度つなぐ" : "再確認"}
        </button>
        {view.phase === "stopped" && (
          <button type="button" className={smallButton} onClick={onOpenSharing}>
            共有を開く
          </button>
        )}
      </div>
      {(view.phase === "stopped" ||
        view.phase === "reconnecting" ||
        view.unknownCount > 0) && (
        <p className="m-0 mt-1" data-testid="sharing-sync-detail">
          {status.detail}
          {view.quotaRetryAt !== null &&
            `次に試す時刻：${timeText(view.quotaRetryAt)}ごろ。`}
        </p>
      )}
      {view.isolatedCount > 0 && (
        <p className="m-0 mt-1" data-testid="sharing-sync-isolated">
          <strong className="font-bold">注意：</strong>
          この端末には、前に送れなかった購入の記録の変更が
          {view.isolatedCount}
          件残っています。自動では送りません。サーバーの内容と違うものは、サーバーの確認が済むと「要確認」に出ます。
        </p>
      )}
      <SharedMapStatus view={view} />
      <div
        ref={noticesRef}
        aria-live="polite"
        data-testid="sharing-sync-notices"
      >
        {shownNotices.length > 0 && (
          <ul className="m-0 mt-1 list-none p-0">
            {shownNotices.map((notice) => (
              <li
                key={notice.id}
                className="my-0.5 flex items-start gap-2"
                data-notice-tone={notice.tone}
              >
                <span className="min-w-0 flex-1">
                  {notice.tone === "warning" && (
                    <strong className="font-bold">注意：</strong>
                  )}
                  {notice.text}
                </span>
                <button
                  type="button"
                  className={smallButton}
                  onClick={() => bridge.dismissNotice(notice.id)}
                >
                  閉じる<span className="sr-only">（{notice.text}）</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {/* Offered with the first notice, and kept while the notices are off,
          so the line stays short for a user who is not bothered by them.
          Once the user has changed the setting here it stays for this visit:
          turning the notices back on must not take the checkbox away. */}
      {(state.notices.length > 0 || state.noticesMuted || muteTouched) && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          {(olderCount > 0 || allNotices) && state.notices.length > 0 && (
            <button
              type="button"
              className={smallButton}
              aria-expanded={allNotices}
              onClick={() => setAllNotices(!allNotices)}
              data-testid="sharing-notices-older"
            >
              {allNotices
                ? "新しい通知だけにする"
                : `前の通知 ${olderCount}件を表示`}
            </button>
          )}
          {state.notices.length > 1 && (
            <button
              type="button"
              className={smallButton}
              onClick={() => {
                for (const notice of state.notices)
                  bridge.dismissNotice(notice.id);
              }}
            >
              通知をすべて閉じる
            </button>
          )}
          <label className="inline-flex min-h-8 items-center gap-1.5">
            <input
              type="checkbox"
              checked={state.noticesMuted}
              onChange={(event) => {
                setMuteTouched(true);
                bridge.setNoticesMuted(event.target.checked);
              }}
              data-testid="sharing-notices-muted"
            />
            ほかの人の変更・参加・退出の通知を止める
          </label>
        </div>
      )}
      {attentionOpen && (
        <SharingSyncAttention
          view={view}
          onResolve={(itemId, choice) =>
            bridge.resolveAttention(view.roomId, itemId, choice)
          }
          onClose={() => setAttentionOpen(false)}
          fallbackFocusRef={controlsRef}
        />
      )}
    </div>
  );
};

export default SharingSyncStrip;

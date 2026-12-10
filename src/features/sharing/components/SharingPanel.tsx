import React from "react";
import { useModalDialogBehavior } from "../../../hooks/useModalDialogBehavior";
import {
  singleRelinkCandidate,
  type LocalEventItemIds,
  type RoomLinkResolution,
} from "../domain/roomLink";
import {
  useSharingSession,
  type SharingSession,
  type SharingSessionDependencies,
} from "../hooks/useSharingSession";

export type SharingPanelProps = {
  /** The items of every local event, by event name. */
  readonly eventLists: Readonly<Record<string, readonly { id: string }[]>>;
  readonly onClose: () => void;
  readonly dependencies?: SharingSessionDependencies;
};

const buttonClass =
  "min-h-11 rounded-lg bg-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-300 disabled:opacity-50 dark:bg-slate-600 dark:text-slate-200 dark:hover:bg-slate-500";
const primaryButtonClass =
  "min-h-11 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50";
const noteClass = "my-2 text-sm text-slate-700 dark:text-slate-200";
const warningClass =
  "my-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-slate-900";

const STOP_CAUSE_TEXT: Readonly<
  Record<Extract<RoomLinkResolution, { status: "stopped" }>["cause"], string>
> = {
  "event-deleted":
    "結び付けていたイベントが削除されたため、送受信を止めています。",
  "event-not-found":
    "結び付けていたイベントが見つからないため、送受信を止めています（共有を使っていない間に名前が変わった可能性があります）。",
  "identity-mismatch":
    "同じ名前のイベントはありますが、共有していた品目が1件も含まれていないため、送受信を止めています。",
};

function LockNote({ session }: { session: SharingSession }) {
  const lock = session.bridge.runtime?.lock;
  if (!lock || lock.role === "pending") return null;
  if (lock.role === "unsupported")
    return (
      <p role="alert" className={warningClass}>
        このブラウザでは複数のタブの調整ができないため、共有を開始できません。
        買い物リストなどの他の機能は、そのまま使えます。
      </p>
    );
  if (lock.role === "follower")
    return (
      <p role="status" className={warningClass}>
        別のタブが共有の送受信を担当しています。このタブでは、共有中のイベントを編集できません
        （他のイベントは編集できます）。
      </p>
    );
  return (
    <p role="status" className={noteClass}>
      このタブが共有の送受信を担当します。
      {lock.takenOver &&
        "担当が別のタブから移りました。共有中のイベントの表示が古い場合は、再読み込みしてください。"}
    </p>
  );
}

function RoomLinkRow({
  resolution,
  reloadNeeded,
  onRelink,
}: {
  resolution: RoomLinkResolution;
  /** This tab shows events as they were before another tab changed them. */
  reloadNeeded: boolean;
  onRelink: (roomId: string, eventName: string) => Promise<void>;
}) {
  // The name of the event the user is being asked to confirm.
  const [chosen, setChosen] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  if (resolution.status === "linked")
    return (
      <li className="my-2 rounded border border-slate-200 px-3 py-2 text-sm dark:border-slate-600">
        <span className="font-bold">{resolution.eventName}</span>
        <span className="ml-2 text-slate-600 dark:text-slate-300">共有中</span>
      </li>
    );
  if (reloadNeeded)
    // The candidates would be picked from what this tab shows, which is out
    // of date. Nothing is offered until the tab has been reloaded.
    return (
      <li
        className="my-2 rounded border border-amber-300 px-3 py-2 text-sm"
        data-testid="sharing-room-link-stopped"
      >
        <p className="font-bold">{resolution.eventName}</p>
        <p className="my-1">
          このタブの表示が古いため、結び付けの状態を確かめられません。このタブを再読み込みしてください。
        </p>
      </li>
    );
  const candidate = singleRelinkCandidate(resolution);
  // A candidate that is no longer offered is no longer being confirmed.
  const confirming =
    resolution.candidates.find((entry) => entry.eventName === chosen) ?? null;
  const relink = (eventName: string) => {
    setBusy(true);
    setError(null);
    onRelink(resolution.roomId, eventName).then(
      () => {
        setBusy(false);
        setChosen(null);
      },
      (reason: unknown) => {
        setBusy(false);
        setError(
          reason instanceof Error ? reason.message : "結び直しに失敗しました。",
        );
      },
    );
  };
  return (
    <li
      className="my-2 rounded border border-amber-300 px-3 py-2 text-sm"
      data-testid="sharing-room-link-stopped"
    >
      <p className="font-bold">{resolution.eventName}</p>
      <p className="my-1">{STOP_CAUSE_TEXT[resolution.cause]}</p>
      {resolution.candidates.length === 0 && (
        <p className="my-1">
          共有していた品目を含むイベントが、この端末に見つかりません。
        </p>
      )}
      {resolution.candidates.length > 1 && !confirming && (
        <>
          <p className="my-1">
            共有していた品目を含むイベントが複数あるため、自動では結び付けません。
            結び付けるイベントを選んでください。
          </p>
          <ul className="my-1">
            {resolution.candidates.map((entry) => (
              <li key={entry.eventName} className="my-2">
                <p className="my-1">
                  {entry.eventName}（一致する品目 {entry.matchedItemCount}件）
                </p>
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => setChosen(entry.eventName)}
                >
                  「{entry.eventName}」へ結び直す
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {candidate && !confirming && (
        <>
          <p className="my-1">
            共有していた品目を含むイベント「{candidate.eventName}」
            （一致する品目 {candidate.matchedItemCount}件）が見つかりました。
          </p>
          <button
            type="button"
            className={buttonClass}
            onClick={() => setChosen(candidate.eventName)}
          >
            このイベントへ結び直す
          </button>
        </>
      )}
      {confirming && (
        <div role="group" aria-label="結び直しの確認">
          <p className="my-1 font-bold">
            この共有を「{confirming.eventName}」へ結び直します。よろしいですか？
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className={primaryButtonClass}
              disabled={busy}
              onClick={() => relink(confirming.eventName)}
            >
              結び直す
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => setChosen(null)}
            >
              やめる
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="my-1 text-red-700">
          {error}
        </p>
      )}
    </li>
  );
}

function SharingPanelBody({ session }: { session: SharingSession }) {
  const { bridge, connection } = session;
  if (bridge.status === "off")
    return <p className={noteClass}>この版では共有を利用できません。</p>;
  if (bridge.status === "failed")
    return (
      <>
        <p role="alert" className={warningClass}>
          共有の部品を読み込めませんでした。通信の状態を確かめて、もう一度お試しください。
        </p>
        <button type="button" className={buttonClass} onClick={session.restart}>
          もう一度読み込む
        </button>
      </>
    );
  const runtime = bridge.runtime;
  const reloadNeeded = bridge.staleEvents.size > 0;
  if (!runtime || runtime.database === "opening")
    return (
      <p role="status" className={noteClass}>
        共有の準備をしています…
      </p>
    );
  if (runtime.database === "unavailable")
    return (
      <>
        <p role="alert" className={warningClass}>
          共有用の保存領域を利用できないため、共有を使えません。買い物リストなどの他の機能は、そのまま使えます。
          {runtime.databaseMessage && <>（{runtime.databaseMessage}）</>}
        </p>
        <button
          type="button"
          className={buttonClass}
          onClick={() => void session.refresh().catch(() => {})}
        >
          もう一度試す
        </button>
      </>
    );
  return (
    <>
      <LockNote session={session} />
      {reloadNeeded && (
        <p
          role="alert"
          className={warningClass}
          data-testid="sharing-reload-needed"
        >
          別のタブで、共有中のイベントの結び付けが変わりました（名前の変更、削除など）。
          このタブの表示は古くなっています。このタブを再読み込みしてください。
        </p>
      )}
      {connection === "loading" && (
        <p role="status" className={noteClass}>
          接続の準備をしています…
        </p>
      )}
      {connection === "failed" && (
        <>
          <p role="alert" className={warningClass}>
            接続に必要な部品を読み込めませんでした。通信の状態を確かめて、もう一度お試しください。
          </p>
          <button
            type="button"
            className={buttonClass}
            onClick={session.prepareConnection}
          >
            もう一度読み込む
          </button>
        </>
      )}
      <h3 className="mt-4 text-sm font-bold">共有中のイベント</h3>
      {session.resolutions.length === 0 ? (
        <p className={noteClass}>
          共有中のイベントはありません。ルームの作成と参加は、今後の版で追加します。
        </p>
      ) : (
        <ul>
          {session.resolutions.map((resolution) => (
            <RoomLinkRow
              key={resolution.roomId}
              resolution={resolution}
              reloadNeeded={reloadNeeded}
              onRelink={session.relinkRoom}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * The sharing panel. In this version it shows the local state of sharing
 * (storage, which tab is in charge, the room links) and lets the user choose
 * and confirm a relink. Sign-in, creating and joining a room, and removing a
 * room link come with later versions.
 */
const SharingPanel: React.FC<SharingPanelProps> = ({
  eventLists,
  onClose,
  dependencies,
}) => {
  const events = React.useMemo<LocalEventItemIds>(
    () =>
      Object.fromEntries(
        Object.entries(eventLists).map(([name, items]) => [
          name,
          items.map((item) => item.id),
        ]),
      ),
    [eventLists],
  );
  const session = useSharingSession(events, dependencies);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    containExternalFocus: true,
    onEscape: onClose,
  });
  // The part that talks to the server is loaded when the panel opens, and
  // only in the tab that is in charge of sharing. Nothing is sent.
  const { prepareConnection, connection } = session;
  const runtime = session.bridge.runtime;
  const usable = runtime?.database === "ready" && runtime.lock.role === "owner";
  React.useEffect(() => {
    if (usable && connection === "idle") prepareConnection();
  }, [connection, prepareConnection, usable]);

  return (
    <div
      ref={dialogRef}
      onKeyDown={onDialogKeyDown}
      className="fixed inset-0 z-[21000] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="共有"
      data-testid="sharing-panel"
    >
      <section className="flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white p-5 text-slate-900 shadow-xl dark:bg-slate-800 dark:text-slate-100">
        <h2 className="mb-3 shrink-0 text-lg font-bold">共有</h2>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <SharingPanelBody session={session} />
        </div>
        <div className="mt-4 flex shrink-0 justify-end border-t border-slate-200 pt-4 dark:border-slate-700">
          <button type="button" className={buttonClass} onClick={onClose}>
            閉じる
          </button>
        </div>
      </section>
    </div>
  );
};

export default SharingPanel;

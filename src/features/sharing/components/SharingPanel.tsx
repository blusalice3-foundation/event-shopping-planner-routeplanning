import React from "react";
import { useModalDialogBehavior } from "../../../hooks/useModalDialogBehavior";
import type { ShoppingItem } from "../../../types/item";
import { isTopModal } from "../../../utils/modalFocusBoundary";
import { parseInviteText } from "../domain/inviteLink";
import {
  endedRoomLinksOf,
  ongoingRoomEventNames,
  singleRelinkCandidate,
  type LocalEventItemIds,
  type RoomLinkResolution,
} from "../domain/roomLink";
import { describeSharingFailure } from "../domain/serverErrors";
import type { SharedEventSource } from "../domain/sharedMap";
import type { SharingPanelIntent } from "../types";
import {
  useSharingSession,
  type SharingSession,
  type SharingSessionDependencies,
} from "../hooks/useSharingSession";
import CreateRoomDialog from "./CreateRoomDialog";
import { AttachRoomView, JoinRoomDialog } from "./JoinRoomDialog";
import RoomDetail from "./RoomDetail";
import SharingDiagnosticsSection from "./SharingDiagnosticsSection";
import SignInPanel from "./SignInPanel";
import {
  buttonClass,
  cardClass,
  ConfirmGroup,
  ErrorNote,
  headingClass,
  inputClass,
  noteClass,
  useLoaded,
  useReturnFocus,
  warningClass,
} from "./sharingUi";

export type { SharingPanelIntent };

export type SharingPanelProps = {
  /** The items of every local event, by event name. */
  readonly eventLists: Readonly<Record<string, readonly ShoppingItem[]>>;
  readonly onClose: () => void;
  readonly intent?: SharingPanelIntent;
  /**
   * Saves a room's items as a new local event and returns the event's name.
   * Without it a room can only be linked to an existing event.
   */
  readonly onCreateLocalEvent?: (
    name: string,
    items: ShoppingItem[],
  ) => Promise<string>;
  /**
   * The maps, halls and per-day settings of a local event as they are saved;
   * null when there is no such event. Without it a room is created without
   * maps, and joining does not ask about maps of the same name.
   */
  readonly readEventMaps?: (eventName: string) => SharedEventSource | null;
  /**
   * The event and the day on the screen behind the panel; null while no day
   * is shown. The day a pause mark is set for (SHR-DEC-173).
   */
  readonly shownDay?: { eventName: string; dayKey: string } | null;
  readonly dependencies?: SharingSessionDependencies;
};

type View =
  | { kind: "home" }
  | { kind: "create"; eventName: string }
  | {
      kind: "room";
      roomId: string;
      /** 招待から来たが、この端末には既に取り込んであった。その知らせを出す。 */
      alreadyTakenIn?: boolean;
    }
  | { kind: "attach"; roomId: string };

const STOP_CAUSE_TEXT: Readonly<
  Record<Extract<RoomLinkResolution, { status: "stopped" }>["cause"], string>
> = {
  "event-deleted":
    "結び付けていたイベントが削除されたため、送受信を止めています。",
  "event-not-found":
    "結び付けていたイベントが見つからないため、送受信を止めています（共有を使っていない間に名前が変わった可能性があります）。",
  "identity-mismatch":
    "同じ名前のイベントはありますが、共有していたアイテムが1件も含まれていないため、送受信を止めています。",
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
        {lock.movedAway && "担当が別のタブへ移りました。"}
        別のタブが共有の送受信を担当しています。このタブでは、共有中のイベントを編集できません
        （他のイベントは編集できます）。共有の作成と参加は、担当のタブで行ってください。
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
  onOpen,
}: {
  resolution: RoomLinkResolution;
  /** This tab shows events as they were before another tab changed them. */
  reloadNeeded: boolean;
  onRelink: (roomId: string, eventName: string) => Promise<void>;
  /** Opens the room's own screen; null where that is not possible. */
  onOpen: (() => void) | null;
}) {
  // The name of the event the user is being asked to confirm.
  const [chosen, setChosen] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const rowRef = React.useRef<HTMLLIElement>(null);
  useReturnFocus(chosen, rowRef);
  const open = onOpen && (
    <button type="button" className={buttonClass} onClick={onOpen}>
      共有ルームを開く
    </button>
  );
  if (resolution.status === "linked")
    return (
      <li
        className={`${cardClass} flex flex-wrap items-center gap-2`}
        data-testid="sharing-room-link"
      >
        <span className="font-bold">{resolution.eventName}</span>
        <span className="text-slate-600 dark:text-slate-300">共有中</span>
        {open}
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
      ref={rowRef}
      className="my-2 rounded border border-amber-300 px-3 py-2 text-sm"
      data-testid="sharing-room-link-stopped"
    >
      <p className="font-bold">{resolution.eventName}</p>
      <p className="my-1">{STOP_CAUSE_TEXT[resolution.cause]}</p>
      {resolution.candidates.length === 0 && (
        <p className="my-1">
          共有していたアイテムを含むイベントが、この端末に見つかりません。
        </p>
      )}
      {resolution.candidates.length > 1 && !confirming && (
        <>
          <p className="my-1">
            共有していたアイテムを含むイベントが複数あるため、自動では結び付けません。
            結び付けるイベントを選んでください。
          </p>
          <ul className="my-1">
            {resolution.candidates.map((entry) => (
              <li key={entry.eventName} className="my-2">
                <p className="my-1">
                  {entry.eventName}（一致するアイテム {entry.matchedItemCount}
                  件）
                </p>
                <button
                  type="button"
                  className={buttonClass}
                  data-confirm-trigger={entry.eventName}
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
            共有していたアイテムを含むイベント「{candidate.eventName}」
            （一致するアイテム {candidate.matchedItemCount}
            件）が見つかりました。
          </p>
          <button
            type="button"
            className={buttonClass}
            data-confirm-trigger={candidate.eventName}
            onClick={() => setChosen(candidate.eventName)}
          >
            このイベントへ結び直す
          </button>
        </>
      )}
      {confirming && (
        <ConfirmGroup
          label="結び直しの確認"
          text={`この共有を「${confirming.eventName}」へ結び直します。よろしいですか？`}
          confirmLabel="結び直す"
          busy={busy}
          onConfirm={() => relink(confirming.eventName)}
          onCancel={() => setChosen(null)}
          className=""
        />
      )}
      {error && (
        <p role="alert" className="my-1 text-red-700">
          {error}
        </p>
      )}
      {!confirming && open && <div className="mt-2">{open}</div>}
    </li>
  );
}

/**
 * The rooms the server lists for the account that this device has no link
 * for: joined on another device, or created when the answer was lost.
 */
function AccountRooms({
  session,
  uid,
  onOpen,
}: {
  session: SharingSession;
  uid: string;
  onOpen(roomId: string): void;
}) {
  const { state, reload } = useLoaded(
    () => session.actions.listAccountRooms(),
    uid,
  );
  const linked = new Set(
    (session.bridge.runtime?.links ?? []).map((link) => link.roomId),
  );
  if (state.status === "loading")
    return (
      <p role="status" className={noteClass}>
        参加中の共有ルームを確かめています…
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
  const unlinked = state.value.joinedRoomIds.filter((id) => !linked.has(id));
  if (unlinked.length === 0) return null;
  return (
    <>
      <h3 className={headingClass}>この端末に取り込んでいない共有ルーム</h3>
      <p className={noteClass}>
        このアカウントが参加している共有ルームのうち、この端末のイベントに結び付いていないものです。
      </p>
      <ul>
        {unlinked.map((roomId, index) => (
          <li
            key={roomId}
            className={`${cardClass} flex flex-wrap items-center gap-2`}
            data-testid="sharing-account-room"
          >
            <span>
              共有ルーム {index + 1}
              {state.value.hostedRoomIds.includes(roomId) &&
                "（あなたが始めた共有）"}
            </span>
            <button
              type="button"
              className={buttonClass}
              onClick={() => onOpen(roomId)}
            >
              開く
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function InviteEntry({ onOpen }: { onOpen(secret: string): void }) {
  const [text, setText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const submit = () => {
    const secret = parseInviteText(text);
    if (!secret) {
      setError(
        "招待のURLとして読み取れませんでした。受け取ったURLを、最初から最後まで貼り付けてください。",
      );
      return;
    }
    setError(null);
    setText("");
    onOpen(secret);
  };
  return (
    <>
      <h3 className={headingClass}>招待を受け取った場合</h3>
      <p className={noteClass}>
        招待のURLを開くか、QRコードを読み取ると、参加の画面が開きます。インストールしたアプリで開けないときは、ここへURLを貼り付けてください。
      </p>
      <label className="my-2 block text-sm font-bold">
        招待のURL
        <input
          className={inputClass}
          value={text}
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <ErrorNote message={error} />
      <button
        type="button"
        className={buttonClass}
        disabled={text.trim() === ""}
        onClick={submit}
      >
        招待を開く
      </button>
    </>
  );
}

function SharingPanelBody({
  session,
  eventLists,
  events,
  intent,
  onCreateLocalEvent,
  readEventMaps,
  shownDay,
}: {
  session: SharingSession;
  eventLists: SharingPanelProps["eventLists"];
  events: LocalEventItemIds;
  intent: SharingPanelIntent;
  onCreateLocalEvent: SharingPanelProps["onCreateLocalEvent"];
  readEventMaps: SharingPanelProps["readEventMaps"];
  shownDay: SharingPanelProps["shownDay"];
}) {
  const { bridge, client, connection } = session;
  const [view, setView] = React.useState<View>({ kind: "home" });
  const [intentUsed, setIntentUsed] = React.useState(false);
  const runtime = bridge.runtime;
  const ready = runtime?.database === "ready";
  const links = React.useMemo(() => runtime?.links ?? [], [runtime]);
  const owner = runtime?.database === "ready" && runtime.lock.role === "owner";
  const signedIn = client.auth.status === "signed-in";
  const canOperate = owner && signedIn;
  const home = React.useCallback(() => setView({ kind: "home" }), []);

  // The entry of one event: its room if it has one, otherwise the creation.
  React.useEffect(() => {
    if (!intent || intentUsed || !ready) return;
    const link = links.find(
      (entry) =>
        entry.state === "linked" && entry.eventName === intent.eventName,
    );
    if (link) {
      setView({ kind: "room", roomId: link.roomId });
      setIntentUsed(true);
    } else if (canOperate && intent.eventName in eventLists) {
      setView({ kind: "create", eventName: intent.eventName });
      setIntentUsed(true);
    }
  }, [canOperate, eventLists, intent, intentUsed, links, ready]);

  // An invite opened in a tab that is not in charge: this tab takes the
  // role, since the join is done here (2026-12-13). A tab the role was
  // taken from does not take it back by itself.
  const takeOverLock = session.takeOverLock;
  const invitePending = client.pendingInvite !== null;
  const lockRole = ready ? runtime.lock.role : null;
  const lockMovedAway = runtime?.lock.movedAway === true;
  React.useEffect(() => {
    if (invitePending && lockRole === "follower" && !lockMovedAway)
      takeOverLock();
  }, [invitePending, lockMovedAway, lockRole, takeOverLock]);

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
        <SharingDiagnosticsSection session={session} />
      </>
    );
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
        <SharingDiagnosticsSection session={session} />
      </>
    );

  if (view.kind === "create" && canOperate)
    return (
      <CreateRoomDialog
        eventName={view.eventName}
        items={eventLists[view.eventName] ?? []}
        mapSource={readEventMaps?.(view.eventName) ?? null}
        session={session}
        onCreated={(roomId) => setView({ kind: "room", roomId })}
        onCancel={home}
      />
    );
  if (view.kind === "room") {
    const link = links.find((entry) => entry.roomId === view.roomId) ?? null;
    const items =
      link?.state === "linked" ? (eventLists[link.eventName] ?? null) : null;
    return (
      <>
        {view.alreadyTakenIn && link && (
          <p className={noteClass} data-testid="sharing-already-taken-in">
            この共有は、この端末の「{link.eventName}
            」へ、既に取り込んでいます。
          </p>
        )}
        <RoomDetail
          roomId={view.roomId}
          link={link}
          eventItems={items}
          readEventMaps={readEventMaps}
          shownDay={
            link?.state === "linked" &&
            shownDay &&
            link.eventName === shownDay.eventName
              ? shownDay.dayKey
              : null
          }
          session={session}
          onBack={home}
          onAttach={() => setView({ kind: "attach", roomId: view.roomId })}
        />
      </>
    );
  }
  if (view.kind === "attach" && canOperate)
    return (
      <AttachRoomView
        roomId={view.roomId}
        session={session}
        events={events}
        readEventMaps={readEventMaps}
        onCreateLocalEvent={
          onCreateLocalEvent ??
          (() =>
            Promise.reject(
              new Error("この画面では、新しいイベントを作れません。"),
            ))
        }
        onDone={() => setView({ kind: "room", roomId: view.roomId })}
        onCancel={home}
      />
    );

  // 続いている共有ルームに結び付いたイベントでは、共有を始められない。終わった共有ルームに
  // 結び付いたままのイベントでは、始められる（始めると、終わった共有の結び付けは外れる）。
  const ongoing = ongoingRoomEventNames(links);
  const unlinkedEvents = Object.keys(eventLists).filter(
    (name) => !ongoing.has(name),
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
      {connection === "ready" && <SignInPanel session={session} />}
      {client.inviteNotice && (
        <div role="alert" className={warningClass}>
          <p>{client.inviteNotice}</p>
          <button
            type="button"
            className={buttonClass}
            onClick={session.dismissNotices}
          >
            閉じる
          </button>
        </div>
      )}
      {client.pendingInvite !== null &&
        (canOperate ? (
          <JoinRoomDialog
            secret={client.pendingInvite}
            session={session}
            onJoined={(roomId) => {
              // The secret has done its work; it is not kept any longer.
              session.setPendingInvite(null);
              // 取り込み済みのルームなら、取り込みへは進まず、そのルームを開く。
              const takenIn = links.some((link) => link.roomId === roomId);
              // その同期は、止まっていることがある（外された後に、参加し直したとき）。
              // 参加が済んだので、ここで始め直す。同期のパネルの「もう一度つなぐ」と同じで、
              // 止まっていた間の端末の変更は、そのままは送らず、ルームの内容と並べて示す。
              if (takenIn) session.reconnectRoom(roomId);
              setView(
                takenIn
                  ? { kind: "room", roomId, alreadyTakenIn: true }
                  : { kind: "attach", roomId },
              );
            }}
            onCancel={() => session.setPendingInvite(null)}
          />
        ) : (
          <div className={cardClass} data-testid="sharing-invite-waiting">
            <p className="my-1 font-bold">共有への招待を開いています。</p>
            <p className="my-1">
              {owner
                ? "参加するには、上の「Googleでログイン」からログインしてください。ログインの後、参加の画面が開きます。"
                : "参加の操作は、共有を担当しているタブで行ってください。"}
            </p>
            <button
              type="button"
              className={buttonClass}
              onClick={() => session.setPendingInvite(null)}
            >
              招待を閉じる
            </button>
          </div>
        ))}
      <h3 className={headingClass}>共有中のイベント</h3>
      {session.resolutions.length === 0 ? (
        <p className={noteClass}>共有中のイベントはありません。</p>
      ) : (
        <ul>
          {session.resolutions.map((resolution) => (
            <RoomLinkRow
              key={resolution.roomId}
              resolution={resolution}
              reloadNeeded={reloadNeeded}
              onRelink={session.relinkRoom}
              onOpen={
                owner
                  ? () => setView({ kind: "room", roomId: resolution.roomId })
                  : null
              }
            />
          ))}
        </ul>
      )}
      {canOperate && client.auth.status === "signed-in" && (
        <AccountRooms
          session={session}
          uid={client.auth.uid}
          onOpen={(roomId) => setView({ kind: "room", roomId })}
        />
      )}
      {canOperate && (
        <>
          <h3 className={headingClass}>イベントの共有を始める</h3>
          {intent && !intentUsed && !(intent.eventName in eventLists) && (
            <p className={noteClass}>
              「{intent.eventName}」がこの端末に見つかりません。
            </p>
          )}
          {unlinkedEvents.length === 0 ? (
            <p className={noteClass}>共有を始められるイベントがありません。</p>
          ) : (
            <ul>
              {unlinkedEvents.map((name) => (
                <li
                  key={name}
                  className={`${cardClass} flex flex-wrap items-center gap-2`}
                >
                  <span className="font-bold">{name}</span>
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() => setView({ kind: "create", eventName: name })}
                  >
                    共有を始める
                  </button>
                  {endedRoomLinksOf(links, name).length > 0 && (
                    <p
                      className="my-1 basis-full"
                      data-testid="sharing-create-ended-room"
                    >
                      終わった共有に結び付いています。共有を始めると、終わった共有は、この端末の一覧から外れます。
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {owner && client.pendingInvite === null && (
        <InviteEntry onOpen={session.setPendingInvite} />
      )}
      <SharingDiagnosticsSection session={session} />
    </>
  );
}

/**
 * The sharing panel: the login, the rooms of this device and of the account,
 * creating a room from an event, joining by invite and taking a room in.
 * Sending and receiving changes of a shared event come with a later version.
 */
const SharingPanel: React.FC<SharingPanelProps> = ({
  eventLists,
  onClose,
  intent = null,
  onCreateLocalEvent,
  readEventMaps,
  shownDay = null,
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
  // The contents arrive in steps (the records, then the connection), so the
  // first control is not the same from one opening to the next. The heading
  // is always there; starting on it keeps the reading order and does not
  // open the on-screen keyboard.
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    containExternalFocus: true,
    onEscape: onClose,
    initialFocusRef: headingRef,
  });
  // The part that talks to the server is loaded when the panel opens, and
  // only in the tab that is in charge of sharing (design 4.3). A returning
  // login is the exception; the application starts that one itself.
  const { prepareConnection, connection } = session;
  const runtime = session.bridge.runtime;
  const usable = runtime?.database === "ready" && runtime.lock.role === "owner";
  React.useEffect(() => {
    if (usable && connection === "idle") prepareConnection();
  }, [connection, prepareConnection, usable]);
  // The panel changes what it shows in place: one screen gives way to the
  // next, a button to its result. Whatever had the focus is then gone, and
  // the browser leaves the focus on the page itself: outside the dialog,
  // where Escape is not heard and a screen reader has nothing to read. It is
  // put back on the heading, and the contents are shown from their top: the
  // new screen would otherwise open scrolled to where the old one was. A part
  // that knows a better place (a question, the button that asked it) has
  // already taken the focus by then.
  const contentsRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      if (!isTopModal(dialog)) return;
      headingRef.current?.focus({ preventScroll: true });
      if (contentsRef.current) contentsRef.current.scrollTop = 0;
    });
    observer.observe(dialog, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [dialogRef]);

  return (
    <div
      ref={dialogRef}
      onKeyDown={onDialogKeyDown}
      // One step under the application's confirmation dialog (21000):
      // taking a room in saves an event, and the confirmation of that save
      // has to come up over this panel, not under it.
      className="fixed inset-0 z-[20000] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="共有"
      data-testid="sharing-panel"
    >
      <section className="flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white p-5 text-slate-900 shadow-xl dark:bg-slate-800 dark:text-slate-100">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="mb-3 shrink-0 text-lg font-bold outline-none"
        >
          共有
        </h2>
        <div ref={contentsRef} className="min-h-0 flex-1 overflow-y-auto">
          <SharingPanelBody
            session={session}
            eventLists={eventLists}
            events={events}
            intent={intent}
            onCreateLocalEvent={onCreateLocalEvent}
            readEventMaps={readEventMaps}
            shownDay={shownDay}
          />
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

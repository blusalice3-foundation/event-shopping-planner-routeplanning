import React from "react";
import type { ShoppingItem } from "../../../types/item";
import { ownValue } from "../../../utils/ownRecord";
import {
  findAttachCandidates,
  uniqueEventName,
} from "../domain/attachCandidates";
import { normalizeNickname, ROOM_SETTINGS } from "../domain/roomDocuments";
import { endedRoomLinksOf, type LocalEventItemIds } from "../domain/roomLink";
import { describeSharingFailure } from "../domain/serverErrors";
import { toLocalItem } from "../domain/sharedItem";
import type { SharedEventSource } from "../domain/sharedMap";
import type { SharingSession } from "../hooks/useSharingSession";
import {
  formatDateTime,
  formatRemaining,
  JOIN_ROOM_PRIVACY,
} from "./privacyTexts";
import {
  buttonClass,
  cardClass,
  ConfirmGroup,
  ErrorNote,
  headingClass,
  inputClass,
  noteClass,
  primaryButtonClass,
  PrivacyNotice,
  useAsyncAction,
  useLoaded,
  useReturnFocus,
  warningClass,
} from "./sharingUi";

/**
 * What an invite leads to, before the user joins (SHR-JOIN-003): the event,
 * who invites, how much there is, until when and for how many people.
 * Nothing about the user is sent until the button is pressed.
 */
export const JoinRoomDialog: React.FC<{
  secret: string;
  session: SharingSession;
  onJoined(roomId: string): void;
  onCancel(): void;
}> = ({ secret, session, onJoined, onCancel }) => {
  const [nickname, setNickname] = React.useState("");
  const action = useAsyncAction();
  const { state, reload } = useLoaded(
    () => session.actions.previewInvite(secret),
    secret,
  );
  const join = () =>
    action.run(async () => {
      const joined = await session.actions.joinRoom(secret, nickname);
      onJoined(joined.roomId);
    });
  // 参加済みで、この端末にも取り込み済みのルーム。残っている招待を開き直したときに当たる。
  // 取り込みへは進ませず、そのルームを開く（取り込みへ進むと、同じ内容のイベントが増える）。
  const heldRoom =
    state.status === "ready" && state.value.alreadyMember
      ? (session.bridge.runtime?.links.find(
          (link) => link.roomId === state.value.invite.roomId,
        ) ?? null)
      : null;
  return (
    <section aria-label="共有への参加" data-testid="sharing-join-room">
      <h3 className={headingClass}>招待された共有</h3>
      {state.status === "loading" && (
        <p role="status" className={noteClass}>
          招待の内容を確かめています…
        </p>
      )}
      {state.status === "failed" && (
        <>
          <ErrorNote message={describeSharingFailure(state.error)} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} onClick={reload}>
              もう一度確かめる
            </button>
            <button type="button" className={buttonClass} onClick={onCancel}>
              招待を閉じる
            </button>
          </div>
        </>
      )}
      {state.status === "ready" && (
        <>
          <dl className={cardClass} data-testid="sharing-join-preview">
            <div className="flex gap-2">
              <dt className="font-bold">イベント</dt>
              <dd>{state.value.invite.eventLabel}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">招待した人</dt>
              <dd>{state.value.invite.hostNickname}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">アイテム</dt>
              <dd>{state.value.invite.itemCount.toLocaleString("ja-JP")}件</dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">期限</dt>
              <dd>
                {formatDateTime(state.value.invite.expiresAt)}（
                {formatRemaining(state.value.invite.expiresAt, Date.now())}）
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">人数の上限</dt>
              <dd>{state.value.invite.maxMembers}人</dd>
            </div>
          </dl>
          {heldRoom ? (
            <p className={noteClass} data-testid="sharing-join-already-held">
              この共有は、この端末の「{heldRoom.eventName}
              」へ、既に取り込んでいます。
            </p>
          ) : state.value.alreadyMember ? (
            <p className={noteClass}>
              このアカウントは、この共有に既に参加しています。この端末へ取り込めます。
            </p>
          ) : (
            <>
              <PrivacyNotice text={JOIN_ROOM_PRIVACY} />
              <label className="my-2 block text-sm font-bold">
                ニックネーム（参加者に表示されます。
                {ROOM_SETTINGS.nicknameMaxLength}文字まで）
                <input
                  className={inputClass}
                  value={nickname}
                  maxLength={ROOM_SETTINGS.nicknameMaxLength}
                  autoComplete="off"
                  onChange={(event) => setNickname(event.target.value)}
                />
              </label>
            </>
          )}
          <ErrorNote message={action.error} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primaryButtonClass}
              disabled={
                action.busy ||
                (!state.value.alreadyMember &&
                  normalizeNickname(nickname) === null)
              }
              onClick={heldRoom ? () => onJoined(heldRoom.roomId) : join}
            >
              {heldRoom
                ? "この共有ルームを開く"
                : state.value.alreadyMember
                  ? "この端末へ取り込む"
                  : "参加する"}
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={action.busy}
              onClick={onCancel}
            >
              やめる
            </button>
          </div>
        </>
      )}
    </section>
  );
};

/**
 * Links a room the account is in to an event of this device (SHR-JOIN-006).
 * An event is offered only when it holds items of the room; the user picks
 * it. An event that merely has the same name is never merged: the room is
 * taken in as a new event under another name.
 */
export const AttachRoomView: React.FC<{
  roomId: string;
  session: SharingSession;
  events: LocalEventItemIds;
  /** Reads the maps of a local event, to name those a room would replace. */
  readEventMaps?: (eventName: string) => SharedEventSource | null;
  onCreateLocalEvent(name: string, items: ShoppingItem[]): Promise<string>;
  onDone(): void;
  onCancel(): void;
}> = ({
  roomId,
  session,
  events,
  readEventMaps,
  onCreateLocalEvent,
  onDone,
  onCancel,
}) => {
  const action = useAsyncAction();
  // The event whose maps of the same name the room's maps would replace,
  // while the user is asked about it (SHR-MAP-003).
  const [replacing, setReplacing] = React.useState<{
    eventName: string;
    mapKeys: readonly string[];
  } | null>(null);
  const sectionRef = React.useRef<HTMLElement>(null);
  useReturnFocus(
    replacing ? `replace-maps:${replacing.eventName}` : null,
    sectionRef,
  );
  const { state, reload } = useLoaded(
    () => session.actions.loadRoom(roomId),
    roomId,
  );
  const links = session.bridge.runtime?.links ?? [];
  // 結び付け済みのルームは、取り込まない。「新しいイベントとして取り込む」は、先にイベントを
  // 作ってから結び付けるので、結び付けが断られると、重複したイベントだけが残る。
  const held = links.find((link) => link.roomId === roomId);
  if (held)
    return (
      <section aria-label="共有の取り込み">
        <p className={noteClass} data-testid="sharing-attach-already-linked">
          この共有は、この端末の「{held.eventName}」へ、既に取り込んでいます。
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryButtonClass} onClick={onDone}>
            共有ルームを開く
          </button>
          <button type="button" className={buttonClass} onClick={onCancel}>
            戻る
          </button>
        </div>
      </section>
    );
  if (state.status === "loading")
    return (
      <p role="status" className={noteClass}>
        共有の内容を受け取っています…
      </p>
    );
  if (state.status === "failed")
    return (
      <section aria-label="共有の取り込み">
        <ErrorNote message={describeSharingFailure(state.error)} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={reload}>
            もう一度受け取る
          </button>
          <button type="button" className={buttonClass} onClick={onCancel}>
            戻る
          </button>
        </div>
      </section>
    );
  const snapshot = state.value;
  const roomItems = snapshot.items;
  if (!roomItems)
    return (
      <section aria-label="共有の取り込み">
        <p role="alert" className={warningClass}>
          この共有は
          {snapshot.phase === "expired"
            ? "期限が切れている"
            : snapshot.phase === "closed"
              ? "終了している"
              : "まだ作成の途中の"}
          ため、この端末へ取り込めません。
        </p>
        <button type="button" className={buttonClass} onClick={onCancel}>
          戻る
        </button>
      </section>
    );
  const candidates = findAttachCandidates(
    roomItems.map((item) => item.itemId),
    events,
    links,
  );
  const names = Object.keys(events);
  const newName = uniqueEventName(snapshot.room.eventLabel, names);
  const roomMapKeys = snapshot.mapKeys ?? [];
  const attach = (eventName: string) =>
    action.run(async () => {
      setReplacing(null);
      await session.actions.attachRoom(snapshot, eventName);
      onDone();
    });
  /** Asks first when the event has maps the room's maps would replace. */
  const chooseEvent = (eventName: string) => {
    const local = readEventMaps?.(eventName)?.maps ?? {};
    const mapKeys = roomMapKeys.filter(
      (mapKey) => ownValue(local, mapKey) !== undefined,
    );
    if (mapKeys.length) setReplacing({ eventName, mapKeys });
    else attach(eventName);
  };
  const takeIn = () =>
    action.run(async () => {
      const created = await onCreateLocalEvent(
        newName,
        roomItems.map((item) => toLocalItem(item.itemId, item.fields)),
      );
      await session.actions.attachRoom(snapshot, created);
      onDone();
    });
  return (
    <section
      ref={sectionRef}
      aria-label="共有の取り込み"
      data-testid="sharing-attach-room"
    >
      <h3 className={headingClass}>
        「{snapshot.room.eventLabel}」をこの端末へ取り込む
      </h3>
      <p className={noteClass}>
        共有のアイテムは{roomItems.length.toLocaleString("ja-JP")}件です。
      </p>
      {roomMapKeys.length > 0 && (
        <p className={noteClass} data-testid="sharing-attach-maps">
          共有の地図は{roomMapKeys.length}枚です（{roomMapKeys.join("、")}
          ）。取り込みの後に、地図、ホール、日ごとの設定を受け取ります。
        </p>
      )}
      {replacing && (
        <ConfirmGroup
          label="地図の置き換えの確認"
          text={`「${replacing.eventName}」には、共有の地図と同じ名前の地図があります（${replacing.mapKeys.join("、")}）。結び付けると、これらの地図と、そのブロックとホールの定義は、共有の内容に置き換わります。元には戻せません。`}
          confirmLabel="置き換えて結び付ける"
          busy={action.busy}
          onConfirm={() => attach(replacing.eventName)}
          onCancel={() => setReplacing(null)}
        />
      )}
      {candidates.length > 0 && (
        <>
          <p className={noteClass}>
            同じアイテムを持つイベントが、この端末にあります。結び付けるイベントを選ぶか、新しいイベントとして取り込んでください（自動では結び付けません）。
          </p>
          <p className={noteClass} data-testid="sharing-attach-replaced-values">
            {snapshot.role === "host"
              ? "結び付けると、そのイベントの表（スプレッドシート）の URL とシート名は、共有に保存されている内容に置き換わります。"
              : "結び付けると、そのイベントのアイテムの URL と保護設定は、共有の内容に置き換わります。"}
          </p>
          <ul>
            {candidates.map((candidate) => (
              <li key={candidate.eventName} className={cardClass}>
                <p className="my-1">
                  {candidate.eventName}（一致するアイテム{" "}
                  {candidate.matchedItemCount}件）
                </p>
                {endedRoomLinksOf(links, candidate.eventName).length > 0 && (
                  <p className="my-1" data-testid="sharing-attach-ended-room">
                    このイベントは、終わった共有に結び付いています。結び付けると、終わった共有は、この端末の一覧から外れます。
                  </p>
                )}
                <button
                  type="button"
                  className={buttonClass}
                  disabled={action.busy || replacing !== null}
                  data-confirm-trigger={`replace-maps:${candidate.eventName}`}
                  onClick={() => chooseEvent(candidate.eventName)}
                >
                  「{candidate.eventName}」へ結び付ける
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {candidates.length === 0 && names.includes(snapshot.room.eventLabel) && (
        <p className={noteClass}>
          同じ名前のイベントがこの端末にありますが、共有のアイテムを1件も含んでいないため、別のイベントとして取り込みます。
        </p>
      )}
      <ErrorNote message={action.error} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={candidates.length ? buttonClass : primaryButtonClass}
          disabled={action.busy}
          onClick={takeIn}
        >
          新しいイベント「{newName}」として取り込む
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={action.busy}
          onClick={onCancel}
        >
          あとで
        </button>
      </div>
    </section>
  );
};

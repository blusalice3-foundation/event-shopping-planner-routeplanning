import React from "react";
import type { ShoppingItem } from "../../../types/item";
import { normalizeNickname, ROOM_SETTINGS } from "../domain/roomDocuments";
import {
  assessEventShareability,
  describeShareabilityIssue,
  isShareableEventLabel,
} from "../domain/shareability";
import type { SharedEventSource } from "../domain/sharedMap";
import type {
  SharedContentPreparation,
  SharingSession,
} from "../hooks/useSharingSession";
import { CREATE_ROOM_PRIVACY, ROOM_LIFETIME_HOURS } from "./privacyTexts";
import {
  buttonClass,
  cardClass,
  ErrorNote,
  headingClass,
  inputClass,
  noteClass,
  primaryButtonClass,
  PrivacyNotice,
  useAsyncAction,
  useLoaded,
  warningClass,
} from "./sharingUi";

const SHOWN_ISSUES = 10;

/**
 * The confirmation before a room is created (SHR-ROOM-002): what will be
 * shared, the limits, how long it lasts and what cannot be undone. Nothing
 * is sent until the user presses the button.
 */
const CreateRoomDialog: React.FC<{
  eventName: string;
  items: readonly ShoppingItem[];
  /**
   * The maps, halls and per-day settings of the event as they are saved.
   * Null: the event has none that this screen can read; only items go.
   */
  mapSource?: SharedEventSource | null;
  session: SharingSession;
  onCreated(roomId: string): void;
  onCancel(): void;
}> = ({ eventName, items, mapSource = null, session, onCreated, onCancel }) => {
  const [nickname, setNickname] = React.useState("");
  const [progress, setProgress] = React.useState<string | null>(null);
  const action = useAsyncAction();
  const shareability = React.useMemo(
    () => assessEventShareability(items),
    [items],
  );
  // The maps are packed before anything is sent, so a map that a room cannot
  // hold is shown here (SHR-MAP-005). The source is the one of the moment
  // the screen opened.
  const sourceRef = React.useRef(mapSource);
  const packing = React.useRef<Promise<SharedContentPreparation | null>>(
    Promise.resolve(null),
  );
  const { state: prepared } = useLoaded<SharedContentPreparation | null>(() => {
    packing.current = sourceRef.current
      ? session.actions.prepareSharedContent(sourceRef.current)
      : Promise.resolve(null);
    return packing.current;
  }, eventName);
  const preparation = prepared.status === "ready" ? prepared.value : null;
  const labelOk = isShareableEventLabel(eventName);
  const ready =
    shareability.shareable && labelOk && normalizeNickname(nickname) !== null;
  const create = () =>
    action.run(async () => {
      setProgress("共有ルームを作っています…");
      try {
        // A press before the packing ended waits for it; a packing that
        // failed leaves the room without maps, as the screen says.
        const packed = await packing.current.catch(() => null);
        const created = await session.actions.createRoom(
          { eventName, items, nickname, shared: packed?.content },
          (registered, total, maps) =>
            setProgress(
              maps
                ? `地図を送っています… ${maps.sent} / ${maps.total}枚`
                : `アイテムを登録しています… ${registered} / ${total}件`,
            ),
        );
        onCreated(created.roomId);
      } finally {
        setProgress(null);
      }
    });
  return (
    <section aria-label="共有を始める" data-testid="sharing-create-room">
      <h3 className={headingClass}>「{eventName}」の共有を始める</h3>
      <dl className={cardClass}>
        <div className="flex gap-2">
          <dt className="font-bold">アイテム</dt>
          <dd>
            {shareability.itemCount.toLocaleString("ja-JP")}件（上限
            {shareability.itemCountLimit.toLocaleString("ja-JP")}件）
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="font-bold">参加できる人数</dt>
          <dd>あなたを含めて{ROOM_SETTINGS.maxMembers}人まで</dd>
        </div>
        <div className="flex gap-2">
          <dt className="font-bold">期限</dt>
          <dd>
            始めてから{ROOM_LIFETIME_HOURS}
            時間（過ぎると読み書きできなくなります）
          </dd>
        </div>
      </dl>
      {!labelOk && (
        <p role="alert" className={warningClass}>
          イベント名が長すぎるため、このままでは共有できません（100文字まで）。
        </p>
      )}
      {shareability.itemCountExceeded && (
        <p role="alert" className={warningClass}>
          アイテムが上限を超えているため、このままでは共有できません。
        </p>
      )}
      {shareability.issues.length > 0 && (
        <div role="alert" className={warningClass}>
          <p>
            共有できない内容のアイテムが{shareability.issues.length}
            件あります。内容は書き換えずに、そのままお知らせしています。
          </p>
          <ul className="my-1 list-disc pl-5">
            {shareability.issues.slice(0, SHOWN_ISSUES).map((issue) => (
              <li key={`${issue.kind}:${issue.index}:${issue.itemId}`}>
                {describeShareabilityIssue(issue)}
              </li>
            ))}
          </ul>
          {shareability.issues.length > SHOWN_ISSUES && (
            <p>ほか{shareability.issues.length - SHOWN_ISSUES}件あります。</p>
          )}
        </div>
      )}
      <section
        aria-label="地図とホール"
        className={cardClass}
        data-testid="sharing-create-maps"
      >
        <p className="my-1 font-bold">地図とホール</p>
        {prepared.status === "loading" && (
          <p role="status" className="my-1">
            地図を準備しています…
          </p>
        )}
        {prepared.status === "failed" && (
          <p role="alert" className="my-1">
            地図を準備できませんでした。このまま始めると、地図なしで共有を始めます（アイテムの共有は行えます）。
          </p>
        )}
        {prepared.status === "ready" &&
          (preparation && preparation.maps.length > 0 ? (
            <>
              <p className="my-1">
                次の地図と、そのブロックとホールの定義、日ごとの設定（使う地図、ホールへの割り当て）も、参加者全員へ配られます。
              </p>
              <ul className="my-1 list-disc pl-5">
                {preparation.maps.map((map) => (
                  <li key={map.mapKey}>
                    {map.mapKey}（ホール{map.hallCount}件、約
                    {Math.max(1, Math.round(map.compressedBytes / 1024))} KB）
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="my-1">
              配る地図はありません。
              {preparation &&
                "日ごとの設定（簡易ホール、ホールへの割り当て）は、参加者全員へ配られます。"}
            </p>
          ))}
        {preparation && preparation.excluded.length > 0 && (
          <div role="alert" className="my-1">
            <p className="my-1">
              次の地図は配りません。このまま、これらの地図なしで共有を始められます。
            </p>
            <ul className="my-1 list-disc pl-5">
              {preparation.excluded.map((entry) => (
                <li key={entry.mapKey}>
                  {entry.mapKey}: {entry.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
        {preparation?.notes.map((note) => (
          <p key={note} role="alert" className="my-1">
            {note}
          </p>
        ))}
      </section>
      <PrivacyNotice text={CREATE_ROOM_PRIVACY} />
      <label className="my-2 block text-sm font-bold">
        ニックネーム（参加者に表示されます。{ROOM_SETTINGS.nicknameMaxLength}
        文字まで）
        <input
          className={inputClass}
          value={nickname}
          maxLength={ROOM_SETTINGS.nicknameMaxLength}
          autoComplete="off"
          onChange={(event) => setNickname(event.target.value)}
        />
      </label>
      {/* 先に置いておき、後から文を入れる（読み上げに確実に渡すため）。 */}
      <p role="status" className={progress ? noteClass : undefined}>
        {progress}
      </p>
      <ErrorNote message={action.error} />
      {action.error && (
        <p className={noteClass}>
          途中まで作られた共有ルームがある場合は、「共有中のイベント」の一覧から再開または終了できます。
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={!ready || action.busy}
          onClick={create}
        >
          共有を始める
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
    </section>
  );
};

export default CreateRoomDialog;

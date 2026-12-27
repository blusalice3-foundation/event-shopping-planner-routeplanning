import React from "react";
import { createPortal } from "react-dom";
import { useStatusSlots } from "../../app-shell/statusSlots";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import {
  ENTRUSTED_ICON_MARK,
  entrustedIconNote,
  HANDOFF_ICON_NOTE,
} from "../domain/handoffTexts";
import { isOwnRoomStop } from "../domain/ownRoomStop";
import {
  describePauseFailure,
  PAUSE_CLEAR_LABEL,
  PAUSE_OFFLINE_NOTE,
  pauseClearDoneText,
} from "../domain/pauseTexts";
import {
  TAKEOVER_ICON_MARK,
  TAKEOVER_ICON_NOTE,
} from "../domain/takeoverTexts";
import {
  describeRoomSync,
  type RoomSyncView,
  type SyncNotice,
  type SyncStatusTone,
} from "../domain/syncState";
import {
  useSharingSyncState,
  type SharingClientState,
} from "../hooks/useSharingBridgeState";
import type { RoomLinkRecord } from "../types";
import {
  entrustedHosted,
  placeCoversItem,
  readEntrustedRequests,
  subscribeEntrusted,
} from "../hooks/entrustedRequest";
import {
  clearHandoffGiveRequest,
  hostHandoffGive,
  readHandoffGiveRequest,
  subscribeHandoffGive,
} from "../hooks/handoffGiveRequest";
import {
  returnQuestionShown,
  subscribeReturnQuestion,
} from "../hooks/returnQuestionShown";
import MapOverwriteQuestion from "./MapOverwriteQuestion";
import RouteRestore from "./RouteRestore";
import SharingHandoffGiveDialog from "./SharingHandoffGiveDialog";
import SharingHandoffSection from "./SharingHandoffSection";
import SharingMembersSection from "./SharingMembersSection";
import SharingPauseDialog, { type PauseRequest } from "./SharingPauseDialog";
import SharingSyncAttention from "./SharingSyncAttention";

/** Where the icon is drawn: in the header, in the footer, or by itself. */
export type SharingSyncPlace = "header" | "footer" | "floating";
/** The mode of the screen, which decides where the icon goes first. */
export type SharingSyncScreenMode = "edit" | "execute" | "focus";

/** A mark beside the label, so the state does not rest on colour alone. */
const TONE_MARK: Readonly<Record<SyncStatusTone, string>> = {
  synced: "✓",
  working: "…",
  offline: "×",
  attention: "！",
};
const TONE_ICON_CLASS: Readonly<Record<SyncStatusTone, string>> = {
  synced:
    "border-slate-300 text-emerald-700 dark:border-slate-600 dark:text-emerald-300",
  working:
    "border-slate-300 text-sky-700 dark:border-slate-600 dark:text-sky-300",
  offline:
    "border-slate-400 text-slate-600 dark:border-slate-500 dark:text-slate-300",
  attention:
    "border-amber-500 text-amber-700 dark:border-amber-400 dark:text-amber-300",
};
/** The drawing inside the cloud. Each state has its own shape. */
const TONE_GLYPH_PATH: Readonly<Record<SyncStatusTone, string>> = {
  synced: "M9.2 13.4l2 2 3.8-4.2",
  working: "M12 16.2v-5.4M9.6 13.1L12 10.7l2.4 2.4",
  offline: "M4.5 4.5l15 15",
  attention: "M12 10.4v3.4M12 16.1v.1",
};
const CLOUD_PATH =
  "M7 18.5a4 4 0 01-.6-7.96A5.5 5.5 0 0117 10a4.25 4.25 0 01.5 8.5H7z";

const smallButton =
  "min-h-8 rounded border border-slate-400 bg-white px-2 py-1 text-xs font-bold text-slate-900 hover:bg-slate-100 disabled:opacity-50 aria-disabled:opacity-50 dark:border-slate-500 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600";
const sectionClass =
  "mt-2 border-t border-slate-200 pt-2 dark:border-slate-600";
/** On the card that is said on the screen (a dark ground). */
const cardButton =
  "min-h-8 rounded border border-white bg-white px-2 py-1 text-xs font-bold text-purple-900 hover:bg-purple-100 aria-disabled:opacity-60";

/**
 * Where the panel opens, by the place of the icon. Only classes: the page
 * takes no inline style. On a narrow screen the panel is as wide as the
 * screen; on a wide one it lines up with the side its icon is on.
 */
const PANEL_PLACE_CLASS: Readonly<Record<SharingSyncPlace, string>> = {
  header:
    "fixed z-[100] top-[calc(var(--app-header-height,0px)_+_0.25rem)] sm:right-auto sm:left-[max(0.5rem,calc((100vw_-_80rem)_/_2_+_1rem))]",
  footer:
    "fixed z-[100] bottom-[calc(var(--footer-height,0px)_+_0.25rem)] sm:left-auto sm:right-[max(0.5rem,calc((100vw_-_56rem)_/_2_+_1rem))]",
  floating:
    "fixed z-[100] bottom-[calc(max(var(--footer-height,0px),var(--bottom-overlay-inset,0px))_+_4rem)] sm:right-auto",
};

/**
 * The panel under the header, drawn into the header's own place for it. It
 * hangs on the header, so it is below the header wherever the header is: a
 * row above the header (the choice of the map of the day) moves the header
 * down until the page is scrolled, and a place counted from the top of the
 * screen would then lie over the header and the icon.
 */
const PANEL_IN_HEADER_CLASS =
  "absolute top-1 sm:right-auto sm:left-[max(0.5rem,calc((100vw_-_80rem)_/_2_+_1rem))]";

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

function SyncGlyph({ tone }: { tone: SyncStatusTone }) {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none h-[68%] w-[68%]"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
    >
      <path d={CLOUD_PATH} />
      <path d={TONE_GLYPH_PATH[tone]} />
    </svg>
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
  // While the user is asked which state stays, nothing waits for the network.
  else if (maps?.unsent && !maps.overwriteQuestion)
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
    <div data-testid="sharing-map-status" className={sectionClass}>
      {lines.length > 0 && <p className="m-0">{lines.join(" ")}</p>}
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

/**
 * Taking this account's own pause mark off from a notice (SHR-DEC-235): the
 * marks that stand, whether they can be changed now, and the step itself.
 */
type OwnPauseOff = {
  /** The days this account is marked as paused for. */
  readonly days: ReadonlySet<string>;
  /** The list of the marks is the server's of this connection. */
  readonly live: boolean;
  clear(dayKey: string): Promise<unknown>;
  /** Says something on the screen for a moment. */
  onSaid(text: string): void;
};

/**
 * The button of a notice that says this account was marked as paused: shown
 * while that mark stands, so a notice that is kept does not offer a step
 * that is over.
 */
function useOwnPauseOff(
  pauseOff: OwnPauseOff | null,
  dayKey: string | undefined,
): {
  shown: boolean;
  disabled: boolean;
  /** Why the button does nothing now, or what went wrong. */
  note: string | null;
  press(): void;
} {
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const shown =
    pauseOff !== null && dayKey !== undefined && pauseOff.days.has(dayKey);
  const live = pauseOff?.live === true;
  return {
    shown,
    disabled: busy || !live,
    note: !shown ? null : (failure ?? (live ? null : PAUSE_OFFLINE_NOTE)),
    press: () => {
      if (!pauseOff || dayKey === undefined || !shown || busy || !live) return;
      setBusy(true);
      setFailure(null);
      void pauseOff.clear(dayKey).then(
        () => {
          pauseOff.onSaid(pauseClearDoneText("あなた", dayKey, true));
          if (alive.current) setBusy(false);
        },
        (error: unknown) => {
          if (!alive.current) return;
          setBusy(false);
          setFailure(describePauseFailure(error));
        },
      );
    },
  };
}

function NoticeItem({
  notice,
  pauseOff,
  onDismiss,
}: {
  notice: SyncNotice;
  pauseOff: OwnPauseOff | null;
  onDismiss(id: number): void;
}) {
  const off = useOwnPauseOff(pauseOff, notice.pauseDayKey);
  return (
    <li
      className="my-1 flex items-start gap-2"
      data-notice-tone={notice.tone}
      data-notice-own={notice.own ? "" : undefined}
    >
      <span className="min-w-0 flex-1">
        {notice.text}
        {off.note !== null && (
          <span className="mt-0.5 block" data-notice-pause-note="">
            {off.note}
          </span>
        )}
      </span>
      {off.shown && (
        <button
          type="button"
          className={`${smallButton} flex-none`}
          aria-disabled={off.disabled}
          data-notice-pause-off={notice.pauseDayKey}
          onClick={off.press}
        >
          {PAUSE_CLEAR_LABEL}
          <span className="sr-only">（{notice.pauseDayKey}）</span>
        </button>
      )}
      <button
        type="button"
        className={`${smallButton} flex-none`}
        data-notice-close=""
        onClick={() => onDismiss(notice.id)}
      >
        閉じる<span className="sr-only">（{notice.text}）</span>
      </button>
    </li>
  );
}

function NoticeList({
  notices,
  pauseOff = null,
  onDismiss,
}: {
  notices: readonly SyncNotice[];
  pauseOff?: OwnPauseOff | null;
  onDismiss(id: number): void;
}) {
  return (
    <ul className="m-0 mt-1 list-none p-0">
      {notices.map((notice) => (
        <NoticeItem
          key={notice.id}
          notice={notice}
          pauseOff={pauseOff}
          onDismiss={onDismiss}
        />
      ))}
    </ul>
  );
}

/**
 * Said on the screen when another member marks this account as paused
 * (SHR-DEC-235): the sentence of the notice, with the button that takes the
 * mark off, whatever day the screen shows. It stays until it is closed, the
 * mark is taken off, or the notice is closed in the panel: the few seconds
 * of an ordinary notice are too short to press a button in. While a question
 * put to the person who came back is open, it is not drawn (SHR-DEC-256).
 *
 * No live region (the displays of the sync have none).
 */
function PauseOffCard({
  notice,
  pauseOff,
  onClose,
}: {
  notice: SyncNotice;
  pauseOff: OwnPauseOff;
  onClose(): void;
}) {
  const off = useOwnPauseOff(pauseOff, notice.pauseDayKey);
  if (!off.shown) return null;
  return (
    <div
      role="group"
      aria-label="中断のお知らせ"
      data-testid="sharing-pause-off-card"
      data-sharing-sync-keep=""
      className="fixed left-1/2 top-28 z-[10000] w-[min(92vw,26rem)] -translate-x-1/2 rounded-lg bg-purple-700 px-4 py-2.5 text-sm font-medium text-white shadow-lg"
    >
      <p className="m-0">{notice.text}</p>
      {off.note !== null && (
        <p className="m-0 mt-1" data-testid="sharing-pause-off-card-note">
          {off.note}
        </p>
      )}
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          className={cardButton}
          aria-disabled={off.disabled}
          data-testid="sharing-pause-off-card-clear"
          onClick={off.press}
        >
          {PAUSE_CLEAR_LABEL}
        </button>
        <button
          type="button"
          className={cardButton}
          data-testid="sharing-pause-off-card-close"
          onClick={onClose}
        >
          閉じる
        </button>
      </div>
    </div>
  );
}

export type SharingSyncIndicatorProps = {
  /** The link of the event on the screen. This tab is in charge of it. */
  readonly link: RoomLinkRecord;
  /** The connection to the server side, to say why nothing is followed. */
  readonly client: SharingClientState;
  /** The mode of the screen: the header first in edit mode, else the footer. */
  readonly mode: SharingSyncScreenMode;
  /**
   * The day on the screen; "" (or absent) while no day is shown. A pause
   * mark is set for this day (SHR-DEC-173).
   */
  readonly dayKey?: string;
  readonly onOpenSharing: () => void;
  /**
   * Called once at the moment the room stops while this screen is open, so
   * that the screen can say it for a few seconds. The icon and the panel
   * keep showing it afterwards. Not called for a room that was already
   * stopped when the screen opened.
   */
  readonly onStopped?: (message: string) => void;
  /**
   * Called once for a notice the screen says for a few seconds while this
   * event is open: an offer of a handoff that arrived, an item that left the
   * execute list because it was handed over (SHR-HAND-006, SHR-HAND-011).
   * The panel keeps the notice either way. Not called for what arrived
   * before the screen opened.
   */
  readonly onAnnounce?: (message: string) => void;
  readonly bridge?: SharingBridge;
};

/**
 * The newest news the panel has shown, per connection to the sync. Kept
 * outside the icon, because the icon leaves the screen with its event:
 * coming back to the event must not mark again what was already read. Not
 * stored: the notices themselves do not outlive the tab either.
 */
const seenNoticeIds = new WeakMap<SharingBridge, number>();
/**
 * The notices of what happened while the app was closed that the screen has
 * said, per connection to the sync (SHR-DEC-272). Kept outside the icon for
 * the same reason: coming back to the event must not say them again.
 */
const saidMissedNoticeIds = new WeakMap<SharingBridge, Set<number>>();

/** Said once, for a few seconds, at the moment a room stops. */
export const SHARING_STOPPED_NOTICE =
  "共有が止まりました。共有の状態のアイコンを押すと、理由と、できることを確認できます。";

/**
 * The state of the sync of the event on the screen (design chapter 13), as
 * an icon that changes with the state, and a panel the icon opens: whether
 * this device is up to date, how many changes are waiting, who is in the
 * room, what needs a decision, and what the others did.
 *
 * The icon takes no room of its own: it is drawn into a free place of the
 * header (edit mode) or of the footer (execute and focus mode), and by
 * itself in a corner where the screen has neither. It reads the sync state
 * itself, so the screen around it is not drawn again when that changes.
 */
const SharingSyncIndicator: React.FC<SharingSyncIndicatorProps> = ({
  link,
  client,
  mode,
  dayKey = "",
  onOpenSharing,
  onStopped,
  onAnnounce,
  bridge = sharingBridge,
}) => {
  const state = useSharingSyncState(bridge);
  const slots = useStatusSlots();
  const [open, setOpen] = React.useState(false);
  const [attentionOpen, setAttentionOpen] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [seenNoticeId, setSeenNoticeId] = React.useState(
    () => seenNoticeIds.get(bridge) ?? 0,
  );
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const controlsRef = React.useRef<HTMLDivElement>(null);
  const refreshRef = React.useRef<HTMLButtonElement>(null);
  const noticesRef = React.useRef<HTMLDivElement>(null);
  const view = state.rooms.find((room) => room.roomId === link.roomId);
  const attentionCount = view?.attention.length ?? 0;
  React.useEffect(() => {
    if (attentionCount === 0) setAttentionOpen(false);
  }, [attentionCount]);

  // The room stopped while this screen was open: said once. The icon alone
  // would be easy to miss, and from here on nothing is sent or received.
  // Two stops are not news and are not said (the icon and the panel show
  // them all the same): a room this device is still setting up, which is
  // followed again by itself once the setup is done, and a room this device
  // itself is ending or leaving.
  const phase = view?.phase;
  const lastPhaseRef = React.useRef(phase);
  const onStoppedRef = React.useRef(onStopped);
  onStoppedRef.current = onStopped;
  const stopCodeRef = React.useRef(view?.stopCode ?? null);
  stopCodeRef.current = view?.stopCode ?? null;
  const followedRoomId = link.roomId;
  React.useEffect(() => {
    const last = lastPhaseRef.current;
    lastPhaseRef.current = phase;
    if (phase !== "stopped" || last === undefined || last === "stopped") return;
    if (
      stopCodeRef.current === "room_initializing" ||
      isOwnRoomStop(followedRoomId)
    )
      return;
    onStoppedRef.current?.(SHARING_STOPPED_NOTICE);
  }, [phase, followedRoomId]);

  // A notice the screen says once, at the moment it arrives. What was there
  // when the screen opened is not said again: the panel holds it.
  const announcedRef = React.useRef<number | null>(null);
  const [pauseSaidId, setPauseSaidId] = React.useState<number | null>(null);
  const onAnnounceRef = React.useRef(onAnnounce);
  onAnnounceRef.current = onAnnounce;
  React.useEffect(() => {
    const newest = state.notices.reduce(
      (id, notice) => Math.max(id, notice.id),
      0,
    );
    const said = announcedRef.current;
    announcedRef.current = newest;
    const saidMissed = saidMissedNoticeIds.get(bridge) ?? new Set<number>();
    saidMissedNoticeIds.set(bridge, saidMissed);
    if (said === null) {
      // With one exception: an item that was deleted from this device's
      // execute list while the app was closed. That notice is there before
      // the event's screen is, and is said once all the same (SHR-DEC-272).
      const missed = state.notices.filter(
        (notice) =>
          notice.missed &&
          notice.announce &&
          notice.roomId === link.roomId &&
          !saidMissed.has(notice.id),
      );
      for (const notice of missed) saidMissed.add(notice.id);
      const lastMissed = missed[missed.length - 1];
      if (lastMissed) onAnnounceRef.current?.(lastMissed.text);
      return;
    }
    const fresh = state.notices.filter(
      (notice) =>
        notice.id > said &&
        notice.announce &&
        notice.roomId === link.roomId &&
        // The screen that decides the item's place says it itself, and the
        // notice would lie over that screen (SHR-DEC-116).
        !(
          notice.addedItemId !== undefined &&
          placeCoversItem(notice.addedItemId)
        ),
    );
    for (const notice of fresh) if (notice.missed) saidMissed.add(notice.id);
    const last = fresh[fresh.length - 1];
    // That this account was marked as paused is said with the button that
    // takes the mark off, and stays until it is closed (SHR-DEC-235).
    const marked = [...fresh]
      .reverse()
      .find((notice) => notice.pauseDayKey !== undefined);
    if (marked) setPauseSaidId(marked.id);
    if (last && last !== marked) onAnnounceRef.current?.(last.text);
  }, [bridge, link.roomId, state.notices]);
  // Closed in the panel: the card goes with its notice.
  const pauseSaid =
    pauseSaidId === null
      ? null
      : (state.notices.find((notice) => notice.id === pauseSaidId) ?? null);
  const selfUid = view?.uid;
  const ownMarks =
    selfUid === undefined ? undefined : view?.pauses?.byMember.get(selfUid);
  const pausesLive = view?.pauses?.live === true;
  const roomId = view?.roomId;
  const pauseOff = React.useMemo<OwnPauseOff | null>(
    () =>
      roomId === undefined || selfUid === undefined || !ownMarks?.length
        ? null
        : {
            days: new Set(ownMarks.map((mark) => mark.dayKey)),
            live: pausesLive,
            clear: (day) => bridge.clearPause(roomId, selfUid, day),
            onSaid: (text) => onAnnounceRef.current?.(text),
          },
    [bridge, ownMarks, pausesLive, roomId, selfUid],
  );

  // The dialog that hands items over is drawn here: the rows and the bar of
  // the selection only ask for it.
  React.useEffect(() => hostHandoffGive(), []);
  const giveRequest = React.useSyncExternalStore(
    subscribeHandoffGive,
    readHandoffGiveRequest,
    readHandoffGiveRequest,
  );
  // The card of a pause mark is not drawn over a question put to the person
  // who came back (SHR-DEC-256): it covered the question's text. It is back
  // once the question is closed, if the mark is still on.
  const questionShown = React.useSyncExternalStore(
    subscribeReturnQuestion,
    returnQuestionShown,
    () => false,
  );
  // The question before a member is marked as paused is drawn here, over
  // the panel: the list of the members only asks for it.
  const [pauseRequest, setPauseRequest] = React.useState<PauseRequest | null>(
    null,
  );
  const closePause = React.useCallback((): void => {
    setPauseRequest((request) => {
      const target = request?.returnFocus;
      // After the state is set: the dialog's own focus handling is over.
      queueMicrotask(() =>
        (target?.isConnected
          ? target
          : (panelRef.current ?? buttonRef.current)
        )?.focus({ preventScroll: true }),
      );
      return null;
    });
  }, []);
  const closeGive = React.useCallback((): void => {
    const target = readHandoffGiveRequest()?.returnFocus;
    clearHandoffGiveRequest();
    (target?.isConnected ? target : buttonRef.current)?.focus({
      preventScroll: true,
    });
  }, []);

  // Edit mode: the header. Execute and focus mode: the footer. Where the
  // preferred one is not on the screen (a hidden header, a screen without a
  // footer, a bar over the footer), the other one; with neither, a corner.
  const preferred = mode === "edit" ? "header" : "footer";
  const other = preferred === "header" ? "footer" : "header";
  const place: SharingSyncPlace = slots[preferred]
    ? preferred
    : slots[other]
      ? other
      : "floating";
  const slot = place === "floating" ? null : slots[place];
  // Under the header, the panel hangs on the header itself (see the class).
  const panelHost = place === "header" ? slots.headerPanel : null;

  // The newest first. What the others did, and what this device has to know.
  const warnings = state.notices
    .filter((notice) => notice.tone === "warning")
    .reverse();
  const news = state.notices
    .filter((notice) => notice.tone === "info")
    .reverse();
  const latestNewsId = news[0]?.id ?? 0;
  // What this account did itself is kept, and not marked as unread
  // (SHR-DEC-241).
  const latestOthersId = news.find((notice) => !notice.own)?.id ?? 0;
  // Read once the panel has shown it. The setting only takes the mark away:
  // the news is kept in the panel either way.
  React.useEffect(() => {
    if (!open || latestNewsId <= seenNoticeId) return;
    seenNoticeIds.set(bridge, latestNewsId);
    setSeenNoticeId(latestNewsId);
  }, [bridge, latestNewsId, open, seenNoticeId]);
  const unread = !state.noticesMuted && latestOthersId > seenNoticeId;
  const warned = warnings.length > 0;

  const close = React.useCallback((returnFocus: boolean): void => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus({ preventScroll: true });
  }, []);
  // The window of the items held in trust and the screen that places a
  // received item cover the screen: the panel gives way to them.
  const covering = React.useSyncExternalStore(
    subscribeEntrusted,
    () => {
      const asked = readEntrustedRequests();
      return (
        asked.window !== null || asked.place !== null || asked.takeover !== null
      );
    },
    () => false,
  );
  // The window is opened from the panel: closing it leads back to the panel,
  // to the entry that opened it (SHR-DEC-105).
  const windowAsked = React.useSyncExternalStore(
    subscribeEntrusted,
    () => readEntrustedRequests().window !== null,
    () => false,
  );
  const windowWasAsked = React.useRef(windowAsked);
  const backToEntrusted = React.useRef(false);
  React.useEffect(() => {
    const before = windowWasAsked.current;
    windowWasAsked.current = windowAsked;
    if (covering) {
      setOpen(false);
      return;
    }
    // Not when the window went with what draws it (the event was left).
    if (before && !windowAsked && entrustedHosted()) {
      backToEntrusted.current = true;
      setOpen(true);
    }
  }, [covering, windowAsked]);
  // Opened: the keyboard goes into the panel, so that Escape closes it.
  React.useLayoutEffect(() => {
    if (!open) return;
    const back = backToEntrusted.current;
    backToEntrusted.current = false;
    (
      (back
        ? panelRef.current?.querySelector<HTMLElement>(
            '[data-testid="sharing-entrusted-open"]',
          )
        : null) ?? panelRef.current
    )?.focus({ preventScroll: true });
  }, [open]);
  // A press anywhere else closes the panel. The list of changes to decide
  // lies over the panel and is not "anywhere else".
  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target)) return;
      if (buttonRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest("[data-sharing-sync-keep]")
      )
        return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  // A control of the panel can leave while it has the keyboard focus: the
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
    const active = document.activeElement;
    if (!open || (active && active !== document.body)) {
      focusedRef.current = null;
      return;
    }
    const next =
      (focused.inNotices
        ? noticesRef.current?.querySelector<HTMLElement>("[data-notice-close]")
        : null) ??
      refreshRef.current ??
      panelRef.current;
    // The whole panel can leave with the header it hangs on, and is then
    // drawn again in another place: the focus waits for that panel.
    if (!next?.isConnected) return;
    focusedRef.current = null;
    next.focus({ preventScroll: true });
  });

  const status = view ? describeRoomSync(view) : null;
  const tone: SyncStatusTone = status?.tone ?? "offline";
  const label = status?.label ?? "同期していません";
  const count = attentionCount > 0 ? attentionCount : (view?.pendingCount ?? 0);
  // An offer this account can answer: marked whatever the setting of the
  // unread mark says (SHR-HAND-011).
  const offered = view?.handoffs?.incoming.length ?? 0;
  // What this account received and has not dealt with yet (SHR-HAND-009).
  const entrusted = view?.handoffs?.entrusted.length ?? 0;
  // A paused member has items left that nobody has taken over (SHR-DEC-214):
  // of the day on the screen, or of any day while no day is shown.
  const untaken = (view?.handoffs?.paused ?? []).some(
    (entry) => entry.untaken > 0 && (dayKey === "" || entry.dayKey === dayKey),
  );
  const buttonName = `共有の状態：${label}${warned ? "。注意があります" : ""}${
    unread ? "。未読のお知らせがあります" : ""
  }${offered > 0 ? `。${HANDOFF_ICON_NOTE}` : ""}${
    entrusted > 0 ? `。${entrustedIconNote(entrusted)}` : ""
  }${untaken ? `。${TAKEOVER_ICON_NOTE}` : ""}`;

  const refresh = (): void => {
    if (refreshing || !view) return;
    setRefreshing(true);
    void bridge
      .refreshRoom(view.roomId)
      .catch(() => {})
      .then(() => setRefreshing(false));
  };
  const openSharing = (): void => {
    setOpen(false);
    onOpenSharing();
  };

  const button = (
    <button
      ref={buttonRef}
      type="button"
      aria-label={buttonName}
      aria-haspopup="dialog"
      aria-expanded={open}
      title={buttonName}
      onClick={() => setOpen((value) => !value)}
      data-testid="sharing-sync-icon"
      data-sync-place={place}
      data-sync-tone={tone}
      data-sync-phase={view?.phase}
      data-sync-pending={view?.pendingCount}
      data-sync-unknown={view?.unknownCount}
      data-sync-unread={unread}
      data-sync-warning={warned}
      data-sync-handoffs={offered}
      data-sync-entrusted={entrusted}
      data-sync-untaken={untaken}
      className={`relative flex h-full w-full touch-manipulation select-none items-center justify-center rounded-full border bg-white transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 ${
        TONE_ICON_CLASS[tone]
      } ${open ? "ring-2 ring-blue-500" : ""}`}
    >
      <SyncGlyph tone={tone} />
      {/* Top left: something this device has to know. */}
      {warned && (
        <span
          aria-hidden="true"
          data-testid="sharing-sync-warning-mark"
          className="pointer-events-none absolute -left-1.5 -top-1.5 flex h-3.5 w-3.5 items-center justify-center rounded-sm bg-amber-400 text-[10px] font-bold leading-none text-amber-950"
        >
          !
        </span>
      )}
      {/* Top right: news the panel has not shown yet. */}
      {unread && (
        <span
          aria-hidden="true"
          data-testid="sharing-sync-unread-mark"
          className="pointer-events-none absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-blue-600 ring-2 ring-white dark:ring-slate-800"
        />
      )}
      {/* Top, in the middle: items held in trust, with their number. */}
      {entrusted > 0 && (
        <span
          aria-hidden="true"
          data-testid="sharing-sync-entrusted-mark"
          className="pointer-events-none absolute -top-2 left-1/2 flex h-3.5 -translate-x-1/2 items-center justify-center whitespace-nowrap rounded-sm border border-purple-900 bg-purple-100 px-px text-[10px] font-bold leading-none text-purple-950"
        >
          {ENTRUSTED_ICON_MARK}
          {entrusted > 99 ? "99+" : entrusted}
        </span>
      )}
      {/* Bottom left: an offer of a handoff this account can answer. */}
      {offered > 0 && (
        <span
          aria-hidden="true"
          data-testid="sharing-sync-handoff-mark"
          className="pointer-events-none absolute -bottom-1.5 -left-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-sm border border-amber-800 bg-amber-400 px-px text-[10px] font-bold leading-none text-amber-950"
        >
          渡
        </span>
      )}
      {/* Bottom, in the middle: a paused member's items nobody took over. */}
      {untaken && (
        <span
          aria-hidden="true"
          data-testid="sharing-sync-untaken-mark"
          className="pointer-events-none absolute -bottom-2 left-1/2 flex h-3.5 min-w-3.5 -translate-x-1/2 items-center justify-center rounded-sm border border-dashed border-slate-900 bg-white px-px text-[10px] font-bold leading-none text-slate-900"
        >
          {TAKEOVER_ICON_MARK}
        </span>
      )}
      {/* Bottom right: changes to decide, or else changes not confirmed yet. */}
      {count > 0 && (
        <span
          aria-hidden="true"
          data-testid="sharing-sync-count"
          className="pointer-events-none absolute -bottom-1.5 -right-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-slate-900 px-0.5 text-[10px] font-bold leading-none text-white dark:bg-slate-100 dark:text-slate-900"
        >
          {count > 99 ? "99+" : count}
        </span>
      )}
    </button>
  );

  const panel = open && (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="共有の状態"
      tabIndex={-1}
      data-testid="sharing-sync-panel"
      data-sync-place={place}
      data-sync-panel-host={panelHost ? "header" : "screen"}
      className={`left-2 right-2 flex max-h-[calc(100dvh_-_var(--app-header-height,0px)_-_var(--footer-height,0px)_-_1rem)] min-h-[10rem] flex-col overflow-hidden rounded-xl border border-slate-300 bg-white text-xs text-slate-900 shadow-lg outline-none dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 sm:w-[26rem] ${
        panelHost ? PANEL_IN_HEADER_CLASS : PANEL_PLACE_CLASS[place]
      }`}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        close(true);
      }}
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
      <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-600">
        <h2
          className="m-0 min-w-0 flex-1 text-sm font-bold"
          data-testid="sharing-sync-status"
        >
          <span aria-hidden="true">{TONE_MARK[tone]} </span>共有：{label}
        </h2>
        <button
          type="button"
          className={smallButton}
          onClick={() => close(true)}
          data-testid="sharing-sync-close"
        >
          閉じる<span className="sr-only">（共有の状態）</span>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {!view || !status ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="m-0 min-w-0 flex-1" data-testid="sharing-sync-detail">
              {waitingText(link, client)}
            </p>
            <button type="button" className={smallButton} onClick={openSharing}>
              共有を開く
            </button>
          </div>
        ) : (
          <>
            <p className="m-0" data-testid="sharing-sync-detail">
              {status.detail}
              {view.quotaRetryAt !== null &&
                `次に試す時刻：${timeText(view.quotaRetryAt)}ごろ。`}
            </p>
            <div
              ref={controlsRef}
              className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1"
            >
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
              {/* Not `disabled` while the check runs: a disabled button gives
                  up the keyboard focus. A second press is ignored instead. */}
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
                <button
                  type="button"
                  className={smallButton}
                  onClick={openSharing}
                >
                  共有を開く
                </button>
              )}
              {view.lastConfirmedAt !== null && (
                <span>サーバー確認 {timeText(view.lastConfirmedAt)}</span>
              )}
              {view.placements && view.placements.asOf !== null && (
                <span data-testid="sharing-sync-placements-time">
                  他の人の実行リスト{" "}
                  {view.placements.source === "restored"
                    ? "この端末の控え"
                    : "最後の受信"}{" "}
                  {timeText(view.placements.asOf)}
                </span>
              )}
            </div>
            <div className={sectionClass}>
              <SharingMembersSection
                view={view}
                dayKey={dayKey}
                actions={bridge}
                buttonClassName={smallButton}
                onAskPause={setPauseRequest}
                onSaid={(text) => onAnnounceRef.current?.(text)}
              />
            </div>
            {view.isolatedCount > 0 && (
              <p
                className={`m-0 ${sectionClass}`}
                data-testid="sharing-sync-isolated"
              >
                <strong className="font-bold">注意：</strong>
                この端末には、前に送れなかった購入の記録の変更が
                {view.isolatedCount}
                件残っています。自動では送りません。サーバーの内容と違うものは、サーバーの確認が済むと「要確認」に出ます。
              </p>
            )}
            <SharingHandoffSection
              view={view}
              actions={bridge}
              buttonClassName={smallButton}
              className={sectionClass}
            />
            <SharedMapStatus view={view} />
            <MapOverwriteQuestion
              view={view}
              actions={bridge}
              buttonClassName={smallButton}
              className={sectionClass}
            />
            <RouteRestore
              roomId={view.roomId}
              source={bridge}
              actions={bridge}
              buttonClassName={smallButton}
              className={sectionClass}
            />
          </>
        )}
        <div ref={noticesRef} data-testid="sharing-sync-notices">
          {warnings.length > 0 && (
            <section className={sectionClass} aria-label="注意">
              <h3 className="m-0 text-xs font-bold text-amber-800 dark:text-amber-300">
                注意（{warnings.length}件）
              </h3>
              <NoticeList
                notices={warnings}
                onDismiss={(id) => bridge.dismissNotice(id)}
              />
            </section>
          )}
          {news.length > 0 && (
            <section className={sectionClass} aria-label="お知らせ">
              <div className="flex items-center gap-2">
                <h3 className="m-0 min-w-0 flex-1 text-xs font-bold">
                  お知らせ（{news.length}件）
                </h3>
                {news.length > 1 && (
                  <button
                    type="button"
                    className={smallButton}
                    onClick={() => {
                      for (const notice of news)
                        bridge.dismissNotice(notice.id);
                    }}
                    data-testid="sharing-notices-clear"
                  >
                    お知らせをすべて閉じる
                  </button>
                )}
              </div>
              <NoticeList
                notices={news}
                pauseOff={pauseOff}
                onDismiss={(id) => bridge.dismissNotice(id)}
              />
            </section>
          )}
        </div>
        <label className={`flex min-h-8 items-center gap-1.5 ${sectionClass}`}>
          <input
            type="checkbox"
            checked={state.noticesMuted}
            onChange={(event) => bridge.setNoticesMuted(event.target.checked)}
            data-testid="sharing-notices-muted"
          />
          ほかの人の変更・参加・退出では、未読の印を付けない
        </label>
      </div>
    </div>
  );

  return (
    <>
      {slot
        ? createPortal(button, slot)
        : createPortal(
            <div
              data-testid="sharing-sync-floating"
              className="fixed bottom-[calc(max(var(--footer-height,0px),var(--bottom-overlay-inset,0px))_+_1rem)] left-3 z-[45] h-10 w-10 rounded-full shadow-md"
            >
              {button}
            </div>,
            document.body,
          )}
      {panel && createPortal(panel, panelHost ?? document.body)}
      {pauseSaid &&
        pauseOff &&
        !questionShown &&
        createPortal(
          <PauseOffCard
            notice={pauseSaid}
            pauseOff={pauseOff}
            onClose={() => setPauseSaidId(null)}
          />,
          document.body,
        )}
      {attentionOpen &&
        view &&
        createPortal(
          <div data-sharing-sync-keep="">
            <SharingSyncAttention
              view={view}
              onResolve={(itemId, choice) =>
                bridge.resolveAttention(view.roomId, itemId, choice)
              }
              onClose={() => setAttentionOpen(false)}
              fallbackFocusRef={controlsRef}
            />
          </div>,
          document.body,
        )}
      {pauseRequest && view && (
        <SharingPauseDialog
          key={`${pauseRequest.memberUid}\n${pauseRequest.dayKey}`}
          request={pauseRequest}
          view={view}
          actions={bridge}
          onClose={closePause}
        />
      )}
      {giveRequest && giveRequest.roomId === link.roomId && (
        <SharingHandoffGiveDialog
          key={giveRequest.itemIds.join("\n")}
          request={giveRequest}
          view={view}
          actions={bridge}
          onClose={closeGive}
        />
      )}
    </>
  );
};

export default SharingSyncIndicator;

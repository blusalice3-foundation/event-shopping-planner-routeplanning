import React from "react";
import type { SharingBridge } from "../bridge/sharingBridge";
import {
  MEMBER_COLOR_CLASSES,
  memberInitial,
  memberSeenRecently,
} from "../domain/memberDisplay";
import { pauseOfDay, pausesOfMember } from "../domain/pauses";
import {
  describePauseFailure,
  PAUSE_CLEAR_LABEL,
  PAUSE_NO_DAY_NOTE,
  PAUSE_OFFLINE_NOTE,
  PAUSE_SET_LABEL,
  PAUSE_SET_SELF_LABEL,
  PAUSE_TAG_TEXT,
  PAUSE_WAITING_NOTE,
  pauseClearDoneText,
  pauseMemberLineText,
  pauseMemberButtonText,
} from "../domain/pauseTexts";
import type { RoomSyncView } from "../domain/syncState";
import {
  pausedRemainingText,
  TAKEOVER_ROUTE_LABEL,
} from "../domain/takeoverTexts";
import { entrustedHosted, requestTakeover } from "../hooks/entrustedRequest";
import type { PauseRequest } from "./SharingPauseDialog";

type MemberActions = Pick<SharingBridge, "clearPause">;

/**
 * The members of the room, in the panel of the sync icon: who is there, who
 * seems to be using the app, and who is marked as paused (SHR-TAKE-004).
 *
 * Where the room follows the pause marks, a member is a button: it opens the
 * member's marks, and from there a mark is set for the day on the screen or
 * taken off (SHR-TAKE-001, 002). This account's own entry works the same
 * way. Beside the mark of another member for the day on the screen, while
 * something of the member's list is taken by nobody, a button opens the
 * screen that takes the list over (SHR-TAKE-009).
 */
export default function SharingMembersSection({
  view,
  dayKey,
  actions,
  buttonClassName,
  onAskPause,
  onSaid,
}: {
  view: RoomSyncView;
  /** The day on the screen; "" while no day is shown. */
  dayKey: string;
  actions: MemberActions;
  buttonClassName: string;
  /** Opens the question before a mark is set. */
  onAskPause: (request: PauseRequest) => void;
  /** Says something on the screen for a moment. */
  onSaid?: (text: string) => void;
}) {
  const now = Date.now();
  const pauses = view.pauses;
  const followed = pauses !== undefined;
  const [openUid, setOpenUid] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const detailId = React.useId();
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const opened = view.members.find((member) => member.uid === openUid);
  const names = pauses?.people ?? new Map();
  const live = pauses?.live === true;
  // What is left of a paused member's list, where this device knows it
  // (SHR-DEC-179): shown beside the mark.
  const remainingOf = (memberUid: string, day: string) =>
    view.handoffs?.paused.find(
      (entry) => entry.memberUid === memberUid && entry.dayKey === day,
    );

  const nameOf = (uid: string, nickname: string): string =>
    uid === view.uid ? "自分" : `${nickname}さん`;

  const clear = (memberUid: string, name: string, day: string): void => {
    if (busy || !live) return;
    setBusy(true);
    setFailure(null);
    void actions.clearPause(view.roomId, memberUid, day).then(
      () => {
        if (!alive.current) return;
        setBusy(false);
        onSaid?.(pauseClearDoneText(name, day, memberUid === view.uid));
      },
      (error: unknown) => {
        if (!alive.current) return;
        setBusy(false);
        setFailure(describePauseFailure(error));
      },
    );
  };

  return (
    <>
      <ul
        className="m-0 flex list-none flex-wrap items-center gap-x-2 gap-y-1 p-0"
        aria-label="メンバー"
        data-testid="sharing-sync-members"
      >
        {view.members.map((member) => {
          const self = member.uid === view.uid;
          const seen = self || memberSeenRecently(member, now);
          const name = nameOf(member.uid, member.nickname);
          // The app reports itself only while its screen is in front: a tab left
          // open behind another one reads as not seen (SHR-DEC-147).
          const presence = seen
            ? "最近アプリの画面を見ています"
            : "しばらくアプリの画面を見ていません";
          const paused = pausesOfMember(pauses, member.uid).length > 0;
          const content = (
            <>
              <span
                aria-hidden="true"
                className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none ${
                  MEMBER_COLOR_CLASSES[member.color]
                } ${seen ? "" : "opacity-60 outline-dashed outline-1 outline-offset-1 outline-slate-500"}`}
              >
                {self ? "自" : memberInitial(member.nickname)}
              </span>
              <span>
                {name}
                <span className="sr-only">（{presence}）</span>
              </span>
              {paused && (
                <span
                  data-testid="sharing-sync-member-paused"
                  className="flex-none rounded border border-dashed border-slate-600 px-1 text-[11px] font-bold leading-4 dark:border-slate-300"
                >
                  {PAUSE_TAG_TEXT}
                </span>
              )}
            </>
          );
          return (
            <li
              key={member.uid}
              title={`${name}（${presence}）`}
              className="inline-flex items-center gap-1"
            >
              {followed ? (
                <button
                  type="button"
                  aria-expanded={openUid === member.uid}
                  aria-controls={detailId}
                  title={pauseMemberButtonText(name)}
                  data-testid="sharing-sync-member"
                  data-member-uid={member.uid}
                  data-member-paused={paused ? "true" : undefined}
                  onClick={() => {
                    setFailure(null);
                    setOpenUid((uid) =>
                      uid === member.uid ? null : member.uid,
                    );
                  }}
                  className={`inline-flex min-h-8 items-center gap-1 rounded px-1 text-left hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 dark:hover:bg-slate-700 ${
                    openUid === member.uid
                      ? "bg-slate-100 dark:bg-slate-700"
                      : ""
                  }`}
                >
                  {content}
                </button>
              ) : (
                content
              )}
            </li>
          );
        })}
      </ul>
      {followed && opened && (
        <div
          id={detailId}
          role="group"
          aria-label={pauseMemberButtonText(
            nameOf(opened.uid, opened.nickname),
          )}
          data-testid="sharing-sync-member-detail"
          data-member-uid={opened.uid}
          className="mt-1 flex flex-col gap-1 rounded border border-slate-200 p-2 dark:border-slate-600"
        >
          {pausesOfMember(pauses, opened.uid).map((pause) => {
            const remaining = remainingOf(opened.uid, pause.dayKey);
            return (
              <div
                key={pause.pauseId}
                className="flex flex-wrap items-center gap-2"
                data-testid="sharing-sync-pause-line"
                data-day-key={pause.dayKey}
              >
                <span className="min-w-0 flex-1">
                  {pauseMemberLineText(pause, names, view.uid)}
                  {remaining && (
                    <span
                      className="block"
                      data-testid="sharing-sync-pause-remaining"
                      data-left={remaining.left}
                      data-untaken={remaining.untaken}
                    >
                      {pausedRemainingText(remaining.left, remaining.untaken)}
                    </span>
                  )}
                </span>
                {opened.uid !== view.uid &&
                  pause.dayKey === dayKey &&
                  remaining !== undefined &&
                  remaining.untaken > 0 &&
                  entrustedHosted() && (
                    <button
                      type="button"
                      className={buttonClassName}
                      aria-disabled={!live}
                      onClick={() => {
                        if (!live) return;
                        requestTakeover({
                          roomId: view.roomId,
                          holderUid: opened.uid,
                          dayKey: pause.dayKey,
                        });
                      }}
                      data-testid="sharing-takeover-open"
                    >
                      {TAKEOVER_ROUTE_LABEL}
                    </button>
                  )}
                <button
                  type="button"
                  className={buttonClassName}
                  aria-disabled={busy || !live}
                  onClick={() =>
                    clear(
                      opened.uid,
                      nameOf(opened.uid, opened.nickname),
                      pause.dayKey,
                    )
                  }
                  data-testid="sharing-pause-clear"
                >
                  {PAUSE_CLEAR_LABEL}
                  <span className="sr-only">（{pause.dayKey}）</span>
                </button>
              </div>
            );
          })}
          {dayKey !== "" && pauseOfDay(pauses, opened.uid, dayKey) === null && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1">表示中の日：{dayKey}</span>
              <button
                type="button"
                className={buttonClassName}
                aria-disabled={!live}
                onClick={(event) => {
                  if (!live) return;
                  onAskPause({
                    memberUid: opened.uid,
                    dayKey,
                    returnFocus: event.currentTarget,
                  });
                }}
                data-testid="sharing-pause-set"
              >
                {opened.uid === view.uid
                  ? PAUSE_SET_SELF_LABEL
                  : PAUSE_SET_LABEL}
              </button>
            </div>
          )}
          {dayKey === "" && <p className="m-0">{PAUSE_NO_DAY_NOTE}</p>}
          {!live && (
            <p className="m-0" data-testid="sharing-pause-note">
              {pauses ? PAUSE_OFFLINE_NOTE : PAUSE_WAITING_NOTE}
            </p>
          )}
          {failure !== null && (
            <p className="m-0 font-bold" data-testid="sharing-pause-failure">
              {failure}
            </p>
          )}
        </div>
      )}
    </>
  );
}

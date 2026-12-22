import React from "react";
import { createPortal } from "react-dom";
import type { SharingBridge } from "../bridge/sharingBridge";
import { memberSeenRecently } from "../domain/memberDisplay";
import {
  describePauseFailure,
  PAUSE_CANCEL_LABEL,
  PAUSE_CLOSE_LABEL,
  PAUSE_MEMBER_GONE_TEXT,
  PAUSE_OFFLINE_TEXT,
  PAUSE_SET_LABEL,
  PAUSE_SET_SELF_LABEL,
  pauseSeenRecentlyText,
  pauseSetDoneText,
  pauseSetQuestionText,
  pauseSetTitleText,
} from "../domain/pauseTexts";
import type { RoomSyncView } from "../domain/syncState";
import { takeableItems } from "../domain/takeovers";
import {
  pauseRemainingCountText,
  TAKEOVER_OPEN_LABEL,
} from "../domain/takeoverTexts";
import { entrustedHosted, requestTakeover } from "../hooks/entrustedRequest";

/** Whom the user wants to mark as paused, and for which day. */
export interface PauseRequest {
  memberUid: string;
  dayKey: string;
  /** Where the keyboard focus goes back to when the dialog closes. */
  returnFocus: HTMLElement | null;
}

type PauseActions = Pick<SharingBridge, "setPause" | "remainingOf">;

const dialogButton =
  "min-h-9 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors disabled:opacity-50";

/**
 * Asks before a member (or this account itself) is marked as paused for the
 * day on the screen (SHR-TAKE-001, 002), sets the mark, and says what came
 * of it. The mark is set at once: the marked member is told, and can take it
 * off on the spot.
 *
 * After another member is marked, the answer tells how much of the member's
 * list is left, and leads on to the screen that takes it over (SHR-DEC-175).
 */
export default function SharingPauseDialog({
  request,
  view,
  actions,
  onClose,
}: {
  request: PauseRequest;
  view: RoomSyncView;
  actions: PauseActions;
  onClose: () => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  /**
   * Once the mark is set: what is left of the member's list, and how much of
   * it this account can take over. Null: not known.
   */
  const [after, setAfter] = React.useState<{
    left: number;
    takeable: number;
  } | null>(null);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const alive = React.useRef(true);
  // Set again on every mount: under StrictMode the effects of a mount run
  // twice, and a flag that is only cleared would stay cleared.
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  React.useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);
  // The answer replaces the question: the focus goes to what is left.
  React.useEffect(() => {
    if (done) closeRef.current?.focus({ preventScroll: true });
  }, [done]);
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const self = request.memberUid === view.uid;
  // Who the dialog is about is fixed when it opens: the name stays even if
  // the member leaves the room while the question is on the screen.
  const [member] = React.useState(() =>
    view.members.find((entry) => entry.uid === request.memberUid),
  );
  const present = view.members.some((entry) => entry.uid === request.memberUid);
  const name = self ? "あなた" : `${member?.nickname ?? ""}さん`;
  const [seen] = React.useState(
    () =>
      !self && member !== undefined && memberSeenRecently(member, Date.now()),
  );
  const live = view.pauses?.live === true;
  // How much is left of the member's list of the day, as this device knows
  // it when the question opens; null: not known (the count is left out).
  const [left] = React.useState(
    () =>
      actions.remainingOf(view.roomId, request.memberUid, request.dayKey)?.left
        .length ?? null,
  );

  const submit = (): void => {
    if (busy || done || !live || !present) return;
    setBusy(true);
    setFailure(null);
    void actions.setPause(view.roomId, request.memberUid, request.dayKey).then(
      () => {
        if (!alive.current) return;
        const remaining = actions.remainingOf(
          view.roomId,
          request.memberUid,
          request.dayKey,
        );
        setAfter(
          remaining
            ? {
                left: remaining.left.length,
                takeable: takeableItems(remaining, view.uid).length,
              }
            : null,
        );
        setBusy(false);
        setDone(true);
      },
      (error: unknown) => {
        if (!alive.current) return;
        setBusy(false);
        setFailure(describePauseFailure(error));
      },
    );
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/30 p-4"
      data-sharing-sync-keep=""
      data-no-long-press
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sharing-pause-title"
        tabIndex={-1}
        data-testid="sharing-pause-dialog"
        data-member-uid={request.memberUid}
        className="flex max-h-full w-full max-w-sm flex-col gap-2 overflow-y-auto rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-800 shadow-2xl outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
      >
        <h2 id="sharing-pause-title" className="m-0 text-base font-bold">
          {pauseSetTitleText(self)}
        </h2>
        {done ? (
          <>
            <p className="m-0" data-testid="sharing-pause-result">
              {pauseSetDoneText(name, request.dayKey, self)}
            </p>
            {!self && after !== null && (
              <p className="m-0" data-testid="sharing-pause-result-remaining">
                {pauseRemainingCountText(name, after.left)}
              </p>
            )}
          </>
        ) : (
          <>
            <p className="m-0" data-testid="sharing-pause-question">
              {pauseSetQuestionText(name, request.dayKey, self)}
            </p>
            {left !== null && (
              <p className="m-0" data-testid="sharing-pause-remaining">
                {pauseRemainingCountText(name, left)}
              </p>
            )}
            {seen && (
              <p className="m-0 text-xs" data-testid="sharing-pause-seen">
                <strong className="font-bold">確認：</strong>
                {pauseSeenRecentlyText(name)}
              </p>
            )}
            {!present ? (
              <p className="m-0 text-xs" data-testid="sharing-pause-blocked">
                {PAUSE_MEMBER_GONE_TEXT}
              </p>
            ) : (
              !live && (
                <p className="m-0 text-xs" data-testid="sharing-pause-blocked">
                  {PAUSE_OFFLINE_TEXT}
                </p>
              )
            )}
            {failure !== null && (
              <p className="m-0 font-bold" data-testid="sharing-pause-failure">
                {failure}
              </p>
            )}
          </>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {done &&
            !self &&
            after !== null &&
            after.takeable > 0 &&
            entrustedHosted() && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose();
                  requestTakeover({
                    roomId: view.roomId,
                    holderUid: request.memberUid,
                    dayKey: request.dayKey,
                  });
                }}
                data-testid="sharing-pause-takeover"
                className={`${dialogButton} bg-blue-600 text-white hover:bg-blue-700`}
              >
                {TAKEOVER_OPEN_LABEL}
              </button>
            )}
          {!done && (
            <button
              type="button"
              disabled={!live || !present}
              // Not `disabled` while the mark is sent: a disabled button
              // gives up the keyboard focus. A second press is ignored.
              aria-disabled={busy}
              onClick={submit}
              data-testid="sharing-pause-submit"
              className={`${dialogButton} bg-blue-600 text-white hover:bg-blue-700`}
            >
              {self ? PAUSE_SET_SELF_LABEL : PAUSE_SET_LABEL}
            </button>
          )}
          <button
            ref={closeRef}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onClose();
            }}
            data-testid="sharing-pause-close"
            className={`${dialogButton} bg-slate-200 text-slate-800 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600`}
          >
            {done ? PAUSE_CLOSE_LABEL : PAUSE_CANCEL_LABEL}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

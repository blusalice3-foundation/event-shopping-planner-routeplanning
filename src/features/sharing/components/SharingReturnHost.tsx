import React from "react";
import { createPortal } from "react-dom";
import { useModalDialogBehavior } from "../../../hooks/useModalDialogBehavior";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import type { HandoffDocument } from "../domain/handoffs";
import {
  ENTRUSTED_ASIDE_FINISH_NOTE,
  ENTRUSTED_ASIDE_LATER_LABEL,
  ENTRUSTED_ASIDE_LEAD_TEXT,
  ENTRUSTED_ASIDE_OFFLINE_TEXT,
  ENTRUSTED_ASIDE_PUT_BACK_LABEL,
  ENTRUSTED_ASIDE_PUT_BACK_PARTLY_TEXT,
  ENTRUSTED_ASIDE_TITLE,
  ENTRUSTED_FINISH_LABEL,
  entrustedAsideFinishedText,
  entrustedAsideFinishFailedText,
  entrustedAsideFromText,
  entrustedAsidePutBackText,
  handoffMemberName,
  type HandoffNames,
} from "../domain/handoffTexts";
import type { PauseDocument } from "../domain/pauses";
import {
  describePauseFailure,
  PAUSE_CLEAR_LABEL,
  PAUSE_OFFLINE_NOTE,
  pauseClearDoneText,
} from "../domain/pauseTexts";
import type { TakenOverAnswer } from "../domain/takeovers";
import {
  describeTakeoverFailure,
  PAUSE_BACK_STAY_LABEL,
  PAUSE_BACK_TITLE,
  pauseBackText,
  TAKEN_OVER_KEEP_LABEL,
  TAKEN_OVER_KEEP_NOTE,
  TAKEN_OVER_LATER_LABEL,
  TAKEN_OVER_PAUSE_KEPT_TEXT,
  TAKEN_OVER_RELEASE_LABEL,
  TAKEN_OVER_RELEASE_NOTE,
  TAKEN_OVER_TITLE,
  takenOverByText,
  takenOverClearPauseLabel,
  takenOverKeptText,
  takenOverLaterText,
  takenOverLeadText,
  takenOverReleasedText,
  TAKEOVER_DROPPED_OFFLINE_TEXT,
  TAKEOVER_DROPPED_PUT_BACK_LABEL,
  TAKEOVER_DROPPED_RETURN_LABEL,
  TAKEOVER_DROPPED_TITLE,
  TAKEOVER_PUT_BACK_PARTLY_TEXT,
  takeoverDroppedText,
  takeoverPutBackText,
  takeoverReturnedText,
  takeoverReturnFailedText,
} from "../domain/takeoverTexts";
import {
  pauseBackAsked,
  rememberPauseBackAsked,
} from "../hooks/pauseBackAsked";
import { showReturnQuestion } from "../hooks/returnQuestionShown";
import { useRoomHandoffs, useRoomPauses } from "../hooks/useSharingBridgeState";
import { buttonClass, primaryButtonClass } from "./sharingUi";

export interface SharingReturnHostProps {
  roomId: string;
  /** The day on the screen. */
  dayKey: string;
  /** This account's own pause mark for that day; null without one. */
  pause: PauseDocument | null;
  /**
   * The user is in the middle of an operation on the lists (a drag, the
   * choice of a range, an open dialog or menu): no question is put then.
   */
  userIsOperating: () => boolean;
  /** Says something on the screen for a moment. */
  onSaid: (text: string) => void;
  bridge?: SharingBridge;
}

/** How often it is looked at whether the user's operation is over. */
export const RETURN_QUESTION_CHECK_MS = 300;

type Kind = "dropped" | "aside" | "taken" | "back";

const offClass = "cursor-not-allowed opacity-50";

/** Where the focus goes when what had it is gone: the sync icon. */
const fallbackFocus = {
  get current(): HTMLElement | null {
    return (
      document.querySelector<HTMLElement>('[data-testid="sharing-sync-icon"]')
        ?.parentElement ?? null
    );
  },
};

const keyOf = (handoffs: readonly HandoffDocument[]): string =>
  handoffs
    .map((handoff) => `${handoff.handoffId}:${handoff.rowVersion}`)
    .join("\n");

/** By the account `pick` names: the handoffs, in the order they came. */
const grouped = (
  handoffs: readonly HandoffDocument[],
  pick: (handoff: HandoffDocument) => string,
): Array<[string, HandoffDocument[]]> => {
  const groups = new Map<string, HandoffDocument[]>();
  for (const handoff of handoffs)
    groups.set(pick(handoff), [...(groups.get(pick(handoff)) ?? []), handoff]);
  return [...groups];
};

function Question({
  title,
  testId,
  onEscape,
  failure,
  children,
  actions,
}: {
  title: string;
  testId: string;
  onEscape: () => void;
  failure: string | null;
  children: React.ReactNode;
  actions: React.ReactNode;
}) {
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    onEscape,
    initialFocusRef: headingRef,
    fallbackFocusRef: fallbackFocus,
  });
  // The card of a pause mark gives way while a question is open
  // (SHR-DEC-256). Before the paint, so that the two are never drawn together.
  React.useLayoutEffect(() => showReturnQuestion(), []);
  return (
    <div
      ref={dialogRef}
      onKeyDown={onDialogKeyDown}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid={testId}
    >
      <section className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white p-3 text-sm text-slate-900 shadow-xl dark:bg-slate-800 dark:text-slate-100 sm:p-5">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="m-0 mb-2 shrink-0 text-lg font-bold outline-none"
        >
          {title}
        </h2>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {children}
          {failure !== null && (
            <p className="m-0 mt-2" data-testid={`${testId}-failure`}>
              <strong className="font-bold">できませんでした：</strong>
              {failure}
            </p>
          )}
        </div>
        <div className="mt-3 flex shrink-0 flex-wrap justify-end gap-2">
          {actions}
        </div>
      </section>
    </div>
  );
}

function ItemGroups({
  groups,
  heading,
  labelOf,
}: {
  groups: Array<[string, HandoffDocument[]]>;
  heading: (account: string, count: number) => string;
  labelOf: (itemId: string) => string;
}) {
  return (
    <>
      {groups.map(([account, list]) => (
        <div key={account} className="mt-2" data-return-group={account}>
          <p className="m-0 font-bold">{heading(account, list.length)}</p>
          <ul className="m-0 mt-1 list-disc pl-5">
            {list.map((handoff) => (
              <li key={handoff.handoffId} data-item-id={handoff.itemId}>
                {labelOf(handoff.itemId)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/**
 * The questions the takeover of a paused member's route puts to the user of
 * this device, one at a time and never in the middle of an operation:
 *
 * - whoever took items over and took one out of the execute list is asked
 *   whether it goes back to its holder (SHR-TAKE-018);
 * - whoever received an item by an ordinary handoff and took it out of the
 *   execute list is asked whether the trust ends or the item comes back into
 *   the list (second audit of 2026-12-27, item 4): it can be put off;
 * - the member whose items were taken over is asked, once for what was taken
 *   of the day on the screen, whether they leave the own list (SHR-TAKE-020);
 * - the member who is marked as paused for the day on the screen and does
 *   something there is asked once whether the mark comes off (SHR-TAKE-005).
 *
 * No live region: each is a dialog with a name.
 */
const SharingReturnHost: React.FC<SharingReturnHostProps> = ({
  roomId,
  dayKey,
  pause,
  userIsOperating,
  onSaid,
  bridge = sharingBridge,
}) => {
  const handoffs = useRoomHandoffs(roomId, bridge);
  // Whether a mark can be changed now: as the line above the event has it.
  const pausesLive = useRoomPauses(roomId, bridge)?.live === true;
  const names: HandoffNames = handoffs?.people ?? new Map();
  const dropped = handoffs?.dropped ?? [];
  const setAside = handoffs?.setAside ?? [];
  const asideKey = keyOf(setAside);
  /** What of `setAside` the user put off. */
  const [asidePutOff, setAsidePutOff] = React.useState("");
  // Once nothing is out of the list, what was put off is forgotten: an item
  // that is taken out again is asked about again.
  React.useEffect(() => {
    if (!asideKey) setAsidePutOff("");
  }, [asideKey]);
  const taken = React.useMemo(
    () =>
      (handoffs?.unanswered ?? []).filter(
        (handoff) => handoff.dayKey === dayKey,
      ),
    [handoffs?.unanswered, dayKey],
  );
  const activity = pause ? (handoffs?.activity[pause.dayKey] ?? 0) : 0;
  /** What of `taken` the user put off, or could not be changed now. */
  const [putOff, setPutOff] = React.useState("");
  /** Counts the answers to the question about the mark (the tab keeps them). */
  const [, setBackAnswers] = React.useState(0);
  const [shown, setShown] = React.useState<Kind | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  /** The mark comes off with the answer only where the user asks for it. */
  const [clearMark, setClearMark] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const takenKey = keyOf(taken);
  const wanted: Kind | null = dropped.length
    ? "dropped"
    : setAside.length && asideKey !== asidePutOff
      ? "aside"
      : taken.length && takenKey !== putOff
        ? "taken"
        : pause && activity > 0 && !pauseBackAsked(roomId, pause)
          ? "back"
          : null;

  // A question whose reason is gone closes; the next one opens once the
  // user is not in the middle of something.
  React.useEffect(() => {
    if (shown !== null) {
      const still =
        shown === "dropped"
          ? dropped.length > 0
          : shown === "aside"
            ? setAside.length > 0 && asideKey !== asidePutOff
            : shown === "taken"
              ? taken.length > 0 && takenKey !== putOff
              : wanted === "back";
      if (!still && !busy) {
        setShown(null);
        setFailure(null);
      }
      return;
    }
    if (wanted === null) return;
    const open = (): boolean => {
      if (userIsOperating()) return false;
      setFailure(null);
      setClearMark(false);
      setShown(wanted);
      return true;
    };
    if (open()) return;
    const timer = window.setInterval(() => {
      if (open()) window.clearInterval(timer);
    }, RETURN_QUESTION_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [
    shown,
    wanted,
    busy,
    dropped.length,
    setAside.length,
    asideKey,
    asidePutOff,
    taken.length,
    takenKey,
    putOff,
    userIsOperating,
  ]);

  const labelOf = (itemId: string): string =>
    bridge.handoffItemLabel(roomId, itemId);
  const run = (work: () => Promise<void>): void => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    void work()
      .catch((error: unknown) => {
        if (alive.current) setFailure(describeTakeoverFailure(error));
      })
      .then(() => {
        if (alive.current) setBusy(false);
      });
  };
  const forgetBack = (): void => {
    if (!pause) return;
    rememberPauseBackAsked(roomId, pause);
    setBackAnswers((count) => count + 1);
  };

  if (shown === null) return null;

  if (shown === "dropped") {
    const ids = dropped.map((handoff) => handoff.handoffId);
    const live = handoffs?.source === "live";
    const putBack = (): void =>
      run(async () => {
        const whole = await bridge.putBackTakeovers(roomId, ids);
        if (whole) onSaid(takeoverPutBackText(ids.length));
        else if (alive.current) setFailure(TAKEOVER_PUT_BACK_PARTLY_TEXT);
      });
    const giveBack = (): void => {
      if (!live) return;
      run(async () => {
        const outcome = await bridge.giveBackTakeovers(roomId, ids);
        if (outcome.returned.length)
          onSaid(takeoverReturnedText(outcome.returned.length));
        if (outcome.failed.length && alive.current)
          setFailure(takeoverReturnFailedText(outcome.failed.length));
      });
    };
    return createPortal(
      <Question
        title={TAKEOVER_DROPPED_TITLE}
        testId="sharing-takeover-dropped"
        // Not giving back is the answer that changes nothing for the others.
        onEscape={putBack}
        failure={failure}
        actions={
          <>
            <button
              type="button"
              className={buttonClass}
              aria-disabled={busy}
              onClick={putBack}
              data-testid="sharing-takeover-dropped-put-back"
            >
              {TAKEOVER_DROPPED_PUT_BACK_LABEL}
            </button>
            <button
              type="button"
              className={primaryButtonClass}
              aria-disabled={busy || !live}
              onClick={giveBack}
              data-testid="sharing-takeover-dropped-return"
            >
              {TAKEOVER_DROPPED_RETURN_LABEL}
            </button>
          </>
        }
      >
        <ItemGroups
          groups={grouped(dropped, (handoff) => handoff.holderUid)}
          heading={(account, count) =>
            takeoverDroppedText(handoffMemberName(names, account), count)
          }
          labelOf={labelOf}
        />
        {!live && (
          <p
            className="m-0 mt-2"
            data-testid="sharing-takeover-dropped-offline"
          >
            {TAKEOVER_DROPPED_OFFLINE_TEXT}
          </p>
        )}
      </Question>,
      document.body,
    );
  }

  if (shown === "aside") {
    const ids = setAside.map((handoff) => handoff.handoffId);
    const live = handoffs?.source === "live";
    const putBack = (): void =>
      run(async () => {
        const whole = await bridge.putBackTakeovers(roomId, ids);
        if (whole) onSaid(entrustedAsidePutBackText(ids.length));
        else if (alive.current)
          setFailure(ENTRUSTED_ASIDE_PUT_BACK_PARTLY_TEXT);
      });
    const finish = (): void => {
      if (!live) return;
      run(async () => {
        const outcomes = await Promise.allSettled(
          ids.map((handoffId) =>
            bridge.answerHandoff(roomId, handoffId, "done"),
          ),
        );
        const ended = outcomes.filter(
          (outcome) => outcome.status === "fulfilled",
        ).length;
        if (ended) onSaid(entrustedAsideFinishedText(ended));
        if (ended < ids.length && alive.current)
          setFailure(entrustedAsideFinishFailedText(ids.length - ended));
      });
    };
    // Putting it off changes nothing: the item stays out of the list, and
    // the window of the items held in trust says what can be done.
    const later = (): void => {
      if (busy) return;
      setAsidePutOff(asideKey);
    };
    return createPortal(
      <Question
        title={ENTRUSTED_ASIDE_TITLE}
        testId="sharing-entrusted-aside"
        onEscape={later}
        failure={failure}
        actions={
          <>
            <button
              type="button"
              className={buttonClass}
              aria-disabled={busy}
              onClick={later}
              data-testid="sharing-entrusted-aside-later"
            >
              {ENTRUSTED_ASIDE_LATER_LABEL}
            </button>
            <button
              type="button"
              className={buttonClass}
              aria-disabled={busy}
              onClick={putBack}
              data-testid="sharing-entrusted-aside-put-back"
            >
              {ENTRUSTED_ASIDE_PUT_BACK_LABEL}
            </button>
            {/* Not `disabled`: a disabled button gives up the keyboard focus,
                and the reason stands below the question. */}
            <button
              type="button"
              className={`${primaryButtonClass} ${live ? "" : offClass}`}
              aria-disabled={busy || !live}
              onClick={finish}
              data-testid="sharing-entrusted-aside-finish"
            >
              {ENTRUSTED_FINISH_LABEL}
            </button>
          </>
        }
      >
        <p className="m-0" data-testid="sharing-entrusted-aside-lead">
          {ENTRUSTED_ASIDE_LEAD_TEXT}
        </p>
        <ItemGroups
          groups={grouped(setAside, (handoff) => handoff.holderUid)}
          heading={(account, count) =>
            entrustedAsideFromText(handoffMemberName(names, account), count)
          }
          labelOf={labelOf}
        />
        <p className="m-0 mt-2 text-xs">{ENTRUSTED_ASIDE_FINISH_NOTE}</p>
        {!live && (
          <p className="m-0 mt-2" data-testid="sharing-entrusted-aside-offline">
            {ENTRUSTED_ASIDE_OFFLINE_TEXT}
          </p>
        )}
      </Question>,
      document.body,
    );
  }

  if (shown === "taken") {
    const ids = taken.map((handoff) => handoff.handoffId);
    const answer = (choice: TakenOverAnswer): void =>
      run(async () => {
        const outcome = await bridge.answerTakenOver(roomId, ids, choice);
        const count = outcome.answered.length;
        if (count)
          onSaid(
            choice === "release"
              ? takenOverReleasedText(count)
              : takenOverKeptText(count),
          );
        if (outcome.later.length) {
          // What could not leave the list now stays in the question.
          if (alive.current)
            setFailure(takenOverLaterText(outcome.later.length));
          return;
        }
        // The question about the mark was put here.
        forgetBack();
        if (pause && clearMark)
          await bridge.clearPause(roomId, pause.memberUid, pause.dayKey).then(
            () => onSaid(pauseClearDoneText("あなた", pause.dayKey, true)),
            () => onSaid(TAKEN_OVER_PAUSE_KEPT_TEXT),
          );
      });
    const later = (): void => {
      if (busy) return;
      setPutOff(takenKey);
    };
    return createPortal(
      <Question
        title={TAKEN_OVER_TITLE}
        testId="sharing-taken-over"
        onEscape={later}
        failure={failure}
        actions={
          <>
            <button
              type="button"
              className={buttonClass}
              aria-disabled={busy}
              onClick={later}
              data-testid="sharing-taken-over-later"
            >
              {TAKEN_OVER_LATER_LABEL}
            </button>
            <button
              type="button"
              className={buttonClass}
              aria-disabled={busy}
              onClick={() => answer("keep")}
              data-testid="sharing-taken-over-keep"
            >
              {TAKEN_OVER_KEEP_LABEL}
            </button>
            <button
              type="button"
              className={primaryButtonClass}
              aria-disabled={busy}
              onClick={() => answer("release")}
              data-testid="sharing-taken-over-release"
            >
              {TAKEN_OVER_RELEASE_LABEL}
            </button>
          </>
        }
      >
        <p className="m-0" data-testid="sharing-taken-over-lead">
          {takenOverLeadText(dayKey, taken.length)}
        </p>
        <ItemGroups
          groups={grouped(taken, (handoff) => handoff.takerUid ?? "")}
          heading={(account, count) =>
            takenOverByText(handoffMemberName(names, account), count)
          }
          labelOf={labelOf}
        />
        <p className="m-0 mt-2 text-xs">{TAKEN_OVER_RELEASE_NOTE}</p>
        <p className="m-0 mt-1 text-xs">{TAKEN_OVER_KEEP_NOTE}</p>
        {pause && (
          <label className="mt-2 flex items-center gap-2">
            <input
              type="checkbox"
              checked={clearMark}
              onChange={(event) => setClearMark(event.target.checked)}
              data-testid="sharing-taken-over-clear-pause"
            />
            {takenOverClearPauseLabel(dayKey)}
          </label>
        )}
      </Question>,
      document.body,
    );
  }

  if (!pause) return null;
  const stay = (): void => {
    if (busy) return;
    forgetBack();
  };
  const clear = (): void => {
    // A mark is changed only while the room is connected (SHR-DEC-217).
    if (busy || !pausesLive) return;
    setBusy(true);
    setFailure(null);
    void bridge
      .clearPause(roomId, pause.memberUid, pause.dayKey)
      .then(
        () => {
          onSaid(pauseClearDoneText("あなた", pause.dayKey, true));
          rememberPauseBackAsked(roomId, pause);
          return null;
        },
        (error: unknown) => describePauseFailure(error),
      )
      .then((text) => {
        if (!alive.current) return;
        setBusy(false);
        setFailure(text);
        if (text === null) setBackAnswers((count) => count + 1);
      });
  };
  return createPortal(
    <Question
      title={PAUSE_BACK_TITLE}
      testId="sharing-pause-back"
      onEscape={stay}
      failure={failure}
      actions={
        <>
          <button
            type="button"
            className={buttonClass}
            aria-disabled={busy}
            onClick={stay}
            data-testid="sharing-pause-back-stay"
          >
            {PAUSE_BACK_STAY_LABEL}
          </button>
          {/* Not `disabled`: a disabled button gives up the keyboard focus,
              and the reason stands below the question. */}
          <button
            type="button"
            className={`${primaryButtonClass} ${pausesLive ? "" : offClass}`}
            aria-disabled={busy || !pausesLive}
            onClick={clear}
            data-testid="sharing-pause-back-clear"
          >
            {PAUSE_CLEAR_LABEL}
          </button>
        </>
      }
    >
      <p className="m-0">{pauseBackText(pause.dayKey)}</p>
      {!pausesLive && (
        <p className="m-0 mt-2" data-testid="sharing-pause-back-offline">
          {PAUSE_OFFLINE_NOTE}
        </p>
      )}
    </Question>,
    document.body,
  );
};

export default SharingReturnHost;

import React from "react";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import type { PauseDocument } from "../domain/pauses";
import {
  describePauseFailure,
  PAUSE_CLEAR_LABEL,
  PAUSE_OFFLINE_NOTE,
  PAUSE_OWN_LINE_TEXT,
  pauseClearDoneText,
  pauseOwnDetailText,
} from "../domain/pauseTexts";
import { useRoomPauses } from "../hooks/useSharingBridgeState";

export type SharingPauseLineProps = {
  readonly roomId: string;
  /** This account's own mark for the day on the screen. */
  readonly pause: PauseDocument;
  /** Says something on the screen for a moment. */
  readonly onSaid?: (text: string) => void;
  readonly bridge?: SharingBridge;
};

const lineButton =
  "min-h-8 flex-none rounded border border-slate-400 bg-white px-2 py-1 text-xs font-bold text-slate-900 hover:bg-slate-100 aria-disabled:opacity-50";

/**
 * Shown above the event while this account is marked as paused for the day
 * on the screen (SHR-TAKE-005): one line, with the button that takes the mark
 * off; the explanation opens below it when asked for. Nothing of the app is
 * held back while the mark stands.
 *
 * No live region: the mark is also told as a notice when it is set.
 */
const SharingPauseLine: React.FC<SharingPauseLineProps> = ({
  roomId,
  pause,
  onSaid,
  bridge = sharingBridge,
}) => {
  const pauses = useRoomPauses(roomId, bridge);
  const [open, setOpen] = React.useState(false);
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
  const live = pauses?.live === true;
  const clear = (): void => {
    if (busy || !live) return;
    setBusy(true);
    setFailure(null);
    void bridge.clearPause(roomId, pause.memberUid, pause.dayKey).then(
      () => {
        // The line goes with the mark; what is said stays for a moment.
        onSaid?.(pauseClearDoneText("あなた", pause.dayKey, true));
        if (alive.current) setBusy(false);
      },
      (error: unknown) => {
        if (!alive.current) return;
        setBusy(false);
        setOpen(true);
        setFailure(describePauseFailure(error));
      },
    );
  };
  return (
    <div
      data-testid="sharing-pause-line"
      data-day-key={pause.dayKey}
      className="border-b border-dashed border-slate-500 bg-slate-100 py-1 pl-5 pr-3 text-xs text-slate-900"
    >
      <div className="flex items-center gap-2">
        <strong className="min-w-0 flex-1 font-bold">
          {PAUSE_OWN_LINE_TEXT}（{pause.dayKey}）
        </strong>
        <button
          type="button"
          className={lineButton}
          aria-disabled={busy || !live}
          onClick={clear}
          data-testid="sharing-pause-line-clear"
        >
          {PAUSE_CLEAR_LABEL}
        </button>
        <button
          type="button"
          className={lineButton}
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((value) => !value)}
          data-testid="sharing-pause-line-toggle"
        >
          {open ? "閉じる" : "詳細"}
        </button>
      </div>
      {open && (
        <div id={detailId} data-testid="sharing-pause-line-detail">
          <p className="m-0 mt-1">
            {pauseOwnDetailText(
              pause,
              pauses?.people ?? new Map(),
              pause.memberUid,
            )}
          </p>
          {!live && <p className="m-0 mt-1">{PAUSE_OFFLINE_NOTE}</p>}
          {failure !== null && <p className="m-0 mt-1 font-bold">{failure}</p>}
        </div>
      )}
    </div>
  );
};

export default SharingPauseLine;

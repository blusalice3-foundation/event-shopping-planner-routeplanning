import React from "react";
import type { SharingBridge } from "../bridge/sharingBridge";
import {
  ROUTE_RESTORE_OUTCOME_TEXT,
  ROUTE_RESTORE_QUESTION_TEXT,
  ROUTE_RESTORED_TEXT,
  type RouteRestoreChoice,
} from "../domain/syncState";
import {
  useRoomSharesRoutes,
  useRouteRestoreCounts,
  useRouteRestoreDays,
  type SharingSyncSource,
} from "../hooks/useSharingBridgeState";

/** The part of the bridge that brings this account's routes back. */
export type RouteRestoreActions = Pick<
  SharingBridge,
  "restoreRoutes" | "answerRouteRestore"
>;

export const ROUTE_RESTORE_BUTTON_LABEL = "サーバーの回る順番を取り込む";
export const ROUTE_RESTORE_SERVER_LABEL = "サーバーの並びにする";
export const ROUTE_RESTORE_DEVICE_LABEL = "この端末の並びのままにする";
const KEPT_DEVICE_TEXT =
  "この端末の回る順番のままにしました。この並びを、サーバーへ送ります。";
const SAVE_FAILED_TEXT =
  "回る順番を、この端末へ保存できませんでした。もう一度試してください。";

/**
 * This account's own route, brought back from the room onto this device
 * (SHR-DEV-005): the question that is asked when the route of a day differs
 * between the server and the device (each such day is answered on its own,
 * and tells how many items each side holds), and, with `withButton`, the
 * button that asks the server for the routes.
 *
 * Draws nothing while there is neither a question nor a button to show.
 */
const RouteRestore: React.FC<{
  roomId: string;
  source: SharingSyncSource;
  actions: RouteRestoreActions;
  /** The room screen offers the button; the status panel only the question. */
  withButton?: boolean;
  buttonClassName: string;
  primaryButtonClassName?: string;
  className?: string;
}> = ({
  roomId,
  source,
  actions,
  withButton = false,
  buttonClassName,
  primaryButtonClassName = buttonClassName,
  className,
}) => {
  const days = useRouteRestoreDays(roomId, source);
  const counts = useRouteRestoreCounts(roomId, source);
  const sharesRoutes = useRoomSharesRoutes(roomId, source);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  /** Counts the answers that were taken: the focus moves on after each. */
  const [answered, setAnswered] = React.useState(0);
  /** The day whose answer was taken, until its buttons have left. */
  const answeredDay = React.useRef<string | null>(null);
  const statusRef = React.useRef<HTMLParagraphElement>(null);
  const questionRef = React.useRef<HTMLDivElement>(null);
  const live = React.useRef(true);
  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  React.useEffect(() => {
    const day = answeredDay.current;
    if (day === null || days.includes(day)) return;
    answeredDay.current = null;
    // The buttons of the answered day left with it: the keyboard goes on
    // from the next day that is asked about, or from the result.
    (
      questionRef.current?.querySelector<HTMLElement>("button") ??
      statusRef.current
    )?.focus({ preventScroll: true });
  }, [answered, days]);
  const asking = days.length > 0;
  if (!asking && !withButton && message === null) return null;

  const run = (work: () => Promise<string>, answerFor: string | null): void => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    void work().then(
      (text) => {
        if (!live.current) return;
        setBusy(false);
        setMessage(text);
        if (answerFor !== null) {
          answeredDay.current = answerFor;
          setAnswered((count) => count + 1);
        } else statusRef.current?.focus({ preventScroll: true });
      },
      () => {
        if (!live.current) return;
        setBusy(false);
        setMessage(SAVE_FAILED_TEXT);
        statusRef.current?.focus({ preventScroll: true });
      },
    );
  };
  const answer = (day: string, choice: RouteRestoreChoice): void =>
    run(async () => {
      await actions.answerRouteRestore(roomId, day, choice);
      return `「${day}」：${
        choice === "server" ? ROUTE_RESTORED_TEXT : KEPT_DEVICE_TEXT
      }`;
    }, day);
  const ask = (): void =>
    run(
      async () =>
        ROUTE_RESTORE_OUTCOME_TEXT[await actions.restoreRoutes(roomId)],
      null,
    );

  return (
    <div className={className} data-testid="sharing-route-restore">
      {asking ? (
        <div ref={questionRef} role="group" aria-label="回る順番の選択">
          <p className="m-0" data-testid="sharing-route-restore-question">
            <strong className="font-bold">確認：</strong>
            {ROUTE_RESTORE_QUESTION_TEXT}
          </p>
          <ul
            className="m-0 list-none p-0"
            data-testid="sharing-route-restore-days"
          >
            {days.map((day) => {
              const count = counts[day];
              return (
                <li
                  key={day}
                  className="mt-2"
                  data-testid="sharing-route-restore-day"
                  data-day={day}
                >
                  <div role="group" aria-label={`「${day}」の回る順番`}>
                    <p className="m-0">
                      <strong className="font-bold">「{day}」</strong>
                      {count && (
                        <span
                          className="ml-2"
                          data-testid="sharing-route-restore-counts"
                        >
                          {`サーバー：${count.server}件／この端末：${count.device}件`}
                        </span>
                      )}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={primaryButtonClassName}
                        disabled={busy}
                        onClick={() => answer(day, "server")}
                        data-testid="sharing-route-restore-server"
                      >
                        {ROUTE_RESTORE_SERVER_LABEL}
                      </button>
                      <button
                        type="button"
                        className={buttonClassName}
                        disabled={busy}
                        onClick={() => answer(day, "device")}
                        data-testid="sharing-route-restore-device"
                      >
                        {ROUTE_RESTORE_DEVICE_LABEL}
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        withButton && (
          <>
            <button
              type="button"
              className={buttonClassName}
              disabled={busy || !sharesRoutes}
              onClick={ask}
              data-testid="sharing-route-restore-button"
            >
              {ROUTE_RESTORE_BUTTON_LABEL}
            </button>
            <p className="m-0 mt-1">
              同じアカウントの別の端末が送った、あなたの回る順番（実行リスト、ホールの順番、ホール内の順番）を、この端末へ取り込みます。
              {!sharesRoutes && "サーバーとつながっているときに使えます。"}
            </p>
          </>
        )
      )}
      {/* 先に置いておき、後から文を入れる。 */}
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className={message ? "m-0 mt-1 outline-none" : "m-0 outline-none"}
        data-testid="sharing-route-restore-result"
      >
        {message}
      </p>
    </div>
  );
};

export default RouteRestore;

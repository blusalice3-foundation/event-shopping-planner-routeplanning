import React from "react";
import type { SharingBridge } from "../bridge/sharingBridge";
import {
  MAP_OVERWRITE_QUESTION_TEXT,
  type MapOverwriteChoice,
  type RoomSyncView,
} from "../domain/syncState";

/** The part of the bridge that takes the answer. */
export type MapOverwriteActions = Pick<SharingBridge, "answerMapOverwrite">;

export const MAP_OVERWRITE_SERVER_LABEL = "ルームの内容を受け取る";
export const MAP_OVERWRITE_DEVICE_LABEL = "この端末の内容で書き換える";
const ANSWERED_TEXT: Readonly<Record<MapOverwriteChoice, string>> = {
  server:
    "ルームの地図・ホール・日ごとの設定を、この端末へ受け取ります。通信できないときは、通信が戻ってから受け取ります。",
  device:
    "この端末の地図・ホール・日ごとの設定を、ルームへ送ります。通信できないときは、通信が戻ってから送ります。",
};

/**
 * The question a device of the host asks when another device of the host has
 * written the room's maps, halls or per-day settings since this one was last
 * in line with the room, and this one holds something else (protocol 5.8):
 * which of the two stays. Until the answer nothing of them is sent.
 *
 * Draws nothing while there is neither the question nor its answer to show.
 * No live region: the state of the sync is shown by the icon and its panel.
 */
const MapOverwriteQuestion: React.FC<{
  view: RoomSyncView;
  actions: MapOverwriteActions;
  buttonClassName: string;
  className?: string;
}> = ({ view, actions, buttonClassName, className }) => {
  const [answered, setAnswered] = React.useState<MapOverwriteChoice | null>(
    null,
  );
  const saidRef = React.useRef<HTMLParagraphElement>(null);
  const asking = view.role === "host" && view.maps?.overwriteQuestion === true;
  React.useEffect(() => {
    // The buttons leave with the question: the keyboard goes on from here.
    if (answered && !asking) saidRef.current?.focus({ preventScroll: true });
  }, [answered, asking]);
  if (!asking && answered === null) return null;

  const answer = (choice: MapOverwriteChoice): void => {
    setAnswered(choice);
    actions.answerMapOverwrite(view.roomId, choice);
  };

  return (
    <div className={className} data-testid="sharing-map-overwrite">
      {asking ? (
        <div role="group" aria-label="地図の内容の選択">
          <p className="m-0" data-testid="sharing-map-overwrite-question">
            <strong className="font-bold">確認：</strong>
            {MAP_OVERWRITE_QUESTION_TEXT}
          </p>
          <ul className="m-0 mt-1 list-disc pl-5">
            <li>
              「{MAP_OVERWRITE_SERVER_LABEL}
              」：この端末の、同じ名前の地図とそのホール、日ごとの設定が、ルームの内容に置き換わります。この端末にだけある地図は残り、ルームへ送ります。
            </li>
            <li>
              「{MAP_OVERWRITE_DEVICE_LABEL}
              」：ルームの地図・ホール・日ごとの設定が、この端末の内容になります。この端末に無い地図は、ルームから消えます。
            </li>
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClassName}
              onClick={() => answer("server")}
              data-testid="sharing-map-overwrite-server"
            >
              {MAP_OVERWRITE_SERVER_LABEL}
            </button>
            <button
              type="button"
              className={buttonClassName}
              onClick={() => answer("device")}
              data-testid="sharing-map-overwrite-device"
            >
              {MAP_OVERWRITE_DEVICE_LABEL}
            </button>
          </div>
        </div>
      ) : (
        answered && (
          <p
            ref={saidRef}
            tabIndex={-1}
            className="m-0 outline-none"
            data-testid="sharing-map-overwrite-answered"
          >
            {ANSWERED_TEXT[answered]}
          </p>
        )
      )}
    </div>
  );
};

export default MapOverwriteQuestion;

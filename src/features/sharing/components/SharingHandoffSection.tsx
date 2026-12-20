import React from "react";
import type { SharingBridge } from "../bridge/sharingBridge";
import type { HandoffDocument, HandoffStep } from "../domain/handoffs";
import {
  describeHandoffFailure,
  entrustedCountLabel,
  HANDOFF_ACCEPT_LABEL,
  HANDOFF_ACCEPT_TAKE_LABEL,
  HANDOFF_CANCEL_LABEL,
  HANDOFF_DECLINE_LABEL,
  HANDOFF_HOW_TEXT,
  HANDOFF_INCOMING_TITLE,
  HANDOFF_KEPT_TEXT,
  HANDOFF_NONE_TEXT,
  HANDOFF_OUTGOING_TITLE,
  HANDOFF_SECTION_TITLE,
  handoffIncomingText,
  handoffOutgoingText,
} from "../domain/handoffTexts";
import type { RoomSyncView } from "../domain/syncState";
import {
  awaitPlace,
  entrustedHosted,
  requestEntrustedWindow,
  requestPlace,
  subscribeEntrusted,
} from "../hooks/entrustedRequest";

type HandoffActions = Pick<SharingBridge, "answerHandoff" | "handoffItemLabel">;

/**
 * The handoffs of the room in the panel of the sync state (SHR-HAND-011):
 * the offers this account can answer, with "受ける" and "断る", and the
 * offers it made, with "取り消す". A step is made only while the room is
 * connected; otherwise it is refused with the reason, and the lists keep
 * showing what the device last received (SHR-HAND-015).
 *
 * No region that is read aloud: the lists are read when the panel is.
 */
export default function SharingHandoffSection({
  view,
  actions,
  buttonClassName,
  className,
}: {
  view: RoomSyncView;
  actions: HandoffActions;
  buttonClassName: string;
  className: string;
}) {
  const handoffs = view.handoffs;
  const [busy, setBusy] = React.useState<string | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  const alive = React.useRef(true);
  // Set again on every mount: under StrictMode the effects of a mount run
  // twice, and a flag that is only cleared would stay cleared.
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const hosted = React.useSyncExternalStore(
    subscribeEntrusted,
    entrustedHosted,
    entrustedHosted,
  );
  if (!handoffs) return null;
  const { incoming, outgoing, people, entrusted } = handoffs;
  const labelOf = (handoff: HandoffDocument): string =>
    actions.handoffItemLabel(view.roomId, handoff.itemId);
  const step = (handoff: HandoffDocument, wanted: HandoffStep): void => {
    if (busy !== null) return;
    setBusy(handoff.handoffId);
    setFailure(null);
    // A received item sits at a provisional place of the execute list:
    // where it is visited is decided next (SHR-HAND-007).
    const placed = wanted === "accept" && handoff.kind === "give";
    const placeAwaited = placed ? awaitPlace(handoff.itemId) : null;
    void actions
      .answerHandoff(view.roomId, handoff.handoffId, wanted)
      .then(
        () => {
          if (placed)
            requestPlace({ roomId: view.roomId, itemIds: [handoff.itemId] });
          return null;
        },
        (error: unknown) => describeHandoffFailure(error, wanted, people),
      )
      .finally(() => placeAwaited?.())
      .then((text) => {
        if (!alive.current) return;
        setBusy(null);
        setFailure(text);
      });
  };
  // Not `disabled` while a step runs: a disabled button gives up the
  // keyboard focus. A second press is ignored instead.
  const button = (
    handoff: HandoffDocument,
    wanted: HandoffStep,
    text: string,
    label: string,
  ): React.ReactNode => (
    <button
      type="button"
      className={buttonClassName}
      aria-disabled={busy !== null}
      data-handoff-step={wanted}
      onClick={() => step(handoff, wanted)}
    >
      {text}
      <span className="sr-only">（{label}）</span>
    </button>
  );
  return (
    <section
      className={className}
      aria-label={HANDOFF_SECTION_TITLE}
      data-testid="sharing-handoffs"
      data-handoff-source={handoffs.source}
    >
      <h3 className="m-0 text-xs font-bold">{HANDOFF_SECTION_TITLE}</h3>
      {handoffs.source === "kept" && (
        <p className="m-0 mt-1" data-testid="sharing-handoffs-kept">
          {HANDOFF_KEPT_TEXT}
        </p>
      )}
      {failure !== null && (
        <p className="m-0 mt-1" data-testid="sharing-handoffs-failure">
          <strong className="font-bold">できませんでした：</strong>
          {failure}
        </p>
      )}
      {hosted && entrusted.length > 0 && (
        <p className="m-0 mt-1">
          <button
            type="button"
            className={buttonClassName}
            data-testid="sharing-entrusted-open"
            onClick={() => requestEntrustedWindow({ roomId: view.roomId })}
          >
            {entrustedCountLabel(entrusted.length)}
          </button>
        </p>
      )}
      {incoming.length === 0 && outgoing.length === 0 && (
        <p className="m-0 mt-1" data-testid="sharing-handoffs-none">
          {HANDOFF_NONE_TEXT}
          {HANDOFF_HOW_TEXT}
        </p>
      )}
      {incoming.length > 0 && (
        <>
          <h4 className="m-0 mt-1 text-xs font-bold">
            {HANDOFF_INCOMING_TITLE}（{incoming.length}件）
          </h4>
          <ul
            className="m-0 list-none p-0"
            data-testid="sharing-handoffs-incoming"
          >
            {incoming.map((handoff) => {
              const label = labelOf(handoff);
              return (
                <li
                  key={handoff.handoffId}
                  className="my-1 flex flex-wrap items-start justify-end gap-2"
                  data-handoff-id={handoff.handoffId}
                  data-handoff-kind={handoff.kind}
                >
                  <span className="min-w-0 flex-1 basis-40">
                    {handoffIncomingText(handoff, people, label)}
                  </span>
                  {button(
                    handoff,
                    "accept",
                    handoff.kind === "take"
                      ? HANDOFF_ACCEPT_TAKE_LABEL
                      : HANDOFF_ACCEPT_LABEL,
                    label,
                  )}
                  {/* An offer to anyone cannot be declined: nobody in
                      particular was asked. */}
                  {(handoff.kind === "take" || handoff.takerUid !== null) &&
                    button(handoff, "decline", HANDOFF_DECLINE_LABEL, label)}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {outgoing.length > 0 && (
        <>
          <h4 className="m-0 mt-1 text-xs font-bold">
            {HANDOFF_OUTGOING_TITLE}（{outgoing.length}件）
          </h4>
          <ul
            className="m-0 list-none p-0"
            data-testid="sharing-handoffs-outgoing"
          >
            {outgoing.map((handoff) => {
              const label = labelOf(handoff);
              return (
                <li
                  key={handoff.handoffId}
                  className="my-1 flex flex-wrap items-start justify-end gap-2"
                  data-handoff-id={handoff.handoffId}
                  data-handoff-kind={handoff.kind}
                >
                  <span className="min-w-0 flex-1 basis-40">
                    {handoffOutgoingText(handoff, people, label)}
                  </span>
                  {button(handoff, "cancel", HANDOFF_CANCEL_LABEL, label)}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

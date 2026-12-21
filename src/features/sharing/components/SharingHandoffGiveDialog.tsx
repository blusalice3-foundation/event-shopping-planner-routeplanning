import React from "react";
import { createPortal } from "react-dom";
import type { SharingBridge } from "../bridge/sharingBridge";
import {
  describeHandoffFailure,
  HANDOFF_GIVE_ANYONE_LABEL,
  HANDOFF_GIVE_LEAD,
  HANDOFF_GIVE_NO_MEMBER_TEXT,
  HANDOFF_GIVE_NOTHING_TEXT,
  HANDOFF_GIVE_SUBMIT_LABEL,
  HANDOFF_GIVE_TITLE,
  HANDOFF_GIVE_TO_LABEL,
  HANDOFF_GIVE_UNCONFIRMED_MARK,
  HANDOFF_GIVE_UNCONFIRMED_NOTE,
  HANDOFF_KEPT_TEXT,
  handoffGiveCountText,
  handoffGiveFailedText,
  handoffGiveSentText,
  handoffGiveSkippedText,
} from "../domain/handoffTexts";
import { MEMBER_COLOR_CLASSES, memberInitial } from "../domain/memberDisplay";
import { isMemberUnconfirmed } from "../domain/otherMemberPlacements";
import type { RoomSyncView } from "../domain/syncState";
import type { HandoffGiveRequest } from "../hooks/handoffGiveRequest";

type GiveActions = Pick<
  SharingBridge,
  "proposeHandoff" | "handoffDayOf" | "handoffItemLabel"
>;

/** The choice "anyone": no member has this value as an account. */
const ANYONE = "";

interface GiveItem {
  itemId: string;
  dayKey: string;
  label: string;
}

interface GiveResult {
  sent: number;
  failures: readonly { label: string; text: string }[];
}

const dialogButton =
  "min-h-9 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors disabled:opacity-50";

/**
 * Asks whom the chosen items of this device's execute list are handed to,
 * and makes the offers (SHR-HAND-001): one member, or anyone. A member who
 * was not confirmed for a while is marked and can still be chosen
 * (SHR-HAND-017). Nothing of this device changes until the other side
 * accepts.
 *
 * The offers are made one after the other; what could not be offered is
 * listed with its reason, and the dialog stays open for it.
 */
export default function SharingHandoffGiveDialog({
  request,
  view,
  actions,
  onClose,
}: {
  request: HandoffGiveRequest;
  view: RoomSyncView | undefined;
  actions: GiveActions;
  onClose: () => void;
}) {
  // What can be handed over is fixed when the dialog opens: the list under
  // the user's eyes does not change while a member is chosen.
  const [items] = React.useState<readonly GiveItem[]>(() =>
    request.itemIds.flatMap((itemId) => {
      const dayKey = actions.handoffDayOf(request.roomId, itemId);
      return dayKey === null
        ? []
        : [
            {
              itemId,
              dayKey,
              label: actions.handoffItemLabel(request.roomId, itemId),
            },
          ];
    }),
  );
  const skipped = request.itemIds.length - items.length;
  const [taker, setTaker] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<GiveResult | null>(null);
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
  // The answer replaces the form: the focus goes to what is left.
  React.useEffect(() => {
    if (result) closeRef.current?.focus({ preventScroll: true });
  }, [result]);
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const others = (view?.members ?? []).filter(
    (member) => member.uid !== view?.uid,
  );
  const confirmedAt = view?.placements?.confirmedAt;
  const asOf = view?.placements?.asOf ?? null;
  const unconfirmed = (uid: string): boolean =>
    confirmedAt !== undefined &&
    isMemberUnconfirmed(confirmedAt.get(uid) ?? null, asOf);
  const anyUnconfirmed = others.some((member) => unconfirmed(member.uid));
  const people = view?.handoffs?.people ?? new Map();
  const kept = view?.handoffs?.source !== "live";

  const submit = (): void => {
    if (busy || taker === null || items.length === 0) return;
    setBusy(true);
    void (async () => {
      let sent = 0;
      const failures: { label: string; text: string }[] = [];
      for (const item of items) {
        try {
          await actions.proposeHandoff(request.roomId, {
            kind: "give",
            itemId: item.itemId,
            dayKey: item.dayKey,
            takerUid: taker === ANYONE ? null : taker,
          });
          sent += 1;
        } catch (error) {
          failures.push({
            label: item.label,
            text: describeHandoffFailure(error, null, people),
          });
        }
      }
      if (!alive.current) return;
      setBusy(false);
      setResult({ sent, failures });
    })();
  };

  const option = (value: string, content: React.ReactNode): React.ReactNode => (
    <label
      key={value}
      className="flex min-h-9 cursor-pointer items-center gap-2 rounded px-1 hover:bg-slate-100 dark:hover:bg-slate-800"
    >
      <input
        type="radio"
        name="sharing-handoff-taker"
        value={value}
        checked={taker === value}
        onChange={() => setTaker(value)}
        data-handoff-taker={value === ANYONE ? "anyone" : value}
      />
      {content}
    </label>
  );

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
        aria-labelledby="sharing-handoff-give-title"
        tabIndex={-1}
        data-testid="sharing-handoff-give-dialog"
        className="flex max-h-full w-full max-w-sm flex-col gap-2 overflow-y-auto rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-800 shadow-2xl outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
      >
        <h2 id="sharing-handoff-give-title" className="m-0 text-base font-bold">
          {HANDOFF_GIVE_TITLE}
        </h2>
        {result ? (
          <div data-testid="sharing-handoff-give-result">
            {result.sent > 0 && (
              <p className="m-0">{handoffGiveSentText(result.sent)}</p>
            )}
            {result.failures.length > 0 && (
              <>
                <p className="m-0 mt-1 font-bold">
                  {handoffGiveFailedText(result.failures.length)}
                </p>
                <ul
                  className="m-0 list-disc pl-5"
                  data-testid="sharing-handoff-give-failures"
                >
                  {result.failures.map((failure, index) => (
                    <li key={index}>
                      「{failure.label}」：{failure.text}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : items.length === 0 ? (
          <p className="m-0" data-testid="sharing-handoff-give-nothing">
            {HANDOFF_GIVE_NOTHING_TEXT}
          </p>
        ) : (
          <>
            <p className="m-0 text-xs">{HANDOFF_GIVE_LEAD}</p>
            {kept && (
              <p
                className="m-0 text-xs"
                data-testid="sharing-handoff-give-kept"
              >
                <strong className="font-bold">注意：</strong>
                {HANDOFF_KEPT_TEXT}
              </p>
            )}
            <div>
              <h3 className="m-0 text-xs font-bold">
                {handoffGiveCountText(items.length)}
              </h3>
              <ul
                className="m-0 max-h-32 list-disc overflow-y-auto pl-5 text-xs"
                data-testid="sharing-handoff-give-items"
              >
                {items.map((item) => (
                  <li key={item.itemId}>{item.label}</li>
                ))}
              </ul>
              {skipped > 0 && (
                <p className="m-0 text-xs">{handoffGiveSkippedText(skipped)}</p>
              )}
            </div>
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="p-0 text-xs font-bold">
                {HANDOFF_GIVE_TO_LABEL}
              </legend>
              {others.length === 0 ? (
                <p className="m-0 text-xs">{HANDOFF_GIVE_NO_MEMBER_TEXT}</p>
              ) : (
                <>
                  {others.map((member) =>
                    option(
                      member.uid,
                      <>
                        <span
                          aria-hidden="true"
                          className={`inline-flex h-5 min-w-5 flex-none items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none ${MEMBER_COLOR_CLASSES[member.color]}`}
                        >
                          {memberInitial(member.nickname)}
                        </span>
                        <span className="min-w-0 break-words">
                          {member.nickname}さん
                        </span>
                        {unconfirmed(member.uid) && (
                          <span
                            data-testid="sharing-handoff-unconfirmed"
                            className="flex-none rounded border border-dashed border-slate-500 px-1 text-[11px] font-bold dark:border-slate-400"
                          >
                            {HANDOFF_GIVE_UNCONFIRMED_MARK}
                          </span>
                        )}
                      </>,
                    ),
                  )}
                  {option(ANYONE, <span>{HANDOFF_GIVE_ANYONE_LABEL}</span>)}
                  {anyUnconfirmed && (
                    <p className="m-0 text-xs">
                      {HANDOFF_GIVE_UNCONFIRMED_NOTE}
                    </p>
                  )}
                </>
              )}
            </fieldset>
          </>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {!result && items.length > 0 && others.length > 0 && (
            <button
              type="button"
              // Not `disabled` while the offers are sent: a disabled button
              // gives up the keyboard focus. A second press is ignored.
              disabled={taker === null}
              aria-disabled={busy}
              onClick={submit}
              data-testid="sharing-handoff-give-submit"
              className={`${dialogButton} bg-blue-600 text-white hover:bg-blue-700`}
            >
              {HANDOFF_GIVE_SUBMIT_LABEL}
            </button>
          )}
          <button
            ref={closeRef}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onClose();
            }}
            data-testid="sharing-handoff-give-close"
            className={`${dialogButton} bg-slate-200 text-slate-800 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600`}
          >
            {result ? "閉じる" : "やめる"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

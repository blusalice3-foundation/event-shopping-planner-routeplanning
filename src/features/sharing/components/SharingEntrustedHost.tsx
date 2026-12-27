import React from "react";
import { createPortal } from "react-dom";
import type { ExternalRoutePort } from "../../../app/ports/ExternalRoutePort";
import ShoppingItemCard from "../../../components/ShoppingItemCard";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import { useModalDialogBehavior } from "../../../hooks/useModalDialogBehavior";
import type { ShoppingItem } from "../../../types/item";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import type { HandoffDocument } from "../domain/handoffs";
import {
  describeHandoffFailure,
  ENTRUSTED_ASIDE_PUT_BACK_LABEL,
  ENTRUSTED_ASIDE_PUT_BACK_PARTLY_TEXT,
  ENTRUSTED_ASIDE_ROW_TEXT,
  ENTRUSTED_FINISH_HINT_TEXT,
  ENTRUSTED_FINISH_LABEL,
  ENTRUSTED_GIVE_LABEL,
  ENTRUSTED_KEPT_TEXT,
  ENTRUSTED_LEAD_TEXT,
  ENTRUSTED_LEAVING_TEXT,
  ENTRUSTED_MISSING_TEXT,
  ENTRUSTED_NONE_TEXT,
  ENTRUSTED_PLACE_LABEL,
  ENTRUSTED_TITLE,
  entrustedFromText,
  HANDOFF_KEPT_TEXT,
  handoffMemberName,
} from "../domain/handoffTexts";
import {
  describeTakeoverFailure,
  TAKEOVER_FINISH_CONFIRM_LABEL,
  TAKEOVER_GIVE_BACK_CANCEL_LABEL,
  TAKEOVER_OFFLINE_TEXT,
  takeoverFinishConfirmText,
  takeoverFromText,
  takeoverGiveBackConfirmLabel,
  takeoverGiveBackLabel,
  takeoverGiveBackLeadText,
  takeoverGiveBackTitle,
  takeoverReturnedText,
  takeoverReturnFailedText,
} from "../domain/takeoverTexts";
import {
  closeEntrustedWindow,
  closePlace,
  closeTakeover,
  hostEntrusted,
  readEntrustedRequests,
  requestPlace,
  subscribeEntrusted,
} from "../hooks/entrustedRequest";
import { requestHandoffGive } from "../hooks/handoffGiveRequest";
import { useRoomHandoffs } from "../hooks/useSharingBridgeState";
import { buttonClass, primaryButtonClass } from "./sharingUi";

const SharingPlaceScreen = React.lazy(() => import("./SharingPlaceScreen"));
const SharingTakeoverScreen = React.lazy(
  () => import("./SharingTakeoverScreen"),
);

export interface SharingEntrustedHostProps {
  roomId: string;
  eventName: string;
  /** The items of the event on the screen. */
  items: readonly ShoppingItem[];
  /** The user's change of an item, as from a card of the lists. */
  onUpdateItem: (item: ShoppingItem) => void;
  layoutMode: "pc" | "smartphone";
  purchaseStatusControlMode?: React.ComponentProps<
    typeof ShoppingItemCard
  >["purchaseStatusControlMode"];
  skipLimitedPurchaseForSingleQuantity: boolean;
  /**
   * The execute list of a day as its visits, read from the event as it is
   * saved. Null: it cannot be told now.
   */
  readPlaces: (eventName: string, day: string) => ExternalRoutePlaces | null;
  /** Changes with whatever `readPlaces` reads. */
  revision: unknown;
  changeRouteItems: ExternalRoutePort["changeRouteItems"];
  /**
   * The visit the purchase record was last changed at in focus mode, by day
   * (the key focus mode names a visit by). Null: nothing was recorded.
   */
  lastChangedVisit: (day: string) => string | null;
  /**
   * The setting of this device: the visits of the postponed and the late
   * phase are put in an order with a short way across the halls (SHR-DEC-230,
   * 231). Left out: yes.
   */
  deferredPhaseWalkOrder?: boolean;
  bridge?: SharingBridge;
}

/** Where the focus goes when what opened a screen is gone: the sync icon. */
const fallbackFocus = {
  get current(): HTMLElement | null {
    return (
      document.querySelector<HTMLElement>('[data-testid="sharing-sync-icon"]')
        ?.parentElement ?? null
    );
  },
};

const noop = (): void => {};
const NONE_LEAVING: ReadonlySet<string> = new Set();

/**
 * Asks which of the items taken over from one member go back to that member
 * (SHR-TAKE-021): all of them to begin with. With `single`, the one item
 * whose trust the user ends: giving it back is what ending it means for an
 * item that was taken over (SHR-TAKE-018).
 */
function GiveBackDialog({
  roomId,
  holder,
  handoffs,
  single,
  live,
  bridge,
  onClose,
  returnFocus,
}: {
  roomId: string;
  holder: string;
  handoffs: readonly HandoffDocument[];
  single: boolean;
  live: boolean;
  bridge: SharingBridge;
  /** `said`: what the giving back came to; null when nothing was given back. */
  onClose: (said: string | null) => void;
  returnFocus: React.RefObject<HTMLElement | null>;
}) {
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const [left, setLeft] = React.useState<ReadonlySet<string>>(new Set());
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const cancel = (): void => {
    if (!busy) onClose(null);
  };
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    onEscape: cancel,
    initialFocusRef: headingRef,
    fallbackFocusRef: returnFocus,
  });
  const chosen = handoffs.filter((handoff) => !left.has(handoff.handoffId));
  const confirm = (): void => {
    if (busy || !live || !chosen.length) return;
    setBusy(true);
    setFailure(null);
    void bridge
      .giveBackTakeovers(
        roomId,
        chosen.map((handoff) => handoff.handoffId),
      )
      .then(
        (outcome) => {
          if (!outcome.failed.length) {
            onClose(takeoverReturnedText(outcome.returned.length));
            return;
          }
          if (!alive.current) return;
          setBusy(false);
          setFailure(takeoverReturnFailedText(outcome.failed.length));
        },
        (error: unknown) => {
          if (!alive.current) return;
          setBusy(false);
          setFailure(describeTakeoverFailure(error));
        },
      );
  };
  const title = single ? ENTRUSTED_FINISH_LABEL : takeoverGiveBackTitle(holder);
  return (
    <div
      ref={dialogRef}
      onKeyDown={onDialogKeyDown}
      className="fixed inset-0 z-[57] flex items-center justify-center bg-black/50 p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="sharing-takeover-give-back"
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
          <p className="m-0">
            {single
              ? takeoverFinishConfirmText(holder)
              : takeoverGiveBackLeadText(holder)}
          </p>
          <ul
            className="m-0 mt-2 list-none p-0"
            data-testid="sharing-takeover-give-back-list"
          >
            {handoffs.map((handoff) => {
              const label = bridge.handoffItemLabel(roomId, handoff.itemId);
              return (
                <li key={handoff.handoffId} data-item-id={handoff.itemId}>
                  {single ? (
                    label
                  ) : (
                    <label className="flex min-h-8 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={!left.has(handoff.handoffId)}
                        onChange={(event) => {
                          const next = new Set(left);
                          if (event.target.checked)
                            next.delete(handoff.handoffId);
                          else next.add(handoff.handoffId);
                          setLeft(next);
                        }}
                      />
                      {label}
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          {!live && (
            <p
              className="m-0 mt-2"
              data-testid="sharing-takeover-give-back-offline"
            >
              {TAKEOVER_OFFLINE_TEXT}
            </p>
          )}
          {failure !== null && (
            <p
              className="m-0 mt-2"
              data-testid="sharing-takeover-give-back-failure"
            >
              <strong className="font-bold">できませんでした：</strong>
              {failure}
            </p>
          )}
        </div>
        <div className="mt-3 flex shrink-0 flex-wrap justify-end gap-2">
          <button
            type="button"
            className={buttonClass}
            aria-disabled={busy}
            onClick={cancel}
            data-testid="sharing-takeover-give-back-cancel"
          >
            {TAKEOVER_GIVE_BACK_CANCEL_LABEL}
          </button>
          <button
            type="button"
            className={primaryButtonClass}
            aria-disabled={busy || !live || !chosen.length}
            onClick={confirm}
            data-testid="sharing-takeover-give-back-confirm"
          >
            {single
              ? TAKEOVER_FINISH_CONFIRM_LABEL
              : takeoverGiveBackConfirmLabel(chosen.length)}
          </button>
        </div>
      </section>
    </div>
  );
}

/**
 * The window of the items this account holds in trust (SHR-HAND-009): what
 * it received from a member and has not dealt with yet. The purchase record
 * is changed with the card the lists use. A change that deals with the item
 * takes it out of the window (SHR-HAND-010) once the window is closed, by
 * the state the item is at by then: the control that goes on to the next
 * state at each press passes states the user does not mean (SHR-DEC-118).
 * Such an item says so until then. "受託を終える" takes an item out at
 * once. The item stays in the execute list either way.
 *
 * An item that was taken over from a paused member is different in one
 * point: ending its trust gives it back to that member, after a question,
 * and it leaves the execute list (SHR-TAKE-018). The items taken over from
 * one member can be given back together (SHR-TAKE-021).
 */
function EntrustedWindow({
  roomId,
  entrusted,
  leaving,
  aside,
  kept,
  names,
  items,
  bridge,
  onClose,
  card,
}: {
  roomId: string;
  entrusted: readonly HandoffDocument[];
  leaving: ReadonlySet<string>;
  /**
   * By handoff: the items received by an ordinary handoff that the user took
   * out of the execute list. Their row says what can be done.
   */
  aside: ReadonlySet<string>;
  kept: boolean;
  names: Parameters<typeof handoffMemberName>[0];
  items: ReadonlyMap<string, ShoppingItem>;
  bridge: SharingBridge;
  onClose: () => void;
  card: (item: ShoppingItem, index: number) => React.ReactNode;
}) {
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    onEscape: onClose,
    initialFocusRef: headingRef,
    fallbackFocusRef: fallbackFocus,
  });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  /** What is asked about giving back: a member's items, or one item. */
  const [giving, setGiving] = React.useState<{
    holderUid: string;
    handoffId: string | null;
  } | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  const givingFrom = React.useRef<HTMLElement | null>(null);
  // What was taken over and can be given back, by the member it is from:
  // not what a change that is not judged yet deals with.
  const takeovers = React.useMemo(() => {
    const groups = new Map<string, HandoffDocument[]>();
    for (const handoff of entrusted)
      if (handoff.kind === "takeover" && !leaving.has(handoff.itemId))
        groups.set(handoff.holderUid, [
          ...(groups.get(handoff.holderUid) ?? []),
          handoff,
        ]);
    return groups;
  }, [entrusted, leaving]);
  const givingList = giving
    ? (takeovers.get(giving.holderUid) ?? []).filter(
        (handoff) =>
          giving.handoffId === null || handoff.handoffId === giving.handoffId,
      )
    : [];
  const alive = React.useRef(true);
  // Set again on every mount: under StrictMode the effects of a mount run
  // twice, and a flag that is only cleared would stay cleared.
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // While the window is open no change of a purchase state ends a trust;
  // the changes are judged when it is closed.
  React.useEffect(() => {
    bridge.keepEntrusted(roomId, true);
    return () => bridge.keepEntrusted(roomId, false);
  }, [bridge, roomId]);
  // An item that leaves the list takes its buttons along: the focus goes to
  // the heading instead of being left on nothing.
  const count = entrusted.length;
  React.useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body)
      headingRef.current?.focus({ preventScroll: true });
  }, [count]);

  const finish = (
    handoff: HandoffDocument,
    from: HTMLElement | null = null,
  ): void => {
    if (busy !== null) return;
    setSaid(null);
    if (handoff.kind === "takeover") {
      // Ending the trust of what was taken over gives it back.
      givingFrom.current = from;
      setFailure(null);
      setGiving({ holderUid: handoff.holderUid, handoffId: handoff.handoffId });
      return;
    }
    setBusy(handoff.handoffId);
    setFailure(null);
    void bridge
      .answerHandoff(roomId, handoff.handoffId, "done")
      .then(
        () => null,
        (error: unknown) => describeHandoffFailure(error, "done", names),
      )
      .then((text) => {
        if (!alive.current) return;
        setBusy(null);
        setFailure(text);
      });
  };

  /** An item that was taken out of the execute list comes into it again. */
  const putBack = (handoff: HandoffDocument): void => {
    if (busy !== null) return;
    setSaid(null);
    setBusy(handoff.handoffId);
    setFailure(null);
    void bridge
      .putBackTakeovers(roomId, [handoff.handoffId])
      .then(
        (whole) => (whole ? null : ENTRUSTED_ASIDE_PUT_BACK_PARTLY_TEXT),
        (error: unknown) => describeHandoffFailure(error, null, names),
      )
      .then((text) => {
        if (!alive.current) return;
        setBusy(null);
        setFailure(text);
      });
  };

  return (
    <>
      <div
        ref={dialogRef}
        onKeyDown={onDialogKeyDown}
        className="fixed inset-0 z-[55] flex items-center justify-center bg-black/50 p-2 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label={ENTRUSTED_TITLE}
        data-testid="sharing-entrusted-window"
      >
        <section className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white p-3 text-sm text-slate-900 shadow-xl dark:bg-slate-800 dark:text-slate-100 sm:p-5">
          <div className="mb-2 flex shrink-0 items-start justify-between gap-2">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="m-0 text-lg font-bold outline-none"
            >
              {ENTRUSTED_TITLE}（{count}件）
            </h2>
            <button
              type="button"
              className={buttonClass}
              onClick={onClose}
              data-testid="sharing-entrusted-close"
            >
              閉じる
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <p className="m-0">{ENTRUSTED_LEAD_TEXT}</p>
            {kept && (
              <p className="m-0 mt-1" data-testid="sharing-entrusted-kept">
                {HANDOFF_KEPT_TEXT}
                {ENTRUSTED_KEPT_TEXT}
              </p>
            )}
            {failure !== null && (
              <p className="m-0 mt-1" data-testid="sharing-entrusted-failure">
                <strong className="font-bold">できませんでした：</strong>
                {failure}
              </p>
            )}
            {said !== null && (
              <p className="m-0 mt-1" data-testid="sharing-entrusted-said">
                {said}
              </p>
            )}
            {takeovers.size > 0 && (
              <div
                className="mt-2 flex flex-wrap gap-2"
                data-testid="sharing-entrusted-give-back"
              >
                {[...takeovers].map(([holderUid, list]) => (
                  <button
                    key={holderUid}
                    type="button"
                    className={buttonClass}
                    data-give-back-holder={holderUid}
                    onClick={(event) => {
                      givingFrom.current = event.currentTarget;
                      setSaid(null);
                      setFailure(null);
                      setGiving({ holderUid, handoffId: null });
                    }}
                  >
                    {takeoverGiveBackLabel(
                      handoffMemberName(names, holderUid),
                      list.length,
                    )}
                  </button>
                ))}
              </div>
            )}
            {count === 0 ? (
              <p className="m-0 mt-2" data-testid="sharing-entrusted-none">
                {ENTRUSTED_NONE_TEXT}
              </p>
            ) : (
              <>
                <ul
                  className="m-0 mt-2 list-none p-0"
                  data-testid="sharing-entrusted-list"
                >
                  {entrusted.map((handoff, index) => {
                    const item = items.get(handoff.itemId);
                    const label = bridge.handoffItemLabel(
                      roomId,
                      handoff.itemId,
                    );
                    const hidden = <span className="sr-only">（{label}）</span>;
                    return (
                      <li
                        key={handoff.handoffId}
                        className="mb-2 rounded-lg border border-slate-300 p-2 dark:border-slate-600"
                        data-handoff-id={handoff.handoffId}
                        data-item-id={handoff.itemId}
                      >
                        {item ? (
                          // Not the card's own menu of a long press (to edit
                          // or delete the item), and not its box for selecting
                          // several rows: the window changes the purchase
                          // record only.
                          <div
                            data-no-long-press=""
                            className="[&_input[type=checkbox]]:hidden"
                          >
                            {card(item, index)}
                          </div>
                        ) : (
                          <p className="m-0">
                            {label}
                            <br />
                            {ENTRUSTED_MISSING_TEXT}
                          </p>
                        )}
                        <p className="m-0 mt-1 text-xs">
                          {handoff.kind === "takeover"
                            ? takeoverFromText(
                                handoffMemberName(names, handoff.holderUid),
                              )
                            : entrustedFromText(
                                handoffMemberName(names, handoff.holderUid),
                              )}
                        </p>
                        {leaving.has(handoff.itemId) && (
                          <p
                            className="m-0 mt-1 text-xs font-bold"
                            data-testid="sharing-entrusted-leaving"
                          >
                            {ENTRUSTED_LEAVING_TEXT}
                          </p>
                        )}
                        {aside.has(handoff.handoffId) && (
                          <p
                            className="m-0 mt-1 text-xs font-bold"
                            data-testid="sharing-entrusted-aside-row"
                          >
                            {ENTRUSTED_ASIDE_ROW_TEXT}
                          </p>
                        )}
                        <div className="mt-1 flex flex-wrap justify-end gap-2">
                          {item && aside.has(handoff.handoffId) && (
                            <button
                              type="button"
                              className={buttonClass}
                              aria-disabled={busy !== null}
                              data-entrusted-action="put-back"
                              onClick={() => putBack(handoff)}
                            >
                              {ENTRUSTED_ASIDE_PUT_BACK_LABEL}
                              {hidden}
                            </button>
                          )}
                          {/* Out of the list there is no place to decide. */}
                          {item && !aside.has(handoff.handoffId) && (
                            <button
                              type="button"
                              className={buttonClass}
                              data-entrusted-action="place"
                              onClick={() =>
                                requestPlace({
                                  roomId,
                                  itemIds: [handoff.itemId],
                                })
                              }
                            >
                              {ENTRUSTED_PLACE_LABEL}
                              {hidden}
                            </button>
                          )}
                          <button
                            type="button"
                            className={buttonClass}
                            data-entrusted-action="give"
                            onClick={(event) =>
                              requestHandoffGive({
                                roomId,
                                itemIds: [handoff.itemId],
                                returnFocus: event.currentTarget,
                              })
                            }
                          >
                            {ENTRUSTED_GIVE_LABEL}
                            {hidden}
                          </button>
                          {/* Not `disabled` while it runs: a disabled button
                            gives up the keyboard focus. */}
                          <button
                            type="button"
                            className={buttonClass}
                            aria-disabled={busy !== null}
                            data-entrusted-action="finish"
                            onClick={(event) =>
                              finish(handoff, event.currentTarget)
                            }
                          >
                            {ENTRUSTED_FINISH_LABEL}
                            {hidden}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="m-0 text-xs">{ENTRUSTED_FINISH_HINT_TEXT}</p>
              </>
            )}
          </div>
        </section>
      </div>
      {giving !== null && givingList.length > 0 && (
        <GiveBackDialog
          // Another member, or one item: a question of its own.
          key={`${giving.holderUid}\n${giving.handoffId ?? ""}`}
          roomId={roomId}
          holder={handoffMemberName(names, giving.holderUid)}
          handoffs={givingList}
          single={giving.handoffId !== null}
          live={!kept}
          bridge={bridge}
          returnFocus={givingFrom}
          onClose={(text) => {
            setGiving(null);
            if (text !== null) setSaid(text);
          }}
        />
      )}
    </>
  );
}

/**
 * Draws the window of the items held in trust, the screen that decides the
 * place of received items, and the screen that takes a paused member's list
 * over, when they are asked for (`entrustedRequest`). Mounted by the
 * application while a shared event is open: they need the items and the
 * execute lists of the event.
 */
const SharingEntrustedHost: React.FC<SharingEntrustedHostProps> = ({
  roomId,
  eventName,
  items,
  onUpdateItem,
  layoutMode,
  purchaseStatusControlMode,
  skipLimitedPurchaseForSingleQuantity,
  readPlaces,
  revision,
  changeRouteItems,
  lastChangedVisit,
  deferredPhaseWalkOrder = true,
  bridge = sharingBridge,
}) => {
  React.useEffect(() => hostEntrusted(), []);
  const requests = React.useSyncExternalStore(
    subscribeEntrusted,
    readEntrustedRequests,
    readEntrustedRequests,
  );
  const handoffs = useRoomHandoffs(roomId, bridge);
  const byId = React.useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  );
  const readDayPlaces = React.useCallback(
    (day: string) => readPlaces(eventName, day),
    [readPlaces, eventName],
  );
  const aside = React.useMemo(
    () =>
      new Set((handoffs?.setAside ?? []).map((handoff) => handoff.handoffId)),
    [handoffs?.setAside],
  );
  const windowOpen = requests.window?.roomId === roomId;
  const place = requests.place?.roomId === roomId ? requests.place : null;
  const takeover =
    requests.takeover?.roomId === roomId ? requests.takeover : null;
  if (!windowOpen && !place && !takeover) return null;
  return createPortal(
    <div>
      {windowOpen && (
        <EntrustedWindow
          roomId={roomId}
          entrusted={handoffs?.entrusted ?? []}
          leaving={handoffs?.leaving ?? NONE_LEAVING}
          aside={aside}
          kept={handoffs !== null && handoffs.source === "kept"}
          names={handoffs?.people ?? new Map()}
          items={byId}
          bridge={bridge}
          onClose={closeEntrustedWindow}
          card={(item, index) => (
            <ShoppingItemCard
              item={item}
              onUpdate={onUpdateItem}
              isStriped={index % 2 === 1}
              onEditRequest={noop}
              onDeleteRequest={noop}
              isSelected={false}
              onSelectItem={noop}
              layoutMode={layoutMode}
              viewMode="focus"
              purchaseStatusControlMode={purchaseStatusControlMode}
              skipLimitedPurchaseForSingleQuantity={
                skipLimitedPurchaseForSingleQuantity
              }
            />
          )}
        />
      )}
      {place && (
        <React.Suspense fallback={null}>
          <SharingPlaceScreen
            eventName={eventName}
            itemIds={place.itemIds}
            items={byId}
            labelOf={(itemId) => bridge.handoffItemLabel(roomId, itemId)}
            readPlaces={readDayPlaces}
            revision={revision}
            changeRouteItems={changeRouteItems}
            lastChangedItem={(itemIds) =>
              bridge.lastPurchaseChangedItem(roomId, itemIds)
            }
            lastChangedVisit={lastChangedVisit}
            compact={layoutMode === "smartphone"}
            fallbackFocusRef={fallbackFocus}
            onClose={closePlace}
          />
        </React.Suspense>
      )}
      {takeover && (
        <React.Suspense fallback={null}>
          <SharingTakeoverScreen
            // Another member or day: a screen of its own, with its own choice.
            key={`${takeover.holderUid}\n${takeover.dayKey}`}
            roomId={roomId}
            holderUid={takeover.holderUid}
            dayKey={takeover.dayKey}
            items={byId}
            readPlaces={readDayPlaces}
            revision={revision}
            lastChangedVisit={lastChangedVisit}
            laterPhases={deferredPhaseWalkOrder ? "free" : "grouped"}
            compact={layoutMode === "smartphone"}
            fallbackFocusRef={fallbackFocus}
            onClose={closeTakeover}
            bridge={bridge}
          />
        </React.Suspense>
      )}
    </div>,
    document.body,
  );
};

export default SharingEntrustedHost;

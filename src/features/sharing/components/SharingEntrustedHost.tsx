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
import { buttonClass } from "./sharingUi";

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
 * The window of the items this account holds in trust (SHR-HAND-009): what
 * it received from a member and has not dealt with yet. The purchase record
 * is changed with the card the lists use. A change that deals with the item
 * takes it out of the window (SHR-HAND-010) once the window is closed, by
 * the state the item is at by then: the control that goes on to the next
 * state at each press passes states the user does not mean (SHR-DEC-118).
 * Such an item says so until then. "受託を終える" takes an item out at
 * once. The item stays in the execute list either way.
 */
function EntrustedWindow({
  roomId,
  entrusted,
  leaving,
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

  const finish = (handoff: HandoffDocument): void => {
    if (busy !== null) return;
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

  return (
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
                  const label = bridge.handoffItemLabel(roomId, handoff.itemId);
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
                        {entrustedFromText(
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
                      <div className="mt-1 flex flex-wrap justify-end gap-2">
                        {item && (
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
                          onClick={() => finish(handoff)}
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

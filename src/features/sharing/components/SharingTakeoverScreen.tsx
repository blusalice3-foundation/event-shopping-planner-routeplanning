import React from "react";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import { useModalDialogBehavior } from "../../../hooks/useModalDialogBehavior";
import type { ShoppingItem } from "../../../types/item";
import { getHallIdForItem } from "../../../utils/hallGrouping";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import type {
  TakeoverLaterPhases,
  TakeoverOrderCalculator,
} from "../domain/takeoverOrder";
import type { HandoffDocument } from "../domain/handoffs";
import { handoffMemberName } from "../domain/handoffTexts";
import { memberTimeText } from "../domain/memberDisplay";
import { pauseOfDay } from "../domain/pauses";
import {
  chosenTakeoverItems,
  describeTakeoverChoice,
  takeoverCheckState,
  takeoverUndoKey,
  toggleTakeoverItems,
  type TakeoverChoice,
  type TakeoverHall,
} from "../domain/takeoverChoice";
import { skippedForOffers, type TakeoverPlacement } from "../domain/takeovers";
import {
  describeTakeoverFailure,
  TAKEOVER_BY_LIST_LABEL,
  TAKEOVER_BY_MAP_LABEL,
  TAKEOVER_CAUTION_TEXT,
  TAKEOVER_CHANGED_TEXT,
  TAKEOVER_CLOSE_LABEL,
  TAKEOVER_LEAD_TEXT,
  TAKEOVER_MARK_GONE_TEXT,
  TAKEOVER_NO_HALL_TEXT,
  TAKEOVER_NOTHING_TEXT,
  TAKEOVER_OFFERED_TEXT,
  TAKEOVER_OFFLINE_TEXT,
  TAKEOVER_ORDER_LATER_TEXT,
  TAKEOVER_OWN_TEXT,
  TAKEOVER_PART_TEXT,
  TAKEOVER_UNDO_LABEL,
  TAKEOVER_UNDO_NOTE_TEXT,
  TAKEOVER_UNKNOWN_TEXT,
  takeoverAllLabel,
  takeoverConfirmLabel,
  takeoverDoneLaterText,
  takeoverDoneText,
  takeoverHallLabel,
  takeoverHallToggleLabel,
  takeoverNextLabel,
  takeoverReturnFailedText,
  takeoverSelectedText,
  takeoverSkippedText,
  takeoverTakenText,
  takeoverTimesText,
  takeoverTitleText,
  takeoverUndoneText,
} from "../domain/takeoverTexts";
import { useSharingSyncState } from "../hooks/useSharingBridgeState";
import { buttonClass, primaryButtonClass } from "./sharingUi";
import { takeoverMapCells } from "./takeoverMapCells";

const SharingTakeoverMap = React.lazy(() => import("./SharingTakeoverMap"));
const SharingTakeoverMethod = React.lazy(
  () => import("./SharingTakeoverMethod"),
);

export interface SharingTakeoverScreenProps {
  roomId: string;
  /** The paused member whose list is taken over. */
  holderUid: string;
  dayKey: string;
  /** The items of the event on the screen. */
  items: ReadonlyMap<string, ShoppingItem>;
  readPlaces: (day: string) => ExternalRoutePlaces | null;
  /** Changes with whatever `readPlaces` and `items` read. */
  revision: unknown;
  /** The visit focus mode last recorded for a day (SHR-DEC-114). */
  lastChangedVisit?: (day: string) => string | null;
  /**
   * How this device goes through the postponed and the late phase
   * (SHR-DEC-230, 231); the order of a takeover follows it. Left out: across
   * the halls.
   */
  laterPhases?: TakeoverLaterPhases;
  /** The width of a phone. */
  compact: boolean;
  fallbackFocusRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  bridge?: SharingBridge;
  /** What works the order out; the tests hand in their own. */
  startCalculator?: () => TakeoverOrderCalculator;
}

const offClass = "cursor-not-allowed opacity-50";
const NO_NAMES: Parameters<typeof handoffMemberName>[0] = new Map();

/** A box that stands for several items: checked, unchecked, or in between. */
function GroupBox({
  state,
  label,
  onPress,
  testId,
}: {
  state: "all" | "some" | "none";
  label: string;
  onPress: () => void;
  testId: string;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <label className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 font-bold">
      <input
        ref={ref}
        type="checkbox"
        className="h-5 w-5 flex-none"
        checked={state === "all"}
        onChange={onPress}
        data-testid={testId}
        data-check-state={state}
      />
      <span className="min-w-0">{label}</span>
    </label>
  );
}

/**
 * The screen that takes over what is left of a paused member's execute list
 * of a day (SHR-TAKE-009, 010, 017; design 20.5): the user chooses all of it,
 * the items of a hall, or single items, in a list or on the map of the day,
 * and takes them. Where the day has a map, a second step asks where they go
 * in this device's execute list (`SharingTakeoverMethod`; design 20.6);
 * otherwise they come in at the end of their halls. Right after, "元に戻す"
 * gives them back, and puts the list into its order from before
 * (SHR-DEC-222).
 *
 * Nothing is taken while the room is not connected, or once the mark is off.
 * Where somebody was first, nothing is written: the screen shows what can
 * still be taken, and the user confirms again (SHR-DEC-196).
 */
export default function SharingTakeoverScreen({
  roomId,
  holderUid,
  dayKey,
  items,
  readPlaces,
  revision,
  lastChangedVisit,
  laterPhases,
  compact,
  fallbackFocusRef,
  onClose,
  bridge = sharingBridge,
  startCalculator,
}: SharingTakeoverScreenProps) {
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    onEscape: onClose,
    initialFocusRef: headingRef,
    fallbackFocusRef,
  });
  const alive = React.useRef(true);
  // Set again on every mount: under StrictMode the effects of a mount run
  // twice, and a flag that is only cleared would stay cleared.
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const sync = useSharingSyncState(bridge);
  const view = sync.rooms.find((room) => room.roomId === roomId);
  const uid = view?.uid ?? null;
  const names = view?.handoffs?.people ?? NO_NAMES;
  const member = view?.members.find((entry) => entry.uid === holderUid);
  const holder = member
    ? `${member.nickname}さん`
    : handoffMemberName(names, holderUid);
  const marked = pauseOfDay(view?.pauses, holderUid, dayKey) !== null;
  const live = view?.pauses?.live === true && view.handoffs?.source === "live";
  const route = view?.routes?.watched
    .get(holderUid)
    ?.find((entry) => entry.dayKey === dayKey);

  const places = React.useMemo(() => {
    void revision;
    return readPlaces(dayKey);
  }, [readPlaces, dayKey, revision]);
  const remaining = React.useMemo(() => {
    // Read again whenever the room or the items of this device change.
    void sync;
    void revision;
    return bridge.remainingOf(roomId, holderUid, dayKey);
  }, [bridge, roomId, holderUid, dayKey, sync, revision]);

  // The hall of each item of the day, as the lists name it.
  const hallOf = React.useMemo(() => {
    const halls = places?.halls ?? [];
    const byId = new Map((places?.items ?? []).map((item) => [item.id, item]));
    const known = new Map<string, { key: string; name: string }>();
    const none = { key: "", name: TAKEOVER_NO_HALL_TEXT };
    return (itemId: string): { key: string; name: string } => {
      const cached = known.get(itemId);
      if (cached) return cached;
      const item = byId.get(itemId);
      const hallId =
        item && places && halls.length > 0
          ? getHallIdForItem(item, places.mapData, halls, places.items)
          : null;
      const hall = halls.find((entry) => entry.id === hallId);
      const result = hall ? { key: hall.id, name: hall.name } : none;
      known.set(itemId, result);
      return result;
    };
  }, [places]);
  const choice = React.useMemo(
    (): TakeoverChoice | null =>
      remaining && uid !== null
        ? describeTakeoverChoice(remaining, uid, hallOf)
        : null,
    [remaining, uid, hallOf],
  );
  /** What a takeover leaves to the parties of an open offer (SHR-DEC-188). */
  const skipped = React.useMemo(
    (): ReadonlySet<string> =>
      new Set(
        remaining && uid !== null ? skippedForOffers(remaining, uid) : [],
      ),
    [remaining, uid],
  );

  /** Null until the user changes the choice: everything is chosen. */
  const [selected, setSelected] = React.useState<ReadonlySet<string> | null>(
    null,
  );
  const chosen = React.useMemo(
    () => (choice ? chosenTakeoverItems(choice, selected) : []),
    [choice, selected],
  );
  const chosenSet = React.useMemo(() => new Set(chosen), [chosen]);
  const [openHalls, setOpenHalls] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [wanted, setWanted] = React.useState<"list" | "map">("list");
  /** The step the user is at: the choice of the items, or of their order. */
  const [step, setStep] = React.useState<"choose" | "method">("choose");
  const [busy, setBusy] = React.useState(false);
  const [said, setSaid] = React.useState<string | null>(null);
  /** Not null: the items were taken, and the screen says so. */
  const [done, setDone] = React.useState<{
    taken: readonly HandoffDocument[];
    placed: boolean;
    part: boolean;
    /** An order was asked for, and the list is not in it. */
    unordered: boolean;
    /** The list before the takeover, where the takeover changed its order. */
    before: readonly string[] | null;
  } | null>(null);
  /**
   * What "元に戻す" depends on; null once it is offered no longer. `key`:
   * the list without the taken items, and the purchase states, as they are
   * after the takeover. `earlier`: the same from before the list was put
   * into its new order, until the screen has drawn the new order once.
   */
  const [undoKey, setUndoKey] = React.useState<{
    key: string;
    earlier: string | null;
  } | null>(null);

  const left = React.useMemo(
    () =>
      (remaining?.left ?? [])
        .map((itemId) => items.get(itemId))
        .filter((item): item is ShoppingItem => item !== undefined),
    [remaining, items],
  );
  const leftCells = React.useMemo(
    () =>
      places?.mapData ? takeoverMapCells(places.mapData, left).cells : null,
    [places, left],
  );
  const hasMap = !!leftCells && leftCells.size > 0;
  const mode = hasMap ? wanted : "list";
  // The order is asked for where the map can tell how far the chosen items
  // are; without a map they go to the end of their halls (SHR-DEC-208).
  const ordering =
    !!leftCells && chosen.some((itemId) => leftCells.has(itemId));
  const lastChangedItemId = React.useMemo(() => {
    void sync;
    void revision;
    return places
      ? bridge.lastPurchaseChangedItem(roomId, places.itemIds)
      : null;
  }, [bridge, roomId, places, sync, revision]);
  const lastChangedFocusKey = React.useMemo(() => {
    void revision;
    return lastChangedVisit?.(dayKey) ?? null;
  }, [lastChangedVisit, dayKey, revision]);

  const statusOf = React.useCallback(
    (itemId: string): string | null =>
      items.get(itemId)?.purchaseStatus ?? null,
    [items],
  );
  const routeItemIds = places?.itemIds;
  const currentUndoKey = React.useMemo(
    () =>
      done
        ? takeoverUndoKey(
            routeItemIds ?? [],
            done.taken.map((handoff) => handoff.itemId),
            statusOf,
          )
        : null,
    [done, routeItemIds, statusOf],
  );
  // The list or a purchase state changed after the takeover: "元に戻す" is
  // offered no longer (SHR-DEC-222).
  React.useEffect(() => {
    if (undoKey === null) return;
    if (currentUndoKey === undoKey.key) {
      if (undoKey.earlier !== null)
        setUndoKey({ key: undoKey.key, earlier: null });
    } else if (undoKey.earlier === null || currentUndoKey !== undoKey.earlier)
      setUndoKey(null);
  }, [undoKey, currentUndoKey]);
  // What the answer of the server is compared with: as of the last drawing.
  const latest = React.useRef({ routeItemIds, statusOf });
  latest.current = { routeItemIds, statusOf };

  // What was on the screen is replaced: the focus goes to the heading.
  const phase: "choose" | "method" | "done" = done
    ? "done"
    : step === "method" && ordering && places
      ? "method"
      : "choose";
  // Nothing is left to ask the order of (somebody was first with all of
  // it, or the choice is empty): the next choice starts at its first step.
  React.useEffect(() => {
    if (step === "method" && !ordering) setStep("choose");
  }, [step, ordering]);
  const first = React.useRef(true);
  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [phase]);

  const own = uid !== null && uid === holderUid;
  const blocked = own
    ? TAKEOVER_OWN_TEXT
    : !marked
      ? TAKEOVER_MARK_GONE_TEXT
      : !live
        ? TAKEOVER_OFFLINE_TEXT
        : !choice
          ? TAKEOVER_UNKNOWN_TEXT
          : choice.free.length === 0
            ? TAKEOVER_NOTHING_TEXT
            : null;
  const ready = blocked === null && chosen.length > 0;

  const press = (itemIds: readonly string[]): void => {
    if (busy || !choice) return;
    setSelected(toggleTakeoverItems(choice, selected, itemIds));
  };

  const confirm = (placement?: TakeoverPlacement): void => {
    if (busy || !ready) return;
    const before = [...(latest.current.routeItemIds ?? [])];
    setBusy(true);
    setSaid(null);
    void bridge.takeOver(roomId, holderUid, dayKey, chosen, placement).then(
      (outcome) => {
        if (!alive.current) return;
        setBusy(false);
        if (outcome.taken.length > 0) {
          const takenIds = outcome.taken.map((handoff) => handoff.itemId);
          const ordered = placement !== undefined && outcome.ordered;
          setDone({
            taken: outcome.taken,
            placed: outcome.placed,
            part: outcome.changed !== null,
            unordered: placement !== undefined && !outcome.ordered,
            before: ordered ? before : null,
          });
          // As the screen has it now: the list from before the takeover, or
          // already the list after it.
          const now = takeoverUndoKey(
            latest.current.routeItemIds ?? [],
            takenIds,
            latest.current.statusOf,
          );
          if (ordered) {
            // The list after the takeover: what it held, and what was taken,
            // in the order that was asked for.
            const there = new Set([...before, ...takenIds]);
            setUndoKey({
              key: takeoverUndoKey(
                placement.order.filter((itemId) => there.has(itemId)),
                takenIds,
                latest.current.statusOf,
              ),
              earlier: now,
            });
          } else setUndoKey({ key: now, earlier: null });
          return;
        }
        // Nothing was written: the list above shows what can be taken now.
        setSaid(
          outcome.changed?.paused === false
            ? TAKEOVER_MARK_GONE_TEXT
            : TAKEOVER_CHANGED_TEXT,
        );
      },
      (error: unknown) => {
        if (!alive.current) return;
        setBusy(false);
        setSaid(describeTakeoverFailure(error));
      },
    );
  };

  const undo = (): void => {
    if (busy || !done || undoKey === null) return;
    setBusy(true);
    setSaid(null);
    void bridge
      .giveBackTakeovers(
        roomId,
        done.taken.map((handoff) => handoff.handoffId),
        done.before ? { dayKey, order: done.before } : undefined,
      )
      .then(
        (outcome) => {
          if (!alive.current) return;
          setBusy(false);
          if (outcome.failed.length > 0) {
            const failed = new Set(outcome.failed);
            setDone({
              ...done,
              taken: done.taken.filter((handoff) =>
                failed.has(handoff.handoffId),
              ),
            });
            setSaid(takeoverReturnFailedText(outcome.failed.length));
            return;
          }
          setDone(null);
          setUndoKey(null);
          setSelected(null);
          setStep("choose");
          setSaid(takeoverUndoneText(outcome.returned.length));
        },
        (error: unknown) => {
          if (!alive.current) return;
          setBusy(false);
          setSaid(describeTakeoverFailure(error));
        },
      );
  };

  const rowText = (itemId: string): string => {
    const item = items.get(itemId);
    const label = bridge.handoffItemLabel(roomId, itemId);
    return item ? `${item.block}-${item.number} ${label}` : label;
  };

  const hallBlock = (hall: TakeoverHall): React.ReactNode => {
    const open = openHalls.has(hall.key);
    const label = takeoverHallLabel(
      hall.name,
      hall.free.length,
      hall.taken,
      hall.rows.filter((row) => skipped.has(row.itemId)).length,
    );
    const listId = `sharing-takeover-hall-${hall.key || "none"}`;
    return (
      <li
        key={hall.key}
        className="mb-2 rounded-lg border border-slate-300 p-2 dark:border-slate-600"
        data-testid="sharing-takeover-hall"
        data-hall-key={hall.key}
      >
        <div className="flex items-center gap-2">
          {hall.free.length > 0 ? (
            <GroupBox
              state={takeoverCheckState(hall.free, chosenSet)}
              label={label}
              onPress={() => press(hall.free)}
              testId="sharing-takeover-hall-box"
            />
          ) : (
            <span className="min-w-0 flex-1 font-bold">{label}</span>
          )}
          <button
            type="button"
            className={buttonClass}
            aria-expanded={open}
            aria-controls={listId}
            aria-label={takeoverHallToggleLabel(hall.name)}
            data-testid="sharing-takeover-hall-toggle"
            onClick={() =>
              setOpenHalls((current) => {
                const next = new Set(current);
                if (!next.delete(hall.key)) next.add(hall.key);
                return next;
              })
            }
          >
            <span aria-hidden="true">{open ? "▲" : "▼"}</span>
          </button>
        </div>
        {open && (
          <ul id={listId} className="m-0 mt-1 list-none p-0">
            {hall.rows.map((row) => (
              <li
                key={row.itemId}
                className="border-t border-slate-200 py-1 dark:border-slate-600"
                data-testid="sharing-takeover-item"
                data-item-id={row.itemId}
                data-item-state={row.state}
              >
                {row.state === "free" ? (
                  <label className="flex min-h-9 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5 flex-none"
                      checked={chosenSet.has(row.itemId)}
                      onChange={() => press([row.itemId])}
                    />
                    <span className="min-w-0 break-words">
                      {rowText(row.itemId)}
                    </span>
                  </label>
                ) : (
                  <p className="m-0 flex min-h-9 flex-wrap items-center gap-x-2 pl-7">
                    <span className="min-w-0 break-words">
                      {rowText(row.itemId)}
                    </span>
                    <span className="rounded border border-slate-500 px-1 text-xs">
                      {row.state === "taken"
                        ? takeoverTakenText(
                            handoffMemberName(names, row.takerUid),
                          )
                        : TAKEOVER_OFFERED_TEXT}
                    </span>
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const title = takeoverTitleText(holder, dayKey);
  return (
    <div
      ref={dialogRef}
      onKeyDown={onDialogKeyDown}
      className="fixed inset-0 z-[56] flex flex-col bg-white p-2 text-sm text-slate-900 dark:bg-slate-800 dark:text-slate-100 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="sharing-takeover-screen"
      data-takeover-mode={mode}
      data-takeover-phase={phase}
      data-holder-uid={holderUid}
    >
      <div className="mb-1 flex shrink-0 items-start justify-between gap-2">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="m-0 text-base font-bold outline-none"
        >
          {title}
        </h2>
        <button
          type="button"
          className={buttonClass}
          onClick={onClose}
          data-testid="sharing-takeover-close"
        >
          {TAKEOVER_CLOSE_LABEL}
        </button>
      </div>
      {done ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
          <p className="m-0" data-testid="sharing-takeover-result">
            {(done.placed ? takeoverDoneText : takeoverDoneLaterText)(
              holder,
              done.taken.length,
            )}
          </p>
          {done.part && (
            <p className="m-0" data-testid="sharing-takeover-part">
              {TAKEOVER_PART_TEXT}
            </p>
          )}
          {done.unordered && (
            <p className="m-0" data-testid="sharing-takeover-unordered">
              {TAKEOVER_ORDER_LATER_TEXT}
            </p>
          )}
          {said !== null && (
            <p className="m-0 font-bold" data-testid="sharing-takeover-said">
              {said}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {undoKey !== null && (
              // Not `disabled` while it runs: a disabled button gives up the
              // keyboard focus. A second press is ignored.
              <button
                type="button"
                className={`${buttonClass} ${busy || !live ? offClass : ""}`}
                aria-disabled={busy || !live}
                onClick={() => {
                  if (live) undo();
                }}
                data-testid="sharing-takeover-undo"
              >
                {TAKEOVER_UNDO_LABEL}
              </button>
            )}
            <button
              type="button"
              className={primaryButtonClass}
              onClick={onClose}
              data-testid="sharing-takeover-finish"
            >
              {TAKEOVER_CLOSE_LABEL}
            </button>
          </div>
          {undoKey !== null && (
            <p className="m-0 text-xs" data-testid="sharing-takeover-undo-note">
              {live ? TAKEOVER_UNDO_NOTE_TEXT : TAKEOVER_OFFLINE_TEXT}
            </p>
          )}
        </div>
      ) : phase === "method" && places ? (
        <>
          {blocked !== null && (
            <p
              className="m-0 mb-1 shrink-0 font-bold"
              data-testid="sharing-takeover-blocked"
            >
              {blocked}
            </p>
          )}
          {said !== null && (
            <p
              className="m-0 mb-1 shrink-0 font-bold"
              data-testid="sharing-takeover-said"
            >
              {said}
            </p>
          )}
          <React.Suspense fallback={null}>
            <SharingTakeoverMethod
              places={places}
              items={items}
              chosen={chosen}
              rowText={rowText}
              hallOf={hallOf}
              lastChangedItemId={lastChangedItemId}
              lastChangedFocusKey={lastChangedFocusKey}
              laterPhases={laterPhases}
              compact={compact}
              busy={busy}
              ready={ready}
              onBack={() => {
                setStep("choose");
                setSaid(null);
              }}
              onConfirm={confirm}
              startCalculator={startCalculator}
            />
          </React.Suspense>
        </>
      ) : (
        <>
          <p className="m-0 shrink-0 text-xs">{TAKEOVER_LEAD_TEXT}</p>
          <p
            className="m-0 mt-1 shrink-0 text-xs"
            data-testid="sharing-takeover-times"
          >
            {takeoverTimesText(
              holder,
              memberTimeText(route?.updatedAt),
              memberTimeText(member?.lastSeenAt),
            )}
            <br />
            <strong className="font-bold">注意：</strong>
            {TAKEOVER_CAUTION_TEXT}
          </p>
          {hasMap && (
            <div className="mt-1 flex shrink-0 flex-wrap gap-1">
              {(["list", "map"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={buttonClass}
                  aria-pressed={mode === value}
                  data-takeover-switch={value}
                  onClick={() => setWanted(value)}
                >
                  {mode === value ? "✓ " : ""}
                  {value === "map"
                    ? TAKEOVER_BY_MAP_LABEL
                    : TAKEOVER_BY_LIST_LABEL}
                </button>
              ))}
            </div>
          )}
          {blocked !== null && (
            <p
              className="m-0 mt-1 shrink-0 font-bold"
              data-testid="sharing-takeover-blocked"
            >
              {blocked}
            </p>
          )}
          {said !== null && (
            <p
              className="m-0 mt-1 shrink-0 font-bold"
              data-testid="sharing-takeover-said"
            >
              {said}
            </p>
          )}
          {choice && mode === "map" && places ? (
            <div className="mt-1 flex min-h-0 flex-1 flex-col">
              <React.Suspense fallback={null}>
                <SharingTakeoverMap
                  places={places}
                  items={left}
                  free={new Set(choice.free)}
                  chosen={chosen}
                  enabled={!busy}
                  onToggle={press}
                />
              </React.Suspense>
            </div>
          ) : (
            <div
              className="mt-1 min-h-0 flex-1 overflow-y-auto"
              data-testid="sharing-takeover-list"
            >
              {choice && skipped.size > 0 && (
                <p
                  className="m-0 mb-2 px-2 text-xs"
                  data-testid="sharing-takeover-skipped"
                >
                  {takeoverSkippedText(skipped.size)}
                </p>
              )}
              {choice && choice.free.length > 0 && (
                <div className="mb-2 flex items-center px-2">
                  <GroupBox
                    state={takeoverCheckState(choice.free, chosenSet)}
                    label={takeoverAllLabel(choice.free.length)}
                    onPress={() => press(choice.free)}
                    testId="sharing-takeover-all"
                  />
                </div>
              )}
              {choice && (
                <ul className="m-0 list-none p-0">
                  {choice.halls.map(hallBlock)}
                </ul>
              )}
            </div>
          )}
          <div
            className={`mt-1 flex shrink-0 items-center gap-2 border-t border-slate-300 pt-2 dark:border-slate-600 ${
              compact ? "flex-col items-stretch" : "justify-end"
            }`}
          >
            <span data-testid="sharing-takeover-count">
              {takeoverSelectedText(chosen.length)}
            </span>
            {/* Not `disabled`: a disabled button gives up the keyboard
                focus, and cannot say why it does nothing. */}
            <button
              type="button"
              className={`${primaryButtonClass} ${ready && !busy ? "" : offClass}`}
              aria-disabled={!ready || busy}
              onClick={() => {
                if (!ordering) confirm();
                else if (ready && !busy) {
                  setStep("method");
                  setSaid(null);
                }
              }}
              data-testid={
                ordering ? "sharing-takeover-next" : "sharing-takeover-confirm"
              }
            >
              {(ordering ? takeoverNextLabel : takeoverConfirmLabel)(
                chosen.length,
              )}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

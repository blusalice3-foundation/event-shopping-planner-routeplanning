import React from "react";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import { useModalDialogBehavior } from "../../../hooks/useModalDialogBehavior";
import type { ShoppingItem } from "../../../types/item";
import { getHallIdForItem } from "../../../utils/hallGrouping";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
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
  takeoverReturnFailedText,
  takeoverSelectedText,
  takeoverTakenText,
  takeoverTimesText,
  takeoverTitleText,
  takeoverUndoneText,
} from "../domain/takeoverTexts";
import { useSharingSyncState } from "../hooks/useSharingBridgeState";
import { buttonClass, primaryButtonClass } from "./sharingUi";
import { takeoverMapCells } from "./takeoverMapCells";

const SharingTakeoverMap = React.lazy(() => import("./SharingTakeoverMap"));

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
  /** The width of a phone. */
  compact: boolean;
  fallbackFocusRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  bridge?: SharingBridge;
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
 * and takes them. The taken items come into this device's execute list at the
 * end of their halls. Right after, "元に戻す" gives them back (SHR-DEC-222).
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
  compact,
  fallbackFocusRef,
  onClose,
  bridge = sharingBridge,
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
  const [busy, setBusy] = React.useState(false);
  const [said, setSaid] = React.useState<string | null>(null);
  /** Not null: the items were taken, and the screen says so. */
  const [done, setDone] = React.useState<{
    taken: readonly HandoffDocument[];
    placed: boolean;
    part: boolean;
  } | null>(null);
  /** What "元に戻す" depends on; null once it is offered no longer. */
  const [undoKey, setUndoKey] = React.useState<string | null>(null);

  const left = React.useMemo(
    () =>
      (remaining?.left ?? [])
        .map((itemId) => items.get(itemId))
        .filter((item): item is ShoppingItem => item !== undefined),
    [remaining, items],
  );
  const hasMap = React.useMemo(
    () =>
      !!places?.mapData &&
      left.length > 0 &&
      takeoverMapCells(places.mapData, left).cells.size > 0,
    [places, left],
  );
  const mode = hasMap ? wanted : "list";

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
    if (undoKey !== null && currentUndoKey !== undoKey) setUndoKey(null);
  }, [undoKey, currentUndoKey]);
  // What the answer of the server is compared with: as of the last drawing.
  const latest = React.useRef({ routeItemIds, statusOf });
  latest.current = { routeItemIds, statusOf };

  // What was on the screen is replaced: the focus goes to the heading.
  const shownDone = done !== null;
  const first = React.useRef(true);
  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [shownDone]);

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

  const confirm = (): void => {
    if (busy || !ready) return;
    setBusy(true);
    setSaid(null);
    void bridge.takeOver(roomId, holderUid, dayKey, chosen).then(
      (outcome) => {
        if (!alive.current) return;
        setBusy(false);
        if (outcome.taken.length > 0) {
          setDone({
            taken: outcome.taken,
            placed: outcome.placed,
            part: outcome.changed !== null,
          });
          setUndoKey(
            takeoverUndoKey(
              latest.current.routeItemIds ?? [],
              outcome.taken.map((handoff) => handoff.itemId),
              latest.current.statusOf,
            ),
          );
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
    const label = takeoverHallLabel(hall.name, hall.free.length, hall.taken);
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
      data-takeover-phase={done ? "done" : "choose"}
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
              onClick={confirm}
              data-testid="sharing-takeover-confirm"
            >
              {takeoverConfirmLabel(chosen.length)}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

import React from "react";
import type { ExternalRoutePort } from "../../../app/ports/ExternalRoutePort";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import { useModalDialogBehavior } from "../../../hooks/useModalDialogBehavior";
import type { ShoppingItem } from "../../../types/item";
import {
  PLACE_ABSENT_TEXT,
  PLACE_BY_LIST_LABEL,
  PLACE_BY_MAP_LABEL,
  PLACE_CONFIRM_LABEL,
  PLACE_DOWN_LABEL,
  PLACE_FAILED_TEXT,
  PLACE_HELP_LABEL,
  PLACE_HERE_NOTE_TEXT,
  PLACE_HERE_TEXT,
  PLACE_ITEMS_TITLE,
  PLACE_JOINED_MARK_TEXT,
  PLACE_LATER_TEXT,
  PLACE_LEAD_TEXT,
  PLACE_LIST_HINT_TEXT,
  PLACE_MARKS_NOTE_TEXT,
  PLACE_NO_SLOT_TEXT,
  PLACE_NOTHING_TEXT,
  PLACE_OTHER_GROUP_NOTE_TEXT,
  PLACE_OTHER_GROUP_TEXT,
  PLACE_RECEIVED_MARK,
  PLACE_REFUSED_TEXT,
  PLACE_ROUTE_TITLE,
  PLACE_SLOT_NOW_TEXT,
  PLACE_SLOT_TEXT,
  PLACE_TITLE,
  PLACE_UP_LABEL,
  placeDoneText,
  placeItemToggleLabel,
  placeJoinedText,
  placeNamesToggleLabel,
  placeSameText,
} from "../domain/handoffTexts";
import {
  describePlace,
  firstShownRow,
  type PlaceModel,
  type PlaceSlot,
} from "../domain/placeSlots";
import { buttonClass, primaryButtonClass } from "./sharingUi";

const SharingPlaceMap = React.lazy(() => import("./SharingPlaceMap"));

export interface SharingPlaceScreenProps {
  eventName: string;
  /** The received items, in the order they were asked for. */
  itemIds: readonly string[];
  items: ReadonlyMap<string, ShoppingItem>;
  labelOf: (itemId: string) => string;
  readPlaces: (day: string) => ExternalRoutePlaces | null;
  revision: unknown;
  changeRouteItems: ExternalRoutePort["changeRouteItems"];
  /**
   * Of the given items, the one whose purchase record the account changed
   * last; null when it changed none of them.
   */
  lastChangedItem: (itemIds: readonly string[]) => string | null;
  lastChangedVisit: (day: string) => string | null;
  /**
   * The narrow screen (SHR-DEC-113): in the list of the visits, the names of
   * the circles and items and the explanations are folded away, and shown
   * in full on a press. The spaces are always shown in full.
   */
  compact: boolean;
  fallbackFocusRef: { readonly current: HTMLElement | null };
  onClose: () => void;
}

/** The small button that opens what the narrow screen folds away. */
const toggleClass =
  "shrink-0 rounded border border-slate-400 bg-transparent px-1 text-xs leading-5 text-slate-700 dark:border-slate-500 dark:text-slate-200";

/** How far the pointer moves before a press on the handle is a drag. */
const DRAG_START_PX = 6;
/** Near the edge of the list a drag scrolls it. */
const DRAG_SCROLL_EDGE_PX = 36;
const DRAG_SCROLL_STEP_PX = 14;
/**
 * A button that cannot be pressed now looks so. These stay in the order of
 * the keyboard (`aria-disabled`, not `disabled`), which the shared classes
 * do not dim.
 */
const offClass = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

const stateText = (model: PlaceModel | null): string | null => {
  if (!model || model.state === "absent") return PLACE_ABSENT_TEXT;
  if (model.state === "joined")
    return placeJoinedText(model.rows[model.joinedRow ?? 0]?.space ?? "");
  return model.slots.length === 0 ? PLACE_NO_SLOT_TEXT : null;
};

/**
 * The list of the visits of the day on the left, the received items on the
 * right (design 19.5): an item is dragged to the place it is to be visited
 * at, or the place is chosen with "上へ" and "下へ" and confirmed.
 */
function PlaceList({
  model,
  items,
  hereRow,
  selectedLabel,
  pending,
  onPending,
  onConfirm,
  busy,
  chooser,
  dragLabel,
  compact,
}: {
  model: PlaceModel;
  items: ReadonlyMap<string, ShoppingItem>;
  hereRow: number;
  selectedLabel: string;
  pending: number | null;
  onPending: (slot: number | null) => void;
  onConfirm: (slot: number) => void;
  busy: boolean;
  /** Draws the received items; `handle` starts a drag of one of them. */
  chooser: (
    handle: (itemId: string) => React.HTMLAttributes<HTMLElement>,
  ) => React.ReactNode;
  dragLabel: (itemId: string) => string;
  compact: boolean;
}) {
  const listRef = React.useRef<HTMLOListElement>(null);
  /** The narrow screen: the rows whose names are shown, and the help. */
  const [named, setNamed] = React.useState<ReadonlySet<string>>(new Set());
  const [help, setHelp] = React.useState(false);
  const toggleNamed = (key: string): void =>
    setNamed((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const pendingRef = React.useRef(pending);
  pendingRef.current = pending;
  const slotsRef = React.useRef(model.slots);
  slotsRef.current = model.slots;
  const drag = React.useRef<{
    itemId: string;
    x: number;
    y: number;
    active: boolean;
  } | null>(null);
  const [ghost, setGhost] = React.useState<{
    x: number;
    y: number;
    label: string;
  } | null>(null);
  const free = model.state === "free" && model.slots.length > 0;
  const shown = pending ?? model.current;

  // The visit the user last was at is shown first, in the middle.
  const rowCount = model.rows.length;
  React.useEffect(() => {
    listRef.current
      ?.querySelector(`[data-place-row="${hereRow}"]`)
      ?.scrollIntoView?.({ block: "center" });
    // Once for a list: a change of the list keeps what is on the screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowCount === 0]);
  // A place chosen with the buttons is brought into view.
  React.useEffect(() => {
    if (pending === null) return;
    listRef.current
      ?.querySelector(`[data-place-slot="${pending}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [pending]);

  const slotAt = (x: number, y: number): number | null => {
    const under = document.elementFromPoint(x, y);
    const slot = under?.closest<HTMLElement>("[data-place-slot]");
    if (slot && listRef.current?.contains(slot))
      return Number(slot.dataset.placeSlot);
    const row = under?.closest<HTMLElement>("[data-place-row]");
    if (!row || !listRef.current?.contains(row)) return null;
    const index = Number(row.dataset.placeRow);
    const box = row.getBoundingClientRect();
    const want = y < box.top + box.height / 2 ? index : index + 1;
    const found = slotsRef.current.findIndex((s) => s.beforeRow === want);
    return found >= 0 ? found : null;
  };
  const endDrag = (): void => {
    drag.current = null;
    setGhost(null);
  };
  const handle = (itemId: string): React.HTMLAttributes<HTMLElement> => ({
    onPointerDown: (event) => {
      if (busy || (event.pointerType === "mouse" && event.button !== 0)) return;
      drag.current = {
        itemId,
        x: event.clientX,
        y: event.clientY,
        active: false,
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event) => {
      const state = drag.current;
      if (!state || state.itemId !== itemId) return;
      if (
        !state.active &&
        Math.hypot(event.clientX - state.x, event.clientY - state.y) <
          DRAG_START_PX
      )
        return;
      state.active = true;
      setGhost({
        x: event.clientX,
        y: event.clientY,
        label: dragLabel(itemId),
      });
      const list = listRef.current?.parentElement;
      if (list) {
        const box = list.getBoundingClientRect();
        if (event.clientY < box.top + DRAG_SCROLL_EDGE_PX)
          list.scrollTop -= DRAG_SCROLL_STEP_PX;
        else if (event.clientY > box.bottom - DRAG_SCROLL_EDGE_PX)
          list.scrollTop += DRAG_SCROLL_STEP_PX;
      }
      const slot = slotAt(event.clientX, event.clientY);
      if (slot !== null) onPending(slot);
    },
    onPointerUp: () => {
      const state = drag.current;
      endDrag();
      if (state?.active && pendingRef.current !== null)
        onConfirm(pendingRef.current);
    },
    onPointerCancel: endDrag,
  });

  /**
   * A press on a row chooses the place next to it (SHR-DEC-155): in front
   * of the row on its upper half, after it on its lower half, as a drag
   * over the row does. Nothing where the item cannot go.
   */
  const pressRow = (
    index: number,
    event: React.MouseEvent<HTMLLIElement>,
  ): void => {
    if (!free || busy) return;
    if ((event.target as HTMLElement).closest("button")) return;
    const box = event.currentTarget.getBoundingClientRect();
    const want = event.clientY < box.top + box.height / 2 ? index : index + 1;
    const found = model.slots.findIndex((slot) => slot.beforeRow === want);
    if (found >= 0) onPending(found);
  };
  const move = (step: number): void => {
    if (!free || busy) return;
    const from = pending ?? model.current ?? (step > 0 ? -1 : 0);
    onPending(Math.min(model.slots.length - 1, Math.max(0, from + step)));
  };
  // The numbers of the execute list and of the map count the received item
  // as a visit where it is now (SHR-DEC-154): so do the numbers here.
  const nowBefore =
    model.current === null
      ? null
      : (model.slots[model.current]?.beforeRow ?? null);
  const numberOf = (index: number): number =>
    index + 1 + (nowBefore !== null && index >= nowBefore ? 1 : 0);
  const slotMark = (index: number): React.ReactNode => {
    const slot: PlaceSlot | undefined = model.slots[index];
    if (!slot) return null;
    const chosen = shown === index;
    const now = model.current === index;
    const nowNumber = now && nowBefore !== null && (
      <span className="font-mono">{nowBefore + 1}. </span>
    );
    return (
      <li
        key={`slot-${index}`}
        data-place-slot={index}
        data-place-chosen={chosen || undefined}
        data-place-current={model.current === index || undefined}
        className={
          chosen
            ? "my-0.5 rounded border-2 border-purple-700 bg-purple-50 px-1 py-0.5 text-xs font-bold text-purple-900 dark:bg-purple-950 dark:text-purple-100"
            : "my-0.5 h-6 cursor-pointer rounded border border-dashed border-slate-400 px-1 text-xs text-slate-500 dark:text-slate-400"
        }
        onClick={() => {
          if (!busy) onPending(index);
        }}
      >
        {/* Where the item is now, while another place is looked at. */}
        {!chosen && now && (
          <>
            {nowNumber}
            {PLACE_SLOT_NOW_TEXT}
          </>
        )}
        {chosen && (
          <>
            ▶ {nowNumber}
            {pending === null || pending === model.current
              ? PLACE_SLOT_NOW_TEXT
              : PLACE_SLOT_TEXT}
            <span className={compact ? "sr-only" : undefined}>
              ：{selectedLabel}
            </span>
          </>
        )}
      </li>
    );
  };

  const notes = (
    <>
      <p className="m-0 text-xs">{PLACE_LIST_HINT_TEXT}</p>
      <p className="m-0 mt-1 text-xs">{PLACE_OTHER_GROUP_NOTE_TEXT}</p>
      <p className="m-0 mt-1 text-xs">{PLACE_HERE_NOTE_TEXT}</p>
    </>
  );
  return (
    <div
      className={`grid min-h-0 flex-1 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2 ${
        compact && help ? "grid-rows-[minmax(0,1fr)_auto]" : ""
      }`}
    >
      <section
        className="flex min-h-0 flex-col"
        aria-label={PLACE_ROUTE_TITLE}
        data-testid="sharing-place-route"
      >
        <h3 className="m-0 shrink-0 text-xs font-bold">{PLACE_ROUTE_TITLE}</h3>
        <div className="min-h-0 flex-1 overflow-y-auto rounded border border-slate-300 p-1 dark:border-slate-600">
          <ol ref={listRef} className="m-0 list-none p-0">
            {model.rows.flatMap((row, index) => {
              const at = free
                ? model.slots.findIndex((slot) => slot.beforeRow === index)
                : -1;
              const names = row.itemIds
                .map((id) => items.get(id)?.circle ?? "")
                .filter((name) => name !== "");
              const other = !row.allowed && model.state === "free";
              const shown = named.has(row.key);
              return [
                at >= 0 ? slotMark(at) : null,
                <li
                  key={row.key}
                  data-place-row={index}
                  data-place-allowed={row.allowed}
                  className={`rounded px-1 py-0.5 text-xs ${
                    row.allowed
                      ? `bg-slate-100 dark:bg-slate-700 ${free ? "cursor-pointer" : ""}`
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                  onClick={(event) => pressRow(index, event)}
                >
                  <span className="font-mono">{numberOf(index)}.</span>{" "}
                  <span className="font-bold">{row.space}</span>{" "}
                  {!compact && (
                    <span>
                      {names.slice(0, 2).join("、")}
                      {names.length > 2 ? `・ほか${names.length - 2}件` : ""}
                    </span>
                  )}
                  {index === hereRow && (
                    <span
                      className="ml-1 rounded border border-orange-700 bg-orange-100 px-1 font-bold text-orange-900"
                      data-testid="sharing-place-here"
                    >
                      📍
                      <span className={compact ? "sr-only" : undefined}>
                        {PLACE_HERE_TEXT}
                      </span>
                    </span>
                  )}
                  {model.joinedRow === index && (
                    <span className="ml-1 rounded border border-purple-700 px-1 font-bold">
                      {PLACE_JOINED_MARK_TEXT}
                    </span>
                  )}
                  {other &&
                    (compact ? (
                      <span className="ml-1 font-bold">
                        <span aria-hidden="true">✕</span>
                        <span className="sr-only">
                          {PLACE_OTHER_GROUP_TEXT}
                        </span>
                      </span>
                    ) : (
                      <span className="ml-1">（{PLACE_OTHER_GROUP_TEXT}）</span>
                    ))}
                  {compact && (
                    <button
                      type="button"
                      className={`${toggleClass} float-right`}
                      aria-expanded={shown}
                      aria-label={placeNamesToggleLabel(row.space)}
                      data-place-names={index}
                      onClick={() => toggleNamed(row.key)}
                    >
                      ⓘ
                    </button>
                  )}
                  {compact && shown && (
                    <span
                      className="block break-words font-normal"
                      data-testid="sharing-place-names"
                    >
                      {names.join("、")}
                      {other ? `（${PLACE_OTHER_GROUP_TEXT}）` : ""}
                    </span>
                  )}
                </li>,
              ];
            })}
            {free &&
              slotMark(
                model.slots.findIndex(
                  (slot) => slot.beforeRow === model.rows.length,
                ),
              )}
          </ol>
        </div>
      </section>
      <section
        className="flex min-h-0 flex-col"
        aria-label={PLACE_ITEMS_TITLE}
        data-testid="sharing-place-items"
      >
        <h3 className="m-0 shrink-0 text-xs font-bold">{PLACE_ITEMS_TITLE}</h3>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {chooser(handle)}
          <div className="mt-2 flex flex-wrap gap-1">
            <button
              type="button"
              className={`${buttonClass} ${offClass}`}
              aria-disabled={!free || busy}
              data-place-action="up"
              onClick={() => move(-1)}
            >
              {PLACE_UP_LABEL}
            </button>
            <button
              type="button"
              className={`${buttonClass} ${offClass}`}
              aria-disabled={!free || busy}
              data-place-action="down"
              onClick={() => move(1)}
            >
              {PLACE_DOWN_LABEL}
            </button>
            <button
              type="button"
              className={`${primaryButtonClass} ${offClass}`}
              aria-disabled={!free || busy || pending === null}
              data-place-action="confirm"
              onClick={() => {
                if (free && !busy && pending !== null) onConfirm(pending);
              }}
            >
              {PLACE_CONFIRM_LABEL}
            </button>
            {compact && (
              <button
                type="button"
                className={buttonClass}
                aria-expanded={help}
                data-place-action="help"
                onClick={() => setHelp((before) => !before)}
              >
                {PLACE_HELP_LABEL}
              </button>
            )}
          </div>
          {!compact && <div className="mt-2">{notes}</div>}
        </div>
      </section>
      {compact && help && (
        <div
          className="col-span-2 max-h-[35dvh] overflow-y-auto rounded border border-slate-300 p-1 dark:border-slate-600"
          data-testid="sharing-place-help"
        >
          {notes}
          <p className="m-0 mt-1 text-xs">{PLACE_MARKS_NOTE_TEXT}</p>
        </div>
      )}
      {ghost && (
        // Where the tag is comes from the attributes, as for the other dragged
        // tags of the app: the CSP allows no style attribute.
        <div
          aria-hidden="true"
          data-testid="sharing-place-ghost"
          data-layout-left={`${ghost.x}px`}
          data-layout-top={`${ghost.y - 8}px`}
          className="esp-layout-left esp-layout-top pointer-events-none fixed z-[57] max-w-[60vw] -translate-x-1/2 -translate-y-full truncate rounded border-2 border-purple-700 bg-white px-2 py-1 text-xs font-bold text-purple-900 shadow-lg"
        >
          {ghost.label}
        </div>
      )}
    </div>
  );
}

/**
 * The screen that decides where received items are visited (SHR-HAND-007,
 * SHR-HAND-008): on the map of the day where it has one, with the way the
 * smart insertion of the map chooses a place, or in the list of the visits.
 * An item that is not placed here stays where the handoff put it.
 */
const SharingPlaceScreen: React.FC<SharingPlaceScreenProps> = ({
  eventName,
  itemIds,
  items,
  labelOf,
  readPlaces,
  revision,
  changeRouteItems,
  lastChangedItem,
  lastChangedVisit,
  compact,
  fallbackFocusRef,
  onClose,
}) => {
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const { dialogRef, onDialogKeyDown } = useModalDialogBehavior({
    isOpen: true,
    onEscape: onClose,
    initialFocusRef: headingRef,
    fallbackFocusRef,
  });
  const known = itemIds.filter((id) => items.has(id));
  const [chosen, setChosen] = React.useState<string | null>(null);
  const selected = chosen !== null && known.includes(chosen) ? chosen : null;
  const current = selected ?? known[0] ?? null;
  const item = current === null ? undefined : items.get(current);
  const day = item?.eventDate ?? null;
  const places = React.useMemo(
    () => (day === null ? null : readPlaces(day)),
    // `revision` stands for what `readPlaces` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [day, readPlaces, revision],
  );
  const model = React.useMemo(
    () =>
      places && current !== null
        ? describePlace(places.visits, places.keys, current)
        : null,
    [places, current],
  );
  const hasMap = !!places?.mapData;
  const [wanted, setWanted] = React.useState<"map" | "list" | null>(null);
  const mode = hasMap ? (wanted ?? "map") : "list";
  const [pending, setPending] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const alive = React.useRef(true);
  // Set again on every mount: under StrictMode the effects of a mount run
  // twice, and a flag that is only cleared would stay cleared.
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // A place chosen for one item, or in a list that has changed since, is
  // not a place of the next.
  const slotsKey = JSON.stringify([current, model?.slots]);
  React.useEffect(() => setPending(null), [slotsKey]);

  const place = (
    referenceItemId: string,
    position: "before" | "after",
  ): void => {
    if (busy || current === null || day === null) return;
    const label = labelOf(current);
    setBusy(true);
    setMessage(null);
    void changeRouteItems(eventName, day, [
      { kind: "place", itemId: current, referenceItemId, position },
    ])
      .then(
        ([outcome]) =>
          outcome === "moved"
            ? placeDoneText(label)
            : outcome === "unchanged"
              ? placeSameText(label)
              : outcome === "later"
                ? PLACE_LATER_TEXT
                : PLACE_REFUSED_TEXT,
        () => PLACE_FAILED_TEXT,
      )
      .then((text) => {
        if (!alive.current) return;
        setBusy(false);
        setPending(null);
        setMessage(text);
      });
  };

  const hereRow = model
    ? firstShownRow(
        model.rows,
        lastChangedItem(model.rows.flatMap((row) => row.itemIds)),
        day === null ? null : lastChangedVisit(day),
        (id) => items.get(id)?.purchaseStatus === "None",
      )
    : 0;
  const state = stateText(model);
  /** The narrow list: the received items whose names are shown. */
  const [labelled, setLabelled] = React.useState<ReadonlySet<string>>(
    new Set(),
  );
  const chooser = (
    handle?: (itemId: string) => React.HTMLAttributes<HTMLElement>,
    folded = false,
  ): React.ReactNode => (
    <ul className="m-0 list-none p-0" data-testid="sharing-place-chooser">
      {known.map((id) => {
        const on = id === current;
        const entry = items.get(id)!;
        const space = `${entry.block}-${entry.number}`;
        const shown = labelled.has(id);
        return (
          <li
            key={id}
            className={`mb-1 flex flex-wrap items-stretch rounded border-2 ${
              on
                ? "border-purple-700 bg-purple-50 dark:bg-purple-950"
                : "border-slate-300 dark:border-slate-600"
            }`}
            data-place-item={id}
          >
            {handle && (
              <span
                {...(on || !busy ? handle(id) : {})}
                onPointerDownCapture={() => setChosen(id)}
                aria-hidden="true"
                data-testid="sharing-place-handle"
                className="flex cursor-grab touch-none select-none items-center px-1 text-base text-slate-600 dark:text-slate-300"
              >
                ≡
              </span>
            )}
            <button
              type="button"
              aria-pressed={on}
              className="min-w-0 flex-1 bg-transparent px-1 py-1 text-left text-xs"
              onClick={() => setChosen(id)}
            >
              <span className="mr-1 rounded border border-purple-700 px-0.5 font-bold">
                {PLACE_RECEIVED_MARK}
              </span>
              <span className="font-bold">{space}</span>{" "}
              <span className={folded ? "sr-only" : undefined}>
                {labelOf(id)}
              </span>
              {known.length > 1 && (
                <span className="sr-only">{on ? "（選択中）" : ""}</span>
              )}
            </button>
            {folded && (
              <button
                type="button"
                className={`${toggleClass} m-1 self-center`}
                aria-expanded={shown}
                aria-label={placeItemToggleLabel(space)}
                data-place-label={id}
                onClick={() =>
                  setLabelled((before) => {
                    const next = new Set(before);
                    if (!next.delete(id)) next.add(id);
                    return next;
                  })
                }
              >
                ⓘ
              </button>
            )}
            {folded && shown && (
              <span
                className="block w-full break-words px-1 pb-1 text-xs"
                data-testid="sharing-place-item-label"
              >
                {labelOf(id)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div
      ref={dialogRef}
      onKeyDown={onDialogKeyDown}
      className="fixed inset-0 z-[56] flex flex-col bg-white p-2 text-sm text-slate-900 dark:bg-slate-800 dark:text-slate-100 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={PLACE_TITLE}
      data-testid="sharing-place-screen"
      data-place-mode={mode}
      data-place-state={model?.state ?? "absent"}
    >
      <div className="mb-1 flex shrink-0 items-start justify-between gap-2">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="m-0 text-base font-bold outline-none"
        >
          {PLACE_TITLE}
        </h2>
        <button
          type="button"
          className={buttonClass}
          onClick={onClose}
          data-testid="sharing-place-close"
        >
          閉じる
        </button>
      </div>
      <p className="m-0 shrink-0 text-xs">{PLACE_LEAD_TEXT}</p>
      {hasMap && (
        <div className="mt-1 flex shrink-0 flex-wrap gap-1">
          {(["map", "list"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={buttonClass}
              aria-pressed={mode === value}
              data-place-switch={value}
              onClick={() => setWanted(value)}
            >
              {mode === value ? "✓ " : ""}
              {value === "map" ? PLACE_BY_MAP_LABEL : PLACE_BY_LIST_LABEL}
            </button>
          ))}
        </div>
      )}
      {state !== null && known.length > 0 && (
        <p className="m-0 mt-1 shrink-0" data-testid="sharing-place-state">
          {state}
        </p>
      )}
      {known.length === 0 || !model || !places ? (
        <p className="m-0 mt-2" data-testid="sharing-place-nothing">
          {known.length === 0 ? PLACE_NOTHING_TEXT : PLACE_LATER_TEXT}
        </p>
      ) : mode === "list" ? (
        <div className="mt-1 flex min-h-0 flex-1 flex-col">
          <PlaceList
            model={model}
            items={items}
            hereRow={hereRow}
            selectedLabel={labelOf(current!)}
            pending={pending}
            onPending={setPending}
            onConfirm={(slot) => {
              const target = model.slots[slot];
              if (target) place(target.referenceItemId, target.position);
            }}
            busy={busy}
            chooser={(handle) => chooser(handle, compact)}
            dragLabel={labelOf}
            compact={compact}
          />
        </div>
      ) : (
        <div className="mt-1 flex min-h-0 flex-1 flex-col">
          <div className="max-h-24 shrink-0 overflow-y-auto">{chooser()}</div>
          <React.Suspense fallback={null}>
            <SharingPlaceMap
              places={places}
              itemId={current!}
              hereItemId={model.rows[hereRow]?.itemIds[0] ?? null}
              enabled={model.state === "free" && !busy}
              onPick={(anchorItemId, position) => {
                // In front of or after the whole visit the pressed number
                // or line belongs to.
                const row = model.rows.find((entry) =>
                  entry.itemIds.includes(anchorItemId),
                );
                place(
                  (position === "before"
                    ? row?.itemIds[0]
                    : row?.itemIds[row.itemIds.length - 1]) ?? anchorItemId,
                  position,
                );
              }}
            />
          </React.Suspense>
        </div>
      )}
      {/* Below the map and the list: what is said never moves them. */}
      {message !== null && (
        <p
          className="m-0 mt-1 shrink-0 font-bold"
          data-testid="sharing-place-message"
        >
          {message}
        </p>
      )}
    </div>
  );
};

export default SharingPlaceScreen;

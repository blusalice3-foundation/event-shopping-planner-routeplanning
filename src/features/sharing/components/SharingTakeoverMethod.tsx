import React from "react";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import type { ShoppingItem } from "../../../types/item";
import { purchaseStateSettlesItem } from "../domain/handoffs";
import { buildWalkGrid, type WalkCell } from "../domain/takeoverDistances";
import {
  describeTakeoverShifts,
  takeoverOrderItemIds,
  takeoverTagsOf,
  type TakeoverLaterPhases,
  type TakeoverMethod,
  type TakeoverOrderCalculator,
  type TakeoverOrderPlan,
} from "../domain/takeoverOrder";
import {
  arrangeTakeoverGroups,
  buildTakeoverOrderInput,
  describeTakeoverGroups,
  estimateTakeoverStart,
  moveTakeoverGroup,
  takeoverPhaseOf,
  takeoverTurnVisits,
  takeoverTurnsBefore,
  type TakeoverStart,
} from "../domain/takeoverPlan";
import type { TakeoverPlacement } from "../domain/takeovers";
import {
  TAKEOVER_BACK_LABEL,
  TAKEOVER_BY_METHOD_LABEL,
  TAKEOVER_BY_ROUTE_LABEL,
  TAKEOVER_CALCULATING_TEXT,
  TAKEOVER_GROUP_EARLIER_TEXT,
  TAKEOVER_GROUP_FRESH_TAG,
  TAKEOVER_GROUP_LATER_TEXT,
  TAKEOVER_GROUPS_HEADING,
  TAKEOVER_LATER_LABEL,
  TAKEOVER_LATER_NOTE_TEXT,
  TAKEOVER_METHOD_LABELS,
  TAKEOVER_METHOD_LEAD_TEXT,
  TAKEOVER_METHOD_LEGEND,
  TAKEOVER_METHOD_NOTES,
  TAKEOVER_METHOD_NOTES_LATER,
  TAKEOVER_NO_SHIFT_TEXT,
  TAKEOVER_ORDER_FAILED_TEXT,
  TAKEOVER_SHIFTS_NOTE_TEXT,
  TAKEOVER_SHIFTS_TOGGLE_LABEL,
  TAKEOVER_START_PICK_LABEL,
  TAKEOVER_START_RESET_LABEL,
  TAKEOVER_START_UNKNOWN_TEXT,
  TAKEOVER_UNSETTLED_TEXT,
  takeoverFreshGroupText,
  takeoverGroupEarlierLabel,
  takeoverGroupLabel,
  takeoverGroupLaterLabel,
  takeoverLegsText,
  takeoverLooseText,
  takeoverOrderedConfirmLabel,
  takeoverShiftEntryText,
  takeoverShiftText,
  takeoverStartText,
  takeoverStepsText,
  takeoverUnreachedText,
} from "../domain/takeoverTexts";
import {
  keepTakeoverLater,
  keepTakeoverMethod,
  keptTakeoverLater,
  keptTakeoverMethod,
} from "../hooks/takeoverChoices";
import { useTakeoverOrder } from "../hooks/useTakeoverOrder";
import { buttonClass, primaryButtonClass } from "./sharingUi";
import { takeoverMapCells } from "./takeoverMapCells";

const SharingTakeoverRouteMap = React.lazy(
  () => import("./SharingTakeoverRouteMap"),
);

const METHODS: readonly TakeoverMethod[] = ["keep", "reorder"];
const offClass = "cursor-not-allowed opacity-50";
const NO_TURNS: ReadonlyMap<string, number> = new Map();

/**
 * The second step of a takeover (design 20.6; SHR-TAKE-011 to 014): where the
 * chosen items go in this device's execute list. Two orders are worked out,
 * `keep` (method A) and `reorder` (method B); the screen shows what each
 * costs in steps and what it does to the turns of the items marked 優先 or
 * 委託無, lets the user say where the way starts and in which turn a hall
 * that is new to the list is gone through, and shows the order on the map
 * before anything is written.
 *
 * Where the list or the chosen items hold a postponed or a late item, an
 * option (SHR-DEC-226 to 228; on at first) has the orders follow the phases
 * of the app: the postponed and the late visits close their halls, and the
 * way goes to them after the others.
 */
export default function SharingTakeoverMethod({
  places,
  items,
  chosen,
  rowText,
  hallOf,
  lastChangedItemId,
  lastChangedFocusKey,
  laterPhases = "free",
  compact,
  busy,
  ready,
  onBack,
  onConfirm,
  startCalculator,
}: {
  /** This device's execute list of the day; its map is there. */
  places: ExternalRoutePlaces;
  items: ReadonlyMap<string, ShoppingItem>;
  /** The chosen items, in the order of the paused member's list. */
  chosen: readonly string[];
  rowText: (itemId: string) => string;
  hallOf: (itemId: string) => { key: string; name: string };
  lastChangedItemId: string | null;
  lastChangedFocusKey: string | null;
  /**
   * How this device goes through the postponed and the late phase: in an
   * order with a short way across the halls (`free`, what the app does
   * unless the setting is off), or hall by hall (`grouped`).
   */
  laterPhases?: TakeoverLaterPhases;
  /** The width of a phone. */
  compact: boolean;
  busy: boolean;
  /** Whether the takeover can be made now. */
  ready: boolean;
  onBack: () => void;
  /** Without an order: the items go to the end of their halls. */
  onConfirm: (placement: TakeoverPlacement | undefined) => void;
  startCalculator?: () => TakeoverOrderCalculator;
}) {
  const mapData = places.mapData!;
  const grid = React.useMemo(() => buildWalkGrid(mapData), [mapData]);
  const shown = React.useMemo(
    () =>
      [...new Set([...places.itemIds, ...chosen])]
        .map((itemId) => items.get(itemId))
        .filter((item): item is ShoppingItem => item !== undefined),
    [places, chosen, items],
  );
  const cells = React.useMemo(
    () => takeoverMapCells(mapData, shown).cells,
    [mapData, shown],
  );
  const cellOf = React.useCallback(
    (itemId: string): WalkCell | null => cells.get(itemId) ?? null,
    [cells],
  );
  const settled = React.useCallback(
    (itemId: string): boolean => {
      const item = items.get(itemId);
      return !!item && purchaseStateSettlesItem(item.purchaseStatus);
    },
    [items],
  );

  const phaseOf = React.useCallback(
    (itemId: string) =>
      takeoverPhaseOf(items.get(itemId)?.purchaseStatus ?? "None"),
    [items],
  );
  /** A postponed or a late item is among those still to be bought. */
  const hasLater = React.useMemo(
    () =>
      [...places.itemIds, ...chosen].some(
        (itemId) => !settled(itemId) && phaseOf(itemId) !== "normal",
      ),
    [places, chosen, settled, phaseOf],
  );
  const [laterOn, setLaterOn] = React.useState(() => keptTakeoverLater());
  const later = hasLater && laterOn ? laterPhases : undefined;

  const groups = React.useMemo(
    () => describeTakeoverGroups(places, chosen),
    [places, chosen],
  );
  const [turns, setTurns] = React.useState(NO_TURNS);
  const arranged = React.useMemo(
    () => arrangeTakeoverGroups(groups, turns),
    [groups, turns],
  );

  const estimated = React.useMemo(
    () =>
      estimateTakeoverStart({
        places,
        lastChangedItemId,
        lastChangedFocusKey,
        cellOf,
        settled,
      }),
    [places, lastChangedItemId, lastChangedFocusKey, cellOf, settled],
  );
  const [picked, setPicked] = React.useState<WalkCell | null>(null);
  const start = React.useMemo(
    (): TakeoverStart | null =>
      picked ? { cell: picked, itemId: null, source: "picked" } : estimated,
    [picked, estimated],
  );
  const startRow = start?.cell.row ?? null;
  const startCol = start?.cell.col ?? null;
  const input = React.useMemo(
    () =>
      buildTakeoverOrderInput({
        places,
        chosen,
        groups: arranged,
        cellOf,
        settled,
        start:
          startRow === null || startCol === null
            ? null
            : { row: startRow, col: startCol },
        later,
        phaseOf,
      }),
    [
      places,
      chosen,
      arranged,
      cellOf,
      settled,
      startRow,
      startCol,
      later,
      phaseOf,
    ],
  );
  const { plans, pending, failed } = useTakeoverOrder(
    input,
    grid,
    startCalculator,
  );

  const [method, setMethod] = React.useState<TakeoverMethod>(() =>
    keptTakeoverMethod(),
  );
  const plan: TakeoverOrderPlan | null = plans?.[method] ?? null;
  const shifts = React.useMemo(() => {
    if (!plans) return null;
    // Where the phases are followed, the turns are counted in their order,
    // and in each phase the visits without a place on the map come last: on
    // both sides by the place the plans know the visit by.
    const placed = new Set(
      input.own
        .filter((visit) => visit.cell !== null)
        .map((visit) => visit.key),
    );
    const before = takeoverTurnsBefore(
      places.visits,
      settled,
      later === undefined ? undefined : phaseOf,
      (visit) => placed.has(visit.key),
    );
    const tagsOf = (itemId: string) =>
      settled(itemId) ? [] : takeoverTagsOf(items.get(itemId)?.remarks);
    return {
      keep: describeTakeoverShifts({
        before,
        after: takeoverTurnVisits(plans.keep),
        tagsOf,
      }),
      reorder: describeTakeoverShifts({
        before,
        after: takeoverTurnVisits(plans.reorder),
        tagsOf,
      }),
    };
  }, [plans, places, input, settled, items, later, phaseOf]);
  const loose = chosen.filter((itemId) => !cells.has(itemId)).length;

  /** One item of each group: what names the group to the list. */
  const sample = React.useMemo(() => {
    const result = new Map<string, string>();
    for (const visit of [...input.own, ...input.taken])
      if (!result.has(visit.group) && visit.itemIds[0] !== undefined)
        result.set(visit.group, visit.itemIds[0]);
    return result;
  }, [input]);
  const groupName = (group: string): string => {
    const itemId = sample.get(group);
    const item = itemId === undefined ? undefined : items.get(itemId);
    return takeoverGroupLabel(
      itemId === undefined ? "" : hallOf(itemId).name,
      item?.priorityLevel || "none",
    );
  };

  const [view, setView] = React.useState<"method" | "route">("method");
  const [picking, setPicking] = React.useState(false);
  const [listed, setListed] = React.useState(false);
  // A hall that was moved: the button that moved it keeps the focus.
  const turnButtons = React.useRef(new Map<string, HTMLButtonElement>());
  const moved = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    if (moved.current === null) return;
    turnButtons.current.get(moved.current)?.focus({ preventScroll: true });
    moved.current = null;
  }, [arranged]);

  const startSpace = ((): string | null => {
    if (!start) return null;
    const at = shown.find((item) => {
      const cell = cells.get(item.id);
      return cell?.row === start.cell.row && cell.col === start.cell.col;
    });
    return at ? `${at.block}-${at.number}` : null;
  })();
  const confirmable = ready && !busy && !pending;
  const confirm = (): void => {
    if (!confirmable) return;
    // What was chosen is kept for the next time once a takeover is confirmed
    // with it, whatever the server answers; looking at the other method, or
    // closing the screen, keeps nothing. The option only where it was shown.
    keepTakeoverMethod(method);
    if (hasLater) keepTakeoverLater(laterOn);
    onConfirm(
      plan
        ? {
            order: takeoverOrderItemIds(plan),
            groups: arranged.flatMap((group) => {
              const itemId = sample.get(group);
              return itemId === undefined ? [] : [itemId];
            }),
          }
        : undefined,
    );
  };

  const methodBlock = (value: TakeoverMethod): React.ReactNode => {
    const of = plans?.[value] ?? null;
    const summaries = shifts?.[value].summaries ?? [];
    return (
      <label
        key={value}
        className="mb-2 flex cursor-pointer items-start gap-2 rounded-lg border border-slate-300 p-2 dark:border-slate-600"
        data-testid="sharing-takeover-method"
        data-method={value}
        data-method-chosen={method === value}
      >
        <input
          type="radio"
          name="sharing-takeover-method"
          className="mt-1 h-5 w-5 flex-none"
          checked={method === value}
          onChange={() => setMethod(value)}
        />
        <span className="min-w-0 flex-1">
          <span className="block font-bold">
            {TAKEOVER_METHOD_LABELS[value]}
          </span>
          <span className="block text-xs">
            {
              (later === undefined
                ? TAKEOVER_METHOD_NOTES
                : TAKEOVER_METHOD_NOTES_LATER)[value]
            }
          </span>
          <span
            className="mt-1 block"
            data-testid="sharing-takeover-steps"
            data-steps={of?.steps ?? ""}
          >
            {of
              ? takeoverStepsText(of.steps)
              : failed
                ? ""
                : TAKEOVER_CALCULATING_TEXT}
          </span>
          {of?.legs && of.stops && takeoverLegsText(of.legs, of.stops) && (
            <span
              className="block text-xs"
              data-testid="sharing-takeover-legs"
              data-legs={`${of.legs.normal}-${of.legs.postponed}-${of.legs.late}`}
            >
              {takeoverLegsText(of.legs, of.stops)}
            </span>
          )}
          {of && of.unreached > 0 && (
            <span className="block text-xs">
              {takeoverUnreachedText(of.unreached)}
            </span>
          )}
          {of && !of.settled && (
            <span className="block text-xs">{TAKEOVER_UNSETTLED_TEXT}</span>
          )}
          {of &&
            (summaries.length === 0 ? (
              <span className="block text-xs">{TAKEOVER_NO_SHIFT_TEXT}</span>
            ) : (
              summaries.map((summary) => (
                <span
                  key={summary.tag}
                  className="block text-xs"
                  data-testid="sharing-takeover-shift"
                  data-shift-tag={summary.tag}
                  data-shift-later={summary.later}
                >
                  {takeoverShiftText(summary)}
                </span>
              ))
            ))}
        </span>
      </label>
    );
  };

  const entries = shifts?.[method].entries ?? [];
  return (
    <>
      <p className="m-0 shrink-0 text-xs">{TAKEOVER_METHOD_LEAD_TEXT}</p>
      <div className="mt-1 flex shrink-0 flex-wrap gap-1">
        {(["method", "route"] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={buttonClass}
            aria-pressed={view === value}
            data-takeover-view={value}
            onClick={() => {
              setView(value);
              setPicking(false);
            }}
          >
            {view === value ? "✓ " : ""}
            {value === "route"
              ? TAKEOVER_BY_ROUTE_LABEL
              : TAKEOVER_BY_METHOD_LABEL}
          </button>
        ))}
      </div>
      {view === "route" ? (
        <div className="mt-1 flex min-h-0 flex-1 flex-col">
          <React.Suspense fallback={null}>
            <SharingTakeoverRouteMap
              places={places}
              items={shown}
              visits={plan?.visits ?? null}
              walk={plan?.walk ?? null}
              phased={later !== undefined}
              start={start?.cell ?? null}
              pending={pending}
              picking={picking}
              onPick={(cell) => {
                setPicked(cell);
                setPicking(false);
              }}
              onCancelPick={() => setPicking(false)}
            />
          </React.Suspense>
        </div>
      ) : (
        <div
          className="mt-1 min-h-0 flex-1 overflow-y-auto"
          data-testid="sharing-takeover-method-panel"
        >
          {failed && (
            <p
              className="m-0 mb-2 font-bold"
              data-testid="sharing-takeover-order-failed"
            >
              {TAKEOVER_ORDER_FAILED_TEXT}
            </p>
          )}
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className="mb-1 p-0 font-bold">
              {TAKEOVER_METHOD_LEGEND}
            </legend>
            {METHODS.map(methodBlock)}
          </fieldset>
          {hasLater && (
            <label
              className="mb-2 flex cursor-pointer items-start gap-2 rounded-lg border border-slate-300 p-2 dark:border-slate-600"
              data-testid="sharing-takeover-later"
              data-later-on={laterOn}
              data-later-phases={later ?? ""}
            >
              <input
                type="checkbox"
                className="mt-1 h-5 w-5 flex-none"
                checked={laterOn}
                onChange={(event) => setLaterOn(event.target.checked)}
              />
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{TAKEOVER_LATER_LABEL}</span>
                <span className="block text-xs">
                  {TAKEOVER_LATER_NOTE_TEXT}
                </span>
              </span>
            </label>
          )}
          <div
            className="mb-2 flex flex-wrap items-center gap-2"
            data-testid="sharing-takeover-start"
            data-start-source={start?.source ?? ""}
            data-start-cell={start ? `${start.cell.row}-${start.cell.col}` : ""}
          >
            <span className="min-w-0">
              {start
                ? takeoverStartText(startSpace, start.source)
                : TAKEOVER_START_UNKNOWN_TEXT}
            </span>
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setView("route");
                setPicking(true);
              }}
              data-testid="sharing-takeover-start-pick"
            >
              {TAKEOVER_START_PICK_LABEL}
            </button>
            {picked && (
              <button
                type="button"
                className={buttonClass}
                onClick={() => setPicked(null)}
                data-testid="sharing-takeover-start-reset"
              >
                {TAKEOVER_START_RESET_LABEL}
              </button>
            )}
          </div>
          {/* With one group there is no order to choose. */}
          {groups.fresh.length > 0 && arranged.length > 1 && (
            <div className="mb-2" data-testid="sharing-takeover-groups">
              <p className="m-0 font-bold">{TAKEOVER_GROUPS_HEADING}</p>
              {groups.fresh.map((group) => (
                <p key={group} className="m-0 text-xs">
                  {takeoverFreshGroupText(
                    groupName(group),
                    arranged.indexOf(group) + 1,
                    arranged.length,
                  )}
                </p>
              ))}
              <ol className="m-0 mt-1 list-decimal pl-6">
                {arranged.map((group, index) => {
                  const name = groupName(group);
                  const fresh = groups.fresh.includes(group);
                  const turn = (by: -1 | 1): React.ReactNode => {
                    const off =
                      busy ||
                      (by < 0 ? index === 0 : index === arranged.length - 1);
                    const key = `${group}\n${by}`;
                    return (
                      <button
                        type="button"
                        ref={(element) => {
                          if (element) turnButtons.current.set(key, element);
                          else turnButtons.current.delete(key);
                        }}
                        className={`${buttonClass} ${off ? offClass : ""}`}
                        aria-disabled={off}
                        aria-label={(by < 0
                          ? takeoverGroupEarlierLabel
                          : takeoverGroupLaterLabel)(name)}
                        data-testid={
                          by < 0
                            ? "sharing-takeover-group-earlier"
                            : "sharing-takeover-group-later"
                        }
                        onClick={() => {
                          if (off) return;
                          moved.current = key;
                          setTurns(
                            moveTakeoverGroup(groups, arranged, group, by),
                          );
                        }}
                      >
                        {by < 0
                          ? TAKEOVER_GROUP_EARLIER_TEXT
                          : TAKEOVER_GROUP_LATER_TEXT}
                      </button>
                    );
                  };
                  return (
                    <li
                      key={group}
                      className="py-0.5"
                      data-testid="sharing-takeover-group"
                      data-group-fresh={fresh}
                    >
                      <span className="inline-flex flex-wrap items-center gap-2 align-middle">
                        <span>{name}</span>
                        {fresh && (
                          <>
                            <span className="rounded border border-slate-500 px-1 text-xs">
                              {TAKEOVER_GROUP_FRESH_TAG}
                            </span>
                            {turn(-1)}
                            {turn(1)}
                          </>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          {loose > 0 && (
            <p className="m-0 mb-2" data-testid="sharing-takeover-loose">
              {takeoverLooseText(loose)}
            </p>
          )}
          {entries.length > 0 && (
            <div className="mb-2">
              <button
                type="button"
                className={buttonClass}
                aria-expanded={listed}
                aria-controls="sharing-takeover-shift-list"
                onClick={() => setListed((open) => !open)}
                data-testid="sharing-takeover-shifts-toggle"
              >
                <span aria-hidden="true">{listed ? "▲ " : "▼ "}</span>
                {TAKEOVER_SHIFTS_TOGGLE_LABEL}
              </button>
              {listed && (
                <div id="sharing-takeover-shift-list">
                  <p className="m-0 mt-1 text-xs">
                    {TAKEOVER_SHIFTS_NOTE_TEXT}
                  </p>
                  <ul className="m-0 list-none p-0">
                    {entries.map((entry) => (
                      <li
                        key={`${entry.itemId}\n${entry.tag}`}
                        className="border-t border-slate-200 py-1 dark:border-slate-600"
                        data-testid="sharing-takeover-shift-entry"
                        data-item-id={entry.itemId}
                        data-shift-before={entry.before ?? ""}
                        data-shift-after={entry.after}
                      >
                        {takeoverShiftEntryText(
                          rowText(entry.itemId),
                          entry.tag,
                          entry.before,
                          entry.after,
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <div
        className={`mt-1 flex shrink-0 items-center gap-2 border-t border-slate-300 pt-2 dark:border-slate-600 ${
          compact ? "flex-col items-stretch" : "justify-end"
        }`}
      >
        <button
          type="button"
          className={buttonClass}
          onClick={onBack}
          data-testid="sharing-takeover-back"
        >
          {TAKEOVER_BACK_LABEL}
        </button>
        {/* Not `disabled`: a disabled button gives up the keyboard focus. */}
        <button
          type="button"
          className={`${primaryButtonClass} ${confirmable ? "" : offClass}`}
          aria-disabled={!confirmable}
          onClick={confirm}
          data-testid="sharing-takeover-confirm"
          data-takeover-ordered={plan !== null}
        >
          {takeoverOrderedConfirmLabel(chosen.length)}
        </button>
      </div>
    </>
  );
}

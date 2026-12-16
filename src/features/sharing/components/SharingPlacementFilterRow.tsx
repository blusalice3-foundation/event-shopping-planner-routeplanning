import React from "react";
import { memberTimeText } from "../domain/memberDisplay";
import {
  useRoomPlacements,
  type PlacementFilterState,
  type SharingSyncSource,
} from "../hooks/useSharingBridgeState";

export const PLACEMENT_FILTER_LABEL = "他の人の分を隠す";
export const PLACEMENT_FILTER_HINT = "他の人の実行リストにあるアイテムを隠す";
export const PLACEMENT_FILTER_OTHER_TAB = "別のタブが共有を担当しています";
export const PLACEMENT_FILTER_WAITING =
  "他の人の回る順番をまだ受け取っていません";

interface SharingPlacementFilterRowProps {
  readonly state: PlacementFilterState;
  /**
   * The candidates of the shown day the filter hides (while it is on), or
   * would hide (while it is off).
   */
  readonly hiddenCount: number;
  /** The candidate list shows no row. */
  readonly listEmpty: boolean;
  readonly onChange: (hidden: boolean) => void;
  readonly source?: SharingSyncSource;
}

/**
 * The line of the candidate frame that hides what other members hold in
 * their execute lists (SHR-DEC-034). It is drawn only for a shared event, and
 * it holds no region that is read out by itself.
 */
const SharingPlacementFilterRow: React.FC<SharingPlacementFilterRowProps> = ({
  state,
  hiddenCount,
  listEmpty,
  onChange,
  source,
}) => {
  const placements = useRoomPlacements(state.roomId, source);
  if (state.availability === "absent") return null;
  const ready = state.availability === "ready";
  const count = ready ? `（${hiddenCount}件）` : "";
  return (
    <div className="mt-2" data-testid="sharing-placement-filter">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          data-testid="sharing-placement-filter-button"
          aria-pressed={state.chosen}
          aria-label={`${PLACEMENT_FILTER_HINT}${count}`}
          title={PLACEMENT_FILTER_HINT}
          disabled={!ready}
          onClick={() => onChange(!state.chosen)}
          className={`rounded-md px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
            state.chosen
              ? "bg-blue-600 text-white dark:bg-blue-600"
              : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-200 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600"
          }`}
        >
          {PLACEMENT_FILTER_LABEL}
          {count}
        </button>
        <span
          className="text-xs text-slate-600 dark:text-slate-400"
          data-testid="sharing-placement-filter-note"
        >
          {state.availability === "other-tab"
            ? PLACEMENT_FILTER_OTHER_TAB
            : state.availability === "waiting"
              ? PLACEMENT_FILTER_WAITING
              : placements
                ? `${placements.source === "restored" ? "この端末の控え" : "最後の受信"} ${memberTimeText(placements.asOf)}`
                : ""}
        </span>
      </div>
      {ready && state.chosen && listEmpty && hiddenCount > 0 && (
        <p
          className="mt-2 text-xs text-slate-700 dark:text-slate-300"
          data-testid="sharing-placement-filter-empty"
        >
          候補の{hiddenCount}件は、他の人の実行リストにあるため隠しています
          <button
            type="button"
            onClick={() => onChange(false)}
            className="ml-2 text-blue-600 underline hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
          >
            表示する
          </button>
        </p>
      )}
    </div>
  );
};

export default SharingPlacementFilterRow;

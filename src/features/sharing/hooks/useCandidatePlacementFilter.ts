import { useCallback, useEffect, useRef, useState } from "react";
import { sharingBridge, type SharingBridge } from "../bridge/sharingBridge";
import {
  usePlacementFilterState,
  type PlacementFilterSource,
  type PlacementFilterState,
} from "./useSharingBridgeState";

/** How often a held change looks whether the user has finished. */
export const PLACEMENT_FILTER_HOLD_CHECK_MS = 250;

// A dialog or a menu of a row (the edit dialog, the purchase menu, the
// details of a mark): none of them stays in the document while it is closed.
const OPEN_DIALOG = '[role="dialog"], [role="alertdialog"], [role="menu"]';

export interface CandidatePlacementFilter {
  readonly state: PlacementFilterState;
  /**
   * What the candidate list hides now. It follows `state.hiddenItemIds`, but
   * a change that other members cause waits while the user drags, chooses the
   * end of a range, or has a dialog open: the rows do not move under the
   * hand. The user's own switch is applied at once.
   */
  readonly hiddenItemIds: ReadonlySet<string>;
  /** Tells that a drag of the lists has started or ended. */
  readonly reportDrag: (active: boolean) => void;
  /**
   * Whether the user drags, chooses the end of a range, or has a dialog or a
   * menu open at this moment: the judgment that holds the filter back. Other
   * changes the user did not ask for (an item handed over that leaves the
   * execute list) wait on the same answer. Always the same function.
   */
  readonly userIsOperating: () => boolean;
  readonly setHidden: (hidden: boolean) => void;
}

type CandidatePlacementFilterSource = PlacementFilterSource &
  Pick<SharingBridge, "setHideOthers">;

/** The filter of an event's candidate list, as the list applies it (SHR-DEC-034). */
export function useCandidatePlacementFilter(
  eventName: string | null,
  selectingRange: boolean,
  bridge: CandidatePlacementFilterSource = sharingBridge,
): CandidatePlacementFilter {
  const state = usePlacementFilterState(eventName, bridge);
  const target = state.hiddenItemIds;
  // The room, the user's switch and whether the filter works at all are
  // never held back.
  const key = `${state.roomId ?? ""}\n${state.availability}\n${state.chosen}`;
  const [held, setHeld] = useState({ key, applied: target });
  let applied = held.applied;
  if (held.key !== key) {
    applied = target;
    setHeld({ key, applied: target });
  }
  const dragging = useRef(false);
  const selecting = useRef(selectingRange);
  selecting.current = selectingRange;
  const userIsOperating = useCallback(
    (): boolean =>
      dragging.current ||
      selecting.current ||
      document.querySelector(OPEN_DIALOG) !== null,
    [],
  );
  useEffect(() => {
    if (held.key !== key || held.applied === target) return;
    const apply = (): boolean => {
      if (userIsOperating()) return false;
      setHeld({ key, applied: target });
      return true;
    };
    if (apply()) return;
    const timer = setInterval(apply, PLACEMENT_FILTER_HOLD_CHECK_MS);
    return () => clearInterval(timer);
  }, [held, key, target, userIsOperating]);
  const reportDrag = useCallback((active: boolean) => {
    dragging.current = active;
  }, []);
  const roomId = state.roomId;
  const setHidden = useCallback(
    (hidden: boolean) => {
      if (roomId !== null) bridge.setHideOthers(roomId, hidden);
    },
    [bridge, roomId],
  );
  return {
    state,
    hiddenItemIds: applied,
    reportDrag,
    userIsOperating,
    setHidden,
  };
}

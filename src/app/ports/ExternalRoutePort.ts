import type { Priority } from "../../types/consistency";
import type {
  ExternalEventMapSource,
  ExternalHallRef,
} from "./ExternalMapLayoutPort";

/**
 * Lets a feature bring a route into an event: the execute list of a day, the
 * order of its halls and the order of the visits inside each hall (sharing:
 * the user's own route, kept by a room, on another device of the same
 * account). Like `ExternalItemChangePort`, such a change takes the queue of
 * every other change and nothing that belongs to a user's operation: it is
 * never made inside the reaction to an operation.
 *
 * The event is read through `ExternalMapLayoutPort.readEventMaps`.
 */
export interface ExternalHallGroup {
  /** Null: the items that belong to no hall. */
  hall: ExternalHallRef | null;
  priority: Priority;
}

export interface ExternalRouteChange {
  day: string;
  /** The execute list of the day, in order. */
  executeItemIds: readonly string[];
  hallOrder: readonly ExternalHallGroup[];
  hallVisitLists: ReadonlyArray<{
    group: ExternalHallGroup;
    itemIds: readonly string[];
  }>;
}

/**
 * A change of one item's place in the execute list of a day (sharing: an item
 * handed over between the members of a room). The item is named by its ID.
 */
export type ExternalRouteItemChange =
  /**
   * Into the list, at the place the order of the halls gives it (as an item
   * added from the map): after the last item of its hall and priority, or
   * with the items of its space when the list holds that space already.
   */
  | { kind: "add"; itemId: string }
  /** Out of the list. Nothing else of the list moves. */
  | { kind: "remove"; itemId: string }
  /**
   * To another place of the list it is in: before or after the visit of
   * `referenceItemId`. Refused where the user's own insertion at a place is
   * (another hall or priority), and when the list does not hold the item.
   */
  | {
      kind: "place";
      itemId: string;
      referenceItemId: string;
      position: "before" | "after";
    }
  /**
   * The order of the list (sharing: the order worked out for the items taken
   * over from a paused member, and the order from before when that is
   * undone). The items of the list that `itemIds` names take the places they
   * hold among themselves, in the order of `itemIds`; an item the list does
   * not hold is passed over, and an item that is not named stays where it is.
   *
   * `groupItemIds`: one item for each hall and priority, in the order the
   * groups are to be gone through. The groups named take the places they hold
   * in the order of the halls among themselves; a group the order does not
   * hold yet is added at its end first. Left out: the order of the halls is
   * not touched. An item whose hall is not settled names no group.
   */
  | {
      kind: "order";
      itemIds: readonly string[];
      groupItemIds?: readonly string[];
    };

/** What became of one `ExternalRouteItemChange`. */
export type ExternalRouteItemOutcome =
  /** The list was changed. */
  | "moved"
  /** The list already was as the change wants it. */
  | "unchanged"
  /** The change cannot be made: the event or the day does not hold the item. */
  | "refused"
  /**
   * Not until the user has settled something (a day that is stored twice):
   * the same change can be asked for again.
   */
  | "later";

export interface ExternalRoutePort {
  /**
   * Asks for the routes of days of one event to be replaced. `compute` is
   * called with the event as it is saved at that moment (it may be called
   * more than once) and returns null when nothing is to be changed. Items
   * the event does not hold, items of another day and halls this device
   * does not have are left out; the app's own rules then bring the lists in
   * line, as after any other change. The mode of a day is not changed.
   * Rejects when the change could not be saved; nothing is shown to the user.
   */
  applyRoutes(
    eventName: string,
    compute: (
      current: ExternalEventMapSource,
    ) => readonly ExternalRouteChange[] | null,
  ): Promise<void>;
  /**
   * Asks for items to be put into, taken out of, or moved inside the execute
   * list of one day, one after the other, as one saved change. Each is worked
   * out from the event as it is saved at that moment. The mode of the day is
   * not changed and nobody is asked. Resolves with what became of each
   * change, in order; rejects when the change could not be saved.
   */
  changeRouteItems(
    eventName: string,
    day: string,
    changes: readonly ExternalRouteItemChange[],
  ): Promise<readonly ExternalRouteItemOutcome[]>;
  /**
   * Whether the user is in the middle of an operation on the lists: a drag,
   * choosing the end of a range, or an open dialog or menu. A change the
   * user did not ask for at this moment waits until it is over, so that the
   * rows do not move under the hand (the judgment of the candidate filter).
   */
  userIsOperating(): boolean;
}

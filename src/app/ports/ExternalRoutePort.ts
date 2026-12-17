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
}

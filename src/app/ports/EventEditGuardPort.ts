import type { ShoppingItem } from "../../types/item";

/**
 * Lets a feature make some events read-only in this tab (sharing: another
 * tab is the one that sends and receives). The application state layer asks
 * this port before it accepts an edit; it does not know why an event is
 * blocked.
 */
export interface EventEditGuardPort {
  /** The events this tab must not edit. Empty in the ordinary case. */
  blockedEventNames(): ReadonlySet<string>;
  /** Why the event cannot be edited, for display. */
  blockedReason(eventName: string): string;
  /** Called each time an edit was refused. */
  onEditBlocked?(eventName: string, reason: string): void;
  /**
   * The events whose item changes are checked one by one (sharing: a room
   * limits what a device may change). Empty in the ordinary case, and then
   * nothing below is asked.
   */
  checkedEventNames?(): ReadonlySet<string>;
  /**
   * Why this change of one item is refused, or null when it is allowed.
   * `previous` is null for a new item and `next` is null for a removed one.
   */
  itemChangeBlockedReason?(
    eventName: string,
    previous: ShoppingItem | null,
    next: ShoppingItem | null,
  ): string | null;
  /**
   * Why a save that adds these items to the event is refused, or null.
   * Asked once for a save that adds at least one item, after every single
   * change of the save has passed `itemChangeBlockedReason` (sharing: a
   * device that is not the host's adds one item at a time, and only while
   * the room can take it). A save that passes is taken as made.
   */
  itemAdditionsBlockedReason?(
    eventName: string,
    added: readonly ShoppingItem[],
  ): string | null;
  /**
   * Why the event cannot be replaced as a whole by other content (a backup
   * restored over the event of that name), or null when it can. Asked before
   * such a save is planned (sharing: the replaced content would go to every
   * device of the room and take away what the others recorded and added).
   */
  eventReplaceBlockedReason?(eventName: string): string | null;
  /**
   * Why the event cannot be deleted, or null when it can. Asked before the
   * user is asked to confirm, and again before the delete is planned
   * (sharing: the delete takes the event off this device only, and the room
   * and what this device sent to it would stay for the others).
   */
  eventDeleteBlockedReason?(eventName: string): string | null;
}

/** A committed change of an event's name or existence. */
export type EventIdentityChange =
  | { kind: "rename"; previousName: string; nextName: string }
  | { kind: "delete"; name: string };

/**
 * What the open event allows at the places where an item is entered or
 * changed (sharing: a room limits what a device may change, and how long a
 * value may be). The screens ask this before they take an entry; they do not
 * know why the event has rules. With no rules there is nothing to ask.
 */
export type ItemEntryTextField =
  | "circle"
  | "title"
  | "remarks"
  | "block"
  | "number"
  | "eventDate"
  | "url";

export interface ItemEntryRules {
  /**
   * Why this device may not change the content of an item (circle, day,
   * block, number, title, quantity, priority, URL, protection level), or
   * null when it may.
   */
  readonly contentBlockedReason: string | null;
  /** Why this device may not add an item, or null. */
  readonly addBlockedReason: string | null;
  /** Why this device may not delete an item, or null. */
  readonly deleteBlockedReason: string | null;
  /**
   * Why this device may not change the maps of the event (import, blocks,
   * halls, the map of a day) or the hall chosen for an item, or null.
   */
  readonly mapLayoutBlockedReason: string | null;
  /** Why the text cannot be the value of the field, or null. */
  textRefusal(field: ItemEntryTextField, value: string): string | null;
  /** Why the number cannot be the planned quantity, or null. */
  quantityRefusal(value: number): string | null;
  /** Why the number cannot be the price, or null. */
  priceRefusal(value: number): string | null;
}

/** The rules of the open event, with the way to show a refusal. */
export interface ItemEntryScope {
  readonly rules: ItemEntryRules;
  /** Shows the reason to the user (a notice that does not take the focus). */
  refuse(reason: string): void;
}

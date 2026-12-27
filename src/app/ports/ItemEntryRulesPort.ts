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
  /**
   * Why this device may not add several items at once (an import from a
   * sheet or a file, a list that was pasted), or null.
   */
  readonly bulkAddBlockedReason: string | null;
  /** Why this device may not delete an item, or null. */
  readonly deleteBlockedReason: string | null;
  /**
   * The two questions above for one item. `own`: the user of this device
   * added the item (`ItemEntryScope.ownItems`). `held`: the user holds the
   * item for somebody else (`ItemEntryOwnItems.holds`). `contentBlockedReason`
   * and `deleteBlockedReason` are the answers for an item that is neither.
   */
  itemContentBlockedReason(own: boolean, held?: boolean): string | null;
  itemDeleteBlockedReason(own: boolean): string | null;
  /**
   * Why this device may not change the day and the protection level of one
   * item whose content it may change otherwise, or null. Asked for an item
   * `itemContentBlockedReason` leaves open: the two stay with whoever added
   * the item, also where somebody else holds it.
   */
  itemOwnerFieldsBlockedReason(own: boolean): string | null;
  /**
   * What a form says above its fields about such an item, where nothing has
   * been refused yet: which of its fields are open. Absent, or null: the
   * form shows `itemOwnerFieldsBlockedReason` there.
   */
  itemOwnerFieldsNote?(own: boolean): string | null;
  /**
   * Why this device may not give an item a day the event does not have yet
   * (it chooses among the days of the event instead), or null.
   */
  readonly newDayBlockedReason: string | null;
  /** Why this device may not update the event from its sheet, or null. */
  readonly sheetUpdateBlockedReason: string | null;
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
  /**
   * True where an item is recorded as bought in part only with the number
   * bought (sharing: a room takes no such item without it). The form that
   * takes the number then does not offer to enter it later. Absent: the
   * number may be entered later.
   */
  readonly limitedCountRequired?: true;
}

/**
 * Which items of the open event the user of this device added (sharing: a
 * member changes and deletes those). It is kept apart from the rules, so an
 * added item does not make new rules: a row asks for its own item and is
 * drawn again only when that answer changes.
 */
export interface ItemEntryOwnItems {
  has(itemId: string): boolean;
  /**
   * Whether the user of this device holds the item for somebody else
   * (sharing: received in a handoff, or taken over, and not dealt with yet).
   * Absent where no item is held this way.
   */
  holds?(itemId: string): boolean;
  /** Calls `listener` when the answer for any item may have changed. */
  subscribe(listener: () => void): () => void;
}

/** The rules of the open event, with the way to show a refusal. */
export interface ItemEntryScope {
  readonly rules: ItemEntryRules;
  /** Shows the reason to the user (a notice that does not take the focus). */
  refuse(reason: string): void;
  /** Absent where no item counts as the user's own. */
  readonly ownItems?: ItemEntryOwnItems;
  /**
   * Who added the item, as one line for the dialog that edits it (sharing:
   * "追加した人: …"), or null when that is not known. Absent where nobody is
   * named.
   */
  itemAddedBy?(itemId: string): string | null;
}

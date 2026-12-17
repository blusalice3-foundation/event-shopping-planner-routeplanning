import type {
  ItemSource,
  ProtectionLevel,
  PurchaseStatus,
  ShoppingItem,
} from "../../types/item";

/**
 * Lets a feature bring changes that did not come from the user into an
 * event (sharing: what another member changed). Such a change is saved
 * through the same queue as every other change, and it causes nothing that
 * belongs to a user's operation: no automatic change of `protectionLevel`,
 * no confirmation dialog, no check of the price, no notice of a failed save.
 *
 * The last four fields are those a device is restored from. Left out, the
 * item keeps what it has; "" (the URL) and null (the others) remove the
 * field from the item.
 */
export interface ExternalItemFields {
  circle: string;
  eventDate: string;
  block: string;
  number: string;
  title: string;
  quantity: number;
  priorityLevel: "none" | "priority" | "highest";
  purchaseStatus: PurchaseStatus;
  /** Null removes the field. */
  limitedPurchasedQuantity: number | null;
  price: number | null;
  remarks: string;
  url?: string;
  protectionLevel?: ProtectionLevel | null;
  source?: ItemSource | null;
  sheetIdentityFingerprint?: string | null;
}

export interface ExternalItemChanges {
  /** New values for items that exist. Fields not named here are kept. */
  updates: ReadonlyArray<{ itemId: string; fields: ExternalItemFields }>;
  /** Items to append. An ID that already exists is skipped. */
  additions: readonly ShoppingItem[];
  /** Items to remove, with their places in the visit lists. */
  removals: readonly string[];
}

export interface ExternalItemChangePort {
  /** The saved items of an event; null when there is no such event. */
  readItems(eventName: string): readonly ShoppingItem[] | null;
  /**
   * Asks for a change of one event. `compute` is called with the items as
   * they are saved at that moment (it may be called more than once) and
   * returns null when nothing is to be changed. Rejects when the change
   * could not be saved; nothing is shown to the user.
   */
  applyItemChanges(
    eventName: string,
    compute: (items: readonly ShoppingItem[]) => ExternalItemChanges | null,
  ): Promise<void>;
}

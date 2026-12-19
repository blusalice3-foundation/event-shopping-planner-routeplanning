/**
 * The items the user of this device took over from someone else and has not
 * dealt with yet (sharing: the items it holds in trust). Whoever knows them
 * provides the set; the calculations here do not know why an item is in it.
 *
 * An item of the set that is bought in part ("限数") with a known number is
 * still to buy: the lists count it as not bought, and what is left of it as
 * still to pay (SHR-HAND-014). Every other item is counted as before.
 */
export type CarriedOverItemIds = ReadonlySet<string>;

/** No such item: always this same object, so that nothing is worked out again. */
export const NO_CARRIED_OVER_ITEMS: CarriedOverItemIds = new Set<string>();

/** What of an item tells how many of it are left to buy. */
export interface CarriedOverQuantities {
  id?: string;
  purchaseStatus: string;
  /** The planned number. */
  quantity: number;
  /** The number bought so far, of an item bought in part. */
  limitedPurchasedQuantity?: number | null;
}

/**
 * How many of a carried-over item are left to buy: the planned number less
 * the number bought. 0 for an item outside the set, for one that is not
 * bought in part, and for one whose number bought is not known (that one is
 * reported as "限数未入力" as before).
 */
export function carriedOverRemaining(
  item: CarriedOverQuantities,
  carriedOver: CarriedOverItemIds,
): number {
  if (
    carriedOver.size === 0 ||
    item.purchaseStatus !== "LimitedPurchase" ||
    item.id === undefined ||
    !carriedOver.has(item.id)
  )
    return 0;
  const planned =
    Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 1;
  const bought = item.limitedPurchasedQuantity;
  return typeof bought === "number" &&
    Number.isInteger(bought) &&
    bought > 0 &&
    bought < planned
    ? planned - bought
    : 0;
}

/** Whether the lists count the item as still to buy although it is bought in part. */
export const isCarriedOverToBuy = (
  item: CarriedOverQuantities,
  carriedOver: CarriedOverItemIds,
): boolean => carriedOverRemaining(item, carriedOver) > 0;

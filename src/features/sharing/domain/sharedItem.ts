/**
 * The fields of an item that leave the device (protocol 3.5), chosen by an
 * allow list: a field that is not named here is never sent, whatever a local
 * item carries (display order, the hall choice of this device and so on).
 *
 * Since `sharing-fs-v2` the list holds four fields a device is restored
 * from (SHR-DEV-001): the URL, the protection level, and where the item came
 * from (`source`, `sheetIdentityFingerprint`; the update from a sheet matches
 * items by them). A local item leaves an unset one out; the server holds ""
 * for the URL and null for the other three.
 *
 * The app keeps no URL of blanks only, and no sheet fingerprint on an item
 * added in the app (`normalizeItemOptionalFields`). Both are read the same
 * way here, in what is sent and in what is received, so a local item and
 * the room's item compare as equal.
 */
import {
  ItemSources,
  ProtectionLevels,
  PurchaseStatuses,
  type ItemSource,
  type ProtectionLevel,
  type PurchaseStatus,
  type ShoppingItem,
} from "../../../types/item";
import { SHARING_LIMITS } from "./shareability";

export const PRIORITY_LEVELS = ["none", "priority", "highest"] as const;
export type PriorityLevel = (typeof PRIORITY_LEVELS)[number];

export interface SharedItemFields {
  circle: string;
  eventDate: string;
  block: string;
  number: string;
  title: string;
  quantity: number;
  priorityLevel: PriorityLevel;
  purchaseStatus: PurchaseStatus;
  /** Set only while the status is `LimitedPurchase`. */
  limitedPurchasedQuantity: number | null;
  price: number | null;
  remarks: string;
  /** "" when the item has none. Text only: see `externalUrlHref`. */
  url: string;
  /** Null: not set. The level then follows from `source`. */
  protectionLevel: ProtectionLevel | null;
  source: ItemSource | null;
  sheetIdentityFingerprint: string | null;
}

export const SHARED_ITEM_FIELD_NAMES = [
  "circle",
  "eventDate",
  "block",
  "number",
  "title",
  "quantity",
  "priorityLevel",
  "purchaseStatus",
  "limitedPurchasedQuantity",
  "price",
  "remarks",
  "url",
  "protectionLevel",
  "source",
  "sheetIdentityFingerprint",
] as const satisfies readonly (keyof SharedItemFields)[];

/**
 * The level that applies to an item: the one that is set, and otherwise
 * "full" for an item added in the app and "none" for every other one (the
 * rule of `getEffectiveProtectionLevel`).
 */
export const effectiveProtectionLevel = (
  fields: Pick<SharedItemFields, "protectionLevel" | "source">,
): ProtectionLevel =>
  fields.protectionLevel ?? (fields.source === "app" ? "full" : "none");

/** One item of a room as the server holds it. */
export interface ServerItem {
  itemId: string;
  rowVersion: number;
  deleted: boolean;
  fields: SharedItemFields;
}

/**
 * A server time as the server holds it. The sub-millisecond part is kept:
 * the receive cursor compares for "later than", and a time cut to
 * milliseconds would bring the same items back on every start.
 */
export interface ServerTime {
  seconds: number;
  nanoseconds: number;
}

export const compareServerTime = (a: ServerTime, b: ServerTime): number =>
  a.seconds - b.seconds || a.nanoseconds - b.nanoseconds;

export const isServerTime = (value: unknown): value is ServerTime =>
  value !== null &&
  typeof value === "object" &&
  Number.isInteger((value as ServerTime).seconds) &&
  Number.isInteger((value as ServerTime).nanoseconds);

export type ServerItemOperationKind =
  | "create"
  | "content"
  | "purchase"
  | "delete";

/** An item with what the server records about its last change. */
export interface ServerItemRecord extends ServerItem {
  /**
   * Null for a write of this device whose time has not come back yet: the
   * server sets the time, and the write itself does not return it.
   */
  updatedAt: ServerTime | null;
  updatedByUid: string;
  /** Who last changed the purchase record; null while nobody has. */
  purchaseUpdatedByUid: string | null;
  /** Milliseconds since the epoch, for display only. */
  purchaseUpdatedAt: number | null;
  lastOperationId: string;
  lastOperationKind: ServerItemOperationKind;
  /**
   * Who added the item to the room (protocol 3.5, `sharing-fs-v3`): set by
   * the server's rules to the writer at creation and never changed. Null
   * when it is not known: a document, or a record this device stored, from
   * before `sharing-fs-v3`. It is the server's record about the item and no
   * field of the item itself: a local item never carries it
   * (`toLocalItem`), and neither does a file the app writes.
   */
  createdByUid: string | null;
}

/**
 * Reads who added an item, from a document of the server or from a record
 * this device stored. Null: not recorded (before `sharing-fs-v3`).
 * Undefined: not in the known shape.
 */
export const readItemCreator = (value: unknown): string | null | undefined =>
  value === undefined || value === null
    ? null
    : typeof value === "string" && value !== ""
      ? value
      : undefined;

/** The shared fields of a local item. The item is not changed. */
export function toSharedItemFields(item: ShoppingItem): SharedItemFields {
  return {
    circle: item.circle,
    eventDate: item.eventDate,
    block: item.block,
    number: item.number,
    title: item.title,
    quantity: item.quantity,
    priorityLevel: item.priorityLevel ?? "none",
    purchaseStatus: item.purchaseStatus,
    limitedPurchasedQuantity:
      item.purchaseStatus === "LimitedPurchase"
        ? (item.limitedPurchasedQuantity ?? null)
        : null,
    price: item.price,
    remarks: item.remarks,
    url: keptUrl(item.url ?? ""),
    protectionLevel: item.protectionLevel ?? null,
    source: item.source ?? null,
    sheetIdentityFingerprint:
      item.source === "app" ? null : (item.sheetIdentityFingerprint ?? null),
  };
}

const keptUrl = (url: string): string => (url.trim() === "" ? "" : url);

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length <= max;

/** Reads the shared fields of a received item; null when out of contract. */
export function parseSharedItemFields(value: unknown): SharedItemFields | null {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return null;
  const raw = value as Readonly<Record<string, unknown>>;
  const { circle, eventDate, block, number, title, remarks } = raw;
  const { quantity, priorityLevel, purchaseStatus, price } = raw;
  const { limitedPurchasedQuantity } = raw;
  // Absent in what a device stored before `sharing-fs-v2`: read as not set.
  const url = raw.url ?? "";
  const protectionLevel = raw.protectionLevel ?? null;
  const source = raw.source ?? null;
  const sheetIdentityFingerprint = raw.sheetIdentityFingerprint ?? null;
  if (!isText(url, SHARING_LIMITS.url)) return null;
  if (
    protectionLevel !== null &&
    !ProtectionLevels.includes(protectionLevel as ProtectionLevel)
  )
    return null;
  if (source !== null && !ItemSources.includes(source as ItemSource))
    return null;
  if (
    sheetIdentityFingerprint !== null &&
    !isText(sheetIdentityFingerprint, SHARING_LIMITS.sheetIdentityFingerprint)
  )
    return null;
  if (!isText(circle, SHARING_LIMITS.circle)) return null;
  if (!isText(eventDate, SHARING_LIMITS.eventDate)) return null;
  if (!isText(block, SHARING_LIMITS.block)) return null;
  if (!isText(number, SHARING_LIMITS.number)) return null;
  if (!isText(title, SHARING_LIMITS.title)) return null;
  if (!isText(remarks, SHARING_LIMITS.remarks)) return null;
  if (
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity < SHARING_LIMITS.quantityMin ||
    quantity > SHARING_LIMITS.quantityMax
  )
    return null;
  if (!PRIORITY_LEVELS.includes(priorityLevel as PriorityLevel)) return null;
  if (!PurchaseStatuses.includes(purchaseStatus as PurchaseStatus)) return null;
  if (purchaseStatus === "LimitedPurchase") {
    if (
      typeof limitedPurchasedQuantity !== "number" ||
      !Number.isInteger(limitedPurchasedQuantity) ||
      limitedPurchasedQuantity < 1 ||
      limitedPurchasedQuantity >= quantity
    )
      return null;
  } else if (limitedPurchasedQuantity !== null) return null;
  if (
    price !== null &&
    (typeof price !== "number" ||
      !Number.isFinite(price) ||
      price < SHARING_LIMITS.priceMin ||
      price > SHARING_LIMITS.priceMax)
  )
    return null;
  return {
    circle,
    eventDate,
    block,
    number,
    title,
    quantity,
    priorityLevel: priorityLevel as PriorityLevel,
    purchaseStatus: purchaseStatus as PurchaseStatus,
    limitedPurchasedQuantity:
      purchaseStatus === "LimitedPurchase"
        ? (limitedPurchasedQuantity as number)
        : null,
    price,
    remarks,
    url: keptUrl(url),
    protectionLevel: protectionLevel as ProtectionLevel | null,
    source: source as ItemSource | null,
    sheetIdentityFingerprint:
      source === "app" ? null : sheetIdentityFingerprint,
  };
}

export const sharedItemFieldsEqual = (
  a: SharedItemFields,
  b: SharedItemFields,
): boolean => SHARED_ITEM_FIELD_NAMES.every((name) => a[name] === b[name]);

/** A new local item made from a room's item. It keeps the room's item ID. */
export function toLocalItem(
  itemId: string,
  fields: SharedItemFields,
): ShoppingItem {
  const item: ShoppingItem = {
    id: itemId,
    circle: fields.circle,
    eventDate: fields.eventDate,
    block: fields.block,
    number: fields.number,
    title: fields.title,
    price: fields.price,
    purchaseStatus: fields.purchaseStatus,
    quantity: fields.quantity,
    remarks: fields.remarks,
    priorityLevel: fields.priorityLevel,
  };
  if (fields.limitedPurchasedQuantity !== null)
    item.limitedPurchasedQuantity = fields.limitedPurchasedQuantity;
  if (fields.url !== "") item.url = fields.url;
  if (fields.protectionLevel !== null)
    item.protectionLevel = fields.protectionLevel;
  if (fields.source !== null) item.source = fields.source;
  if (fields.sheetIdentityFingerprint !== null)
    item.sheetIdentityFingerprint = fields.sheetIdentityFingerprint;
  return item;
}

/**
 * The changes one device sends to a room (design chapter 9, protocol 5.4 and
 * 5.5), and the decision the sender makes inside the transaction after it
 * has read the item. Pure: no clock, no network, no storage.
 *
 * The server keeps the purchase record and the item's content apart: a
 * purchase update may change four fields only, and a content update must
 * leave those four as they are. One local change that touches both is
 * therefore sent as two operations.
 */
import {
  parseSharedItemFields,
  sharedItemFieldsEqual,
  type SharedItemFields,
} from "./sharedItem";

export const PURCHASE_FIELD_NAMES = [
  "purchaseStatus",
  "limitedPurchasedQuantity",
  "price",
  "remarks",
] as const satisfies readonly (keyof SharedItemFields)[];

export const CONTENT_FIELD_NAMES = [
  "circle",
  "eventDate",
  "block",
  "number",
  "title",
  "quantity",
  "priorityLevel",
] as const satisfies readonly (keyof SharedItemFields)[];

export type PurchaseFields = Pick<
  SharedItemFields,
  (typeof PURCHASE_FIELD_NAMES)[number]
>;
export type ContentFields = Pick<
  SharedItemFields,
  (typeof CONTENT_FIELD_NAMES)[number]
>;

export type ItemOperationKind = "create" | "content" | "purchase" | "delete";

/** The four kinds, by what they carry (the values after the change). */
export type ItemOperationChange =
  | { kind: "create"; fields: SharedItemFields }
  | { kind: "content"; fields: ContentFields }
  | { kind: "purchase"; fields: PurchaseFields }
  | { kind: "delete" };

/**
 * A change as the fields the device itself changed. What it does not name
 * stays as the item holds it. An operation is such a change that names
 * every field of its kind.
 */
export type ItemFieldChange =
  | { kind: "create"; fields: SharedItemFields }
  | { kind: "content"; fields: Partial<ContentFields> }
  | { kind: "purchase"; fields: Partial<PurchaseFields> }
  | { kind: "delete" };

/** One change of one item, as it is sent. */
export type ItemOperation = ItemOperationChange & {
  /** Issued by the device. A retry carries the same ID. */
  operationId: string;
  itemId: string;
  /** The `rowVersion` the change was made on; 0 for a new item. */
  expectedVersion: number;
};

/** What a room holds for one item, as far as the decision needs it. */
export interface ServerItemState {
  rowVersion: number;
  deleted: boolean;
  fields: SharedItemFields;
  lastOperationId: string;
}

export type OperationDecision =
  /** Not applied yet: write these values with this version. */
  | {
      outcome: "write";
      fields: SharedItemFields;
      rowVersion: number;
      deleted: boolean;
    }
  /** The server already holds this very operation (a retry). */
  | { outcome: "confirmed" }
  /** Another write brought the item to the state this one wants. */
  | { outcome: "same-state" }
  /** The item moved on to something else. Nothing is written. */
  | { outcome: "conflict" }
  /** The result would break the item's own rules. Nothing is written. */
  | { outcome: "invalid" };

export const purchaseFieldsOf = (fields: SharedItemFields): PurchaseFields => ({
  purchaseStatus: fields.purchaseStatus,
  limitedPurchasedQuantity: fields.limitedPurchasedQuantity,
  price: fields.price,
  remarks: fields.remarks,
});

export const contentFieldsOf = (fields: SharedItemFields): ContentFields => ({
  circle: fields.circle,
  eventDate: fields.eventDate,
  block: fields.block,
  number: fields.number,
  title: fields.title,
  quantity: fields.quantity,
  priorityLevel: fields.priorityLevel,
});

export const purchaseFieldsEqual = (
  a: SharedItemFields,
  b: PurchaseFields,
): boolean => PURCHASE_FIELD_NAMES.every((name) => a[name] === b[name]);

export const contentFieldsEqual = (
  a: SharedItemFields,
  b: ContentFields,
): boolean => CONTENT_FIELD_NAMES.every((name) => a[name] === b[name]);

/** Whether the values can be an item of a room (limits and invariants). */
export const isValidSharedItem = (fields: SharedItemFields): boolean =>
  parseSharedItemFields(fields) !== null;

/**
 * The item after the change. Null: the item does not exist afterwards (a
 * delete), or the change cannot be applied to nothing.
 */
export function applyItemChange(
  base: SharedItemFields | null,
  change: ItemFieldChange,
): SharedItemFields | null {
  if (change.kind === "create") return { ...change.fields };
  if (change.kind === "delete" || base === null) return null;
  return { ...base, ...change.fields };
}

/**
 * What a device changed, for sending it again on top of what the server
 * holds now (protocol 4.3): the fields in which `wanted` differs from
 * `base`, the state the device made its change on. The fields the device
 * left alone are not part of it, so another member's change of them stays.
 *
 * Null: the change cannot be told field by field (one of the three states
 * is "no such item"), or the touched fields do not fit what the server
 * holds (the result would break the item's own rules). The caller then
 * sends the change as a whole.
 */
export function touchedItemChanges(
  base: SharedItemFields | null,
  wanted: SharedItemFields | null,
  server: SharedItemFields | null,
): ItemFieldChange[] | null {
  if (base === null || wanted === null || server === null) return null;
  const content: Partial<ContentFields> = {};
  const purchase: Partial<PurchaseFields> = {};
  for (const name of CONTENT_FIELD_NAMES)
    if (wanted[name] !== base[name])
      Object.assign(content, { [name]: wanted[name] });
  for (const name of PURCHASE_FIELD_NAMES)
    if (wanted[name] !== base[name])
      Object.assign(purchase, { [name]: wanted[name] });
  if (!isValidSharedItem({ ...server, ...content, ...purchase })) return null;
  const changes: ItemFieldChange[] = [];
  if (Object.keys(content).length)
    changes.push({ kind: "content", fields: content });
  if (Object.keys(purchase).length)
    changes.push({ kind: "purchase", fields: purchase });
  return changes;
}

/**
 * Steps 2 to 4 of protocol 5.4, for one item read inside the transaction.
 * `current` is null when the room holds no such item.
 */
export function decideItemOperation(
  current: ServerItemState | null,
  operation: ItemOperation,
): OperationDecision {
  if (operation.kind === "create") {
    if (current === null)
      return isValidSharedItem(operation.fields)
        ? {
            outcome: "write",
            fields: { ...operation.fields },
            rowVersion: 1,
            deleted: false,
          }
        : { outcome: "invalid" };
    if (current.lastOperationId === operation.operationId)
      return { outcome: "confirmed" };
    return !current.deleted &&
      sharedItemFieldsEqual(current.fields, operation.fields)
      ? { outcome: "same-state" }
      : { outcome: "conflict" };
  }
  if (current === null) return { outcome: "conflict" };
  if (current.lastOperationId === operation.operationId)
    return { outcome: "confirmed" };
  if (current.deleted)
    return operation.kind === "delete"
      ? { outcome: "same-state" }
      : { outcome: "conflict" };
  const sameState =
    operation.kind === "purchase"
      ? purchaseFieldsEqual(current.fields, operation.fields)
      : operation.kind === "content"
        ? contentFieldsEqual(current.fields, operation.fields)
        : false;
  if (current.rowVersion !== operation.expectedVersion)
    return sameState ? { outcome: "same-state" } : { outcome: "conflict" };
  if (operation.kind === "delete")
    return {
      outcome: "write",
      fields: current.fields,
      rowVersion: current.rowVersion + 1,
      deleted: true,
    };
  const fields = { ...current.fields, ...operation.fields };
  return isValidSharedItem(fields)
    ? {
        outcome: "write",
        fields,
        rowVersion: current.rowVersion + 1,
        deleted: false,
      }
    : { outcome: "invalid" };
}

/**
 * The changes that turn `from` into `to`, in an order in which every step
 * leaves a valid item. Null stands for "no such item". Empty: no change.
 *
 * A change of the planned quantity together with the limited-purchase count
 * can be valid only in one order (the count must stay below the quantity).
 */
export function diffItemChanges(
  from: SharedItemFields | null,
  to: SharedItemFields | null,
): ItemOperationChange[] {
  if (to === null) return from === null ? [] : [{ kind: "delete" }];
  if (from === null) return [{ kind: "create", fields: { ...to } }];
  const content: ItemOperationChange = {
    kind: "content",
    fields: contentFieldsOf(to),
  };
  const purchase: ItemOperationChange = {
    kind: "purchase",
    fields: purchaseFieldsOf(to),
  };
  if (purchaseFieldsEqual(from, to))
    return contentFieldsEqual(from, to) ? [] : [content];
  if (contentFieldsEqual(from, to)) return [purchase];
  const contentFirst = isValidSharedItem({ ...from, ...contentFieldsOf(to) });
  return contentFirst ? [content, purchase] : [purchase, content];
}

/** Consecutive pieces of at most `size` entries. */
export function chunkOperations<T>(entries: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < entries.length; index += size)
    chunks.push(entries.slice(index, index + size));
  return chunks;
}

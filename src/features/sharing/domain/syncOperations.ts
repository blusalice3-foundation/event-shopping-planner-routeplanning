/**
 * The changes one device sends to a room (design chapter 9, protocol 5.4 and
 * 5.5), and the decision the sender makes inside the transaction after it
 * has read the item. Pure: no clock, no network, no storage.
 *
 * The server keeps the purchase record and the item's content apart: a
 * purchase update may change four fields only, and a content update must
 * leave those four as they are. One local change that touches both is
 * therefore sent as two operations.
 *
 * One thing crosses that line (SHR-DEV-003): the app raises the protection
 * of an item from "none" to "deletable" when a purchase is recorded in the
 * execute or focus mode. That raise travels with the purchase update that
 * records the purchase (`raise`), so every member's device can make it.
 * Every other change of the protection level is content, and the host's:
 * also the same step from "none" to "deletable" when the purchase record
 * stays as it is, so it never names anyone as the one who recorded a
 * purchase.
 */
import {
  effectiveProtectionLevel,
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
  "url",
  "protectionLevel",
  "source",
  "sheetIdentityFingerprint",
] as const satisfies readonly (keyof SharedItemFields)[];

/**
 * The content fields a device is restored from (SHR-DEV-001). A device that
 * is not the host's never has a say in them: what it holds of them when it
 * links a room is replaced by the room's (SHR-DEV-002).
 */
export const RESTORED_FIELD_NAMES = [
  "url",
  "protectionLevel",
  "source",
  "sheetIdentityFingerprint",
] as const satisfies readonly (typeof CONTENT_FIELD_NAMES)[number][];

/**
 * The same for an item the device's account holds for another member
 * (received in a handoff, or taken over): the URL is then the device's to
 * change as well (SHR-DEC-262, 266), and the rest stays the room's.
 */
export const HOLDER_KEPT_RESTORED_FIELD_NAMES = [
  "protectionLevel",
  "source",
  "sheetIdentityFingerprint",
] as const satisfies readonly (typeof RESTORED_FIELD_NAMES)[number][];

export type PurchaseFields = Pick<
  SharedItemFields,
  (typeof PURCHASE_FIELD_NAMES)[number]
>;
export type ContentFields = Pick<
  SharedItemFields,
  (typeof CONTENT_FIELD_NAMES)[number]
>;

export type ItemOperationKind = "create" | "content" | "purchase" | "delete";

/**
 * The four kinds, by what they carry (the values after the change). `raise`
 * on a purchase update: the protection goes to "deletable" if the item's
 * level is "none" at that moment, and stays as it is otherwise.
 */
export type ItemOperationChange =
  | { kind: "create"; fields: SharedItemFields }
  | { kind: "content"; fields: ContentFields }
  | { kind: "purchase"; fields: PurchaseFields; raise?: true }
  | { kind: "delete" };

/**
 * A change as the fields the device itself changed. What it does not name
 * stays as the item holds it. An operation is such a change that names
 * every field of its kind.
 */
export type ItemFieldChange =
  | { kind: "create"; fields: SharedItemFields }
  | { kind: "content"; fields: Partial<ContentFields> }
  | { kind: "purchase"; fields: Partial<PurchaseFields>; raise?: true }
  | { kind: "delete" };

/** One change of one item, as it is sent. */
export type ItemOperation = ItemOperationChange & {
  /** Issued by the device. A retry carries the same ID. */
  operationId: string;
  itemId: string;
  /** The `rowVersion` the change was made on; 0 for a new item. */
  expectedVersion: number;
  /**
   * On a content update of an item the sender did not add and is not the
   * host of: the member the sender holds the item from (SHR-DEC-262, 268).
   * The rules read the handoff of that member and the item as the proof
   * that the sender may change the content (protocol 3.5). Set when the
   * operation is sent.
   */
  heldFromUid?: string;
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
  url: fields.url,
  protectionLevel: fields.protectionLevel,
  source: fields.source,
  sheetIdentityFingerprint: fields.sheetIdentityFingerprint,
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
 * Whether `to` holds the protection the app's raise leaves on `from`: the
 * level "deletable" on an item whose level was "none" (set, or by default),
 * together with a change of the purchase record. The server's rules accept
 * this step of the level under a purchase update, and no other.
 */
export const isProtectionRaise = (
  from: SharedItemFields,
  to: SharedItemFields,
): boolean =>
  to.protectionLevel === "deletable" &&
  effectiveProtectionLevel(from) === "none" &&
  !purchaseFieldsEqual(from, to);

/**
 * Whether `to` holds the raise the app makes by itself when the planned
 * quantity is changed in the execute or the focus mode: the level
 * "deletable" on an item whose level was "none", together with a change of
 * the quantity and none of the purchase record (with one, the raise is
 * `isProtectionRaise`, and goes with the purchase update).
 *
 * The server's rules take no change of the level in a content update of
 * whoever holds the item for another member (SHR-DEC-265). On such a device
 * this raise is therefore not a change of the level by the user: the
 * quantity is the device's to change, and the level stays the room's.
 */
export const isQuantityRaise = (
  from: SharedItemFields,
  to: SharedItemFields,
): boolean =>
  to.protectionLevel === "deletable" &&
  effectiveProtectionLevel(from) === "none" &&
  from.quantity !== to.quantity &&
  purchaseFieldsEqual(from, to);

/**
 * `base` with the purchase record of `local`, and with the raise of the
 * protection when `local` holds one: the part of a device's change that
 * every member may make.
 */
export const withPurchaseOf = (
  base: SharedItemFields,
  local: SharedItemFields,
): SharedItemFields => ({
  ...base,
  ...purchaseFieldsOf(local),
  protectionLevel: isProtectionRaise(base, local)
    ? local.protectionLevel
    : base.protectionLevel,
});

/**
 * The change without the raise of the protection. A raise that did not land
 * is never put to the user as a question (SHR-DEV-003): whether the room
 * holds what a device changed is told without it, and the device then
 * follows the level the room holds.
 */
export const withoutRaise = (change: ItemFieldChange): ItemFieldChange =>
  change.kind === "purchase" && change.raise
    ? { kind: "purchase", fields: change.fields }
    : change;

/**
 * Whether the content update changes nothing of `on` outside the fields a
 * device is restored from (`RESTORED_FIELD_NAMES`, or the narrower list for
 * an item the account holds for another member).
 */
export const changesRestoredFieldsOnly = (
  change: ItemFieldChange,
  on: SharedItemFields | null,
  restored: readonly string[] = RESTORED_FIELD_NAMES,
): boolean =>
  change.kind === "content" &&
  on !== null &&
  CONTENT_FIELD_NAMES.every(
    (name) =>
      restored.includes(name) ||
      !(name in change.fields) ||
      change.fields[name] === on[name],
  );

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
  const next: SharedItemFields = { ...base, ...change.fields };
  if (
    change.kind === "purchase" &&
    change.raise &&
    effectiveProtectionLevel(base) === "none"
  )
    next.protectionLevel = "deletable";
  return next;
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
 *
 * A raise of the protection (`isProtectionRaise`) stays with the purchase
 * update: sent again, it raises the level only if the item's level is
 * "none" by then.
 */
export function touchedItemChanges(
  base: SharedItemFields | null,
  wanted: SharedItemFields | null,
  server: SharedItemFields | null,
): ItemFieldChange[] | null {
  if (base === null || wanted === null || server === null) return null;
  const content: Partial<ContentFields> = {};
  const purchase: Partial<PurchaseFields> = {};
  const raise = isProtectionRaise(base, wanted);
  for (const name of CONTENT_FIELD_NAMES)
    if (wanted[name] !== base[name] && !(raise && name === "protectionLevel"))
      Object.assign(content, { [name]: wanted[name] });
  for (const name of PURCHASE_FIELD_NAMES)
    if (wanted[name] !== base[name])
      Object.assign(purchase, { [name]: wanted[name] });
  if (!isValidSharedItem({ ...server, ...content, ...purchase })) return null;
  const changes: ItemFieldChange[] = [];
  if (Object.keys(content).length)
    changes.push({ kind: "content", fields: content });
  if (Object.keys(purchase).length)
    changes.push({
      kind: "purchase",
      fields: purchase,
      ...(raise ? { raise: true as const } : {}),
    });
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
      ? // The raise is not part of it: the level the room holds stands.
        purchaseFieldsEqual(current.fields, operation.fields)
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
  const fields = applyItemChange(current.fields, operation) ?? current.fields;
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
 *
 * A raise of the protection (`isProtectionRaise`) goes with the purchase
 * update: a content update that comes first leaves the level as it was.
 */
export function diffItemChanges(
  from: SharedItemFields | null,
  to: SharedItemFields | null,
): ItemOperationChange[] {
  if (to === null) return from === null ? [] : [{ kind: "delete" }];
  if (from === null) return [{ kind: "create", fields: { ...to } }];
  const raise = isProtectionRaise(from, to);
  const before: ContentFields = raise
    ? { ...contentFieldsOf(to), protectionLevel: from.protectionLevel }
    : contentFieldsOf(to);
  const purchase: ItemOperationChange = {
    kind: "purchase",
    fields: purchaseFieldsOf(to),
    ...(raise ? { raise: true as const } : {}),
  };
  const contentSame = contentFieldsEqual(from, before);
  if (purchaseFieldsEqual(from, to))
    return contentSame ? [] : [{ kind: "content", fields: before }];
  if (contentSame) return [purchase];
  return isValidSharedItem({ ...from, ...before })
    ? [{ kind: "content", fields: before }, purchase]
    : [purchase, { kind: "content", fields: contentFieldsOf(to) }];
}

/** Consecutive pieces of at most `size` entries. */
export function chunkOperations<T>(entries: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < entries.length; index += size)
    chunks.push(entries.slice(index, index + size));
  return chunks;
}

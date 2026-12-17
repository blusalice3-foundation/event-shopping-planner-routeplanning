/**
 * The changes of this device the server has not confirmed, as the sharing
 * database keeps them (design 10.2, protocol 4.3). Pure: no clock, no
 * network, no storage.
 *
 * Only changes of the purchase record are kept (SHR-OFF-001). A record this
 * version cannot read is never repaired, guessed at or sent.
 */
import { PurchaseStatuses, type PurchaseStatus } from "../../../types/item";
import {
  SHARING_RECORD_SCHEMA_VERSION,
  type OutboxRecord,
  type OutboxState,
} from "../types";
import type { SharingServerErrorCode } from "./serverErrors";
import type { ItemOperation, PurchaseFields } from "./syncOperations";

/** A record of the outbox with its purchase fields read. */
export type ReadOutboxRecord = Omit<OutboxRecord, "fields"> & {
  fields: PurchaseFields;
};

const OUTBOX_STATES: readonly OutboxState[] = [
  "queued",
  "sending",
  "outcome_unknown",
  "blocked",
];

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

function readPurchaseFields(value: unknown): PurchaseFields | null {
  if (value === null || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const { purchaseStatus, limitedPurchasedQuantity, price, remarks } = raw;
  if (!PurchaseStatuses.includes(purchaseStatus as PurchaseStatus)) return null;
  if (limitedPurchasedQuantity !== null && !isCount(limitedPurchasedQuantity))
    return null;
  if (price !== null && (typeof price !== "number" || !Number.isFinite(price)))
    return null;
  if (typeof remarks !== "string") return null;
  return {
    purchaseStatus: purchaseStatus as PurchaseStatus,
    limitedPurchasedQuantity,
    price,
    remarks,
  };
}

/** A stored record of `roomId`, or null when this version cannot read it. */
export function readOutboxRecord(
  value: unknown,
  roomId: string,
): ReadOutboxRecord | null {
  if (value === null || typeof value !== "object") return null;
  const record = value as Partial<OutboxRecord>;
  if (
    record.schemaVersion !== SHARING_RECORD_SCHEMA_VERSION ||
    record.roomId !== roomId ||
    typeof record.operationId !== "string" ||
    record.operationId === "" ||
    typeof record.uid !== "string" ||
    record.uid === "" ||
    typeof record.itemId !== "string" ||
    record.kind !== "purchase" ||
    !isCount(record.expectedVersion) ||
    !OUTBOX_STATES.includes(record.state as OutboxState) ||
    (record.blockedCode !== null && typeof record.blockedCode !== "string") ||
    !isCount(record.createdAt) ||
    !isCount(record.attempts) ||
    (record.lastAttemptAt !== null && !isCount(record.lastAttemptAt)) ||
    (record.raise !== undefined && record.raise !== true)
  )
    return null;
  const fields = readPurchaseFields(record.fields);
  if (!fields) return null;
  return { ...(record as OutboxRecord), fields };
}

/** The operation a record carries: the same ID and the same values. */
export const operationOfRecord = (record: ReadOutboxRecord): ItemOperation => ({
  kind: "purchase",
  fields: record.fields,
  ...(record.raise ? { raise: true as const } : {}),
  operationId: record.operationId,
  itemId: record.itemId,
  expectedVersion: record.expectedVersion,
});

/**
 * The reasons a room stops for which the same operations may go on once the
 * reason is gone (protocol 4.3): the login, the server's switch, a room
 * still being set up. After any other stop the operations are not sent
 * again: what the device holds by then is shown to the user first.
 */
const RESUMABLE_STOP_CODES: readonly SharingServerErrorCode[] = [
  "not_authenticated",
  "sharing_disabled",
  "room_initializing",
];

/** `code` null: the room stopped because its event is not here. */
export const isResumableStop = (code: SharingServerErrorCode | null): boolean =>
  code !== null && RESUMABLE_STOP_CODES.includes(code);

/** Whether a blocked record may be sent again when its room is followed again. */
export const isResumableBlock = (record: ReadOutboxRecord): boolean =>
  record.state !== "blocked" ||
  RESUMABLE_STOP_CODES.includes(record.blockedCode as SharingServerErrorCode);

/** What the screens show of a room's outbox while no session follows it. */
export interface OutboxSummary {
  /** Not sent yet, or blocked. */
  unsent: number;
  /** Sent without an answer. */
  unknown: number;
  /** Records this version cannot read; they are never sent. */
  unreadable: number;
}

export const EMPTY_OUTBOX_SUMMARY: OutboxSummary = {
  unsent: 0,
  unknown: 0,
  unreadable: 0,
};

export function summarizeOutbox(
  stored: readonly unknown[],
  roomId: string,
): OutboxSummary {
  const summary = { ...EMPTY_OUTBOX_SUMMARY };
  for (const value of stored) {
    const record = readOutboxRecord(value, roomId);
    if (!record) summary.unreadable += 1;
    // A request that was on its way when the tab ended has no answer either.
    else if (record.state === "outcome_unknown" || record.state === "sending")
      summary.unknown += 1;
    else summary.unsent += 1;
  }
  return summary;
}

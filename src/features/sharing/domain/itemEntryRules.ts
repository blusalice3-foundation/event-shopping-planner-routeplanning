/**
 * The rules of a shared event at the places where an item is entered
 * (SHR-DATA-008, SHR-DATA-010): a device that is not the host is stopped
 * before it changes the content, adds or deletes, and an entry over a limit
 * of the room is refused where it is typed. The check before saving
 * (`itemChangeGuard`) stays behind these as the last stop.
 */
import type {
  ItemEntryRules,
  ItemEntryTextField,
} from "../../../app/ports/ItemEntryRulesPort";
import type { SharingRole } from "../types";
import {
  MEMBER_ADD_REASON,
  MEMBER_CONTENT_REASON,
  MEMBER_DELETE_REASON,
  UNKNOWN_ROLE_REASON,
} from "./itemChangeGuard";
import { SHARING_LIMITS } from "./shareability";

const FIELD_LABELS: Readonly<Record<ItemEntryTextField, string>> = {
  circle: "サークル名",
  title: "タイトル",
  remarks: "備考",
  block: "ブロック",
  number: "ナンバー",
  eventDate: "参加日",
  url: "URL",
};

const count = (value: number): string => value.toLocaleString("ja-JP");

export const sharedTextLimitReason = (field: ItemEntryTextField): string =>
  `共有中のイベントでは、${FIELD_LABELS[field]}は${count(SHARING_LIMITS[field])}文字までです。`;
export const SHARED_QUANTITY_LIMIT_REASON = `共有中のイベントでは、数量は${SHARING_LIMITS.quantityMin}〜${SHARING_LIMITS.quantityMax}です。`;
export const SHARED_PRICE_LIMIT_REASON = `共有中のイベントでは、金額は${count(SHARING_LIMITS.priceMax)}円までです。`;

const textRefusal = (
  field: ItemEntryTextField,
  value: string,
): string | null =>
  value.length > SHARING_LIMITS[field] ? sharedTextLimitReason(field) : null;
const quantityRefusal = (value: number): string | null =>
  value > SHARING_LIMITS.quantityMax ? SHARED_QUANTITY_LIMIT_REASON : null;
const priceRefusal = (value: number): string | null =>
  value > SHARING_LIMITS.priceMax ? SHARED_PRICE_LIMIT_REASON : null;

const limits = { textRefusal, quantityRefusal, priceRefusal };

/** SHR-MAP-002: shown where a member's device stops a change of a map. */
export const MEMBER_MAP_LAYOUT_REASON =
  "共有中のイベントでは、地図の取り込み、ブロックとホールの編集、使う地図の選択、ホールへの割り当ての変更は、共有を作成した人だけができます。";

const HOST_RULES: ItemEntryRules = Object.freeze({
  contentBlockedReason: null,
  addBlockedReason: null,
  deleteBlockedReason: null,
  mapLayoutBlockedReason: null,
  ...limits,
});
const MEMBER_RULES: ItemEntryRules = Object.freeze({
  contentBlockedReason: MEMBER_CONTENT_REASON,
  addBlockedReason: MEMBER_ADD_REASON,
  deleteBlockedReason: MEMBER_DELETE_REASON,
  mapLayoutBlockedReason: MEMBER_MAP_LAYOUT_REASON,
  ...limits,
});
const UNKNOWN_ROLE_RULES: ItemEntryRules = Object.freeze({
  contentBlockedReason: UNKNOWN_ROLE_REASON,
  addBlockedReason: UNKNOWN_ROLE_REASON,
  deleteBlockedReason: UNKNOWN_ROLE_REASON,
  mapLayoutBlockedReason: UNKNOWN_ROLE_REASON,
  ...limits,
});

/**
 * The rules for an event this device follows a room for. The same object is
 * returned for the same role, so a screen that reads it is not drawn again
 * without a change.
 */
export function sharedItemEntryRules(role: SharingRole | null): ItemEntryRules {
  if (role === "host") return HOST_RULES;
  return role === "member" ? MEMBER_RULES : UNKNOWN_ROLE_RULES;
}

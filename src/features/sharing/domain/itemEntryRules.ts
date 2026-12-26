/**
 * The rules of a shared event at the places where an item is entered
 * (SHR-DATA-008, SHR-DATA-010): a device that is not the host is stopped
 * before it changes the content, adds or deletes, and an entry over a limit
 * of the room is refused where it is typed. The check before saving
 * (`itemChangeGuard`) stays behind these as the last stop.
 *
 * Since `sharing-fs-v3` a member adds one item at a time and changes and
 * deletes what its account added (SHR-ADD-001 to SHR-ADD-005). The rules
 * for that are here; a screen gets them once it asks with the state of the
 * room (`sharedItemEntryRules`).
 */
import type {
  ItemEntryRules,
  ItemEntryTextField,
} from "../../../app/ports/ItemEntryRulesPort";
import type { SharingRole } from "../types";
import {
  HOLDER_OWNER_FIELDS_NOTE,
  HOLDER_OWNER_FIELDS_REASON,
  MEMBER_ADD_REASON,
  MEMBER_BULK_ADD_REASON,
  MEMBER_CONTENT_REASON,
  MEMBER_DELETE_REASON,
  MEMBER_NEW_DAY_REASON,
  MEMBER_SHEET_UPDATE_REASON,
  UNKNOWN_ROLE_REASON,
  memberAddBlockedReason,
} from "./itemChangeGuard";
import { SHARING_LIMITS } from "./shareability";
import type { MemberAddState } from "./syncState";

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

// What every device of a room is held to, whatever its role. The room takes
// an item bought in part only with the number bought (`shareability.ts`,
// and the rules of the server), so no form offers to enter it later.
const limits = {
  textRefusal,
  quantityRefusal,
  priceRefusal,
  limitedCountRequired: true as const,
};

/** SHR-MAP-002: shown where a member's device stops a change of a map. */
export const MEMBER_MAP_LAYOUT_REASON =
  "共有中のイベントでは、地図の取り込み、ブロックとホールの編集、使う地図の選択、ホールへの割り当ての変更は、共有を作成した人だけができます。";

const allowed = (): null => null;

const HOST_RULES: ItemEntryRules = Object.freeze({
  contentBlockedReason: null,
  addBlockedReason: null,
  bulkAddBlockedReason: null,
  deleteBlockedReason: null,
  itemContentBlockedReason: allowed,
  itemOwnerFieldsBlockedReason: allowed,
  itemDeleteBlockedReason: allowed,
  newDayBlockedReason: null,
  sheetUpdateBlockedReason: null,
  mapLayoutBlockedReason: null,
  ...limits,
});
/**
 * A member's device with its entries closed, as they were before
 * `sharing-fs-v3`: every item is taken as another account's.
 */
const MEMBER_RULES: ItemEntryRules = Object.freeze({
  contentBlockedReason: MEMBER_CONTENT_REASON,
  addBlockedReason: MEMBER_ADD_REASON,
  bulkAddBlockedReason: MEMBER_ADD_REASON,
  deleteBlockedReason: MEMBER_DELETE_REASON,
  itemContentBlockedReason: () => MEMBER_CONTENT_REASON,
  itemOwnerFieldsBlockedReason: () => MEMBER_CONTENT_REASON,
  itemDeleteBlockedReason: () => MEMBER_DELETE_REASON,
  newDayBlockedReason: MEMBER_NEW_DAY_REASON,
  sheetUpdateBlockedReason: MEMBER_SHEET_UPDATE_REASON,
  mapLayoutBlockedReason: MEMBER_MAP_LAYOUT_REASON,
  ...limits,
});
const UNKNOWN_ROLE_RULES: ItemEntryRules = Object.freeze({
  contentBlockedReason: UNKNOWN_ROLE_REASON,
  addBlockedReason: UNKNOWN_ROLE_REASON,
  bulkAddBlockedReason: UNKNOWN_ROLE_REASON,
  deleteBlockedReason: UNKNOWN_ROLE_REASON,
  itemContentBlockedReason: () => UNKNOWN_ROLE_REASON,
  itemOwnerFieldsBlockedReason: () => UNKNOWN_ROLE_REASON,
  itemDeleteBlockedReason: () => UNKNOWN_ROLE_REASON,
  newDayBlockedReason: UNKNOWN_ROLE_REASON,
  sheetUpdateBlockedReason: UNKNOWN_ROLE_REASON,
  mapLayoutBlockedReason: UNKNOWN_ROLE_REASON,
  ...limits,
});

/**
 * A member's device with what `sharing-fs-v3` lets it do (SHR-ADD-001 to
 * SHR-ADD-005): it adds one item at a time while the room can take it, and
 * changes and deletes the items its account added. Since `sharing-fs-v4` it
 * also changes the content of an item it holds for another member, but not
 * the day and the protection level of it (SHR-DEC-262, 265, 266). One object
 * per state of the room, made once: adding an item makes no new rules.
 */
const memberAddingRules = (state: MemberAddState): ItemEntryRules =>
  Object.freeze({
    contentBlockedReason: MEMBER_CONTENT_REASON,
    addBlockedReason: memberAddBlockedReason(state),
    bulkAddBlockedReason: MEMBER_BULK_ADD_REASON,
    deleteBlockedReason: MEMBER_DELETE_REASON,
    itemContentBlockedReason: (own: boolean, held = false) =>
      own || held ? null : MEMBER_CONTENT_REASON,
    itemOwnerFieldsBlockedReason: (own: boolean) =>
      own ? null : HOLDER_OWNER_FIELDS_REASON,
    itemOwnerFieldsNote: (own: boolean) =>
      own ? null : HOLDER_OWNER_FIELDS_NOTE,
    itemDeleteBlockedReason: (own: boolean) =>
      own ? null : MEMBER_DELETE_REASON,
    newDayBlockedReason: MEMBER_NEW_DAY_REASON,
    sheetUpdateBlockedReason: MEMBER_SHEET_UPDATE_REASON,
    mapLayoutBlockedReason: MEMBER_MAP_LAYOUT_REASON,
    ...limits,
  });
const MEMBER_ADDING_RULES: Readonly<Record<MemberAddState, ItemEntryRules>> = {
  open: memberAddingRules("open"),
  "own-limit": memberAddingRules("own-limit"),
  "room-limit": memberAddingRules("room-limit"),
  unready: memberAddingRules("unready"),
};

/**
 * The rules for an event this device follows a room for. The same object is
 * returned for the same arguments, so a screen that reads it is not drawn
 * again without a change.
 *
 * `memberAdd`: for a member who is not the host, whether the room can take
 * an add now (`RoomSyncView.memberAdd`). With it the member's device adds
 * and changes its own items; without it the entries of a member's device
 * stay closed, as before `sharing-fs-v3`.
 */
export function sharedItemEntryRules(
  role: SharingRole | null,
  memberAdd?: MemberAddState,
): ItemEntryRules {
  if (role === "host") return HOST_RULES;
  if (role !== "member") return UNKNOWN_ROLE_RULES;
  return memberAdd === undefined
    ? MEMBER_RULES
    : MEMBER_ADDING_RULES[memberAdd];
}

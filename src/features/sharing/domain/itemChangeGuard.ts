/**
 * What a device may change in an item of a shared event, checked where the
 * edit is made (SHR-DATA-008, SHR-DATA-010). The server's rules decide in
 * the end; this stops an edit before it is saved, with the reason.
 */
import type { ShoppingItem } from "../../../types/item";
import type { SharingRole } from "../types";
import {
  describeShareabilityIssue,
  findItemShareabilityIssues,
  SHARING_LIMITS,
} from "./shareability";
import { sharedItemFieldsEqual, toSharedItemFields } from "./sharedItem";
import { withPurchaseOf } from "./syncOperations";
import type { MemberAddState } from "./syncState";

/**
 * For a member's device whose entries are closed (`sharedItemEntryRules`
 * without the state of the room). The screens of the app do not show it any
 * more: a member adds one item at a time (SHR-ADD-001).
 */
export const MEMBER_ADD_REASON =
  "共有中のイベントでは、品目の追加は、共有を作成した人だけができます。";
/** SHR-ADD-004: a member deletes only what its own account added. */
export const MEMBER_DELETE_REASON =
  "共有中のイベントでは、ほかの人が追加した品目の削除は、共有を作成した人と、その品目を追加した人だけができます。";
/** SHR-ADD-004: a member changes the content only of what its own account added. */
export const MEMBER_CONTENT_REASON =
  "共有中のイベントでは、ほかの人が追加した品目の内容（サークル名、参加日、ブロック、ナンバー、タイトル、数量、優先度、URL、保護設定）の変更は、共有を作成した人と、その品目を追加した人だけができます。購入の状態、金額、備考は変更できます。";
/** Shown where a member starts the update of the event from its sheet. */
export const MEMBER_SHEET_UPDATE_REASON =
  "共有中のイベントでは、表からの「アイテム更新」は、共有を作成した人だけができます。";
/** SHR-ADD-002: a member's item goes to a day the event already has. */
export const MEMBER_NEW_DAY_REASON =
  "共有中のイベントでは、新しい参加日を作れるのは、共有を作成した人だけです。参加日は、このイベントに既にある日から選んでください。";
export const UNKNOWN_ROLE_REASON =
  "このイベントは共有中ですが、この端末の役割を確認できていません。共有の画面を開いて確かめてください。";
/** SHR-ADD-002: several items at once, or an item that was not added in the app. */
export const MEMBER_BULK_ADD_REASON =
  "共有中のイベントでは、まとめての追加（表やファイルからの取り込み、複数の品目の追加）は、共有を作成した人だけができます。品目は、1件ずつ追加できます。";
/** SHR-ADD-005: the account has added its 50 items to the room. */
export const MEMBER_ADD_OWN_LIMIT_REASON = `この共有には、1人が${SHARING_LIMITS.memberAddedItemCount}件まで品目を追加できます（削除した品目も数えます）。上限に達したため、これ以上は追加できません。`;
/** SHR-ADD-005: the room holds its 300 items. */
export const MEMBER_ADD_ROOM_LIMIT_REASON = `この共有の品目が、上限の${SHARING_LIMITS.roomItemCount}件に達しているため、追加できません。`;
/** The room has stopped, or the event has not been compared with it yet. */
export const MEMBER_ADD_UNREADY_REASON =
  "共有の状態を確認できていないため、いまは品目を追加できません。共有の画面で状態を確かめてから、もう一度お試しください。";

/**
 * Why a member who is not the host cannot add an item now, or null
 * (`MemberAddState`; SHR-ADD-005). Without a state nothing is known of the
 * room: the add is refused like one in a room that has stopped.
 */
export const memberAddBlockedReason = (
  state: MemberAddState | undefined,
): string | null =>
  state === "open"
    ? null
    : state === "own-limit"
      ? MEMBER_ADD_OWN_LIMIT_REASON
      : state === "room-limit"
        ? MEMBER_ADD_ROOM_LIMIT_REASON
        : MEMBER_ADD_UNREADY_REASON;

/**
 * Why the change of one item is refused, or null. `previous` is null for a
 * new item and `next` is null for a removed one. Fields that are not shared
 * (the hall choice of this device, for example) are never checked.
 *
 * A device that is not the host's changes the purchase record of every item.
 * The one step of the protection level the app makes by itself when a
 * purchase is recorded ("none" to "deletable") goes with it (SHR-DEV-003).
 *
 * Since `sharing-fs-v3` such a device also adds an item of the app
 * (SHR-ADD-001; how many at a time is checked for the save as a whole, see
 * `sharedItemAdditionsBlockedReason`), and changes and deletes an item its
 * account added (`own`; SHR-ADD-004), but not where the item came from. A
 * device whose role is not known does none of this.
 */
export function sharedItemChangeBlockedReason(
  role: SharingRole | null,
  previous: ShoppingItem | null,
  next: ShoppingItem | null,
  own = false,
): string | null {
  if (role !== "host" && role !== "member" && (!previous || !next))
    return UNKNOWN_ROLE_REASON;
  if (role === "member") {
    // An item from a sheet or a file is the host's to add (SHR-ADD-002).
    if (!previous && next && toSharedItemFields(next).source !== "app")
      return MEMBER_BULK_ADD_REASON;
    if (previous && !next && !own) return MEMBER_DELETE_REASON;
  }
  if (!next) return null;
  const after = toSharedItemFields(next);
  if (previous) {
    const before = toSharedItemFields(previous);
    if (sharedItemFieldsEqual(before, after)) return null;
    if (
      role !== "host" &&
      !sharedItemFieldsEqual(withPurchaseOf(before, after), after)
    ) {
      if (role !== "member") return UNKNOWN_ROLE_REASON;
      if (
        !own ||
        before.source !== after.source ||
        before.sheetIdentityFingerprint !== after.sheetIdentityFingerprint
      )
        return MEMBER_CONTENT_REASON;
    }
  }
  // A value over a limit of the room is stopped here, not shortened.
  const issue = findItemShareabilityIssues(next, 0)[0];
  return issue
    ? `共有中のイベントでは保存できません。${describeShareabilityIssue(issue).replace(/^1件目: /u, "")}`
    : null;
}

/**
 * Why a save that adds `addedCount` items to a shared event is refused, or
 * null. Asked once per save, after every single change has passed
 * `sharedItemChangeBlockedReason`.
 *
 * A member who is not the host adds one item per save (SHR-ADD-001,
 * SHR-ADD-002), and only while the room can take it (`memberAdd`,
 * SHR-ADD-005). The host is not limited here; neither is a device whose
 * role is not known, which was refused item by item.
 */
export function sharedItemAdditionsBlockedReason(
  role: SharingRole | null,
  addedCount: number,
  memberAdd: MemberAddState | undefined,
): string | null {
  if (role !== "member" || addedCount === 0) return null;
  return addedCount > 1
    ? MEMBER_BULK_ADD_REASON
    : memberAddBlockedReason(memberAdd);
}

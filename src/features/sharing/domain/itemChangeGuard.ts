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
} from "./shareability";
import { sharedItemFieldsEqual, toSharedItemFields } from "./sharedItem";
import { withPurchaseOf } from "./syncOperations";

export const MEMBER_ADD_REASON =
  "共有中のイベントでは、品目の追加は、共有を作成した人だけができます。";
export const MEMBER_DELETE_REASON =
  "共有中のイベントでは、品目の削除は、共有を作成した人だけができます。";
export const MEMBER_CONTENT_REASON =
  "共有中のイベントでは、品目の内容（サークル名、参加日、ブロック、ナンバー、タイトル、数量、優先度、URL、保護設定）の変更は、共有を作成した人だけができます。購入の状態、金額、備考は変更できます。";
export const UNKNOWN_ROLE_REASON =
  "このイベントは共有中ですが、この端末の役割を確認できていません。共有の画面を開いて確かめてください。";

/**
 * Why the change of one item is refused, or null. `previous` is null for a
 * new item and `next` is null for a removed one. Fields that are not shared
 * (the hall choice of this device, for example) are never checked.
 *
 * A device that is not the host's changes the purchase record only. The one
 * step of the protection level the app makes by itself when a purchase is
 * recorded ("none" to "deletable") goes with it (SHR-DEV-003).
 */
export function sharedItemChangeBlockedReason(
  role: SharingRole | null,
  previous: ShoppingItem | null,
  next: ShoppingItem | null,
): string | null {
  if (role !== "host") {
    if (!previous)
      return role === "member" ? MEMBER_ADD_REASON : UNKNOWN_ROLE_REASON;
    if (!next)
      return role === "member" ? MEMBER_DELETE_REASON : UNKNOWN_ROLE_REASON;
  }
  if (!next) return null;
  const after = toSharedItemFields(next);
  if (previous) {
    const before = toSharedItemFields(previous);
    if (sharedItemFieldsEqual(before, after)) return null;
    if (
      role !== "host" &&
      !sharedItemFieldsEqual(withPurchaseOf(before, after), after)
    )
      return role === "member" ? MEMBER_CONTENT_REASON : UNKNOWN_ROLE_REASON;
  }
  // A value over a limit of the room is stopped here, not shortened.
  const issue = findItemShareabilityIssues(next, 0)[0];
  return issue
    ? `共有中のイベントでは保存できません。${describeShareabilityIssue(issue).replace(/^1件目: /u, "")}`
    : null;
}

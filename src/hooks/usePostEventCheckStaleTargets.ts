import { useCallback, useEffect, useRef } from "react";
import type { ShoppingItem } from "../types/item";
import { indexedItem } from "../utils/itemIndex";

/**
 * The question about distribution after the event is asked for an item that
 * was just marked sold out or as a limited purchase.
 */
const asksPostEventCheck = (item: ShoppingItem | undefined): boolean =>
  item?.purchaseStatus === "SoldOut" ||
  item?.purchaseStatus === "LimitedPurchase";

/**
 * Follows the targets of an open question while the list changes under it.
 * The dialog is modal, so the list changes only from outside: another
 * member's change of a shared event.
 *
 * A target is stale once the list has shown it in a status the question is
 * asked for and then shows it in another one (or no longer shows it). The
 * list may not show the change that opened the question yet, so a target
 * that was never seen in such a status is not stale.
 *
 * `onAllStale` runs when no target is left to ask about. The returned
 * function tells whether an answer for the item would be written to an item
 * the question no longer applies to.
 */
export function usePostEventCheckStaleTargets(
  targets: readonly ShoppingItem[] | null,
  items: readonly ShoppingItem[],
  onAllStale: () => void,
): (itemId: string, latest: ShoppingItem | undefined) => boolean {
  const seenRef = useRef<{
    targets: readonly ShoppingItem[] | null;
    ids: Set<string>;
  }>({ targets: null, ids: new Set() });
  const onAllStaleRef = useRef(onAllStale);
  useEffect(() => {
    onAllStaleRef.current = onAllStale;
  }, [onAllStale]);

  useEffect(() => {
    if (seenRef.current.targets !== targets)
      seenRef.current = { targets, ids: new Set() };
    if (!targets || targets.length === 0) return;
    const seen = seenRef.current.ids;
    let fresh = 0;
    for (const target of targets) {
      const asked = asksPostEventCheck(indexedItem(items, target.id));
      if (asked) seen.add(target.id);
      if (asked || !seen.has(target.id)) fresh += 1;
    }
    if (fresh === 0) onAllStaleRef.current();
  }, [targets, items]);

  return useCallback(
    (itemId, latest) =>
      seenRef.current.ids.has(itemId) && !asksPostEventCheck(latest),
    [],
  );
}

export const POST_EVENT_CHECK_CLOSED_NOTICE =
  "購入の状態が変わったため、事後通販･頒布可否の確認を閉じました。";

export const postEventCheckSkippedNotice = (count: number): string =>
  `購入の状態が変わった${count}件には、事後通販･頒布可否を記録しませんでした。`;

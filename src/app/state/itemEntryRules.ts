import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  ItemEntryScope,
  ItemEntryTextField,
} from "../ports/ItemEntryRulesPort";

/**
 * The rules of the open event for entering an item, or null in the ordinary
 * case. The application shell provides it; the screens only read it.
 */
export const ItemEntryRulesContext = createContext<ItemEntryScope | null>(null);

// Only a build with a feature that sets rules reads the context. In other
// builds the rows of the list do no work for it, and what the screens show
// for a rule is left out of the build. (Tests read it, so that the screens
// can be tested with rules.)
export const ITEM_ENTRY_RULES_BUILT_IN: boolean =
  import.meta.env.VITE_SHARING_ENABLED === "true" ||
  import.meta.env.MODE === "test";

const useScopeFromContext = (): ItemEntryScope | null =>
  useContext(ItemEntryRulesContext);
const useNoScope = (): ItemEntryScope | null => null;

/** The rules of the open event, or null when it has none. */
export const useItemEntryRules: () => ItemEntryScope | null =
  ITEM_ENTRY_RULES_BUILT_IN ? useScopeFromContext : useNoScope;

const noSubscription = (): (() => void) => () => {};

function useOwnedFromScope(itemId: string | null): boolean {
  const ownItems = useContext(ItemEntryRulesContext)?.ownItems;
  const read = (): boolean =>
    ownItems !== undefined && itemId !== null && ownItems.has(itemId);
  return useSyncExternalStore(
    ownItems?.subscribe ?? noSubscription,
    read,
    read,
  );
}
const useNeverOwned = (): boolean => false;

/**
 * Whether the user of this device added the item (`ItemEntryScope.ownItems`;
 * sharing: a member changes and deletes such an item). False without rules
 * and where no item counts as the user's own. The row that reads it is drawn
 * again only when the answer for its own item changes.
 */
export const useItemEntryOwned: (itemId: string | null) => boolean =
  ITEM_ENTRY_RULES_BUILT_IN ? useOwnedFromScope : useNeverOwned;

/**
 * The last refusal shown as the application's notice, for a screen reader.
 * That notice is drawn for a moment and is not announced, so the reason is
 * also put into a region that is (`ItemEntryRefusalAnnouncer`). Each refusal
 * has its own id: the same reason twice is announced twice.
 */
export interface ItemEntryRefusal {
  readonly id: number;
  readonly reason: string;
}
let lastRefusal: ItemEntryRefusal | null = null;
let refusalCount = 0;
const refusalListeners = new Set<() => void>();
const setRefusal = (next: ItemEntryRefusal | null): void => {
  lastRefusal = next;
  for (const listener of [...refusalListeners]) listener();
};
export const itemEntryRefusals = {
  announce(reason: string): void {
    refusalCount += 1;
    setRefusal({ id: refusalCount, reason });
  },
  /** Takes the refusal out of the region, unless a later one replaced it. */
  clear(id: number): void {
    if (lastRefusal?.id === id) setRefusal(null);
  },
  get: (): ItemEntryRefusal | null => lastRefusal,
  subscribe(listener: () => void): () => void {
    refusalListeners.add(listener);
    return () => {
      refusalListeners.delete(listener);
    };
  },
};

/**
 * The rules as a form uses them: each entry is asked about before it is
 * taken, and a refused entry leaves its reason in `notice` for the form to
 * show next to the fields. Without rules every entry is taken.
 */
export interface ItemEntryGate {
  /** Why the content of the item cannot be changed here, or null. */
  readonly contentBlockedReason: string | null;
  /** Why the hall of the item cannot be chosen here, or null. */
  readonly mapLayoutBlockedReason: string | null;
  /**
   * Why the item cannot be given a day the event does not have yet, or null.
   * The form then offers the days of the event to choose from.
   */
  readonly newDayBlockedReason: string | null;
  /** The reason of the last refused entry; cleared by the next one taken. */
  readonly notice: string | null;
  acceptText(field: ItemEntryTextField, value: string): boolean;
  /** The text of a price field (digits; empty means no price). */
  acceptPrice(text: string): boolean;
  /** The text of a quantity field (digits; anything else is left alone). */
  acceptQuantity(text: string): boolean;
}

const wholeNumber = (text: string): number | null =>
  /^\d+$/u.test(text.trim()) ? Number(text.trim()) : null;

const shown = (scope: ItemEntryScope, reason: string | null): boolean => {
  if (reason !== null) scope.refuse(reason);
  return reason === null;
};

/*
 * The same questions for a screen that shows a refusal as the application's
 * notice instead of next to its fields. Each returns true when the entry may
 * be taken; otherwise the reason has been shown.
 */
export const entryTextAccepted = (
  scope: ItemEntryScope | null,
  field: ItemEntryTextField,
  value: string,
): boolean => !scope || shown(scope, scope.rules.textRefusal(field, value));

export function entryPriceAccepted(
  scope: ItemEntryScope | null,
  text: string,
): boolean {
  const value = scope ? wholeNumber(text) : null;
  return (
    !scope || value === null || shown(scope, scope.rules.priceRefusal(value))
  );
}

export function entryQuantityAccepted(
  scope: ItemEntryScope | null,
  text: string,
): boolean {
  const value = scope ? wholeNumber(text) : null;
  return (
    !scope || value === null || shown(scope, scope.rules.quantityRefusal(value))
  );
}

/** True when the entry is stopped: the reason has been shown. */
export function entryRefused(
  scope: ItemEntryScope | null,
  kind: "add" | "delete" | "content",
): boolean {
  if (!scope) return false;
  const reason =
    kind === "add"
      ? scope.rules.addBlockedReason
      : kind === "delete"
        ? scope.rules.deleteBlockedReason
        : scope.rules.contentBlockedReason;
  return !shown(scope, reason);
}

/**
 * The same for one item: its content or its deletion. `own`: the user of
 * this device added the item (`useItemEntryOwned`, or `scope.ownItems`).
 */
export function entryItemRefused(
  scope: ItemEntryScope | null,
  kind: "delete" | "content",
  own: boolean,
): boolean {
  if (!scope) return false;
  return !shown(
    scope,
    kind === "delete"
      ? scope.rules.itemDeleteBlockedReason(own)
      : scope.rules.itemContentBlockedReason(own),
  );
}

/**
 * Whether the content of each of several items is kept from changing here,
 * for a screen that shows many items at once and is not drawn again for one
 * of them: the answer is read when it is asked for.
 */
export function entryItemContentLocked(
  scope: ItemEntryScope | null,
  itemId: string,
): boolean {
  if (!scope) return false;
  return (
    scope.rules.itemContentBlockedReason(
      scope.ownItems?.has(itemId) ?? false,
    ) !== null
  );
}

/**
 * `itemId`: the item the form changes. Its content is open to the user who
 * added it (`useItemEntryOwned`). A form that changes no item that exists
 * (the form that adds one) leaves it out.
 */
export function useItemEntryGate(itemId: string | null = null): ItemEntryGate {
  const scope = useItemEntryRules();
  const rules = scope?.rules ?? null;
  const own = useItemEntryOwned(itemId);
  const [notice, setNotice] = useState<string | null>(null);
  const settle = useCallback((reason: string | null): boolean => {
    setNotice(reason);
    return reason === null;
  }, []);
  return useMemo(
    () => ({
      contentBlockedReason: rules?.itemContentBlockedReason(own) ?? null,
      mapLayoutBlockedReason: rules?.mapLayoutBlockedReason ?? null,
      newDayBlockedReason: rules?.newDayBlockedReason ?? null,
      notice: rules ? notice : null,
      acceptText: (field, value) =>
        !rules || settle(rules.textRefusal(field, value)),
      acceptPrice(text) {
        if (!rules) return true;
        const value = wholeNumber(text);
        return settle(value === null ? null : rules.priceRefusal(value));
      },
      acceptQuantity(text) {
        if (!rules) return true;
        const value = wholeNumber(text);
        return settle(value === null ? null : rules.quantityRefusal(value));
      },
    }),
    [rules, own, notice, settle],
  );
}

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

/**
 * How the user of this device stands to an item of the open event. `own`:
 * the user added it (sharing: a member changes and deletes such an item).
 * `held`: the user holds it for somebody else (sharing: a member changes its
 * content, but not its day and its protection level, and does not delete
 * it). `other`: neither, and everywhere without rules.
 */
export type ItemEntryStanding = "own" | "held" | "other";

/** The same, read when it is asked for (no screen is drawn again for it). */
export const itemEntryStandingOf = (
  scope: ItemEntryScope | null,
  itemId: string | null | undefined,
): ItemEntryStanding => {
  const ownItems = scope?.ownItems;
  if (ownItems === undefined || itemId === null || itemId === undefined)
    return "other";
  return ownItems.has(itemId)
    ? "own"
    : ownItems.holds?.(itemId)
      ? "held"
      : "other";
};

function useStandingFromScope(itemId: string | null): ItemEntryStanding {
  const scope = useContext(ItemEntryRulesContext);
  const read = (): ItemEntryStanding => itemEntryStandingOf(scope, itemId);
  return useSyncExternalStore(
    scope?.ownItems?.subscribe ?? noSubscription,
    read,
    read,
  );
}
const useNoStanding = (): ItemEntryStanding => "other";

/**
 * How the user of this device stands to the item (`ItemEntryStanding`). The
 * row that reads it is drawn again only when the answer for its own item
 * changes.
 */
export const useItemEntryStanding: (
  itemId: string | null,
) => ItemEntryStanding = ITEM_ENTRY_RULES_BUILT_IN
  ? useStandingFromScope
  : useNoStanding;

/**
 * Whether the user of this device added the item (`ItemEntryScope.ownItems`;
 * sharing: a member changes and deletes such an item). False without rules
 * and where no item counts as the user's own.
 */
export const useItemEntryOwned = (itemId: string | null): boolean =>
  useItemEntryStanding(itemId) === "own";

const NO_CONTENT_REASONS = Object.freeze({ content: null, ownerFields: null });

/**
 * Why the user may not change the content of the item, and why not its day
 * and its protection level, by how the user stands to it. Null: no rules, or
 * the change is open.
 */
export const itemEntryContentReasons = (
  scope: ItemEntryScope | null,
  standing: ItemEntryStanding,
): { content: string | null; ownerFields: string | null } => {
  const rules = scope?.rules;
  if (!rules) return NO_CONTENT_REASONS;
  const own = standing === "own";
  const content = rules.itemContentBlockedReason(own, standing === "held");
  return {
    content,
    ownerFields: content ?? rules.itemOwnerFieldsBlockedReason(own),
  };
};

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
  /**
   * Why the day and the protection level of the item cannot be changed here,
   * or null. Set whenever the content is closed, and also for an item whose
   * content is open because the user holds it for somebody else.
   */
  readonly ownerFieldsBlockedReason: string | null;
  /**
   * What the form says above its fields about an item whose content is open
   * and whose day and protection level are not, or null (also where the
   * content is closed: `contentBlockedReason` is shown then).
   */
  readonly ownerFieldsNote: string | null;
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
 * `held`: the user holds it for somebody else (`useItemEntryStanding`).
 */
export function entryItemRefused(
  scope: ItemEntryScope | null,
  kind: "delete" | "content",
  own: boolean,
  held = false,
): boolean {
  if (!scope) return false;
  return !shown(
    scope,
    kind === "delete"
      ? scope.rules.itemDeleteBlockedReason(own)
      : scope.rules.itemContentBlockedReason(own, held),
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
  return (
    itemEntryContentReasons(scope, itemEntryStandingOf(scope, itemId))
      .content !== null
  );
}

/**
 * `itemId`: the item the form changes. Its content is open to the user who
 * added it, and to the user who holds it for somebody else
 * (`useItemEntryStanding`). A form that changes no item that exists (the
 * form that adds one) leaves it out: nothing of the new item is closed to
 * whoever adds it.
 */
export function useItemEntryGate(itemId: string | null = null): ItemEntryGate {
  const scope = useItemEntryRules();
  const rules = scope?.rules ?? null;
  const standing = useItemEntryStanding(itemId);
  const [notice, setNotice] = useState<string | null>(null);
  const settle = useCallback((reason: string | null): boolean => {
    setNotice(reason);
    return reason === null;
  }, []);
  return useMemo(() => {
    const own = standing === "own";
    const reasons =
      itemId === null
        ? NO_CONTENT_REASONS
        : itemEntryContentReasons(scope, standing);
    return {
      contentBlockedReason:
        rules?.itemContentBlockedReason(own, standing === "held") ?? null,
      ownerFieldsBlockedReason: reasons.ownerFields,
      ownerFieldsNote:
        reasons.content !== null || reasons.ownerFields === null
          ? null
          : (rules?.itemOwnerFieldsNote?.(own) ?? reasons.ownerFields),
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
    };
  }, [scope, rules, itemId, standing, notice, settle]);
}

import React from "react";
import {
  ITEM_ENTRY_RULES_BUILT_IN,
  itemEntryRefusals,
  type ItemEntryGate,
} from "../app/state/itemEntryRules";

/** How long a refusal stays in the announced region. */
const REFUSAL_ANNOUNCED_MS = 5000;

/**
 * Says the refusals that are shown as the application's notice to a screen
 * reader. The region stays in the document and only its text changes, which
 * is what makes a screen reader announce it; nothing of it is drawn.
 */
export const ItemEntryRefusalAnnouncer: React.FC = () => {
  const refusal = React.useSyncExternalStore(
    itemEntryRefusals.subscribe,
    itemEntryRefusals.get,
    itemEntryRefusals.get,
  );
  React.useEffect(() => {
    if (!refusal) return;
    const timer = window.setTimeout(
      () => itemEntryRefusals.clear(refusal.id),
      REFUSAL_ANNOUNCED_MS,
    );
    return () => window.clearTimeout(timer);
  }, [refusal]);
  return (
    <div
      role="alert"
      className="sr-only"
      data-testid="item-entry-refusal-announcer"
    >
      {refusal && <span key={refusal.id}>{refusal.reason}</span>}
    </div>
  );
};

/** Why the content of the item cannot be changed on this device. */
export const ItemContentLockNote: React.FC<{ reason: string | null }> = ({
  reason,
}) =>
  !ITEM_ENTRY_RULES_BUILT_IN || reason === null ? null : (
    <p
      role="note"
      data-testid="item-content-lock-note"
      className="rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-slate-900 dark:border-sky-700 dark:bg-sky-950 dark:text-slate-100"
    >
      {reason}
    </p>
  );
/**
 * What a form shows about the rules of the open event: why some fields
 * cannot be changed here, and why the last entry was not taken. Draws
 * nothing for an event without rules.
 */
export const ItemEntryNotice: React.FC<{
  gate: ItemEntryGate;
  /** Whether the form has fields of the item's content. */
  showContentLock?: boolean;
  /**
   * Whether the form has the field of the item's day: where that field alone
   * is closed and the rest of the content is open, the note then says so.
   */
  showOwnerFieldsLock?: boolean;
}> = ({ gate, showContentLock = false, showOwnerFieldsLock = false }) => (
  <>
    {showContentLock && (
      <ItemContentLockNote
        reason={
          gate.contentBlockedReason ??
          (showOwnerFieldsLock ? gate.ownerFieldsNote : null)
        }
      />
    )}
    {ITEM_ENTRY_RULES_BUILT_IN && gate.notice !== null && (
      <p
        role="alert"
        data-testid="item-entry-limit-notice"
        className="text-sm text-red-600 dark:text-red-300"
      >
        {gate.notice}
      </p>
    )}
  </>
);

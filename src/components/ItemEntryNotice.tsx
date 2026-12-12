import React from "react";
import {
  ITEM_ENTRY_RULES_BUILT_IN,
  type ItemEntryGate,
} from "../app/state/itemEntryRules";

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
}> = ({ gate, showContentLock = false }) => (
  <>
    {showContentLock && (
      <ItemContentLockNote reason={gate.contentBlockedReason} />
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

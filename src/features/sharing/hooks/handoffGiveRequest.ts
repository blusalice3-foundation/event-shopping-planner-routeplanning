/**
 * The request to open the dialog that hands items over to a member
 * (SHR-HAND-001). The rows and the bar of the selection ask; the dialog is
 * drawn by the icon of the sync state, which is loaded only while a shared
 * event is open. Without it there is nothing to ask, and the entries are not
 * shown.
 */
export interface HandoffGiveRequest {
  roomId: string;
  itemIds: readonly string[];
  /** Where the focus goes back to when the dialog closes. */
  returnFocus: HTMLElement | null;
}

let request: HandoffGiveRequest | null = null;
let hosts = 0;
const listeners = new Set<() => void>();
const tell = (): void => {
  for (const listener of [...listeners]) listener();
};

export const subscribeHandoffGive = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const readHandoffGiveRequest = (): HandoffGiveRequest | null => request;

/** Whether something draws the dialog now. */
export const handoffGiveHosted = (): boolean => hosts > 0;

export function requestHandoffGive(next: HandoffGiveRequest): void {
  if (hosts === 0 || next.itemIds.length === 0) return;
  request = next;
  tell();
}

export function clearHandoffGiveRequest(): void {
  if (!request) return;
  request = null;
  tell();
}

/** Called by what draws the dialog, for as long as it is there. */
export function hostHandoffGive(): () => void {
  hosts += 1;
  tell();
  return () => {
    hosts -= 1;
    if (hosts === 0) request = null;
    tell();
  };
}

// ── the row of an item that was just taken over ────────────────────────
//
// "このアイテムを引き受ける" puts the item into this device's execute list at
// once (SHR-HAND-005). In the lists the row then moves to the other column,
// and the mark that was pressed, with the dialog it opened, is gone: the
// focus would be lost. The mark of the row's new place takes it over.

const TAKEN_ROW_MS = 10_000;
let takenRow: { itemId: string; until: number } | null = null;

/** Called when the offer to take `itemId` over is sent. */
export function expectTakenRow(itemId: string): void {
  takenRow = { itemId, until: Date.now() + TAKEN_ROW_MS };
}

/** Called when the offer was not made after all. */
export function forgetTakenRow(itemId: string): void {
  if (takenRow?.itemId === itemId) takenRow = null;
}

/**
 * Whether a mark of `itemId` that appears now takes the focus: the item was
 * just taken over, and nothing holds the focus (what held it is gone). Once.
 * With `covered`, a screen that lies over the lists holds the focus for now
 * (the one that decides the item's place): the mark is to take it when that
 * screen is closed.
 */
export function claimTakenRow(itemId: string, covered = false): boolean {
  if (takenRow?.itemId !== itemId) return false;
  if (Date.now() > takenRow.until) {
    takenRow = null;
    return false;
  }
  const active = document.activeElement;
  if (!covered && active !== null && active !== document.body) return false;
  takenRow = null;
  return true;
}

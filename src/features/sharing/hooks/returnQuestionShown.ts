/**
 * Whether one of the questions put to the person who came back is on the
 * screen: what to do with the items that were taken over, whether the pause
 * mark comes off, what to do with a taken-over item that left the execute
 * list (SharingReturnHost).
 *
 * The card that says "you were marked as paused" is drawn by the icon of the
 * sync state, over everything else. While one of these questions is open it
 * gives way: it lay over the question's text and the first rows of its list
 * (SHR-DEC-256). It comes back when the question is closed, if the mark is
 * still on.
 */
let shown = 0;
const listeners = new Set<() => void>();
const tell = (): void => {
  for (const listener of [...listeners]) listener();
};

export const subscribeReturnQuestion = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const returnQuestionShown = (): boolean => shown > 0;

/** Called by a question, for as long as it is on the screen. */
export function showReturnQuestion(): () => void {
  shown += 1;
  tell();
  let over = false;
  return () => {
    if (over) return;
    over = true;
    shown -= 1;
    tell();
  };
}

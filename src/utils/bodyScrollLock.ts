import { isAppleTouchWebKit } from "./appleTouchWebKit";
import {
  clearRuntimeLayoutProperties,
  setRuntimeLayoutProperties,
} from "../styles/runtimeLayoutCompatibility";

export interface BodyScrollLockOptions {
  lockOverscroll?: boolean;
  lockTouchAction?: boolean;
  lockDocumentPosition?: boolean;
}

interface ActiveBodyScrollLock {
  lockOverscroll: boolean;
  lockTouchAction: boolean;
  lockDocumentPosition: boolean;
}

let nextLockId = 0;
const activeLocks = new Map<number, ActiveBodyScrollLock>();
const BODY_SCROLL_LOCK_CLASS = "esp-body-scroll-lock";
const BODY_OVERSCROLL_LOCK_CLASS = "esp-body-overscroll-lock";
const BODY_TOUCH_LOCK_CLASS = "esp-body-touch-lock";
const BODY_POSITION_LOCK_CLASS = "esp-body-position-lock";
let lockedPosition: { left: number; top: number } | null = null;
let afterPositionLock: Array<() => void> = [];

/** Whether the document is fixed in place for a modal (iPhone and iPad only). */
export function isDocumentPositionLocked(): boolean {
  return lockedPosition !== null;
}

/**
 * Runs a task that scrolls the window: at once, or, while the document is
 * fixed in place for a modal, once the modal has gone and the position it
 * started from has come back. A fixed document cannot be scrolled, and giving
 * the position back would undo the scroll anyway. Returns whether the task was
 * put off; a caller must not wait for a task that was, when the modal closes
 * only after the caller returns.
 */
export function runAfterDocumentPositionLock(task: () => void): boolean {
  if (!lockedPosition) {
    task();
    return false;
  }
  afterPositionLock.push(task);
  return true;
}

function applyBodyScrollLockState(): void {
  if (typeof document === "undefined") return;

  const locks = Array.from(activeLocks.values());
  const needsPositionLock = locks.some((lock) => lock.lockDocumentPosition);
  let released: Array<() => void> = [];
  if (needsPositionLock && !lockedPosition) {
    lockedPosition = { left: window.scrollX, top: window.scrollY };
    setRuntimeLayoutProperties(document.body, {
      "--esp-body-scroll-left": `${-lockedPosition.left}px`,
      "--esp-body-scroll-top": `${-lockedPosition.top}px`,
    });
    document.body.classList.add(BODY_POSITION_LOCK_CLASS);
  } else if (!needsPositionLock && lockedPosition) {
    const position = lockedPosition;
    lockedPosition = null;
    document.body.classList.remove(BODY_POSITION_LOCK_CLASS);
    clearRuntimeLayoutProperties(document.body);
    window.scrollTo({ ...position, behavior: "auto" });
    released = afterPositionLock;
    afterPositionLock = [];
  }
  document.body.classList.toggle(BODY_SCROLL_LOCK_CLASS, locks.length > 0);
  document.body.classList.toggle(
    BODY_OVERSCROLL_LOCK_CLASS,
    locks.some((lock) => lock.lockOverscroll),
  );
  document.body.classList.toggle(
    BODY_TOUCH_LOCK_CLASS,
    locks.some((lock) => lock.lockTouchAction),
  );
  // What was asked for while the document was fixed runs now, from the
  // position that has just come back.
  for (const task of released) task();
}

export function acquireBodyScrollLock(
  options: BodyScrollLockOptions = {},
): () => void {
  if (typeof document === "undefined") return () => {};

  const lockId = ++nextLockId;
  activeLocks.set(lockId, {
    lockOverscroll: options.lockOverscroll ?? false,
    lockTouchAction: options.lockTouchAction ?? false,
    lockDocumentPosition:
      (options.lockDocumentPosition ?? false) && isAppleTouchWebKit(),
  });
  applyBodyScrollLockState();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeLocks.delete(lockId);
    applyBodyScrollLockState();
  };
}

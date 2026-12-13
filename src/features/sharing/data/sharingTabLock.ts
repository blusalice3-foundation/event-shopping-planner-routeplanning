import type { SharingTabLockState } from "../types";

/** One tab at a time sends and receives; the others wait on this lock. */
export const SHARING_TAB_LOCK_NAME = "esp-sharing-sync-v1";

/** The part of the Web Locks API this module uses. */
export interface SharingLockManager {
  request(
    name: string,
    options: { ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => Promise<void> | void,
  ): Promise<unknown>;
}

export interface SharingTabLock {
  getState(): SharingTabLockState;
  subscribe(listener: (state: SharingTabLockState) => void): () => void;
  /**
   * Takes the lock from the tab that holds it. Only a follower does this,
   * and only when the user started something in this tab that needs the
   * lock (an invite was opened here). The other tab becomes a follower.
   */
  takeOver(): void;
  /** Gives the lock up (or stops waiting for it). */
  release(): void;
}

/** The browser's lock manager, or null where there is none. */
export function browserLockManager(): SharingLockManager | null {
  const locks = (globalThis as { navigator?: { locks?: unknown } }).navigator
    ?.locks;
  return locks && typeof (locks as SharingLockManager).request === "function"
    ? (locks as SharingLockManager)
    : null;
}

/**
 * Asks for the sharing lock. The first tab becomes the owner. Every other tab
 * becomes a follower and keeps one waiting request, so it takes over when the
 * owner goes away. A follower can also take the lock (`takeOver`); the tab
 * that held it becomes a follower and waits again. Without a lock manager the
 * role is `unsupported` and no sharing session may start.
 */
export function startSharingTabLock(
  locks: SharingLockManager | null,
): SharingTabLock {
  let state: SharingTabLockState = {
    role: locks ? "pending" : "unsupported",
    takenOver: false,
  };
  const listeners = new Set<(state: SharingTabLockState) => void>();
  let released = false;
  let stopHolding: (() => void) | null = null;
  let waiting: AbortController | null = null;

  const set = (next: SharingTabLockState): void => {
    if (released) return;
    state = next;
    for (const listener of [...listeners]) listener(state);
  };
  const isAbort = (error: unknown): boolean =>
    (error as { name?: unknown } | null)?.name === "AbortError";
  /** The lock is held until the returned promise settles. */
  const own = (takenOver: boolean): Promise<void> => {
    set({ role: "owner", takenOver });
    return new Promise<void>((resolve) => {
      stopHolding = resolve;
    });
  };
  /**
   * One request for the lock. `grant` is called with the lock (or null);
   * what it returns is held. A held lock that is taken away ends the request
   * with an abort: this tab is a follower again and waits.
   */
  const ask = (
    options: { ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal },
    grant: (lock: unknown) => Promise<void> | undefined,
    refused: (error: unknown) => void,
  ): void => {
    if (!locks) return;
    let holding = false;
    const failed = (error: unknown): void => {
      if (released) return;
      if (!isAbort(error)) refused(error);
      else if (holding && state.role === "owner") {
        stopHolding = null;
        set({ role: "follower", takenOver: false, movedAway: true });
        wait();
      }
    };
    try {
      locks
        .request(SHARING_TAB_LOCK_NAME, options, (lock) => {
          // A second grant while the lock is already held is given back.
          if (released || state.role === "owner") return undefined;
          const held = grant(lock);
          holding = held !== undefined;
          return held;
        })
        .catch(failed);
    } catch (error) {
      failed(error);
    }
  };
  const unsupported = (): void =>
    set({ role: "unsupported", takenOver: false });
  function wait(): void {
    const controller = new AbortController();
    waiting = controller;
    ask(
      { signal: controller.signal },
      () => {
        if (waiting === controller) waiting = null;
        return own(true);
      },
      unsupported,
    );
  }

  ask(
    { ifAvailable: true },
    (lock) => {
      if (lock) return own(false);
      set({ role: "follower", takenOver: false });
      wait();
      return undefined;
    },
    unsupported,
  );

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    takeOver() {
      if (released || state.role !== "follower") return;
      ask(
        { steal: true },
        () => {
          // This tab no longer waits in the queue.
          waiting?.abort();
          waiting = null;
          return own(true);
        },
        // A browser that refuses: this tab stays a follower.
        () => {},
      );
    },
    release() {
      if (released) return;
      released = true;
      listeners.clear();
      waiting?.abort();
      stopHolding?.();
    },
  };
}

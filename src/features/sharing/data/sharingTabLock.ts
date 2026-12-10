import type { SharingTabLockState } from "../types";

/** One tab at a time sends and receives; the others wait on this lock. */
export const SHARING_TAB_LOCK_NAME = "esp-sharing-sync-v1";

/** The part of the Web Locks API this module uses. */
export interface SharingLockManager {
  request(
    name: string,
    options: { ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => Promise<void> | void,
  ): Promise<unknown>;
}

export interface SharingTabLock {
  getState(): SharingTabLockState;
  subscribe(listener: (state: SharingTabLockState) => void): () => void;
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
 * owner goes away. Without a lock manager the role is `unsupported` and no
 * sharing session may start.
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
  let stopHolding = (): void => {};
  const held = new Promise<void>((resolve) => {
    stopHolding = resolve;
  });
  const waiting = new AbortController();

  const set = (next: SharingTabLockState): void => {
    if (released) return;
    state = next;
    for (const listener of [...listeners]) listener(state);
  };
  const own = (takenOver: boolean): Promise<void> => {
    set({ role: "owner", takenOver });
    // The lock is held until this promise settles.
    return held;
  };
  const failed = (error: unknown): void => {
    if (released) return;
    if ((error as { name?: unknown } | null)?.name === "AbortError") return;
    set({ role: "unsupported", takenOver: false });
  };

  if (locks) {
    try {
      locks
        .request(SHARING_TAB_LOCK_NAME, { ifAvailable: true }, (lock) => {
          if (released) return undefined;
          if (lock) return own(false);
          set({ role: "follower", takenOver: false });
          locks
            .request(SHARING_TAB_LOCK_NAME, { signal: waiting.signal }, () =>
              released ? undefined : own(true),
            )
            .catch(failed);
          return undefined;
        })
        .catch(failed);
    } catch (error) {
      failed(error);
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    release() {
      if (released) return;
      released = true;
      listeners.clear();
      waiting.abort();
      stopHolding();
    },
  };
}

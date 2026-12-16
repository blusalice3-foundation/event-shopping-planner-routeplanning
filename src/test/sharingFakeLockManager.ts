import type { SharingLockManager } from "../features/sharing/data/sharingTabLock";

/**
 * A lock manager for tests that behaves like the Web Locks API for one
 * origin: one holder at a time, waiting requests granted in order, a
 * waiting request can be aborted, and a request can take the lock from its
 * holder (`steal`). Each "tab" gets its own client, so closing
 * a tab releases what it holds.
 */
export interface FakeLockOrigin {
  /** A new tab of this origin. */
  tab(): FakeLockTab;
}

export interface FakeLockTab {
  readonly locks: SharingLockManager;
  /** Closes the tab: its locks are released and its requests dropped. */
  close(): void;
}

interface Waiter {
  owner: object;
  grant(): void;
  cancel(): void;
}

export function createFakeLockOrigin(): FakeLockOrigin {
  const holders = new Map<string, object>();
  const queues = new Map<string, Waiter[]>();
  const releases = new Map<object, Set<() => void>>();
  /** Ends the request that holds a lock, as a stolen lock does. */
  const steals = new Map<string, () => void>();

  const next = (name: string): void => {
    if (holders.has(name)) return;
    const waiter = queues.get(name)?.shift();
    if (waiter) waiter.grant();
  };
  const hold = (
    name: string,
    owner: object,
    callback: (lock: unknown) => Promise<void> | void,
  ): Promise<unknown> => {
    holders.set(name, owner);
    let closed: () => void = () => {};
    const tabClosed = new Promise<void>((resolve) => {
      closed = resolve;
    });
    const tabReleases = releases.get(owner) ?? new Set<() => void>();
    releases.set(owner, tabReleases);
    tabReleases.add(closed);
    const finished = Promise.resolve()
      .then(() => callback({ name }))
      .then(
        () => undefined,
        () => undefined,
      );
    let stolen: () => void = () => {};
    const taken = new Promise<never>((_, reject) => {
      stolen = () => reject(new DOMException("stolen", "AbortError"));
    });
    steals.set(name, stolen);
    return Promise.race([finished, tabClosed, taken]).then(
      () => {
        tabReleases.delete(closed);
        if (steals.get(name) === stolen) steals.delete(name);
        if (holders.get(name) === owner) holders.delete(name);
        next(name);
      },
      (error: unknown) => {
        // The lock went to the request that took it.
        tabReleases.delete(closed);
        throw error;
      },
    );
  };

  return {
    tab() {
      const owner = {};
      return {
        locks: {
          request(name, options, callback) {
            if (options.steal) {
              steals.get(name)?.();
              steals.delete(name);
              holders.delete(name);
              return hold(name, owner, callback);
            }
            if (!holders.has(name)) return hold(name, owner, callback);
            if (options.ifAvailable)
              return Promise.resolve().then(() => callback(null));
            return new Promise((resolve, reject) => {
              const queue = queues.get(name) ?? [];
              queues.set(name, queue);
              const waiter: Waiter = {
                owner,
                grant: () => resolve(hold(name, owner, callback)),
                cancel: () => {
                  const index = queue.indexOf(waiter);
                  if (index >= 0) queue.splice(index, 1);
                },
              };
              queue.push(waiter);
              options.signal?.addEventListener("abort", () => {
                waiter.cancel();
                reject(new DOMException("aborted", "AbortError"));
              });
            });
          },
        },
        close() {
          for (const queue of queues.values())
            for (const waiter of [...queue])
              if (waiter.owner === owner) waiter.cancel();
          for (const release of [...(releases.get(owner) ?? [])]) release();
        },
      };
    },
  };
}

/**
 * Asks the browser to keep this site's storage out of automatic eviction.
 *
 * Everything the app saves is in this origin's storage (IndexedDB, the
 * Service Worker precache, localStorage). Without this request the browser
 * may delete all of it when the device runs short of space, or by its own
 * rules for sites that have not been used for a while.
 *
 * The browser decides. Chromium answers from its own signals (installed as an
 * app, how much the site is used) and shows nothing. Firefox asks the user.
 * Safari answers from its own signals. A refusal changes nothing: the app
 * keeps working as before, and a JSON backup is still the way to keep a copy.
 * The request never deletes or moves data, and it does not protect against
 * the user clearing the site data or removing the installed app.
 */
export type PersistentStorageOutcome =
  /** Storage was already persistent; nothing was requested. */
  | "already-persistent"
  /** The browser made storage persistent in answer to this request. */
  | "granted"
  /** The browser (or the user, where it asks) declined. */
  | "declined"
  /** The browser has no `navigator.storage.persist`. */
  | "unsupported"
  /** The browser threw or rejected. */
  | "failed";

export interface PersistentStorageManager {
  persist?: () => Promise<boolean>;
  persisted?: () => Promise<boolean>;
}

const getBrowserStorageManager = (): PersistentStorageManager | null => {
  try {
    if (typeof navigator === "undefined") return null;
    const storage = (navigator as Navigator & { readonly storage?: unknown })
      .storage;
    return typeof storage === "object" && storage !== null
      ? (storage as PersistentStorageManager)
      : null;
  } catch {
    return null;
  }
};

/**
 * Best effort: resolves with what happened and never rejects, so a caller can
 * ignore the result. Where the browser asks the user, the promise stays
 * pending until the user answers; nothing in the app waits for it.
 */
export const requestPersistentStorage = async (
  storage: PersistentStorageManager | null = getBrowserStorageManager(),
): Promise<PersistentStorageOutcome> => {
  try {
    if (!storage || typeof storage.persist !== "function") return "unsupported";
    if (typeof storage.persisted === "function" && (await storage.persisted()))
      return "already-persistent";
    return (await storage.persist()) ? "granted" : "declined";
  } catch {
    return "failed";
  }
};

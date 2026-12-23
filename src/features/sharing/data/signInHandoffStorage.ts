/**
 * What survives the trip to Google's sign-in page and back (SHR-DEC-033).
 *
 * - The record of the started login (`state`, `nonce`, the start time) is
 *   kept in localStorage, because the return may arrive in another tab or in
 *   the installed app's window. It holds no credential and is deleted on
 *   return, or at the next start once it is ten minutes old.
 * - An invite that was open when the login started is kept in sessionStorage,
 *   which only the same tab can read and which ends with the tab. If the
 *   return arrives elsewhere the invite is gone and the user is asked to open
 *   the link again.
 *
 * Of the sharing module, only this file touches sessionStorage, and only this
 * file and `takeoverChoiceStorage.ts` (the two choices of the takeover screen,
 * SHR-DEC-233) touch localStorage (config/architecture-policy.json). Nothing
 * else of sharing is kept in them.
 */
import { isInviteSecret } from "../domain/inviteLink";
import {
  isPendingSignInExpired,
  parsePendingSignIn,
  type PendingSignIn,
} from "../domain/signInHandoff";

export const SIGN_IN_PENDING_KEY = "esp-sharing-sign-in-v1";
export const SIGN_IN_INVITE_KEY = "esp-sharing-sign-in-invite-v1";

type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface SignInHandoffStorage {
  readPending(): PendingSignIn | null;
  /** False when the browser refuses the write; the login must not start. */
  writePending(pending: PendingSignIn): boolean;
  clearPending(): void;
  /** Removes a record that is too old or not in a known shape. */
  purgeExpired(now: number): void;
  writeInvite(secret: string): boolean;
  /** Reads the invite and removes it: it is handed over once. */
  takeInvite(): string | null;
}

export function createSignInHandoffStorage(
  local: KeyValueStore | null,
  session: KeyValueStore | null,
): SignInHandoffStorage {
  const guarded = <T>(work: () => T, fallback: T): T => {
    try {
      return work();
    } catch {
      // Storage can be blocked by the browser's settings.
      return fallback;
    }
  };
  const readPending = (): PendingSignIn | null =>
    guarded(() => {
      const text = local?.getItem(SIGN_IN_PENDING_KEY) ?? null;
      return text === null ? null : parsePendingSignIn(JSON.parse(text));
    }, null);
  const clearPending = (): void =>
    guarded(() => local?.removeItem(SIGN_IN_PENDING_KEY), undefined);
  return {
    readPending,
    writePending: (pending) =>
      guarded(() => {
        if (!local) return false;
        local.setItem(SIGN_IN_PENDING_KEY, JSON.stringify(pending));
        return true;
      }, false),
    clearPending,
    purgeExpired(now) {
      const stored = guarded(
        () => local?.getItem(SIGN_IN_PENDING_KEY) ?? null,
        null,
      );
      if (stored === null) return;
      const pending = readPending();
      if (!pending || isPendingSignInExpired(pending, now)) clearPending();
    },
    writeInvite: (secret) =>
      guarded(() => {
        if (!session) return false;
        session.setItem(SIGN_IN_INVITE_KEY, secret);
        return true;
      }, false),
    takeInvite: () =>
      guarded(() => {
        const secret = session?.getItem(SIGN_IN_INVITE_KEY) ?? null;
        session?.removeItem(SIGN_IN_INVITE_KEY);
        return isInviteSecret(secret) ? secret : null;
      }, null),
  };
}

const storeOf = (name: "localStorage" | "sessionStorage"): Storage | null => {
  try {
    return (globalThis as Partial<Record<typeof name, Storage>>)[name] ?? null;
  } catch {
    return null;
  }
};

export const browserSignInHandoffStorage = (): SignInHandoffStorage =>
  createSignInHandoffStorage(
    storeOf("localStorage"),
    storeOf("sessionStorage"),
  );

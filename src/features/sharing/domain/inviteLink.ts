/**
 * The invite link (SHR-JOIN-001, SHR-SEC-009).
 *
 * The invite secret is the ID of the invite document. It travels only in the
 * URL fragment, which browsers do not send to a server, and never in the
 * path or the query. Nothing here stores or logs it.
 */
import {
  encodeBase64Url,
  parseSignInReturn,
  type RandomBytes,
  type SignInReturn,
} from "./signInHandoff";

/** The fragment of an invite link is `#join=<secret>`. */
export const INVITE_FRAGMENT_KEY = "join";

/** 192 bits from the browser's random source: 32 characters of base64url. */
const INVITE_SECRET_BYTES = 24;

/** The server accepts IDs of 22 to 64 characters. */
const INVITE_SECRET_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;

export const isInviteSecret = (value: unknown): value is string =>
  typeof value === "string" && INVITE_SECRET_PATTERN.test(value);

export const createInviteSecret = (random: RandomBytes): string =>
  encodeBase64Url(random(INVITE_SECRET_BYTES));

/** `origin` is the app's own origin, without a trailing slash. */
export const buildInviteUrl = (origin: string, secret: string): string =>
  `${origin}/#${INVITE_FRAGMENT_KEY}=${secret}`;

export type InviteFragment =
  | { kind: "invite"; secret: string }
  /** The fragment names an invite but the secret is not a possible one. */
  | { kind: "invite-invalid" };

/** Null when the fragment is not an invite. */
export function parseInviteFragment(fragment: string): InviteFragment | null {
  const text = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  if (text === "") return null;
  const secret = new URLSearchParams(text).get(INVITE_FRAGMENT_KEY);
  if (secret === null) return null;
  return isInviteSecret(secret)
    ? { kind: "invite", secret }
    : { kind: "invite-invalid" };
}

/**
 * Reads an invite the user pasted: the whole link or the secret alone.
 * Null when the text is neither.
 */
export function parseInviteText(text: string): string | null {
  const trimmed = text.trim();
  if (INVITE_SECRET_PATTERN.test(trimmed)) return trimmed;
  const hash = trimmed.indexOf("#");
  if (hash < 0) return null;
  const parsed = parseInviteFragment(trimmed.slice(hash));
  return parsed?.kind === "invite" ? parsed.secret : null;
}

/** What the fragment of the address the app was opened with means. */
export type LaunchFragment =
  | { kind: "none" }
  | { kind: "sign-in-return"; value: SignInReturn }
  | InviteFragment;

export function classifyLaunchFragment(fragment: string): LaunchFragment {
  const signIn = parseSignInReturn(fragment);
  if (signIn) return { kind: "sign-in-return", value: signIn };
  return parseInviteFragment(fragment) ?? { kind: "none" };
}

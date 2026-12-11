/**
 * The login round trip (SHR-DEC-015, SHR-DEC-024, SHR-DEC-033).
 *
 * The app itself sends the user to Google's sign-in page and receives an ID
 * token in the URL fragment on return. Before the token is handed to Firebase
 * the app checks that the return answers the request it made (`state`), that
 * the token was issued for that request (`nonce`), for this app (`aud`) and by
 * Google (`iss`). The signature is checked by Firebase when it accepts the
 * token. Nothing here touches the network or storage.
 */

export const GOOGLE_AUTHORIZATION_ENDPOINT =
  "https://accounts.google.com/o/oauth2/v2/auth";

const GOOGLE_ISSUERS: readonly string[] = [
  "https://accounts.google.com",
  "accounts.google.com",
];

/** How long a started login may take before its record is discarded. */
export const SIGN_IN_PENDING_TTL_MS = 10 * 60 * 1000;

export const SIGN_IN_PENDING_SCHEMA_VERSION = 1;

/** `join`: the login was started from an invite, which waits for the return. */
export type SignInPurpose = "sign-in" | "join";

/**
 * What is kept while the user is at Google. `state` and `nonce` are single-use
 * random values; neither is a credential.
 */
export interface PendingSignIn {
  schemaVersion: typeof SIGN_IN_PENDING_SCHEMA_VERSION;
  state: string;
  nonce: string;
  startedAt: number;
  purpose: SignInPurpose;
}

export type RandomBytes = (length: number) => Uint8Array;

const BASE64URL =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** base64url without padding. */
export function encodeBase64Url(bytes: Uint8Array): string {
  let text = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1] ?? 0;
    const c = bytes[index + 2] ?? 0;
    const chunk = (a << 16) | (b << 8) | c;
    const remaining = bytes.length - index;
    text += BASE64URL.charAt(chunk >> 18);
    text += BASE64URL.charAt((chunk >> 12) & 63);
    if (remaining > 1) text += BASE64URL.charAt((chunk >> 6) & 63);
    if (remaining > 2) text += BASE64URL.charAt(chunk & 63);
  }
  return text;
}

/** Null when the text is not base64url. */
export function decodeBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const bytes = new Uint8Array(Math.floor((text.length * 3) / 4));
  let offset = 0;
  for (let index = 0; index < text.length; index += 4) {
    const values = [0, 1, 2, 3].map((step) => {
      const character = text.charAt(index + step);
      return character === "" ? 0 : BASE64URL.indexOf(character);
    });
    const chunk =
      ((values[0] ?? 0) << 18) |
      ((values[1] ?? 0) << 12) |
      ((values[2] ?? 0) << 6) |
      (values[3] ?? 0);
    const remaining = text.length - index;
    bytes[offset++] = chunk >> 16;
    if (remaining > 2) bytes[offset++] = (chunk >> 8) & 255;
    if (remaining > 3) bytes[offset++] = chunk & 255;
  }
  return bytes.subarray(0, offset);
}

/** 256 bits each: guessing either value is not practical. */
const TOKEN_BYTES = 32;

export function createPendingSignIn(
  random: RandomBytes,
  now: number,
  purpose: SignInPurpose,
): PendingSignIn {
  return {
    schemaVersion: SIGN_IN_PENDING_SCHEMA_VERSION,
    state: encodeBase64Url(random(TOKEN_BYTES)),
    nonce: encodeBase64Url(random(TOKEN_BYTES)),
    startedAt: now,
    purpose,
  };
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

/** Reads a stored record; null when it is not a known shape. */
export function parsePendingSignIn(value: unknown): PendingSignIn | null {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return null;
  const record = value as Record<string, unknown>;
  const { schemaVersion, state, nonce, startedAt, purpose } = record;
  if (schemaVersion !== SIGN_IN_PENDING_SCHEMA_VERSION) return null;
  if (typeof state !== "string" || !TOKEN_PATTERN.test(state)) return null;
  if (typeof nonce !== "string" || !TOKEN_PATTERN.test(nonce)) return null;
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return null;
  if (purpose !== "sign-in" && purpose !== "join") return null;
  return { schemaVersion, state, nonce, startedAt, purpose };
}

export const isPendingSignInExpired = (
  pending: PendingSignIn,
  now: number,
): boolean =>
  now - pending.startedAt > SIGN_IN_PENDING_TTL_MS ||
  // A record from the future (the clock was moved back) is not trusted.
  pending.startedAt - now > SIGN_IN_PENDING_TTL_MS;

/**
 * The address of Google's sign-in page for this request. Only `openid` is
 * asked for: the app receives no name, e-mail address or picture.
 */
export function buildGoogleSignInUrl(input: {
  clientId: string;
  /** The origin of the app followed by `/`, as registered at Google. */
  redirectUri: string;
  pending: PendingSignIn;
}): string {
  const query = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "id_token",
    scope: "openid",
    nonce: input.pending.nonce,
    state: input.pending.state,
    prompt: "select_account",
  });
  return `${GOOGLE_AUTHORIZATION_ENDPOINT}?${query.toString()}`;
}

/** What Google put in the fragment on return. */
export interface SignInReturn {
  idToken: string | null;
  state: string | null;
  /** Google's error code (for example `access_denied`), if any. */
  error: string | null;
}

/** Null when the fragment is not the return of a login. */
export function parseSignInReturn(fragment: string): SignInReturn | null {
  const text = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  if (text === "") return null;
  const parameters = new URLSearchParams(text);
  const idToken = parameters.get("id_token");
  const error = parameters.get("error");
  if (idToken === null && error === null) return null;
  return { idToken, state: parameters.get("state"), error };
}

export type SignInFailure =
  /** The user closed or refused Google's page. */
  | "cancelled"
  | "provider-error"
  /** No login was waiting, or it was started in another browser profile. */
  | "no-pending"
  | "expired"
  | "state-mismatch"
  | "malformed-token"
  | "nonce-mismatch"
  | "audience-mismatch"
  | "issuer-mismatch";

export type SignInVerification =
  | { ok: true; idToken: string; purpose: SignInPurpose }
  | { ok: false; failure: SignInFailure };

/** The claims of an ID token, without checking its signature. */
export function decodeIdTokenClaims(
  idToken: string,
): Record<string, unknown> | null {
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  const bytes = decodeBase64Url(parts[1] ?? "");
  if (!bytes) return null;
  try {
    const claims: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    return claims !== null &&
      typeof claims === "object" &&
      !Array.isArray(claims)
      ? (claims as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Decides whether a return may be handed to Firebase. The record of the
 * request must be deleted by the caller whatever the result: a `state` is
 * accepted once.
 */
export function verifySignInReturn(
  value: SignInReturn,
  pending: PendingSignIn | null,
  context: { clientId: string; now: number },
): SignInVerification {
  const fail = (failure: SignInFailure): SignInVerification => ({
    ok: false,
    failure,
  });
  if (!pending) return fail("no-pending");
  if (isPendingSignInExpired(pending, context.now)) return fail("expired");
  if (value.state === null || value.state !== pending.state)
    return fail("state-mismatch");
  if (value.error !== null)
    return fail(
      value.error === "access_denied" ? "cancelled" : "provider-error",
    );
  if (value.idToken === null) return fail("malformed-token");
  const claims = decodeIdTokenClaims(value.idToken);
  if (!claims) return fail("malformed-token");
  if (claims.nonce !== pending.nonce) return fail("nonce-mismatch");
  if (claims.aud !== context.clientId) return fail("audience-mismatch");
  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.includes(claims.iss))
    return fail("issuer-mismatch");
  return { ok: true, idToken: value.idToken, purpose: pending.purpose };
}

const FAILURE_TEXT: Readonly<Record<SignInFailure, string>> = {
  cancelled: "ログインを取りやめました。",
  "provider-error":
    "Googleのログインがエラーを返しました。時間をおいて、もう一度お試しください。",
  "no-pending":
    "このブラウザで始めたログインが見つかりません。もう一度ログインしてください。",
  expired:
    "ログインを始めてから時間が経ちすぎました。もう一度ログインしてください。",
  "state-mismatch":
    "ログインの戻り先が、最後に始めたログインと一致しません。もう一度ログインしてください。",
  "malformed-token":
    "ログインの結果を読み取れませんでした。もう一度ログインしてください。",
  "nonce-mismatch":
    "ログインの結果が、このアプリの要求に対するものではありません。もう一度ログインしてください。",
  "audience-mismatch":
    "ログインの結果が、このアプリ宛てのものではありません。もう一度ログインしてください。",
  "issuer-mismatch":
    "ログインの結果の発行元を確認できませんでした。もう一度ログインしてください。",
};

export const describeSignInFailure = (failure: SignInFailure): string =>
  FAILURE_TEXT[failure];

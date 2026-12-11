import { describe, expect, it } from "vitest";
import {
  GOOGLE_AUTHORIZATION_ENDPOINT,
  SIGN_IN_PENDING_TTL_MS,
  buildGoogleSignInUrl,
  createPendingSignIn,
  decodeBase64Url,
  decodeIdTokenClaims,
  describeSignInFailure,
  encodeBase64Url,
  isPendingSignInExpired,
  parsePendingSignIn,
  parseSignInReturn,
  verifySignInReturn,
  type PendingSignIn,
} from "./signInHandoff";

const CLIENT_ID = "1234-abc.apps.googleusercontent.com";

const bytesOf = (seed: number) => (length: number) =>
  Uint8Array.from({ length }, (_, index) => (seed + index * 13) & 255);

/** An unsigned token with the given claims. The signature is Firebase's to check. */
const tokenOf = (claims: Record<string, unknown>): string =>
  [
    encodeBase64Url(new TextEncoder().encode('{"alg":"RS256"}')),
    encodeBase64Url(new TextEncoder().encode(JSON.stringify(claims))),
    "signature",
  ].join(".");

const pending = (over: Partial<PendingSignIn> = {}): PendingSignIn => ({
  ...createPendingSignIn(bytesOf(1), 1_000, "sign-in"),
  ...over,
});

const goodClaims = (record: PendingSignIn) => ({
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  nonce: record.nonce,
  sub: "1",
});

describe("base64url", () => {
  it("round-trips every length without padding", () => {
    for (let length = 0; length < 40; length += 1) {
      const bytes = bytesOf(length)(length);
      const text = encodeBase64Url(bytes);
      expect(text).toMatch(/^[A-Za-z0-9_-]*$/);
      expect([...(decodeBase64Url(text) ?? [])]).toEqual([...bytes]);
    }
    expect(encodeBase64Url(Uint8Array.from([251, 255, 191]))).toBe("-_-_");
  });

  it("refuses text that is not base64url", () => {
    expect(decodeBase64Url("a+b/")).toBeNull();
    expect(decodeBase64Url("abcde")).toBeNull();
    expect(decodeBase64Url("ab=")).toBeNull();
  });
});

describe("the record of a started login", () => {
  it("holds two independent random values and no credential", () => {
    let call = 0;
    const record = createPendingSignIn(
      (length) => bytesOf((call += 1))(length),
      5,
      "join",
    );
    expect(record).toEqual({
      schemaVersion: 1,
      state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      nonce: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      startedAt: 5,
      purpose: "join",
    });
    expect(record.state).not.toBe(record.nonce);
  });

  it("reads back only a record in the known shape", () => {
    const record = pending();
    expect(parsePendingSignIn(JSON.parse(JSON.stringify(record)))).toEqual(
      record,
    );
    expect(parsePendingSignIn({ ...record, extra: "dropped" })).toEqual(record);
    for (const broken of [
      null,
      "text",
      [],
      { ...record, schemaVersion: 2 },
      { ...record, state: "short" },
      { ...record, nonce: 1 },
      { ...record, startedAt: Number.NaN },
      { ...record, startedAt: "1" },
      { ...record, purpose: "other" },
    ])
      expect(parsePendingSignIn(broken)).toBeNull();
  });

  // loginを始めてから10分を過ぎた記録は使わない。
  it("expires after ten minutes, and when the clock went backwards", () => {
    const record = pending({ startedAt: 1_000 });
    expect(isPendingSignInExpired(record, 1_000 + SIGN_IN_PENDING_TTL_MS)).toBe(
      false,
    );
    expect(isPendingSignInExpired(record, 1_001 + SIGN_IN_PENDING_TTL_MS)).toBe(
      true,
    );
    expect(isPendingSignInExpired(record, 999 - SIGN_IN_PENDING_TTL_MS)).toBe(
      true,
    );
  });
});

describe("the address of Google's sign-in page", () => {
  // 求めるのは本人の識別だけ。名前・メールアドレス・画像は求めない。
  it("asks for an ID token with the openid scope only", () => {
    const record = pending();
    const url = new URL(
      buildGoogleSignInUrl({
        clientId: CLIENT_ID,
        redirectUri: "https://app.example/",
        pending: record,
      }),
    );
    expect(url.origin + url.pathname).toBe(GOOGLE_AUTHORIZATION_ENDPOINT);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: "https://app.example/",
      response_type: "id_token",
      scope: "openid",
      nonce: record.nonce,
      state: record.state,
      prompt: "select_account",
    });
  });
});

describe("the fragment of a returning login", () => {
  it("is recognised by its token or its error", () => {
    expect(parseSignInReturn("#id_token=a.b.c&state=s")).toEqual({
      idToken: "a.b.c",
      state: "s",
      error: null,
    });
    expect(parseSignInReturn("error=access_denied&state=s")).toEqual({
      idToken: null,
      state: "s",
      error: "access_denied",
    });
  });

  it("is not seen in other fragments", () => {
    for (const fragment of ["", "#", "#join=abc", "#state=s", "#section"])
      expect(parseSignInReturn(fragment)).toBeNull();
  });
});

describe("the claims of an ID token", () => {
  it("are read without trusting them", () => {
    expect(decodeIdTokenClaims(tokenOf({ aud: "x", 名前: "値" }))).toEqual({
      aud: "x",
      名前: "値",
    });
  });

  it("are null for anything that is not a token", () => {
    const body = (text: string) =>
      `h.${encodeBase64Url(new TextEncoder().encode(text))}.s`;
    for (const token of [
      "",
      "a.b",
      "a.b.c.d",
      "a.+.c",
      body("not json"),
      body("[1]"),
      body("null"),
      `h.${encodeBase64Url(Uint8Array.from([255, 254]))}.s`,
    ])
      expect(decodeIdTokenClaims(token)).toBeNull();
  });
});

describe("verifySignInReturn", () => {
  const context = { clientId: CLIENT_ID, now: 2_000 };
  const answer = (record: PendingSignIn, claims: Record<string, unknown>) => ({
    idToken: tokenOf(claims),
    state: record.state,
    error: null,
  });

  it("accepts the answer to the request this browser made", () => {
    const record = pending({ purpose: "join" });
    const value = answer(record, goodClaims(record));
    expect(verifySignInReturn(value, record, context)).toEqual({
      ok: true,
      idToken: value.idToken,
      purpose: "join",
    });
    expect(
      verifySignInReturn(
        answer(record, { ...goodClaims(record), iss: "accounts.google.com" }),
        record,
        context,
      ),
    ).toMatchObject({ ok: true });
  });

  // state・nonce・宛先・発行元のどれかが合わない戻りは、Firebaseへ渡さない。
  it.each([
    ["no login was started here", "no-pending"],
    ["the login is too old", "expired"],
    ["the state is another login's", "state-mismatch"],
    ["the state is absent", "state-mismatch"],
    ["the user refused", "cancelled"],
    ["Google reported an error", "provider-error"],
    ["there is no token", "malformed-token"],
    ["the token cannot be read", "malformed-token"],
    ["the nonce is another request's", "nonce-mismatch"],
    ["the token is for another app", "audience-mismatch"],
    ["the token is not Google's", "issuer-mismatch"],
    ["the issuer is not text", "issuer-mismatch"],
  ] as const)("refuses when %s", (name, failure) => {
    const record = pending();
    const good = answer(record, goodClaims(record));
    const cases: Record<string, Parameters<typeof verifySignInReturn>> = {
      "no login was started here": [good, null, context],
      "the login is too old": [
        good,
        record,
        { ...context, now: record.startedAt + SIGN_IN_PENDING_TTL_MS + 1 },
      ],
      "the state is another login's": [
        { ...good, state: pending({ state: "x".repeat(43) }).state },
        record,
        context,
      ],
      "the state is absent": [{ ...good, state: null }, record, context],
      "the user refused": [
        { idToken: null, state: record.state, error: "access_denied" },
        record,
        context,
      ],
      "Google reported an error": [
        { idToken: null, state: record.state, error: "server_error" },
        record,
        context,
      ],
      "there is no token": [
        { idToken: null, state: record.state, error: null },
        record,
        context,
      ],
      "the token cannot be read": [
        { ...good, idToken: "not-a-token" },
        record,
        context,
      ],
      "the nonce is another request's": [
        answer(record, { ...goodClaims(record), nonce: "other" }),
        record,
        context,
      ],
      "the token is for another app": [
        answer(record, { ...goodClaims(record), aud: "other-app" }),
        record,
        context,
      ],
      "the token is not Google's": [
        answer(record, { ...goodClaims(record), iss: "https://evil.example" }),
        record,
        context,
      ],
      "the issuer is not text": [
        answer(record, { ...goodClaims(record), iss: 1 }),
        record,
        context,
      ],
    };
    const parameters = cases[name];
    if (!parameters) throw new Error(`no case for ${name}`);
    expect(verifySignInReturn(...parameters)).toEqual({ ok: false, failure });
    expect(describeSignInFailure(failure)).not.toBe("");
  });

  // 順序：stateが合わない戻りは、エラーや中身を見る前に退ける。
  it("checks the state before it looks at anything else", () => {
    const record = pending();
    expect(
      verifySignInReturn(
        { idToken: null, state: "other", error: "access_denied" },
        record,
        context,
      ),
    ).toEqual({ ok: false, failure: "state-mismatch" });
  });
});

import { describe, expect, it } from "vitest";
import {
  buildInviteUrl,
  classifyLaunchFragment,
  createInviteSecret,
  isInviteSecret,
  parseInviteFragment,
  parseInviteText,
} from "./inviteLink";

const SECRET = "abcdefghijklmnopqrstuvwxyzABCDEF";

describe("the invite secret", () => {
  // 招待の秘密は192bitの乱数で、推測できない長さにする。
  it("is 32 characters of base64url from 24 random bytes", () => {
    const lengths: number[] = [];
    const secret = createInviteSecret((length) => {
      lengths.push(length);
      return Uint8Array.from({ length }, (_, index) => index * 11);
    });
    expect(lengths).toEqual([24]);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(isInviteSecret(secret)).toBe(true);
  });

  it("is refused when it cannot be an invite's ID", () => {
    for (const value of [
      "",
      "a".repeat(21),
      "a".repeat(65),
      `${"a".repeat(21)}/`,
      `${"a".repeat(21)} `,
      null,
      42,
    ])
      expect(isInviteSecret(value)).toBe(false);
    expect(isInviteSecret("a".repeat(22))).toBe(true);
    expect(isInviteSecret("a".repeat(64))).toBe(true);
  });
});

describe("the invite link", () => {
  // 秘密はURLの「#」以降にだけ置く。パスとクエリには出さない。
  it("carries the secret in the fragment only", () => {
    const url = new URL(buildInviteUrl("https://app.example", SECRET));
    expect(url.pathname).toBe("/");
    expect(url.search).toBe("");
    expect(url.hash).toBe(`#join=${SECRET}`);
    expect(parseInviteFragment(url.hash)).toEqual({
      kind: "invite",
      secret: SECRET,
    });
  });

  it("is told apart from a damaged link and from other fragments", () => {
    expect(parseInviteFragment(`join=${SECRET}`)).toEqual({
      kind: "invite",
      secret: SECRET,
    });
    expect(parseInviteFragment("#join=short")).toEqual({
      kind: "invite-invalid",
    });
    expect(parseInviteFragment("#join=")).toEqual({ kind: "invite-invalid" });
    expect(parseInviteFragment("")).toBeNull();
    expect(parseInviteFragment("#")).toBeNull();
    expect(parseInviteFragment("#other=1")).toBeNull();
  });
});

describe("an invite the user pastes", () => {
  it("is read from the whole link or from the secret alone", () => {
    expect(parseInviteText(`  https://app.example/#join=${SECRET}\n`)).toBe(
      SECRET,
    );
    expect(parseInviteText(SECRET)).toBe(SECRET);
    expect(parseInviteText(`#join=${SECRET}`)).toBe(SECRET);
  });

  it("is refused when it is neither", () => {
    for (const text of [
      "",
      "https://app.example/",
      "https://app.example/#join=short",
      `https://app.example/?join=${SECRET}`,
      "こんにちは",
    ])
      expect(parseInviteText(text)).toBeNull();
  });
});

describe("the fragment the app was opened with", () => {
  it("is a returning login, an invite, a damaged invite or nothing", () => {
    expect(classifyLaunchFragment("#id_token=a.b.c&state=s")).toEqual({
      kind: "sign-in-return",
      value: { idToken: "a.b.c", state: "s", error: null },
    });
    expect(classifyLaunchFragment(`#join=${SECRET}`)).toEqual({
      kind: "invite",
      secret: SECRET,
    });
    expect(classifyLaunchFragment("#join=x")).toEqual({
      kind: "invite-invalid",
    });
    expect(classifyLaunchFragment("")).toEqual({ kind: "none" });
    expect(classifyLaunchFragment("#top")).toEqual({ kind: "none" });
  });
});

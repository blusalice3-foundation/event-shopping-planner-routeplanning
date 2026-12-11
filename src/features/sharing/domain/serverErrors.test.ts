import { describe, expect, it } from "vitest";
import { toSharingServerError } from "../data/firebaseErrors";
import {
  SharingServerError,
  describeSharingFailure,
  isSharingServerError,
} from "./serverErrors";

describe("SharingServerError", () => {
  it("carries a stable code and a sentence for the user", () => {
    const error = new SharingServerError("invite_expired");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("SharingServerError");
    expect(error.code).toBe("invite_expired");
    expect(error.message).toBe(
      "この招待は期限が切れています。作成した人に新しい招待を頼んでください。",
    );
    expect(new SharingServerError("invalid_request", "別の文").message).toBe(
      "別の文",
    );
  });

  // 招待の無効・期限切れ・満員・受付停止は、別々の文で表示する。
  it("words an invalid, an expired, a full and a stopped invite differently", () => {
    const texts = (
      [
        "invite_invalid",
        "invite_expired",
        "room_full",
        "sharing_disabled",
      ] as const
    ).map((code) => new SharingServerError(code).message);
    expect(new Set(texts).size).toBe(4);
    expect(texts[0]).toContain("無効");
    expect(texts[1]).toContain("期限");
    expect(texts[2]).toContain("上限");
    expect(texts[3]).toContain("止めています");
  });

  it("is recognised by its code", () => {
    const error = new SharingServerError("room_full");
    expect(isSharingServerError(error)).toBe(true);
    expect(isSharingServerError(error, "room_full")).toBe(true);
    expect(isSharingServerError(error, "network")).toBe(false);
    expect(isSharingServerError(new Error("x"))).toBe(false);
  });
});

describe("describeSharingFailure", () => {
  it("uses the error's sentence, or a general one", () => {
    expect(describeSharingFailure(new SharingServerError("network"))).toContain(
      "通信できませんでした",
    );
    expect(describeSharingFailure(new Error(""))).toBe(
      "共有の操作に失敗しました。",
    );
    expect(describeSharingFailure("text")).toBe("共有の操作に失敗しました。");
  });
});

describe("toSharingServerError", () => {
  // SDKの英語の文は利用者へ見せない。原因はcauseに残す。
  it("maps an SDK failure to a code and hides the SDK's text", () => {
    const cases = [
      ["permission-denied", "not_authorized"],
      ["unauthenticated", "not_authenticated"],
      ["unavailable", "network"],
      ["deadline-exceeded", "network"],
      ["resource-exhausted", "quota_exceeded"],
      ["aborted", "revision_conflict"],
      ["already-exists", "revision_conflict"],
      ["invalid-argument", "invalid_request"],
      ["not-found", "room_not_found"],
      ["auth/network-request-failed", "network"],
      ["auth/invalid-credential", "not_authenticated"],
      ["auth/operation-not-allowed", "sharing_disabled"],
      ["something-new", "network"],
    ] as const;
    for (const [sdkCode, code] of cases) {
      const cause = Object.assign(
        new Error("Missing or insufficient permissions."),
        {
          code: sdkCode,
        },
      );
      const mapped = toSharingServerError(cause);
      expect(mapped.code).toBe(code);
      expect(mapped.message).not.toContain("permissions");
      expect(mapped.cause).toBe(cause);
    }
  });

  it("keeps an error that is already mapped, and treats the unknown as a network failure", () => {
    const known = new SharingServerError("room_closed");
    expect(toSharingServerError(known)).toBe(known);
    expect(toSharingServerError(null).code).toBe("network");
    expect(toSharingServerError("text").code).toBe("network");
    expect(toSharingServerError({ code: 7 }).code).toBe("network");
  });
});

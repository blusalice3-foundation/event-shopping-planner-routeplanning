import { describe, expect, it } from "vitest";
import { createPendingSignIn } from "../domain/signInHandoff";
import {
  SIGN_IN_INVITE_KEY,
  SIGN_IN_PENDING_KEY,
  browserSignInHandoffStorage,
  createSignInHandoffStorage,
} from "./signInHandoffStorage";

const SECRET = "abcdefghijklmnopqrstuvwxyzABCDEF";

function memoryStore(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const blocked = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("SecurityError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

const pending = (startedAt = 1_000) =>
  createPendingSignIn(
    (length) => Uint8Array.from({ length }, (_, index) => index + 1),
    startedAt,
    "join",
  );

describe("the record of a started login", () => {
  // 保存するのは state・nonce・開始時刻・用途だけ。tokenや招待の秘密は入れない。
  it("is kept under one key and holds no credential", () => {
    const local = memoryStore();
    const session = memoryStore();
    const storage = createSignInHandoffStorage(local, session);
    expect(storage.readPending()).toBeNull();
    expect(storage.writePending(pending())).toBe(true);
    expect([...local.values.keys()]).toEqual([SIGN_IN_PENDING_KEY]);
    expect(
      Object.keys(JSON.parse(local.values.get(SIGN_IN_PENDING_KEY)!)).sort(),
    ).toEqual(["nonce", "purpose", "schemaVersion", "startedAt", "state"]);
    expect(storage.readPending()).toEqual(pending());
    storage.clearPending();
    expect(local.values.size).toBe(0);
    expect(session.values.size).toBe(0);
  });

  it("is removed at startup when it is too old or unreadable", () => {
    const local = memoryStore();
    const storage = createSignInHandoffStorage(local, null);
    storage.purgeExpired(5_000);
    storage.writePending(pending(1_000));
    storage.purgeExpired(1_000 + 10 * 60 * 1000);
    expect(storage.readPending()).not.toBeNull();
    storage.purgeExpired(1_001 + 10 * 60 * 1000);
    expect(local.values.size).toBe(0);

    local.values.set(SIGN_IN_PENDING_KEY, "{not json");
    expect(storage.readPending()).toBeNull();
    storage.purgeExpired(0);
    expect(local.values.size).toBe(0);

    local.values.set(SIGN_IN_PENDING_KEY, '{"schemaVersion":9}');
    storage.purgeExpired(0);
    expect(local.values.size).toBe(0);
  });
});

describe("the invite that waits for a login", () => {
  // 招待の秘密は、loginの往復の間だけ、そのタブのsessionStorageに置く。
  it("stays in the tab's session storage and is handed over once", () => {
    const local = memoryStore();
    const session = memoryStore();
    const storage = createSignInHandoffStorage(local, session);
    expect(storage.writeInvite(SECRET)).toBe(true);
    expect([...session.values.keys()]).toEqual([SIGN_IN_INVITE_KEY]);
    expect(local.values.size).toBe(0);
    expect(storage.takeInvite()).toBe(SECRET);
    expect(session.values.size).toBe(0);
    expect(storage.takeInvite()).toBeNull();
  });

  it("drops a stored value that cannot be an invite", () => {
    const session = memoryStore({ [SIGN_IN_INVITE_KEY]: "short" });
    const storage = createSignInHandoffStorage(null, session);
    expect(storage.takeInvite()).toBeNull();
    expect(session.values.size).toBe(0);
  });
});

describe("a browser that refuses storage", () => {
  it("reports the refusal instead of throwing", () => {
    for (const storage of [
      createSignInHandoffStorage(blocked, blocked),
      createSignInHandoffStorage(null, null),
    ]) {
      expect(storage.writePending(pending())).toBe(false);
      expect(storage.readPending()).toBeNull();
      expect(storage.writeInvite(SECRET)).toBe(false);
      expect(storage.takeInvite()).toBeNull();
      expect(() => storage.clearPending()).not.toThrow();
      expect(() => storage.purgeExpired(0)).not.toThrow();
    }
  });

  it("is what a runtime without storage gets", () => {
    const storage = browserSignInHandoffStorage();
    expect(storage.readPending()).toBeNull();
    expect(storage.takeInvite()).toBeNull();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  requestPersistentStorage,
  type PersistentStorageManager,
} from "./persistentStorage";

const manager = (persisted: boolean | Error, persist: boolean | Error) => ({
  persisted: vi.fn(() =>
    persisted instanceof Error
      ? Promise.reject(persisted)
      : Promise.resolve(persisted),
  ),
  persist: vi.fn(() =>
    persist instanceof Error
      ? Promise.reject(persist)
      : Promise.resolve(persist),
  ),
});

describe("requestPersistentStorage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not request again when storage is already persistent", async () => {
    const storage = manager(true, true);

    await expect(requestPersistentStorage(storage)).resolves.toBe(
      "already-persistent",
    );
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it("reports the browser's answer to the request", async () => {
    const granted = manager(false, true);
    const declined = manager(false, false);

    await expect(requestPersistentStorage(granted)).resolves.toBe("granted");
    await expect(requestPersistentStorage(declined)).resolves.toBe("declined");
    expect(granted.persist).toHaveBeenCalledOnce();
    expect(declined.persist).toHaveBeenCalledOnce();
  });

  it("requests when the browser cannot say whether storage is persistent", async () => {
    const persist = vi.fn(() => Promise.resolve(true));

    await expect(requestPersistentStorage({ persist })).resolves.toBe(
      "granted",
    );
    expect(persist).toHaveBeenCalledOnce();
  });

  it("reports unsupported without a storage manager or without persist", async () => {
    const persisted = vi.fn(() => Promise.resolve(false));

    await expect(requestPersistentStorage(null)).resolves.toBe("unsupported");
    await expect(requestPersistentStorage({ persisted })).resolves.toBe(
      "unsupported",
    );
    expect(persisted).not.toHaveBeenCalled();
  });

  it("never rejects when the browser rejects or throws", async () => {
    const rejectedCheck = manager(new Error("SecurityError"), true);
    const rejectedRequest = manager(false, new Error("NotAllowedError"));
    const thrown: PersistentStorageManager = {
      persist: () => {
        throw new TypeError("Illegal invocation");
      },
    };

    await expect(requestPersistentStorage(rejectedCheck)).resolves.toBe(
      "failed",
    );
    expect(rejectedCheck.persist).not.toHaveBeenCalled();
    await expect(requestPersistentStorage(rejectedRequest)).resolves.toBe(
      "failed",
    );
    await expect(requestPersistentStorage(thrown)).resolves.toBe("failed");
  });

  it("uses navigator.storage and calls persist as its method", async () => {
    const storage = {
      granted: true,
      persisted: () => Promise.resolve(false),
      persist(this: { granted: boolean }) {
        return Promise.resolve(this.granted);
      },
    };
    vi.stubGlobal("navigator", { storage });

    await expect(requestPersistentStorage()).resolves.toBe("granted");
  });

  it("reports unsupported when navigator has no usable storage", async () => {
    vi.stubGlobal("navigator", {});
    await expect(requestPersistentStorage()).resolves.toBe("unsupported");

    vi.stubGlobal("navigator", {
      get storage(): never {
        throw new Error("SecurityError");
      },
    });
    await expect(requestPersistentStorage()).resolves.toBe("unsupported");

    vi.stubGlobal("navigator", undefined);
    await expect(requestPersistentStorage()).resolves.toBe("unsupported");
  });
});

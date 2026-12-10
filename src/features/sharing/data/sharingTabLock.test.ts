import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeLockOrigin } from "../../../test/sharingFakeLockManager";
import type { SharingTabLockState } from "../types";
import {
  SHARING_TAB_LOCK_NAME,
  browserLockManager,
  startSharingTabLock,
  type SharingLockManager,
} from "./sharingTabLock";

const settle = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

afterEach(() => vi.unstubAllGlobals());

describe("startSharingTabLock", () => {
  // 共有の送受信は、Web Locksで1 tabに限定する。
  it("makes the first tab the owner and every later tab a follower", async () => {
    const origin = createFakeLockOrigin();
    const first = startSharingTabLock(origin.tab().locks);
    expect(first.getState()).toEqual({ role: "pending", takenOver: false });
    await settle();
    const second = startSharingTabLock(origin.tab().locks);
    const third = startSharingTabLock(origin.tab().locks);
    await settle();
    expect(first.getState()).toEqual({ role: "owner", takenOver: false });
    expect(second.getState()).toEqual({ role: "follower", takenOver: false });
    expect(third.getState()).toEqual({ role: "follower", takenOver: false });
  });

  it("hands the lock to one waiting tab when the owner releases it", async () => {
    const origin = createFakeLockOrigin();
    const first = startSharingTabLock(origin.tab().locks);
    await settle();
    const second = startSharingTabLock(origin.tab().locks);
    const third = startSharingTabLock(origin.tab().locks);
    await settle();
    const seen: SharingTabLockState[] = [];
    second.subscribe((state) => seen.push(state));

    first.release();
    await settle();

    expect(second.getState()).toEqual({ role: "owner", takenOver: true });
    expect(third.getState()).toEqual({ role: "follower", takenOver: false });
    expect(seen).toEqual([{ role: "owner", takenOver: true }]);
  });

  it("takes over when the owner's tab is closed", async () => {
    const origin = createFakeLockOrigin();
    const ownerTab = origin.tab();
    startSharingTabLock(ownerTab.locks);
    await settle();
    const follower = startSharingTabLock(origin.tab().locks);
    await settle();
    expect(follower.getState().role).toBe("follower");

    ownerTab.close();
    await settle();

    expect(follower.getState()).toEqual({ role: "owner", takenOver: true });
  });

  it("stops waiting when a follower is released", async () => {
    const origin = createFakeLockOrigin();
    const first = startSharingTabLock(origin.tab().locks);
    await settle();
    const second = startSharingTabLock(origin.tab().locks);
    const third = startSharingTabLock(origin.tab().locks);
    await settle();

    second.release();
    first.release();
    await settle();

    expect(second.getState()).toEqual({ role: "follower", takenOver: false });
    expect(third.getState()).toEqual({ role: "owner", takenOver: true });
  });

  it("uses one lock name", async () => {
    const request = vi.fn<SharingLockManager["request"]>(() =>
      Promise.resolve(),
    );
    startSharingTabLock({ request });
    await settle();
    expect(request).toHaveBeenCalledWith(
      SHARING_TAB_LOCK_NAME,
      { ifAvailable: true },
      expect.any(Function),
    );
  });

  // 安全なlockを提供できないbrowserでは共有sessionを開始しない。
  it("is unsupported without a lock manager", () => {
    const lock = startSharingTabLock(null);
    expect(lock.getState()).toEqual({ role: "unsupported", takenOver: false });
    lock.release();
  });

  it("is unsupported when the lock request is refused", async () => {
    const rejecting = startSharingTabLock({
      request: () => Promise.reject(new DOMException("no", "SecurityError")),
    });
    const throwing = startSharingTabLock({
      request: () => {
        throw new DOMException("no", "SecurityError");
      },
    });
    await settle();
    expect(rejecting.getState().role).toBe("unsupported");
    expect(throwing.getState().role).toBe("unsupported");
  });

  it("never becomes the owner after it was released", async () => {
    const origin = createFakeLockOrigin();
    const lock = startSharingTabLock(origin.tab().locks);
    lock.release();
    await settle();
    expect(lock.getState().role).toBe("pending");
    const next = startSharingTabLock(origin.tab().locks);
    await settle();
    expect(next.getState().role).toBe("owner");
  });
});

describe("browserLockManager", () => {
  it("returns the browser's lock manager, or null without one", () => {
    const locks = { request: () => Promise.resolve() };
    vi.stubGlobal("navigator", { locks });
    expect(browserLockManager()).toBe(locks);
    vi.stubGlobal("navigator", {});
    expect(browserLockManager()).toBeNull();
    vi.stubGlobal("navigator", undefined);
    expect(browserLockManager()).toBeNull();
  });
});

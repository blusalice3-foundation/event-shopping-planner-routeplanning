// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DEFERRED_PHASE_WALK_ORDER,
  DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY,
  readDeferredPhaseWalkOrder,
  useDeferredPhaseWalkOrder,
} from "./useDeferredPhaseWalkOrder";

const preferences = {
  loadPreference: (key: string) => localStorage.getItem(key),
  savePreference: (key: string, value: string) =>
    localStorage.setItem(key, value),
};

describe("useDeferredPhaseWalkOrder", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("defaults to true when nothing is saved", () => {
    const { result } = renderHook(() => useDeferredPhaseWalkOrder(preferences));

    expect(DEFAULT_DEFERRED_PHASE_WALK_ORDER).toBe(true);
    expect(DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY).toBe(
      "deferredPhaseWalkOrder",
    );
    expect(
      localStorage.getItem(DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY),
    ).toBeNull();
    expect(result.current.deferredPhaseWalkOrder).toBe(true);
    expect(readDeferredPhaseWalkOrder(preferences)).toBe(true);
  });

  it("restores true and false saved values", () => {
    localStorage.setItem(DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY, "false");
    const { result, unmount } = renderHook(() =>
      useDeferredPhaseWalkOrder(preferences),
    );
    expect(result.current.deferredPhaseWalkOrder).toBe(false);
    expect(readDeferredPhaseWalkOrder(preferences)).toBe(false);

    unmount();
    localStorage.setItem(DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY, "true");
    const next = renderHook(() => useDeferredPhaseWalkOrder(preferences));
    expect(next.result.current.deferredPhaseWalkOrder).toBe(true);
  });

  it("falls back to true for invalid saved values and read failures", () => {
    localStorage.setItem(DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY, "invalid");
    const invalid = renderHook(() => useDeferredPhaseWalkOrder(preferences));
    expect(invalid.result.current.deferredPhaseWalkOrder).toBe(true);
    invalid.unmount();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("localStorage unavailable");
    });

    const failedRead = renderHook(() => useDeferredPhaseWalkOrder(preferences));
    expect(failedRead.result.current.deferredPhaseWalkOrder).toBe(true);
    expect(readDeferredPhaseWalkOrder(preferences)).toBe(true);
  });

  it("persists direct and functional setter updates", () => {
    const { result } = renderHook(() => useDeferredPhaseWalkOrder(preferences));

    act(() => {
      result.current.setDeferredPhaseWalkOrder(false);
    });

    expect(result.current.deferredPhaseWalkOrder).toBe(false);
    expect(localStorage.getItem(DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY)).toBe(
      "false",
    );

    act(() => {
      result.current.setDeferredPhaseWalkOrder((previous) => !previous);
    });

    expect(result.current.deferredPhaseWalkOrder).toBe(true);
    expect(localStorage.getItem(DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY)).toBe(
      "true",
    );
  });

  it("updates in memory without throwing when the write fails", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("localStorage unavailable");
    });

    const { result } = renderHook(() => useDeferredPhaseWalkOrder(preferences));

    expect(() => {
      act(() => {
        result.current.setDeferredPhaseWalkOrder(false);
      });
    }).not.toThrow();

    expect(result.current.deferredPhaseWalkOrder).toBe(false);
  });
});

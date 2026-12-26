import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  disabledSharingAvailability,
  enabledSharingAvailability,
} from "../../../test/sharingFixtures";
import { createSharingBridge } from "../bridge/sharingBridge";
import { createSharingClient } from "../data/sharingClient";
import { createSharingSdkLoader } from "../data/sharingSdkLoader";
import { createSignInHandoffStorage } from "../data/signInHandoffStorage";
import type { SharingRuntime, SharingRuntimeState } from "../types";
import {
  useSharingBridgeState,
  useSharingEditBlockedNotice,
  useSharingSession,
} from "./useSharingSession";

const state: SharingRuntimeState = {
  database: "ready",
  databaseMessage: null,
  lock: { role: "follower", takenOver: false },
  links: [
    {
      schemaVersion: 1,
      roomId: "room",
      eventName: "旧い名前",
      state: "linked",
      uid: null,
      role: null,
      linkedAt: 1,
      updatedAt: 1,
    },
  ],
  replicaItemIds: { room: ["a"] },
};

const runtime: SharingRuntime = {
  getState: () => state,
  subscribe: () => () => {},
  whenStarted: () => Promise.resolve(),
  saveRoomLink: () => Promise.reject(new Error("unused")),
  putReplicas: () => Promise.resolve(),
  setRoomEnded: () => Promise.resolve(),
  listReplicas: () => Promise.resolve([]),
  storeReplicas: () => Promise.resolve(),
  listOutbox: () => Promise.resolve([]),
  storeOutbox: () => Promise.resolve(),
  readDeviceSettings: () => Promise.resolve({ noticesMuted: false }),
  storeDeviceSettings: () => Promise.resolve(),
  readPlacementSnapshot: () => Promise.resolve(null),
  storePlacementSnapshot: () => Promise.resolve(),
  readPlacementFilterRooms: () => Promise.resolve([]),
  storePlacementFilterRoom: () => Promise.resolve(),
  readHostStateMark: () => Promise.resolve(null),
  storeHostStateMark: () => Promise.resolve(),
  readMemberAdds: () => Promise.resolve([]),
  storeMemberAdds: () => Promise.resolve(),
  readHandoffRecord: () => Promise.resolve(null),
  storeHandoffRecord: () => Promise.resolve(),
  listMapStates: () => Promise.resolve([]),
  storeMapStates: () => Promise.resolve(),
  listRouteStates: () => Promise.resolve([]),
  storeRouteStates: () => Promise.resolve(),
  applyEventIdentityChange: () => Promise.resolve(),
  relinkRoom: () => Promise.resolve(),
  removeRoom: () => Promise.resolve(),
  refresh: () => Promise.resolve(),
  takeOverLock: () => {},
  stop: () => {},
};

const clientOver = (loader: ReturnType<typeof createSharingSdkLoader>) =>
  createSharingClient({
    availability: enabledSharingAvailability,
    loader,
    takeLaunch: () => ({ kind: "none" }),
    storage: createSignInHandoffStorage(null, null),
    origin: () => "https://app.example",
    navigate: () => {},
    now: () => 0,
    random: (length) => new Uint8Array(length),
  });

const openBridge = () =>
  createSharingBridge(enabledSharingAvailability, () =>
    Promise.resolve({ startSharingRuntime: () => runtime }),
  );

describe("useSharingBridgeState", () => {
  // フラグOFFでは、共有のcodeを読み込まず、何も編集不可にしない。
  it("stays off and loads nothing with the feature gate closed", async () => {
    const importRuntime = vi.fn();
    const bridge = createSharingBridge(
      disabledSharingAvailability,
      importRuntime,
    );
    const hook = renderHook(() => useSharingBridgeState(bridge));
    await act(async () => {});
    expect(importRuntime).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({
      status: "off",
      runtime: null,
      blockedEvents: new Set(),
      staleEvents: new Set(),
    });
  });

  it("starts the runtime on mount and follows its state", async () => {
    const bridge = openBridge();
    const stable = renderHook(() => useSharingBridgeState(bridge));
    await act(async () => {});
    expect(stable.result.current.status).toBe("running");
    expect([...stable.result.current.blockedEvents]).toEqual(["旧い名前"]);
  });
});

describe("useSharingSession", () => {
  it("resolves every room link against the local events", async () => {
    const bridge = openBridge();
    const client = clientOver(
      createSharingSdkLoader(enabledSharingAvailability, null),
    );
    const hook = renderHook(
      ({ events }) => useSharingSession(events, { bridge, client }),
      {
        initialProps: {
          events: { 新しい名前: ["a"] } as Record<string, string[]>,
        },
      },
    );
    await act(async () => {});
    expect(hook.result.current.resolutions).toEqual([
      {
        status: "stopped",
        roomId: "room",
        eventName: "旧い名前",
        cause: "event-not-found",
        candidates: [{ eventName: "新しい名前", matchedItemCount: 1 }],
      },
    ]);
    hook.rerender({ events: { 旧い名前: ["a"] } });
    expect(hook.result.current.resolutions).toEqual([
      { status: "linked", roomId: "room", eventName: "旧い名前" },
    ]);
  });

  it("loads the connection only when asked, and reports a failure", async () => {
    const bridge = openBridge();
    const importSdk = vi.fn(() => Promise.reject(new Error("offline")));
    const client = clientOver(
      createSharingSdkLoader(enabledSharingAvailability, importSdk),
    );
    const hook = renderHook(() => useSharingSession({}, { bridge, client }));
    await act(async () => {});
    expect(importSdk).not.toHaveBeenCalled();
    expect(hook.result.current.connection).toBe("idle");
    await act(async () => hook.result.current.prepareConnection());
    expect(importSdk).toHaveBeenCalledOnce();
    expect(hook.result.current.connection).toBe("failed");
  });
});

describe("useSharingEditBlockedNotice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows one notice for a burst of refused edits", () => {
    const bridge = openBridge();
    const notify = vi.fn();
    const hook = renderHook(() => useSharingEditBlockedNotice(notify, bridge));
    for (let count = 0; count < 5; count++)
      bridge.editGuard.onEditBlocked?.("即売会", "理由");
    expect(notify).toHaveBeenCalledExactlyOnceWith("理由");
    vi.advanceTimersByTime(3000);
    bridge.editGuard.onEditBlocked?.("即売会", "理由");
    expect(notify).toHaveBeenCalledTimes(2);
    hook.unmount();
    vi.advanceTimersByTime(3000);
    bridge.editGuard.onEditBlocked?.("即売会", "理由");
    expect(notify).toHaveBeenCalledTimes(2);
  });
});

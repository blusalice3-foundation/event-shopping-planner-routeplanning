import { describe, expect, it, vi } from "vitest";
import type { ExternalItemChangePort } from "../../../app/ports/ExternalItemChangePort";
import { shoppingItem } from "../../../test/sharingFakes";
import {
  disabledSharingAvailability as flagOff,
  enabledSharingAvailability as enabled,
  incompleteSharingAvailability,
} from "../../../test/sharingFixtures";
import {
  HOLDER_OWNER_FIELDS_REASON,
  MEMBER_ADD_OWN_LIMIT_REASON,
  MEMBER_ADD_ROOM_LIMIT_REASON,
  MEMBER_ADD_UNREADY_REASON,
  MEMBER_BULK_ADD_REASON,
  MEMBER_CONTENT_REASON,
  MEMBER_DELETE_REASON,
} from "../domain/itemChangeGuard";
import {
  EMPTY_SYNC_STATE,
  type MemberAddState,
  type RoomSyncView,
  type SharingSync,
} from "../domain/syncState";
import { SHARING_LIMITS } from "../domain/shareability";
import type {
  LocalEventIdentityChange,
  RoomLinkRecord,
  SharingRuntime,
  SharingRuntimeState,
  SharingTabRole,
} from "../types";
import {
  SHARED_EVENT_READ_ONLY_REASON,
  SHARED_EVENT_RELOAD_REASON,
  createSharingBridge,
  sharedEventDeleteBlockedReason,
  sharedEventReplaceBlockedReason,
  sharingBridge,
  type SharingRuntimeModule,
} from "./sharingBridge";

const link = (eventName: string): RoomLinkRecord => ({
  schemaVersion: 1,
  roomId: `room-${eventName}`,
  eventName,
  state: "linked",
  uid: null,
  role: null,
  linkedAt: 1,
  updatedAt: 1,
});

/** A runtime whose state the test sets. */
function fakeRuntime(role: SharingTabRole, links: RoomLinkRecord[] = []) {
  let state: SharingRuntimeState = {
    database: "ready",
    databaseMessage: null,
    lock: { role, takenOver: false },
    links,
    replicaItemIds: {},
  };
  const listeners = new Set<(state: SharingRuntimeState) => void>();
  const changes: LocalEventIdentityChange[] = [];
  const runtime: SharingRuntime = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    whenStarted: () => Promise.resolve(),
    saveRoomLink: vi.fn((input) => Promise.resolve(link(input.eventName))),
    putReplicas: vi.fn(() => Promise.resolve()),
    // As the runtime does: the link is changed, and the state is read again.
    setRoomEnded: vi.fn((roomId: string, ended: boolean) => {
      const { ended: _was, ...rest } = state.links.find(
        (candidate) => candidate.roomId === roomId,
      )!;
      const next: RoomLinkRecord = ended ? { ...rest, ended: true } : rest;
      state = {
        ...state,
        links: state.links.map((candidate) =>
          candidate.roomId === roomId ? next : candidate,
        ),
      };
      for (const listener of listeners) listener(state);
      return Promise.resolve();
    }),
    listReplicas: vi.fn(() => Promise.resolve([])),
    storeReplicas: vi.fn(() => Promise.resolve()),
    listOutbox: vi.fn(() => Promise.resolve([])),
    storeOutbox: vi.fn(() => Promise.resolve()),
    readDeviceSettings: vi.fn(() => Promise.resolve({ noticesMuted: false })),
    storeDeviceSettings: vi.fn(() => Promise.resolve()),
    readPlacementSnapshot: vi.fn(() => Promise.resolve(null)),
    storePlacementSnapshot: vi.fn(() => Promise.resolve()),
    readPlacementFilterRooms: vi.fn(() => Promise.resolve([])),
    storePlacementFilterRoom: vi.fn(() => Promise.resolve()),
    readHostStateMark: vi.fn(() => Promise.resolve(null)),
    storeHostStateMark: vi.fn(() => Promise.resolve()),
    readMemberAdds: vi.fn(() => Promise.resolve([])),
    storeMemberAdds: vi.fn(() => Promise.resolve()),
    readHandoffRecord: vi.fn(() => Promise.resolve(null)),
    storeHandoffRecord: vi.fn(() => Promise.resolve()),
    listMapStates: vi.fn(() => Promise.resolve([])),
    storeMapStates: vi.fn(() => Promise.resolve()),
    listRouteStates: vi.fn(() => Promise.resolve([])),
    storeRouteStates: vi.fn(() => Promise.resolve()),
    applyEventIdentityChange: (change) => {
      changes.push(change);
      return Promise.resolve();
    },
    relinkRoom: vi.fn(() => Promise.resolve()),
    removeRoom: vi.fn(() => Promise.resolve()),
    refresh: vi.fn(() => Promise.resolve()),
    takeOverLock: vi.fn(),
    stop: () => {},
  };
  return {
    runtime,
    changes,
    set(patch: Partial<SharingRuntimeState>) {
      state = { ...state, ...patch };
      for (const listener of listeners) listener(state);
    },
  };
}

const settle = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

describe("with the feature gate closed", () => {
  // 完了条件：feature flag OFFまたは設定欠落で、共有のcodeを読み込まない。
  it.each([
    ["the flag is off", flagOff],
    ["a setting is missing", incompleteSharingAvailability],
  ])("never loads the runtime when %s", async (_name, availability) => {
    const importRuntime = vi.fn<() => Promise<SharingRuntimeModule>>();
    const bridge = createSharingBridge(availability, importRuntime);
    bridge.start();
    bridge.notifyEventIdentityChange({ kind: "delete", name: "即売会" });
    await settle();
    expect(importRuntime).not.toHaveBeenCalled();
    expect(bridge.getState()).toEqual({
      status: "off",
      runtime: null,
      blockedEvents: new Set(),
      staleEvents: new Set(),
    });
    expect(bridge.editGuard.blockedEventNames().size).toBe(0);
    await expect(bridge.relinkRoom("room", "即売会")).rejects.toMatchObject({
      code: "sharing-disabled",
    });
  });

  it("stays off when the build carries no runtime import", () => {
    const bridge = createSharingBridge(enabled, null);
    bridge.start();
    expect(bridge.getState().status).toBe("off");
  });

  it("is off in a build without the flag", () => {
    expect(import.meta.env.VITE_SHARING_ENABLED).not.toBe("true");
    sharingBridge.start();
    expect(sharingBridge.getState().status).toBe("off");
  });
});

describe("with the feature gate open", () => {
  it("loads the runtime once, on start", async () => {
    const fake = fakeRuntime("owner");
    const importRuntime = vi.fn(() =>
      Promise.resolve({ startSharingRuntime: () => fake.runtime }),
    );
    const bridge = createSharingBridge(enabled, importRuntime);
    expect(bridge.getState().status).toBe("idle");
    expect(importRuntime).not.toHaveBeenCalled();
    const listener = vi.fn();
    bridge.subscribe(listener);

    bridge.start();
    bridge.start();
    expect(bridge.getState().status).toBe("starting");
    await settle();

    expect(importRuntime).toHaveBeenCalledOnce();
    expect(bridge.getState()).toMatchObject({
      status: "running",
      runtime: { database: "ready", lock: { role: "owner" } },
    });
    expect(listener).toHaveBeenCalled();
  });

  // lockを取れないtabでは、共有中のeventだけを編集不可にし、理由を表示する。
  it("makes the shared events read-only while another tab holds the lock", async () => {
    const fake = fakeRuntime("follower", [link("即売会")]);
    const bridge = createSharingBridge(enabled, () =>
      Promise.resolve({ startSharingRuntime: () => fake.runtime }),
    );
    bridge.start();
    await settle();
    expect([...bridge.editGuard.blockedEventNames()]).toEqual(["即売会"]);
    expect(bridge.editGuard.blockedReason("即売会")).toBe(
      SHARED_EVENT_READ_ONLY_REASON,
    );

    fake.set({ links: [link("即売会"), link("夏")] });
    expect([...bridge.editGuard.blockedEventNames()]).toEqual(["即売会", "夏"]);

    fake.set({ lock: { role: "owner", takenOver: true } });
    expect(bridge.editGuard.blockedEventNames().size).toBe(0);
  });

  // 2026-12-13の決定：担当が別のtabへ移ったtabでは、共有中のeventを編集不可にする。
  it("makes the shared events read-only when another tab takes the lock, and asks the runtime to take it", async () => {
    const fake = fakeRuntime("owner", [link("即売会")]);
    const bridge = createSharingBridge(enabled, () =>
      Promise.resolve({ startSharingRuntime: () => fake.runtime }),
    );
    // Nothing is running yet: nothing to take.
    bridge.takeOverLock();
    bridge.start();
    await settle();
    expect(bridge.editGuard.blockedEventNames().size).toBe(0);

    fake.set({
      lock: { role: "follower", takenOver: false, movedAway: true },
    });
    expect([...bridge.editGuard.blockedEventNames()]).toEqual(["即売会"]);
    expect(fake.runtime.takeOverLock).not.toHaveBeenCalled();

    bridge.takeOverLock();
    await settle();
    expect(fake.runtime.takeOverLock).toHaveBeenCalledOnce();
  });
  // 担当のtabが共有中のeventを改名・削除しても、古い名前を表示したままのtabでは、
  // 再読み込みまでその名前を編集不可のままにする。
  describe("when another tab renames or deletes a shared event", () => {
    const followerWith = async (links: RoomLinkRecord[]) => {
      const fake = fakeRuntime("follower", links);
      const bridge = createSharingBridge(enabled, () =>
        Promise.resolve({ startSharingRuntime: () => fake.runtime }),
      );
      bridge.start();
      await settle();
      return { fake, bridge };
    };

    it("keeps the old name read-only and asks for a reload", async () => {
      const { fake, bridge } = await followerWith([link("即売会"), link("夏")]);
      expect(bridge.getState().staleEvents.size).toBe(0);

      // The tab in charge renamed 即売会. The link follows the new name.
      fake.set({
        links: [{ ...link("即売会"), eventName: "冬の即売会" }, link("夏")],
      });
      expect([...bridge.editGuard.blockedEventNames()].sort()).toEqual(
        ["即売会", "冬の即売会", "夏"].sort(),
      );
      expect([...bridge.getState().staleEvents]).toEqual(["即売会"]);
      expect(bridge.editGuard.blockedReason("即売会")).toBe(
        SHARED_EVENT_RELOAD_REASON,
      );
      expect(bridge.editGuard.blockedReason("夏")).toBe(
        SHARED_EVENT_READ_ONLY_REASON,
      );
    });

    it("keeps a deleted event read-only", async () => {
      const { fake, bridge } = await followerWith([link("即売会")]);
      fake.set({ links: [{ ...link("即売会"), state: "event-deleted" }] });
      expect([...bridge.editGuard.blockedEventNames()]).toEqual(["即売会"]);
      expect([...bridge.getState().staleEvents]).toEqual(["即売会"]);
    });

    it("keeps the old name read-only after this tab takes the lock over", async () => {
      const { fake, bridge } = await followerWith([link("即売会"), link("夏")]);
      fake.set({
        links: [{ ...link("即売会"), eventName: "冬の即売会" }, link("夏")],
      });
      fake.set({ lock: { role: "owner", takenOver: true } });
      // 夏 is still linked, so the tab in charge edits it. 即売会 is not.
      expect([...bridge.editGuard.blockedEventNames()]).toEqual(["即売会"]);
      expect([...bridge.getState().staleEvents]).toEqual(["即売会"]);
    });

    it("keeps the old name read-only when the event is renamed back", async () => {
      const { fake, bridge } = await followerWith([link("即売会")]);
      fake.set({ links: [{ ...link("即売会"), eventName: "冬の即売会" }] });
      fake.set({ links: [link("即売会")] });
      fake.set({ lock: { role: "owner", takenOver: true } });
      // Both names left the links at some point while this tab followed them.
      expect([...bridge.editGuard.blockedEventNames()].sort()).toEqual(
        ["即売会", "冬の即売会"].sort(),
      );
    });

    it("releases nothing, and reports nothing as changed, while the links cannot be read", async () => {
      const { fake, bridge } = await followerWith([link("即売会")]);
      fake.set({ database: "unavailable", links: [] });
      expect([...bridge.editGuard.blockedEventNames()]).toEqual(["即売会"]);
      expect(bridge.getState().staleEvents.size).toBe(0);
      expect(bridge.editGuard.blockedReason("即売会")).toBe(
        SHARED_EVENT_READ_ONLY_REASON,
      );

      fake.set({ database: "ready", links: [link("即売会")] });
      expect([...bridge.editGuard.blockedEventNames()]).toEqual(["即売会"]);
      expect(bridge.getState().staleEvents.size).toBe(0);
    });

    it("does not hold a name this tab renamed itself after taking the lock over", async () => {
      const { fake, bridge } = await followerWith([link("即売会")]);
      fake.set({ lock: { role: "owner", takenOver: true } });
      bridge.notifyEventIdentityChange({
        kind: "rename",
        previousName: "即売会",
        nextName: "冬の即売会",
      });
      fake.set({ links: [{ ...link("即売会"), eventName: "冬の即売会" }] });
      expect(bridge.editGuard.blockedEventNames().size).toBe(0);
      expect(bridge.getState().staleEvents.size).toBe(0);
    });
  });

  it("blocks nothing in the tab that holds the lock", async () => {
    const fake = fakeRuntime("owner", [link("即売会")]);
    const bridge = createSharingBridge(enabled, () =>
      Promise.resolve({ startSharingRuntime: () => fake.runtime }),
    );
    bridge.start();
    await settle();
    expect(bridge.editGuard.blockedEventNames().size).toBe(0);
  });

  // 監査 2026-12-27 の2番（D1：案A）：共有が続いているイベントは、全体の
  // 置き換え（バックアップの「同名で置換」）を断る。host でも member でも同じ。
  describe("replacing a shared event as a whole", () => {
    const start = async (
      role: SharingTabRole,
      links: RoomLinkRecord[],
    ): Promise<{
      fake: ReturnType<typeof fakeRuntime>;
      reason: (eventName: string) => string | null | undefined;
    }> => {
      const fake = fakeRuntime(role, links);
      const bridge = createSharingBridge(enabled, () =>
        Promise.resolve({ startSharingRuntime: () => fake.runtime }),
      );
      bridge.start();
      await settle();
      return {
        fake,
        reason: (eventName) =>
          bridge.editGuard.eventReplaceBlockedReason?.(eventName),
      };
    };

    it("is refused while the room goes on, for the host and for a member", async () => {
      for (const role of ["host", "member"] as const) {
        const { reason } = await start("owner", [
          { ...link("即売会"), uid: "uid-a", role },
        ]);
        expect(reason("即売会")).toBe(
          sharedEventReplaceBlockedReason("即売会"),
        );
        // An event that is not shared is never refused.
        expect(reason("夏")).toBeNull();
      }
      expect(sharedEventReplaceBlockedReason("即売会")).toContain(
        "「即売会」は共有中のため、同名で置換できません。",
      );
    });

    it("is allowed once the room is over for this device, or its event is gone", async () => {
      const { fake, reason } = await start("owner", [link("即売会")]);
      expect(reason("即売会")).not.toBeNull();
      fake.set({ links: [{ ...link("即売会"), ended: true }] });
      expect(reason("即売会")).toBeNull();
      fake.set({ links: [link("即売会")] });
      expect(reason("即売会")).not.toBeNull();
      fake.set({ links: [{ ...link("即売会"), state: "event-deleted" }] });
      expect(reason("即売会")).toBeNull();
      fake.set({ links: [] });
      expect(reason("即売会")).toBeNull();
    });

    it("is refused in a tab that is not in charge as well", async () => {
      const { reason } = await start("follower", [link("即売会")]);
      expect(reason("即売会")).not.toBeNull();
    });

    it("releases nothing while the links cannot be read", async () => {
      const { fake, reason } = await start("owner", [link("即売会")]);
      fake.set({ database: "unavailable", links: [] });
      expect(reason("即売会")).not.toBeNull();
    });

    it("refuses nothing in a build without sharing", () => {
      expect(
        sharingBridge.editGuard.eventReplaceBlockedReason?.("即売会") ?? null,
      ).toBeNull();
    });
  });

  // 監査 2026-12-27（2回目）の3番（D1：案A）：共有が続いているイベントは、
  // 削除を断る。理由の文は、host と member で、次にすること（終了・退出）が違う。
  describe("deleting a shared event", () => {
    const start = async (
      role: SharingTabRole,
      links: RoomLinkRecord[],
    ): Promise<{
      fake: ReturnType<typeof fakeRuntime>;
      reason: (eventName: string) => string | null | undefined;
    }> => {
      const fake = fakeRuntime(role, links);
      const bridge = createSharingBridge(enabled, () =>
        Promise.resolve({ startSharingRuntime: () => fake.runtime }),
      );
      bridge.start();
      await settle();
      return {
        fake,
        reason: (eventName) =>
          bridge.editGuard.eventDeleteBlockedReason?.(eventName),
      };
    };

    it("is refused while the room goes on, with what the host or the member does first", async () => {
      const host = await start("owner", [
        { ...link("即売会"), uid: "uid-a", role: "host" },
      ]);
      expect(host.reason("即売会")).toBe(
        sharedEventDeleteBlockedReason("即売会", "host"),
      );
      expect(host.reason("即売会")).toContain(
        "「即売会」は共有中のため、削除できません。",
      );
      expect(host.reason("即売会")).toContain("「共有を終了する」");
      expect(host.reason("即売会")).not.toContain("「退出する」");
      // An event that is not shared is never refused.
      expect(host.reason("夏")).toBeNull();

      const member = await start("owner", [
        { ...link("即売会"), uid: "uid-b", role: "member" },
      ]);
      expect(member.reason("即売会")).toBe(
        sharedEventDeleteBlockedReason("即売会", "member"),
      );
      expect(member.reason("即売会")).toContain("「退出する」");
      expect(member.reason("即売会")).not.toContain("「共有を終了する」");
    });

    it("names both ways out while the role is not known yet", async () => {
      const { reason } = await start("owner", [
        { ...link("即売会"), role: null },
      ]);
      expect(reason("即売会")).toBe(
        sharedEventDeleteBlockedReason("即売会", null),
      );
      expect(reason("即売会")).toContain("削除できません。");
    });

    it("is allowed once the room is over for this device, or its link is gone", async () => {
      const { fake, reason } = await start("owner", [link("即売会")]);
      expect(reason("即売会")).not.toBeNull();
      fake.set({ links: [{ ...link("即売会"), ended: true }] });
      expect(reason("即売会")).toBeNull();
      fake.set({ links: [link("即売会")] });
      expect(reason("即売会")).not.toBeNull();
      fake.set({ links: [{ ...link("即売会"), state: "event-deleted" }] });
      expect(reason("即売会")).toBeNull();
      // 「この端末の結び付けを外す」の後。
      fake.set({ links: [] });
      expect(reason("即売会")).toBeNull();
    });

    it("is refused in a tab that is not in charge as well", async () => {
      const { reason } = await start("follower", [link("即売会")]);
      expect(reason("即売会")).not.toBeNull();
    });

    it("releases nothing while the links cannot be read", async () => {
      const { fake, reason } = await start("owner", [
        { ...link("即売会"), role: "host" },
      ]);
      fake.set({ database: "unavailable", links: [] });
      expect(reason("即売会")).toBe(
        sharedEventDeleteBlockedReason("即売会", "host"),
      );
    });

    it("refuses nothing in a build without sharing", () => {
      expect(
        sharingBridge.editGuard.eventDeleteBlockedReason?.("即売会") ?? null,
      ).toBeNull();
    });
  });

  it("tells every listener about a refused edit", () => {
    const bridge = createSharingBridge(enabled, () => new Promise(() => {}));
    const first = vi.fn();
    const second = vi.fn();
    const stop = bridge.onEditBlocked(first);
    bridge.onEditBlocked(second);
    bridge.editGuard.onEditBlocked?.("即売会", "理由");
    stop();
    bridge.editGuard.onEditBlocked?.("即売会", "理由");
    expect(first).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledWith("即売会", "理由");
    expect(second).toHaveBeenCalledTimes(2);
  });

  // renameとdeleteの確定を受けて、room linkを付け替える。
  it("passes committed renames and deletes to the runtime, in order", async () => {
    const fake = fakeRuntime("owner");
    let loaded: (module: SharingRuntimeModule) => void = () => {};
    const bridge = createSharingBridge(
      enabled,
      () =>
        new Promise((resolve) => {
          loaded = resolve;
        }),
    );
    bridge.start();
    // The runtime chunk is still loading when the first changes are saved.
    bridge.notifyEventIdentityChange({
      kind: "rename",
      previousName: "即売会",
      nextName: "冬の即売会",
    });
    bridge.notifyEventIdentityChange({ kind: "delete", name: "別" });
    expect(fake.changes).toEqual([]);
    loaded({ startSharingRuntime: () => fake.runtime });
    await settle();
    bridge.notifyEventIdentityChange({ kind: "delete", name: "冬の即売会" });
    await settle();
    expect(fake.changes).toEqual([
      { kind: "rename", previousName: "即売会", nextName: "冬の即売会" },
      { kind: "delete", name: "別" },
      { kind: "delete", name: "冬の即売会" },
    ]);
  });

  it("survives a runtime that cannot follow a change", async () => {
    const fake = fakeRuntime("owner");
    fake.runtime.applyEventIdentityChange = () =>
      Promise.reject(new Error("storage failed"));
    const bridge = createSharingBridge(enabled, () =>
      Promise.resolve({ startSharingRuntime: () => fake.runtime }),
    );
    bridge.start();
    await settle();
    expect(() =>
      bridge.notifyEventIdentityChange({ kind: "delete", name: "即売会" }),
    ).not.toThrow();
    await settle();
    expect(bridge.getState().status).toBe("running");
  });

  it("can be started again after the runtime failed to load", async () => {
    const fake = fakeRuntime("owner");
    const importRuntime = vi
      .fn<() => Promise<SharingRuntimeModule>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ startSharingRuntime: () => fake.runtime });
    const bridge = createSharingBridge(enabled, importRuntime);
    bridge.start();
    await settle();
    expect(bridge.getState()).toEqual({
      status: "failed",
      runtime: null,
      blockedEvents: new Set(),
      staleEvents: new Set(),
    });
    // 読み込めなかった間の改名は捨てる（次回、item IDの一致で結び直す）。
    bridge.notifyEventIdentityChange({ kind: "delete", name: "即売会" });

    bridge.start();
    await settle();
    expect(bridge.getState().status).toBe("running");
    expect(fake.changes).toEqual([]);
  });

  it("forwards relink, removal and refresh to the runtime", async () => {
    const fake = fakeRuntime("owner");
    const bridge = createSharingBridge(enabled, () =>
      Promise.resolve({ startSharingRuntime: () => fake.runtime }),
    );
    await expect(bridge.refresh()).rejects.toMatchObject({
      code: "sharing-disabled",
    });
    bridge.start();
    await bridge.relinkRoom("room", "即売会");
    await bridge.removeRoom("room");
    await bridge.refresh();
    expect(fake.runtime.relinkRoom).toHaveBeenCalledWith("room", "即売会");
    expect(fake.runtime.removeRoom).toHaveBeenCalledWith("room");
    expect(fake.runtime.refresh).toHaveBeenCalledOnce();
  });

  // 共有ルームとの結び付けと、受け取った品目の控えは、担当のruntimeが保存する。
  it("forwards a new room link and its replicas to the runtime", async () => {
    const fake = fakeRuntime("owner");
    const bridge = createSharingBridge(enabled, () =>
      Promise.resolve({ startSharingRuntime: () => fake.runtime }),
    );
    const input = {
      roomId: "room-即売会",
      eventName: "即売会",
      uid: "uid-a",
      role: "host" as const,
    };
    await expect(bridge.saveRoomLink(input)).rejects.toMatchObject({
      code: "sharing-disabled",
    });
    bridge.start();
    await expect(bridge.saveRoomLink(input, [])).resolves.toMatchObject({
      roomId: "room-即売会",
    });
    await bridge.putReplicas([]);
    expect(fake.runtime.saveRoomLink).toHaveBeenCalledWith(input, []);
    expect(fake.runtime.putReplicas).toHaveBeenCalledWith([]);
  });
});

// 同期の本体は、このtabがルームを担当するときだけ読み込む。
describe("the sync session", () => {
  const port: ExternalItemChangePort = {
    readItems: () => null,
    applyItemChanges: () => Promise.resolve(),
  };
  const fakeSync = () => {
    const listeners = new Set<() => void>();
    const sync: SharingSync = {
      getState: vi.fn(() => ({ ...EMPTY_SYNC_STATE, noticesMuted: true })),
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      notifyCommitted: vi.fn(),
      resolveAttention: vi.fn(),
      admitMemberAdd: vi.fn((): MemberAddState => "open"),
      dismissNotice: vi.fn(),
      setNoticesMuted: vi.fn(),
      refresh: vi.fn(() => Promise.resolve()),
      watchRoutes: vi.fn(),
      setHideOthers: vi.fn(),
      restoreRoutes: vi.fn(() => Promise.resolve("same" as const)),
      answerRouteRestore: vi.fn(() => Promise.resolve()),
      answerMapOverwrite: vi.fn(),
      proposeHandoff: vi.fn(() => Promise.reject(new Error("unused"))),
      answerHandoff: vi.fn(() => Promise.reject(new Error("unused"))),
      handoffDayOf: vi.fn(() => null),
      handoffItemLabel: vi.fn(() => ""),
      setPause: vi.fn(() => Promise.reject(new Error("unused"))),
      clearPause: vi.fn(() => Promise.reject(new Error("unused"))),
      remainingOf: vi.fn(() => null),
      takeOver: vi.fn(() => Promise.reject(new Error("unused"))),
      giveBackTakeovers: vi.fn(() => Promise.reject(new Error("unused"))),
      answerTakenOver: vi.fn(() => Promise.reject(new Error("unused"))),
      putBackTakeovers: vi.fn(() => Promise.reject(new Error("unused"))),
      lastPurchaseChangedItem: vi.fn(() => null),
      keepEntrusted: vi.fn(),
      stop: vi.fn(),
    };
    return { sync, emit: () => listeners.forEach((listener) => listener()) };
  };
  const setup = (
    role: SharingTabRole,
    links: RoomLinkRecord[],
    importFails = false,
  ) => {
    const fake = fakeRuntime(role, links);
    const session = fakeSync();
    const startSharingSync = vi.fn(() => session.sync);
    const importSync = vi.fn(() =>
      importFails
        ? Promise.reject(new Error("chunk"))
        : Promise.resolve({ startSharingSync }),
    );
    const bridge = createSharingBridge(
      enabled,
      () => Promise.resolve({ startSharingRuntime: () => fake.runtime }),
      importSync,
    );
    return { fake, session, startSharingSync, importSync, bridge };
  };
  const shared = (role: "host" | "member"): RoomLinkRecord => ({
    ...link("即売会"),
    uid: "uid-a",
    role,
  });

  it("is not loaded while this device has no shared room", async () => {
    const { bridge, importSync } = setup("owner", []);
    bridge.attachApplication(port);
    bridge.start();
    await settle();
    expect(importSync).not.toHaveBeenCalled();
    expect(bridge.getSyncState()).toBe(EMPTY_SYNC_STATE);
    // Reporting a save costs nothing.
    bridge.notifySnapshotApplied({ eventLists: {} });
    expect(bridge.editGuard.checkedEventNames?.().size).toBe(0);
  });

  it("is not loaded in a tab that is not in charge", async () => {
    const { bridge, importSync } = setup("follower", [shared("member")]);
    bridge.attachApplication(port);
    bridge.start();
    await settle();
    expect(importSync).not.toHaveBeenCalled();
    expect(bridge.editGuard.checkedEventNames?.().size).toBe(0);
  });

  it("is not loaded before the application can take received changes", async () => {
    const { bridge, importSync } = setup("owner", [shared("member")]);
    bridge.start();
    await settle();
    expect(importSync).not.toHaveBeenCalled();
    bridge.attachApplication(port);
    await settle();
    expect(importSync).toHaveBeenCalledOnce();
  });

  // 自分の回る順番を戻す操作（SHR-DEV-005）は、同期の本体へそのまま渡す。
  it("forwards the request for the account's routes and its answer", async () => {
    const { bridge, session } = setup("owner", [shared("member")]);
    // Nothing follows the room yet: nothing can be taken in.
    await expect(bridge.restoreRoutes("room-1")).resolves.toBe("unavailable");
    await expect(
      bridge.answerRouteRestore("room-1", "1日目", "server"),
    ).resolves.toBeUndefined();
    expect(session.sync.restoreRoutes).not.toHaveBeenCalled();

    bridge.attachApplication(port);
    bridge.start();
    await settle();
    await expect(bridge.restoreRoutes("room-1")).resolves.toBe("same");
    expect(session.sync.restoreRoutes).toHaveBeenCalledExactlyOnceWith(
      "room-1",
    );
    await bridge.answerRouteRestore("room-1", "1日目", "device");
    expect(session.sync.answerRouteRestore).toHaveBeenCalledExactlyOnceWith(
      "room-1",
      "1日目",
      "device",
    );
  });

  // host の2台目の端末の問い（protocol 5.8）への答えも、同期の本体へそのまま渡す。
  it("forwards the answer about the room's maps", async () => {
    const { bridge, session } = setup("owner", [shared("member")]);
    // Nothing follows the room yet: nothing is asked, nothing is done.
    bridge.answerMapOverwrite("room-1", "server");
    expect(session.sync.answerMapOverwrite).not.toHaveBeenCalled();

    bridge.attachApplication(port);
    bridge.start();
    await settle();
    bridge.answerMapOverwrite("room-1", "device");
    expect(session.sync.answerMapOverwrite).toHaveBeenCalledExactlyOnceWith(
      "room-1",
      "device",
    );
  });

  // 受け渡しの操作（SHR-HAND-015）は、同期の本体へそのまま渡す。同期の本体が無い間は、
  // 何も送らずに、通信できないという理由で断る。
  it("forwards the steps of a handoff, and refuses them while nothing follows the room", async () => {
    const { bridge, session } = setup("owner", [shared("member")]);
    const offer = {
      kind: "give" as const,
      itemId: "item-1",
      dayKey: "1日目",
      takerUid: null,
    };
    await expect(bridge.proposeHandoff("room-1", offer)).rejects.toMatchObject({
      code: "network",
      notApplied: true,
    });
    await expect(
      bridge.answerHandoff("room-1", "handoff-1", "accept"),
    ).rejects.toMatchObject({ code: "network", notApplied: true });
    expect(bridge.handoffDayOf("room-1", "item-1")).toBeNull();
    expect(bridge.handoffItemLabel("room-1", "item-1")).toBe("");
    expect(session.sync.proposeHandoff).not.toHaveBeenCalled();

    bridge.attachApplication(port);
    bridge.start();
    await settle();
    vi.mocked(session.sync.handoffDayOf).mockReturnValue("1日目");
    vi.mocked(session.sync.handoffItemLabel).mockReturnValue("サークル / 新刊");
    await expect(bridge.proposeHandoff("room-1", offer)).rejects.toThrow(
      "unused",
    );
    expect(session.sync.proposeHandoff).toHaveBeenCalledExactlyOnceWith(
      "room-1",
      offer,
    );
    await expect(
      bridge.answerHandoff("room-1", "handoff-1", "cancel"),
    ).rejects.toThrow("unused");
    expect(session.sync.answerHandoff).toHaveBeenCalledExactlyOnceWith(
      "room-1",
      "handoff-1",
      "cancel",
    );
    expect(bridge.handoffDayOf("room-1", "item-1")).toBe("1日目");
    expect(bridge.handoffItemLabel("room-1", "item-1")).toBe("サークル / 新刊");
  });

  it("starts once for a room this tab is in charge of, and forwards to it", async () => {
    const { bridge, fake, session, startSharingSync, importSync } = setup(
      "owner",
      [shared("member")],
    );
    const listener = vi.fn();
    bridge.subscribeSync(listener);
    bridge.attachApplication(port);
    bridge.start();
    await settle();
    fake.set({ links: [shared("member"), link("夏")] });
    await settle();

    expect(importSync).toHaveBeenCalledOnce();
    expect(startSharingSync).toHaveBeenCalledExactlyOnceWith(
      fake.runtime,
      port,
    );
    expect(listener).toHaveBeenCalled();
    expect(bridge.getSyncState().noticesMuted).toBe(true);

    const eventLists = { 即売会: [] };
    bridge.notifySnapshotApplied({ eventLists });
    expect(session.sync.notifyCommitted).toHaveBeenCalledWith(eventLists);
    bridge.resolveAttention("room", "a", "reapply");
    expect(session.sync.resolveAttention).toHaveBeenCalledWith(
      "room",
      "a",
      "reapply",
    );
    bridge.dismissNotice(3);
    bridge.setNoticesMuted(false);
    bridge.setHideOthers("room", true);
    await bridge.refreshRoom("room");
    expect(session.sync.dismissNotice).toHaveBeenCalledWith(3);
    expect(session.sync.setNoticesMuted).toHaveBeenCalledWith(false);
    expect(session.sync.setHideOthers).toHaveBeenCalledWith("room", true);
    expect(session.sync.refresh).toHaveBeenCalledWith("room");

    listener.mockClear();
    session.emit();
    expect(listener).toHaveBeenCalledOnce();
  });

  // 他の member の route を見る選択は、同期の本体が無い間も覚えておく。
  it("remembers whose routes are looked at until the session is loaded, and forwards later choices", async () => {
    const { bridge, session, importSync } = setup("owner", [shared("host")]);
    bridge.start();
    await settle();
    bridge.watchRoutes("room", ["uid-b"]);
    bridge.watchRoutes("other", ["uid-c"]);
    // Ended before the session exists: not handed over.
    bridge.watchRoutes("other", []);
    expect(importSync).not.toHaveBeenCalled();

    bridge.attachApplication(port);
    await settle();
    expect(session.sync.watchRoutes).toHaveBeenCalledExactlyOnceWith("room", [
      "uid-b",
    ]);

    bridge.watchRoutes("room", ["uid-c"]);
    bridge.watchRoutes("room", []);
    expect(vi.mocked(session.sync.watchRoutes).mock.calls.slice(1)).toEqual([
      ["room", ["uid-c"]],
      ["room", []],
    ]);
  });

  it("follows no routes in a build without sharing", () => {
    const bridge = createSharingBridge(flagOff, null, null);
    expect(() => bridge.watchRoutes("room", ["uid-b"])).not.toThrow();
    expect(bridge.getSyncState()).toBe(EMPTY_SYNC_STATE);
  });

  it("stops when the application is taken away", async () => {
    const { bridge, session } = setup("owner", [shared("host")]);
    const detach = bridge.attachApplication(port);
    bridge.start();
    await settle();
    detach();
    expect(session.sync.stop).toHaveBeenCalledOnce();
    expect(bridge.getSyncState()).toBe(EMPTY_SYNC_STATE);
  });

  it("asks for the code again after it could not be loaded", async () => {
    const { bridge, fake, importSync } = setup(
      "owner",
      [shared("member")],
      true,
    );
    bridge.attachApplication(port);
    bridge.start();
    await settle();
    expect(importSync).toHaveBeenCalledOnce();
    fake.set({ links: [shared("member")] });
    await settle();
    expect(importSync).toHaveBeenCalledTimes(2);
  });

  // SHR-DATA-008：member の品目内容の編集を、入口で止める。
  it("checks the item changes of the events it follows, by this device's role", async () => {
    const { bridge, fake } = setup("owner", [shared("member")]);
    bridge.start();
    await settle();
    const guard = bridge.editGuard;
    const item = shoppingItem("a");
    expect([...(guard.checkedEventNames?.() ?? [])]).toEqual(["即売会"]);
    expect(
      guard.itemChangeBlockedReason?.("即売会", item, {
        ...item,
        title: "改題",
      }),
    ).toBe(MEMBER_CONTENT_REASON);
    expect(
      guard.itemChangeBlockedReason?.("即売会", item, {
        ...item,
        purchaseStatus: "Purchased",
      }),
    ).toBeNull();
    // An event that is not shared is never refused.
    expect(
      guard.itemChangeBlockedReason?.("夏", item, { ...item, title: "改題" }),
    ).toBeNull();

    fake.set({ links: [shared("host")] });
    expect(
      guard.itemChangeBlockedReason?.("即売会", item, {
        ...item,
        title: "改題",
      }),
    ).toBeNull();

    fake.set({ links: [{ ...shared("member"), state: "event-deleted" }] });
    expect(guard.checkedEventNames?.().size).toBe(0);
  });

  describe("what a member adds itself (sharing-fs-v3)", () => {
    const roomView = (patch: Partial<RoomSyncView> = {}): RoomSyncView => ({
      roomId: "room-即売会",
      eventName: "即売会",
      role: "member",
      uid: "uid-a",
      phase: "live",
      stopCode: null,
      linkStop: null,
      pendingCount: 0,
      unknownCount: 0,
      isolatedCount: 0,
      quotaRetryAt: null,
      attention: [],
      members: [],
      marks: new Map(),
      lastConfirmedAt: 1,
      ownItemIds: new Set(),
      memberAdd: "open",
      ...patch,
    });
    const following = async (role: "host" | "member" = "member") => {
      const made = setup("owner", [shared(role)]);
      made.bridge.attachApplication(port);
      made.bridge.start();
      await settle();
      const show = (...rooms: RoomSyncView[]): void => {
        vi.mocked(made.session.sync.getState).mockReturnValue({
          ...EMPTY_SYNC_STATE,
          rooms,
        });
      };
      show(roomView());
      return { ...made, guard: made.bridge.editGuard, show };
    };
    const own = shoppingItem("x", { source: "app" });
    const other = shoppingItem("a");

    // SHR-ADD-001、SHR-ADD-002：1回の保存で追加できるのは、1件まで。
    // SHR-DEC-067：通した1件だけを、同期へ「memberの追加」として知らせる。
    it("lets a member's save add one item, and no more", async () => {
      const { guard, session } = await following();
      const admit = vi.mocked(session.sync.admitMemberAdd);
      expect(guard.itemChangeBlockedReason?.("即売会", null, own)).toBeNull();
      expect(admit).not.toHaveBeenCalled();
      expect(guard.itemAdditionsBlockedReason?.("即売会", [own])).toBeNull();
      expect(admit.mock.calls).toEqual([["即売会", "x"]]);
      expect(
        guard.itemAdditionsBlockedReason?.("即売会", [
          shoppingItem("y", { source: "app" }),
          shoppingItem("z", { source: "app" }),
        ]),
      ).toBe(MEMBER_BULK_ADD_REASON);
      // まとめての追加は、同期へ知らせない（送られない）。
      expect(admit.mock.calls).toEqual([["即売会", "x"]]);
      // アプリで追加したもの以外は、1件でも断る。
      expect(
        guard.itemChangeBlockedReason?.(
          "即売会",
          null,
          shoppingItem("s", { source: "spreadsheet" }),
        ),
      ).toBe(MEMBER_BULK_ADD_REASON);
    });

    // SHR-ADD-005：50件・600件に達したとき、roomの状態が分からないときは、追加を断る。
    it("refuses a member's add the room cannot take, with the reason", async () => {
      // 同期が、その場で答える（画面へ出している状態の遅れに左右されない）。
      const { guard, session } = await following();
      const admit = vi.mocked(session.sync.admitMemberAdd);
      admit.mockReturnValue("own-limit");
      expect(guard.itemAdditionsBlockedReason?.("即売会", [own])).toBe(
        MEMBER_ADD_OWN_LIMIT_REASON,
      );
      admit.mockReturnValue("room-limit");
      expect(guard.itemAdditionsBlockedReason?.("即売会", [own])).toBe(
        MEMBER_ADD_ROOM_LIMIT_REASON,
      );
      // roomが止まっている、または、同期がこのeventのroomを持たない。
      admit.mockReturnValue("unready");
      expect(guard.itemAdditionsBlockedReason?.("即売会", [own])).toBe(
        MEMBER_ADD_UNREADY_REASON,
      );
      // 断った追加は、自分のitemとして覚えない。
      admit.mockReturnValue("open");
      expect(guard.itemChangeBlockedReason?.("即売会", own, null)).toBe(
        MEMBER_DELETE_REASON,
      );
    });

    it("refuses an add before the sync session is loaded", async () => {
      const { bridge } = setup("owner", [shared("member")]);
      bridge.start();
      await settle();
      expect(
        bridge.editGuard.itemAdditionsBlockedReason?.("即売会", [own]),
      ).toBe(MEMBER_ADD_UNREADY_REASON);
    });

    // SHR-ADD-004：自分が追加したitemは、内容の変更と削除ができる。
    it("lets a member change and delete what its account added", async () => {
      const { guard, show } = await following();
      const edited = { ...own, title: "改題" };
      expect(guard.itemChangeBlockedReason?.("即売会", own, edited)).toBe(
        MEMBER_CONTENT_REASON,
      );
      show(roomView({ ownItemIds: new Set(["x"]) }));
      expect(guard.itemChangeBlockedReason?.("即売会", own, edited)).toBeNull();
      expect(guard.itemChangeBlockedReason?.("即売会", own, null)).toBeNull();
      // ほかの人のitemは、今までどおり。
      expect(
        guard.itemChangeBlockedReason?.("即売会", other, {
          ...other,
          title: "改題",
        }),
      ).toBe(MEMBER_CONTENT_REASON);
      expect(guard.itemChangeBlockedReason?.("即売会", other, null)).toBe(
        MEMBER_DELETE_REASON,
      );
      // 別のevent（別のroom）の一覧は、見ない。
      show(roomView({ eventName: "夏", ownItemIds: new Set(["x"]) }));
      expect(guard.itemChangeBlockedReason?.("即売会", own, edited)).toBe(
        MEMBER_CONTENT_REASON,
      );
    });

    // SHR-DEC-262、265〜267：受け取って持っているitem（受託中・引継済）は、内容を変えられる。
    // 参加日・保護設定・削除は、止める。用を済ませた後（leaving）は、持っていない扱い。
    it("lets a member change the content of an item it holds, and no more", async () => {
      const { guard, show } = await following();
      const edited = { ...other, title: "改題", number: "21a" };
      const held = (leaving: string[] = []): RoomSyncView["handoffs"] =>
        ({
          entrusted: [{ itemId: "a", holderUid: "host" }],
          leaving: new Set(leaving),
        }) as unknown as RoomSyncView["handoffs"];
      expect(guard.itemChangeBlockedReason?.("即売会", other, edited)).toBe(
        MEMBER_CONTENT_REASON,
      );

      show(roomView({ handoffs: held() }));
      expect(
        guard.itemChangeBlockedReason?.("即売会", other, edited),
      ).toBeNull();
      expect(
        guard.itemChangeBlockedReason?.("即売会", other, {
          ...other,
          eventDate: "2日目",
        }),
      ).toBe(HOLDER_OWNER_FIELDS_REASON);
      expect(
        guard.itemChangeBlockedReason?.("即売会", other, {
          ...other,
          protectionLevel: "full",
        }),
      ).toBe(HOLDER_OWNER_FIELDS_REASON);
      expect(guard.itemChangeBlockedReason?.("即売会", other, null)).toBe(
        MEMBER_DELETE_REASON,
      );
      // 持っていないitemは、今までどおり。
      expect(
        guard.itemChangeBlockedReason?.("即売会", own, {
          ...own,
          title: "改題",
        }),
      ).toBe(MEMBER_CONTENT_REASON);

      // 用を済ませた（判定待ち）。別のevent（別のroom）。
      show(roomView({ handoffs: held(["a"]) }));
      expect(guard.itemChangeBlockedReason?.("即売会", other, edited)).toBe(
        MEMBER_CONTENT_REASON,
      );
      show(roomView({ eventName: "夏", handoffs: held() }));
      expect(guard.itemChangeBlockedReason?.("即売会", other, edited)).toBe(
        MEMBER_CONTENT_REASON,
      );
    });

    // 追加した直後（同期が保存を見る前）でも、通した追加は、自分のitemとして直せる。
    it("takes an add it let through as the account's own at once", async () => {
      const { guard } = await following();
      expect(guard.itemAdditionsBlockedReason?.("即売会", [own])).toBeNull();
      expect(
        guard.itemChangeBlockedReason?.("即売会", own, {
          ...own,
          title: "すぐに直した題",
        }),
      ).toBeNull();
      expect(guard.itemChangeBlockedReason?.("即売会", own, null)).toBeNull();
    });

    it("forgets the adds it let through when this tab follows no room as a member", async () => {
      const { guard, fake } = await following();
      expect(guard.itemAdditionsBlockedReason?.("即売会", [own])).toBeNull();
      fake.set({ links: [] });
      fake.set({ links: [shared("member")] });
      expect(guard.itemChangeBlockedReason?.("即売会", own, null)).toBe(
        MEMBER_DELETE_REASON,
      );
    });

    // hostの端末と、共有していないeventは、今までどおり。
    it("does not limit the host, or an event that is not shared", async () => {
      const { guard, show } = await following("host");
      show(
        roomView({ role: "host", memberAdd: undefined, ownItemIds: undefined }),
      );
      const many = [own, shoppingItem("y"), shoppingItem("z")];
      expect(guard.itemAdditionsBlockedReason?.("即売会", many)).toBeNull();
      expect(guard.itemChangeBlockedReason?.("即売会", other, null)).toBeNull();
      expect(guard.itemAdditionsBlockedReason?.("夏", many)).toBeNull();
    });

    // 監査 2番（D4。2026-12-26）：roomが終わったと分かった後は、そのeventを、
    // 共有していないeventと同じに編集できる。終わったことは、結び付けに残す。
    describe("once the room is over for this device", () => {
      const retitled = { ...other, title: "改題" };
      const tooLong = {
        ...other,
        title: "あ".repeat(SHARING_LIMITS.title + 1),
      };
      const many = [own, shoppingItem("y"), shoppingItem("z")];
      const ended = (code: RoomSyncView["stopCode"]): RoomSyncView =>
        roomView({ phase: "stopped", stopCode: code, memberAdd: "unready" });

      it.each([
        "room_closed",
        "room_expired",
        "room_not_found",
        "member_inactive",
      ] as const)(
        "records it on the link and stops checking a member's edits (%s)",
        async (code) => {
          const { guard, fake, session, show } = await following();
          const record = vi.mocked(fake.runtime.setRoomEnded);
          expect(
            guard.itemChangeBlockedReason?.("即売会", other, retitled),
          ).toBe(MEMBER_CONTENT_REASON);

          show(ended(code));
          session.emit();
          expect(record.mock.calls).toEqual([["room-即売会", true]]);
          await settle();

          expect(fake.runtime.getState().links[0]!.ended).toBe(true);
          expect(guard.checkedEventNames?.().size).toBe(0);
          expect(
            guard.itemChangeBlockedReason?.("即売会", other, retitled),
          ).toBeNull();
          expect(
            guard.itemChangeBlockedReason?.("即売会", other, null),
          ).toBeNull();
          expect(guard.itemAdditionsBlockedReason?.("即売会", many)).toBeNull();
          // The room is not asked about an add any more.
          expect(session.sync.admitMemberAdd).not.toHaveBeenCalled();
          // The same state again writes nothing.
          session.emit();
          expect(record).toHaveBeenCalledTimes(1);
        },
      );

      it("lifts the limits of the room on the host's device too", async () => {
        const { guard, session, show } = await following("host");
        expect(
          guard.itemChangeBlockedReason?.("即売会", other, tooLong),
        ).not.toBeNull();
        show(
          roomView({
            role: "host",
            phase: "stopped",
            stopCode: "room_expired",
            memberAdd: undefined,
          }),
        );
        session.emit();
        await settle();
        expect(
          guard.itemChangeBlockedReason?.("即売会", other, tooLong),
        ).toBeNull();
      });

      it("starts without the checks on a device that recorded it, and still follows the room", async () => {
        const made = setup("owner", [{ ...shared("member"), ended: true }]);
        made.bridge.attachApplication(port);
        made.bridge.start();
        await settle();
        const guard = made.bridge.editGuard;
        expect(guard.checkedEventNames?.().size).toBe(0);
        expect(
          guard.itemChangeBlockedReason?.("即売会", other, retitled),
        ).toBeNull();
        expect(guard.itemAdditionsBlockedReason?.("即売会", many)).toBeNull();
        // The session is loaded as before: it shows that the room is over.
        expect(made.startSharingSync).toHaveBeenCalledTimes(1);
        // While the server has not answered, the record stands.
        vi.mocked(made.session.sync.getState).mockReturnValue({
          ...EMPTY_SYNC_STATE,
          rooms: [roomView({ phase: "starting" })],
        });
        made.session.emit();
        vi.mocked(made.session.sync.getState).mockReturnValue({
          ...EMPTY_SYNC_STATE,
          rooms: [roomView({ phase: "reconnecting" })],
        });
        made.session.emit();
        expect(made.fake.runtime.setRoomEnded).not.toHaveBeenCalled();
      });

      it.each([
        ["the connection is lost", roomView({ phase: "reconnecting" })],
        ["the account is signed out", ended("not_authenticated")],
        ["sharing is switched off", ended("sharing_disabled")],
        [
          "the event is not the room's",
          roomView({ phase: "stopped", linkStop: "identity-mismatch" }),
        ],
      ])("keeps the checks while %s", async (_name, view) => {
        const { guard, fake, session, show } = await following();
        show(view);
        session.emit();
        await settle();
        expect(fake.runtime.setRoomEnded).not.toHaveBeenCalled();
        expect(guard.itemChangeBlockedReason?.("即売会", other, retitled)).toBe(
          MEMBER_CONTENT_REASON,
        );
      });

      it("takes the record back when the room is seen live", async () => {
        const made = setup("owner", [{ ...shared("member"), ended: true }]);
        made.bridge.attachApplication(port);
        made.bridge.start();
        await settle();
        vi.mocked(made.session.sync.getState).mockReturnValue({
          ...EMPTY_SYNC_STATE,
          rooms: [roomView()],
        });
        made.session.emit();
        expect(made.fake.runtime.setRoomEnded).toHaveBeenCalledExactlyOnceWith(
          "room-即売会",
          false,
        );
        await settle();
        expect(
          made.bridge.editGuard.itemChangeBlockedReason?.(
            "即売会",
            other,
            retitled,
          ),
        ).toBe(MEMBER_CONTENT_REASON);
      });

      it("tries again after the record could not be stored", async () => {
        const { guard, fake, session, show } = await following();
        const record = vi.mocked(fake.runtime.setRoomEnded);
        record.mockRejectedValueOnce(new Error("storage"));
        show(ended("room_closed"));
        session.emit();
        // One write at a time for a room.
        session.emit();
        expect(record).toHaveBeenCalledTimes(1);
        await settle();
        expect(guard.itemChangeBlockedReason?.("即売会", other, retitled)).toBe(
          MEMBER_CONTENT_REASON,
        );
        session.emit();
        expect(record).toHaveBeenCalledTimes(2);
        await settle();
        expect(
          guard.itemChangeBlockedReason?.("即売会", other, retitled),
        ).toBeNull();
      });
    });
  });
});

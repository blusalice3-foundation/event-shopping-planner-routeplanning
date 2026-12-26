// @vitest-environment jsdom
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeLockOrigin,
  type FakeLockOrigin,
} from "../../../test/sharingFakeLockManager";
import { SharingError } from "../domain/errors";
import { editBlockedEventNames } from "../domain/roomLink";
import type { SharingRuntime } from "../types";
import { SHARING_DB_NAME, openSharingDatabase } from "./sharingDb";
import { startSharingRuntime, type SharingChannel } from "./sharingRuntime";

/** Channels of one origin: a message reaches every other tab's channel. */
function createChannelHub() {
  const members = new Set<SharingChannel>();
  return (): SharingChannel => {
    const channel: SharingChannel = {
      onmessage: null,
      postMessage(message) {
        for (const other of members)
          if (other !== channel)
            queueMicrotask(() => other.onmessage?.({ data: message }));
      },
      close() {
        members.delete(channel);
      },
    };
    members.add(channel);
    return channel;
  };
}

let origin: FakeLockOrigin;
let createChannel: () => SharingChannel;
let runtimes: SharingRuntime[];

/** Starts the runtime of one more tab of the same origin. */
async function openTab() {
  const tab = origin.tab();
  const runtime = startSharingRuntime({
    locks: tab.locks,
    createChannel,
    now: () => 100,
  });
  runtimes.push(runtime);
  await runtime.whenStarted();
  await vi.waitFor(() =>
    expect(runtime.getState().lock.role).not.toBe("pending"),
  );
  return { runtime, tab };
}

const blocked = (runtime: SharingRuntime) => {
  const state = runtime.getState();
  return [...editBlockedEventNames(state.links, state.lock)];
};

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("no network in M1"))),
  );
  origin = createFakeLockOrigin();
  createChannel = createChannelHub();
  runtimes = [];
});
afterEach(() => {
  for (const runtime of runtimes) runtime.stop();
  vi.unstubAllGlobals();
});

describe("the sharing runtime in one tab", () => {
  it("opens the sharing database and takes the lock, without any network", async () => {
    const { runtime } = await openTab();
    expect(runtime.getState()).toEqual({
      database: "ready",
      databaseMessage: null,
      lock: { role: "owner", takenOver: false },
      links: [],
      replicaItemIds: {},
    });
    expect(fetch).not.toHaveBeenCalled();
    expect((await indexedDB.databases()).map((entry) => entry.name)).toEqual([
      SHARING_DB_NAME,
    ]);
  });

  it("publishes each change of the room links", async () => {
    const { runtime } = await openTab();
    const seen: string[][] = [];
    runtime.subscribe((state) =>
      seen.push(state.links.map((link) => `${link.eventName}:${link.state}`)),
    );
    await runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await runtime.applyEventIdentityChange({
      kind: "rename",
      previousName: "即売会",
      nextName: "冬の即売会",
    });
    await runtime.applyEventIdentityChange({
      kind: "delete",
      name: "冬の即売会",
    });
    expect(seen).toEqual([
      ["即売会:linked"],
      ["冬の即売会:linked"],
      ["冬の即売会:event-deleted"],
    ]);
  });

  // 監査 2番（D4）：roomが終わったことを結び付けに残す。変わったときだけ、知らせる。
  it("publishes that a room is over, once, and that it is not any more", async () => {
    const { runtime } = await openTab();
    await runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    const seen: (true | undefined)[][] = [];
    runtime.subscribe((state) =>
      seen.push(state.links.map((link) => link.ended)),
    );
    await runtime.setRoomEnded("room", true);
    await runtime.setRoomEnded("room", true);
    await runtime.setRoomEnded("missing", true);
    expect(seen).toEqual([[true]]);
    await runtime.setRoomEnded("room", false);
    expect(seen).toEqual([[true], [undefined]]);
  });

  it("keeps running when a room link is refused", async () => {
    const { runtime } = await openTab();
    await runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await expect(
      runtime.saveRoomLink({ roomId: "other", eventName: "即売会" }),
    ).rejects.toMatchObject({ code: "room-link-conflict" });
    expect(runtime.getState()).toMatchObject({
      database: "ready",
      links: [{ roomId: "room" }],
    });
  });
});

describe("two tabs", () => {
  // lockを取れないtabでは、共有中のeventだけを編集不可にする。
  it("blocks the shared event only in the tab without the lock", async () => {
    const first = await openTab();
    const second = await openTab();
    expect(first.runtime.getState().lock.role).toBe("owner");
    expect(second.runtime.getState().lock.role).toBe("follower");

    await first.runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await vi.waitFor(() =>
      expect(second.runtime.getState().links).toHaveLength(1),
    );

    expect(blocked(first.runtime)).toEqual([]);
    expect(blocked(second.runtime)).toEqual(["即売会"]);
  });

  it("follows a rename made in the other tab", async () => {
    const first = await openTab();
    const second = await openTab();
    await first.runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await first.runtime.applyEventIdentityChange({
      kind: "rename",
      previousName: "即売会",
      nextName: "冬の即売会",
    });
    await vi.waitFor(() =>
      expect(blocked(second.runtime)).toEqual(["冬の即売会"]),
    );
  });

  it("lifts the block when the tab takes the lock over", async () => {
    const first = await openTab();
    const second = await openTab();
    await first.runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await vi.waitFor(() => expect(blocked(second.runtime)).toEqual(["即売会"]));

    first.tab.close();
    first.runtime.stop();

    await vi.waitFor(() =>
      expect(second.runtime.getState().lock).toEqual({
        role: "owner",
        takenOver: true,
      }),
    );
    expect(blocked(second.runtime)).toEqual([]);
  });

  // 2026-12-13の決定：招待を開いたtabへ、担当を移す。
  it("moves the lock, and the block, to the tab that takes it", async () => {
    const first = await openTab();
    const second = await openTab();
    await first.runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await vi.waitFor(() => expect(blocked(second.runtime)).toEqual(["即売会"]));

    second.runtime.takeOverLock();

    await vi.waitFor(() =>
      expect(second.runtime.getState().lock).toEqual({
        role: "owner",
        takenOver: true,
      }),
    );
    expect(first.runtime.getState().lock).toEqual({
      role: "follower",
      takenOver: false,
      movedAway: true,
    });
    expect(blocked(second.runtime)).toEqual([]);
    expect(blocked(first.runtime)).toEqual(["即売会"]);
  });
  it("reads the links stored by an earlier session", async () => {
    const first = await openTab();
    await first.runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    first.tab.close();
    first.runtime.stop();
    // The earlier session has ended before the next one starts.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await openTab();
    expect(second.runtime.getState()).toMatchObject({
      lock: { role: "owner", takenOver: false },
      links: [{ roomId: "room", eventName: "即売会", state: "linked" }],
      replicaItemIds: { room: [] },
    });
  });

  it("reads the settings stored by an earlier session", async () => {
    const first = await openTab();
    expect(await first.runtime.readDeviceSettings()).toEqual({
      noticesMuted: false,
    });
    await first.runtime.storeDeviceSettings({ noticesMuted: true });
    first.tab.close();
    first.runtime.stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await openTab();
    expect(await second.runtime.readDeviceSettings()).toEqual({
      noticesMuted: true,
    });
    // The settings are not a room: the links are as they were.
    expect(second.runtime.getState().links).toEqual([]);
  });

  // SHR-DEC-034: the copy of the other members' routes, and the choice to hide.
  it("reads what an earlier session kept for the marks of other members", async () => {
    const first = await openTab();
    expect(await first.runtime.readPlacementSnapshot("room")).toBeNull();
    expect(await first.runtime.readPlacementFilterRooms()).toEqual([]);
    const copy = { uid: "me", asOf: 5, members: [], routes: [] };
    await first.runtime.storePlacementSnapshot("room", copy);
    await first.runtime.storePlacementFilterRoom("room", true);
    first.tab.close();
    first.runtime.stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await openTab();
    expect(await second.runtime.readPlacementSnapshot("room")).toEqual(copy);
    expect(await second.runtime.readPlacementFilterRooms()).toEqual(["room"]);
    await second.runtime.storePlacementSnapshot("room", null);
    await second.runtime.storePlacementFilterRoom("room", false);
    expect(await second.runtime.readPlacementSnapshot("room")).toBeNull();
    expect(await second.runtime.readPlacementFilterRooms()).toEqual([]);
    expect(second.runtime.getState().links).toEqual([]);
  });

  // SHR-DEV-004: what a host's device recorded about the room's document of
  // the event's sheet. It goes with the room.
  it("reads the host-state mark of an earlier session until the room is removed", async () => {
    const first = await openTab();
    expect(await first.runtime.readHostStateMark("room")).toBeNull();
    await first.runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    await first.runtime.storeHostStateMark("room", {
      rowVersion: 2,
      sent: "x",
    });
    await first.runtime.storeHostStateMark("other", {
      rowVersion: 1,
      sent: "y",
    });
    first.tab.close();
    first.runtime.stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await openTab();
    expect(await second.runtime.readHostStateMark("room")).toEqual({
      rowVersion: 2,
      sent: "x",
    });
    // The mark is not a room: the links are as they were.
    expect(second.runtime.getState().links).toHaveLength(1);

    await second.runtime.removeRoom("room");
    expect(await second.runtime.readHostStateMark("room")).toBeNull();
    expect(await second.runtime.readHostStateMark("other")).toEqual({
      rowVersion: 1,
      sent: "y",
    });
    await second.runtime.storeHostStateMark("other", null);
    expect(await second.runtime.readHostStateMark("other")).toBeNull();
  });
});

describe("a tab whose sharing database is unavailable", () => {
  it("reports it, knows no links, and recovers on a later read", async () => {
    let fail = true;
    const runtime = startSharingRuntime({
      locks: origin.tab().locks,
      createChannel,
      openDatabase: (options) =>
        fail
          ? Promise.reject(
              new SharingError(
                "sharing-database-unavailable",
                "共有用の保存領域を開けませんでした。",
              ),
            )
          : openSharingDatabase(options),
    });
    runtimes.push(runtime);
    await runtime.whenStarted();
    expect(runtime.getState()).toMatchObject({
      database: "unavailable",
      databaseMessage: "共有用の保存領域を開けませんでした。",
      links: [],
    });
    await expect(
      runtime.saveRoomLink({ roomId: "room", eventName: "即売会" }),
    ).rejects.toMatchObject({ code: "sharing-database-unavailable" });

    fail = false;
    await runtime.refresh();
    expect(runtime.getState()).toMatchObject({
      database: "ready",
      databaseMessage: null,
    });
    await runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    expect(runtime.getState().links).toHaveLength(1);
  });

  it("stops knowing the links when the connection is closed from outside", async () => {
    const { runtime } = await openTab();
    await runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    // 別の接続が版を上げようとすると、この接続は閉じられる。
    const upgrade = indexedDB.open(SHARING_DB_NAME, 2);
    await new Promise<void>((resolve) => {
      upgrade.onsuccess = () => {
        upgrade.result.close();
        resolve();
      };
    });
    expect(runtime.getState()).toMatchObject({
      database: "unavailable",
      links: [],
    });
    // 新しい版のdatabaseは、この版では開かない（書き換えもしない）。
    await expect(runtime.refresh()).rejects.toMatchObject({
      code: "sharing-database-unavailable",
    });
    expect(runtime.getState().database).toBe("unavailable");
  });
});

describe("stop", () => {
  it("releases the lock and publishes nothing afterwards", async () => {
    const first = await openTab();
    const listener = vi.fn();
    first.runtime.subscribe(listener);
    first.runtime.stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await openTab();
    expect(second.runtime.getState().lock.role).toBe("owner");
    await second.runtime.saveRoomLink({ roomId: "room", eventName: "即売会" });
    expect(listener).not.toHaveBeenCalled();
  });
});

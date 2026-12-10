// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useIndexedDbPersistence } from "../../hooks/useIndexedDbPersistence";
import { createIndexedDbPersistenceCommandAdapter } from "../../persistence/adapters/indexedDbPersistenceCommandAdapter";
import { resetDatabaseConnection } from "../../persistence/db/openDatabase";
import { createEventConsistency } from "../../types/consistency";
import type { ShoppingItem } from "../../types/item";
import { db } from "../../utils/indexedDB";
import type { EventEditGuardPort } from "../ports/EventEditGuardPort";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import {
  emptyApplicationSnapshot,
  useApplicationSnapshot,
} from "./useApplicationSnapshot";

/**
 * 設計 11章・計画 5.2 の完了条件：
 * 「別tabで別eventを編集しても、共有中のeventの保存内容が変わらない」。
 *
 * このtabは共有のlockを持たない（共有中のeventは編集不可）。lockを持つ別のtabが共有中のeventを
 * 保存した後、このtabは古い表示のまま別のeventを編集する。実際の保存経路（IndexedDB）で確かめる。
 */
const SHARED = "共有中のイベント";
const OTHER = "別のイベント";
const DAY = "1日目";

const item = (id: string, remarks = ""): ShoppingItem => ({
  id,
  circle: "サークル" + id,
  eventDate: DAY,
  block: "A",
  number: id,
  title: "新刊",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks,
});

const seed = (): PersistenceSnapshot => ({
  ...emptyApplicationSnapshot(),
  eventLists: {
    [SHARED]: [item("s1"), item("s2")],
    [OTHER]: [item("o1"), item("o2")],
  },
  executeModeItems: {
    [SHARED]: { [DAY]: ["s1", "s2"] },
    [OTHER]: { [DAY]: ["o1", "o2"] },
  },
  eventConsistency: {
    [SHARED]: createEventConsistency(),
    [OTHER]: createEventConsistency(),
  },
});

beforeEach(() => {
  resetDatabaseConnection();
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  resetDatabaseConnection();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The tab that does not hold the sharing lock, showing `activeEvent`. */
async function followerTab(activeEvent: string) {
  const initial = await db.readApplicationSnapshot();
  await db.commitApplicationSnapshotAtomically(seed(), {
    expectedRoots: initial.expectedRoots,
  });
  const onEditBlocked = vi.fn();
  const editGuard: EventEditGuardPort = {
    blockedEventNames: () => new Set([SHARED]),
    blockedReason: () => "別のタブで共有中のため編集できません。",
    onEditBlocked,
  };
  const commands = createIndexedDbPersistenceCommandAdapter();
  const hook = renderHook(() => {
    const application = useApplicationSnapshot(commands, activeEvent, DAY, {
      editGuard,
    });
    const persistence = useIndexedDbPersistence({
      persistenceCommands: commands,
      values: application.raw,
      setters: application.hydrationSetters,
      saveDelayMs: 1,
    });
    application.handlers.current = {
      stopWrites: persistence.stopWrites,
      drain: persistence.flushPendingSave,
      observeSnapshot: persistence.observeSnapshot,
      applied: persistence.acceptCommittedSnapshot,
    };
    return { application, persistence };
  });
  await waitFor(() =>
    expect(hook.result.current.persistence.isInitialized).toBe(true),
  );
  return { ...hook, onEditBlocked };
}

/** The tab that holds the lock saves a purchase in the shared event. */
async function ownerTabSavesSharedEvent() {
  const read = await db.readApplicationSnapshot();
  const next = structuredClone(read.snapshot);
  next.eventLists[SHARED] = [
    { ...item("s2", "共有の相手が購入"), purchaseStatus: "Purchased" },
    item("s1"),
    item("s3", "共有で追加された品目"),
  ];
  next.executeModeItems[SHARED] = { [DAY]: ["s2", "s3"] };
  await db.commitApplicationSnapshotAtomically(next, {
    expectedRoots: read.expectedRoots,
  });
  return {
    eventLists: next.eventLists[SHARED],
    executeModeItems: next.executeModeItems[SHARED],
  };
}

const saved = async () => (await db.readApplicationSnapshot()).snapshot;

describe("editing another event in a tab without the sharing lock", () => {
  it("keeps the shared event as the lock-holding tab saved it", async () => {
    const tab = await followerTab(OTHER);
    const shared = await ownerTabSavesSharedEvent();
    // このtabの画面は、共有中のeventの古い内容を表示したままである。
    expect(tab.result.current.application.values.eventLists[SHARED]).toEqual(
      seed().eventLists[SHARED],
    );

    // 1. 別のeventの品目の入力
    act(() => {
      tab.result.current.application.updateItemFields({
        eventName: OTHER,
        itemId: "o1",
        changes: { remarks: "このタブのメモ", purchaseStatus: "Purchased" },
        baseline: item("o1"),
        saveImmediately: true,
      });
    });
    await act(async () => tab.result.current.application.flush());
    // 2. 別のeventの並べ替え
    act(() => {
      tab.result.current.application.setters.setExecuteModeItems((current) => ({
        ...current,
        [OTHER]: { [DAY]: ["o2", "o1"] },
      }));
    });
    await act(async () => tab.result.current.application.flush());
    // 3. 別のeventへの品目の追加（command）
    await act(async () => {
      await tab.result.current.application.request({
        events: [OTHER],
        plan: (snapshot) => {
          snapshot.eventLists[OTHER] = [
            ...snapshot.eventLists[OTHER],
            item("o3", "追加"),
          ];
          return { snapshot };
        },
      });
    });

    const after = await saved();
    expect(after.eventLists[SHARED]).toEqual(shared.eventLists);
    expect(after.executeModeItems[SHARED]).toEqual(shared.executeModeItems);
    expect(after.eventLists[OTHER]).toMatchObject([
      { id: "o1", remarks: "このタブのメモ", purchaseStatus: "Purchased" },
      { id: "o2" },
      { id: "o3", remarks: "追加" },
    ]);
    expect(after.executeModeItems[OTHER]).toEqual({ [DAY]: ["o2", "o1"] });
    expect(tab.onEditBlocked).not.toHaveBeenCalled();
    expect(tab.result.current.application.failure).toBeNull();
    expect(tab.result.current.application.retryableFailures).toEqual([]);
  });

  it("refuses every edit of the shared event, so its saved content stays the other tab's", async () => {
    const tab = await followerTab(SHARED);
    const shared = await ownerTabSavesSharedEvent();

    act(() => {
      tab.result.current.application.updateItemFields({
        eventName: SHARED,
        itemId: "s1",
        changes: { remarks: "古い表示からの入力" },
        baseline: item("s1"),
        saveImmediately: true,
      });
      tab.result.current.application.setters.setExecuteModeItems((current) => ({
        ...current,
        [SHARED]: { [DAY]: ["s1"] },
      }));
      tab.result.current.application.setters.setEventLists((current) => ({
        ...current,
        [SHARED]: [],
      }));
    });
    await act(async () => {
      await tab.result.current.application.flush();
      await tab.result.current.application
        .request({
          events: [SHARED],
          plan: (snapshot) => {
            snapshot.eventLists[SHARED] = [];
            return { snapshot };
          },
        })
        .catch(() => {});
    });

    const after = await saved();
    expect(after.eventLists[SHARED]).toEqual(shared.eventLists);
    expect(after.executeModeItems[SHARED]).toEqual(shared.executeModeItems);
    expect(after.eventLists[OTHER]).toEqual(seed().eventLists[OTHER]);
    expect(tab.onEditBlocked).toHaveBeenCalledTimes(4);
    expect(tab.result.current.application.failure).toBeNull();
  });

  it("saves the view of the shared event without touching its content", async () => {
    const tab = await followerTab(SHARED);
    const shared = await ownerTabSavesSharedEvent();
    act(() => {
      tab.result.current.application.setters.setDayModes((current) => ({
        ...current,
        [SHARED]: { [DAY]: "execute" },
      }));
    });
    await act(async () => tab.result.current.application.flush());

    const after = await saved();
    expect(after.dayModes[SHARED]).toEqual({ [DAY]: "execute" });
    expect(after.eventLists[SHARED]).toEqual(shared.eventLists);
    expect(after.executeModeItems[SHARED]).toEqual(shared.executeModeItems);
    expect(tab.onEditBlocked).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type {
  EventEditGuardPort,
  EventIdentityChange,
} from "../ports/EventEditGuardPort";
import type {
  PersistenceCommandPort,
  PersistenceSnapshot,
} from "../ports/PersistenceCommandPort";
import {
  planEventDelete,
  planEventRename,
} from "../../features/consistency/domain/eventMutations";
import { createEventConsistency } from "../../types/consistency";
import type { ShoppingItem } from "../../types/item";
import {
  EventEditBlockedError,
  MutationCancelledError,
  emptyApplicationSnapshot,
  useApplicationSnapshot,
  type ApplicationSnapshotOptions,
} from "./useApplicationSnapshot";

const SHARED = "共有中のイベント";
const OTHER = "別のイベント";
const DAY = "1日目";
const REASON = "別のタブで共有中のため編集できません。";

const item = (id: string): ShoppingItem => ({
  id,
  circle: "サークル",
  eventDate: DAY,
  block: "A",
  number: id,
  title: "新刊",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "",
});

const seedLists = (): Record<string, ShoppingItem[]> => ({
  [SHARED]: [item("s1")],
  [OTHER]: [item("o1")],
});
const seed = (): PersistenceSnapshot => ({
  ...emptyApplicationSnapshot(),
  eventLists: seedLists(),
  executeModeItems: { [SHARED]: { [DAY]: ["s1"] }, [OTHER]: { [DAY]: ["o1"] } },
  eventConsistency: {
    [SHARED]: createEventConsistency(),
    [OTHER]: createEventConsistency(),
  },
});

function harness(
  options: ApplicationSnapshotOptions | undefined,
  activeEvent = SHARED,
) {
  let durable = seed();
  const commit = vi.fn(async (next: PersistenceSnapshot) => {
    durable = structuredClone(next);
  });
  const port = {
    readApplicationSnapshot: async () => ({
      snapshot: structuredClone(durable),
      expectedRoots: {},
      consistencyMissing: false,
    }),
    commitApplicationSnapshotAtomically: commit,
    bindApplicationSettings: () => () => {},
  } as unknown as PersistenceCommandPort;
  const hook = renderHook(() =>
    useApplicationSnapshot(port, activeEvent, DAY, options),
  );
  act(() => {
    const initial = seed();
    hook.result.current.hydrationSetters.setEventLists(seedLists());
    hook.result.current.hydrationSetters.setExecuteModeItems(
      initial.executeModeItems,
    );
    hook.result.current.hydrationSetters.setEventConsistency(
      initial.eventConsistency,
    );
  });
  return { ...hook, commit, durable: () => durable };
}

function followerGuard(blocked: string[] = [SHARED]) {
  const onEditBlocked = vi.fn();
  const editGuard: EventEditGuardPort = {
    blockedEventNames: () => new Set(blocked),
    blockedReason: () => REASON,
    onEditBlocked,
  };
  return { editGuard, onEditBlocked, blocked };
}

// lockを取れないtabでは、共有中のeventだけを編集不可にし、理由を表示する。
// 他のeventと共有以外の機能は使える。
describe("a tab in which the shared event is read-only", () => {
  it("refuses a setter edit of the shared event and saves nothing", async () => {
    const guard = followerGuard();
    const h = harness(guard);
    act(() => {
      h.result.current.setters.setEventLists((current) => ({
        ...current,
        [SHARED]: current[SHARED].map((entry) => ({
          ...entry,
          purchaseStatus: "Purchased" as const,
        })),
      }));
    });
    await act(async () => h.result.current.flush());
    expect(guard.onEditBlocked).toHaveBeenCalledWith(SHARED, REASON);
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.result.current.values.eventLists[SHARED][0].purchaseStatus).toBe(
      "None",
    );
    expect(h.result.current.isPending()).toBe(false);
    expect(h.result.current.failure).toBeNull();
    expect(h.durable()).toEqual(seed());
  });

  it("saves a setter edit of another event", async () => {
    const guard = followerGuard();
    const h = harness(guard, OTHER);
    act(() => {
      h.result.current.setters.setExecuteModeItems((current) => ({
        ...current,
        [OTHER]: { [DAY]: [] },
      }));
    });
    await act(async () => h.result.current.flush());
    expect(guard.onEditBlocked).not.toHaveBeenCalled();
    expect(h.durable().executeModeItems[OTHER]).toEqual({ [DAY]: [] });
    expect(h.durable().executeModeItems[SHARED]).toEqual({ [DAY]: ["s1"] });
    expect(h.durable().eventLists).toEqual(seed().eventLists);
  });

  it("still lets the shared event's view be switched", async () => {
    const guard = followerGuard();
    const h = harness(guard);
    act(() => {
      h.result.current.setters.setDayModes({ [SHARED]: { [DAY]: "execute" } });
    });
    await act(async () => h.result.current.flush());
    expect(guard.onEditBlocked).not.toHaveBeenCalled();
    expect(h.durable().dayModes).toEqual({ [SHARED]: { [DAY]: "execute" } });
    expect(h.durable().eventLists).toEqual(seed().eventLists);
  });

  it("refuses a field edit of a shared item", async () => {
    const guard = followerGuard();
    const h = harness(guard);
    act(() => {
      h.result.current.updateItemFields({
        eventName: SHARED,
        itemId: "s1",
        changes: { remarks: "買えた" },
        baseline: item("s1"),
      });
    });
    await act(async () => h.result.current.flush());
    expect(guard.onEditBlocked).toHaveBeenCalledWith(SHARED, REASON);
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.result.current.values.eventLists[SHARED][0].remarks).toBe("");
  });

  // 行は入力を先に表示する。拒否のたびに番号を進め、画面が受け付け済みの値を読み直せるようにする。
  it("advances the refused-edit revision once for each refused edit", async () => {
    const guard = followerGuard();
    const h = harness(guard);
    expect(h.result.current.refusedEditRevision).toBe(0);
    act(() => {
      h.result.current.updateItemFields({
        eventName: SHARED,
        itemId: "s1",
        changes: { quantity: 3 },
        baseline: item("s1"),
      });
    });
    expect(h.result.current.refusedEditRevision).toBe(1);
    act(() => {
      h.result.current.setters.setExecuteModeItems((current) => ({
        ...current,
        [SHARED]: { [DAY]: [] },
      }));
    });
    expect(h.result.current.refusedEditRevision).toBe(2);
    await act(async () => {
      await h.result.current
        .request({ events: [SHARED], plan: (snapshot) => ({ snapshot }) })
        .catch(() => {});
    });
    expect(h.result.current.refusedEditRevision).toBe(3);
  });

  it("leaves the refused-edit revision alone for edits that are accepted", async () => {
    const guard = followerGuard();
    const h = harness(guard, OTHER);
    act(() => {
      h.result.current.updateItemFields({
        eventName: OTHER,
        itemId: "o1",
        changes: { quantity: 3 },
        baseline: item("o1"),
        saveImmediately: true,
      });
      h.result.current.setters.setDayModes({ [SHARED]: { [DAY]: "execute" } });
    });
    await act(async () => h.result.current.flush());
    expect(h.result.current.refusedEditRevision).toBe(0);
  });
  it("saves a field edit of another event's item", async () => {
    const guard = followerGuard();
    const h = harness(guard, OTHER);
    act(() => {
      h.result.current.updateItemFields({
        eventName: OTHER,
        itemId: "o1",
        changes: { remarks: "買えた" },
        baseline: item("o1"),
        saveImmediately: true,
      });
    });
    await act(async () => h.result.current.flush());
    expect(guard.onEditBlocked).not.toHaveBeenCalled();
    expect(h.durable().eventLists[OTHER][0]).toMatchObject({
      remarks: "買えた",
    });
    expect(h.durable().eventLists[SHARED]).toEqual(seed().eventLists[SHARED]);
  });

  it("rejects a command that names the shared event, as a cancelled operation", async () => {
    const guard = followerGuard();
    const h = harness(guard);
    const plan = vi.fn((snapshot: PersistenceSnapshot) => ({ snapshot }));
    let error: unknown;
    await act(async () => {
      error = await h.result.current
        .request({ events: [OTHER, SHARED], plan })
        .catch((reason: unknown) => reason);
    });
    expect(error).toBeInstanceOf(EventEditBlockedError);
    expect(error).toBeInstanceOf(MutationCancelledError);
    expect(error).toMatchObject({
      name: "MutationCancelled",
      message: REASON,
      eventName: SHARED,
    });
    expect(plan).not.toHaveBeenCalled();
    expect(h.commit).not.toHaveBeenCalled();
    expect(guard.onEditBlocked).toHaveBeenCalledOnce();
    expect(h.result.current.failure).toBeNull();
    expect(h.result.current.pendingCount).toBe(0);
  });

  it.each([
    [
      "rename",
      (snapshot: PersistenceSnapshot) =>
        planEventRename(snapshot, SHARED, "改名"),
    ],
    [
      "delete",
      (snapshot: PersistenceSnapshot) => planEventDelete(snapshot, SHARED),
    ],
  ])("refuses to %s the shared event", async (_name, plan) => {
    const guard = followerGuard();
    const h = harness(guard);
    await act(async () => {
      await expect(
        h.result.current.request({ events: [SHARED], plan }),
      ).rejects.toBeInstanceOf(EventEditBlockedError);
    });
    expect(h.result.current.confirmations).toEqual([]);
    expect(h.durable()).toEqual(seed());
  });

  it("runs a command on another event", async () => {
    const guard = followerGuard();
    const h = harness(guard, OTHER);
    await act(async () => {
      await h.result.current.request({
        events: [OTHER],
        plan: (snapshot) => {
          snapshot.eventLists[OTHER] = [];
          snapshot.executeModeItems[OTHER] = {};
          return { snapshot };
        },
      });
    });
    expect(h.durable().eventLists[OTHER]).toEqual([]);
    expect(h.durable().eventLists[SHARED]).toEqual(seed().eventLists[SHARED]);
  });

  it("refuses a patch that changes the shared event and accepts one that does not", async () => {
    const guard = followerGuard();
    const h = harness(guard);
    await act(async () => {
      await expect(
        h.result.current.commitPatch({
          executeModeItems: {
            ...h.result.current.values.executeModeItems,
            [SHARED]: { [DAY]: [] },
          },
        }),
      ).rejects.toBeInstanceOf(EventEditBlockedError);
      await expect(
        h.result.current.commitPatch({}, { eventName: SHARED, settings: null }),
      ).rejects.toBeInstanceOf(EventEditBlockedError);
    });
    expect(h.commit).not.toHaveBeenCalled();
    await act(async () => {
      await h.result.current.commitPatch({
        executeModeItems: {
          ...h.result.current.values.executeModeItems,
          [OTHER]: { [DAY]: [] },
        },
      });
    });
    expect(h.durable().executeModeItems).toEqual({
      [SHARED]: { [DAY]: ["s1"] },
      [OTHER]: { [DAY]: [] },
    });
  });

  it("refuses a move between the columns of the shared event", () => {
    const guard = followerGuard();
    const h = harness(guard);
    let receipt: unknown;
    act(() => {
      receipt = h.result.current.queueShoppingMovePatch({
        baselineItemIds: ["s1"],
        baselineExecuteIds: ["s1"],
        eventName: SHARED,
        day: DAY,
        sourceColumn: "execute",
        targetColumn: "candidate",
        requestedIds: ["s1"],
        effectiveIds: ["s1"],
        hoverId: "s1",
      });
    });
    expect(receipt).toEqual({ status: "blocked", reason: REASON });
    expect(guard.onEditBlocked).toHaveBeenCalledWith(SHARED, REASON);
    expect(h.commit).not.toHaveBeenCalled();
  });

  it("reads the blocked events at each edit", async () => {
    const guard = followerGuard();
    const h = harness(guard);
    const edit = () =>
      act(() => {
        h.result.current.setters.setExecuteModeItems((current) => ({
          ...current,
          [SHARED]: { [DAY]: [] },
        }));
      });
    edit();
    await act(async () => h.result.current.flush());
    expect(h.commit).not.toHaveBeenCalled();
    // The tab took the lock over: nothing is blocked any more.
    guard.blocked.length = 0;
    edit();
    await act(async () => h.result.current.flush());
    expect(h.durable().executeModeItems[SHARED]).toEqual({ [DAY]: [] });
  });

  it("keeps the edit refused when the notice cannot be shown", async () => {
    const guard = followerGuard();
    guard.onEditBlocked.mockImplementation(() => {
      throw new Error("notice failed");
    });
    const h = harness(guard);
    act(() => {
      h.result.current.setters.setEventLists((current) => ({
        ...current,
        [SHARED]: [],
      }));
    });
    await act(async () => h.result.current.flush());
    expect(h.commit).not.toHaveBeenCalled();
  });
});

// 監査 2026-12-27 の2番：共有が続いているイベントの、全体の置き換え（同名で置換）
// は、保存の前に断る。ほかの編集と、ほかのイベントの置き換えは、通す。
describe("an event that cannot be replaced as a whole", () => {
  const REPLACE_REASON = "共有中のため、同名で置換できません。";
  function replaceGuard() {
    const onEditBlocked = vi.fn();
    const editGuard: EventEditGuardPort = {
      blockedEventNames: () => new Set<string>(),
      blockedReason: () => REASON,
      onEditBlocked,
      eventReplaceBlockedReason: (name) =>
        name === SHARED ? REPLACE_REASON : null,
    };
    return { editGuard, onEditBlocked };
  }
  const idsOf = (snapshot: PersistenceSnapshot, name: string): string[] =>
    (snapshot.eventLists[name] as ShoppingItem[]).map((entry) => entry.id);
  const replaceWith = (name: string, id: string) => ({
    events: [name],
    replacesEvents: [name],
    plan: (snapshot: PersistenceSnapshot) => ({
      snapshot: {
        ...snapshot,
        eventLists: { ...snapshot.eventLists, [name]: [item(id)] },
        executeModeItems: {
          ...snapshot.executeModeItems,
          [name]: { [DAY]: [id] },
        },
      },
    }),
  });

  it("refuses the replacement before anything is planned or saved, with the reason", async () => {
    const guard = replaceGuard();
    const h = harness(guard);
    const intent = replaceWith(SHARED, "restored");
    const plan = vi.fn(intent.plan);
    let error: unknown;
    await act(async () => {
      await h.result.current
        .request({ ...intent, plan })
        .catch((caught: unknown) => {
          error = caught;
        });
    });
    expect(error).toBeInstanceOf(EventEditBlockedError);
    expect(error).toBeInstanceOf(MutationCancelledError);
    expect((error as Error).message).toBe(REPLACE_REASON);
    expect(guard.onEditBlocked).toHaveBeenCalledWith(SHARED, REPLACE_REASON);
    expect(plan).not.toHaveBeenCalled();
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.durable()).toEqual(seed());
  });

  it("lets another event be replaced, and the shared event be edited otherwise", async () => {
    const guard = replaceGuard();
    const h = harness(guard);
    await act(async () => {
      await h.result.current.request(replaceWith(OTHER, "restored"));
    });
    expect(idsOf(h.durable(), OTHER)).toEqual(["restored"]);
    // The same change of the shared event, not named as a replacement.
    const { replacesEvents: _unused, ...edit } = replaceWith(SHARED, "edited");
    await act(async () => {
      await h.result.current.request(edit);
    });
    expect(idsOf(h.durable(), SHARED)).toEqual(["edited"]);
    expect(guard.onEditBlocked).not.toHaveBeenCalled();
  });
});

// 監査 2026-12-27（2回目）の3番：共有が続いているイベントの削除は、保存の前に
// 断る。ほかのイベントの削除と、共有中のイベントのほかの編集は、通す。
describe("an event that cannot be deleted", () => {
  const DELETE_REASON = "共有中のため、削除できません。";
  function deleteGuard() {
    const onEditBlocked = vi.fn();
    const editGuard: EventEditGuardPort = {
      blockedEventNames: () => new Set<string>(),
      blockedReason: () => REASON,
      onEditBlocked,
      eventDeleteBlockedReason: (name) =>
        name === SHARED ? DELETE_REASON : null,
    };
    return { editGuard, onEditBlocked };
  }
  const deleteOf = (name: string) => ({
    events: [name],
    deletesEvents: [name],
    plan: (snapshot: PersistenceSnapshot) => planEventDelete(snapshot, name),
  });

  it("refuses the delete before anything is planned or saved, with the reason", async () => {
    const guard = deleteGuard();
    const h = harness(guard);
    const intent = deleteOf(SHARED);
    const plan = vi.fn(intent.plan);
    let error: unknown;
    await act(async () => {
      await h.result.current
        .request({ ...intent, plan })
        .catch((caught: unknown) => {
          error = caught;
        });
    });
    expect(error).toBeInstanceOf(EventEditBlockedError);
    expect(error).toBeInstanceOf(MutationCancelledError);
    expect((error as Error).message).toBe(DELETE_REASON);
    expect(guard.onEditBlocked).toHaveBeenCalledWith(SHARED, DELETE_REASON);
    expect(plan).not.toHaveBeenCalled();
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.durable()).toEqual(seed());
  });

  it("lets another event be deleted", async () => {
    const guard = deleteGuard();
    const h = harness(guard);
    await act(async () => {
      await h.result.current.request(deleteOf(OTHER));
    });
    expect(Object.keys(h.durable().eventLists)).not.toContain(OTHER);
    expect(Object.keys(h.durable().eventLists)).toContain(SHARED);
    expect(guard.onEditBlocked).not.toHaveBeenCalled();
  });
});

describe("without a guard", () => {
  it.each([
    ["no options", undefined],
    ["a guard that blocks nothing", followerGuard([])],
  ])("edits every event with %s", async (_name, options) => {
    const h = harness(options);
    act(() => {
      h.result.current.setters.setExecuteModeItems((current) => ({
        ...current,
        [SHARED]: { [DAY]: [] },
      }));
    });
    await act(async () => h.result.current.flush());
    expect(h.durable().executeModeItems[SHARED]).toEqual({ [DAY]: [] });
  });
});

// eventのrenameとdeleteは1か所の計画を通り、保存の確定を共有へ知らせる。
describe("a committed rename or delete", () => {
  const observe = () => {
    const changes: EventIdentityChange[] = [];
    return {
      changes,
      options: {
        onEventIdentityCommitted: (change: EventIdentityChange) =>
          changes.push(change),
      } satisfies ApplicationSnapshotOptions,
    };
  };

  it("reports the rename once it is saved, not while it awaits confirmation", async () => {
    const observer = observe();
    const h = harness(observer.options);
    let request!: Promise<PersistenceSnapshot>;
    act(() => {
      request = h.result.current.request({
        events: [SHARED, "改名後"],
        plan: (snapshot) => planEventRename(snapshot, SHARED, "改名後"),
      });
    });
    await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
    expect(observer.changes).toEqual([]);
    expect(h.commit).not.toHaveBeenCalled();
    await act(async () => {
      h.result.current.confirm(h.result.current.confirmations[0].token);
      await request;
    });
    expect(observer.changes).toEqual([
      { kind: "rename", previousName: SHARED, nextName: "改名後" },
    ]);
    expect(Object.keys(h.durable().eventLists)).toEqual(["改名後", OTHER]);
  });

  it("reports nothing when the rename is cancelled", async () => {
    const observer = observe();
    const h = harness(observer.options);
    let request!: Promise<PersistenceSnapshot>;
    act(() => {
      request = h.result.current.request({
        events: [SHARED, "改名後"],
        plan: (snapshot) => planEventRename(snapshot, SHARED, "改名後"),
      });
      request.catch(() => {});
    });
    await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
    await act(async () => {
      h.result.current.cancel(h.result.current.confirmations[0].token);
      await request.catch(() => {});
    });
    expect(observer.changes).toEqual([]);
    expect(h.durable()).toEqual(seed());
  });

  it("reports the delete once it is saved", async () => {
    const observer = observe();
    const h = harness(observer.options);
    await act(async () => {
      await h.result.current.request({
        events: [SHARED],
        plan: (snapshot) => planEventDelete(snapshot, SHARED),
      });
    });
    expect(observer.changes).toEqual([{ kind: "delete", name: SHARED }]);
    expect(Object.keys(h.durable().eventLists)).toEqual([OTHER]);
  });

  it("reports nothing when the save fails", async () => {
    const observer = observe();
    const h = harness(observer.options);
    h.commit.mockRejectedValueOnce(new Error("write aborted"));
    await act(async () => {
      await expect(
        h.result.current.request({
          events: [SHARED],
          plan: (snapshot) => planEventDelete(snapshot, SHARED),
        }),
      ).rejects.toThrow("write aborted");
    });
    expect(observer.changes).toEqual([]);
  });

  it("reports nothing for an ordinary edit", async () => {
    const observer = observe();
    const h = harness(observer.options);
    await act(async () => {
      await h.result.current.request({
        events: [OTHER],
        plan: (snapshot) => {
          snapshot.eventLists[OTHER] = [];
          snapshot.executeModeItems[OTHER] = {};
          return { snapshot };
        },
      });
    });
    expect(observer.changes).toEqual([]);
  });

  it("keeps the save when the observer throws", async () => {
    const h = harness({
      onEventIdentityCommitted: () => {
        throw new Error("observer failed");
      },
    });
    await act(async () => {
      await h.result.current.request({
        events: [SHARED],
        plan: (snapshot) => planEventDelete(snapshot, SHARED),
      });
    });
    expect(Object.keys(h.durable().eventLists)).toEqual([OTHER]);
    expect(h.result.current.failure).toBeNull();
    expect(Object.keys(h.result.current.values.eventLists)).toEqual([OTHER]);
  });
});

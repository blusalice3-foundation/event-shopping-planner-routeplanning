// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ExternalItemFields } from "../ports/ExternalItemChangePort";
import type { EventEditGuardPort } from "../ports/EventEditGuardPort";
import type {
  PersistenceCommandPort,
  PersistenceSnapshot,
} from "../ports/PersistenceCommandPort";
import { createEventConsistency } from "../../types/consistency";
import type { ShoppingItem } from "../../types/item";
import { createExternalItemChangePort } from "./externalItemChangeAdapter";
import {
  EventEditBlockedError,
  emptyApplicationSnapshot,
  useApplicationSnapshot,
  type ApplicationSnapshotOptions,
} from "./useApplicationSnapshot";

const SHARED = "共有中のイベント";
const OTHER = "別のイベント";
const DAY = "1日目";
const REASON = "品目の内容は、共有を作成した人だけが変更できます。";

const item = (id: string, patch: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  circle: "サークル",
  eventDate: DAY,
  block: "A",
  number: id,
  title: "新刊",
  price: 500,
  quantity: 3,
  purchaseStatus: "None",
  remarks: "",
  ...patch,
});
const fieldsOf = (
  source: ShoppingItem,
  patch: Partial<ExternalItemFields> = {},
): ExternalItemFields => ({
  circle: source.circle,
  eventDate: source.eventDate,
  block: source.block,
  number: source.number,
  title: source.title,
  quantity: source.quantity,
  priorityLevel: source.priorityLevel ?? "none",
  purchaseStatus: source.purchaseStatus,
  limitedPurchasedQuantity: source.limitedPurchasedQuantity ?? null,
  price: source.price,
  remarks: source.remarks,
  ...patch,
});
const seedLists = (): Record<string, ShoppingItem[]> => ({
  [SHARED]: [item("s1", { protectionLevel: "full" }), item("s2")],
  [OTHER]: [item("o1")],
});
const seed = (): PersistenceSnapshot => ({
  ...emptyApplicationSnapshot(),
  eventLists: seedLists(),
  executeModeItems: {
    [SHARED]: { [DAY]: ["s1", "s2"] },
    [OTHER]: { [DAY]: ["o1"] },
  },
  dayModes: { [SHARED]: { [DAY]: "execute" } },
  eventConsistency: {
    [SHARED]: createEventConsistency(),
    [OTHER]: createEventConsistency(),
  },
});

const itemsOf = (source: PersistenceSnapshot, name: string): ShoppingItem[] =>
  source.eventLists[name] as ShoppingItem[];

function harness(options?: ApplicationSnapshotOptions, activeEvent = SHARED) {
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
    hook.result.current.hydrationSetters.setDayModes({
      [SHARED]: { [DAY]: "execute" },
    });
    hook.result.current.hydrationSetters.setEventConsistency(
      initial.eventConsistency,
    );
  });
  return { ...hook, commit, durable: () => durable };
}

/** A guard like a member's: only the purchase record may change. */
function memberGuard(checked: string[] = [SHARED]) {
  const onEditBlocked = vi.fn();
  const itemChangeBlockedReason = vi.fn(
    (
      _eventName: string,
      previous: ShoppingItem | null,
      next: ShoppingItem | null,
    ) =>
      !previous ||
      !next ||
      previous.title !== next.title ||
      previous.quantity !== next.quantity
        ? REASON
        : null,
  );
  const editGuard: EventEditGuardPort = {
    blockedEventNames: () => new Set(),
    blockedReason: () => "",
    onEditBlocked,
    checkedEventNames: () => new Set(checked),
    itemChangeBlockedReason,
  };
  return { editGuard, onEditBlocked, itemChangeBlockedReason };
}

// SHR-DATA-008：member の品目内容の編集・追加・削除を、保存の前に止める。
describe("an event whose item changes are checked", () => {
  it("refuses a field edit the guard refuses and saves the one it allows", async () => {
    const guard = memberGuard();
    const h = harness(guard);
    act(() => {
      h.result.current.updateItemFields({
        eventName: SHARED,
        itemId: "s1",
        changes: { quantity: 5 },
        baseline: item("s1"),
      });
    });
    await act(async () => h.result.current.flush());
    expect(guard.onEditBlocked).toHaveBeenCalledWith(SHARED, REASON);
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.result.current.values.eventLists[SHARED][0].quantity).toBe(3);
    expect(h.result.current.refusedEditRevision).toBe(1);

    act(() => {
      h.result.current.updateItemFields({
        eventName: SHARED,
        itemId: "s1",
        changes: { remarks: "買えた" },
        baseline: item("s1"),
        saveImmediately: true,
      });
    });
    await act(async () => h.result.current.flush());
    expect(h.durable().eventLists[SHARED][0]).toMatchObject({
      remarks: "買えた",
    });
    expect(guard.onEditBlocked).toHaveBeenCalledOnce();
  });

  it("refuses a setter edit that adds, removes or changes the content", async () => {
    const guard = memberGuard();
    const h = harness(guard);
    act(() => {
      h.result.current.setters.setEventLists((current) => ({
        ...current,
        [SHARED]: [...current[SHARED], item("s3")],
      }));
    });
    act(() => {
      h.result.current.setters.setEventLists((current) => ({
        ...current,
        [SHARED]: current[SHARED].slice(1),
      }));
    });
    act(() => {
      h.result.current.setters.setEventLists((current) => ({
        ...current,
        [SHARED]: current[SHARED].map((entry) => ({ ...entry, title: "改題" })),
      }));
    });
    await act(async () => h.result.current.flush());
    expect(guard.onEditBlocked).toHaveBeenCalledTimes(3);
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.durable()).toEqual(seed());
  });

  it("saves a setter edit of the purchase record", async () => {
    const guard = memberGuard();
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
    expect(guard.onEditBlocked).not.toHaveBeenCalled();
    expect(
      itemsOf(h.durable(), SHARED).map((entry) => entry.purchaseStatus),
    ).toEqual(["Purchased", "Purchased"]);
  });

  it("refuses a command whose plan changes what the guard refuses", async () => {
    const guard = memberGuard();
    const h = harness(guard);
    let error: unknown;
    await act(async () => {
      error = await h.result.current
        .request({
          events: [SHARED],
          plan: (snapshot) => {
            // Planners write into their input.
            (snapshot.eventLists[SHARED] as ShoppingItem[])[0].title = "改題";
            return { snapshot };
          },
        })
        .catch((reason: unknown) => reason);
    });
    expect(error).toBeInstanceOf(EventEditBlockedError);
    expect(error).toMatchObject({ message: REASON, eventName: SHARED });
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.result.current.failure).toBeNull();
    expect(h.result.current.pendingCount).toBe(0);
    expect(guard.onEditBlocked).toHaveBeenCalledOnce();
  });

  it("runs a command whose plan stays within what is allowed", async () => {
    const guard = memberGuard();
    const h = harness(guard);
    await act(async () => {
      await h.result.current.request({
        events: [SHARED],
        plan: (snapshot) => {
          (snapshot.eventLists[SHARED] as ShoppingItem[])[1].remarks = "売切";
          snapshot.executeModeItems[SHARED] = { [DAY]: ["s2", "s1"] };
          return { snapshot };
        },
      });
    });
    expect(h.durable().eventLists[SHARED][1]).toMatchObject({
      remarks: "売切",
    });
    expect(h.durable().executeModeItems[SHARED]).toEqual({
      [DAY]: ["s2", "s1"],
    });
  });

  it("refuses a patch that changes the content and accepts another event's", async () => {
    const guard = memberGuard();
    const h = harness(guard);
    await act(async () => {
      await expect(
        h.result.current.commitPatch({
          eventLists: {
            ...h.result.current.values.eventLists,
            [SHARED]: [item("s1", { title: "改題" }), item("s2")],
          },
        }),
      ).rejects.toBeInstanceOf(EventEditBlockedError);
    });
    expect(h.commit).not.toHaveBeenCalled();
    await act(async () => {
      await h.result.current.commitPatch({
        eventLists: {
          ...h.result.current.values.eventLists,
          [OTHER]: [item("o1", { title: "改題" })],
        },
      });
    });
    expect(itemsOf(h.durable(), OTHER)[0].title).toBe("改題");
  });

  it("asks nothing about an event that is not checked", async () => {
    const guard = memberGuard();
    const h = harness(guard, OTHER);
    act(() => {
      h.result.current.updateItemFields({
        eventName: OTHER,
        itemId: "o1",
        changes: { quantity: 5 },
        baseline: item("o1"),
        saveImmediately: true,
      });
    });
    await act(async () => h.result.current.flush());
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
    expect(guard.itemChangeBlockedReason).not.toHaveBeenCalled();
    expect(h.durable().eventLists[OTHER]).toEqual([]);
  });
});

// 受信した変更は、専用の要求で反映する。利用者の操作の副作用を起こさない。
describe("a change from outside", () => {
  const external = (h: ReturnType<typeof harness>) =>
    createExternalItemChangePort(
      () => h.result.current.rawRef.current,
      h.result.current.requestExternal,
    );

  it("is saved through the queue without a pending count, a notice or a confirmation", async () => {
    const guard = memberGuard();
    const applied = vi.fn();
    const h = harness({ ...guard, onSnapshotApplied: applied });
    applied.mockClear();
    const port = external(h);
    await act(async () => {
      await port.applyItemChanges(SHARED, (items) => ({
        updates: [
          {
            itemId: "s1",
            fields: fieldsOf(items[0], {
              title: "改題",
              purchaseStatus: "Purchased",
              price: 800,
            }),
          },
        ],
        additions: [],
        removals: [],
      }));
    });
    // The guard is for the user's edits; a received change is not asked about.
    expect(guard.itemChangeBlockedReason).not.toHaveBeenCalled();
    expect(guard.onEditBlocked).not.toHaveBeenCalled();
    expect(h.durable().eventLists[SHARED][0]).toMatchObject({
      title: "改題",
      purchaseStatus: "Purchased",
      price: 800,
      // The day is in execute mode: a user's change would set "deletable".
      protectionLevel: "full",
    });
    expect(h.result.current.confirmations).toEqual([]);
    expect(h.result.current.pendingCount).toBe(0);
    expect(h.result.current.failure).toBeNull();
    expect(h.result.current.values.eventLists[SHARED][0].title).toBe("改題");
    expect(applied).toHaveBeenCalledOnce();
    expect(applied.mock.calls[0][0].eventLists[SHARED][0].title).toBe("改題");
  });

  it("adds and removes items", async () => {
    const h = harness();
    const port = external(h);
    await act(async () => {
      await port.applyItemChanges(SHARED, () => ({
        updates: [],
        additions: [item("s3")],
        removals: ["s1"],
      }));
    });
    expect(itemsOf(h.durable(), SHARED).map((entry) => entry.id)).toEqual([
      "s2",
      "s3",
    ]);
    expect(h.durable().executeModeItems[SHARED]).toEqual({ [DAY]: ["s2"] });
    expect(h.result.current.confirmations).toEqual([]);
  });

  it("saves nothing when there is nothing to change", async () => {
    const h = harness();
    const port = external(h);
    await act(async () => {
      await port.applyItemChanges(SHARED, () => null);
      await port.applyItemChanges("無いイベント", () => ({
        updates: [],
        additions: [item("x")],
        removals: [],
      }));
    });
    expect(h.commit).not.toHaveBeenCalled();
  });

  it("rejects without a notice when the save fails", async () => {
    const h = harness();
    h.commit.mockRejectedValueOnce(new Error("write aborted"));
    const port = external(h);
    await act(async () => {
      await expect(
        port.applyItemChanges(SHARED, () => ({
          updates: [],
          additions: [],
          removals: ["s1"],
        })),
      ).rejects.toThrow();
    });
    expect(h.result.current.failure).toBeNull();
    expect(h.result.current.retryableFailures).toEqual([]);
    expect(h.durable()).toEqual(seed());
  });

  it("reads the saved items", () => {
    const h = harness();
    const port = external(h);
    expect(port.readItems(SHARED)?.map((entry) => entry.id)).toEqual([
      "s1",
      "s2",
    ]);
    expect(port.readItems("無いイベント")).toBeNull();
  });
});

describe("the report of a saved change", () => {
  it("is made after every save and once the stored items are read", async () => {
    const applied = vi.fn();
    const h = harness({ onSnapshotApplied: applied });
    // The stored data was read: once, for the items.
    expect(applied).toHaveBeenCalledOnce();
    act(() => {
      h.result.current.updateItemFields({
        eventName: SHARED,
        itemId: "s1",
        changes: { remarks: "買えた" },
        baseline: item("s1"),
        saveImmediately: true,
      });
    });
    await act(async () => h.result.current.flush());
    expect(applied).toHaveBeenCalledTimes(2);
    const reported = applied.mock.calls[1][0] as PersistenceSnapshot;
    expect(reported.eventLists[SHARED][0]).toMatchObject({ remarks: "買えた" });
    // An item that did not change is the same object as before.
    expect(reported.eventLists[SHARED][1]).toBe(
      (applied.mock.calls[0][0] as PersistenceSnapshot).eventLists[SHARED][1],
    );
  });

  it("does not disturb the save when the observer throws", async () => {
    const h = harness({
      onSnapshotApplied: () => {
        throw new Error("observer failed");
      },
    });
    act(() => {
      h.result.current.updateItemFields({
        eventName: SHARED,
        itemId: "s1",
        changes: { remarks: "買えた" },
        baseline: item("s1"),
        saveImmediately: true,
      });
    });
    await act(async () => h.result.current.flush());
    expect(h.durable().eventLists[SHARED][0]).toMatchObject({
      remarks: "買えた",
    });
    expect(h.result.current.failure).toBeNull();
    expect(h.result.current.requiresReload).toBe(false);
  });
});

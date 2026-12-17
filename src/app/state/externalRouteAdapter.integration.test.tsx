import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { EventEditGuardPort } from "../ports/EventEditGuardPort";
import type {
  PersistenceCommandPort,
  PersistenceSnapshot,
} from "../ports/PersistenceCommandPort";
import { createEventConsistency } from "../../types/consistency";
import type { ShoppingItem } from "../../types/item";
import { createExternalRoutePort } from "./externalRouteAdapter";
import {
  emptyApplicationSnapshot,
  useApplicationSnapshot,
  type ApplicationSnapshotOptions,
} from "./useApplicationSnapshot";

const EVENT = "共有中のイベント";
const OTHER = "別のイベント";
const DAY = "1日目";

const item = (id: string, patch: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  circle: "サークル",
  eventDate: DAY,
  block: "A",
  number: id,
  title: "ユーザー登録",
  price: 500,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "",
  ...patch,
});
const seed = (): PersistenceSnapshot => ({
  ...emptyApplicationSnapshot(),
  eventLists: {
    [EVENT]: [item("1"), item("2"), item("3", { protectionLevel: "full" })],
    [OTHER]: [item("9")],
  },
  executeModeItems: {
    [EVENT]: { [DAY]: ["1", "3"] },
    [OTHER]: { [DAY]: ["9"] },
  },
  dayModes: { [EVENT]: { [DAY]: "execute" } },
  eventConsistency: {
    [EVENT]: createEventConsistency(),
    [OTHER]: createEventConsistency(),
  },
});

/** The app's own queue over a store that keeps what was saved. */
function harness(options?: ApplicationSnapshotOptions) {
  let durable = seed();
  const commit = vi.fn(async (next: PersistenceSnapshot) => {
    durable = structuredClone(next);
  });
  const persistence = {
    readApplicationSnapshot: async () => ({
      snapshot: structuredClone(durable),
      expectedRoots: {},
      consistencyMissing: false,
    }),
    commitApplicationSnapshotAtomically: commit,
    bindApplicationSettings: () => () => {},
  } as unknown as PersistenceCommandPort;
  const hook = renderHook(() =>
    useApplicationSnapshot(persistence, EVENT, DAY, options),
  );
  act(() => {
    const initial = seed();
    hook.result.current.hydrationSetters.setEventLists(
      initial.eventLists as Record<string, ShoppingItem[]>,
    );
    hook.result.current.hydrationSetters.setExecuteModeItems(
      initial.executeModeItems,
    );
    hook.result.current.hydrationSetters.setDayModes({
      [EVENT]: { [DAY]: "execute" },
    });
    hook.result.current.hydrationSetters.setEventConsistency(
      initial.eventConsistency,
    );
  });
  const port = createExternalRoutePort(hook.result.current.requestExternal);
  return { ...hook, commit, durable: () => durable, port };
}

// 受け渡しで実行列へ足す・外すときは、専用の要求で反映する。
// 利用者の操作の副作用（保存中の数、確認、編集の制限の知らせ）を起こさない。
describe("an item put into, or taken out of, the execute list from outside", () => {
  it("is saved through the queue without a pending count, a notice or a confirmation", async () => {
    const applied = vi.fn();
    const h = harness({ onSnapshotApplied: applied });
    applied.mockClear();
    let outcomes: readonly string[] = [];
    await act(async () => {
      outcomes = await h.port.changeRouteItems(EVENT, DAY, [
        { kind: "add", itemId: "2" },
      ]);
    });
    expect(outcomes).toEqual(["moved"]);
    expect(h.commit).toHaveBeenCalledOnce();
    expect(h.durable().executeModeItems[EVENT][DAY]).toEqual(["1", "3", "2"]);
    // The screen holds what was saved.
    expect(h.result.current.values.executeModeItems[EVENT][DAY]).toEqual([
      "1",
      "3",
      "2",
    ]);
    expect(h.result.current.confirmations).toEqual([]);
    expect(h.result.current.pendingCount).toBe(0);
    expect(h.result.current.failure).toBeNull();
    expect(applied).toHaveBeenCalledOnce();
  });

  it("changes neither the mode of the day, the items, nor another event", async () => {
    const h = harness();
    await act(async () => {
      await h.port.changeRouteItems(EVENT, DAY, [
        { kind: "remove", itemId: "3" },
        { kind: "add", itemId: "2" },
      ]);
    });
    const saved = h.durable();
    expect(saved.executeModeItems[EVENT][DAY]).toEqual(["1", "2"]);
    expect(saved.dayModes).toEqual(seed().dayModes);
    // The day is in execute mode: a user's change would touch the protection.
    expect(saved.eventLists).toEqual(seed().eventLists);
    expect(saved.executeModeItems[OTHER]).toEqual(
      seed().executeModeItems[OTHER],
    );
  });

  it("is not asked about by the guard of the user's edits", async () => {
    const onEditBlocked = vi.fn();
    const itemChangeBlockedReason = vi.fn(() => "変更できません。");
    const editGuard: EventEditGuardPort = {
      blockedEventNames: () => new Set(),
      blockedReason: () => "",
      onEditBlocked,
      checkedEventNames: () => new Set([EVENT]),
      itemChangeBlockedReason,
    };
    const h = harness({ editGuard });
    await act(async () => {
      await h.port.changeRouteItems(EVENT, DAY, [
        { kind: "remove", itemId: "1" },
      ]);
    });
    expect(itemChangeBlockedReason).not.toHaveBeenCalled();
    expect(onEditBlocked).not.toHaveBeenCalled();
    expect(h.durable().executeModeItems[EVENT][DAY]).toEqual(["3"]);
  });

  it("commits nothing when the list is already as the change wants it", async () => {
    const h = harness();
    let outcomes: readonly string[] = [];
    await act(async () => {
      outcomes = await h.port.changeRouteItems(EVENT, DAY, [
        { kind: "add", itemId: "1" },
        { kind: "remove", itemId: "2" },
        { kind: "add", itemId: "9" },
      ]);
    });
    expect(outcomes).toEqual(["unchanged", "unchanged", "refused"]);
    expect(h.commit).not.toHaveBeenCalled();
  });

  it("takes its turn after a change of the user that is being saved", async () => {
    const h = harness();
    let outcomes: readonly string[] = [];
    await act(async () => {
      const user = h.result.current.request({
        events: [EVENT],
        plan: (snapshot) => {
          snapshot.executeModeItems[EVENT] = { [DAY]: ["1", "3", "2"] };
          return { snapshot };
        },
      });
      const outside = h.port.changeRouteItems(EVENT, DAY, [
        { kind: "add", itemId: "2" },
        { kind: "remove", itemId: "3" },
      ]);
      await user;
      outcomes = await outside;
    });
    // Worked out from what the user's change saved: 2 was in by then.
    expect(outcomes).toEqual(["unchanged", "moved"]);
    expect(h.durable().executeModeItems[EVENT][DAY]).toEqual(["1", "2"]);
  });

  it("rejects without a notice when the save fails", async () => {
    const h = harness();
    h.commit.mockRejectedValueOnce(new Error("write aborted"));
    await act(async () => {
      await expect(
        h.port.changeRouteItems(EVENT, DAY, [{ kind: "remove", itemId: "1" }]),
      ).rejects.toThrow();
    });
    expect(h.result.current.failure).toBeNull();
    expect(h.result.current.retryableFailures).toEqual([]);
    expect(h.durable()).toEqual(seed());
  });
});

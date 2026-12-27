import { planShoppingMove } from "../commands/shoppingMoveMutation";
import type { ShoppingMovePatch } from "../commands/ApplicationSnapshotCommitPort";
// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type {
  PersistenceCommandPort,
  PersistenceSnapshot,
} from "../ports/PersistenceCommandPort";
import { createEventConsistency } from "../../types/consistency";
import {
  planEventDelete,
  planEventRename,
  planEventRestore,
} from "../../features/consistency/domain/eventMutations";
import {
  emptyApplicationSnapshot,
  useApplicationSnapshot,
} from "./useApplicationSnapshot";

function harness(overrides: Partial<PersistenceCommandPort> = {}) {
  let durable: PersistenceSnapshot = {
    ...emptyApplicationSnapshot(),
    eventLists: { event: [] },
    eventConsistency: { event: createEventConsistency() },
  };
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
    ...overrides,
  } as unknown as PersistenceCommandPort;
  const hook = renderHook(() => useApplicationSnapshot(port, "event", "1日目"));
  act(() => {
    hook.result.current.hydrationSetters.setEventLists({ event: [] });
    hook.result.current.hydrationSetters.setEventConsistency({
      event: createEventConsistency(),
    });
  });
  return { ...hook, port, commit, durable: () => durable };
}
describe("one accepted application state", () => {
  it("batches synchronous related setters and shows no intermediate state before commit", async () => {
    const h = harness();
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.commit.mockImplementationOnce(async () => {
      await barrier;
    });
    act(() => {
      h.result.current.setters.setDayModes({ event: { "1日目": "execute" } });
      h.result.current.setters.setExecuteModeItems({ event: { "1日目": [] } });
      expect(h.result.current.rawRef.current.dayModes).toEqual({});
      expect(h.result.current.isPending()).toBe(true);
    });
    await waitFor(() => expect(h.commit).toHaveBeenCalledOnce());
    expect(h.result.current.raw.dayModes).toEqual({});
    expect(h.result.current.raw.executeModeItems).toEqual({});
    expect(h.commit.mock.calls[0][0]).toMatchObject({
      dayModes: { event: { "1日目": "execute" } },
      executeModeItems: { event: { "1日目": [] } },
    });
    await act(async () => {
      release();
      await h.result.current.flush();
    });
    expect(h.result.current.raw.dayModes).toEqual({
      event: { "1日目": "execute" },
    });
    expect(h.result.current.pendingCount).toBe(0);
  });
  it("keeps accepted state after a failed write and removes the draft preview", async () => {
    const h = harness();
    h.commit.mockRejectedValueOnce(new Error("write aborted"));
    await act(async () => {
      await expect(
        h.result.current.commitPatch({
          dayModes: { event: { "1日目": "execute" } },
        }),
      ).rejects.toThrow("write aborted");
    });
    expect(h.result.current.raw.dayModes).toEqual({});
    expect(h.result.current.previewRef.current.dayModes).toEqual({});
    expect(h.result.current.failure).toBe("write aborted");
    expect(h.result.current.pendingCount).toBe(0);
  });
  it("keeps confirmation pending without occupying the queue and rejects reload flush until answered", async () => {
    const h = harness();
    let request!: Promise<PersistenceSnapshot>;
    act(() => {
      request = h.result.current.request({
        events: ["event"],
        plan: (snapshot) => ({
          snapshot,
          confirmation: { title: "確認", details: [], comparison: "stable" },
        }),
      });
    });
    await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
    await expect(h.result.current.flush()).rejects.toThrow("確認");
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await act(async () => {
      h.result.current.confirm(h.result.current.confirmations[0].token);
      await request;
    });
    expect(h.result.current.pendingCount).toBe(0);
    expect(h.commit).toHaveBeenCalledOnce();
  });
});

it("exports current memory through the application port even when draining saves fails", async () => {
  const h = harness();
  const drain = vi.fn(async () => {
    throw new Error("save unavailable");
  });
  h.result.current.handlers.current.drain = drain;
  act(() => {
    h.result.current.hydrationSetters.setDayModes({
      event: { "1日目": "execute" },
    });
  });
  const exported = await h.result.current.coordinator.readExportSnapshot();
  expect(exported.dayModes).toEqual({ event: { "1日目": "execute" } });
  expect(h.durable().dayModes).toEqual({});
  expect(drain).not.toHaveBeenCalled();
  expect(h.commit).not.toHaveBeenCalled();
});

it("confirms a same-field conflict from ordinary setters without replacing unrelated settings", async () => {
  const h = harness();
  h.durable().dayModes.event = { "1日目": "edit", "2日目": "execute" };
  act(() => {
    h.result.current.hydrationSetters.setDayModes({
      event: { "1日目": "edit", "2日目": "execute" },
    });
  });
  // Another tab changes the same day after the render used by the setter.
  h.durable().dayModes.event["1日目"] = "focus";
  act(() => {
    h.result.current.setters.setDayModes((current) => ({
      event: { ...current.event, "1日目": "execute" },
    }));
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  expect(h.commit).not.toHaveBeenCalled();
  expect(h.result.current.raw.dayModes.event["1日目"]).toBe("edit");
  expect(h.result.current.confirmations[0].confirmation.title).toBe(
    "競合する更新を確認",
  );
  h.durable().dayModes.event["2日目"] = "edit";
  await act(async () => {
    h.result.current.confirm(h.result.current.confirmations[0].token);
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  await waitFor(() => expect(h.result.current.pendingCount).toBe(0));
  expect(h.result.current.raw.dayModes.event).toEqual({
    "1日目": "execute",
    "2日目": "edit",
  });
});

it.each(["same turn", "pending write", "committed"] as const)(
  "preserves unrelated settings when a rendered patch follows an earlier update (%s)",
  async (timing) => {
    const h = harness();
    const metadata = {
      spreadsheetUrl: "",
      spreadsheetSheetName: "元のシート名",
      lastImportDate: "2026-10-04",
    };
    h.durable().eventMetadata.event = metadata;
    act(() => {
      h.result.current.hydrationSetters.setEventMetadata({ event: metadata });
    });
    const commitFromRender = h.result.current.commitPatch;
    const renderedMetadata = structuredClone(
      h.result.current.values.eventMetadata,
    );
    const save = h.commit.getMockImplementation()!;
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.commit.mockImplementationOnce(async (next) => {
      await barrier;
      await save(next);
    });
    act(() => {
      h.result.current.setters.setEventMetadata((previous) => ({
        ...previous,
        event: { ...previous.event, spreadsheetSheetName: "最新のシート名" },
      }));
    });
    if (timing !== "same turn")
      await waitFor(() => expect(h.commit).toHaveBeenCalledOnce());
    if (timing === "committed") {
      await act(async () => {
        release();
        await h.result.current.flush();
      });
    }
    let pending!: Promise<void>;
    act(() => {
      pending = commitFromRender({
        eventMetadata: {
          ...renderedMetadata,
          event: {
            ...renderedMetadata.event,
            spreadsheetUrl: "https://example.com/new",
          },
        },
      });
    });
    await act(async () => {
      release();
      await pending;
      await h.result.current.flush();
    });
    expect(h.durable().eventMetadata.event).toEqual({
      ...metadata,
      spreadsheetSheetName: "最新のシート名",
      spreadsheetUrl: "https://example.com/new",
    });
    expect(h.result.current.raw).toEqual(h.durable());
    expect(h.result.current.confirmations).toEqual([]);
    expect(h.commit).toHaveBeenCalledTimes(2);
  },
);

const repeatedConflict = () =>
  Object.assign(new Error("CAS conflict"), { name: "PersistenceConflict" });

it.each([
  { kind: "CAS conflict", error: repeatedConflict(), attempts: 3 },
  { kind: "write abort", error: new Error("write aborted"), attempts: 1 },
  {
    kind: "quota",
    error: new DOMException("storage full", "QuotaExceededError"),
    attempts: 1,
  },
])(
  "retains accepted purchases, exports and unload protection after $kind; retries latest data",
  async ({ error, attempts }) => {
    const h = harness();
    const original = {
      id: "A",
      circle: "サークル",
      eventDate: "1日目",
      block: "A",
      number: "1",
      title: "新刊",
      price: 500,
      quantity: 1,
      purchaseStatus: "None" as const,
      remarks: "ユーザー登録",
    };
    h.durable().eventLists.event = [original];
    act(() =>
      h.result.current.hydrationSetters.setEventLists({ event: [original] }),
    );
    for (let attempt = 0; attempt < attempts; attempt++)
      h.commit.mockRejectedValueOnce(error);
    act(() =>
      h.result.current.setters.setEventLists((current) => ({
        ...current,
        event: current.event.map((item) => ({
          ...item,
          purchaseStatus: "Purchased",
          price: 900,
          quantity: 2,
        })),
      })),
    );
    await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(attempts));
    await act(() => h.result.current.coordinator.enqueue(() => undefined));
    expect(h.result.current.pendingCount).toBe(1);
    expect(h.result.current.retryableFailures).toHaveLength(1);
    const purchased = { purchaseStatus: "Purchased", price: 900, quantity: 2 };
    expect(h.result.current.values.eventLists.event[0]).toMatchObject(
      purchased,
    );
    expect(
      h.result.current.previewRef.current.eventLists.event[0],
    ).toMatchObject(purchased);
    expect(h.result.current.raw.eventLists.event[0]).toEqual(original);
    expect(h.durable().eventLists.event[0]).toEqual(original);
    const exported = await h.result.current.coordinator.readExportSnapshot();
    expect(exported.eventLists.event[0]).toMatchObject(purchased);
    await expect(h.result.current.flush()).rejects.toThrow("再試行");
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    Object.assign(h.durable().eventLists.event[0]!, {
      remarks: "別タブの最新メモ",
    });
    await act(async () => {
      h.result.current.retryPending();
      h.result.current.retryPending();
      await h.result.current.coordinator.enqueue(() => undefined);
    });
    await waitFor(() => expect(h.result.current.pendingCount).toBe(0));
    expect(h.commit).toHaveBeenCalledTimes(attempts + 1);
    expect(h.result.current.values.eventLists.event[0]).toMatchObject({
      ...purchased,
      remarks: "別タブの最新メモ",
    });
    expect(h.result.current.retryableFailures).toHaveLength(0);
    expect(exported.eventLists.event[0]).toMatchObject({
      remarks: "ユーザー登録",
    });
  },
);

it("retains an atomic intent without applying it and completes its original promise only after retry", async () => {
  const h = harness();
  h.commit
    .mockRejectedValueOnce(repeatedConflict())
    .mockRejectedValueOnce(repeatedConflict())
    .mockRejectedValueOnce(repeatedConflict());
  const finished = vi.fn();
  let pending!: Promise<void>;
  act(() => {
    pending = h.result.current.commitPatch({
      dayModes: { event: { "1日目": "execute" } },
    });
    void pending.then(finished);
  });
  await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(3));
  await act(() => h.result.current.coordinator.enqueue(() => undefined));
  expect(h.result.current.pendingCount).toBe(1);
  expect(finished).not.toHaveBeenCalled();
  expect(h.result.current.values.dayModes).toEqual({});
  expect(
    (await h.result.current.coordinator.readExportSnapshot()).dayModes,
  ).toEqual({});
  await act(async () => {
    h.result.current.retryPending();
    await pending;
  });
  expect(finished).toHaveBeenCalledOnce();
  expect(h.result.current.raw.dayModes).toEqual({
    event: { "1日目": "execute" },
  });
});

it.each([
  { error: repeatedConflict(), attempts: 3 },
  { error: new Error("write aborted"), attempts: 1 },
])(
  "renews confirmation from changed durable fields on manual retry after %s",
  async ({ error, attempts }) => {
    const h = harness();
    for (let attempt = 0; attempt < attempts; attempt++)
      h.commit.mockRejectedValueOnce(error);
    act(() =>
      h.result.current.setters.setDayModes({ event: { "1日目": "execute" } }),
    );
    await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(attempts));
    h.durable().dayModes = { event: { "1日目": "focus" } };
    await act(async () => {
      h.result.current.retryPending();
      await h.result.current.coordinator.enqueue(() => undefined);
    });
    await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
    expect(h.commit).toHaveBeenCalledTimes(attempts);
    await act(async () => {
      h.result.current.confirm(h.result.current.confirmations[0].token);
      await h.result.current.coordinator.enqueue(() => undefined);
    });
    await waitFor(() => expect(h.result.current.pendingCount).toBe(0));
    expect(h.result.current.raw.dayModes).toEqual({
      event: { "1日目": "execute" },
    });
  },
);

it("can explicitly discard a suspended intent and rejects its original promise without saving", async () => {
  const h = harness();
  h.commit
    .mockRejectedValueOnce(repeatedConflict())
    .mockRejectedValueOnce(repeatedConflict())
    .mockRejectedValueOnce(repeatedConflict());
  let pending!: Promise<void>;
  let cancelled!: Promise<unknown>;
  act(() => {
    pending = h.result.current.commitPatch({
      dayModes: { event: { "1日目": "execute" } },
    });
    cancelled = pending.catch((error: unknown) => error);
  });
  await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(3));
  await act(async () => h.result.current.discardPending());
  expect(await cancelled).toMatchObject({ name: "MutationCancelled" });
  expect(h.result.current.pendingCount).toBe(0);
  expect(h.result.current.isPending()).toBe(false);
  expect(h.result.current.retryableFailures).toHaveLength(0);
  expect(h.result.current.previewRef.current.dayModes).toEqual({});
  expect(h.commit).toHaveBeenCalledTimes(3);
});

it.each([
  { error: repeatedConflict(), attempts: 3 },
  { error: new Error("write aborted"), attempts: 1 },
])(
  "keeps repeatedly failed edits until explicit discard (%s)",
  async ({ error, attempts }) => {
    const h = harness();
    h.commit.mockRejectedValue(error);
    act(() =>
      h.result.current.setters.setDayModes({ event: { "1日目": "execute" } }),
    );
    await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(attempts));
    await act(async () => {
      h.result.current.retryPending();
      await h.result.current.coordinator.enqueue(() => undefined);
    });
    await waitFor(() =>
      expect(h.result.current.retryableFailures).toHaveLength(1),
    );
    expect(h.commit).toHaveBeenCalledTimes(attempts * 2);
    expect(h.result.current.pendingCount).toBe(1);
    expect(h.result.current.values.dayModes).toEqual({
      event: { "1日目": "execute" },
    });
    await act(() => h.result.current.discardPending());
    expect(h.result.current.values.dayModes).toEqual({});
    expect(
      (await h.result.current.coordinator.readExportSnapshot()).dayModes,
    ).toEqual({});
    expect(h.result.current.isPending()).toBe(false);
  },
);

it("expires a suspended atomic intent when its event is replaced and never retries it into the new event", async () => {
  const h = harness();
  h.commit
    .mockRejectedValueOnce(repeatedConflict())
    .mockRejectedValueOnce(repeatedConflict())
    .mockRejectedValueOnce(repeatedConflict());
  act(
    () =>
      void h.result.current
        .commitPatch({ dayModes: { event: { "1日目": "execute" } } })
        .catch(() => {}),
  );
  await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(3));
  await act(async () => {
    await h.result.current.request({
      events: ["event"],
      plan: (snapshot) => ({ snapshot, invalidatedEvents: ["event"] }),
    });
  });
  expect(h.result.current.pendingCount).toBe(0);
  expect(h.result.current.retryableFailures).toHaveLength(0);
  expect(h.result.current.values.dayModes).toEqual({});
  await act(() => h.result.current.retryPending());
  expect(h.commit).toHaveBeenCalledTimes(4);
});

it("retains successive accepted edits in order and never saves ahead of a failed edit", async () => {
  const h = harness();
  h.commit
    .mockRejectedValueOnce(repeatedConflict())
    .mockRejectedValueOnce(repeatedConflict())
    .mockRejectedValueOnce(repeatedConflict());
  act(() =>
    h.result.current.setters.setDayModes({ event: { "1日目": "execute" } }),
  );
  await waitFor(() =>
    expect(h.result.current.retryableFailures).toHaveLength(1),
  );
  act(() =>
    h.result.current.setters.setDayModes({ event: { "1日目": "focus" } }),
  );
  await waitFor(() =>
    expect(h.result.current.retryableFailures).toHaveLength(2),
  );
  expect(h.result.current.pendingCount).toBe(2);
  expect(h.commit).toHaveBeenCalledTimes(3);
  expect(h.durable().dayModes).toEqual({});
  expect(h.result.current.confirmations).toEqual([]);
  expect(h.result.current.values.dayModes).toEqual({
    event: { "1日目": "focus" },
  });
  expect(h.result.current.previewRef.current.dayModes).toEqual({
    event: { "1日目": "focus" },
  });
  expect(
    (await h.result.current.coordinator.readExportSnapshot()).dayModes,
  ).toEqual({ event: { "1日目": "focus" } });
  await act(async () => {
    h.result.current.retryPending();
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  await waitFor(() => expect(h.result.current.pendingCount).toBe(0));
  expect(h.commit).toHaveBeenCalledTimes(5);
  expect(h.commit.mock.calls[3][0].dayModes).toEqual({
    event: { "1日目": "execute" },
  });
  expect(h.commit.mock.calls[4][0].dayModes).toEqual({
    event: { "1日目": "focus" },
  });
  expect(h.result.current.values.dayModes).toEqual({
    event: { "1日目": "focus" },
  });
  expect(h.durable().dayModes).toEqual({ event: { "1日目": "focus" } });
});
it.each([
  { error: repeatedConflict(), attempts: 3 },
  { error: new Error("write aborted"), attempts: 1 },
])(
  "retains ordinary command edits and resolves their caller only after retry (%s)",
  async ({ error, attempts }) => {
    const h = harness();
    for (let attempt = 0; attempt < attempts; attempt++)
      h.commit.mockRejectedValueOnce(error);
    let pending!: Promise<PersistenceSnapshot>;
    act(() => {
      pending = h.result.current.request({
        events: ["event"],
        retainOnConflict: true,
        plan: (snapshot) => {
          snapshot.dayModes = { event: { "1日目": "execute" } };
          return { snapshot };
        },
      });
    });
    await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(attempts));
    expect(h.result.current.retryableFailures).toHaveLength(1);
    expect(h.result.current.values.dayModes).toEqual({
      event: { "1日目": "execute" },
    });
    expect(
      (await h.result.current.coordinator.readExportSnapshot()).dayModes,
    ).toEqual({ event: { "1日目": "execute" } });
    expect(h.result.current.raw.dayModes).toEqual({});
    await act(async () => {
      h.result.current.retryPending();
      await pending;
    });
    expect(h.result.current.pendingCount).toBe(0);
    expect(h.result.current.raw.dayModes).toEqual({
      event: { "1日目": "execute" },
    });
  },
);

it("requires reload after a committed edit fails to apply, without offering another save", async () => {
  const h = harness();
  h.result.current.handlers.current.applied = () => {
    throw new Error("render failed");
  };
  act(() =>
    h.result.current.setters.setDayModes({ event: { "1日目": "execute" } }),
  );
  await waitFor(() => expect(h.result.current.requiresReload).toBe(true));
  expect(h.durable().dayModes.event["1日目"]).toBe("execute");
  expect(h.result.current.retryableFailures).toEqual([]);
  expect(h.result.current.pendingCount).toBe(0);
  expect(h.result.current.failure).toContain("保存は完了");
});

it("holds confirmation actions until an asynchronous choice has a current preview token", async () => {
  const h = harness();
  let pending!: Promise<PersistenceSnapshot>;
  act(() => {
    pending = h.result.current.request({
      events: ["event"],
      plan: (snapshot, choices) => {
        const mode = choices?.mode ?? "edit";
        snapshot.dayModes.event = { "1日目": mode };
        return {
          snapshot,
          confirmation: {
            title: "モードを選択",
            details: [],
            comparison: mode,
            choices: [
              {
                id: "mode",
                label: "モード",
                value: mode,
                options: [
                  { value: "edit", label: "編集" },
                  { value: "execute", label: "実行" },
                ],
              },
            ],
          },
        };
      },
    });
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  const previous = h.result.current.confirmations[0].token;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(h.port, "readApplicationSnapshot").mockImplementationOnce(
    async () => {
      await barrier;
      return {
        snapshot: structuredClone(h.durable()),
        expectedRoots: {},
        consistencyMissing: false,
      };
    },
  );
  act(() => h.result.current.choose(previous, "mode", "execute"));
  expect(h.result.current.isUpdatingChoices).toBe(true);
  expect(h.commit).not.toHaveBeenCalled();
  await act(async () => {
    release();
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  await waitFor(() => expect(h.result.current.isUpdatingChoices).toBe(false));
  expect(h.result.current.confirmations[0].token).not.toBe(previous);
  expect(h.result.current.confirmations[0].confirmation.choices![0].value).toBe(
    "execute",
  );
  expect(h.commit).not.toHaveBeenCalled();
  await act(async () => {
    h.result.current.confirm(h.result.current.confirmations[0].token);
    await pending;
  });
  expect(h.durable().dayModes.event["1日目"]).toBe("execute");
});

const purchase = {
  id: "purchase",
  circle: "サークル",
  eventDate: "1日目",
  block: "A",
  number: "1",
  title: "新刊",
  price: 500,
  quantity: 1,
  purchaseStatus: "None" as const,
  remarks: "ユーザー登録",
};
const acceptedPurchase = {
  ...purchase,
  purchaseStatus: "Purchased" as const,
  price: 900,
  quantity: 2,
};
const lifecyclePlans = {
  rename: (snapshot: PersistenceSnapshot) =>
    planEventRename(snapshot, "event", "renamed"),
  delete: (snapshot: PersistenceSnapshot) => planEventDelete(snapshot, "event"),
  restore: (snapshot: PersistenceSnapshot) =>
    planEventRestore(
      snapshot,
      {
        ...emptyApplicationSnapshot(),
        eventLists: { event: [purchase] },
        eventConsistency: { event: createEventConsistency() },
      },
      "event",
      "event",
    ),
};

it.each(
  (["setter", "command"] as const).flatMap((origin) =>
    (["abort", "quota", "conflicts"] as const).flatMap((failure) =>
      (["rename", "delete", "restore"] as const).map((operation) => ({
        origin,
        failure,
        operation,
      })),
    ),
  ),
)(
  "preserves a failed $origin purchase after $failure when $operation is requested",
  async ({ origin, failure, operation }) => {
    const h = harness();
    h.durable().eventLists.event = [purchase];
    act(() =>
      h.result.current.hydrationSetters.setEventLists({ event: [purchase] }),
    );
    const attempts = failure === "conflicts" ? 3 : 1;
    const error =
      failure === "conflicts"
        ? repeatedConflict()
        : new DOMException(
            "購入記録の保存失敗",
            failure === "quota" ? "QuotaExceededError" : "AbortError",
          );
    for (let i = 0; i < attempts; i++) h.commit.mockRejectedValueOnce(error);
    act(() => {
      if (origin === "setter")
        h.result.current.setters.setEventLists({ event: [acceptedPurchase] });
      else
        void h.result.current
          .request({
            events: ["event"],
            retainOnConflict: true,
            plan: (snapshot) => {
              snapshot.eventLists.event = [acceptedPurchase];
              return { snapshot };
            },
          })
          .catch(() => {});
    });
    await waitFor(() =>
      expect(h.result.current.retryableFailures).toHaveLength(1),
    );
    expect(h.commit).toHaveBeenCalledTimes(attempts);
    const purchaseId = h.result.current.retryableFailures[0];
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = h.result.current
        .request({
          events: ["event"],
          plan: lifecyclePlans[operation],
        })
        .catch((error: unknown) => error);
    });
    if (operation === "delete") {
      await act(async () => {
        expect(await outcome).toMatchObject({
          name: "PendingAcceptedMutation",
        });
      });
      expect(h.result.current.confirmations).toHaveLength(0);
    } else {
      await waitFor(() =>
        expect(h.result.current.confirmations).toHaveLength(1),
      );
      const preview = h.result.current.confirmations[0];
      if (operation === "restore") {
        expect(JSON.stringify(preview.confirmation.comparison)).toContain(
          '"price":900',
        );
        expect(preview.confirmation.details.join("\n")).toContain(
          '"purchaseStatus": "Purchased"',
        );
        expect(preview.confirmation.details.join("\n")).toContain(
          '"quantity": 2',
        );
      }
      await act(async () => {
        h.result.current.confirm(preview.token);
        expect(await outcome).toMatchObject({
          name: "PendingAcceptedMutation",
        });
      });
    }
    expect(h.commit).toHaveBeenCalledTimes(attempts);
    expect(h.result.current.retryableFailures).toEqual([purchaseId]);
    expect(h.result.current.pendingCount).toBe(1);
    expect(h.result.current.coordinator.generation("event")).toBe(0);
    expect(h.result.current.raw.eventLists).toEqual({ event: [purchase] });
    expect(h.durable().eventLists).toEqual({ event: [purchase] });
    expect(h.result.current.values.eventLists.event[0]).toEqual(
      acceptedPurchase,
    );
    expect(
      (await h.result.current.coordinator.readExportSnapshot()).eventLists
        .event[0],
    ).toEqual(acceptedPurchase);
    await expect(h.result.current.flush()).rejects.toThrow("再試行");
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    h.durable().eventLists.other = [];
    h.durable().eventConsistency.other = createEventConsistency();
    h.durable().eventMetadata.other = {
      spreadsheetSheetName: "",
      lastImportDate: "",
      spreadsheetUrl: "https://example.com/other",
    };
    await act(async () => {
      h.result.current.retryPending();
      await h.result.current.coordinator.enqueue(() => undefined);
    });
    await waitFor(() => expect(h.result.current.pendingCount).toBe(0));
    expect(h.durable().eventLists.event[0]).toEqual(acceptedPurchase);
    let completed!: Promise<PersistenceSnapshot>;
    act(() => {
      completed = h.result.current.request({
        events: ["event"],
        plan: lifecyclePlans[operation],
      });
    });
    if (operation === "delete") {
      await act(async () => {
        await completed;
      });
      expect(h.result.current.confirmations).toHaveLength(0);
    } else {
      await waitFor(() =>
        expect(h.result.current.confirmations).toHaveLength(1),
      );
      await act(async () => {
        h.result.current.confirm(h.result.current.confirmations[0].token);
        await completed;
      });
    }
    expect(h.result.current.pendingCount).toBe(0);
    expect(h.result.current.coordinator.generation("event")).toBe(1);
    expect(h.durable().eventMetadata.other).toEqual({
      spreadsheetSheetName: "",
      lastImportDate: "",
      spreadsheetUrl: "https://example.com/other",
    });
    if (operation === "rename")
      expect(h.durable().eventLists).toEqual({
        renamed: [acceptedPurchase],
        other: [],
      });
    if (operation === "delete")
      expect(h.durable().eventLists).toEqual({ other: [] });
    if (operation === "restore")
      expect(h.durable().eventLists).toEqual({ event: [purchase], other: [] });
    h.unmount();
  },
);

async function holdPurchase() {
  const h = harness();
  h.durable().eventLists.event = [purchase];
  act(() =>
    h.result.current.hydrationSetters.setEventLists({ event: [purchase] }),
  );
  h.commit.mockRejectedValueOnce(new Error("購入記録の保存失敗"));
  act(() =>
    h.result.current.setters.setEventLists({ event: [acceptedPurchase] }),
  );
  await waitFor(() =>
    expect(h.result.current.retryableFailures).toHaveLength(1),
  );
  return h;
}

it.each(["same event", "other event"])(
  "blocks an unconfirmed atomic write in %s while an accepted purchase is unsaved",
  async (target) => {
    const h = await holdPurchase();
    const name = target === "same event" ? "event" : "other";
    if (name === "other") {
      h.durable().eventLists.other = [];
      h.durable().eventConsistency.other = createEventConsistency();
    }
    await act(async () => {
      await expect(
        h.result.current.commitPatch({
          dayModes: { [name]: { "1日目": "execute" } },
        }),
      ).rejects.toMatchObject({ name: "PendingAcceptedMutation" });
    });
    expect(h.commit).toHaveBeenCalledOnce();
    expect(h.durable().dayModes).toEqual({});
    expect(h.result.current.values.eventLists.event[0]).toEqual(
      acceptedPurchase,
    );
    expect(h.result.current.retryableFailures).toHaveLength(1);
    expect(h.result.current.pendingCount).toBe(1);
    await act(() => h.result.current.discardPending());
    expect(h.result.current.values.eventLists.event[0]).toEqual(purchase);
    await act(async () => {
      await h.result.current.commitPatch({
        dayModes: { [name]: { "1日目": "execute" } },
      });
    });
    expect(h.durable().eventLists.event[0]).toEqual(purchase);
    expect(h.durable().dayModes[name]).toEqual({ "1日目": "execute" });
    h.unmount();
  },
);

it("renews restore current values after another unsaved purchase and preserves them on cancellation (R39)", async () => {
  const h = await holdPurchase();
  act(() => {
    void h.result.current
      .request({ events: ["event"], plan: lifecyclePlans.restore })
      .catch(() => {});
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  const token = h.result.current.confirmations[0].token;
  const newest = {
    ...acceptedPurchase,
    price: 1000,
    quantity: 3,
    remarks: "エラーが発生しました",
  };
  act(() => h.result.current.setters.setEventLists({ event: [newest] }));
  await waitFor(() =>
    expect(h.result.current.retryableFailures).toHaveLength(2),
  );
  await act(async () => {
    h.result.current.confirm(token);
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  expect(h.result.current.confirmations).toHaveLength(1);
  const renewed = h.result.current.confirmations[0];
  expect(renewed.token).not.toBe(token);
  expect(JSON.stringify(renewed.confirmation.comparison)).toContain(
    '"price":1000',
  );
  expect(renewed.confirmation.details.join("\n")).toContain(
    "エラーが発生しました",
  );
  expect(h.commit).toHaveBeenCalledOnce();
  await act(() => h.result.current.cancel(renewed.token));
  expect(h.result.current.pendingCount).toBe(2);
  expect(h.result.current.values.eventLists.event[0]).toEqual(newest);
  expect(
    (await h.result.current.coordinator.readExportSnapshot()).eventLists
      .event[0],
  ).toEqual(newest);
  await act(async () => {
    h.result.current.retryPending();
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  await waitFor(() => expect(h.result.current.pendingCount).toBe(0));
  expect(h.durable().eventLists.event[0]).toEqual(newest);
  expect(h.result.current.coordinator.generation("event")).toBe(0);
  h.unmount();
});

it("renews a restore confirmation after explicit discard removes its unsaved current values", async () => {
  const h = await holdPurchase();
  let completed!: Promise<PersistenceSnapshot>;
  act(() => {
    completed = h.result.current.request({
      events: ["event"],
      plan: lifecyclePlans.restore,
    });
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  const token = h.result.current.confirmations[0].token;
  await act(() => h.result.current.discardPending());
  await act(async () => {
    h.result.current.confirm(token);
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  const renewed = h.result.current.confirmations[0];
  expect(renewed.token).not.toBe(token);
  expect(h.commit).toHaveBeenCalledOnce();
  expect(JSON.stringify(renewed.confirmation.comparison)).toContain(
    '"price":500',
  );
  await act(async () => {
    h.result.current.confirm(renewed.token);
    await completed;
  });
  expect(h.result.current.pendingCount).toBe(0);
  expect(h.durable().eventLists.event[0]).toEqual(purchase);
  h.unmount();
});

it.each([false, true])(
  "queues a same-turn setter ahead of lifecycle preview when its save fails=%s",
  async (fails) => {
    const h = harness();
    h.durable().eventLists.event = [purchase];
    act(() =>
      h.result.current.hydrationSetters.setEventLists({ event: [purchase] }),
    );
    if (fails) h.commit.mockRejectedValueOnce(new Error("購入記録の保存失敗"));
    act(() => {
      h.result.current.setters.setEventLists({ event: [acceptedPurchase] });
      void h.result.current
        .request({ events: ["event"], plan: lifecyclePlans.restore })
        .catch(() => {});
    });
    await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
    expect(h.commit).toHaveBeenCalledOnce();
    expect(
      JSON.stringify(h.result.current.confirmations[0].confirmation.comparison),
    ).toContain('"price":900');
    await act(() =>
      h.result.current.cancel(h.result.current.confirmations[0].token),
    );
    expect(h.result.current.values.eventLists.event[0]).toEqual(
      acceptedPurchase,
    );
    expect(h.result.current.pendingCount).toBe(fails ? 1 : 0);
    if (fails) await act(() => h.result.current.discardPending());
    h.unmount();
  },
);

it.each([
  "success",
  "renewed review",
  "failure",
  "cancel",
  "cancel and read failure",
])(
  "keeps confirmation busy through the durable read and settles correctly on %s",
  async (outcome) => {
    const h = harness();
    let pending!: Promise<PersistenceSnapshot>;
    let rejection: unknown;
    act(() => {
      pending = h.result.current.request({
        events: ["event"],
        plan: (snapshot) => {
          const before = structuredClone(snapshot.dayModes);
          snapshot.dayModes.event = { "1日目": "execute" };
          return {
            snapshot,
            confirmation: {
              title: "モードを確認",
              details: [],
              comparison: before,
            },
          };
        },
      });
      void pending.catch((error) => {
        rejection = error;
      });
    });
    await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
    const token = h.result.current.confirmations[0].token;
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    vi.spyOn(h.port, "readApplicationSnapshot").mockImplementationOnce(
      async () => {
        entered();
        await gate;
        if (outcome === "cancel and read failure")
          throw new Error("遅れて届いた読込失敗");
        return {
          snapshot: structuredClone(h.durable()),
          expectedRoots: {},
          consistencyMissing: false,
        };
      },
    );
    await act(async () => {
      h.result.current.confirm(token);
      await waiting;
    });
    expect(h.result.current.isConfirmationBusy).toBe(true);
    expect(h.commit).not.toHaveBeenCalled();
    if (outcome === "renewed review")
      h.durable().dayModes.event = { "1日目": "edit" };
    if (outcome === "failure")
      h.commit.mockRejectedValueOnce(new Error("保存失敗"));
    if (outcome.startsWith("cancel")) act(() => h.result.current.cancel(token));
    await act(async () => {
      release();
      await h.result.current.coordinator.enqueue(() => undefined);
    });
    await waitFor(() =>
      expect(h.result.current.isConfirmationBusy).toBe(false),
    );
    if (outcome === "success") {
      expect(h.commit).toHaveBeenCalledOnce();
      expect(h.durable().dayModes.event).toEqual({ "1日目": "execute" });
      expect(h.result.current.confirmations).toHaveLength(0);
    } else if (outcome === "renewed review") {
      expect(h.commit).not.toHaveBeenCalled();
      expect(h.result.current.confirmations[0].token).not.toBe(token);
      act(() =>
        h.result.current.cancel(h.result.current.confirmations[0].token),
      );
    } else if (outcome === "failure") {
      expect(rejection).toMatchObject({ message: "保存失敗" });
      expect(h.durable().dayModes).toEqual({});
    } else {
      expect(h.commit).not.toHaveBeenCalled();
      expect(rejection).toMatchObject({ name: "MutationCancelled" });
      expect(h.result.current.confirmations).toHaveLength(0);
      expect(h.result.current.failure).toBeNull();
      expect(h.durable().dayModes).toEqual({});
    }
    expect(h.result.current.pendingCount).toBe(0);
    h.unmount();
  },
);

function mapEditHarness() {
  const h = harness();
  const map = {
    maxRow: 6,
    maxCol: 6,
    cells: [],
    mergedCells: [],
    blocks: [
      {
        name: "A",
        startRow: 1,
        startCol: 1,
        endRow: 5,
        endCol: 5,
        numberCells: [{ row: 2, col: 2, value: 1 }],
      },
    ],
  };
  const initial = {
    eventLists: {
      event: [purchase],
      other: [{ ...purchase, remarks: "別イベント" }],
    },
    mapData: {
      event: { "1日目マップ": map, "１日目マップ": structuredClone(map) },
    },
    eventConsistency: {
      event: createEventConsistency(),
      other: createEventConsistency(),
    },
  };
  Object.assign(h.durable(), initial);
  act(() => {
    h.result.current.hydrationSetters.setEventLists(
      structuredClone(initial.eventLists),
    );
    h.result.current.hydrationSetters.setMapData(
      structuredClone(initial.mapData),
    );
    h.result.current.hydrationSetters.setEventConsistency(
      structuredClone(initial.eventConsistency),
    );
  });
  const edited = structuredClone(initial.mapData);
  edited.event["1日目マップ"].blocks[0].name = "Ａ";
  return { ...h, edited };
}

it("hands a map updater the previewed maps themselves and saves a blocks-only edit", async () => {
  const h = mapEditHarness();
  const preview = h.result.current.previewRef.current.mapData;
  const untouched = structuredClone(h.durable().mapData.event["１日目マップ"]);
  let received: unknown;
  act(() =>
    h.result.current.setters.setMapData((current) => {
      received = current;
      const map = current.event["1日目マップ"];
      return {
        ...current,
        event: {
          ...current.event,
          "1日目マップ": {
            ...map,
            blocks: (map.blocks ?? []).map((block) => ({
              ...block,
              name: "Ａ",
            })),
          },
        },
      };
    }),
  );
  expect(received).toBe(preview);
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  await act(async () => {
    h.result.current.confirm(h.result.current.confirmations[0].token);
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(1));
  expect(h.result.current.failure).toBeNull();
  const saved = h.durable().mapData.event as Record<
    string,
    { cells: unknown[]; blocks: { name: string }[] }
  >;
  expect(saved["1日目マップ"].blocks[0].name).toBe("Ａ");
  expect(saved["1日目マップ"].cells).toEqual([]);
  expect(saved["１日目マップ"]).toEqual(untouched);
  h.unmount();
});

it("retains a failed command edit without copying the day maps it was planned from", async () => {
  const h = mapEditHarness();
  h.commit.mockRejectedValueOnce(new Error("write aborted"));
  const durableMaps = structuredClone(h.durable().mapData);
  const plannedMaps = new Set<unknown>();
  const holdsPlannedMap = (value: unknown, depth = 0): boolean =>
    value !== null &&
    typeof value === "object" &&
    (plannedMaps.has(value) ||
      (depth < 3 &&
        Object.values(value).some((child) =>
          holdsPlannedMap(child, depth + 1),
        )));
  const clone = vi.spyOn(globalThis, "structuredClone");
  let pending!: Promise<PersistenceSnapshot>;
  act(() => {
    pending = h.result.current.request({
      events: ["event"],
      retainOnConflict: true,
      plan: (snapshot) => {
        for (const map of Object.values(snapshot.mapData.event))
          plannedMaps.add(map);
        (snapshot.eventLists.event as Array<{ remarks: string }>)[0].remarks =
          "エラーが発生しました";
        return { snapshot };
      },
    });
  });
  await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(1));
  const copies = clone.mock.calls.filter(([value]) => holdsPlannedMap(value));
  clone.mockRestore();
  expect(plannedMaps.size).toBe(2);
  expect(copies).toEqual([]);
  // The retained overlay still shows the edit and leaves the maps as they were.
  expect(h.result.current.retryableFailures).toHaveLength(1);
  expect(h.result.current.values.eventLists.event[0].remarks).toBe(
    "エラーが発生しました",
  );
  expect(h.result.current.values.eventLists.other[0].remarks).toBe(
    "別イベント",
  );
  expect(h.result.current.previewRef.current.mapData).toEqual(durableMaps);
  expect(h.result.current.raw.eventLists.event[0].remarks).toBe("ユーザー登録");
  await act(async () => {
    h.result.current.retryPending();
    await pending;
  });
  expect(h.result.current.pendingCount).toBe(0);
  expect(
    (h.durable().eventLists.event as Array<{ remarks: string }>)[0].remarks,
  ).toBe("エラーが発生しました");
  expect(h.durable().mapData).toEqual(durableMaps);
  h.unmount();
});

describe("expired map edits adopt durable removals (R28/R37)", () => {
  for (const timing of [
    "before request",
    "confirmation",
    "CAS retry",
  ] as const) {
    it.each(["map container", "selected map", "event"] as const)(
      timing + ": never recreates a removed %s or another map",
      async (removed) => {
        const h = mapEditHarness();
        const remove = () => {
          if (removed === "event") {
            for (const store of Object.values(h.durable())) delete store.event;
          } else if (removed === "map container")
            delete h.durable().mapData.event;
          else delete h.durable().mapData.event["1日目マップ"];
          (h.durable().eventLists.other[0] as typeof purchase).remarks =
            "別タブの最新メモ";
        };
        if (timing === "before request") remove();
        act(() => h.result.current.setters.setMapData(h.edited));
        if (timing !== "before request") {
          await waitFor(() =>
            expect(h.result.current.confirmations).toHaveLength(1),
          );
          if (timing === "CAS retry")
            h.commit.mockImplementationOnce(async () => {
              remove();
              throw repeatedConflict();
            });
          else remove();
          await act(async () => {
            h.result.current.confirm(h.result.current.confirmations[0].token);
            await h.result.current.coordinator.enqueue(() => undefined);
          });
        }
        await waitFor(() =>
          expect(h.result.current.failure).toContain(
            "編集対象が削除されています",
          ),
        );
        expect(h.commit).toHaveBeenCalledTimes(timing === "CAS retry" ? 1 : 0);
        expect(h.result.current.confirmations).toEqual([]);
        expect(h.result.current.retryableFailures).toEqual([]);
        expect(h.result.current.pendingCount).toBe(0);
        expect(h.result.current.isPending()).toBe(false);
        expect(h.result.current.raw).toEqual(h.durable());
        expect(h.result.current.previewRef.current.mapData).toEqual(
          h.durable().mapData,
        );
        expect(await h.result.current.coordinator.readExportSnapshot()).toEqual(
          h.durable(),
        );
        expect(h.result.current.coordinator.generation("event")).toBe(1);
        expect(h.result.current.coordinator.generation("other")).toBe(0);
        if (removed === "selected map")
          expect(Object.keys(h.durable().mapData.event)).toEqual([
            "１日目マップ",
          ]);
        else expect(h.durable().mapData.event).toBeUndefined();
        h.unmount();
      },
    );
  }
  it.each(["before request", "confirmation"] as const)(
    "rejects the first hall definition for a removed map (%s)",
    async (timing) => {
      const h = mapEditHarness();
      let outcome!: Promise<unknown>;
      if (timing === "before request")
        delete h.durable().mapData.event["1日目マップ"];
      act(() => {
        outcome = h.result.current
          .commitPatch({
            hallDefinitions: {
              event: {
                "1日目マップ": [
                  {
                    id: "hall",
                    name: "新規ホール",
                    vertices: [
                      { row: 1, col: 1 },
                      { row: 1, col: 5 },
                      { row: 5, col: 1 },
                    ],
                  },
                ],
              },
            },
          })
          .catch((error: unknown) => error);
      });
      if (timing === "confirmation") {
        await waitFor(() =>
          expect(h.result.current.confirmations).toHaveLength(1),
        );
        delete h.durable().mapData.event["1日目マップ"];
        await act(async () => {
          h.result.current.confirm(h.result.current.confirmations[0].token);
          await h.result.current.coordinator.enqueue(() => undefined);
        });
      }
      await act(async () => {
        expect(await outcome).toMatchObject({ name: "MutationTargetMissing" });
      });
      expect(h.commit).not.toHaveBeenCalled();
      expect(h.result.current.raw).toEqual(h.durable());
      expect(h.durable().hallDefinitions).toEqual({});
      expect(h.result.current.pendingCount).toBe(0);
      h.unmount();
    },
  );
  it("expires the removed event's other confirmations and preserves another event's review", async () => {
    const h = mapEditHarness();
    act(() => h.result.current.setters.setMapData(h.edited));
    await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
    const token = h.result.current.confirmations[0].token;
    for (const event of ["event", "other"]) {
      act(() => {
        void h.result.current
          .request({
            events: [event],
            plan: (snapshot) => ({
              snapshot,
              confirmation: { title: event, details: [], comparison: event },
            }),
          })
          .catch(() => {});
      });
    }
    await waitFor(() => expect(h.result.current.confirmations).toHaveLength(3));
    delete h.durable().mapData.event;
    await act(async () => {
      h.result.current.confirm(token);
      await h.result.current.coordinator.enqueue(() => undefined);
    });
    expect(
      h.result.current.confirmations.map((entry) => entry.confirmation.title),
    ).toEqual(["other"]);
    expect(h.result.current.pendingCount).toBe(1);
    expect(h.commit).not.toHaveBeenCalled();
    await act(() =>
      h.result.current.cancel(h.result.current.confirmations[0].token),
    );
    h.unmount();
  });
});

it("keeps a confirmed day merge out of accepted state after a standalone mode write fails", async () => {
  const h = harness();
  const modes = { event: { "1日目": "edit", " 1日目　": "execute" } } as const;
  h.durable().dayModes = structuredClone(modes);
  act(() =>
    h.result.current.hydrationSetters.setDayModes(structuredClone(modes)),
  );
  h.commit.mockRejectedValueOnce(new Error("day merge write aborted"));
  act(() =>
    h.result.current.setters.setDayModes({
      event: { "1日目": "execute", " 1日目　": "execute" },
    }),
  );
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  expect(h.commit).not.toHaveBeenCalled();
  await act(async () => {
    h.result.current.confirm(h.result.current.confirmations[0].token);
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  await waitFor(() =>
    expect(h.result.current.retryableFailures).toHaveLength(1),
  );
  expect(h.result.current.raw.dayModes).toEqual(modes);
  expect(h.result.current.values.dayModes).toEqual(modes);
  expect(
    (await h.result.current.coordinator.readExportSnapshot()).dayModes,
  ).toEqual(modes);
  expect(h.durable().dayModes).toEqual(modes);
  act(() => h.result.current.discardPending());
  h.unmount();
});
it("still adopts another tab changes when a setter returns unchanged values", async () => {
  const h = harness();
  const metadata = {
    event: {
      spreadsheetUrl: "remote",
      spreadsheetSheetName: "シート",
      lastImportDate: "2026-10-06",
    },
  };
  h.durable().eventMetadata = structuredClone(metadata);
  await act(async () => {
    h.result.current.setters.setDayModes((current) => current);
    await h.result.current.flush();
  });
  expect(h.result.current.raw.eventMetadata).toEqual(metadata);
  expect(h.result.current.isPending()).toBe(false);
});

const memoTestItem = {
  id: "memo-item",
  circle: "ユーザー登録",
  eventDate: "1日目",
  block: "A",
  number: "1",
  title: "新刊",
  price: 500,
  quantity: 1,
  purchaseStatus: "None" as const,
  remarks: "",
};

function memoHarness() {
  const h = harness();
  h.durable().eventLists.event = [memoTestItem];
  act(() =>
    h.result.current.hydrationSetters.setEventLists({ event: [memoTestItem] }),
  );
  const writeMemo = (remarks: string) => {
    act(() =>
      h.result.current.setters.setEventLists((current) => ({
        ...current,
        event: current.event.map((item) => ({ ...item, remarks })),
      })),
    );
  };
  return { ...h, writeMemo };
}

describe("accepted memo input and batched saving", () => {
  it("keeps newer input visible when an earlier save finishes", async () => {
    const h = memoHarness();
    const originalCommit = h.commit.getMockImplementation()!;
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.commit.mockImplementationOnce(async (snapshot) => {
      await barrier;
      await originalCommit(snapshot);
    });
    h.writeMemo("a");
    act(() => h.result.current.flushDraft());
    await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(1));
    h.writeMemo("ab");
    expect(h.result.current.values.eventLists.event[0].remarks).toBe("ab");
    await act(async () => {
      release();
      await h.result.current.coordinator.enqueue(() => undefined);
    });
    expect(h.result.current.raw.eventLists.event[0].remarks).toBe("a");
    expect(h.result.current.values.eventLists.event[0].remarks).toBe("ab");
    await act(async () => h.result.current.flush());
    expect(h.durable().eventLists.event[0]).toMatchObject({ remarks: "ab" });
    h.unmount();
  });

  it("collects successive input into one save while keeping it visible and guarded", async () => {
    vi.useFakeTimers();
    const h = memoHarness();
    try {
      for (const value of ["a", "ab", "abc"]) {
        h.writeMemo(value);
        await act(async () => vi.advanceTimersByTimeAsync(40));
      }
      expect(h.commit).not.toHaveBeenCalled();
      expect(h.result.current.values.eventLists.event[0].remarks).toBe("abc");
      expect(h.result.current.isPending()).toBe(true);
      expect(h.result.current.pendingCount).toBe(1);
      const unload = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(unload);
      expect(unload.defaultPrevented).toBe(true);
      const exported = await h.result.current.coordinator.readExportSnapshot();
      expect(exported.eventLists.event[0]).toMatchObject({ remarks: "abc" });
      await act(async () => vi.advanceTimersByTimeAsync(300));
      expect(h.commit).toHaveBeenCalledTimes(1);
      expect(h.durable().eventLists.event[0]).toMatchObject({ remarks: "abc" });
      expect(h.result.current.isPending()).toBe(false);
    } finally {
      h.unmount();
      vi.useRealTimers();
    }
  });

  it("saves during continuous input without waiting indefinitely", async () => {
    vi.useFakeTimers();
    const h = memoHarness();
    try {
      for (const value of ["a", "ab", "abc", "abcd"]) {
        h.writeMemo(value);
        await act(async () => vi.advanceTimersByTimeAsync(250));
      }
      expect(h.commit).toHaveBeenCalledTimes(1);
      expect(h.durable().eventLists.event[0]).toMatchObject({
        remarks: "abcd",
      });
    } finally {
      h.unmount();
      vi.useRealTimers();
    }
  });

  it("flushes a memo on focus change and preserves a simultaneous purchase", async () => {
    const h = memoHarness();
    h.writeMemo("最新のメモ");
    act(() => document.dispatchEvent(new Event("focusout")));
    await act(async () =>
      h.result.current.coordinator.enqueue(() => undefined),
    );
    expect(h.durable().eventLists.event[0]).toMatchObject({
      remarks: "最新のメモ",
    });
    h.writeMemo("次のメモ");
    act(() =>
      h.result.current.setters.setEventLists((current) => ({
        ...current,
        event: current.event.map((item) => ({
          ...item,
          purchaseStatus: "Purchased",
        })),
      })),
    );
    await act(async () => h.result.current.flush());
    expect(h.durable().eventLists.event[0]).toMatchObject({
      remarks: "次のメモ",
      purchaseStatus: "Purchased",
    });
    h.unmount();
  });

  it("submits memo input before an unrelated multi-store proposal", async () => {
    const h = memoHarness();
    h.writeMemo("保存するメモ");
    act(() => {
      h.result.current.setters.setDayModes({ event: { "1日目": "execute" } });
      h.result.current.setters.setExecuteModeItems({
        event: { "1日目": ["memo-item"] },
      });
    });
    expect(h.result.current.raw.dayModes).toEqual({});
    expect(h.result.current.values.eventLists.event[0].remarks).toBe(
      "保存するメモ",
    );
    await act(async () => h.result.current.flush());
    expect(h.commit).toHaveBeenCalledTimes(2);
    expect(h.commit.mock.calls[0][0].dayModes).toEqual({});
    expect(h.durable().dayModes).toEqual({ event: { "1日目": "execute" } });
    h.unmount();
  });

  it("retains a failed memo save for export and retry", async () => {
    const h = memoHarness();
    h.commit.mockRejectedValueOnce(new Error("save aborted"));
    h.writeMemo("再試行するメモ");
    act(() => h.result.current.flushDraft());
    await waitFor(() =>
      expect(h.result.current.retryableFailures).toHaveLength(1),
    );
    expect(h.result.current.values.eventLists.event[0].remarks).toBe(
      "再試行するメモ",
    );
    expect(h.durable().eventLists.event[0]).toMatchObject({ remarks: "" });
    const exported = await h.result.current.coordinator.readExportSnapshot();
    expect(exported.eventLists.event[0]).toMatchObject({
      remarks: "再試行するメモ",
    });
    await act(async () => {
      h.result.current.retryPending();
      await h.result.current.flush();
    });
    expect(h.durable().eventLists.event[0]).toMatchObject({
      remarks: "再試行するメモ",
    });
    h.unmount();
  });
});

it("keeps targeted field edits and other item references through a failed save and retry", async () => {
  const h = harness();
  const first = { ...purchase };
  const untouched = { ...purchase, id: "B" };
  const past = [{ ...purchase, id: "past" }];
  h.durable().eventLists = { event: [first, untouched], past };
  h.durable().eventConsistency.past = createEventConsistency();
  act(() => {
    h.result.current.hydrationSetters.setEventLists({
      event: [first, untouched],
      past,
    });
    h.result.current.hydrationSetters.setEventConsistency(
      h.durable().eventConsistency,
    );
  });
  const before = h.result.current.previewRef.current.eventLists;
  h.commit.mockRejectedValueOnce(new Error("購入記録の保存失敗"));
  act(() => {
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: first.id,
      baseline: first,
      changes: {
        quantity: 7,
        purchaseStatus: "Purchased",
        remarks: "ユーザー登録",
      },
    });
    expect(h.result.current.previewRef.current.eventLists.past).toBe(
      before.past,
    );
    expect(h.result.current.previewRef.current.eventLists.event[1]).toBe(
      before.event[1],
    );
  });
  await waitFor(() =>
    expect(h.result.current.retryableFailures).toHaveLength(1),
  );
  expect(h.result.current.pendingItemIds).toEqual([first.id]);
  expect(h.result.current.values.eventLists.event[0]).toMatchObject({
    quantity: 7,
    purchaseStatus: "Purchased",
    remarks: "ユーザー登録",
  });
  expect(h.durable().eventLists.event[0]).toMatchObject({
    purchaseStatus: "None",
  });
  await act(async () => {
    h.result.current.retryPending();
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  await waitFor(() => expect(h.result.current.pendingCount).toBe(0));
  expect(h.durable().eventLists.event[0]).toMatchObject({
    quantity: 7,
    purchaseStatus: "Purchased",
    remarks: "ユーザー登録",
  });
  h.unmount();
});

it("normalizes limited quantities before publishing or saving a direct field command", async () => {
  const h = harness();
  const item = {
    ...purchase,
    purchaseStatus: "LimitedPurchase" as const,
    quantity: 5,
    limitedPurchasedQuantity: 4,
  };
  h.durable().eventLists.event = [item];
  act(() => h.result.current.hydrationSetters.setEventLists({ event: [item] }));
  act(() => {
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: item.id,
      baseline: item,
      changes: { quantity: 2 },
    });
    expect(
      h.result.current.previewRef.current.eventLists.event[0],
    ).toMatchObject({ quantity: 2, purchaseStatus: "LimitedPurchase" });
  });
  expect(h.result.current.values.eventLists.event[0]).toMatchObject({
    quantity: 2,
    purchaseStatus: "LimitedPurchase",
  });
  expect(h.result.current.values.eventLists.event[0]).not.toHaveProperty(
    "limitedPurchasedQuantity",
  );
  await act(async () => h.result.current.flush());
  expect(h.durable().eventLists.event[0]).toMatchObject({
    quantity: 2,
    purchaseStatus: "LimitedPurchase",
  });
  h.unmount();
});

it("queues confirmed remarks immediately and preserves accepted references on acknowledgement", async () => {
  const h = harness();
  const item = { ...purchase };
  const other = { ...purchase, id: "unrelated" };
  h.durable().eventLists.event = [item, other];
  act(() =>
    h.result.current.hydrationSetters.setEventLists({ event: [item, other] }),
  );
  const untouched = h.result.current.values.eventLists.event[1];
  act(() => {
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: item.id,
      baseline: item,
      changes: { purchaseStatus: "SoldOut" },
    });
    const accepted = h.result.current.previewRef.current.eventLists
      .event[0] as typeof item;
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: item.id,
      baseline: accepted,
      changes: { remarks: "ユーザー登録" },
      saveImmediately: true,
    });
  });
  const acceptedReference = h.result.current.values.eventLists.event[0];
  // Enqueue a barrier without flushing memo timers: the record is already queued.
  await act(async () => {
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  expect(h.durable().eventLists.event[0]).toMatchObject({
    purchaseStatus: "SoldOut",
    remarks: "ユーザー登録",
  });
  expect(h.result.current.values.eventLists.event[0]).toBe(acceptedReference);
  expect(h.result.current.values.eventLists.event[1]).toBe(untouched);
  expect(h.result.current.pendingCount).toBe(0);
  h.unmount();
});
it("accepts a bulk field command in one ordered operation", async () => {
  const h = harness();
  const items = [purchase, { ...purchase, id: "second" }];
  h.durable().eventLists.event = items;
  act(() => h.result.current.hydrationSetters.setEventLists({ event: items }));
  act(() =>
    h.result.current.updateItemFields(
      items.map((item) => ({
        eventName: "event",
        itemId: item.id,
        baseline: item,
        changes: { purchaseStatus: "Purchased" as const },
        saveImmediately: true,
      })),
    ),
  );
  expect(h.result.current.pendingItemIds).toEqual(items.map((item) => item.id));
  await act(async () => {
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  expect(h.commit).toHaveBeenCalledOnce();
  expect(
    h
      .durable()
      .eventLists.event.map((item) => (item as typeof purchase).purchaseStatus),
  ).toEqual(["Purchased", "Purchased"]);
  h.unmount();
});

it("flushes a pending memo when an unchanged answer is confirmed", async () => {
  const h = harness();
  const item = { ...purchase, remarks: "未記録" };
  h.durable().eventLists.event = [item];
  act(() => h.result.current.hydrationSetters.setEventLists({ event: [item] }));
  act(() => {
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: purchase.id,
      baseline: item,
      changes: { remarks: "ユーザー登録" },
    });
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: purchase.id,
      baseline: h.result.current.previewRef.current.eventLists
        .event[0] as typeof purchase,
      changes: {},
      saveImmediately: true,
    });
  });
  await act(async () => h.result.current.coordinator.enqueue(() => undefined));
  expect(h.durable().eventLists.event[0]).toMatchObject({
    remarks: "ユーザー登録",
  });
  expect(h.commit).toHaveBeenCalledOnce();
  h.unmount();
});

it("preserves historical day-store input references instead of cloning them for modes and visits", async () => {
  const h = harness();
  const history = {
    "1日目": Array.from({ length: 10000 }, (_, index) => `past-${index}`),
  };
  const modes = {
    event: { "1日目": "edit" as const },
    past: { "1日目": "focus" as const },
  };
  const visits = { event: { "1日目": [] }, past: history };
  act(() => {
    h.result.current.hydrationSetters.setDayModes(modes);
    h.result.current.hydrationSetters.setExecuteModeItems(visits);
  });
  const beforeModes = h.result.current.previewRef.current.dayModes;
  const beforeVisits = h.result.current.previewRef.current.executeModeItems;
  let modesInput: unknown;
  let visitsInput: unknown;
  const clone = vi.spyOn(globalThis, "structuredClone");
  act(() => {
    h.result.current.setters.setDayModes((current) => {
      modesInput = current;
      return { ...current, event: { ...current.event, "1日目": "focus" } };
    });
    h.result.current.setters.setExecuteModeItems((current) => {
      visitsInput = current;
      return { ...current, event: { ...current.event, "1日目": [] } };
    });
  });
  expect(modesInput).toBe(beforeModes);
  expect(visitsInput).toBe(beforeVisits);
  expect(
    clone.mock.calls.every(
      ([value]) => value !== beforeModes && value !== beforeVisits,
    ),
  ).toBe(true);
  expect(h.result.current.previewRef.current.executeModeItems.past).toBe(
    beforeVisits.past,
  );
  clone.mockRestore();
  await act(async () => h.result.current.coordinator.enqueue(() => undefined));
  h.unmount();
});

it("skips only the reviewed bulk update's placement review and still reviews the next ordinary edit", async () => {
  const h = harness();
  const imported = Array.from({ length: 500 }, (_, index) => ({
    ...purchase,
    id: `imported-${index}`,
    number: String(index + 1),
  }));
  await act(async () => {
    await h.result.current.commitPatch(
      { eventLists: { event: imported } },
      undefined,
      { confirm: false },
    );
  });
  expect(h.commit).toHaveBeenCalledOnce();
  expect(h.result.current.confirmations).toEqual([]);
  expect(h.durable().eventLists.event).toEqual(imported);
  expect(
    h.durable().eventConsistency.event.days["1日目"].mapless,
  ).toBeDefined();

  act(() => {
    h.result.current.setters.setEventLists((current) => ({
      ...current,
      event: [...current.event, { ...purchase, id: "ordinary", number: "501" }],
    }));
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  expect(h.result.current.confirmations[0].confirmation.title).toBe(
    "所属・配置の変更を確認",
  );
  expect(h.commit).toHaveBeenCalledOnce();
  await act(async () => {
    h.result.current.confirm(h.result.current.confirmations[0].token);
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  await waitFor(() => expect(h.result.current.pendingCount).toBe(0));
  expect(h.durable().eventLists.event).toHaveLength(501);
}, 20_000);

it("retains duplicate-day choices when a reviewed update skips ordinary placement review", async () => {
  const h = harness();
  const dayModes = {
    event: { "1日目": "edit" as const, "1日目 ": "execute" as const },
  };
  h.durable().dayModes = dayModes;
  act(() => {
    h.result.current.hydrationSetters.setDayModes(structuredClone(dayModes));
  });
  let outcome!: Promise<unknown>;
  act(() => {
    outcome = h.result.current
      .commitPatch({ eventLists: { event: [purchase] } }, undefined, {
        confirm: false,
      })
      .catch((error: unknown) => error);
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  expect(h.result.current.confirmations[0].confirmation.title).toContain(
    "保存先を統合",
  );
  expect(
    h.result.current.confirmations[0].confirmation.choices?.length,
  ).toBeGreaterThan(0);
  expect(h.commit).not.toHaveBeenCalled();
  await act(async () => {
    h.result.current.cancel(h.result.current.confirmations[0].token);
    expect(await outcome).toMatchObject({ name: "MutationCancelled" });
  });
  expect(h.durable().eventLists.event).toEqual([]);
});

it("retains same-field conflict review when a reviewed update skips ordinary placement review", async () => {
  const h = harness();
  const durableItems = [{ ...purchase }];
  h.durable().eventLists = { event: durableItems };
  act(() => {
    h.result.current.hydrationSetters.setEventLists({
      event: [{ ...purchase }],
    });
  });
  durableItems[0].title = "保存待ちの変更";
  let pending!: Promise<void>;
  act(() => {
    pending = h.result.current.commitPatch(
      { eventLists: { event: [{ ...purchase, title: "今回の更新" }] } },
      undefined,
      { confirm: false },
    );
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  expect(h.result.current.confirmations[0].confirmation.title).toBe(
    "競合する更新を確認",
  );
  expect(h.commit).not.toHaveBeenCalled();
  await act(async () => {
    h.result.current.confirm(h.result.current.confirmations[0].token);
    await pending;
  });
  expect(h.durable().eventLists.event[0]).toMatchObject({
    title: "今回の更新",
  });
});

it("terminates confirmations and resolvers once while preserving accepted input without resending", async () => {
  const h = harness();
  const reason = Object.assign(new Error("reload"), {
    name: "PersistenceOutcomeUnknownError",
  });
  let confirmation!: Promise<unknown>;
  act(() => {
    confirmation = h.result.current
      .request({
        id: "review",
        events: ["event"],
        plan: (snapshot) => ({
          snapshot,
          confirmation: { title: "hall", details: [], comparison: "hall" },
        }),
      })
      .catch((error: unknown) => error);
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  let release!: () => void;
  h.result.current.handlers.current.drain = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  act(() =>
    h.result.current.setters.setDayModes({ event: { "1日目": "execute" } }),
  );
  await waitFor(() => expect(release).toBeTypeOf("function"));
  const stopHandler = vi.fn();
  h.result.current.handlers.current.stopWrites = stopHandler;
  act(() => {
    h.result.current.stopWrites(reason);
    h.result.current.stopWrites(reason);
  });
  expect(await confirmation).toBe(reason);
  expect(stopHandler).toHaveBeenCalledExactlyOnceWith(reason);
  expect(h.result.current.requiresReload).toBe(true);
  expect(h.result.current.confirmations).toEqual([]);
  expect(h.result.current.pendingCount).toBe(0);
  expect(h.result.current.retryableFailures).toEqual([]);
  expect(h.result.current.values.dayModes.event["1日目"]).toBe("execute");
  const backup = vi.fn(
    async (_changes: unknown, capture: () => PersistenceSnapshot) => {
      expect(capture().dayModes.event["1日目"]).toBe("execute");
      return { blob: new Blob(["backup"]), exportedAt: "now" };
    },
  );
  h.port.createBackupFile = backup;
  release();
  await act(async () => {
    await Promise.resolve();
  });
  await expect(h.result.current.coordinator.readExportSnapshot()).rejects.toBe(
    reason,
  );
  await h.result.current.coordinator.createBackupFile();
  expect(backup).toHaveBeenCalledOnce();
  act(() => h.result.current.retryPending());
  await expect(h.result.current.commitPatch({ dayModes: {} })).rejects.toBe(
    reason,
  );
  expect(h.commit).not.toHaveBeenCalled();
});

it("cancels a pending import during drain exactly once and refuses cancellation after commit begins", async () => {
  const h = harness();
  let drain!: () => void;
  h.result.current.handlers.current.drain = () =>
    new Promise<void>((resolve) => {
      drain = resolve;
    });
  let first!: Promise<unknown>;
  act(() => {
    first = h.result.current
      .request({
        id: "map",
        events: ["event"],
        plan: (snapshot) => ({ snapshot }),
      })
      .catch((error: unknown) => error);
  });
  await waitFor(() => expect(drain).toBeTypeOf("function"));
  expect(h.result.current.getPendingMutationState("map")).toMatchObject({
    requestPending: true,
    canCancel: true,
  });
  act(() => expect(h.result.current.cancelPendingMutation("map")).toBe(true));
  expect(h.result.current.cancelPendingMutation("map")).toBe(false);
  expect(await first).toMatchObject({ name: "MutationCancelled" });
  drain();
  let commit!: () => void;
  h.result.current.handlers.current.drain = async () => {};
  h.commit.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        commit = resolve;
      }),
  );
  let second!: Promise<PersistenceSnapshot>;
  act(() => {
    second = h.result.current.request({
      id: "next",
      events: ["event"],
      plan: (snapshot) => ({ snapshot }),
    });
  });
  await waitFor(() => expect(commit).toBeTypeOf("function"));
  expect(h.result.current.getPendingMutationState("next").canCancel).toBe(
    false,
  );
  expect(h.result.current.cancelPendingMutation("next")).toBe(false);
  await act(async () => {
    commit();
    await second;
  });
  expect(h.result.current.pendingCount).toBe(0);
});

const shoppingItem = (id: string, quantity = 1) => ({
  id,
  circle: "ユーザー登録",
  title: "新刊",
  eventDate: "1日目",
  block: "A",
  number: id,
  price: 500,
  quantity,
  purchaseStatus: "None" as const,
  remarks: "メモ",
  source: "spreadsheet" as const,
  protectionLevel: "none" as const,
});
function hydrateShopping(h: ReturnType<typeof harness>) {
  h.durable().eventLists.event = [
    shoppingItem("1"),
    shoppingItem("2"),
    shoppingItem("3"),
  ];
  h.durable().executeModeItems = { event: { "1日目": [] } };
  h.durable().dayModes = { event: { "1日目": "edit" } };
  act(() => {
    h.result.current.hydrationSetters.setEventLists(
      structuredClone(h.durable().eventLists) as never,
    );
    h.result.current.hydrationSetters.setExecuteModeItems({
      event: { "1日目": [] },
    });
    h.result.current.hydrationSetters.setDayModes({
      event: { "1日目": "edit" },
    });
  });
}
const moveInput = (
  patch: Partial<ShoppingMovePatch> = {},
): ShoppingMovePatch => ({
  baselineItemIds: ["1", "2", "3"],
  baselineExecuteIds: [],
  eventName: "event",
  day: "1日目",
  sourceColumn: "candidate",
  targetColumn: "execute",
  requestedIds: ["1"],
  effectiveIds: ["1"],
  hoverId: "__END_OF_LIST__",
  executeModeItems: { "1日目": ["1"] },
  ...patch,
});
it("accepts all move patches synchronously and uses the one dedicated command without a full read", async () => {
  const dedicated =
    vi.fn<NonNullable<PersistenceCommandPort["commitShoppingMove"]>>();
  const h = harness({ commitShoppingMove: dedicated });
  hydrateShopping(h);
  dedicated.mockImplementation(async (command) => ({
    status: "committed",
    read: {
      snapshot: planShoppingMove(h.durable(), command).snapshot,
      expectedRoots: {},
      consistencyMissing: false,
    },
  }));
  const read = vi.spyOn(h.port, "readApplicationSnapshot");
  let receipt!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
  act(() => {
    receipt = h.result.current.queueShoppingMovePatch(moveInput());
  });
  expect(receipt).toMatchObject({
    status: "accepted",
    moveId: expect.stringContaining(":move:1"),
  });
  expect(h.result.current.raw.executeModeItems.event["1日目"]).toEqual([]);
  await act(async () => {
    await h.result.current.flush();
  });
  expect(dedicated).toHaveBeenCalledOnce();
  expect(h.commit).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(h.result.current.raw.executeModeItems.event["1日目"]).toEqual(["1"]);
});
it("does not allocate or write a same-order move and checks write-stop and scope first", async () => {
  const h = harness();
  hydrateShopping(h);
  const input = moveInput({
    sourceColumn: "candidate",
    targetColumn: "candidate",
    eventListItems: [shoppingItem("1"), shoppingItem("2"), shoppingItem("3")],
    executeModeItems: undefined,
    requestedIds: ["2", "3"],
    effectiveIds: ["2", "3"],
  });
  expect(h.result.current.queueShoppingMovePatch(input)).toEqual({
    status: "noop",
    reason: "same-order",
  });
  expect(h.result.current.isPending()).toBe(false);
  expect(
    h.result.current.queueShoppingMovePatch({ ...input, day: "2日目" }),
  ).toMatchObject({ status: "blocked" });
  act(() => {
    h.result.current.stopWrites(new Error("stopped"));
  });
  expect(h.result.current.queueShoppingMovePatch(input)).toEqual({
    status: "blocked",
    reason: "stopped",
  });
  expect(h.commit).not.toHaveBeenCalled();
});
it("keeps both frozen moves and prior edits when a physical batch uses the generic fallback", async () => {
  const dedicated =
    vi.fn<NonNullable<PersistenceCommandPort["commitShoppingMove"]>>();
  const h = harness({ commitShoppingMove: dedicated });
  hydrateShopping(h);
  let first!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
  let second!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
  act(() => {
    h.result.current.setters.setEventMetadata({
      event: {
        spreadsheetUrl: "",
        spreadsheetSheetName: "最新",
        lastImportDate: "2026-10-21",
      },
    });
    first = h.result.current.queueShoppingMovePatch(moveInput());
    second = h.result.current.queueShoppingMovePatch(
      moveInput({
        requestedIds: ["2"],
        baselineExecuteIds: ["1"],
        effectiveIds: ["2"],
        executeModeItems: { "1日目": ["1", "2"] },
      }),
    );
  });
  expect(first.status).toBe("accepted");
  expect(second.status).toBe("accepted");
  if (first.status !== "accepted" || second.status !== "accepted")
    throw new Error("not accepted");
  expect(second.operationId).toBe(first.operationId);
  expect(second.moveId).toBe(`${first.operationId}:move:2`);
  await act(async () => {
    await h.result.current.flush();
  });
  expect(dedicated).not.toHaveBeenCalled();
  expect(h.commit).toHaveBeenCalledTimes(2);
  expect(h.durable().executeModeItems.event["1日目"]).toEqual(["1", "2"]);
  expect(h.durable().eventMetadata.event).toEqual({
    spreadsheetUrl: "",
    spreadsheetSheetName: "最新",
    lastImportDate: "2026-10-21",
  });
});
it("rejects invalid order atomically and preserves a previously accepted draft", async () => {
  const h = harness();
  hydrateShopping(h);
  act(() => {
    h.result.current.setters.setEventMetadata({
      event: {
        spreadsheetUrl: "",
        spreadsheetSheetName: "最新",
        lastImportDate: "2026-10-21",
      },
    });
    expect(
      h.result.current.queueShoppingMovePatch(
        moveInput({
          eventListItems: [
            shoppingItem("1"),
            shoppingItem("1"),
            shoppingItem("3"),
          ],
        }),
      ),
    ).toMatchObject({ status: "blocked" });
  });
  await act(async () => {
    await h.result.current.flush();
  });
  expect(h.durable().executeModeItems.event["1日目"]).toEqual([]);
  expect(h.durable().eventLists.event).toHaveLength(3);
  expect(h.durable().eventMetadata.event).toEqual({
    spreadsheetUrl: "",
    spreadsheetSheetName: "最新",
    lastImportDate: "2026-10-21",
  });
});
it("uses current item objects when an older move result contains stale quantity and optional fields", async () => {
  const h = harness();
  hydrateShopping(h);
  (
    h.durable().eventLists.event[0] as ReturnType<typeof shoppingItem>
  ).quantity = 9;
  Object.assign(h.durable().eventLists.event[0] as object, {
    customField: { latest: true },
  });
  act(() => {
    h.result.current.hydrationSetters.setEventLists(
      structuredClone(h.durable().eventLists) as never,
    );
    expect(
      h.result.current.queueShoppingMovePatch(
        moveInput({
          sourceColumn: "candidate",
          targetColumn: "candidate",
          executeModeItems: undefined,
          eventListItems: [
            shoppingItem("2"),
            shoppingItem("1"),
            shoppingItem("3"),
          ],
        }),
      ),
    ).toMatchObject({ status: "accepted" });
  });
  await act(async () => {
    await h.result.current.flush();
  });
  expect(h.durable().eventLists.event[1]).toMatchObject({
    id: "1",
    quantity: 9,
    customField: { latest: true },
  });
});

it("submits an accepted quantity edit before a structural move without dropping either", async () => {
  const dedicated =
    vi.fn<NonNullable<PersistenceCommandPort["commitShoppingMove"]>>();
  const h = harness({ commitShoppingMove: dedicated });
  hydrateShopping(h);
  dedicated.mockImplementation(async (command) => {
    const snapshot = planShoppingMove(h.durable(), command).snapshot;
    Object.assign(h.durable(), snapshot);
    return {
      status: "committed",
      read: { snapshot, expectedRoots: {}, consistencyMissing: false },
    };
  });
  act(() => {
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: "1",
      baseline: shoppingItem("1"),
      changes: { quantity: 7 },
    });
    expect(h.result.current.queueShoppingMovePatch(moveInput())).toMatchObject({
      status: "accepted",
    });
  });
  await act(async () => {
    await h.result.current.flush();
  });
  expect(h.commit).toHaveBeenCalledOnce();
  expect(dedicated).toHaveBeenCalledOnce();
  expect(h.result.current.raw.executeModeItems.event["1日目"]).toEqual(["1"]);
  expect(h.result.current.raw.eventLists.event[0]).toMatchObject({
    id: "1",
    quantity: 7,
  });
});
it("does not publish any move patch when preparation throws after a prior accepted draft", async () => {
  const h = harness();
  hydrateShopping(h);
  act(() => {
    h.result.current.setters.setEventMetadata({
      event: {
        spreadsheetUrl: "",
        spreadsheetSheetName: "latest",
        lastImportDate: "2026-10-21",
      },
    });
    const schedule = vi
      .spyOn(globalThis, "queueMicrotask")
      .mockImplementationOnce(() => {
        throw new Error("prepare failed");
      });
    expect(h.result.current.queueShoppingMovePatch(moveInput())).toEqual({
      status: "blocked",
      reason: "prepare failed",
    });
    schedule.mockRestore();
  });
  await act(async () => {
    await h.result.current.flush();
  });
  expect(h.durable().executeModeItems.event["1日目"]).toEqual([]);
  expect(h.durable().eventMetadata.event).toMatchObject({
    spreadsheetSheetName: "latest",
  });
});
it("reprojects later accepted quantity input while a dedicated move acknowledgement is waiting", async () => {
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const dedicated =
    vi.fn<NonNullable<PersistenceCommandPort["commitShoppingMove"]>>();
  const h = harness({ commitShoppingMove: dedicated });
  hydrateShopping(h);
  dedicated.mockImplementation(async (command) => {
    const snapshot = planShoppingMove(h.durable(), command).snapshot;
    await barrier;
    Object.assign(h.durable(), snapshot);
    return {
      status: "committed",
      read: { snapshot, expectedRoots: {}, consistencyMissing: false },
    };
  });
  act(() => {
    h.result.current.queueShoppingMovePatch(moveInput());
  });
  await waitFor(() => expect(dedicated).toHaveBeenCalledOnce());
  act(() => {
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: "1",
      baseline: shoppingItem("1"),
      changes: { quantity: 9 },
    });
  });
  expect(h.result.current.values.eventLists.event[0].quantity).toBe(9);
  await act(async () => {
    release();
    await h.result.current.flush();
  });
  expect(h.result.current.raw.executeModeItems.event["1日目"]).toEqual(["1"]);
  expect(h.result.current.values.eventLists.event[0].quantity).toBe(9);
  expect(h.durable().eventLists.event[0]).toMatchObject({ quantity: 9 });
});

it.each(["same task", "pending save"])(
  "rejects a stale second order without undoing the first accepted move (%s)",
  async (timing) => {
    const h = harness();
    hydrateShopping(h);
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const save = h.commit.getMockImplementation()!;
    if (timing === "pending save")
      h.commit.mockImplementationOnce(async (snapshot) => {
        await barrier;
        await save(snapshot);
      });
    const first = moveInput({
      sourceColumn: "candidate",
      targetColumn: "candidate",
      executeModeItems: undefined,
      eventListItems: [shoppingItem("2"), shoppingItem("3"), shoppingItem("1")],
    });
    act(() => {
      expect(h.result.current.queueShoppingMovePatch(first)).toMatchObject({
        status: "accepted",
      });
    });
    if (timing === "pending save")
      await waitFor(() => expect(h.commit).toHaveBeenCalledOnce());
    act(() => {
      expect(
        h.result.current.queueShoppingMovePatch(
          moveInput({
            sourceColumn: "candidate",
            targetColumn: "candidate",
            executeModeItems: undefined,
            requestedIds: ["2"],
            effectiveIds: ["2"],
            eventListItems: [
              shoppingItem("1"),
              shoppingItem("3"),
              shoppingItem("2"),
            ],
          }),
        ),
      ).toMatchObject({ status: "blocked" });
    });
    await act(async () => {
      release();
      await h.result.current.flush();
    });
    expect(
      h.durable().eventLists.event.map((item) => (item as { id: string }).id),
    ).toEqual(["2", "3", "1"]);
    expect(h.commit).toHaveBeenCalledOnce();
  },
);

it("aborts only the changed placement in a shared save and retains another move and a later edit", async () => {
  const h = harness();
  hydrateShopping(h);
  const firstItem = shoppingItem("1");
  const secondItem = {
    ...shoppingItem("2"),
    priorityLevel: "highest" as const,
  };
  const anchor = shoppingItem("3");
  const upperAnchor = {
    ...shoppingItem("4"),
    priorityLevel: "highest" as const,
  };
  h.durable().eventLists.event = [firstItem, secondItem, anchor, upperAnchor];
  h.durable().executeModeItems.event["1日目"] = ["4", "3"];
  act(() => {
    h.result.current.hydrationSetters.setEventLists(
      structuredClone(h.durable().eventLists) as never,
    );
    h.result.current.hydrationSetters.setExecuteModeItems(
      structuredClone(h.durable().executeModeItems),
    );
  });
  let first!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
  let second!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
  act(() => {
    first = h.result.current.queueShoppingMovePatch(
      moveInput({
        baselineItemIds: ["1", "2", "3", "4"],
        baselineExecuteIds: ["4", "3"],
        executeModeItems: { "1日目": ["4", "3", "1"] },
      }),
    );
    second = h.result.current.queueShoppingMovePatch(
      moveInput({
        baselineItemIds: ["1", "2", "3", "4"],
        baselineExecuteIds: ["4", "3", "1"],
        requestedIds: ["2"],
        effectiveIds: ["2"],
        hoverId: "4",
        executeModeItems: { "1日目": ["2", "4", "3", "1"] },
      }),
    );
    // A preceding operation changes the first move's placement before this batch plans.
    Object.assign(h.durable().eventLists.event[0] as object, {
      priorityLevel: "priority",
    });
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: "3",
      baseline: anchor,
      changes: { remarks: "その後の入力" },
    });
  });
  expect(first.status).toBe("accepted");
  expect(second.status).toBe("accepted");
  if (first.status !== "accepted" || second.status !== "accepted")
    throw new Error("not accepted");
  expect(first.operationId).toBe(second.operationId);
  await act(async () => {
    await h.result.current.flush();
  });
  await expect(first.completion).resolves.toMatchObject({ status: "aborted" });
  await expect(second.completion).resolves.toEqual({ status: "committed" });
  expect(h.durable().executeModeItems.event["1日目"]).toEqual(["2", "4", "3"]);
  expect(
    h
      .durable()
      .eventLists.event.find((entry) => (entry as typeof anchor).id === "3"),
  ).toMatchObject({ remarks: "その後の入力" });
  expect(h.result.current.confirmations).toEqual([]);
  expect(h.result.current.retryableFailures).toEqual([]);
});

it("ends an obsolete placement with no write or retry while preserving the items", async () => {
  const h = harness();
  hydrateShopping(h);
  let receipt!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
  act(() => {
    receipt = h.result.current.queueShoppingMovePatch(moveInput());
    Object.assign(h.durable().eventLists.event[0] as object, {
      priorityLevel: "highest",
    });
  });
  await act(async () => {
    await h.result.current.flush();
  });
  if (receipt.status !== "accepted") throw new Error("not accepted");
  await expect(receipt.completion).resolves.toMatchObject({
    status: "aborted",
    reason: expect.stringContaining("中止"),
  });
  expect(h.commit).not.toHaveBeenCalled();
  expect(h.durable().eventLists.event).toHaveLength(3);
  expect(h.durable().executeModeItems.event["1日目"]).toEqual([]);
  expect(h.result.current.confirmations).toEqual([]);
  expect(h.result.current.retryableFailures).toEqual([]);
});

it("accepts a quantity edit then move using the same resolved hall context as durable validation", async () => {
  const h = harness();
  hydrateShopping(h);
  h.durable().hallDefinitions = {
    event: {
      "__mapless__:1日目": [
        { id: "east", name: "東館", blockNames: ["A"], vertices: [] },
      ],
    },
  };
  act(() =>
    h.result.current.hydrationSetters.setHallDefinitions(
      structuredClone(h.durable().hallDefinitions) as never,
    ),
  );
  let receipt!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
  act(() => {
    h.result.current.updateItemFields({
      eventName: "event",
      itemId: "1",
      baseline: shoppingItem("1"),
      changes: { quantity: 7 },
    });
    receipt = h.result.current.queueShoppingMovePatch(moveInput());
  });
  expect(receipt.status).toBe("accepted");
  await act(async () => {
    await h.result.current.flush();
  });
  if (receipt.status !== "accepted") throw new Error("not accepted");
  await expect(receipt.completion).resolves.toEqual({ status: "committed" });
  expect(h.durable().executeModeItems.event["1日目"]).toEqual(["1"]);
  expect(h.durable().eventLists.event[0]).toMatchObject({ quantity: 7 });
});

function knownInitialModeReview(h: ReturnType<typeof harness>) {
  hydrateShopping(h);
  Object.assign(h.durable().eventLists.event[0] as object, { number: "01a" });
  Object.assign(h.durable().eventLists.event[1] as object, { number: "01a2" });
  h.durable().executeModeItems.event["1日目"] = ["1", "2"];
  h.durable().dayModes.event[" 1日目 "] = "execute";
  act(() => {
    h.result.current.hydrationSetters.setEventLists(
      structuredClone(h.durable().eventLists) as never,
    );
    h.result.current.hydrationSetters.setExecuteModeItems(
      structuredClone(h.durable().executeModeItems),
    );
    h.result.current.hydrationSetters.setDayModes(
      structuredClone(h.durable().dayModes) as never,
    );
  });
  return h.result.current.queueShoppingMovePatch(
    moveInput({
      sourceColumn: "execute",
      targetColumn: "execute",
      requestedIds: ["2"],
      effectiveIds: ["2"],
      hoverId: "1",
      reorderWithinVisit: true,
      baselineExecuteIds: ["1", "2"],
      executeModeItems: { "1日目": ["2", "1"] },
    }),
  );
}

it.each(["cancel", "confirm"] as const)(
  "keeps the initially known duplicate-day review on the frozen save queue: %s",
  async (outcome) => {
    const h = harness();
    let receipt!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
    act(() => {
      receipt = knownInitialModeReview(h);
    });
    expect(receipt.status).toBe("accepted");
    await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.result.current.confirmations[0].confirmation.title).toContain(
      "1日目 の保存先を統合",
    );
    if (outcome === "cancel") {
      act(() =>
        h.result.current.cancel(h.result.current.confirmations[0].token),
      );
    } else {
      const destination =
        h.result.current.confirmations[0].confirmation.choices!.find(
          (choice) => choice.label === "統合先の日付表記",
        )!;
      // Every choice renews the confirmation token, and confirm() refuses an
      // older one. Wait for the renewed token as well as the value: the mode is
      // already "execute" before it is chosen, so the value alone does not show
      // that the choice has landed.
      const destinationToken = h.result.current.confirmations[0].token;
      act(() =>
        h.result.current.choose(destinationToken, destination.id, " 1日目 "),
      );
      await waitFor(() => {
        expect(h.result.current.confirmations[0].token).not.toBe(
          destinationToken,
        );
        expect(
          h.result.current.confirmations[0].confirmation.choices!.find(
            (choice) => choice.id === destination.id,
          )?.value,
        ).toBe(" 1日目 ");
      });
      const mode = h.result.current.confirmations[0].confirmation.choices!.find(
        (choice) => choice.label === "統合後の表示モード",
      )!;
      const modeToken = h.result.current.confirmations[0].token;
      act(() => h.result.current.choose(modeToken, mode.id, "execute"));
      await waitFor(() => {
        expect(h.result.current.confirmations[0].token).not.toBe(modeToken);
        expect(
          h.result.current.confirmations[0].confirmation.choices!.find(
            (choice) => choice.id === mode.id,
          )?.value,
        ).toBe("execute");
      });
      await act(async () => {
        h.result.current.confirm(h.result.current.confirmations[0].token);
        await h.result.current.flush();
      });
    }
    if (receipt.status !== "accepted") throw new Error("not accepted");
    await expect(receipt.completion).resolves.toEqual({
      status: outcome === "confirm" ? "committed" : "cancelled",
    });
    if (outcome === "cancel") {
      expect(h.commit).not.toHaveBeenCalled();
      expect(h.durable().executeModeItems.event["1日目"]).toEqual(["1", "2"]);
    } else {
      expect(h.durable().executeModeItems.event[" 1日目 "]).toEqual(["2", "1"]);
      expect(h.durable().dayModes.event).toEqual({ " 1日目 ": "execute" });
    }
  },
);

it("terminates a known review if placement changes while it is awaiting confirmation", async () => {
  const h = harness();
  let receipt!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
  act(() => {
    receipt = knownInitialModeReview(h);
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  Object.assign(h.durable().eventLists.event[1] as object, {
    priorityLevel: "highest",
  });
  await act(async () => {
    h.result.current.confirm(h.result.current.confirmations[0].token);
    await h.result.current.flush();
  });
  if (receipt.status !== "accepted") throw new Error("not accepted");
  await expect(receipt.completion).resolves.toMatchObject({
    status: "aborted",
    reason: expect.stringContaining("移動を中止"),
  });
  expect(h.result.current.confirmations).toEqual([]);
  expect(h.result.current.retryableFailures).toEqual([]);
  expect(h.result.current.failure).toBeNull();
  expect(h.commit).not.toHaveBeenCalled();
  expect(h.durable().executeModeItems.event["1日目"]).toEqual(["1", "2"]);
});

it.each(["retry", "discard"] as const)(
  "leaves a failed move receipt pending until the user chooses %s",
  async (outcome) => {
    const h = harness();
    hydrateShopping(h);
    h.commit.mockRejectedValueOnce(new DOMException("保存中断", "AbortError"));
    const before = structuredClone(h.durable());
    let receipt!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
    act(() => {
      receipt = h.result.current.queueShoppingMovePatch(moveInput());
    });
    if (receipt.status !== "accepted") throw new Error("not accepted");
    const settled = vi.fn();
    void receipt.completion!.then(settled);
    await waitFor(() =>
      expect(h.result.current.retryableFailures).toHaveLength(1),
    );
    expect(settled).not.toHaveBeenCalled();
    expect(h.commit).toHaveBeenCalledOnce();
    expect(h.durable()).toEqual(before);
    if (outcome === "retry") {
      await act(async () => {
        h.result.current.retryPending();
        await h.result.current.flush();
      });
    } else {
      act(() => h.result.current.discardPending());
    }
    await expect(receipt.completion).resolves.toEqual({
      status: outcome === "retry" ? "committed" : "cancelled",
    });
    expect(h.commit).toHaveBeenCalledTimes(outcome === "retry" ? 2 : 1);
    expect(h.durable().executeModeItems.event["1日目"]).toEqual(
      outcome === "retry" ? ["1"] : [],
    );
    expect(h.durable().eventLists).toEqual(before.eventLists);
    expect(h.result.current.retryableFailures).toEqual([]);
    expect(h.result.current.confirmations).toEqual([]);
    expect(h.result.current.pendingCount).toBe(0);
  },
);

it("reports an expired renewed review without claiming placement changed", async () => {
  const h = harness();
  let receipt!: ReturnType<typeof h.result.current.queueShoppingMovePatch>;
  act(() => {
    receipt = knownInitialModeReview(h);
  });
  await waitFor(() => expect(h.result.current.confirmations).toHaveLength(1));
  const previous = h.result.current.confirmations[0];
  const destination = previous.confirmation.choices!.find(
    (choice) => choice.label === "統合先の日付表記",
  )!;
  act(() => h.result.current.choose(previous.token, destination.id, " 1日目 "));
  await waitFor(() =>
    expect(h.result.current.confirmations[0].token).not.toBe(previous.token),
  );
  await act(async () => {
    h.result.current.confirm(previous.token);
    await h.result.current.coordinator.enqueue(() => undefined);
  });
  if (receipt.status !== "accepted") throw new Error("not accepted");
  await expect(receipt.completion).resolves.toEqual({
    status: "aborted",
    reason:
      "確認が無効になったため移動を中止しました。現在の内容を確認してやり直してください。",
  });
  expect(h.commit).not.toHaveBeenCalled();
  expect(h.durable().executeModeItems.event["1日目"]).toEqual(["1", "2"]);
  expect(h.result.current.confirmations).toEqual([]);
  expect(h.result.current.retryableFailures).toEqual([]);
  expect(h.result.current.failure).toBeNull();
  h.result.current.coordinator.discard(receipt.operationId);
});

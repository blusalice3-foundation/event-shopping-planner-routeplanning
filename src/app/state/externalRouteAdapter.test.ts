import { describe, expect, it, vi } from "vitest";
import type { MutationPlan } from "../commands/applicationMutationCoordinator";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import { createEventConsistency } from "../../types/consistency";
import type { ShoppingItem } from "../../types/item";
import { createExternalRoutePort } from "./externalRouteAdapter";

const DAY = "1日目";
const item = (id: string, patch: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  circle: id,
  title: "ユーザー登録",
  eventDate: DAY,
  block: "A",
  number: id,
  price: 100,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "",
  ...patch,
});
const snapshot = (execute: string[] = ["1"]): PersistenceSnapshot => ({
  eventLists: { event: [item("1"), item("2"), item("3")] },
  eventMetadata: {},
  executeModeItems: { event: { [DAY]: execute } },
  dayModes: { event: { [DAY]: "edit" } },
  mapData: {},
  mapRotationSettings: {},
  mapViewportSettings: {},
  routeSettings: {},
  hallRouteSettings: {},
  hallDefinitions: {},
  eventConsistency: { event: createEventConsistency() },
});

type Plan = (snapshot: PersistenceSnapshot) => MutationPlan;
/** A queue that runs each plan on the state it holds, as the app's does. */
const queue = (initial: PersistenceSnapshot = snapshot()) => {
  let saved = initial;
  const commits: PersistenceSnapshot[] = [];
  const requestExternal = vi.fn(
    async (events: readonly string[], plan: Plan): Promise<void> => {
      void events;
      const planned = plan(structuredClone(saved));
      if (planned.skipCommit) return;
      saved = planned.snapshot;
      commits.push(saved);
    },
  );
  return { requestExternal, commits, saved: () => saved };
};

describe("createExternalRoutePort: items of the execute list by their IDs", () => {
  it("asks the queue for the event, and answers what became of each change", async () => {
    const q = queue();
    const port = createExternalRoutePort(q.requestExternal);
    const outcomes = await port.changeRouteItems("event", DAY, [
      { kind: "add", itemId: "2" },
      { kind: "add", itemId: "1" },
      { kind: "add", itemId: "gone" },
      { kind: "remove", itemId: "3" },
    ]);
    expect(outcomes).toEqual(["moved", "unchanged", "refused", "unchanged"]);
    expect(q.requestExternal).toHaveBeenCalledOnce();
    expect(q.requestExternal.mock.calls[0][0]).toEqual(["event"]);
    expect(q.commits).toHaveLength(1);
    expect(q.saved().executeModeItems.event[DAY]).toEqual(["1", "2"]);
  });

  it("commits nothing when no change moves an item", async () => {
    const q = queue();
    const port = createExternalRoutePort(q.requestExternal);
    expect(
      await port.changeRouteItems("event", DAY, [
        { kind: "add", itemId: "1" },
        { kind: "remove", itemId: "2" },
      ]),
    ).toEqual(["unchanged", "unchanged"]);
    expect(q.commits).toEqual([]);
  });

  it("works each change out from the state the queue holds at that moment", async () => {
    const q = queue();
    const port = createExternalRoutePort(q.requestExternal);
    await port.changeRouteItems("event", DAY, [{ kind: "add", itemId: "2" }]);
    // The second request sees what the first one saved.
    expect(
      await port.changeRouteItems("event", DAY, [
        { kind: "add", itemId: "2" },
        { kind: "remove", itemId: "1" },
      ]),
    ).toEqual(["unchanged", "moved"]);
    expect(q.saved().executeModeItems.event[DAY]).toEqual(["2"]);
  });

  it("answers what the last run of the plan found, when the queue plans again", async () => {
    let saved = snapshot(["1"]);
    const port = createExternalRoutePort(async (_events, plan) => {
      // Planned once, then again on newer data (a retry after a conflict).
      plan(structuredClone(saved));
      saved = snapshot(["1", "2"]);
      plan(structuredClone(saved));
    });
    expect(
      await port.changeRouteItems("event", DAY, [{ kind: "add", itemId: "2" }]),
    ).toEqual(["unchanged"]);
  });

  it("rejects when the change could not be saved", async () => {
    const fault = new Error("エラーが発生しました");
    const port = createExternalRoutePort(async (_events, plan) => {
      plan(snapshot());
      throw fault;
    });
    await expect(
      port.changeRouteItems("event", DAY, [{ kind: "add", itemId: "2" }]),
    ).rejects.toBe(fault);
  });

  it("refuses the changes of an event the device does not have", async () => {
    const q = queue();
    const port = createExternalRoutePort(q.requestExternal);
    expect(
      await port.changeRouteItems("missing", DAY, [
        { kind: "add", itemId: "2" },
      ]),
    ).toEqual(["refused"]);
    expect(q.commits).toEqual([]);
  });
});

describe("createExternalRoutePort: whether the user is operating", () => {
  it("hands on the answer of the screen at that moment", () => {
    let operating = false;
    const port = createExternalRoutePort(
      queue().requestExternal,
      () => operating,
    );
    expect(port.userIsOperating()).toBe(false);
    operating = true;
    expect(port.userIsOperating()).toBe(true);
  });

  it("answers no where no screen tells", () => {
    expect(
      createExternalRoutePort(queue().requestExternal).userIsOperating(),
    ).toBe(false);
  });
});

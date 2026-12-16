import { describe, expect, it, vi } from "vitest";
import type { MutationPlan } from "../commands/applicationMutationCoordinator";
import type {
  ExternalEventMapSource,
  ExternalMapLayoutChanges,
} from "../ports/ExternalMapLayoutPort";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import { planExternalMapLayout } from "../../features/consistency/domain/externalMapLayout";
import {
  createDayConsistency,
  createEventConsistency,
  createVisitContext,
} from "../../types/consistency";
import type { ShoppingItem } from "../../types/item";
import type { DayMapData, HallDefinition } from "../../types/map";
import { createExternalMapLayoutPort } from "./externalMapLayoutAdapter";

const MAP = "1日目マップ";
const item = (id: string): ShoppingItem => ({
  id,
  circle: id,
  title: "ユーザー登録",
  eventDate: "1日目",
  block: "A",
  number: id,
  price: 100,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "",
});
const dayMap = (value: string): DayMapData => ({
  maxRow: 1,
  maxCol: 1,
  blocks: [],
  mergedCells: [],
  cells: [
    {
      row: 1,
      col: 1,
      value,
      backgroundColor: null,
      borders: { top: null, right: null, bottom: null, left: null },
    },
  ],
});
const EAST: HallDefinition = {
  id: "east",
  name: "東",
  vertices: [],
  blockNames: ["A"],
};
const snapshot = (): PersistenceSnapshot => ({
  eventLists: { event: [item("1")] },
  eventMetadata: {},
  executeModeItems: { event: { "1日目": ["1"] } },
  dayModes: { event: { "1日目": "edit" } },
  mapData: { event: { [MAP]: dayMap("A") } },
  mapRotationSettings: {},
  mapViewportSettings: {},
  routeSettings: {},
  hallRouteSettings: {},
  hallDefinitions: { event: { [MAP]: [EAST] } },
  eventConsistency: {
    event: {
      ...createEventConsistency(),
      days: {
        "1日目": {
          ...createDayConsistency(),
          selectedMapKey: MAP,
          maps: { [MAP]: createVisitContext() },
        },
      },
    },
  },
});

type Plan = (snapshot: PersistenceSnapshot) => MutationPlan;
/** A queue that keeps the plan it was asked to run. */
const queue = () => {
  const requestExternal = vi.fn((events: readonly string[], plan: Plan) => {
    void events;
    void plan;
    return Promise.resolve();
  });
  return {
    requestExternal,
    plan: (): Plan => requestExternal.mock.calls[0][1],
  };
};
const changes: ExternalMapLayoutChanges = {
  maps: [
    {
      mapKey: MAP,
      data: null,
      halls: [EAST, { id: "west", name: "西", vertices: [], blockNames: [] }],
    },
  ],
  days: null,
};

describe("createExternalMapLayoutPort", () => {
  it("reads the maps of an event through the saved state at that moment", () => {
    let saved = snapshot();
    const readSaved = vi.fn(() => saved);
    const port = createExternalMapLayoutPort(
      readSaved,
      queue().requestExternal,
    );

    const first = port.readEventMaps("event");
    expect(first?.items).toBe(saved.eventLists.event);
    expect(first?.maps).toBe(saved.mapData.event);
    expect(first?.hallDefinitions).toBe(saved.hallDefinitions.event);
    expect(first?.consistency).toBe(saved.eventConsistency.event);
    expect(first?.executeModeItems).toBe(saved.executeModeItems.event);
    expect(port.readEventMaps("missing")).toBeNull();

    // Not cached: the next read sees the next saved state.
    saved = snapshot();
    expect(port.readEventMaps("event")?.maps).toBe(saved.mapData.event);
    expect(readSaved).toHaveBeenCalledTimes(3);
  });

  it("asks the queue for a change of that event only, and resolves with it", async () => {
    const { requestExternal } = queue();
    const port = createExternalMapLayoutPort(snapshot, requestExternal);
    const compute = vi.fn(() => changes);

    await expect(
      port.applyMapLayout("event", compute),
    ).resolves.toBeUndefined();
    expect(requestExternal).toHaveBeenCalledTimes(1);
    expect(requestExternal.mock.calls[0][0]).toEqual(["event"]);
    // Nothing is computed until the queue runs the plan.
    expect(compute).not.toHaveBeenCalled();
  });

  it("rejects when the queue could not save the change", async () => {
    const failure = new Error("保存できませんでした");
    const port = createExternalMapLayoutPort(snapshot, () =>
      Promise.reject(failure),
    );
    await expect(port.applyMapLayout("event", () => changes)).rejects.toBe(
      failure,
    );
  });

  it("computes from the event as the plan receives it, and returns the plan of the layout", () => {
    const { requestExternal, plan } = queue();
    const readSaved = vi.fn(snapshot);
    const port = createExternalMapLayoutPort(readSaved, requestExternal);
    const compute = vi.fn((current: ExternalEventMapSource) => {
      void current;
      return changes;
    });
    void port.applyMapLayout("event", compute);

    const given = snapshot();
    const result = plan()(given);
    expect(readSaved).not.toHaveBeenCalled();
    expect(compute).toHaveBeenCalledTimes(1);
    const current = compute.mock.calls[0][0];
    expect(current.items).toBe(given.eventLists.event);
    expect(current.maps).toBe(given.mapData.event);
    expect(current.hallDefinitions).toBe(given.hallDefinitions.event);
    expect(current.consistency).toBe(given.eventConsistency.event);
    expect(current.executeModeItems).toBe(given.executeModeItems.event);

    expect(result).toEqual(planExternalMapLayout(snapshot(), "event", changes));
    expect(result.skipCommit).toBeUndefined();
    expect(result.snapshot.hallDefinitions.event[MAP]).toEqual(
      changes.maps[0].halls,
    );

    // The queue may run the plan again: it is computed again each time.
    plan()(snapshot());
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("commits nothing when there is nothing to change", () => {
    const { requestExternal, plan } = queue();
    const port = createExternalMapLayoutPort(snapshot, requestExternal);
    void port.applyMapLayout("event", () => null);

    const given = snapshot();
    const before = structuredClone(given);
    const result = plan()(given);
    expect(result).toEqual({ snapshot: given, skipCommit: true });
    expect(result.snapshot).toBe(given);
    expect(given).toEqual(before);
  });

  it("commits nothing, and computes nothing, when the event is gone", () => {
    const { requestExternal, plan } = queue();
    const port = createExternalMapLayoutPort(snapshot, requestExternal);
    const compute = vi.fn(() => changes);
    void port.applyMapLayout("event", compute);

    const given = snapshot();
    given.eventLists = {};
    const result = plan()(given);
    expect(compute).not.toHaveBeenCalled();
    expect(result).toEqual({ snapshot: given, skipCommit: true });
    expect(result.snapshot).toBe(given);
  });
});

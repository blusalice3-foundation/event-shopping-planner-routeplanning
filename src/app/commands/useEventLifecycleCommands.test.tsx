import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import { createEventConsistency } from "../../types/consistency";
// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { EventLifecycleCommandPorts } from "./useEventLifecycleCommands";
import { useEventLifecycleCommands } from "./useEventLifecycleCommands";

const eventItem = {
  id: "item-1",
  circle: "A",
  eventDate: "1日目",
  block: "A",
  number: "01",
  title: "",
  price: null,
  purchaseStatus: "None" as const,
  quantity: 1,
  remarks: "",
};

const createPorts = (
  overrides: Partial<EventLifecycleCommandPorts> = {},
): EventLifecycleCommandPorts => {
  const ports: EventLifecycleCommandPorts = {
    requestMutation: vi.fn(async (intent) => {
      const snapshot = Object.fromEntries(
        [
          "eventLists",
          "eventMetadata",
          "executeModeItems",
          "dayModes",
          "mapData",
          "mapRotationSettings",
          "routeSettings",
          "hallDefinitions",
          "hallRouteSettings",
          "mapViewportSettings",
        ].map((key) => [key, ports[key as keyof EventLifecycleCommandPorts]]),
      ) as unknown as PersistenceSnapshot;
      snapshot.eventConsistency = Object.fromEntries(
        Object.keys(ports.eventLists).map((name) => [
          name,
          createEventConsistency(),
        ]),
      );
      return (await intent.plan(structuredClone(snapshot))).snapshot;
    }),
    persistenceCommands: {
      deleteEventAtomically: vi.fn(async () => undefined),
      renameEventAtomically: vi.fn(async () => undefined),
    },
    flushPendingSave: vi.fn(async () => undefined),
    runExclusiveRestore: vi.fn(async (_values, restore) => restore()),
    activeEventName: "イベントA",
    eventToRename: "イベントA",
    eventLists: { イベントA: [eventItem] },
    eventMetadata: {
      イベントA: {
        spreadsheetUrl: "",
        spreadsheetSheetName: "",
        lastImportDate: "2026-08-09T00:00:00.000Z",
      },
    },
    executeModeItems: { イベントA: {} },
    dayModes: { イベントA: {} },
    mapData: { イベントA: {} },
    mapRotationSettings: { イベントA: {} },
    routeSettings: { イベントA: {} },
    hallDefinitions: { イベントA: {} },
    hallRouteSettings: { イベントA: {} },
    mapViewportSettings: { イベントA: {} },
    navigation: {
      showEventList: vi.fn(),
      showImport: vi.fn(),
      openEvent: vi.fn(),
      changeDay: vi.fn(),
      showEventSurface: vi.fn(),
      toggleEventSurface: vi.fn(),
      renameActiveEvent: vi.fn(),
      removeEvent: vi.fn(),
    },
    notify: vi.fn(),
    clearSelection: vi.fn(),
    setSelectedBlockFilters: vi.fn(),
    closeEventUpdateForEvent: vi.fn(),
    setEventLists: vi.fn(),
    setEventMetadata: vi.fn(),
    updateExecuteModeItems: vi.fn((update) => update({})),
    setDayModes: vi.fn(),
    setMapData: vi.fn(),
    setMapRotationSettings: vi.fn(),
    setRouteSettings: vi.fn(),
    setHallDefinitions: vi.fn(),
    setHallRouteSettings: vi.fn(),
    setMapViewportSettings: vi.fn(),
    setFocusModeSessions: vi.fn(),
    openRename: vi.fn(),
    confirmEventOverlay: vi.fn(),
    ...overrides,
  };
  return ports;
};

describe("useEventLifecycleCommands", () => {
  it("opens the first valid day and resets list selection", () => {
    const ports = createPorts();
    const { result } = renderHook(() => useEventLifecycleCommands(ports));
    act(() => result.current.selectEvent("イベントA"));
    expect(ports.navigation.openEvent).toHaveBeenCalledWith(
      "イベントA",
      "1日目",
    );
    expect(ports.clearSelection).toHaveBeenCalledOnce();
  });
  it("submits deletion through the shared queue and navigates only after commit", async () => {
    const ports = createPorts();
    const { result } = renderHook(() => useEventLifecycleCommands(ports));
    await act(() => result.current.deleteEvent("イベントA"));
    expect(ports.requestMutation).toHaveBeenCalledOnce();
    const saved = await vi.mocked(ports.requestMutation).mock.results[0].value;
    expect(saved.eventLists).toEqual({});
    expect(saved.eventConsistency).toEqual({});
    expect(ports.setEventLists).not.toHaveBeenCalled();
    expect(
      ports.persistenceCommands.deleteEventAtomically,
    ).not.toHaveBeenCalled();
    expect(ports.navigation.removeEvent).toHaveBeenCalledWith("イベントA");
  });
  // 監査 2026-12-27（2回目）の3番：削除は、削除するイベントを名指しして頼む
  // （共有が続いているイベントは、保存の前に断られる）。
  it("names the deleted event, and leaves the screen alone when the delete is refused", async () => {
    const ports = createPorts();
    const { result } = renderHook(() => useEventLifecycleCommands(ports));
    await act(() => result.current.deleteEvent("イベントA"));
    expect(vi.mocked(ports.requestMutation).mock.calls[0][0]).toMatchObject({
      events: ["イベントA"],
      deletesEvents: ["イベントA"],
    });

    const refusal = new Error("共有中のため、削除できません。");
    refusal.name = "MutationCancelled";
    const refused = createPorts({
      requestMutation: vi.fn(async () => {
        throw refusal;
      }),
    });
    const second = renderHook(() => useEventLifecycleCommands(refused));
    await act(() => second.result.current.deleteEvent("イベントA"));
    // 理由は、断った側が示す。ここでは、失敗の通知を重ねない。
    expect(refused.notify).not.toHaveBeenCalled();
    expect(refused.navigation.removeEvent).not.toHaveBeenCalled();
    expect(refused.closeEventUpdateForEvent).not.toHaveBeenCalled();
  });
  it("renames all settings in the shared snapshot without a second UI write", async () => {
    const ports = createPorts();
    const { result } = renderHook(() => useEventLifecycleCommands(ports));
    await act(() => result.current.confirmRename("イベントB"));
    const saved = await vi.mocked(ports.requestMutation).mock.results[0].value;
    expect(saved.eventLists).toEqual({ イベントB: [eventItem] });
    expect(saved.eventConsistency).toEqual({
      イベントB: createEventConsistency(),
    });
    expect(ports.setEventLists).not.toHaveBeenCalled();
    expect(ports.navigation.renameActiveEvent).toHaveBeenCalledWith(
      "イベントA",
      "イベントB",
    );
    expect(ports.closeEventUpdateForEvent).toHaveBeenCalledWith("イベントA");
  });
  it("plans against current queue state, retaining unrelated event changes", async () => {
    const ports = createPorts();
    const { result } = renderHook(() => useEventLifecycleCommands(ports));
    ports.eventLists["更新された別イベント"] = [
      { ...eventItem, remarks: "最新メモ" },
    ];
    await act(() => result.current.deleteEvent("イベントA"));
    const saved = await vi.mocked(ports.requestMutation).mock.results[0].value;
    expect(saved.eventLists["更新された別イベント"]).toEqual([
      { ...eventItem, remarks: "最新メモ" },
    ]);
  });
  it.each(["delete", "rename"] as const)(
    "keeps the screen and operation context on %s failure",
    async (operation) => {
      const ports = createPorts({
        requestMutation: vi.fn(async () => {
          throw new Error("transaction failed");
        }),
      });
      const { result } = renderHook(() => useEventLifecycleCommands(ports));
      await act(async () => {
        if (operation === "delete")
          await result.current.deleteEvent("イベントA");
        else await result.current.confirmRename("イベントB");
      });
      expect(ports.navigation.removeEvent).not.toHaveBeenCalled();
      expect(ports.navigation.renameActiveEvent).not.toHaveBeenCalled();
      expect(ports.closeEventUpdateForEvent).not.toHaveBeenCalled();
      expect(ports.setFocusModeSessions).not.toHaveBeenCalled();
      expect(ports.notify).toHaveBeenCalled();
    },
  );
});

it("opens a truly empty event for adding items without changing retained day or map settings", () => {
  const ports = createPorts({
    eventLists: { イベントA: [] },
    dayModes: { イベントA: { "2日目": "execute" } },
    executeModeItems: { イベントA: { "2日目": [] } },
    mapData: {
      イベントA: {
        "2日目マップ": {
          cells: [],
          mergedCells: [],
          blocks: [],
          maxRow: 6,
          maxCol: 6,
        },
      },
    },
    hallDefinitions: {
      イベントA: {
        "2日目マップ": [{ id: "hall", name: "残す会場", vertices: [] }],
      },
    },
    mapRotationSettings: {
      イベントA: {
        "2日目": { initialAngle: 0, mapTabAngle: 90, focusModeAngle: 0 },
      },
    },
  });
  const before = structuredClone({
    eventLists: ports.eventLists,
    dayModes: ports.dayModes,
    executeModeItems: ports.executeModeItems,
    mapRotationSettings: ports.mapRotationSettings,
    mapData: ports.mapData,
    routeSettings: ports.routeSettings,
    hallDefinitions: ports.hallDefinitions,
    hallRouteSettings: ports.hallRouteSettings,
    mapViewportSettings: ports.mapViewportSettings,
  });
  const { result } = renderHook(() => useEventLifecycleCommands(ports));
  act(() => result.current.selectEvent("イベントA"));
  expect(ports.navigation.showImport).toHaveBeenCalledWith("イベントA");
  expect(ports.navigation.openEvent).not.toHaveBeenCalled();
  expect(ports.clearSelection).toHaveBeenCalledOnce();
  expect(ports.setSelectedBlockFilters).toHaveBeenCalledWith(new Set());
  expect(ports.notify).not.toHaveBeenCalled();
  expect(ports.requestMutation).not.toHaveBeenCalled();
  for (const key of Object.keys(before) as Array<keyof typeof before>) {
    expect(ports[key]).toEqual(before[key]);
  }
  expect(ports.setDayModes).not.toHaveBeenCalled();
  expect(ports.setMapData).not.toHaveBeenCalled();
});

it.each(["missing", "constructor", "invalid-day"])(
  "does not open the addition screen for %s",
  (kind) => {
    const ports = createPorts({
      eventLists: { イベントA: [{ ...eventItem, eventDate: "　 " }] },
    });
    const { result } = renderHook(() => useEventLifecycleCommands(ports));
    act(() =>
      result.current.selectEvent(kind === "invalid-day" ? "イベントA" : kind),
    );
    expect(ports.navigation.showImport).not.toHaveBeenCalled();
    expect(ports.navigation.openEvent).not.toHaveBeenCalled();
    expect(ports.notify).toHaveBeenCalledWith(
      "参加日がないため処理を停止しました。",
    );
    expect(ports.clearSelection).not.toHaveBeenCalled();
    expect(ports.setSelectedBlockFilters).not.toHaveBeenCalled();
  },
);

// 16番：イベントを開いたときも、日付の切替と同じ画面状態の初期化を行う。
it.each(["day", "empty"] as const)(
  "resets the day view state when opening an event (%s)",
  (kind) => {
    const resetViewState = vi.fn();
    const ports = createPorts({
      resetViewState,
      ...(kind === "empty" ? { eventLists: { イベントA: [] } } : {}),
    });
    const { result } = renderHook(() => useEventLifecycleCommands(ports));
    act(() => result.current.selectEvent("イベントA"));
    expect(
      kind === "empty"
        ? ports.navigation.showImport
        : ports.navigation.openEvent,
    ).toHaveBeenCalledOnce();
    expect(resetViewState).toHaveBeenCalledOnce();
  },
);

it("does not reset the view state when the event cannot be opened", () => {
  const resetViewState = vi.fn();
  const ports = createPorts({
    resetViewState,
    eventLists: { イベントA: [{ ...eventItem, eventDate: "　 " }] },
  });
  const { result } = renderHook(() => useEventLifecycleCommands(ports));
  act(() => result.current.selectEvent("イベントA"));
  expect(resetViewState).not.toHaveBeenCalled();
});

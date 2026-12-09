// @vitest-environment jsdom
import { emptyApplicationSnapshot } from "../state/useApplicationSnapshot";
import type { MutationIntent } from "./applicationMutationCoordinator";
import type { PersistenceSnapshot } from "../ports/PersistenceCommandPort";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChangeEvent } from "react";
import type { ShoppingItem } from "../../types/item";
import {
  DEFAULT_BLOCK_DETECTION_SETTINGS,
  type DayMapData,
} from "../../types/map";
import { buildMapReimportPlan } from "../../features/map/domain/mapReimport";
import type { PreparedMapImport } from "../../features/map/domain/mapImportFlow";
import {
  useMapImportCommands,
  type MapImportActionPort,
  type MapImportCommandPorts,
  type MapImportStatePort,
} from "./useMapImportCommands";

const EVENT = "対象イベント";
const DAY = "1日目";
const MAP_TAB = `${DAY}マップ`;

const item = (id: string, eventDate = DAY): ShoppingItem => ({
  id,
  circle: `サークル${id}`,
  eventDate,
  block: "A",
  number: "1",
  title: `商品${id}`,
  price: 1000,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
});

const dayMap = (sheetName: string, withBlocks = true): DayMapData => ({
  sheetName,
  maxRow: 2,
  maxCol: 2,
  cells: [],
  mergedCells: [],
  blocks: withBlocks
    ? [
        {
          id: `block-${sheetName}`,
          name: "A",
          startRow: 1,
          startCol: 1,
          endRow: 2,
          endCol: 2,
          numberCells: [],
        },
      ]
    : [],
});

const settings = structuredClone(DEFAULT_BLOCK_DETECTION_SETTINGS);

const baseState = (): MapImportStatePort => ({
  eventLists: { [EVENT]: [item("one")] },
  executeModeItems: {},
  mapData: {},
  mapRotationSettings: {},
  routeSettings: {},
  hallDefinitions: {},
  hallRouteSettings: {},
  mapViewportSettings: {},
  pendingEventName: EVENT,
  pendingReimport: null,
  mapViewActive: true,
});

const preparedImport = (state: MapImportStatePort): PreparedMapImport => ({
  plan: buildMapReimportPlan({
    state,
    eventName: EVENT,
    targets: [
      {
        eventDate: DAY,
        mapTabName: MAP_TAB,
        mapData: dayMap("replacement"),
        initialAngle: 15,
      },
    ],
  }),
  settings,
  skippedDays: [],
});

const createHarness = (stateOverrides: Partial<MapImportStatePort> = {}) => {
  const initialState = { ...baseState(), ...stateOverrides };
  const stores = {
    eventLists: initialState.eventLists,
    mapData: initialState.mapData,
    mapRotationSettings: initialState.mapRotationSettings,
    routeSettings: initialState.routeSettings,
    hallDefinitions: initialState.hallDefinitions,
    hallRouteSettings: initialState.hallRouteSettings,
    mapViewportSettings: initialState.mapViewportSettings,
    dialogOpen: false,
    pendingFile: null as File | null,
    pendingEventName: initialState.pendingEventName,
    pendingReimport: initialState.pendingReimport,
  };
  const setEventLists: MapImportActionPort["setEventLists"] = vi.fn((value) => {
    stores.eventLists = value;
  });
  const setMapData: MapImportActionPort["setMapData"] = vi.fn((value) => {
    stores.mapData = value;
  });
  const setMapRotationSettings: MapImportActionPort["setMapRotationSettings"] =
    vi.fn((value) => {
      stores.mapRotationSettings = value;
    });
  const setRouteSettings: MapImportActionPort["setRouteSettings"] = vi.fn(
    (value) => {
      stores.routeSettings = value;
    },
  );
  const setHallDefinitions: MapImportActionPort["setHallDefinitions"] = vi.fn(
    (value) => {
      stores.hallDefinitions = value;
    },
  );
  const setHallRouteSettings: MapImportActionPort["setHallRouteSettings"] =
    vi.fn((value) => {
      stores.hallRouteSettings = value;
    });
  const setMapViewportSettings: MapImportActionPort["setMapViewportSettings"] =
    vi.fn((value) => {
      stores.mapViewportSettings = value;
    });
  const openImport: MapImportActionPort["openImport"] = vi.fn(
    (file, eventName) => {
      stores.pendingFile = file;
      stores.pendingEventName = eventName;
      stores.dialogOpen = true;
      stores.pendingReimport = null;
    },
  );
  const requestReimport: MapImportActionPort["requestReimport"] = vi.fn(
    (prepared) => {
      stores.pendingReimport = prepared;
      stores.dialogOpen = false;
      stores.pendingFile = null;
    },
  );
  const closeImportDialog: MapImportActionPort["closeImportDialog"] = vi.fn(
    () => {
      stores.dialogOpen = false;
      stores.pendingFile = null;
      stores.pendingEventName = "";
    },
  );
  const cancelReimport: MapImportActionPort["cancelReimport"] = vi.fn(() => {
    stores.pendingReimport = null;
    stores.pendingFile = null;
    stores.pendingEventName = "";
  });
  const confirmReimport: MapImportActionPort["confirmReimport"] = vi.fn(() => {
    stores.pendingReimport = null;
    stores.pendingFile = null;
    stores.pendingEventName = "";
  });
  const commitApplicationSnapshotPatch = vi.fn<
    MapImportCommandPorts["settings"]["commitApplicationSnapshotPatch"]
  >(async (patch) => {
    Object.assign(stores, patch);
  });
  const openEvent = vi.fn();
  const notify = vi.fn();
  const reportDiagnostic = vi.fn();
  const input = document.createElement("input");
  input.type = "file";
  const click = vi.spyOn(input, "click").mockImplementation(() => undefined);
  const actions: MapImportActionPort = {
    setEventLists,
    setMapData,
    setMapRotationSettings,
    setRouteSettings,
    setHallDefinitions,
    setHallRouteSettings,
    setMapViewportSettings,
    openImport,
    requestReimport,
    closeImportDialog,
    cancelReimport,
    confirmReimport,
  };
  const ports: MapImportCommandPorts = {
    fileInput: { current: input },
    state: initialState,
    actions,
    settings: { commitApplicationSnapshotPatch },
    navigation: { openEvent },
    effects: { notify, reportDiagnostic },
  };

  return {
    ports,
    stores,
    input,
    spies: {
      click,
      setEventLists,
      setMapData,
      setMapRotationSettings,
      setRouteSettings,
      setHallDefinitions,
      setHallRouteSettings,
      setMapViewportSettings,
      openImport,
      requestReimport,
      closeImportDialog,
      cancelReimport,
      confirmReimport,
      commitApplicationSnapshotPatch,
      openEvent,
      notify,
      reportDiagnostic,
    },
  };
};

describe("useMapImportCommands", () => {
  it("owns file picker targeting and consumes one selected file", () => {
    const harness = createHarness();
    const { result } = renderHook(() => useMapImportCommands(harness.ports));

    act(() => result.current.requestFileSelection(EVENT));

    expect(harness.input.dataset.eventName).toBe(EVENT);
    expect(harness.spies.click).toHaveBeenCalledOnce();

    const file = new File(["xlsx"], "map.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const target = {
      files: [file],
      dataset: { eventName: EVENT },
      value: "C:\\fakepath\\map.xlsx",
    } as unknown as HTMLInputElement;

    act(() =>
      result.current.selectFile({ target } as ChangeEvent<HTMLInputElement>),
    );

    expect(harness.stores.pendingFile).toBe(file);
    expect(harness.stores.pendingEventName).toBe(EVENT);
    expect(harness.stores.dialogOpen).toBe(true);
    expect(target.value).toBe("");
  });

  it("commits a first import once through the domain flow and closes UI", async () => {
    const harness = createHarness();
    const { result } = renderHook(() => useMapImportCommands(harness.ports));

    await act(() =>
      result.current.prepareImport(
        {
          "１日目マップ": dayMap("one"),
          "3日目": dayMap("skipped"),
        },
        settings,
        { "１日目マップ": 450 },
      ),
    );

    expect(harness.stores.mapData[EVENT][MAP_TAB].sheetName).toBe("one");
    expect(
      harness.stores.mapRotationSettings[EVENT][MAP_TAB].initialAngle,
    ).toBe(90);
    expect(harness.spies.commitApplicationSnapshotPatch).toHaveBeenCalledOnce();
    expect(harness.spies.commitApplicationSnapshotPatch).toHaveBeenCalledWith(
      expect.any(Object),
      { eventName: EVENT, settings },
    );
    expect(harness.spies.openEvent).toHaveBeenCalledWith(EVENT, DAY, "map");
    expect(harness.stores.pendingReimport).toBeNull();
    expect(harness.stores.dialogOpen).toBe(false);
    expect(harness.stores.pendingFile).toBeNull();
    expect(harness.stores.pendingEventName).toBe("");
    expect(harness.spies.notify).toHaveBeenCalledWith(
      "1件のマップタブを取り込みました。\n3日目はないので取り込みしませんでした",
    );
    expect(harness.spies.reportDiagnostic).not.toHaveBeenCalled();
  });

  it("keeps every map slice unchanged when the atomic commit fails", async () => {
    const harness = createHarness();
    const before = structuredClone(harness.stores.mapData);
    harness.ports.settings.commitApplicationSnapshotPatch = vi.fn(async () => {
      throw new Error("transaction aborted");
    });
    const { result } = renderHook(() => useMapImportCommands(harness.ports));

    await act(() =>
      result.current.prepareImport({ [DAY]: dayMap("one") }, settings, {}),
    );

    expect(harness.stores.mapData).toEqual(before);
    expect(harness.spies.setMapData).not.toHaveBeenCalled();
    expect(harness.spies.setHallDefinitions).not.toHaveBeenCalled();
    expect(harness.spies.commitApplicationSnapshotPatch).not.toHaveBeenCalled();
    expect(harness.spies.openEvent).not.toHaveBeenCalled();
  });

  it("defers every mutation until destructive reimport confirmation", async () => {
    const existingMap = dayMap("existing");
    const harness = createHarness({
      mapData: { [EVENT]: { [MAP_TAB]: existingMap } },
    });
    const { result } = renderHook(() => useMapImportCommands(harness.ports));

    await act(() =>
      result.current.prepareImport({ [DAY]: dayMap("replacement") }, settings, {
        [DAY]: 30,
      }),
    );

    expect(harness.stores.pendingReimport?.plan.requiresConfirmation).toBe(
      true,
    );
    expect(harness.stores.mapData[EVENT][MAP_TAB]).toBe(existingMap);
    expect(harness.spies.setMapData).not.toHaveBeenCalled();
    expect(harness.spies.commitApplicationSnapshotPatch).not.toHaveBeenCalled();
    expect(harness.spies.openEvent).not.toHaveBeenCalled();
    expect(harness.stores.dialogOpen).toBe(false);
    expect(harness.stores.pendingFile).toBeNull();
    expect(harness.stores.pendingEventName).toBe(EVENT);
  });

  it("commits the exact pending plan with the reviewed reimport option", async () => {
    const currentState = baseState();
    currentState.mapData = { [EVENT]: { [MAP_TAB]: dayMap("existing") } };
    const pending = preparedImport(currentState);
    const harness = createHarness({
      ...currentState,
      pendingReimport: pending,
      mapViewActive: false,
    });
    const { result } = renderHook(() => useMapImportCommands(harness.ports));

    await act(() =>
      result.current.confirmReimport({ preserveMaplessHalls: false }),
    );

    expect(harness.stores.mapData[EVENT][MAP_TAB].sheetName).toBe(
      "replacement",
    );
    expect(harness.spies.commitApplicationSnapshotPatch).toHaveBeenCalledOnce();
    expect(harness.spies.openEvent).toHaveBeenCalledWith(EVENT, DAY, "list");
    expect(harness.stores.pendingReimport).toBeNull();
  });

  it("rejects invalid prepared input without committing or closing retry state", async () => {
    const harness = createHarness();
    const { result } = renderHook(() => useMapImportCommands(harness.ports));

    await act(() =>
      result.current.prepareImport(
        { [DAY]: dayMap("invalid", false) },
        settings,
        {},
      ),
    );

    expect(harness.spies.setMapData).not.toHaveBeenCalled();
    expect(harness.spies.commitApplicationSnapshotPatch).not.toHaveBeenCalled();
    expect(harness.spies.closeImportDialog).not.toHaveBeenCalled();
    expect(harness.spies.reportDiagnostic).toHaveBeenCalledWith(
      "Map reimport planning failed (map-plan-failed).",
    );
    expect(harness.spies.notify).toHaveBeenCalledWith(
      "「1日目マップ」には有効なブロックがないため取り込めません。",
    );
  });

  it("closes an import with no matching event days and reports every skipped day", async () => {
    const harness = createHarness();
    const { result } = renderHook(() => useMapImportCommands(harness.ports));

    await act(() =>
      result.current.prepareImport(
        {
          "３日目マップ": dayMap("three"),
          "2日目": dayMap("two"),
        },
        settings,
        {},
      ),
    );

    expect(harness.spies.notify).toHaveBeenCalledWith(
      "2日目はないので取り込みしませんでした\n3日目はないので取り込みしませんでした",
    );
    expect(harness.stores.dialogOpen).toBe(false);
    expect(harness.stores.pendingFile).toBeNull();
    expect(harness.stores.pendingEventName).toBe("");
    expect(harness.spies.setMapData).not.toHaveBeenCalled();
  });

  it("cancels only pending reimport state while close owns import dialog state", () => {
    const currentState = baseState();
    const pending = preparedImport(currentState);
    const harness = createHarness({ pendingReimport: pending });
    const { result } = renderHook(() => useMapImportCommands(harness.ports));

    act(() => result.current.cancelReimport());

    expect(harness.stores.pendingReimport).toBeNull();
    expect(harness.stores.pendingFile).toBeNull();
    expect(harness.stores.pendingEventName).toBe("");
    expect(harness.spies.closeImportDialog).not.toHaveBeenCalled();
    expect(harness.spies.setMapData).not.toHaveBeenCalled();
    expect(harness.spies.commitApplicationSnapshotPatch).not.toHaveBeenCalled();

    act(() => result.current.closeImport());

    expect(harness.spies.closeImportDialog).toHaveBeenCalledOnce();
    expect(harness.spies.cancelReimport).toHaveBeenCalledOnce();
  });

  it("does nothing when a file, event binding, or pending plan is absent", async () => {
    const harness = createHarness({ pendingEventName: "" });
    Object.defineProperty(harness.ports.fileInput, "current", { value: null });
    const { result } = renderHook(() => useMapImportCommands(harness.ports));
    const target = {
      files: [],
      dataset: {},
      value: "",
    } as unknown as HTMLInputElement;

    await act(async () => {
      result.current.requestFileSelection(EVENT);
      result.current.selectFile({ target } as ChangeEvent<HTMLInputElement>);
      await result.current.prepareImport(
        { [DAY]: dayMap("one") },
        settings,
        {},
      );
      await result.current.confirmReimport({ preserveMaplessHalls: true });
    });

    expect(harness.spies.click).not.toHaveBeenCalled();
    expect(harness.spies.closeImportDialog).not.toHaveBeenCalled();
    expect(harness.spies.setMapData).not.toHaveBeenCalled();
    expect(harness.spies.notify).not.toHaveBeenCalled();
  });
});

it.each([false, true])(
  "cancels the owned initial/reimport read without letting its late completion close the next file (reimport=%s)",
  async (reimport) => {
    const state = baseState();
    const h = createHarness(
      reimport ? { pendingReimport: preparedImport(state) } : {},
    );
    let reject!: (error: Error) => void;
    let accepted!: Omit<MutationIntent, "id">;
    const resultPromise = new Promise<PersistenceSnapshot>(
      (_resolve, rejectPromise) => {
        reject = rejectPromise;
      },
    );
    const cancel = vi.fn(() => {
      reject(Object.assign(new Error("取消"), { name: "MutationCancelled" }));
      return true;
    });
    h.ports.settings.startImportMutation = vi.fn((intent) => {
      accepted = intent;
      return {
        result: resultPromise,
        cancel,
        getState: () => ({ requestPending: true, canCancel: true }),
        subscribe: () => () => {},
      };
    });
    const hook = renderHook(() => useMapImportCommands(h.ports));
    let operation!: Promise<void>;
    act(() => {
      operation = reimport
        ? hook.result.current.confirmReimport({ preserveMaplessHalls: true })
        : hook.result.current.prepareImport(
            { [DAY]: dayMap("A") },
            settings,
            {},
          );
    });
    expect(hook.result.current.requestPending).toBe(true);
    expect(hook.result.current.canCancel).toBe(true);
    act(() =>
      reimport
        ? hook.result.current.cancelReimport()
        : hook.result.current.closeImport(),
    );
    const fileB = new File(["B"], "B.xlsx");
    const target = {
      files: [fileB],
      dataset: { eventName: EVENT },
      value: "fake-B.xlsx",
    } as unknown as HTMLInputElement;
    act(() =>
      hook.result.current.selectFile({
        target,
      } as ChangeEvent<HTMLInputElement>),
    );
    await act(async () => operation);
    expect(cancel).toHaveBeenCalledOnce();
    expect(h.stores.pendingFile).toBe(fileB);
    expect(h.stores.dialogOpen).toBe(true);
    expect(h.spies.openEvent).not.toHaveBeenCalled();
    expect(h.spies.notify).not.toHaveBeenCalled();
    expect(() => accepted.assertApplicable?.()).toThrow("終了");
  },
);

it("rechecks cancelability at the click and refuses new input and duplicate imports until commit settles", async () => {
  const h = createHarness();
  let resolve!: (snapshot: PersistenceSnapshot) => void;
  let canCancel = true;
  const pending = new Promise<PersistenceSnapshot>((yes) => {
    resolve = yes;
  });
  const cancel = vi.fn(() => true);
  const start = vi.fn(() => ({
    result: pending,
    cancel,
    getState: () => ({ requestPending: true, canCancel }),
    subscribe: () => () => {},
  }));
  h.ports.settings.startImportMutation = start;
  const hook = renderHook(() => useMapImportCommands(h.ports));
  let operation!: Promise<void>;
  act(() => {
    operation = hook.result.current.prepareImport(
      { [DAY]: dayMap("A") },
      settings,
      {},
    );
  });
  expect(hook.result.current.canCancel).toBe(true);
  canCancel = false;
  const fileB = new File(["B"], "B.xlsx");
  const target = {
    files: [fileB],
    dataset: { eventName: EVENT },
    value: "fake-B.xlsx",
  } as unknown as HTMLInputElement;
  await act(async () => {
    hook.result.current.closeImport();
    hook.result.current.selectFile({ target } as ChangeEvent<HTMLInputElement>);
    await hook.result.current.prepareImport(
      { [DAY]: dayMap("duplicate") },
      settings,
      {},
    );
  });
  expect(cancel).not.toHaveBeenCalled();
  expect(h.spies.closeImportDialog).not.toHaveBeenCalled();
  expect(h.spies.openImport).not.toHaveBeenCalled();
  expect(target.value).toBe("");
  expect(start).toHaveBeenCalledOnce();
  expect(hook.result.current.requestPending).toBe(true);
  await act(async () => {
    resolve(emptyApplicationSnapshot());
    await operation;
  });
  expect(h.spies.closeImportDialog).toHaveBeenCalledOnce();
  expect(h.spies.openEvent).toHaveBeenCalledOnce();
  expect(hook.result.current.requestPending).toBe(false);
});

it.each(["cancel", "complete", "unmount"] as const)(
  "releases the owned request subscription on %s and ignores its late notifications",
  async (ending) => {
    const h = createHarness();
    let notify!: () => void;
    let resolve!: (snapshot: PersistenceSnapshot) => void;
    let reject!: (error: Error) => void;
    let canCancel = true;
    const release = vi.fn();
    const pending = new Promise<PersistenceSnapshot>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const subscribe = vi.fn((listener: () => void) => {
      notify = listener;
      return release;
    });
    h.ports.settings.startImportMutation = vi.fn(() => ({
      result: pending,
      cancel: () => {
        reject(Object.assign(new Error("取消"), { name: "MutationCancelled" }));
        return true;
      },
      getState: () => ({ requestPending: true, canCancel }),
      subscribe,
    }));
    const hook = renderHook(() => useMapImportCommands(h.ports));
    let operation!: Promise<void>;
    act(() => {
      operation = hook.result.current.prepareImport(
        { [DAY]: dayMap("A") },
        settings,
        {},
      );
    });
    expect(subscribe).toHaveBeenCalledOnce();
    canCancel = false;
    act(() => notify());
    expect(hook.result.current.canCancel).toBe(false);
    canCancel = true;
    act(() => notify());
    expect(hook.result.current.canCancel).toBe(true);
    if (ending === "cancel") {
      act(() => hook.result.current.closeImport());
      const fileB = new File(["B"], "B.xlsx");
      act(() => hook.result.current.selectCapturedFile(fileB, EVENT));
      expect(h.stores.pendingFile).toBe(fileB);
      await act(async () => operation);
      act(() => notify());
      expect(hook.result.current.requestPending).toBe(false);
      expect(h.stores.pendingFile).toBe(fileB);
      expect(h.spies.notify).not.toHaveBeenCalled();
    } else {
      if (ending === "unmount") hook.unmount();
      await act(async () => {
        resolve(emptyApplicationSnapshot());
        await operation;
      });
      act(() => notify());
      if (ending === "complete")
        expect(hook.result.current.requestPending).toBe(false);
    }
    expect(release).toHaveBeenCalledOnce();
  },
);

describe("useMapImportCommands and the parsed maps", () => {
  const freezeDeep = (value: object) => {
    for (const child of Object.values(value))
      if (child && typeof child === "object") freezeDeep(child);
    Object.freeze(value);
  };

  it("keeps the parsed map in the pending plan and stores a copy of it", async () => {
    const parsed = dayMap("replacement");
    // Nothing may write into the dialog's parsed map; a write would throw.
    freezeDeep(parsed);
    const currentState = baseState();
    currentState.mapData = { [EVENT]: { [MAP_TAB]: dayMap("existing") } };
    const preparing = createHarness(currentState);
    const prepared = renderHook(() => useMapImportCommands(preparing.ports));

    await act(() =>
      prepared.result.current.prepareImport({ [DAY]: parsed }, settings, {
        [DAY]: 30,
      }),
    );

    const pending = preparing.stores.pendingReimport;
    expect(pending?.plan.requiresConfirmation).toBe(true);
    expect(pending?.plan.targets).toHaveLength(1);
    expect(pending?.plan.targets[0].mapData).toBe(parsed);
    expect(
      preparing.spies.commitApplicationSnapshotPatch,
    ).not.toHaveBeenCalled();

    const confirming = createHarness({
      ...currentState,
      pendingReimport: pending,
    });
    const confirmed = renderHook(() => useMapImportCommands(confirming.ports));
    await act(() =>
      confirmed.result.current.confirmReimport({ preserveMaplessHalls: true }),
    );

    const stored = confirming.stores.mapData[EVENT][MAP_TAB];
    expect(stored).toEqual(parsed);
    expect(stored).not.toBe(parsed);
    expect(stored.blocks).not.toBe(parsed.blocks);
    expect(
      confirming.spies.commitApplicationSnapshotPatch,
    ).toHaveBeenCalledOnce();
  });

  it("stores a copy of the parsed map on a first import as well", async () => {
    const parsed = dayMap("one");
    freezeDeep(parsed);
    const harness = createHarness();
    const { result } = renderHook(() => useMapImportCommands(harness.ports));

    await act(() =>
      result.current.prepareImport({ [DAY]: parsed }, settings, {}),
    );

    const stored = harness.stores.mapData[EVENT][MAP_TAB];
    expect(stored).toEqual(parsed);
    expect(stored).not.toBe(parsed);
    expect(harness.spies.commitApplicationSnapshotPatch).toHaveBeenCalledOnce();
  });
});

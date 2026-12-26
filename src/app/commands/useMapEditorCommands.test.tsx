// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import type { SetStateAction } from "react";
import type { EditingBlockData } from "../../features/map/domain/blockDefinitionEditing";
import { describe, expect, it, vi } from "vitest";
import type {
  CellSelectionMode,
  PendingCellSelection,
  PendingVertexSelection,
  VertexSelectionMode,
} from "../../features/app-shell/types";
import type {
  BlockDefinition,
  DayMapData,
  HallDefinition,
  HallDefinitionsStore,
  HallRouteSettingsStore,
  MapDataStore,
} from "../../types/map";
import { getMaplessKey } from "../../types/map";
import type {
  ExecuteModeItems,
  PurchaseStatus,
  ShoppingItem,
} from "../../types/item";
import type { ExecuteInsertedItemIds } from "../../features/events/itemOps";
import type { NewItemDefaults } from "../state/useAppUiState";
import {
  VISIT_LIST_PRIORITY_SAVED_NOTICE,
  sortMapEditorVerticesNonCrossing,
  useMapEditorCommands,
  type MapEditorActionPort,
  type MapEditorCommandPorts,
  type MapEditorStatePort,
} from "./useMapEditorCommands";

const EVENT = "イベントA";
const DAY = "1日目";
const MAP = "配置図";

const block = (name: string): BlockDefinition => ({
  name,
  startRow: 1,
  startCol: 1,
  endRow: 2,
  endCol: 2,
  numberCells: [],
});

const editingSnapshot = (sessionId = "test-session"): EditingBlockData => ({
  block: block("保持"),
  target: null,
  isAddingNew: true,
  editMode: "normal",
  wallCellGroups: [],
  multiRanges: [],
  currentBlocks: [],
  sessionId,
  editId: 1,
  draftRevision: 0,
  blocksRevision: 0,
  selectionRequestKey: `${sessionId}:2`,
  reservedResumeEditId: 3,
  nextSequence: 4,
  consumedSelectionKey: null,
});

const mapData = (blocks: BlockDefinition[] = [block("A")]): DayMapData => ({
  maxRow: 10,
  maxCol: 10,
  cells: [],
  mergedCells: [],
  blocks,
});

const polygonHall = (
  id: string,
  overrides: Partial<HallDefinition> = {},
): HallDefinition => ({
  id,
  name: `会場-${id}`,
  vertices: [
    { row: 0, col: 0 },
    { row: 0, col: 2 },
    { row: 2, col: 2 },
    { row: 2, col: 0 },
  ],
  ...overrides,
});

const maplessHall = (id: string): HallDefinition => ({
  id,
  name: `手動-${id}`,
  vertices: [],
  blockNames: ["A"],
});

const shoppingItem = (
  id: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  circle: `サークル-${id}`,
  eventDate: DAY,
  block: "A",
  number: "01",
  title: `頒布物-${id}`,
  price: 1000,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "",
  priorityLevel: "priority",
  ...overrides,
});

const applyStateAction = <T,>(current: T, action: SetStateAction<T>): T =>
  typeof action === "function"
    ? (action as (previous: T) => T)(current)
    : action;

interface HarnessStores {
  eventLists: Record<string, ShoppingItem[]>;
  executeModeItems: Record<string, ExecuteModeItems>;
  mapData: MapDataStore;
  hallDefinitions: HallDefinitionsStore;
  hallRouteSettings: HallRouteSettingsStore;
  blockDefinitionMode: boolean;
  hallDefinitionMode: boolean;
  cellSelectionMode: CellSelectionMode;
  pendingCellSelection: PendingCellSelection;
  vertexSelectionMode: VertexSelectionMode;
  pendingVertexSelection: PendingVertexSelection;
  newItemDefaults: NewItemDefaults | null;
  itemToEdit: ShoppingItem | null;
}

interface HarnessOptions extends Partial<
  Pick<
    MapEditorStatePort,
    | "activeEventName"
    | "activeEventDate"
    | "isMapTab"
    | "currentMapTabName"
    | "currentMapData"
  >
> {
  hallDefinitions?: HallDefinitionsStore;
  hallRouteSettings?: HallRouteSettingsStore;
  eventLists?: Record<string, ShoppingItem[]>;
  executeModeItems?: Record<string, ExecuteModeItems>;
  cellSelectionMode?: CellSelectionMode;
  vertexSelectionMode?: VertexSelectionMode;
  getMapTabForDate?: (eventDate: string) => string | null;
  getItemHallId?: (item: ShoppingItem, eventDate: string) => string | null;
  areItemsInSameHallGroup?: (
    firstItemId: string,
    secondItemId: string,
    eventDate: string,
  ) => boolean;
  isItemAddRefused?: (eventName: string, itemId: string) => boolean;
}

const createHarness = (options: HarnessOptions = {}) => {
  const activeEventName = Object.prototype.hasOwnProperty.call(
    options,
    "activeEventName",
  )
    ? (options.activeEventName ?? null)
    : EVENT;
  const currentMapTabName = Object.prototype.hasOwnProperty.call(
    options,
    "currentMapTabName",
  )
    ? (options.currentMapTabName ?? null)
    : MAP;
  const initialItems = options.eventLists?.[EVENT] ?? [
    shoppingItem("a1"),
    shoppingItem("a2"),
    shoppingItem("b1", {
      block: "B",
      number: "02",
      priorityLevel: "none",
    }),
  ];
  const stores: HarnessStores = {
    eventLists: options.eventLists ?? { [EVENT]: initialItems },
    executeModeItems:
      options.executeModeItems ??
      ({ [EVENT]: { [DAY]: [] } } as Record<string, ExecuteModeItems>),
    mapData: {
      [EVENT]: {
        [MAP]: mapData(),
        別マップ: mapData([block("別")]),
      },
    },
    hallDefinitions:
      options.hallDefinitions ??
      ({
        [EVENT]: {
          [MAP]: [polygonHall("polygon", { blockNames: ["A", "B"] })],
          [getMaplessKey(DAY)]: [maplessHall("manual")],
        },
      } satisfies HallDefinitionsStore),
    hallRouteSettings:
      options.hallRouteSettings ??
      ({
        [EVENT]: {
          [MAP]: {
            hallOrder: ["polygon", "removed"],
            hallVisitLists: [],
          },
          [getMaplessKey(DAY)]: {
            hallOrder: ["manual", "removed"],
            hallVisitLists: [],
          },
        },
      } satisfies HallRouteSettingsStore),
    blockDefinitionMode: true,
    hallDefinitionMode: true,
    cellSelectionMode: options.cellSelectionMode ?? null,
    pendingCellSelection: null,
    vertexSelectionMode: options.vertexSelectionMode ?? null,
    pendingVertexSelection: null,
    newItemDefaults: null,
    itemToEdit: null,
  };
  const selectionEventTarget = new EventTarget();
  const notify = vi.fn();
  const announce = vi.fn();
  const executeModeItemsRef = { current: stores.executeModeItems };

  const setHallDefinitions = vi.fn(
    (action: SetStateAction<HallDefinitionsStore>) => {
      stores.hallDefinitions = applyStateAction(stores.hallDefinitions, action);
    },
  );
  const setHallRouteSettings = vi.fn(
    (action: SetStateAction<HallRouteSettingsStore>) => {
      stores.hallRouteSettings = applyStateAction(
        stores.hallRouteSettings,
        action,
      );
    },
  );
  const setEventLists = vi.fn(
    (action: SetStateAction<Record<string, ShoppingItem[]>>) => {
      stores.eventLists = applyStateAction(stores.eventLists, action);
    },
  );
  const updateExecuteModeItems = vi.fn(
    (
      updater: (
        current: Record<string, ExecuteModeItems>,
      ) => Record<string, ExecuteModeItems>,
    ) => {
      stores.executeModeItems = updater(stores.executeModeItems);
      executeModeItemsRef.current = stores.executeModeItems;
    },
  );
  const commitExecuteModeItemsForEvent = vi.fn(
    (eventName: string, next: ExecuteModeItems) => {
      stores.executeModeItems = {
        ...stores.executeModeItems,
        [eventName]: next,
      };
      executeModeItemsRef.current = stores.executeModeItems;
    },
  );
  const setNewItemDefaults = vi.fn(
    (action: SetStateAction<NewItemDefaults | null>) => {
      stores.newItemDefaults = applyStateAction(stores.newItemDefaults, action);
    },
  );
  const setItemToEdit = vi.fn((action: SetStateAction<ShoppingItem | null>) => {
    stores.itemToEdit = applyStateAction(stores.itemToEdit, action);
  });
  const showImport = vi.fn();
  const startCellSelection = vi.fn(
    (selection: NonNullable<CellSelectionMode>) => {
      stores.cellSelectionMode = selection;
      stores.blockDefinitionMode = false;
    },
  );
  const toggleCellSelection = vi.fn(
    ({ row, col }: { row: number; col: number }) => {
      const current = stores.cellSelectionMode;
      if (!current) return;
      const existingIndex = current.clickedCells.findIndex(
        (cell) => cell.row === row && cell.col === col,
      );
      stores.cellSelectionMode = {
        ...current,
        clickedCells:
          existingIndex >= 0
            ? current.clickedCells.filter(
                (_cell, index) => index !== existingIndex,
              )
            : [...current.clickedCells, { row, col }],
      };
    },
  );
  const finishCellSelection = vi.fn((pending: PendingCellSelection) => {
    stores.pendingCellSelection = pending;
    stores.cellSelectionMode = null;
    stores.blockDefinitionMode = true;
  });
  const startVertexSelection = vi.fn(
    (selection: NonNullable<VertexSelectionMode>) => {
      stores.vertexSelectionMode = selection;
      stores.hallDefinitionMode = false;
    },
  );
  const toggleVertexSelection = vi.fn(
    ({ row, col }: { row: number; col: number }) => {
      const current = stores.vertexSelectionMode;
      if (!current) return;
      const existingIndex = current.clickedVertices.findIndex(
        (vertex) => vertex.row === row && vertex.col === col,
      );
      if (existingIndex >= 0) {
        stores.vertexSelectionMode = {
          ...current,
          clickedVertices: current.clickedVertices.filter(
            (_vertex, index) => index !== existingIndex,
          ),
        };
        return;
      }
      if (current.clickedVertices.length >= 6) return;
      stores.vertexSelectionMode = {
        ...current,
        clickedVertices: [...current.clickedVertices, { row, col }],
      };
    },
  );
  const finishVertexSelection = vi.fn((pending: PendingVertexSelection) => {
    stores.pendingVertexSelection = pending;
    stores.vertexSelectionMode = null;
    stores.hallDefinitionMode = true;
  });
  const actions: MapEditorActionPort = {
    setHallDefinitions,
    setHallRouteSettings,
    setEventLists,
    updateExecuteModeItems,
    commitExecuteModeItemsForEvent,
    setNewItemDefaults,
    setItemToEdit,
    navigation: { showImport },
    startCellSelection,
    toggleCellSelection,
    finishCellSelection,
    startVertexSelection,
    toggleVertexSelection,
    finishVertexSelection,
  };
  const getMapTabForDate =
    options.getMapTabForDate ??
    ((eventDate: string): string | null =>
      eventDate === DAY ? MAP : `${eventDate}-map`);
  const getItemHallId =
    options.getItemHallId ??
    ((_item: ShoppingItem): string | null => "polygon");
  const areItemsInSameHallGroup =
    options.areItemsInSameHallGroup ?? (() => true);

  const commitApplicationSnapshotPatch = vi.fn<
    MapEditorCommandPorts["persistence"]["commitApplicationSnapshotPatch"]
  >(async (patch) => {
    Object.assign(stores, patch);
    executeModeItemsRef.current = stores.executeModeItems;
  });

  const createPorts = (): MapEditorCommandPorts => ({
    state: {
      activeEventName,
      activeEventDate: options.activeEventDate ?? DAY,
      isMapTab: options.isMapTab ?? true,
      currentMapTabName,
      currentMapData: Object.prototype.hasOwnProperty.call(
        options,
        "currentMapData",
      )
        ? options.currentMapData
        : currentMapTabName
          ? stores.mapData[EVENT]?.[currentMapTabName]
          : undefined,
      eventLists: stores.eventLists,
      items: stores.eventLists[EVENT] ?? [],
      executeModeItemsRef,
      mapData: stores.mapData,
      hallDefinitions: stores.hallDefinitions,
      hallRouteSettings: stores.hallRouteSettings,
      visitListPanelMapTab: currentMapTabName,
      cellSelectionMode: stores.cellSelectionMode,
      vertexSelectionMode: stores.vertexSelectionMode,
    },
    actions,
    selectors: {
      getMapTabForDate,
      getItemHallId,
      areItemsInSameHallGroup,
      isItemAddRefused: options.isItemAddRefused,
    },
    effects: { notify, announce, selectionEventTarget },
    persistence: {
      commitApplicationSnapshotPatch,
    },
    readCommittedSnapshot: () => ({ hallDefinitions: stores.hallDefinitions }),
  });

  return {
    stores,
    createPorts,
    selectionEventTarget,
    spies: {
      commitApplicationSnapshotPatch,
      setHallDefinitions,
      setHallRouteSettings,
      setEventLists,
      updateExecuteModeItems,
      commitExecuteModeItemsForEvent,
      setNewItemDefaults,
      setItemToEdit,
      showImport,
      startCellSelection,
      toggleCellSelection,
      finishCellSelection,
      startVertexSelection,
      toggleVertexSelection,
      finishVertexSelection,
      notify,
      announce,
      getMapTabForDate: vi.fn(getMapTabForDate),
    },
  };
};

const renderHarness = (harness: ReturnType<typeof createHarness>) =>
  renderHook(
    ({ ports }: { ports: MapEditorCommandPorts }) =>
      useMapEditorCommands(ports),
    { initialProps: { ports: harness.createPorts() } },
  );

const clickCell = (target: EventTarget, row: number, col: number): void => {
  target.dispatchEvent(
    new CustomEvent("mapCellClick", { detail: { row, col } }),
  );
};

describe("useMapEditorCommands", () => {
  it("adds map execute items sequentially and commits expanded adjacency once per command", () => {
    const harness = createHarness();
    const { result, rerender } = renderHarness(harness);

    let inserted: string[] = [];
    act(() => {
      inserted = result.current.handleAddToExecuteListFromMap("a1");
    });
    expect(inserted).toEqual(["a1", "a2"]);
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual(["a1", "a2"]);

    rerender({ ports: harness.createPorts() });
    act(() => {
      inserted = result.current.handleBatchAddToExecuteListFromMap([
        "b1",
        "missing",
      ]);
    });
    expect(inserted).toEqual(["b1"]);
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "b1",
      "a1",
      "a2",
    ]);
    expect(harness.spies.commitExecuteModeItemsForEvent).toHaveBeenCalledTimes(
      2,
    );

    const guarded = createHarness({ isMapTab: false });
    const guardedResult = renderHarness(guarded).result;
    expect(guardedResult.current.handleAddToExecuteListFromMap("a1")).toEqual(
      [],
    );
    expect(guarded.spies.commitExecuteModeItemsForEvent).not.toHaveBeenCalled();
  });

  it("preserves a merge notice across the normal batch add command", () => {
    const harness = createHarness({
      executeModeItems: { [EVENT]: { [DAY]: ["a1"] } },
    });
    const { result } = renderHarness(harness);

    let inserted: string[] = [];
    act(() => {
      inserted = result.current.handleBatchAddToExecuteListFromMap([
        "a2",
        "b1",
      ]);
    });

    expect(inserted).toEqual(["a2", "b1"]);
    expect((inserted as ExecuteInsertedItemIds).placement).toBe("mixed");
    expect((inserted as ExecuteInsertedItemIds).mergedIntoVisitItemIds).toEqual(
      ["a1"],
    );
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "b1",
      "a1",
      "a2",
    ]);
  });

  it("fails closed on a rejected positioned insert and removes an entire adjacency group", () => {
    const rejected = createHarness({
      executeModeItems: { [EVENT]: { [DAY]: ["b1"] } },
      areItemsInSameHallGroup: () => false,
    });
    const rejectedResult = renderHarness(rejected).result;

    expect(
      rejectedResult.current.handleBatchAddToExecuteListFromMapAtPosition(
        ["a1"],
        "b1",
        "after",
      ),
    ).toEqual([]);
    expect(
      rejected.spies.commitExecuteModeItemsForEvent,
    ).not.toHaveBeenCalled();
    expect(rejected.stores.executeModeItems[EVENT][DAY]).toEqual(["b1"]);

    const removable = createHarness({
      executeModeItems: {
        [EVENT]: { [DAY]: ["a1", "a2", "b1"] },
      },
    });
    const removableResult = renderHarness(removable).result;
    expect(
      removableResult.current.handleRemoveFromExecuteListFromMap("a1"),
    ).toEqual(["a1", "a2"]);
    expect(removable.stores.executeModeItems[EVENT][DAY]).toEqual(["b1"]);
  });

  it("moves execute entries from the latest functional state without duplicates", () => {
    const harness = createHarness({
      executeModeItems: {
        [EVENT]: { [DAY]: ["a1", "b1", "a2"] },
      },
    });
    const { result } = renderHarness(harness);

    act(() => result.current.handleMoveToFirstFromMap("b1"));
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "b1",
      "a1",
      "a2",
    ]);
    act(() => result.current.handleMoveToLastFromMap("b1"));
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "a1",
      "a2",
      "b1",
    ]);
    expect(harness.spies.updateExecuteModeItems).toHaveBeenCalledTimes(2);
  });

  it("moves every non-contiguous member of a visit while preserving member order", () => {
    const firstHarness = createHarness({
      executeModeItems: {
        [EVENT]: { [DAY]: ["a1", "b1", "a2"] },
      },
    });
    const firstResult = renderHarness(firstHarness).result;
    act(() => firstResult.current.handleMoveToFirstFromMap("a2"));
    expect(firstHarness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "a1",
      "a2",
      "b1",
    ]);

    const lastHarness = createHarness({
      executeModeItems: {
        [EVENT]: { [DAY]: ["a1", "b1", "a2"] },
      },
    });
    const lastResult = renderHarness(lastHarness).result;
    act(() => lastResult.current.handleMoveToLastFromMap("a2"));
    expect(lastHarness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "b1",
      "a1",
      "a2",
    ]);
  });

  it("coordinates map-created and focus-created items through typed UI/state ports", () => {
    const harness = createHarness();
    const { result } = renderHarness(harness);

    act(() => result.current.handleAddNewItemFromMap(DAY, "C", "03"));
    expect(harness.stores.newItemDefaults).toEqual({
      eventDate: DAY,
      block: "C",
      number: "03",
    });
    expect(harness.stores.itemToEdit).toBeNull();
    expect(harness.spies.showImport).toHaveBeenCalledWith(EVENT);

    const focusItem: Omit<ShoppingItem, "id"> & {
      purchaseStatus?: PurchaseStatus;
    } = {
      circle: "フォーカス追加",
      eventDate: DAY,
      block: "D",
      number: "04",
      title: "追加品",
      price: 400,
      quantity: 1,
      purchaseStatus: "Postpone",
      remarks: "",
    };
    let focusResult:
      | ReturnType<typeof result.current.handleAddItemFromFocusMode>
      | undefined;
    act(() => {
      focusResult = result.current.handleAddItemFromFocusMode(focusItem);
    });
    const added = harness.stores.eventLists[EVENT].find(
      (candidate) => candidate.circle === "フォーカス追加",
    );
    expect(added).toBeDefined();
    expect(focusResult).toMatchObject({
      newItemId: added?.id,
      placement: "positioned",
    });
    expect(harness.stores.executeModeItems[EVENT][DAY]).toContain(added?.id);
    expect(harness.spies.setEventLists).toHaveBeenCalledTimes(1);
    expect(harness.spies.updateExecuteModeItems).toHaveBeenCalledTimes(1);
  });

  // 追加の入口が開いた後に受け付けられた変更を、描画の時点の一覧で書き戻さない。
  it("adds a focus-created item after the items as they are, not after the list it was drawn with", () => {
    const harness = createHarness();
    const { result } = renderHarness(harness);
    // The application took a change after the commands were made.
    harness.stores.eventLists = {
      [EVENT]: harness.stores.eventLists[EVENT].map((candidate) =>
        candidate.id === "a1"
          ? { ...candidate, purchaseStatus: "Purchased" as const }
          : candidate,
      ),
    };

    act(() => {
      result.current.handleAddItemFromFocusMode({
        circle: "後から追加",
        eventDate: DAY,
        block: "D",
        number: "04",
        title: "",
        price: null,
        quantity: 1,
        purchaseStatus: "None",
        remarks: "",
      });
    });
    const saved = harness.stores.eventLists[EVENT];
    expect(saved).toHaveLength(4);
    expect(saved[3].circle).toBe("後から追加");
    expect(saved.find(({ id }) => id === "a1")?.purchaseStatus).toBe(
      "Purchased",
    );
  });

  // 共有中のイベントで、保存の前の検査が追加を断った場合。
  it("leaves the execute list alone and reports nothing when the add was refused", () => {
    const harness = createHarness({ isItemAddRefused: () => true });
    // The application refuses the add: its items stay as they were.
    harness.spies.setEventLists.mockImplementation(() => {});
    const { result } = renderHarness(harness);
    let focusResult:
      | ReturnType<typeof result.current.handleAddItemFromFocusMode>
      | undefined;
    act(() => {
      focusResult = result.current.handleAddItemFromFocusMode({
        circle: "断られる追加",
        eventDate: DAY,
        block: "D",
        number: "04",
        title: "",
        price: null,
        quantity: 1,
        purchaseStatus: "Postpone",
        remarks: "",
      });
    });
    expect(focusResult).toBeUndefined();
    expect(harness.spies.setEventLists).toHaveBeenCalledTimes(1);
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([]);
    expect(harness.stores.eventLists[EVENT]).toHaveLength(3);
  });

  it("asks whether the add was refused with the event and the new item, after handing it over", () => {
    const asked: Array<[string, string, number]> = [];
    const harness = createHarness({
      isItemAddRefused: (eventName, itemId) => {
        asked.push([
          eventName,
          itemId,
          harness.stores.eventLists[EVENT].length,
        ]);
        return false;
      },
    });
    const { result } = renderHarness(harness);
    let focusResult:
      | ReturnType<typeof result.current.handleAddItemFromFocusMode>
      | undefined;
    act(() => {
      focusResult = result.current.handleAddItemFromFocusMode({
        circle: "通る追加",
        eventDate: DAY,
        block: "D",
        number: "04",
        title: "",
        price: null,
        quantity: 1,
        purchaseStatus: "Late",
        remarks: "",
      });
    });
    const added = harness.stores.eventLists[EVENT][3];
    expect(asked).toEqual([[EVENT, added.id, 4]]);
    expect(focusResult).toMatchObject({ newItemId: added.id });
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([added.id]);
  });

  // 追加の dialog の「実行リストへ入れる」（SHR-DEC-260）。チェックが無ければ、「未購入」の
  // 品目は実行列へ入らない。チェックがあれば、その日の実行列へ入る。
  it.each([
    [undefined, false],
    [{ addToExecuteList: false }, false],
    [{ addToExecuteList: true }, true],
  ] as const)(
    "hands the add-to-execute option of a None item on (%j → in the execute list: %s)",
    (options, entersExecuteList) => {
      const harness = createHarness({
        executeModeItems: { [EVENT]: { [DAY]: ["a1"] } },
      });
      const { result } = renderHarness(harness);
      let focusResult:
        | ReturnType<typeof result.current.handleAddItemFromFocusMode>
        | undefined;
      act(() => {
        focusResult = result.current.handleAddItemFromFocusMode(
          {
            circle: "チェックの追加",
            eventDate: DAY,
            block: "D",
            number: "04",
            title: "",
            price: null,
            quantity: 1,
            purchaseStatus: "None",
            remarks: "",
          },
          options,
        );
      });
      const added = harness.stores.eventLists[EVENT][3];
      expect(added).toMatchObject({ circle: "チェックの追加" });
      expect(added).not.toHaveProperty("addToExecuteList");
      expect(focusResult).toMatchObject({ newItemId: added.id });
      expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual(
        entersExecuteList ? ["a1", added.id] : ["a1"],
      );
    },
  );

  // 共有中のイベントで追加が断られたときは、チェックを付けていても、実行列へ入れない。
  it("leaves the execute list alone when a checked add was refused", () => {
    const harness = createHarness({ isItemAddRefused: () => true });
    harness.spies.setEventLists.mockImplementation(() => {});
    const { result } = renderHarness(harness);
    let focusResult:
      | ReturnType<typeof result.current.handleAddItemFromFocusMode>
      | undefined;
    act(() => {
      focusResult = result.current.handleAddItemFromFocusMode(
        {
          circle: "断られる追加",
          eventDate: DAY,
          block: "D",
          number: "04",
          title: "",
          price: null,
          quantity: 1,
          purchaseStatus: "None",
          remarks: "",
        },
        { addToExecuteList: true },
      );
    });
    expect(focusResult).toBeUndefined();
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([]);
    expect(harness.stores.eventLists[EVENT]).toHaveLength(3);
  });

  it("updates priority stores together and keeps changed execute groups adjacent", async () => {
    const items = [
      shoppingItem("x1", { block: "X", number: "09", priorityLevel: "none" }),
      shoppingItem("a1", { priorityLevel: "priority" }),
      shoppingItem("a2", { priorityLevel: "highest" }),
    ];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      executeModeItems: {
        [EVENT]: { [DAY]: ["a1", "x1", "a2"] },
      },
    });
    const { result, rerender } = renderHarness(harness);

    await act(() => result.current.handleUpdateItemPriority("a1", "highest"));
    expect(
      harness.stores.eventLists[EVENT].find(({ id }) => id === "a1")
        ?.priorityLevel,
    ).toBe("highest");
    expect(harness.spies.commitApplicationSnapshotPatch).toHaveBeenCalledOnce();
    expect(harness.spies.setEventLists).not.toHaveBeenCalled();
    expect(harness.spies.setHallRouteSettings).not.toHaveBeenCalled();
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
    expect(harness.spies.notify).toHaveBeenCalledWith(
      "同じ訪問先の商品として追加しました。訪問順は変更していません。",
    );

    rerender({ ports: harness.createPorts() });
    harness.spies.setEventLists.mockClear();
    act(() =>
      result.current.handleUpdateHallOrderForPriorityChangeFromEdit(
        "a1",
        "highest",
        "priority",
      ),
    );
    expect(harness.spies.setEventLists).not.toHaveBeenCalled();
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
    expect(harness.spies.notify).toHaveBeenCalledTimes(1);
  });

  // 監査 13番（D7。2026-12-26）：訪問リストの優先度は、選んだ時点で保存する。
  // 「キャンセル」「元に戻す」では戻らないことを、止めない表示で知らせる。
  it("says that a priority chosen in the visit list is saved at once, and only for a change", async () => {
    const harness = createHarness({
      eventLists: {
        [EVENT]: [
          shoppingItem("a1", { priorityLevel: "none" }),
          shoppingItem("a2", { block: "X", number: "09" }),
        ],
      },
      executeModeItems: { [EVENT]: { [DAY]: ["a1", "a2"] } },
    });
    const { result, rerender } = renderHarness(harness);

    await act(() => result.current.handleUpdateItemPriority("a1", "priority"));
    expect(
      harness.stores.eventLists[EVENT].find(({ id }) => id === "a1")
        ?.priorityLevel,
    ).toBe("priority");
    expect(harness.spies.announce.mock.calls).toEqual([
      [VISIT_LIST_PRIORITY_SAVED_NOTICE],
    ]);
    expect(VISIT_LIST_PRIORITY_SAVED_NOTICE).toBe(
      "優先度を保存しました。訪問リストの「キャンセル」「元に戻す」では戻りません。",
    );
    // It is not a message that stops the user.
    expect(harness.spies.notify).not.toHaveBeenCalled();

    // The same priority again changes nothing, and says nothing.
    rerender({ ports: harness.createPorts() });
    await act(() => result.current.handleUpdateItemPriority("a1", "priority"));
    expect(harness.spies.announce).toHaveBeenCalledTimes(1);
  });

  it("keeps priority and hall state unchanged when the atomic commit fails", async () => {
    const harness = createHarness();
    const beforeItems = structuredClone(harness.stores.eventLists);
    const beforeDefinitions = structuredClone(harness.stores.hallDefinitions);
    const ports = harness.createPorts();
    ports.persistence.commitApplicationSnapshotPatch = vi.fn(async () => {
      throw new Error("transaction aborted");
    });
    const { result } = renderHook(() => useMapEditorCommands(ports));

    await act(() => result.current.handleUpdateItemPriority("a1", "highest"));
    await act(async () => {
      await expect(
        result.current.handleUpdateHalls([polygonHall("replacement")]),
      ).rejects.toThrow("transaction aborted");
    });

    expect(harness.stores.eventLists).toEqual(beforeItems);
    expect(harness.stores.hallDefinitions).toEqual(beforeDefinitions);
    expect(harness.spies.setEventLists).not.toHaveBeenCalled();
    expect(harness.spies.setHallDefinitions).not.toHaveBeenCalled();
    expect(harness.spies.notify).not.toHaveBeenCalled();
    expect(harness.spies.announce).not.toHaveBeenCalled();
  });

  it("routes edit-origin priority changes to the mapless inventory when no polygon owns the item", async () => {
    const harness = createHarness({ getItemHallId: () => null });
    const { result } = renderHarness(harness);

    await act(() =>
      result.current.handleUpdateItemPriorityFromEdit("a1", "highest"),
    );

    expect(
      harness.stores.eventLists[EVENT].find(({ id }) => id === "a1")
        ?.priorityLevel,
    ).toBe("highest");
    expect(
      harness.stores.hallRouteSettings[EVENT][getMaplessKey(DAY)],
    ).toBeDefined();
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
  });

  it("notifies once after an edit-origin priority change merges into an existing visit", async () => {
    const items = [
      shoppingItem("a1", { priorityLevel: "priority" }),
      shoppingItem("b1", {
        block: "B",
        number: "02",
        priorityLevel: "none",
      }),
      shoppingItem("a2", { priorityLevel: "highest" }),
    ];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      executeModeItems: { [EVENT]: { [DAY]: ["a1", "b1", "a2"] } },
    });
    const { result } = renderHarness(harness);

    await act(() =>
      result.current.handleUpdateItemPriorityFromEdit("a1", "highest"),
    );

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "b1",
      "a2",
      "a1",
    ]);
    expect(harness.spies.notify).toHaveBeenCalledTimes(1);
  });

  it("updates only the active map block collection and rejects incomplete context", async () => {
    const harness = createHarness();
    const { result } = renderHarness(harness);
    const replacement = [block("更新")];

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.handleUpdateBlocks(replacement);
    });

    // 保存されたことを返す（パネルは、これを見てから閉じる）。
    expect(saved).toBe(true);
    expect(harness.stores.mapData[EVENT][MAP].blocks).toBe(replacement);
    expect(harness.stores.mapData[EVENT][MAP].maxRow).toBe(10);
    expect(harness.stores.mapData[EVENT]["別マップ"].blocks[0].name).toBe("別");

    const guarded = createHarness({ currentMapData: undefined });
    const guardedResult = renderHarness(guarded).result;
    await act(async () => {
      saved = await guardedResult.current.handleUpdateBlocks([block("拒否")]);
    });
    expect(saved).toBe(false);
    expect(guarded.spies.commitApplicationSnapshotPatch).not.toHaveBeenCalled();
  });

  // 調査報告書 2026-12-25 の 12番：保存が確認の画面で取り消されたことを、呼び出し元へ返す。
  it("reports a block save that was cancelled or failed as not saved", async () => {
    const harness = createHarness();
    const { result } = renderHarness(harness);
    const before = harness.stores.mapData[EVENT][MAP].blocks;
    const cancelled = new Error("cancelled");
    cancelled.name = "MutationCancelled";
    harness.spies.commitApplicationSnapshotPatch
      .mockRejectedValueOnce(cancelled)
      .mockRejectedValueOnce(new Error("保存に失敗"));

    for (const name of ["取消", "失敗"]) {
      let saved: boolean | undefined;
      await act(async () => {
        saved = await result.current.handleUpdateBlocks([block(name)]);
      });
      expect(saved).toBe(false);
    }
    expect(harness.stores.mapData[EVENT][MAP].blocks).toBe(before);
  });

  it("splits polygon and mapless halls while committing both route inventories", async () => {
    const harness = createHarness();
    const { result } = renderHarness(harness);
    const polygon = polygonHall("polygon", { blockNames: ["ignored"] });
    const manual = maplessHall("manual");

    await act(() => result.current.handleUpdateHalls([polygon, manual]));

    expect(harness.spies.setHallDefinitions).not.toHaveBeenCalled();
    expect(harness.spies.commitApplicationSnapshotPatch).toHaveBeenCalledOnce();
    expect(harness.spies.setHallRouteSettings).not.toHaveBeenCalled();
    expect(harness.stores.hallDefinitions[EVENT][MAP]).toEqual([
      expect.not.objectContaining({ blockNames: expect.anything() }),
    ]);
    expect(harness.stores.hallDefinitions[EVENT][getMaplessKey(DAY)]).toEqual([
      manual,
    ]);
    expect(harness.stores.hallRouteSettings[EVENT][MAP].hallOrder).toEqual([
      "polygon",
    ]);
    expect(
      harness.stores.hallRouteSettings[EVENT][getMaplessKey(DAY)].hallOrder,
    ).toEqual(["manual"]);
  });

  it("updates mapless halls as one paired definition/route command and fails closed without a date", async () => {
    const harness = createHarness();
    const { result } = renderHarness(harness);
    const halls = [maplessHall("manual-next")];

    await act(() => result.current.handleUpdateMaplessHalls(halls));
    expect(harness.stores.hallDefinitions[EVENT][getMaplessKey(DAY)]).toBe(
      halls,
    );
    expect(
      harness.stores.hallRouteSettings[EVENT][getMaplessKey(DAY)].hallOrder,
    ).toEqual(["manual-next"]);

    const guarded = createHarness({ activeEventDate: "" });
    const guardedResult = renderHarness(guarded).result;
    await act(() => guardedResult.current.handleUpdateMaplessHalls(halls));
    expect(guarded.spies.setHallDefinitions).not.toHaveBeenCalled();
    expect(guarded.spies.setHallRouteSettings).not.toHaveBeenCalled();
  });

  it("clones and remaps mapless and polygon hall inventories for valid target dates", async () => {
    const harness = createHarness({
      getMapTabForDate: (date) =>
        date === "2日目" ? "map-2" : date === "3日目" ? "map-3" : null,
    });
    const { result, rerender } = renderHarness(harness);

    await act(() =>
      result.current.handleSyncMaplessHallsToOtherDates(["2日目"]),
    );
    const maplessClone =
      harness.stores.hallDefinitions[EVENT][getMaplessKey("2日目")][0];
    expect(maplessClone.id).not.toBe("manual");
    expect(
      harness.stores.hallRouteSettings[EVENT][getMaplessKey("2日目")].hallOrder,
    ).toEqual([maplessClone.id]);

    rerender({ ports: harness.createPorts() });
    await act(() =>
      result.current.handleSyncPolygonHallsToOtherDates(["3日目", "対象外"]),
    );
    const polygonClone = harness.stores.hallDefinitions[EVENT]["map-3"][0];
    expect(polygonClone.id).not.toBe("polygon");
    expect(harness.stores.hallRouteSettings[EVENT]["map-3"].hallOrder).toEqual([
      polygonClone.id,
    ]);
  });

  it("bounds vertex selection, toggles duplicates, and commits sorted vertices", () => {
    const editingData = { hallId: "editing" };
    const harness = createHarness();
    const { result, rerender } = renderHarness(harness);

    act(() => result.current.handleStartVertexSelection(editingData));
    expect(harness.stores.hallDefinitionMode).toBe(false);
    rerender({ ports: harness.createPorts() });
    act(() => {
      [
        [1, 1],
        [0, 0],
        [1, 0],
        [0, 1],
        [2, 2],
        [2, 1],
        [9, 9],
      ].forEach(([row, col]) =>
        clickCell(harness.selectionEventTarget, row, col),
      );
    });
    expect(harness.stores.vertexSelectionMode?.clickedVertices).toHaveLength(6);
    act(() => clickCell(harness.selectionEventTarget, 2, 2));
    expect(harness.stores.vertexSelectionMode?.clickedVertices).toHaveLength(5);

    rerender({ ports: harness.createPorts() });
    act(() => result.current.handleConfirmVertexSelection());
    expect(harness.stores.pendingVertexSelection).toEqual({
      vertices: sortMapEditorVerticesNonCrossing([
        { row: 1, col: 1 },
        { row: 0, col: 0 },
        { row: 1, col: 0 },
        { row: 0, col: 1 },
        { row: 2, col: 1 },
      ]),
      editingData,
    });
    expect(harness.stores.vertexSelectionMode).toBeNull();
    expect(harness.stores.hallDefinitionMode).toBe(true);
  });

  it("removes only the last selected vertex with undo and does nothing when none is left", () => {
    const harness = createHarness();
    const { result, rerender } = renderHarness(harness);

    act(() => result.current.handleStartVertexSelection({ hallId: "undo" }));
    rerender({ ports: harness.createPorts() });
    act(() => {
      [
        [0, 0],
        [0, 5],
        [5, 5],
      ].forEach(([row, col]) =>
        clickCell(harness.selectionEventTarget, row, col),
      );
    });
    rerender({ ports: harness.createPorts() });
    act(() => result.current.handleUndoVertexSelection());
    expect(harness.stores.vertexSelectionMode?.clickedVertices).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 5 },
    ]);

    for (let count = 0; count < 3; count++) {
      rerender({ ports: harness.createPorts() });
      act(() => result.current.handleUndoVertexSelection());
    }
    expect(harness.stores.vertexSelectionMode?.clickedVertices).toEqual([]);
    expect(harness.stores.pendingVertexSelection).toBeNull();
  });

  it("commits non-crossing vertices in click order so concave halls keep their shape", () => {
    const editingData = { hallId: "l-shape" };
    const harness = createHarness();
    const { result, rerender } = renderHarness(harness);
    const lShapeClickOrder = [
      { row: 0, col: 0 },
      { row: 0, col: 20 },
      { row: 5, col: 20 },
      { row: 5, col: 5 },
      { row: 10, col: 5 },
      { row: 10, col: 0 },
    ];

    act(() => result.current.handleStartVertexSelection(editingData));
    rerender({ ports: harness.createPorts() });
    act(() => {
      lShapeClickOrder.forEach(({ row, col }) =>
        clickCell(harness.selectionEventTarget, row, col),
      );
    });
    rerender({ ports: harness.createPorts() });
    act(() => result.current.handleConfirmVertexSelection());

    expect(harness.stores.pendingVertexSelection).toEqual({
      vertices: lShapeClickOrder,
      editingData,
    });
    expect(sortMapEditorVerticesNonCrossing(lShapeClickOrder)).not.toEqual(
      lShapeClickOrder,
    );
  });

  it("emits explicit rollback payloads when editing selections are cancelled", () => {
    const vertexEditingData = { hallId: "existing" };
    const cellEditingData = editingSnapshot();
    const harness = createHarness({
      vertexSelectionMode: {
        clickedVertices: [{ row: 1, col: 1 }],
        editingData: vertexEditingData,
      },
      cellSelectionMode: {
        type: "individual",
        clickedCells: [{ row: 2, col: 2 }],
        editingBlockData: cellEditingData,
        selectionRequestKey: cellEditingData.selectionRequestKey,
      },
    });
    const { result } = renderHarness(harness);

    act(() => {
      result.current.handleCancelVertexSelection();
      result.current.handleCancelCellSelection();
    });

    expect(harness.stores.pendingVertexSelection).toEqual({
      vertices: [],
      editingData: vertexEditingData,
    });
    expect(harness.stores.pendingCellSelection).toEqual({
      type: "cancelled",
      cells: [],
      editingData: cellEditingData,
      selectionRequestKey: cellEditingData.selectionRequestKey,
    });
    expect(harness.stores.vertexSelectionMode).toBeNull();
    expect(harness.stores.cellSelectionMode).toBeNull();
    expect(harness.spies.finishCellSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        selectionRequestKey: cellEditingData.selectionRequestKey,
      }),
      cellEditingData.selectionRequestKey,
    );
    expect(harness.stores.hallDefinitionMode).toBe(true);
    expect(harness.stores.blockDefinitionMode).toBe(true);
  });

  it("commits cell selections and removes both event listeners on unmount", () => {
    const editingData = editingSnapshot();
    const harness = createHarness();
    const { result, rerender, unmount } = renderHarness(harness);

    act(() =>
      result.current.handleStartCellSelection("individual", editingData),
    );
    expect(harness.spies.startCellSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        selectionRequestKey: editingData.selectionRequestKey,
        editingBlockData: editingData,
      }),
    );
    rerender({ ports: harness.createPorts() });
    act(() => {
      clickCell(harness.selectionEventTarget, 3, 4);
      clickCell(harness.selectionEventTarget, 5, 6);
      clickCell(harness.selectionEventTarget, 3, 4);
    });
    expect(harness.stores.cellSelectionMode?.clickedCells).toEqual([
      { row: 5, col: 6 },
    ]);

    rerender({ ports: harness.createPorts() });
    act(() => result.current.handleConfirmCellSelection());
    expect(harness.stores.pendingCellSelection).toEqual({
      type: "individual",
      selectionRequestKey: editingData.selectionRequestKey,
      cells: [{ row: 5, col: 6 }],
      editingData,
    });

    expect(harness.spies.finishCellSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        selectionRequestKey: editingData.selectionRequestKey,
      }),
      editingData.selectionRequestKey,
    );

    const cellCallsBeforeUnmount =
      harness.spies.toggleCellSelection.mock.calls.length;
    const vertexCallsBeforeUnmount =
      harness.spies.toggleVertexSelection.mock.calls.length;
    unmount();
    act(() => clickCell(harness.selectionEventTarget, 8, 8));
    expect(harness.spies.toggleCellSelection).toHaveBeenCalledTimes(
      cellCallsBeforeUnmount,
    );
    expect(harness.spies.toggleVertexSelection).toHaveBeenCalledTimes(
      vertexCallsBeforeUnmount,
    );
  });
});

it("atomically saves the displayed draft and allocates one clone per actual destination", async () => {
  const harness = createHarness();
  const ports = harness.createPorts();
  ports.selectors.getMapTabForDate = (date) =>
    date === DAY ? MAP : "shared-target";
  const { result } = renderHook(() => useMapEditorCommands(ports));
  const draft = [
    polygonHall("polygon", { name: "編集直後" }),
    maplessHall("manual"),
  ];
  await act(async () => {
    await result.current.handleSyncPolygonHallsToOtherDates(
      [DAY, "2日目", "3日目"],
      draft,
    );
  });
  expect(harness.spies.commitApplicationSnapshotPatch).toHaveBeenCalledOnce();
  const source = harness.stores.hallDefinitions[EVENT][MAP][0];
  const target = harness.stores.hallDefinitions[EVENT]["shared-target"][0];
  expect(source).toMatchObject({ id: "polygon", name: "編集直後" });
  expect(target).toMatchObject({ name: "編集直後" });
  expect(target.id).not.toBe(source.id);
  expect(harness.stores.hallDefinitions[EVENT][getMaplessKey(DAY)]).toEqual([
    maplessHall("manual"),
  ]);
  expect(harness.spies.commitApplicationSnapshotPatch.mock.calls[0][2]).toEqual(
    {
      routeDays: {
        [EVENT]: {
          [MAP]: [DAY],
          [getMaplessKey(DAY)]: [DAY],
          "shared-target": ["2日目", "3日目"],
        },
      },
      polygonHallSyncTargets: { [EVENT]: ["shared-target"] },
    },
  );
  expect(
    harness.stores.hallRouteSettings[EVENT]["shared-target"].hallOrder,
  ).toEqual([target.id]);
});

it("rejects stale block, cell and vertex results even after the same map key is reused", async () => {
  const harness = createHarness();
  const session = {
    sessionId: "old-owner",
    eventName: EVENT,
    eventGeneration: 0,
    day: DAY,
    mapKey: MAP,
    editorKind: "block-definition" as const,
  };
  let ports = harness.createPorts();
  ports = {
    ...ports,
    state: {
      ...ports.state,
      editorSession: session,
      cellSelectionMode: {
        type: "corner",
        clickedCells: [],
        editingBlockData: editingSnapshot(session.sessionId),
        selectionRequestKey: `${session.sessionId}:2`,
        session,
      },
      vertexSelectionMode: {
        clickedVertices: [],
        editingData: { name: "保持" },
        session,
      },
    },
  };
  const hook = renderHook(() => useMapEditorCommands(ports));
  const old = hook.result.current;
  ports = {
    ...ports,
    state: {
      ...ports.state,
      editorSession: { ...session, sessionId: "replacement-owner" },
    },
  };
  hook.rerender();
  act(() => {
    void old.handleUpdateBlocks([block("旧ブロック")], session);
    old.handleConfirmCellSelection();
    old.handleCancelCellSelection();
    old.handleConfirmVertexSelection();
    old.handleCancelVertexSelection();
  });
  expect(harness.spies.commitApplicationSnapshotPatch).not.toHaveBeenCalled();
  expect(harness.stores.pendingCellSelection).toBeNull();
  expect(harness.stores.pendingVertexSelection).toBeNull();
  const status = await old.handleUpdateHalls([polygonHall("old")], {
    ...session,
    editorKind: "hall-definition",
  });
  expect(status).toEqual({ status: "cancelled" });
  expect(harness.spies.commitApplicationSnapshotPatch).not.toHaveBeenCalled();
});

it("normalizes confirmation cancellation and exposes synchronous write ownership", async () => {
  const harness = createHarness();
  const ports = harness.createPorts();
  let reject!: (error: Error) => void;
  ports.persistence.commitApplicationSnapshotPatch = vi.fn(
    () =>
      new Promise<void>((_resolve, rejectPromise) => {
        reject = rejectPromise;
      }),
  );
  const { result } = renderHook(() => useMapEditorCommands(ports));
  const write = result.current.handleUpdateHalls([polygonHall("draft")]);
  expect(result.current.isEditorWritePending()).toBe(true);
  await expect(
    result.current.handleUpdateHalls([polygonHall("duplicate")]),
  ).resolves.toEqual({ status: "cancelled" });
  reject(Object.assign(new Error("取消"), { name: "MutationCancelled" }));
  await expect(write).resolves.toEqual({ status: "cancelled" });
  expect(result.current.isEditorWritePending()).toBe(false);
  expect(
    ports.persistence.commitApplicationSnapshotPatch,
  ).toHaveBeenCalledOnce();
});

it.each([
  { dates: [DAY], targetDays: [] },
  { dates: [DAY, "１日目", "１日目"], targetDays: ["１日目"] },
])(
  "keeps source-map synchronization scoped to distinct destination days ($targetDays)",
  async ({ dates, targetDays }) => {
    const harness = createHarness();
    const ports = harness.createPorts();
    ports.selectors.getMapTabForDate = () => MAP;
    const { result } = renderHook(() => useMapEditorCommands(ports));
    const draft = [polygonHall("polygon"), maplessHall("manual")];
    await act(async () => {
      await result.current.handleSyncPolygonHallsToOtherDates(dates, draft);
    });
    expect(harness.spies.commitApplicationSnapshotPatch).toHaveBeenCalledOnce();
    expect(harness.stores.hallDefinitions[EVENT][MAP]).toEqual([draft[0]]);
    expect(harness.stores.hallDefinitions[EVENT][getMaplessKey(DAY)]).toEqual([
      draft[1],
    ]);
    expect(
      harness.spies.commitApplicationSnapshotPatch.mock.calls[0][2],
    ).toEqual({
      routeDays: {
        [EVENT]: {
          [MAP]: [DAY, ...targetDays],
          [getMaplessKey(DAY)]: [DAY],
        },
      },
      ...(targetDays.length
        ? { polygonHallSyncTargetDays: { [EVENT]: { [MAP]: targetDays } } }
        : {}),
    });
  },
);

it("forwards the captured key when cancelling a cell selection without a snapshot", () => {
  const harness = createHarness({
    cellSelectionMode: {
      type: "corner",
      clickedCells: [],
      selectionRequestKey: "captured:1",
    },
  });
  const { result } = renderHarness(harness);
  act(() => result.current.handleCancelCellSelection());
  expect(harness.spies.finishCellSelection).toHaveBeenCalledWith(
    null,
    "captured:1",
  );
});

it("does not manufacture a selection key when there is no active selection", () => {
  const harness = createHarness();
  const { result } = renderHarness(harness);
  act(() => {
    result.current.handleConfirmCellSelection();
    result.current.handleCancelCellSelection();
  });
  expect(harness.spies.finishCellSelection).not.toHaveBeenCalled();
});

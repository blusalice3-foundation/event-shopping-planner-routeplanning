import {
  buildShoppingDragLayout,
  resolveShoppingDragPlacement,
  type ShoppingDragMoveContext,
  type ShoppingDragPresentation,
} from "../../features/shopping-list/drag/shoppingDrag";
import { projectItemsToExecutionVisits as projectVisits } from "../../utils/visitProjection";
import {
  buildExecutionPlacementVisitKey,
  isSameExecutionPlacementGroup,
} from "../../utils/executionPlacement";
const projectItemsToExecutionVisits = (items: readonly ShoppingItem[]) =>
  projectVisits(items, buildExecutionPlacementVisitKey);
// @vitest-environment jsdom

import { emptyApplicationSnapshot as emptyApplicationSnapshotForImport } from "../state/useApplicationSnapshot";
import { projectConsistencySnapshot } from "../../features/consistency/domain/projection";
import { rememberItemUpdateBaseline } from "../../utils/itemUpdateBaseline";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { Suspense, startTransition, useRef, useState } from "react";
import ShoppingList from "../../components/ShoppingList";
import { useListInteractionState } from "../../features/lists/hooks/useListInteractionState";
import { buildRangePresentation } from "../../features/lists/domain/rangeSelection";
import { describe, expect, it, vi } from "vitest";
import type {
  DayModeState,
  EventMetadata,
  ExecuteModeItems,
  ShoppingItem,
} from "../../types/item";
import { getItemKey } from "../../utils/itemComparison";
import type { PendingDuplicateEventImport } from "../state/appOverlayTypes";
import { createEventConsistency } from "../../types/consistency";
import { createEventUpdateOperationRegistry } from "./eventUpdateOperation";
import {
  useShoppingItemMutationCommands,
  type BulkAddItemInput,
  type ShoppingItemMutationActionPort,
  type ShoppingItemMutationCommandPorts,
  type ShoppingItemMutationStatePort,
} from "./useShoppingItemMutationCommands";

import type {
  ApplicationShoppingMove,
  PersistenceSnapshot,
} from "../ports/PersistenceCommandPort";
import {
  planShoppingMove,
  shoppingMoveInitialDayMergeSignature,
  shoppingMovePlacementBaseline,
  shoppingMoveVisitBaseline,
} from "./shoppingMoveMutation";
const EVENT = "event-a";
const DAY = "day-1";
const PADDED_DAY = ` \u3000${DAY}\u3000 `;

const item = (
  id: string,
  overrides: Partial<ShoppingItem> = {},
): ShoppingItem => ({
  id,
  circle: `circle-${id}`,
  eventDate: DAY,
  block: "A",
  number: "1",
  title: `title-${id}`,
  price: null,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  ...overrides,
});

const bulkItem = (
  circle: string,
  overrides: Partial<BulkAddItemInput> = {},
): BulkAddItemInput => ({
  circle,
  eventDate: DAY,
  block: "A",
  number: "1",
  title: `title-${circle}`,
  price: null,
  quantity: 1,
  remarks: "",
  ...overrides,
});

interface HarnessStores {
  eventLists: Record<string, ShoppingItem[]>;
  eventMetadata: Record<string, EventMetadata>;
  dayModes: Record<string, DayModeState>;
  executeModeItems: Record<string, ExecuteModeItems>;
  recentlyChangedItemIds: Set<string>;
  pendingDuplicateEvent: PendingDuplicateEventImport | null;
  blockSortDirection: "asc" | "desc" | null;
  candidateNumberSortDirection: "asc" | "desc" | null;
}

interface HarnessOptions extends Partial<
  Pick<
    ShoppingItemMutationStatePort,
    | "activeEventName"
    | "activeEventDate"
    | "eventLists"
    | "eventMetadata"
    | "dayModes"
    | "items"
    | "selectedItemIds"
    | "selectedBlockFilters"
    | "blockSortDirection"
    | "candidateNumberSortDirection"
    | "itemToDelete"
  >
> {
  executeModeItems?: Record<string, ExecuteModeItems>;
  spaceGroupDragItemIds?: readonly string[] | null;
  replayEventListUpdater?: boolean;
  replayExecuteUpdater?: boolean;
  areItemsInSameHall?: (
    firstItemId: string,
    secondItemId: string,
    eventDate: string,
  ) => boolean;
  areItemsInSameHallGroup?: (
    firstItemId: string,
    secondItemId: string,
    eventDate: string,
  ) => boolean;
}

const createHarness = (options: HarnessOptions = {}) => {
  const activeEventName = Object.prototype.hasOwnProperty.call(
    options,
    "activeEventName",
  )
    ? (options.activeEventName ?? null)
    : EVENT;
  const defaultItems = [item("one")];
  const initialEventLists =
    options.eventLists ??
    (activeEventName ? { [activeEventName]: defaultItems } : {});
  const stores: HarnessStores = {
    eventLists: initialEventLists,
    eventMetadata: options.eventMetadata ?? {},
    dayModes:
      options.dayModes ??
      (activeEventName ? { [activeEventName]: { [DAY]: "edit" } } : {}),
    executeModeItems: options.executeModeItems ?? {},
    recentlyChangedItemIds: new Set(),
    pendingDuplicateEvent: null,
    blockSortDirection: options.blockSortDirection ?? null,
    candidateNumberSortDirection: options.candidateNumberSortDirection ?? null,
  };
  const executeModeItemsRef = { current: stores.executeModeItems };
  const eventListsRef = { current: stores.eventLists };
  const spaceGroupDragItemIdsRef = {
    current: options.spaceGroupDragItemIds ?? null,
  };
  const eventUpdatePreviewEpochRef = { current: 0 };

  const setEventLists = vi.fn(
    (
      updater: (
        current: Record<string, ShoppingItem[]>,
      ) => Record<string, ShoppingItem[]>,
    ) => {
      const previous = stores.eventLists;
      const next = updater(previous);
      if (options.replayEventListUpdater) updater(previous);
      stores.eventLists = next;
      eventListsRef.current = stores.eventLists;
    },
  );
  const setEventMetadata = vi.fn(
    (
      updater: (
        current: Record<string, EventMetadata>,
      ) => Record<string, EventMetadata>,
    ) => {
      stores.eventMetadata = updater(stores.eventMetadata);
    },
  );
  const setDayModes = vi.fn(
    (
      updater: (
        current: Record<string, DayModeState>,
      ) => Record<string, DayModeState>,
    ) => {
      stores.dayModes = updater(stores.dayModes);
    },
  );
  const updateExecuteModeItems = vi.fn(
    (
      updater: (
        current: Record<string, ExecuteModeItems>,
      ) => Record<string, ExecuteModeItems>,
    ) => {
      const previous = stores.executeModeItems;
      const next = updater(previous);
      if (options.replayExecuteUpdater) updater(previous);
      stores.executeModeItems = next;
      executeModeItemsRef.current = stores.executeModeItems;
    },
  );
  const setRecentlyChangedItemIds = vi.fn(
    (updater: (current: Set<string>) => Set<string>) => {
      stores.recentlyChangedItemIds = updater(stores.recentlyChangedItemIds);
    },
  );
  const openDuplicateEvent = vi.fn((value: PendingDuplicateEventImport) => {
    stores.pendingDuplicateEvent = value;
  });
  const openEvent = vi.fn();
  const showImport = vi.fn();
  const clearRangeSelection = vi.fn();
  const clearSelection = vi.fn();
  const removeSelectedItemIds = vi.fn();
  const queueShoppingMovePatch = vi.fn<
    ShoppingItemMutationActionPort["queueShoppingMovePatch"]
  >((input) => {
    if (input.eventListItems) {
      stores.eventLists = {
        ...stores.eventLists,
        [input.eventName]: [...input.eventListItems],
      };
      eventListsRef.current = stores.eventLists;
    }
    if (input.executeModeItems) {
      stores.executeModeItems = {
        ...stores.executeModeItems,
        [input.eventName]: input.executeModeItems,
      };
      executeModeItemsRef.current = stores.executeModeItems;
    }
    return {
      status: "accepted",
      operationId: "operation",
      moveId: "operation:move:1",
    };
  });
  const setSortState = vi.fn();
  const setBlockSortDirection = vi.fn((value: "asc" | "desc" | null) => {
    stores.blockSortDirection = value;
  });
  const setCandidateNumberSortDirection = vi.fn(
    (value: "asc" | "desc" | null) => {
      stores.candidateNumberSortDirection = value;
    },
  );
  const confirmItemDelete = vi.fn();
  const notify = vi.fn();
  const areItemsInSameHall = vi.fn(options.areItemsInSameHall ?? (() => true));
  const areItemsInSameHallGroup = vi.fn(
    options.areItemsInSameHallGroup ?? (() => true),
  );

  const actions: ShoppingItemMutationActionPort = {
    setEventLists,
    setEventMetadata,
    setDayModes,
    updateExecuteModeItems,
    setRecentlyChangedItemIds,
    openDuplicateEvent,
    clearRangeSelection,
    clearSelection,
    removeSelectedItemIds,
    queueShoppingMovePatch,
    setSortState,
    setBlockSortDirection,
    setCandidateNumberSortDirection,
    confirmItemDelete,
    navigation: { openEvent, showImport },
  };
  const state: ShoppingItemMutationStatePort = {
    activeEventName,
    activeEventDate: options.activeEventDate ?? DAY,
    eventLists: initialEventLists,
    eventListsRef,
    eventMetadata: stores.eventMetadata,
    dayModes: stores.dayModes,
    items:
      options.items ??
      (activeEventName ? initialEventLists[activeEventName] || [] : []),
    selectedItemIds: options.selectedItemIds ?? new Set(),
    selectedBlockFilters: options.selectedBlockFilters ?? new Set(),
    blockSortDirection: options.blockSortDirection ?? null,
    candidateNumberSortDirection: options.candidateNumberSortDirection ?? null,
    itemToDelete: options.itemToDelete ?? null,
    executeModeItemsRef,
    spaceGroupDragItemIdsRef,
    eventUpdatePreviewEpochRef,
  };
  const ports: ShoppingItemMutationCommandPorts = {
    state,
    actions,
    selectors: { areItemsInSameHall, areItemsInSameHallGroup },
    alerts: { notify },
    persistence: {
      commitApplicationSnapshotPatch: vi.fn<
        NonNullable<
          ShoppingItemMutationCommandPorts["persistence"]
        >["commitApplicationSnapshotPatch"]
      >(async (patch) => {
        Object.assign(stores, patch);
        eventListsRef.current = stores.eventLists;
        executeModeItemsRef.current = stores.executeModeItems;
      }),
    },
  };

  return {
    ports,
    stores,
    refs: {
      eventListsRef,
      executeModeItemsRef,
      spaceGroupDragItemIdsRef,
      eventUpdatePreviewEpochRef,
    },
    spies: {
      setEventLists,
      setEventMetadata,
      setDayModes,
      updateExecuteModeItems,
      setRecentlyChangedItemIds,
      openDuplicateEvent,
      openEvent,
      showImport,
      clearRangeSelection,
      clearSelection,
      removeSelectedItemIds,
      queueShoppingMovePatch,
      setSortState,
      setBlockSortDirection,
      setCandidateNumberSortDirection,
      confirmItemDelete,
      notify,
      areItemsInSameHall,
      areItemsInSameHallGroup,
    },
  };
};

const frozenDrag = (
  sourceColumn: "execute" | "candidate",
  targetColumn: "execute" | "candidate",
  requestedIds: readonly string[],
  effectiveIds: readonly string[],
  sourceItems: ShoppingItem[],
): ShoppingDragMoveContext => ({
  token: Symbol(),
  eventName: EVENT,
  day: DAY,
  generation: 0,
  sourceColumn,
  targetColumn,
  requestedIds,
  effectiveIds,
  sourceVisits: projectItemsToExecutionVisits(sourceItems).map((visit) => ({
    key: visit.key,
    ids: visit.itemIds,
  })),
  operation: "selection",
  isCurrent: () => true,
});

describe("useShoppingItemMutationCommands", () => {
  it.each(["execute", "focus"] as const)(
    "rejects new drag and vertical moves in %s mode without queue, selection, or sort effects",
    (mode) => {
      const items = [item("a", { number: "1" }), item("b", { number: "2" })];
      const harness = createHarness({
        eventLists: { [EVENT]: items },
        items,
        dayModes: { [EVENT]: { [DAY]: mode } },
        executeModeItems: { [EVENT]: { [DAY]: ["a", "b"] } },
        selectedItemIds: new Set(["a"]),
        spaceGroupDragItemIds: ["a"],
        blockSortDirection: "asc",
      });
      const before = structuredClone(harness.stores);
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(harness.ports),
      );
      act(() => {
        result.current.moveItem("a", "b", "execute", "execute");
        result.current.moveItem(
          "a",
          "b",
          "execute",
          "execute",
          frozenDrag("execute", "execute", ["a"], ["a"], items),
        );
        result.current.moveItemUp("b", "execute");
        result.current.moveItemDown("a", "execute");
      });
      expect(harness.stores).toEqual(before);
      expect(harness.refs.spaceGroupDragItemIdsRef.current).toEqual(["a"]);
      for (const spy of Object.values(harness.spies))
        expect(spy).not.toHaveBeenCalled();
      expect(
        harness.ports.persistence.commitApplicationSnapshotPatch,
      ).not.toHaveBeenCalled();
    },
  );

  it.each(["execute", "focus"] as const)(
    "rejects callbacks and gestures captured in edit mode after changing to %s",
    (mode) => {
      const items = [item("a", { number: "1" }), item("b", { number: "2" })];
      const harness = createHarness({
        eventLists: { [EVENT]: items },
        items,
        executeModeItems: { [EVENT]: { [DAY]: ["a", "b"] } },
      });
      const { result, rerender } = renderHook(
        ({ dayModes }) =>
          useShoppingItemMutationCommands({
            ...harness.ports,
            state: { ...harness.ports.state, dayModes },
          }),
        { initialProps: { dayModes: harness.stores.dayModes } },
      );
      const captured = result.current;
      const drag = frozenDrag("execute", "execute", ["a"], ["a"], items);
      const before = structuredClone(harness.stores);
      rerender({ dayModes: { [EVENT]: { [DAY]: mode } } });
      act(() => {
        captured.moveItem("a", "b", "execute", "execute", drag);
        captured.moveItem("a", "b", "execute", "execute");
        captured.moveItemUp("b", "execute");
        captured.moveItemDown("a", "execute");
        result.current.moveItemDown("a", "execute");
      });
      expect(harness.stores).toEqual(before);
      for (const spy of Object.values(harness.spies))
        expect(spy).not.toHaveBeenCalled();
      expect(
        harness.ports.persistence.commitApplicationSnapshotPatch,
      ).not.toHaveBeenCalled();
    },
  );

  it.each(["execute", "focus"] as const)(
    "keeps committed %s mode guarded when an edit render is abandoned",
    (mode) => {
      const items = [item("a", { number: "1" }), item("b", { number: "2" })];
      const harness = createHarness({
        eventLists: { [EVENT]: items },
        items,
        executeModeItems: { [EVENT]: { [DAY]: ["a", "b"] } },
      });
      const suspendedRender = vi.fn();
      const pending = new Promise<void>(() => {});
      const { result, rerender } = renderHook(
        ({ dayModes, suspended }) => {
          const commands = useShoppingItemMutationCommands({
            ...harness.ports,
            state: { ...harness.ports.state, dayModes },
          });
          if (suspended) {
            suspendedRender();
            throw pending;
          }
          return commands;
        },
        {
          initialProps: { dayModes: harness.stores.dayModes, suspended: false },
          wrapper: ({ children }) => (
            <Suspense fallback={null}>{children}</Suspense>
          ),
        },
      );
      const captured = result.current;
      rerender({ dayModes: { [EVENT]: { [DAY]: mode } }, suspended: false });
      const committed = result.current;
      const before = structuredClone(harness.stores);
      act(() => {
        startTransition(() =>
          rerender({ dayModes: harness.stores.dayModes, suspended: true }),
        );
      });
      expect(suspendedRender).toHaveBeenCalled();
      expect(result.current).toBe(committed);
      act(() => {
        captured.moveItem(
          "a",
          "b",
          "execute",
          "execute",
          frozenDrag("execute", "execute", ["a"], ["a"], items),
        );
        captured.moveItem("a", "b", "execute", "execute");
        captured.moveItemUp("b", "execute");
        captured.moveItemDown("a", "execute");
      });
      expect(harness.stores).toEqual(before);
      for (const spy of Object.values(harness.spies))
        expect(spy).not.toHaveBeenCalled();
      expect(
        harness.ports.persistence.commitApplicationSnapshotPatch,
      ).not.toHaveBeenCalled();
    },
  );

  it("keeps committed edit moves available when an execute render is abandoned", () => {
    const items = [item("a", { number: "1" }), item("b", { number: "2" })];
    // 段階3 9-A：候補列の▲▼は廃止したため、実行列の▲▼で確かめる。
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: { [EVENT]: { [DAY]: ["a", "b"] } },
    });
    const suspendedRender = vi.fn();
    const pending = new Promise<void>(() => {});
    const { result, rerender } = renderHook(
      ({ dayModes, suspended }) => {
        const commands = useShoppingItemMutationCommands({
          ...harness.ports,
          state: { ...harness.ports.state, dayModes },
        });
        if (suspended) {
          suspendedRender();
          throw pending;
        }
        return commands;
      },
      {
        initialProps: { dayModes: harness.stores.dayModes, suspended: false },
        wrapper: ({ children }) => (
          <Suspense fallback={null}>{children}</Suspense>
        ),
      },
    );
    const committed = result.current;
    act(() => {
      startTransition(() =>
        rerender({
          dayModes: { [EVENT]: { [DAY]: "execute" } },
          suspended: true,
        }),
      );
    });
    expect(suspendedRender).toHaveBeenCalled();
    expect(result.current).toBe(committed);
    act(() => committed.moveItemDown("a", "execute"));
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual(["b", "a"]);
    expect(harness.spies.queueShoppingMovePatch).toHaveBeenCalledOnce();
  });

  it.each(["event", "day"] as const)(
    "rejects move callbacks retained from a different active %s",
    (changedScope) => {
      const items = [item("a", { number: "1" }), item("b", { number: "2" })];
      const harness = createHarness({ eventLists: { [EVENT]: items }, items });
      const { result, rerender } = renderHook(
        ({ state }) =>
          useShoppingItemMutationCommands({ ...harness.ports, state }),
        { initialProps: { state: harness.ports.state } },
      );
      const captured = result.current;
      const before = structuredClone(harness.stores);
      rerender({
        state: {
          ...harness.ports.state,
          ...(changedScope === "event"
            ? { activeEventName: "other-event" }
            : { activeEventDate: "other-day" }),
        },
      });
      act(() => {
        captured.moveItem("b", "a", "candidate", "candidate");
        captured.moveItemUp("b", "candidate");
        captured.moveItemDown("a", "candidate");
      });
      expect(harness.stores).toEqual(before);
      for (const spy of Object.values(harness.spies))
        expect(spy).not.toHaveBeenCalled();
    },
  );

  it.each(["event", "day"] as const)(
    "uses the displayed edit default when the %s mode bucket is missing",
    (missingBucket) => {
      for (const operation of ["drag", "up", "down"] as const) {
        const items = [item("a", { number: "1" }), item("b", { number: "2" })];
        // 段階3 9-A：候補列の並べ替えは廃止したため、実行列で確かめる。
        const harness = createHarness({
          eventLists: { [EVENT]: items },
          items,
          dayModes: missingBucket === "event" ? {} : { [EVENT]: {} },
          executeModeItems: { [EVENT]: { [DAY]: ["a", "b"] } },
        });
        const { result, unmount } = renderHook(() =>
          useShoppingItemMutationCommands(harness.ports),
        );
        act(() => {
          if (operation === "drag")
            result.current.moveItem("b", "a", "execute", "execute");
          else if (operation === "up")
            result.current.moveItemUp("b", "execute");
          else result.current.moveItemDown("a", "execute");
        });
        expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual(["b", "a"]);
        if (operation === "drag")
          expect(harness.spies.updateExecuteModeItems).toHaveBeenCalledOnce();
        else
          expect(harness.spies.queueShoppingMovePatch).toHaveBeenCalledOnce();
        unmount();
      }
    },
  );

  it.each(["candidate", "execute"] as const)(
    "supplies the accepted baseline for a second %s move before the screen rerenders",
    (sourceColumn) => {
      const x = item("x", { number: "1" });
      const y = item("y", { number: "2" });
      const z = item("z", { number: "3" });
      const target = item("target", { number: "4" });
      const targetColumn =
        sourceColumn === "candidate" ? "execute" : "candidate";
      const harness = createHarness({
        eventLists: { [EVENT]: [x, y, z, target] },
        executeModeItems: {
          [EVENT]: {
            [DAY]: sourceColumn === "execute" ? ["x", "y", "z"] : ["target"],
          },
        },
      });
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(harness.ports),
      );
      act(() => {
        result.current.moveItem(
          "x",
          "__END_OF_LIST__",
          targetColumn,
          sourceColumn,
          frozenDrag(sourceColumn, targetColumn, ["x"], ["x"], [x]),
        );
      });
      const afterFirstOrder = harness.refs.eventListsRef.current[EVENT].map(
        (entry) => entry.id,
      );
      const afterFirstExecute = [
        ...harness.refs.executeModeItemsRef.current[EVENT][DAY],
      ];
      // The render's eventLists/dayModes are deliberately unchanged. Both compute
      // inputs and their queue proof must use the synchronously accepted refs.
      // 段階3 9-A：候補列の中の並べ替えは廃止したため、候補側は2回目も列間移動。
      const secondTarget =
        sourceColumn === "candidate" ? "execute" : sourceColumn;
      act(() => {
        result.current.moveItem(
          "y",
          "__END_OF_LIST__",
          secondTarget,
          sourceColumn,
          frozenDrag(sourceColumn, secondTarget, ["y"], ["y"], [y]),
        );
      });
      expect(harness.spies.queueShoppingMovePatch).toHaveBeenCalledTimes(2);
      expect(
        harness.spies.queueShoppingMovePatch.mock.calls[1][0],
      ).toMatchObject({
        baselineItemIds: afterFirstOrder,
        baselineExecuteIds: afterFirstExecute,
      });
      expect(
        harness.refs.executeModeItemsRef.current[EVENT][DAY].includes("x"),
      ).toBe(sourceColumn === "candidate");
    },
  );

  it.each(["candidate", "execute"] as const)(
    "keeps both column controllers and later checks consistent while an accepted %s transfer saves",
    (sourceColumn) => {
      const moving = ["m1", "m2", "m3"].map((id, index) =>
        item(id, { number: String(index + 1) }),
      );
      const target = item("target", { number: "9" });
      const targetColumn =
        sourceColumn === "candidate" ? "execute" : "candidate";
      const context = frozenDrag(
        sourceColumn,
        targetColumn,
        ["m1", "m2", "m3"],
        ["m1", "m2", "m3"],
        moving,
      );
      const harness = createHarness({
        eventLists: { [EVENT]: [...moving, target] },
        executeModeItems: {
          [EVENT]: {
            [DAY]:
              sourceColumn === "execute"
                ? moving.map((entry) => entry.id)
                : ["target"],
          },
        },
      });
      let completeSave!: () => void;
      function TransferHarness() {
        const selection = useListInteractionState();
        const [, refresh] = useState(0);
        harness.spies.queueShoppingMovePatch.mockImplementation((input) => {
          completeSave = () => {
            if (input.eventListItems) {
              harness.stores.eventLists = {
                [EVENT]: [...input.eventListItems],
              };
              harness.refs.eventListsRef.current = harness.stores.eventLists;
            }
            if (input.executeModeItems) {
              harness.stores.executeModeItems = {
                [EVENT]: input.executeModeItems,
              };
              harness.refs.executeModeItemsRef.current =
                harness.stores.executeModeItems;
            }
            refresh((value) => value + 1);
          };
          return {
            status: "accepted",
            operationId: "save",
            moveId: "save:move:1",
          };
        });
        const commands = useShoppingItemMutationCommands({
          ...harness.ports,
          state: {
            ...harness.ports.state,
            eventLists: harness.stores.eventLists,
            selectedItemIds: selection.selectedItemIds,
          },
          actions: {
            ...harness.ports.actions,
            removeSelectedItemIds: selection.removeSelectedItemIds,
            clearRangeSelection: selection.clearRangeSelection,
          },
        });
        const executeIds = new Set(harness.stores.executeModeItems[EVENT][DAY]);
        return (
          <>
            <output data-testid="selection-state">
              {JSON.stringify({
                selected: [...selection.selectedItemIds].sort(),
                start: selection.rangeStart,
                end: selection.rangeEnd,
              })}
            </output>
            <button
              onClick={() =>
                commands.moveItem(
                  "m1",
                  "__END_OF_LIST__",
                  targetColumn,
                  sourceColumn,
                  context,
                )
              }
            >
              Move frozen range
            </button>
            {(["candidate", "execute"] as const).map((column) => (
              <ShoppingList
                key={column}
                items={harness.stores.eventLists[EVENT].filter(
                  (entry) =>
                    executeIds.has(entry.id) === (column === "execute"),
                )}
                onUpdateItem={vi.fn()}
                onMoveItem={commands.moveItem}
                onEditRequest={vi.fn()}
                onDeleteRequest={vi.fn()}
                selectedItemIds={selection.selectedItemIds}
                onSelectItem={(id, _column, presentation) =>
                  selection.selectItemForRange(id, presentation)
                }
                rangeStart={selection.rangeStart}
                rangeEnd={selection.rangeEnd}
                onToggleRangeSelection={selection.toggleRangeItemIdsSelection}
                columnType={column}
                currentDay={DAY}
                viewMode="edit"
                layoutMode="pc"
                showSpaceGroups={false}
                showHallGroups={false}
                forceFullListRenderer
                skipLimitedPurchaseForSingleQuantity
              />
            ))}
          </>
        );
      }
      render(<TransferHarness />);
      const checkbox = (id: string) =>
        screen.getByRole("checkbox", {
          name: `Select item circle-${id} - title-${id}`,
        });
      const readSelection = () =>
        JSON.parse(screen.getByTestId("selection-state").textContent!) as {
          selected: string[];
          start: { itemId: string } | null;
          end: unknown;
        };
      fireEvent.click(checkbox("target"));
      fireEvent.click(checkbox("m1"));
      fireEvent.click(checkbox("m3"));
      fireEvent.click(screen.getAllByTitle("範囲内のチェックを入れる")[0]);
      expect(readSelection().selected).toEqual(["m1", "m2", "m3", "target"]);
      for (const entry of moving) expect(checkbox(entry.id)).toBeChecked();

      fireEvent.click(
        screen.getByRole("button", { name: "Move frozen range" }),
      );
      expect(readSelection()).toEqual({
        selected: ["target"],
        start: null,
        end: null,
      });
      for (const entry of moving) expect(checkbox(entry.id)).not.toBeChecked();
      expect(checkbox("target")).toBeChecked();
      expect(
        screen.queryByTitle("範囲内のチェックを外す"),
      ).not.toBeInTheDocument();

      // The next check is accepted before persistence updates either column.
      fireEvent.click(checkbox("m1"));
      expect(checkbox("m1")).toBeChecked();
      expect(readSelection().selected).toEqual(["m1", "target"]);
      const laterStart = readSelection().start;
      act(() => completeSave());
      expect(checkbox("m1")).toBeChecked();
      expect(checkbox("m2")).not.toBeChecked();
      expect(checkbox("m3")).not.toBeChecked();
      expect(checkbox("target")).toBeChecked();
      expect(readSelection()).toEqual({
        selected: ["m1", "target"],
        start: laterStart,
        end: null,
      });
    },
  );

  it.each(["candidate", "execute"] as const)(
    "consumes only accepted %s transfers including expanded visit members",
    (sourceColumn) => {
      const x = item("x", { number: "2a" });
      const peer = item("peer", { number: "2a2" });
      const other = item("other", { number: "3a" });
      const targetColumn =
        sourceColumn === "candidate" ? "execute" : "candidate";
      const harness = createHarness({
        eventLists: { [EVENT]: [x, peer, other] },
        selectedItemIds: new Set(["x", "peer", "other"]),
        executeModeItems: {
          [EVENT]: { [DAY]: sourceColumn === "execute" ? ["x", "peer"] : [] },
        },
      });
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(harness.ports),
      );
      const context = frozenDrag(
        sourceColumn,
        targetColumn,
        ["x"],
        ["x", "peer"],
        [x, peer],
      );
      act(() =>
        result.current.moveItem(
          "x",
          "__END_OF_LIST__",
          targetColumn,
          sourceColumn,
          context,
        ),
      );

      expect(
        harness.spies.removeSelectedItemIds,
      ).toHaveBeenCalledExactlyOnceWith(["x", "peer"]);
      expect(harness.spies.clearRangeSelection).toHaveBeenCalledTimes(1);
      expect(harness.spies.clearSelection).not.toHaveBeenCalled();
      expect(harness.spies.setSortState).toHaveBeenCalledExactlyOnceWith(
        "Manual",
      );
      expect(
        harness.spies.setBlockSortDirection,
      ).toHaveBeenCalledExactlyOnceWith(null);
      expect(
        harness.spies.setCandidateNumberSortDirection,
      ).not.toHaveBeenCalled();
      expect(harness.spies.setEventLists).not.toHaveBeenCalled();
      expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
      expect(harness.spies.queueShoppingMovePatch).toHaveBeenCalledTimes(1);
      expect(
        harness.spies.queueShoppingMovePatch.mock.calls[0][0],
      ).toMatchObject({
        eventName: EVENT,
        day: DAY,
        eventGeneration: 0,
        sourceColumn,
        targetColumn,
        requestedIds: ["x"],
        effectiveIds: ["x", "peer"],
      });
    },
  );

  it.each(["candidate", "execute"] as const)(
    "ends a same-order %s drop range while retaining checks and sort",
    (column) => {
      // 段階3 9-A：候補列への落下は実行列から戻す場合だけ受け付ける。
      const source = column === "candidate" ? "execute" : column;
      const a = item("a", { number: "1" });
      const b = item("b", { number: "2" });
      const c = item("c", { number: "3" });
      const harness = createHarness({
        eventLists: { [EVENT]: [a, b, c] },
        selectedItemIds: new Set(["b", "c"]),
        executeModeItems: {
          [EVENT]: {
            [DAY]: column === "execute" ? ["a", "b", "c"] : ["b", "c"],
          },
        },
        spaceGroupDragItemIds: ["b", "c"],
        candidateNumberSortDirection: "desc",
      });
      harness.spies.queueShoppingMovePatch.mockReturnValue({
        status: "noop",
        reason: "same-order",
      });
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(harness.ports),
      );
      const context = frozenDrag(
        source,
        column,
        ["b", "c"],
        ["b", "c"],
        [b, c],
      );
      act(() =>
        result.current.moveItem(
          "b",
          "__END_OF_LIST__",
          column,
          source,
          context,
        ),
      );

      expect(harness.spies.queueShoppingMovePatch).toHaveBeenCalledTimes(1);
      expect(harness.spies.removeSelectedItemIds).not.toHaveBeenCalled();
      expect(harness.spies.clearSelection).not.toHaveBeenCalled();
      expect(harness.spies.clearRangeSelection).toHaveBeenCalledTimes(1);
      expect(harness.spies.setSortState).not.toHaveBeenCalled();
      expect(harness.spies.setBlockSortDirection).not.toHaveBeenCalled();
      expect(
        harness.spies.setCandidateNumberSortDirection,
      ).not.toHaveBeenCalled();
      expect(harness.stores.candidateNumberSortDirection).toBe("desc");
      expect(harness.refs.spaceGroupDragItemIdsRef.current).toEqual(["b", "c"]);
      expect(harness.spies.notify).not.toHaveBeenCalled();
      expect(harness.spies.setEventLists).not.toHaveBeenCalled();
      expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
      expect(harness.stores.eventLists[EVENT]).toEqual([a, b, c]);
    },
  );

  it.each(["candidate", "execute"] as const)(
    "preserves selection, endpoints and sort when the queue blocks a %s drop",
    (targetColumn) => {
      const a = item("a", { number: "1" });
      // 段階3 9-A：候補列への落下は実行列から戻す場合だけ受け付ける。
      const sourceColumn =
        targetColumn === "candidate" ? "execute" : "candidate";
      const harness = createHarness({
        eventLists: { [EVENT]: [a] },
        selectedItemIds: new Set(["a"]),
        spaceGroupDragItemIds: ["a"],
        executeModeItems: {
          [EVENT]: { [DAY]: sourceColumn === "execute" ? ["a"] : [] },
        },
      });
      harness.spies.queueShoppingMovePatch.mockReturnValue({
        status: "blocked",
        reason: "write-stop",
      });
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(harness.ports),
      );
      const context = frozenDrag(sourceColumn, targetColumn, ["a"], ["a"], [a]);
      act(() =>
        result.current.moveItem(
          "a",
          "__END_OF_LIST__",
          targetColumn,
          sourceColumn,
          context,
        ),
      );

      expect(harness.spies.queueShoppingMovePatch).toHaveBeenCalledTimes(1);
      expect(harness.spies.removeSelectedItemIds).not.toHaveBeenCalled();
      expect(harness.spies.clearRangeSelection).not.toHaveBeenCalled();
      expect(harness.spies.clearSelection).not.toHaveBeenCalled();
      expect(harness.spies.setSortState).not.toHaveBeenCalled();
      expect(harness.spies.setBlockSortDirection).not.toHaveBeenCalled();
      expect(
        harness.spies.setCandidateNumberSortDirection,
      ).not.toHaveBeenCalled();
      expect(harness.spies.notify).toHaveBeenCalledWith("write-stop");
      expect(harness.refs.spaceGroupDragItemIdsRef.current).toEqual(["a"]);
      expect(harness.spies.setEventLists).not.toHaveBeenCalled();
      expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
    },
  );

  // 段階3 9-A：候補列の中へのドラッグは内部順を変えず、保存も依頼しない。
  it("ignores a same-column candidate drag without reordering or queueing", () => {
    const a = item("a", { number: "1a" }),
      x1 = item("x1", { number: "2a" }),
      x2 = item("x2", { number: "2a2" }),
      y = item("y", { number: "3a" });
    const harness = createHarness({
      eventLists: { [EVENT]: [a, x1, x2, y] },
      selectedItemIds: new Set(["x1", "x2"]),
      executeModeItems: { [EVENT]: { [DAY]: ["a"] } },
    });
    const context: ShoppingDragMoveContext = {
      token: Symbol(),
      eventName: EVENT,
      day: DAY,
      generation: 0,
      sourceColumn: "candidate",
      targetColumn: "candidate",
      requestedIds: ["x1", "y"],
      effectiveIds: ["x1", "y"],
      sourceVisits: projectItemsToExecutionVisits([x1, y]).map((visit) => ({
        key: visit.key,
        ids: visit.itemIds,
      })),
      operation: "selection",
      isCurrent: () => true,
    };
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );
    act(() =>
      result.current.moveItem(
        "x1",
        "__END_OF_LIST__",
        "candidate",
        "candidate",
        context,
      ),
    );
    expect(
      harness.stores.eventLists[EVENT].filter((item) => item.id !== "a").map(
        (item) => item.id,
      ),
    ).toEqual(["x1", "x2", "y"]);
    expect(harness.spies.queueShoppingMovePatch).not.toHaveBeenCalled();
    expect(harness.spies.setEventLists).not.toHaveBeenCalled();
    expect(harness.spies.removeSelectedItemIds).not.toHaveBeenCalled();
  });
  it("freezes the original execution groups for a same-column drag", () => {
    const a1 = item("a1", { number: "1a" }),
      a2 = item("a2", { number: "1a2" }),
      b = item("b", { number: "2a" }),
      c = item("c", { number: "3a" });
    const harness = createHarness({
      eventLists: { [EVENT]: [a1, b, a2, c] },
      selectedItemIds: new Set(["a1", "c"]),
      executeModeItems: { [EVENT]: { [DAY]: ["a1", "b", "a2", "c"] } },
    });
    const context: ShoppingDragMoveContext = {
      token: Symbol(),
      eventName: EVENT,
      day: DAY,
      generation: 0,
      sourceColumn: "execute",
      targetColumn: "execute",
      requestedIds: ["a1", "b"],
      effectiveIds: ["a1", "b", "a2"],
      sourceVisits: projectItemsToExecutionVisits([a1, b, a2]).map((visit) => ({
        key: visit.key,
        ids: visit.itemIds,
      })),
      operation: "selection",
      isCurrent: () => true,
    };
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );
    act(() =>
      result.current.moveItem(
        "a1",
        "__END_OF_LIST__",
        "execute",
        "execute",
        context,
      ),
    );
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "c",
      "a1",
      "b",
      "a2",
    ]);
  });
  it("refuses a candidate anchor whose column membership changed before drop", () => {
    const a = item("a", { number: "1a" }),
      target = item("target", { number: "2a" });
    const harness = createHarness({
      eventLists: { [EVENT]: [a, target] },
      executeModeItems: { [EVENT]: { [DAY]: ["a"] } },
    });
    const context: ShoppingDragMoveContext = {
      token: Symbol(),
      eventName: EVENT,
      day: DAY,
      generation: 0,
      sourceColumn: "execute",
      targetColumn: "candidate",
      requestedIds: ["a"],
      effectiveIds: ["a"],
      sourceVisits: projectItemsToExecutionVisits([a]).map((visit) => ({
        key: visit.key,
        ids: visit.itemIds,
      })),
      operation: "single",
      isCurrent: () => true,
    };
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );
    harness.refs.executeModeItemsRef.current = {
      [EVENT]: { [DAY]: ["a", "target"] },
    };
    act(() =>
      result.current.moveItem("a", "target", "candidate", "execute", context),
    );
    expect(harness.spies.notify).toHaveBeenCalledWith(
      expect.stringContaining(
        "配置先を確定できなかったため、移動を中止しました",
      ),
    );
    expect(harness.spies.queueShoppingMovePatch).not.toHaveBeenCalled();
    expect(harness.spies.removeSelectedItemIds).not.toHaveBeenCalled();
    expect(harness.spies.clearRangeSelection).not.toHaveBeenCalled();
    expect(harness.spies.setSortState).not.toHaveBeenCalled();
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
  });
  it("uses the frozen drag selection instead of a later live selection", () => {
    const a = item("a", { number: "1a" }),
      x = item("x", { number: "2a" }),
      sibling = item("sibling", { number: "2a2" }),
      other = item("other", { number: "3a" });
    const live = new Set(["other"]);
    const harness = createHarness({
      eventLists: { [EVENT]: [a, x, sibling, other] },
      selectedItemIds: live,
      executeModeItems: { [EVENT]: { [DAY]: ["a"] } },
    });
    const layout = buildShoppingDragLayout([a], {
      spaceGroups: true,
      hallGroups: false,
      halls: [],
      hallOrder: [],
      map: null,
    });
    const context: ShoppingDragMoveContext = {
      token: Symbol(),
      eventName: EVENT,
      day: DAY,
      generation: 0,
      sourceColumn: "candidate",
      targetColumn: "execute",
      requestedIds: ["x"],
      effectiveIds: ["x", "sibling"],
      sourceVisits: projectItemsToExecutionVisits([x, sibling]).map(
        (visit) => ({ key: visit.key, ids: visit.itemIds }),
      ),
      operation: "single",
      isCurrent: () => true,
      placement: resolveShoppingDragPlacement(
        layout,
        [x, sibling],
        "a",
        "after",
      )!,
    };
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );
    act(() =>
      result.current.moveItem(
        "x",
        "__END_OF_LIST__",
        "execute",
        "candidate",
        context,
      ),
    );
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "a",
      "x",
      "sibling",
    ]);
    expect(
      harness.stores.eventLists[EVENT].find((item) => item.id === "other"),
    ).toBe(other);
  });
  it("does not clear range or sort when a drag owner or generation is invalid", () => {
    const x = item("x", { number: "2a" });
    const harness = createHarness({
      eventLists: { [EVENT]: [x] },
      selectedItemIds: new Set(["x"]),
    });
    harness.ports.state.getEventGeneration = () => 2;
    const context: ShoppingDragMoveContext = {
      token: Symbol(),
      eventName: EVENT,
      day: DAY,
      generation: 1,
      sourceColumn: "candidate",
      targetColumn: "execute",
      requestedIds: ["x"],
      effectiveIds: ["x"],
      sourceVisits: projectItemsToExecutionVisits([x]).map((visit) => ({
        key: visit.key,
        ids: visit.itemIds,
      })),
      operation: "single",
      isCurrent: () => true,
    };
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );
    act(() =>
      result.current.moveItem(
        "x",
        "__END_OF_LIST__",
        "execute",
        "candidate",
        context,
      ),
    );
    expect(harness.spies.clearRangeSelection).not.toHaveBeenCalled();
    expect(harness.spies.setSortState).not.toHaveBeenCalled();
    expect(harness.spies.setEventLists).not.toHaveBeenCalled();
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
  });
  it("does not change sort or selection after a same-visit source member arrives during drag", () => {
    const x = item("x", { number: "2a" }),
      late = item("late", { number: "2a2" });
    const harness = createHarness({ eventLists: { [EVENT]: [x] } });
    const context: ShoppingDragMoveContext = {
      token: Symbol(),
      eventName: EVENT,
      day: DAY,
      generation: 0,
      sourceColumn: "candidate",
      targetColumn: "execute",
      requestedIds: ["x"],
      effectiveIds: ["x"],
      sourceVisits: projectItemsToExecutionVisits([x]).map((visit) => ({
        key: visit.key,
        ids: visit.itemIds,
      })),
      operation: "single",
      isCurrent: () => true,
    };
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );
    harness.refs.eventListsRef.current = { [EVENT]: [x, late] };
    act(() =>
      result.current.moveItem(
        "x",
        "__END_OF_LIST__",
        "execute",
        "candidate",
        context,
      ),
    );
    expect(harness.spies.clearRangeSelection).not.toHaveBeenCalled();
    expect(harness.spies.setSortState).not.toHaveBeenCalled();
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
  });
  it("commits a new bulk event through all related stores before navigation", async () => {
    const harness = createHarness({
      activeEventName: null,
      eventLists: {},
      eventMetadata: {},
      dayModes: {},
      items: [],
      executeModeItems: {},
    });
    const inputs = [
      bulkItem("circle-a"),
      bulkItem("circle-b", { eventDate: "day-2" }),
    ];
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    await act(() =>
      result.current.applyBulkAdd("new-event", inputs, {
        url: "https://docs.google.com/spreadsheets/d/source/edit",
        sheetName: "Sheet1",
        source: "spreadsheet",
      }),
    );

    expect(harness.stores.eventLists["new-event"]).toHaveLength(2);
    expect(harness.stores.eventLists["new-event"][0]).toMatchObject({
      source: "spreadsheet",
      protectionLevel: "none",
      price: null,
      remarks: "",
    });
    expect(harness.stores.dayModes["new-event"]).toEqual({
      "day-1": "edit",
      "day-2": "edit",
    });
    expect(harness.stores.executeModeItems["new-event"]).toEqual({
      "day-1": [],
      "day-2": [],
    });
    expect(harness.stores.eventMetadata["new-event"]).toMatchObject({
      spreadsheetUrl: "https://docs.google.com/spreadsheets/d/source/edit",
      spreadsheetSheetName: "Sheet1",
    });
    expect(harness.spies.notify).toHaveBeenCalledWith(
      "2 items imported into a new event.",
    );
    expect(harness.spies.openEvent).toHaveBeenCalledWith("new-event", "day-1");
  });

  it("restores explicit layout and execute order in one new-event transaction", async () => {
    const harness = createHarness({
      activeEventName: null,
      eventLists: {},
      dayModes: {},
      items: [],
      executeModeItems: {},
    });
    const candidate = bulkItem("candidate");
    const execute = bulkItem("execute");
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    await act(() =>
      result.current.applyBulkAdd("layout-event", [candidate, execute], {
        source: "app",
        layoutInfo: [
          {
            itemKey: getItemKey(candidate),
            eventDate: DAY,
            columnType: "candidate",
            order: 0,
          },
          {
            itemKey: getItemKey(execute),
            eventDate: DAY,
            columnType: "execute",
            order: 0,
          },
        ],
      }),
    );

    const storedItems = harness.stores.eventLists["layout-event"];
    expect(storedItems.map((stored) => stored.circle)).toEqual([
      "execute",
      "candidate",
    ]);
    expect(harness.stores.executeModeItems["layout-event"][DAY]).toEqual([
      storedItems[0].id,
    ]);
    expect(
      harness.ports.persistence!.commitApplicationSnapshotPatch,
    ).toHaveBeenCalledOnce();
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
    expect(harness.spies.notify).toHaveBeenCalledOnce();
    expect(harness.spies.notify).toHaveBeenCalledWith(
      "2 items imported into a new event.",
    );
  });

  it("leaves every bulk-add state slice unchanged when the atomic commit fails", async () => {
    const harness = createHarness({
      activeEventName: null,
      eventLists: {},
      eventMetadata: {},
      dayModes: {},
      executeModeItems: {},
    });
    harness.ports.persistence.commitApplicationSnapshotPatch = vi.fn(
      async () => {
        throw new Error("transaction aborted");
      },
    );
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    await act(() =>
      result.current.applyBulkAdd("new-event", [bulkItem("candidate")]),
    );

    expect(harness.stores.eventLists).toEqual({});
    expect(harness.stores.eventMetadata).toEqual({});
    expect(harness.stores.dayModes).toEqual({});
    expect(harness.stores.executeModeItems).toEqual({});
    expect(harness.spies.openEvent).not.toHaveBeenCalled();
  });

  it("invalidates stale preview and defers duplicate event mutation", () => {
    const existing = item("existing");
    const harness = createHarness({
      eventLists: { [EVENT]: [existing] },
      items: [existing],
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    let accepted:
      | ReturnType<
          ReturnType<typeof useShoppingItemMutationCommands>["handleBulkAdd"]
        >
      | undefined;
    act(() => {
      accepted = result.current.handleBulkAdd(EVENT, [bulkItem("incoming")], {
        source: "spreadsheet",
      });
    });

    expect(accepted).toBeInstanceOf(Promise);
    expect(harness.refs.eventUpdatePreviewEpochRef.current).toBe(1);
    expect(harness.stores.pendingDuplicateEvent?.analysis.kind).toBe(
      "different-source",
    );
    expect(harness.spies.setEventLists).not.toHaveBeenCalled();
  });

  it("allows explicit app additions to the open event without duplicate review", async () => {
    const existing = item("existing");
    const harness = createHarness({
      eventLists: { [EVENT]: [existing] },
      items: [existing],
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    let accepted:
      | Awaited<
          ReturnType<
            ReturnType<typeof useShoppingItemMutationCommands>["handleBulkAdd"]
          >
        >
      | undefined;
    await act(async () => {
      accepted = await result.current.handleBulkAdd(
        EVENT,
        [bulkItem("manual")],
        {
          source: "app",
        },
      );
      await Promise.resolve();
    });

    expect(accepted).toEqual({ status: "saved", importedItemCount: 1 });
    expect(harness.stores.eventLists[EVENT]).toHaveLength(2);
    expect(harness.stores.eventLists[EVENT][1]).toMatchObject({
      source: "app",
      protectionLevel: "full",
    });
    expect(harness.stores.pendingDuplicateEvent).toBeNull();
  });

  it("updates the current transaction and marks status or quantity changes", () => {
    const original = item("changing", {
      source: "spreadsheet",
      protectionLevel: "none",
    });
    const harness = createHarness({
      eventLists: { [EVENT]: [original] },
      dayModes: { [EVENT]: { [DAY]: "execute" } },
      items: [original],
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );
    harness.stores.eventLists = {
      [EVENT]: [original, item("concurrent")],
    };
    harness.refs.eventListsRef.current = harness.stores.eventLists;

    act(() =>
      result.current.updateItem({
        ...original,
        purchaseStatus: "Purchased",
        quantity: 2,
      }),
    );

    expect(harness.stores.eventLists[EVENT][0]).toMatchObject({
      purchaseStatus: "Purchased",
      quantity: 2,
      protectionLevel: "deletable",
    });
    expect(harness.stores.eventLists[EVENT].map(({ id }) => id)).toEqual([
      "changing",
      "concurrent",
    ]);
    expect(harness.stores.recentlyChangedItemIds).toEqual(
      new Set(["changing"]),
    );
  });

  it("moves an identity-edited item behind the existing destination visit", () => {
    const editing = item("editing", { block: "C", number: "03a" });
    const between = item("between", { block: "B", number: "02a" });
    const destination = item("destination", { block: "A", number: "01a" });
    const items = [editing, between, destination];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: {
        [EVENT]: { [DAY]: ["editing", "between", "destination"] },
      },
      replayEventListUpdater: true,
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() =>
      result.current.updateItem({
        ...editing,
        block: "A",
        number: "01a2",
      }),
    );

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "between",
      "destination",
      "editing",
    ]);
    expect(harness.spies.updateExecuteModeItems).toHaveBeenCalledOnce();
  });

  it("uses hall-group adjacency for multi-space drag and consumes its override", () => {
    const items = [
      item("a", { block: "A", number: "1" }),
      item("b", { block: "B", number: "1" }),
      item("c", { block: "C", number: "1" }),
    ];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      selectedItemIds: new Set(["b"]),
      executeModeItems: { [EVENT]: { [DAY]: ["a", "b", "c"] } },
      spaceGroupDragItemIds: ["a", "c"],
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => result.current.moveItem("a", "b", "execute", "execute"));

    expect(harness.refs.spaceGroupDragItemIdsRef.current).toBeNull();
    expect(harness.spies.areItemsInSameHallGroup).toHaveBeenCalledWith(
      "a",
      "b",
      DAY,
    );
    expect(harness.spies.areItemsInSameHall).not.toHaveBeenCalled();
    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "a",
      "c",
      "b",
    ]);
    expect(harness.spies.clearRangeSelection).toHaveBeenCalledOnce();
    expect(harness.spies.setSortState).toHaveBeenCalledWith("Manual");
    expect(harness.spies.setBlockSortDirection).toHaveBeenCalledWith(null);
  });

  it("notifies when candidate D&D joins an existing execution visit", () => {
    const between = item("between", { block: "B", number: "2" });
    const a1 = item("a1", { block: "A", number: "1a" });
    const a2 = item("a2", { block: "A", number: "1a2" });
    const items = [between, a1, a2];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: { [EVENT]: { [DAY]: ["between", "a1"] } },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => result.current.moveItem("a2", "between", "execute", "candidate"));

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "between",
      "a1",
      "a2",
    ]);
    expect(harness.spies.notify).toHaveBeenCalledOnce();
    expect(harness.spies.notify).toHaveBeenCalledWith(
      "同じ訪問先の商品として追加しました。訪問順は変更していません。",
    );
  });

  it("moves an explicit execute space-priority block across the adjacent block", () => {
    const items = [
      item("a", { block: "A", number: "1" }),
      item("b-1", { block: "B", number: "1" }),
      item("b-2", { block: "B", number: "1" }),
      item("c", { block: "C", number: "1" }),
    ];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: {
        [EVENT]: { [DAY]: ["a", "b-1", "b-2", "c"] },
      },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    harness.refs.spaceGroupDragItemIdsRef.current = ["b-1", "b-2"];
    act(() => result.current.moveItemDown("b-1", "execute"));

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "a",
      "c",
      "b-1",
      "b-2",
    ]);
    expect(harness.spies.areItemsInSameHallGroup).toHaveBeenCalledWith(
      "b-1",
      "c",
      DAY,
    );
    expect(harness.spies.areItemsInSameHall).not.toHaveBeenCalled();
  });

  it("moves a noncontiguous execution visit without capturing intervening visits", () => {
    const items = [
      item("a1", { block: "A", number: "1a" }),
      item("b", { block: "B", number: "2" }),
      item("a2", { block: "A", number: "1a2" }),
      item("c", { block: "C", number: "3" }),
    ];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: {
        [EVENT]: { [DAY]: ["a1", "b", "a2", "c"] },
      },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    harness.refs.spaceGroupDragItemIdsRef.current = ["a1", "a2"];
    act(() => result.current.moveItemDown("a2", "execute"));

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "b",
      "a1",
      "a2",
      "c",
    ]);
  });

  it("moves a split leading visit after its logical neighbor", () => {
    const items = [
      item("b1", { block: "B", number: "2a" }),
      item("c", { block: "C", number: "3" }),
      item("b2", { block: "B", number: "2a2" }),
    ];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: { [EVENT]: { [DAY]: ["b1", "c", "b2"] } },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    harness.refs.spaceGroupDragItemIdsRef.current = ["b1", "b2"];
    act(() => result.current.moveItemDown("b1", "execute"));

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "c",
      "b1",
      "b2",
    ]);
  });

  it("handles execute visit boundary no-ops without falling back to raw movement", () => {
    const items = [
      item("a1", { block: "A", number: "1a" }),
      item("b", { block: "B", number: "2" }),
      item("a2", { block: "A", number: "1a2" }),
    ];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: { [EVENT]: { [DAY]: ["a1", "b", "a2"] } },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    harness.refs.spaceGroupDragItemIdsRef.current = ["a1", "a2"];
    act(() => result.current.moveItemUp("a2", "execute"));
    harness.refs.spaceGroupDragItemIdsRef.current = ["b"];
    act(() => result.current.moveItemDown("b", "execute"));

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "a1",
      "b",
      "a2",
    ]);
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
  });

  it("blocks a logical execute visit from crossing a hall boundary", () => {
    const items = [
      item("a1", { block: "A", number: "1a" }),
      item("b", { block: "B", number: "2" }),
      item("a2", { block: "A", number: "1a2" }),
    ];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: { [EVENT]: { [DAY]: ["a1", "b", "a2"] } },
      areItemsInSameHallGroup: (first, second) =>
        first.startsWith("a") && second.startsWith("a"),
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    harness.refs.spaceGroupDragItemIdsRef.current = ["a1", "a2"];
    act(() => result.current.moveItemDown("a1", "execute"));

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "a1",
      "b",
      "a2",
    ]);
    expect(harness.spies.areItemsInSameHallGroup).toHaveBeenCalledWith(
      "a1",
      "b",
      DAY,
    );
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
  });

  it("uses the synchronously committed execute order across immediate column commands", () => {
    const items = [
      item("execute", { block: "A", number: "1" }),
      item("candidate-1", { block: "B", number: "2" }),
      item("candidate-2", { block: "B", number: "2" }),
    ];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: { [EVENT]: { [DAY]: ["execute"] } },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => result.current.moveToExecuteColumn(["candidate-1"]));
    expect(harness.refs.executeModeItemsRef.current[EVENT][DAY]).toEqual([
      "execute",
      "candidate-1",
      "candidate-2",
    ]);

    act(() => result.current.removeFromExecuteColumn(["candidate-1"]));
    expect(harness.refs.executeModeItemsRef.current[EVENT][DAY]).toEqual([
      "execute",
    ]);
    expect(harness.spies.removeSelectedItemIds).toHaveBeenCalledTimes(2);
  });

  it("notifies once when move-to-execute joins an existing visit", () => {
    const a1 = item("a1", { block: "A", number: "1a" });
    const a2 = item("a2", { block: "A", number: "1a2" });
    const items = [a1, a2];
    const harness = createHarness({
      eventLists: { [EVENT]: items },
      items,
      executeModeItems: { [EVENT]: { [DAY]: ["a1"] } },
      replayExecuteUpdater: true,
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => result.current.moveToExecuteColumn(["a2"]));

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual(["a1", "a2"]);
    expect(harness.spies.notify).toHaveBeenCalledOnce();
    expect(harness.spies.notify).toHaveBeenCalledWith(
      "同じ訪問先の商品として追加しました。訪問順は変更していません。",
    );
  });

  it("deletes one item from the event and every execute day before confirming", () => {
    const deleted = item("deleted");
    const kept = item("kept");
    const harness = createHarness({
      eventLists: { [EVENT]: [deleted, kept] },
      items: [deleted, kept],
      itemToDelete: deleted,
      executeModeItems: {
        [EVENT]: { [DAY]: ["kept", "deleted"], "day-2": ["deleted"] },
      },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => result.current.confirmDeleteItem());

    expect(harness.stores.eventLists[EVENT]).toEqual([kept]);
    expect(harness.stores.executeModeItems[EVENT]).toEqual({
      [DAY]: ["kept"],
      "day-2": [],
    });
    expect(harness.spies.confirmItemDelete).toHaveBeenCalledOnce();
  });

  // 段階3 14番：削除した品目を選択から外す（選択のバーが残らないように）。
  it("removes the deleted item from the selection and keeps other checks", () => {
    const deleted = item("deleted");
    const kept = item("kept");
    const harness = createHarness({
      eventLists: { [EVENT]: [deleted, kept] },
      items: [deleted, kept],
      itemToDelete: deleted,
      selectedItemIds: new Set(["deleted", "kept"]),
      executeModeItems: { [EVENT]: { [DAY]: ["kept"] } },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => result.current.confirmDeleteItem());

    expect(harness.spies.removeSelectedItemIds).toHaveBeenCalledOnce();
    expect(harness.spies.removeSelectedItemIds).toHaveBeenCalledWith([
      "deleted",
    ]);
    expect(harness.spies.clearSelection).not.toHaveBeenCalled();
    expect(harness.spies.clearRangeSelection).not.toHaveBeenCalled();
    expect(harness.stores.eventLists[EVENT]).toEqual([kept]);
  });
  it("sorts only the active date by block and keeps empty blocks last", () => {
    const otherDate = item("other", { eventDate: "day-2", block: "0" });
    const block10 = item("block-10", {
      eventDate: PADDED_DAY,
      block: "A10",
    });
    const empty = item("empty", { block: "" });
    const block2 = item("block-2", { block: "A2" });
    const harness = createHarness({
      eventLists: { [EVENT]: [block10, otherDate, empty, block2] },
      items: [block10, otherDate, empty, block2],
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => result.current.toggleBlockSort());

    expect(harness.stores.eventLists[EVENT].map(({ id }) => id)).toEqual([
      "block-2",
      "other",
      "block-10",
      "empty",
    ]);
    expect(harness.stores.blockSortDirection).toBe("asc");
    expect(harness.spies.clearSelection).toHaveBeenCalledOnce();
  });

  it("sorts only candidate numbers inside the selected block filter", () => {
    const a10 = item("a-10", {
      eventDate: PADDED_DAY,
      block: "A",
      number: "10",
    });
    const b1 = item("b-1", { block: "B", number: "1" });
    const execute = item("execute", { block: "A", number: "0" });
    const a2 = item("a-2", { block: "A", number: "2" });
    const harness = createHarness({
      eventLists: { [EVENT]: [a10, b1, execute, a2] },
      items: [a10, b1, execute, a2],
      selectedBlockFilters: new Set(["A"]),
      executeModeItems: { [EVENT]: { [DAY]: ["execute"] } },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => result.current.toggleCandidateNumberSort());

    expect(harness.stores.eventLists[EVENT].map(({ id }) => id)).toEqual([
      "a-2",
      "b-1",
      "execute",
      "a-10",
    ]);
    expect(harness.stores.candidateNumberSortDirection).toBe("asc");
    expect(harness.spies.clearSelection).toHaveBeenCalledOnce();
  });

  // 段階3 9-A／D1-b：「番号で並べ替え」は内部順を書き換え、その順で実行列へ入る。
  it.each(["asc", "desc"] as const)(
    "moves several candidates in the %s number-sorted order",
    (direction) => {
      const a10 = item("a-10", { block: "A", number: "10" });
      const b1 = item("b-1", { block: "B", number: "1" });
      const a2 = item("a-2", { block: "A", number: "2" });
      const a5 = item("a-5", { block: "A", number: "5" });
      const harness = createHarness({
        eventLists: { [EVENT]: [a10, b1, a2, a5] },
        items: [a10, b1, a2, a5],
        selectedBlockFilters: new Set(["A"]),
        candidateNumberSortDirection: direction === "asc" ? null : "asc",
      });
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(harness.ports),
      );

      act(() => result.current.toggleCandidateNumberSort());
      const sorted =
        direction === "asc" ? ["a-2", "a-5", "a-10"] : ["a-10", "a-5", "a-2"];
      expect(
        harness.stores.eventLists[EVENT].filter(
          (entry) => entry.block === "A",
        ).map(({ id }) => id),
      ).toEqual(sorted);
      expect(harness.stores.candidateNumberSortDirection).toBe(direction);

      act(() => result.current.moveToExecuteColumn(["a-10", "a-2", "a-5"]));
      expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual(sorted);
    },
  );
  // 段階3 14番：移動ボタンは、絞り込みで表示されている候補だけを移す。
  it("moves only block-filtered candidates and keeps same-visit companions", () => {
    const visible = item("visible", { block: "A", number: "01a" });
    const companion = item("companion", { block: "A", number: "01a2" });
    const hidden = item("hidden", { block: "B", number: "05a" });
    const harness = createHarness({
      eventLists: { [EVENT]: [visible, hidden, companion] },
      items: [visible, hidden, companion],
      selectedBlockFilters: new Set(["A"]),
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => result.current.moveToExecuteColumn(["visible", "hidden"]));

    expect(harness.stores.executeModeItems[EVENT][DAY]).toEqual([
      "visible",
      "companion",
    ]);
  });
  it("does not mutate or reset selection when no event is active", () => {
    const harness = createHarness({
      activeEventName: null,
      eventLists: {},
      items: [],
      executeModeItems: {},
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(harness.ports),
    );

    act(() => {
      result.current.updateItem(item("ignored"));
      result.current.moveItem("a", "b");
      result.current.moveItemUp("a");
      result.current.moveToExecuteColumn(["a"]);
      result.current.removeFromExecuteColumn(["a"]);
      result.current.confirmDeleteItem();
      result.current.toggleBlockSort();
      result.current.toggleCandidateNumberSort();
    });

    expect(harness.spies.setEventLists).not.toHaveBeenCalled();
    expect(harness.spies.updateExecuteModeItems).not.toHaveBeenCalled();
    expect(harness.spies.clearRangeSelection).not.toHaveBeenCalled();
    expect(harness.spies.clearSelection).not.toHaveBeenCalled();
    expect(harness.spies.confirmItemDelete).not.toHaveBeenCalled();
  });
});

it.each(["rendered item", "form baseline"] as const)(
  "keeps newer purchase fields when changing only priority from a %s",
  (baseline) => {
    const original = item("editing", {
      price: 500,
      remarks: "元のメモ",
      priorityLevel: "none",
    });
    const purchase = {
      purchaseStatus: "Purchased" as const,
      price: 900,
      quantity: 2,
      remarks: "新しいメモ",
    };
    const latest = { ...original, ...purchase };
    const rendered = baseline === "form baseline" ? latest : original;
    const h = createHarness({
      eventLists: { [EVENT]: [rendered] },
      items: [rendered],
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(h.ports),
    );
    h.stores.eventLists = { [EVENT]: [latest] };
    h.refs.eventListsRef.current = h.stores.eventLists;
    act(() => {
      const changed = { ...original, priorityLevel: "highest" as const };
      if (baseline === "form baseline")
        result.current.updateItem(changed, original);
      else result.current.updateItem(changed);
    });
    expect(h.stores.eventLists[EVENT][0]).toMatchObject({
      ...purchase,
      priorityLevel: "highest",
    });
  },
);

it("applies explicitly edited purchase fields while preserving other newer fields", () => {
  const original = item("editing", { price: 500, remarks: "元のメモ" });
  const latest = {
    ...original,
    purchaseStatus: "Purchased" as const,
    price: 900,
    quantity: 2,
    remarks: "新しいメモ",
  };
  const h = createHarness({
    eventLists: { [EVENT]: [latest] },
    items: [latest],
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  act(() => {
    result.current.updateItem(
      { ...original, price: 800, remarks: "編集したメモ" },
      original,
    );
  });
  expect(h.stores.eventLists[EVENT][0]).toMatchObject({
    purchaseStatus: "Purchased",
    price: 800,
    quantity: 2,
    remarks: "編集したメモ",
  });
});

it("preserves every accepted transition when a rapid cycle returns to the rendered status", () => {
  const original = item("rapid", { purchaseStatus: "SoldOut", price: 500 });
  const h = createHarness({
    eventLists: { [EVENT]: [original] },
    items: [original],
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  let accepted = original;
  act(() => {
    for (const purchaseStatus of [
      "Absent",
      "Postpone",
      "Late",
      "None",
      "Purchased",
      "SoldOut",
    ] as const) {
      const changed = rememberItemUpdateBaseline(
        { ...accepted, purchaseStatus },
        accepted,
      );
      result.current.updateItem(changed);
      accepted = h.refs.eventListsRef.current[EVENT][0];
      expect(accepted.purchaseStatus).toBe(purchaseStatus);
    }
    const recorded = rememberItemUpdateBaseline(
      { ...accepted, remarks: "通販･頒布確認：可能" },
      accepted,
    );
    result.current.updateItem(recorded);
  });
  expect(h.stores.eventLists[EVENT][0]).toMatchObject({
    purchaseStatus: "SoldOut",
    remarks: "通販･頒布確認：可能",
  });
});

it("distinguishes a saved import from failure to navigate after its commit", async () => {
  const h = createHarness({ activeEventName: null, eventLists: {} });
  h.spies.openEvent.mockImplementation(() => {
    throw new Error("UI failed");
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  const outcome = await result.current.applyBulkAdd("新規", [bulkItem("A")]);
  expect(outcome.status).toBe("committed-ui-failed");
  expect(h.stores.eventLists["新規"]).toHaveLength(1);
  expect(
    h.ports.persistence!.commitApplicationSnapshotPatch,
  ).toHaveBeenCalledTimes(1);
});
it("keeps a new input or view intact when an older import finishes saving", async () => {
  const h = createHarness({ activeEventName: null, eventLists: {} });
  let current = true;
  let finish!: () => void;
  h.ports.persistence!.commitApplicationSnapshotPatch = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  const pending = result.current.applyBulkAdd("旧入力", [bulkItem("A")], {
    request: { id: "old", isCurrent: () => current },
  });
  current = false;
  finish();
  expect((await pending).status).toBe("saved");
  expect(h.spies.notify).not.toHaveBeenCalled();
  expect(h.spies.openEvent).not.toHaveBeenCalled();
  expect(h.spies.showImport).not.toHaveBeenCalled();
});

it.each([false, true])(
  "passes limited purchase intent through single and bulk field commands, bulk=%s",
  async (bulk) => {
    const { buildLimitedPurchaseDialogUpdate } =
      await import("../../utils/limitedPurchaseIntent");
    const original = item("limited", { quantity: 5 });
    const h = createHarness({
      eventLists: { [EVENT]: [original] },
      items: [original],
    });
    const updateItemFields = vi.fn();
    h.ports.actions.updateItemFields = updateItemFields;
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(h.ports),
    );
    const intent = {
      kind: "purchased",
      actual: 5,
      planned: 5,
      plannedEdited: false,
      observedPlanned: 5,
    } as const;
    const updated = buildLimitedPurchaseDialogUpdate(original, intent)!;
    act(() =>
      bulk
        ? result.current.updateItems([updated])
        : result.current.updateItem(updated),
    );
    const call = updateItemFields.mock.calls[0][0];
    expect((bulk ? call[0] : call).limitedPurchase).toEqual(intent);
    expect(updated).not.toHaveProperty("limitedPurchase");
  },
);

it("returns the actual saved count after deduplicating a new import", async () => {
  const harness = createHarness({
    activeEventName: null,
    eventLists: {},
    items: [],
  });
  const { result } = renderHook(() =>
    useShoppingItemMutationCommands(harness.ports),
  );
  const first = bulkItem("ユーザー登録");
  let saved;
  await act(async () => {
    saved = await result.current.handleBulkAdd("新規", [first, { ...first }], {
      source: "spreadsheet",
    });
  });
  expect(saved).toEqual({ status: "saved", importedItemCount: 1 });
  expect(harness.stores.eventLists["新規"]).toHaveLength(1);
  expect(harness.spies.notify).toHaveBeenCalledWith(
    "1 items imported into a new event.",
  );
});

// SHR-DEC-142：既存のイベントへの追加は、操作を止めない通知で知らせる。
it("tells an addition to an existing event through the non-blocking notice", async () => {
  const harness = createHarness();
  const notifyAdded = vi.fn();
  harness.ports.alerts.notifyAdded = notifyAdded;
  const { result } = renderHook(() =>
    useShoppingItemMutationCommands(harness.ports),
  );
  let saved;
  await act(async () => {
    saved = await result.current.handleBulkAdd(EVENT, [bulkItem("追加")], {
      source: "app",
    });
  });
  expect(saved).toEqual({ status: "saved", importedItemCount: 1 });
  expect(notifyAdded).toHaveBeenCalledTimes(1);
  expect(notifyAdded).toHaveBeenCalledWith("アイテムを1件追加しました。");
  expect(harness.spies.notify).not.toHaveBeenCalled();
});

it("falls back to the blocking notice when no non-blocking one is given", async () => {
  const harness = createHarness();
  const { result } = renderHook(() =>
    useShoppingItemMutationCommands(harness.ports),
  );
  await act(async () => {
    await result.current.handleBulkAdd(EVENT, [bulkItem("追加")], {
      source: "app",
    });
  });
  expect(harness.spies.notify).toHaveBeenCalledWith(
    "アイテムを1件追加しました。",
  );
});

it("keeps the blocking notice for an import into a new event", async () => {
  const harness = createHarness({
    activeEventName: null,
    eventLists: {},
    items: [],
  });
  const notifyAdded = vi.fn();
  harness.ports.alerts.notifyAdded = notifyAdded;
  const { result } = renderHook(() =>
    useShoppingItemMutationCommands(harness.ports),
  );
  await act(async () => {
    await result.current.handleBulkAdd("新規", [bulkItem("ユーザー登録")], {
      source: "spreadsheet",
    });
  });
  expect(notifyAdded).not.toHaveBeenCalled();
  expect(harness.spies.notify).toHaveBeenCalledWith(
    "1 items imported into a new event.",
  );
});

it("[ID 9] captures duplicate ownership and its displayed request before choosing a resolution", async () => {
  const h = createHarness();
  const registry = createEventUpdateOperationRegistry();
  Object.assign(h.ports.state, {
    eventUpdateOperationsRef: { current: registry },
  });
  let inputCurrent = true;
  h.ports.actions.openDuplicateEvent = vi.fn((pending) => {
    expect(registry.current?.id).toBe(pending.updateOperationId);
    h.stores.pendingDuplicateEvent = pending;
    return "duplicate-owned";
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  let completion!: Promise<import("../../types/import").BulkImportResult>;
  act(() => {
    completion = result.current.handleBulkAdd(EVENT, [bulkItem("incoming")], {
      source: "spreadsheet",
      request: { id: "input", isCurrent: () => inputCurrent },
    });
  });
  const owner = registry.current!;
  expect(owner.requestId).toBe("duplicate-owned");
  inputCurrent = false;
  expect(owner.isCurrentInput?.()).toBe(false);
  act(() => registry.finish(owner.id, { status: "invalidated" }));
  await expect(completion).resolves.toEqual({ status: "invalidated" });
});

it("[ID 8] rejects a new import while preserving the submitted update and completion", async () => {
  const h = createHarness();
  const registry = createEventUpdateOperationRegistry();
  Object.assign(h.ports.state, {
    eventUpdateOperationsRef: { current: registry },
  });
  const complete = vi.fn();
  const owner = registry.start({ eventName: EVENT, complete })!;
  registry.changePhase(owner, "saving");
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  let outcome: import("../../types/import").BulkImportResult | undefined;
  await act(async () => {
    outcome = await result.current.handleBulkAdd(
      EVENT,
      [bulkItem("incoming")],
      { source: "spreadsheet" },
    );
  });
  expect(outcome).toEqual({ status: "invalidated" });
  expect(registry.current).toBe(owner);
  expect(complete).not.toHaveBeenCalled();
  expect(h.spies.openDuplicateEvent).not.toHaveBeenCalled();
  expect(h.refs.eventUpdatePreviewEpochRef.current).toBe(0);
});

it("[ID 9] replacing a duplicate selection resolves only the earlier waiting import", async () => {
  const h = createHarness();
  const registry = createEventUpdateOperationRegistry();
  Object.assign(h.ports.state, {
    eventUpdateOperationsRef: { current: registry },
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  let first!: Promise<import("../../types/import").BulkImportResult>;
  let second!: Promise<import("../../types/import").BulkImportResult>;
  act(() => {
    first = result.current.handleBulkAdd(EVENT, [bulkItem("first")], {
      source: "spreadsheet",
    });
    second = result.current.handleBulkAdd(EVENT, [bulkItem("second")], {
      source: "spreadsheet",
    });
  });
  await expect(first).resolves.toEqual({ status: "invalidated" });
  const owner = registry.current!;
  expect(h.stores.pendingDuplicateEvent?.updateOperationId).toBe(owner.id);
  act(() => registry.finish(owner.id, { status: "cancelled" }));
  await expect(second).resolves.toEqual({ status: "cancelled" });
});

it("[ID 3] rechecks the captured import input in the queued save guard", async () => {
  const h = createHarness();
  let current = true;
  let queued!: import("./ApplicationSnapshotCommitPort").ApplicationSnapshotGuard;
  let continueSave!: () => void;
  const proceed = new Promise<void>((resolve) => {
    continueSave = resolve;
  });
  h.ports.persistence.commitApplicationSnapshotPatch = vi.fn(
    async (_patch, _settings, _context, guard) => {
      queued = guard!;
      await proceed;
      queued({
        ...emptyApplicationSnapshotForImport(),
        eventLists: h.stores.eventLists,
      });
    },
  );
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  let saving!: Promise<import("../../types/import").BulkImportResult>;
  act(() => {
    saving = result.current.applyBulkAdd(EVENT, [bulkItem("incoming")], {
      request: { id: "input", isCurrent: () => current },
    });
  });
  expect(queued).toBeTypeOf("function");
  current = false;
  let outcome: import("../../types/import").BulkImportResult | undefined;
  await act(async () => {
    continueSave();
    outcome = await saving;
  });
  expect(outcome).toEqual({ status: "invalidated" });
  expect(h.stores.eventLists[EVENT]).toHaveLength(1);
  expect(h.spies.notify).not.toHaveBeenCalled();
});

it("[ID 9] a reentrant later import keeps its ownership when an earlier import is replaced", async () => {
  const h = createHarness();
  const registry = createEventUpdateOperationRegistry();
  Object.assign(h.ports.state, {
    eventUpdateOperationsRef: { current: registry },
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  let later!: Promise<import("../../types/import").BulkImportResult>;
  registry.start({
    eventName: EVENT,
    complete: () => {
      later = result.current.handleBulkAdd(EVENT, [bulkItem("later")], {
        source: "spreadsheet",
      });
    },
  });
  let outcome: import("../../types/import").BulkImportResult | undefined;
  await act(async () => {
    outcome = await result.current.handleBulkAdd(EVENT, [bulkItem("outer")], {
      source: "spreadsheet",
    });
  });
  expect(outcome).toEqual({ status: "invalidated" });
  expect(h.stores.pendingDuplicateEvent?.analysis.incomingItems[0].circle).toBe(
    "later",
  );
  const owner = registry.current!;
  act(() => registry.finish(owner.id, { status: "cancelled" }));
  await expect(later).resolves.toEqual({ status: "cancelled" });
});

it("[ID 9] a stale incoming import cannot invalidate a later selection owner", async () => {
  const h = createHarness();
  const registry = createEventUpdateOperationRegistry();
  Object.assign(h.ports.state, {
    eventUpdateOperationsRef: { current: registry },
  });
  const complete = vi.fn();
  const owner = registry.start({ eventName: EVENT, complete })!;
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  let outcome: import("../../types/import").BulkImportResult | undefined;
  await act(async () => {
    outcome = await result.current.handleBulkAdd(EVENT, [bulkItem("stale")], {
      source: "spreadsheet",
      request: { id: "stale", isCurrent: () => false },
    });
  });
  expect(outcome).toEqual({ status: "invalidated" });
  expect(registry.current).toBe(owner);
  expect(complete).not.toHaveBeenCalled();
  expect(h.refs.eventUpdatePreviewEpochRef.current).toBe(0);
  expect(h.spies.openDuplicateEvent).not.toHaveBeenCalled();
});

it("keeps selection and reports an asynchronous placement abort", async () => {
  const x = item("x", { number: "1" });
  const target = item("target", { number: "2" });
  const h = createHarness({
    eventLists: { [EVENT]: [x, target] },
    selectedItemIds: new Set(["x"]),
    executeModeItems: { [EVENT]: { [DAY]: ["target"] } },
  });
  let finish!: (result: { status: "aborted"; reason: string }) => void;
  const completion = new Promise<{ status: "aborted"; reason: string }>(
    (resolve) => {
      finish = resolve;
    },
  );
  const rejected = vi.fn();
  h.ports.alerts.placementRejected = rejected;
  h.spies.queueShoppingMovePatch.mockReturnValue({
    status: "accepted",
    operationId: "save",
    moveId: "save:move:1",
    completion,
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  act(() =>
    result.current.moveItem(
      "x",
      "__END_OF_LIST__",
      "execute",
      "candidate",
      frozenDrag("candidate", "execute", ["x"], ["x"], [x]),
    ),
  );
  expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
  expect(h.spies.clearRangeSelection).not.toHaveBeenCalled();
  await act(async () => {
    finish({ status: "aborted", reason: "所属が変わったため中止しました" });
    await completion;
  });
  expect(rejected).toHaveBeenCalledWith("所属が変わったため中止しました");
  expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
  expect(h.spies.clearRangeSelection).not.toHaveBeenCalled();
  expect(h.spies.setSortState).not.toHaveBeenCalled();
});

it("does not clear a later selection when an accepted move commits", async () => {
  const x = item("x", { number: "1" });
  const target = item("target", { number: "2" });
  const h = createHarness({
    eventLists: { [EVENT]: [x, target] },
    selectedItemIds: new Set(["x"]),
    executeModeItems: { [EVENT]: { [DAY]: ["target"] } },
  });
  let finish!: (result: { status: "committed" }) => void;
  const completion = new Promise<{ status: "committed" }>((resolve) => {
    finish = resolve;
  });
  let revision = 0;
  const ports = {
    ...h.ports,
    state: { ...h.ports.state, getSelectionRevision: () => revision },
  };
  h.spies.queueShoppingMovePatch.mockReturnValue({
    status: "accepted",
    operationId: "save",
    moveId: "save:move:1",
    completion,
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(ports));
  act(() =>
    result.current.moveItem(
      "x",
      "__END_OF_LIST__",
      "execute",
      "candidate",
      frozenDrag("candidate", "execute", ["x"], ["x"], [x]),
    ),
  );
  revision++;
  await act(async () => {
    finish({ status: "committed" });
    await completion;
  });
  expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
  expect(h.spies.clearRangeSelection).not.toHaveBeenCalled();
});

it.each(["a", "b"])(
  "moves the whole execution space from card %s while retaining its book order",
  (clicked) => {
    const a = item("a", { number: "1" });
    const b = item("b", { number: "1" });
    const c = item("c", { number: "2" });
    const allItems = [a, b, c];
    const h = createHarness({
      eventLists: { [EVENT]: allItems },
      executeModeItems: { [EVENT]: { [DAY]: ["a", "b", "c"] } },
    });
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(h.ports),
    );
    act(() => result.current.moveItemDown(clicked, "execute"));
    expect(h.stores.executeModeItems[EVENT][DAY]).toEqual(["c", "a", "b"]);
    expect(h.stores.eventLists[EVENT]).toBe(allItems);
    expect(h.spies.queueShoppingMovePatch).toHaveBeenCalledWith(
      expect.objectContaining({
        requestedIds: [clicked],
        effectiveIds: ["a", "b"],
      }),
    );
    expect(h.spies.areItemsInSameHall).not.toHaveBeenCalled();
  },
);

it("does not reorder books or consume selection when a card has no adjacent execution space", () => {
  const allItems = [item("a"), item("b")];
  const selected = new Set(["a"]);
  const h = createHarness({
    eventLists: { [EVENT]: allItems },
    executeModeItems: { [EVENT]: { [DAY]: ["a", "b"] } },
    selectedItemIds: selected,
    blockSortDirection: "desc",
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  act(() => {
    result.current.moveItemDown("a", "execute");
    result.current.moveItemUp("b", "execute");
  });
  expect(h.spies.queueShoppingMovePatch).not.toHaveBeenCalled();
  expect(h.spies.clearRangeSelection).not.toHaveBeenCalled();
  expect(h.spies.setSortState).not.toHaveBeenCalled();
  expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
  expect(h.stores.executeModeItems[EVENT][DAY]).toEqual(["a", "b"]);
  expect(h.ports.state.selectedItemIds).toBe(selected);
  expect(h.stores.blockSortDirection).toBe("desc");
});

it("routes card movement through the frozen space-order save without clearing a rejected selection or sort", () => {
  const a = item("a", { number: "1" }),
    b = item("b", { number: "1" }),
    c = item("c", { number: "2" });
  const h = createHarness({
    eventLists: { [EVENT]: [a, b, c] },
    executeModeItems: { [EVENT]: { [DAY]: ["a", "b", "c"] } },
    selectedItemIds: new Set(["a"]),
  });
  h.spies.queueShoppingMovePatch.mockReturnValue({
    status: "blocked",
    reason: "配置が変わりました",
  });
  const rejected = vi.fn();
  const { result } = renderHook(() =>
    useShoppingItemMutationCommands({
      ...h.ports,
      alerts: { ...h.ports.alerts, placementRejected: rejected },
    }),
  );
  act(() => result.current.moveItemDown("a", "execute"));
  expect(h.spies.queueShoppingMovePatch).toHaveBeenCalledWith(
    expect.objectContaining({
      sourceColumn: "execute",
      targetColumn: "execute",
      requestedIds: ["a"],
      effectiveIds: ["a", "b"],
      reorderWithinVisit: undefined,
    }),
  );
  expect(rejected).toHaveBeenCalledWith("配置が変わりました");
  expect(h.spies.clearRangeSelection).not.toHaveBeenCalled();
  expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
  expect(h.spies.setSortState).not.toHaveBeenCalled();
  expect(h.spies.updateExecuteModeItems).not.toHaveBeenCalled();
});

it("allows mixed-priority column buttons while preserving their priorities and purchase fields", () => {
  const a = item("a", {
    number: "1",
    block: "A",
    priorityLevel: "highest",
    quantity: 2,
  });
  const b = item("b", {
    number: "2",
    block: "B",
    priorityLevel: "none",
    quantity: 3,
  });
  const h = createHarness({
    eventLists: { [EVENT]: [a, b] },
    selectedItemIds: new Set(["a", "b"]),
    areItemsInSameHallGroup: () => false,
  });
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  act(() => result.current.moveToExecuteColumn(["a", "b"]));
  expect(h.spies.queueShoppingMovePatch).toHaveBeenCalledWith(
    expect.objectContaining({
      sourceColumn: "candidate",
      targetColumn: "execute",
      requestedIds: ["a", "b"],
      effectiveIds: ["a", "b"],
    }),
  );
  expect(h.stores.executeModeItems[EVENT][DAY]).toEqual(["a", "b"]);
  expect(h.stores.eventLists[EVENT]).toEqual([a, b]);
  expect(h.spies.removeSelectedItemIds).toHaveBeenCalledWith(["a", "b"]);
});

it.each(["add", "remove"] as const)(
  "preserves column-button selection after asynchronous placement abort: %s",
  async (operation) => {
    const a = item("a", { number: "1" }),
      b = item("b", { number: "2" });
    const h = createHarness({
      eventLists: { [EVENT]: [a, b] },
      executeModeItems: {
        [EVENT]: { [DAY]: operation === "remove" ? ["a"] : [] },
      },
      selectedItemIds: new Set(["a"]),
    });
    let finish!: (result: { status: "aborted"; reason: string }) => void;
    const completion = new Promise<{ status: "aborted"; reason: string }>(
      (resolve) => {
        finish = resolve;
      },
    );
    h.spies.queueShoppingMovePatch.mockReturnValue({
      status: "accepted",
      operationId: "button",
      moveId: "button:move:1",
      completion,
    });
    const rejected = vi.fn();
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands({
        ...h.ports,
        alerts: { ...h.ports.alerts, placementRejected: rejected },
      }),
    );
    act(() =>
      operation === "add"
        ? result.current.moveToExecuteColumn(["a"])
        : result.current.removeFromExecuteColumn(["a"]),
    );
    expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
    await act(async () => {
      finish({ status: "aborted", reason: "配置が変わったため中止" });
      await completion;
    });
    expect(rejected).toHaveBeenCalledWith("配置が変わったため中止");
    expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
    expect(h.spies.clearRangeSelection).not.toHaveBeenCalled();
    expect(h.spies.clearSelection).not.toHaveBeenCalled();
  },
);

it("ends a same-order confirmed-group drop range without changing checks or sort", () => {
  const key = `__mapless__:${DAY}`;
  const projected = projectConsistencySnapshot(
    {
      ...emptyApplicationSnapshotForImport(),
      eventLists: {
        [EVENT]: [
          item("a", { block: "A", number: "01a", quantity: 3, price: 1500 }),
          item("b", { block: "B", number: "02a", quantity: 2, price: 800 }),
        ],
      },
      hallDefinitions: {
        [EVENT]: {
          [key]: [
            { id: "east", name: "東館", vertices: [], blockNames: ["A"] },
            { id: "west", name: "西館", vertices: [], blockNames: ["B"] },
          ],
        },
      },
    },
    EVENT,
    DAY,
  );
  const allItems = projected.eventLists[EVENT] as ShoppingItem[];
  const [a, b] = allItems;
  const halls = projected.hallDefinitions[EVENT][
    key
  ] as ShoppingDragPresentation["halls"];
  const presentation = {
    spaceGroups: true,
    hallGroups: false,
    map: null,
    halls,
    hallOrder: halls.map((hall) => hall.id),
    allItems,
  };
  const placement = resolveShoppingDragPlacement(
    buildShoppingDragLayout([b], presentation),
    [a],
    "b",
    "before",
  );
  expect(placement).not.toBeNull();
  const selectedItemIds = new Set(["a"]);
  const h = createHarness({
    eventLists: { [EVENT]: allItems },
    executeModeItems: { [EVENT]: { [DAY]: ["a", "b"] } },
    selectedItemIds,
    spaceGroupDragItemIds: ["a"],
    blockSortDirection: "desc",
    candidateNumberSortDirection: "asc",
    areItemsInSameHallGroup: (first, second) => first === second,
  });
  h.spies.queueShoppingMovePatch.mockReturnValue({
    status: "noop",
    reason: "same-order",
  });
  const rejected = vi.fn();
  h.ports.alerts.placementRejected = rejected;
  const { result } = renderHook(() => useShoppingItemMutationCommands(h.ports));
  act(() =>
    result.current.moveItem("a", "b", "execute", "execute", {
      ...frozenDrag("execute", "execute", ["a"], ["a"], [a]),
      placement: placement!,
    }),
  );
  expect(h.spies.queueShoppingMovePatch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ executeModeItems: { [DAY]: ["a", "b"] } }),
  );
  expect(rejected).not.toHaveBeenCalled();
  expect(h.spies.notify).not.toHaveBeenCalled();
  expect(h.spies.clearSelection).not.toHaveBeenCalled();
  expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
  expect(h.spies.clearRangeSelection).toHaveBeenCalledTimes(1);
  expect(h.spies.setSortState).not.toHaveBeenCalled();
  expect(h.spies.setBlockSortDirection).not.toHaveBeenCalled();
  expect(h.spies.setCandidateNumberSortDirection).not.toHaveBeenCalled();
  expect(h.spies.setEventLists).not.toHaveBeenCalled();
  expect(h.spies.updateExecuteModeItems).not.toHaveBeenCalled();
  expect(h.ports.state.selectedItemIds).toBe(selectedItemIds);
  expect(h.stores.blockSortDirection).toBe("desc");
  expect(h.stores.candidateNumberSortDirection).toBe("asc");
  expect(h.stores.eventLists[EVENT]).toBe(allItems);
  expect(h.stores.executeModeItems[EVENT][DAY]).toEqual(["a", "b"]);
});

it.each(["drag", "vertical button"] as const)(
  "keeps selection, range and sort without a banner after user cancellation: %s",
  async (operation) => {
    const a = item("a", { number: "1", quantity: 3, remarks: "最新のメモ" });
    const b = item("b", { number: "2" });
    const allItems = [a, b];
    const selected = new Set(["a"]);
    const order = operation === "drag" ? ["b"] : ["a", "b"];
    const h = createHarness({
      eventLists: { [EVENT]: allItems },
      executeModeItems: { [EVENT]: { [DAY]: order } },
      selectedItemIds: selected,
      blockSortDirection: "desc",
      candidateNumberSortDirection: "asc",
    });
    let finish!: (result: { status: "cancelled" }) => void;
    const completion = new Promise<{ status: "cancelled" }>((resolve) => {
      finish = resolve;
    });
    h.spies.queueShoppingMovePatch.mockReturnValue({
      status: "accepted",
      operationId: "cancelled-save",
      moveId: "cancelled-save:move:1",
      completion,
    });
    const rejected = vi.fn();
    h.ports.alerts.placementRejected = rejected;
    const { result } = renderHook(() =>
      useShoppingItemMutationCommands(h.ports),
    );
    act(() => {
      if (operation === "drag")
        result.current.moveItem(
          "a",
          "__END_OF_LIST__",
          "execute",
          "candidate",
          frozenDrag("candidate", "execute", ["a"], ["a"], [a]),
        );
      else result.current.moveItemDown("a", "execute");
    });
    expect(h.spies.queueShoppingMovePatch).toHaveBeenCalledOnce();
    await act(async () => {
      finish({ status: "cancelled" });
      await completion;
    });
    expect(rejected).not.toHaveBeenCalled();
    expect(h.spies.notify).not.toHaveBeenCalled();
    expect(h.spies.clearSelection).not.toHaveBeenCalled();
    expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
    expect(h.spies.clearRangeSelection).not.toHaveBeenCalled();
    expect(h.spies.setSortState).not.toHaveBeenCalled();
    expect(h.spies.setBlockSortDirection).not.toHaveBeenCalled();
    expect(h.spies.setCandidateNumberSortDirection).not.toHaveBeenCalled();
    expect(h.spies.setEventLists).not.toHaveBeenCalled();
    expect(h.spies.updateExecuteModeItems).not.toHaveBeenCalled();
    expect(h.ports.state.selectedItemIds).toBe(selected);
    expect(h.stores.blockSortDirection).toBe("desc");
    expect(h.stores.candidateNumberSortDirection).toBe("asc");
    expect(h.stores.eventLists[EVENT]).toBe(allItems);
    expect(h.stores.executeModeItems[EVENT][DAY]).toBe(order);
  },
);

it.each(
  (
    [
      "unrelated",
      "reselected",
      "aborted",
      "cancelled",
      "context-changed",
      "unmounted",
    ] as const
  ).flatMap((scenario) =>
    (["drag", "column-button"] as const).map((consumer) => ({
      scenario,
      consumer,
    })),
  ),
)(
  "selectively consumes committed moved IDs with real selection state: $consumer $scenario",
  async ({ scenario, consumer }) => {
    const c1 = item("c1", { number: "1" });
    const c2 = item("c2", { number: "2" });
    const e0 = item("e0", { number: "3" });
    const h = createHarness({
      eventLists: { [EVENT]: [c1, c2, e0] },
      executeModeItems: { [EVENT]: { [DAY]: ["e0"] } },
      blockSortDirection: "asc",
    });
    type Completion =
      | { status: "committed" }
      | { status: "aborted"; reason: string }
      | { status: "cancelled" };
    let finish!: (value: Completion) => void;
    const completion = new Promise<Completion>((resolve) => {
      finish = resolve;
    });
    h.spies.queueShoppingMovePatch.mockReturnValue({
      status: "accepted",
      operationId: "pending-selection",
      moveId: "pending-selection:move:1",
      completion,
    });
    const ownerSpies: Array<{
      consume: ReturnType<typeof vi.spyOn>;
      release: ReturnType<typeof vi.spyOn>;
    }> = [];
    let activeDay = DAY;
    const { result, rerender, unmount } = renderHook(() => {
      const selection = useListInteractionState();
      const revision = useRef({
        inputs: [
          selection.selectedItemIds,
          selection.rangeStart,
          selection.rangeEnd,
        ],
        value: 0,
      });
      const inputs = [
        selection.selectedItemIds,
        selection.rangeStart,
        selection.rangeEnd,
      ];
      if (
        inputs.some((value, index) => value !== revision.current.inputs[index])
      )
        revision.current = { inputs, value: revision.current.value + 1 };
      const capture = selection.captureSelectionConsumption;
      const actions = {
        ...h.ports.actions,
        captureSelectionConsumption: (ids: readonly string[]) => {
          const owner = capture(ids);
          ownerSpies.push({
            consume: vi.spyOn(owner, "consume"),
            release: vi.spyOn(owner, "release"),
          });
          return owner;
        },
        removeSelectedItemIds: selection.removeSelectedItemIds,
        clearRangeSelection: selection.clearRangeSelection,
      };
      const commands = useShoppingItemMutationCommands({
        ...h.ports,
        state: {
          ...h.ports.state,
          activeEventDate: activeDay,
          selectedItemIds: selection.selectedItemIds,
          getSelectionRevision: () => revision.current.value,
        },
        actions,
      });
      return { selection, commands };
    });
    const presentation = buildRangePresentation({
      scopeKey: "event/day/execute/flat",
      grouping: "flat",
      itemIds: ["c1", "c2", "e0"],
    });
    act(() => result.current.selection.selectItemForRange("c1", presentation));
    act(() => result.current.selection.selectItemForRange("c2", presentation));
    act(() =>
      consumer === "column-button"
        ? result.current.commands.moveToExecuteColumn(["c1", "c2"])
        : result.current.commands.moveItem(
            "c1",
            "__END_OF_LIST__",
            "execute",
            "candidate",
            frozenDrag(
              "candidate",
              "execute",
              ["c1", "c2"],
              ["c1", "c2"],
              [c1, c2],
            ),
          ),
    );
    expect(h.spies.queueShoppingMovePatch).toHaveBeenCalledTimes(1);
    expect(ownerSpies).toHaveLength(1);
    if (scenario === "reselected") {
      // Distinct updates form ABA: membership returns to checked, ownership does not.
      act(() =>
        result.current.selection.selectItemForRange("c1", presentation),
      );
      act(() =>
        result.current.selection.selectItemForRange("c1", presentation),
      );
    }
    act(() => result.current.selection.selectItemForRange("e0", presentation));
    const { rangeStart, rangeEnd } = result.current.selection;
    if (scenario === "context-changed") {
      activeDay = "another-day";
      rerender();
    } else if (scenario === "unmounted") unmount();
    await act(async () => {
      finish(
        scenario === "aborted"
          ? { status: "aborted", reason: "placement changed" }
          : scenario === "cancelled"
            ? { status: "cancelled" }
            : { status: "committed" },
      );
      await completion;
    });
    expect([...result.current.selection.selectedItemIds]).toEqual(
      scenario === "unrelated"
        ? ["e0"]
        : scenario === "reselected"
          ? ["c1", "e0"]
          : ["c1", "c2", "e0"],
    );
    expect(result.current.selection.rangeStart).toBe(rangeStart);
    expect(result.current.selection.rangeEnd).toBe(rangeEnd);
    expect(ownerSpies[0].release).toHaveBeenCalledTimes(1);
    if (["aborted", "cancelled", "context-changed"].includes(scenario))
      expect(ownerSpies[0].consume).not.toHaveBeenCalled();
    const selected = result.current.selection.selectedItemIds;
    act(() => ownerSpies[0].consume());
    expect(result.current.selection.selectedItemIds).toBe(selected);
    expect(h.spies.setSortState).not.toHaveBeenCalled();
    expect(h.stores.blockSortDirection).toBe("asc");
  },
);

it("ends a valid same-order D&D range without consuming checks, sort or data", () => {
  const entries = [0, 1, 2, 3].map((index) =>
    item(`e${index}`, { number: `${index + 1}` }),
  );
  const h = createHarness({
    eventLists: { [EVENT]: entries },
    executeModeItems: { [EVENT]: { [DAY]: entries.map((value) => value.id) } },
    blockSortDirection: "desc",
  });
  h.spies.queueShoppingMovePatch.mockReturnValue({
    status: "noop",
    reason: "same-order",
  });
  const capture = vi.fn();
  const clearRange = vi.fn();
  const { result } = renderHook(() => {
    const selection = useListInteractionState();
    const commands = useShoppingItemMutationCommands({
      ...h.ports,
      state: { ...h.ports.state, selectedItemIds: selection.selectedItemIds },
      actions: {
        ...h.ports.actions,
        captureSelectionConsumption: (ids) => {
          capture();
          return selection.captureSelectionConsumption(ids);
        },
        removeSelectedItemIds: selection.removeSelectedItemIds,
        clearRangeSelection: () => {
          clearRange();
          selection.clearRangeSelection();
        },
      },
    });
    return { selection, commands };
  });
  const presentation = buildRangePresentation({
    scopeKey: "event/day/execute/flat",
    grouping: "flat",
    itemIds: entries.map((value) => value.id),
  });
  act(() => result.current.selection.selectItemForRange("e0", presentation));
  act(() => result.current.selection.selectItemForRange("e2", presentation));
  act(() =>
    result.current.selection.toggleRangeItemIdsSelection(["e0", "e1", "e2"]),
  );
  expect(result.current.selection.rangeStart).not.toBeNull();
  expect(result.current.selection.rangeEnd).not.toBeNull();
  const selected = result.current.selection.selectedItemIds;
  act(() =>
    result.current.commands.moveItem(
      "e0",
      "e3",
      "execute",
      "execute",
      frozenDrag(
        "execute",
        "execute",
        ["e0", "e1", "e2"],
        ["e0", "e1", "e2"],
        entries.slice(0, 3),
      ),
    ),
  );
  expect(h.spies.queueShoppingMovePatch).toHaveBeenCalledTimes(1);
  expect(result.current.selection.rangeStart).toBeNull();
  expect(result.current.selection.rangeEnd).toBeNull();
  expect(result.current.selection.selectedItemIds).toBe(selected);
  expect([...selected].sort()).toEqual(["e0", "e1", "e2"]);
  expect(clearRange).toHaveBeenCalledTimes(1);
  expect(capture).not.toHaveBeenCalled();
  expect(h.spies.setSortState).not.toHaveBeenCalled();
  expect(h.stores.blockSortDirection).toBe("desc");
  expect(h.spies.setEventLists).not.toHaveBeenCalled();
  expect(h.spies.updateExecuteModeItems).not.toHaveBeenCalled();
  expect(h.spies.notify).not.toHaveBeenCalled();
});

describe.each(["header", "card"])("execute %s adjacency", (control) => {
  const foreignKinds = ["hall", "priority"] as const;
  type ForeignKind = (typeof foreignKinds)[number];
  const entries = (kind: ForeignKind, fragmented = false) => [
    item("a1", { number: "01a", quantity: 3, price: 1200 }),
    item("foreign-1", {
      block: kind === "hall" ? "B" : "A",
      number: "91a",
      priorityLevel: kind === "priority" ? "priority" : "none",
    }),
    item("b", { number: "02a" }),
    item("a2", { number: fragmented ? "01a2" : "03a" }),
    item("foreign-2", {
      block: kind === "hall" ? "B" : "A",
      number: "92a",
      priorityLevel: kind === "priority" ? "priority" : "none",
    }),
    item("c", { number: "04a" }),
    item("d", { number: "05a" }),
  ];
  function headerHarness(
    kind: ForeignKind,
    rawIds: string[],
    requestedIds: string[],
    fragmented = false,
  ) {
    const source: PersistenceSnapshot = {
      ...emptyApplicationSnapshotForImport(),
      eventLists: {
        [EVENT]: [
          ...entries(kind, fragmented),
          item("candidate", { number: "98a" }),
          item("other-day", { eventDate: "day-2", number: "99a" }),
        ],
        history: [item("past", { eventDate: "previous-event" })],
      },
      eventConsistency: {
        [EVENT]: createEventConsistency(),
        history: createEventConsistency(),
      },
      executeModeItems: {
        [EVENT]: { [DAY]: rawIds, "day-2": ["other-day"] },
      },
      dayModes: { [EVENT]: { [DAY]: "edit" } },
      hallDefinitions: {
        [EVENT]: {
          [`__mapless__:${DAY}`]: [
            { id: "east", name: "東館", vertices: [], blockNames: ["A"] },
            { id: "west", name: "西館", vertices: [], blockNames: ["B"] },
          ],
        },
      },
    };
    const displayed = projectConsistencySnapshot(source, EVENT, DAY);
    const allItems = displayed.eventLists[EVENT] as ShoppingItem[];
    const byId = new Map(allItems.map((entry) => [entry.id, entry]));
    const selectedItemIds = new Set(requestedIds);
    const h = createHarness({
      eventLists: { [EVENT]: allItems },
      items: allItems,
      executeModeItems: { [EVENT]: source.executeModeItems[EVENT] },
      selectedItemIds,
      spaceGroupDragItemIds: control === "header" ? requestedIds : null,
      blockSortDirection: "desc",
      areItemsInSameHallGroup: (first, second) =>
        isSameExecutionPlacementGroup(byId.get(first)!, byId.get(second)!),
    });
    let replayed: PersistenceSnapshot | undefined;
    h.spies.queueShoppingMovePatch.mockImplementation((input) => {
      const command: ApplicationShoppingMove = {
        version: 1,
        eventName: input.eventName,
        day: input.day,
        sourceColumn: input.sourceColumn,
        targetColumn: input.targetColumn,
        requestedIds: input.requestedIds,
        effectiveIds: input.effectiveIds,
        hoverId: input.hoverId,
        baselineItemIds: input.baselineItemIds,
        itemIds: (input.eventListItems ?? allItems).map((entry) => entry.id),
        baselineExecuteIds: input.baselineExecuteIds,
        executeIds: input.executeModeItems![DAY],
        baselineVisits: shoppingMoveVisitBaseline(source, EVENT, DAY),
        initialDayMergeSignature: shoppingMoveInitialDayMergeSignature(
          source,
          EVENT,
          DAY,
        ),
      };
      command.placementBaseline = shoppingMovePlacementBaseline(
        source,
        command,
      );
      const latest = structuredClone(source);
      (latest.eventLists[EVENT] as ShoppingItem[]).find(
        (entry) => entry.id === "a1",
      )!.quantity = 7;
      (latest.eventLists[EVENT] as ShoppingItem[]).find(
        (entry) => entry.id === "foreign-1",
      )!.remarks = "保存待ちのメモ";
      const planned = planShoppingMove(latest, command);
      expect(planned.confirmation).toBeUndefined();
      replayed = planned.snapshot;
      h.stores.executeModeItems = replayed.executeModeItems;
      h.refs.executeModeItemsRef.current = replayed.executeModeItems;
      return {
        status: "accepted",
        operationId: "header",
        moveId: "header:1",
      };
    });
    return { ...h, source, selectedItemIds, replayed: () => replayed };
  }
  function expectSavedHeaderMove(
    h: ReturnType<typeof headerHarness>,
    expected: string[],
    effectiveIds: string[],
  ) {
    expect(h.spies.queueShoppingMovePatch).toHaveBeenCalledOnce();
    expect(h.spies.queueShoppingMovePatch).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceColumn: "execute",
        targetColumn: "execute",
        effectiveIds,
        executeModeItems: {
          ...h.source.executeModeItems[EVENT],
          [DAY]: expected,
        },
      }),
    );
    const saved = h.replayed()!;
    expect(saved.executeModeItems[EVENT][DAY]).toEqual(expected);
    const moving = new Set(effectiveIds);
    expect(
      saved.executeModeItems[EVENT][DAY].filter((id) => !moving.has(id)),
    ).toEqual(
      h.source.executeModeItems[EVENT][DAY].filter((id) => !moving.has(id)),
    );
    expect(expected.filter((id) => id.startsWith("foreign-"))).toEqual([
      "foreign-1",
      "foreign-2",
    ]);
    expect(saved.executeModeItems[EVENT]["day-2"]).toEqual(["other-day"]);
    expect(saved.eventLists.history).toBeDefined();
    expect(saved.eventLists.history).toEqual(h.source.eventLists.history);
    expect(saved.eventLists[EVENT]).toEqual(
      (h.source.eventLists[EVENT] as ShoppingItem[]).map((entry) =>
        entry.id === "a1"
          ? { ...entry, quantity: 7 }
          : entry.id === "foreign-1"
            ? { ...entry, remarks: "保存待ちのメモ" }
            : entry,
      ),
    );
    expect(h.source.executeModeItems[EVENT][DAY]).toEqual(
      h.spies.queueShoppingMovePatch.mock.calls[0][0].baselineExecuteIds,
    );
    expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
  }

  it.each(
    foreignKinds.flatMap((kind) => [
      {
        kind,
        direction: "up" as const,
        moving: "a2",
        expected: ["a2", "a1", "foreign-1", "foreign-2", "c"],
      },
      {
        kind,
        direction: "down" as const,
        moving: "a1",
        expected: ["foreign-1", "a2", "foreign-2", "a1", "c"],
      },
    ]),
  )(
    "moves $direction past the displayed neighbor despite interleaved $kind visits and replays only moved IDs",
    ({ kind, direction, moving, expected }) => {
      const h = headerHarness(
        kind,
        ["a1", "foreign-1", "a2", "foreign-2", "c"],
        [moving],
      );
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(h.ports),
      );
      act(() =>
        direction === "up"
          ? result.current.moveItemUp(moving, "execute")
          : result.current.moveItemDown(moving, "execute"),
      );
      expectSavedHeaderMove(h, expected, [moving]);
    },
  );

  it.each(
    foreignKinds.flatMap((kind) =>
      ["a1", "a2"].map((clicked) => ({ kind, clicked })),
    ),
  )(
    "moves every member of a split visit from $clicked past its logical neighbor with interleaved $kind visits",
    ({ kind, clicked }) => {
      const h = headerHarness(
        kind,
        ["a1", "foreign-1", "b", "a2", "foreign-2", "c"],
        [clicked],
        true,
      );
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(h.ports),
      );
      act(() => result.current.moveItemDown(clicked, "execute"));
      expectSavedHeaderMove(
        h,
        ["foreign-1", "b", "foreign-2", "a1", "a2", "c"],
        ["a1", "a2"],
      );
    },
  );

  it.each(foreignKinds)(
    "moves a visit up before the first raw member of a split neighbor with interleaved %s visits",
    (kind) => {
      const h = headerHarness(
        kind,
        ["a1", "foreign-1", "b", "a2", "foreign-2", "c"],
        ["b"],
        true,
      );
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(h.ports),
      );
      act(() => result.current.moveItemUp("b", "execute"));
      expectSavedHeaderMove(
        h,
        ["b", "a1", "foreign-1", "a2", "foreign-2", "c"],
        ["b"],
      );
    },
  );

  it.each(foreignKinds)(
    "moves down after a split neighbor's logical visit without passing the following visit with foreign %s visits",
    (kind) => {
      const h = headerHarness(
        kind,
        ["b", "a1", "c", "a2", "foreign-1", "foreign-2"],
        ["b"],
        true,
      );
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(h.ports),
      );
      act(() => result.current.moveItemDown("b", "execute"));
      expectSavedHeaderMove(
        h,
        ["a1", "b", "c", "a2", "foreign-1", "foreign-2"],
        ["b"],
      );
    },
  );
  it.each(foreignKinds)(
    "moves multiple same-group visits up without normalizing interleaved %s visits",
    (kind) => {
      const h = headerHarness(
        kind,
        ["a1", "foreign-1", "b", "a2", "foreign-2", "c", "d"],
        ["b", "c"],
        true,
      );
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(h.ports),
      );
      act(() => result.current.moveItemUp("b", "execute"));
      expectSavedHeaderMove(
        h,
        ["b", "c", "a1", "foreign-1", "a2", "foreign-2", "d"],
        ["b", "c"],
      );
    },
  );

  it.each(foreignKinds)(
    "moves noncontiguous selected visits down while retaining a split visit's book order and foreign %s order",
    (kind) => {
      const h = headerHarness(
        kind,
        ["a1", "foreign-1", "b", "a2", "foreign-2", "c", "d"],
        ["a1", "c"],
        true,
      );
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(h.ports),
      );
      act(() => result.current.moveItemDown("a1", "execute"));
      expectSavedHeaderMove(
        h,
        ["foreign-1", "b", "foreign-2", "d", "a1", "a2", "c"],
        ["a1", "a2", "c"],
      );
    },
  );

  it.each(foreignKinds)(
    "rejects mixed %s header targets without queueing, consuming selection, or clearing sort",
    (kind) => {
      const h = headerHarness(
        kind,
        ["a1", "foreign-1", "a2", "foreign-2", "c"],
        ["a1", "foreign-1"],
      );
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(h.ports),
      );
      act(() => result.current.moveItemDown("a1", "execute"));
      expect(h.spies.queueShoppingMovePatch).not.toHaveBeenCalled();
      expect(h.spies.clearRangeSelection).not.toHaveBeenCalled();
      expect(h.spies.setSortState).not.toHaveBeenCalled();
      expect(h.spies.removeSelectedItemIds).not.toHaveBeenCalled();
      expect([...h.selectedItemIds]).toEqual(["a1", "foreign-1"]);
      expect(h.stores.blockSortDirection).toBe("desc");
    },
  );

  it.each(["up", "down"] as const)(
    "keeps the logical %s edge as a no-op despite foreign raw visits",
    (direction) => {
      const moving = direction === "up" ? "a1" : "c";
      const h = headerHarness(
        "hall",
        ["a1", "foreign-1", "a2", "foreign-2", "c"],
        [moving],
      );
      const { result } = renderHook(() =>
        useShoppingItemMutationCommands(h.ports),
      );
      act(() =>
        direction === "up"
          ? result.current.moveItemUp(moving, "execute")
          : result.current.moveItemDown(moving, "execute"),
      );
      expect(h.spies.queueShoppingMovePatch).not.toHaveBeenCalled();
      expect(h.spies.clearRangeSelection).not.toHaveBeenCalled();
      expect(h.spies.setSortState).not.toHaveBeenCalled();
      expect([...h.selectedItemIds]).toEqual([moving]);
    },
  );
});

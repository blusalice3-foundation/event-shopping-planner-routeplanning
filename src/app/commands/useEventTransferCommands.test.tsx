import type { EventWorkbookAdditionalData } from "../../xlsx/domain/eventWorkbook";
import type { XlsxImportResult } from "../../xlsx/domain/types";
import xlsxLimits from "../../../config/xlsx-limits.json";
import {
  buildXlsxEventRestoreSource,
  toImportedEventData,
} from "../../features/events/fileImport";
import { dayMergeChoicePrefix } from "../../features/consistency/domain/dayMergeMutation";
import {
  createEventConsistency,
  createDayConsistency,
  createVisitContext,
} from "../../types/consistency";
import {
  exportToXlsx,
  importFromXlsx,
} from "../../xlsx/engine/eventWorkbookEngine";
import type { ExportOptions } from "../../types/export";
// @vitest-environment jsdom

import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ExportOptionsDialog from "../../components/ExportOptionsDialog";
import { previewEventExportManifest } from "../../features/events/exportFlow";

// Counts the preview computations without changing them: the real function
// still runs behind the spy.
vi.mock("../../features/events/exportFlow", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../features/events/exportFlow")>();
  return {
    ...actual,
    previewEventExportManifest: vi.fn(actual.previewEventExportManifest),
  };
});
import type {
  PersistenceCommandPort,
  PersistenceSnapshot,
} from "../ports/PersistenceCommandPort";
import {
  DEFAULT_BLOCK_DETECTION_SETTINGS,
  type BlockDetectionSettings,
} from "../../types/map";
import type { ShoppingItem } from "../../types/item";
import type { AppBackupV1 } from "../../utils/appBackup";
import { LARGE_XLSX_RESTORE_DEFER_ITEM_THRESHOLD } from "../../features/events/uiOrchestration";
import type { EventTransferCommandPorts } from "./useEventTransferCommands";
import { useEventTransferCommands } from "./useEventTransferCommands";

const eventItem: ShoppingItem = {
  id: "item-1",
  circle: "A",
  eventDate: "1日目",
  block: "A",
  number: "01",
  title: "",
  price: null,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
};

const emptySnapshot = () => ({
  eventLists: {},
  eventMetadata: {},
  executeModeItems: {},
  dayModes: {},
  mapData: {},
  mapRotationSettings: {},
  routeSettings: {},
  hallDefinitions: {},
  hallRouteSettings: {},
  mapViewportSettings: {},
  eventConsistency: {},
});

const createPersistenceCommands = (): PersistenceCommandPort => ({
  inspectConsistencyUpgrade: vi.fn(async () => null),
  bindApplicationSettings: vi.fn(() => () => {}),
  readApplicationSnapshot: vi.fn(async () => ({
    snapshot: emptySnapshot(),
    expectedRoots: {},
    consistencyMissing: false,
  })),
  saveEventConsistency: vi.fn(async () => {}),
  loadPreference: vi.fn(() => null),
  savePreference: vi.fn(),
  readBlockDetectionSettings: vi.fn(() => null),
  readBlockDetectionSettingsForBackup: vi.fn(() => ({})),
  saveBlockDetectionSettings: vi.fn(),
  removeBlockDetectionSettingsForEvent: vi.fn(),
  renameBlockDetectionSettingsForEvent: vi.fn(),
  migrateFromLocalStorage: vi.fn(async () => ({
    status: "not-needed" as const,
  })),
  adoptRecoveryCandidate: vi.fn(async () => undefined),
  saveEventLists: vi.fn(async () => undefined),
  saveEventMetadata: vi.fn(async () => undefined),
  saveExecuteModeItems: vi.fn(async () => undefined),
  saveDayModes: vi.fn(async () => undefined),
  saveMapDataChanges: vi.fn(async () => undefined),
  saveMapRotationSettings: vi.fn(async () => undefined),
  saveRouteSettings: vi.fn(async () => undefined),
  saveHallDefinitions: vi.fn(async () => undefined),
  saveHallRouteSettings: vi.fn(async () => undefined),
  saveMapViewportSettings: vi.fn(async () => undefined),
  restoreAppDataAtomically: vi.fn(async () => undefined),
  commitApplicationSnapshotAtomically: vi.fn(async () => undefined),
  deleteEventAtomically: vi.fn(async () => undefined),
  renameEventAtomically: vi.fn(async () => undefined),
  restoreAppDataWithBlockDetectionSettings: vi.fn(async () => undefined),
});

const createBackup = (items: ShoppingItem[] = [eventItem]): AppBackupV1 => ({
  kind: "event-shopping-planner-backup",
  version: 2,
  exportedAt: "2026-08-09T00:00:00.000Z",
  data: {
    ...emptySnapshot(),
    eventLists: { source: items },
    eventConsistency: {
      source: {
        ...createEventConsistency(),
        blockDetectionSettings: structuredClone(
          DEFAULT_BLOCK_DETECTION_SETTINGS,
        ),
      },
    },
  },
});

const createPorts = (
  overrides: Partial<EventTransferCommandPorts> = {},
): EventTransferCommandPorts => {
  const persistenceCommands = createPersistenceCommands();
  const ports: EventTransferCommandPorts = {
    requestMutation: vi.fn(
      async (intent) =>
        (
          await intent.plan(
            structuredClone(
              Object.fromEntries(
                Object.keys(emptySnapshot()).map((key) => [
                  key,
                  ports[key as keyof EventTransferCommandPorts],
                ]),
              ) as ReturnType<typeof emptySnapshot>,
            ),
          )
        ).snapshot,
    ),
    readExportSnapshot: vi.fn(async () =>
      structuredClone(
        Object.fromEntries(
          Object.keys(emptySnapshot()).map((key) => [
            key,
            ports[key as keyof EventTransferCommandPorts],
          ]),
        ) as ReturnType<typeof emptySnapshot>,
      ),
    ),
    appRuntime: {
      persistenceCommands,
      xlsxCommands: {
        importWorkbook: vi.fn(),
        exportWorkbook: vi.fn(),
      },
      downloadXlsx: vi.fn(),
    },
    ...emptySnapshot(),
    startupState: { status: "ready" },
    exportEventName: null,
    pendingBackup: null,
    pendingXlsxRestoreCompletion: null,
    navigationCommands: {
      openEvent: vi.fn(),
      showEventList: vi.fn(),
    },
    clearSelection: vi.fn(),
    runExclusiveRestore: vi.fn(async (_values, restore) => restore()),
    openExport: vi.fn(),
    confirmEventOverlay: vi.fn(),
    openBackupRestore: vi.fn(),
    confirmBackupRestore: vi.fn(),
    startXlsxOperation: vi.fn(() => "xlsx-operation-1"),
    updateXlsxOperation: vi.fn(),
    clearXlsxOperation: vi.fn(),
    setEventLists: vi.fn(),
    setEventMetadata: vi.fn(),
    setExecuteModeItemsCommitted: vi.fn(),
    setDayModes: vi.fn(),
    setMapData: vi.fn(),
    setMapRotationSettings: vi.fn(),
    setRouteSettings: vi.fn(),
    setHallDefinitions: vi.fn(),
    setHallRouteSettings: vi.fn(),
    setMapViewportSettings: vi.fn(),
    ...overrides,
  };
  return ports;
};

describe("XLSX input allocation guard", () => {
  it.each([0, 1])(
    "checks the compressed limit before reading bytes (excess %i)",
    async (excess) => {
      const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
      try {
        const ports = createPorts();
        vi.mocked(
          ports.appRuntime.xlsxCommands.importWorkbook,
        ).mockResolvedValue({
          kind: "event-import",
          value: {
            success: false,
            eventName: "",
            items: [],
            errors: ["fixture"],
          },
        });
        const arrayBuffer = vi.fn(async () => new ArrayBuffer(1));
        const file = {
          name: "bounded.xlsx",
          size: xlsxLimits.maxCompressedBytes + excess,
          arrayBuffer,
        } as unknown as File;
        const input = {
          target: { files: [file], value: "bounded.xlsx" },
        } as unknown as Parameters<
          ReturnType<typeof useEventTransferCommands>["handleExportFileImport"]
        >[0];
        const { result, unmount } = renderHook(() =>
          useEventTransferCommands(ports),
        );
        await act(() => result.current.handleExportFileImport(input));
        expect(input.target.value).toBe("");
        expect(arrayBuffer).toHaveBeenCalledTimes(excess ? 0 : 1);
        expect(
          ports.appRuntime.xlsxCommands.importWorkbook,
        ).toHaveBeenCalledTimes(excess ? 0 : 1);
        if (excess)
          expect(alert).toHaveBeenCalledWith(expect.stringContaining("32 MiB"));
        expect(ports.openBackupRestore).not.toHaveBeenCalled();
        expect(ports.requestMutation).not.toHaveBeenCalled();
        expect(ports.clearXlsxOperation).toHaveBeenCalledOnce();
        unmount();
      } finally {
        alert.mockRestore();
      }
    },
  );
});

describe("useEventTransferCommands", () => {
  it("opens export options only for an event with exportable items", async () => {
    const ports = createPorts({ eventLists: { event: [eventItem] } });
    const { result } = renderHook(() => useEventTransferCommands(ports));

    await act(() => result.current.handleExportEvent("event"));

    expect(ports.openExport).toHaveBeenCalledWith("event");
  });

  it("restores app data and auxiliary settings through one persistence command", async () => {
    const settings = structuredClone(
      DEFAULT_BLOCK_DETECTION_SETTINGS,
    ) as BlockDetectionSettings;
    const ports = createPorts({ pendingBackup: createBackup() });
    const { result } = renderHook(() => useEventTransferCommands(ports));

    await act(async () => {
      await result.current.handleBackupRestore("source", "target");
    });

    expect(ports.requestMutation).toHaveBeenCalledOnce();
    // 監査 2026-12-27 の2番：復元は、置き換えるイベントを名指しして頼む
    // （入口が、共有中のイベントの置き換えを断れるように）。
    expect(vi.mocked(ports.requestMutation).mock.calls[0][0]).toMatchObject({
      events: ["target"],
      replacesEvents: ["target"],
    });
    const saved = await vi.mocked(ports.requestMutation).mock.results[0].value;
    expect(saved.eventLists).toEqual({ target: [eventItem] });
    expect(saved.eventConsistency.target.blockDetectionSettings).toEqual(
      settings,
    );
    expect(ports.setEventLists).not.toHaveBeenCalled();
    expect(ports.navigationCommands.openEvent).toHaveBeenCalledWith(
      "target",
      "1日目",
    );
    expect(ports.clearSelection).toHaveBeenCalledOnce();
  });

  it.each([
    { existing: false, message: "targetを作成しました。" },
    { existing: true, message: "targetを更新しました。" },
  ])(
    "tells a new restore from an overwrite (existing: $existing) without the read that copies every day map",
    async ({ existing, message }) => {
      const alertSpy = vi
        .spyOn(globalThis, "alert")
        .mockImplementation(() => {});
      try {
        const run = async (shared: boolean) => {
          const ports = createPorts({
            pendingBackup: createBackup(),
            pendingXlsxRestoreCompletion: { errors: [], itemCount: 1 },
            ...(existing
              ? {
                  eventLists: { target: [eventItem] },
                  eventConsistency: { target: createEventConsistency() },
                }
              : {}),
          });
          if (shared)
            ports.readExportOptionsSnapshot = vi.fn(
              vi.mocked(ports.readExportSnapshot).getMockImplementation()!,
            );
          const { result } = renderHook(() => useEventTransferCommands(ports));
          await act(async () => {
            await result.current.handleBackupRestore("source", "target");
          });
          const saved = (await vi.mocked(ports.requestMutation).mock.results[0]
            .value) as ReturnType<typeof emptySnapshot>;
          return { ports, saved, alerts: alertSpy.mock.calls.splice(0) };
        };
        const sharing = await run(true);
        const copying = await run(false);
        expect(sharing.ports.readExportOptionsSnapshot).toHaveBeenCalledOnce();
        expect(sharing.ports.readExportSnapshot).not.toHaveBeenCalled();
        expect(copying.ports.readExportSnapshot).toHaveBeenCalledOnce();
        expect(sharing.alerts).toEqual(copying.alerts);
        expect(sharing.alerts).toHaveLength(1);
        expect(String(sharing.alerts[0][0])).toContain(message);
        expect(sharing.saved).toEqual(copying.saved);
      } finally {
        alertSpy.mockRestore();
      }
    },
  );

  it("keeps a large XLSX restore on the event list after the atomic commit", async () => {
    const restoredItems = Array.from(
      { length: LARGE_XLSX_RESTORE_DEFER_ITEM_THRESHOLD },
      (_, index): ShoppingItem => ({
        ...eventItem,
        id: `large-${index}`,
      }),
    );
    const alertSpy = vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    const ports = createPorts({
      pendingBackup: createBackup(restoredItems),
      pendingXlsxRestoreCompletion: {
        errors: [],
        itemCount: restoredItems.length,
      },
    });
    const { result } = renderHook(() => useEventTransferCommands(ports));

    await act(async () => {
      await result.current.handleBackupRestore("source", "large-import");
    });

    expect(ports.requestMutation).toHaveBeenCalledOnce();
    expect(ports.navigationCommands.openEvent).not.toHaveBeenCalled();
    expect(ports.navigationCommands.showEventList).toHaveBeenCalledOnce();
    expect(alertSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        `大規模なExcel復元（${restoredItems.length}件）のため、リストは自動で開かずイベント一覧に戻りました。`,
      ),
    );
    alertSpy.mockRestore();
  });

  it("still opens an XLSX restore immediately below the large-list boundary", async () => {
    const restoredItems = Array.from(
      { length: LARGE_XLSX_RESTORE_DEFER_ITEM_THRESHOLD - 1 },
      (_, index): ShoppingItem => ({
        ...eventItem,
        id: `boundary-${index}`,
      }),
    );
    const alertSpy = vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    const ports = createPorts({
      pendingBackup: createBackup(restoredItems),
      pendingXlsxRestoreCompletion: {
        errors: [],
        itemCount: restoredItems.length,
      },
    });
    const { result } = renderHook(() => useEventTransferCommands(ports));

    await act(async () => {
      await result.current.handleBackupRestore("source", "boundary-import");
    });

    expect(ports.navigationCommands.openEvent).toHaveBeenCalledWith(
      "boundary-import",
      "1日目",
    );
    expect(ports.navigationCommands.showEventList).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      `boundary-importを作成しました。\n${restoredItems.length}件`,
    );
    alertSpy.mockRestore();
  });

  it("exposes Worker progress and cancels the active XLSX operation", async () => {
    let progressListener:
      | ((
          requestId: string,
          progress: {
            phase: "serialize";
            completed: number;
            total: number;
          },
        ) => void)
      | undefined;
    let rejectExport: ((error: Error) => void) | undefined;
    let exportSignal: AbortSignal | undefined;
    const ports = createPorts({
      eventLists: { event: [eventItem] },
      exportEventName: "event",
    });
    ports.appRuntime.xlsxCommands.exportWorkbook = vi.fn(
      (_snapshot, signal, onProgress) => {
        exportSignal = signal;
        progressListener = onProgress as typeof progressListener;
        return new Promise<Uint8Array>((_resolve, reject) => {
          rejectExport = reject;
        });
      },
    );
    const { result } = renderHook(() => useEventTransferCommands(ports));

    await act(() => result.current.handleExportEvent("event"));
    let operation!: Promise<void>;
    await act(async () => {
      operation = result.current.handleConfirmExport({
        includeItems: true,
        includeLayoutInfo: false,
        includeMapData: false,
        includeRouteInfo: false,
        format: "simple",
      });
    });
    act(() => {
      progressListener?.("00000000-0000-4000-8000-000000000001", {
        phase: "serialize",
        completed: 3,
        total: 10,
      });
    });
    expect(ports.updateXlsxOperation).toHaveBeenLastCalledWith(
      "xlsx-operation-1",
      {
        kind: "export",
        progress: { phase: "serialize", completed: 3, total: 10 },
        cancelRequested: false,
      },
    );

    act(() => result.current.cancelXlsxOperation());
    expect(exportSignal?.aborted).toBe(true);
    expect(ports.updateXlsxOperation).toHaveBeenLastCalledWith(
      "xlsx-operation-1",
      {
        kind: "export",
        progress: { phase: "serialize", completed: 3, total: 10 },
        cancelRequested: true,
      },
    );

    await act(async () => {
      rejectExport?.(new DOMException("cancelled", "AbortError"));
      await operation;
    });
    expect(ports.clearXlsxOperation).toHaveBeenCalledWith("xlsx-operation-1");

    const updateCount = vi.mocked(ports.updateXlsxOperation).mock.calls.length;
    act(() => {
      progressListener?.("00000000-0000-4000-8000-000000000001", {
        phase: "serialize",
        completed: 10,
        total: 10,
      });
    });
    expect(ports.updateXlsxOperation).toHaveBeenCalledTimes(updateCount);
  });
});

it.each([
  ...Array.from(
    { length: 8 },
    (_, bits): ExportOptions => ({
      includeItems: true,
      includeLayoutInfo: !!(bits & 1),
      includeMapData: !!(bits & 2),
      includeRouteInfo: !!(bits & 4),
      format: "full",
    }),
  ),
  {
    includeItems: true,
    includeLayoutInfo: false,
    includeMapData: false,
    includeRouteInfo: false,
    format: "simple",
  } satisfies ExportOptions,
])(
  "uses the preview snapshot for the exported workbook with options %j",
  async (options) => {
    const ports = createPorts({
      exportEventName: "event",
      eventLists: { event: [{ ...eventItem, remarks: "表示時のメモ" }] },
      eventConsistency: { event: createEventConsistency() },
    });
    let exportedBytes!: Uint8Array;
    ports.appRuntime.xlsxCommands.exportWorkbook = vi.fn(async (value) => {
      const blob = await exportToXlsx(
        value.eventName,
        value.items,
        value.options,
        value.additionalData,
      );
      return new Uint8Array(await blob.arrayBuffer());
    });
    vi.mocked(ports.appRuntime.downloadXlsx).mockImplementation((bytes) => {
      exportedBytes = bytes;
    });
    const { result } = renderHook(() => useEventTransferCommands(ports));
    await act(() => result.current.handleExportEvent("event"));
    const preview = result.current.previewEventExport(options);
    // Another accepted save completes after the options were displayed.
    ports.hallDefinitions.event = {
      "__mapless__:1日目": [
        { id: "hall", name: "東", blockNames: ["A"], vertices: [] },
      ],
    };
    ports.eventConsistency.event.days["1日目"] = {
      ...createDayConsistency(),
      mapless: {
        ...createVisitContext(),
        assignments: {
          "item-1": { kind: "simple", dayKey: "1日目", hallId: "hall" },
        },
      },
    };
    ports.eventLists.event[0].remarks = "後から更新したメモ";
    await act(() => result.current.handleConfirmExport(options));
    expect(ports.readExportSnapshot).toHaveBeenCalledOnce();
    expect(result.current.previewEventExport(options)).toEqual(preview);
    const workbook = await importFromXlsx(
      new File([new Uint8Array(exportedBytes)], "event.xlsx"),
    );
    expect(workbook.success).toBe(true);
    expect(workbook.items[0].remarks).toBe("表示時のメモ");
    if (options.format === "full")
      expect(workbook.contentManifest).toEqual(preview);
    expect(
      preview.omissions.find((entry) => entry.section === "maplessAssignments"),
    ).toBeUndefined();
  },
);

describe("the export options read that shares the day maps", () => {
  const MAP = "1日目マップ";
  const dayMap = (maxRow = 3) => ({
    cells: [],
    mergedCells: [],
    maxRow,
    maxCol: 3,
    blocks: [],
  });
  const freezeDeep = (value: unknown): void => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    Object.freeze(value);
    Object.values(value).forEach(freezeDeep);
  };
  const everyOption: ExportOptions[] = [
    ...Array.from(
      { length: 8 },
      (_, bits): ExportOptions => ({
        includeItems: true,
        includeLayoutInfo: !!(bits & 1),
        includeMapData: !!(bits & 2),
        includeRouteInfo: !!(bits & 4),
        format: "full",
      }),
    ),
    {
      includeItems: true,
      includeLayoutInfo: false,
      includeMapData: false,
      includeRouteInfo: false,
      format: "simple",
    },
  ];
  // Opens the options, changes the application data, then exports.
  const run = async (sharing: boolean, options: ExportOptions) => {
    const ports = createPorts({
      exportEventName: "event",
      eventLists: { event: [{ ...eventItem, remarks: "表示時のメモ" }] },
      eventConsistency: { event: createEventConsistency() },
      mapData: { event: { [MAP]: dayMap() } } as never,
    });
    if (sharing)
      ports.readExportOptionsSnapshot = vi.fn(async () => {
        const copy = structuredClone(
          Object.fromEntries(
            Object.keys(emptySnapshot()).map((key) => [
              key,
              key === "mapData"
                ? {}
                : ports[key as keyof EventTransferCommandPorts],
            ]),
          ),
        ) as unknown as PersistenceSnapshot;
        copy.mapData = Object.fromEntries(
          Object.entries(ports.mapData).map(([eventName, maps]) => {
            Object.values(maps).forEach(freezeDeep);
            return [eventName, { ...maps }];
          }),
        );
        return copy;
      });
    const exported: unknown[] = [];
    let exportedBytes!: Uint8Array;
    ports.appRuntime.xlsxCommands.exportWorkbook = vi.fn(async (value) => {
      exported.push(structuredClone(value));
      const blob = await exportToXlsx(
        value.eventName,
        value.items,
        value.options,
        value.additionalData,
      );
      return new Uint8Array(await blob.arrayBuffer());
    });
    vi.mocked(ports.appRuntime.downloadXlsx).mockImplementation((bytes) => {
      exportedBytes = bytes;
    });
    const { result } = renderHook(() => useEventTransferCommands(ports));
    await act(() => result.current.handleExportEvent("event"));
    const openedMap = ports.mapData.event[MAP];
    const previews = everyOption.map((entry) =>
      result.current.previewEventExport(entry),
    );
    // Later accepted saves replace a day map and change other stores.
    ports.mapData.event = {
      [MAP]: dayMap(9),
      added: dayMap(),
    } as never;
    ports.eventLists.event[0].remarks = "後から更新したメモ";
    await act(() => result.current.handleConfirmExport(options));
    const workbook = await importFromXlsx(
      new File([new Uint8Array(exportedBytes)], "event.xlsx"),
    );
    return {
      ports,
      openedMap,
      previews,
      previewsAfter: everyOption.map((entry) =>
        result.current.previewEventExport(entry),
      ),
      exported,
      workbook,
    };
  };

  it.each(everyOption)(
    "previews and exports the same content as the copying read with options %j",
    async (options) => {
      const copying = await run(false, options);
      const sharing = await run(true, options);
      expect(sharing.ports.readExportOptionsSnapshot).toHaveBeenCalledOnce();
      expect(sharing.ports.readExportSnapshot).not.toHaveBeenCalled();
      expect(copying.ports.readExportSnapshot).toHaveBeenCalledOnce();
      expect(Object.isFrozen(sharing.openedMap)).toBe(true);

      expect(sharing.previews).toEqual(copying.previews);
      expect(sharing.previewsAfter).toEqual(sharing.previews);
      expect(sharing.exported).toEqual(copying.exported);
      expect(sharing.exported).toHaveLength(1);
      expect(sharing.workbook.success).toBe(true);
      expect(sharing.workbook.items).toEqual(copying.workbook.items);
      expect(sharing.workbook.items[0].remarks).toBe("表示時のメモ");
      expect(sharing.workbook).toEqual(copying.workbook);
    },
  );

  it("exports the day maps of the moment the options were opened", async () => {
    const { exported } = await run(true, everyOption[7]);
    const value = exported[0] as {
      additionalData: {
        mapData: Record<string, Record<string, { maxRow: number }>>;
      };
    };
    expect(Object.keys(value.additionalData.mapData.event)).toEqual([MAP]);
    expect(value.additionalData.mapData.event[MAP].maxRow).toBe(3);
  });
});
it("waits for earlier saves before opening the preview, including its actual omission count", async () => {
  const ports = createPorts({
    exportEventName: "event",
    eventLists: { event: [eventItem] },
    eventConsistency: { event: createEventConsistency() },
  });
  const read = vi.mocked(ports.readExportSnapshot).getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.mocked(ports.readExportSnapshot).mockImplementation(async () => {
    await gate;
    return read();
  });
  const { result } = renderHook(() => useEventTransferCommands(ports));
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.handleExportEvent("event");
  });
  expect(ports.openExport).not.toHaveBeenCalled();
  ports.hallDefinitions.event = {
    "__mapless__:1日目": [
      { id: "hall", name: "東", blockNames: ["A"], vertices: [] },
    ],
  };
  ports.eventConsistency.event.days["1日目"] = {
    ...createDayConsistency(),
    mapless: {
      ...createVisitContext(),
      assignments: {
        "item-1": { kind: "simple", dayKey: "1日目", hallId: "hall" },
      },
    },
  };
  await act(async () => {
    release();
    await pending;
  });
  const options: ExportOptions = {
    includeItems: true,
    includeLayoutInfo: false,
    includeMapData: false,
    includeRouteInfo: false,
    format: "full",
  };
  expect(result.current.previewEventExport(options).omissions).toContainEqual(
    expect.objectContaining({ section: "maplessAssignments", count: 1 }),
  );
  expect(ports.openExport).toHaveBeenCalledOnce();
});
it("uses a fresh snapshot when reopening the export settings", async () => {
  const ports = createPorts({
    exportEventName: "event",
    eventLists: { event: [eventItem] },
  });
  const { result } = renderHook(() => useEventTransferCommands(ports));
  await act(() => result.current.handleExportEvent("event"));
  ports.eventLists.event.push({ ...eventItem, id: "item-2" });
  await act(() => result.current.handleExportEvent("event"));
  expect(
    result.current.previewEventExport({
      includeItems: true,
      includeLayoutInfo: false,
      includeMapData: false,
      includeRouteInfo: false,
      format: "full",
    }).sections.items.count,
  ).toBe(2);
});

describe("export preview results while the options stay open", () => {
  const full: ExportOptions = {
    includeItems: true,
    includeLayoutInfo: true,
    includeMapData: true,
    includeRouteInfo: true,
    format: "full",
  };
  const computed = () => vi.mocked(previewEventExportManifest);

  it("computes a combination once and again only after reopening", async () => {
    const ports = createPorts({
      exportEventName: "event",
      eventLists: { event: [eventItem] },
      eventConsistency: { event: createEventConsistency() },
    });
    const { result } = renderHook(() => useEventTransferCommands(ports));
    await act(() => result.current.handleExportEvent("event"));
    computed().mockClear();

    const first = result.current.previewEventExport(full);
    expect(result.current.previewEventExport({ ...full })).toBe(first);
    expect(computed()).toHaveBeenCalledTimes(1);

    const simple = result.current.previewEventExport({
      ...full,
      format: "simple",
    });
    expect(simple).not.toEqual(first);
    expect(computed()).toHaveBeenCalledTimes(2);
    expect(result.current.previewEventExport(full)).toBe(first);
    expect(
      result.current.previewEventExport({ ...full, format: "simple" }),
    ).toBe(simple);
    expect(computed()).toHaveBeenCalledTimes(2);

    ports.eventLists.event.push({ ...eventItem, id: "item-2" });
    expect(result.current.previewEventExport(full).sections.items.count).toBe(
      1,
    );
    await act(() => result.current.handleExportEvent("event"));
    const reopened = result.current.previewEventExport(full);
    expect(computed()).toHaveBeenCalledTimes(3);
    expect(reopened).not.toBe(first);
    expect(reopened.sections.items.count).toBe(2);
    expect(first.sections.items.count).toBe(1);
  });

  it("keeps an invalid combination's error and blocks the export from the remembered result", async () => {
    const ports = createPorts({
      exportEventName: "event",
      eventLists: { event: [eventItem] },
      // Only combinations that include the layout reach this broken reference.
      executeModeItems: { event: { "1日目": ["missing"] } },
      eventConsistency: { event: createEventConsistency() },
    });
    const { result } = renderHook(() => useEventTransferCommands(ports));
    await act(() => result.current.handleExportEvent("event"));
    computed().mockClear();

    const failure = (options: ExportOptions): unknown => {
      try {
        result.current.previewEventExport(options);
      } catch (error) {
        return error;
      }
      throw new Error("the preview did not fail");
    };
    const error = failure(full) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toBe("");
    expect(failure({ ...full })).toBe(error);
    expect(computed()).toHaveBeenCalledTimes(1);

    const onExport = vi.fn();
    const view = render(
      <ExportOptionsDialog
        isOpen
        onClose={vi.fn()}
        onExport={onExport}
        hasMapData
        previewManifest={result.current.previewEventExport}
      />,
    );
    const exportButton = () =>
      screen.getByRole("button", { name: "エクスポート" });
    const layout = () =>
      screen.getByLabelText("配置情報（実行列・候補リストの順序）");
    const expectBlocked = () => {
      expect(screen.getByRole("alert").textContent).toBe(error.message);
      expect(exportButton()).toBeDisabled();
    };
    expectBlocked();
    expect(computed()).toHaveBeenCalledTimes(1);

    fireEvent.click(layout());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(exportButton()).toBeEnabled();
    expect(computed()).toHaveBeenCalledTimes(2);

    fireEvent.click(layout());
    expectBlocked();
    expect(computed()).toHaveBeenCalledTimes(2);
    fireEvent.click(exportButton());
    expect(onExport).not.toHaveBeenCalled();
    view.unmount();
  });

  it("does not remember the failure of a preview that has no matching session", async () => {
    const ports = createPorts({
      exportEventName: "event",
      eventLists: { event: [eventItem] },
      eventConsistency: { event: createEventConsistency() },
    });
    const { result } = renderHook(() => useEventTransferCommands(ports));
    expect(() => result.current.previewEventExport(full)).toThrow(
      "出力内容を確認し直してください。",
    );
    await act(() => result.current.handleExportEvent("event"));
    expect(result.current.previewEventExport(full).sections.items.count).toBe(
      1,
    );
  });
});

it.each(["JSON", "Excel"])(
  "forwards restored-day selections through the shared %s command",
  async (format) => {
    vi.spyOn(window, "alert").mockImplementation(() => {});
    const backup = createBackup();
    backup.data.executeModeItems.source = { "1日目": [eventItem.id] };
    backup.data.dayModes.source = { "1日目": "edit", " 1日目　": "execute" };
    if (format === "Excel") {
      const blob = await exportToXlsx(
        "source",
        [eventItem],
        {
          includeItems: true,
          includeLayoutInfo: true,
          includeMapData: true,
          includeRouteInfo: true,
          format: "full",
        },
        backup.data as EventWorkbookAdditionalData,
      );
      const imported = await importFromXlsx(
        new File([new Uint8Array(await blob.arrayBuffer())], "duplicate.xlsx"),
      );
      expect(imported.success).toBe(true);
      backup.data = buildXlsxEventRestoreSource(
        toImportedEventData(imported),
      ).data;
      expect(backup.data.dayModes.source).toEqual({
        "1日目": "edit",
        " 1日目　": "execute",
      });
    }
    const ports = createPorts({
      pendingBackup: backup,
      pendingXlsxRestoreCompletion:
        format === "Excel" ? { itemCount: 1, errors: [] } : null,
    });
    const prefix = dayMergeChoicePrefix("target", "1日目");
    ports.requestMutation = vi.fn<EventTransferCommandPorts["requestMutation"]>(
      async (intent) => {
        const review = intent.plan(emptySnapshot());
        expect(
          review.confirmation?.choices?.map((choice) => choice.label),
        ).toEqual(
          expect.arrayContaining(["統合先の日付表記", "統合後の表示モード"]),
        );
        expect(ports.confirmBackupRestore).not.toHaveBeenCalled();
        const selected = intent.plan(emptySnapshot(), {
          [`${prefix}destination`]: " 1日目　",
          [`${prefix}mode`]: "execute",
        });
        expect(selected.snapshot.dayModes.target).toEqual({
          " 1日目　": "execute",
        });
        expect(selected.snapshot.executeModeItems.target).toEqual({
          " 1日目　": [eventItem.id],
        });
        return selected.snapshot;
      },
    );
    const { result } = renderHook(() => useEventTransferCommands(ports));
    await act(() => result.current.handleBackupRestore("source", "target"));
    expect(ports.requestMutation).toHaveBeenCalledOnce();
    expect(ports.confirmBackupRestore).toHaveBeenCalledOnce();
  },
);

it.each(["resolve", "reject"])(
  "ignores a stale JSON %s after replacing and cancelling its candidate",
  async (outcome) => {
    const alert = vi
      .spyOn(window, "alert")
      .mockReset()
      .mockImplementation(() => {});
    const ports = createPorts({
      openBackupRestore: vi.fn(() => "restore-B"),
      closeBackupRestore: vi.fn(),
    });
    const { result } = renderHook(() => useEventTransferCommands(ports));
    let resolve!: (text: string) => void, reject!: (error: unknown) => void;
    const oldFile = {
      text: () =>
        new Promise<string>((yes, no) => {
          resolve = yes;
          reject = no;
        }),
    } as File;
    const newFile = {
      text: async () => JSON.stringify(createBackup()),
    } as File;
    const event = (file: File) =>
      ({ target: { files: [file], value: "same" } }) as unknown as Parameters<
        typeof result.current.handleBackupFileImport
      >[0];
    let old!: Promise<void>;
    act(() => {
      old = result.current.handleBackupFileImport(event(oldFile));
    });
    await act(() => result.current.handleBackupFileImport(event(newFile)));
    expect(ports.openBackupRestore).toHaveBeenCalledOnce();
    expect(result.current.handleBackupRestoreCancel("restore-B")).toBe(true);
    await act(async () => {
      if (outcome === "resolve") resolve(JSON.stringify(createBackup()));
      else reject(new Error("stale"));
      await old;
    });
    expect(ports.openBackupRestore).toHaveBeenCalledOnce();
    expect(ports.closeBackupRestore).toHaveBeenCalledExactlyOnceWith(
      "restore-B",
    );
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  },
);
it("rejects new candidate input and cancellation while an accepted restore is waiting", async () => {
  const backup = createBackup();
  let resolve!: (value: ReturnType<typeof emptySnapshot>) => void;
  const ports = createPorts({
    pendingBackup: backup,
    requestMutation: vi.fn<EventTransferCommandPorts["requestMutation"]>(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    ),
    closeBackupRestore: vi.fn(),
  });
  const { result } = renderHook(() => useEventTransferCommands(ports));
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.handleBackupRestore("source", "target");
  });
  await act(async () => {
    await Promise.resolve();
  });
  const text = vi.fn(async () => JSON.stringify(backup));
  const input = { files: [{ text }], value: "new" };
  await act(() =>
    result.current.handleBackupFileImport({
      target: input,
    } as unknown as Parameters<
      typeof result.current.handleBackupFileImport
    >[0]),
  );
  expect(input.value).toBe("");
  expect(text).not.toHaveBeenCalled();
  expect(result.current.handleBackupRestoreCancel()).toBe(false);
  await act(async () => {
    resolve({ ...emptySnapshot(), eventLists: { target: [eventItem] } });
    await pending;
  });
  expect(ports.confirmBackupRestore).toHaveBeenCalledOnce();
});

it.each([
  "Error",
  "PersistenceOutcomeUnknownError",
  "CommittedStateApplyError",
])(
  "classifies an initial restore read %s before permitting another attempt",
  async (name) => {
    const failure = Object.assign(new Error("read failed"), { name });
    const read = vi.fn().mockRejectedValue(failure);
    const ports = createPorts({
      pendingBackup: createBackup(),
      readExportSnapshot: read,
    });
    const { result } = renderHook(() => useEventTransferCommands(ports));
    await act(async () => {
      await expect(
        result.current.handleBackupRestore("source", "target"),
      ).rejects.toBe(failure);
    });
    expect(result.current.isBackupRestoreStopped).toBe(name !== "Error");
    if (name === "Error") {
      await act(async () => {
        await expect(
          result.current.handleBackupRestore("source", "target"),
        ).rejects.toBe(failure);
      });
      expect(read).toHaveBeenCalledTimes(2);
    } else {
      await act(() => result.current.handleBackupRestore("source", "target"));
      expect(read).toHaveBeenCalledTimes(1);
    }
  },
);

describe.each(["JSON", "XLSX"] as const)(
  "restore reader replacement from %s to the other format",
  (oldFormat) => {
    const fileEvent = (file: File) =>
      ({ target: { files: [file], value: "same" } }) as unknown as Parameters<
        ReturnType<typeof useEventTransferCommands>["handleBackupFileImport"]
      >[0];
    const xlsxFile = {
      name: "source.xlsx",
      arrayBuffer: async () => new ArrayBuffer(1),
    } as File;
    const xlsxResponse = (id: string): XlsxImportResult => ({
      kind: "event-import",
      value: {
        success: true,
        eventName: "xlsx-source",
        items: [{ ...eventItem, id }],
        errors: [],
      },
    });

    describe.each([false, true])(
      "current candidate cancelled: %s",
      (cancelled) => {
        it.each(["resolve", "reject", "abort"] as const)(
          "ignores old reader %s without replacing or clearing the current owner",
          async (outcome) => {
            const alert = vi
              .spyOn(window, "alert")
              .mockReset()
              .mockImplementation(() => {});
            const ports = createPorts({
              openBackupRestore: vi.fn(() => "restore-current"),
              closeBackupRestore: vi.fn(),
            });
            let resolveJson!: (text: string) => void;
            let resolveXlsx!: (value: XlsxImportResult) => void;
            let rejectOld!: (error: unknown) => void;
            let oldXlsxSignal: AbortSignal | undefined;
            const oldJsonFile = {
              text: () =>
                new Promise<string>((resolve, reject) => {
                  resolveJson = resolve;
                  rejectOld = reject;
                }),
            } as File;
            const oldXlsx = new Promise<XlsxImportResult>((resolve, reject) => {
              resolveXlsx = resolve;
              if (oldFormat === "XLSX") rejectOld = reject;
            });
            ports.appRuntime.xlsxCommands.importWorkbook = vi.fn(
              (_input, signal) => {
                oldXlsxSignal = signal;
                return oldFormat === "XLSX"
                  ? oldXlsx
                  : Promise.resolve(xlsxResponse("current-item"));
              },
            );
            const { result } = renderHook(() =>
              useEventTransferCommands(ports),
            );
            let old!: Promise<void>;
            await act(async () => {
              old =
                oldFormat === "JSON"
                  ? result.current.handleBackupFileImport(
                      fileEvent(oldJsonFile),
                    )
                  : result.current.handleExportFileImport(fileEvent(xlsxFile));
              await Promise.resolve();
            });
            expect(ports.openBackupRestore).not.toHaveBeenCalled();
            await act(async () => {
              if (oldFormat === "JSON") {
                await result.current.handleExportFileImport(
                  fileEvent(xlsxFile),
                );
              } else {
                await result.current.handleBackupFileImport(
                  fileEvent({
                    text: async () =>
                      JSON.stringify(
                        createBackup([{ ...eventItem, id: "current-item" }]),
                      ),
                  } as File),
                );
              }
            });
            if (oldFormat === "XLSX") expect(oldXlsxSignal?.aborted).toBe(true);
            expect(ports.openBackupRestore).toHaveBeenCalledOnce();
            const currentBackup = vi.mocked(ports.openBackupRestore).mock
              .calls[0][0];
            expect(Object.values(currentBackup.data.eventLists).flat()).toEqual(
              [expect.objectContaining({ id: "current-item" })],
            );
            const cleanupCount = vi.mocked(ports.clearXlsxOperation).mock.calls
              .length;
            if (cancelled) {
              expect(
                result.current.handleBackupRestoreCancel("restore-current"),
              ).toBe(true);
            } else {
              expect(
                result.current.handleBackupRestoreCancel("restore-old"),
              ).toBe(false);
            }
            await act(async () => {
              if (outcome === "resolve") {
                if (oldFormat === "JSON")
                  resolveJson(
                    JSON.stringify(
                      createBackup([{ ...eventItem, id: "old-item" }]),
                    ),
                  );
                else resolveXlsx(xlsxResponse("old-item"));
              } else {
                rejectOld(
                  outcome === "abort"
                    ? new DOMException("old cancellation", "AbortError")
                    : new Error("old reader failure"),
                );
              }
              await old;
            });
            expect(ports.openBackupRestore).toHaveBeenCalledOnce();
            expect(ports.clearXlsxOperation).toHaveBeenCalledTimes(
              cleanupCount,
            );
            expect(ports.requestMutation).not.toHaveBeenCalled();
            expect(alert).not.toHaveBeenCalled();
            const text = vi.fn(async () => JSON.stringify(createBackup()));
            const nextFile = new File([], "next.json");
            Object.defineProperty(nextFile, "text", { value: text });
            const next = fileEvent(nextFile);
            await act(() => result.current.handleBackupFileImport(next));
            expect(next.target.value).toBe("");
            if (cancelled) {
              expect(text).toHaveBeenCalledOnce();
              expect(ports.openBackupRestore).toHaveBeenCalledTimes(2);
            } else {
              expect(text).not.toHaveBeenCalled();
              expect(
                result.current.handleBackupRestoreCancel("restore-current"),
              ).toBe(true);
            }
            expect(ports.closeBackupRestore).toHaveBeenCalledExactlyOnceWith(
              "restore-current",
            );
            alert.mockRestore();
          },
        );
      },
    );
  },
);

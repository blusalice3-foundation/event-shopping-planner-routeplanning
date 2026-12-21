import { createSheetIdentityFingerprint } from "./sheetIdentity";
import { describe, expect, it } from "vitest";
import type { LegacySnapshot as AppData } from "../features/consistency/domain/migration";
import type { AppBackupEventSettings } from "./appBackup";
import {
  DEFAULT_BLOCK_DETECTION_SETTINGS,
  type DayMapData,
  type RouteSettings,
} from "../types/map";
import type { ShoppingItem } from "../types/item";
import {
  APP_BACKUP_SECTION_KEYS,
  createAppBackup,
  parseAppBackup,
  serializeAppBackup,
  validateSnapshot,
  validateSnapshotStructure,
  validateSnapshotReferences,
  validateSnapshotStructureThenReferences,
} from "./appBackup";

const createLegacyBackup = (
  data: AppData,
  exportedAt = new Date(),
  eventSettings: AppBackupEventSettings = { blockDetectionSettings: {} },
) => ({
  kind: "event-shopping-planner-backup",
  version: 1,
  exportedAt: exportedAt.toISOString(),
  data: structuredClone(data),
  eventSettings: structuredClone(eventSettings),
});
const makeAppData = (): AppData => ({
  eventLists: {
    テストイベント: [
      {
        id: "item-1",
        circle: "サークルA",
        eventDate: "1日目",
        block: "東A",
        number: "01a",
        title: "新刊",
        price: 1000,
        purchaseStatus: "None",
        quantity: 1,
        remarks: "ユーザー登録",
        sheetIdentityFingerprint: createSheetIdentityFingerprint(
          1200,
          "シート備考",
        ),
        url: "https://example.com/item-1",
        priorityLevel: "priority",
        protectionLevel: "deletable",
        source: "spreadsheet",
        assignedTo: "担当A",
        lastSyncedAt: "2026-08-01T00:00:00.000Z",
        orderIndex: 0,
        postponed: false,
        manualHallId: "hall-1",
        futureOptionalField: { preserved: true },
      },
    ],
  },
  eventMetadata: {
    テストイベント: {
      spreadsheetUrl: "https://docs.google.com/spreadsheets/d/test",
      spreadsheetSheetName: "一覧",
      lastImportDate: "2026-08-01T00:00:00.000Z",
    },
  },
  executeModeItems: {
    テストイベント: {
      "1日目": ["item-1"],
    },
  },
  dayModes: {
    テストイベント: {
      "1日目": "edit",
    },
  },
  mapData: {
    テストイベント: {
      "1日目マップ": {
        sheetName: "1日目",
        rows: 2,
        cols: 2,
        maxRow: 2,
        maxCol: 2,
        cells: [
          {
            row: 1,
            col: 1,
            value: "東A",
            backgroundColor: null,
            fontColor: null,
            borders: {
              top: { style: "thin", color: "#000000" },
              right: null,
              bottom: null,
              left: null,
            },
            isMerged: false,
            mergeParent: { row: 1, col: 1 },
            isVerticalText: false,
          },
        ],
        mergedCells: [
          {
            startRow: 1,
            startCol: 1,
            endRow: 1,
            endCol: 1,
            value: "東A",
          },
        ],
        blocks: [
          {
            name: "東A",
            startRow: 1,
            startCol: 1,
            endRow: 2,
            endCol: 2,
            numberCells: [{ row: 1, col: 1, value: 1 }],
            nameCells: [{ row: 1, col: 1 }],
            color: "#ffffff",
            id: "block-1",
            isAutoDetected: true,
            isWallBlock: false,
            cellGroups: [
              {
                type: "range",
                startRow: 1,
                startCol: 1,
                endRow: 2,
                endCol: 2,
                cells: [{ row: 1, col: 1 }],
              },
            ],
          },
        ],
      },
    },
  },
  mapRotationSettings: {
    テストイベント: {
      "1日目マップ": {
        initialAngle: 0,
        mapTabAngle: 0,
        focusModeAngle: 0,
      },
    },
  },
  routeSettings: {
    テストイベント: {
      "1日目マップ": {
        isRouteVisible: true,
        visitOrder: [
          {
            row: 1,
            col: 1,
            blockName: "東A",
            number: 1,
            order: 0,
            itemIds: ["item-1"],
          },
        ],
      },
    },
  },
  hallDefinitions: {
    テストイベント: {
      "1日目マップ": [
        {
          id: "hall-1",
          name: "東ホール",
          vertices: [
            { row: 1, col: 1 },
            { row: 1, col: 2 },
            { row: 2, col: 2 },
            { row: 2, col: 1 },
          ],
        },
      ],
    },
  },
  hallRouteSettings: {
    テストイベント: {
      "1日目マップ": {
        hallOrder: ["hall-1"],
        hallVisitLists: [{ hallId: "hall-1", itemIds: ["item-1"] }],
      },
    },
  },
  mapViewportSettings: {
    テストイベント: {
      "1日目マップ": {
        zoomLevel: 100,
        offsetX: 0,
        offsetY: 0,
      },
    },
  },
});

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const EVENT_NAME = "テストイベント";
const EVENT_DATE = "1日目";
const MAP_NAME = "1日目マップ";

const asRecord = (value: unknown): Record<string, unknown> =>
  value as Record<string, unknown>;

const asArray = (value: unknown): unknown[] => value as unknown[];

describe("appBackup", () => {
  it.each([false, true])(
    "restores old sheet fields without overwriting locked on-site values (verified=%s)",
    (verified) => {
      const source = createLegacyBackup(makeAppData());
      const item = asRecord(source.data.eventLists[EVENT_NAME][0]);
      delete item.sheetIdentityFingerprint;
      Object.assign(item, {
        price: 900,
        remarks: "ユーザー登録・現場メモ",
        purchaseStatus: "Purchased",
        protectionLevel: "deletable",
        catalogPrice: 0,
        sheetRemarks: "エラーが発生しました",
        sheetIdentityVerified: verified,
      });
      const result = parseAppBackup(source);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.errors.join("\n"));
      const restored = asRecord(result.data.eventLists[EVENT_NAME][0]);
      expect(restored).toMatchObject({
        price: 900,
        remarks: "ユーザー登録・現場メモ",
        purchaseStatus: "Purchased",
        protectionLevel: "deletable",
      });
      expect(restored.sheetIdentityFingerprint).toBe(
        verified
          ? createSheetIdentityFingerprint(0, "エラーが発生しました")
          : undefined,
      );
      for (const key of [
        "catalogPrice",
        "sheetRemarks",
        "sheetIdentityVerified",
      ])
        expect(restored).not.toHaveProperty(key);
      const serialized = serializeAppBackup(result.backup);
      expect(serialized).not.toContain('"catalogPrice"');
      expect(serialized).not.toContain('"sheetRemarks"');
      expect(serialized).not.toContain('"sheetIdentityVerified"');
      expect(parseAppBackup(serialized).data).toEqual(result.data);
      expect(item.catalogPrice).toBe(0);
      expect(item.sheetRemarks).toBe("エラーが発生しました");
    },
  );
  it("creates, serializes, and parses a complete versioned backup", () => {
    const data = makeAppData();
    const eventSettings = {
      blockDetectionSettings: {
        テストイベント: {
          ...DEFAULT_BLOCK_DETECTION_SETTINGS,
          allowedCharTypes: {
            ...DEFAULT_BLOCK_DETECTION_SETTINGS.allowedCharTypes,
          },
        },
      },
    };
    const backup = createAppBackup(
      data,
      new Date("2026-08-01T12:34:56.789Z"),
      eventSettings,
    );

    const result = parseAppBackup(serializeAppBackup(backup));

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.backup).toEqual(backup);
    expect(result.data).toEqual(backup.data);
    expect(result.backup.version).toBe(2);
    expect(
      result.data.eventConsistency[EVENT_NAME].blockDetectionSettings,
    ).toEqual(eventSettings.blockDetectionSettings[EVENT_NAME]);
    expect(
      (result.data.eventLists["テストイベント"][0] as Record<string, unknown>)
        .futureOptionalField,
    ).toEqual({ preserved: true });
  });

  it.each(APP_BACKUP_SECTION_KEYS.filter((key) => key !== "eventConsistency"))(
    "rejects a backup missing the %s section",
    (sectionName) => {
      const backup = clone(createLegacyBackup(makeAppData()));
      delete (backup.data as unknown as Record<string, unknown>)[sectionName];

      const result = parseAppBackup(backup);

      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("invalid backup was accepted");
      expect(result.errors.join("\n")).toContain(`data.${sectionName}`);
    },
  );

  it("rejects an unknown backup version", () => {
    const backup = {
      ...createLegacyBackup(makeAppData()),
      version: 999,
    };

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    expect(result.errors.join("\n")).toContain("version");
  });

  it("rejects an unknown backup kind", () => {
    const backup = {
      ...createLegacyBackup(makeAppData()),
      kind: "some-other-backup",
    };

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    expect(result.errors.join("\n")).toContain("kind");
  });

  it("accepts absent legacy event settings, rejects malformed settings, and requires the new canonical section", () => {
    const old = createLegacyBackup(makeAppData());
    delete asRecord(old).eventSettings;
    expect(parseAppBackup(old).ok).toBe(true);
    const malformed = createLegacyBackup(makeAppData());
    delete asRecord(malformed.eventSettings).blockDetectionSettings;
    expect(parseAppBackup(malformed).ok).toBe(false);
    const current = createAppBackup(makeAppData());
    delete asRecord(current.data).eventConsistency;
    const result = parseAppBackup(current);
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toContain("eventConsistency");
  });
  it("rejects malformed block-detection settings and unknown events", () => {
    const backup = clone(
      createLegacyBackup(makeAppData(), new Date(), {
        blockDetectionSettings: {
          [EVENT_NAME]: {
            ...DEFAULT_BLOCK_DETECTION_SETTINGS,
            allowedCharTypes: {
              ...DEFAULT_BLOCK_DETECTION_SETTINGS.allowedCharTypes,
            },
          },
          存在しないイベント: {
            ...DEFAULT_BLOCK_DETECTION_SETTINGS,
            allowedCharTypes: {
              ...DEFAULT_BLOCK_DETECTION_SETTINGS.allowedCharTypes,
            },
          },
        },
      }),
    );
    asRecord(
      backup.eventSettings.blockDetectionSettings[EVENT_NAME],
    ).polygonThreshold = 101;
    asRecord(
      asRecord(backup.eventSettings.blockDetectionSettings[EVENT_NAME])
        .allowedCharTypes,
    ).kanji = "true";

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    const errors = result.errors.join("\n");
    expect(errors).toContain(
      `eventSettings.blockDetectionSettings.${EVENT_NAME}.polygonThreshold`,
    );
    expect(errors).toContain(
      `eventSettings.blockDetectionSettings.${EVENT_NAME}.allowedCharTypes.kanji`,
    );
    expect(errors).toContain(
      "eventSettings.blockDetectionSettings.存在しないイベント",
    );
  });

  it("rejects a reversed block-detection number range", () => {
    const backup = clone(
      createLegacyBackup(makeAppData(), new Date(), {
        blockDetectionSettings: {
          [EVENT_NAME]: {
            ...DEFAULT_BLOCK_DETECTION_SETTINGS,
            numberCellMin: 100,
            numberCellMax: 10,
            allowedCharTypes: {
              ...DEFAULT_BLOCK_DETECTION_SETTINGS.allowedCharTypes,
            },
          },
        },
      }),
    );

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    expect(result.errors.join("\n")).toContain(
      `eventSettings.blockDetectionSettings.${EVENT_NAME}.numberCellMax`,
    );
  });

  it.each([
    {
      section: "eventLists",
      expectedPath: `data.eventLists.${EVENT_NAME}[0].sheetIdentityFingerprint`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        asRecord(
          backup.data.eventLists[EVENT_NAME][0],
        ).sheetIdentityFingerprint = "invalid";
      },
    },
    {
      section: "eventMetadata",
      expectedPath: `data.eventMetadata.${EVENT_NAME}.spreadsheetUrl`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        asRecord(backup.data.eventMetadata[EVENT_NAME]).spreadsheetUrl = 123;
      },
    },
    {
      section: "executeModeItems",
      expectedPath: `data.executeModeItems.${EVENT_NAME}.${EVENT_DATE}[0]`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        asRecord(backup.data.executeModeItems[EVENT_NAME])[EVENT_DATE] = [123];
      },
    },
    {
      section: "dayModes",
      expectedPath: `data.dayModes.${EVENT_NAME}.${EVENT_DATE}`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        asRecord(backup.data.dayModes[EVENT_NAME])[EVENT_DATE] = "preview";
      },
    },
    {
      section: "mapData",
      expectedPath: `data.mapData.${EVENT_NAME}.${MAP_NAME}.cells[0].borders.top.style`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        const dayMap = asRecord(backup.data.mapData[EVENT_NAME][MAP_NAME]);
        const cell = asRecord(asArray(dayMap.cells)[0]);
        const borders = asRecord(cell.borders);
        asRecord(borders.top).style = "glowing";
      },
    },
    {
      section: "mapRotationSettings",
      expectedPath: `data.mapRotationSettings.${EVENT_NAME}.${MAP_NAME}.initialAngle`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        asRecord(
          backup.data.mapRotationSettings[EVENT_NAME][MAP_NAME],
        ).initialAngle = "0";
      },
    },
    {
      section: "routeSettings",
      expectedPath: `data.routeSettings.${EVENT_NAME}.${MAP_NAME}.visitOrder[0].row`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        const settings = asRecord(
          backup.data.routeSettings[EVENT_NAME][MAP_NAME],
        );
        asRecord(asArray(settings.visitOrder)[0]).row = "1";
      },
    },
    {
      section: "hallDefinitions",
      expectedPath: `data.hallDefinitions.${EVENT_NAME}.${MAP_NAME}[0].vertices[0].row`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        const hall = asRecord(
          backup.data.hallDefinitions[EVENT_NAME][MAP_NAME][0],
        );
        asRecord(asArray(hall.vertices)[0]).row = "1";
      },
    },
    {
      section: "hallRouteSettings",
      expectedPath: `data.hallRouteSettings.${EVENT_NAME}.${MAP_NAME}.hallVisitLists[0].itemIds[0]`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        const settings = asRecord(
          backup.data.hallRouteSettings[EVENT_NAME][MAP_NAME],
        );
        const visitList = asRecord(asArray(settings.hallVisitLists)[0]);
        visitList.itemIds = [123];
      },
    },
    {
      section: "mapViewportSettings",
      expectedPath: `data.mapViewportSettings.${EVENT_NAME}.${MAP_NAME}.zoomLevel`,
      corrupt: (backup: ReturnType<typeof createLegacyBackup>) => {
        asRecord(
          backup.data.mapViewportSettings[EVENT_NAME][MAP_NAME],
        ).zoomLevel = "100";
      },
    },
  ])(
    "rejects a malformed known field inside $section",
    ({ expectedPath, corrupt }) => {
      const backup = clone(createLegacyBackup(makeAppData()));
      corrupt(backup);

      const result = parseAppBackup(backup);

      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("invalid backup was accepted");
      expect(result.errors.join("\n")).toContain(expectedPath);
    },
  );

  it.each([
    ["sheetIdentityFingerprint", "invalid"],
    ["limitedPurchasedQuantity", 0],
    ["url", false],
    ["priorityLevel", "urgent"],
    ["protectionLevel", "locked"],
    ["source", "manual"],
    ["assignedTo", []],
    ["lastSyncedAt", 123],
    ["orderIndex", "0"],
    ["postponed", "false"],
    ["manualHallId", 123],
  ] as const)(
    "rejects an invalid known optional item field: %s",
    (key, value) => {
      const backup = clone(createLegacyBackup(makeAppData()));
      asRecord(backup.data.eventLists[EVENT_NAME][0])[key] = value;

      const result = parseAppBackup(backup);

      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("invalid backup was accepted");
      expect(result.errors.join("\n")).toContain(
        `data.eventLists.${EVENT_NAME}[0].${key}`,
      );
    },
  );

  it("accepts legacy items with every known optional field omitted", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const item = asRecord(backup.data.eventLists[EVENT_NAME][0]);
    [
      "sheetIdentityFingerprint",
      "limitedPurchasedQuantity",
      "url",
      "priorityLevel",
      "protectionLevel",
      "source",
      "assignedTo",
      "lastSyncedAt",
      "orderIndex",
      "postponed",
      "manualHallId",
    ].forEach((key) => {
      delete item[key];
    });

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(true);
  });

  it("accepts a valid limited-purchase actual quantity", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const item = asRecord(backup.data.eventLists[EVENT_NAME][0]);
    item.purchaseStatus = "LimitedPurchase";
    item.quantity = 3;
    item.limitedPurchasedQuantity = 2;

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(true);
  });

  it("accepts a limited-purchase item whose actual quantity is still awaiting input", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const item = asRecord(backup.data.eventLists[EVENT_NAME][0]);
    item.purchaseStatus = "LimitedPurchase";
    item.quantity = 3;
    delete item.limitedPurchasedQuantity;

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(true);
  });

  it("rejects an actual limited quantity on a non-limited purchase status", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const item = asRecord(backup.data.eventLists[EVENT_NAME][0]);
    item.purchaseStatus = "Purchased";
    item.quantity = 3;
    item.limitedPurchasedQuantity = 1;

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    expect(result.errors.join("\n")).toContain(
      `data.eventLists.${EVENT_NAME}[0].limitedPurchasedQuantity`,
    );
  });

  it.each([
    ["zero", 0, 3],
    ["negative", -1, 3],
    ["equal to planned", 3, 3],
    ["greater than planned", 4, 3],
  ])(
    "rejects a limited-purchase actual quantity that is %s",
    (_label, actual, planned) => {
      const backup = clone(createLegacyBackup(makeAppData()));
      const item = asRecord(backup.data.eventLists[EVENT_NAME][0]);
      item.purchaseStatus = "LimitedPurchase";
      item.quantity = planned;
      item.limitedPurchasedQuantity = actual;

      const result = parseAppBackup(backup);

      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("invalid backup was accepted");
      expect(result.errors.join("\n")).toContain(
        `data.eventLists.${EVENT_NAME}[0].limitedPurchasedQuantity`,
      );
    },
  );

  it("repairs old route references to another day while preserving the items", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const otherDayItem = clone(backup.data.eventLists[EVENT_NAME][0]);
    asRecord(otherDayItem).id = "item-other-day";
    asRecord(otherDayItem).eventDate = "2日目";
    delete asRecord(otherDayItem).manualHallId;
    backup.data.eventLists[EVENT_NAME].push(otherDayItem);

    const routeSettings = asRecord(
      backup.data.routeSettings[EVENT_NAME][MAP_NAME],
    );
    asRecord(asArray(routeSettings.visitOrder)[0]).itemIds = ["item-other-day"];

    const hallRouteSettings = asRecord(
      backup.data.hallRouteSettings[EVENT_NAME][MAP_NAME],
    );
    asRecord(asArray(hallRouteSettings.hallVisitLists)[0]).itemIds = [
      "item-other-day",
    ];
    const maplessName = "__mapless__:1日目";
    backup.data.hallDefinitions[EVENT_NAME][maplessName] = [
      {
        id: "hall-mapless",
        name: "マップなし会場",
        vertices: [],
      },
    ];
    backup.data.hallRouteSettings[EVENT_NAME][maplessName] = {
      hallOrder: ["hall-mapless"],
      hallVisitLists: [{ hallId: "hall-mapless", itemIds: ["item-other-day"] }],
    };

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.data.eventLists[EVENT_NAME]).toEqual(
      backup.data.eventLists[EVENT_NAME].map((value) => {
        const copy = { ...asRecord(value) };
        delete copy.manualHallId;
        return copy;
      }),
    );
    const contexts = result.data.eventConsistency[EVENT_NAME].days[EVENT_DATE];
    expect(contexts.maps[MAP_NAME].route?.visitOrder).toEqual([]);
    expect(contexts.maps[MAP_NAME].hallVisitLists).toEqual([]);
  });

  it("rejects malformed nested map cells, merged cells, blocks, and groups", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const dayMap = asRecord(backup.data.mapData[EVENT_NAME][MAP_NAME]);
    const cell = asRecord(asArray(dayMap.cells)[0]);
    const mergedCell = asRecord(asArray(dayMap.mergedCells)[0]);
    const block = asRecord(asArray(dayMap.blocks)[0]);
    const numberCell = asRecord(asArray(block.numberCells)[0]);
    const cellGroup = asRecord(asArray(block.cellGroups)[0]);
    const groupedCell = asRecord(asArray(cellGroup.cells)[0]);

    asRecord(cell.mergeParent).row = "1";
    mergedCell.value = true;
    numberCell.value = "1";
    groupedCell.col = 0;

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    const errors = result.errors.join("\n");
    expect(errors).toContain(`${MAP_NAME}.cells[0].mergeParent.row`);
    expect(errors).toContain(`${MAP_NAME}.mergedCells[0].value`);
    expect(errors).toContain(`${MAP_NAME}.blocks[0].numberCells[0].value`);
    expect(errors).toContain(
      `${MAP_NAME}.blocks[0].cellGroups[0].cells[0].col`,
    );
  });

  it("rejects out-of-map coordinates and reversed map ranges", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const dayMap = asRecord(backup.data.mapData[EVENT_NAME][MAP_NAME]);
    const cell = asRecord(asArray(dayMap.cells)[0]);
    const mergedCell = asRecord(asArray(dayMap.mergedCells)[0]);
    const block = asRecord(asArray(dayMap.blocks)[0]);
    const numberCell = asRecord(asArray(block.numberCells)[0]);
    const nameCell = asRecord(asArray(block.nameCells)[0]);
    const cellGroup = asRecord(asArray(block.cellGroups)[0]);
    const groupedCell = asRecord(asArray(cellGroup.cells)[0]);
    const routeSettings = asRecord(
      backup.data.routeSettings[EVENT_NAME][MAP_NAME],
    );
    const visitPoint = asRecord(asArray(routeSettings.visitOrder)[0]);

    cell.row = 3;
    asRecord(cell.mergeParent).col = 3;
    mergedCell.startRow = 2;
    mergedCell.endRow = 1;
    mergedCell.endCol = 3;
    block.startCol = 2;
    block.endCol = 1;
    numberCell.row = 3;
    nameCell.col = 3;
    cellGroup.startRow = 2;
    cellGroup.endRow = 1;
    groupedCell.row = 3;
    visitPoint.col = 3;

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    const errors = result.errors.join("\n");
    [
      `${MAP_NAME}.cells[0].row`,
      `${MAP_NAME}.cells[0].mergeParent.col`,
      `${MAP_NAME}.mergedCells[0].endRow`,
      `${MAP_NAME}.mergedCells[0].endCol`,
      `${MAP_NAME}.blocks[0].endCol`,
      `${MAP_NAME}.blocks[0].numberCells[0].row`,
      `${MAP_NAME}.blocks[0].nameCells[0].col`,
      `${MAP_NAME}.blocks[0].cellGroups[0].endRow`,
      `${MAP_NAME}.blocks[0].cellGroups[0].cells[0].row`,
      `${MAP_NAME}.visitOrder[0].col`,
    ].forEach((expectedPath) => {
      expect(errors).toContain(expectedPath);
    });
  });

  it("normalizes orphaned display settings and accepts hall routes without definitions when they only use unassigned groups", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const missingMapName = "削除済みマップ";
    const maplessName = "__mapless__:2日目";
    backup.data.mapRotationSettings[EVENT_NAME][missingMapName] = clone(
      backup.data.mapRotationSettings[EVENT_NAME][MAP_NAME],
    );
    backup.data.mapViewportSettings[EVENT_NAME][missingMapName] = clone(
      backup.data.mapViewportSettings[EVENT_NAME][MAP_NAME],
    );
    backup.data.hallRouteSettings[EVENT_NAME][maplessName] = {
      hallOrder: ["undefined", "undefined:priority", "undefined:highest"],
      hallVisitLists: [],
    };

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(
      result.data.mapRotationSettings[EVENT_NAME][missingMapName],
    ).toBeUndefined();
    expect(
      result.data.mapViewportSettings[EVENT_NAME][missingMapName],
    ).toBeUndefined();
    expect(
      result.data.eventConsistency[EVENT_NAME].legacyPending,
    ).toContainEqual(
      expect.objectContaining({
        sourceKey: maplessName,
        payload: {
          kind: "hall-route-settings",
          settings: backup.data.hallRouteSettings[EVENT_NAME][maplessName],
        },
      }),
    );
    expect(
      backup.data.mapRotationSettings[EVENT_NAME][missingMapName],
    ).toBeDefined();
    expect(
      backup.data.mapViewportSettings[EVENT_NAME][missingMapName],
    ).toBeDefined();
  });

  it("removes orphaned display settings when creating a backup without mutating the current app data", () => {
    const data = makeAppData();
    const missingMapName = "削除済みマップ";
    data.mapRotationSettings[EVENT_NAME][missingMapName] = clone(
      data.mapRotationSettings[EVENT_NAME][MAP_NAME],
    );
    data.mapViewportSettings[EVENT_NAME][missingMapName] = clone(
      data.mapViewportSettings[EVENT_NAME][MAP_NAME],
    );

    const backup = createAppBackup(data);

    expect(
      backup.data.mapRotationSettings[EVENT_NAME][missingMapName],
    ).toBeUndefined();
    expect(
      backup.data.mapViewportSettings[EVENT_NAME][missingMapName],
    ).toBeUndefined();
    expect(data.mapRotationSettings[EVENT_NAME][missingMapName]).toBeDefined();
    expect(data.mapViewportSettings[EVENT_NAME][missingMapName]).toBeDefined();
  });

  it("rejects malformed orphaned display settings before normalization", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const missingMapName = "壊れた削除済みマップ";
    backup.data.mapRotationSettings[EVENT_NAME][missingMapName] = {
      initialAngle: "invalid",
      mapTabAngle: 0,
      focusModeAngle: 0,
    } as never;

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    expect(result.errors.join("\n")).toContain(
      `data.mapRotationSettings.${EVENT_NAME}.${missingMapName}.initialAngle`,
    );
  });

  it("rejects data-bearing settings that point to missing related data", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const missingMapName = "存在しないマップ";
    backup.data.mapRotationSettings[EVENT_NAME][missingMapName] = clone(
      backup.data.mapRotationSettings[EVENT_NAME][MAP_NAME],
    );
    backup.data.routeSettings[EVENT_NAME][missingMapName] = clone(
      backup.data.routeSettings[EVENT_NAME][MAP_NAME],
    );
    backup.data.mapViewportSettings[EVENT_NAME][missingMapName] = clone(
      backup.data.mapViewportSettings[EVENT_NAME][MAP_NAME],
    );
    backup.data.hallDefinitions[EVENT_NAME][missingMapName] = clone(
      backup.data.hallDefinitions[EVENT_NAME][MAP_NAME],
    );
    backup.data.hallRouteSettings[EVENT_NAME]["会場定義なし"] = {
      hallOrder: ["missing-hall"],
      hallVisitLists: [],
    };

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    const errors = result.errors.join("\n");
    expect(errors).toContain(
      `data.hallDefinitions.${EVENT_NAME}.${missingMapName}`,
    );
    expect(backup.data.routeSettings[EVENT_NAME][missingMapName]).toBeDefined();
  });

  it("reports all invalid required item fields and constraints", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const item = backup.data.eventLists["テストイベント"][0] as Record<
      string,
      unknown
    >;
    item.id = 123;
    item.title = null;
    item.purchaseStatus = "Unknown";
    item.quantity = 0;

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    const errors = result.errors.join("\n");
    expect(errors).toContain("eventLists.テストイベント[0].id");
    expect(errors).toContain("eventLists.テストイベント[0].title");
    expect(errors).toContain("purchaseStatus");
    expect(errors).toContain("quantity");
  });

  it("rejects duplicate item IDs within the same event", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    backup.data.eventLists["テストイベント"].push(
      clone(backup.data.eventLists["テストイベント"][0]),
    );

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    expect(result.errors.join("\n")).toContain("アイテムID「item-1」が重複");
  });

  it("rejects duplicate definitions and unknown events even when repairable references coexist", () => {
    const backup = clone(createLegacyBackup(makeAppData()));
    const eventName = "テストイベント";
    (
      backup.data.eventLists[eventName][0] as Record<string, unknown>
    ).manualHallId = "missing-manual-hall";
    backup.data.executeModeItems[eventName]["1日目"] = ["missing-execute-item"];
    (
      backup.data.routeSettings[eventName]["1日目マップ"] as {
        visitOrder: { itemIds: string[] }[];
      }
    ).visitOrder[0].itemIds = ["missing-route-item"];
    (
      backup.data.hallRouteSettings[eventName]["1日目マップ"] as {
        hallOrder: string[];
        hallVisitLists: { hallId: string; itemIds: string[] }[];
      }
    ).hallOrder = ["missing-order-hall"];
    (
      backup.data.hallRouteSettings[eventName]["1日目マップ"] as {
        hallVisitLists: { hallId: string; itemIds: string[] }[];
      }
    ).hallVisitLists = [
      {
        hallId: "missing-visit-hall",
        itemIds: ["missing-hall-route-item"],
      },
    ];
    backup.data.eventMetadata["ghost-event"] = {
      spreadsheetUrl: "",
      spreadsheetSheetName: "",
      lastImportDate: "",
    };
    backup.data.hallDefinitions[eventName]["1日目マップ"].push(
      clone(backup.data.hallDefinitions[eventName]["1日目マップ"][0]),
    );

    const result = parseAppBackup(backup);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("invalid backup was accepted");
    const errors = result.errors.join("\n");
    expect(backup.data.eventMetadata["ghost-event"]).toBeDefined();
    expect(errors).toContain("会場ID「hall-1」が重複");
  });
});

it.each(["constructor", "toString", "hasOwnProperty", "__proto__"])(
  "restores the literal legacy JSON event name %s with absent and own settings",
  (eventName) => {
    for (const settingMode of ["omitted", "empty", "own"] as const) {
      const original = makeAppData();
      const data = Object.fromEntries(
        Object.entries(original).map(([section, record]) => [
          section,
          { ...record, [eventName]: structuredClone(record[EVENT_NAME]) },
        ]),
      ) as AppData;
      const ownSettings = {
        ...DEFAULT_BLOCK_DETECTION_SETTINGS,
        numberCellMax: 321,
      };
      const eventSettings = {
        blockDetectionSettings:
          settingMode === "own" ? { [eventName]: ownSettings } : {},
      };
      const legacyBackup = createLegacyBackup(
        data,
        new Date("2026-10-16T00:00:00.000Z"),
        eventSettings,
      );
      if (settingMode === "omitted")
        delete (legacyBackup as { eventSettings?: unknown }).eventSettings;
      const result = parseAppBackup(JSON.stringify(legacyBackup));
      expect(result.errors).toEqual([]);
      if (!result.ok) throw new Error(result.errors.join("\n"));
      expect(
        Object.prototype.hasOwnProperty.call(result.data.eventLists, eventName),
      ).toBe(true);
      expect(Object.getPrototypeOf(result.data.eventLists)).toBe(
        Object.prototype,
      );
      expect(
        result.data.eventConsistency[eventName].blockDetectionSettings,
      ).toEqual(settingMode === "own" ? ownSettings : null);
      expect(result.data.eventLists[EVENT_NAME]).toEqual(
        result.data.eventLists[eventName],
      );
      const roundTrip = parseAppBackup(serializeAppBackup(result.backup));
      expect(roundTrip.data).toEqual(result.data);
      const created = createAppBackup(
        data,
        new Date("2026-10-16T00:00:00.000Z"),
        eventSettings,
      );
      expect(parseAppBackup(serializeAppBackup(created)).data).toEqual(
        result.data,
      );
    }
  },
);

describe("parsing a backup from text without copying it again", () => {
  const deepFreeze = (value: unknown): void => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  };
  const staleReference = <T extends { data: AppData }>(backup: T): T => {
    backup.data.executeModeItems[EVENT_NAME][EVENT_DATE] = [
      "missing-execute-item",
    ];
    return backup;
  };
  it.each([
    {
      name: "a legacy backup",
      backup: () => clone(createLegacyBackup(makeAppData())),
      repairs: false,
    },
    {
      name: "a legacy backup that needs a reference repaired",
      backup: () => staleReference(clone(createLegacyBackup(makeAppData()))),
      repairs: true,
    },
    {
      name: "a current backup",
      backup: () => clone(createAppBackup(makeAppData())),
      repairs: false,
    },
    {
      name: "a current backup that needs a reference repaired",
      backup: () =>
        staleReference(
          clone(createAppBackup(makeAppData())) as unknown as {
            data: AppData;
          },
        ),
      repairs: true,
    },
  ])(
    "reads $name from text exactly as from the same data passed in, which stays untouched",
    ({ backup, repairs }) => {
      const text = JSON.stringify(backup());
      const passedIn: unknown = JSON.parse(text);
      // A write into the caller's own data would throw and fail the parse.
      deepFreeze(passedIn);

      const fromText = parseAppBackup(text);
      const fromData = parseAppBackup(passedIn);

      expect(fromText.errors).toEqual([]);
      if (!fromText.ok || !fromData.ok)
        throw new Error(fromData.errors.join("\n"));
      expect(fromText).toEqual(fromData);
      expect(JSON.stringify(fromText.backup)).toBe(
        JSON.stringify(fromData.backup),
      );
      expect(JSON.stringify(passedIn)).toBe(text);
      // Parsing the same text again starts from the text, not from the first result.
      expect(parseAppBackup(text)).toEqual(fromText);
      const repaired = (fromText.backup.notices ?? []).some((notice) =>
        notice.path.includes("executeModeItems"),
      );
      expect(repaired).toBe(repairs);
      expect(
        fromText.data.executeModeItems[EVENT_NAME][EVENT_DATE],
      ).not.toContain("missing-execute-item");
      expect([
        ...validateSnapshotStructure(fromText.data),
        ...validateSnapshotReferences(fromText.data),
      ]).toEqual([]);
    },
  );
});

describe("one-pass stable snapshot validation", () => {
  type Snapshot = ReturnType<typeof createAppBackup>["data"];
  const snapshot = (): Snapshot => createAppBackup(makeAppData()).data;
  const twoPass = (data: Snapshot, maps?: WeakSet<object>) => [
    ...validateSnapshotStructure(data, true, maps),
    ...validateSnapshotReferences(data, maps),
  ];
  const cases: Array<[string, (data: Snapshot) => void]> = [
    [
      "missing item field",
      (data) => delete asRecord(data.eventLists[EVENT_NAME][0]).title,
    ],
    [
      "invalid price",
      (data) =>
        ((data.eventLists[EVENT_NAME][0] as ShoppingItem).price = Infinity),
    ],
    [
      "invalid quantity",
      (data) => ((data.eventLists[EVENT_NAME][0] as ShoppingItem).quantity = 0),
    ],
    [
      "invalid purchase enum",
      (data) =>
        (asRecord(data.eventLists[EVENT_NAME][0]).purchaseStatus = "unknown"),
    ],
    [
      "invalid optional URL",
      (data) => (asRecord(data.eventLists[EVENT_NAME][0]).url = undefined),
    ],
    [
      "invalid optional assignee",
      (data) => (asRecord(data.eventLists[EVENT_NAME][0]).assignedTo = null),
    ],
    [
      "invalid optional priority",
      (data) =>
        (asRecord(data.eventLists[EVENT_NAME][0]).priorityLevel = "unknown"),
    ],
    [
      "invalid limited purchase",
      (data) => {
        const item = data.eventLists[EVENT_NAME][0] as ShoppingItem;
        item.purchaseStatus = "LimitedPurchase";
        item.limitedPurchasedQuantity = item.quantity;
      },
    ],
    [
      "duplicate item IDs",
      (data) =>
        data.eventLists[EVENT_NAME].push(
          structuredClone(data.eventLists[EVENT_NAME][0]),
        ),
    ],
    [
      "changed item day references",
      (data) =>
        ((data.eventLists[EVENT_NAME][0] as ShoppingItem).eventDate = "2日目"),
    ],
    [
      "missing execution reference",
      (data) => data.executeModeItems[EVENT_NAME][EVENT_DATE].push("missing"),
    ],
    [
      "invalid day mode",
      (data) => (asRecord(data.dayModes[EVENT_NAME])[EVENT_DATE] = "unknown"),
    ],
    [
      "invalid map structure",
      (data) => (asRecord(data.mapData[EVENT_NAME][MAP_NAME]).rows = "two"),
    ],
    [
      "out-of-bounds map cell",
      (data) =>
        ((data.mapData[EVENT_NAME][MAP_NAME] as DayMapData).cells[0].row = 999),
    ],
    [
      "invalid display settings",
      (data) =>
        (asRecord(data.mapViewportSettings[EVENT_NAME][MAP_NAME]).zoomLevel =
          "bad"),
    ],
    [
      "invalid route reference",
      (data) => {
        const route = structuredClone(
          makeAppData().routeSettings[EVENT_NAME][MAP_NAME] as RouteSettings,
        );
        route.visitOrder[0].itemIds.push("missing");
        data.eventConsistency[EVENT_NAME].days[EVENT_DATE].maps[
          MAP_NAME
        ].route = route;
      },
    ],
    [
      "unknown event reference",
      (data) => (data.executeModeItems.missing = { [EVENT_DATE]: ["item-1"] }),
    ],
    [
      "invalid consistency structure",
      (data) => (asRecord(data.eventConsistency[EVENT_NAME]).version = 99),
    ],
    [
      "missing consistency assignment reference",
      (data) => {
        const day = data.eventConsistency[EVENT_NAME].days[EVENT_DATE];
        const context = day.maps[MAP_NAME];
        context.assignments.missing = structuredClone(
          Object.values(context.assignments)[0],
        );
      },
    ],
    [
      "errors across multiple stores",
      (data) => {
        (data.eventLists[EVENT_NAME][0] as ShoppingItem).quantity = 0;
        data.executeModeItems[EVENT_NAME][EVENT_DATE].push("missing");
        asRecord(data.eventMetadata[EVENT_NAME]).spreadsheetUrl = 4;
        (data.mapData[EVENT_NAME][MAP_NAME] as DayMapData).cells[0].row = 999;
        asRecord(data.mapViewportSettings[EVENT_NAME][MAP_NAME]).zoomLevel = -1;
      },
    ],
  ];

  it("preserves valid data, optional payloads and both existing public APIs", () => {
    const data = snapshot();
    const before = structuredClone(data);
    expect(validateSnapshot(data)).toEqual(twoPass(data));
    expect(validateSnapshot(data)).toEqual([]);
    expect(data).toEqual(before);
    expect(
      asRecord(data.eventLists[EVENT_NAME][0]).futureOptionalField,
    ).toEqual({ preserved: true });
  });

  it.each(cases)("retains the exact ordered errors for %s", (_name, mutate) => {
    const data = snapshot();
    mutate(data);
    const before = structuredClone(data);
    const expected = twoPass(data);
    expect(expected.length).toBeGreaterThan(0);
    expect(validateSnapshot(data)).toEqual(expected);
    expect(data).toEqual(before);
  });

  it("retains validated-map behavior without skipping other store or reference errors", () => {
    const data = snapshot();
    const map = data.mapData[EVENT_NAME][MAP_NAME] as DayMapData;
    asRecord(map).rows = "already validated immutable geometry";
    (data.eventLists[EVENT_NAME][0] as ShoppingItem).quantity = 0;
    data.executeModeItems[EVENT_NAME][EVENT_DATE].push("missing");
    const maps = new WeakSet<object>([map]);
    const expected = twoPass(data, maps);
    expect(expected.length).toBeGreaterThan(0);
    expect(validateSnapshot(data, maps)).toEqual(expected);
    expect(expected.join("\n")).not.toContain(`${MAP_NAME}.rows`);
    expect(expected.join("\n")).toContain("quantity");
    expect(expected.join("\n")).toContain("missing");
  });

  it("traverses item-local fields once while retaining all errors", () => {
    const data = snapshot();
    const item = data.eventLists[EVENT_NAME][0] as ShoppingItem;
    const title = item.title;
    let reads = 0;
    Object.defineProperty(item, "title", {
      enumerable: true,
      get: () => {
        reads++;
        return title;
      },
    });
    const actual = validateSnapshot(data);
    const onePassReads = reads;
    reads = 0;
    expect(twoPass(data)).toEqual(actual);
    expect(onePassReads).toBeGreaterThan(0);
    expect(reads).toBe(onePassReads * 2);
  });

  // 2026-12-08: the worker's save checks and the start-up check call this
  // instead of the two functions one after the other.
  describe("the two existing calls in one traversal", () => {
    /** What a caller gets: the ordered errors, or the error thrown. */
    const outcome = (run: () => string[]) => {
      try {
        return { errors: run() };
      } catch (error) {
        return {
          thrown: [(error as Error).name, (error as Error).message],
        };
      }
    };
    const expectSameAsTwoCalls = (data: unknown, maps?: WeakSet<object>) => {
      const expected = outcome(() => twoPass(data as Snapshot, maps));
      expect(
        outcome(() =>
          validateSnapshotStructureThenReferences(data as Snapshot, maps),
        ),
      ).toEqual(expected);
      return expected;
    };

    it("returns no error for valid data and leaves it unchanged", () => {
      const data = snapshot();
      const before = structuredClone(data);
      expect(expectSameAsTwoCalls(data)).toEqual({ errors: [] });
      expect(data).toEqual(before);
    });

    it.each(cases)(
      "returns the same ordered errors for %s",
      (_name, mutate) => {
        const data = snapshot();
        mutate(data);
        const before = structuredClone(data);
        const expected = expectSameAsTwoCalls(data);
        expect(expected.errors?.length).toBeGreaterThan(0);
        expect(data).toEqual(before);
      },
    );

    it("keeps structure errors before reference errors when both exist", () => {
      const data = snapshot();
      // A reference error in an early store, a structure error in a late one.
      data.executeModeItems[EVENT_NAME][EVENT_DATE].push("missing");
      asRecord(data.mapViewportSettings[EVENT_NAME][MAP_NAME]).zoomLevel =
        "bad";
      const structure = validateSnapshotStructure(data);
      const references = validateSnapshotReferences(data);
      expect(structure.length).toBeGreaterThan(0);
      expect(references.length).toBeGreaterThan(0);
      expect(validateSnapshotStructureThenReferences(data)).toEqual([
        ...structure,
        ...references,
      ]);
    });

    it.each(APP_BACKUP_SECTION_KEYS.map((key) => [key] as const))(
      "returns the same errors when section %s is missing or not a record",
      (key) => {
        const missing = snapshot();
        delete asRecord(missing)[key];
        expectSameAsTwoCalls(missing);
        const array = snapshot();
        asRecord(array)[key] = [];
        expectSameAsTwoCalls(array);
        const empty = snapshot();
        asRecord(empty)[key] = null;
        expectSameAsTwoCalls(empty);
      },
    );

    it("returns the same errors when maps are marked as already validated", () => {
      const data = snapshot();
      const map = data.mapData[EVENT_NAME][MAP_NAME] as DayMapData;
      asRecord(map).rows = "already validated immutable geometry";
      (data.eventLists[EVENT_NAME][0] as ShoppingItem).quantity = 0;
      data.executeModeItems[EVENT_NAME][EVENT_DATE].push("missing");
      const expected = expectSameAsTwoCalls(data, new WeakSet<object>([map]));
      expect(expected.errors?.join("\n")).not.toContain(`${MAP_NAME}.rows`);
      // An unmarked map of the same content is still validated cell by cell.
      const unmarked = expectSameAsTwoCalls(data, new WeakSet<object>());
      expect(unmarked.errors?.join("\n")).toContain(`${MAP_NAME}.rows`);
    });

    it.each([
      ["null", null],
      ["undefined", undefined],
      ["an array", []],
      ["a string", "data"],
      ["a number", 1],
    ])("keeps the two calls for a root that is %s", (_name, root) => {
      expectSameAsTwoCalls(root);
    });

    it("needs the two calls for an array that carries every section: one traversal reports it differently", () => {
      const root = Object.assign([], snapshot()) as unknown as Snapshot;
      const expected = expectSameAsTwoCalls(root);
      expect(expected.errors?.[0]).toBe(
        "data: オブジェクトである必要があります",
      );
      expect(outcome(() => validateSnapshot(root))).not.toEqual(expected);
    });

    it("reads each item once, not twice", () => {
      const data = snapshot();
      const item = data.eventLists[EVENT_NAME][0] as ShoppingItem;
      const title = item.title;
      let reads = 0;
      Object.defineProperty(item, "title", {
        enumerable: true,
        get: () => {
          reads++;
          return title;
        },
      });
      const actual = validateSnapshotStructureThenReferences(data);
      const onePassReads = reads;
      reads = 0;
      expect(twoPass(data)).toEqual(actual);
      expect(onePassReads).toBeGreaterThan(0);
      expect(reads).toBe(onePassReads * 2);
    });
  });
});

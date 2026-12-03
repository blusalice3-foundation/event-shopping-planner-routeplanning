import { beforeEach, expect, it, vi } from "vitest";
import { createSynchronousFingerprint } from "../../utils/persistenceResilience";
import { PersistenceConflictError } from "../db/errors";
import type { ObservedRevisionRoot } from "../internal/persistenceCore";

const expandCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../utils/mapDataPersistence", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../utils/mapDataPersistence")>();
  return {
    ...actual,
    expandDayMapFromStorage: (value: unknown) => {
      expandCalls.count += 1;
      return actual.expandDayMapFromStorage(value);
    },
  };
});

const {
  assertCurrentMapMatchesExpected,
  getMapDataEntryKey,
  materializeMapData,
} = await import("./mapRepository");

const KEY = getMapDataEntryKey("イベント", "1日目マップ");
const storedEntries = (text = "ユーザー登録"): Record<string, unknown> => ({
  [KEY]: {
    sheetName: "会場",
    rows: 0,
    maxRow: 2,
    maxCol: 2,
    cells: [
      { row: 1, col: 1, value: text },
      { row: 2, col: 2, value: "エラーが発生しました" },
    ],
    mergedCells: [],
    blocks: [],
  },
});
const rootFor = (entries: Record<string, unknown>): ObservedRevisionRoot =>
  ({
    synthetic: true,
    payloadFingerprint: createSynchronousFingerprint(
      materializeMapData(entries).data,
    ),
  }) as ObservedRevisionRoot;
const verify = (
  entries: Record<string, unknown>,
  root: ObservedRevisionRoot,
): { keys: string[]; expanded: number } => {
  expandCalls.count = 0;
  const keys = assertCurrentMapMatchesExpected(entries, undefined, root);
  return { keys, expanded: expandCalls.count };
};

beforeEach(() => {
  // Leave another map as the last one verified.
  const other = storedEntries("前のテスト" + Math.random());
  assertCurrentMapMatchesExpected(other, undefined, rootFor(other));
});

it("reuses the verified fingerprint only for identical stored entries", () => {
  const root = rootFor(storedEntries());
  const first = verify(storedEntries(), root);
  expect(first).toEqual({ keys: [KEY], expanded: 1 });

  // The same stored content, read again: no cell is expanded again.
  const second = verify(structuredClone(storedEntries()), root);
  expect(second).toEqual({ keys: [KEY], expanded: 0 });
  // Each caller receives its own key list.
  second.keys.push("変更");
  expect(verify(storedEntries(), root)).toEqual({ keys: [KEY], expanded: 0 });

  // A changed cell is computed again and still conflicts.
  expandCalls.count = 0;
  expect(() =>
    assertCurrentMapMatchesExpected(storedEntries("別の値"), undefined, root),
  ).toThrow(PersistenceConflictError);
  expect(expandCalls.count).toBe(1);
  // The changed entries are now the verified ones; the first are recomputed.
  expect(verify(storedEntries(), root).expanded).toBe(1);
});

it("keeps rejecting an expectation that differs from the reused fingerprint", () => {
  const entries = storedEntries();
  const root = rootFor(entries);
  expect(verify(entries, root).expanded).toBe(1);
  const otherRoot = rootFor(storedEntries("別の値"));
  expandCalls.count = 0;
  expect(() =>
    assertCurrentMapMatchesExpected(storedEntries(), undefined, otherRoot),
  ).toThrow(PersistenceConflictError);
  expect(expandCalls.count).toBe(0);
  // Metadata is still checked on a reused fingerprint.
  expect(() =>
    assertCurrentMapMatchesExpected(storedEntries(), { revision: "1" }, root),
  ).toThrow(PersistenceConflictError);
});

it("recomputes entries it cannot prove identical", () => {
  const root = rootFor(storedEntries());
  const variants: Array<(day: Record<string, unknown>) => void> = [
    // -0 is not the stored 0.
    (day) => {
      day.rows = -0;
    },
    // A reordered record.
    (day) => {
      const cells = day.cells as Array<Record<string, unknown>>;
      const { row, ...rest } = cells[0];
      cells[0] = { ...rest, row };
    },
    // An explicit undefined in place of an absent field.
    (day) => {
      (day.cells as Array<Record<string, unknown>>)[1].fontColor = undefined;
    },
    // An extra array property.
    (day) => {
      Object.assign(day.mergedCells as object, { extra: 1 });
    },
  ];
  for (const change of variants) {
    expect(verify(storedEntries(), root).expanded).toBeLessThanOrEqual(1);
    const changed = storedEntries();
    change(changed[KEY] as Record<string, unknown>);
    expandCalls.count = 0;
    try {
      assertCurrentMapMatchesExpected(changed, undefined, root);
    } catch {
      // Some variants are invalid stored maps; none may reuse the result.
    }
    expect(expandCalls.count).toBe(1);
  }
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDIT_COLUMN_HEADER_COLLAPSE,
  EDIT_COLUMN_HEADER_COLLAPSE_STORAGE_KEY,
  readEditColumnHeaderCollapse,
  writeEditColumnHeaderCollapse,
} from "./editColumnHeaderCollapse";

class MemoryStorage {
  readonly values = new Map<string, string>();
  throwOnRead = false;
  throwOnWrite = false;

  getItem(key: string): string | null {
    if (this.throwOnRead) throw new Error("read unavailable");
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.throwOnWrite) throw new Error("write unavailable");
    this.values.set(key, value);
  }
}

// 編集モードの列の見出しの開閉（docs/edit-mode-column-scroll-plan-20261220.md の ECS-DEC-4・5）。
describe("edit column header collapse state", () => {
  it("starts with both headers open when nothing is stored", () => {
    expect(readEditColumnHeaderCollapse(new MemoryStorage())).toEqual({
      execute: false,
      candidate: false,
    });
    expect(DEFAULT_EDIT_COLUMN_HEADER_COLLAPSE).toEqual({
      execute: false,
      candidate: false,
    });
  });

  it("remembers each column separately in the strict v1 shape", () => {
    const storage = new MemoryStorage();

    expect(
      writeEditColumnHeaderCollapse(
        { execute: false, candidate: true },
        storage,
      ),
    ).toBe(true);
    expect(storage.values.get(EDIT_COLUMN_HEADER_COLLAPSE_STORAGE_KEY)).toBe(
      '{"version":1,"value":{"execute":false,"candidate":true}}',
    );
    expect(readEditColumnHeaderCollapse(storage)).toEqual({
      execute: false,
      candidate: true,
    });

    writeEditColumnHeaderCollapse({ execute: true, candidate: false }, storage);
    expect(readEditColumnHeaderCollapse(storage)).toEqual({
      execute: true,
      candidate: false,
    });
  });

  it.each([
    "not-json",
    "null",
    "[]",
    '{"version":2,"value":{"execute":true,"candidate":true}}',
    '{"version":1,"value":{"execute":true}}',
    '{"version":1,"value":{"execute":"yes","candidate":true}}',
    '{"version":1,"value":{"execute":true,"candidate":true,"other":true}}',
    '{"version":1,"value":{"execute":true,"candidate":true},"future":true}',
  ])("opens both headers for a corrupt or unknown value: %s", (rawValue) => {
    const storage = new MemoryStorage();
    storage.values.set(EDIT_COLUMN_HEADER_COLLAPSE_STORAGE_KEY, rawValue);

    expect(readEditColumnHeaderCollapse(storage)).toEqual({
      execute: false,
      candidate: false,
    });
  });

  it("opens both headers when the storage is unavailable or throws", () => {
    const storage = new MemoryStorage();
    storage.throwOnRead = true;

    expect(readEditColumnHeaderCollapse(storage)).toEqual({
      execute: false,
      candidate: false,
    });
    expect(readEditColumnHeaderCollapse(null)).toEqual({
      execute: false,
      candidate: false,
    });
  });

  it("reports a failed write without throwing", () => {
    const storage = new MemoryStorage();
    storage.throwOnWrite = true;

    expect(
      writeEditColumnHeaderCollapse(
        { execute: true, candidate: true },
        storage,
      ),
    ).toBe(false);
    expect(
      writeEditColumnHeaderCollapse({ execute: true, candidate: true }, null),
    ).toBe(false);
  });

  it("stores only the two known columns", () => {
    const storage = new MemoryStorage();
    const widened = { execute: true, candidate: false, extra: true };

    writeEditColumnHeaderCollapse(widened, storage);

    expect(storage.values.get(EDIT_COLUMN_HEADER_COLLAPSE_STORAGE_KEY)).toBe(
      '{"version":1,"value":{"execute":true,"candidate":false}}',
    );
  });
});

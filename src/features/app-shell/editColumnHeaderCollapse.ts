/**
 * 編集モードの列の見出し（実行列・候補列）を畳んでいるかどうか。
 *
 * この端末の localStorage へ置く（一覧の描き方の設定と同じ置き場所）。
 * イベントの data・XLSX・バックアップには含めない。
 */
export const EDIT_COLUMN_HEADER_COLLAPSE_STORAGE_KEY =
  "__esp_internal__:edit-column-header-collapse:v1";

export type EditColumn = "execute" | "candidate";

export interface EditColumnHeaderCollapse {
  readonly execute: boolean;
  readonly candidate: boolean;
}

/** 最初は、どちらの見出しも開いている（ECS-DEC-4）。 */
export const DEFAULT_EDIT_COLUMN_HEADER_COLLAPSE: EditColumnHeaderCollapse = {
  execute: false,
  candidate: false,
};

interface CollapseStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const resolveBrowserStorage = (): CollapseStorage | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

const parseStoredCollapse = (
  rawValue: string,
): EditColumnHeaderCollapse | null => {
  try {
    const parsed: unknown = JSON.parse(rawValue);
    if (
      !isPlainRecord(parsed) ||
      Object.keys(parsed).sort().join(",") !== "value,version" ||
      parsed.version !== 1 ||
      !isPlainRecord(parsed.value)
    )
      return null;
    const { value } = parsed;
    if (
      Object.keys(value).sort().join(",") !== "candidate,execute" ||
      typeof value.execute !== "boolean" ||
      typeof value.candidate !== "boolean"
    )
      return null;
    return { execute: value.execute, candidate: value.candidate };
  } catch {
    return null;
  }
};

/** 読めない・壊れている・保存が無いときは、最初の状態（開いている）を返す。 */
export const readEditColumnHeaderCollapse = (
  suppliedStorage?: CollapseStorage | null,
): EditColumnHeaderCollapse => {
  const storage =
    suppliedStorage === undefined ? resolveBrowserStorage() : suppliedStorage;
  if (!storage) return DEFAULT_EDIT_COLUMN_HEADER_COLLAPSE;
  try {
    const rawValue = storage.getItem(EDIT_COLUMN_HEADER_COLLAPSE_STORAGE_KEY);
    return (
      (rawValue === null ? null : parseStoredCollapse(rawValue)) ??
      DEFAULT_EDIT_COLUMN_HEADER_COLLAPSE
    );
  } catch {
    return DEFAULT_EDIT_COLUMN_HEADER_COLLAPSE;
  }
};

/** 保存できなかったときは false。画面の開閉は、保存できなくても変える。 */
export const writeEditColumnHeaderCollapse = (
  value: EditColumnHeaderCollapse,
  suppliedStorage?: CollapseStorage | null,
): boolean => {
  const storage =
    suppliedStorage === undefined ? resolveBrowserStorage() : suppliedStorage;
  if (!storage) return false;
  try {
    storage.setItem(
      EDIT_COLUMN_HEADER_COLLAPSE_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        value: { execute: value.execute, candidate: value.candidate },
      }),
    );
    return true;
  } catch {
    return false;
  }
};

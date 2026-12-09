import { recordEntry } from "./ownRecord";
import { registerItemChanges } from "./itemIndex";

/** Compare the canonical JSON values used by mutation plans without allocating strings. */
export function semanticEqual(left: unknown, right: unknown): boolean {
  return compareJsonValues(left, right, false);
}
/** Compare plain JSON payloads with the property order used by JSON.stringify. */
export function jsonEqual(left: unknown, right: unknown): boolean {
  return compareJsonValues(left, right, true);
}
/** semanticEqual results for pairs of objects. Keep one for a single plan only. */
export type SemanticEqualPairs = Map<object, Map<object, boolean>>;
/**
 * semanticEqual for large values that one plan compares more than once and
 * that do not change while it runs (day maps). Each pair is compared once.
 */
export function semanticEqualOnce(
  left: unknown,
  right: unknown,
  known: SemanticEqualPairs,
): boolean {
  if (left === right) return true;
  if (
    left === null ||
    right === null ||
    typeof left !== "object" ||
    typeof right !== "object"
  )
    return compareJsonValues(left, right, false);
  let row = known.get(left);
  const seen = row?.get(right);
  if (seen !== undefined) return seen;
  const result = compareJsonValues(left, right, false);
  if (!row) known.set(left, (row = new Map()));
  row.set(right, result);
  return result;
}
/**
 * semanticEqual for two records of such values (the day maps of an event):
 * the same comparison, with each pair of values compared once.
 */
export function semanticEqualRecordsOnce(
  left: unknown,
  right: unknown,
  known: SemanticEqualPairs,
): boolean {
  if (left === right) return true;
  if (
    left === null ||
    right === null ||
    typeof left !== "object" ||
    typeof right !== "object" ||
    Array.isArray(left) ||
    Array.isArray(right)
  )
    return compareJsonValues(left, right, false);
  // The record branch of compareJsonValues, unordered.
  const keys = Object.keys(left).filter((key) =>
    isJsonProperty((left as Record<string, unknown>)[key]),
  );
  const other = Object.keys(right).filter((key) =>
    isJsonProperty((right as Record<string, unknown>)[key]),
  );
  return (
    keys.length === other.length &&
    keys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        semanticEqualOnce(
          (left as Record<string, unknown>)[key],
          (right as Record<string, unknown>)[key],
          known,
        ),
    )
  );
}
function compareJsonValues(
  left: unknown,
  right: unknown,
  ordered: boolean,
): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (
      !Array.isArray(left) ||
      !Array.isArray(right) ||
      left.length !== right.length
    )
      return false;
    for (let index = 0; index < left.length; index++) {
      if (
        !compareJsonValues(
          jsonArrayValue(left[index]),
          jsonArrayValue(right[index]),
          ordered,
        )
      )
        return false;
    }
    return true;
  }
  if (
    left !== null &&
    right !== null &&
    typeof left === "object" &&
    typeof right === "object"
  ) {
    const keys = Object.keys(left).filter((key) =>
      isJsonProperty((left as Record<string, unknown>)[key]),
    );
    const other = Object.keys(right).filter((key) =>
      isJsonProperty((right as Record<string, unknown>)[key]),
    );
    return (
      keys.length === other.length &&
      keys.every(
        (key, index) =>
          (!ordered || other[index] === key) &&
          Object.prototype.hasOwnProperty.call(right, key) &&
          compareJsonValues(
            (left as Record<string, unknown>)[key],
            (right as Record<string, unknown>)[key],
            ordered,
          ),
      )
    );
  }
  return jsonScalar(left) === jsonScalar(right);
}
const isJsonProperty = (value: unknown): boolean =>
  value !== undefined &&
  typeof value !== "function" &&
  typeof value !== "symbol";
const jsonScalar = (value: unknown): unknown =>
  typeof value === "number" && !Number.isFinite(value) ? null : value;
const jsonArrayValue = (value: unknown): unknown =>
  isJsonProperty(value) ? jsonScalar(value) : null;

/** A saved clone can be reused before constructing replacement objects for every cell. */
function sameImmutablePayload(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (
    left === null ||
    right === null ||
    typeof left !== "object" ||
    typeof right !== "object"
  )
    return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left) && left.length !== (right as unknown[]).length)
    return false;
  const keys = Object.keys(left);
  const other = Object.keys(right);
  return (
    keys.length === other.length &&
    keys.every(
      (key, index) =>
        key === other[index] &&
        sameImmutablePayload(
          (left as Record<string, unknown>)[key],
          (right as Record<string, unknown>)[key],
        ),
    )
  );
}
/** Retain immutable branches after IndexedDB returns a newly cloned snapshot. */
export function reuseEqualReferences<T>(previous: T, next: T): T {
  if (previous === next) return previous;
  if (
    previous === null ||
    next === null ||
    typeof previous !== "object" ||
    typeof next !== "object"
  )
    return next;
  const arrays = Array.isArray(previous) && Array.isArray(next);
  if (Array.isArray(previous) !== Array.isArray(next)) return next;
  if (sameImmutablePayload(previous, next)) return previous;
  const before = previous as Record<string, unknown>;
  const after = next as Record<string, unknown>;
  const keys = Object.keys(after);
  const previousKeys = Object.keys(before);
  // Order deltas already carry immutable objects from this array. Keep their
  // identity when they move to another index instead of cloning their fields.
  const existingObjects = arrays
    ? new Set<unknown>(
        Object.values(before).filter(
          (value) => value !== null && typeof value === "object",
        ),
      )
    : undefined;
  const result = (
    arrays ? new Array((next as unknown[]).length) : {}
  ) as Record<string, unknown>;
  let equal =
    previousKeys.length === keys.length &&
    (!arrays || (previous as unknown[]).length === (next as unknown[]).length);
  for (const [index, key] of keys.entries()) {
    const value = existingObjects?.has(after[key])
      ? after[key]
      : reuseEqualReferences(recordEntry(before, key), after[key]);
    Object.defineProperty(result, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    if (previousKeys[index] !== key || value !== before[key]) equal = false;
  }
  if (arrays && !equal) {
    const beforeItems = previous as unknown as unknown[];
    const afterItems = result as unknown as unknown[];
    registerItemChanges(
      beforeItems,
      afterItems,
      afterItems.flatMap((item, index) =>
        item === beforeItems[index] ? [] : [index],
      ),
    );
  }
  return (equal ? previous : result) as T;
}

/** Item objects carry projection metadata; keep changed objects intact. */
export function reuseEqualItemLists<T extends Record<string, unknown[]>>(
  previous: T,
  next: T,
  canReuse?: (previous: unknown, next: unknown) => boolean,
): T {
  if (previous === next) return previous;
  const result: Record<string, unknown[]> = { ...next };
  let unchanged = Object.keys(previous).length === Object.keys(next).length;
  for (const [name, items] of Object.entries(next)) {
    const before = recordEntry(previous, name);
    if (!before) {
      unchanged = false;
      continue;
    }
    if (before === items) continue;
    const shared = items.map((item, index) =>
      semanticEqual(before[index], item) &&
      (!canReuse || canReuse(before[index], item))
        ? before[index]
        : item,
    );
    const changed = shared.flatMap((item, index) =>
      item === before[index] ? [] : [index],
    );
    result[name] =
      before.length === shared.length && !changed.length ? before : shared;
    if (result[name] !== before) {
      unchanged = false;
      registerItemChanges(before, result[name], changed);
    }
  }
  return (unchanged ? previous : result) as T;
}

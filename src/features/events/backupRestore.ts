import type { AppData } from "../../app/ports/PersistenceCommandPort";

const APP_DATA_SECTIONS = [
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
  "eventConsistency",
] as const satisfies readonly (keyof AppData)[];

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function deepClone<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as T;
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [
        key,
        deepClone(nestedValue),
      ]),
    ) as T;
  }

  return value;
}

/**
 * A private copy of the current data for one restore. Day maps are immutable
 * geometry (a day map is replaced, never written into), so every day map
 * stays the current data's own object: the maps of the events that are not
 * restored are neither copied nor compared cell by cell afterwards.
 */
function cloneCurrentSharingDayMaps(current: AppData): AppData {
  const copy = deepClone({ ...current, mapData: {} });
  for (const [eventName, maps] of Object.entries(current.mapData))
    Object.defineProperty(copy.mapData, eventName, {
      configurable: true,
      enumerable: true,
      value:
        maps !== null && typeof maps === "object" && !Array.isArray(maps)
          ? { ...maps }
          : deepClone(maps),
      writable: true,
    });
  return copy;
}

export function buildEventRestoreData(
  current: AppData,
  backup: AppData,
  sourceEventName: string,
  targetEventName: string,
  // A planner passes true: its input already follows the rule above. Other
  // callers keep a result that shares nothing with the current data.
  shareUnchangedMaps = false,
): AppData {
  if (targetEventName.trim().length === 0) {
    throw new Error("復元先のイベント名を入力してください。");
  }

  if (!hasOwn(backup.eventLists, sourceEventName)) {
    throw new Error(
      `バックアップにイベント「${sourceEventName}」が見つかりません。`,
    );
  }

  const restored = shareUnchangedMaps
    ? cloneCurrentSharingDayMaps(current)
    : deepClone(current);

  for (const sectionName of APP_DATA_SECTIONS) {
    const restoredSection = restored[sectionName] as Record<string, unknown>;
    delete restoredSection[targetEventName];
  }

  for (const sectionName of APP_DATA_SECTIONS) {
    const backupSection = backup[sectionName] as Record<string, unknown>;
    if (!hasOwn(backupSection, sourceEventName)) {
      continue;
    }

    const restoredSection = restored[sectionName] as Record<string, unknown>;
    Object.defineProperty(restoredSection, targetEventName, {
      configurable: true,
      enumerable: true,
      value: deepClone(backupSection[sourceEventName]),
      writable: true,
    });
  }

  return restored;
}

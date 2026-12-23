/**
 * Maps, halls, per-day settings and routes as a room holds them (protocol
 * 3.8 to 3.11), and the conversion from and to what this device stores.
 *
 * Everything received is checked here before it is used (SHR-SEC-015): a
 * value that is not in the known shape is never repaired, the parser returns
 * null. Nothing in this file reads the network or the database.
 */
import type {
  EventConsistencyV1,
  HallGroupRef,
  HallRef,
  Priority,
  VisitContextV1,
} from "../../../types/consistency";
import type { ExecuteModeItems, ShoppingItem } from "../../../types/item";
import type { DayMapData, HallDefinition } from "../../../types/map";
import { ownValue } from "../../../utils/ownRecord";
import { normalizeExecutionVisitDay } from "../../../utils/visitProjection";
import {
  getDayConsistency,
  resolveDayMap,
  resolveSimpleKey,
  sameDay,
} from "../../consistency/domain/context";

export const MAP_ENCODING = "gzip-json-v1";

/** The numbers shown to the user come from here, never from the text. */
export const MAP_LIMITS = {
  /** Maps of one room (SHR-DEC-029). */
  mapsPerRoom: 6,
  /** Bytes of one part document; Firestore holds 1 MiB a document. */
  partBytes: 900_000,
  partsPerMap: 4,
  /** The size of a map body before compression that is still expanded. */
  expandedBytes: 64 * 1024 * 1024,
  mapKeyMax: 40,
  hallsPerMap: 50,
  hallIdMax: 100,
  hallNameMax: 100,
  hallColorMax: 40,
  hallVertices: 200,
  hallBlockNames: 200,
  blockNameMax: 40,
  layoutDays: 10,
  dayKeyMax: 40,
  /** As many as a room holds items (SHR-DEC-002); the rules hold the same number. */
  routeItemIds: 600,
  routeHallOrder: 200,
  routeHallVisitLists: 200,
  itemIdMax: 128,
} as const;

/** The largest compressed size of one map, in bytes. */
export const MAP_COMPRESSED_MAX = MAP_LIMITS.partBytes * MAP_LIMITS.partsPerMap;

export interface SharedHall {
  id: string;
  name: string;
  vertices: Array<{ row: number; col: number }>;
  color?: string;
  blockNames?: string[];
}

/** The catalog document of one map (`maps/{mapId}`). */
export interface MapCatalog {
  mapId: string;
  mapKey: string;
  contentVersion: number;
  contentHash: string;
  partCount: number;
  compressedBytes: number;
  expandedBytes: number;
  halls: SharedHall[];
  rowVersion: number;
}

export interface MapPart {
  partIndex: number;
  contentVersion: number;
  data: Uint8Array;
}

/** A hall as a room names it. A simple hall belongs to the day it is used in. */
export type SharedHallRef =
  | { kind: "map"; mapKey: string; hallId: string }
  | { kind: "simple"; hallId: string };

export interface SharedLayoutDay {
  /** The map the host uses on the day; null when it uses none. */
  selectedMapKey: string | null;
  simpleHalls: SharedHall[];
  /** Item ID to the hall the host chose for it (SHR-DEC-030). */
  assignments: Record<string, SharedHallRef>;
}
export type SharedLayoutDays = Record<string, SharedLayoutDay>;

export interface LayoutDocument {
  days: SharedLayoutDays;
  rowVersion: number;
}

export interface SharedHallGroup {
  hall: SharedHallRef | null;
  priority: Priority;
}

/**
 * What another device needs to draw a member's route of one day: the order
 * of the execute list, the order of the halls and the order inside each hall.
 * These are the inputs of the route calculation that differ between members;
 * the map, the halls and the items are the same on every device of a room.
 */
export interface SharedRoute {
  dayKey: string;
  itemIds: string[];
  hallOrder: SharedHallGroup[];
  hallVisitLists: Array<{ group: SharedHallGroup; itemIds: string[] }>;
}

export interface RouteDocument extends SharedRoute {
  rowVersion: number;
  /** Milliseconds; null while the server's time has not arrived. */
  updatedAt: number | null;
}

type Raw = Readonly<Record<string, unknown>>;
const isRaw = (value: unknown): value is Raw =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown, min: number, max: number): value is string =>
  typeof value === "string" && value.length >= min && value.length <= max;
const isCount = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max;
const hasOnly = (value: Raw, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key));
const PRIORITIES: readonly Priority[] = ["none", "priority", "highest"];
const CELL_MAX = 1_000_000;

/** JSON with the keys of every object in order: equal values, equal text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

// ── halls ───────────────────────────────────────────────────────────────
function parseSharedHall(value: unknown): SharedHall | null {
  if (!isRaw(value)) return null;
  if (!hasOnly(value, ["id", "name", "vertices", "color", "blockNames"]))
    return null;
  const { id, name, vertices, color, blockNames } = value;
  if (!isText(id, 1, MAP_LIMITS.hallIdMax)) return null;
  if (!isText(name, 0, MAP_LIMITS.hallNameMax)) return null;
  if (!Array.isArray(vertices) || vertices.length > MAP_LIMITS.hallVertices)
    return null;
  const points: Array<{ row: number; col: number }> = [];
  for (const vertex of vertices) {
    if (!isRaw(vertex) || !hasOnly(vertex, ["row", "col"])) return null;
    // A vertex lies between cells, so it may be a fraction.
    const { row, col } = vertex;
    if (typeof row !== "number" || typeof col !== "number") return null;
    if (!Number.isFinite(row) || !Number.isFinite(col)) return null;
    if (Math.abs(row) > CELL_MAX || Math.abs(col) > CELL_MAX) return null;
    points.push({ row, col });
  }
  if (color !== undefined && !isText(color, 0, MAP_LIMITS.hallColorMax))
    return null;
  if (
    blockNames !== undefined &&
    (!Array.isArray(blockNames) ||
      blockNames.length > MAP_LIMITS.hallBlockNames ||
      !blockNames.every((entry) => isText(entry, 0, MAP_LIMITS.blockNameMax)))
  )
    return null;
  return {
    id,
    name,
    vertices: points,
    ...(color !== undefined ? { color } : {}),
    ...(blockNames !== undefined
      ? { blockNames: [...(blockNames as string[])] }
      : {}),
  };
}

/** The halls of one map or one day; null when any of them is not a hall. */
export function parseSharedHalls(value: unknown): SharedHall[] | null {
  if (!Array.isArray(value) || value.length > MAP_LIMITS.hallsPerMap)
    return null;
  const halls: SharedHall[] = [];
  const ids = new Set<string>();
  for (const entry of value) {
    const hall = parseSharedHall(entry);
    if (!hall || ids.has(hall.id)) return null;
    ids.add(hall.id);
    halls.push(hall);
  }
  return halls;
}

/** The halls of this device in the form a room holds; null when they do not fit. */
export function toSharedHalls(
  halls: readonly HallDefinition[] | undefined,
): SharedHall[] | null {
  return parseSharedHalls(
    (halls ?? []).map((hall) => ({
      id: hall.id,
      name: hall.name,
      vertices: hall.vertices.map(({ row, col }) => ({ row, col })),
      ...(hall.color !== undefined ? { color: hall.color } : {}),
      ...(hall.blockNames !== undefined
        ? { blockNames: [...hall.blockNames] }
        : {}),
    })),
  );
}

export const toLocalHalls = (halls: readonly SharedHall[]): HallDefinition[] =>
  halls.map((hall) => ({
    id: hall.id,
    name: hall.name,
    vertices: hall.vertices.map(({ row, col }) => ({ row, col })),
    ...(hall.color !== undefined ? { color: hall.color } : {}),
    ...(hall.blockNames !== undefined
      ? { blockNames: [...hall.blockNames] }
      : {}),
  }));

// ── catalog ─────────────────────────────────────────────────────────────
export function parseMapCatalog(
  mapId: string,
  value: unknown,
): MapCatalog | null {
  if (!isRaw(value)) return null;
  const { mapKey, contentVersion, contentHash, encoding, partCount } = value;
  const { compressedBytes, expandedBytes, rowVersion } = value;
  if (!isText(mapKey, 1, MAP_LIMITS.mapKeyMax)) return null;
  if (!isCount(contentVersion, 1, Number.MAX_SAFE_INTEGER)) return null;
  if (typeof contentHash !== "string" || !/^[0-9a-f]{64}$/u.test(contentHash))
    return null;
  if (encoding !== MAP_ENCODING) return null;
  if (!isCount(partCount, 1, MAP_LIMITS.partsPerMap)) return null;
  if (!isCount(compressedBytes, 1, partCount * MAP_LIMITS.partBytes))
    return null;
  if (!isCount(expandedBytes, 1, MAP_LIMITS.expandedBytes)) return null;
  if (!isCount(rowVersion, 1, Number.MAX_SAFE_INTEGER)) return null;
  const halls = parseSharedHalls(value.halls);
  if (!halls) return null;
  return {
    mapId,
    mapKey,
    contentVersion,
    contentHash,
    partCount,
    compressedBytes,
    expandedBytes,
    halls,
    rowVersion,
  };
}

// ── per-day settings ────────────────────────────────────────────────────
function parseHallRef(value: unknown): SharedHallRef | null {
  if (!isRaw(value)) return null;
  const { kind, mapKey, hallId } = value;
  if (!isText(hallId, 1, MAP_LIMITS.hallIdMax)) return null;
  if (kind === "simple")
    return hasOnly(value, ["kind", "hallId"]) ? { kind, hallId } : null;
  if (kind !== "map" || !hasOnly(value, ["kind", "mapKey", "hallId"]))
    return null;
  return isText(mapKey, 1, MAP_LIMITS.mapKeyMax)
    ? { kind, mapKey, hallId }
    : null;
}

function parseLayoutDay(value: unknown): SharedLayoutDay | null {
  if (!isRaw(value)) return null;
  if (!hasOnly(value, ["selectedMapKey", "simpleHalls", "assignments"]))
    return null;
  const { selectedMapKey, assignments } = value;
  if (
    selectedMapKey !== null &&
    !isText(selectedMapKey, 1, MAP_LIMITS.mapKeyMax)
  )
    return null;
  const simpleHalls = parseSharedHalls(value.simpleHalls);
  if (!simpleHalls || !isRaw(assignments)) return null;
  const entries = Object.entries(assignments);
  if (entries.length > MAP_LIMITS.routeItemIds) return null;
  const parsed: Record<string, SharedHallRef> = {};
  for (const [itemId, raw] of entries) {
    const ref = parseHallRef(raw);
    if (!ref || !isText(itemId, 1, MAP_LIMITS.itemIdMax)) return null;
    Object.defineProperty(parsed, itemId, {
      value: ref,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { selectedMapKey, simpleHalls, assignments: parsed };
}

export function parseLayoutDocument(value: unknown): LayoutDocument | null {
  if (!isRaw(value) || !isRaw(value.days)) return null;
  if (!isCount(value.rowVersion, 1, Number.MAX_SAFE_INTEGER)) return null;
  const entries = Object.entries(value.days);
  if (entries.length > MAP_LIMITS.layoutDays) return null;
  const days: SharedLayoutDays = {};
  for (const [dayKey, raw] of entries) {
    const day = parseLayoutDay(raw);
    if (!day || !isText(dayKey, 1, MAP_LIMITS.dayKeyMax)) return null;
    Object.defineProperty(days, dayKey, {
      value: day,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { days, rowVersion: value.rowVersion };
}

// ── routes ──────────────────────────────────────────────────────────────
function parseHallGroup(value: unknown): SharedHallGroup | null {
  if (!isRaw(value) || !hasOnly(value, ["hall", "priority"])) return null;
  const { hall, priority } = value;
  if (!PRIORITIES.includes(priority as Priority)) return null;
  if (hall === null) return { hall: null, priority: priority as Priority };
  const ref = parseHallRef(hall);
  return ref ? { hall: ref, priority: priority as Priority } : null;
}

const parseItemIds = (value: unknown): string[] | null =>
  Array.isArray(value) &&
  value.length <= MAP_LIMITS.routeItemIds &&
  value.every((entry) => isText(entry, 1, MAP_LIMITS.itemIdMax)) &&
  new Set(value).size === value.length
    ? [...(value as string[])]
    : null;

/** The route part of a document; null when it is not in the known shape. */
export function parseSharedRoute(value: unknown): SharedRoute | null {
  if (!isRaw(value)) return null;
  const { dayKey, hallOrder, hallVisitLists } = value;
  if (!isText(dayKey, 1, MAP_LIMITS.dayKeyMax)) return null;
  const itemIds = parseItemIds(value.itemIds);
  if (!itemIds) return null;
  if (!Array.isArray(hallOrder) || !Array.isArray(hallVisitLists)) return null;
  if (hallOrder.length > MAP_LIMITS.routeHallOrder) return null;
  if (hallVisitLists.length > MAP_LIMITS.routeHallVisitLists) return null;
  const order: SharedHallGroup[] = [];
  for (const entry of hallOrder) {
    const group = parseHallGroup(entry);
    if (!group) return null;
    order.push(group);
  }
  const lists: SharedRoute["hallVisitLists"] = [];
  for (const entry of hallVisitLists) {
    if (!isRaw(entry) || !hasOnly(entry, ["group", "itemIds"])) return null;
    const group = parseHallGroup(entry.group);
    const ids = parseItemIds(entry.itemIds);
    if (!group || !ids) return null;
    lists.push({ group, itemIds: ids });
  }
  return { dayKey, itemIds, hallOrder: order, hallVisitLists: lists };
}

export function parseRouteDocument(
  value: unknown,
  updatedAt: number | null,
): RouteDocument | null {
  const route = parseSharedRoute(value);
  if (!route || !isRaw(value)) return null;
  if (!isCount(value.rowVersion, 1, Number.MAX_SAFE_INTEGER)) return null;
  return { ...route, rowVersion: value.rowVersion, updatedAt };
}

/** The document ID of a day's route: SHA-256 of the day key, lower-case hex. */
export async function routeDayId(dayKey: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(dayKey),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// ── from what this device stores ────────────────────────────────────────
/** The map-related data of one event as it is saved on this device. */
export interface SharedEventSource {
  items: readonly ShoppingItem[];
  maps: Readonly<Record<string, DayMapData>>;
  hallDefinitions: Readonly<Record<string, readonly HallDefinition[]>>;
  consistency: EventConsistencyV1 | undefined;
  executeModeItems: Readonly<ExecuteModeItems>;
}

/** The days of an event that a room can name, and those it cannot. */
export function sharedEventDays(source: SharedEventSource): {
  days: string[];
  skipped: string[];
} {
  const all = [
    ...new Set(
      [
        ...source.items.map((item) => item.eventDate),
        ...Object.keys(source.executeModeItems),
        ...Object.keys(source.consistency?.days ?? {}),
      ]
        .map(normalizeExecutionVisitDay)
        .filter((day) => day !== ""),
    ),
  ].sort();
  const fitting = all.filter((day) => day.length <= MAP_LIMITS.dayKeyMax);
  const days = fitting.slice(0, MAP_LIMITS.layoutDays);
  return { days, skipped: all.filter((day) => !days.includes(day)) };
}

/** The visit context a device uses on a day, and the map it belongs to. */
function activeContext(
  source: SharedEventSource,
  day: string,
): { mapKey: string | null; context: VisitContextV1 | null | undefined } {
  const settings = getDayConsistency(source.consistency, day);
  const map = resolveDayMap(
    source.maps as Record<string, DayMapData>,
    day,
    settings?.selectedMapKey,
  );
  if (map.status === "resolved")
    return { mapKey: map.key, context: settings?.maps[map.key] };
  return {
    mapKey: null,
    context: map.status === "none" ? settings?.mapless : null,
  };
}

const simpleHallsOf = (
  source: SharedEventSource,
  day: string,
): readonly HallDefinition[] => {
  const key = resolveSimpleKey(
    source.hallDefinitions as Record<string, unknown>,
    day,
  );
  return key.status === "resolved"
    ? (ownValue(source.hallDefinitions, key.key) ?? [])
    : [];
};

const toSharedRef = (
  ref: HallRef,
  mapKeys: ReadonlySet<string> | null,
): SharedHallRef | null =>
  ref.kind === "simple"
    ? { kind: "simple", hallId: ref.hallId }
    : !mapKeys || mapKeys.has(ref.mapKey)
      ? { kind: "map", mapKey: ref.mapKey, hallId: ref.hallId }
      : null;

/**
 * The per-day settings the host sends: for each day the map it uses, the
 * simple halls, and the hall it chose for an item in the context of that
 * map. Only maps the room holds (`mapKeys`) are named.
 */
export function buildSharedLayout(
  source: SharedEventSource,
  mapKeys: ReadonlySet<string>,
): { days: SharedLayoutDays; skippedDays: string[]; problem: string | null } {
  const { days: dayKeys, skipped } = sharedEventDays(source);
  const itemIds = new Set(source.items.map((item) => item.id));
  const days: SharedLayoutDays = {};
  let problem: string | null = null;
  for (const day of dayKeys) {
    const { mapKey, context } = activeContext(source, day);
    const simpleHalls = toSharedHalls(simpleHallsOf(source, day));
    if (!simpleHalls)
      problem = `「${day}」の簡易ホールが、共有できる範囲を超えています。`;
    const assignments: Record<string, SharedHallRef> = {};
    for (const [itemId, ref] of Object.entries(context?.assignments ?? {})) {
      const shared = toSharedRef(ref, mapKeys);
      if (shared && itemIds.has(itemId)) assignments[itemId] = shared;
    }
    days[day] = {
      selectedMapKey: mapKey !== null && mapKeys.has(mapKey) ? mapKey : null,
      simpleHalls: simpleHalls ?? [],
      assignments,
    };
  }
  return { days, skippedDays: skipped, problem };
}

const toSharedGroup = (group: HallGroupRef): SharedHallGroup => ({
  hall: group.hall ? toSharedRef(group.hall, null) : null,
  priority: group.priority,
});

/** This device's route of one day, as it is sent. Null when it does not fit. */
/** Whether an item's day is `day`, however either of them is written. */
export const itemIsOfDay = (
  item: { eventDate: string },
  day: string,
): boolean => sameDay(item.eventDate, day);

export function buildSharedRoute(
  source: SharedEventSource,
  day: string,
): SharedRoute | null {
  const dayKey = normalizeExecutionVisitDay(day);
  const known = new Set(source.items.map((item) => item.id));
  const itemIds = [
    ...new Set(
      Object.entries(source.executeModeItems)
        .filter(([key]) => sameDay(key, day))
        .flatMap(([, ids]) => ids)
        .filter((id) => known.has(id)),
    ),
  ];
  const { context } = activeContext(source, day);
  return parseSharedRoute({
    dayKey,
    itemIds,
    hallOrder: (context?.hallOrder ?? []).map(toSharedGroup),
    hallVisitLists: (context?.hallVisitLists ?? []).map((list) => ({
      group: toSharedGroup(list.group),
      itemIds: list.itemIds.filter((id) => known.has(id)),
    })),
  });
}

/**
 * A received hall reference as this device names it. A simple hall is named
 * with the day key under which this device stores the day's simple halls.
 */
export function toLocalHallRef(
  ref: SharedHallRef,
  hallDefinitions: Readonly<Record<string, unknown>>,
  day: string,
): HallRef {
  if (ref.kind === "map") return { ...ref };
  const key = resolveSimpleKey(hallDefinitions as Record<string, unknown>, day);
  const prefix = "__mapless__:";
  return {
    kind: "simple",
    dayKey:
      key.status === "resolved"
        ? key.key.slice(prefix.length)
        : normalizeExecutionVisitDay(day),
    hallId: ref.hallId,
  };
}

// ── which maps of an event a room can hold ──────────────────────────────
export type MapShareProblem =
  /** The name is longer than a room allows. */
  | "name"
  /** More halls, or larger halls, than a room allows. */
  | "halls"
  /** Larger than a room allows, compressed or expanded. */
  | "size"
  /** The room already holds as many maps as it can. */
  | "count";

export const MAP_SHARE_PROBLEM_TEXT: Readonly<Record<MapShareProblem, string>> =
  {
    name: `地図の名前が${MAP_LIMITS.mapKeyMax}文字を超えています`,
    halls: `ホールの数（${MAP_LIMITS.hallsPerMap}件まで）または大きさが、共有できる範囲を超えています`,
    size: `地図が大きすぎます（圧縮後で約${(MAP_COMPRESSED_MAX / 1_000_000).toFixed(1)} MBまで）`,
    count: `1つの共有で配れる地図は${MAP_LIMITS.mapsPerRoom}枚までです`,
  };

/**
 * The maps of an event in the order a room takes them: first the maps a day
 * of the event uses, then the others, each by name. Maps whose name or halls
 * do not fit are listed as left out. The size of a map and the number of
 * maps of a room are judged by the caller, once the maps are packed.
 */
export function selectShareableMaps(source: SharedEventSource): {
  mapKeys: string[];
  excluded: Array<{ mapKey: string; problem: MapShareProblem }>;
} {
  const { days } = sharedEventDays(source);
  const used = new Set<string>();
  for (const day of days) {
    const { mapKey } = activeContext(source, day);
    if (mapKey !== null) used.add(mapKey);
  }
  const names = Object.keys(source.maps).sort();
  const ordered = [
    ...names.filter((name) => used.has(name)),
    ...names.filter((name) => !used.has(name)),
  ];
  const mapKeys: string[] = [];
  const excluded: Array<{ mapKey: string; problem: MapShareProblem }> = [];
  for (const mapKey of ordered) {
    if (mapKey.length < 1 || mapKey.length > MAP_LIMITS.mapKeyMax)
      excluded.push({ mapKey, problem: "name" });
    else if (!toSharedHalls(ownValue(source.hallDefinitions, mapKey)))
      excluded.push({ mapKey, problem: "halls" });
    else mapKeys.push(mapKey);
  }
  return { mapKeys, excluded };
}

export const mapShareProblemText = (
  mapKey: string,
  problem: MapShareProblem,
): string =>
  `地図「${mapKey}」は共有していません（${MAP_SHARE_PROBLEM_TEXT[problem]}）。`;

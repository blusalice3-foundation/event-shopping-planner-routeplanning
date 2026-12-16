/**
 * The write that brings a room's copy of a map in line with the host's
 * (protocol 5.1, 5.8): a new map, a new body, or new halls only.
 */
import type { PackedMap } from "./mapCodec";
import { canonicalJson, type MapCatalog, type SharedHall } from "./sharedMap";

/**
 * One write of a map: the catalog, the parts of the body when the body
 * changed, and the room's list of maps when the map is new.
 */
export interface MapWrite {
  mapId: string;
  mapKey: string;
  contentVersion: number;
  contentHash: string;
  partCount: number;
  compressedBytes: number;
  expandedBytes: number;
  halls: readonly SharedHall[];
  /** The version the catalog has after the write. */
  rowVersion: number;
  /** The body, cut into parts; null when only the halls change. */
  parts: readonly Uint8Array[] | null;
  /** Parts the server holds beyond `partCount`; deleted in the same write. */
  surplusParts: readonly number[];
  /** True for a map the room does not hold yet. */
  add: boolean;
}

export const sameHalls = (
  a: readonly SharedHall[],
  b: readonly SharedHall[],
): boolean => canonicalJson(a) === canonicalJson(b);

/** The write for a map whose body the room does not hold (new, or changed). */
export function mapBodyWrite(
  current: MapCatalog | null,
  mapKey: string,
  halls: readonly SharedHall[],
  packed: PackedMap,
  newMapId: () => string,
): MapWrite {
  const surplusParts: number[] = [];
  for (
    let index = packed.parts.length;
    index < (current?.partCount ?? 0);
    index += 1
  )
    surplusParts.push(index);
  return {
    mapId: current?.mapId ?? newMapId(),
    mapKey,
    contentVersion: (current?.contentVersion ?? 0) + 1,
    contentHash: packed.contentHash,
    partCount: packed.parts.length,
    compressedBytes: packed.compressedBytes,
    expandedBytes: packed.expandedBytes,
    halls,
    rowVersion: (current?.rowVersion ?? 0) + 1,
    parts: packed.parts,
    surplusParts,
    add: !current,
  };
}

/** The write that replaces the halls of a map and keeps its body. */
export const mapHallsWrite = (
  current: MapCatalog,
  halls: readonly SharedHall[],
): MapWrite => ({
  mapId: current.mapId,
  mapKey: current.mapKey,
  contentVersion: current.contentVersion,
  contentHash: current.contentHash,
  partCount: current.partCount,
  compressedBytes: current.compressedBytes,
  expandedBytes: current.expandedBytes,
  halls,
  rowVersion: current.rowVersion + 1,
  parts: null,
  surplusParts: [],
  add: false,
});

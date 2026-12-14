/**
 * The messages between a tab and the map codec worker, and the worker's
 * side of them. Kept apart from the worker's entry so that it can be tested
 * without a worker.
 */
import type { DayMapData } from "../../../types/map";
import {
  digestMap,
  isMapCodecError,
  packMap,
  unpackMap,
  type MapBodyClaim,
  type MapCodecFailure,
  type PackedMap,
} from "../domain/mapCodec";
import type { MapPart } from "../domain/sharedMap";

export type MapCodecRequest =
  | { id: number; kind: "digest"; map: DayMapData }
  | { id: number; kind: "pack"; map: DayMapData }
  | { id: number; kind: "unpack"; claim: MapBodyClaim; parts: MapPart[] };

export type MapCodecResponse =
  | { id: number; ok: true; kind: "digest"; contentHash: string }
  | { id: number; ok: true; kind: "pack"; packed: PackedMap }
  | { id: number; ok: true; kind: "unpack"; map: DayMapData }
  | { id: number; ok: false; failure: MapCodecFailure };

export async function handleMapCodecRequest(
  request: MapCodecRequest,
): Promise<MapCodecResponse> {
  const { id } = request;
  try {
    if (request.kind === "digest")
      return {
        id,
        ok: true,
        kind: "digest",
        contentHash: await digestMap(request.map),
      };
    if (request.kind === "pack")
      return { id, ok: true, kind: "pack", packed: await packMap(request.map) };
    return {
      id,
      ok: true,
      kind: "unpack",
      map: await unpackMap(request.claim, request.parts),
    };
  } catch (error) {
    return {
      id,
      ok: false,
      // A map the packer cannot read is not a map this app can hold.
      failure: isMapCodecError(error) ? error.failure : "invalid-map",
    };
  }
}

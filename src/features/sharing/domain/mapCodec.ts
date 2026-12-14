/**
 * A map as a room holds it (protocol 3.8, 3.9): the saved, packed form of
 * the map as JSON, compressed with gzip and cut into parts. And the way
 * back: the parts are joined, expanded up to a limit, compared with the hash
 * of the catalog and checked with the app's own check of a saved map.
 *
 * Only what the browser provides is used (`CompressionStream`, Web Crypto).
 * The work is heavy for a large map, so the app runs this file in a worker
 * (`mapCodec.worker.ts`); the functions themselves do not depend on one.
 */
import type { DayMapData } from "../../../types/map";
import {
  compactDayMapForStorage,
  expandDayMapFromStorage,
} from "../../../utils/mapDataPersistence";
import {
  canonicalJson,
  MAP_COMPRESSED_MAX,
  MAP_LIMITS,
  type MapPart,
} from "./sharedMap";

export type MapCodecFailure =
  /** Larger than a room allows, compressed or expanded. */
  | "too-large"
  /** Parts are missing, or of another version than the catalog. */
  | "parts-mismatch"
  /** The bytes cannot be expanded, or they are not what the catalog names. */
  | "corrupt"
  /** The content is not a map this app can hold. */
  | "invalid-map"
  /** The browser has no compression of its own. */
  | "unsupported";

export class MapCodecError extends Error {
  constructor(readonly failure: MapCodecFailure) {
    super(`map codec: ${failure}`);
    this.name = "MapCodecError";
  }
}

export const isMapCodecError = (error: unknown): error is MapCodecError =>
  error instanceof Error && error.name === "MapCodecError";

/** A map ready to be sent. */
export interface PackedMap {
  contentHash: string;
  expandedBytes: number;
  compressedBytes: number;
  /** The compressed bytes, cut at the size of one part document. */
  parts: Uint8Array[];
}

/** What the catalog says about the body the parts must give. */
export interface MapBodyClaim {
  contentVersion: number;
  contentHash: string;
  partCount: number;
  compressedBytes: number;
  expandedBytes: number;
}

type StreamConstructor = new (format: "gzip") => {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
};

const streams = (): {
  compression: StreamConstructor;
  decompression: StreamConstructor;
} => {
  const scope = globalThis as {
    CompressionStream?: StreamConstructor;
    DecompressionStream?: StreamConstructor;
  };
  if (!scope.CompressionStream || !scope.DecompressionStream)
    throw new MapCodecError("unsupported");
  return {
    compression: scope.CompressionStream,
    decompression: scope.DecompressionStream,
  };
};

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Sends `input` through `transform` and joins the output, up to `limit` bytes. */
async function pipe(
  input: Uint8Array,
  transform: {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
  },
  limit: number,
  failure: MapCodecFailure,
  overflow: MapCodecFailure,
): Promise<Uint8Array> {
  const writer = transform.writable.getWriter();
  // The write settles when the reader has taken the bytes: not awaited here.
  const written = writer
    .write(input)
    .then(() => writer.close())
    .catch(() => {});
  const reader = transform.readable.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        // Stopped here: nothing beyond the limit is kept in memory.
        await reader.cancel().catch(() => {});
        throw new MapCodecError(overflow);
      }
      chunks.push(value);
    }
  } catch (error) {
    await writer.abort().catch(() => {});
    throw isMapCodecError(error) ? error : new MapCodecError(failure);
  }
  await written;
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
}

/** The body of a map before compression: its packed form as ordered JSON. */
export function encodeMapBody(map: DayMapData): Uint8Array {
  return new TextEncoder().encode(canonicalJson(compactDayMapForStorage(map)));
}

/** The hash a catalog holds for this map, without compressing it. */
export async function digestMap(map: DayMapData): Promise<string> {
  return sha256Hex(encodeMapBody(map));
}

/** Rejects with `too-large` for a map a room cannot hold. */
export async function packMap(map: DayMapData): Promise<PackedMap> {
  const body = encodeMapBody(map);
  if (body.byteLength < 1 || body.byteLength > MAP_LIMITS.expandedBytes)
    throw new MapCodecError("too-large");
  const compressed = await pipe(
    body,
    new (streams().compression)("gzip"),
    MAP_COMPRESSED_MAX,
    "corrupt",
    "too-large",
  );
  const parts: Uint8Array[] = [];
  for (let start = 0; start < compressed.byteLength; )
    parts.push(compressed.slice(start, (start += MAP_LIMITS.partBytes)));
  return {
    contentHash: await sha256Hex(body),
    expandedBytes: body.byteLength,
    compressedBytes: compressed.byteLength,
    parts,
  };
}

/**
 * The map the parts hold. Rejects with a `MapCodecError` unless every part
 * is there in the catalog's version, the sizes and the hash are those the
 * catalog names, and the content passes the check of a saved map.
 */
export async function unpackMap(
  claim: MapBodyClaim,
  parts: readonly MapPart[],
): Promise<DayMapData> {
  if (
    claim.partCount < 1 ||
    claim.partCount > MAP_LIMITS.partsPerMap ||
    claim.compressedBytes > MAP_COMPRESSED_MAX ||
    claim.expandedBytes > MAP_LIMITS.expandedBytes
  )
    throw new MapCodecError("too-large");
  const ordered = [...parts].sort((a, b) => a.partIndex - b.partIndex);
  if (
    ordered.length !== claim.partCount ||
    ordered.some(
      (part, index) =>
        part.partIndex !== index ||
        part.contentVersion !== claim.contentVersion ||
        part.data.byteLength < 1 ||
        part.data.byteLength > MAP_LIMITS.partBytes,
    )
  )
    throw new MapCodecError("parts-mismatch");
  const compressed = new Uint8Array(
    ordered.reduce((size, part) => size + part.data.byteLength, 0),
  );
  let offset = 0;
  for (const part of ordered) {
    compressed.set(part.data, offset);
    offset += part.data.byteLength;
  }
  if (compressed.byteLength !== claim.compressedBytes)
    throw new MapCodecError("parts-mismatch");
  const body = await pipe(
    compressed,
    new (streams().decompression)("gzip"),
    // Expanding stops past what the catalog names: such bytes are not its map.
    claim.expandedBytes,
    "corrupt",
    "corrupt",
  );
  if (
    body.byteLength !== claim.expandedBytes ||
    (await sha256Hex(body)) !== claim.contentHash
  )
    throw new MapCodecError("corrupt");
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new MapCodecError("corrupt");
  }
  try {
    return expandDayMapFromStorage(parsed);
  } catch {
    throw new MapCodecError("invalid-map");
  }
}

/** The codec as the rest of sharing uses it (in a worker, or in place). */
export interface MapCodec {
  digest(map: DayMapData): Promise<string>;
  pack(map: DayMapData): Promise<PackedMap>;
  unpack(claim: MapBodyClaim, parts: readonly MapPart[]): Promise<DayMapData>;
}

export const inPlaceMapCodec: MapCodec = {
  digest: digestMap,
  pack: packMap,
  unpack: unpackMap,
};

export const MAP_CODEC_FAILURE_TEXT: Readonly<Record<MapCodecFailure, string>> =
  {
    "too-large": "地図が、共有できる大きさを超えています",
    "parts-mismatch": "地図のデータがそろっていません",
    corrupt: "地図のデータが壊れています",
    "invalid-map": "地図の内容が、このアプリで扱える形ではありません",
    unsupported: "このブラウザでは、地図の圧縮と展開を行えません",
  };

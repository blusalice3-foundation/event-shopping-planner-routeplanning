import { afterEach, describe, expect, it, vi } from "vitest";
import type { CellData, DayMapData } from "../../../types/map";
import {
  digestMap,
  packMap,
  type MapBodyClaim,
  type PackedMap,
} from "../domain/mapCodec";
import type { MapPart } from "../domain/sharedMap";
import {
  handleMapCodecRequest,
  type MapCodecRequest,
  type MapCodecResponse,
} from "./mapCodecProtocol";

const cell = (row: number, col: number, value: string | number): CellData => ({
  row,
  col,
  value,
  backgroundColor: null,
  fontColor: null,
  borders: { top: null, right: null, bottom: null, left: null },
  isMerged: false,
  isVerticalText: false,
});

const smallMap = (label = "あ"): DayMapData => ({
  sheetName: "1日目",
  maxRow: 2,
  maxCol: 3,
  cells: [cell(1, 1, label), cell(2, 2, 1), cell(2, 3, 2)],
  mergedCells: [],
  blocks: [
    {
      name: label,
      startRow: 1,
      startCol: 1,
      endRow: 2,
      endCol: 3,
      numberCells: [
        { row: 2, col: 2, value: 1 },
        { row: 2, col: 3, value: 2 },
      ],
    },
  ],
});

const claimOf = (packed: PackedMap, contentVersion = 1): MapBodyClaim => ({
  contentVersion,
  contentHash: packed.contentHash,
  partCount: packed.parts.length,
  compressedBytes: packed.compressedBytes,
  expandedBytes: packed.expandedBytes,
});
const partsOf = (packed: PackedMap, contentVersion = 1): MapPart[] =>
  packed.parts.map((data, partIndex) => ({ partIndex, contentVersion, data }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("handleMapCodecRequest", () => {
  it("answers a digest request with the hash of the map", async () => {
    const map = smallMap();
    expect(await handleMapCodecRequest({ id: 3, kind: "digest", map })).toEqual(
      { id: 3, ok: true, kind: "digest", contentHash: await digestMap(map) },
    );
  });

  it("answers a pack request with the packed map", async () => {
    const map = smallMap();
    const response = await handleMapCodecRequest({ id: 4, kind: "pack", map });
    expect(response).toEqual({
      id: 4,
      ok: true,
      kind: "pack",
      packed: await packMap(map),
    });
  });

  it("answers an unpack request with the map", async () => {
    const map = smallMap();
    const packed = await packMap(map);
    expect(
      await handleMapCodecRequest({
        id: 5,
        kind: "unpack",
        claim: claimOf(packed, 2),
        parts: partsOf(packed, 2),
      }),
    ).toEqual({ id: 5, ok: true, kind: "unpack", map });
  });

  it("answers each request with its own id", async () => {
    const requests: MapCodecRequest[] = [
      { id: 11, kind: "digest", map: smallMap("あ") },
      { id: 12, kind: "digest", map: smallMap("い") },
      { id: 13, kind: "pack", map: smallMap("う") },
    ];
    const responses = await Promise.all(requests.map(handleMapCodecRequest));
    expect(responses.map((response) => response.id)).toEqual([11, 12, 13]);
    expect(responses.map((response) => response.ok && response.kind)).toEqual([
      "digest",
      "digest",
      "pack",
    ]);
    const [first, second] = responses;
    expect(first.ok && first.kind === "digest" && first.contentHash).toBe(
      await digestMap(smallMap("あ")),
    );
    expect(second.ok && second.kind === "digest" && second.contentHash).toBe(
      await digestMap(smallMap("い")),
    );
  });

  it("answers a failing unpack with the failure instead of throwing", async () => {
    const packed = await packMap(smallMap());
    const unpack = (
      claim: MapBodyClaim,
      parts: MapPart[],
    ): Promise<MapCodecResponse> =>
      handleMapCodecRequest({ id: 6, kind: "unpack", claim, parts });

    expect(await unpack(claimOf(packed, 2), partsOf(packed, 1))).toEqual({
      id: 6,
      ok: false,
      failure: "parts-mismatch",
    });
    expect(await unpack(claimOf(packed), [])).toEqual({
      id: 6,
      ok: false,
      failure: "parts-mismatch",
    });
    expect(
      await unpack(
        { ...claimOf(packed), contentHash: "0".repeat(64) },
        partsOf(packed),
      ),
    ).toEqual({ id: 6, ok: false, failure: "corrupt" });
    expect(
      await unpack({ ...claimOf(packed), partCount: 5 }, partsOf(packed)),
    ).toEqual({ id: 6, ok: false, failure: "too-large" });
  });

  // An error that is not the codec's own (here: the app's check of a map)
  // is answered as a map this app cannot hold.
  it("answers a map the packer cannot read with invalid-map", async () => {
    const bad = { ...smallMap(), cells: [cell(0, 1, "x")] };
    expect(
      await handleMapCodecRequest({ id: 7, kind: "pack", map: bad }),
    ).toEqual({ id: 7, ok: false, failure: "invalid-map" });
    expect(
      await handleMapCodecRequest({ id: 8, kind: "digest", map: bad }),
    ).toEqual({ id: 8, ok: false, failure: "invalid-map" });
    expect(
      await handleMapCodecRequest({
        id: 9,
        kind: "pack",
        map: null as unknown as DayMapData,
      }),
    ).toEqual({ id: 9, ok: false, failure: "invalid-map" });
  });

  it("answers with unsupported where there are no compression streams", async () => {
    vi.stubGlobal("CompressionStream", undefined);
    expect(
      await handleMapCodecRequest({ id: 10, kind: "pack", map: smallMap() }),
    ).toEqual({ id: 10, ok: false, failure: "unsupported" });
  });
});

describe("the worker's entry", () => {
  it("answers a message with postMessage and hands the parts over", async () => {
    const postMessage =
      vi.fn<(message: MapCodecResponse, transfer: Transferable[]) => void>();
    const scope: {
      onmessage: ((event: { data: MapCodecRequest }) => void) | null;
      postMessage: typeof postMessage;
    } = { onmessage: null, postMessage };
    vi.stubGlobal("self", scope);
    await import("./mapCodec.worker");
    expect(scope.onmessage).toBeTypeOf("function");

    const map = smallMap();
    scope.onmessage!({ data: { id: 1, kind: "pack", map } });
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    const [packedResponse, packedTransfer] = postMessage.mock.calls[0];
    const expected = await packMap(map);
    expect(packedResponse).toEqual({
      id: 1,
      ok: true,
      kind: "pack",
      packed: expected,
    });
    if (!packedResponse.ok || packedResponse.kind !== "pack")
      throw new Error("not a pack response");
    // Each part owns its buffer, so handing the buffer over hands over the
    // part and nothing else.
    const { parts } = packedResponse.packed;
    expect(packedTransfer).toEqual(parts.map((part) => part.buffer));
    for (const part of parts) {
      expect(part.byteOffset).toBe(0);
      expect(part.buffer.byteLength).toBe(part.byteLength);
    }
    // The message arrives whole when it is sent as a worker sends it.
    const arrived = structuredClone(packedResponse, {
      transfer: packedTransfer,
    });
    expect(arrived.packed).toEqual(expected);

    scope.onmessage!({ data: { id: 2, kind: "digest", map } });
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
    expect(postMessage.mock.calls[1]).toEqual([
      { id: 2, ok: true, kind: "digest", contentHash: expected.contentHash },
      [],
    ]);

    scope.onmessage!({
      data: {
        id: 3,
        kind: "unpack",
        claim: { ...claimOf(expected), contentVersion: 9 },
        parts: partsOf(expected),
      },
    });
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(3));
    expect(postMessage.mock.calls[2]).toEqual([
      { id: 3, ok: false, failure: "parts-mismatch" },
      [],
    ]);

    scope.onmessage!({
      data: {
        id: 4,
        kind: "unpack",
        claim: claimOf(expected),
        parts: partsOf(expected),
      },
    });
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(4));
    expect(postMessage.mock.calls[3]).toEqual([
      { id: 4, ok: true, kind: "unpack", map },
      [],
    ]);
  });
});

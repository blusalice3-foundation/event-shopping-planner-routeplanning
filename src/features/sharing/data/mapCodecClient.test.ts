import { afterEach, describe, expect, it, vi } from "vitest";
import type { CellData, DayMapData } from "../../../types/map";
import {
  digestMap,
  isMapCodecError,
  packMap,
  type MapBodyClaim,
  type PackedMap,
} from "../domain/mapCodec";
import type { MapPart } from "../domain/sharedMap";
import {
  handleMapCodecRequest,
  type MapCodecRequest,
  type MapCodecResponse,
} from "../worker/mapCodecProtocol";
import {
  createWorkerMapCodec,
  sharedMapCodec,
  type MapCodecWorker,
} from "./mapCodecClient";

const cell = (row: number, col: number, value: string): CellData => ({
  row,
  col,
  value,
  backgroundColor: null,
  fontColor: null,
  borders: { top: null, right: null, bottom: null, left: null },
  isMerged: false,
  isVerticalText: false,
});
const mapOf = (label: string): DayMapData => ({
  maxRow: 1,
  maxCol: 1,
  cells: [cell(1, 1, label)],
  mergedCells: [],
  blocks: [],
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

/** The failure a rejected call names; anything else is returned as it is. */
const failureOf = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work;
  } catch (error) {
    return isMapCodecError(error) ? error.failure : error;
  }
  return "resolved";
};

class FakeWorker implements MapCodecWorker {
  onmessage: ((event: { data: MapCodecResponse }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readonly posted: MapCodecRequest[] = [];
  terminated = 0;
  /** Set to make the next `postMessage` throw, as an uncloneable value does. */
  refuse = false;

  /** `real`: answers as the worker does; otherwise the test answers. */
  constructor(private readonly real: boolean) {}

  postMessage(message: MapCodecRequest): void {
    if (this.refuse) throw new Error("DataCloneError");
    this.posted.push(message);
    if (this.real)
      void handleMapCodecRequest(message).then((response) => {
        if (!this.terminated) this.answer(response);
      });
  }

  terminate(): void {
    this.terminated += 1;
  }

  answer(response: MapCodecResponse): void {
    this.onmessage?.({ data: response });
  }
}

function setup(options: { real?: boolean; idleMs?: number } = {}) {
  const workers: FakeWorker[] = [];
  const startWorker = vi.fn((): MapCodecWorker => {
    const worker = new FakeWorker(options.real ?? false);
    workers.push(worker);
    return worker;
  });
  const codec =
    options.idleMs === undefined
      ? createWorkerMapCodec(startWorker)
      : createWorkerMapCodec(startWorker, options.idleMs);
  return { codec, startWorker, workers };
}

const digestAnswer = (id: number, contentHash: string): MapCodecResponse => ({
  id,
  ok: true,
  kind: "digest",
  contentHash,
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("createWorkerMapCodec", () => {
  it("answers digest, pack and unpack with what the worker gives", async () => {
    const { codec, startWorker, workers } = setup({ real: true });
    const map = mapOf("あ");
    const expected = await packMap(map);

    expect(await codec.digest(map)).toBe(await digestMap(map));
    const packed = await codec.pack(map);
    expect(packed).toEqual(expected);
    expect(await codec.unpack(claimOf(packed, 3), partsOf(packed, 3))).toEqual(
      map,
    );
    expect(
      await failureOf(codec.unpack(claimOf(packed, 3), partsOf(packed, 4))),
    ).toBe("parts-mismatch");

    expect(startWorker).toHaveBeenCalledTimes(1);
    expect(workers[0].posted.map((message) => message.kind)).toEqual([
      "digest",
      "pack",
      "unpack",
      "unpack",
    ]);
    codec.stop();
  });

  it("starts no worker before the first request", () => {
    const { codec, startWorker } = setup();
    expect(startWorker).not.toHaveBeenCalled();
    // Stopping a codec that never started is harmless.
    codec.stop();
    expect(startWorker).not.toHaveBeenCalled();
  });

  it("starts one worker for concurrent requests and matches the answers by id", async () => {
    const { codec, startWorker, workers } = setup();
    const first = codec.digest(mapOf("あ"));
    const second = codec.digest(mapOf("い"));
    const third = codec.pack(mapOf("う"));
    expect(startWorker).toHaveBeenCalledTimes(1);
    const [worker] = workers;
    expect(worker.posted).toEqual([
      { id: 1, kind: "digest", map: mapOf("あ") },
      { id: 2, kind: "digest", map: mapOf("い") },
      { id: 3, kind: "pack", map: mapOf("う") },
    ]);

    const packed: PackedMap = {
      contentHash: "c".repeat(64),
      expandedBytes: 2,
      compressedBytes: 1,
      parts: [new Uint8Array([1])],
    };
    // Answered in another order than asked.
    worker.answer({ id: 3, ok: true, kind: "pack", packed });
    worker.answer(digestAnswer(2, "second"));
    worker.answer(digestAnswer(1, "first"));
    expect(await first).toBe("first");
    expect(await second).toBe("second");
    expect(await third).toBe(packed);
    expect(startWorker).toHaveBeenCalledTimes(1);
    codec.stop();
  });

  it("sends an unpack request with the claim and a copy of the list of parts", async () => {
    const { codec, workers } = setup();
    const claim: MapBodyClaim = {
      contentVersion: 2,
      contentHash: "d".repeat(64),
      partCount: 1,
      compressedBytes: 3,
      expandedBytes: 9,
    };
    const parts: MapPart[] = [
      { partIndex: 0, contentVersion: 2, data: new Uint8Array([1, 2, 3]) },
    ];
    const pending = codec.unpack(claim, parts);
    const [message] = workers[0].posted;
    expect(message).toEqual({ id: 1, kind: "unpack", claim, parts });
    if (message.kind !== "unpack") throw new Error("not an unpack request");
    expect(message.parts).not.toBe(parts);
    expect(message.parts[0]).toBe(parts[0]);

    const map = mapOf("あ");
    workers[0].answer({ id: 1, ok: true, kind: "unpack", map });
    expect(await pending).toBe(map);
    codec.stop();
  });

  it("rejects with the failure the worker answers", async () => {
    const { codec, workers } = setup();
    const first = failureOf(codec.digest(mapOf("あ")));
    const second = failureOf(codec.pack(mapOf("い")));
    workers[0].answer({ id: 1, ok: false, failure: "invalid-map" });
    workers[0].answer({ id: 2, ok: false, failure: "too-large" });
    expect(await first).toBe("invalid-map");
    expect(await second).toBe("too-large");
    expect(workers[0].terminated).toBe(0);
    codec.stop();
  });

  it("rejects with corrupt for an answer of another kind than was asked", async () => {
    const { codec, workers } = setup();
    const digest = failureOf(codec.digest(mapOf("あ")));
    const pack = failureOf(codec.pack(mapOf("あ")));
    const unpack = failureOf(
      codec.unpack(
        {
          contentVersion: 1,
          contentHash: "e".repeat(64),
          partCount: 1,
          compressedBytes: 1,
          expandedBytes: 1,
        },
        [],
      ),
    );
    workers[0].answer({ id: 1, ok: true, kind: "unpack", map: mapOf("あ") });
    workers[0].answer(digestAnswer(2, "hash"));
    workers[0].answer(digestAnswer(3, "hash"));
    expect(await digest).toBe("corrupt");
    expect(await pack).toBe("corrupt");
    expect(await unpack).toBe("corrupt");
    codec.stop();
  });

  it("ignores an answer to a request it does not wait for", async () => {
    const { codec, workers } = setup();
    const pending = codec.digest(mapOf("あ"));
    workers[0].answer(digestAnswer(99, "stray"));
    workers[0].answer(digestAnswer(1, "first"));
    // A second answer to the same request changes nothing.
    workers[0].answer(digestAnswer(1, "again"));
    expect(await pending).toBe("first");
    codec.stop();
  });

  it("stops the worker when it has been idle for the given time", async () => {
    vi.useFakeTimers();
    const { codec, startWorker, workers } = setup({ idleMs: 1000 });
    const first = codec.digest(mapOf("あ"));
    workers[0].answer(digestAnswer(1, "first"));
    expect(await first).toBe("first");

    vi.advanceTimersByTime(999);
    expect(workers[0].terminated).toBe(0);
    vi.advanceTimersByTime(1);
    expect(workers[0].terminated).toBe(1);

    // The next request starts another worker; the ids go on.
    const second = codec.digest(mapOf("い"));
    expect(startWorker).toHaveBeenCalledTimes(2);
    expect(workers[0].posted).toHaveLength(1);
    expect(workers[1].posted).toEqual([
      { id: 2, kind: "digest", map: mapOf("い") },
    ]);
    workers[1].answer(digestAnswer(2, "second"));
    expect(await second).toBe("second");
    expect(workers[0].terminated).toBe(1);

    vi.advanceTimersByTime(1000);
    expect(workers[1].terminated).toBe(1);
    expect(startWorker).toHaveBeenCalledTimes(2);
  });

  it("is idle for 30 seconds by default", async () => {
    vi.useFakeTimers();
    const { codec, workers } = setup();
    const pending = codec.digest(mapOf("あ"));
    workers[0].answer(digestAnswer(1, "first"));
    await pending;
    vi.advanceTimersByTime(29_999);
    expect(workers[0].terminated).toBe(0);
    vi.advanceTimersByTime(1);
    expect(workers[0].terminated).toBe(1);
  });

  it("does not stop the worker while a request waits for its answer", async () => {
    vi.useFakeTimers();
    const { codec, workers } = setup({ idleMs: 1000 });
    const first = codec.digest(mapOf("あ"));
    const second = codec.digest(mapOf("い"));
    vi.advanceTimersByTime(10_000);
    expect(workers[0].terminated).toBe(0);

    workers[0].answer(digestAnswer(1, "first"));
    expect(await first).toBe("first");
    // One request is still waiting.
    vi.advanceTimersByTime(10_000);
    expect(workers[0].terminated).toBe(0);

    workers[0].answer(digestAnswer(2, "second"));
    expect(await second).toBe("second");
    vi.advanceTimersByTime(999);
    expect(workers[0].terminated).toBe(0);
    vi.advanceTimersByTime(1);
    expect(workers[0].terminated).toBe(1);
  });

  it("counts the idle time from the last answer", async () => {
    vi.useFakeTimers();
    const { codec, startWorker, workers } = setup({ idleMs: 1000 });
    const first = codec.digest(mapOf("あ"));
    workers[0].answer(digestAnswer(1, "first"));
    await first;

    vi.advanceTimersByTime(600);
    const second = codec.digest(mapOf("い"));
    expect(startWorker).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(600);
    expect(workers[0].terminated).toBe(0);
    workers[0].answer(digestAnswer(2, "second"));
    await second;

    vi.advanceTimersByTime(999);
    expect(workers[0].terminated).toBe(0);
    vi.advanceTimersByTime(1);
    expect(workers[0].terminated).toBe(1);
  });

  it("rejects the waiting requests and stops the worker when the worker fails", async () => {
    vi.useFakeTimers();
    const { codec, startWorker, workers } = setup({ idleMs: 1000 });
    const first = failureOf(codec.digest(mapOf("あ")));
    const second = failureOf(codec.pack(mapOf("い")));
    expect(workers[0].onerror).toBeTypeOf("function");
    workers[0].onerror!(new Error("the worker script failed"));
    expect(await first).toBe("unsupported");
    expect(await second).toBe("unsupported");
    expect(workers[0].terminated).toBe(1);

    // A late answer of the failed worker is not waited for.
    workers[0].answer(digestAnswer(1, "late"));

    // The caller may try again: that starts a new worker.
    const again = codec.digest(mapOf("あ"));
    expect(startWorker).toHaveBeenCalledTimes(2);
    expect(workers[1].posted).toEqual([
      { id: 3, kind: "digest", map: mapOf("あ") },
    ]);
    workers[1].answer(digestAnswer(3, "again"));
    expect(await again).toBe("again");
    expect(workers[0].terminated).toBe(1);
    codec.stop();
  });

  it("stops the worker on a failure while idle, without waiting for the idle time", async () => {
    vi.useFakeTimers();
    const { codec, workers } = setup({ idleMs: 1000 });
    const pending = codec.digest(mapOf("あ"));
    workers[0].answer(digestAnswer(1, "first"));
    await pending;
    workers[0].onerror!(new Error("crash"));
    expect(workers[0].terminated).toBe(1);
    // The idle timer was cleared with it.
    vi.advanceTimersByTime(5000);
    expect(workers[0].terminated).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops the worker and rejects what waits when stop is called", async () => {
    vi.useFakeTimers();
    const { codec, startWorker, workers } = setup({ idleMs: 1000 });
    const waiting = failureOf(codec.digest(mapOf("あ")));
    codec.stop();
    expect(await waiting).toBe("unsupported");
    expect(workers[0].terminated).toBe(1);

    // Stopping twice does not reach the worker again.
    codec.stop();
    expect(workers[0].terminated).toBe(1);
    expect(vi.getTimerCount()).toBe(0);

    // The codec can be used again afterwards.
    const again = codec.digest(mapOf("い"));
    expect(startWorker).toHaveBeenCalledTimes(2);
    workers[1].answer(digestAnswer(2, "again"));
    expect(await again).toBe("again");
    codec.stop();
    expect(workers[1].terminated).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the idle timer when stop is called on an idle worker", async () => {
    vi.useFakeTimers();
    const { codec, workers } = setup({ idleMs: 1000 });
    const pending = codec.digest(mapOf("あ"));
    workers[0].answer(digestAnswer(1, "first"));
    await pending;
    expect(vi.getTimerCount()).toBe(1);
    codec.stop();
    expect(workers[0].terminated).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects with unsupported when the worker cannot be started, and tries again later", async () => {
    const workers: FakeWorker[] = [];
    const startWorker = vi
      .fn<() => MapCodecWorker>()
      .mockImplementationOnce(() => {
        throw new Error("no worker here");
      })
      .mockImplementation(() => {
        const worker = new FakeWorker(false);
        workers.push(worker);
        return worker;
      });
    const codec = createWorkerMapCodec(startWorker, 1000);
    expect(await failureOf(codec.digest(mapOf("あ")))).toBe("unsupported");
    expect(startWorker).toHaveBeenCalledTimes(1);

    const again = codec.digest(mapOf("あ"));
    expect(startWorker).toHaveBeenCalledTimes(2);
    workers[0].answer(digestAnswer(workers[0].posted[0].id, "again"));
    expect(await again).toBe("again");
    codec.stop();
  });

  it("rejects with invalid-map for a map that cannot be handed to the worker", async () => {
    vi.useFakeTimers();
    const { codec, workers } = setup({ idleMs: 1000 });
    const waiting = codec.digest(mapOf("あ"));
    workers[0].refuse = true;
    expect(await failureOf(codec.pack(mapOf("い")))).toBe("invalid-map");
    // The worker is kept, and the other request is still answered.
    expect(workers[0].terminated).toBe(0);
    workers[0].refuse = false;
    workers[0].answer(digestAnswer(1, "first"));
    expect(await waiting).toBe("first");

    vi.advanceTimersByTime(1000);
    expect(workers[0].terminated).toBe(1);
  });

  it("lets a worker that only refused a map stop after the idle time", async () => {
    vi.useFakeTimers();
    const workers: FakeWorker[] = [];
    const codec = createWorkerMapCodec(() => {
      const worker = new FakeWorker(false);
      worker.refuse = true;
      workers.push(worker);
      return worker;
    }, 1000);
    expect(await failureOf(codec.digest(mapOf("あ")))).toBe("invalid-map");
    expect(workers[0].terminated).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(workers[0].terminated).toBe(1);
  });
});

describe("sharedMapCodec", () => {
  it("is one codec for the tab, and rejects with unsupported where no worker starts", async () => {
    const created = vi.fn();
    vi.stubGlobal(
      "Worker",
      class {
        constructor(url: URL, options: { type: string }) {
          created(String(url), options);
          throw new Error("workers are not available");
        }
      },
    );
    const codec = sharedMapCodec();
    expect(sharedMapCodec()).toBe(codec);
    expect(created).not.toHaveBeenCalled();
    expect(await failureOf(codec.digest(mapOf("あ")))).toBe("unsupported");
    expect(created).toHaveBeenCalledTimes(1);
    const [url, options] = created.mock.calls[0] as [string, { type: string }];
    expect(url).toMatch(/mapCodec\.worker\.ts$/u);
    expect(options).toEqual({ type: "module" });
  });
});

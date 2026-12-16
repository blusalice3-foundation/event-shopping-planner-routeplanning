/**
 * The map codec of a tab: one worker, started when a map is first packed or
 * expanded, and stopped again when it has been idle for a while. A request
 * the worker cannot answer (it failed to start, or it stopped) rejects; the
 * caller decides whether to try again.
 */
import {
  MapCodecError,
  type MapCodec,
  type PackedMap,
} from "../domain/mapCodec";
import type { DayMapData } from "../../../types/map";
import type {
  MapCodecRequest,
  MapCodecResponse,
} from "../worker/mapCodecProtocol";

export interface MapCodecWorker {
  postMessage(message: MapCodecRequest): void;
  terminate(): void;
  onmessage: ((event: { data: MapCodecResponse }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

const IDLE_MS = 30_000;

const defaultWorker = (): MapCodecWorker =>
  new Worker(new URL("../worker/mapCodec.worker.ts", import.meta.url), {
    type: "module",
  }) as unknown as MapCodecWorker;

type Answer = Extract<MapCodecResponse, { ok: true }>;

export function createWorkerMapCodec(
  startWorker: () => MapCodecWorker = defaultWorker,
  idleMs = IDLE_MS,
): MapCodec & { stop(): void } {
  let worker: MapCodecWorker | null = null;
  let sequence = 0;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const waiting = new Map<
    number,
    { resolve(answer: Answer): void; reject(error: unknown): void }
  >();
  const stop = (): void => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    worker?.terminate();
    worker = null;
    for (const entry of waiting.values())
      entry.reject(new MapCodecError("unsupported"));
    waiting.clear();
  };
  const rest = (): void => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = waiting.size ? null : setTimeout(stop, idleMs);
  };
  const ask = (
    request: MapCodecRequest extends infer R
      ? R extends { id: number }
        ? Omit<R, "id">
        : never
      : never,
  ): Promise<Answer> =>
    new Promise<Answer>((resolve, reject) => {
      if (!worker) {
        try {
          worker = startWorker();
        } catch {
          reject(new MapCodecError("unsupported"));
          return;
        }
        worker.onmessage = (event) => {
          const entry = waiting.get(event.data.id);
          if (!entry) return;
          waiting.delete(event.data.id);
          if (event.data.ok) entry.resolve(event.data);
          else entry.reject(new MapCodecError(event.data.failure));
          rest();
        };
        worker.onerror = stop;
      }
      const id = ++sequence;
      waiting.set(id, { resolve, reject });
      rest();
      try {
        worker.postMessage({ ...request, id } as MapCodecRequest);
      } catch {
        waiting.delete(id);
        // A map that cannot be handed to the worker is not one to share.
        reject(new MapCodecError("invalid-map"));
        rest();
      }
    });
  return {
    digest: async (map: DayMapData) => {
      const answer = await ask({ kind: "digest", map });
      if (answer.kind !== "digest") throw new MapCodecError("corrupt");
      return answer.contentHash;
    },
    pack: async (map: DayMapData): Promise<PackedMap> => {
      const answer = await ask({ kind: "pack", map });
      if (answer.kind !== "pack") throw new MapCodecError("corrupt");
      return answer.packed;
    },
    unpack: async (claim, parts) => {
      const answer = await ask({ kind: "unpack", claim, parts: [...parts] });
      if (answer.kind !== "unpack") throw new MapCodecError("corrupt");
      return answer.map;
    },
    stop,
  };
}

let shared: (MapCodec & { stop(): void }) | null = null;

/** The codec of this tab. */
export function sharedMapCodec(): MapCodec {
  shared ??= createWorkerMapCodec();
  return shared;
}

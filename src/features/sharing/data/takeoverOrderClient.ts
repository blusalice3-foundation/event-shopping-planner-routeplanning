/**
 * Asks for the order of a takeover (design 20.6). One calculation at a time:
 * a new one gives the one that is still running up (its worker is stopped,
 * its promise rejects with `TakeoverOrderSuperseded`). Where a worker cannot
 * be started, or fails, the order is worked out in this thread instead.
 */
import type { WalkGrid } from "../domain/takeoverDistances";
import {
  planTakeoverOrders,
  type TakeoverOrderInput,
  type TakeoverOrderPlans,
} from "../domain/takeoverOrder";
import type {
  TakeoverOrderRequest,
  TakeoverOrderResponse,
} from "../worker/takeoverOrderProtocol";

export interface TakeoverOrderWorker {
  postMessage(message: TakeoverOrderRequest): void;
  terminate(): void;
  onmessage: ((event: { data: TakeoverOrderResponse }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

/** A newer calculation took the place of this one. */
export class TakeoverOrderSuperseded extends Error {
  constructor() {
    super("superseded");
    this.name = "TakeoverOrderSuperseded";
  }
}

export interface TakeoverOrderCalculator {
  calculate(
    input: TakeoverOrderInput,
    grid: WalkGrid,
  ): Promise<TakeoverOrderPlans>;
  /** Gives up what is running. */
  stop(): void;
}

const defaultWorker: (() => TakeoverOrderWorker) | null =
  typeof Worker === "undefined"
    ? null
    : () =>
        new Worker(
          new URL("../worker/takeoverOrder.worker.ts", import.meta.url),
          { type: "module" },
        ) as unknown as TakeoverOrderWorker;

export function createTakeoverOrderCalculator(
  startWorker: (() => TakeoverOrderWorker) | null = defaultWorker,
): TakeoverOrderCalculator {
  let worker: TakeoverOrderWorker | null = null;
  let sequence = 0;
  let waiting: { id: number; reject(error: unknown): void } | null = null;
  const stop = (): void => {
    worker?.terminate();
    worker = null;
    waiting?.reject(new TakeoverOrderSuperseded());
    waiting = null;
  };
  return {
    stop,
    calculate: (input, grid) =>
      new Promise<TakeoverOrderPlans>((resolve, reject) => {
        // The one that still runs is of no use any more.
        if (waiting) stop();
        const id = ++sequence;
        const here = (): void => {
          if (waiting?.id !== id) return;
          worker?.terminate();
          worker = null;
          // Not inside this call: whoever asked has set up what it waits for.
          void Promise.resolve().then(() => {
            if (waiting?.id !== id) return;
            waiting = null;
            try {
              resolve(planTakeoverOrders(input, grid));
            } catch (error) {
              reject(error);
            }
          });
        };
        waiting = { id, reject };
        if (!startWorker) {
          here();
          return;
        }
        try {
          worker ??= startWorker();
          worker.onmessage = (event) => {
            if (waiting?.id !== event.data.id) return;
            if (!event.data.ok) {
              here();
              return;
            }
            waiting = null;
            resolve(event.data.plans);
          };
          worker.onerror = here;
          worker.postMessage({ id, input, grid });
        } catch {
          here();
        }
      }),
  };
}

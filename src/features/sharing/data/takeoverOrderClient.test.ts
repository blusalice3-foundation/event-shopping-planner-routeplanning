import { describe, expect, it } from "vitest";
import type { WalkGrid } from "../domain/takeoverDistances";
import type { TakeoverOrderInput } from "../domain/takeoverOrder";
import {
  handleTakeoverOrderRequest,
  type TakeoverOrderRequest,
} from "../worker/takeoverOrderProtocol";
import {
  createTakeoverOrderCalculator,
  TakeoverOrderSuperseded,
  type TakeoverOrderWorker,
} from "./takeoverOrderClient";

const grid: WalkGrid = {
  maxRow: 2,
  maxCol: 8,
  passable: new Uint8Array(16).fill(1).fill(0, 0, 8),
};
const input = (key: string): TakeoverOrderInput => ({
  groups: ["g"],
  own: [],
  taken: [
    {
      key,
      group: "g",
      cell: { row: 1, col: 2 },
      done: false,
      taken: true,
      itemIds: [key],
    },
  ],
  start: null,
});

/** A worker the test answers for. */
const fakeWorkers = () => {
  const workers: Array<
    TakeoverOrderWorker & { asked: TakeoverOrderRequest[]; stopped: boolean }
  > = [];
  const start = (): TakeoverOrderWorker => {
    const worker = {
      asked: [] as TakeoverOrderRequest[],
      stopped: false,
      onmessage: null,
      onerror: null,
      postMessage(message: TakeoverOrderRequest) {
        this.asked.push(message);
      },
      terminate() {
        this.stopped = true;
      },
    } as (typeof workers)[number];
    workers.push(worker);
    return worker;
  };
  const answer = (index: number, at = 0): void => {
    const worker = workers[index]!;
    worker.onmessage?.({
      data: handleTakeoverOrderRequest(worker.asked[at]!),
    });
  };
  return { workers, start, answer };
};
const firstKey = async (
  asked: ReturnType<
    ReturnType<typeof createTakeoverOrderCalculator>["calculate"]
  >,
): Promise<string> => (await asked).keep.visits[0]!.key;

describe("createTakeoverOrderCalculator", () => {
  it("asks the worker, and keeps it for the next calculation", async () => {
    const { workers, start, answer } = fakeWorkers();
    const calculator = createTakeoverOrderCalculator(start);
    const first = calculator.calculate(input("A"), grid);
    answer(0);
    expect(await firstKey(first)).toBe("A");
    const second = calculator.calculate(input("B"), grid);
    answer(0, 1);
    expect(await firstKey(second)).toBe("B");
    expect(workers).toHaveLength(1);
    expect(workers[0]!.stopped).toBe(false);
  });

  it("gives up the calculation that still runs when a new one is asked for", async () => {
    const { workers, start, answer } = fakeWorkers();
    const calculator = createTakeoverOrderCalculator(start);
    const first = calculator.calculate(input("A"), grid);
    const second = calculator.calculate(input("B"), grid);
    await expect(first).rejects.toBeInstanceOf(TakeoverOrderSuperseded);
    expect(workers[0]!.stopped).toBe(true);
    answer(1);
    expect(await firstKey(second)).toBe("B");
  });

  it("gives up what runs when it is stopped", async () => {
    const { workers, start } = fakeWorkers();
    const calculator = createTakeoverOrderCalculator(start);
    const asked = calculator.calculate(input("A"), grid);
    calculator.stop();
    await expect(asked).rejects.toBeInstanceOf(TakeoverOrderSuperseded);
    expect(workers[0]!.stopped).toBe(true);
  });

  it("works the order out itself without a worker", async () => {
    const calculator = createTakeoverOrderCalculator(null);
    expect(await firstKey(calculator.calculate(input("A"), grid))).toBe("A");
  });

  it("works the order out itself when the worker cannot start, fails, or cannot answer", async () => {
    const broken = createTakeoverOrderCalculator(() => {
      throw new Error("no worker");
    });
    expect(await firstKey(broken.calculate(input("A"), grid))).toBe("A");

    const failing = fakeWorkers();
    const second = createTakeoverOrderCalculator(failing.start);
    const asked = second.calculate(input("B"), grid);
    failing.workers[0]!.onerror?.(new Error("crashed"));
    expect(await firstKey(asked)).toBe("B");
    expect(failing.workers[0]!.stopped).toBe(true);

    const refusing = fakeWorkers();
    const third = createTakeoverOrderCalculator(refusing.start);
    const last = third.calculate(input("C"), grid);
    refusing.workers[0]!.onmessage?.({ data: { id: 1, ok: false } });
    expect(await firstKey(last)).toBe("C");
  });

  it("takes no notice of an answer to a calculation it gave up", async () => {
    const { workers, start, answer } = fakeWorkers();
    const calculator = createTakeoverOrderCalculator(start);
    const first = calculator.calculate(input("A"), grid);
    first.catch(() => {});
    const second = calculator.calculate(input("B"), grid);
    // The first worker answers late.
    answer(0);
    answer(1);
    expect(await firstKey(second)).toBe("B");
    expect(workers).toHaveLength(2);
  });
});

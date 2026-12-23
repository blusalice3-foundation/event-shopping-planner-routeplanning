import { describe, expect, it } from "vitest";
import type { WalkGrid } from "../domain/takeoverDistances";
import type { TakeoverOrderInput } from "../domain/takeoverOrder";
import { handleTakeoverOrderRequest } from "./takeoverOrderProtocol";

const grid: WalkGrid = {
  maxRow: 2,
  maxCol: 8,
  passable: new Uint8Array(16).fill(1).fill(0, 0, 8),
};
const input: TakeoverOrderInput = {
  groups: ["g"],
  own: [
    {
      key: "A",
      group: "g",
      cell: { row: 1, col: 6 },
      done: false,
      taken: false,
      itemIds: ["a"],
    },
  ],
  taken: [
    {
      key: "X",
      group: "g",
      cell: { row: 1, col: 2 },
      done: false,
      taken: true,
      itemIds: ["x"],
    },
  ],
  start: { row: 2, col: 1 },
};

describe("handleTakeoverOrderRequest", () => {
  it("answers with both orders, under the id of the request", () => {
    const answer = handleTakeoverOrderRequest({ id: 7, input, grid });
    expect(answer.id).toBe(7);
    if (!answer.ok) throw new Error("no answer");
    expect(answer.plans.keep.visits.map((visit) => visit.key)).toEqual([
      "X",
      "A",
    ]);
    expect(answer.plans.reorder.steps).toBe(2 + 6);
  });

  it("survives the copy a worker receives", () => {
    const answer = handleTakeoverOrderRequest(
      structuredClone({ id: 1, input, grid }),
    );
    expect(answer.ok).toBe(true);
    expect(structuredClone(answer)).toEqual(answer);
  });

  it("hands the time it is given on", () => {
    let time = 0;
    const answer = handleTakeoverOrderRequest(
      {
        id: 2,
        budgetMs: 1,
        grid,
        input: {
          ...input,
          own: [
            ...input.own,
            { ...input.own[0]!, key: "B", cell: { row: 1, col: 8 } },
          ],
        },
      },
      () => (time += 5),
    );
    if (!answer.ok) throw new Error("no answer");
    expect(answer.plans.reorder.settled).toBe(false);
  });

  it("answers that it failed when the request cannot be read", () => {
    const answer = handleTakeoverOrderRequest({
      id: 3,
      input: null as unknown as TakeoverOrderInput,
      grid,
    });
    expect(answer).toEqual({ id: 3, ok: false });
  });
});

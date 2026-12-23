// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  useExecuteDeferredWalkOrder,
  type ExecuteDeferredStatus,
} from "./useExecuteDeferredWalkOrder";

type Props = {
  enabled: boolean;
  sortState: string;
  scopeKey: string;
};

const setup = (
  initial: Props,
  planOrder: (status: ExecuteDeferredStatus) => readonly string[] | null,
) => {
  const plan = vi.fn(planOrder);
  const hook = renderHook(
    (props: Props) => useExecuteDeferredWalkOrder({ ...props, plan }),
    { initialProps: initial },
  );
  return { plan, ...hook };
};

describe("useExecuteDeferredWalkOrder", () => {
  it("plans nothing while the list shows the route order", () => {
    const { plan, result, rerender } = setup(
      { enabled: true, sortState: "Manual", scopeKey: "event/day1" },
      () => ["a"],
    );

    expect(result.current).toBeNull();
    rerender({ enabled: true, sortState: "Manual", scopeKey: "event/day1" });
    rerender({ enabled: true, sortState: "Purchased", scopeKey: "event/day1" });

    expect(result.current).toBeNull();
    expect(plan).not.toHaveBeenCalled();
  });

  it("plans once when the list enters the postponed view, and keeps that order", () => {
    const orders: Record<ExecuteDeferredStatus, string[]> = {
      Postpone: ["b", "a"],
      Late: ["c"],
    };
    const { plan, result, rerender } = setup(
      { enabled: true, sortState: "Manual", scopeKey: "event/day1" },
      (status) => orders[status],
    );

    rerender({ enabled: true, sortState: "Postpone", scopeKey: "event/day1" });
    expect(result.current).toBe(orders.Postpone);
    expect(plan).toHaveBeenCalledTimes(1);
    expect(plan).toHaveBeenLastCalledWith("Postpone");

    // その表示の間は、決めた順のまま（計算し直さない）。
    orders.Postpone = ["a", "b"];
    rerender({ enabled: true, sortState: "Postpone", scopeKey: "event/day1" });
    expect(result.current).toEqual(["b", "a"]);
    expect(plan).toHaveBeenCalledTimes(1);
  });

  it("plans again for the late view, and drops the order on leaving", () => {
    const { plan, result, rerender } = setup(
      { enabled: true, sortState: "Postpone", scopeKey: "event/day1" },
      (status) => (status === "Postpone" ? ["p"] : ["l"]),
    );
    expect(result.current).toEqual(["p"]);

    rerender({ enabled: true, sortState: "Late", scopeKey: "event/day1" });
    expect(result.current).toEqual(["l"]);
    expect(plan).toHaveBeenCalledTimes(2);

    rerender({ enabled: true, sortState: "Manual", scopeKey: "event/day1" });
    expect(result.current).toBeNull();

    // もう一度入ると、その時点で決め直す。
    rerender({ enabled: true, sortState: "Late", scopeKey: "event/day1" });
    expect(result.current).toEqual(["l"]);
    expect(plan).toHaveBeenCalledTimes(3);
  });

  it("plans again when the day changes", () => {
    const { plan, result, rerender } = setup(
      { enabled: true, sortState: "Postpone", scopeKey: "event/day1" },
      () => ["p"],
    );
    expect(plan).toHaveBeenCalledTimes(1);

    rerender({ enabled: true, sortState: "Postpone", scopeKey: "event/day2" });
    expect(result.current).toEqual(["p"]);
    expect(plan).toHaveBeenCalledTimes(2);
  });

  it("keeps the order of the list when the setting is off", () => {
    const { plan, result, rerender } = setup(
      { enabled: false, sortState: "Postpone", scopeKey: "event/day1" },
      () => ["p"],
    );
    expect(result.current).toBeNull();
    expect(plan).not.toHaveBeenCalled();

    // 表示の途中で ON にすると、その時点で決める。OFF に戻すと、外れる。
    rerender({ enabled: true, sortState: "Postpone", scopeKey: "event/day1" });
    expect(result.current).toEqual(["p"]);
    rerender({ enabled: false, sortState: "Postpone", scopeKey: "event/day1" });
    expect(result.current).toBeNull();
  });

  it("keeps the order of the list when no order can be planned", () => {
    const { plan, result, rerender } = setup(
      { enabled: true, sortState: "Late", scopeKey: "event/day1" },
      () => null,
    );
    expect(result.current).toBeNull();

    rerender({ enabled: true, sortState: "Late", scopeKey: "event/day1" });
    expect(result.current).toBeNull();
    expect(plan).toHaveBeenCalledTimes(1);
  });
});

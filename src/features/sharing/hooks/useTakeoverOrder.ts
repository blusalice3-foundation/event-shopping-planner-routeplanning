import React from "react";
import {
  createTakeoverOrderCalculator,
  TakeoverOrderSuperseded,
  type TakeoverOrderCalculator,
} from "../data/takeoverOrderClient";
import type { WalkGrid } from "../domain/takeoverDistances";
import type {
  TakeoverOrderInput,
  TakeoverOrderPlans,
} from "../domain/takeoverOrder";

export interface TakeoverOrderState {
  /** The two orders for the input on the screen; null until they are there. */
  plans: TakeoverOrderPlans | null;
  /** The orders are being worked out. */
  pending: boolean;
  /** They could not be worked out. */
  failed: boolean;
}

/**
 * The orders a takeover can come into the list in (design 20.6), worked out
 * off the screen's thread. An answer for an input that is on the screen no
 * longer is never shown: a new input stops the calculation before it.
 */
export function useTakeoverOrder(
  input: TakeoverOrderInput | null,
  grid: WalkGrid | null,
  start: () => TakeoverOrderCalculator = createTakeoverOrderCalculator,
): TakeoverOrderState {
  // The input is built anew with every drawing; its content tells whether
  // there is anything new to work out.
  const key = React.useMemo(
    () => (input && grid ? JSON.stringify(input) : null),
    [input, grid],
  );
  const latest = React.useRef({ input, grid });
  latest.current = { input, grid };
  const calculator = React.useRef<TakeoverOrderCalculator | null>(null);
  const [answer, setAnswer] = React.useState<{
    key: string;
    grid: WalkGrid;
    plans: TakeoverOrderPlans | null;
  }>();

  React.useEffect(() => {
    const { input: asked, grid: on } = latest.current;
    if (key === null || !asked || !on) return;
    let active = true;
    const running = (calculator.current ??= start());
    running.calculate(asked, on).then(
      (plans) => {
        if (active) setAnswer({ key, grid: on, plans });
      },
      (error: unknown) => {
        if (active && !(error instanceof TakeoverOrderSuperseded))
          setAnswer({ key, grid: on, plans: null });
      },
    );
    return () => {
      active = false;
    };
  }, [key, grid, start]);
  React.useEffect(
    () => () => {
      calculator.current?.stop();
      calculator.current = null;
    },
    [],
  );

  const current =
    answer && answer.key === key && answer.grid === grid ? answer : undefined;
  return {
    plans: current?.plans ?? null,
    pending: key !== null && !current,
    failed: current !== undefined && current.plans === null,
  };
}

/**
 * The messages between a tab and the worker that works out the order of a
 * takeover, and the worker's side of them. Kept apart from the worker's entry
 * so that it can be tested without a worker.
 */
import type { WalkGrid } from "../domain/takeoverDistances";
import {
  planTakeoverOrders,
  type TakeoverOrderInput,
  type TakeoverOrderOptions,
  type TakeoverOrderPlans,
} from "../domain/takeoverOrder";

export interface TakeoverOrderRequest {
  id: number;
  input: TakeoverOrderInput;
  grid: WalkGrid;
  /** The longest the exchanges go on; left out: the usual time. */
  budgetMs?: number;
}

export type TakeoverOrderResponse =
  | { id: number; ok: true; plans: TakeoverOrderPlans }
  | { id: number; ok: false };

export function handleTakeoverOrderRequest(
  request: TakeoverOrderRequest,
  now?: TakeoverOrderOptions["now"],
): TakeoverOrderResponse {
  try {
    return {
      id: request.id,
      ok: true,
      plans: planTakeoverOrders(request.input, request.grid, {
        ...(now ? { now } : {}),
        ...(request.budgetMs !== undefined
          ? { budgetMs: request.budgetMs }
          : {}),
      }),
    };
  } catch {
    return { id: request.id, ok: false };
  }
}

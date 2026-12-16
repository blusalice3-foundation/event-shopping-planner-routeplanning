import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { shoppingItem } from "../test/sharingFakes";
import type { ShoppingItem } from "../types/item";
import { usePostEventCheckStaleTargets } from "./usePostEventCheckStaleTargets";

type Props = {
  targets: readonly ShoppingItem[] | null;
  items: readonly ShoppingItem[];
};

const setup = (initial: Props) => {
  const onAllStale = vi.fn();
  const view = renderHook(
    ({ targets, items }: Props) =>
      usePostEventCheckStaleTargets(targets, items, onAllStale),
    { initialProps: initial },
  );
  return { onAllStale, ...view };
};
const soldOut = (id: string): ShoppingItem =>
  shoppingItem(id, { purchaseStatus: "SoldOut" });

describe("usePostEventCheckStaleTargets", () => {
  // 2026-12-13の決定：ほかの人の変更で売切でなくなったら、確認を閉じる。
  it("reports when the only target is no longer sold out", () => {
    const targets = [soldOut("a")];
    const { onAllStale, rerender, result } = setup({
      targets,
      items: [soldOut("a"), shoppingItem("b")],
    });
    expect(onAllStale).not.toHaveBeenCalled();

    const purchased = shoppingItem("a", { purchaseStatus: "Purchased" });
    rerender({ targets, items: [purchased, shoppingItem("b")] });

    expect(onAllStale).toHaveBeenCalledTimes(1);
    expect(result.current("a", purchased)).toBe(true);
  });

  it("waits while the list does not show the change that opened the question yet", () => {
    // The bulk change passes the items as they were before it.
    const targets = [shoppingItem("a")];
    const { onAllStale, rerender, result } = setup({
      targets,
      items: [shoppingItem("a")],
    });
    expect(onAllStale).not.toHaveBeenCalled();
    expect(result.current("a", shoppingItem("a"))).toBe(false);

    rerender({ targets, items: [soldOut("a")] });
    expect(onAllStale).not.toHaveBeenCalled();
    expect(result.current("a", soldOut("a"))).toBe(false);

    rerender({ targets, items: [shoppingItem("a")] });
    expect(onAllStale).toHaveBeenCalledTimes(1);
  });

  it("stays open while one of several targets is still asked about", () => {
    const targets = [soldOut("a"), soldOut("b")];
    const { onAllStale, rerender, result } = setup({
      targets,
      items: [soldOut("a"), soldOut("b")],
    });
    const absent = shoppingItem("a", { purchaseStatus: "Absent" });
    rerender({ targets, items: [absent, soldOut("b")] });

    expect(onAllStale).not.toHaveBeenCalled();
    // An answer for the changed item is not written; the other one is.
    expect(result.current("a", absent)).toBe(true);
    expect(result.current("b", soldOut("b"))).toBe(false);
  });

  it("keeps the question for a limited purchase, and for a change between the two statuses", () => {
    const limited = shoppingItem("a", {
      quantity: 3,
      purchaseStatus: "LimitedPurchase",
      limitedPurchasedQuantity: 1,
    });
    const targets = [limited];
    const { onAllStale, rerender } = setup({ targets, items: [limited] });
    rerender({ targets, items: [soldOut("a")] });
    expect(onAllStale).not.toHaveBeenCalled();
  });

  it("reports when the target is removed from the list", () => {
    const targets = [soldOut("a")];
    const { onAllStale, rerender } = setup({ targets, items: [soldOut("a")] });
    rerender({ targets, items: [] });
    expect(onAllStale).toHaveBeenCalledTimes(1);
  });

  it("starts over for the next question", () => {
    const first = [soldOut("a")];
    const { onAllStale, rerender, result } = setup({
      targets: first,
      items: [soldOut("a")],
    });
    rerender({ targets: null, items: [shoppingItem("a")] });
    expect(onAllStale).not.toHaveBeenCalled();

    // The same item is asked about again before the list shows it sold out.
    const second = [soldOut("a")];
    rerender({ targets: second, items: [shoppingItem("a")] });
    expect(onAllStale).not.toHaveBeenCalled();
    expect(result.current("a", shoppingItem("a"))).toBe(false);
  });
});

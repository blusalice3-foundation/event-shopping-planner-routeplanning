/**
 * What the rows of the list read about an item held in trust that is bought
 * in part (SHR-HAND-012, SHR-DEC-121): how many are left, the letters of the
 * mark, and whether the account holds the item.
 */
import { describe, expect, it } from "vitest";
import {
  HANDOFF_GIVE_AFTER_CHECK_LABEL,
  entrustedRemaining,
  entrustedRemainingLabel,
  entrustedRemainingText,
  heldInTrust,
} from "./handoffMarks";
import type { HandoffDocument } from "./handoffs";

describe("entrustedRemaining", () => {
  const limited = (quantity: number, bought?: number | null) => ({
    purchaseStatus: "LimitedPurchase",
    quantity,
    limitedPurchasedQuantity: bought,
  });

  it("is the planned number less the number bought", () => {
    expect(entrustedRemaining(limited(5, 2))).toBe(3);
    expect(entrustedRemaining(limited(2, 1))).toBe(1);
    expect(entrustedRemaining(limited(10, 9))).toBe(1);
  });

  it("is not known while the number bought is not entered or is no part of the planned number", () => {
    expect(entrustedRemaining(limited(5))).toBeNull();
    expect(entrustedRemaining(limited(5, null))).toBeNull();
    expect(entrustedRemaining(limited(5, 0))).toBeNull();
    expect(entrustedRemaining(limited(5, 5))).toBeNull();
    expect(entrustedRemaining(limited(5, 6))).toBeNull();
    expect(entrustedRemaining(limited(5, 1.5))).toBeNull();
    // One wanted: nothing can be bought in part.
    expect(entrustedRemaining(limited(1, 1))).toBeNull();
    expect(entrustedRemaining(limited(0, 1))).toBeNull();
  });

  it.each(["None", "Purchased", "SoldOut", "Absent", "Postpone", "Late"])(
    "is not told of an item that is %s",
    (purchaseStatus) => {
      expect(
        entrustedRemaining({
          purchaseStatus,
          quantity: 5,
          limitedPurchasedQuantity: 2,
        }),
      ).toBeNull();
    },
  );
});

describe("the letters of the mark (SHR-DEC-121)", () => {
  it("say that the item is held in trust and how many are left", () => {
    expect(entrustedRemainingText(3)).toBe("託 残り3");
    expect(entrustedRemainingLabel(5, 3)).toBe(
      "受託アイテムです。予定5のうち、残りは3です",
    );
  });

  it("name the button that hands an item over after the answer is recorded (SHR-DEC-124)", () => {
    expect(HANDOFF_GIVE_AFTER_CHECK_LABEL).toBe("記録後誰かに渡す");
  });
});

describe("heldInTrust", () => {
  const handoff = (itemId: string) => ({ itemId }) as HandoffDocument;

  it("holds for the items the account holds in trust", () => {
    const view = { entrusted: [handoff("a"), handoff("b")] };
    expect(heldInTrust(view, "a")).toBe(true);
    expect(heldInTrust(view, "b")).toBe(true);
    expect(heldInTrust(view, "c")).toBe(false);
  });

  it("does not hold while the handoffs of the room are not known", () => {
    expect(heldInTrust(null, "a")).toBe(false);
    expect(heldInTrust(undefined, "a")).toBe(false);
    expect(heldInTrust({ entrusted: [] }, "a")).toBe(false);
  });
});

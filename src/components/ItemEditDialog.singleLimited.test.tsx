// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../types/item";
import { SINGLE_QUANTITY_LIMITED_MESSAGE } from "../utils/purchaseQuantity";
import { ItemEditDialog } from "./ItemEditDialog";

// 2026-12-27（2回目）の監査の7番：数量の入力の画面は、数量1のアイテムを「限数」に
// できない。詳細編集は、できていた（「限数未入力」になり、次のスペースへ進めなくなる）。

const item: ShoppingItem = {
  id: "item-1",
  circle: "サークルA",
  eventDate: "1日目",
  block: "東A",
  number: "01a",
  title: "新刊セット",
  price: 1000,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
};

const renderDialog = (over: Partial<ShoppingItem> = {}) => {
  const onSave = vi.fn();
  render(
    <ItemEditDialog
      item={{ ...item, ...over }}
      onSave={onSave}
      onClose={vi.fn()}
    />,
  );
  return onSave;
};
const chooseLimited = () =>
  fireEvent.change(screen.getByLabelText("購入状態"), {
    target: { value: "LimitedPurchase" },
  });
const pressSave = () =>
  fireEvent.click(screen.getByRole("button", { name: "保存" }));

describe("詳細編集で、数量1のアイテムを「限数」にする", () => {
  it("実購入数が空のままでは、保存せず、数量の入力の画面と同じ文を出す", () => {
    const onSave = renderDialog();
    chooseLimited();
    expect(screen.getByLabelText("購入予定量")).toHaveValue("1");

    pressSave();

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(SINGLE_QUANTITY_LIMITED_MESSAGE)).toBeVisible();
    expect(SINGLE_QUANTITY_LIMITED_MESSAGE).toBe(
      "限数として保存するには、購入予定数を2以上に変更してください。",
    );
  });

  it("購入予定量を2以上へ変えると、保存できる", () => {
    const onSave = renderDialog();
    chooseLimited();
    pressSave();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("購入予定量"), {
      target: { value: "2" },
    });
    pressSave();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toMatchObject({
      purchaseStatus: "LimitedPurchase",
      quantity: 2,
    });
    expect(onSave.mock.calls[0][0]).not.toHaveProperty(
      "limitedPurchasedQuantity",
    );
  });

  it("数量を2以上から1へ減らした「限数」も、保存しない", () => {
    const onSave = renderDialog({
      purchaseStatus: "LimitedPurchase",
      quantity: 3,
    });
    fireEvent.change(screen.getByLabelText("購入予定量"), {
      target: { value: "1" },
    });

    pressSave();

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(SINGLE_QUANTITY_LIMITED_MESSAGE)).toBeVisible();
  });

  it("実購入数へ1を入れた時は、これまでどおり、購入済にするかを尋ねる", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    const onSave = renderDialog();
    chooseLimited();
    fireEvent.change(screen.getByLabelText("実購入数"), {
      target: { value: "1" },
    });

    pressSave();

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseStatus: "Purchased", quantity: 1 }),
      { kind: "unchanged" },
    );
    confirm.mockRestore();
  });

  it("数量2以上の「限数」は、実購入数が空でも保存できる", () => {
    const onSave = renderDialog({ quantity: 2 });
    chooseLimited();

    pressSave();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        purchaseStatus: "LimitedPurchase",
        quantity: 2,
      }),
      { kind: "unchanged" },
    );
  });

  it("既に数量1の「限数」になっているアイテムは、ほかの欄を直して保存できる", () => {
    const onSave = renderDialog({
      purchaseStatus: "LimitedPurchase",
      quantity: 1,
    });
    fireEvent.change(screen.getByLabelText("利用者メモ"), {
      target: { value: "メモだけを直す" },
    });

    pressSave();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        purchaseStatus: "LimitedPurchase",
        quantity: 1,
        remarks: "メモだけを直す",
      }),
      { kind: "unchanged" },
    );
  });
});

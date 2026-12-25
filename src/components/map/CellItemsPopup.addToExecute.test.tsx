// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../../types/item";
import CellItemsPopup from "./CellItemsPopup";

const item: ShoppingItem = {
  id: "existing-item",
  circle: "既存サークル",
  eventDate: "1日目",
  block: "東A",
  number: "01a",
  title: "既存の本",
  price: 500,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
};

const renderPopup = (items: ShoppingItem[] = [item]) => {
  const onAddItem = vi.fn();
  render(
    <CellItemsPopup
      isOpen
      onClose={vi.fn()}
      blockName="東A"
      number={1}
      items={items}
      executeModeItemIds={new Set()}
      onAddToVisitList={vi.fn()}
      onRemoveFromVisitList={vi.fn()}
      onAddItem={onAddItem}
      eventDate="1日目"
    />,
  );
  return { onAddItem };
};

const openAddDialog = () => {
  fireEvent.click(screen.getByRole("button", { name: "新規アイテム追加" }), {
    detail: 0,
  });
  return within(screen.getByRole("dialog", { name: "新規アイテム追加" }));
};

// 仕様（SHR-DEC-260）：地図の popup の追加の dialog の「実行リストへ入れる」。
describe("CellItemsPopup add-to-execute checkbox", () => {
  it("hands the option on only when the checkbox was checked, and unchecks it on every open", () => {
    const { onAddItem } = renderPopup();

    let dialog = openAddDialog();
    let checkbox = dialog.getByRole("checkbox", { name: "実行リストへ入れる" });
    expect(checkbox).toBe(dialog.getByTestId("add-item-to-execute"));
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toBeEnabled();
    fireEvent.change(dialog.getByRole("combobox", { name: "サークル名" }), {
      target: { value: "チェックなし" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "リストに追加" }));
    // チェックが無いときは、これまでと同じで、品目だけを渡す。
    expect(onAddItem).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        circle: "チェックなし",
        purchaseStatus: "None",
      }),
    );

    dialog = openAddDialog();
    checkbox = dialog.getByTestId("add-item-to-execute");
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    fireEvent.change(dialog.getByRole("combobox", { name: "サークル名" }), {
      target: { value: "チェックあり" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "リストに追加" }));
    expect(onAddItem).toHaveBeenCalledTimes(2);
    expect(onAddItem).toHaveBeenLastCalledWith(
      expect.objectContaining({
        circle: "チェックあり",
        block: "東A",
        number: "1",
        eventDate: "1日目",
        purchaseStatus: "None",
      }),
      { addToExecuteList: true },
    );
    expect(onAddItem.mock.calls[1][0]).not.toHaveProperty("addToExecuteList");

    // 前の追加でチェックを付けていても、次に開いたときは外れている。
    dialog = openAddDialog();
    expect(dialog.getByTestId("add-item-to-execute")).not.toBeChecked();
  });

  // 「後回し」「遅参」は、チェックが無くても実行リストへ入る。チェックを付けた表示にして、
  // 変えられなくする。
  it.each(["Postpone", "Late"] as const)(
    "shows the checkbox checked and disabled for %s",
    (purchaseStatus) => {
      const { onAddItem } = renderPopup();
      const dialog = openAddDialog();
      const checkbox = dialog.getByTestId("add-item-to-execute");
      const status = dialog.getByLabelText("購入状態");

      fireEvent.change(status, { target: { value: purchaseStatus } });
      expect(checkbox).toBeChecked();
      expect(checkbox).toBeDisabled();

      // 購入状態を戻すと、利用者が付けていないチェックは外れ、また変えられる。
      fireEvent.change(status, { target: { value: "None" } });
      expect(checkbox).not.toBeChecked();
      expect(checkbox).toBeEnabled();

      fireEvent.change(status, { target: { value: purchaseStatus } });
      fireEvent.change(dialog.getByRole("combobox", { name: "サークル名" }), {
        target: { value: "追加サークル" },
      });
      fireEvent.click(dialog.getByRole("button", { name: "リストに追加" }));
      // 利用者がチェックを付けていないので、これまでと同じで、品目だけを渡す。
      expect(onAddItem).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ purchaseStatus }),
      );
    },
  );
});

// 訪問先は「日・スペース・優先度」で決まる。一覧の「＋」と同じく、同じスペースの優先度を
// 引き継がないと、優先のスペースへ足した品目が、別の訪問先になる。
describe("CellItemsPopup priority of a new item", () => {
  it("gives a new item the priority the items of the cell share", () => {
    const { onAddItem } = renderPopup([
      { ...item, priorityLevel: "highest" },
      { ...item, id: "second", title: "2冊目", priorityLevel: "highest" },
    ]);

    const dialog = openAddDialog();
    fireEvent.change(dialog.getByRole("combobox", { name: "サークル名" }), {
      target: { value: "追加" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "リストに追加" }));

    expect(onAddItem).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ circle: "追加", priorityLevel: "highest" }),
    );
  });

  it("adds no priority when the cell has none, or when its items differ", () => {
    const first = renderPopup();
    let dialog = openAddDialog();
    fireEvent.change(dialog.getByRole("combobox", { name: "サークル名" }), {
      target: { value: "優先なし" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "リストに追加" }));
    expect(first.onAddItem.mock.calls[0][0]).not.toHaveProperty(
      "priorityLevel",
    );
    cleanup();

    const mixed = renderPopup([
      { ...item, priorityLevel: "priority" },
      { ...item, id: "second", title: "2冊目" },
    ]);
    dialog = openAddDialog();
    fireEvent.change(dialog.getByRole("combobox", { name: "サークル名" }), {
      target: { value: "混在" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "リストに追加" }));
    expect(mixed.onAddItem.mock.calls[0][0]).not.toHaveProperty(
      "priorityLevel",
    );
  });
});

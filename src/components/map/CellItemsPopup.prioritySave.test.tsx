// @vitest-environment jsdom

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../../types/item";
import CellItemsPopup from "./CellItemsPopup";

const item: ShoppingItem = {
  id: "priority-item",
  circle: "優先度サークル",
  eventDate: "1日目",
  block: "東A",
  number: "01a",
  title: "新刊セット",
  price: 1_000,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
};

const openEditor = (
  props: Partial<ComponentProps<typeof CellItemsPopup>> = {},
) => {
  vi.useFakeTimers();
  render(
    <CellItemsPopup
      isOpen
      onClose={vi.fn()}
      blockName="東A"
      number={1}
      items={[item]}
      executeModeItemIds={new Set()}
      onAddToVisitList={vi.fn()}
      onRemoveFromVisitList={vi.fn()}
      eventDate="1日目"
      {...props}
    />,
  );
  const itemRow = screen
    .getByText(item.circle)
    .closest<HTMLElement>(".cursor-pointer");
  fireEvent.pointerDown(itemRow!, {
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons: 1,
  });
  act(() => {
    vi.advanceTimersByTime(500);
  });
  fireEvent.click(screen.getByRole("button", { name: /編集/ }), { detail: 0 });
  return screen.getByRole("dialog", { name: "アイテム編集" });
};

describe("CellItemsPopup の編集保存と優先度", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("優先度を変えた保存では、品目の保存に続けてホール順の更新だけを呼ぶ", () => {
    const onUpdateItem = vi.fn();
    const onUpdateItemPriority = vi.fn();
    const onUpdateHallOrderForPriorityChange = vi.fn();
    const dialog = openEditor({
      onUpdateItem,
      onUpdateItemPriority,
      onUpdateHallOrderForPriorityChange,
    });

    fireEvent.change(within(dialog).getByLabelText("優先度"), {
      target: { value: "highest" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(onUpdateItem).toHaveBeenCalledTimes(1);
    expect(onUpdateItem.mock.calls[0][0]).toMatchObject({
      id: item.id,
      priorityLevel: "highest",
    });
    expect(onUpdateHallOrderForPriorityChange).toHaveBeenCalledTimes(1);
    expect(onUpdateHallOrderForPriorityChange).toHaveBeenCalledWith(
      item.id,
      "highest",
      "none",
    );
    // 優先度だけを別に保存する経路は使わない（保存が2回になるため）。
    expect(onUpdateItemPriority).not.toHaveBeenCalled();
    expect(onUpdateItem.mock.invocationCallOrder[0]).toBeLessThan(
      onUpdateHallOrderForPriorityChange.mock.invocationCallOrder[0],
    );
  });

  it("優先度を変えない保存では、ホール順の更新を呼ばない", () => {
    const onUpdateItem = vi.fn();
    const onUpdateItemPriority = vi.fn();
    const onUpdateHallOrderForPriorityChange = vi.fn();
    const dialog = openEditor({
      onUpdateItem,
      onUpdateItemPriority,
      onUpdateHallOrderForPriorityChange,
    });

    fireEvent.change(within(dialog).getByLabelText("利用者メモ"), {
      target: { value: "メモ" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(onUpdateItem).toHaveBeenCalledTimes(1);
    expect(onUpdateHallOrderForPriorityChange).not.toHaveBeenCalled();
    expect(onUpdateItemPriority).not.toHaveBeenCalled();
  });

  it("ホール順の更新が渡されていないときは、従来の優先度の保存を呼ぶ", () => {
    const onUpdateItem = vi.fn();
    const onUpdateItemPriority = vi.fn();
    const dialog = openEditor({ onUpdateItem, onUpdateItemPriority });

    fireEvent.change(within(dialog).getByLabelText("優先度"), {
      target: { value: "priority" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(onUpdateItem).toHaveBeenCalledTimes(1);
    expect(onUpdateItemPriority).toHaveBeenCalledWith(item.id, "priority");
  });
});

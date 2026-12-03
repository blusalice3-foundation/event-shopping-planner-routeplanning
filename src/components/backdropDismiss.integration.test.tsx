import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../types/item";
import { ItemEditDialog } from "./ItemEditDialog";
import ShoppingList from "./ShoppingList";
import CellItemsPopup from "./map/CellItemsPopup";

// 軽微な指摘 M20：入力画面の暗い部分（枠の外）で閉じる操作。
// 枠の中で押し始めて枠の外で離す（文字をなぞって選択する）操作では閉じない。
// 暗い部分で押して離したときだけ閉じ、変更があるときは確認する。

const CONFIRM_MESSAGE =
  "入力した内容は保存されていません。破棄して閉じますか？";

const pointerInit = {
  pointerId: 1,
  pointerType: "mouse",
  isPrimary: true,
  button: 0,
};

// 枠の中（start）で押し始め、end で離したときに、ブラウザが送るイベントの並び。
// click は、押した要素と離した要素の両方を含む一番内側の要素（ここでは暗い部分）へ送られる。
const pressAndRelease = (
  start: Element,
  end: Element,
  clickTarget: Element = end,
) => {
  fireEvent.pointerDown(start, { ...pointerInit, buttons: 1 });
  fireEvent.mouseDown(start, { button: 0, buttons: 1 });
  fireEvent.pointerUp(end, { ...pointerInit, buttons: 0 });
  fireEvent.mouseUp(end, { button: 0, buttons: 0 });
  fireEvent.click(clickTarget, { button: 0, detail: 1 });
};

const getBackdrop = (dialog: HTMLElement) => {
  const backdrop = dialog.parentElement;
  expect(backdrop).not.toBeNull();
  expect(backdrop).toHaveClass("fixed", "inset-0");
  return backdrop!;
};

const baseItem: ShoppingItem = {
  id: "item-1",
  circle: "サークルA",
  eventDate: "1日目",
  block: "東A",
  number: "01a",
  title: "新刊セット",
  price: 1000,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "備考の文字",
  url: "https://example.com",
};

type Screen = {
  name: string;
  dialogName: string;
  open: () => { onClose: () => void; onSave: () => void };
  // 入力欄（文字をなぞって選択する対象）
  field: (dialog: HTMLElement) => HTMLElement;
  // 入力を変える操作
  edit: (dialog: HTMLElement) => void;
  // 入力が残っていることの確認
  expectEdited: (dialog: HTMLElement) => void;
  isClosed: (handles: { onClose: () => void }) => boolean;
};

const renderItemEditDialog = () => {
  const onClose = vi.fn();
  const onSave = vi.fn();
  const view = render(
    <ItemEditDialog item={baseItem} onSave={onSave} onClose={onClose} />,
  );
  return { onClose, onSave, view };
};

const renderShoppingList = () => {
  const onAddItem = vi.fn();
  render(
    <ShoppingList
      items={[baseItem]}
      currentDay="1日目"
      rangeScopeId="イベント:1日目"
      onUpdateItem={vi.fn()}
      onMoveItem={vi.fn()}
      onEditRequest={vi.fn()}
      onDeleteRequest={vi.fn()}
      selectedItemIds={new Set<string>()}
      onSelectItem={vi.fn()}
      showSpaceGroups
      skipLimitedPurchaseForSingleQuantity
      forceFullListRenderer
      columnType="execute"
      viewMode="execute"
      layoutMode="pc"
      onAddItem={onAddItem}
    />,
  );
  fireEvent.click(
    screen.getAllByRole("button", {
      name: "このスペースにアイテムを追加",
    })[0],
  );
  return { onClose: vi.fn(), onSave: onAddItem };
};

const renderCellItemsPopup = () => {
  const onClose = vi.fn();
  const onUpdateItem = vi.fn();
  const onAddItem = vi.fn();
  render(
    <CellItemsPopup
      isOpen
      onClose={onClose}
      blockName="東A"
      number={1}
      items={[baseItem]}
      executeModeItemIds={new Set()}
      onAddToVisitList={vi.fn()}
      onRemoveFromVisitList={vi.fn()}
      eventDate="1日目"
      onUpdateItem={onUpdateItem}
      onUpdateItemPriority={vi.fn()}
      onAddItem={onAddItem}
    />,
  );
  return { onClose, onUpdateItem, onAddItem };
};

const openCellEditDialog = () => {
  vi.useFakeTimers();
  const handles = renderCellItemsPopup();
  const itemRow = screen
    .getByText(baseItem.circle)
    .closest<HTMLElement>(".cursor-pointer");
  expect(itemRow).not.toBeNull();
  fireEvent.pointerDown(itemRow!, { ...pointerInit, buttons: 1 });
  act(() => {
    vi.advanceTimersByTime(500);
  });
  vi.useRealTimers();
  fireEvent.click(screen.getByRole("button", { name: /編集/ }), {
    detail: 0,
  });
  return { onClose: handles.onClose, onSave: handles.onUpdateItem };
};

const openCellAddDialog = () => {
  const handles = renderCellItemsPopup();
  fireEvent.click(screen.getByRole("button", { name: "新規アイテム追加" }), {
    detail: 0,
  });
  return { onClose: handles.onClose, onSave: handles.onAddItem };
};

const screens: Screen[] = [
  {
    name: "① 品目の「アイテム編集」",
    dialogName: "アイテム編集",
    open: renderItemEditDialog,
    field: (dialog) => within(dialog).getByLabelText("利用者メモ"),
    edit: (dialog) =>
      fireEvent.change(within(dialog).getByLabelText("利用者メモ"), {
        target: { value: "書き換えたメモ1" },
      }),
    expectEdited: (dialog) =>
      expect(within(dialog).getByLabelText("利用者メモ")).toHaveValue(
        "書き換えたメモ1",
      ),
    isClosed: ({ onClose }) => vi.mocked(onClose).mock.calls.length > 0,
  },
  {
    name: "② スペースの「＋」の「新規アイテム追加」",
    dialogName: "新規アイテム追加",
    open: renderShoppingList,
    field: (dialog) => within(dialog).getByLabelText("利用者メモ"),
    edit: (dialog) =>
      fireEvent.change(within(dialog).getByLabelText("利用者メモ"), {
        target: { value: "入力したメモ2" },
      }),
    expectEdited: (dialog) =>
      expect(within(dialog).getByLabelText("利用者メモ")).toHaveValue(
        "入力したメモ2",
      ),
    isClosed: () =>
      screen.queryByRole("dialog", { name: "新規アイテム追加" }) === null,
  },
  {
    name: "③ マップのセルの「アイテム編集」",
    dialogName: "アイテム編集",
    open: openCellEditDialog,
    field: (dialog) => within(dialog).getByLabelText("利用者メモ"),
    edit: (dialog) =>
      fireEvent.change(within(dialog).getByLabelText("利用者メモ"), {
        target: { value: "書き換えたメモ" },
      }),
    expectEdited: (dialog) =>
      expect(within(dialog).getByLabelText("利用者メモ")).toHaveValue(
        "書き換えたメモ",
      ),
    isClosed: () =>
      screen.queryByRole("dialog", { name: "アイテム編集" }) === null,
  },
  {
    name: "④ マップのセルの「新規アイテム追加」",
    dialogName: "新規アイテム追加",
    open: openCellAddDialog,
    field: (dialog) => within(dialog).getByLabelText("利用者メモ"),
    edit: (dialog) =>
      fireEvent.change(within(dialog).getByLabelText("利用者メモ"), {
        target: { value: "入力したメモ" },
      }),
    expectEdited: (dialog) =>
      expect(within(dialog).getByLabelText("利用者メモ")).toHaveValue(
        "入力したメモ",
      ),
    isClosed: () =>
      screen.queryByRole("dialog", { name: "新規アイテム追加" }) === null,
  },
];

describe("input dialog backdrop dismissal (M20)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe.each(screens)("$name", (target) => {
    const openDialog = () => {
      const handles = target.open();
      const dialog = screen.getByRole("dialog", { name: target.dialogName });
      return { handles, dialog, backdrop: getBackdrop(dialog) };
    };

    it("stays open with the input when a text selection ends on the backdrop", () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
      const { handles, dialog, backdrop } = openDialog();
      target.edit(dialog);

      pressAndRelease(target.field(dialog), backdrop);

      expect(target.isClosed(handles)).toBe(false);
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(
        screen.getByRole("dialog", { name: target.dialogName }),
      ).toBeInTheDocument();
      target.expectEdited(dialog);
      expect(handles.onSave).not.toHaveBeenCalled();
    });

    it("stays open when a press on the backdrop ends inside the dialog", () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
      const { handles, dialog, backdrop } = openDialog();

      pressAndRelease(backdrop, target.field(dialog), backdrop);

      expect(target.isClosed(handles)).toBe(false);
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("closes without a confirmation when nothing was changed", () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
      const { handles, backdrop } = openDialog();

      pressAndRelease(backdrop, backdrop);

      expect(confirmSpy).not.toHaveBeenCalled();
      expect(target.isClosed(handles)).toBe(true);
      expect(handles.onSave).not.toHaveBeenCalled();
    });

    it("asks before discarding changes and keeps the input on cancel", () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
      const { handles, dialog, backdrop } = openDialog();
      target.edit(dialog);

      pressAndRelease(backdrop, backdrop);

      expect(confirmSpy).toHaveBeenCalledExactlyOnceWith(CONFIRM_MESSAGE);
      expect(target.isClosed(handles)).toBe(false);
      target.expectEdited(
        screen.getByRole("dialog", { name: target.dialogName }),
      );
      expect(handles.onSave).not.toHaveBeenCalled();
    });

    it("closes without saving when the discard is confirmed", () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
      const { handles, dialog, backdrop } = openDialog();
      target.edit(dialog);

      pressAndRelease(backdrop, backdrop);

      expect(confirmSpy).toHaveBeenCalledExactlyOnceWith(CONFIRM_MESSAGE);
      expect(target.isClosed(handles)).toBe(true);
      expect(handles.onSave).not.toHaveBeenCalled();
    });

    it("closes with the cancel button and Escape without a confirmation even after changes", () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
      const first = openDialog();
      target.edit(first.dialog);
      fireEvent.click(
        within(first.dialog).getByRole("button", { name: "キャンセル" }),
      );
      expect(target.isClosed(first.handles)).toBe(true);
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("closes with Escape without a confirmation even after changes", () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
      const { handles, dialog } = openDialog();
      target.edit(dialog);
      fireEvent.keyDown(target.field(dialog), { key: "Escape" });
      expect(target.isClosed(handles)).toBe(true);
      expect(confirmSpy).not.toHaveBeenCalled();
    });
  });

  it("③ treats a value changed back to the original as unchanged", () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    openCellEditDialog();
    const dialog = screen.getByRole("dialog", { name: "アイテム編集" });
    const priority = within(dialog).getByLabelText("優先度");
    const url = within(dialog).getByLabelText("URL");
    fireEvent.change(priority, { target: { value: "priority" } });
    fireEvent.change(priority, { target: { value: "none" } });
    fireEvent.change(url, { target: { value: "" } });
    fireEvent.change(url, { target: { value: "https://example.com" } });

    pressAndRelease(getBackdrop(dialog), getBackdrop(dialog));

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("dialog", { name: "アイテム編集" }),
    ).not.toBeInTheDocument();
  });

  it("① does not close from the backdrop while saving", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const onClose = vi.fn();
    let resolveSave: () => void = () => {};
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    render(
      <ItemEditDialog item={baseItem} onSave={onSave} onClose={onClose} />,
    );
    const dialog = screen.getByRole("dialog", { name: "アイテム編集" });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(onSave).toHaveBeenCalledTimes(1);

    pressAndRelease(getBackdrop(dialog), getBackdrop(dialog));

    expect(onClose).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    await act(async () => {
      resolveSave();
    });
  });
});

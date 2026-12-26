import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ItemEntryScope } from "../../../app/ports/ItemEntryRulesPort";
import { ItemEntryRulesContext } from "../../../app/state/itemEntryRules";
import ImportScreen from "../../../components/ImportScreen";
import { ItemEditDialog } from "../../../components/ItemEditDialog";
import LimitedPurchaseDialog from "../../../components/LimitedPurchaseDialog";
import ShoppingItemCard from "../../../components/ShoppingItemCard";
import type { ShoppingItem } from "../../../types/item";
import {
  MEMBER_ADD_REASON,
  MEMBER_CONTENT_REASON,
} from "../domain/itemChangeGuard";
import {
  SHARED_PRICE_LIMIT_REASON,
  sharedItemEntryRules,
  sharedTextLimitReason,
} from "../domain/itemEntryRules";
import { SHARING_LIMITS } from "../domain/shareability";
import type { SharingRole } from "../types";

const item: ShoppingItem = {
  id: "item-1",
  circle: "サークル",
  title: "新刊",
  eventDate: "1日目",
  block: "A",
  number: "01",
  price: 500,
  quantity: 2,
  remarks: "",
  purchaseStatus: "None",
};

const scopeFor = (role: SharingRole | null): ItemEntryScope => ({
  rules: sharedItemEntryRules(role),
  refuse: vi.fn(),
});

const renderIn = (scope: ItemEntryScope | null, ui: ReactElement) =>
  render(
    <ItemEntryRulesContext.Provider value={scope}>
      {ui}
    </ItemEntryRulesContext.Provider>,
  );

const card = (onUpdate = vi.fn()) => (
  <ShoppingItemCard
    item={item}
    onUpdate={onUpdate}
    isStriped={false}
    onEditRequest={vi.fn()}
    onDeleteRequest={vi.fn()}
    isSelected={false}
    onSelectItem={vi.fn()}
    layoutMode="pc"
    viewMode="execute"
    skipLimitedPurchaseForSingleQuantity={false}
  />
);

describe("a row of the list in a shared event (SHR-DATA-008, SHR-DATA-010)", () => {
  it("keeps the quantity control as it is without rules", () => {
    renderIn(null, card());
    expect(
      screen.getByRole("combobox", { name: "購入予定数量" }),
    ).toBeEnabled();
    expect(screen.queryByTestId("quantity-locked")).toBeNull();
  });

  it("keeps the quantity control for the host", () => {
    renderIn(scopeFor("host"), card());
    expect(
      screen.getByRole("combobox", { name: "購入予定数量" }),
    ).toBeEnabled();
  });

  it("shows a member the quantity without a control and gives the reason", () => {
    const scope = scopeFor("member");
    const onUpdate = vi.fn();
    renderIn(scope, card(onUpdate));
    expect(screen.queryByRole("combobox", { name: "購入予定数量" })).toBeNull();
    const locked = screen.getByTestId("quantity-locked");
    // It can be pressed (to read the reason), so it is not marked disabled.
    expect(locked).toBeEnabled();
    expect(locked).not.toHaveAttribute("aria-disabled");
    expect(locked).toHaveAccessibleName(
      "購入予定数量 2（この端末では変更できません）",
    );
    fireEvent.click(locked);
    expect(scope.refuse).toHaveBeenCalledWith(MEMBER_CONTENT_REASON);
    expect(onUpdate).not.toHaveBeenCalled();
    // The purchase record stays open to a member.
    expect(screen.getByRole("combobox", { name: "購入金額" })).toBeEnabled();
  });

  it("refuses a memo over the limit where it is typed", () => {
    const scope = scopeFor("member");
    const onUpdate = vi.fn();
    renderIn(scope, card(onUpdate));
    const memo = screen.getByRole("textbox", { name: "利用者メモ" });
    fireEvent.change(memo, {
      target: { value: "あ".repeat(SHARING_LIMITS.remarks + 1) },
    });
    expect(scope.refuse).toHaveBeenCalledWith(sharedTextLimitReason("remarks"));
    expect(onUpdate).not.toHaveBeenCalled();
    expect(memo).toHaveValue("");

    fireEvent.change(memo, {
      target: { value: "あ".repeat(SHARING_LIMITS.remarks) },
    });
    expect(scope.refuse).toHaveBeenCalledTimes(1);
    expect(memo).toHaveValue("あ".repeat(SHARING_LIMITS.remarks));
  });
});

describe("the edit dialog in a shared event", () => {
  const dialog = (
    <ItemEditDialog
      item={item}
      onSave={vi.fn()}
      onClose={vi.fn()}
      onPriorityChange={vi.fn()}
    />
  );

  it("has no note and no locked field without rules", () => {
    renderIn(null, dialog);
    expect(screen.queryByTestId("item-content-lock-note")).toBeNull();
    expect(screen.getByLabelText(/サークル名/)).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "数量" })).toBeEnabled();
  });

  it("locks the content for a member and leaves the purchase record open", () => {
    renderIn(scopeFor("member"), dialog);
    expect(screen.getByTestId("item-content-lock-note")).toHaveTextContent(
      MEMBER_CONTENT_REASON,
    );
    // The circle field offers suggestions, so it is found by its label.
    expect(screen.getByLabelText(/サークル名/)).toBeDisabled();
    for (const name of ["タイトル", "参加日", "ブロック", "ナンバー"])
      expect(screen.getByRole("textbox", { name })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "数量" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "優先度" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "購入金額" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "購入状態" })).toBeEnabled();
    expect(screen.getByRole("textbox", { name: "利用者メモ" })).toBeEnabled();
  });

  it("refuses the host's entry over a limit and shows why", () => {
    renderIn(scopeFor("host"), dialog);
    expect(screen.queryByTestId("item-content-lock-note")).toBeNull();
    const circle = screen.getByLabelText(/サークル名/);
    fireEvent.change(circle, {
      target: { value: "あ".repeat(SHARING_LIMITS.circle + 1) },
    });
    expect(circle).toHaveValue("サークル");
    expect(screen.getByTestId("item-entry-limit-notice")).toHaveTextContent(
      sharedTextLimitReason("circle"),
    );

    // The next entry that is taken clears the notice.
    fireEvent.change(circle, { target: { value: "別のサークル" } });
    expect(circle).toHaveValue("別のサークル");
    expect(screen.queryByTestId("item-entry-limit-notice")).toBeNull();

    const price = screen.getByRole("textbox", { name: "購入金額" });
    fireEvent.change(price, {
      target: { value: String(SHARING_LIMITS.priceMax + 1) },
    });
    expect(price).toHaveValue("500");
    expect(screen.getByRole("alert")).toHaveTextContent(
      SHARED_PRICE_LIMIT_REASON,
    );
  });
});

describe("the limited purchase dialog in a shared event", () => {
  const dialog = (
    <LimitedPurchaseDialog
      isOpen
      initialPlanned={3}
      onSubmit={vi.fn()}
      onCancel={vi.fn()}
    />
  );

  it("lets the host change the planned quantity", () => {
    renderIn(scopeFor("host"), dialog);
    const planned = screen.getByRole("textbox", { name: "購入予定量" });
    fireEvent.change(planned, { target: { value: "4" } });
    expect(planned).toHaveValue("4");
    fireEvent.change(planned, { target: { value: "1000" } });
    expect(planned).toHaveValue("4");
    expect(screen.getByTestId("item-entry-limit-notice")).toBeInTheDocument();
  });

  it("keeps the planned quantity from a member and says why", () => {
    renderIn(scopeFor("member"), dialog);
    const view = within(screen.getByRole("dialog"));
    const planned = view.getByRole("textbox", { name: "購入予定量" });
    expect(planned).toHaveAttribute("readonly");
    fireEvent.change(planned, { target: { value: "4" } });
    expect(planned).toHaveValue("3");
    expect(view.getByTestId("item-content-lock-note")).toHaveTextContent(
      MEMBER_CONTENT_REASON,
    );
    // The purchased quantity is part of the purchase record.
    const actual = view.getByRole("textbox", { name: "実購入数" });
    fireEvent.change(actual, { target: { value: "1" } });
    expect(actual).toHaveValue("1");
  });

  // 監査 3番（2026-12-25）：共有のroomは、買った数の無い限数を受け付けない。
  // 「この商品を後で入力」は、押しても保存できないので、共有中は出さない。
  describe("この商品を後で入力", () => {
    const offering = (
      <LimitedPurchaseDialog
        isOpen
        initialPlanned={3}
        showDeferButton
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    const defer = () =>
      screen.queryByRole("button", { name: "この商品を後で入力" });

    it("is offered in an event that is not shared", () => {
      renderIn(null, offering);
      expect(defer()).toBeInTheDocument();
    });

    it.each(["host", "member", null] as const)(
      "is not offered in a shared event (role: %s), and the number can still be saved",
      (role) => {
        const onSubmit = vi.fn();
        renderIn(
          scopeFor(role),
          <LimitedPurchaseDialog
            isOpen
            initialPlanned={3}
            showDeferButton
            onSubmit={onSubmit}
            onCancel={vi.fn()}
          />,
        );
        expect(defer()).toBeNull();
        const view = within(screen.getByRole("dialog"));
        fireEvent.change(view.getByRole("textbox", { name: "実購入数" }), {
          target: { value: "1" },
        });
        fireEvent.click(view.getByRole("button", { name: "保存" }));
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit.mock.calls[0]![0]).toMatchObject({
          kind: "limited",
          actual: 1,
          planned: 3,
        });
      },
    );
  });
});

describe("the add screen in a shared event", () => {
  const addScreen = (
    <ImportScreen
      onBulkAdd={vi.fn()}
      activeEventName="共有イベント"
      itemToEdit={null}
      onUpdateItem={vi.fn()}
      onDoneEditing={vi.fn()}
    />
  );

  it("shows the form without rules and to the host", () => {
    const first = renderIn(null, addScreen);
    expect(
      screen.getByRole("button", { name: "リストに追加" }),
    ).toBeInTheDocument();
    first.unmount();
    renderIn(scopeFor("host"), addScreen);
    expect(
      screen.getByRole("button", { name: "リストに追加" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("item-add-blocked-note")).toBeNull();
  });

  it("shows a member the reason instead of the form", () => {
    renderIn(scopeFor("member"), addScreen);
    expect(screen.getByTestId("item-add-blocked-note")).toHaveTextContent(
      MEMBER_ADD_REASON,
    );
    expect(screen.queryByRole("button", { name: "リストに追加" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("refuses the host's entry over a limit in the form", () => {
    renderIn(scopeFor("host"), addScreen);
    const title = screen.getByRole("textbox", { name: "タイトル" });
    fireEvent.change(title, {
      target: { value: "あ".repeat(SHARING_LIMITS.title + 1) },
    });
    expect(title).toHaveValue("");
    expect(screen.getByTestId("item-entry-limit-notice")).toHaveTextContent(
      sharedTextLimitReason("title"),
    );
  });
});

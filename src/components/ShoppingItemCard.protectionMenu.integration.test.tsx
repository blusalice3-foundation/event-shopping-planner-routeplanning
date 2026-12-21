import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShoppingItemCard from "./ShoppingItemCard";
import type { ShoppingItem } from "../types/item";

// 機能間の不整合の調査（2026-12-01）17番：
// スマートフォンレイアウトでも、長押しメニューから保護設定を確認・変更できる。
const item: ShoppingItem = {
  id: "protection-menu",
  circle: "サークル",
  title: "保護の確認",
  eventDate: "1日目",
  block: "A",
  number: "01",
  price: 100,
  quantity: 1,
  remarks: "",
  purchaseStatus: "None",
};

type Props = ComponentProps<typeof ShoppingItemCard>;

const props = (overrides: Partial<Props> = {}): Props => ({
  item,
  onUpdate: vi.fn(),
  isStriped: false,
  onEditRequest: vi.fn(),
  onDeleteRequest: vi.fn(),
  isSelected: false,
  onSelectItem: vi.fn(),
  layoutMode: "smartphone",
  viewMode: "execute",
  skipLimitedPurchaseForSingleQuantity: false,
  ...overrides,
});

const longPress = () => {
  fireEvent.pointerDown(screen.getByText("保護の確認"));
  act(() => {
    vi.advanceTimersByTime(500);
  });
};

/** PCレイアウト：カードの枠そのものを長押しする（題名などは、長押しの対象から外してある）。 */
const longPressCard = (container: HTMLElement) => {
  fireEvent.pointerDown(container.querySelector("div.rounded-lg")!);
  act(() => {
    vi.advanceTimersByTime(500);
  });
};

const protectionItem = () =>
  screen.queryByRole("button", { name: /^保護設定：/ });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("スマートフォンレイアウトの長押しメニューの保護設定", () => {
  it.each(["edit", "execute", "focus"] as const)(
    "PCレイアウトと同じ順で切り替わる（%s）",
    (viewMode) => {
      vi.useFakeTimers();
      const current = props({ viewMode });
      const { rerender } = render(<ShoppingItemCard {...current} />);
      expect(protectionItem()).not.toBeInTheDocument();
      longPress();
      expect(screen.getByRole("button", { name: "編集" })).toBeVisible();
      expect(screen.getByRole("button", { name: "削除" })).toBeVisible();
      expect(protectionItem()).toHaveTextContent("保護設定：保護なし");

      const expected = [
        ["full", "完全保護"],
        ["deletable", "削除のみ許可"],
        ["none", "保護なし"],
      ] as const;
      let shown: ShoppingItem = item;
      for (const [level, label] of expected) {
        fireEvent.click(protectionItem()!);
        expect(current.onUpdate).toHaveBeenLastCalledWith(
          expect.objectContaining({ id: item.id, protectionLevel: level }),
        );
        shown = { ...shown, protectionLevel: level };
        rerender(<ShoppingItemCard {...current} item={shown} />);
        // 切り替えた後の設定が見えるよう、メニューは開いたまま。
        expect(protectionItem()).toHaveTextContent(`保護設定：${label}`);
      }
      expect(current.onUpdate).toHaveBeenCalledTimes(3);
      expect(current.onEditRequest).not.toHaveBeenCalled();
      expect(current.onDeleteRequest).not.toHaveBeenCalled();
    },
  );

  it("アプリで追加した品目は完全保護として表示する", () => {
    vi.useFakeTimers();
    render(
      <ShoppingItemCard {...props({ item: { ...item, source: "app" } })} />,
    );
    longPress();
    expect(protectionItem()).toHaveTextContent("保護設定：完全保護");
  });

  it("内容確認中（読み取り専用）は切り替わらない", () => {
    vi.useFakeTimers();
    const current = props({ readOnly: true });
    render(<ShoppingItemCard {...current} />);
    longPress();
    expect(protectionItem()).not.toBeInTheDocument();
    expect(current.onUpdate).not.toHaveBeenCalled();
  });

  it("メニューを開いた後に内容確認中になると、項目は消えて切り替わらない", () => {
    vi.useFakeTimers();
    const current = props();
    const { rerender } = render(<ShoppingItemCard {...current} />);
    longPress();
    expect(protectionItem()).toBeEnabled();
    rerender(<ShoppingItemCard {...current} readOnly />);
    expect(protectionItem()).not.toBeInTheDocument();
    expect(current.onUpdate).not.toHaveBeenCalled();
  });

  it("メニューはカードの外（document.body）に描画し、中を押しても閉じず、外を押すと閉じる", () => {
    vi.useFakeTimers();
    const current = props();
    const { container } = render(<ShoppingItemCard {...current} />);
    longPress();
    const menu = document.querySelector<HTMLElement>(
      '[data-shopping-item-context-menu="protection-menu"]',
    );
    expect(menu).not.toBeNull();
    // カードは overflow-hidden のため、メニューをカードの中に置かない。
    expect(container.contains(menu)).toBe(false);
    expect(menu!.parentElement?.parentElement).toBe(document.body);
    // 画面中央に出るため、ヘッダーにどの品目のメニューかを出す。
    const header = menu!.querySelector<HTMLElement>(
      "[data-shopping-item-context-menu-header]",
    );
    expect(header).toHaveTextContent("A-01 サークル");
    expect(header).toHaveTextContent("保護の確認");

    // 実際の操作と同じく mousedown → click の順で送る。
    fireEvent.mouseDown(protectionItem()!);
    fireEvent.click(protectionItem()!);
    expect(current.onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: item.id, protectionLevel: "full" }),
    );
    expect(protectionItem()).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole("button", { name: "編集" }));
    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    expect(current.onEditRequest).toHaveBeenCalledWith(
      expect.objectContaining({ id: item.id, protectionLevel: "full" }),
    );
    expect(protectionItem()).not.toBeInTheDocument();

    longPress();
    expect(protectionItem()).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(protectionItem()).not.toBeInTheDocument();
  });

  // 共有の決定 SHR-DEC-088（2026-12-18）：PCレイアウトの長押しメニューも、カードの外の
  // 画面中央に出す（以前はカードの中に縦に並べていた）。保護設定は、行の切替で変える。
  it.each(["edit", "execute"] as const)(
    "PCレイアウトでも、メニューはカードの外（document.body）に描画し、編集と削除を出す（%s）",
    (viewMode) => {
      vi.useFakeTimers();
      const current = props({ layoutMode: "pc", viewMode });
      const { container } = render(<ShoppingItemCard {...current} />);
      expect(
        screen.queryByRole("button", { name: "編集" }),
      ).not.toBeInTheDocument();
      longPressCard(container);
      const menu = document.querySelector<HTMLElement>(
        '[data-shopping-item-context-menu="protection-menu"]',
      );
      expect(menu).not.toBeNull();
      expect(container.contains(menu)).toBe(false);
      expect(menu!.parentElement?.parentElement).toBe(document.body);
      const header = menu!.querySelector<HTMLElement>(
        "[data-shopping-item-context-menu-header]",
      );
      expect(header).toHaveTextContent("A-01 サークル");
      expect(header).toHaveTextContent("保護の確認");
      // メニューの中は「編集」「削除」だけ（共有していないときは「メンバーへ渡す」は出ない）。
      expect(
        [...menu!.querySelectorAll("button")].map(
          (button) => button.textContent,
        ),
      ).toEqual(["編集", "削除"]);

      // 中を押しても閉じず、押した項目が働く。外を押すと閉じる。
      fireEvent.mouseDown(screen.getByRole("button", { name: "削除" }));
      fireEvent.click(screen.getByRole("button", { name: "削除" }));
      expect(current.onDeleteRequest).toHaveBeenCalledWith(
        expect.objectContaining({ id: item.id }),
      );
      expect(
        screen.queryByRole("button", { name: "削除" }),
      ).not.toBeInTheDocument();

      longPressCard(container);
      fireEvent.mouseDown(screen.getByRole("button", { name: "編集" }));
      fireEvent.click(screen.getByRole("button", { name: "編集" }));
      expect(current.onEditRequest).toHaveBeenCalledWith(
        expect.objectContaining({ id: item.id }),
      );

      longPressCard(container);
      expect(screen.getByRole("button", { name: "編集" })).toBeVisible();
      fireEvent.mouseDown(document.body);
      expect(
        screen.queryByRole("button", { name: "編集" }),
      ).not.toBeInTheDocument();
    },
  );

  it("PCレイアウトでは、内容確認中（読み取り専用）はメニューを出さない", () => {
    vi.useFakeTimers();
    const { container } = render(
      <ShoppingItemCard {...props({ layoutMode: "pc", readOnly: true })} />,
    );
    longPressCard(container);
    expect(
      document.querySelector("[data-shopping-item-context-menu]"),
    ).toBeNull();
  });

  it("カードの上には保護設定の印を出さない（D4）", () => {
    render(<ShoppingItemCard {...props()} />);
    for (const label of ["完全保護", "削除のみ許可", "保護なし"])
      expect(
        screen.queryByRole("button", { name: label }),
      ).not.toBeInTheDocument();
    expect(screen.queryByText(/[🔐🔒🔓]/u)).not.toBeInTheDocument();
  });
});

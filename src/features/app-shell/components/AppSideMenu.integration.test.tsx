import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  disabledSharingAvailability,
  enabledSharingAvailability,
  incompleteSharingAvailability,
} from "../../../test/sharingFixtures";
import AppSideMenu, {
  type AppSideMenuMapTools,
  type AppSideMenuProps,
} from "./AppSideMenu";

const mapTools = (
  overrides: Partial<AppSideMenuMapTools> = {},
): AppSideMenuMapTools => ({
  mapName: "1日目マップ",
  blockCount: 115,
  onOpenVisitList: vi.fn(),
  onOpenBlockDefinition: vi.fn(),
  onOpenHallDefinition: vi.fn(),
  onOpenHallOrder: vi.fn(),
  onImportMap: vi.fn(),
  ...overrides,
});

const renderMenu = (overrides: Partial<AppSideMenuProps> = {}) => {
  const props: AppSideMenuProps = {
    open: true,
    layoutMode: "smartphone",
    activeEventName: "イベントA",
    isEventListScreen: false,
    events: [{ name: "イベントA", itemCount: 3, dayCount: 1 }],
    showSimpleHallDefinition: false,
    showHallOrder: false,
    onClose: vi.fn(),
    onShowEventList: vi.fn(),
    onSelectEvent: vi.fn(),
    onOpenSimpleHallDefinition: vi.fn(),
    onOpenHallOrder: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides,
  };
  render(<AppSideMenu {...props} />);
  return props;
};

// イベントの行の数は「N日・N件」と書く（SHR-DEC-120）。
describe("AppSideMenu のイベントの行", () => {
  it("日数とアイテムの数を「N日・N件」で出す", () => {
    renderMenu({
      events: [{ name: "イベントA", itemCount: 120, dayCount: 3 }],
    });
    const row = screen.getByRole("button", { name: /イベントA/ });
    expect(within(row).getByText("3日・120件")).toBeInTheDocument();
    expect(within(row).queryByText(/アイテム/)).toBeNull();
  });
});

describe("AppSideMenu のマップ項目", () => {
  it("マップの操作が渡されないときは「このマップ」を出さない", () => {
    renderMenu();
    expect(screen.queryByRole("group", { name: "このマップ" })).toBeNull();
    expect(screen.queryByRole("button", { name: "ブロック定義" })).toBeNull();
  });

  it("マップ名・ブロック数と5つの操作を出し、押すとメニューを閉じて実行する", () => {
    const tools = mapTools();
    const props = renderMenu({ mapTools: tools });
    const group = screen.getByRole("group", { name: "このマップ" });
    expect(within(group).getByText("1日目マップ")).toBeInTheDocument();
    expect(within(group).getByText("115件")).toBeInTheDocument();

    const cases: [string, () => void][] = [
      ["訪問リスト", tools.onOpenVisitList],
      ["ブロック定義", tools.onOpenBlockDefinition],
      ["ホール定義", tools.onOpenHallDefinition],
      ["ホール間移動順序", tools.onOpenHallOrder as () => void],
      ["マップデータ取り込み", tools.onImportMap],
    ];
    cases.forEach(([name, handler], index) => {
      fireEvent.click(within(group).getByRole("button", { name }));
      expect(handler).toHaveBeenCalledTimes(1);
      expect(props.onClose).toHaveBeenCalledTimes(index + 1);
    });
  });

  it("ホールが無いマップでは「ホール間移動順序」を出さない", () => {
    renderMenu({ mapTools: mapTools({ onOpenHallOrder: null }) });
    const group = screen.getByRole("group", { name: "このマップ" });
    expect(
      within(group).queryByRole("button", { name: "ホール間移動順序" }),
    ).toBeNull();
    expect(
      within(group).getByRole("button", { name: "ホール定義" }),
    ).toBeInTheDocument();
  });
});

// 共有の入口は、機能フラグが明示的にONで、接続設定が揃っている版だけに出す（SHR-FLG-001）。
describe("AppSideMenu の共有の入口", () => {
  it("共有の入口が渡されないときは「共有」を出さない", () => {
    renderMenu();
    expect(screen.queryByRole("button", { name: "共有" })).toBeNull();
  });

  it.each([
    ["フラグがOFF", disabledSharingAvailability],
    ["接続設定が欠けている", incompleteSharingAvailability],
  ])("%sのときは「共有」を出さない", (_name, availability) => {
    renderMenu({ sharingEntry: { availability, onOpen: vi.fn() } });
    expect(screen.queryByRole("button", { name: "共有" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "表示項目の設定" }),
    ).toBeVisible();
  });

  it("フラグがONで設定が揃っているときは「共有」を出し、押すとメニューを閉じて開く", () => {
    const onOpen = vi.fn();
    const props = renderMenu({
      sharingEntry: { availability: enabledSharingAvailability, onOpen },
    });
    fireEvent.click(screen.getByRole("button", { name: "共有" }));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(props.onClose).toHaveBeenCalledOnce();
  });
});

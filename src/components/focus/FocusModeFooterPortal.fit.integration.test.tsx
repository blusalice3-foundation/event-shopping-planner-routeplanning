import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FocusModeFooterPortal } from "./FocusModeFooterPortal";
import {
  SpaceNavigatorProvider,
  useSpaceNavigator,
  type SpaceNavigatorRegistration,
} from "../../features/space-navigation/SpaceNavigatorContext";
import { buildExecutionNavigatorEntries } from "../../features/space-navigation/domain/buildNavigatorEntries";

const footer = (
  <FocusModeFooterPortal
    layoutMode="smartphone"
    phaseDisplayName="通常"
    currentPhaseIndex={0}
    currentPhaseVisitsLength={2}
    currentVisitNumber={1}
    totalVisits={2}
    purchasedCount={3}
    executeItemsLength={3}
    remainingCost={0}
    hasMapData={false}
    isMapVisible={false}
    onToggleMapVisibility={() => {}}
    onLayoutModeChange={() => {}}
  />
);
const renderFooter = () => render(footer);

const navigatorRegistration: SpaceNavigatorRegistration = {
  id: "footer-fit-test",
  mode: "focus",
  entries: buildExecutionNavigatorEntries([
    {
      id: "1",
      circle: "サークル",
      block: "A",
      number: "01a",
      purchaseStatus: "Purchased",
      price: 500,
      quantity: 1,
    },
  ]),
  currentIndex: 0,
  formalIndex: 0,
  layoutMode: "smartphone",
  onNavigate: async () => ({ ok: true }),
};

// 実際の画面と同じく、一覧の側が後からスペースを登録する。
function LateRegistration() {
  const { register } = useSpaceNavigator();
  const [registered, setRegistered] = useState(false);
  useEffect(
    () => (registered ? register(navigatorRegistration) : undefined),
    [register, registered],
  );
  return (
    <button type="button" onClick={() => setRegistered(true)}>
      スペースを登録
    </button>
  );
}

const row = () => {
  const element = screen
    .getByRole("contentinfo", { name: "集中モード操作" })
    .querySelector(".whitespace-nowrap");
  if (!element) throw new Error("footer row is required");
  return element;
};

// 行の中身が、文字の大きさに比例した幅を持つものとして測る。
const mockRowWidths = (
  contentWidthAt16px: number,
  availableWidth: number,
  navigatorButtonWidthAt16px = 0,
) => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
    availableWidth,
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      const size = /text-\[(\d+)px\]/.exec(this.className)?.[1];
      if (!size) return availableWidth;
      const navigatorButton = this.querySelector(
        'button[aria-label="スペース一覧を開く"]',
      );
      const contentWidth =
        contentWidthAt16px + (navigatorButton ? navigatorButtonWidthAt16px : 0);
      return Math.max(
        availableWidth,
        Math.round((contentWidth * Number(size)) / 16),
      );
    },
  );
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("focus mode footer text fitting", () => {
  it("keeps the normal text size and one line when the row fits", () => {
    mockRowWidths(300, 358);
    renderFooter();
    expect(row().className).toContain("text-[16px]");
    expect(row().className).toContain("whitespace-nowrap");
  });

  it("shrinks the text to the first size that fits the row", () => {
    // 16pxで440px分の中身は、13px（357.5px）で初めて358pxに収まる。
    mockRowWidths(440, 358);
    renderFooter();
    expect(row().className).toContain("text-[13px]");
  });

  it("refits when the navigator button appears after the first fit", () => {
    // ボタンなしの300pxは16pxで収まる。ボタン（140px）が現れると440pxになり、13pxまで縮める。
    mockRowWidths(300, 358, 140);
    render(
      <SpaceNavigatorProvider
        settingsPersistence={{
          loadPreference: () => null,
          savePreference: () => {},
        }}
      >
        <LateRegistration />
        {footer}
      </SpaceNavigatorProvider>,
    );
    expect(
      screen.queryByRole("button", { name: "スペース一覧を開く" }),
    ).toBeNull();
    expect(row().className).toContain("text-[16px]");

    fireEvent.click(screen.getByRole("button", { name: "スペースを登録" }));

    expect(
      screen.getByRole("button", { name: "スペース一覧を開く" }),
    ).toBeTruthy();
    expect(row().className).toContain("text-[13px]");
  });

  it("stops at the smallest size when the row never fits", () => {
    mockRowWidths(2000, 358);
    renderFooter();
    expect(row().className).toContain("text-[10px]");
  });
});

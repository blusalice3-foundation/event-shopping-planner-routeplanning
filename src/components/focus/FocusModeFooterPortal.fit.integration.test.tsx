import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FocusModeFooterPortal } from "./FocusModeFooterPortal";

const renderFooter = () =>
  render(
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
    />,
  );

const row = () => {
  const element = screen
    .getByRole("contentinfo", { name: "集中モード操作" })
    .querySelector(".whitespace-nowrap");
  if (!element) throw new Error("footer row is required");
  return element;
};

// 行の中身が、文字の大きさに比例した幅を持つものとして測る。
const mockRowWidths = (contentWidthAt16px: number, availableWidth: number) => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
    availableWidth,
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      const size = /text-\[(\d+)px\]/.exec(this.className)?.[1];
      if (!size) return availableWidth;
      return Math.max(
        availableWidth,
        Math.round((contentWidthAt16px * Number(size)) / 16),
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

  it("stops at the smallest size when the row never fits", () => {
    mockRowWidths(2000, 358);
    renderFooter();
    expect(row().className).toContain("text-[10px]");
  });
});

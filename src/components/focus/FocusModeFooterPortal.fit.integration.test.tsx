import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { cloneElement, useEffect, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FocusModeFooterPortal } from "./FocusModeFooterPortal";
import { useStatusSlots } from "../../features/app-shell/statusSlots";
import {
  SHOW_ALL_UI_LABEL,
  UiVisibilityToggleProvider,
} from "../../features/app-shell/uiVisibilityToggle";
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
  // 行を折り返した後の、いちばん長い行の幅。
  wrappedContentWidthAt16px = contentWidthAt16px,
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
        (this.hasAttribute("data-footer-tight")
          ? wrappedContentWidthAt16px
          : contentWidthAt16px) +
        (navigatorButton ? navigatorButtonWidthAt16px : 0);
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

describe("focus mode footer wrapping on narrow screens", () => {
  const compactFooter = cloneElement(footer, { compact: true });

  it("keeps the one-line footer on one line while it fits at 12px", () => {
    // 16pxで470px分の中身は、12px（352.5px）で358pxに収まる。
    mockRowWidths(470, 358);
    render(compactFooter);
    expect(row().className).toContain("text-[12px]");
    expect(row()).not.toHaveAttribute("data-footer-tight");
    expect(row()).toHaveClass("flex");
    expect(row()).not.toHaveClass("grid");
  });

  it("stacks the one-line footer in two rows instead of shrinking below 12px", () => {
    // 12pxでも450pxで収まらない。2行に積むと、長いほうの行は16pxで340px。
    mockRowWidths(600, 358, 0, 340);
    render(compactFooter);
    expect(row()).toHaveAttribute("data-footer-tight");
    expect(row()).toHaveClass("grid", "text-[16px]");
    expect(row()).not.toHaveClass("flex");
  });

  it("shrinks the stacked one-line footer again when a row is still too long", () => {
    // 積んだ後の400pxは、14px（350px）で初めて収まる。
    mockRowWidths(600, 358, 0, 400);
    render(compactFooter);
    expect(row()).toHaveAttribute("data-footer-tight");
    expect(row().className).toContain("text-[14px]");
  });

  it("never wraps the two-row footer into more rows, even at the smallest size", () => {
    // 10pxでも収まらない。文字は10pxで止め、行は増やさない。
    mockRowWidths(2000, 358, 0, 300);
    renderFooter();
    expect(row().className).toContain("text-[10px]");
    expect(row()).not.toHaveAttribute("data-footer-tight");
    expect(row().querySelector(".flex-wrap")).toBeNull();
    expect(row()).not.toHaveClass("flex-wrap");
  });

  it("returns to one line when the content gets shorter", () => {
    mockRowWidths(600, 358, 0, 340);
    const { rerender } = render(compactFooter);
    expect(row()).toHaveAttribute("data-footer-tight");

    vi.restoreAllMocks();
    mockRowWidths(300, 358);
    rerender(cloneElement(compactFooter, { remainingCost: 100 }));
    expect(row()).not.toHaveAttribute("data-footer-tight");
    expect(row().className).toContain("text-[16px]");
  });
});

const withToggle = (element: ReactElement) => (
  <UiVisibilityToggleProvider value={{ overridden: false, onToggle: () => {} }}>
    {element}
  </UiVisibilityToggleProvider>
);

describe("focus mode footer UI visibility toggle", () => {
  it("leaves the toggle out while the mode has nothing to hide", () => {
    mockRowWidths(300, 358);
    renderFooter();
    expect(
      screen.queryByRole("button", { name: SHOW_ALL_UI_LABEL }),
    ).toBeNull();
    expect(row().querySelector(".invisible")).toBeNull();
  });

  it("puts the toggle at the left end and scales it with the text", () => {
    mockRowWidths(300, 358);
    render(withToggle(cloneElement(footer, { compact: true })));

    const toggle = screen.getByRole("button", { name: SHOW_ALL_UI_LABEL });
    expect(toggle.parentElement).toBe(row().firstElementChild);
    expect(toggle.parentElement?.firstElementChild).toBe(toggle);
    // 文字に合わせて縮むが、押せる大きさ（2rem）より小さくはしない。
    expect(toggle).toHaveClass(
      "h-[2.25em]",
      "w-[2.25em]",
      "min-h-8",
      "min-w-8",
    );
    expect(row().querySelector(".invisible")).toBeNull();
  });

  it("keeps the toggle on the first row of the two-row footer", () => {
    mockRowWidths(300, 358);
    render(withToggle(footer));

    const toggle = screen.getByRole("button", { name: SHOW_ALL_UI_LABEL });
    const left = row().firstElementChild;
    expect(left).toHaveClass("col-start-1", "row-start-1");
    expect(left?.firstElementChild).toBe(toggle);
    expect(row().querySelector(".invisible")).toBeNull();
  });
});

describe("focus mode footer two-row layout", () => {
  const withSharingIcon = (element: ReactElement) => (
    <>
      <SharingIcon />
      {element}
    </>
  );

  // 共有中に、フッターの空きへ入る同期のアイコンの代わり。
  function SharingIcon() {
    const { footer: slot } = useStatusSlots();
    return slot ? createPortal(<span>同期</span>, slot) : null;
  }

  it.each([
    ["stacked", footer],
    ["one-line", cloneElement(footer, { compact: true })],
  ])("puts the %s footer's parts in two rows at most", (_name, element) => {
    mockRowWidths(300, 358);
    render(
      withSharingIcon(
        cloneElement(element, { hasMapData: true, isMapVisible: true }),
      ),
    );

    // 1行目：左（フェーズ）、同期の空き、ボタン。2行目：状況（件数と金額）。
    const [left, slot, status, buttons] = [...row().children];
    expect(row().children).toHaveLength(4);
    expect(left).toHaveClass("col-start-1", "row-start-1");
    expect(left).toHaveTextContent("通常: 1/2");
    expect(slot).toHaveClass("col-start-2", "row-start-1");
    expect(slot).toHaveTextContent("同期");
    expect(status).toHaveClass("col-span-3", "row-start-2");
    expect(status).toHaveTextContent("¥0");
    expect(buttons).toHaveClass("col-start-3", "row-start-1");
    expect(buttons?.querySelectorAll("button")).toHaveLength(2);
  });

  it("lays the stacked footer out as two grid rows on phones and one line from the sm width", () => {
    mockRowWidths(300, 358);
    renderFooter();
    expect(row()).toHaveClass("grid", "grid-cols-[1fr_auto_auto]", "sm:flex");
  });

  it("refits when the toggle appears", () => {
    // 切り替えなしの300pxは16pxで収まる。切り替えの分（140px）が増えると、13pxまで縮める。
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(358);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        const size = /text-\[(\d+)px\]/.exec(this.className)?.[1];
        if (!size) return 358;
        const width = this.querySelector("[data-ui-visibility-toggle]")
          ? 440
          : 300;
        return Math.max(358, Math.round((width * Number(size)) / 16));
      },
    );
    const { rerender } = render(
      <UiVisibilityToggleProvider value={null}>
        {footer}
      </UiVisibilityToggleProvider>,
    );
    expect(row().className).toContain("text-[16px]");

    rerender(withToggle(footer));
    expect(row().className).toContain("text-[13px]");
  });
});

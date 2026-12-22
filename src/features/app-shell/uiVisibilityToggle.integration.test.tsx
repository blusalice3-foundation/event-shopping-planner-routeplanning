import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatusSlot, StatusSlotFooterCover } from "./statusSlots";
import {
  FloatingUiVisibilityToggle,
  FooterUiVisibilityToggle,
  RESTORE_AUTO_UI_LABEL,
  SHOW_ALL_UI_LABEL,
  UiVisibilityToggleProvider,
  type UiVisibilityToggleState,
} from "./uiVisibilityToggle";

const hidden = (onToggle = () => {}): UiVisibilityToggleState => ({
  overridden: false,
  onToggle,
});

// フッターのある画面。フッターの中に、切り替えと、フッターの空きがある。
function Screen({
  state,
  footer = true,
  covered = false,
}: {
  state: UiVisibilityToggleState | null;
  footer?: boolean;
  covered?: boolean;
}) {
  return (
    <UiVisibilityToggleProvider value={state}>
      <FloatingUiVisibilityToggle />
      {footer && (
        <footer>
          <FooterUiVisibilityToggle className="h-10 w-10" />
          <StatusSlot name="footer" />
        </footer>
      )}
      {covered && <StatusSlotFooterCover />}
    </UiVisibilityToggleProvider>
  );
}

const toggles = () =>
  Array.from(document.querySelectorAll("[data-ui-visibility-toggle]"));

afterEach(cleanup);

describe("UI visibility toggle placement", () => {
  it("draws nothing while the mode has nothing to hide", () => {
    render(<Screen state={null} />);
    expect(toggles()).toHaveLength(0);

    cleanup();
    render(<Screen state={null} footer={false} />);
    expect(toggles()).toHaveLength(0);
  });

  it("sits inside the footer, not floating, when the screen has a footer", () => {
    render(<Screen state={hidden()} />);

    const [toggle, ...rest] = toggles();
    expect(rest).toHaveLength(0);
    expect(toggle?.closest("footer")).not.toBeNull();
    expect(toggle).toHaveClass("flex-none", "h-10", "w-10");
    expect(toggle).not.toHaveClass("fixed");
  });

  it("floats clear of the header, the notch and the left navigator rail when there is no footer", () => {
    render(<Screen state={hidden()} footer={false} />);

    const [toggle, ...rest] = toggles();
    expect(rest).toHaveLength(0);
    expect(toggle).toHaveClass(
      "fixed",
      "left-[calc(env(safe-area-inset-left)_+_0.75rem)]",
      "top-[calc(max(var(--app-header-height,0px),env(safe-area-inset-top))_+_0.75rem)]",
      "[html:has([data-space-navigator-rail=left])_&]:left-[calc(env(safe-area-inset-left)_+_1.5rem)]",
    );
  });

  it("moves out of a covered footer so only one toggle exists", () => {
    const { rerender } = render(<Screen state={hidden()} covered />);

    let [toggle, ...rest] = toggles();
    expect(rest).toHaveLength(0);
    expect(toggle?.closest("footer")).toBeNull();
    expect(toggle).toHaveClass("fixed");

    rerender(<Screen state={hidden()} />);
    [toggle, ...rest] = toggles();
    expect(rest).toHaveLength(0);
    expect(toggle?.closest("footer")).not.toBeNull();
  });

  it("names the action for the current state and toggles on click", () => {
    const onToggle = vi.fn();
    const { rerender } = render(<Screen state={hidden(onToggle)} />);

    const show = screen.getByRole("button", { name: SHOW_ALL_UI_LABEL });
    expect(show).toHaveAttribute("title", SHOW_ALL_UI_LABEL);
    fireEvent.click(show);
    expect(onToggle).toHaveBeenCalledOnce();

    rerender(<Screen state={{ overridden: true, onToggle }} />);
    const restore = screen.getByRole("button", { name: RESTORE_AUTO_UI_LABEL });
    expect(restore).toHaveClass("bg-blue-600");
    expect(
      screen.queryByRole("button", { name: SHOW_ALL_UI_LABEL }),
    ).toBeNull();
  });
});

// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BACKDROP_DISMISS_CONFIRM_MESSAGE,
  useBackdropDismiss,
} from "./useBackdropDismiss";

function Harness({
  onDismiss,
  hasUnsavedChanges,
  disabled,
}: {
  onDismiss: () => void;
  hasUnsavedChanges?: () => boolean;
  disabled?: boolean;
}) {
  const backdropProps = useBackdropDismiss({
    onDismiss,
    hasUnsavedChanges,
    disabled,
  });
  return (
    <div data-testid="backdrop" {...backdropProps}>
      <div role="dialog" aria-label="入力画面">
        <input aria-label="入力欄" />
      </div>
    </div>
  );
}

const renderHarness = (props: Partial<Parameters<typeof Harness>[0]> = {}) => {
  const onDismiss = vi.fn();
  render(<Harness onDismiss={onDismiss} {...props} />);
  return {
    onDismiss,
    backdrop: screen.getByTestId("backdrop"),
    input: screen.getByRole("textbox", { name: "入力欄" }),
  };
};

const pointerInit = {
  pointerId: 1,
  pointerType: "mouse",
  isPrimary: true,
  button: 0,
};

// マウスの操作：押す → 離す → click（押した要素と離した要素の共通の外側へ送られる）
const mouseGesture = (start: Element, end: Element, clickTarget: Element) => {
  fireEvent.pointerDown(start, { ...pointerInit, buttons: 1 });
  fireEvent.mouseDown(start, { button: 0, buttons: 1 });
  fireEvent.pointerUp(end, { ...pointerInit, buttons: 0 });
  fireEvent.mouseUp(end, { button: 0, buttons: 0 });
  fireEvent.click(clickTarget, { button: 0, detail: 1 });
};

describe("useBackdropDismiss", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not dismiss when the press starts inside and ends on the backdrop", () => {
    const { onDismiss, backdrop, input } = renderHarness();
    mouseGesture(input, backdrop, backdrop);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("dismisses when the press starts and ends on the backdrop", () => {
    const { onDismiss, backdrop } = renderHarness();
    mouseGesture(backdrop, backdrop, backdrop);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("does not dismiss when the press starts on the backdrop and ends inside", () => {
    const { onDismiss, backdrop, input } = renderHarness();
    mouseGesture(backdrop, input, backdrop);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("dismisses a touch tap on the backdrop (mouse events follow the pointer events)", () => {
    const { onDismiss, backdrop } = renderHarness();
    const touch = { ...pointerInit, pointerType: "touch" };
    fireEvent.pointerDown(backdrop, { ...touch, buttons: 1 });
    fireEvent.pointerUp(backdrop, { ...touch, buttons: 0 });
    fireEvent.mouseDown(backdrop, { button: 0, buttons: 1 });
    fireEvent.mouseUp(backdrop, { button: 0, buttons: 0 });
    fireEvent.click(backdrop, { button: 0, detail: 1 });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("ignores a click without a press on the backdrop", () => {
    const { onDismiss, backdrop } = renderHarness();
    fireEvent.click(backdrop, { detail: 1 });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("ignores clicks that come from inside the dialog", () => {
    const { onDismiss, input } = renderHarness();
    mouseGesture(input, input, input);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("does not carry an earlier backdrop press over to a later click", () => {
    const { onDismiss, backdrop, input } = renderHarness();
    mouseGesture(backdrop, backdrop, backdrop);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    mouseGesture(input, backdrop, backdrop);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("does not dismiss or confirm while disabled", () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { onDismiss, backdrop } = renderHarness({
      disabled: true,
      hasUnsavedChanges: () => true,
    });
    mouseGesture(backdrop, backdrop, backdrop);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("dismisses without a confirmation when there are no changes", () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { onDismiss, backdrop } = renderHarness({
      hasUnsavedChanges: () => false,
    });
    mouseGesture(backdrop, backdrop, backdrop);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it.each([
    [true, 1],
    [false, 0],
  ])(
    "asks before dismissing changes (confirm=%s)",
    (confirmed, dismissCount) => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(confirmed);
      const { onDismiss, backdrop } = renderHarness({
        hasUnsavedChanges: () => true,
      });
      mouseGesture(backdrop, backdrop, backdrop);
      expect(confirmSpy).toHaveBeenCalledExactlyOnceWith(
        BACKDROP_DISMISS_CONFIRM_MESSAGE,
      );
      expect(onDismiss).toHaveBeenCalledTimes(dismissCount);
    },
  );

  it("uses the confirmation text of the plan", () => {
    expect(BACKDROP_DISMISS_CONFIRM_MESSAGE).toBe(
      "入力した内容は保存されていません。破棄して閉じますか？",
    );
  });
});

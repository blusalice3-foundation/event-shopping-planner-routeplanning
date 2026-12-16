import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { itemEntryRefusals } from "../app/state/itemEntryRules";
import { ItemEntryRefusalAnnouncer } from "./ItemEntryNotice";

describe("the refusals said to a screen reader (SHR-UX-004)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("puts each refusal into a region that is already in the document", () => {
    vi.useFakeTimers();
    render(<ItemEntryRefusalAnnouncer />);
    // The region is there before anything is refused: a screen reader
    // announces a change of its text, not its appearance.
    const region = screen.getByRole("alert");
    expect(region).toBeEmptyDOMElement();

    act(() => itemEntryRefusals.announce("理由A"));
    expect(screen.getByRole("alert")).toBe(region);
    expect(region).toHaveTextContent("理由A");

    // The same reason again is a new node, so it is announced again.
    const first = region.firstElementChild;
    act(() => itemEntryRefusals.announce("理由A"));
    expect(region.firstElementChild).not.toBe(first);
    expect(region).toHaveTextContent("理由A");

    // A later refusal is not taken away by the earlier one's timer.
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    act(() => itemEntryRefusals.announce("理由B"));
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(region).toHaveTextContent("理由B");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(region).toBeEmptyDOMElement();
  });
});

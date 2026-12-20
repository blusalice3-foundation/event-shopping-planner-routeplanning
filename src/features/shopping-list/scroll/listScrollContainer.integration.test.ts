import { afterEach, describe, expect, it } from "vitest";
import {
  LIST_SCROLL_CONTAINER_ATTRIBUTE,
  findListScrollContainer,
  listScrollContainerScale,
  resolveDragEdgeScrollDirection,
  resolveListScrollTargetAtX,
  resolveListViewportBounds,
  scrollListContainerByScreenDistance,
} from "./listScrollContainer";

const rect = (
  left: number,
  top: number,
  width: number,
  height: number,
): DOMRect =>
  ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect;

// jsdom は layout を持たないので、入れ物の大きさと位置を与える。
const container = (
  column: string,
  bounds: DOMRect,
  layoutHeight = bounds.height,
) => {
  const element = document.createElement("div");
  element.setAttribute(LIST_SCROLL_CONTAINER_ATTRIBUTE, column);
  element.getBoundingClientRect = () => bounds;
  Object.defineProperty(element, "offsetHeight", { value: layoutHeight });
  document.body.append(element);
  return element;
};

afterEach(() => {
  document.body.replaceChildren();
});

// 編集モードの列ごとのスクロール（docs/edit-mode-column-scroll-plan-20261220.md の 5）。
describe("list scroll container", () => {
  it("finds the column container around a row, and none outside one", () => {
    const execute = container("execute", rect(0, 100, 400, 500));
    const row = document.createElement("div");
    execute.append(document.createElement("div"));
    execute.firstElementChild!.append(row);
    const outside = document.createElement("div");
    document.body.append(outside);

    expect(findListScrollContainer(row)).toBe(execute);
    expect(findListScrollContainer(execute)).toBe(execute);
    expect(findListScrollContainer(outside)).toBeNull();
    expect(findListScrollContainer(null)).toBeNull();
  });

  it("uses the window when the screen has no column container", () => {
    expect(resolveListScrollTargetAtX(document, 50)).toEqual({
      kind: "window",
    });
  });

  it("picks the column under the pointer, and nothing in the gap between the columns", () => {
    const execute = container("execute", rect(0, 100, 400, 500));
    const candidate = container("candidate", rect(444, 100, 400, 500));

    expect(resolveListScrollTargetAtX(document, 10)).toEqual({
      kind: "container",
      element: execute,
    });
    expect(resolveListScrollTargetAtX(document, 600)).toEqual({
      kind: "container",
      element: candidate,
    });
    expect(resolveListScrollTargetAtX(document, 420)).toEqual({ kind: "none" });
  });

  it("limits the visible range to the column container, inside the window range", () => {
    const execute = container("execute", rect(0, 250, 400, 600));
    const row = document.createElement("div");
    execute.append(row);
    const windowBounds = { top: 70, bottom: 768 };

    // 入れ物の上端は window の範囲の内側、下端は外側。
    expect(resolveListViewportBounds(row, windowBounds)).toEqual({
      top: 250,
      bottom: 768,
    });
    expect(
      resolveListViewportBounds(document.createElement("div"), windowBounds),
    ).toBe(windowBounds);
  });

  it("reads the scale the app zoom puts on the container", () => {
    expect(
      listScrollContainerScale(container("a", rect(0, 0, 400, 300), 600)),
    ).toBe(0.5);
    expect(
      listScrollContainerScale(container("b", rect(0, 0, 400, 600), 400)),
    ).toBe(1.5);
    // 大きさが取れないとき（表示前）は 1 とする。
    expect(listScrollContainerScale(container("c", rect(0, 0, 0, 0), 0))).toBe(
      1,
    );
  });

  it("scrolls by a distance on screen, undoing the app zoom", () => {
    const half = container("execute", rect(0, 0, 400, 300), 600);
    half.scrollTop = 100;

    scrollListContainerByScreenDistance(half, 20);
    expect(half.scrollTop).toBe(140);
    scrollListContainerByScreenDistance(half, -10);
    expect(half.scrollTop).toBe(120);
    scrollListContainerByScreenDistance(half, 0);
    expect(half.scrollTop).toBe(120);
  });
});

describe("drag edge auto scroll direction", () => {
  const bounds = { top: 200, bottom: 700 };

  it("scrolls up near the top edge and down near the bottom edge", () => {
    expect(resolveDragEdgeScrollDirection(210, bounds, 36, 100)).toBe(-1);
    expect(resolveDragEdgeScrollDirection(235, bounds, 36, 100)).toBe(-1);
    expect(resolveDragEdgeScrollDirection(236, bounds, 36, 100)).toBe(0);
    expect(resolveDragEdgeScrollDirection(450, bounds, 36, 100)).toBe(0);
    expect(resolveDragEdgeScrollDirection(600, bounds, 36, 100)).toBe(0);
    expect(resolveDragEdgeScrollDirection(601, bounds, 36, 100)).toBe(1);
  });

  it("keeps scrolling up while the pointer is above the list (over the column header)", () => {
    expect(resolveDragEdgeScrollDirection(120, bounds, 36, 100)).toBe(-1);
  });

  it("keeps scrolling down while the pointer is below the list", () => {
    expect(resolveDragEdgeScrollDirection(760, bounds, 36, 100)).toBe(1);
  });

  it("leaves a still zone in the middle of a short list", () => {
    // 高さ 180px。下の端は 100px ではなく 60px（3分の1）までにする。
    const short = { top: 200, bottom: 380 };

    expect(resolveDragEdgeScrollDirection(230, short, 36, 100)).toBe(-1);
    expect(resolveDragEdgeScrollDirection(290, short, 36, 100)).toBe(0);
    expect(resolveDragEdgeScrollDirection(319, short, 36, 100)).toBe(0);
    expect(resolveDragEdgeScrollDirection(321, short, 36, 100)).toBe(1);
  });
});

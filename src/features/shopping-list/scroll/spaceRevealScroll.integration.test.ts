import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SPACE_GROUP_FRAME_ATTRIBUTE,
  findSpaceGroupFrame,
  readSpaceRevealBand,
  startSpaceReveal,
} from "./spaceRevealScroll";

// jsdom は layout もスクロールも持たないので、画面の高さ・スクロールの位置・スペースの
// 位置を与える。スペースの文書の中の位置（documentTop）から、画面の上の位置を作る。
const VIEWPORT_HEIGHT = 812;
const HEADER_HEIGHT = 71;
const FOOTER_HEIGHT = 65;
// 見える範囲は 71〜747。真ん中は 409。

let pageScroll = 0;
let maxPageScroll = 10_000;
let frames: FrameRequestCallback[] = [];
const original = {
  innerHeight: Object.getOwnPropertyDescriptor(window, "innerHeight"),
  scrollY: Object.getOwnPropertyDescriptor(window, "scrollY"),
  scrollBy: window.scrollBy,
  requestAnimationFrame: window.requestAnimationFrame,
  cancelAnimationFrame: window.cancelAnimationFrame,
};

const scrollByMock = vi.fn((options?: ScrollToOptions | number, y?: number) => {
  const distance = typeof options === "number" ? (y ?? 0) : (options?.top ?? 0);
  pageScroll = Math.max(0, Math.min(maxPageScroll, pageScroll + distance));
});

const runFrame = () => {
  const queued = frames;
  frames = [];
  queued.forEach((callback) => callback(0));
};

const addFrame = (groupKey: string, documentTop: number, height: number) => {
  const element = document.createElement("div");
  element.setAttribute(SPACE_GROUP_FRAME_ATTRIBUTE, groupKey);
  const geometry = { documentTop, height };
  element.getBoundingClientRect = () =>
    ({
      top: geometry.documentTop - pageScroll,
      bottom: geometry.documentTop - pageScroll + geometry.height,
      height: geometry.height,
    }) as DOMRect;
  document.body.append(element);
  return { element, geometry };
};

beforeEach(() => {
  pageScroll = 0;
  maxPageScroll = 10_000;
  frames = [];
  scrollByMock.mockClear();
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: VIEWPORT_HEIGHT,
  });
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    get: () => pageScroll,
  });
  window.scrollBy = scrollByMock as unknown as typeof window.scrollBy;
  window.requestAnimationFrame = (callback) => frames.push(callback);
  window.cancelAnimationFrame = (id) => {
    delete frames[id - 1];
  };
  document.documentElement.setAttribute(
    "data-app-header-height",
    `${HEADER_HEIGHT}px`,
  );
  document.documentElement.setAttribute(
    "data-footer-height",
    `${FOOTER_HEIGHT}px`,
  );
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-app-header-height");
  document.documentElement.removeAttribute("data-footer-height");
  if (original.innerHeight)
    Object.defineProperty(window, "innerHeight", original.innerHeight);
  if (original.scrollY)
    Object.defineProperty(window, "scrollY", original.scrollY);
  else Reflect.deleteProperty(window, "scrollY");
  window.scrollBy = original.scrollBy;
  window.requestAnimationFrame = original.requestAnimationFrame;
  window.cancelAnimationFrame = original.cancelAnimationFrame;
});

// 実行モードの「スペース別」で開いたスペースを画面の真ん中へ送る
// （docs/execute-space-advance-scroll-plan-20261220.md）。
describe("space reveal scroll", () => {
  it("reads the visible band between the app header and the footer", () => {
    expect(readSpaceRevealBand(document)).toEqual({ top: 71, bottom: 747 });
    document.documentElement.removeAttribute("data-app-header-height");
    document.documentElement.removeAttribute("data-footer-height");
    // ヘッダーや下の帯を出していない表示では、画面の高さの全部が見える範囲になる。
    expect(readSpaceRevealBand(document)).toEqual({ top: 0, bottom: 812 });
  });

  it("finds the space by its key, including keys with symbols", () => {
    const { element } = addFrame('ヤ-33a:priority"x', 0, 100);
    addFrame("ヤ-33b", 100, 100);
    expect(findSpaceGroupFrame(document, 'ヤ-33a:priority"x')).toBe(element);
    expect(findSpaceGroupFrame(document, "ヤ-99z")).toBeNull();
    expect(findSpaceGroupFrame(null, "ヤ-33b")).toBeNull();
  });

  it("scrolls at once, then stops after the position stays put", () => {
    // 文書の中の 1,000 にある高さ 183 のスペース。真ん中へ置くには 1,000 - 317.5 送る。
    addFrame("A-10", 1_000, 183);
    const onFinish = vi.fn();
    startSpaceReveal(
      window,
      () => findSpaceGroupFrame(document, "A-10"),
      onFinish,
    );

    // 最初の1回は、呼んだその場で送る（描画の前）。動きは付けない。
    expect(scrollByMock).toHaveBeenCalledTimes(1);
    expect(scrollByMock).toHaveBeenCalledWith({
      top: 682.5,
      behavior: "instant",
    });
    expect(onFinish).not.toHaveBeenCalled();

    runFrame();
    expect(onFinish).not.toHaveBeenCalled();
    runFrame();
    expect(scrollByMock).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(0);
  });

  it("aligns again when the space moves after the first scroll", () => {
    // 送った後に、上のほうの行の高さが変わって、スペースが 40 下へずれた。
    const { geometry } = addFrame("A-10", 1_000, 183);
    const onFinish = vi.fn();
    startSpaceReveal(
      window,
      () => findSpaceGroupFrame(document, "A-10"),
      onFinish,
    );
    geometry.documentTop += 40;
    runFrame();
    expect(scrollByMock).toHaveBeenLastCalledWith({
      top: 40,
      behavior: "instant",
    });
    runFrame();
    runFrame();
    expect(scrollByMock).toHaveBeenCalledTimes(2);
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("leaves a space near the top of the list where it is", () => {
    // 一番上では、上へ送る余地が無い。動かないので、そこで落ち着いたと見なす。
    addFrame("A-01", 120, 183);
    const onFinish = vi.fn();
    startSpaceReveal(
      window,
      () => findSpaceGroupFrame(document, "A-01"),
      onFinish,
    );
    expect(pageScroll).toBe(0);
    runFrame();
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("waits a few frames for a space that is not drawn yet, then gives up", () => {
    const onFinish = vi.fn();
    startSpaceReveal(
      window,
      () => findSpaceGroupFrame(document, "A-10"),
      onFinish,
    );
    runFrame();
    addFrame("A-10", 1_000, 183);
    runFrame();
    expect(scrollByMock).toHaveBeenCalledTimes(1);
    for (let frame = 0; frame < 3; frame++) runFrame();
    expect(onFinish).toHaveBeenCalledTimes(1);

    // 最後まで描かれなければ、送らずに終わる。
    const onMissingFinish = vi.fn();
    startSpaceReveal(window, () => null, onMissingFinish);
    for (let frame = 0; frame < 20; frame++) runFrame();
    expect(onMissingFinish).toHaveBeenCalledTimes(1);
    expect(scrollByMock).toHaveBeenCalledTimes(1);
  });

  it("stops when the user starts scrolling", () => {
    const { geometry } = addFrame("A-10", 1_000, 183);
    const onFinish = vi.fn();
    startSpaceReveal(
      window,
      () => findSpaceGroupFrame(document, "A-10"),
      onFinish,
    );
    window.dispatchEvent(new Event("wheel"));
    expect(onFinish).toHaveBeenCalledTimes(1);
    geometry.documentTop += 40;
    runFrame();
    expect(scrollByMock).toHaveBeenCalledTimes(1);
    // 終わった後は、指で送っても、もう一度呼ばれない。
    window.dispatchEvent(new Event("touchmove"));
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("can be stopped by the caller, and reports the end only once", () => {
    addFrame("A-10", 1_000, 183);
    const onFinish = vi.fn();
    const stop = startSpaceReveal(
      window,
      () => findSpaceGroupFrame(document, "A-10"),
      onFinish,
    );
    stop();
    stop();
    runFrame();
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(scrollByMock).toHaveBeenCalledTimes(1);
  });
});

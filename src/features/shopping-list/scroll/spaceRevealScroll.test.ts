import { describe, expect, it } from "vitest";
import {
  SPACE_REVEAL_EDGE_MARGIN_PX,
  resolveSpaceRevealScrollDistance,
} from "./spaceRevealScroll";

// 見える範囲：アプリ上部のヘッダーの下（71）から、下の帯の上（747）まで。真ん中は 409。
const band = { top: 71, bottom: 747 };

// 実行モードの「スペース別」で開いたスペースの置き場所
// （docs/execute-space-advance-scroll-plan-20261220.md の ESS-DEC-1）。
describe("space reveal scroll distance", () => {
  it("puts the middle of the space at the middle of the visible band", () => {
    // 高さ 183 のスペースが、畳んだ見出しの分だけ下（上端 345）で開いた。
    // 真ん中へ置くと上端は 409 - 183 / 2 = 317.5。下へ 27.5 送る。
    expect(
      resolveSpaceRevealScrollDistance({
        groupTop: 345,
        groupBottom: 528,
        band,
      }),
    ).toBe(27.5);
  });

  it("scrolls up when the space opened above the middle", () => {
    // 自分で画面を送った後など、真ん中より上で開いたときは、上へ送って真ん中へ戻す。
    expect(
      resolveSpaceRevealScrollDistance({
        groupTop: 100,
        groupBottom: 283,
        band,
      }),
    ).toBe(-217.5);
  });

  it("does not move a space that is already in the middle", () => {
    expect(
      resolveSpaceRevealScrollDistance({
        groupTop: 317.5,
        groupBottom: 500.5,
        band,
      }),
    ).toBe(0);
  });

  it("puts the heading just below the header when the space does not fit", () => {
    // 見える範囲（676）より高いスペース（900）は、見出しをヘッダーのすぐ下へ置く。
    expect(
      resolveSpaceRevealScrollDistance({
        groupTop: 400,
        groupBottom: 1300,
        band,
      }),
    ).toBe(400 - (band.top + SPACE_REVEAL_EDGE_MARGIN_PX));
  });

  it("changes over without a jump where the space just fits", () => {
    const fitting = band.bottom - band.top - SPACE_REVEAL_EDGE_MARGIN_PX * 2;
    const centered = resolveSpaceRevealScrollDistance({
      groupTop: 300,
      groupBottom: 300 + fitting,
      band,
    });
    const pinned = resolveSpaceRevealScrollDistance({
      groupTop: 300,
      groupBottom: 300 + fitting + 1,
      band,
    });
    expect(centered).toBe(300 - (band.top + SPACE_REVEAL_EDGE_MARGIN_PX));
    expect(pinned).toBe(centered);
  });

  it("does not scroll without a measured space or a visible band", () => {
    // jsdom や、まだ描かれていない行では、大きさが 0 になる。
    expect(
      resolveSpaceRevealScrollDistance({ groupTop: 0, groupBottom: 0, band }),
    ).toBe(0);
    expect(
      resolveSpaceRevealScrollDistance({
        groupTop: 100,
        groupBottom: 283,
        band: { top: 300, bottom: 300 },
      }),
    ).toBe(0);
  });
});

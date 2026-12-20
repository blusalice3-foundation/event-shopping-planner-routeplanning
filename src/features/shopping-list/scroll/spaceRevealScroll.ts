/**
 * 実行モードの「スペース別」で、開いたスペースを画面の真ん中へ送る。
 *
 * 対象は、「スペースを閉じて次のスペースを展開」で開いたスペースと、畳んであるスペースの
 * 見出しを押して開いたスペース（docs/execute-space-advance-scroll-plan-20261220.md の
 * ESS-DEC-1〜4）。スペース（見出し・アイテム・ボタンのかたまり）の真ん中を、見える範囲
 * （アプリ上部のヘッダーの下から、下の帯の上まで）の真ん中へ合わせる。見える範囲に
 * 入りきらないスペースは、見出しをヘッダーのすぐ下へ置く。
 *
 * 実行モードは画面全体（window）がスクロールする。動きは付けず、すぐ切り替える。
 */
export const SPACE_GROUP_FRAME_ATTRIBUTE = "data-space-group-frame";

/** 入りきらないスペースの見出しと、ヘッダーの間に残すすき間。 */
export const SPACE_REVEAL_EDGE_MARGIN_PX = 8;

// 送った後、下から入ってきた行が描かれて高さが変わることがある。位置が落ち着くまで、
// 数フレームだけ合わせ直す。
const SETTLE_MAX_FRAMES = 12;
const SETTLE_STABLE_FRAMES = 2;

export interface SpaceRevealBand {
  readonly top: number;
  readonly bottom: number;
}

export interface SpaceRevealGeometry {
  readonly groupTop: number;
  readonly groupBottom: number;
  readonly band: SpaceRevealBand;
}

/**
 * スペースを決めた位置へ置くために、画面を下へ送る長さ（画面の上の px。負なら上へ送る）。
 */
export const resolveSpaceRevealScrollDistance = ({
  groupTop,
  groupBottom,
  band,
}: SpaceRevealGeometry): number => {
  const bandHeight = band.bottom - band.top;
  const groupHeight = groupBottom - groupTop;
  if (!(bandHeight > 0) || !(groupHeight > 0)) return 0;
  const targetTop =
    groupHeight + SPACE_REVEAL_EDGE_MARGIN_PX * 2 > bandHeight
      ? band.top + SPACE_REVEAL_EDGE_MARGIN_PX
      : band.top + (bandHeight - groupHeight) / 2;
  return groupTop - targetTop;
};

const readLengthAttribute = (root: Element, name: string): number => {
  const value = Number.parseFloat(root.getAttribute(name) ?? "");
  return Number.isFinite(value) && value > 0 ? value : 0;
};

/**
 * 一覧が見える、画面の上の縦の範囲。アプリ上部のヘッダーと下の帯の高さは、
 * アプリが html 要素へ書いている値（runtime-layout.css の --app-header-height・
 * --footer-height の元）を使う。
 */
export const readSpaceRevealBand = (
  ownerDocument: Document,
): SpaceRevealBand => {
  const root = ownerDocument.documentElement;
  const viewportHeight =
    ownerDocument.defaultView?.innerHeight ?? root.clientHeight;
  const top = readLengthAttribute(root, "data-app-header-height");
  const bottom =
    viewportHeight - readLengthAttribute(root, "data-footer-height");
  return { top, bottom: Math.max(top, bottom) };
};

/** スペース（見出し・アイテム・ボタンのかたまり）の要素。 */
export const findSpaceGroupFrame = (
  root: ParentNode | null | undefined,
  groupKey: string,
): HTMLElement | null => {
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(groupKey)
      : groupKey.replace(/["\\]/g, "\\$&");
  return (
    root?.querySelector<HTMLElement>(
      `[${SPACE_GROUP_FRAME_ATTRIBUTE}="${escaped}"]`,
    ) ?? null
  );
};

const scrollWindowBy = (view: Window, distance: number): void => {
  if (typeof view.scrollBy !== "function") return;
  try {
    view.scrollBy({ top: distance, behavior: "instant" });
  } catch {
    view.scrollBy(0, distance);
  }
};

/** 1回だけ測って送る。画面が動いたら true。 */
const alignSpaceGroupFrame = (frame: HTMLElement): boolean => {
  const view = frame.ownerDocument.defaultView;
  if (!view) return false;
  const rect = frame.getBoundingClientRect();
  const distance = resolveSpaceRevealScrollDistance({
    groupTop: rect.top,
    groupBottom: rect.bottom,
    band: readSpaceRevealBand(frame.ownerDocument),
  });
  if (Math.abs(distance) < 1) return false;
  const before = view.scrollY;
  scrollWindowBy(view, distance);
  // 端（一番上・一番下）では、送れずに止まる。動かなかったら、落ち着いたと見なす。
  return Math.abs(view.scrollY - before) >= 1;
};

/**
 * スペースを決めた位置へ送り、位置が落ち着くまで合わせ直す。
 * 最初の1回は、呼んだその場で行う（描画の前に呼べば、ずれた位置が画面に出ない）。
 * 利用者がホイールや指で画面を送り始めたら、そこでやめる。
 * 終わったとき（やめたときも）に onFinish を1回呼ぶ。戻り値は、途中でやめる関数。
 */
export const startSpaceReveal = (
  view: Window,
  resolveFrame: () => HTMLElement | null,
  onFinish?: () => void,
): (() => void) => {
  let finished = false;
  let frameId: number | null = null;
  let timerId: number | null = null;
  let remaining = SETTLE_MAX_FRAMES;
  let stable = 0;
  const useFrames = typeof view.requestAnimationFrame === "function";

  const finish = () => {
    if (finished) return;
    finished = true;
    view.removeEventListener("wheel", finish);
    view.removeEventListener("touchmove", finish);
    if (frameId !== null && typeof view.cancelAnimationFrame === "function")
      view.cancelAnimationFrame(frameId);
    if (timerId !== null) view.clearTimeout(timerId);
    onFinish?.();
  };

  const step = () => {
    frameId = null;
    timerId = null;
    if (finished) return;
    const frame = resolveFrame();
    if (frame?.isConnected)
      stable = alignSpaceGroupFrame(frame) ? 0 : stable + 1;
    else stable = 0;
    remaining -= 1;
    if (stable >= SETTLE_STABLE_FRAMES || remaining <= 0) {
      finish();
      return;
    }
    if (useFrames) frameId = view.requestAnimationFrame(step);
    else timerId = view.setTimeout(step, 16);
  };

  view.addEventListener("wheel", finish, { passive: true });
  view.addEventListener("touchmove", finish, { passive: true });
  step();
  return finish;
};

/**
 * 編集モードの列ごとのスクロール。
 *
 * 編集モードでは、実行列と候補列が、それぞれの入れ物（この属性の付いた要素）の中で
 * スクロールする。実行モード・集中モードには入れ物が無く、画面全体（window）が
 * スクロールする。ここの関数は、入れ物があればそれを、無ければ window を使う。
 */
export const LIST_SCROLL_CONTAINER_ATTRIBUTE = "data-list-scroll-container";
const LIST_SCROLL_CONTAINER_SELECTOR = `[${LIST_SCROLL_CONTAINER_ATTRIBUTE}]`;

/** この要素を入れている、列のスクロールの入れ物。無ければ null。 */
export const findListScrollContainer = (
  element: Element | null | undefined,
): HTMLElement | null =>
  element?.closest<HTMLElement>(LIST_SCROLL_CONTAINER_SELECTOR) ?? null;

/**
 * 表示倍率（親の transform）が入れ物へ掛けている倍率。
 * scrollTop は倍率を掛ける前の長さで、画面の上の長さとは倍率の分だけ違う。
 */
export const listScrollContainerScale = (container: HTMLElement): number => {
  const layoutHeight = container.offsetHeight;
  const screenHeight = container.getBoundingClientRect().height;
  return layoutHeight > 0 && screenHeight > 0 ? screenHeight / layoutHeight : 1;
};

/** 入れ物を、画面の上の長さで送る。 */
export const scrollListContainerByScreenDistance = (
  container: HTMLElement,
  screenDistance: number,
): void => {
  if (screenDistance === 0) return;
  container.scrollTop += screenDistance / listScrollContainerScale(container);
};

export type ListScrollTarget =
  | { readonly kind: "window" }
  | { readonly kind: "container"; readonly element: HTMLElement }
  | { readonly kind: "none" };

/**
 * 画面の横の位置にある列の入れ物を返す。
 * 入れ物が1つも無い画面では window、入れ物はあるがその位置に無い（列の間のすき間）
 * ときは none を返す。
 */
export const resolveListScrollTargetAtX = (
  ownerDocument: Document,
  clientX: number,
): ListScrollTarget => {
  const containers = ownerDocument.querySelectorAll<HTMLElement>(
    LIST_SCROLL_CONTAINER_SELECTOR,
  );
  if (containers.length === 0) return { kind: "window" };
  for (const element of containers) {
    const rect = element.getBoundingClientRect();
    if (clientX >= rect.left && clientX <= rect.right)
      return { kind: "container", element };
  }
  return { kind: "none" };
};

export interface ListViewportBounds {
  readonly top: number;
  readonly bottom: number;
}

/**
 * 一覧の行が見える、画面の上の縦の範囲。
 * 入れ物があれば、その見えている範囲と window の範囲の重なりを返す。
 */
export const resolveListViewportBounds = (
  element: Element | null | undefined,
  windowBounds: ListViewportBounds,
): ListViewportBounds => {
  const container = findListScrollContainer(element);
  if (!container) return windowBounds;
  const rect = container.getBoundingClientRect();
  return {
    top: Math.max(windowBounds.top, rect.top),
    bottom: Math.min(windowBounds.bottom, rect.bottom),
  };
};

export type DragEdgeScrollDirection = -1 | 0 | 1;

/**
 * ドラッグ中の端の自動スクロールの向き。
 * 上の端は、見える範囲の上端から topTriggerPx まで。下の端は、下端から bottomTriggerPx まで。
 * 見える範囲が低いとき（狭い画面で見出しを開いているとき）は、端の幅を高さの3分の1までに
 * 抑え、まん中に「送らない」範囲を残す。
 */
export const resolveDragEdgeScrollDirection = (
  clientY: number,
  bounds: ListViewportBounds,
  topTriggerPx: number,
  bottomTriggerPx: number,
): DragEdgeScrollDirection => {
  const limit = Math.max(0, bounds.bottom - bounds.top) / 3;
  if (clientY < bounds.top + Math.min(topTriggerPx, limit)) return -1;
  if (clientY > bounds.bottom - Math.min(bottomTriggerPx, limit)) return 1;
  return 0;
};

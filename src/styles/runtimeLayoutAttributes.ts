const footerHeightOwners = new Map<
  string,
  { height: string; revision: number }
>();
const appHeaderHeightOwners = new Map<
  string,
  { height: string; revision: number }
>();

const bottomOverlayInsetOwners = new Map<string, number>();

let footerHeightRevision = 0;
let appHeaderHeightRevision = 0;

const syncFooterHeightAttribute = (): void => {
  if (typeof document === "undefined") return;

  const activeOwner = Array.from(footerHeightOwners.values()).sort(
    (left, right) => right.revision - left.revision,
  )[0];
  if (activeOwner) {
    document.documentElement.dataset.footerHeight = activeOwner.height;
  } else {
    delete document.documentElement.dataset.footerHeight;
  }
};

const syncAppHeaderHeightAttribute = (): void => {
  if (typeof document === "undefined") return;

  const activeOwner = Array.from(appHeaderHeightOwners.values()).sort(
    (left, right) => right.revision - left.revision,
  )[0];
  if (activeOwner) {
    document.documentElement.dataset.appHeaderHeight = activeOwner.height;
  } else {
    delete document.documentElement.dataset.appHeaderHeight;
  }
};

/**
 * Publishes measured layout state as non-style data. The application stylesheet
 * consumes this value through typed attr(), with an external CSSOM fallback
 * on browsers that do not support typed attr(). Inline styles are never used.
 */
export const setFooterHeightAttribute = (
  ownerId: string,
  heightPx: number,
): void => {
  if (!Number.isFinite(heightPx)) return;
  footerHeightOwners.set(ownerId, {
    height: `${Math.max(0, heightPx)}px`,
    revision: ++footerHeightRevision,
  });
  syncFooterHeightAttribute();
};

export const clearFooterHeightAttribute = (ownerId: string): void => {
  footerHeightOwners.delete(ownerId);
  syncFooterHeightAttribute();
};

export const setAppHeaderHeightAttribute = (
  ownerId: string,
  heightPx: number,
): void => {
  if (!Number.isFinite(heightPx)) return;
  appHeaderHeightOwners.set(ownerId, {
    height: `${Math.max(0, heightPx)}px`,
    revision: ++appHeaderHeightRevision,
  });
  syncAppHeaderHeightAttribute();
};

export const clearAppHeaderHeightAttribute = (ownerId: string): void => {
  appHeaderHeightOwners.delete(ownerId);
  syncAppHeaderHeightAttribute();
};

const syncBottomOverlayInsetAttribute = (): void => {
  if (typeof document === "undefined") return;

  const inset = Math.max(0, ...bottomOverlayInsetOwners.values());
  if (inset > 0) {
    document.documentElement.dataset.bottomOverlayInset = `${inset}px`;
  } else {
    delete document.documentElement.dataset.bottomOverlayInset;
  }
};

/**
 * 画面の右下に重なるシートや下端バーの、操作ボタンの行の高さを知らせる。
 * 保存状態の表示が、その行に重ならない位置へ上がるために使う。
 */
export const setBottomOverlayInsetAttribute = (
  ownerId: string,
  insetPx: number,
): void => {
  if (!Number.isFinite(insetPx)) return;
  bottomOverlayInsetOwners.set(ownerId, Math.max(0, Math.ceil(insetPx)));
  syncBottomOverlayInsetAttribute();
};

export const clearBottomOverlayInsetAttribute = (ownerId: string): void => {
  bottomOverlayInsetOwners.delete(ownerId);
  syncBottomOverlayInsetAttribute();
};

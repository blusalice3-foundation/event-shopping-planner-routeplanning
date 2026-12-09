const footerHeightOwners = new Map<
  string,
  { height: string; revision: number }
>();
const appHeaderHeightOwners = new Map<
  string,
  { height: string; revision: number }
>();

const bottomOverlayInsetOwners = new Map<string, number>();
const bottomOverlaySheetOwners = new Set<string>();

let footerHeightRevision = 0;
let appHeaderHeightRevision = 0;

/**
 * The stylesheet turns these attributes into custom properties on the root
 * element, so every write restyles the whole document. Write only when the
 * value changes; the resulting attribute is the same.
 */
const writeRootHeightAttribute = (
  name: "footerHeight" | "appHeaderHeight",
  height: string | undefined,
): void => {
  const dataset = document.documentElement.dataset;
  if (height === undefined) {
    if (name in dataset) delete dataset[name];
  } else if (dataset[name] !== height) {
    dataset[name] = height;
  }
};

const syncFooterHeightAttribute = (): void => {
  if (typeof document === "undefined") return;

  const activeOwner = Array.from(footerHeightOwners.values()).sort(
    (left, right) => right.revision - left.revision,
  )[0];
  writeRootHeightAttribute("footerHeight", activeOwner?.height);
};

const syncAppHeaderHeightAttribute = (): void => {
  if (typeof document === "undefined") return;

  const activeOwner = Array.from(appHeaderHeightOwners.values()).sort(
    (left, right) => right.revision - left.revision,
  )[0];
  writeRootHeightAttribute("appHeaderHeight", activeOwner?.height);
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

  // シートが右下を覆っている間の印。狭い画面で「保存済み」の表示を隠すために使う。
  const sheetCovers = [...bottomOverlaySheetOwners].some(
    (ownerId) => (bottomOverlayInsetOwners.get(ownerId) ?? 0) > 0,
  );
  if (sheetCovers) {
    document.documentElement.dataset.bottomOverlaySheet = "";
  } else {
    delete document.documentElement.dataset.bottomOverlaySheet;
  }
};

/**
 * 画面の右下に重なるシートや下端バーの、操作ボタンの行の高さを知らせる。
 * 保存状態の表示が、その行に重ならない位置へ上がるために使う。
 */
export const setBottomOverlayInsetAttribute = (
  ownerId: string,
  insetPx: number,
  isSheet = false,
): void => {
  if (!Number.isFinite(insetPx)) return;
  bottomOverlayInsetOwners.set(ownerId, Math.max(0, Math.ceil(insetPx)));
  if (isSheet) bottomOverlaySheetOwners.add(ownerId);
  else bottomOverlaySheetOwners.delete(ownerId);
  syncBottomOverlayInsetAttribute();
};

export const clearBottomOverlayInsetAttribute = (ownerId: string): void => {
  bottomOverlayInsetOwners.delete(ownerId);
  bottomOverlaySheetOwners.delete(ownerId);
  syncBottomOverlayInsetAttribute();
};

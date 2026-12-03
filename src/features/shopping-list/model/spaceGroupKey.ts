import type { ShoppingItem } from "../../../types/item";
import {
  buildCandidatePlacementVisitKey,
  buildExecutionPlacementVisitKey,
  type ExecutionPlacementContext,
} from "../../../utils/executionPlacement";
import { getSpaceKey } from "../../../utils/spaceGrouping";

/**
 * 「スペース別」の見出しを見分けるキー（開閉の状態を覚えるキー）の作り方。
 *
 * 一覧の表示（`ShoppingList.tsx`）と「全て折りたたむ」の両方から使う。
 * 同じ規則を2か所に書かない（軽微な指摘 M17）。
 */
export type SpaceGroupColumn = "execute" | "candidate" | undefined;

/**
 * 候補列の一覧へ渡しているホール・マップ。候補列の一覧（`AppMainContent` の候補列の
 * `ShoppingList`）へはホール・マップを渡さないので、一覧の既定値（空のホール、マップなし）と同じ。
 */
export const CANDIDATE_COLUMN_PLACEMENT_CONTEXT: ExecutionPlacementContext = {
  mapData: null,
  hallDefinitions: [],
};

/**
 * 基本のキー。候補列は優先度で見出しを分けないので「ブロック-番号」、
 * 実行列は優先度があれば「ブロック-番号:優先度」。
 */
export const getLegacySpaceGroupKeyForItem = (
  item: ShoppingItem,
  columnType: SpaceGroupColumn,
): string => {
  const spaceKey = getSpaceKey(item.block, item.number);
  const priority =
    columnType === "candidate" ? "none" : item.priorityLevel || "none";

  return columnType === "candidate" || priority === "none"
    ? spaceKey
    : `${spaceKey}:${priority}`;
};

const buildPlacementVisitKey = (
  item: ShoppingItem,
  column: SpaceGroupColumn,
  placementContext: ExecutionPlacementContext,
) =>
  column === "candidate"
    ? buildCandidatePlacementVisitKey(item, placementContext)
    : buildExecutionPlacementVisitKey(item, placementContext);

/**
 * 同じ基本のキーの見出しが2つ以上になる（別々のホールなど、配置が分かれる）キーの一覧。
 * 一覧の再計算の条件に使うため、並べた JSON の文字列で返す。
 */
export const buildSpaceGroupCollisionSignature = (
  items: readonly ShoppingItem[],
  columnType: SpaceGroupColumn,
  placementContext: ExecutionPlacementContext,
): string => {
  const keys = new Map<string, Set<string>>();
  for (const item of items) {
    const key = getLegacySpaceGroupKeyForItem(item, columnType);
    const groups = keys.get(key) ?? new Set<string>();
    groups.add(buildPlacementVisitKey(item, columnType, placementContext));
    keys.set(key, groups);
  }
  return JSON.stringify(
    [...keys]
      .filter(([, groups]) => groups.size > 1)
      .map(([key]) => key)
      .sort(),
  );
};

/** 見出しのキーを求める関数。重なるキーにだけ、区別の文字列（配置の訪問キー）を付ける。 */
export const createSpaceGroupKeyResolver = (
  collisionSignature: string,
  placementContext: ExecutionPlacementContext,
) => {
  const collisions = new Set<string>(
    collisionSignature ? (JSON.parse(collisionSignature) as string[]) : [],
  );
  return (item: ShoppingItem, column: SpaceGroupColumn) => {
    const legacy = getLegacySpaceGroupKeyForItem(item, column);
    return collisions.has(legacy)
      ? `${legacy}@${buildPlacementVisitKey(item, column, placementContext)}`
      : legacy;
  };
};

/**
 * ある列に表示される品目の一覧から、その列の見出しのキーをすべて求める（「全て折りたたむ」用）。
 * `placementContext` は、その列の一覧（`ShoppingList`）へ渡しているホール・マップと同じものを渡す。
 */
export const collectSpaceGroupKeys = (
  items: readonly ShoppingItem[],
  columnType: SpaceGroupColumn,
  placementContext: ExecutionPlacementContext,
): string[] => {
  const resolveKey = createSpaceGroupKeyResolver(
    buildSpaceGroupCollisionSignature(items, columnType, placementContext),
    placementContext,
  );
  return [...new Set(items.map((item) => resolveKey(item, columnType)))];
};

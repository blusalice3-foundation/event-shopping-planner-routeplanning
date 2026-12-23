/**
 * 後回し・遅参のフェーズの訪問先の順。フェーズへ入る時点で、その時点の訪問先を、
 * 歩き始める場所から歩く距離が短くなる順に並べる（ホールと優先度をまたぐ）。
 * 実行モードと集中モードが、同じ計算を使う。
 *
 * 順は「訪問先のキーの並び」で持つ。キーは、日・スペース・優先度
 * （`buildExecutionVisitProjectionKey`）。並びに無いキーは、今の順のまま後ろに付く。
 */
import type { ShoppingItem } from "../types/item";
import type { DayMapData } from "../types/map";
import { resolveMapRouteCellForItem } from "./hallGrouping";
import { registerItemChanges } from "./itemIndex";
import {
  buildExecutionVisitProjectionKey,
  projectItemsToExecutionVisits,
} from "./visitProjection";
import { buildWalkGrid, type WalkCell } from "./walkDistances";
import { orderStopsByWalk } from "./walkOrder";

/** 1つの訪問先。`item` は、その訪問先の場所を地図で引くための代表のアイテム。 */
export interface DeferredPhaseStop {
  key: string;
  item: ShoppingItem;
}

const cellOf = (mapData: DayMapData, item: ShoppingItem): WalkCell | null => {
  const cell = resolveMapRouteCellForItem({ mapData, item })?.cell;
  return cell ? { row: cell.row, col: cell.col } : null;
};

/**
 * `stops`（今の順）のキーを、`startItem` の場所から歩く距離が短くなる順に並べる。
 * 地図に場所が無い訪問先は、今の順のまま後ろに付く。
 *
 * null：その日の地図が無い、または、地図に場所のある訪問先が1つも無い。
 * 呼び出した側は、今の順のまま表示する。
 */
export function planDeferredPhaseVisitOrder(input: {
  mapData: DayMapData | null | undefined;
  stops: readonly DeferredPhaseStop[];
  startItem?: ShoppingItem | null;
  now?: () => number;
  budgetMs?: number;
}): string[] | null {
  const { mapData } = input;
  if (!mapData || input.stops.length === 0) return null;
  const stops = input.stops.map((stop) => ({
    key: stop.key,
    cell: cellOf(mapData, stop.item),
  }));
  if (!stops.some((stop) => stop.cell !== null)) return null;
  return orderStopsByWalk({
    grid: buildWalkGrid(mapData),
    start: input.startItem ? cellOf(mapData, input.startItem) : null,
    stops,
    now: input.now,
    budgetMs: input.budgetMs,
  }).keys;
}

/**
 * 実行モードの「後回し」「遅参」の表示へ入る時点の順。
 *
 * `items` は、実行リストを、表示している順に並べたもの。歩き始める場所は、
 * 最後に購入状態を変えたアイテムの場所。分からないときは、リストの中で、
 * 購入状態が済んでいる（未購入・後回し・遅参でない）最後のアイテムの場所。
 */
export function planExecuteDeferredWalkOrder(input: {
  items: readonly ShoppingItem[];
  status: "Postpone" | "Late";
  mapData: DayMapData | null | undefined;
  lastChangedItemId?: string | null;
  now?: () => number;
  budgetMs?: number;
}): string[] | null {
  if (!input.mapData) return null;
  const stops = projectItemsToExecutionVisits(input.items)
    .filter((visit) =>
      visit.items.some((item) => item.purchaseStatus === input.status),
    )
    .map((visit) => ({ key: visit.key, item: visit.items[0]! }));
  if (stops.length === 0) return null;
  let startItem =
    input.lastChangedItemId == null
      ? undefined
      : input.items.find((item) => item.id === input.lastChangedItemId);
  if (!startItem)
    for (let index = input.items.length - 1; index >= 0; index--) {
      const status = input.items[index]!.purchaseStatus;
      if (status !== "None" && status !== "Postpone" && status !== "Late") {
        startItem = input.items[index];
        break;
      }
    }
  return planDeferredPhaseVisitOrder({
    mapData: input.mapData,
    stops,
    startItem: startItem ?? null,
    now: input.now,
    budgetMs: input.budgetMs,
  });
}

/**
 * `entries` を、キーが `order` にあるものから、その順に並べる。`order` に無い
 * キーのものは、今の順のまま後ろに付く。同じキーのものは、今の順のまま隣り合う。
 *
 * `order` が無い・空のとき、並びが変わらないときは、`entries` そのものを返す。
 */
export function applyVisitKeyOrder<T>(
  entries: T[],
  order: readonly string[] | null | undefined,
  keyOf: (entry: T) => string,
): T[] {
  if (!order || order.length === 0 || entries.length < 2) return entries;
  const rankByKey = new Map<string, number>();
  order.forEach((key, index) => {
    if (!rankByKey.has(key)) rankByKey.set(key, index);
  });
  const buckets = new Map<number, T[]>();
  const rest: T[] = [];
  for (const entry of entries) {
    const rank = rankByKey.get(keyOf(entry));
    if (rank === undefined) {
      rest.push(entry);
      continue;
    }
    const bucket = buckets.get(rank);
    if (bucket) bucket.push(entry);
    else buckets.set(rank, [entry]);
  }
  if (buckets.size === 0) return entries;
  const ordered: T[] = [];
  for (const rank of [...buckets.keys()].sort((a, b) => a - b))
    ordered.push(...buckets.get(rank)!);
  ordered.push(...rest);
  return ordered.every((entry, index) => entry === entries[index])
    ? entries
    : ordered;
}

/**
 * アイテムの一覧へ `applyVisitKeyOrder` を当てる。入力が同じ間は同じ配列を返し、
 * 中身だけが変わった（並びは同じ）ときは、変わった位置を次の計算へ伝える。
 */
export function createWalkOrderedItemsProjector() {
  let previousItems: ShoppingItem[] | undefined;
  let previousOrder: readonly string[] | undefined;
  let result: ShoppingItem[] = [];
  return (items: ShoppingItem[], order: readonly string[]): ShoppingItem[] => {
    if (items === previousItems && order === previousOrder) return result;
    const next = applyVisitKeyOrder(
      items,
      order,
      buildExecutionVisitProjectionKey,
    );
    if (previousItems && next !== items && next.length === result.length) {
      const changed: number[] = [];
      for (let index = 0; index < next.length; index++)
        if (next[index] !== result[index]) changed.push(index);
      registerItemChanges(result, next, changed);
    }
    previousItems = items;
    previousOrder = order;
    result = next;
    return result;
  };
}

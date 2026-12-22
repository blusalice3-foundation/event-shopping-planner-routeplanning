import type { DayMapData } from "../types/map";
import type { ShoppingItem } from "../types/item";
import { createLocationResolver } from "../features/consistency/domain/membership";
import { normalizeExecutionVisitDay } from "./visitProjection";
import { areMapRouteGroupKeysCompatible } from "./hallGrouping";
import type { MapRoutePoint } from "./mapRoutePoints";

export interface ValidateMapSmartInsertParams {
  anchorItemId: string;
  pendingItemIds: string[];
  routePoints: MapRoutePoint[];
}

export type MapSmartInsertValidationResult =
  | { ok: true }
  | {
      ok: false;
      reason: "anchor-not-found" | "pending-not-found" | "group-mismatch";
      message: string;
    };

export function validateMapSmartInsert(
  params: ValidateMapSmartInsertParams,
): MapSmartInsertValidationResult {
  const pointByItemId = new Map(
    params.routePoints.map((point) => [point.itemId, point]),
  );
  const anchorPoint = pointByItemId.get(params.anchorItemId);
  if (!anchorPoint) {
    return {
      ok: false,
      reason: "anchor-not-found",
      message:
        "選択した基準アイテムがルート上にありません。別のルート線または番号を選んでください。",
    };
  }

  const pendingGroupKeys: Array<string | null> = [];
  for (const itemId of params.pendingItemIds) {
    const point = pointByItemId.get(itemId);
    if (!point) {
      return {
        ok: false,
        reason: "pending-not-found",
        message:
          "追加対象が現在表示中のマップ上にありません。別の追加方法を選んでください。",
      };
    }
    pendingGroupKeys.push(point.groupKey);
  }

  if (!areMapRouteGroupKeysCompatible(anchorPoint.groupKey, pendingGroupKeys)) {
    return {
      ok: false,
      reason: "group-mismatch",
      message:
        "選択した位置は追加対象とホールまたは優先度が異なります。別のルート線または番号を選んでください。",
    };
  }

  return { ok: true };
}

// マップ方式の選択モードの案内と、番号の前か後かを聞くときの文言。
export const MAP_ROUTE_INSERT_HINT_TEXT =
  "ルート線を押すとその間へ、番号を押すとその後へ入ります。";
export const mapRouteInsertSideHintText = (order: number): string =>
  `${order}番は、前か後かを選べます。`;
export const mapRouteInsertVisitLabel = (
  order: number,
  space: string,
): string => (space === "" ? `${order}番` : `${order}番（${space}）`);
export const mapRouteInsertSideText = (visit: string): string =>
  `${visit}の前と後の、どちらへ入れますか？`;
export const MAP_ROUTE_INSERT_BEFORE_LABEL = "前へ";
export const MAP_ROUTE_INSERT_AFTER_LABEL = "後へ";
export const MAP_ROUTE_INSERT_SIDE_CANCEL_LABEL = "やめる";
/** 重なった訪問先の一覧で、前か後かを聞く訪問先の名前（「〜 の後」の代わり）。 */
export const mapRouteInsertSideCandidateLabel = (anchorLabel: string): string =>
  `${anchorLabel.replace(/ の後$/, "")} の前か後`;

/**
 * 番号を押したときに、前か後かを聞く訪問先。追加対象と同じホール・優先度の
 * 訪問先のうち、順路でいちばん先のもの。その前へは、線を押しても入れない
 * （線の手前の訪問先が、順路に無いか、別のホール・優先度になる）ので、番号で聞く。
 * 同じホール・優先度の訪問先が順路に無いときは null。
 */
export function findMapSmartInsertSideAnchor(params: {
  routePoints: MapRoutePoint[];
  pendingPoints: MapRoutePoint[];
}): MapRoutePoint | null {
  if (params.pendingPoints.length === 0) return null;
  const pendingGroupKeys = params.pendingPoints.map((point) => point.groupKey);
  let first: MapRoutePoint | null = null;
  for (const point of params.routePoints) {
    if (!areMapRouteGroupKeysCompatible(point.groupKey, pendingGroupKeys))
      continue;
    if (first === null || point.order < first.order) first = point;
  }
  return first;
}

/** Use the same map and location resolution for every insertion entry point. */
export function createNearbyVisitSelector(map: DayMapData) {
  const resolve = createLocationResolver(map);
  const blockKey = (block: DayMapData["blocks"][number]) =>
    JSON.stringify([
      block.name,
      block.startRow,
      block.startCol,
      block.endRow,
      block.endCol,
    ]);
  return (
    item: ShoppingItem,
    ids: readonly string[],
    items: ReadonlyMap<string, ShoppingItem>,
  ) => {
    const location = resolve(item);
    if (location.status !== "resolved") return [];
    const key = blockKey(location.location.block);
    const result: Array<{ item: ShoppingItem; visitIndex: number }> = [];
    ids.forEach((id, visitIndex) => {
      const existing = items.get(id);
      if (
        !existing ||
        normalizeExecutionVisitDay(existing.eventDate) !==
          normalizeExecutionVisitDay(item.eventDate)
      )
        return;
      const other = resolve(existing);
      if (
        other.status === "resolved" &&
        blockKey(other.location.block) === key &&
        Math.abs(other.location.numberValue - location.location.numberValue) <=
          3
      )
        result.push({ item: existing, visitIndex });
    });
    return result;
  };
}

import React, { useEffect, useMemo } from "react";
import { useRouteCalculation } from "../../features/map/routing/useRouteCalculation";
import type { ShoppingItem } from "../../types/item";
import type { DayMapData, HallDefinition, RouteSegment } from "../../types/map";
import { buildMapRouteExecuteItemIds } from "../../utils/mapRouteOrder";
import {
  resolveMapRoutePoints,
  type MapRoutePoint,
} from "../../utils/mapRoutePoints";

/** 一緒に描く経路の1つ：だれのものか、実行リスト、ホールの順番。 */
export interface MapRouteLayerSource {
  readonly ownerId: string;
  readonly executeItemIds: readonly string[];
  readonly hallOrder: readonly string[];
}

export interface MapRouteLayerResult {
  readonly points: MapRoutePoint[];
  readonly segments: RouteSegment[];
}

const NO_POINTS: MapRoutePoint[] = [];

/**
 * 一緒に描く経路の訪問先を、地図に表示しているホールについて求める。地図そのものの経路
 * （`MapView` の表示用の経路）と同じ手順：表示しているホールのアイテムだけを残し、ホールの順番で
 * 並べ、訪問先ごとの cell を決める。
 */
export function resolveMapRouteLayerPoints(params: {
  executeItemIds: readonly string[];
  hallOrder: readonly string[];
  /** 表示しているホールのアイテム（ホールを選んでいなければ、全部）。 */
  items: ShoppingItem[];
  /** 表示しているホールの地図。 */
  mapData: DayMapData;
  hallDefinitions: HallDefinition[];
  dayName: string;
  selectedHallId: string;
}): MapRoutePoint[] {
  const shown = new Set(params.items.map((item) => item.id));
  const itemIds = buildMapRouteExecuteItemIds({
    executeModeItemIds: params.executeItemIds.filter((id) => shown.has(id)),
    items: params.items,
    mapData: params.mapData,
    hallDefinitions: params.hallDefinitions,
    hallOrder: [...params.hallOrder],
    dayName: params.dayName,
  });
  return resolveMapRoutePoints({
    itemIds,
    items: params.items,
    mapData: params.mapData,
    hallDefinitions: params.hallDefinitions,
    dayName: params.dayName,
    selectedHallId: params.selectedHallId,
    requireCellInMap: false,
    respectManualHallMismatch: false,
  }).routePoints;
}

interface MapRouteLayerCalculationProps {
  layer: MapRouteLayerSource;
  items: ShoppingItem[];
  mapData: DayMapData;
  /** 経路を探す地図（地図そのものの経路と同じもの）。 */
  pathfindingMapData: DayMapData;
  hallDefinitions: HallDefinition[];
  dayName: string;
  selectedHallId: string;
  /** 線を表示しない間は、何も求めない。 */
  enabled: boolean;
  /** 求めた経路。この部品が無くなるときは null。 */
  onResult: (ownerId: string, result: MapRouteLayerResult | null) => void;
}

/**
 * 一緒に描く経路の1つを計算する（共有: 全員の回る順番。SHR-ROUTE-010）。何も描かず、結果を
 * `onResult` で返す。経路の数が変わるので、経路ごとに1つ置く。
 */
const MapRouteLayerCalculation: React.FC<MapRouteLayerCalculationProps> = ({
  layer,
  items,
  mapData,
  pathfindingMapData,
  hallDefinitions,
  dayName,
  selectedHallId,
  enabled,
  onResult,
}) => {
  const { ownerId, executeItemIds, hallOrder } = layer;
  const points = useMemo(
    () =>
      enabled
        ? resolveMapRouteLayerPoints({
            executeItemIds,
            hallOrder,
            items,
            mapData,
            hallDefinitions,
            dayName,
            selectedHallId,
          })
        : NO_POINTS,
    [
      dayName,
      enabled,
      executeItemIds,
      hallDefinitions,
      hallOrder,
      items,
      mapData,
      selectedHallId,
    ],
  );
  const segments = useRouteCalculation({
    kind: "pair",
    params: {
      displayMapData: pathfindingMapData,
      displayRoutePoints: points,
      mapInsertMapData: null,
      mapInsertRoutePoints: NO_POINTS,
      includeDisplayRoute: enabled,
      includeMapInsertRoute: false,
    },
  }).result.displayRouteSegments;

  useEffect(() => {
    onResult(ownerId, { points, segments });
  }, [onResult, ownerId, points, segments]);
  useEffect(() => () => onResult(ownerId, null), [onResult, ownerId]);
  return null;
};

export default MapRouteLayerCalculation;

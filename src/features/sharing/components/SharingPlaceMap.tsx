import React from "react";
import MapCanvas from "../../../components/map/MapCanvas";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import { useRouteCalculation } from "../../map/routing/useRouteCalculation";
import { MAX_ZOOM, MIN_ZOOM } from "../../../types/map";
import {
  getHallIdForItem,
  isManualHallCompatibleForMapRoute,
  resolveMapRouteCellForItem,
} from "../../../utils/hallGrouping";
import type { MapRouteHitResult } from "../../../utils/mapRouteHitTest";
import { buildSelectedHallRouteMapData } from "../../../utils/mapRouteMapData";
import { buildMapRouteExecuteItemIds } from "../../../utils/mapRouteOrder";
import {
  resolveMapRoutePoints,
  type MapRoutePoint,
} from "../../../utils/mapRoutePoints";
import { validateMapSmartInsert } from "../../../utils/mapSmartInsert";
import {
  PLACE_MAP_HERE_LEGEND_TEXT,
  PLACE_MAP_HINT_TEXT,
  PLACE_MAP_NO_CELL_TEXT,
  PLACE_MAP_NO_ROUTE_TEXT,
  PLACE_MAP_RECEIVED_LEGEND_TEXT,
  PLACE_MAP_SAME_PLACE_TEXT,
  PLACE_MAP_WAIT_TEXT,
  PLACE_MAP_ZOOM_IN_LABEL,
  PLACE_MAP_ZOOM_OUT_LABEL,
} from "../domain/handoffTexts";
import { buttonClass } from "./sharingUi";

const ZOOM_STEP = 20;
const noCell = (): void => {};

/**
 * The map of the day with the route of the execute list, as the smart
 * insertion of the map shows it (design 19.5): a press on a line or a number
 * of the route chooses the visit the received item is visited after. The
 * item's own space and the place the user last was at are marked.
 *
 * Shows the hall of the item where the day has halls; an item the map does
 * not resolve is placed with the list of the visits instead.
 */
export default function SharingPlaceMap({
  places,
  itemId,
  hereItemId,
  enabled,
  onPick,
}: {
  places: ExternalRoutePlaces;
  itemId: string;
  /** An item of the visit the user last was at; null when there is none. */
  hereItemId: string | null;
  enabled: boolean;
  /** The item of the route the received item is visited after. */
  onPick: (anchorItemId: string) => void;
}) {
  const { items, itemIds, halls, hallOrder } = places;
  const mapData = places.mapData!;
  const byId = React.useMemo(
    () => new Map(items.map((entry) => [entry.id, entry])),
    [items],
  );
  const item = byId.get(itemId);
  const dayName = item?.eventDate ?? "";
  const hallId = React.useMemo(
    () =>
      item && halls.length > 0
        ? getHallIdForItem(item, mapData, halls, items)
        : null,
    [item, mapData, halls, items],
  );
  const hall = halls.find((entry) => entry.id === hallId);
  const hallRoute = React.useMemo(
    () => (hall ? buildSelectedHallRouteMapData(mapData, hall) : null),
    [mapData, hall],
  );
  // With halls, the route of one hall is shown: the hall has to be known.
  const usable = !!item && (halls.length === 0 || hallRoute !== null);
  const selectedHallId = hallRoute && hall ? hall.id : "all";
  const resolution = hallRoute?.strictFilteredMapData ?? mapData;
  const pathfinding = hallRoute?.hallConstrainedPathfindingMapData ?? mapData;

  const { points, pending } = React.useMemo((): {
    points: MapRoutePoint[];
    pending: MapRoutePoint[];
  } => {
    if (!usable) return { points: [], pending: [] };
    const others = itemIds.filter((id) => {
      if (id === itemId) return false;
      const entry = byId.get(id);
      if (!entry) return false;
      if (selectedHallId === "all") return true;
      return (
        isManualHallCompatibleForMapRoute({
          item: entry,
          hallDefinitions: halls,
          selectedHallId,
        }) &&
        resolveMapRouteCellForItem({
          mapData: resolution,
          item: entry,
          requireCellInMap: true,
        }) !== null
      );
    });
    const common = {
      items,
      mapData: resolution,
      hallDefinitions: halls,
      dayName,
      selectedHallId,
    };
    const route = resolveMapRoutePoints({
      ...common,
      itemIds: buildMapRouteExecuteItemIds({
        ...common,
        executeModeItemIds: others,
        hallOrder,
      }),
      requireCellInMap: selectedHallId !== "all",
      respectManualHallMismatch: true,
    }).routePoints;
    const own = resolveMapRoutePoints({
      ...common,
      itemIds: [itemId],
      orderOffset: route.length,
      requireCellInMap: selectedHallId !== "all",
      respectManualHallMismatch: true,
    });
    return { points: route, pending: own.routePoints };
  }, [
    usable,
    itemIds,
    itemId,
    byId,
    selectedHallId,
    halls,
    resolution,
    items,
    dayName,
    hallOrder,
  ]);
  const routable = usable && pending.length === 1 && points.length >= 2;
  const calculation = useRouteCalculation({
    kind: "pair",
    params: {
      displayMapData: pathfinding,
      displayRoutePoints: [],
      mapInsertMapData: pathfinding,
      mapInsertRoutePoints: points,
      includeDisplayRoute: false,
      includeMapInsertRoute: routable,
    },
    constraint: hallRoute?.routePathConstraint.definition,
  });
  const segments = calculation.result.mapInsertRouteSegments;

  const [zoom, setZoom] = React.useState(100);
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const [candidates, setCandidates] = React.useState<MapRoutePoint[]>([]);
  // What was said of one item is not said of the next.
  React.useEffect(() => {
    setRefusal(null);
    setCandidates([]);
  }, [itemId, points]);

  const pick = (anchorItemId: string): void => {
    if (!enabled) return;
    const validation = validateMapSmartInsert({
      anchorItemId,
      pendingItemIds: [itemId],
      routePoints: [...points, ...pending],
    });
    setCandidates([]);
    if (!validation.ok) {
      setRefusal(validation.message);
      return;
    }
    setRefusal(null);
    onPick(anchorItemId);
  };
  const onHit = (hit: MapRouteHitResult): void => {
    if (!enabled) return;
    if (hit.type === "line") {
      pick(hit.fromItemId);
      return;
    }
    // Several visits at one number: which of them is asked.
    if (hit.duplicateCandidates.length > 1) {
      const ids = new Set(hit.duplicateCandidates.map((entry) => entry.itemId));
      setRefusal(null);
      setCandidates(points.filter((point) => ids.has(point.itemId)));
      return;
    }
    pick(hit.itemId);
  };

  const cellOf = (id: string | null): { row: number; col: number } | null => {
    const entry = id === null ? undefined : byId.get(id);
    return entry
      ? (resolveMapRouteCellForItem({ mapData, item: entry })?.cell ?? null)
      : null;
  };
  const received = cellOf(itemId);
  const here = cellOf(hereItemId);

  const trouble =
    !usable || pending.length !== 1
      ? PLACE_MAP_NO_CELL_TEXT
      : points.length < 2
        ? PLACE_MAP_NO_ROUTE_TEXT
        : calculation.pending
          ? PLACE_MAP_WAIT_TEXT
          : (calculation.error ??
            (segments.length === 0 ? PLACE_MAP_NO_ROUTE_TEXT : null));
  const ready = routable && !calculation.pending && segments.length > 0;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid="sharing-place-map"
      data-place-map-ready={ready}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span>{PLACE_MAP_HINT_TEXT}</span>
        <span>
          <span
            aria-hidden="true"
            className="mr-1 inline-block h-3 w-3 border-2 border-orange-600 align-middle"
          />
          {PLACE_MAP_HERE_LEGEND_TEXT}
        </span>
        <span>
          <span
            aria-hidden="true"
            className="mr-1 inline-block h-3 w-3 border-2 border-dashed border-purple-700 align-middle"
          />
          {PLACE_MAP_RECEIVED_LEGEND_TEXT}
        </span>
        <span className="ml-auto flex gap-1">
          <button
            type="button"
            className={buttonClass}
            aria-label={PLACE_MAP_ZOOM_OUT_LABEL}
            onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z - ZOOM_STEP))}
          >
            −
          </button>
          <button
            type="button"
            className={buttonClass}
            aria-label={PLACE_MAP_ZOOM_IN_LABEL}
            onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + ZOOM_STEP))}
          >
            ＋
          </button>
        </span>
      </div>
      {trouble !== null && (
        <p
          className="m-0 mt-1 shrink-0"
          data-testid="sharing-place-map-trouble"
        >
          {trouble}
        </p>
      )}
      {refusal !== null && (
        <p
          className="m-0 mt-1 shrink-0 font-bold"
          data-testid="sharing-place-map-refusal"
        >
          {refusal}
        </p>
      )}
      {candidates.length > 0 && (
        <div
          className="mt-1 flex shrink-0 flex-wrap items-center gap-1"
          data-testid="sharing-place-map-candidates"
        >
          <span>{PLACE_MAP_SAME_PLACE_TEXT}</span>
          {candidates.map((point) => (
            <button
              key={point.itemId}
              type="button"
              className={buttonClass}
              onClick={() => pick(point.itemId)}
            >
              {point.anchorLabel}
            </button>
          ))}
        </div>
      )}
      <div className="relative mt-1 min-h-0 flex-1 overflow-hidden rounded border border-slate-300 dark:border-slate-600">
        <MapCanvas
          mapData={hallRoute?.strictFilteredMapData ?? mapData}
          mapName={places.mapName ?? ""}
          eventDate={dayName}
          items={items}
          executeModeItemIds={itemIds}
          zoomLevel={zoom}
          onZoomChange={setZoom}
          isRouteVisible={ready}
          forceRouteVisible={ready}
          routePointsOverride={ready ? points : []}
          routeSegmentsOverride={ready ? segments : []}
          routeInsertSelectionActive={ready && enabled}
          onRouteInsertHit={onHit}
          onCellClick={noCell}
          selectedHall={hallRoute ? hall : undefined}
          highlightedCell={here}
          markedCell={received}
        />
      </div>
    </div>
  );
}

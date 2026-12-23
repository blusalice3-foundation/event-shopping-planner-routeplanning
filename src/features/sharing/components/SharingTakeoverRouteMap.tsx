import React from "react";
import MapCanvas from "../../../components/map/MapCanvas";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import { useRouteCalculation } from "../../map/routing/useRouteCalculation";
import type { ShoppingItem } from "../../../types/item";
import { MAX_ZOOM, MIN_ZOOM, type RouteSegment } from "../../../types/map";
import type { MapRoutePoint } from "../../../utils/mapRoutePoints";
import type { RouteVisitPoint } from "../../../utils/pathfinding";
import type { WalkCell } from "../domain/takeoverDistances";
import type { TakeoverOrderVisit } from "../domain/takeoverOrder";
import {
  TAKEOVER_CALCULATING_TEXT,
  TAKEOVER_MAP_ZOOM_IN_LABEL,
  TAKEOVER_MAP_ZOOM_OUT_LABEL,
  TAKEOVER_ROUTE_HINT_LATER_TEXT,
  TAKEOVER_ROUTE_HINT_TEXT,
  TAKEOVER_ROUTE_START_NOTE_TEXT,
  TAKEOVER_START_CANCEL_LABEL,
  TAKEOVER_START_PICKING_TEXT,
} from "../domain/takeoverTexts";
import { buttonClass } from "./sharingUi";

const ZOOM_STEP = 20;

/**
 * The map of the day with the order a takeover would bring (design 20.6):
 * the visits that are still to be gone to carry their turn, a line shows the
 * way, and a frame the place the way starts at. While the user chooses that
 * place (`picking`), a press on a cell names it (SHR-DEC-209); a press does
 * nothing otherwise, so that it is never mistaken for choosing items.
 *
 * `walk` is the way where it is not the order of the list (the postponed and
 * the late visits gone to after the others, SHR-DEC-226): a visit carries the
 * turn the way first comes to it at, and the line passes it again where the
 * way does.
 */
export default function SharingTakeoverRouteMap({
  places,
  items,
  visits,
  walk = null,
  phased = false,
  start,
  pending,
  picking,
  onPick,
  onCancelPick,
}: {
  places: ExternalRoutePlaces;
  /** The items of the visits, for the map to colour their spaces. */
  items: readonly ShoppingItem[];
  /** The list after the takeover; null while it is worked out. */
  visits: readonly TakeoverOrderVisit[] | null;
  /** The visits the way goes through, in its order; null: as `visits`. */
  walk?: readonly TakeoverOrderVisit[] | null;
  /** The way follows the phases: the hint says so. */
  phased?: boolean;
  start: WalkCell | null;
  pending: boolean;
  picking: boolean;
  onPick: (cell: WalkCell) => void;
  onCancelPick: () => void;
}) {
  const mapData = places.mapData!;
  const shown = React.useMemo(() => [...items], [items]);
  const through = walk ?? visits;
  // A visit carries the turn the way first comes to it at.
  const { points, pointByKey } = React.useMemo(() => {
    const byId = new Map(shown.map((item) => [item.id, item]));
    const points: MapRoutePoint[] = [];
    const pointByKey = new Map<string, MapRoutePoint>();
    for (const visit of through ?? []) {
      if (visit.done || !visit.cell || pointByKey.has(visit.key)) continue;
      const item = byId.get(visit.itemIds[0] ?? "");
      const point: MapRoutePoint = {
        itemId: visit.itemIds[0] ?? visit.key,
        row: visit.cell.row,
        col: visit.cell.col,
        order: points.length,
        priorityLevel: item?.priorityLevel || "none",
        groupKey: null,
        hallId: null,
        anchorLabel: item ? `${item.block}-${item.number}` : "",
      };
      points.push(point);
      pointByKey.set(visit.key, point);
    }
    return { points, pointByKey };
  }, [through, shown]);
  const startRow = start?.row ?? null;
  const startCol = start?.col ?? null;
  // The way: from the place it starts at, through the visits in their order
  // (a visit the way comes to twice is passed twice).
  const way = React.useMemo((): RouteVisitPoint[] => {
    const passed = (through ?? []).flatMap((visit): RouteVisitPoint[] => {
      const point = visit.done ? undefined : pointByKey.get(visit.key);
      return point
        ? [
            {
              row: point.row,
              col: point.col,
              priorityLevel: point.priorityLevel,
              itemId: point.itemId,
            },
          ]
        : [];
    });
    const first = passed[0];
    return startRow !== null &&
      startCol !== null &&
      !(first && first.row === startRow && first.col === startCol)
      ? [{ row: startRow, col: startCol }, ...passed]
      : passed;
  }, [through, pointByKey, startRow, startCol]);
  const calculation = useRouteCalculation({
    kind: "segments",
    mapData,
    points: way,
    enabled: way.length >= 2,
  });

  const [zoom, setZoom] = React.useState(100);
  // The map draws when it is rendered, not when its container changes size
  // (see `SharingPlaceMap`): the size is followed, and the numbers are handed
  // over anew so that the map draws again.
  const frame = React.useRef<HTMLDivElement>(null);
  const [frameSize, setFrameSize] = React.useState("");
  React.useEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() =>
      setFrameSize(`${element.clientWidth}x${element.clientHeight}`),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const drawn = React.useMemo(() => {
    void frameSize;
    return [...points];
  }, [points, frameSize]);
  // The map draws the numbers of a route only where the route has a segment:
  // while the way is worked out, or where it has none, one segment of a
  // single cell stands in, which draws no line.
  const segments = React.useMemo((): RouteSegment[] => {
    if (calculation.result.length > 0) return calculation.result;
    const first = drawn[0];
    return first
      ? [
          {
            fromRow: first.row,
            fromCol: first.col,
            toRow: first.row,
            toCol: first.col,
            path: [{ row: first.row, col: first.col }],
          },
        ]
      : [];
  }, [calculation.result, drawn]);
  const ids = React.useMemo(
    () => (visits ?? []).flatMap((visit) => [...visit.itemIds]),
    [visits],
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid="sharing-takeover-route-map"
      data-route-visits={points.length}
      data-route-segments={calculation.result.length}
      data-route-picking={picking}
      data-route-start={start ? `${start.row}-${start.col}` : ""}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {picking ? (
          <>
            <strong className="font-bold">{TAKEOVER_START_PICKING_TEXT}</strong>
            <button
              type="button"
              className={buttonClass}
              onClick={onCancelPick}
              data-testid="sharing-takeover-start-cancel"
            >
              {TAKEOVER_START_CANCEL_LABEL}
            </button>
          </>
        ) : (
          <span>
            {pending
              ? TAKEOVER_CALCULATING_TEXT
              : phased
                ? TAKEOVER_ROUTE_HINT_LATER_TEXT
                : TAKEOVER_ROUTE_HINT_TEXT}
            {start ? TAKEOVER_ROUTE_START_NOTE_TEXT : ""}
          </span>
        )}
        <span className="ml-auto flex gap-1">
          <button
            type="button"
            className={buttonClass}
            aria-label={TAKEOVER_MAP_ZOOM_OUT_LABEL}
            onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z - ZOOM_STEP))}
          >
            −
          </button>
          <button
            type="button"
            className={buttonClass}
            aria-label={TAKEOVER_MAP_ZOOM_IN_LABEL}
            onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + ZOOM_STEP))}
          >
            ＋
          </button>
        </span>
      </div>
      <div
        ref={frame}
        className="relative mt-1 min-h-0 flex-1 overflow-hidden rounded border border-slate-300 dark:border-slate-600"
      >
        <MapCanvas
          mapData={mapData}
          mapName={places.mapName ?? ""}
          eventDate={shown[0]?.eventDate ?? places.dayKey}
          items={shown}
          executeModeItemIds={ids}
          zoomLevel={zoom}
          onZoomChange={setZoom}
          isRouteVisible
          forceRouteVisible
          routePointsOverride={drawn}
          routeSegmentsOverride={segments}
          markedCell={start}
          onCellClick={(row, col) => {
            if (picking) onPick({ row, col });
          }}
        />
      </div>
    </div>
  );
}

import React from "react";
import MapCanvas from "../../../components/map/MapCanvas";
import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import type { ShoppingItem } from "../../../types/item";
import { MAX_ZOOM, MIN_ZOOM, type RouteSegment } from "../../../types/map";
import type { MapRoutePoint } from "../../../utils/mapRoutePoints";
import {
  TAKEOVER_MAP_HINT_TEXT,
  TAKEOVER_MAP_ZOOM_IN_LABEL,
  TAKEOVER_MAP_ZOOM_OUT_LABEL,
  takeoverMapMissingText,
  takeoverMapNoneText,
  takeoverMapPressText,
} from "../domain/takeoverTexts";
import { buttonClass } from "./sharingUi";
import { takeoverMapCells } from "./takeoverMapCells";

const ZOOM_STEP = 20;
const NO_SEGMENTS: RouteSegment[] = [];

/**
 * The map of the day with what is left of the paused member's list (design
 * 20.5): a press on a space chooses the items of the space that can be taken,
 * or takes them out again when all of them are chosen. A chosen space carries
 * a number, so that the choice does not depend on a colour alone. The items
 * the map has no place for are counted above it; the list chooses them.
 */
export default function SharingTakeoverMap({
  places,
  items,
  free,
  chosen,
  enabled,
  onToggle,
}: {
  places: ExternalRoutePlaces;
  /** The items that are left, in the order of the member's list. */
  items: readonly ShoppingItem[];
  /** Of them: the ones that can be taken now. */
  free: ReadonlySet<string>;
  /** The chosen items, in the order of the member's list. */
  chosen: readonly string[];
  enabled: boolean;
  /** A press on a space: the items of the space that can be taken. */
  onToggle: (itemIds: readonly string[]) => void;
}) {
  const mapData = places.mapData!;
  const shown = React.useMemo(() => [...items], [items]);
  const { cells, missing } = React.useMemo(
    () => takeoverMapCells(mapData, shown),
    [mapData, shown],
  );
  // One number for each chosen space, in the order of the member's list.
  const points = React.useMemo((): MapRoutePoint[] => {
    const byId = new Map(shown.map((item) => [item.id, item]));
    const seen = new Set<string>();
    const result: MapRoutePoint[] = [];
    for (const itemId of chosen) {
      const cell = cells.get(itemId);
      const item = byId.get(itemId);
      if (!cell || !item) continue;
      const key = `${cell.row}-${cell.col}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        itemId,
        row: cell.row,
        col: cell.col,
        order: result.length,
        priorityLevel: item.priorityLevel || "none",
        groupKey: null,
        hallId: null,
        anchorLabel: `${item.block}-${item.number}`,
      });
    }
    return result;
  }, [chosen, cells, shown]);

  const [zoom, setZoom] = React.useState(100);
  const [said, setSaid] = React.useState<string | null>(null);
  const chosenSet = React.useMemo(() => new Set(chosen), [chosen]);
  const onCell = (
    _row: number,
    _col: number,
    matching: ShoppingItem[],
  ): void => {
    if (!enabled || matching.length === 0) return;
    const first = matching[0]!;
    const space = `${first.block}-${first.number}`;
    const takeable = matching
      .map((item) => item.id)
      .filter((itemId) => free.has(itemId));
    if (takeable.length === 0) {
      setSaid(takeoverMapNoneText(space));
      return;
    }
    const all = takeable.every((itemId) => chosenSet.has(itemId));
    setSaid(takeoverMapPressText(space, takeable.length, !all));
    onToggle(takeable);
  };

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
  // The map draws the numbers of a route only where the route has a segment.
  // No line is wanted here (the order is the paused member's, not a way to
  // walk): one segment of a single cell stands in, which draws no line.
  const segments = React.useMemo((): RouteSegment[] => {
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
      : NO_SEGMENTS;
  }, [drawn]);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid="sharing-takeover-map"
      data-chosen-spaces={points.length}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span>{TAKEOVER_MAP_HINT_TEXT}</span>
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
      {missing.length > 0 && (
        <p
          className="m-0 mt-1 shrink-0 text-xs"
          data-testid="sharing-takeover-map-missing"
        >
          {takeoverMapMissingText(missing.length)}
        </p>
      )}
      <div
        ref={frame}
        className="relative mt-1 min-h-0 flex-1 overflow-hidden rounded border border-slate-300 dark:border-slate-600"
      >
        <MapCanvas
          mapData={mapData}
          mapName={places.mapName ?? ""}
          eventDate={shown[0]?.eventDate ?? places.dayKey}
          items={shown}
          executeModeItemIds={[...chosen]}
          zoomLevel={zoom}
          onZoomChange={setZoom}
          isRouteVisible
          forceRouteVisible
          routePointsOverride={drawn}
          routeSegmentsOverride={segments}
          onCellClick={onCell}
        />
      </div>
      {/* Below the map: what is said never moves the map. */}
      {said !== null && (
        <p
          className="m-0 mt-1 shrink-0"
          data-testid="sharing-takeover-map-said"
        >
          {said}
        </p>
      )}
    </div>
  );
}

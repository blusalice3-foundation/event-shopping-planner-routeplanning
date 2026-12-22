/**
 * Several routes on one map (sharing: the routes of all members of a room,
 * SHR-ROUTE-010). Every route is one colour. The colour never stands alone:
 * the device's own route is the only unbroken line, the others are broken
 * lines of different kinds, and every route has a character at its first
 * visit. Routes that run along the same aisle are moved apart, so that one
 * does not hide the other.
 */
import type { RouteSegment } from "../../../types/map";
import { routeBrokenLine } from "../../../utils/routeLinePatterns";
import {
  collectEdgeWithBridges,
  type BatchedPathRenderer,
  type CrossingInfo,
} from "../../../utils/routeRendering";

/** How a route is told from the others. */
export interface MapRouteLook {
  /** The colour of the line and of the mark. */
  readonly color: string;
  /** The character at the first visit of the route. */
  readonly mark: string;
}

/** A route drawn with the route of the map itself. */
export interface MapRouteLayer extends MapRouteLook {
  readonly key: string;
  /** Which of the broken lines: 0, 1, 2, … */
  readonly pattern: number;
  /** The visits of the route, in order. */
  readonly points: readonly { readonly row: number; readonly col: number }[];
  readonly segments: readonly RouteSegment[];
}

/** The dashes of a line: none for the unbroken one (`pattern` null). */
export const routeLayerDash = (
  pattern: number | null,
  lineWidth: number,
): number[] =>
  pattern === null
    ? []
    : routeBrokenLine(pattern).dash.map((length) => length * lineWidth);

/**
 * How far a route is moved, to the right and down by the same amount, so
 * that the routes of one aisle lie beside each other. `slot` is the place of
 * the route among `slotCount` (0 is the device's own). The places stay where
 * they are when a route is missing: a line does not jump as another arrives.
 */
export const routeLayerShift = (
  slot: number,
  slotCount: number,
  cellSize: number,
): number => (slot - (slotCount - 1) / 2) * Math.max(3, cellSize * 0.12);

export interface RouteLayerBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/**
 * Gathers the line of one route, with an arrowhead at the end of every leg
 * and a gap or an arch where the route crosses itself.
 */
export function collectRouteLayerLine(
  batcher: BatchedPathRenderer,
  route: {
    readonly segments: readonly RouteSegment[];
    readonly color: string;
    /** Null: the unbroken line. */
    readonly pattern: number | null;
  },
  options: {
    readonly cellSize: number;
    readonly lineWidth: number;
    readonly shift: number;
    readonly bounds: RouteLayerBounds;
    readonly crossingLookup: Map<string, CrossingInfo[]>;
    readonly bridgeParams: { gapRadius: number; archHeight: number };
  },
): void {
  const { cellSize, lineWidth, shift, bounds } = options;
  const collector = batcher.beginGroup(
    route.color,
    lineWidth,
    routeLayerDash(route.pattern, lineWidth),
  );
  route.segments.forEach((segment, segmentIndex) => {
    if (segment.path.length < 2) return;
    for (let index = 0; index < segment.path.length - 1; index++) {
      const from = segment.path[index];
      const to = segment.path[index + 1];
      const x1 = (from.col - 0.5) * cellSize + shift;
      const y1 = (from.row - 0.5) * cellSize + shift;
      const x2 = (to.col - 0.5) * cellSize + shift;
      const y2 = (to.row - 0.5) * cellSize + shift;
      if (x1 < bounds.minX && x2 < bounds.minX) continue;
      if (x1 > bounds.maxX && x2 > bounds.maxX) continue;
      if (y1 < bounds.minY && y2 < bounds.minY) continue;
      if (y1 > bounds.maxY && y2 > bounds.maxY) continue;
      collectEdgeWithBridges(
        collector,
        x1,
        y1,
        x2,
        y2,
        segmentIndex,
        index,
        options.crossingLookup,
        options.bridgeParams,
      );
    }
    const last = segment.path[segment.path.length - 1];
    const previous = segment.path[segment.path.length - 2];
    const endX = (last.col - 0.5) * cellSize + shift;
    const endY = (last.row - 0.5) * cellSize + shift;
    if (
      endX < bounds.minX ||
      endX > bounds.maxX ||
      endY < bounds.minY ||
      endY > bounds.maxY
    )
      return;
    const angle = Math.atan2(
      (last.row - previous.row) * cellSize,
      (last.col - previous.col) * cellSize,
    );
    const size = Math.max(6, cellSize * 0.25);
    batcher.addTriangle(
      route.color,
      endX,
      endY,
      endX - size * Math.cos(angle - Math.PI / 6),
      endY - size * Math.sin(angle - Math.PI / 6),
      endX - size * Math.cos(angle + Math.PI / 6),
      endY - size * Math.sin(angle + Math.PI / 6),
    );
  });
}

/** The mark of a route at its first visit. */
export interface RouteLayerMark extends MapRouteLook {
  readonly key: string;
  readonly row: number;
  readonly col: number;
  /** The place of the mark among the `count` marks of the same cell. */
  readonly index: number;
  readonly count: number;
}

/**
 * The marks of the routes: one for every route with a visit, at the cell of
 * its first visit. Routes that begin at the same cell get their marks side
 * by side, in the order given.
 */
export function placeRouteLayerMarks(
  routes: readonly (MapRouteLook & {
    readonly key: string;
    readonly points: readonly { readonly row: number; readonly col: number }[];
  })[],
): RouteLayerMark[] {
  const byCell = new Map<string, (typeof routes)[number][]>();
  for (const route of routes) {
    const first = route.points[0];
    if (!first) continue;
    const cell = `${first.row}-${first.col}`;
    const list = byCell.get(cell);
    if (list) list.push(route);
    else byCell.set(cell, [route]);
  }
  return [...byCell.values()].flatMap((list) =>
    list.map((route, index) => ({
      key: route.key,
      color: route.color,
      mark: route.mark,
      row: route.points[0].row,
      col: route.points[0].col,
      index,
      count: list.length,
    })),
  );
}

/**
 * Draws the mark of a route: a disc in the colour of the route with its
 * character, on the upper edge of the cell of the first visit, so that the
 * number of the visit in the middle of the cell stays readable.
 */
export function drawRouteLayerMark(
  ctx: CanvasRenderingContext2D,
  mark: RouteLayerMark,
  options: {
    readonly cellSize: number;
    readonly isDarkMode: boolean;
    /** Writes a text upright on a turned map. */
    readonly drawText: (text: string, x: number, y: number) => void;
  },
): void {
  const { cellSize } = options;
  const radius = Math.max(7, cellSize * 0.28);
  const x =
    (mark.col - 0.5) * cellSize +
    (mark.index - (mark.count - 1) / 2) * (radius * 2 + 2);
  const y = (mark.row - 1) * cellSize;
  // A ring in the colour of the ground keeps the disc apart from the lines.
  ctx.beginPath();
  ctx.fillStyle = options.isDarkMode ? "#0F172A" : "#FFFFFF";
  ctx.arc(x, y, radius + 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.fillStyle = mark.color;
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `bold ${Math.max(8, radius * 1.2)}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#FFFFFF";
  options.drawText(mark.mark, x, y);
}

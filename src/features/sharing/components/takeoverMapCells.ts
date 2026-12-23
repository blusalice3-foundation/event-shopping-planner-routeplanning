import type { ExternalRoutePlaces } from "../../consistency/domain/externalRoutes";
import type { ShoppingItem } from "../../../types/item";
import { resolveMapRouteCellForItem } from "../../../utils/hallGrouping";

/**
 * The cell of each of `items` on the map of the day, and the items the map
 * has no place for. The screen that takes a list over reads it to tell
 * whether the map can be offered; the map itself, to draw.
 */
export function takeoverMapCells(
  mapData: NonNullable<ExternalRoutePlaces["mapData"]>,
  items: readonly ShoppingItem[],
): { cells: Map<string, { row: number; col: number }>; missing: string[] } {
  const cells = new Map<string, { row: number; col: number }>();
  const missing: string[] = [];
  for (const item of items) {
    const cell = resolveMapRouteCellForItem({ mapData, item })?.cell;
    if (cell) cells.set(item.id, { row: cell.row, col: cell.col });
    else missing.push(item.id);
  }
  return { cells, missing };
}

import type { ShoppingItem } from "../../types/item";
import type { createLocationResolver } from "../../features/consistency/domain/membership";
import { normalizeMapRouteDayText } from "../../utils/mapRouteOrder";

export type ResolvedMapCellItem = {
  key: string;
  item: ShoppingItem;
};

/**
 * マップのセルと品目の照合。表示日の品目のうち、場所がマップ上の1つのセルに
 * 決まるものを、セルのキー（`行-列`）と組にして品目の並び順で返す。
 * マップのセル表示（MapCanvas）とセルポップアップの一覧（MapView）が共有する。
 */
export function resolveMapCellItems(
  items: readonly ShoppingItem[],
  dayName: string,
  resolveMapLocation: ReturnType<typeof createLocationResolver>,
): ResolvedMapCellItem[] {
  const resolvedItems: ResolvedMapCellItem[] = [];
  const normalizedDayName = normalizeMapRouteDayText(dayName);
  if (!normalizedDayName) return resolvedItems;

  items.forEach((item) => {
    const itemEventDate = normalizeMapRouteDayText(item.eventDate);
    if (itemEventDate !== normalizedDayName) return;

    const location = resolveMapLocation(item);
    if (location.status !== "resolved") return;
    const cell = location.location.cell;
    resolvedItems.push({ key: `${cell.row}-${cell.col}`, item });
  });

  return resolvedItems;
}

/** 指定したセル（`行-列`）に照合される品目の一覧。 */
export function selectMapCellItems(
  items: readonly ShoppingItem[],
  dayName: string,
  resolveMapLocation: ReturnType<typeof createLocationResolver>,
  row: number,
  col: number,
): ShoppingItem[] {
  const key = `${row}-${col}`;
  return resolveMapCellItems(items, dayName, resolveMapLocation)
    .filter((entry) => entry.key === key)
    .map((entry) => entry.item);
}

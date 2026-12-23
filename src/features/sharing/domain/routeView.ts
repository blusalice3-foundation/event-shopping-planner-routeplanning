/**
 * Another member's route as the map screen of this device draws it
 * (SHR-ROUTE-002): the received order is turned into the inputs of the
 * route calculation this device already has. Nothing here is saved; the
 * device's own execute list and hall order are not touched.
 */
import type { ShoppingItem } from "../../../types/item";
import type {
  DayMapData,
  HallDefinition,
  HallRouteSettings,
} from "../../../types/map";
import { resolveMapRouteCellForItem } from "../../../utils/hallGrouping";
import { sameDay } from "../../consistency/domain/context";
import { encodeHallGroup } from "../../consistency/domain/projection";
import {
  toLocalHallRef,
  type SharedHallGroup,
  type SharedRoute,
} from "./sharedMap";

export interface ViewedRoute {
  /** The member's execute list, without the items this device does not have. */
  executeItemIds: string[];
  /** The member's order of the halls and of the visits inside a hall. */
  hallRouteSettings: HallRouteSettings;
  /**
   * Items of the route this device cannot place (SHR-ROUTE-007): deleted
   * here, or with a block or number the map of the day does not have.
   */
  missingItemCount: number;
  /**
   * Items of the route another member took over from this one: left out of
   * the list and of the line (SHR-TAKE-019). The route itself is not changed.
   */
  takenOverCount: number;
  /** When the server took the route (milliseconds); null when not known. */
  updatedAt: number | null;
}

/** The route of `day` among a member's routes, or null when there is none. */
export function routeOfDay<Route extends Pick<SharedRoute, "dayKey">>(
  routes: readonly Route[] | null | undefined,
  day: string,
): Route | null {
  return routes?.find((route) => sameDay(route.dayKey, day)) ?? null;
}

/**
 * The inputs of the route calculation for a received route. `mapData` is the
 * map of the day on this device (null: the day has no map here, and no item
 * is counted as missing for its place).
 */
export function toViewedRoute(
  route: SharedRoute & { updatedAt?: number | null },
  context: {
    day: string;
    items: readonly ShoppingItem[];
    mapData: DayMapData | null;
    hallDefinitions: Readonly<Record<string, readonly HallDefinition[]>>;
    /** The items somebody took over from the member of the route. */
    takenOver?: ReadonlySet<string>;
  },
): ViewedRoute {
  const known = new Map(context.items.map((item) => [item.id, item]));
  const taken = context.takenOver;
  const takenOverCount = taken
    ? route.itemIds.filter((itemId) => known.has(itemId) && taken.has(itemId))
        .length
    : 0;
  // What is drawn: the items this device has, without the ones taken over.
  const byId = takenOverCount
    ? new Map([...known].filter(([itemId]) => !taken?.has(itemId)))
    : known;
  const group = (shared: SharedHallGroup): string =>
    encodeHallGroup({
      hall: shared.hall
        ? toLocalHallRef(shared.hall, context.hallDefinitions, context.day)
        : null,
      priority: shared.priority,
    });
  const executeItemIds = route.itemIds.filter((itemId) => byId.has(itemId));
  let missingItemCount =
    route.itemIds.length - executeItemIds.length - takenOverCount;
  if (context.mapData)
    for (const itemId of executeItemIds) {
      const item = byId.get(itemId)!;
      if (!resolveMapRouteCellForItem({ mapData: context.mapData, item }))
        missingItemCount += 1;
    }
  return {
    executeItemIds,
    hallRouteSettings: {
      hallOrder: route.hallOrder.map(group),
      hallVisitLists: route.hallVisitLists.map((list) => ({
        hallId: group(list.group),
        itemIds: list.itemIds.filter((itemId) => byId.has(itemId)),
      })),
    },
    missingItemCount,
    takenOverCount,
    updatedAt: route.updatedAt ?? null,
  };
}

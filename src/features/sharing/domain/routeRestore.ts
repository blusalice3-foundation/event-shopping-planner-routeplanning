/**
 * Bringing this account's own route back onto a device (protocol 5.9,
 * SHR-DEV-005): after a device was lost, another device of the same account
 * takes the execute list, the order of the halls and the order inside each
 * hall from what the room still holds. Pure: no Firebase, no IndexedDB.
 *
 * Only the account's own route is ever written into the event. The routes
 * of the other members are drawn and never saved (SHR-ROUTE-001).
 */
import type { ExternalRouteChange } from "../../../app/ports/ExternalRoutePort";
import { canonicalJson, type SharedRoute } from "./sharedMap";

/** The same text for the same route: what two routes are compared by. */
export const routeText = (route: SharedRoute): string =>
  canonicalJson({
    dayKey: route.dayKey,
    itemIds: route.itemIds,
    hallOrder: route.hallOrder,
    hallVisitLists: route.hallVisitLists,
  });

export type RouteRestoreStep =
  /** The device and the server hold the same route. */
  | "same"
  /** The server's route goes into the event without a question. */
  | "restore"
  /** Both hold a route and they differ: the user chooses. */
  | "ask"
  /** The server's route holds no item: the device's own is sent as usual. */
  | "send"
  /** Left as it is: the device has sent this day before, and nobody asked. */
  | "skip";

/**
 * What is done with the server's route of one day.
 *
 * `local`: the route of the day as this device would send it (null: it does
 * not fit a room). `neverSent`: this device has not sent the day's route
 * yet (it took the room in, or kept the day empty). `asked`: the user pressed
 * "サーバーの回る順番を取り込む".
 *
 * Without the user's request a day is looked at only while the device has
 * never sent it: an empty execute list takes the server's route, and a list
 * of its own that differs is asked about. Afterwards the device's route is
 * what it sends, as before.
 */
export function decideRouteRestore(input: {
  local: SharedRoute | null;
  server: SharedRoute;
  neverSent: boolean;
  asked: boolean;
}): RouteRestoreStep {
  const { local, server } = input;
  if (local && routeText(local) === routeText(server)) return "same";
  if (!input.neverSent && !input.asked) return "skip";
  if (!server.itemIds.length) return "send";
  return local && !local.itemIds.length ? "restore" : "ask";
}

/**
 * The server's route as the application takes it in. The halls are named as
 * the room names them; the application turns them into its own names and
 * leaves out the items and halls this device does not have.
 */
export const toRouteChange = (route: SharedRoute): ExternalRouteChange => ({
  day: route.dayKey,
  executeItemIds: [...route.itemIds],
  hallOrder: route.hallOrder.map((group) => ({
    hall: group.hall ? { ...group.hall } : null,
    priority: group.priority,
  })),
  hallVisitLists: route.hallVisitLists.map((list) => ({
    group: {
      hall: list.group.hall ? { ...list.group.hall } : null,
      priority: list.group.priority,
    },
    itemIds: [...list.itemIds],
  })),
});

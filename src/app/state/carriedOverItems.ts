import { createContext, useContext } from "react";
import {
  NO_CARRIED_OVER_ITEMS,
  type CarriedOverItemIds,
} from "../../utils/carriedOverItems";

/**
 * The items of the open event that the user of this device took over from
 * someone else and has not dealt with (`utils/carriedOverItems`). A feature
 * that knows them provides the set; the screens that count what is bought
 * and what is left only read it. The same object until the set changes.
 */
export const CarriedOverItemsContext = createContext<CarriedOverItemIds>(
  NO_CARRIED_OVER_ITEMS,
);

// Only a build with a feature that provides the set reads the context. In
// other builds the screens get the empty set without reading anything.
// (Tests read it, so that the screens can be tested with such items.)
const CARRIED_OVER_ITEMS_BUILT_IN: boolean =
  import.meta.env.VITE_SHARING_ENABLED === "true" ||
  import.meta.env.MODE === "test";

const useIdsFromContext = (): CarriedOverItemIds =>
  useContext(CarriedOverItemsContext);
const useNoIds = (): CarriedOverItemIds => NO_CARRIED_OVER_ITEMS;

/** The carried-over items of the open event; the empty set when it has none. */
export const useCarriedOverItemIds: () => CarriedOverItemIds =
  CARRIED_OVER_ITEMS_BUILT_IN ? useIdsFromContext : useNoIds;

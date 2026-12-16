import type { EventConsistencyV1 } from "../../types/consistency";
import type { ExecuteModeItems, ShoppingItem } from "../../types/item";
import type { DayMapData, HallDefinition } from "../../types/map";

/**
 * Lets a feature read the maps, halls and per-day settings of an event, and
 * bring received ones into it (sharing: what the host of a room distributes).
 * Like `ExternalItemChangePort`, such a change takes the queue of every
 * other change and nothing that belongs to a user's operation.
 */
export interface ExternalEventMapSource {
  items: readonly ShoppingItem[];
  /** By map name. The values are the saved objects: never change them. */
  maps: Readonly<Record<string, DayMapData>>;
  /** By map name, and by `__mapless__:<day>` for the simple halls of a day. */
  hallDefinitions: Readonly<Record<string, readonly HallDefinition[]>>;
  consistency: EventConsistencyV1 | undefined;
  executeModeItems: Readonly<ExecuteModeItems>;
}

/** A hall as the sender names it. A simple hall belongs to the day itself. */
export type ExternalHallRef =
  | { kind: "map"; mapKey: string; hallId: string }
  | { kind: "simple"; hallId: string };

export interface ExternalMapLayoutChanges {
  /**
   * Maps to put in place, with their halls. `data` null keeps the map this
   * device has and replaces its halls only; a map this device does not have
   * is then left out.
   */
  maps: ReadonlyArray<{
    mapKey: string;
    data: DayMapData | null;
    halls: readonly HallDefinition[];
  }>;
  /**
   * The settings of days, or null to leave every day as it is. Only what the
   * sender manages is replaced: the map of the day, the simple halls and the
   * hall chosen for an item. The order of the halls and of the visits stays
   * this device's own and is brought in line by the app's own rules.
   */
  days: ReadonlyArray<{
    day: string;
    selectedMapKey: string | null;
    simpleHalls: readonly HallDefinition[];
    assignments: ReadonlyArray<{ itemId: string; hall: ExternalHallRef }>;
  }> | null;
}

export interface ExternalMapLayoutPort {
  /** The saved state of an event; null when there is no such event. */
  readEventMaps(eventName: string): ExternalEventMapSource | null;
  /**
   * Asks for a change of one event. `compute` is called with the event as it
   * is saved at that moment (it may be called more than once) and returns
   * null when nothing is to be changed. Rejects when the change could not be
   * saved; nothing is shown to the user. The display position of a map is
   * kept unless its range of cells changed, and its rotation always.
   */
  applyMapLayout(
    eventName: string,
    compute: (
      current: ExternalEventMapSource,
    ) => ExternalMapLayoutChanges | null,
  ): Promise<void>;
}

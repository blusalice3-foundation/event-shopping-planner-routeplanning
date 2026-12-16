import type { HallRouteSettings } from "../../types/map";

/**
 * A route that is not this device's own, shown on the map screen in place of
 * it (sharing: the route of another member of a room). The map screen draws
 * it with the route calculation it already has, and changes nothing of the
 * device's own execute list or hall order while it is shown.
 */
export interface ExternalRouteView {
  /** The event and the day the route belongs to. */
  readonly eventName: string;
  readonly day: string;
  /**
   * Whose route it is, as the source of the route names them (sharing: the
   * member's ID). While the route is shown, the map leaves the marks of this
   * member out: the line and the visits show what the member holds.
   */
  readonly ownerId?: string;
  /** The execute list to draw, in order. */
  readonly executeItemIds: string[];
  /** The order of the halls and of the visits inside a hall. */
  readonly hallRouteSettings: HallRouteSettings;
  /** Shown when a change of the execute list is refused while it is on. */
  readonly refusal: string;
  /**
   * The list of the visits of this route, in its order: read only, shown by
   * the map screen beside the map. `heading` says whose route it is, and
   * `note` what is known about it (how many visits, when it was last changed).
   */
  readonly list: {
    readonly heading: string;
    readonly note?: string;
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
  };
}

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
  /** The execute list to draw, in order. Not used with `together`. */
  readonly executeItemIds: string[];
  /**
   * The order of the halls and of the visits inside a hall. Not used with
   * `together`.
   */
  readonly hallRouteSettings: HallRouteSettings;
  /** Shown when a change of the execute list is refused while it is on. */
  readonly refusal: string;
  /**
   * The list of the visits of this route, in its order: read only, shown by
   * the map screen beside the map. `heading` says whose route it is, and
   * `note` what is known about it (how many visits, when it was last changed).
   * Null when there is no such list (`together`).
   */
  readonly list: {
    readonly heading: string;
    readonly note?: string;
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
  } | null;
  /**
   * Every route at once (sharing: the routes of all members of a room). The
   * device's own route stays the route of the map, drawn in the way `self`
   * says, and the routes of `others` are drawn with it. Changes of the
   * execute list are refused all the same.
   */
  readonly together?: {
    readonly self: ExternalRouteLook;
    readonly others: readonly ExternalRouteLayer[];
  };
}

/**
 * How one of several routes on the map is told from the others: a colour,
 * and a character drawn at its first visit, so that the colour never stands
 * alone.
 */
export interface ExternalRouteLook {
  /** The colour of the line, as a canvas takes it. */
  readonly color: string;
  /** The character drawn at the first visit of the route. */
  readonly mark: string;
}

/** A route drawn on the map together with the route of the map itself. */
export interface ExternalRouteLayer extends ExternalRouteLook {
  /** Whose route it is, as the source of the route names them. */
  readonly ownerId: string;
  /**
   * Which of the broken lines the route is drawn with: 0, 1, 2, … in the
   * order of the people. The device's own route is the only unbroken line.
   */
  readonly pattern: number;
  /** The execute list to draw, in order. */
  readonly executeItemIds: string[];
  /** The order of the halls. */
  readonly hallOrder: string[];
}

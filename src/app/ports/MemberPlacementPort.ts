/**
 * The items the other members of a shared room hold in their execute lists,
 * as the screens outside sharing read them: the candidate list (which may
 * hide them) and the map (which marks their cells).
 *
 * The values are worked out by sharing from the routes the members send. A
 * mark is no lock: nothing here stops an item from being put into this
 * device's own execute list.
 */

/** One other member who holds an item. */
export interface ExternalPlacementMember {
  readonly uid: string;
  readonly nickname: string;
  /** The first character of the nickname. */
  readonly initial: string;
  /** The member's colour, as a CSS colour a canvas can draw. */
  readonly color: string;
  /**
   * The member was not confirmed for a while: the mark is drawn dashed, and
   * the candidate list does not hide what only such members hold.
   */
  readonly unconfirmed: boolean;
  /**
   * The member is marked as paused for the day of the item: the mark of a
   * row is drawn dashed with "止", that of a map cell with a slash, and the
   * item counts as not taken by this member. Absent unless true.
   */
  readonly paused?: true;
}

/** The marks of the event that is shared, for the map. */
export interface ExternalMemberPlacements {
  /**
   * Item ID to the other members who hold the item, in the order of the
   * room. The same object until a mark changes.
   */
  readonly byItem: ReadonlyMap<string, readonly ExternalPlacementMember[]>;
  /**
   * Item ID to what an open offer to hand the item over is to this device's
   * user: one it can answer, one it made, or one between other members.
   * Absent without such an item. The same object until an offer changes.
   */
  readonly handoffByItem?: ReadonlyMap<string, ExternalHandoffMark>;
}

/** An open offer to hand an item over, as the map marks its cell. */
export type ExternalHandoffMark = "incoming" | "outgoing" | "other";

/**
 * The set the candidate list gets while it hides nothing: always this same
 * object, so the calculation of the list sees no change.
 */
export const NO_HIDDEN_ITEM_IDS: ReadonlySet<string> = new Set<string>();

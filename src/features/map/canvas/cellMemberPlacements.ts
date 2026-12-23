/**
 * The marks of the map cells for the items other members of a shared room
 * hold in their execute lists (SHR-DEC-034): what a cell shows, and how it is
 * drawn. They are kept apart from the state of the cells, so a change of a
 * mark works nothing of the cells out again.
 */
import type {
  ExternalHandoffMark,
  ExternalPlacementMember,
} from "../../../app/ports/MemberPlacementPort";

/** A room has five members: at most four others hold an item. */
export const CELL_PLACEMENT_MEMBER_LIMIT = 4;

export interface CellMemberPlacement {
  /** The items of the cell that other members hold. */
  readonly otherPlacedCount: number;
  /**
   * Every item of the cell that is not in this device's own execute list is
   * held by a confirmed member who is not paused: nothing here is left
   * without a taker.
   */
  readonly otherPlacedAllOpen: boolean;
  /** An item of this device's own execute list is held by another member too. */
  readonly otherPlacedOverlap: boolean;
  /** Who holds them, in the order of the room. */
  readonly otherPlacedMembers: readonly ExternalPlacementMember[];
  /** Each of those members was not confirmed for a while, or is paused. */
  readonly allUnconfirmed: boolean;
}

export const NO_CELL_MEMBER_PLACEMENTS: ReadonlyMap<
  string,
  CellMemberPlacement
> = new Map<string, CellMemberPlacement>();

/**
 * The marks by cell key. Cells without a held item are left out, and with no
 * mark at all the result is always the same empty map.
 */
export function buildCellMemberPlacements(
  cellItems: Iterable<{
    readonly key: string;
    readonly item: { readonly id: string };
  }>,
  byItem: ReadonlyMap<string, readonly ExternalPlacementMember[]>,
  ownItemIds: ReadonlySet<string>,
): ReadonlyMap<string, CellMemberPlacement> {
  if (byItem.size === 0) return NO_CELL_MEMBER_PLACEMENTS;
  interface Draft {
    count: number;
    open: number;
    openTaken: number;
    overlap: boolean;
    members: Map<string, ExternalPlacementMember>;
  }
  const drafts = new Map<string, Draft>();
  for (const { key, item } of cellItems) {
    let draft = drafts.get(key);
    if (!draft) {
      draft = {
        count: 0,
        open: 0,
        openTaken: 0,
        overlap: false,
        members: new Map(),
      };
      drafts.set(key, draft);
    }
    const own = ownItemIds.has(item.id);
    if (!own) draft.open++;
    const holders = byItem.get(item.id);
    if (!holders?.length) continue;
    draft.count++;
    if (own) draft.overlap = true;
    else if (holders.some((member) => !member.unconfirmed && !member.paused))
      draft.openTaken++;
    for (const member of holders)
      if (!draft.members.has(member.uid)) draft.members.set(member.uid, member);
  }
  const result = new Map<string, CellMemberPlacement>();
  for (const [key, draft] of drafts) {
    if (draft.count === 0) continue;
    const members = [...draft.members.values()];
    result.set(key, {
      otherPlacedCount: draft.count,
      otherPlacedAllOpen: draft.open > 0 && draft.openTaken === draft.open,
      otherPlacedOverlap: draft.overlap,
      otherPlacedMembers: members.slice(0, CELL_PLACEMENT_MEMBER_LIMIT),
      allUnconfirmed: members.every(
        (member) => member.unconfirmed || member.paused === true,
      ),
    });
  }
  return result.size === 0 ? NO_CELL_MEMBER_PLACEMENTS : result;
}

/** The letter of a paused member, as the rows show it (SHR-DEC-215). */
export const CELL_PAUSED_LETTER = "止";

/**
 * What the mark of a cell says beside its square: two initials, or a number;
 * "止" follows a paused member (after the number: one of them is paused).
 */
export const cellMemberPlacementLabel = (
  members: readonly ExternalPlacementMember[],
): string =>
  members.length <= 2
    ? members
        .map(
          (member) =>
            `${member.initial}${member.paused ? CELL_PAUSED_LETTER : ""}`,
        )
        .join("")
    : `${members.length}人${
        members.some((member) => member.paused) ? CELL_PAUSED_LETTER : ""
      }`;

export interface CellMarkGeometry {
  /** The side of the square. */
  readonly size: number;
  readonly left: number;
  readonly top: number;
}

/**
 * Where the square goes: the lower left corner of the cell, as large and as
 * far from the corner as the priority dots of the upper corners (18% of the
 * shorter side, a radius of 3 to 7).
 */
export function cellMemberPlacementGeometry(rect: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}): CellMarkGeometry {
  const radius = Math.max(
    3,
    Math.min(7, Math.min(rect.width, rect.height) * 0.18),
  );
  const inset = Math.max(2, radius * 0.6);
  const size = radius * 2;
  return {
    size,
    left: rect.x + inset,
    top: rect.y + rect.height - inset - size,
  };
}

type MarkContext = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "fillRect"
  | "strokeRect"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "stroke"
  | "setLineDash"
  | "measureText"
  | "translate"
  | "rotate"
  | "strokeText"
  | "fillText"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "lineJoin"
  | "font"
  | "textAlign"
  | "textBaseline"
>;

/**
 * Draws the mark of one cell: a square in the lower left corner.
 *
 * - hollow: only some of the open items are held; filled: all of them;
 * - a second frame: an item of this device's own execute list is held too;
 * - a dashed frame: none of the members was confirmed for a while, or each
 *   of them is paused;
 * - a slash through the square: one of the members is paused (SHR-DEC-238).
 *   The shape tells a paused member from one who was not confirmed, and it
 *   shows in a cell an active member holds too;
 * - the member's colour for one member, a neutral grey for more.
 *
 * With `label`, the initials (or the number) of the members follow along the
 * lower edge when the cell has room; the lower right corner stays free. When
 * they have no room and a member is paused, "止" alone is written if it has.
 */
export function drawCellMemberPlacement(
  ctx: MarkContext,
  placement: CellMemberPlacement,
  rect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  options: {
    readonly isDarkMode: boolean;
    readonly label: boolean;
    /** The rotation of the map: the label is drawn upright. */
    readonly rotationRadians?: number;
  },
): void {
  const members = placement.otherPlacedMembers;
  if (members.length === 0) return;
  const { size, left, top } = cellMemberPlacementGeometry(rect);
  const radius = size / 2;
  // A grey that shows on the ground of the cells in either display.
  const color =
    members.length === 1
      ? members[0].color
      : options.isDarkMode
        ? "#CBD5E1"
        : "#334155";
  const ground = options.isDarkMode
    ? "rgba(15, 23, 42, 0.9)"
    : "rgba(255, 255, 255, 0.95)";
  ctx.save();
  ctx.lineJoin = "miter";
  // The ground of the mark, so that it shows on a cell of any colour.
  ctx.fillStyle = ground;
  ctx.fillRect(left - 1, top - 1, size + 2, size + 2);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  const dash = (line: number): number[] =>
    placement.allUnconfirmed ? [line * 1.5, line] : [];
  let innerLeft = left;
  let innerTop = top;
  let innerSize = size;
  if (placement.otherPlacedOverlap) {
    const thin = Math.max(1, radius * 0.25);
    ctx.lineWidth = thin;
    ctx.setLineDash(dash(thin));
    ctx.strokeRect(left + thin / 2, top + thin / 2, size - thin, size - thin);
    const step = thin + Math.max(1, radius * 0.2);
    innerLeft += step;
    innerTop += step;
    innerSize -= step * 2;
  }
  if (placement.otherPlacedAllOpen) {
    ctx.fillRect(innerLeft, innerTop, innerSize, innerSize);
  } else {
    const line = Math.max(1, Math.min(radius * 0.4, innerSize / 3));
    ctx.lineWidth = line;
    ctx.setLineDash(dash(line));
    ctx.strokeRect(
      innerLeft + line / 2,
      innerTop + line / 2,
      innerSize - line,
      innerSize - line,
    );
  }
  ctx.setLineDash([]);
  const paused = members.some((member) => member.paused === true);
  if (paused) {
    // From the lower left corner to the upper right one, inside the square:
    // in the colour on a hollow square, in the ground on a filled one.
    const line = Math.max(1, Math.min(radius * 0.4, innerSize / 3));
    ctx.lineWidth = line;
    ctx.strokeStyle = placement.otherPlacedAllOpen ? ground : color;
    ctx.beginPath();
    ctx.moveTo(innerLeft + line / 2, innerTop + innerSize - line / 2);
    ctx.lineTo(innerLeft + innerSize - line / 2, innerTop + line / 2);
    ctx.stroke();
  }
  if (options.label) {
    const fontSize = Math.max(7, Math.min(11, size * 0.9));
    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    const gap = 2;
    const inset = left - rect.x;
    // The lower right corner is kept free for a later mark.
    const limit = rect.x + rect.width - inset - size;
    const full = cellMemberPlacementLabel(members);
    // Without room for the whole label, the letter of the pause alone.
    const texts = paused ? [full, CELL_PAUSED_LETTER] : [full];
    for (const text of texts) {
      const width = ctx.measureText(text).width;
      if (left + size + gap + width > limit) continue;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.translate(left + size + gap + width / 2, top + size / 2);
      if (options.rotationRadians) ctx.rotate(-options.rotationRadians);
      ctx.lineWidth = 2;
      ctx.strokeStyle = ground;
      ctx.strokeText(text, 0, 0);
      ctx.fillStyle = options.isDarkMode ? "#F8FAFC" : "#0F172A";
      ctx.fillText(text, 0, 0);
      break;
    }
  }
  ctx.restore();
}

// ── the mark of an open offer to hand an item over (SHR-HAND-011) ───────

export const NO_CELL_HANDOFF_MARKS: ReadonlyMap<string, ExternalHandoffMark> =
  new Map<string, ExternalHandoffMark>();

const HANDOFF_MARK_RANK: Readonly<Record<ExternalHandoffMark, number>> = {
  incoming: 2,
  outgoing: 1,
  other: 0,
};

/**
 * The mark of an open offer by cell key: of the items of a cell, an offer
 * this device's user can answer comes before one it made, and that before
 * one between other members. With no offer at all the result is always the
 * same empty map.
 */
export function buildCellHandoffMarks(
  cellItems: Iterable<{
    readonly key: string;
    readonly item: { readonly id: string };
  }>,
  byItem: ReadonlyMap<string, ExternalHandoffMark> | undefined,
): ReadonlyMap<string, ExternalHandoffMark> {
  if (!byItem || byItem.size === 0) return NO_CELL_HANDOFF_MARKS;
  const result = new Map<string, ExternalHandoffMark>();
  for (const { key, item } of cellItems) {
    const mark = byItem.get(item.id);
    if (!mark) continue;
    const known = result.get(key);
    if (!known || HANDOFF_MARK_RANK[mark] > HANDOFF_MARK_RANK[known])
      result.set(key, mark);
  }
  return result.size === 0 ? NO_CELL_HANDOFF_MARKS : result;
}

/**
 * Where the mark goes: the lower right corner of the cell, the mirror image
 * of the square of the lower left corner.
 */
export function cellHandoffMarkGeometry(rect: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}): CellMarkGeometry {
  const left = cellMemberPlacementGeometry(rect);
  return {
    size: left.size,
    left: rect.x + rect.width - (left.left - rect.x) - left.size,
    top: left.top,
  };
}

type HandoffMarkContext = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "closePath"
  | "fill"
  | "stroke"
  | "setLineDash"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "lineJoin"
>;

/**
 * Draws the mark of an open offer: a diamond in the lower right corner (the
 * square of the other corner tells who holds an item; the shape tells them
 * apart, not the colour).
 *
 * - filled: an offer this device's user can answer;
 * - hollow: an offer the user made;
 * - hollow with a dashed frame: an offer between other members.
 */
export function drawCellHandoffMark(
  ctx: HandoffMarkContext,
  mark: ExternalHandoffMark,
  rect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  options: { readonly isDarkMode: boolean },
): void {
  const { size, left, top } = cellHandoffMarkGeometry(rect);
  const half = size / 2;
  const centerX = left + half;
  const centerY = top + half;
  const diamond = (radius: number): void => {
    ctx.beginPath();
    ctx.moveTo(centerX, centerY - radius);
    ctx.lineTo(centerX + radius, centerY);
    ctx.lineTo(centerX, centerY + radius);
    ctx.lineTo(centerX - radius, centerY);
    ctx.closePath();
  };
  const ground = options.isDarkMode
    ? "rgba(15, 23, 42, 0.9)"
    : "rgba(255, 255, 255, 0.95)";
  const color = options.isDarkMode ? "#FBBF24" : "#92400E";
  ctx.save();
  ctx.lineJoin = "miter";
  // The ground of the mark, so that it shows on a cell of any colour.
  diamond(half + 1);
  ctx.fillStyle = ground;
  ctx.fill();
  const line = Math.max(1, half * 0.3);
  diamond(half - line / 2);
  ctx.lineWidth = line;
  ctx.strokeStyle = color;
  ctx.setLineDash(mark === "other" ? [line * 1.5, line] : []);
  if (mark === "incoming") {
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

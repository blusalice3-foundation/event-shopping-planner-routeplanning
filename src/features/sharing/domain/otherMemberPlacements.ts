/**
 * Which other members of a room hold an item in their execute lists
 * (SHR-DEC-034). Worked out on each device from the routes the members send
 * (protocol 3.11): no document, field or rule exists for it.
 *
 * A mark says "the route this member last sent contains the item". It is not
 * a lock (SHR-DEC-035): nothing here stops an item from being put into this
 * device's own execute list.
 *
 * Everything in this file is a pure calculation: the same routes, members and
 * time give the same result.
 */
import { MEMBER_COLORS, type MemberColor } from "./roomDocuments";

/**
 * A member who was not confirmed for longer than this counts as
 * "unconfirmed": the mark is drawn dashed, and the filter of the candidate
 * list no longer hides what only such members hold.
 */
export const MEMBER_UNCONFIRMED_MS = 15 * 60_000;

/** A route of one day as far as the marks need it. */
export interface PlacementRoute {
  readonly dayKey: string;
  readonly itemIds: readonly string[];
  /** When the server took the route (milliseconds); null when not known. */
  readonly updatedAt: number | null;
}

/** One other member's execute list that holds the item. */
export interface OtherMemberPlacement {
  /** The member who holds the item (never this device's own account). */
  readonly uid: string;
  /** The day of the route that holds it. */
  readonly dayKey: string;
  /** When the server took that route; null when not known. */
  readonly routeUpdatedAt: number | null;
}

/** Item ID to the other members who hold the item in an execute list. */
export type OtherMemberPlacementIndex = ReadonlyMap<
  string,
  readonly OtherMemberPlacement[]
>;

export interface OtherMemberPlacementInput {
  /** The account of this device: its own routes are never used. */
  readonly selfUid: string;
  /**
   * The active members of the room, in the order of the room. A route of an
   * account that is not among them is not used (a member who left: the
   * deletion of the route may arrive later than the list of members).
   */
  readonly activeUids: readonly string[];
  /** The routes received, by member. Null or absent: nothing received yet. */
  readonly routes: ReadonlyMap<
    string,
    readonly PlacementRoute[] | null | undefined
  >;
  /**
   * Whether this device has the item. An ID a route still names after the
   * host deleted the item, or before the item arrived here, is left out.
   * Absent: every ID is kept.
   */
  readonly itemExists?: (itemId: string) => boolean;
}

const samePlacement = (
  a: OtherMemberPlacement,
  b: OtherMemberPlacement,
): boolean =>
  a.uid === b.uid &&
  a.dayKey === b.dayKey &&
  a.routeUpdatedAt === b.routeUpdatedAt;

const sameList = <T>(
  a: readonly T[] | undefined,
  b: readonly T[] | undefined,
  same: (x: T, y: T) => boolean,
): boolean =>
  a !== undefined &&
  b !== undefined &&
  a.length === b.length &&
  a.every((entry, index) => same(entry, b[index]));

/** The IDs whose entry differs between two maps (added, removed, changed). */
const changedKeys = <T>(
  previous: ReadonlyMap<string, T> | null | undefined,
  next: ReadonlyMap<string, T>,
): string[] => {
  const changed: string[] = [];
  for (const [itemId, value] of next)
    if (previous?.get(itemId) !== value) changed.push(itemId);
  if (previous)
    for (const itemId of previous.keys())
      if (!next.has(itemId)) changed.push(itemId);
  return changed;
};

/**
 * Builds the index from the routes received and the list of active members.
 * The members come in the order of the room and the days in the order of
 * their names, so the result does not depend on the order of arrival.
 *
 * With `previous`, an item whose placements did not change keeps the same
 * array, and `changedItemIds` names the items that did change.
 */
export function buildOtherMemberPlacementIndex(
  input: OtherMemberPlacementInput,
  previous?: OtherMemberPlacementIndex | null,
): { index: OtherMemberPlacementIndex; changedItemIds: string[] } {
  const built = new Map<string, OtherMemberPlacement[]>();
  const seenUids = new Set<string>();
  for (const uid of input.activeUids) {
    if (uid === input.selfUid || seenUids.has(uid)) continue;
    seenUids.add(uid);
    const routes = input.routes.get(uid);
    if (!routes) continue;
    for (const route of [...routes].sort((a, b) =>
      a.dayKey < b.dayKey ? -1 : a.dayKey > b.dayKey ? 1 : 0,
    )) {
      const inRoute = new Set<string>();
      for (const itemId of route.itemIds) {
        if (inRoute.has(itemId)) continue;
        inRoute.add(itemId);
        if (input.itemExists && !input.itemExists(itemId)) continue;
        const placement: OtherMemberPlacement = {
          uid,
          dayKey: route.dayKey,
          routeUpdatedAt: route.updatedAt,
        };
        const list = built.get(itemId);
        if (list) list.push(placement);
        else built.set(itemId, [placement]);
      }
    }
  }
  const index = new Map<string, readonly OtherMemberPlacement[]>();
  for (const [itemId, list] of built) {
    const before = previous?.get(itemId);
    index.set(itemId, sameList(before, list, samePlacement) ? before! : list);
  }
  return { index, changedItemIds: changedKeys(previous, index) };
}

/**
 * When a member was last confirmed: the later of the time the member's app
 * last reported itself and the time the server last took one of the member's
 * routes. Null when neither is known.
 */
export function memberConfirmedAt(
  lastSeenAt: number | undefined | null,
  routes: readonly PlacementRoute[] | null | undefined,
): number | null {
  let latest: number | null =
    typeof lastSeenAt === "number" && Number.isFinite(lastSeenAt)
      ? lastSeenAt
      : null;
  for (const route of routes ?? [])
    if (
      route.updatedAt !== null &&
      (latest === null || route.updatedAt > latest)
    )
      latest = route.updatedAt;
  return latest;
}

/**
 * Whether a member counts as unconfirmed at `asOf`, the moment this device
 * last knew itself in step with the server. While this device cannot reach
 * the server `asOf` stands still, so the answer does not change with time.
 * A member of whom no time is known cannot be confirmed.
 */
export const isMemberUnconfirmed = (
  confirmedAt: number | null,
  asOf: number | null,
): boolean =>
  confirmedAt === null ||
  (asOf !== null && asOf - confirmedAt > MEMBER_UNCONFIRMED_MS);

/** A member as the marks show them. */
export interface PlacementMember {
  readonly uid: string;
  readonly nickname: string;
  readonly color: MemberColor;
  /** See `memberConfirmedAt`. */
  readonly confirmedAt: number | null;
}

/** One member's mark on an item, as a row or a cell of the map shows it. */
export interface MemberPlacementMark {
  readonly uid: string;
  readonly nickname: string;
  readonly color: MemberColor;
  /** Not confirmed for longer than `MEMBER_UNCONFIRMED_MS`. */
  readonly unconfirmed: boolean;
  /** The day of the member's route that holds the item. */
  readonly dayKey: string;
  /**
   * The member is marked as paused for that day (SHR-TAKE-004): the mark is
   * drawn dashed with "止", and the filter of the candidate list does not
   * hide the item for this member. Absent unless true.
   */
  readonly paused?: true;
}

/** The key of `RoomPlacementView.routeUpdatedAt` for a member's day. */
export const placementRouteKey = (uid: string, dayKey: string): string =>
  `${uid}\n${dayKey}`;

/** The marks of one room, as the screens read them. */
export interface RoomPlacementView {
  /**
   * Item ID to the marks of the other members who hold the item, one mark a
   * member, in the order of the room. The array of an item stays the same
   * object until one of its marks changes, and the map stays the same object
   * until one of its arrays changes.
   */
  readonly byItem: ReadonlyMap<string, readonly MemberPlacementMark[]>;
  /**
   * The items the filter of the candidate list hides: those held by at least
   * one member who is neither unconfirmed nor paused. The same object until
   * its content changes.
   */
  readonly hideable: ReadonlySet<string>;
  /**
   * The marked items this device holds in an execute list of its own as
   * well. The same object until its content changes.
   */
  readonly overlap: ReadonlySet<string>;
  /**
   * Member to the moment the member was last confirmed (see
   * `memberConfirmedAt`); null when not known. It moves every few minutes,
   * so it is kept apart from the marks: a mark changes only when what a row
   * shows changes. The same object until its content changes.
   */
  readonly confirmedAt: ReadonlyMap<string, number | null>;
  /**
   * When the server took the route of a member's day (`placementRouteKey`);
   * null when not known. Kept apart from the marks for the same reason. The
   * same object until its content changes.
   */
  readonly routeUpdatedAt: ReadonlyMap<string, number | null>;
  /**
   * `live`: from what the server delivered in this session. `restored`: from
   * the copy this device kept of what it last received.
   */
  readonly source: "live" | "restored";
  /**
   * When this device last knew itself in step with the server. The states
   * of the members ("unconfirmed") are those of this moment.
   */
  readonly asOf: number | null;
}

const sameMark = (a: MemberPlacementMark, b: MemberPlacementMark): boolean =>
  a.uid === b.uid &&
  a.nickname === b.nickname &&
  a.color === b.color &&
  a.unconfirmed === b.unconfirmed &&
  a.dayKey === b.dayKey &&
  (a.paused ?? false) === (b.paused ?? false);

const sameTimes = (
  a: ReadonlyMap<string, number | null>,
  b: ReadonlyMap<string, number | null>,
): boolean => {
  if (a.size !== b.size) return false;
  for (const [key, time] of a)
    if (!b.has(key) || b.get(key) !== time) return false;
  return true;
};

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
};

const NO_ITEMS: ReadonlySet<string> = new Set<string>();

/**
 * Turns the index into what the screens show: who the members are, and
 * whether each is unconfirmed at `asOf`. A member who holds an item on more
 * than one day gets one mark (the day whose route is the latest).
 *
 * With `previous`, what did not change keeps its identity, and
 * `changedItemIds` names the items whose marks changed.
 */
export function describeRoomPlacements(
  input: {
    readonly index: OtherMemberPlacementIndex;
    readonly members: readonly PlacementMember[];
    readonly asOf: number | null;
    readonly source: RoomPlacementView["source"];
    /** The items in this device's own execute lists. */
    readonly ownItemIds?: ReadonlySet<string>;
    /** Whether a member is marked as paused for a day. */
    readonly paused?: (uid: string, dayKey: string) => boolean;
  },
  previous?: RoomPlacementView | null,
): { view: RoomPlacementView; changedItemIds: string[] } {
  const members = new Map(input.members.map((member) => [member.uid, member]));
  const unconfirmed = new Map<string, boolean>();
  for (const member of input.members)
    unconfirmed.set(
      member.uid,
      isMemberUnconfirmed(member.confirmedAt, input.asOf),
    );
  const own = input.ownItemIds ?? NO_ITEMS;
  const built = new Map<string, readonly MemberPlacementMark[]>();
  const hideable = new Set<string>();
  const overlap = new Set<string>();
  const routeUpdatedAt = new Map<string, number | null>();
  for (const [itemId, placements] of input.index) {
    const marks: MemberPlacementMark[] = [];
    const times: Array<number | null> = [];
    for (const placement of placements) {
      const member = members.get(placement.uid);
      if (!member) continue;
      routeUpdatedAt.set(
        placementRouteKey(placement.uid, placement.dayKey),
        placement.routeUpdatedAt,
      );
      const existing = marks.findIndex((mark) => mark.uid === placement.uid);
      const mark: MemberPlacementMark = {
        uid: member.uid,
        nickname: member.nickname,
        color: member.color,
        unconfirmed: unconfirmed.get(member.uid) ?? true,
        dayKey: placement.dayKey,
        ...(input.paused?.(member.uid, placement.dayKey)
          ? { paused: true as const }
          : {}),
      };
      if (existing < 0) {
        marks.push(mark);
        times.push(placement.routeUpdatedAt);
      } else if (
        (placement.routeUpdatedAt ?? -Infinity) > (times[existing] ?? -Infinity)
      ) {
        marks[existing] = mark;
        times[existing] = placement.routeUpdatedAt;
      }
    }
    if (!marks.length) continue;
    const before = previous?.byItem.get(itemId);
    built.set(itemId, sameList(before, marks, sameMark) ? before! : marks);
    // Held by someone who is on the way: not by a member who was not
    // confirmed for a while, nor by one who is paused (SHR-DEC-184).
    if (marks.some((mark) => !mark.unconfirmed && !mark.paused))
      hideable.add(itemId);
    if (own.has(itemId)) overlap.add(itemId);
  }
  const changedItemIds = changedKeys(previous?.byItem, built);
  const confirmedAt = new Map(
    input.members.map((member) => [member.uid, member.confirmedAt]),
  );
  return {
    view: {
      byItem: previous && !changedItemIds.length ? previous.byItem : built,
      hideable:
        previous && sameSet(previous.hideable, hideable)
          ? previous.hideable
          : hideable,
      overlap:
        previous && sameSet(previous.overlap, overlap)
          ? previous.overlap
          : overlap,
      confirmedAt:
        previous && sameTimes(previous.confirmedAt, confirmedAt)
          ? previous.confirmedAt
          : confirmedAt,
      routeUpdatedAt:
        previous && sameTimes(previous.routeUpdatedAt, routeUpdatedAt)
          ? previous.routeUpdatedAt
          : routeUpdatedAt,
      source: input.source,
      asOf: input.asOf,
    },
    changedItemIds,
  };
}

/**
 * What this device keeps of the routes it last received, so the marks can
 * be shown again after the app is opened without a connection: the members
 * as they were confirmed, their routes, and the moment (`asOf`) this device
 * last knew itself in step with the server.
 */
export interface PlacementSnapshot {
  /** The account of this device the copy was made for. */
  readonly uid: string;
  readonly asOf: number | null;
  readonly members: readonly PlacementMember[];
  readonly routes: ReadonlyArray<PlacementRoute & { readonly uid: string }>;
}

/**
 * The view a kept copy gives: the marks and states of the moment it was
 * made. `previous` (an earlier view of the same copy) keeps what did not
 * change, as in `describeRoomPlacements`.
 */
export function restoreRoomPlacements(
  snapshot: PlacementSnapshot,
  options: {
    readonly itemExists?: (itemId: string) => boolean;
    readonly ownItemIds?: ReadonlySet<string>;
  } = {},
  previous?: RoomPlacementView | null,
): RoomPlacementView {
  const routes = new Map<string, PlacementRoute[]>();
  for (const route of snapshot.routes) {
    const list = routes.get(route.uid);
    if (list) list.push(route);
    else routes.set(route.uid, [route]);
  }
  const { index } = buildOtherMemberPlacementIndex({
    selfUid: snapshot.uid,
    activeUids: snapshot.members.map((member) => member.uid),
    routes,
    itemExists: options.itemExists,
  });
  return describeRoomPlacements(
    {
      index,
      members: snapshot.members,
      asOf: snapshot.asOf,
      source: "restored",
      ownItemIds: options.ownItemIds,
    },
    previous?.source === "restored" ? previous : null,
  ).view;
}
type Raw = Readonly<Record<string, unknown>>;
const isRaw = (value: unknown): value is Raw =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isTimeOrNull = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isFinite(value));
const isMemberColor = (value: unknown): value is MemberColor =>
  (MEMBER_COLORS as readonly unknown[]).includes(value);

/**
 * Reads a kept copy. Anything that does not have the expected shape gives
 * null: a copy this version cannot read is not used and not repaired.
 */
export function parsePlacementSnapshot(
  value: unknown,
): PlacementSnapshot | null {
  if (!isRaw(value)) return null;
  const { uid, asOf, members, routes } = value;
  if (typeof uid !== "string" || uid === "" || !isTimeOrNull(asOf)) return null;
  if (!Array.isArray(members) || !Array.isArray(routes)) return null;
  const parsedMembers: PlacementMember[] = [];
  for (const entry of members as unknown[]) {
    if (!isRaw(entry)) return null;
    const { uid: memberUid, nickname, color, confirmedAt } = entry;
    if (
      typeof memberUid !== "string" ||
      memberUid === "" ||
      typeof nickname !== "string" ||
      !isMemberColor(color) ||
      !isTimeOrNull(confirmedAt)
    )
      return null;
    parsedMembers.push({ uid: memberUid, nickname, color, confirmedAt });
  }
  const parsedRoutes: Array<PlacementRoute & { uid: string }> = [];
  for (const entry of routes as unknown[]) {
    if (!isRaw(entry)) return null;
    const { uid: routeUid, dayKey, itemIds, updatedAt } = entry;
    if (
      typeof routeUid !== "string" ||
      routeUid === "" ||
      typeof dayKey !== "string" ||
      !Array.isArray(itemIds) ||
      !(itemIds as unknown[]).every(
        (itemId) => typeof itemId === "string" && itemId !== "",
      ) ||
      !isTimeOrNull(updatedAt)
    )
      return null;
    parsedRoutes.push({
      uid: routeUid,
      dayKey,
      itemIds: itemIds as string[],
      updatedAt,
    });
  }
  return { uid, asOf, members: parsedMembers, routes: parsedRoutes };
}

/** The text of a mark on a row (design proposal 6.4). */
export function placementMarkLabel(
  mark: Pick<MemberPlacementMark, "nickname" | "unconfirmed" | "paused">,
  overlap: boolean,
): string {
  if (mark.paused)
    return overlap
      ? `${mark.nickname}さん（中断中）の実行リストにも入っています`
      : `${mark.nickname}さん（中断中）の実行リストに入っています`;
  if (overlap) return `${mark.nickname}さんの実行リストにも入っています`;
  return mark.unconfirmed
    ? `${mark.nickname}さんの実行リストに入っています（15分以上確認できていません）`
    : `${mark.nickname}さんの実行リストに入っています`;
}

/**
 * The notice after items were put into this device's own execute list while
 * other members hold them (design proposal 8): one notice a step, whatever
 * the number of items. Null when none of them is held by another member.
 */
export function placementOverlapNotice(
  added: ReadonlyArray<{
    readonly label: string;
    readonly marks: readonly Pick<MemberPlacementMark, "nickname">[];
  }>,
): string | null {
  const held = added.filter((entry) => entry.marks.length > 0);
  if (!held.length) return null;
  if (held.length > 1)
    return `${held.length}件が、他の人の実行リストにもあります。`;
  const [{ label, marks }] = held;
  const who =
    marks.length > 1
      ? `${marks[0].nickname}さんほか${marks.length - 1}人`
      : `${marks[0].nickname}さん`;
  return `「${label}」は、${who}の実行リストにも入っています。`;
}

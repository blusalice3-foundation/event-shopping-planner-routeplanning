/**
 * The server's documents as the client reads them (protocol chapter 3), and
 * the values the client uses when it writes them. A received document that is
 * not in the known shape is never repaired: the parser returns null.
 *
 * Times are milliseconds since the epoch; the SDK adapter converts them.
 */
import { SHARING_LIMITS } from "./shareability";

export const SHARING_PROTOCOL_VERSION = "sharing-fs-v3";

const protocolNumber = (version: string): number | null => {
  const match = /^sharing-fs-v(\d+)$/.exec(version);
  return match ? Number(match[1]) : null;
};

/**
 * Whether a room was made by a version of the protocol before this app's
 * own. Such a room cannot be followed, and updating the app does not help:
 * the host ends it (SHR-DEC-143). False for a name this app cannot read.
 */
export const isRoomOfEarlierProtocol = (version: string): boolean => {
  const room = protocolNumber(version);
  const own = protocolNumber(SHARING_PROTOCOL_VERSION);
  return room !== null && own !== null && room < own;
};

export const MEMBER_COLORS = ["c1", "c2", "c3", "c4", "c5"] as const;
export type MemberColor = (typeof MEMBER_COLORS)[number];

const HOUR_MS = 3_600_000;

/** The numbers shown to the user come from here, never from the text. */
export const ROOM_SETTINGS = {
  /** People in one room, the host included. */
  maxMembers: 5,
  /** How long a room lasts. The server accepts up to 7 days. */
  lifetimeMs: 72 * HOUR_MS,
  /** Items written by one request while a room is being set up. */
  itemBatchSize: 100,
  hostedRoomLimit: 2,
  joinedRoomLimit: 5,
  nicknameMaxLength: 20,
} as const;

export type RoomStatus = "initializing" | "open" | "closed";

/** Maps of one room (SHR-DEC-029); the same number as in the rules. */
const ROOM_MAP_ID_LIMIT = 6;

export interface RoomDocument {
  roomId: string;
  protocolVersion: string;
  eventLabel: string;
  hostUid: string;
  status: RoomStatus;
  memberUids: string[];
  maxMembers: number;
  acceptingMembers: boolean;
  itemCount: number;
  /** The IDs of the map catalogs the room holds (protocol 3.2, 3.8). */
  mapIds: string[];
  createdAt: number;
  expiresAt: number;
  closedAt: number | null;
}

/** The invite's ID is the invite secret; it is kept in memory only. */
export interface InviteDocument {
  inviteId: string;
  roomId: string;
  hostUid: string;
  eventLabel: string;
  hostNickname: string;
  itemCount: number;
  maxMembers: number;
  createdAt: number;
  expiresAt: number;
}

export interface MemberDocument {
  uid: string;
  nickname: string;
  color: MemberColor;
  role: "host" | "member";
  joinedAt: number;
  /**
   * When the member's app last reported itself (protocol 5.6). A hint for
   * "connected lately"; the server does not detect a lost connection.
   */
  lastSeenAt?: number;
  /**
   * The IDs of the items this member added to the room, in the order they
   * were added (protocol 3.3, `sharing-fs-v3`). The list only grows: a
   * deleted item stays in it, so its length is what counts against the limit
   * of one member (SHR-ADD-005). Empty for a document from before
   * `sharing-fs-v3`, which has no such list.
   */
  addedItemIds: readonly string[];
}

/** The rooms of one account (`sharingUsers/{uid}`). */
export interface UserRoomLists {
  hostedRoomIds: string[];
  joinedRoomIds: string[];
}

/** The server gate (`sharingConfig/runtime`). */
export interface RuntimeGate {
  protocolVersions: string[];
  createEnabled: boolean;
  joinEnabled: boolean;
  writesEnabled: boolean;
}

type Raw = Readonly<Record<string, unknown>>;

const isRaw = (value: unknown): value is Raw =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown, min: number, max: number): value is string =>
  typeof value === "string" && value.length >= min && value.length <= max;
const isCount = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max;
const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isIdList = (value: unknown, max: number): value is string[] =>
  Array.isArray(value) &&
  value.length <= max &&
  value.every((entry) => typeof entry === "string" && entry !== "") &&
  new Set(value).size === value.length;

export function parseRoomDocument(
  roomId: string,
  value: unknown,
): RoomDocument | null {
  if (!isRaw(value)) return null;
  const { protocolVersion, eventLabel, hostUid, status, memberUids } = value;
  const { maxMembers, acceptingMembers, itemCount, mapIds } = value;
  const { createdAt, expiresAt, closedAt } = value;
  if (!isIdList(mapIds, ROOM_MAP_ID_LIMIT)) return null;
  if (mapIds.some((mapId) => mapId.length > 64)) return null;
  if (!isText(protocolVersion, 1, 40)) return null;
  if (!isText(eventLabel, 1, SHARING_LIMITS.eventLabelMax)) return null;
  if (!isText(hostUid, 1, 128)) return null;
  if (status !== "initializing" && status !== "open" && status !== "closed")
    return null;
  if (!isCount(maxMembers, 2, ROOM_SETTINGS.maxMembers)) return null;
  if (!isIdList(memberUids, maxMembers) || !memberUids.includes(hostUid))
    return null;
  if (typeof acceptingMembers !== "boolean") return null;
  if (!isCount(itemCount, 0, SHARING_LIMITS.roomItemCount)) return null;
  if (!isTime(createdAt) || !isTime(expiresAt)) return null;
  if (closedAt !== null && !isTime(closedAt)) return null;
  return {
    roomId,
    protocolVersion,
    eventLabel,
    hostUid,
    status,
    memberUids: [...memberUids],
    maxMembers,
    acceptingMembers,
    itemCount,
    mapIds: [...mapIds],
    createdAt,
    expiresAt,
    closedAt,
  };
}

export function parseInviteDocument(
  inviteId: string,
  value: unknown,
): InviteDocument | null {
  if (!isRaw(value)) return null;
  const { roomId, hostUid, eventLabel, hostNickname } = value;
  const { itemCount, maxMembers, createdAt, expiresAt } = value;
  if (!isText(roomId, 1, 128) || !isText(hostUid, 1, 128)) return null;
  if (!isText(eventLabel, 1, SHARING_LIMITS.eventLabelMax)) return null;
  if (!isText(hostNickname, 1, ROOM_SETTINGS.nicknameMaxLength)) return null;
  if (!isCount(itemCount, 0, SHARING_LIMITS.roomItemCount)) return null;
  if (!isCount(maxMembers, 2, ROOM_SETTINGS.maxMembers)) return null;
  if (!isTime(createdAt) || !isTime(expiresAt)) return null;
  return {
    inviteId,
    roomId,
    hostUid,
    eventLabel,
    hostNickname,
    itemCount,
    maxMembers,
    createdAt,
    expiresAt,
  };
}

export function parseMemberDocument(
  uid: string,
  value: unknown,
): MemberDocument | null {
  if (!isRaw(value)) return null;
  const { nickname, color, role, joinedAt, lastSeenAt } = value;
  // Absent in a document from before `sharing-fs-v3`: read as empty, so the
  // members of such a room can still be listed when the room is cleared away.
  const addedItemIds = value.addedItemIds ?? [];
  if (!isText(nickname, 1, ROOM_SETTINGS.nicknameMaxLength)) return null;
  if (!MEMBER_COLORS.includes(color as MemberColor)) return null;
  if (role !== "host" && role !== "member") return null;
  if (!isTime(joinedAt)) return null;
  if (!isIdList(addedItemIds, SHARING_LIMITS.memberAddedItemCount)) return null;
  return {
    uid,
    nickname,
    color: color as MemberColor,
    role,
    joinedAt,
    ...(isTime(lastSeenAt) ? { lastSeenAt } : {}),
    addedItemIds: [...addedItemIds],
  };
}

/** A missing document means the account has no room yet. */
export function parseUserRoomLists(value: unknown): UserRoomLists | null {
  if (value === undefined) return { hostedRoomIds: [], joinedRoomIds: [] };
  if (!isRaw(value)) return null;
  const { hostedRoomIds, joinedRoomIds } = value;
  if (!isIdList(hostedRoomIds, ROOM_SETTINGS.hostedRoomLimit)) return null;
  if (!isIdList(joinedRoomIds, ROOM_SETTINGS.joinedRoomLimit)) return null;
  return {
    hostedRoomIds: [...hostedRoomIds],
    joinedRoomIds: [...joinedRoomIds],
  };
}

export function parseRuntimeGate(value: unknown): RuntimeGate | null {
  if (!isRaw(value)) return null;
  const { protocolVersions, createEnabled, joinEnabled, writesEnabled } = value;
  if (
    !Array.isArray(protocolVersions) ||
    !protocolVersions.every((entry) => typeof entry === "string")
  )
    return null;
  // Anything but an explicit `true` keeps the gate closed.
  return {
    protocolVersions: [...(protocolVersions as string[])],
    createEnabled: createEnabled === true,
    joinEnabled: joinEnabled === true,
    writesEnabled: writesEnabled === true,
  };
}

/** What a room is to the user at one moment. */
export type RoomPhase = "initializing" | "open" | "closed" | "expired";

export const roomPhase = (room: RoomDocument, now: number): RoomPhase =>
  room.status === "closed"
    ? "closed"
    : now >= room.expiresAt
      ? "expired"
      : room.status;

/** A nickname as it is sent: trimmed, 1 to 20 characters. Null otherwise. */
export function normalizeNickname(input: string): string | null {
  const nickname = input.trim();
  return nickname.length >= 1 &&
    nickname.length <= ROOM_SETTINGS.nicknameMaxLength &&
    !/[\uD800-\uDFFF]/u.test(nickname)
    ? nickname
    : null;
}

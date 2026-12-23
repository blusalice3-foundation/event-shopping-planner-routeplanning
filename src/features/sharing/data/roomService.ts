/**
 * The room operations of M3 (protocol 5.1, 5.2, 5.3 and the minimum of 5.7):
 * create, resume, invite, preview, join, read, leave and end. This file does
 * not name the SDK; it works on `SharingServerApi`, so the same code runs
 * against the real rules in the emulator and against fakes.
 *
 * Nothing here writes to the device. The caller stores what must survive.
 */
import type { ShoppingItem } from "../../../types/item";
import { handoffParties } from "../domain/handoffs";
import { createInviteSecret } from "../domain/inviteLink";
import type { PackedMap } from "../domain/mapCodec";
import { mapBodyWrite, mapHallsWrite, sameHalls } from "../domain/mapWrites";
import {
  canonicalJson,
  MAP_LIMITS,
  type MapCatalog,
  type SharedHall,
  type SharedLayoutDays,
} from "../domain/sharedMap";
import {
  MEMBER_COLORS,
  ROOM_SETTINGS,
  SHARING_PROTOCOL_VERSION,
  normalizeNickname,
  roomPhase,
  type InviteDocument,
  type MemberColor,
  type MemberDocument,
  type RoomDocument,
  type RoomPhase,
  type UserRoomLists,
} from "../domain/roomDocuments";
import {
  SharingServerError,
  isSharingServerError,
  type SharingServerErrorCode,
} from "../domain/serverErrors";
import {
  assessEventShareability,
  isShareableEventLabel,
} from "../domain/shareability";
import {
  sharedItemFieldsEqual,
  toSharedItemFields,
  type ServerItem,
  type ServerItemRecord,
} from "../domain/sharedItem";
import { encodeBase64Url, type RandomBytes } from "../domain/signInHandoff";
import type { SharingRole } from "../types";
import type {
  HandoffEntry,
  NewServerItem,
  PauseEntry,
  SharingServerApi,
} from "./sharingServerApi";

export interface RoomServiceContext {
  server: SharingServerApi;
  /** The signed-in account. */
  uid: string;
  now(): number;
  random: RandomBytes;
}

const fail = (
  code: SharingServerErrorCode,
  message?: string,
): SharingServerError => new SharingServerError(code, message);

const without = (ids: readonly string[], id: string): string[] =>
  ids.filter((entry) => entry !== id);

const chunks = <T>(values: readonly T[], size: number): T[][] => {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size)
    result.push(values.slice(index, index + size));
  return result;
};

/** The server gate must be open and must know this client's protocol. */
async function requireGate(
  context: RoomServiceContext,
  operation: "createEnabled" | "joinEnabled",
): Promise<void> {
  const gate = await context.server.getRuntimeGate().catch((error) => {
    // Every account that is logged in may read the gate: a refusal means
    // the server lets nothing through (the rules that deny everything).
    throw isSharingServerError(error, "not_authorized")
      ? fail("sharing_disabled")
      : error;
  });
  if (!gate || !gate[operation]) throw fail("sharing_disabled");
  if (!gate.protocolVersions.includes(SHARING_PROTOCOL_VERSION))
    throw fail("protocol_mismatch");
}

/**
 * Whether the server lets nothing through: the gate, which every account
 * that is logged in may read, is refused too. Anything else that goes wrong
 * with the read says nothing about it.
 */
const serverDeniesAll = (context: RoomServiceContext): Promise<boolean> =>
  context.server.getRuntimeGate().then(
    () => false,
    (error) => isSharingServerError(error, "not_authorized"),
  );

async function requireRoom(
  context: RoomServiceContext,
  roomId: string,
): Promise<RoomDocument> {
  let room: RoomDocument | null;
  try {
    room = await context.server.getRoom(roomId);
  } catch (error) {
    // A room this account is not in cannot be read at all. Neither can any
    // room while the server lets nothing through: the gate tells them apart.
    if (isSharingServerError(error, "not_authorized"))
      throw fail(
        (await serverDeniesAll(context))
          ? "sharing_disabled"
          : "member_inactive",
      );
    throw error;
  }
  if (!room) throw fail("room_not_found");
  return room;
}

const requireHost = (context: RoomServiceContext, room: RoomDocument): void => {
  if (room.hostUid !== context.uid) throw fail("not_authorized");
};

// ---- creating a room (5.1) -------------------------------------------------

/** A map of the event, packed and ready to be sent. */
export interface RoomMapUpload {
  mapKey: string;
  halls: readonly SharedHall[];
  packed: PackedMap;
}

/** What the host distributes besides the items (protocol 3.8 to 3.10). */
export interface RoomSharedContent {
  maps: readonly RoomMapUpload[];
  layout: SharedLayoutDays;
}

export interface CreateRoomRequest {
  /** Shown to the people who are invited. */
  eventLabel: string;
  items: readonly ShoppingItem[];
  nickname: string;
  /** Absent: no map, and per-day settings that name no day. */
  shared?: RoomSharedContent;
}

export interface CreationHooks {
  /**
   * The room exists on the server, still closed to everyone else. The caller
   * records the link here, so an interrupted creation can be found again.
   */
  onRoomCreated?(roomId: string): Promise<void>;
  onProgress?(registered: number, total: number): void;
  /** Maps the server holds as they must be, of those to send. */
  onMapProgress?(sent: number, total: number): void;
}

export interface RoomCreation {
  roomId: string;
  /** The items as the server now holds them (version 1). */
  items: ServerItem[];
}

function assertShareable(items: readonly ShoppingItem[]): void {
  const result = assessEventShareability(items);
  if (result.itemCountExceeded)
    throw fail(
      "invalid_request",
      `アイテムが${result.itemCount.toLocaleString("ja-JP")}件あるため共有できません（上限${result.itemCountLimit.toLocaleString("ja-JP")}件）。`,
    );
  if (!result.shareable)
    throw fail(
      "invalid_request",
      "共有できない内容のアイテムがあるため、共有を始められません。",
    );
}

const asServerItems = (items: readonly ShoppingItem[]): ServerItem[] =>
  items.map((item) => ({
    itemId: item.id,
    rowVersion: 1,
    deleted: false,
    fields: toSharedItemFields(item),
  }));

/** Writes the items 100 at a time; each request succeeds or fails whole. */
async function registerItems(
  context: RoomServiceContext,
  roomId: string,
  items: readonly ShoppingItem[],
  alreadyRegistered: number,
  total: number,
  hooks: CreationHooks,
): Promise<void> {
  let registered = alreadyRegistered;
  for (const batch of chunks(items, ROOM_SETTINGS.itemBatchSize)) {
    const entries: NewServerItem[] = batch.map((item) => ({
      itemId: item.id,
      fields: toSharedItemFields(item),
      operationId: `create-${encodeBase64Url(context.random(9))}`,
    }));
    await context.server.createItems(roomId, context.uid, entries);
    registered += batch.length;
    hooks.onProgress?.(registered, total);
  }
}

const MAPS_MISMATCH =
  "サーバーに登録された地図が、このイベントの地図と一致しません。共有ルームは公開していません。";

/**
 * Writes the per-day settings and the maps (protocol 5.1, step 4), then
 * reads the catalogs again and compares their number and hashes (step 5).
 * Every write can be repeated: what the server already holds as it must be
 * is left alone, so an interrupted creation goes on from where it stopped.
 */
async function sendSharedContent(
  context: RoomServiceContext,
  roomId: string,
  shared: RoomSharedContent,
  hooks: CreationHooks,
): Promise<void> {
  const { server, uid } = context;
  const layout = await server.getLayout(roomId);
  if (layout === "unreadable") throw fail("protocol_mismatch");
  if (!layout) await server.putLayout(roomId, uid, shared.layout, 1);
  else if (canonicalJson(layout.days) !== canonicalJson(shared.layout))
    await server.putLayout(roomId, uid, shared.layout, layout.rowVersion + 1);

  const wanted = new Map(shared.maps.map((map) => [map.mapKey, map]));
  const held = new Map<string, MapCatalog>();
  for (const entry of await server.listMaps(roomId)) {
    // Left by a creation that was interrupted with other maps.
    if (!entry.catalog || !wanted.has(entry.catalog.mapKey))
      await server.deleteMap(roomId, entry.mapId, true);
    else held.set(entry.catalog.mapKey, entry.catalog);
  }
  let sent = 0;
  for (const map of shared.maps) {
    const current = held.get(map.mapKey) ?? null;
    if (!current || current.contentHash !== map.packed.contentHash)
      await server.putMap(
        roomId,
        uid,
        mapBodyWrite(current, map.mapKey, map.halls, map.packed, () =>
          encodeBase64Url(context.random(15)),
        ),
      );
    else if (!sameHalls(current.halls, map.halls))
      await server.putMap(roomId, uid, mapHallsWrite(current, map.halls));
    sent += 1;
    hooks.onMapProgress?.(sent, shared.maps.length);
  }

  const after = await server.listMaps(roomId);
  if (after.length !== shared.maps.length)
    throw fail("invalid_request", MAPS_MISMATCH);
  for (const entry of after) {
    const map = entry.catalog && wanted.get(entry.catalog.mapKey);
    if (
      !entry.catalog ||
      !map ||
      entry.catalog.contentHash !== map.packed.contentHash ||
      entry.catalog.partCount !== map.packed.parts.length
    )
      throw fail("invalid_request", MAPS_MISMATCH);
  }
}

/**
 * The room opens only after the server holds exactly the expected items,
 * and the per-day settings and maps of the event.
 */
async function openAfterCount(
  context: RoomServiceContext,
  roomId: string,
  expected: number,
  shared: RoomSharedContent,
  hooks: CreationHooks,
): Promise<void> {
  const count = await context.server.countItems(roomId);
  if (count !== expected)
    throw fail(
      "invalid_request",
      `サーバーに登録されたアイテムの数（${count}件）が、このイベントのアイテムの数（${expected}件）と一致しません。共有ルームは公開していません。`,
    );
  await sendSharedContent(context, roomId, shared, hooks);
  await context.server.openRoom(roomId, expected);
}

const NOTHING_SHARED: RoomSharedContent = { maps: [], layout: {} };

function assertSharedContent(shared: RoomSharedContent): void {
  if (
    shared.maps.length > MAP_LIMITS.mapsPerRoom ||
    new Set(shared.maps.map((map) => map.mapKey)).size !== shared.maps.length ||
    shared.maps.some(
      (map) =>
        map.packed.parts.length < 1 ||
        map.packed.parts.length > MAP_LIMITS.partsPerMap,
    ) ||
    Object.keys(shared.layout).length > MAP_LIMITS.layoutDays
  )
    throw fail(
      "invalid_request",
      "共有できる範囲を超える地図があるため、共有を始められません。",
    );
}

export async function createRoom(
  context: RoomServiceContext,
  request: CreateRoomRequest,
  hooks: CreationHooks = {},
): Promise<RoomCreation> {
  const nickname = normalizeNickname(request.nickname);
  if (!nickname)
    throw fail(
      "invalid_request",
      `表示名は1〜${ROOM_SETTINGS.nicknameMaxLength}文字で入力してください。`,
    );
  if (!isShareableEventLabel(request.eventLabel))
    throw fail(
      "invalid_request",
      "イベント名が長すぎるため、共有を始められません。",
    );
  assertShareable(request.items);
  const shared = request.shared ?? NOTHING_SHARED;
  // Before anything is written: a map that does not fit stops the creation.
  assertSharedContent(shared);
  await requireGate(context, "createEnabled");
  const lists = await context.server.getUserRoomLists(context.uid);
  if (lists.hostedRoomIds.length >= ROOM_SETTINGS.hostedRoomLimit)
    throw fail(
      "room_limit",
      `同時に作成できる共有ルームは${ROOM_SETTINGS.hostedRoomLimit}つまでです。使い終わった共有ルームを終了してください。`,
    );
  if (lists.joinedRoomIds.length >= ROOM_SETTINGS.joinedRoomLimit)
    throw fail(
      "room_limit",
      `同時に参加できる共有ルームは${ROOM_SETTINGS.joinedRoomLimit}つまでです。`,
    );
  const roomId = encodeBase64Url(context.random(15));
  await context.server.createRoom({
    roomId,
    uid: context.uid,
    eventLabel: request.eventLabel,
    maxMembers: ROOM_SETTINGS.maxMembers,
    expiresAt: context.now() + ROOM_SETTINGS.lifetimeMs,
    nickname,
    color: MEMBER_COLORS[0],
    lists: {
      hostedRoomIds: [...lists.hostedRoomIds, roomId],
      joinedRoomIds: [...lists.joinedRoomIds, roomId],
    },
  });
  await hooks.onRoomCreated?.(roomId);
  const total = request.items.length;
  await registerItems(context, roomId, request.items, 0, total, hooks);
  await openAfterCount(context, roomId, total, shared, hooks);
  return { roomId, items: asServerItems(request.items) };
}

/**
 * Finishes a creation that stopped before the room was opened. Only the
 * items that are missing are written; an item that is registered with other
 * content, or that this event does not hold, stops the resume.
 */
export async function resumeRoomCreation(
  context: RoomServiceContext,
  roomId: string,
  items: readonly ShoppingItem[],
  hooks: CreationHooks = {},
  shared: RoomSharedContent = NOTHING_SHARED,
): Promise<RoomCreation> {
  assertSharedContent(shared);
  const room = await requireRoom(context, roomId);
  requireHost(context, room);
  const phase = roomPhase(room, context.now());
  if (phase === "closed") throw fail("room_closed");
  if (phase === "expired") throw fail("room_expired");
  if (phase === "open")
    return {
      roomId,
      items: (await context.server.listItems(roomId)).filter(
        (item) => !item.deleted,
      ),
    };
  assertShareable(items);
  const local = new Map(items.map((item) => [item.id, item]));
  const registered = await context.server.listItems(roomId);
  for (const entry of registered) {
    const item = local.get(entry.itemId);
    if (!item || !sharedItemFieldsEqual(entry.fields, toSharedItemFields(item)))
      throw fail(
        "invalid_request",
        "サーバーに登録済みのアイテムが、この端末のイベントの内容と一致しないため、作成を再開できません。この共有ルームを終了してから、作り直してください。",
      );
  }
  const done = new Set(registered.map((entry) => entry.itemId));
  const missing = items.filter((item) => !done.has(item.id));
  const total = items.length;
  await registerItems(context, roomId, missing, done.size, total, hooks);
  await openAfterCount(context, roomId, total, shared, hooks);
  return { roomId, items: asServerItems(items) };
}

// ---- invites (5.2) -----------------------------------------------------------

async function hostNicknameOf(
  context: RoomServiceContext,
  roomId: string,
): Promise<string> {
  const members = await context.server.listMembers(roomId);
  const host = members.find((member) => member.uid === context.uid);
  if (!host) throw fail("member_inactive");
  return host.nickname;
}

/** The invites of one room that can still be used. */
export async function listRoomInvites(
  context: RoomServiceContext,
  roomId: string,
): Promise<InviteDocument[]> {
  const now = context.now();
  return (await context.server.listInvites(context.uid))
    .filter((invite) => invite.roomId === roomId && invite.expiresAt > now)
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** The host's open room, or the reason no invite can be made for it. */
async function requireRoomForInvite(
  context: RoomServiceContext,
  roomId: string,
): Promise<RoomDocument> {
  const room = await requireRoom(context, roomId);
  requireHost(context, room);
  const phase = roomPhase(room, context.now());
  if (phase === "initializing") throw fail("room_initializing");
  if (phase === "closed") throw fail("room_closed");
  if (phase === "expired") throw fail("room_expired");
  return room;
}

/**
 * A new invite for an open room. It ends with the room.
 *
 * The rule of a new invite reads the room. A join that writes the room at the
 * same moment can make that read fail, and the server then answers with a
 * refusal that names no reason (検証計画8.4). So a refused invite is sent
 * once more, after the room is read again: when the room no longer allows an
 * invite, the caller is told that reason instead.
 */
export async function issueInvite(
  context: RoomServiceContext,
  roomId: string,
): Promise<InviteDocument> {
  const room = await requireRoomForInvite(context, roomId);
  const inviteId = createInviteSecret(context.random);
  const invite = {
    inviteId,
    roomId,
    hostUid: context.uid,
    eventLabel: room.eventLabel,
    hostNickname: await hostNicknameOf(context, roomId),
    itemCount: room.itemCount,
    maxMembers: room.maxMembers,
    expiresAt: room.expiresAt,
  };
  try {
    await context.server.createInvite(invite);
  } catch (error) {
    if (!isSharingServerError(error, "not_authorized")) throw error;
    await requireRoomForInvite(context, roomId);
    await context.server.createInvite(invite);
  }
  return { ...invite, createdAt: context.now() };
}

/** Makes every invite of the room unusable. */
export async function revokeRoomInvites(
  context: RoomServiceContext,
  roomId: string,
): Promise<void> {
  const invites = await context.server.listInvites(context.uid);
  for (const invite of invites)
    if (invite.roomId === roomId)
      await context.server.deleteInvite(invite.inviteId);
}

export interface InvitePreview {
  invite: InviteDocument;
  /** This account is already in the room (joined from another device). */
  alreadyMember: boolean;
  lists: UserRoomLists;
}

/** What the invite says, before anything is sent about the user. */
export async function previewInvite(
  context: RoomServiceContext,
  inviteId: string,
): Promise<InvitePreview> {
  const invite = await context.server
    .getInvite(inviteId)
    .catch(async (error) => {
      // While the server lets nothing through, the reason shown is that one.
      throw isSharingServerError(error, "not_authorized") &&
        (await serverDeniesAll(context))
        ? fail("sharing_disabled")
        : error;
    });
  if (!invite) throw fail("invite_invalid");
  if (invite.expiresAt <= context.now()) throw fail("invite_expired");
  const lists = await context.server.getUserRoomLists(context.uid);
  // The account's own list is not proof: a member the host took out keeps
  // the room in its list until it corrects the list itself (protocol 5.7).
  // The room says who is in it, and only a member can read the room.
  const alreadyMember =
    lists.joinedRoomIds.includes(invite.roomId) &&
    (await isMemberOnServer(context, invite.roomId));
  if (!alreadyMember) await requireGate(context, "joinEnabled");
  return { invite, alreadyMember, lists };
}

async function isMemberOnServer(
  context: RoomServiceContext,
  roomId: string,
): Promise<boolean> {
  try {
    const room = await context.server.getRoom(roomId);
    return room?.memberUids.includes(context.uid) ?? false;
  } catch (error) {
    if (isSharingServerError(error, "not_authorized")) return false;
    throw error;
  }
}

const colorFor = (uid: string): MemberColor => {
  let sum = 0;
  for (let index = 0; index < uid.length; index += 1)
    sum += uid.charCodeAt(index);
  return MEMBER_COLORS[sum % MEMBER_COLORS.length] ?? MEMBER_COLORS[0];
};

/** After joining, a colour nobody else in the room uses. Best effort. */
async function settleColor(
  context: RoomServiceContext,
  roomId: string,
  current: MemberColor,
): Promise<void> {
  try {
    const members = await context.server.listMembers(roomId);
    const taken = new Set(
      members
        .filter((member) => member.uid !== context.uid)
        .map((member) => member.color),
    );
    if (!taken.has(current)) return;
    const free = MEMBER_COLORS.find((color) => !taken.has(color));
    if (free) await context.server.setMemberColor(roomId, context.uid, free);
  } catch {
    // The colour only distinguishes people on screen.
  }
}

/**
 * Why a join that the server refused was refused. The server gives no
 * reason and a room cannot be read from outside, so a refusal with a valid
 * invite and an open gate is reported as a full room.
 */
async function classifyJoinRefusal(
  context: RoomServiceContext,
  inviteId: string,
): Promise<SharingServerError> {
  try {
    const invite = await context.server.getInvite(inviteId);
    if (!invite) return fail("invite_invalid");
    if (invite.expiresAt <= context.now()) return fail("invite_expired");
    await requireGate(context, "joinEnabled");
  } catch (error) {
    if (error instanceof SharingServerError) return error;
    throw error;
  }
  return fail("room_full");
}

export interface JoinResult {
  roomId: string;
  role: SharingRole;
}

export async function joinRoom(
  context: RoomServiceContext,
  inviteId: string,
  nicknameInput: string,
): Promise<JoinResult> {
  const preview = await previewInvite(context, inviteId);
  const { invite, lists } = preview;
  const role: SharingRole = invite.hostUid === context.uid ? "host" : "member";
  if (preview.alreadyMember) return { roomId: invite.roomId, role };
  const nickname = normalizeNickname(nicknameInput);
  if (!nickname)
    throw fail(
      "invalid_request",
      `表示名は1〜${ROOM_SETTINGS.nicknameMaxLength}文字で入力してください。`,
    );
  // A member that was taken out still has the room in its list: joining
  // again takes no new place in the list, and the room is not listed twice.
  const listed = lists.joinedRoomIds.includes(invite.roomId);
  if (!listed && lists.joinedRoomIds.length >= ROOM_SETTINGS.joinedRoomLimit)
    throw fail(
      "room_limit",
      `同時に参加できる共有ルームは${ROOM_SETTINGS.joinedRoomLimit}つまでです。使い終わった共有ルームから退出してください。`,
    );
  const color = colorFor(context.uid);
  try {
    await context.server.joinRoom({
      roomId: invite.roomId,
      inviteId,
      uid: context.uid,
      nickname,
      color,
      lists: {
        hostedRoomIds: lists.hostedRoomIds,
        joinedRoomIds: listed
          ? [...lists.joinedRoomIds]
          : [...lists.joinedRoomIds, invite.roomId],
      },
    });
  } catch (error) {
    if (isSharingServerError(error, "not_authorized"))
      throw await classifyJoinRefusal(context, inviteId);
    throw error;
  }
  await settleColor(context, invite.roomId, color);
  return { roomId: invite.roomId, role };
}

// ---- reading a room (5.3) ------------------------------------------------------

export interface RoomSnapshot {
  room: RoomDocument;
  phase: RoomPhase;
  role: SharingRole;
  /**
   * The items the room holds now. Null when the room's content cannot be
   * read in this phase, and when the items were not asked for.
   */
  items: ServerItem[] | null;
  /**
   * Everything the server keeps of the room's items, the deleted ones
   * included, with the server's times: what a device stores when it links
   * the room, so its first sync session receives only what changed after
   * this read (protocol 5.3). Null whenever `items` is.
   */
  records: ServerItemRecord[] | null;
  members: MemberDocument[] | null;
  /**
   * The names of the maps the room distributes. Null whenever `items` is:
   * they are read to tell which maps of the device a link would replace.
   */
  mapKeys: string[] | null;
}

export interface FetchRoomOptions {
  /**
   * False for a room this device has linked already: it holds the items, and
   * reading them again costs one read for each. Default true.
   */
  items?: boolean;
}

export async function fetchRoom(
  context: RoomServiceContext,
  roomId: string,
  options: FetchRoomOptions = {},
): Promise<RoomSnapshot> {
  const room = await requireRoom(context, roomId);
  const phase = roomPhase(room, context.now());
  const role: SharingRole = room.hostUid === context.uid ? "host" : "member";
  // A member reads the content of an open room; the host reads it always.
  const readable = role === "host" || phase === "open";
  if (!readable)
    return {
      room,
      phase,
      role,
      items: null,
      records: null,
      members: null,
      mapKeys: null,
    };
  const withItems = options.items !== false;
  const [records, members, maps] = await Promise.all([
    withItems ? context.server.listItems(roomId) : null,
    context.server.listMembers(roomId),
    withItems && room.mapIds.length ? context.server.listMaps(roomId) : null,
  ]);
  return {
    room,
    phase,
    role,
    items: records && records.filter((item) => !item.deleted),
    records,
    members,
    mapKeys: withItems
      ? (maps ?? []).flatMap((entry) =>
          entry.catalog ? [entry.catalog.mapKey] : [],
        )
      : null,
  };
}

/** The rooms the server lists for this account, on any device. */
export const listAccountRooms = (
  context: RoomServiceContext,
): Promise<UserRoomLists> => context.server.getUserRoomLists(context.uid);

// ---- leaving and ending (the minimum of 5.7) -----------------------------------

/**
 * How many handoffs go in the write that takes a member out of the room.
 * The rest is deleted in writes before it: a write holds a limited number of
 * documents, and a member can be a party of one handoff for every item of
 * its own execute lists and of the others'.
 */
export const MEMBER_HANDOFF_WRITE_SIZE = 100;

/**
 * The handoffs of the room that name `uid`: as the holder, as the taker, or
 * as whoever answered (the one who accepted an offer to anyone is in no
 * other field). They leave the server with the member (SHR-HAND-016). A
 * document this version cannot read is left to the other side and the host.
 */
const partyHandoffIds = (
  entries: readonly HandoffEntry[],
  uid: string,
): string[] =>
  entries
    .filter(
      (entry) =>
        entry.handoff !== null && handoffParties(entry.handoff).includes(uid),
    )
    .map((entry) => entry.handoffId);

/**
 * The pause marks of `uid` in the room, standing or taken off: they leave
 * the server with the member (protocol 5.12). The marks the member set on
 * others stay (SHR-DEC-203). A document this version cannot read is left to
 * the host.
 */
const memberPauseIds = (
  entries: readonly PauseEntry[],
  uid: string,
): string[] =>
  entries
    .filter((entry) => entry.pause?.memberUid === uid)
    .map((entry) => entry.pauseId);

/**
 * Deletes all but the last `MEMBER_HANDOFF_WRITE_SIZE` of the handoffs and
 * returns those: they go in the write that takes the member out.
 */
async function deleteAheadOfMember(
  context: RoomServiceContext,
  roomId: string,
  handoffIds: readonly string[],
): Promise<string[]> {
  const ahead = handoffIds.slice(
    0,
    Math.max(0, handoffIds.length - MEMBER_HANDOFF_WRITE_SIZE),
  );
  for (const batch of chunks(ahead, MEMBER_HANDOFF_WRITE_SIZE))
    await context.server.deleteHandoffs(roomId, batch);
  return handoffIds.slice(ahead.length);
}

/**
 * A member leaves the room, or drops a room it is no longer in from its
 * list. The host cannot leave; the host ends the room.
 */
export async function leaveRoom(
  context: RoomServiceContext,
  roomId: string,
): Promise<void> {
  const lists = await context.server.getUserRoomLists(context.uid);
  const next: UserRoomLists = {
    hostedRoomIds: lists.hostedRoomIds,
    joinedRoomIds: without(lists.joinedRoomIds, roomId),
  };
  let room: RoomDocument | null = null;
  try {
    room = await context.server.getRoom(roomId);
  } catch (error) {
    if (!isSharingServerError(error, "not_authorized")) throw error;
  }
  if (room && room.hostUid === context.uid) throw fail("host_must_close_room");
  if (room?.memberUids.includes(context.uid)) {
    // The member's routes leave the server with the member (SHR-ROUTE-008).
    // An ended room cannot be listed; the host removes them when it ends it.
    let routeDayIds: string[] = [];
    try {
      routeDayIds = (await context.server.listRoutes(roomId, context.uid)).map(
        (entry) => entry.dayId,
      );
    } catch (error) {
      if (!isSharingServerError(error, "not_authorized")) throw error;
    }
    // So do the handoffs the member is a party of (SHR-HAND-016; the records
    // of a takeover are among them) and the member's own pause marks
    // (protocol 5.12). The server takes their delete only while each is
    // there and names the member, and another device may delete one at the
    // same moment: when the write is refused, they are listed and the write
    // is tried once more.
    for (let attempt = 0; ; attempt += 1) {
      let handoffIds: string[] = [];
      let pauseIds: string[] = [];
      try {
        handoffIds = partyHandoffIds(
          await context.server.listHandoffs(roomId),
          context.uid,
        );
        pauseIds = memberPauseIds(
          await context.server.listPauses(roomId),
          context.uid,
        );
      } catch (error) {
        if (!isSharingServerError(error, "not_authorized")) throw error;
      }
      try {
        await context.server.leaveRoom({
          roomId,
          uid: context.uid,
          lists: next,
          routeDayIds,
          handoffIds: await deleteAheadOfMember(context, roomId, handoffIds),
          pauseIds,
        });
        return;
      } catch (error) {
        if (
          attempt > 0 ||
          !(handoffIds.length || pauseIds.length) ||
          !isSharingServerError(error, "not_authorized")
        )
          throw error;
      }
    }
  }
  // Removed by the host, or the room is gone: only the list is corrected.
  if (lists.joinedRoomIds.includes(roomId))
    await context.server.setUserRoomLists(context.uid, next);
}

/**
 * The host takes a member out of the room (protocol 5.7). The member's
 * document, join proof, routes, the handoffs it is a party of and its pause
 * marks (protocol 5.12) leave the server in the same write, so the member
 * reads and writes nothing of the room from then on, and no mark names
 * somebody who is not there. A member that is no longer in the room is not
 * an error: the wanted state is reached.
 *
 * The invite is not touched. A member that still has the invite URL can join
 * again with it; the caller tells the host to make a new invite.
 */
export async function removeMember(
  context: RoomServiceContext,
  roomId: string,
  memberUid: string,
): Promise<void> {
  const room = await requireRoom(context, roomId);
  requireHost(context, room);
  if (memberUid === context.uid) throw fail("host_must_close_room");
  if (!room.memberUids.includes(memberUid)) return;
  const routes = await context.server.listRoutes(roomId, memberUid);
  const handoffIds = partyHandoffIds(
    await context.server.listHandoffs(roomId),
    memberUid,
  );
  const pauseIds = memberPauseIds(
    await context.server.listPauses(roomId),
    memberUid,
  );
  await context.server.removeMember(
    roomId,
    memberUid,
    routes.map((entry) => entry.dayId),
    await deleteAheadOfMember(context, roomId, handoffIds),
    pauseIds,
  );
}

/**
 * The host ends the room and removes what it holds. Every step can be
 * repeated, so an ending that was interrupted is finished by calling this
 * again.
 */
export async function closeRoom(
  context: RoomServiceContext,
  roomId: string,
): Promise<void> {
  // Invites first: nobody can join a room that is about to end.
  await revokeRoomInvites(context, roomId);
  const room = await requireRoom(context, roomId);
  requireHost(context, room);
  if (room.status !== "closed") await context.server.closeRoom(roomId);
  const items = await context.server.listItems(roomId);
  for (const batch of chunks(items, ROOM_SETTINGS.itemBatchSize))
    await context.server.deleteItems(
      roomId,
      batch.map((item) => item.itemId),
    );
  // The maps with their parts, the per-day settings and every member's
  // routes (protocol 5.7). The room is closed: nobody writes them any more.
  const mapIds = new Set([
    ...room.mapIds,
    ...(await context.server.listMaps(roomId)).map((entry) => entry.mapId),
  ]);
  for (const mapId of mapIds)
    await context.server.deleteMap(roomId, mapId, false);
  await context.server.deleteLayout(roomId);
  // Where the event's sheet is, kept for the host's own devices (3.12).
  await context.server.deleteHostState(roomId);
  for (const memberUid of room.memberUids) {
    const routes = await context.server.listRoutes(roomId, memberUid);
    if (routes.length)
      await context.server.deleteRoutes(
        roomId,
        memberUid,
        routes.map((entry) => entry.dayId),
      );
  }
  // Every handoff of the room, whatever its state and whoever it names
  // (SHR-HAND-016): before the members, as the protocol orders it.
  const handoffs = await context.server.listHandoffs(roomId);
  for (const batch of chunks(handoffs, ROOM_SETTINGS.itemBatchSize))
    await context.server.deleteHandoffs(
      roomId,
      batch.map((entry) => entry.handoffId),
    );
  // Every pause mark of the room, standing or taken off (protocol 5.12).
  const pauses = await context.server.listPauses(roomId);
  for (const batch of chunks(pauses, ROOM_SETTINGS.itemBatchSize))
    await context.server.deletePauses(
      roomId,
      batch.map((entry) => entry.pauseId),
    );
  await context.server.deleteMembers(roomId, room.memberUids);
  const lists = await context.server.getUserRoomLists(context.uid);
  if (
    lists.hostedRoomIds.includes(roomId) ||
    lists.joinedRoomIds.includes(roomId)
  )
    await context.server.setUserRoomLists(context.uid, {
      hostedRoomIds: without(lists.hostedRoomIds, roomId),
      joinedRoomIds: without(lists.joinedRoomIds, roomId),
    });
}

/**
 * The room operations of M3 (protocol 5.1, 5.2, 5.3 and the minimum of 5.7):
 * create, resume, invite, preview, join, read, leave and end. This file does
 * not name the SDK; it works on `SharingServerApi`, so the same code runs
 * against the real rules in the emulator and against fakes.
 *
 * Nothing here writes to the device. The caller stores what must survive.
 */
import type { ShoppingItem } from "../../../types/item";
import { createInviteSecret } from "../domain/inviteLink";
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
import type { NewServerItem, SharingServerApi } from "./sharingServerApi";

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
  const gate = await context.server.getRuntimeGate();
  if (!gate || !gate[operation]) throw fail("sharing_disabled");
  if (!gate.protocolVersions.includes(SHARING_PROTOCOL_VERSION))
    throw fail("protocol_mismatch");
}

async function requireRoom(
  context: RoomServiceContext,
  roomId: string,
): Promise<RoomDocument> {
  let room: RoomDocument | null;
  try {
    room = await context.server.getRoom(roomId);
  } catch (error) {
    // A room this account is not in cannot be read at all.
    if (isSharingServerError(error, "not_authorized"))
      throw fail("member_inactive");
    throw error;
  }
  if (!room) throw fail("room_not_found");
  return room;
}

const requireHost = (context: RoomServiceContext, room: RoomDocument): void => {
  if (room.hostUid !== context.uid) throw fail("not_authorized");
};

// ---- creating a room (5.1) -------------------------------------------------

export interface CreateRoomRequest {
  /** Shown to the people who are invited. */
  eventLabel: string;
  items: readonly ShoppingItem[];
  nickname: string;
}

export interface CreationHooks {
  /**
   * The room exists on the server, still closed to everyone else. The caller
   * records the link here, so an interrupted creation can be found again.
   */
  onRoomCreated?(roomId: string): Promise<void>;
  onProgress?(registered: number, total: number): void;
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
      `品目が${result.itemCount.toLocaleString("ja-JP")}件あるため共有できません（上限${result.itemCountLimit.toLocaleString("ja-JP")}件）。`,
    );
  if (!result.shareable)
    throw fail(
      "invalid_request",
      "共有できない内容の品目があるため、共有を始められません。",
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

/** The room opens only after the server holds exactly the expected items. */
async function openAfterCount(
  context: RoomServiceContext,
  roomId: string,
  expected: number,
): Promise<void> {
  const count = await context.server.countItems(roomId);
  if (count !== expected)
    throw fail(
      "invalid_request",
      `サーバーに登録された品目の数（${count}件）が、このイベントの品目の数（${expected}件）と一致しません。共有ルームは公開していません。`,
    );
  await context.server.openRoom(roomId, expected);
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
  await openAfterCount(context, roomId, total);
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
): Promise<RoomCreation> {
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
        "サーバーに登録済みの品目が、この端末のイベントの内容と一致しないため、作成を再開できません。この共有ルームを終了してから、作り直してください。",
      );
  }
  const done = new Set(registered.map((entry) => entry.itemId));
  const missing = items.filter((item) => !done.has(item.id));
  const total = items.length;
  await registerItems(context, roomId, missing, done.size, total, hooks);
  await openAfterCount(context, roomId, total);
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

/** A new invite for an open room. It ends with the room. */
export async function issueInvite(
  context: RoomServiceContext,
  roomId: string,
): Promise<InviteDocument> {
  const room = await requireRoom(context, roomId);
  requireHost(context, room);
  const phase = roomPhase(room, context.now());
  if (phase === "initializing") throw fail("room_initializing");
  if (phase === "closed") throw fail("room_closed");
  if (phase === "expired") throw fail("room_expired");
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
  await context.server.createInvite(invite);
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
  const invite = await context.server.getInvite(inviteId);
  if (!invite) throw fail("invite_invalid");
  if (invite.expiresAt <= context.now()) throw fail("invite_expired");
  const lists = await context.server.getUserRoomLists(context.uid);
  const alreadyMember = lists.joinedRoomIds.includes(invite.roomId);
  if (!alreadyMember) await requireGate(context, "joinEnabled");
  return { invite, alreadyMember, lists };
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
  if (lists.joinedRoomIds.length >= ROOM_SETTINGS.joinedRoomLimit)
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
        joinedRoomIds: [...lists.joinedRoomIds, invite.roomId],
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
    return { room, phase, role, items: null, records: null, members: null };
  const [records, members] = await Promise.all([
    options.items === false ? null : context.server.listItems(roomId),
    context.server.listMembers(roomId),
  ]);
  return {
    room,
    phase,
    role,
    items: records && records.filter((item) => !item.deleted),
    records,
    members,
  };
}

/** The rooms the server lists for this account, on any device. */
export const listAccountRooms = (
  context: RoomServiceContext,
): Promise<UserRoomLists> => context.server.getUserRoomLists(context.uid);

// ---- leaving and ending (the minimum of 5.7) -----------------------------------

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
    await context.server.leaveRoom({ roomId, uid: context.uid, lists: next });
    return;
  }
  // Removed by the host, or the room is gone: only the list is corrected.
  if (lists.joinedRoomIds.includes(roomId))
    await context.server.setUserRoomLists(context.uid, next);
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

/**
 * What the sharing screen can do with a room: the server operation and the
 * record this device keeps of it, in the order that leaves a room findable
 * if the app stops in between.
 */
import type { ShoppingItem } from "../../../types/item";
import type { InviteDocument, UserRoomLists } from "../domain/roomDocuments";
import { SharingServerError } from "../domain/serverErrors";
import {
  isServerTime,
  type ServerItem,
  type ServerItemRecord,
} from "../domain/sharedItem";
import type { RandomBytes } from "../domain/signInHandoff";
import {
  SHARING_RECORD_SCHEMA_VERSION,
  type NewRoomLink,
  type ReplicaRecord,
  type RoomLinkRecord,
} from "../types";
import {
  closeRoom,
  createRoom,
  fetchRoom,
  issueInvite,
  joinRoom,
  leaveRoom,
  listAccountRooms,
  listRoomInvites,
  previewInvite,
  resumeRoomCreation,
  revokeRoomInvites,
  type FetchRoomOptions,
  type InvitePreview,
  type JoinResult,
  type RoomServiceContext,
  type RoomSnapshot,
} from "./roomService";
import type { SharingClientSession } from "./sharingClient";

export type CreationProgress = (registered: number, total: number) => void;

export interface SharingRoomActions {
  /** Creates the room from a local event, opens it and makes an invite. */
  createRoom(
    input: {
      eventName: string;
      items: readonly ShoppingItem[];
      nickname: string;
    },
    onProgress?: CreationProgress,
  ): Promise<{ roomId: string; invite: InviteDocument }>;
  /** Finishes a creation that stopped before the room was opened. */
  resumeCreation(
    roomId: string,
    items: readonly ShoppingItem[],
    onProgress?: CreationProgress,
  ): Promise<void>;
  /**
   * Reads the room. With `items: false` its items are not read: for a room
   * this device has linked already, which is neither taken in nor attached.
   */
  loadRoom(roomId: string, options?: FetchRoomOptions): Promise<RoomSnapshot>;
  /** The room's usable invite, read from the server. Null when none. */
  loadInvite(roomId: string): Promise<InviteDocument | null>;
  /** A new invite; every older invite of the room stops working. */
  replaceInvite(roomId: string): Promise<InviteDocument>;
  previewInvite(inviteId: string): Promise<InvitePreview>;
  joinRoom(inviteId: string, nickname: string): Promise<JoinResult>;
  /** Links a room this account is in to a local event of this device. */
  attachRoom(snapshot: RoomSnapshot, eventName: string): Promise<void>;
  /** The rooms the server lists for the account, on any device. */
  listAccountRooms(): Promise<UserRoomLists>;
  /** A member leaves; this device forgets the room. */
  leaveRoom(roomId: string): Promise<void>;
  /** The host ends the room; this device forgets it. */
  closeRoom(roomId: string): Promise<void>;
  /** Forgets the room on this device only. Nothing is sent. */
  unlinkRoom(roomId: string): Promise<void>;
}

/** The part of the sharing bridge the actions need. */
export interface SharingRoomStore {
  links(): readonly RoomLinkRecord[];
  saveRoomLink(
    link: NewRoomLink,
    replicas?: readonly ReplicaRecord[],
  ): Promise<RoomLinkRecord>;
  putReplicas(records: readonly ReplicaRecord[]): Promise<void>;
  removeRoom(roomId: string): Promise<void>;
}

export interface SharingRoomActionDependencies {
  session(): SharingClientSession | null;
  store: SharingRoomStore;
  now(): number;
  random: RandomBytes;
}

/**
 * The records a device stores when it links a room. Items read from the
 * server (`ServerItemRecord`) keep the server's time, who recorded the
 * purchase, and the deleted ones among them: the sync session then starts
 * from that time and receives only what changed later. Items the host has
 * just registered from its own event have no server time yet; the host's
 * first session receives them once.
 */
const toReplicas = (
  roomId: string,
  items: readonly (ServerItem | ServerItemRecord)[],
): ReplicaRecord[] =>
  items.map((item) => ({
    schemaVersion: SHARING_RECORD_SCHEMA_VERSION,
    roomId,
    itemId: item.itemId,
    rowVersion: item.rowVersion,
    item: item.fields,
    ...(item.deleted ? { deleted: true } : {}),
    ...("updatedAt" in item && isServerTime(item.updatedAt)
      ? {
          updatedAt: item.updatedAt,
          purchaseUpdatedByUid: item.purchaseUpdatedByUid,
          purchaseUpdatedAt: item.purchaseUpdatedAt,
        }
      : {}),
  }));

export function createSharingRoomActions(
  dependencies: SharingRoomActionDependencies,
): SharingRoomActions {
  const { store } = dependencies;
  const context = (): RoomServiceContext => {
    const session = dependencies.session();
    if (!session) throw new SharingServerError("not_authenticated");
    return {
      server: session.server,
      uid: session.uid,
      now: dependencies.now,
      random: dependencies.random,
    };
  };
  const isLinked = (roomId: string): boolean =>
    store.links().some((link) => link.roomId === roomId);
  const forget = async (roomId: string): Promise<void> => {
    if (isLinked(roomId)) await store.removeRoom(roomId);
  };
  // Every action starts by resolving the session, inside the promise.
  const act =
    <A extends unknown[], T>(
      work: (ctx: RoomServiceContext, ...args: A) => Promise<T>,
    ) =>
    async (...args: A): Promise<T> =>
      work(context(), ...args);

  return {
    createRoom: act(async (ctx, input, onProgress) => {
      if (
        store
          .links()
          .some(
            (link) =>
              link.state === "linked" && link.eventName === input.eventName,
          )
      )
        throw new SharingServerError(
          "invalid_request",
          `「${input.eventName}」は、既に共有ルームに結び付いています。`,
        );
      const created = await createRoom(
        ctx,
        {
          eventLabel: input.eventName,
          items: input.items,
          nickname: input.nickname,
        },
        {
          // Recorded before the items go out: if the app stops here, the
          // room is found again from this event and can be resumed or ended.
          onRoomCreated: async (roomId) => {
            await store.saveRoomLink({
              roomId,
              eventName: input.eventName,
              uid: ctx.uid,
              role: "host",
            });
          },
          onProgress,
        },
      );
      await store.putReplicas(toReplicas(created.roomId, created.items));
      const invite = await issueInvite(ctx, created.roomId);
      return { roomId: created.roomId, invite };
    }),

    resumeCreation: act(async (ctx, roomId, items, onProgress) => {
      const resumed = await resumeRoomCreation(ctx, roomId, items, {
        onProgress,
      });
      await store.putReplicas(toReplicas(roomId, resumed.items));
    }),

    loadRoom: act((ctx, roomId, options) => fetchRoom(ctx, roomId, options)),

    loadInvite: act(
      async (ctx, roomId) => (await listRoomInvites(ctx, roomId))[0] ?? null,
    ),

    replaceInvite: act(async (ctx, roomId) => {
      await revokeRoomInvites(ctx, roomId);
      return issueInvite(ctx, roomId);
    }),

    previewInvite: act((ctx, inviteId) => previewInvite(ctx, inviteId)),

    joinRoom: act((ctx, inviteId, nickname) =>
      joinRoom(ctx, inviteId, nickname),
    ),

    attachRoom: act(async (ctx, snapshot, eventName) => {
      if (!snapshot.items || !snapshot.records)
        throw new SharingServerError(
          snapshot.phase === "expired" ? "room_expired" : "room_closed",
        );
      await store.saveRoomLink(
        {
          roomId: snapshot.room.roomId,
          eventName,
          uid: ctx.uid,
          role: snapshot.role,
        },
        // The deleted items too: the session compares the count and the
        // versions of all of them with the server before it trusts them.
        toReplicas(snapshot.room.roomId, snapshot.records),
      );
    }),

    listAccountRooms: act((ctx) => listAccountRooms(ctx)),

    leaveRoom: act(async (ctx, roomId) => {
      await leaveRoom(ctx, roomId);
      await forget(roomId);
    }),

    closeRoom: act(async (ctx, roomId) => {
      await closeRoom(ctx, roomId);
      await forget(roomId);
    }),

    unlinkRoom: (roomId) => forget(roomId),
  };
}

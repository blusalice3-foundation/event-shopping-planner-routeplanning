/**
 * What the sharing screen can do with a room: the server operation and the
 * record this device keeps of it, in the order that leaves a room findable
 * if the app stops in between.
 */
import type { ShoppingItem } from "../../../types/item";
import { ownValue } from "../../../utils/ownRecord";
import {
  isMapCodecError,
  MAP_CODEC_FAILURE_TEXT,
  type MapCodec,
} from "../domain/mapCodec";
import { beginOwnRoomStop } from "../domain/ownRoomStop";
import type { InviteDocument, UserRoomLists } from "../domain/roomDocuments";
import { endedRoomLinksOf, ongoingRoomEventNames } from "../domain/roomLink";
import { SharingServerError } from "../domain/serverErrors";
import {
  buildSharedLayout,
  MAP_LIMITS,
  MAP_SHARE_PROBLEM_TEXT,
  selectShareableMaps,
  toSharedHalls,
  type SharedEventSource,
} from "../domain/sharedMap";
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
  removeMember,
  resumeRoomCreation,
  revokeRoomInvites,
  type FetchRoomOptions,
  type InvitePreview,
  type JoinResult,
  type RoomMapUpload,
  type RoomServiceContext,
  type RoomSharedContent,
  type RoomSnapshot,
} from "./roomService";
import { sharedMapCodec } from "./mapCodecClient";
import type { SharingClientSession } from "./sharingClient";

/**
 * How far a creation is: the items registered, then the maps sent. `maps`
 * is absent while the items are being registered.
 */
export type CreationProgress = (
  registered: number,
  total: number,
  maps?: { sent: number; total: number },
) => void;

/**
 * The maps, halls and per-day settings of an event, packed for a room
 * (SHR-MAP-005, SHR-MAP-009): what will be distributed, and what is left out
 * and why. Made before the room is created, so the host sees both first.
 */
export interface SharedContentPreparation {
  /** Handed to `createRoom` and `resumeCreation` as it is. */
  content: RoomSharedContent;
  maps: ReadonlyArray<{
    mapKey: string;
    hallCount: number;
    compressedBytes: number;
  }>;
  /** Maps that are not distributed, each with the reason as a sentence. */
  excluded: ReadonlyArray<{ mapKey: string; reason: string }>;
  /** What else is not distributed (days beyond the limit, simple halls). */
  notes: readonly string[];
  /** The days whose settings are distributed. */
  dayCount: number;
}

export interface SharingRoomActions {
  /** Packs the maps of an event; nothing is sent. */
  prepareSharedContent(
    source: SharedEventSource,
  ): Promise<SharedContentPreparation>;
  /** Creates the room from a local event, opens it and makes an invite. */
  createRoom(
    input: {
      eventName: string;
      items: readonly ShoppingItem[];
      nickname: string;
      shared?: RoomSharedContent;
    },
    onProgress?: CreationProgress,
  ): Promise<{ roomId: string; invite: InviteDocument }>;
  /** Finishes a creation that stopped before the room was opened. */
  resumeCreation(
    roomId: string,
    items: readonly ShoppingItem[],
    onProgress?: CreationProgress,
    shared?: RoomSharedContent,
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
  /**
   * Stops the room's invite without making a new one: nobody joins with the
   * URL or the QR code any more. Who is in the room stays in it.
   */
  revokeInvite(roomId: string): Promise<void>;
  /**
   * The host takes a member out of the room. The member's routes leave the
   * server with it. The invite stays as it is.
   */
  removeMember(roomId: string, memberUid: string): Promise<void>;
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
  /** Packs the maps; default: the worker of this tab. */
  codec?: MapCodec;
}

/** Packs the maps of an event in the order a room takes them. */
export async function prepareSharedContent(
  source: SharedEventSource,
  codec: MapCodec,
): Promise<SharedContentPreparation> {
  const selection = selectShareableMaps(source);
  const excluded = selection.excluded.map((entry) => ({
    mapKey: entry.mapKey,
    reason: MAP_SHARE_PROBLEM_TEXT[entry.problem],
  }));
  const maps: RoomMapUpload[] = [];
  for (const mapKey of selection.mapKeys) {
    const map = ownValue(source.maps, mapKey);
    const halls = toSharedHalls(ownValue(source.hallDefinitions, mapKey));
    if (!map || !halls) continue;
    if (maps.length >= MAP_LIMITS.mapsPerRoom) {
      excluded.push({ mapKey, reason: MAP_SHARE_PROBLEM_TEXT.count });
      continue;
    }
    try {
      maps.push({ mapKey, halls, packed: await codec.pack(map) });
    } catch (error) {
      if (!isMapCodecError(error)) throw error;
      excluded.push({
        mapKey,
        reason:
          error.failure === "too-large"
            ? MAP_SHARE_PROBLEM_TEXT.size
            : MAP_CODEC_FAILURE_TEXT[error.failure],
      });
    }
  }
  const layout = buildSharedLayout(
    source,
    new Set(maps.map((map) => map.mapKey)),
  );
  return {
    content: { maps, layout: layout.days },
    maps: maps.map((map) => ({
      mapKey: map.mapKey,
      hallCount: map.halls.length,
      compressedBytes: map.packed.compressedBytes,
    })),
    excluded,
    notes: [
      ...(layout.problem ? [layout.problem] : []),
      ...layout.skippedDays.map(
        (day) =>
          `「${day}」は、共有できる日の数（${MAP_LIMITS.layoutDays}日）または名前の長さを超えるため、その日の設定と回る順番を共有しません。`,
      ),
    ],
    dayCount: Object.keys(layout.days).length,
  };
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
    // Who added the item: a member's device tells its own items by it.
    ...("createdByUid" in item && item.createdByUid
      ? { createdByUid: item.createdByUid }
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
  /**
   * Before another room is linked to the event: the rooms that are over for
   * this device and still linked to it leave the device, as "unlink on this
   * device" does. The screens say so before the user chooses the event.
   */
  const forgetEndedRoomsOf = async (
    eventName: string,
    keepRoomId: string,
  ): Promise<void> => {
    for (const link of endedRoomLinksOf(store.links(), eventName))
      if (link.roomId !== keepRoomId) await store.removeRoom(link.roomId);
  };
  /**
   * Ending or leaving a room, as asked on this device. The session sees the
   * room stop before the link leaves the device; the mark tells the screen
   * that this stop is not news (see `ownRoomStop`). A try that fails takes
   * the mark back.
   */
  const asOwnStop = async (
    roomId: string,
    work: () => Promise<void>,
  ): Promise<void> => {
    const failed = beginOwnRoomStop(roomId);
    try {
      await work();
    } catch (error) {
      failed();
      throw error;
    }
  };
  // Every action starts by resolving the session, inside the promise.
  const act =
    <A extends unknown[], T>(
      work: (ctx: RoomServiceContext, ...args: A) => Promise<T>,
    ) =>
    async (...args: A): Promise<T> =>
      work(context(), ...args);

  return {
    prepareSharedContent: (source) =>
      prepareSharedContent(source, dependencies.codec ?? sharedMapCodec()),

    createRoom: act(async (ctx, input, onProgress) => {
      // A room that is over for this device does not stand in the way.
      if (ongoingRoomEventNames(store.links()).has(input.eventName))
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
          shared: input.shared,
        },
        {
          // Recorded before the items go out: if the app stops here, the
          // room is found again from this event and can be resumed or ended.
          onRoomCreated: async (roomId) => {
            await forgetEndedRoomsOf(input.eventName, roomId);
            await store.saveRoomLink({
              roomId,
              eventName: input.eventName,
              uid: ctx.uid,
              role: "host",
              // The room's maps and settings come from this event.
              mapsSeeded: true,
            });
          },
          onProgress,
          onMapProgress: (sent, total) =>
            onProgress?.(input.items.length, input.items.length, {
              sent,
              total,
            }),
        },
      );
      await store.putReplicas(toReplicas(created.roomId, created.items));
      const invite = await issueInvite(ctx, created.roomId);
      return { roomId: created.roomId, invite };
    }),

    resumeCreation: act(async (ctx, roomId, items, onProgress, shared) => {
      const resumed = await resumeRoomCreation(
        ctx,
        roomId,
        items,
        {
          onProgress,
          onMapProgress: (sent, total) =>
            onProgress?.(items.length, items.length, { sent, total }),
        },
        shared,
      );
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

    revokeInvite: act((ctx, roomId) => revokeRoomInvites(ctx, roomId)),

    removeMember: act((ctx, roomId, memberUid) =>
      removeMember(ctx, roomId, memberUid),
    ),

    previewInvite: act((ctx, inviteId) => previewInvite(ctx, inviteId)),

    joinRoom: act((ctx, inviteId, nickname) =>
      joinRoom(ctx, inviteId, nickname),
    ),

    attachRoom: act(async (ctx, snapshot, eventName) => {
      if (!snapshot.items || !snapshot.records)
        throw new SharingServerError(
          snapshot.phase === "expired" ? "room_expired" : "room_closed",
        );
      await forgetEndedRoomsOf(eventName, snapshot.room.roomId);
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

    leaveRoom: act((ctx, roomId) =>
      asOwnStop(roomId, async () => {
        await leaveRoom(ctx, roomId);
        await forget(roomId);
      }),
    ),

    closeRoom: act((ctx, roomId) =>
      asOwnStop(roomId, async () => {
        await closeRoom(ctx, roomId);
        await forget(roomId);
      }),
    ),

    unlinkRoom: (roomId) => forget(roomId),
  };
}

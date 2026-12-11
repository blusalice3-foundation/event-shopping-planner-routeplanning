import type {
  InviteDocument,
  MemberDocument,
  RoomDocument,
  RuntimeGate,
  UserRoomLists,
} from "../features/sharing/domain/roomDocuments";
import { SharingServerError } from "../features/sharing/domain/serverErrors";
import type { ServerItem } from "../features/sharing/domain/sharedItem";
import type { SharingServerApi } from "../features/sharing/data/sharingServerApi";

/**
 * The server side of sharing, in memory, for tests. It refuses what the
 * rules refuse in the cases the client depends on; the rules themselves are
 * tested in the emulator (`npm run test:sharing-rules`,
 * `npm run test:sharing-client`). A refusal carries no reason, as on the
 * real server.
 */
export interface FakeSharingWorld {
  gate: RuntimeGate | null;
  rooms: Map<string, RoomDocument>;
  members: Map<string, Map<string, MemberDocument>>;
  items: Map<string, Map<string, ServerItem>>;
  invites: Map<string, InviteDocument>;
  users: Map<string, UserRoomLists>;
  /** Every call, in order: `uid method`. */
  calls: string[];
  serverFor(uid: string): SharingServerApi;
  /**
   * The next call of `method` rejects with `error`. With `after: true` the
   * call takes effect first, as when the answer is lost on the way back.
   */
  failNext(
    method: keyof SharingServerApi,
    error: unknown,
    options?: { after?: boolean },
  ): void;
}

const denied = () => new SharingServerError("not_authorized");

export function createFakeSharingWorld(
  now: () => number = Date.now,
): FakeSharingWorld {
  const failures = new Map<string, { error: unknown; after: boolean }>();
  const world: FakeSharingWorld = {
    gate: {
      protocolVersions: ["sharing-fs-v1"],
      createEnabled: true,
      joinEnabled: true,
      writesEnabled: true,
    },
    rooms: new Map(),
    members: new Map(),
    items: new Map(),
    invites: new Map(),
    users: new Map(),
    calls: [],
    failNext(method, error, options = {}) {
      failures.set(method, { error, after: options.after ?? false });
    },
    serverFor(uid) {
      const listsOf = (owner: string): UserRoomLists =>
        world.users.get(owner) ?? { hostedRoomIds: [], joinedRoomIds: [] };
      const roomOf = (roomId: string): RoomDocument => {
        const room = world.rooms.get(roomId);
        // A room the account is not in cannot be told from one that is absent.
        if (!room || !room.memberUids.includes(uid)) throw denied();
        return room;
      };
      const live = (room: RoomDocument) => room.expiresAt > now();
      const readable = (roomId: string): RoomDocument => {
        const room = roomOf(roomId);
        if (room.hostUid === uid) return room;
        if (room.status !== "open" || !live(room)) throw denied();
        return room;
      };
      const hostOf = (roomId: string): RoomDocument => {
        const room = roomOf(roomId);
        if (room.hostUid !== uid) throw denied();
        return room;
      };
      const ended = (room: RoomDocument) =>
        room.status === "closed" || !live(room);
      const itemsOf = (roomId: string) => {
        const map = world.items.get(roomId) ?? new Map<string, ServerItem>();
        world.items.set(roomId, map);
        return map;
      };
      const membersOf = (roomId: string) => {
        const map =
          world.members.get(roomId) ?? new Map<string, MemberDocument>();
        world.members.set(roomId, map);
        return map;
      };

      const operations: SharingServerApi = {
        getRuntimeGate: async () => world.gate,
        getUserRoomLists: async (owner) => {
          if (owner !== uid) throw denied();
          const lists = listsOf(owner);
          return {
            hostedRoomIds: [...lists.hostedRoomIds],
            joinedRoomIds: [...lists.joinedRoomIds],
          };
        },
        setUserRoomLists: async (owner, lists) => {
          if (owner !== uid) throw denied();
          // A hosted room leaves the list only once it has ended.
          for (const roomId of listsOf(owner).hostedRoomIds) {
            const room = world.rooms.get(roomId);
            if (!lists.hostedRoomIds.includes(roomId) && room && !ended(room))
              throw denied();
          }
          world.users.set(owner, lists);
        },
        createRoom: async (input) => {
          if (input.uid !== uid || !world.gate?.createEnabled) throw denied();
          if (world.rooms.has(input.roomId))
            throw new SharingServerError("revision_conflict");
          world.rooms.set(input.roomId, {
            roomId: input.roomId,
            protocolVersion: "sharing-fs-v1",
            eventLabel: input.eventLabel,
            hostUid: uid,
            status: "initializing",
            memberUids: [uid],
            maxMembers: input.maxMembers,
            acceptingMembers: true,
            itemCount: 0,
            createdAt: now(),
            expiresAt: input.expiresAt,
            closedAt: null,
          });
          membersOf(input.roomId).set(uid, {
            uid,
            nickname: input.nickname,
            color: input.color,
            role: "host",
            joinedAt: now(),
          });
          world.users.set(uid, input.lists);
        },
        getRoom: async (roomId) => ({ ...roomOf(roomId) }),
        openRoom: async (roomId, itemCount) => {
          const room = hostOf(roomId);
          if (room.status !== "initializing" || !live(room)) throw denied();
          if (itemsOf(roomId).size !== itemCount) throw denied();
          world.rooms.set(roomId, { ...room, status: "open", itemCount });
        },
        closeRoom: async (roomId) => {
          const room = hostOf(roomId);
          world.rooms.set(roomId, {
            ...room,
            status: "closed",
            closedAt: now(),
          });
        },
        createItems: async (roomId, author, entries) => {
          const room = hostOf(roomId);
          if (author !== uid || room.status === "closed" || !live(room))
            throw denied();
          if (entries.length > 100)
            throw new SharingServerError("invalid_request");
          const map = itemsOf(roomId);
          if (entries.some((entry) => map.has(entry.itemId)))
            throw new SharingServerError("revision_conflict");
          for (const entry of entries)
            map.set(entry.itemId, {
              itemId: entry.itemId,
              rowVersion: 1,
              deleted: false,
              fields: entry.fields,
            });
        },
        countItems: async (roomId) => {
          readable(roomId);
          return itemsOf(roomId).size;
        },
        listItems: async (roomId) => {
          readable(roomId);
          return [...itemsOf(roomId).values()];
        },
        deleteItems: async (roomId, itemIds) => {
          if (!ended(hostOf(roomId))) throw denied();
          for (const id of itemIds) itemsOf(roomId).delete(id);
        },
        listMembers: async (roomId) => {
          readable(roomId);
          return [...membersOf(roomId).values()];
        },
        setMemberColor: async (roomId, member, color) => {
          const current = membersOf(roomId).get(member);
          if (member !== uid || !current) throw denied();
          readable(roomId);
          membersOf(roomId).set(member, { ...current, color });
        },
        deleteMembers: async (roomId, uids) => {
          if (!ended(hostOf(roomId))) throw denied();
          for (const member of uids) membersOf(roomId).delete(member);
        },
        createInvite: async (invite) => {
          const room = hostOf(invite.roomId);
          if (invite.hostUid !== uid || room.status !== "open" || !live(room))
            throw denied();
          world.invites.set(invite.inviteId, { ...invite, createdAt: now() });
        },
        getInvite: async (inviteId) => {
          const invite = world.invites.get(inviteId);
          return invite ? { ...invite } : null;
        },
        listInvites: async (hostUid) => {
          if (hostUid !== uid) throw denied();
          return [...world.invites.values()].filter(
            (invite) => invite.hostUid === uid,
          );
        },
        deleteInvite: async (inviteId) => {
          const invite = world.invites.get(inviteId);
          if (invite && invite.hostUid !== uid) throw denied();
          world.invites.delete(inviteId);
        },
        joinRoom: async (input) => {
          const invite = world.invites.get(input.inviteId);
          const room = world.rooms.get(input.roomId);
          if (
            input.uid !== uid ||
            !invite ||
            invite.roomId !== input.roomId ||
            invite.expiresAt <= now() ||
            !room ||
            room.status !== "open" ||
            !live(room) ||
            !room.acceptingMembers ||
            !world.gate?.joinEnabled ||
            room.memberUids.includes(uid) ||
            room.memberUids.length >= room.maxMembers
          )
            throw denied();
          world.rooms.set(input.roomId, {
            ...room,
            memberUids: [...room.memberUids, uid],
          });
          membersOf(input.roomId).set(uid, {
            uid,
            nickname: input.nickname,
            color: input.color,
            role: "member",
            joinedAt: now(),
          });
          world.users.set(uid, input.lists);
        },
        leaveRoom: async (input) => {
          const room = roomOf(input.roomId);
          if (input.uid !== uid || room.hostUid === uid) throw denied();
          world.rooms.set(input.roomId, {
            ...room,
            memberUids: room.memberUids.filter((member) => member !== uid),
          });
          membersOf(input.roomId).delete(uid);
          world.users.set(uid, input.lists);
        },
      };

      // Every call is recorded and may be made to fail once.
      const recorded = {} as Record<string, unknown>;
      for (const [name, operation] of Object.entries(operations)) {
        recorded[name] = async (...args: unknown[]) => {
          world.calls.push(`${uid} ${name}`);
          const failure = failures.get(name);
          if (failure) failures.delete(name);
          if (failure && !failure.after) throw failure.error;
          const result: unknown = await (
            operation as (...values: unknown[]) => Promise<unknown>
          )(...args);
          if (failure) throw failure.error;
          return result;
        };
      }
      return recorded as unknown as SharingServerApi;
    },
  };
  return world;
}

/** Random bytes that differ from call to call and repeat from run to run. */
export function countingRandom(): (length: number) => Uint8Array {
  let counter = 0;
  return (length) => {
    counter += 1;
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index += 1)
      bytes[index] = (counter * 31 + index * 7) & 255;
    return bytes;
  };
}

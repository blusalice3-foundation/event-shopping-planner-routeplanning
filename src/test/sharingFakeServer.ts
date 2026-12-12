import type {
  InviteDocument,
  MemberDocument,
  RoomDocument,
  RuntimeGate,
  UserRoomLists,
} from "../features/sharing/domain/roomDocuments";
import { SharingServerError } from "../features/sharing/domain/serverErrors";
import {
  compareServerTime,
  type ServerItemRecord,
  type ServerTime,
} from "../features/sharing/domain/sharedItem";
import { decideItemOperation } from "../features/sharing/domain/syncOperations";
import type {
  ItemOperationResult,
  SharingServerApi,
  WatchHandlers,
} from "../features/sharing/data/sharingServerApi";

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
  items: Map<string, Map<string, ServerItemRecord>>;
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
  /** What the listeners would hand over is kept back until released. */
  holdListeners(): void;
  /**
   * Hands over what was kept back. `reverse` delivers the newest first and
   * `duplicate` delivers everything twice, as a network may.
   */
  releaseListeners(options?: { reverse?: boolean; duplicate?: boolean }): void;
  /** Ends every listener, as when the connection is lost. */
  breakListeners(error?: unknown): void;
  /**
   * The item listeners lose the server and go on trying, as when the SDK
   * has only its cache: nothing is handed over, they only say so.
   */
  staleListeners(): void;
  listenerCount(): number;
  /** Tells the listeners of a room that the test changed it directly. */
  announce(roomId: string): void;
}

const denied = () => new SharingServerError("not_authorized");

interface Watcher {
  kind: "items" | "room" | "members";
  roomId: string;
  uid: string;
  after: ServerTime | null;
  handlers: WatchHandlers<never>;
}

export function createFakeSharingWorld(
  now: () => number = Date.now,
): FakeSharingWorld {
  const failures = new Map<string, { error: unknown; after: boolean }>();
  const watchers = new Set<Watcher>();
  let held: Array<() => void> | null = null;
  let lastMicros = 0;
  /** One server time per write; later writes are strictly later. */
  const stamp = (): { time: ServerTime; millis: number } => {
    lastMicros = Math.max(now() * 1000, lastMicros + 1);
    return {
      time: {
        seconds: Math.floor(lastMicros / 1_000_000),
        nanoseconds: (lastMicros % 1_000_000) * 1000,
      },
      millis: Math.floor(lastMicros / 1000),
    };
  };
  const deliver = (work: () => void): void => {
    if (held) held.push(work);
    else queueMicrotask(work);
  };
  const live = (room: RoomDocument) => room.expiresAt > now();
  const canRead = (uid: string, roomId: string): boolean => {
    const room = world.rooms.get(roomId);
    if (!room || !room.memberUids.includes(uid)) return false;
    return room.hostUid === uid || (room.status === "open" && live(room));
  };
  const send = <T>(watcher: Watcher, value: T): void =>
    deliver(() => {
      if (watchers.has(watcher))
        (watcher.handlers as unknown as WatchHandlers<T>).next(value);
    });
  const end = (watcher: Watcher, error: unknown): void => {
    watchers.delete(watcher);
    deliver(() => watcher.handlers.error(error));
  };
  const emitItems = (roomId: string, records: ServerItemRecord[]): void => {
    for (const watcher of [...watchers])
      if (watcher.kind === "items" && watcher.roomId === roomId)
        send(
          watcher,
          records.map((record) => ({ ...record })),
        );
  };
  /** After a change of the room or its members: tell, or end, each listener. */
  const emitRoom = (roomId: string): void => {
    for (const watcher of [...watchers]) {
      if (watcher.roomId !== roomId) continue;
      const room = world.rooms.get(roomId);
      if (watcher.kind === "room") {
        if (room && room.memberUids.includes(watcher.uid))
          send(watcher, { ...room });
        else end(watcher, denied());
      } else if (!canRead(watcher.uid, roomId)) end(watcher, denied());
      else if (watcher.kind === "members")
        send(watcher, [...(world.members.get(roomId)?.values() ?? [])]);
    }
  };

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
    holdListeners() {
      held ??= [];
    },
    releaseListeners(options = {}) {
      const waiting = held ?? [];
      held = null;
      const ordered = options.reverse ? [...waiting].reverse() : waiting;
      for (const work of options.duplicate ? [...ordered, ...ordered] : ordered)
        work();
    },
    breakListeners(error = new SharingServerError("network")) {
      for (const watcher of [...watchers]) end(watcher, error);
    },
    staleListeners() {
      for (const watcher of [...watchers])
        if (watcher.kind === "items")
          deliver(() => {
            if (watchers.has(watcher)) watcher.handlers.stale?.();
          });
    },
    listenerCount: () => watchers.size,
    announce: emitRoom,
    serverFor(uid) {
      const listsOf = (owner: string): UserRoomLists =>
        world.users.get(owner) ?? { hostedRoomIds: [], joinedRoomIds: [] };
      const roomOf = (roomId: string): RoomDocument => {
        const room = world.rooms.get(roomId);
        // A room the account is not in cannot be told from one that is absent.
        if (!room || !room.memberUids.includes(uid)) throw denied();
        return room;
      };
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
        const map =
          world.items.get(roomId) ?? new Map<string, ServerItemRecord>();
        world.items.set(roomId, map);
        return map;
      };
      const membersOf = (roomId: string) => {
        const map =
          world.members.get(roomId) ?? new Map<string, MemberDocument>();
        world.members.set(roomId, map);
        return map;
      };
      const watch = (
        kind: Watcher["kind"],
        roomId: string,
        after: ServerTime | null,
        handlers: WatchHandlers<never>,
        first: () => unknown,
      ): (() => void) => {
        const watcher: Watcher = { kind, roomId, uid, after, handlers };
        const failure = failures.get(`watch:${kind}`);
        if (failure) {
          failures.delete(`watch:${kind}`);
          deliver(() => handlers.error(failure.error));
          return () => {};
        }
        watchers.add(watcher);
        try {
          send(watcher, first());
        } catch (error) {
          end(watcher, error);
        }
        return () => {
          watchers.delete(watcher);
        };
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
            lastSeenAt: now(),
          });
          world.users.set(uid, input.lists);
        },
        getRoom: async (roomId) => ({ ...roomOf(roomId) }),
        openRoom: async (roomId, itemCount) => {
          const room = hostOf(roomId);
          if (room.status !== "initializing" || !live(room)) throw denied();
          if (itemsOf(roomId).size !== itemCount) throw denied();
          world.rooms.set(roomId, { ...room, status: "open", itemCount });
          emitRoom(roomId);
        },
        closeRoom: async (roomId) => {
          const room = hostOf(roomId);
          world.rooms.set(roomId, {
            ...room,
            status: "closed",
            closedAt: now(),
          });
          emitRoom(roomId);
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
          const { time } = stamp();
          const created = entries.map(
            (entry): ServerItemRecord => ({
              itemId: entry.itemId,
              rowVersion: 1,
              deleted: false,
              fields: entry.fields,
              updatedAt: time,
              updatedByUid: uid,
              purchaseUpdatedByUid: null,
              purchaseUpdatedAt: null,
              lastOperationId: entry.operationId,
              lastOperationKind: "create",
            }),
          );
          for (const record of created) map.set(record.itemId, record);
          emitItems(roomId, created);
        },
        countItems: async (roomId) => {
          readable(roomId);
          return itemsOf(roomId).size;
        },
        listItems: async (roomId) => {
          readable(roomId);
          return [...itemsOf(roomId).values()].map((record) => ({ ...record }));
        },
        deleteItems: async (roomId, itemIds) => {
          if (!ended(hostOf(roomId))) throw denied();
          for (const id of itemIds) itemsOf(roomId).delete(id);
        },
        summarizeItems: async (roomId) => {
          readable(roomId);
          const records = [...itemsOf(roomId).values()];
          return {
            count: records.length,
            versionSum: records.reduce(
              (total, record) => total + record.rowVersion,
              0,
            ),
          };
        },
        watchItems: (roomId, after, handlers) =>
          watch(
            "items",
            roomId,
            after,
            handlers as unknown as WatchHandlers<never>,
            () => {
              readable(roomId);
              return [...itemsOf(roomId).values()]
                .filter(
                  (record) =>
                    after === null ||
                    (record.updatedAt !== null &&
                      compareServerTime(record.updatedAt, after) > 0),
                )
                .map((record) => ({ ...record }));
            },
          ),
        commitItemOperations: async (roomId, author, requested) => {
          const room = readable(roomId);
          if (
            author !== uid ||
            room.status !== "open" ||
            !live(room) ||
            !world.gate?.writesEnabled ||
            requested.length > 100 ||
            // Only the host changes an item's content.
            (room.hostUid !== uid &&
              requested.some((operation) => operation.kind !== "purchase"))
          )
            throw denied();
          const map = itemsOf(roomId);
          const decisions = requested.map((operation) =>
            decideItemOperation(map.get(operation.itemId) ?? null, operation),
          );
          const stopped = decisions.some(
            (decision) =>
              decision.outcome === "conflict" || decision.outcome === "invalid",
          );
          const { time, millis } = stamp();
          const written: ServerItemRecord[] = [];
          const results = requested.map((operation, index) => {
            const decision = decisions[index];
            const before = map.get(operation.itemId) ?? null;
            const base = {
              operationId: operation.operationId,
              itemId: operation.itemId,
            };
            if (decision.outcome !== "write")
              return {
                ...base,
                outcome: decision.outcome,
                server: before ? { ...before } : null,
              } satisfies ItemOperationResult;
            if (stopped)
              return {
                ...base,
                outcome: "not-attempted",
                server: before ? { ...before } : null,
              } satisfies ItemOperationResult;
            const purchase = operation.kind === "purchase";
            const record: ServerItemRecord = {
              itemId: operation.itemId,
              rowVersion: decision.rowVersion,
              deleted: decision.deleted,
              fields: decision.fields,
              updatedAt: time,
              updatedByUid: uid,
              purchaseUpdatedByUid: purchase
                ? uid
                : (before?.purchaseUpdatedByUid ?? null),
              purchaseUpdatedAt: purchase
                ? millis
                : (before?.purchaseUpdatedAt ?? null),
              lastOperationId: operation.operationId,
              lastOperationKind: operation.kind,
            };
            written.push(record);
            // The request itself does not learn the server's times.
            return {
              ...base,
              outcome: "applied",
              server: {
                ...record,
                updatedAt: null,
                purchaseUpdatedAt: purchase ? null : record.purchaseUpdatedAt,
              },
            } satisfies ItemOperationResult;
          });
          for (const record of written) map.set(record.itemId, record);
          if (written.length) emitItems(roomId, written);
          return results;
        },
        watchRoom: (roomId, handlers) =>
          watch(
            "room",
            roomId,
            null,
            handlers as unknown as WatchHandlers<never>,
            () => ({ ...roomOf(roomId) }),
          ),
        watchMembers: (roomId, handlers) =>
          watch(
            "members",
            roomId,
            null,
            handlers as unknown as WatchHandlers<never>,
            () => {
              readable(roomId);
              return [...membersOf(roomId).values()];
            },
          ),
        touchMember: async (roomId, member) => {
          const current = membersOf(roomId).get(member);
          if (member !== uid || !current) throw denied();
          readable(roomId);
          membersOf(roomId).set(member, { ...current, lastSeenAt: now() });
          emitRoom(roomId);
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
          emitRoom(roomId);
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
            lastSeenAt: now(),
          });
          world.users.set(uid, input.lists);
          emitRoom(input.roomId);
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
          emitRoom(input.roomId);
        },
      };

      // Every call is recorded and may be made to fail once. The listeners
      // answer at once (they return the function that detaches them), so
      // their failure is delivered to the handlers instead.
      const recorded = {} as Record<string, unknown>;
      for (const [name, operation] of Object.entries(operations)) {
        if (name.startsWith("watch")) {
          recorded[name] = (...args: unknown[]) => {
            world.calls.push(`${uid} ${name}`);
            const failure = failures.get(name);
            if (failure) {
              failures.delete(name);
              const kind = name === "watchItems" ? "items" : name.slice(5);
              failures.set(`watch:${kind.toLowerCase()}`, failure);
            }
            return (operation as (...values: unknown[]) => unknown)(...args);
          };
          continue;
        }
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

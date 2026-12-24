import {
  decideHandoffOffer,
  decideHandoffStep,
  decideTakeover,
  handoffIdOf,
  handoffParties,
  handoffReceiverUid,
  offerCounterpartUid,
  offerHandoffId,
  type HandoffDecision,
  type HandoffDocument,
} from "../features/sharing/domain/handoffs";
import {
  isHostStateSendable,
  type HostStateDocument,
} from "../features/sharing/domain/hostState";
import {
  decidePauseClear,
  decidePauseSet,
  pauseStands,
  type PauseDecision,
  type PauseDocument,
} from "../features/sharing/domain/pauses";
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
import {
  MAP_LIMITS,
  type LayoutDocument,
  type MapCatalog,
  type MapPart,
  type RouteDocument,
} from "../features/sharing/domain/sharedMap";
import { SHARING_LIMITS } from "../features/sharing/domain/shareability";
import { TAKEOVER_BATCH_LIMIT } from "../features/sharing/domain/takeovers";
import {
  decideItemOperation,
  type ItemOperation,
  type OperationDecision,
} from "../features/sharing/domain/syncOperations";
import type {
  HandoffEntry,
  HandoffWriteResult,
  ItemOperationResult,
  MapCatalogEntry,
  PauseEntry,
  PauseWriteResult,
  RouteEntry,
  SharingServerApi,
  WatchHandlers,
} from "../features/sharing/data/sharingServerApi";

/**
 * The server side of sharing, in memory, for tests (`sharing-fs-v4`). It
 * refuses what the rules refuse in the cases the client depends on (who may
 * create an item, the 50 items of one member, who may change or delete an
 * item, who may open, answer and delete a handoff, who may set, take off and
 * delete a pause mark); the rules themselves are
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
  /** Room ID to map ID to the catalog and its parts. */
  maps: Map<string, Map<string, FakeMap>>;
  layouts: Map<string, LayoutDocument>;
  /** Room ID to the document only the host reads. */
  hostStates: Map<string, HostStateDocument>;
  /** Room ID to member to day ID to the route. */
  routes: Map<string, Map<string, Map<string, RouteDocument>>>;
  /** Room ID to handoff ID to the handoff (protocol 3.13). */
  handoffs: Map<string, Map<string, HandoffDocument>>;
  /** Room ID to pause ID to the pause mark (protocol 3.14). */
  pauses: Map<string, Map<string, PauseDocument>>;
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
    /**
     * `sent`: the request left the device before it failed, and nothing of
     * it took effect. Without it (and without `after`) the failure is met
     * before anything is sent, as when the device is offline.
     */
    options?: { after?: boolean; sent?: boolean },
  ): void;
  /**
   * While set, no request reaches the server: every call rejects with what
   * this returns, and takes no effect. The listeners are not touched (see
   * `breakListeners`, `staleListeners`).
   */
  down: (() => unknown) | null;
  /**
   * The next call of `method` waits until the returned function is called,
   * and then goes on as usual: an answer that takes its time.
   */
  holdNext(method: keyof SharingServerApi): () => void;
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

export interface FakeMap {
  catalog: MapCatalog;
  parts: Map<number, MapPart>;
}

const denied = () => new SharingServerError("not_authorized");

interface Watcher {
  kind:
    | "items"
    | "room"
    | "members"
    | "maps"
    | "layout"
    | "routes"
    | "handoffs"
    | "pauses";
  roomId: string;
  uid: string;
  after: ServerTime | null;
  /** For `routes`: the member whose routes are watched. */
  memberUid?: string;
  handlers: WatchHandlers<never>;
}

const copy = <T>(value: T): T => structuredClone(value);

export function createFakeSharingWorld(
  now: () => number = Date.now,
): FakeSharingWorld {
  const failures = new Map<
    string,
    { error: unknown; after: boolean; sent: boolean }
  >();
  const gates = new Map<string, Promise<void>>();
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
  const catalogsOf = (roomId: string): MapCatalogEntry[] =>
    [...(world.maps.get(roomId)?.values() ?? [])].map((entry) => ({
      mapId: entry.catalog.mapId,
      catalog: copy(entry.catalog),
    }));
  const routeEntries = (roomId: string, memberUid: string): RouteEntry[] =>
    [...(world.routes.get(roomId)?.get(memberUid) ?? [])].map(
      ([dayId, route]) => ({ dayId, route: copy(route) }),
    );
  const handoffEntries = (roomId: string): HandoffEntry[] =>
    [...(world.handoffs.get(roomId)?.values() ?? [])].map((handoff) => ({
      handoffId: handoff.handoffId,
      handoff: { ...handoff },
    }));
  const pauseEntries = (roomId: string): PauseEntry[] =>
    [...(world.pauses.get(roomId)?.values() ?? [])].map((pause) => ({
      pauseId: pause.pauseId,
      pause: { ...pause },
    }));
  /** After a change of maps, the layout, routes, handoffs or pause marks: tell who watches. */
  const emitShared = (
    kind: "maps" | "layout" | "routes" | "handoffs" | "pauses",
    roomId: string,
    memberUid?: string,
  ): void => {
    for (const watcher of [...watchers]) {
      if (watcher.kind !== kind || watcher.roomId !== roomId) continue;
      if (kind === "maps") send(watcher, catalogsOf(roomId));
      else if (kind === "handoffs") send(watcher, handoffEntries(roomId));
      else if (kind === "pauses") send(watcher, pauseEntries(roomId));
      else if (kind === "layout")
        send(watcher, copy(world.layouts.get(roomId) ?? null));
      else if (watcher.memberUid === memberUid)
        send(watcher, routeEntries(roomId, memberUid ?? ""));
    }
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
      protocolVersions: ["sharing-fs-v4"],
      createEnabled: true,
      joinEnabled: true,
      writesEnabled: true,
    },
    rooms: new Map(),
    members: new Map(),
    items: new Map(),
    invites: new Map(),
    users: new Map(),
    maps: new Map(),
    layouts: new Map(),
    hostStates: new Map(),
    routes: new Map(),
    handoffs: new Map(),
    pauses: new Map(),
    calls: [],
    down: null,
    failNext(method, error, options = {}) {
      failures.set(method, {
        error,
        after: options.after ?? false,
        sent: options.sent ?? false,
      });
    },
    holdNext(method) {
      let release = (): void => {};
      gates.set(
        method,
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      );
      return release;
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
    announce(roomId) {
      emitRoom(roomId);
      emitShared("maps", roomId);
      emitShared("layout", roomId);
      emitShared("handoffs", roomId);
      emitShared("pauses", roomId);
      for (const memberUid of new Set(
        [...watchers].flatMap((watcher) =>
          watcher.kind === "routes" && watcher.memberUid !== undefined
            ? [watcher.memberUid]
            : [],
        ),
      ))
        emitShared("routes", roomId, memberUid);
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
      const mapsOf = (roomId: string) => {
        const map = world.maps.get(roomId) ?? new Map<string, FakeMap>();
        world.maps.set(roomId, map);
        return map;
      };
      const routesOf = (roomId: string, memberUid: string) => {
        const room =
          world.routes.get(roomId) ??
          new Map<string, Map<string, RouteDocument>>();
        world.routes.set(roomId, room);
        const map = room.get(memberUid) ?? new Map<string, RouteDocument>();
        room.set(memberUid, map);
        return map;
      };
      const handoffsOf = (roomId: string) => {
        const map =
          world.handoffs.get(roomId) ?? new Map<string, HandoffDocument>();
        world.handoffs.set(roomId, map);
        return map;
      };
      const pausesOf = (roomId: string) => {
        const map =
          world.pauses.get(roomId) ?? new Map<string, PauseDocument>();
        world.pauses.set(roomId, map);
        return map;
      };
      /** Writes what a decision asks for, with the server's times. */
      const writePause = (
        roomId: string,
        decision: PauseDecision,
      ): PauseWriteResult => {
        if (decision.outcome !== "write") return decision;
        const { pause } = decision;
        const { millis } = stamp();
        pausesOf(roomId).set(
          pause.pauseId,
          pause.clearedByUid === null
            ? { ...pause, createdAt: millis }
            : { ...pause, clearedAt: millis },
        );
        emitShared("pauses", roomId);
        // The request itself does not learn the server's times.
        return { outcome: "written", pause: { ...pause } };
      };
      /** A handoff is written by a member of an open room, in its own name. */
      const handoffWritable = (
        roomId: string,
        author: string,
      ): RoomDocument => {
        const room = readable(roomId);
        if (
          author !== uid ||
          room.status !== "open" ||
          !live(room) ||
          !world.gate?.writesEnabled
        )
          throw denied();
        return room;
      };
      /** Writes what a decision asks for, with the server's times. */
      const writeHandoff = (
        roomId: string,
        decision: HandoffDecision,
      ): HandoffWriteResult => {
        if (decision.outcome !== "write") return decision;
        const map = handoffsOf(roomId);
        const before = map.get(decision.handoff.handoffId);
        const { millis } = stamp();
        storeHandoff(map, decision.handoff, before, millis);
        emitShared("handoffs", roomId);
        // The request itself does not learn the server's times.
        return { outcome: "written", handoff: { ...decision.handoff } };
      };
      const storeHandoff = (
        map: Map<string, HandoffDocument>,
        handoff: HandoffDocument,
        before: HandoffDocument | undefined,
        millis: number,
      ): void => {
        map.set(handoff.handoffId, {
          ...handoff,
          // Opened, opened again, or a takeover made in a document that held
          // nothing or an offer that has ended: the time starts anew.
          createdAt:
            handoff.status === "open" ||
            !before ||
            (handoff.kind === "takeover" &&
              handoff.status === "accepted" &&
              before.status !== "open" &&
              before.status !== "accepted")
              ? millis
              : before.createdAt,
          updatedAt: millis,
        });
      };
      const watch = (
        kind: Watcher["kind"],
        roomId: string,
        after: ServerTime | null,
        handlers: WatchHandlers<never>,
        first: () => unknown,
        memberUid?: string,
      ): (() => void) => {
        const watcher: Watcher = {
          kind,
          roomId,
          uid,
          after,
          handlers,
          memberUid,
        };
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
            protocolVersion: "sharing-fs-v4",
            eventLabel: input.eventLabel,
            hostUid: uid,
            status: "initializing",
            memberUids: [uid],
            maxMembers: input.maxMembers,
            acceptingMembers: true,
            itemCount: 0,
            mapIds: [],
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
            addedItemIds: [],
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
              createdByUid: uid,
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
        commitItemOperations: async (
          roomId,
          author,
          requested,
          role = "host",
        ) => {
          const room = readable(roomId);
          if (
            author !== uid ||
            room.status !== "open" ||
            !live(room) ||
            !world.gate?.writesEnabled ||
            requested.length > 100
          )
            throw denied();
          const map = itemsOf(roomId);
          // As the client does it (protocol 5.5): a member's request carries
          // one add at most, and the add is written together with the
          // account's own member document.
          const adding =
            role === "member" &&
            requested.some((operation) => operation.kind === "create");
          if (
            adding &&
            requested.filter((operation) => operation.kind === "create")
              .length > 1
          )
            throw new SharingServerError("invalid_request");
          const own = membersOf(roomId).get(uid);
          if (adding && !own) throw denied();
          // The items this account added so far; null when the request adds
          // none as a member.
          const added = adding && own ? own.addedItemIds : null;
          const decisions = requested.map((operation): OperationDecision => {
            const decision = decideItemOperation(
              map.get(operation.itemId) ?? null,
              operation,
            );
            // The 51st item of one member, and an ID the list holds.
            return added &&
              operation.kind === "create" &&
              decision.outcome === "write" &&
              (added.length >= SHARING_LIMITS.memberAddedItemCount ||
                added.includes(operation.itemId))
              ? { outcome: "invalid" }
              : decision;
          });
          const stopped = decisions.some(
            (decision) =>
              decision.outcome === "conflict" || decision.outcome === "invalid",
          );
          // What the rules refuse of the writes the request would make
          // (protocol 3.3, 3.5). Every member changes the purchase record.
          // Beyond that the host writes everything; another member adds an
          // item of the app together with its own list, and changes or
          // deletes what it added itself, but not where an item came from.
          // Whoever holds an item for another member changes its content,
          // but not its day and its protection level (SHR-DEC-262): the
          // request names who the item is held from, and the handoff of
          // that member and the item is the proof.
          const heldBySender = (operation: ItemOperation): boolean => {
            if (operation.heldFromUid === undefined) return false;
            const record = handoffsOf(roomId).get(
              handoffIdOf(operation.heldFromUid, operation.itemId),
            );
            return (
              record !== undefined &&
              record.itemId === operation.itemId &&
              record.status === "accepted" &&
              (record.kind === "give"
                ? record.respondedByUid
                : record.takerUid) === uid
            );
          };
          if (!stopped)
            requested.forEach((operation, index) => {
              if (decisions[index].outcome !== "write") return;
              if (operation.kind === "purchase") return;
              const before = map.get(operation.itemId) ?? null;
              const provenanceKept =
                operation.kind === "content" &&
                before !== null &&
                operation.fields.source === before.fields.source &&
                operation.fields.sheetIdentityFingerprint ===
                  before.fields.sheetIdentityFingerprint;
              // The host and whoever added the item leave the name of who
              // it was held from as it is: they send none.
              const named = operation.heldFromUid !== undefined;
              const allowed =
                room.hostUid === uid
                  ? !named
                  : operation.kind === "create"
                    ? added !== null &&
                      !named &&
                      operation.fields.source === "app" &&
                      operation.fields.sheetIdentityFingerprint === null
                    : before?.createdByUid === uid
                      ? !named &&
                        (operation.kind === "delete" || provenanceKept)
                      : provenanceKept &&
                        before !== null &&
                        operation.kind === "content" &&
                        operation.fields.eventDate ===
                          before.fields.eventDate &&
                        operation.fields.protectionLevel ===
                          before.fields.protectionLevel &&
                        heldBySender(operation);
              if (!allowed) throw denied();
            });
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
            // A member's add with a purchase status carries the purchase
            // record with it; the host's add names nobody, as before.
            const purchase =
              operation.kind === "purchase" ||
              (operation.kind === "create" &&
                added !== null &&
                operation.fields.purchaseStatus !== "None");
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
              createdByUid:
                operation.kind === "create"
                  ? uid
                  : (before?.createdByUid ?? null),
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
          const addedNow = written.find(
            (record) => record.lastOperationKind === "create",
          );
          if (added && own && addedNow) {
            // The same write: the item's ID goes into the member's own list.
            membersOf(roomId).set(uid, {
              ...own,
              addedItemIds: [...added, addedNow.itemId],
              lastSeenAt: now(),
            });
            emitRoom(roomId);
          }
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
            addedItemIds: [],
          });
          world.users.set(uid, input.lists);
          emitRoom(input.roomId);
        },
        leaveRoom: async (input) => {
          const room = roomOf(input.roomId);
          if (input.uid !== uid || room.hostUid === uid) throw denied();
          // A handoff goes with the member only while it is there and names
          // the member (the rules; nothing is written when one does not).
          const handoffs = handoffsOf(input.roomId);
          for (const handoffId of input.handoffIds ?? []) {
            const handoff = handoffs.get(handoffId);
            if (!handoff || !handoffParties(handoff).includes(uid))
              throw denied();
          }
          for (const handoffId of input.handoffIds ?? [])
            handoffs.delete(handoffId);
          // A member takes away only its own pause marks.
          const pauses = pausesOf(input.roomId);
          for (const pauseId of input.pauseIds ?? []) {
            const pause = pauses.get(pauseId);
            if (pause && pause.memberUid !== uid) throw denied();
          }
          for (const pauseId of input.pauseIds ?? []) pauses.delete(pauseId);
          world.rooms.set(input.roomId, {
            ...room,
            memberUids: room.memberUids.filter((member) => member !== uid),
          });
          membersOf(input.roomId).delete(uid);
          const routes = world.routes.get(input.roomId)?.get(uid);
          for (const dayId of input.routeDayIds ?? []) routes?.delete(dayId);
          world.users.set(uid, input.lists);
          emitShared("routes", input.roomId, uid);
          if (input.handoffIds?.length) emitShared("handoffs", input.roomId);
          if (input.pauseIds?.length) emitShared("pauses", input.roomId);
          emitRoom(input.roomId);
        },
        removeMember: async (
          roomId,
          memberUid,
          routeDayIds,
          handoffIds,
          pauseIds,
        ) => {
          const room = hostOf(roomId);
          // The host takes out another member, never itself. Taking out a
          // member that has left already changes nothing and is not refused.
          if (memberUid === uid) throw denied();
          world.rooms.set(roomId, {
            ...room,
            memberUids: room.memberUids.filter(
              (member) => member !== memberUid,
            ),
          });
          membersOf(roomId).delete(memberUid);
          const routes = world.routes.get(roomId)?.get(memberUid);
          for (const dayId of routeDayIds) routes?.delete(dayId);
          // The host deletes any handoff, also one that is gone already.
          for (const handoffId of handoffIds ?? [])
            handoffsOf(roomId).delete(handoffId);
          for (const pauseId of pauseIds ?? [])
            pausesOf(roomId).delete(pauseId);
          emitShared("routes", roomId, memberUid);
          if (handoffIds?.length) emitShared("handoffs", roomId);
          if (pauseIds?.length) emitShared("pauses", roomId);
          emitRoom(roomId);
        },

        listMaps: async (roomId) => {
          readable(roomId);
          return catalogsOf(roomId);
        },
        watchMaps: (roomId, handlers) =>
          watch(
            "maps",
            roomId,
            null,
            handlers as unknown as WatchHandlers<never>,
            () => {
              readable(roomId);
              return catalogsOf(roomId);
            },
          ),
        getMapParts: async (roomId, mapId, partCount) => {
          readable(roomId);
          const parts = world.maps.get(roomId)?.get(mapId)?.parts;
          return [...(parts?.values() ?? [])]
            .filter((part) => part.partIndex < partCount)
            .map((part) => ({ ...part, data: part.data.slice() }));
        },
        putMap: async (roomId, author, map) => {
          const room = hostOf(roomId);
          const maps = mapsOf(roomId);
          const current = maps.get(map.mapId);
          const sameBody =
            current !== undefined &&
            map.contentVersion === current.catalog.contentVersion;
          if (
            author !== uid ||
            ended(room) ||
            !world.gate?.writesEnabled ||
            map.mapKey.length < 1 ||
            map.mapKey.length > MAP_LIMITS.mapKeyMax ||
            !/^[0-9a-f]{64}$/u.test(map.contentHash) ||
            map.partCount < 1 ||
            map.partCount > MAP_LIMITS.partsPerMap ||
            map.compressedBytes < 1 ||
            map.compressedBytes > map.partCount * MAP_LIMITS.partBytes ||
            map.expandedBytes < 1 ||
            map.expandedBytes > MAP_LIMITS.expandedBytes ||
            map.halls.length > MAP_LIMITS.hallsPerMap ||
            (map.parts ?? []).length > map.partCount ||
            (map.parts ?? []).some(
              (part) =>
                part.byteLength < 1 || part.byteLength > MAP_LIMITS.partBytes,
            ) ||
            // A new catalog joins the room's list in the same write.
            (current
              ? map.add ||
                map.rowVersion !== current.catalog.rowVersion + 1 ||
                (sameBody
                  ? map.contentHash !== current.catalog.contentHash ||
                    map.partCount !== current.catalog.partCount ||
                    map.compressedBytes !== current.catalog.compressedBytes ||
                    map.expandedBytes !== current.catalog.expandedBytes
                  : map.contentVersion !== current.catalog.contentVersion + 1)
              : !map.add ||
                map.rowVersion !== 1 ||
                map.contentVersion !== 1 ||
                room.mapIds.length >= MAP_LIMITS.mapsPerRoom)
          )
            throw denied();
          const parts = current?.parts ?? new Map<number, MapPart>();
          map.parts?.forEach((data, partIndex) =>
            parts.set(partIndex, {
              partIndex,
              contentVersion: map.contentVersion,
              data: data.slice(),
            }),
          );
          for (const index of map.surplusParts) parts.delete(index);
          maps.set(map.mapId, {
            catalog: {
              mapId: map.mapId,
              mapKey: map.mapKey,
              contentVersion: map.contentVersion,
              contentHash: map.contentHash,
              partCount: map.partCount,
              compressedBytes: map.compressedBytes,
              expandedBytes: map.expandedBytes,
              halls: copy([...map.halls]),
              rowVersion: map.rowVersion,
            },
            parts,
          });
          if (map.add) {
            world.rooms.set(roomId, {
              ...room,
              mapIds: [...room.mapIds, map.mapId],
            });
            emitRoom(roomId);
          }
          emitShared("maps", roomId);
        },
        deleteMap: async (roomId, mapId, detach) => {
          const room = hostOf(roomId);
          if (
            detach ? !world.gate?.writesEnabled && !ended(room) : !ended(room)
          )
            throw denied();
          mapsOf(roomId).delete(mapId);
          if (detach && room.mapIds.includes(mapId)) {
            world.rooms.set(roomId, {
              ...room,
              mapIds: room.mapIds.filter((entry) => entry !== mapId),
            });
            emitRoom(roomId);
          }
          emitShared("maps", roomId);
        },
        getLayout: async (roomId) => {
          readable(roomId);
          return copy(world.layouts.get(roomId) ?? null);
        },
        watchLayout: (roomId, handlers) =>
          watch(
            "layout",
            roomId,
            null,
            handlers as unknown as WatchHandlers<never>,
            () => {
              readable(roomId);
              return copy(world.layouts.get(roomId) ?? null);
            },
          ),
        putLayout: async (roomId, author, days, rowVersion) => {
          const room = hostOf(roomId);
          const current = world.layouts.get(roomId);
          if (
            author !== uid ||
            ended(room) ||
            !world.gate?.writesEnabled ||
            Object.keys(days).length > MAP_LIMITS.layoutDays ||
            Object.keys(days).some(
              (day) => day.length < 1 || day.length > MAP_LIMITS.dayKeyMax,
            ) ||
            rowVersion !== (current ? current.rowVersion + 1 : 1)
          )
            throw denied();
          world.layouts.set(roomId, { days: copy(days), rowVersion });
          emitShared("layout", roomId);
        },
        deleteLayout: async (roomId) => {
          if (!ended(hostOf(roomId))) throw denied();
          world.layouts.delete(roomId);
        },
        getHostState: async (roomId) => {
          hostOf(roomId);
          return copy(world.hostStates.get(roomId) ?? null);
        },
        putHostState: async (roomId, fields, rowVersion) => {
          const room = hostOf(roomId);
          const current = world.hostStates.get(roomId);
          if (
            ended(room) ||
            !world.gate?.writesEnabled ||
            !isHostStateSendable(fields) ||
            rowVersion !== (current ? current.rowVersion + 1 : 1)
          )
            throw denied();
          world.hostStates.set(roomId, {
            spreadsheetUrl: fields.spreadsheetUrl,
            spreadsheetSheetName: fields.spreadsheetSheetName,
            lastImportDate: fields.lastImportDate,
            rowVersion,
          });
        },
        deleteHostState: async (roomId) => {
          if (!ended(hostOf(roomId))) throw denied();
          world.hostStates.delete(roomId);
        },
        listRoutes: async (roomId, memberUid) => {
          readable(roomId);
          return routeEntries(roomId, memberUid);
        },
        watchRoutes: (roomId, memberUid, handlers) =>
          watch(
            "routes",
            roomId,
            null,
            handlers as unknown as WatchHandlers<never>,
            () => {
              readable(roomId);
              return routeEntries(roomId, memberUid);
            },
            memberUid,
          ),
        putRoute: async (roomId, author, dayId, route, rowVersion) => {
          const room = readable(roomId);
          const routes = routesOf(roomId, author);
          const current = routes.get(dayId);
          const days = world.layouts.get(roomId)?.days;
          if (
            author !== uid ||
            room.status !== "open" ||
            !live(room) ||
            !world.gate?.writesEnabled ||
            route.dayKey.length < 1 ||
            route.dayKey.length > MAP_LIMITS.dayKeyMax ||
            route.itemIds.length > MAP_LIMITS.routeItemIds ||
            route.hallOrder.length > MAP_LIMITS.routeHallOrder ||
            route.hallVisitLists.length > MAP_LIMITS.routeHallVisitLists ||
            // The day must be one the host's settings name.
            !days ||
            !Object.prototype.hasOwnProperty.call(days, route.dayKey) ||
            rowVersion !== (current ? current.rowVersion + 1 : 1)
          )
            throw denied();
          routes.set(dayId, {
            ...copy(route),
            rowVersion,
            updatedAt: stamp().millis,
          });
          emitShared("routes", roomId, author);
        },
        deleteRoutes: async (roomId, memberUid, dayIds) => {
          // A member deletes its own routes even after it lost the room.
          if (memberUid !== uid && world.rooms.get(roomId)?.hostUid !== uid)
            throw denied();
          const routes = world.routes.get(roomId)?.get(memberUid);
          for (const dayId of dayIds) routes?.delete(dayId);
          emitShared("routes", roomId, memberUid);
        },

        watchHandoffs: (roomId, handlers) =>
          watch(
            "handoffs",
            roomId,
            null,
            handlers as unknown as WatchHandlers<never>,
            () => {
              readable(roomId);
              return handoffEntries(roomId);
            },
          ),
        listHandoffs: async (roomId) => {
          readable(roomId);
          return handoffEntries(roomId);
        },
        getHandoff: async (roomId, handoffId) => {
          readable(roomId);
          const handoff = handoffsOf(roomId).get(handoffId);
          return { handoffId, handoff: handoff ? { ...handoff } : null };
        },
        proposeHandoff: async (roomId, author, offer) => {
          if (decideHandoffOffer(null, author, offer).outcome === "invalid")
            return { outcome: "invalid" };
          const room = handoffWritable(roomId, author);
          const handoffId = offerHandoffId(author, offer);
          const decision = decideHandoffOffer(
            handoffsOf(roomId).get(handoffId) ?? null,
            author,
            offer,
          );
          // The other side an offer names is a member of the room then.
          const counterpart = offerCounterpartUid(offer);
          if (
            decision.outcome === "write" &&
            counterpart !== null &&
            !room.memberUids.includes(counterpart)
          )
            throw denied();
          return writeHandoff(roomId, decision);
        },
        changeHandoff: async (roomId, author, handoffId, step) => {
          handoffWritable(roomId, author);
          const current = handoffsOf(roomId).get(handoffId) ?? null;
          const decision = decideHandoffStep(current, author, step);
          if (step === "finish" && current && decision.outcome === "write") {
            // By whoever took the same item over from the one who received
            // it, and still has it (protocol 4.6).
            const receiver = handoffReceiverUid(current);
            const record =
              receiver === null
                ? undefined
                : handoffsOf(roomId).get(handoffIdOf(receiver, current.itemId));
            if (
              record?.kind !== "takeover" ||
              record.status !== "accepted" ||
              record.takerUid !== author
            )
              throw denied();
          }
          return writeHandoff(roomId, decision);
        },
        takeOverItems: async (roomId, author, request) => {
          if (
            request.itemIds.length < 1 ||
            request.itemIds.length > TAKEOVER_BATCH_LIMIT ||
            new Set(request.itemIds).size !== request.itemIds.length
          )
            throw new SharingServerError("invalid_request");
          const room = handoffWritable(roomId, author);
          const mark = pausesOf(roomId).get(request.pauseId);
          const paused =
            !!mark &&
            pauseStands(mark) &&
            mark.memberUid === request.holderUid &&
            mark.dayKey === request.dayKey;
          const map = handoffsOf(roomId);
          const before = request.itemIds.map((itemId) =>
            map.get(handoffIdOf(request.holderUid, itemId)),
          );
          const decisions = before.map((current, at) =>
            decideTakeover(current ?? null, author, {
              itemId: request.itemIds[at],
              dayKey: request.dayKey,
              holderUid: request.holderUid,
            }),
          );
          const taken: HandoffDocument[] = [];
          for (const decision of decisions) {
            if (decision.outcome === "invalid")
              throw new SharingServerError("invalid_request");
            if (
              decision.outcome === "write" ||
              decision.outcome === "same-state"
            )
              taken.push({ ...decision.handoff });
          }
          if (!paused || taken.length !== decisions.length)
            return {
              outcome: "changed",
              paused,
              entries: request.itemIds.map((itemId, at) => ({
                handoffId: handoffIdOf(request.holderUid, itemId),
                handoff: before[at] ? { ...before[at] } : null,
              })),
            };
          // The holder is a member of the room at that time.
          if (!room.memberUids.includes(request.holderUid)) throw denied();
          const { millis } = stamp();
          decisions.forEach((decision, at) => {
            if (decision.outcome === "write")
              storeHandoff(map, decision.handoff, before[at], millis);
          });
          emitShared("handoffs", roomId);
          return { outcome: "written", handoffs: taken };
        },
        deleteHandoffs: async (roomId, handoffIds) => {
          const room = world.rooms.get(roomId);
          if (!room) throw denied();
          const map = handoffsOf(roomId);
          // By the host in any state of the room; by a member of the room
          // for a handoff it is a party of. A document that is not there
          // cannot be shown to be the account's own.
          if (room.hostUid !== uid)
            for (const handoffId of handoffIds) {
              const handoff = map.get(handoffId);
              if (
                !room.memberUids.includes(uid) ||
                !handoff ||
                !handoffParties(handoff).includes(uid)
              )
                throw denied();
            }
          for (const handoffId of handoffIds) map.delete(handoffId);
          emitShared("handoffs", roomId);
        },

        watchPauses: (roomId, handlers) =>
          watch(
            "pauses",
            roomId,
            null,
            handlers as unknown as WatchHandlers<never>,
            () => {
              readable(roomId);
              return pauseEntries(roomId);
            },
          ),
        listPauses: async (roomId) => {
          readable(roomId);
          return pauseEntries(roomId);
        },
        setPause: async (roomId, author, pauseId, memberUid, dayKey) => {
          const room = handoffWritable(roomId, author);
          // The mark names a member of the room and a day of its settings.
          if (
            !room.memberUids.includes(memberUid) ||
            !pauseId.startsWith(`${memberUid}_`) ||
            !Object.prototype.hasOwnProperty.call(
              world.layouts.get(roomId)?.days ?? {},
              dayKey,
            )
          )
            throw denied();
          return writePause(
            roomId,
            decidePauseSet(
              pausesOf(roomId).get(pauseId) ?? null,
              author,
              pauseId,
              memberUid,
              dayKey,
            ),
          );
        },
        clearPause: async (roomId, author, pauseId) => {
          handoffWritable(roomId, author);
          return writePause(
            roomId,
            decidePauseClear(pausesOf(roomId).get(pauseId) ?? null, author),
          );
        },
        deletePauses: async (roomId, pauseIds) => {
          const room = world.rooms.get(roomId);
          if (!room) throw denied();
          const map = pausesOf(roomId);
          // By the host in any state of the room; by a member of the room
          // for its own mark.
          if (room.hostUid !== uid)
            for (const pauseId of pauseIds) {
              const pause = map.get(pauseId);
              if (
                !room.memberUids.includes(uid) ||
                !pause ||
                pause.memberUid !== uid
              )
                throw denied();
            }
          for (const pauseId of pauseIds) map.delete(pauseId);
          emitShared("pauses", roomId);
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
          if (world.down) {
            // Nothing reaches the server: no request takes effect.
            const error = world.down();
            if (error instanceof SharingServerError) error.notApplied = true;
            throw error;
          }
          const gate = gates.get(name);
          if (gate) {
            gates.delete(name);
            await gate;
          }
          const failure = failures.get(name);
          if (failure) failures.delete(name);
          if (failure && !failure.after) {
            // As the real client reports a failure met before it wrote (it
            // reads first): nothing of the request took effect.
            if (
              name === "commitItemOperations" &&
              !failure.sent &&
              failure.error instanceof SharingServerError
            )
              failure.error.notApplied = true;
            throw failure.error;
          }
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

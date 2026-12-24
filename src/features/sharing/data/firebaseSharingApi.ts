/**
 * Cloud Firestore behind `SharingServerApi` (protocol chapters 3 and 5).
 *
 * Reads always go to the server: an answer from the SDK's cache would not be
 * the server's state. Writes run as a transaction with a single attempt, so
 * a write that cannot reach the server fails instead of waiting in a queue
 * and being applied later, after the user was told it failed.
 */
import {
  Bytes,
  Timestamp,
  arrayRemove,
  arrayUnion,
  collection,
  count,
  doc,
  getAggregateFromServer,
  getCountFromServer,
  getDocFromServer,
  getDocsFromServer,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  sum,
  where,
  type DocumentData,
  type DocumentSnapshot,
  type Firestore,
  type QueryDocumentSnapshot,
  type Transaction,
} from "firebase/firestore";
import {
  decideHandoffOffer,
  decideHandoffStep,
  decideTakeover,
  handoffIdOf,
  offerHandoffId,
  parseHandoffDocument,
  type HandoffDecision,
  type HandoffDocument,
} from "../domain/handoffs";
import { parseHostStateDocument } from "../domain/hostState";
import {
  decidePauseClear,
  decidePauseSet,
  parsePauseDocument,
  pauseStands,
  type PauseDecision,
} from "../domain/pauses";
import {
  parseInviteDocument,
  parseMemberDocument,
  parseRoomDocument,
  parseRuntimeGate,
  parseUserRoomLists,
  SHARING_PROTOCOL_VERSION,
  type MemberDocument,
  type UserRoomLists,
} from "../domain/roomDocuments";
import { SharingServerError } from "../domain/serverErrors";
import { SHARING_LIMITS } from "../domain/shareability";
import {
  parseSharedItemFields,
  readItemCreator,
  type ServerItemOperationKind,
  type ServerItemRecord,
} from "../domain/sharedItem";
import {
  MAP_ENCODING,
  MAP_LIMITS,
  parseLayoutDocument,
  parseMapCatalog,
  parseRouteDocument,
  type MapPart,
} from "../domain/sharedMap";
import {
  decideItemOperation,
  type OperationDecision,
} from "../domain/syncOperations";
import { TAKEOVER_BATCH_LIMIT } from "../domain/takeovers";
import { toSharingServerError } from "./firebaseErrors";
import type {
  HandoffEntry,
  HandoffWriteResult,
  ItemOperationResult,
  LayoutRead,
  MapCatalogEntry,
  PauseEntry,
  PauseWriteResult,
  RouteEntry,
  SharingServerApi,
  TakeoverRequest,
  TakeoverWriteResult,
} from "./sharingServerApi";

/** Timestamps become milliseconds; everything else is passed through. */
const plain = (data: DocumentData | undefined): unknown =>
  data === undefined
    ? undefined
    : Object.fromEntries(
        Object.entries(data).map(([key, value]) => [
          key,
          value instanceof Timestamp ? value.toMillis() : (value as unknown),
        ]),
      );

const unreadable = (): SharingServerError =>
  new SharingServerError(
    "protocol_mismatch",
    "サーバーの記録を、このアプリの版では読めません。アプリを更新してから、もう一度お試しください。",
  );

const OPERATION_KINDS: readonly ServerItemOperationKind[] = [
  "create",
  "content",
  "purchase",
  "delete",
];

/** One item document as the sharing module reads it; throws when unknown. */
function readItemRecord(itemId: string, data: DocumentData): ServerItemRecord {
  const fields = parseSharedItemFields(data);
  const rowVersion: unknown = data.rowVersion;
  const deleted: unknown = data.deleted;
  const updatedAt: unknown = data.updatedAt;
  const updatedByUid: unknown = data.updatedByUid;
  const purchaseUpdatedByUid: unknown = data.purchaseUpdatedByUid;
  const purchaseUpdatedAt: unknown = data.purchaseUpdatedAt;
  const lastOperationId: unknown = data.lastOperationId;
  const lastOperationKind: unknown = data.lastOperationKind;
  // Absent in a room from before `sharing-fs-v3`: read as not known, so the
  // items of such a room can still be listed when the room is cleared away.
  const createdByUid = readItemCreator(data.createdByUid);
  if (
    !fields ||
    createdByUid === undefined ||
    typeof rowVersion !== "number" ||
    !Number.isInteger(rowVersion) ||
    rowVersion < 1 ||
    typeof deleted !== "boolean" ||
    !(updatedAt instanceof Timestamp) ||
    typeof updatedByUid !== "string" ||
    (purchaseUpdatedByUid !== null &&
      typeof purchaseUpdatedByUid !== "string") ||
    (purchaseUpdatedAt !== null && !(purchaseUpdatedAt instanceof Timestamp)) ||
    typeof lastOperationId !== "string" ||
    !OPERATION_KINDS.includes(lastOperationKind as ServerItemOperationKind)
  )
    throw unreadable();
  return {
    itemId,
    rowVersion,
    deleted,
    fields,
    updatedAt: {
      seconds: updatedAt.seconds,
      nanoseconds: updatedAt.nanoseconds,
    },
    updatedByUid,
    purchaseUpdatedByUid,
    purchaseUpdatedAt:
      purchaseUpdatedAt === null ? null : purchaseUpdatedAt.toMillis(),
    lastOperationId,
    lastOperationKind: lastOperationKind as ServerItemOperationKind,
    createdByUid,
  };
}

/**
 * The items the account added to the room so far, from its own member
 * document as a transaction read it. Without the document the account is no
 * member any more, and the rules would refuse the write.
 */
function addedItemIdsOf(
  uid: string,
  snapshot: DocumentSnapshot,
): readonly string[] {
  if (!snapshot.exists()) throw new SharingServerError("not_authorized");
  const member = parseMemberDocument(uid, plain(snapshot.data()));
  if (!member) throw unreadable();
  return member.addedItemIds;
}

const readCatalog = (entry: QueryDocumentSnapshot): MapCatalogEntry => ({
  mapId: entry.id,
  catalog: parseMapCatalog(entry.id, entry.data()),
});

const readLayout = (snapshot: DocumentSnapshot): LayoutRead =>
  snapshot.exists()
    ? (parseLayoutDocument(snapshot.data()) ?? "unreadable")
    : null;

const readRoute = (entry: QueryDocumentSnapshot): RouteEntry => {
  const data = entry.data();
  const updatedAt: unknown = data.updatedAt;
  return {
    dayId: entry.id,
    route: parseRouteDocument(
      data,
      updatedAt instanceof Timestamp ? updatedAt.toMillis() : null,
    ),
  };
};

/** A handoff document; one this version cannot read is handed over as such. */
const readHandoff = (entry: DocumentSnapshot): HandoffEntry => ({
  handoffId: entry.id,
  handoff: entry.exists()
    ? parseHandoffDocument(entry.id, plain(entry.data()))
    : null,
});

/** A decision about a handoff as the answer of the request that made it. */
const handoffResult = (decision: HandoffDecision): HandoffWriteResult =>
  decision.outcome === "write"
    ? { outcome: "written", handoff: decision.handoff }
    : decision;

/** A pause mark; one this version cannot read is handed over as such. */
const readPause = (entry: DocumentSnapshot): PauseEntry => ({
  pauseId: entry.id,
  pause: entry.exists()
    ? parsePauseDocument(entry.id, plain(entry.data()))
    : null,
});

const run = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    throw toSharingServerError(error);
  }
};

export function createFirebaseSharingApi(db: Firestore): SharingServerApi {
  const roomRef = (roomId: string) => doc(db, "sharingRooms", roomId);
  const memberRef = (roomId: string, uid: string) =>
    doc(db, "sharingRooms", roomId, "members", uid);
  const proofRef = (roomId: string, uid: string) =>
    doc(db, "sharingRooms", roomId, "joinProofs", uid);
  const itemsOf = (roomId: string) =>
    collection(db, "sharingRooms", roomId, "items");
  const mapsOf = (roomId: string) =>
    collection(db, "sharingRooms", roomId, "maps");
  const mapRef = (roomId: string, mapId: string) => doc(mapsOf(roomId), mapId);
  const partRef = (roomId: string, mapId: string, index: number) =>
    doc(db, "sharingRooms", roomId, "maps", mapId, "parts", String(index));
  const layoutRef = (roomId: string) =>
    doc(db, "sharingRooms", roomId, "layout", "current");
  const hostStateRef = (roomId: string) =>
    doc(db, "sharingRooms", roomId, "hostState", "current");
  const routesOf = (roomId: string, uid: string) =>
    collection(db, "sharingRooms", roomId, "members", uid, "routes");
  const routeRef = (roomId: string, uid: string, dayId: string) =>
    doc(routesOf(roomId, uid), dayId);
  const handoffsOf = (roomId: string) =>
    collection(db, "sharingRooms", roomId, "handoffs");
  const handoffRef = (roomId: string, handoffId: string) =>
    doc(handoffsOf(roomId), handoffId);
  /**
   * Reads a handoff inside a transaction, decides, and writes what the
   * decision asks for. A document this version cannot read is not touched.
   */
  const writeHandoff = (
    roomId: string,
    handoffId: string,
    decide: (current: HandoffEntry) => HandoffDecision,
  ): Promise<HandoffWriteResult> =>
    run(() =>
      runTransaction(
        db,
        async (transaction) => {
          const reference = handoffRef(roomId, handoffId);
          const snapshot = await transaction.get(reference);
          const current = readHandoff(snapshot);
          if (snapshot.exists() && !current.handoff) throw unreadable();
          const decision = decide(current);
          if (decision.outcome !== "write") return handoffResult(decision);
          const { handoff } = decision;
          if (decision.create)
            transaction.set(reference, {
              itemId: handoff.itemId,
              dayKey: handoff.dayKey,
              holderUid: handoff.holderUid,
              takerUid: handoff.takerUid,
              kind: handoff.kind,
              status: handoff.status,
              createdByUid: handoff.createdByUid,
              respondedByUid: handoff.respondedByUid,
              holderKept: handoff.holderKept,
              rowVersion: handoff.rowVersion,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          else if (handoff.status === "open")
            // Opened again: a new offer in the document of the last one.
            transaction.update(reference, {
              dayKey: handoff.dayKey,
              takerUid: handoff.takerUid,
              kind: handoff.kind,
              status: handoff.status,
              createdByUid: handoff.createdByUid,
              respondedByUid: null,
              holderKept: false,
              rowVersion: handoff.rowVersion,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          else
            // A step: only what it changes differs from what is there.
            transaction.update(reference, {
              status: handoff.status,
              respondedByUid: handoff.respondedByUid,
              holderKept: handoff.holderKept,
              rowVersion: handoff.rowVersion,
              updatedAt: serverTimestamp(),
            });
          return handoffResult(decision);
        },
        { maxAttempts: 1 },
      ),
    );
  /**
   * Reads the holder's pause mark and the document of each item inside a
   * transaction, and writes every takeover, or none (protocol 5.12).
   */
  const takeOver = (
    roomId: string,
    uid: string,
    request: TakeoverRequest,
  ): Promise<TakeoverWriteResult> =>
    run(() =>
      runTransaction(
        db,
        async (transaction) => {
          const mark = readPause(
            await transaction.get(
              doc(db, "sharingRooms", roomId, "pauses", request.pauseId),
            ),
          ).pause;
          const paused =
            !!mark &&
            pauseStands(mark) &&
            mark.memberUid === request.holderUid &&
            mark.dayKey === request.dayKey;
          const references = request.itemIds.map((itemId) =>
            handoffRef(roomId, handoffIdOf(request.holderUid, itemId)),
          );
          const snapshots = await Promise.all(
            references.map((reference) => transaction.get(reference)),
          );
          const entries = snapshots.map(readHandoff);
          if (
            snapshots.some(
              (entry, at) => entry.exists() && !entries[at].handoff,
            )
          )
            throw unreadable();
          const decisions = entries.map((entry, at) =>
            decideTakeover(entry.handoff, uid, {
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
              taken.push(decision.handoff);
          }
          if (!paused || taken.length !== decisions.length)
            return { outcome: "changed" as const, paused, entries };
          decisions.forEach((decision, at) => {
            if (decision.outcome !== "write") return;
            const { handoff } = decision;
            const before = entries[at].handoff;
            if (decision.create)
              transaction.set(references[at], {
                itemId: handoff.itemId,
                dayKey: handoff.dayKey,
                holderUid: handoff.holderUid,
                takerUid: handoff.takerUid,
                kind: handoff.kind,
                status: handoff.status,
                createdByUid: handoff.createdByUid,
                respondedByUid: handoff.respondedByUid,
                holderKept: false,
                rowVersion: handoff.rowVersion,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            else if (before?.status === "open")
              // An open offer: to take, by this account (it becomes the
              // record), or to give, which this account accepts.
              transaction.update(references[at], {
                kind: handoff.kind,
                status: handoff.status,
                respondedByUid: handoff.respondedByUid,
                rowVersion: handoff.rowVersion,
                updatedAt: serverTimestamp(),
              });
            else
              // The record, in the document of an offer that has ended.
              transaction.update(references[at], {
                dayKey: handoff.dayKey,
                takerUid: handoff.takerUid,
                kind: handoff.kind,
                status: handoff.status,
                createdByUid: handoff.createdByUid,
                respondedByUid: handoff.respondedByUid,
                holderKept: false,
                rowVersion: handoff.rowVersion,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
          });
          return { outcome: "written" as const, handoffs: taken };
        },
        { maxAttempts: 1 },
      ),
    );
  const pausesOf = (roomId: string) =>
    collection(db, "sharingRooms", roomId, "pauses");
  const pauseRef = (roomId: string, pauseId: string) =>
    doc(pausesOf(roomId), pauseId);
  /**
   * Reads a pause mark inside a transaction, decides, and writes what the
   * decision asks for. A document this version cannot read is not touched.
   */
  const writePause = (
    roomId: string,
    pauseId: string,
    decide: (current: PauseEntry) => PauseDecision,
  ): Promise<PauseWriteResult> =>
    run(() =>
      runTransaction(
        db,
        async (transaction) => {
          const reference = pauseRef(roomId, pauseId);
          const snapshot = await transaction.get(reference);
          const current = readPause(snapshot);
          if (snapshot.exists() && !current.pause) throw unreadable();
          const decision = decide(current);
          if (decision.outcome !== "write") return decision;
          const { pause } = decision;
          if (pause.clearedByUid === null)
            // Set, in a new document or in one whose mark was taken off.
            transaction.set(reference, {
              memberUid: pause.memberUid,
              dayKey: pause.dayKey,
              setByUid: pause.setByUid,
              createdAt: serverTimestamp(),
              clearedByUid: null,
              clearedAt: null,
            });
          else
            transaction.update(reference, {
              clearedByUid: pause.clearedByUid,
              clearedAt: serverTimestamp(),
            });
          return { outcome: "written" as const, pause };
        },
        { maxAttempts: 1 },
      ),
    );
  const inviteRef = (inviteId: string) => doc(db, "sharingInvites", inviteId);
  const userRef = (uid: string) => doc(db, "sharingUsers", uid);
  const write = (work: (transaction: Transaction) => void): Promise<void> =>
    run(() =>
      runTransaction(
        db,
        (transaction) => {
          work(transaction);
          return Promise.resolve();
        },
        { maxAttempts: 1 },
      ),
    );
  const listsData = (lists: UserRoomLists) => ({
    hostedRoomIds: [...lists.hostedRoomIds],
    joinedRoomIds: [...lists.joinedRoomIds],
    updatedAt: serverTimestamp(),
  });

  return {
    getRuntimeGate: () =>
      run(async () => {
        const snapshot = await getDocFromServer(
          doc(db, "sharingConfig", "runtime"),
        );
        return snapshot.exists() ? parseRuntimeGate(snapshot.data()) : null;
      }),

    getUserRoomLists: (uid) =>
      run(async () => {
        const snapshot = await getDocFromServer(userRef(uid));
        const lists = parseUserRoomLists(plain(snapshot.data()));
        if (!lists) throw unreadable();
        return lists;
      }),

    setUserRoomLists: (uid, lists) =>
      write((transaction) => transaction.set(userRef(uid), listsData(lists))),

    createRoom: (input) =>
      write((transaction) => {
        transaction.set(roomRef(input.roomId), {
          protocolVersion: SHARING_PROTOCOL_VERSION,
          eventLabel: input.eventLabel,
          hostUid: input.uid,
          status: "initializing",
          memberUids: [input.uid],
          maxMembers: input.maxMembers,
          acceptingMembers: true,
          itemCount: 0,
          mapIds: [],
          createdAt: serverTimestamp(),
          expiresAt: Timestamp.fromMillis(input.expiresAt),
          closedAt: null,
          updatedAt: serverTimestamp(),
        });
        transaction.set(memberRef(input.roomId, input.uid), {
          nickname: input.nickname,
          color: input.color,
          role: "host",
          joinedAt: serverTimestamp(),
          lastSeenAt: serverTimestamp(),
          addedItemIds: [],
        });
        transaction.set(userRef(input.uid), listsData(input.lists));
      }),

    getRoom: (roomId) =>
      run(async () => {
        const snapshot = await getDocFromServer(roomRef(roomId));
        if (!snapshot.exists()) return null;
        const room = parseRoomDocument(roomId, plain(snapshot.data()));
        if (!room) throw unreadable();
        return room;
      }),

    openRoom: (roomId, itemCount) =>
      write((transaction) =>
        transaction.update(roomRef(roomId), {
          status: "open",
          itemCount,
          updatedAt: serverTimestamp(),
        }),
      ),

    closeRoom: (roomId) =>
      write((transaction) =>
        transaction.update(roomRef(roomId), {
          status: "closed",
          closedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      ),

    createItems: (roomId, uid, items) =>
      write((transaction) => {
        for (const item of items)
          transaction.set(doc(itemsOf(roomId), item.itemId), {
            ...item.fields,
            createdByUid: uid,
            rowVersion: 1,
            deleted: false,
            updatedByUid: uid,
            updatedAt: serverTimestamp(),
            purchaseUpdatedByUid: null,
            purchaseUpdatedAt: null,
            lastOperationId: item.operationId,
            lastOperationKind: "create",
          });
      }),

    countItems: (roomId) =>
      run(async () => (await getCountFromServer(itemsOf(roomId))).data().count),

    listItems: (roomId) =>
      run(async () => {
        const snapshot = await getDocsFromServer(itemsOf(roomId));
        return snapshot.docs.map((entry) =>
          readItemRecord(entry.id, entry.data()),
        );
      }),

    deleteItems: (roomId, itemIds) =>
      write((transaction) => {
        for (const itemId of itemIds)
          transaction.delete(doc(itemsOf(roomId), itemId));
      }),

    summarizeItems: (roomId) =>
      run(async () => {
        const result = await getAggregateFromServer(itemsOf(roomId), {
          count: count(),
          versionSum: sum("rowVersion"),
        });
        return result.data();
      }),

    watchItems: (roomId, after, handlers) => {
      const source = after
        ? query(
            itemsOf(roomId),
            where(
              "updatedAt",
              ">",
              new Timestamp(after.seconds, after.nanoseconds),
            ),
          )
        : itemsOf(roomId);
      // False until a snapshot of the server has been handed over whole: a
      // snapshot from the cache is skipped, so the next one from the server
      // is read in full instead of by its changes.
      let followed = false;
      return onSnapshot(
        source,
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) {
            followed = false;
            handlers.stale?.();
            return;
          }
          if (snapshot.metadata.hasPendingWrites) {
            followed = false;
            return;
          }
          try {
            const entries = followed
              ? snapshot
                  .docChanges()
                  .filter((change) => change.type !== "removed")
                  .map((change) => change.doc)
              : snapshot.docs;
            followed = true;
            handlers.next(
              entries.map((entry) => readItemRecord(entry.id, entry.data())),
            );
          } catch (error) {
            handlers.error(toSharingServerError(error));
          }
        },
        (error) => handlers.error(toSharingServerError(error)),
      );
    },

    commitItemOperations: async (roomId, uid, operations, author = "host") => {
      // A device that is not the host's adds one item per write: the same
      // write puts the item's ID into the account's own member document, and
      // the rules let that list take one ID at a time (protocol 3.3, 5.5).
      const adding =
        author === "member" &&
        operations.some((operation) => operation.kind === "create");
      if (
        adding &&
        operations.filter((operation) => operation.kind === "create").length > 1
      ) {
        const failure = new SharingServerError("invalid_request");
        failure.notApplied = true;
        throw failure;
      }
      // Until the reads are done nothing has been handed over for writing.
      let reading = true;
      try {
        return await runTransaction(
          db,
          async (transaction) => {
            reading = true;
            const references = operations.map((operation) =>
              doc(itemsOf(roomId), operation.itemId),
            );
            const [snapshots, ownMember] = await Promise.all([
              Promise.all(
                references.map((reference) => transaction.get(reference)),
              ),
              adding ? transaction.get(memberRef(roomId, uid)) : null,
            ]);
            reading = false;
            const current = snapshots.map((snapshot) =>
              snapshot.exists()
                ? readItemRecord(snapshot.id, snapshot.data())
                : null,
            );
            // The items this account added so far; null when the request adds
            // none as a member.
            const added = ownMember ? addedItemIdsOf(uid, ownMember) : null;
            const decisions = operations.map(
              (operation, index): OperationDecision => {
                const decision = decideItemOperation(current[index], operation);
                // The rules refuse the 51st item of one member, and an ID the
                // list already holds. Answered here, where the reason is
                // known, instead of by a refusal without one (SHR-ADD-005).
                return added &&
                  operation.kind === "create" &&
                  decision.outcome === "write" &&
                  (added.length >= SHARING_LIMITS.memberAddedItemCount ||
                    added.includes(operation.itemId))
                  ? { outcome: "invalid" }
                  : decision;
              },
            );
            const stopped = decisions.some(
              (decision) =>
                decision.outcome === "conflict" ||
                decision.outcome === "invalid",
            );
            return operations.map((operation, index): ItemOperationResult => {
              const decision = decisions[index];
              const before = current[index];
              const base = {
                operationId: operation.operationId,
                itemId: operation.itemId,
              };
              if (decision.outcome !== "write")
                return { ...base, outcome: decision.outcome, server: before };
              if (stopped)
                return { ...base, outcome: "not-attempted", server: before };
              const management = {
                rowVersion: decision.rowVersion,
                updatedByUid: uid,
                updatedAt: serverTimestamp(),
                lastOperationId: operation.operationId,
                lastOperationKind: operation.kind,
              };
              // An item a member adds with a purchase status (the add of the
              // focus mode) carries the purchase record with it, and so who
              // recorded it (protocol 5.5). The host's adds are as before.
              const bought =
                operation.kind === "create" &&
                added !== null &&
                operation.fields.purchaseStatus !== "None";
              if (operation.kind === "create") {
                transaction.set(references[index], {
                  ...operation.fields,
                  ...management,
                  createdByUid: uid,
                  deleted: false,
                  purchaseUpdatedByUid: bought ? uid : null,
                  purchaseUpdatedAt: bought ? serverTimestamp() : null,
                });
                if (added)
                  transaction.update(memberRef(roomId, uid), {
                    addedItemIds: [...added, operation.itemId],
                    lastSeenAt: serverTimestamp(),
                  });
              } else if (operation.kind === "purchase")
                transaction.update(references[index], {
                  ...operation.fields,
                  // The raise of the protection that goes with a purchase
                  // (SHR-DEV-003): "deletable" when the level was "none",
                  // and the level the item holds otherwise.
                  ...(operation.raise
                    ? { protectionLevel: decision.fields.protectionLevel }
                    : {}),
                  ...management,
                  purchaseUpdatedByUid: uid,
                  purchaseUpdatedAt: serverTimestamp(),
                });
              else if (operation.kind === "content")
                transaction.update(references[index], {
                  ...operation.fields,
                  ...management,
                  // The edit of a member who holds the item for another
                  // (SHR-DEC-262): who it is held from, for the rules.
                  ...(operation.heldFromUid === undefined
                    ? {}
                    : { heldFromUid: operation.heldFromUid }),
                });
              else
                transaction.update(references[index], {
                  ...management,
                  deleted: true,
                });
              const purchase = operation.kind === "purchase" || bought;
              return {
                ...base,
                outcome: "applied",
                server: {
                  itemId: operation.itemId,
                  rowVersion: decision.rowVersion,
                  deleted: decision.deleted,
                  fields: decision.fields,
                  // The server sets the times; they arrive with the listener.
                  updatedAt: null,
                  updatedByUid: uid,
                  purchaseUpdatedByUid: purchase
                    ? uid
                    : (before?.purchaseUpdatedByUid ?? null),
                  purchaseUpdatedAt: purchase
                    ? null
                    : (before?.purchaseUpdatedAt ?? null),
                  lastOperationId: operation.operationId,
                  lastOperationKind: operation.kind,
                  createdByUid:
                    operation.kind === "create"
                      ? uid
                      : (before?.createdByUid ?? null),
                },
              };
            });
          },
          { maxAttempts: 1 },
        );
      } catch (error) {
        const failure = toSharingServerError(error);
        failure.notApplied = reading;
        throw failure;
      }
    },

    watchRoom: (roomId, handlers) =>
      onSnapshot(
        roomRef(roomId),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          if (!snapshot.exists()) {
            handlers.next(null);
            return;
          }
          const room = parseRoomDocument(roomId, plain(snapshot.data()));
          if (room) handlers.next(room);
          else handlers.error(unreadable());
        },
        (error) => handlers.error(toSharingServerError(error)),
      ),

    watchMembers: (roomId, handlers) =>
      onSnapshot(
        collection(db, "sharingRooms", roomId, "members"),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          const members: MemberDocument[] = [];
          for (const entry of snapshot.docs) {
            const member = parseMemberDocument(entry.id, plain(entry.data()));
            if (!member) {
              handlers.error(unreadable());
              return;
            }
            members.push(member);
          }
          handlers.next(members);
        },
        (error) => handlers.error(toSharingServerError(error)),
      ),

    touchMember: (roomId, uid) =>
      write((transaction) =>
        transaction.update(memberRef(roomId, uid), {
          lastSeenAt: serverTimestamp(),
        }),
      ),

    listMembers: (roomId) =>
      run(async () => {
        const snapshot = await getDocsFromServer(
          collection(db, "sharingRooms", roomId, "members"),
        );
        return snapshot.docs.map((entry) => {
          const member = parseMemberDocument(entry.id, plain(entry.data()));
          if (!member) throw unreadable();
          return member;
        });
      }),

    setMemberColor: (roomId, uid, color) =>
      write((transaction) =>
        transaction.update(memberRef(roomId, uid), {
          color,
          lastSeenAt: serverTimestamp(),
        }),
      ),

    deleteMembers: (roomId, uids) =>
      write((transaction) => {
        for (const uid of uids) {
          transaction.delete(memberRef(roomId, uid));
          transaction.delete(proofRef(roomId, uid));
        }
      }),

    createInvite: (invite) =>
      write((transaction) =>
        transaction.set(inviteRef(invite.inviteId), {
          roomId: invite.roomId,
          hostUid: invite.hostUid,
          eventLabel: invite.eventLabel,
          hostNickname: invite.hostNickname,
          itemCount: invite.itemCount,
          maxMembers: invite.maxMembers,
          createdAt: serverTimestamp(),
          expiresAt: Timestamp.fromMillis(invite.expiresAt),
        }),
      ),

    getInvite: (inviteId) =>
      run(async () => {
        const snapshot = await getDocFromServer(inviteRef(inviteId));
        if (!snapshot.exists()) return null;
        const invite = parseInviteDocument(inviteId, plain(snapshot.data()));
        if (!invite) throw unreadable();
        return invite;
      }),

    listInvites: (hostUid) =>
      run(async () => {
        const snapshot = await getDocsFromServer(
          query(
            collection(db, "sharingInvites"),
            where("hostUid", "==", hostUid),
          ),
        );
        return snapshot.docs.map((entry) => {
          const invite = parseInviteDocument(entry.id, plain(entry.data()));
          if (!invite) throw unreadable();
          return invite;
        });
      }),

    deleteInvite: (inviteId) =>
      write((transaction) => transaction.delete(inviteRef(inviteId))),

    joinRoom: (input) =>
      write((transaction) => {
        transaction.set(proofRef(input.roomId, input.uid), {
          inviteId: input.inviteId,
          createdAt: serverTimestamp(),
        });
        // The room cannot be read before joining, so the member list is
        // changed without reading it.
        transaction.update(roomRef(input.roomId), {
          memberUids: arrayUnion(input.uid),
          updatedAt: serverTimestamp(),
        });
        transaction.set(memberRef(input.roomId, input.uid), {
          nickname: input.nickname,
          color: input.color,
          role: "member",
          joinedAt: serverTimestamp(),
          lastSeenAt: serverTimestamp(),
          addedItemIds: [],
        });
        transaction.set(userRef(input.uid), listsData(input.lists));
      }),

    leaveRoom: (input) =>
      write((transaction) => {
        transaction.update(roomRef(input.roomId), {
          memberUids: arrayRemove(input.uid),
          updatedAt: serverTimestamp(),
        });
        for (const dayId of input.routeDayIds ?? [])
          transaction.delete(routeRef(input.roomId, input.uid, dayId));
        for (const handoffId of input.handoffIds ?? [])
          transaction.delete(handoffRef(input.roomId, handoffId));
        for (const pauseId of input.pauseIds ?? [])
          transaction.delete(pauseRef(input.roomId, pauseId));
        transaction.delete(memberRef(input.roomId, input.uid));
        transaction.delete(proofRef(input.roomId, input.uid));
        transaction.set(userRef(input.uid), listsData(input.lists));
      }),

    removeMember: (
      roomId,
      memberUid,
      routeDayIds,
      handoffIds = [],
      pauseIds = [],
    ) =>
      write((transaction) => {
        transaction.update(roomRef(roomId), {
          memberUids: arrayRemove(memberUid),
          updatedAt: serverTimestamp(),
        });
        for (const dayId of routeDayIds)
          transaction.delete(routeRef(roomId, memberUid, dayId));
        for (const handoffId of handoffIds)
          transaction.delete(handoffRef(roomId, handoffId));
        for (const pauseId of pauseIds)
          transaction.delete(pauseRef(roomId, pauseId));
        transaction.delete(memberRef(roomId, memberUid));
        transaction.delete(proofRef(roomId, memberUid));
      }),

    listMaps: (roomId) =>
      run(async () =>
        (await getDocsFromServer(mapsOf(roomId))).docs.map(readCatalog),
      ),

    watchMaps: (roomId, handlers) =>
      onSnapshot(
        mapsOf(roomId),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          handlers.next(snapshot.docs.map(readCatalog));
        },
        (error) => handlers.error(toSharingServerError(error)),
      ),

    getMapParts: (roomId, mapId, partCount) =>
      run(async () => {
        const snapshots = await Promise.all(
          Array.from({ length: partCount }, (_, index) =>
            getDocFromServer(partRef(roomId, mapId, index)),
          ),
        );
        const parts: MapPart[] = [];
        snapshots.forEach((snapshot, partIndex) => {
          const data = snapshot.data();
          if (!data) return;
          const contentVersion: unknown = data.contentVersion;
          const bytes: unknown = data.data;
          // A part in another shape counts as missing: the map is not used.
          if (typeof contentVersion !== "number" || !(bytes instanceof Bytes))
            return;
          parts.push({ partIndex, contentVersion, data: bytes.toUint8Array() });
        });
        return parts;
      }),

    putMap: (roomId, uid, map) =>
      write((transaction) => {
        transaction.set(mapRef(roomId, map.mapId), {
          mapKey: map.mapKey,
          contentVersion: map.contentVersion,
          contentHash: map.contentHash,
          encoding: MAP_ENCODING,
          partCount: map.partCount,
          compressedBytes: map.compressedBytes,
          expandedBytes: map.expandedBytes,
          halls: map.halls.map((hall) => ({ ...hall })),
          rowVersion: map.rowVersion,
          updatedByUid: uid,
          updatedAt: serverTimestamp(),
        });
        map.parts?.forEach((part, index) =>
          transaction.set(partRef(roomId, map.mapId, index), {
            contentVersion: map.contentVersion,
            data: Bytes.fromUint8Array(part),
          }),
        );
        for (const index of map.surplusParts)
          transaction.delete(partRef(roomId, map.mapId, index));
        if (map.add)
          transaction.update(roomRef(roomId), {
            mapIds: arrayUnion(map.mapId),
            updatedAt: serverTimestamp(),
          });
      }),

    deleteMap: (roomId, mapId, detach) =>
      write((transaction) => {
        if (detach)
          transaction.update(roomRef(roomId), {
            mapIds: arrayRemove(mapId),
            updatedAt: serverTimestamp(),
          });
        transaction.delete(mapRef(roomId, mapId));
        for (let index = 0; index < MAP_LIMITS.partsPerMap; index += 1)
          transaction.delete(partRef(roomId, mapId, index));
      }),

    getLayout: (roomId) =>
      run(async () => readLayout(await getDocFromServer(layoutRef(roomId)))),

    watchLayout: (roomId, handlers) =>
      onSnapshot(
        layoutRef(roomId),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          handlers.next(readLayout(snapshot));
        },
        (error) => handlers.error(toSharingServerError(error)),
      ),

    putLayout: (roomId, uid, days, rowVersion) =>
      write((transaction) =>
        transaction.set(layoutRef(roomId), {
          days,
          rowVersion,
          updatedByUid: uid,
          updatedAt: serverTimestamp(),
        }),
      ),

    deleteLayout: (roomId) =>
      write((transaction) => transaction.delete(layoutRef(roomId))),

    getHostState: (roomId) =>
      run(async () => {
        const snapshot = await getDocFromServer(hostStateRef(roomId));
        return snapshot.exists()
          ? (parseHostStateDocument(snapshot.data()) ?? "unreadable")
          : null;
      }),

    putHostState: (roomId, fields, rowVersion) =>
      write((transaction) =>
        transaction.set(hostStateRef(roomId), {
          spreadsheetUrl: fields.spreadsheetUrl,
          spreadsheetSheetName: fields.spreadsheetSheetName,
          lastImportDate: fields.lastImportDate,
          rowVersion,
          updatedAt: serverTimestamp(),
        }),
      ),

    deleteHostState: (roomId) =>
      write((transaction) => transaction.delete(hostStateRef(roomId))),

    listRoutes: (roomId, memberUid) =>
      run(async () =>
        (await getDocsFromServer(routesOf(roomId, memberUid))).docs.map(
          readRoute,
        ),
      ),

    watchRoutes: (roomId, memberUid, handlers) =>
      onSnapshot(
        routesOf(roomId, memberUid),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          handlers.next(snapshot.docs.map(readRoute));
        },
        (error) => handlers.error(toSharingServerError(error)),
      ),

    putRoute: (roomId, uid, dayId, route, rowVersion) =>
      write((transaction) =>
        transaction.set(routeRef(roomId, uid, dayId), {
          dayKey: route.dayKey,
          itemIds: [...route.itemIds],
          hallOrder: route.hallOrder,
          hallVisitLists: route.hallVisitLists,
          rowVersion,
          updatedAt: serverTimestamp(),
        }),
      ),

    deleteRoutes: (roomId, memberUid, dayIds) =>
      write((transaction) => {
        for (const dayId of dayIds)
          transaction.delete(routeRef(roomId, memberUid, dayId));
      }),

    watchHandoffs: (roomId, handlers) =>
      onSnapshot(
        handoffsOf(roomId),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          handlers.next(snapshot.docs.map(readHandoff));
        },
        (error) => handlers.error(toSharingServerError(error)),
      ),

    listHandoffs: (roomId) =>
      run(async () =>
        (await getDocsFromServer(handoffsOf(roomId))).docs.map(readHandoff),
      ),

    getHandoff: (roomId, handoffId) =>
      run(async () =>
        readHandoff(await getDocFromServer(handoffRef(roomId, handoffId))),
      ),

    proposeHandoff: (roomId, uid, offer) =>
      // An offer nobody can make never reaches the server.
      decideHandoffOffer(null, uid, offer).outcome === "invalid"
        ? Promise.resolve({ outcome: "invalid" })
        : writeHandoff(roomId, offerHandoffId(uid, offer), (current) =>
            decideHandoffOffer(current.handoff, uid, offer),
          ),

    changeHandoff: (roomId, uid, handoffId, step) =>
      writeHandoff(roomId, handoffId, (current) =>
        decideHandoffStep(current.handoff, uid, step),
      ),

    takeOverItems: (roomId, uid, request) =>
      request.itemIds.length < 1 ||
      request.itemIds.length > TAKEOVER_BATCH_LIMIT ||
      new Set(request.itemIds).size !== request.itemIds.length
        ? Promise.reject(new SharingServerError("invalid_request"))
        : takeOver(roomId, uid, request),
    deleteHandoffs: (roomId, handoffIds) =>
      write((transaction) => {
        for (const handoffId of handoffIds)
          transaction.delete(handoffRef(roomId, handoffId));
      }),

    watchPauses: (roomId, handlers) =>
      onSnapshot(
        pausesOf(roomId),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          handlers.next(snapshot.docs.map(readPause));
        },
        (error) => handlers.error(toSharingServerError(error)),
      ),

    listPauses: (roomId) =>
      run(async () =>
        (await getDocsFromServer(pausesOf(roomId))).docs.map(readPause),
      ),

    setPause: (roomId, uid, pauseId, memberUid, dayKey) =>
      writePause(roomId, pauseId, (current) =>
        decidePauseSet(current.pause, uid, pauseId, memberUid, dayKey),
      ),

    clearPause: (roomId, uid, pauseId) =>
      writePause(roomId, pauseId, (current) =>
        decidePauseClear(current.pause, uid),
      ),

    deletePauses: (roomId, pauseIds) =>
      write((transaction) => {
        for (const pauseId of pauseIds)
          transaction.delete(pauseRef(roomId, pauseId));
      }),
  };
}

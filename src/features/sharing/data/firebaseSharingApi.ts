/**
 * Cloud Firestore behind `SharingServerApi` (protocol chapters 3 and 5).
 *
 * Reads always go to the server: an answer from the SDK's cache would not be
 * the server's state. Writes run as a transaction with a single attempt, so
 * a write that cannot reach the server fails instead of waiting in a queue
 * and being applied later, after the user was told it failed.
 */
import {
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
  type Firestore,
  type Transaction,
} from "firebase/firestore";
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
import {
  parseSharedItemFields,
  type ServerItemOperationKind,
  type ServerItemRecord,
} from "../domain/sharedItem";
import { decideItemOperation } from "../domain/syncOperations";
import { toSharingServerError } from "./firebaseErrors";
import type { ItemOperationResult, SharingServerApi } from "./sharingServerApi";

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
  if (
    !fields ||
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
  };
}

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

    commitItemOperations: (roomId, uid, operations) =>
      run(() =>
        runTransaction(
          db,
          async (transaction) => {
            const references = operations.map((operation) =>
              doc(itemsOf(roomId), operation.itemId),
            );
            const snapshots = await Promise.all(
              references.map((reference) => transaction.get(reference)),
            );
            const current = snapshots.map((snapshot) =>
              snapshot.exists()
                ? readItemRecord(snapshot.id, snapshot.data())
                : null,
            );
            const decisions = operations.map((operation, index) =>
              decideItemOperation(current[index], operation),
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
              if (operation.kind === "create")
                transaction.set(references[index], {
                  ...operation.fields,
                  ...management,
                  deleted: false,
                  purchaseUpdatedByUid: null,
                  purchaseUpdatedAt: null,
                });
              else if (operation.kind === "purchase")
                transaction.update(references[index], {
                  ...operation.fields,
                  ...management,
                  purchaseUpdatedByUid: uid,
                  purchaseUpdatedAt: serverTimestamp(),
                });
              else if (operation.kind === "content")
                transaction.update(references[index], {
                  ...operation.fields,
                  ...management,
                });
              else
                transaction.update(references[index], {
                  ...management,
                  deleted: true,
                });
              const purchase = operation.kind === "purchase";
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
                },
              };
            });
          },
          { maxAttempts: 1 },
        ),
      ),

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
        });
        transaction.set(userRef(input.uid), listsData(input.lists));
      }),

    leaveRoom: (input) =>
      write((transaction) => {
        transaction.update(roomRef(input.roomId), {
          memberUids: arrayRemove(input.uid),
          updatedAt: serverTimestamp(),
        });
        transaction.delete(memberRef(input.roomId, input.uid));
        transaction.delete(proofRef(input.roomId, input.uid));
        transaction.set(userRef(input.uid), listsData(input.lists));
      }),
  };
}

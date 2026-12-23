// Shared setup for the rules tests of the sharing feature. The tests run
// against the Firestore emulator only (see scripts/sharing/run-firestore-emulator.mjs)
// and use synthetic data.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  arrayRemove,
  arrayUnion,
  Bytes,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  setLogLevel,
  Timestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";

// A denied request is the expected result of most tests; the SDK would log each one.
setLogLevel("silent");

export const PROTOCOL = "sharing-fs-v4";
export const PART_MAX_BYTES = 900_000;

const rulesUrl = new URL("../../firestore.rules", import.meta.url);

/** Connects to the emulator that `emulators:exec` started, with the repository's rules. */
export const startEnvironment = async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error(
      "The Firestore emulator is not running. Use `npm run test:sharing-rules`.",
    );
  }
  return initializeTestEnvironment({
    projectId: process.env.GCLOUD_PROJECT ?? "demo-esp-sharing",
    firestore: { rules: readFileSync(rulesUrl, "utf8") },
  });
};

export const allowed = (promise) => assertSucceeds(promise);
export const denied = (promise) => assertFails(promise);

/** Runs `work` with a Firestore handle that the rules do not check. */
export const asAdmin = (env, work) =>
  env.withSecurityRulesDisabled((context) => work(context.firestore()));

export const dbOf = (env, uid) => env.authenticatedContext(uid).firestore();
export const anonymousDb = (env) => env.unauthenticatedContext().firestore();

export const openRuntime = {
  protocolVersions: [PROTOCOL],
  createEnabled: true,
  joinEnabled: true,
  writesEnabled: true,
  reason: "test",
};

export const setRuntime = (env, over = {}) =>
  asAdmin(env, (db) =>
    setDoc(doc(db, "sharingConfig/runtime"), {
      ...openRuntime,
      updatedAt: Timestamp.now(),
      ...over,
    }),
  );

export const hoursFromNow = (hours) =>
  Timestamp.fromMillis(Date.now() + hours * 3_600_000);

export const sha256Hex = (text) =>
  createHash("sha256").update(text, "utf8").digest("hex");

export const bytesOf = (length, fill = 7) =>
  Bytes.fromUint8Array(new Uint8Array(length).fill(fill));

/** A copy of `data` that lacks the field `key`. */
export const without = (data, key) =>
  Object.fromEntries(Object.entries(data).filter(([name]) => name !== key));

// ---- documents as a client writes them ------------------------------------

export const roomData = (uid, over = {}) => ({
  protocolVersion: PROTOCOL,
  eventLabel: "Sample event",
  hostUid: uid,
  status: "initializing",
  memberUids: [uid],
  maxMembers: 5,
  acceptingMembers: true,
  itemCount: 0,
  mapIds: [],
  createdAt: serverTimestamp(),
  expiresAt: hoursFromNow(72),
  closedAt: null,
  updatedAt: serverTimestamp(),
  ...over,
});

export const memberData = (role, over = {}) => ({
  nickname: "nick",
  color: "c1",
  role,
  joinedAt: serverTimestamp(),
  lastSeenAt: serverTimestamp(),
  addedItemIds: [],
  ...over,
});

export const userLists = (hosted, joined, over = {}) => ({
  hostedRoomIds: hosted,
  joinedRoomIds: joined,
  updatedAt: serverTimestamp(),
  ...over,
});

export const itemData = (uid, index = 0, over = {}) => ({
  circle: `circle ${index}`,
  eventDate: "1日目",
  block: "A",
  number: `${index}a`,
  title: `title ${index}`,
  quantity: 2,
  priorityLevel: "none",
  purchaseStatus: "None",
  limitedPurchasedQuantity: null,
  price: 500,
  remarks: "",
  url: "",
  protectionLevel: null,
  source: null,
  sheetIdentityFingerprint: null,
  createdByUid: uid,
  rowVersion: 1,
  deleted: false,
  updatedByUid: uid,
  updatedAt: serverTimestamp(),
  purchaseUpdatedByUid: null,
  purchaseUpdatedAt: null,
  lastOperationId: `op-create-${index}`,
  lastOperationKind: "create",
  ...over,
});

/** An item as a member other than the host adds it: the app's single add (protocol 3.5). */
export const memberItemData = (uid, index = 0, over = {}) =>
  itemData(uid, index, { source: "app", protectionLevel: "full", ...over });

export const purchasePatch = (uid, rowVersion, operationId, over = {}) => ({
  purchaseStatus: "Purchased",
  rowVersion,
  updatedByUid: uid,
  updatedAt: serverTimestamp(),
  purchaseUpdatedByUid: uid,
  purchaseUpdatedAt: serverTimestamp(),
  lastOperationId: operationId,
  lastOperationKind: "purchase",
  ...over,
});

export const contentPatch = (uid, rowVersion, operationId, over = {}) => ({
  rowVersion,
  updatedByUid: uid,
  updatedAt: serverTimestamp(),
  lastOperationId: operationId,
  lastOperationKind: "content",
  ...over,
});

export const tombstonePatch = (uid, rowVersion, operationId, over = {}) => ({
  deleted: true,
  rowVersion,
  updatedByUid: uid,
  updatedAt: serverTimestamp(),
  lastOperationId: operationId,
  lastOperationKind: "delete",
  ...over,
});

export const inviteData = (roomId, hostUid, over = {}) => ({
  roomId,
  hostUid,
  eventLabel: "Sample event",
  hostNickname: "nick",
  itemCount: 0,
  maxMembers: 5,
  createdAt: serverTimestamp(),
  expiresAt: hoursFromNow(24),
  ...over,
});

export const mapData = (uid, over = {}) => ({
  mapKey: "1日目マップ",
  contentVersion: 1,
  contentHash: "a".repeat(64),
  encoding: "gzip-json-v1",
  partCount: 1,
  compressedBytes: 1000,
  expandedBytes: 50_000,
  halls: [],
  rowVersion: 1,
  updatedByUid: uid,
  updatedAt: serverTimestamp(),
  ...over,
});

export const partData = (contentVersion, length = 1000, over = {}) => ({
  contentVersion,
  data: bytesOf(length),
  ...over,
});

export const layoutData = (uid, dayKeys = ["1日目"], over = {}) => ({
  days: Object.fromEntries(
    dayKeys.map((dayKey) => [
      dayKey,
      { selectedMapKey: null, simpleHalls: [], assignments: {} },
    ]),
  ),
  rowVersion: 1,
  updatedByUid: uid,
  updatedAt: serverTimestamp(),
  ...over,
});

export const hostStateData = (over = {}) => ({
  spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sample/edit",
  spreadsheetSheetName: "購入リスト",
  lastImportDate: "2026-12-17T00:00:00.000Z",
  rowVersion: 1,
  updatedAt: serverTimestamp(),
  ...over,
});

/** An offer to give: the holder asks `takerUid` (or anyone, with null) to take the item. */
export const giveData = (holderUid, itemId, takerUid, over = {}) => ({
  itemId,
  dayKey: "1日目",
  holderUid,
  takerUid,
  kind: "give",
  status: "open",
  createdByUid: holderUid,
  respondedByUid: null,
  holderKept: false,
  rowVersion: 1,
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...over,
});

/** An offer to take: `takerUid` tells the holder that they take the item over. */
export const takeData = (takerUid, holderUid, itemId, over = {}) => ({
  itemId,
  dayKey: "1日目",
  holderUid,
  takerUid,
  kind: "take",
  status: "open",
  createdByUid: takerUid,
  respondedByUid: null,
  holderKept: false,
  rowVersion: 1,
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...over,
});

/**
 * A takeover record: `takerUid` takes the item over from a holder who is marked
 * as paused. It stands at once, without the holder's answer (protocol 4.6).
 */
export const takeoverData = (takerUid, holderUid, itemId, over = {}) => ({
  itemId,
  dayKey: "1日目",
  holderUid,
  takerUid,
  kind: "takeover",
  status: "accepted",
  createdByUid: takerUid,
  respondedByUid: takerUid,
  holderKept: false,
  rowVersion: 1,
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...over,
});

/** A pause mark: `setByUid` marks `memberUid` as paused for the day (protocol 3.14). */
export const pauseData = (
  setByUid,
  memberUid,
  dayKey = "1日目",
  over = {},
) => ({
  memberUid,
  dayKey,
  setByUid,
  createdAt: serverTimestamp(),
  clearedByUid: null,
  clearedAt: null,
  ...over,
});

/** Taking a pause mark off: who did, and when (protocol 3.14). */
export const pauseClearPatch = (uid, over = {}) => ({
  clearedByUid: uid,
  clearedAt: serverTimestamp(),
  ...over,
});

/** A change of the status of an offer: cancel, accept, decline, done. */
export const handoffPatch = (status, rowVersion, over = {}) => ({
  status,
  rowVersion,
  updatedAt: serverTimestamp(),
  ...over,
});

export const routeData = (dayKey, over = {}) => ({
  dayKey,
  itemIds: ["item-0", "item-1"],
  hallOrder: [],
  hallVisitLists: [],
  rowVersion: 1,
  updatedAt: serverTimestamp(),
  ...over,
});

// ---- document references ---------------------------------------------------

export const roomRef = (db, roomId) => doc(db, "sharingRooms", roomId);
export const memberRef = (db, roomId, uid) =>
  doc(db, "sharingRooms", roomId, "members", uid);
export const proofRef = (db, roomId, uid) =>
  doc(db, "sharingRooms", roomId, "joinProofs", uid);
export const itemRef = (db, roomId, itemId) =>
  doc(db, "sharingRooms", roomId, "items", itemId);
export const mapRef = (db, roomId, mapId) =>
  doc(db, "sharingRooms", roomId, "maps", mapId);
export const partRef = (db, roomId, mapId, partIndex) =>
  doc(db, "sharingRooms", roomId, "maps", mapId, "parts", String(partIndex));
export const layoutRef = (db, roomId, layoutId = "current") =>
  doc(db, "sharingRooms", roomId, "layout", layoutId);
export const hostStateRef = (db, roomId, stateId = "current") =>
  doc(db, "sharingRooms", roomId, "hostState", stateId);
export const routeRef = (db, roomId, uid, dayKey) =>
  doc(db, "sharingRooms", roomId, "members", uid, "routes", sha256Hex(dayKey));
export const handoffId = (holderUid, itemId) => `${holderUid}_${itemId}`;
export const handoffRef = (db, roomId, holderUid, itemId) =>
  doc(db, "sharingRooms", roomId, "handoffs", handoffId(holderUid, itemId));
export const pauseId = (memberUid, dayKey) =>
  `${memberUid}_${sha256Hex(dayKey)}`;
export const pauseRef = (db, roomId, memberUid, dayKey = "1日目") =>
  doc(db, "sharingRooms", roomId, "pauses", pauseId(memberUid, dayKey));
export const inviteRef = (db, inviteId) => doc(db, "sharingInvites", inviteId);
export const userRef = (db, uid) => doc(db, "sharingUsers", uid);

// ---- operations of the protocol (chapter 5), as a client performs them ----

/** 5.1 step 1: the room, the host's member document and the host's room lists. */
export const createRoom = (db, uid, roomId, options = {}) => {
  const {
    hosted = [roomId],
    joined = [roomId],
    room = {},
    member = {},
    memberWithout = null,
    skipMember = false,
    skipLists = false,
  } = options;
  const batch = writeBatch(db);
  batch.set(roomRef(db, roomId), roomData(uid, room));
  if (!skipMember)
    batch.set(
      memberRef(db, roomId, uid),
      without(memberData("host", member), memberWithout),
    );
  if (!skipLists) batch.set(userRef(db, uid), userLists(hosted, joined));
  return batch.commit();
};

/** 5.2: the proof, the room's member list, the member document, the room lists. */
export const joinRoom = (db, uid, roomId, inviteId, options = {}) => {
  const {
    hosted = [],
    joined = [roomId],
    member = {},
    memberWithout = null,
    memberUids = arrayUnion(uid),
    skipProof = false,
    skipMember = false,
    skipLists = false,
  } = options;
  const batch = writeBatch(db);
  if (!skipProof)
    batch.set(proofRef(db, roomId, uid), {
      inviteId,
      createdAt: serverTimestamp(),
    });
  batch.update(roomRef(db, roomId), {
    memberUids,
    updatedAt: serverTimestamp(),
  });
  if (!skipMember)
    batch.set(
      memberRef(db, roomId, uid),
      without(memberData("member", member), memberWithout),
    );
  if (!skipLists) batch.set(userRef(db, uid), userLists(hosted, joined));
  return batch.commit();
};

/** 5.7: a member other than the host leaves. */
export const leaveRoom = (db, uid, roomId, options = {}) => {
  const {
    hosted = [],
    joined = [],
    keepMember = false,
    keepProof = false,
    routeDayKeys = [],
    handoffs = [],
    pauses = [],
  } = options;
  const batch = writeBatch(db);
  for (const [memberUid, dayKey] of pauses)
    batch.delete(pauseRef(db, roomId, memberUid, dayKey));
  batch.update(roomRef(db, roomId), {
    memberUids: arrayRemove(uid),
    updatedAt: serverTimestamp(),
  });
  if (!keepMember) batch.delete(memberRef(db, roomId, uid));
  if (!keepProof) batch.delete(proofRef(db, roomId, uid));
  for (const dayKey of routeDayKeys)
    batch.delete(routeRef(db, roomId, uid, dayKey));
  for (const [holderUid, itemId] of handoffs)
    batch.delete(handoffRef(db, roomId, holderUid, itemId));
  batch.set(userRef(db, uid), userLists(hosted, joined));
  return batch.commit();
};

/** 5.7: the host removes a member. */
export const removeMember = (db, roomId, targetUid, options = {}) => {
  const {
    keepMember = false,
    keepProof = false,
    routeDayKeys = [],
    handoffs = [],
    pauses = [],
  } = options;
  const batch = writeBatch(db);
  for (const [memberUid, dayKey] of pauses)
    batch.delete(pauseRef(db, roomId, memberUid, dayKey));
  batch.update(roomRef(db, roomId), {
    memberUids: arrayRemove(targetUid),
    updatedAt: serverTimestamp(),
  });
  if (!keepMember) batch.delete(memberRef(db, roomId, targetUid));
  if (!keepProof) batch.delete(proofRef(db, roomId, targetUid));
  for (const dayKey of routeDayKeys)
    batch.delete(routeRef(db, roomId, targetUid, dayKey));
  for (const [holderUid, itemId] of handoffs)
    batch.delete(handoffRef(db, roomId, holderUid, itemId));
  return batch.commit();
};

/**
 * 5.5: a member other than the host adds one item. The item and its ID in the
 * member's own `addedItemIds` go in one write.
 */
export const addMemberItem = (db, uid, roomId, itemId, options = {}) => {
  const {
    item = {},
    addedItemIds = arrayUnion(itemId),
    skipMember = false,
  } = options;
  const batch = writeBatch(db);
  batch.set(itemRef(db, roomId, itemId), memberItemData(uid, 0, item));
  if (!skipMember)
    batch.update(memberRef(db, roomId, uid), {
      addedItemIds,
      lastSeenAt: serverTimestamp(),
    });
  return batch.commit();
};

export const openRoom = (db, roomId, itemCount = 0) =>
  updateDoc(roomRef(db, roomId), {
    status: "open",
    itemCount,
    updatedAt: serverTimestamp(),
  });

export const closeRoom = (db, roomId) =>
  updateDoc(roomRef(db, roomId), {
    status: "closed",
    closedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

/** 5.8: one map, its parts and the room's `mapIds` in one batch. */
export const addMap = (db, uid, roomId, mapId, options = {}) => {
  const {
    map = {},
    partLengths = [1000],
    mapIds = arrayUnion(mapId),
    skipRoom = false,
  } = options;
  const batch = writeBatch(db);
  if (!skipRoom)
    batch.update(roomRef(db, roomId), { mapIds, updatedAt: serverTimestamp() });
  batch.set(
    mapRef(db, roomId, mapId),
    mapData(uid, { partCount: partLengths.length, ...map }),
  );
  partLengths.forEach((length, index) =>
    batch.set(partRef(db, roomId, mapId, index), partData(1, length)),
  );
  return batch.commit();
};

/**
 * 5.4: the purchase update as the protocol's transaction. Returns what the
 * client would conclude: `applied`, `already-applied`, `same-state` or `conflict`.
 */
export const applyPurchase = (db, uid, roomId, itemId, expected, operationId) =>
  runTransaction(db, async (transaction) => {
    const reference = itemRef(db, roomId, itemId);
    const data = (await transaction.get(reference)).data();
    if (data.lastOperationId === operationId) return "already-applied";
    if (data.rowVersion !== expected)
      return data.purchaseStatus === "Purchased" ? "same-state" : "conflict";
    transaction.update(
      reference,
      purchasePatch(uid, expected + 1, operationId),
    );
    return "applied";
  });

// ---- state written without the rules, to start a test from ---------------

const stored = (data) => {
  const now = Timestamp.now();
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [
      key,
      value !== null &&
      typeof value === "object" &&
      value._methodName === "serverTimestamp"
        ? now
        : value,
    ]),
  );
};

/**
 * Writes a room as it would be after creation and joins: the room, the
 * member documents, join proofs, the room lists and `items` items.
 */
export const seedRoom = (env, options = {}) => {
  const {
    roomId = "room-a",
    host = "host",
    members = [],
    status = "open",
    expired = false,
    items = 0,
    maxMembers = 5,
    room = {},
    layoutDays = null,
    item = {},
  } = options;
  return asAdmin(env, async (db) => {
    const now = Date.now();
    const batch = writeBatch(db);
    const listsOf = async (uid, hosts) => {
      const lists = (await getDoc(userRef(db, uid))).data();
      const hosted = lists?.hostedRoomIds ?? [];
      const joined = lists?.joinedRoomIds ?? [];
      return {
        hostedRoomIds: hosts ? [...new Set([...hosted, roomId])] : hosted,
        joinedRoomIds: [...new Set([...joined, roomId])],
        updatedAt: Timestamp.now(),
      };
    };
    batch.set(
      roomRef(db, roomId),
      stored(
        roomData(host, {
          status,
          memberUids: [host, ...members],
          maxMembers,
          itemCount: items,
          createdAt: Timestamp.fromMillis(expired ? now - 80 * 3_600_000 : now),
          expiresAt: Timestamp.fromMillis(
            expired ? now - 3_600_000 : now + 72 * 3_600_000,
          ),
          closedAt: status === "closed" ? Timestamp.now() : null,
          ...room,
        }),
      ),
    );
    batch.set(memberRef(db, roomId, host), stored(memberData("host")));
    batch.set(userRef(db, host), await listsOf(host, true));
    for (const uid of members) {
      batch.set(memberRef(db, roomId, uid), stored(memberData("member")));
      batch.set(proofRef(db, roomId, uid), {
        inviteId: "seeded-invite-0123456789abcdef",
        createdAt: Timestamp.now(),
      });
      batch.set(userRef(db, uid), await listsOf(uid, false));
    }
    for (let index = 0; index < items; index += 1)
      batch.set(
        itemRef(db, roomId, `item-${index}`),
        stored(itemData(host, index, item)),
      );
    if (layoutDays !== null)
      batch.set(layoutRef(db, roomId), stored(layoutData(host, layoutDays)));
    await batch.commit();
  });
};

export const seedInvite = (env, inviteId, roomId, hostUid, over = {}) =>
  asAdmin(env, (db) =>
    setDoc(inviteRef(db, inviteId), stored(inviteData(roomId, hostUid, over))),
  );

export const seedMap = (env, roomId, mapId, hostUid, options = {}) => {
  const { map = {}, partLengths = [1000] } = options;
  return asAdmin(env, async (db) => {
    const batch = writeBatch(db);
    batch.update(roomRef(db, roomId), { mapIds: arrayUnion(mapId) });
    batch.set(
      mapRef(db, roomId, mapId),
      stored(mapData(hostUid, { partCount: partLengths.length, ...map })),
    );
    partLengths.forEach((length, index) =>
      batch.set(
        partRef(db, roomId, mapId, index),
        partData(map.contentVersion ?? 1, length),
      ),
    );
    await batch.commit();
  });
};

export const seedHostState = (env, roomId, over = {}) =>
  asAdmin(env, (db) =>
    setDoc(hostStateRef(db, roomId), stored(hostStateData(over))),
  );

/** An item that `uid` added, with its ID in that member's `addedItemIds`. */
export const seedMemberItem = (env, roomId, uid, itemId, over = {}) =>
  asAdmin(env, async (db) => {
    const batch = writeBatch(db);
    batch.set(
      itemRef(db, roomId, itemId),
      stored(memberItemData(uid, 0, over)),
    );
    batch.update(memberRef(db, roomId, uid), {
      addedItemIds: arrayUnion(itemId),
    });
    await batch.commit();
  });

/** Sets what a member's `addedItemIds` holds, without the items. */
export const seedAddedItemIds = (env, roomId, uid, addedItemIds) =>
  asAdmin(env, (db) => updateDoc(memberRef(db, roomId, uid), { addedItemIds }));

/** A handoff document as stored. `data` comes from `giveData` or `takeData`. */
export const seedHandoff = (env, roomId, data) =>
  asAdmin(env, (db) =>
    setDoc(handoffRef(db, roomId, data.holderUid, data.itemId), stored(data)),
  );

/** A pause mark as stored: `setByUid` marked `memberUid` for the day. */
export const seedPause = (
  env,
  roomId,
  setByUid,
  memberUid,
  dayKey = "1日目",
  over = {},
) =>
  asAdmin(env, (db) =>
    setDoc(
      pauseRef(db, roomId, memberUid, dayKey),
      stored(pauseData(setByUid, memberUid, dayKey, over)),
    ),
  );

export const seedRoute = (env, roomId, uid, dayKey, over = {}) =>
  asAdmin(env, (db) =>
    setDoc(routeRef(db, roomId, uid, dayKey), stored(routeData(dayKey, over))),
  );

/** The stored document, read without the rules. `undefined` when it does not exist. */
export const readAsAdmin = async (env, makeRef) => {
  let data;
  await asAdmin(env, async (db) => {
    data = (await getDoc(makeRef(db))).data();
  });
  return data;
};

export const INVITE_A = "inv_a1B2c3D4e5F6g7H8i9J0kL";
export const INVITE_B = "inv_b1B2c3D4e5F6g7H8i9J0kL";

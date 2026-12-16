// The checks of the M2 real-project confirmation. The same cases run against
// the Firestore emulator (emulator-run.mjs, Node) and against the test project
// (main.js, browser), so that the two results can be compared case by case.
//
// Every case has the outcome that the protocol expects. Synthetic data only.
// Nothing here records a user ID, a mail address, a name or a token.

import {
  arrayRemove,
  arrayUnion,
  Bytes,
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";

export const PROTOCOL = "sharing-fs-v1";
export const ALLOWED = "ALLOWED";
export const REJECTED = "REJECTED";

const PART_MAX_BYTES = 900_000;
const DAYS = ["1日目", "2日目"];
const ITEM_COUNT = 300;
const TIMEOUT_MS = 180_000;

// ---- small helpers ---------------------------------------------------------

const errorCode = (error) =>
  error !== null && typeof error === "object" && typeof error.code === "string"
    ? error.code
    : error instanceof Error
      ? error.name
      : "unknown";

const withTimeout = (promise) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject({ code: "check/timeout" }), TIMEOUT_MS),
    ),
  ]);

export const sha256Hex = async (text) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

const bytesOf = (length) => Bytes.fromUint8Array(new Uint8Array(length).fill(7));

/**
 * Runs one case and reports it. `ctx.report` receives
 * `{ name, expected, outcome, code, milliseconds, matches, detail }`.
 */
const check = async (ctx, name, expected, work) => {
  const started = performance.now();
  let outcome = ALLOWED;
  let code = "";
  let detail;
  try {
    detail = await withTimeout(Promise.resolve().then(work));
  } catch (error) {
    code = errorCode(error);
    outcome = code === "permission-denied" ? REJECTED : "ERROR";
  }
  const result = {
    name,
    expected,
    outcome,
    code,
    milliseconds: Math.round(performance.now() - started),
    matches: outcome === expected,
  };
  if (typeof detail === "string" || typeof detail === "number") result.detail = detail;
  ctx.report(result);
  return outcome === ALLOWED;
};

// ---- references ------------------------------------------------------------

const runtimeRef = (db) => doc(db, "sharingConfig", "runtime");
const roomRef = (db, roomId) => doc(db, "sharingRooms", roomId);
const memberRef = (db, roomId, uid) => doc(db, "sharingRooms", roomId, "members", uid);
const proofRef = (db, roomId, uid) => doc(db, "sharingRooms", roomId, "joinProofs", uid);
const itemRef = (db, roomId, itemId) => doc(db, "sharingRooms", roomId, "items", itemId);
const mapRef = (db, roomId, mapId) => doc(db, "sharingRooms", roomId, "maps", mapId);
const partRef = (db, roomId, mapId, index) =>
  doc(db, "sharingRooms", roomId, "maps", mapId, "parts", String(index));
const layoutRef = (db, roomId) => doc(db, "sharingRooms", roomId, "layout", "current");
const routeDoc = (db, roomId, uid, dayId) =>
  doc(db, "sharingRooms", roomId, "members", uid, "routes", dayId);
const inviteRef = (db, inviteId) => doc(db, "sharingInvites", inviteId);
const userRef = (db, uid) => doc(db, "sharingUsers", uid);

// ---- documents -------------------------------------------------------------

const roomData = (uid, over = {}) => ({
  protocolVersion: PROTOCOL,
  eventLabel: "M2 check (synthetic)",
  hostUid: uid,
  status: "initializing",
  memberUids: [uid],
  maxMembers: 5,
  acceptingMembers: true,
  itemCount: 0,
  mapIds: [],
  createdAt: serverTimestamp(),
  expiresAt: Timestamp.fromMillis(Date.now() + 24 * 3_600_000),
  closedAt: null,
  updatedAt: serverTimestamp(),
  ...over,
});

const memberData = (role, over = {}) => ({
  nickname: "check",
  color: "c1",
  role,
  joinedAt: serverTimestamp(),
  lastSeenAt: serverTimestamp(),
  ...over,
});

const listsData = (hosted, joined) => ({
  hostedRoomIds: hosted,
  joinedRoomIds: joined,
  updatedAt: serverTimestamp(),
});

const itemData = (uid, index, over = {}) => ({
  circle: `circle ${index}`,
  eventDate: DAYS[0],
  block: "A",
  number: `${index}a`,
  title: `title ${index}`,
  quantity: 2,
  priorityLevel: "none",
  purchaseStatus: "None",
  limitedPurchasedQuantity: null,
  price: 500,
  remarks: "",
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

const purchasePatch = (uid, rowVersion, operationId, over = {}) => ({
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

const mapData = (uid, over = {}) => ({
  mapKey: "map",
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

const layoutData = (uid, dayKeys, rowVersion) => ({
  days: Object.fromEntries(
    dayKeys.map((dayKey) => [dayKey, { selectedMapKey: null, simpleHalls: [], assignments: {} }]),
  ),
  rowVersion,
  updatedByUid: uid,
  updatedAt: serverTimestamp(),
});

const routeData = (dayKey, rowVersion = 1) => ({
  dayKey,
  itemIds: ["item-0", "item-1"],
  hallOrder: [],
  hallVisitLists: [],
  rowVersion,
  updatedAt: serverTimestamp(),
});

// ---- operations ------------------------------------------------------------

/** The room lists of this account, or empty lists. */
const readLists = async (db, uid) => {
  const data = (await getDoc(userRef(db, uid))).data();
  return { hosted: data?.hostedRoomIds ?? [], joined: data?.joinedRoomIds ?? [] };
};

/** Drops rooms of earlier runs from the lists, one at a time. Failures are ignored. */
const pruneLists = async (db, uid) => {
  for (let round = 0; round < 6; round += 1) {
    const { hosted, joined } = await readLists(db, uid);
    if (joined.length === 0) return;
    const drop = joined[0];
    try {
      await setDoc(
        userRef(db, uid),
        listsData(
          hosted.filter((id) => id !== drop),
          joined.filter((id) => id !== drop),
        ),
      );
    } catch {
      return;
    }
  }
};

const createRoom = async (db, uid, roomId, room = {}) => {
  const { hosted, joined } = await readLists(db, uid);
  const batch = writeBatch(db);
  batch.set(roomRef(db, roomId), roomData(uid, room));
  batch.set(memberRef(db, roomId, uid), memberData("host"));
  batch.set(userRef(db, uid), listsData([...hosted, roomId], [...joined, roomId]));
  return batch.commit();
};

const joinRoom = async (db, uid, roomId, inviteId) => {
  const { hosted, joined } = await readLists(db, uid);
  const batch = writeBatch(db);
  batch.set(proofRef(db, roomId, uid), { inviteId, createdAt: serverTimestamp() });
  batch.update(roomRef(db, roomId), {
    memberUids: arrayUnion(uid),
    updatedAt: serverTimestamp(),
  });
  batch.set(memberRef(db, roomId, uid), memberData("member"));
  batch.set(userRef(db, uid), listsData(hosted, [...joined, roomId]));
  return batch.commit();
};

const addMap = (db, uid, roomId, mapId, partLengths) => {
  const batch = writeBatch(db);
  batch.update(roomRef(db, roomId), {
    mapIds: arrayUnion(mapId),
    updatedAt: serverTimestamp(),
  });
  batch.set(
    mapRef(db, roomId, mapId),
    mapData(uid, {
      mapKey: mapId,
      partCount: partLengths.length,
      compressedBytes: partLengths.reduce((sum, length) => sum + length, 0),
    }),
  );
  partLengths.forEach((length, index) =>
    batch.set(partRef(db, roomId, mapId, index), { contentVersion: 1, data: bytesOf(length) }),
  );
  return batch.commit();
};

const purchaseInTransaction = (db, uid, roomId, itemIds, operationPrefix) =>
  runTransaction(db, async (transaction) => {
    const references = itemIds.map((itemId) => itemRef(db, roomId, itemId));
    const versions = [];
    for (const reference of references)
      versions.push((await transaction.get(reference)).data().rowVersion);
    references.forEach((reference, index) =>
      transaction.update(
        reference,
        purchasePatch(uid, versions[index] + 1, `${operationPrefix}-${index}`),
      ),
    );
  });

const TEXT_PROBES = [
  ["text-hiragana-200", "200 hiragana in one field", "あ".repeat(200), ALLOWED],
  ["text-hiragana-201", "201 hiragana in one field", "あ".repeat(201), REJECTED],
  ["text-emoji-100", "100 emoji (200 UTF-16 units) in one field", "😀".repeat(100), ALLOWED],
  ["text-emoji-101", "101 emoji (202 UTF-16 units) in one field", "😀".repeat(101), REJECTED],
  ["text-emoji-150", "150 emoji (300 UTF-16 units) in one field", "😀".repeat(150), REJECTED],
];
const SMALL_MAPS = ["map-2", "map-3", "map-4", "map-5", "map-6"];

// ---- phase A: while the gates are closed ----------------------------------

/** Run with `sharingConfig/runtime` at its initial value (every gate closed). */
export const gateClosedPhase = async (ctx) => {
  const { db, uid, roomId } = ctx;
  await check(ctx, "read the runtime document", ALLOWED, async () => {
    const data = (await getDoc(runtimeRef(db))).data();
    if (data === undefined) throw { code: "check/runtime-missing" };
    return `create ${data.createEnabled}, join ${data.joinEnabled}, writes ${data.writesEnabled}`;
  });
  await check(ctx, "write the runtime document from a client", REJECTED, () =>
    setDoc(runtimeRef(db), { createEnabled: true }, { merge: true }),
  );
  await pruneLists(db, uid);
  await check(ctx, "create a room while the create gate is closed", REJECTED, () =>
    createRoom(db, uid, `${roomId}-closed`),
  );
};

// ---- phase B: the host, first half ----------------------------------------

export const hostFirstPhase = async (ctx) => {
  const { db, uid, roomId, inviteId } = ctx;
  const item = (itemId) => itemRef(db, roomId, itemId);
  const dayId = await sha256Hex(DAYS[0]);

  await pruneLists(db, uid);
  await check(ctx, "create a room with another account as its host", REJECTED, () =>
    createRoom(db, uid, roomId, { hostUid: "someone-else", memberUids: ["someone-else"] }),
  );
  const created = await check(ctx, "create the room, the host member, the room lists", ALLOWED, () =>
    createRoom(db, uid, roomId),
  );
  if (!created) return;
  await check(ctx, "read the room as its host", ALLOWED, () => getDoc(roomRef(db, roomId)));

  for (let start = 0; start < ITEM_COUNT; start += 100)
    await check(ctx, `register items ${start} to ${start + 99} in one batch`, ALLOWED, () => {
      const batch = writeBatch(db);
      for (let index = start; index < start + 100; index += 1)
        batch.set(item(`item-${index}`), itemData(uid, index));
      return batch.commit();
    });
  await check(ctx, "register 300 more items in one batch", ALLOWED, () => {
    const batch = writeBatch(db);
    for (let index = 0; index < 300; index += 1)
      batch.set(item(`bulk-${index}`), itemData(uid, 1000 + index));
    return batch.commit();
  });
  await check(ctx, "count the items", ALLOWED, async () => {
    const counted = await getCountFromServer(collection(db, `sharingRooms/${roomId}/items`));
    return counted.data().count;
  });

  for (const [itemId, name, text, expected] of TEXT_PROBES)
    await check(ctx, `item with ${name}`, expected, () =>
      setDoc(item(itemId), itemData(uid, 2000, { circle: text })),
    );
  await check(ctx, "item with an unknown field", REJECTED, () =>
    setDoc(item("bad-field"), itemData(uid, 2001, { extra: true })),
  );
  await check(ctx, "item with a quantity of 1000", REJECTED, () =>
    setDoc(item("bad-quantity"), itemData(uid, 2002, { quantity: 1000 })),
  );
  await check(ctx, "item in limited purchase without the bought quantity", REJECTED, () =>
    setDoc(item("bad-limited"), itemData(uid, 2003, { purchaseStatus: "LimitedPurchase" })),
  );

  await check(ctx, "write the per-day settings", ALLOWED, () =>
    setDoc(layoutRef(db, roomId), layoutData(uid, DAYS, 1)),
  );
  await check(ctx, "per-day settings with 11 days", REJECTED, () =>
    setDoc(
      layoutRef(db, roomId),
      layoutData(
        uid,
        Array.from({ length: 11 }, (_, index) => `day-${index}`),
        2,
      ),
    ),
  );

  await check(ctx, "add a map with 4 parts of 900,000 bytes in one batch", ALLOWED, () =>
    addMap(db, uid, roomId, "map-full", [
      PART_MAX_BYTES,
      PART_MAX_BYTES,
      PART_MAX_BYTES,
      PART_MAX_BYTES,
    ]),
  );
  await check(ctx, "write a part of 900,001 bytes", REJECTED, () =>
    setDoc(partRef(db, roomId, "map-full", 0), {
      contentVersion: 1,
      data: bytesOf(PART_MAX_BYTES + 1),
    }),
  );
  await check(ctx, "write a part whose version differs from the catalog's", REJECTED, () =>
    setDoc(partRef(db, roomId, "map-full", 0), { contentVersion: 2, data: bytesOf(1000) }),
  );
  for (const mapId of SMALL_MAPS)
    await check(ctx, `add ${mapId} (6 maps at most)`, ALLOWED, () =>
      addMap(db, uid, roomId, mapId, [1000]),
    );
  await check(ctx, "add a 7th map", REJECTED, () => addMap(db, uid, roomId, "map-7", [1000]));
  await check(ctx, "write a catalog that the room's map list does not have", REJECTED, () =>
    setDoc(mapRef(db, roomId, "map-x"), mapData(uid, { mapKey: "map-x" })),
  );

  await check(ctx, "open the room", ALLOWED, () =>
    updateDoc(roomRef(db, roomId), {
      status: "open",
      itemCount: ITEM_COUNT,
      updatedAt: serverTimestamp(),
    }),
  );
  await check(ctx, "create the invite", ALLOWED, () =>
    setDoc(inviteRef(db, inviteId), {
      roomId,
      hostUid: uid,
      eventLabel: "M2 check (synthetic)",
      hostNickname: "check",
      itemCount: ITEM_COUNT,
      maxMembers: 5,
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 12 * 3_600_000),
    }),
  );

  // A route needs an open room.
  await check(ctx, "write the own route under the lower-case hash of its day", ALLOWED, () =>
    setDoc(routeDoc(db, roomId, uid, dayId), routeData(DAYS[0])),
  );
  await check(ctx, "write a route under the upper-case hash", REJECTED, () =>
    setDoc(routeDoc(db, roomId, uid, dayId.toUpperCase()), routeData(DAYS[0])),
  );
  await check(ctx, "write a route under the hash of another day", REJECTED, async () =>
    setDoc(routeDoc(db, roomId, uid, await sha256Hex("別の日")), routeData(DAYS[0])),
  );
  await check(ctx, "write a route for a day that the settings do not have", REJECTED, async () =>
    setDoc(routeDoc(db, roomId, uid, await sha256Hex("3日目")), routeData("3日目")),
  );
  await check(ctx, "update the own route (row version 2)", ALLOWED, () =>
    setDoc(routeDoc(db, roomId, uid, dayId), routeData(DAYS[0], 2)),
  );

  await check(ctx, "record a purchase in a transaction", ALLOWED, () =>
    purchaseInTransaction(db, uid, roomId, ["item-0"], "op-purchase-first"),
  );
  await check(ctx, "record a purchase from a stale row version", REJECTED, () =>
    updateDoc(item("item-0"), purchasePatch(uid, 2, "op-purchase-stale")),
  );
  await check(ctx, "record a purchase with another account as the writer", REJECTED, () =>
    updateDoc(
      item("item-4"),
      purchasePatch(uid, 2, "op-purchase-forged", {
        updatedByUid: "someone-else",
        purchaseUpdatedByUid: "someone-else",
      }),
    ),
  );
  await check(ctx, "record purchases of 100 items in one transaction", ALLOWED, () =>
    purchaseInTransaction(
      db,
      uid,
      roomId,
      Array.from({ length: 100 }, (_, index) => `item-${100 + index}`),
      "op-purchase-many",
    ),
  );
  await check(ctx, "edit the content of an item as the host", ALLOWED, () =>
    updateDoc(item("item-1"), {
      title: "edited",
      rowVersion: 2,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
      lastOperationId: "op-content-1",
      lastOperationKind: "content",
    }),
  );
  await check(ctx, "delete an item as a tombstone", ALLOWED, () =>
    updateDoc(item("item-2"), {
      deleted: true,
      rowVersion: 2,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
      lastOperationId: "op-delete-2",
      lastOperationKind: "delete",
    }),
  );
  await check(ctx, "record a purchase on the deleted item", REJECTED, () =>
    updateDoc(item("item-2"), purchasePatch(uid, 3, "op-purchase-deleted")),
  );

  await check(ctx, "read a path that the rules do not list", REJECTED, () =>
    getDoc(doc(db, "m2CheckOther", "x")),
  );
  await check(ctx, "list every room", REJECTED, () => getDocs(collection(db, "sharingRooms")));
};

// ---- phase C: a second account ---------------------------------------------

export const memberPhase = async (ctx) => {
  const { db, uid, roomId, inviteId } = ctx;
  const item = (itemId) => itemRef(db, roomId, itemId);
  const dayId = await sha256Hex(DAYS[0]);

  await pruneLists(db, uid);
  let hostUid = "";
  const previewed = await check(ctx, "read the invite by its ID", ALLOWED, async () => {
    const data = (await getDoc(inviteRef(db, inviteId))).data();
    if (data === undefined) throw { code: "check/invite-missing" };
    hostUid = data.hostUid;
  });
  if (!previewed) return;
  if (hostUid === uid) {
    ctx.report({
      name: "this account is the host of the room; use a second account",
      expected: ALLOWED,
      outcome: "ERROR",
      code: "check/same-account",
      milliseconds: 0,
      matches: false,
    });
    return;
  }
  await check(ctx, "read the room before joining", REJECTED, () => getDoc(roomRef(db, roomId)));
  await check(ctx, "read an item before joining", REJECTED, () => getDoc(item("item-5")));
  await check(ctx, "join with an invite ID that does not exist", REJECTED, () =>
    joinRoom(db, uid, roomId, "no-such-invite-0123456789abcdef"),
  );
  const joined = await check(ctx, "join with the invite", ALLOWED, () =>
    joinRoom(db, uid, roomId, inviteId),
  );
  if (!joined) return;

  await check(ctx, "read the room as a member", ALLOWED, () => getDoc(roomRef(db, roomId)));
  await check(ctx, "read the member list", ALLOWED, async () => {
    const members = await getDocs(collection(db, `sharingRooms/${roomId}/members`));
    return members.size;
  });
  await check(ctx, "read 5 items", ALLOWED, async () => {
    const items = await getDocs(query(collection(db, `sharingRooms/${roomId}/items`), limit(5)));
    return items.size;
  });
  await check(ctx, "read the own join proof", ALLOWED, () => getDoc(proofRef(db, roomId, uid)));
  await check(ctx, "record a purchase as a member", ALLOWED, () =>
    purchaseInTransaction(db, uid, roomId, ["item-3"], "op-member-purchase"),
  );
  await check(ctx, "edit the content of an item as a member", REJECTED, () =>
    updateDoc(item("item-6"), {
      title: "edited by a member",
      rowVersion: 2,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
      lastOperationId: "op-member-content",
      lastOperationKind: "content",
    }),
  );
  await check(ctx, "create an item as a member", REJECTED, () =>
    setDoc(item("member-item"), itemData(uid, 3000)),
  );
  await check(ctx, "write a map catalog as a member", REJECTED, () =>
    updateDoc(mapRef(db, roomId, "map-2"), {
      halls: [{ id: "h1" }],
      rowVersion: 2,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    }),
  );
  await check(ctx, "write a map part as a member", REJECTED, () =>
    setDoc(partRef(db, roomId, "map-2", 0), { contentVersion: 1, data: bytesOf(10) }),
  );
  await check(ctx, "write the per-day settings as a member", REJECTED, () =>
    setDoc(layoutRef(db, roomId), layoutData(uid, DAYS, 2)),
  );
  await check(ctx, "read a map catalog", ALLOWED, () => getDoc(mapRef(db, roomId, "map-full")));
  await check(ctx, "read a map part of 900,000 bytes", ALLOWED, async () => {
    const part = (await getDoc(partRef(db, roomId, "map-full", 3))).data();
    return part.data.toUint8Array().length;
  });
  await check(ctx, "write the own route as a member", ALLOWED, () =>
    setDoc(routeDoc(db, roomId, uid, dayId), routeData(DAYS[0])),
  );
  await check(ctx, "write the host's route as a member", REJECTED, () =>
    setDoc(routeDoc(db, roomId, hostUid, dayId), routeData(DAYS[0], 3)),
  );
  await check(ctx, "read the host's route", ALLOWED, () =>
    getDoc(routeDoc(db, roomId, hostUid, dayId)),
  );
  await check(ctx, "update the own last-seen time", ALLOWED, () =>
    updateDoc(memberRef(db, roomId, uid), { lastSeenAt: serverTimestamp() }),
  );
  await check(ctx, "change the own role to host", REJECTED, () =>
    updateDoc(memberRef(db, roomId, uid), { role: "host", lastSeenAt: serverTimestamp() }),
  );

  const left = await check(ctx, "leave, with the own route deleted in the same batch", ALLOWED, async () => {
    const { hosted, joined: joinedRooms } = await readLists(db, uid);
    const batch = writeBatch(db);
    batch.update(roomRef(db, roomId), {
      memberUids: arrayRemove(uid),
      updatedAt: serverTimestamp(),
    });
    batch.delete(memberRef(db, roomId, uid));
    batch.delete(proofRef(db, roomId, uid));
    batch.delete(routeDoc(db, roomId, uid, dayId));
    batch.set(
      userRef(db, uid),
      listsData(
        hosted,
        joinedRooms.filter((id) => id !== roomId),
      ),
    );
    return batch.commit();
  });
  if (!left) return;
  await check(ctx, "read an item after leaving", REJECTED, () => getDoc(item("item-5")));
  await check(ctx, "write the own route after leaving", REJECTED, () =>
    setDoc(routeDoc(db, roomId, uid, dayId), routeData(DAYS[0])),
  );
};

// ---- phase D: the host, second half, and the clean-up ----------------------

export const hostSecondPhase = async (ctx) => {
  const { db, uid, roomId, inviteId } = ctx;
  const item = (itemId) => itemRef(db, roomId, itemId);
  const dayId = await sha256Hex(DAYS[0]);

  let otherMembers = [];
  await check(ctx, "read the member list as the host", ALLOWED, async () => {
    const room = (await getDoc(roomRef(db, roomId))).data();
    otherMembers = room.memberUids.filter((memberUid) => memberUid !== uid);
    const members = await getDocs(collection(db, `sharingRooms/${roomId}/members`));
    return members.size;
  });
  await check(ctx, "close the room", ALLOWED, () =>
    updateDoc(roomRef(db, roomId), {
      status: "closed",
      closedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  await check(ctx, "record a purchase after the room closed", REJECTED, () =>
    updateDoc(item("item-7"), purchasePatch(uid, 2, "op-after-close")),
  );
  await check(ctx, "register an item after the room closed", REJECTED, () =>
    setDoc(item("after-close"), itemData(uid, 4000)),
  );
  await check(ctx, "open the room again", REJECTED, () =>
    updateDoc(roomRef(db, roomId), {
      status: "open",
      closedAt: null,
      updatedAt: serverTimestamp(),
    }),
  );

  // The clean-up of protocol 5.7. Deleting a document that does not exist is harmless.
  await check(ctx, "delete the invite", ALLOWED, async () => {
    const batch = writeBatch(db);
    batch.delete(inviteRef(db, inviteId));
    return batch.commit();
  });
  const itemIds = [
    ...Array.from({ length: ITEM_COUNT }, (_, index) => `item-${index}`),
    ...Array.from({ length: 300 }, (_, index) => `bulk-${index}`),
    ...TEXT_PROBES.map(([itemId]) => itemId),
    "bad-field",
    "bad-quantity",
    "bad-limited",
    "member-item",
    "after-close",
  ];
  await check(ctx, `delete the items in batches of 100 (${itemIds.length} documents)`, ALLOWED, async () => {
    for (let start = 0; start < itemIds.length; start += 100) {
      const batch = writeBatch(db);
      for (const itemId of itemIds.slice(start, start + 100)) batch.delete(item(itemId));
      await batch.commit();
    }
    return itemIds.length;
  });
  await check(ctx, "delete the maps, their parts and the per-day settings", ALLOWED, () => {
    const batch = writeBatch(db);
    for (let index = 0; index < 4; index += 1)
      batch.delete(partRef(db, roomId, "map-full", index));
    for (const mapId of [...SMALL_MAPS, "map-7", "map-x"]) {
      batch.delete(partRef(db, roomId, mapId, 0));
      batch.delete(mapRef(db, roomId, mapId));
    }
    batch.delete(mapRef(db, roomId, "map-full"));
    batch.delete(layoutRef(db, roomId));
    return batch.commit();
  });
  await check(ctx, "delete the routes, the member documents and the join proofs", ALLOWED, async () => {
    const batch = writeBatch(db);
    const otherDayIds = [dayId.toUpperCase(), await sha256Hex("別の日"), await sha256Hex("3日目")];
    for (const memberUid of [uid, ...otherMembers]) {
      batch.delete(routeDoc(db, roomId, memberUid, dayId));
      batch.delete(proofRef(db, roomId, memberUid));
      batch.delete(memberRef(db, roomId, memberUid));
    }
    for (const otherDayId of otherDayIds) batch.delete(routeDoc(db, roomId, uid, otherDayId));
    return batch.commit();
  });
  await check(ctx, "take the closed room out of the host's room lists", ALLOWED, async () => {
    const { hosted, joined } = await readLists(db, uid);
    return setDoc(
      userRef(db, uid),
      listsData(
        hosted.filter((id) => id !== roomId),
        joined.filter((id) => id !== roomId),
      ),
    );
  });
  await check(ctx, "count the items after the clean-up", ALLOWED, async () => {
    const counted = await getCountFromServer(collection(db, `sharingRooms/${roomId}/items`));
    return counted.data().count;
  });
};

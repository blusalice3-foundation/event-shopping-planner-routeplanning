// M0 spike: does the draft ruleset for `sharing-fs-v1` behave as the protocol says,
// and how many writes fit in one batch / transaction? Synthetic data only.
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";

const PROTOCOL = "sharing-fs-v1";
const results = [];
const record = (name, ok, note = "") => {
  results.push({ name, ok, note });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${note ? `  (${note})` : ""}`);
};
const expectOk = async (name, p) => {
  try {
    await assertSucceeds(p);
    record(name, true);
    return true;
  } catch (e) {
    record(name, false, String(e?.code ?? e?.message ?? e).slice(0, 160));
    return false;
  }
};
const expectDenied = async (name, p) => {
  try {
    await assertFails(p);
    record(name, true);
  } catch (e) {
    record(name, false, "was allowed");
  }
};

const env = await initializeTestEnvironment({
  projectId: "demo-sharing-m0",
  firestore: { rules: readFileSync("firestore.rules", "utf8") },
});

const setRuntime = (over = {}) =>
  env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "sharingConfig/runtime"), {
      protocolVersions: [PROTOCOL],
      createEnabled: true,
      joinEnabled: true,
      writesEnabled: true,
      ...over,
    });
  });
await setRuntime();

const dbOf = (uid) => env.authenticatedContext(uid).firestore();
const host = dbOf("host");
const alice = dbOf("alice");
const bob = dbOf("bob");
const mallory = dbOf("mallory");
const anon = env.unauthenticatedContext().firestore();

const hoursFromNow = (h) => Timestamp.fromMillis(Date.now() + h * 3600_000);
const roomData = (uid, over = {}) => ({
  protocolVersion: PROTOCOL,
  eventLabel: "Sample event",
  hostUid: uid,
  status: "initializing",
  memberUids: [uid],
  maxMembers: 5,
  acceptingMembers: true,
  itemCount: 0,
  createdAt: serverTimestamp(),
  expiresAt: hoursFromNow(72),
  closedAt: null,
  updatedAt: serverTimestamp(),
  ...over,
});
const memberData = (role, nickname = "nick") => ({
  nickname,
  color: "c1",
  role,
  joinedAt: serverTimestamp(),
  lastSeenAt: serverTimestamp(),
});
const itemData = (uid, i, over = {}) => ({
  circle: `circle ${i}`,
  eventDate: "day1",
  block: "A",
  number: `${i}a`,
  title: `title ${i}`,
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
  lastOperationId: `op-create-${i}`,
  lastOperationKind: "create",
  ...over,
});

const createRoom = (db, uid, roomId, hosted, joined, over = {}) => {
  const b = writeBatch(db);
  b.set(doc(db, "sharingRooms", roomId), roomData(uid, over));
  b.set(doc(db, "sharingRooms", roomId, "members", uid), memberData("host"));
  b.set(doc(db, "sharingUsers", uid), {
    hostedRoomIds: hosted,
    joinedRoomIds: joined,
    updatedAt: serverTimestamp(),
  });
  return b.commit();
};
const joinRoom = (db, uid, roomId, inviteId, joined, opts = {}) => {
  const b = writeBatch(db);
  if (!opts.skipProof)
    b.set(doc(db, "sharingRooms", roomId, "joinProofs", uid), {
      inviteId,
      createdAt: serverTimestamp(),
    });
  b.update(doc(db, "sharingRooms", roomId), {
    memberUids: arrayUnion(uid),
    updatedAt: serverTimestamp(),
  });
  b.set(doc(db, "sharingRooms", roomId, "members", uid), memberData("member"));
  b.set(doc(db, "sharingUsers", uid), {
    hostedRoomIds: [],
    joinedRoomIds: joined,
    updatedAt: serverTimestamp(),
  });
  return b.commit();
};
const purchasePatch = (uid, rowVersion, opId, over = {}) => ({
  purchaseStatus: "Purchased",
  rowVersion,
  updatedByUid: uid,
  updatedAt: serverTimestamp(),
  purchaseUpdatedByUid: uid,
  purchaseUpdatedAt: serverTimestamp(),
  lastOperationId: opId,
  lastOperationKind: "purchase",
  ...over,
});

// ---------------------------------------------------------------- room creation
const R = "room-A";
await expectDenied("unauthenticated cannot read runtime", getDoc(doc(anon, "sharingConfig/runtime")));
await expectDenied("client cannot write runtime", setDoc(doc(host, "sharingConfig/runtime"), { createEnabled: true }));
await expectDenied("create room with another hostUid", createRoom(mallory, "mallory", "room-x1", ["room-x1"], ["room-x1"], { hostUid: "host" }));
await expectDenied("create room with two members", createRoom(mallory, "mallory", "room-x2", ["room-x2"], ["room-x2"], { memberUids: ["mallory", "bob"] }));
await expectDenied("create room expiring in 8 days", createRoom(mallory, "mallory", "room-x3", ["room-x3"], ["room-x3"], { expiresAt: hoursFromNow(8 * 24) }));
await expectDenied("create room already open", createRoom(mallory, "mallory", "room-x4", ["room-x4"], ["room-x4"], { status: "open" }));
await expectDenied("create room with unknown field", createRoom(mallory, "mallory", "room-x5", ["room-x5"], ["room-x5"], { extra: 1 }));
await expectDenied("create room without listing it in sharingUsers", setDoc(doc(mallory, "sharingRooms", "room-x6"), roomData("mallory")));
await expectDenied("create room with unsupported protocol", createRoom(mallory, "mallory", "room-x7", ["room-x7"], ["room-x7"], { protocolVersion: "other" }));
await expectOk("host creates room (room + member + user list in one batch)", createRoom(host, "host", R, [R], [R]));
await expectDenied("member cannot join while initializing", joinRoom(alice, "alice", R, "x".repeat(22), [R]));

// ---------------------------------------------------------------- initial upload: batch size
let uploaded = 0;
for (const n of [10, 20, 50, 100, 120]) {
  const b = writeBatch(host);
  for (let i = 0; i < n; i++) b.set(doc(host, "sharingRooms", R, "items", `item-${uploaded + i}`), itemData("host", uploaded + i));
  const ok = await expectOk(`initial upload batch of ${n} item creates`, b.commit());
  if (ok) uploaded += n;
}
console.log(`uploaded items: ${uploaded}`);
await expectDenied("item create by non-host", setDoc(doc(alice, "sharingRooms", R, "items", "item-evil"), itemData("alice", 9999)));
await expectDenied("item create with rowVersion 5", setDoc(doc(host, "sharingRooms", R, "items", "item-bad1"), itemData("host", 1, { rowVersion: 5 })));
await expectDenied("item create with quantity 0", setDoc(doc(host, "sharingRooms", R, "items", "item-bad2"), itemData("host", 1, { quantity: 0 })));
await expectDenied("item create with unknown status", setDoc(doc(host, "sharingRooms", R, "items", "item-bad3"), itemData("host", 1, { purchaseStatus: "Stolen" })));
await expectDenied("item create with extra field (url)", setDoc(doc(host, "sharingRooms", R, "items", "item-bad4"), itemData("host", 1, { url: "https://example.com" })));

await expectOk("host opens room", updateDoc(doc(host, "sharingRooms", R), { status: "open", itemCount: uploaded, updatedAt: serverTimestamp() }));
await expectDenied("host cannot reopen/initialize again", updateDoc(doc(host, "sharingRooms", R), { status: "initializing", updatedAt: serverTimestamp() }));
await expectDenied("host cannot change hostUid", updateDoc(doc(host, "sharingRooms", R), { hostUid: "alice", updatedAt: serverTimestamp() }));

// ---------------------------------------------------------------- invites
const INVITE = "inv_" + "a1B2c3D4e5F6g7H8i9J0kL";
const inviteData = (over = {}) => ({
  roomId: R,
  hostUid: "host",
  eventLabel: "Sample event",
  hostNickname: "nick",
  itemCount: uploaded,
  maxMembers: 5,
  createdAt: serverTimestamp(),
  expiresAt: hoursFromNow(24),
  ...over,
});
await expectDenied("non-host cannot create invite for the room", setDoc(doc(mallory, "sharingInvites", "inv_" + "m".repeat(22)), inviteData({ hostUid: "mallory" })));
await expectDenied("invite with short id", setDoc(doc(host, "sharingInvites", "short"), inviteData()));
await expectDenied("invite outliving the room", setDoc(doc(host, "sharingInvites", "inv_" + "z".repeat(22)), inviteData({ expiresAt: hoursFromNow(100) })));
await expectOk("host creates invite", setDoc(doc(host, "sharingInvites", INVITE), inviteData()));
await expectOk("signed-in user previews invite by id", getDoc(doc(alice, "sharingInvites", INVITE)));
await expectDenied("unauthenticated cannot read invite", getDoc(doc(anon, "sharingInvites", INVITE)));
await expectDenied("list all invites", getDocs(collection(mallory, "sharingInvites")));
await expectDenied("list another host's invites", getDocs(query(collection(mallory, "sharingInvites"), where("hostUid", "==", "host"))));
await expectOk("host lists own invites", getDocs(query(collection(host, "sharingInvites"), where("hostUid", "==", "host"))));
await expectDenied("non-member cannot read room", getDoc(doc(alice, "sharingRooms", R)));
await expectDenied("non-member cannot list items", getDocs(collection(alice, "sharingRooms", R, "items")));

// ---------------------------------------------------------------- join
await expectDenied("join without a proof document", joinRoom(mallory, "mallory", R, INVITE, [R], { skipProof: true }));
await expectDenied("join with an unknown invite id", joinRoom(mallory, "mallory", R, "inv_" + "q".repeat(22), [R]));
await expectDenied("join while adding another uid too", (async () => {
  const b = writeBatch(mallory);
  b.set(doc(mallory, "sharingRooms", R, "joinProofs", "mallory"), { inviteId: INVITE, createdAt: serverTimestamp() });
  b.update(doc(mallory, "sharingRooms", R), { memberUids: arrayUnion("mallory", "ghost"), updatedAt: serverTimestamp() });
  b.set(doc(mallory, "sharingRooms", R, "members", "mallory"), memberData("member"));
  b.set(doc(mallory, "sharingUsers", "mallory"), { hostedRoomIds: [], joinedRoomIds: [R], updatedAt: serverTimestamp() });
  await b.commit();
})());
await expectDenied("join claiming the host role", (async () => {
  const b = writeBatch(mallory);
  b.set(doc(mallory, "sharingRooms", R, "joinProofs", "mallory"), { inviteId: INVITE, createdAt: serverTimestamp() });
  b.update(doc(mallory, "sharingRooms", R), { memberUids: arrayUnion("mallory"), updatedAt: serverTimestamp() });
  b.set(doc(mallory, "sharingRooms", R, "members", "mallory"), memberData("host"));
  b.set(doc(mallory, "sharingUsers", "mallory"), { hostedRoomIds: [], joinedRoomIds: [R], updatedAt: serverTimestamp() });
  await b.commit();
})());
await setRuntime({ joinEnabled: false });
await expectDenied("join while the join gate is off", joinRoom(alice, "alice", R, INVITE, [R]));
await setRuntime();
await expectOk("alice joins with the invite", joinRoom(alice, "alice", R, INVITE, [R]));
await expectOk("bob joins with the invite", joinRoom(bob, "bob", R, INVITE, [R]));
await expectOk("member reads room", getDoc(doc(alice, "sharingRooms", R)));
await expectOk("member lists members", getDocs(collection(alice, "sharingRooms", R, "members")));
await expectDenied("member cannot read another member's join proof", getDoc(doc(alice, "sharingRooms", R, "joinProofs", "bob")));
await expectDenied("member cannot read another account's room list", getDoc(doc(alice, "sharingUsers", "bob")));
await expectOk("member lists items", getDocs(collection(alice, "sharingRooms", R, "items")));
await expectOk("member listens from a timestamp (updatedAt >= t)", getDocs(query(collection(alice, "sharingRooms", R, "items"), where("updatedAt", ">=", Timestamp.fromMillis(0)))));
await expectOk("member updates own lastSeenAt", updateDoc(doc(alice, "sharingRooms", R, "members", "alice"), { lastSeenAt: serverTimestamp() }));
await expectDenied("member promotes self to host role", updateDoc(doc(alice, "sharingRooms", R, "members", "alice"), { role: "host", lastSeenAt: serverTimestamp() }));
await expectDenied("member edits another member's document", updateDoc(doc(alice, "sharingRooms", R, "members", "bob"), { nickname: "x", lastSeenAt: serverTimestamp() }));
await expectDenied("member adds a real-name field to the member document", updateDoc(doc(alice, "sharingRooms", R, "members", "alice"), { email: "a@example.com", lastSeenAt: serverTimestamp() }));
await expectDenied("member drops the room from own list while still a member", setDoc(doc(alice, "sharingUsers", "alice"), { hostedRoomIds: [], joinedRoomIds: [], updatedAt: serverTimestamp() }));

// full room
const RF = "room-full";
await expectOk("host creates a 2-person room", createRoom(host, "host", RF, [R, RF], [R, RF], { maxMembers: 2 }));
await expectOk("host opens the 2-person room", updateDoc(doc(host, "sharingRooms", RF), { status: "open", updatedAt: serverTimestamp() }));
const INVITE_F = "inv_" + "f".repeat(24);
await expectOk("host creates invite for the 2-person room", setDoc(doc(host, "sharingInvites", INVITE_F), inviteData({ roomId: RF, itemCount: 0, maxMembers: 2 })));
await expectOk("alice joins the 2-person room", joinRoom(alice, "alice", RF, INVITE_F, [R, RF]));
await expectDenied("bob cannot join a full room", joinRoom(bob, "bob", RF, INVITE_F, [R, RF]));
await expectDenied("alice cannot use room-full's invite for room-A style cross use", joinRoom(mallory, "mallory", R, INVITE_F, [R]));
await expectDenied("host cannot hold a third room", createRoom(host, "host", "room-3", [R, RF, "room-3"], [R, RF, "room-3"]));

// ---------------------------------------------------------------- purchase updates
const item0 = doc(alice, "sharingRooms", R, "items", "item-0");
await expectOk("member marks purchased (rowVersion 1 -> 2)", updateDoc(item0, purchasePatch("alice", 2, "op-alice-0001")));
await expectDenied("update without advancing rowVersion", updateDoc(item0, purchasePatch("alice", 2, "op-alice-0002")));
await expectDenied("update skipping a version", updateDoc(item0, purchasePatch("alice", 4, "op-alice-0003")));
await expectDenied("update from a stale version (bob thinks it is still 1)", updateDoc(doc(bob, "sharingRooms", R, "items", "item-0"), purchasePatch("bob", 2, "op-bob-0001")));
await expectDenied("member spoofs updatedByUid", updateDoc(item0, purchasePatch("bob", 3, "op-alice-0004")));
await expectDenied("member spoofs purchaseUpdatedByUid", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0005", { purchaseUpdatedByUid: "bob" })));
await expectDenied("member changes title under a purchase operation", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0006", { title: "hacked" })));
await expectDenied("member changes planned quantity", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0007", { quantity: 9 })));
await expectDenied("member claims a content operation", updateDoc(item0, { title: "hacked", rowVersion: 3, updatedByUid: "alice", updatedAt: serverTimestamp(), lastOperationId: "op-alice-0008", lastOperationKind: "content" }));
await expectDenied("member tombstones an item", updateDoc(item0, { deleted: true, rowVersion: 3, updatedByUid: "alice", updatedAt: serverTimestamp(), lastOperationId: "op-alice-0009", lastOperationKind: "delete" }));
await expectDenied("unknown purchase status", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0010", { purchaseStatus: "Stolen" })));
await expectDenied("limited quantity above planned quantity", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0011", { purchaseStatus: "LimitedPurchase", limitedPurchasedQuantity: 3 })));
await expectDenied("limited quantity equal to planned quantity", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0011b", { purchaseStatus: "LimitedPurchase", limitedPurchasedQuantity: 2 })));
await expectDenied("limited quantity 0", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0011c", { purchaseStatus: "LimitedPurchase", limitedPurchasedQuantity: 0 })));
await expectDenied("limited quantity on a status other than LimitedPurchase", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0011d", { purchaseStatus: "Purchased", limitedPurchasedQuantity: 1 })));
await expectDenied("LimitedPurchase without a limited quantity", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0011e", { purchaseStatus: "LimitedPurchase" })));
await expectDenied("negative price", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0012", { price: -1 })));
await expectDenied("unknown field on purchase update", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0013", { url: "x" })));
await expectDenied("client timestamp instead of server time", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0014", { updatedAt: Timestamp.fromMillis(Date.now() - 60_000) })));
await expectOk("member updates price and remarks (2 -> 3)", updateDoc(item0, purchasePatch("alice", 3, "op-alice-0015", { price: 700, remarks: "note" })));
await expectOk("limited purchase within planned quantity (3 -> 4)", updateDoc(item0, purchasePatch("alice", 4, "op-alice-0016", { purchaseStatus: "LimitedPurchase", limitedPurchasedQuantity: 1 })));
await expectDenied("member physically deletes an item", deleteDoc(item0));
await expectDenied("non-member updates an item", updateDoc(doc(mallory, "sharingRooms", R, "items", "item-1"), purchasePatch("mallory", 2, "op-mal-0001")));

// first-come: two members race for the same item with the protocol's transaction
const applyPurchase = (db, uid, itemId, expected, opId) =>
  runTransaction(db, async (tx) => {
    const ref = doc(db, "sharingRooms", R, "items", itemId);
    const snap = await tx.get(ref);
    const d = snap.data();
    if (d.lastOperationId === opId) return "already-applied";
    if (d.rowVersion !== expected) return d.purchaseStatus === "Purchased" ? "same-state" : "conflict";
    tx.update(ref, purchasePatch(uid, expected + 1, opId));
    return "applied";
  });
{
  const [a, b] = await Promise.allSettled([
    applyPurchase(alice, "alice", "item-1", 1, "op-race-alice"),
    applyPurchase(bob, "bob", "item-1", 1, "op-race-bob"),
  ]);
  const outcomes = [a, b].map((r) => (r.status === "fulfilled" ? r.value : `error:${r.reason?.code}`)).sort();
  const after = (await getDoc(doc(host, "sharingRooms", R, "items", "item-1"))).data();
  record("race: exactly one write lands (rowVersion 2), other sees it", after.rowVersion === 2 && outcomes.includes("applied") && outcomes.filter((o) => o === "applied").length === 1, outcomes.join(" / "));
  const retry = await applyPurchase(alice, "alice", "item-1", 1, after.lastOperationId === "op-race-alice" ? "op-race-alice" : "op-race-bob");
  const after2 = (await getDoc(doc(host, "sharingRooms", R, "items", "item-1"))).data();
  record("retry of the winning operation does not apply twice", after2.rowVersion === 2, `winner retry -> ${retry}`);
}

// bulk purchase: how many items fit in one transaction / batch?
let bulkBase = 10;
for (const n of [5, 9, 10, 11, 20, 50, 100]) {
  const ids = Array.from({ length: n }, (_, i) => `item-${bulkBase + i}`);
  bulkBase += n;
  if (bulkBase > uploaded) { record(`bulk purchase transaction of ${n}`, false, "not enough uploaded items"); continue; }
  await expectOk(`bulk purchase transaction of ${n} items`, runTransaction(alice, async (tx) => {
    const snaps = [];
    for (const id of ids) snaps.push(await tx.get(doc(alice, "sharingRooms", R, "items", id)));
    snaps.forEach((s, i) => tx.update(s.ref, purchasePatch("alice", s.data().rowVersion + 1, `op-bulk-${n}-${i}`)));
  }));
}
{
  // all-or-nothing: one bad write in a batch rejects the whole batch
  const b = writeBatch(alice);
  b.update(doc(alice, "sharingRooms", R, "items", "item-2"), purchasePatch("alice", 2, "op-atomic-1"));
  b.update(doc(alice, "sharingRooms", R, "items", "item-3"), purchasePatch("alice", 9, "op-atomic-2"));
  await expectDenied("batch with one invalid write is rejected", b.commit());
  const d = (await getDoc(doc(host, "sharingRooms", R, "items", "item-2"))).data();
  record("...and the valid write in it was not applied", d.rowVersion === 1);
}

// ---------------------------------------------------------------- host content edits
const hostItem = doc(host, "sharingRooms", R, "items", "item-4");
const contentPatch = (rowVersion, opId, over = {}) => ({ rowVersion, updatedByUid: "host", updatedAt: serverTimestamp(), lastOperationId: opId, lastOperationKind: "content", ...over });
await expectOk("host edits title", updateDoc(hostItem, contentPatch(2, "op-host-0001", { title: "new title" })));
await expectDenied("host content edit that also changes purchase status", updateDoc(hostItem, contentPatch(3, "op-host-0002", { purchaseStatus: "Purchased" })));
await expectOk("host purchase update as a member", updateDoc(hostItem, purchasePatch("host", 3, "op-host-0003")));
await expectOk("host content edit keeps purchaseUpdatedByUid", updateDoc(hostItem, contentPatch(4, "op-host-0004", { circle: "renamed" })));
record("purchaseUpdatedByUid survives a later content edit", (await getDoc(hostItem)).data().purchaseUpdatedByUid === "host");
await expectOk("host adds an item while open", setDoc(doc(host, "sharingRooms", R, "items", "item-new"), itemData("host", 5000)));
await expectOk("host tombstones an item", updateDoc(doc(host, "sharingRooms", R, "items", "item-5"), { deleted: true, rowVersion: 2, updatedByUid: "host", updatedAt: serverTimestamp(), lastOperationId: "op-host-0005", lastOperationKind: "delete" }));
await expectDenied("update of a tombstoned item", updateDoc(doc(alice, "sharingRooms", R, "items", "item-5"), purchasePatch("alice", 3, "op-alice-0020")));
await expectDenied("host physically deletes an item while open", deleteDoc(doc(host, "sharingRooms", R, "items", "item-6")));

// ---------------------------------------------------------------- gates
await setRuntime({ writesEnabled: false });
await expectDenied("purchase update while the write gate is off", updateDoc(doc(alice, "sharingRooms", R, "items", "item-6"), purchasePatch("alice", 2, "op-alice-0030")));
await expectOk("reads still work while the write gate is off", getDocs(collection(alice, "sharingRooms", R, "items")));
await setRuntime({ createEnabled: false });
await expectDenied("room creation while the create gate is off", createRoom(mallory, "mallory", "room-m1", ["room-m1"], ["room-m1"]));
await setRuntime();

// ---------------------------------------------------------------- leave / remove
const leave = (db, uid, roomId, joined) => {
  const b = writeBatch(db);
  b.update(doc(db, "sharingRooms", roomId), { memberUids: arrayRemove(uid), updatedAt: serverTimestamp() });
  b.delete(doc(db, "sharingRooms", roomId, "members", uid));
  b.delete(doc(db, "sharingRooms", roomId, "joinProofs", uid));
  b.set(doc(db, "sharingUsers", uid), { hostedRoomIds: [], joinedRoomIds: joined, updatedAt: serverTimestamp() });
  return b.commit();
};
await expectDenied("host cannot leave an open room", updateDoc(doc(host, "sharingRooms", R), { memberUids: arrayRemove("host"), updatedAt: serverTimestamp() }));
await expectDenied("member cannot remove another member", updateDoc(doc(alice, "sharingRooms", R), { memberUids: arrayRemove("bob"), updatedAt: serverTimestamp() }));
await expectOk("bob leaves (room + member + proof + own list in one batch)", leave(bob, "bob", R, []));
await expectDenied("bob cannot read items after leaving", getDocs(collection(bob, "sharingRooms", R, "items")));
await expectDenied("bob cannot update items after leaving", updateDoc(doc(bob, "sharingRooms", R, "items", "item-7"), purchasePatch("bob", 2, "op-bob-0040")));
await expectOk("bob rejoins with the invite", joinRoom(bob, "bob", R, INVITE, [R]));
await expectOk("host removes bob (room + member + proof)", (async () => {
  const b = writeBatch(host);
  b.update(doc(host, "sharingRooms", R), { memberUids: arrayRemove("bob"), updatedAt: serverTimestamp() });
  b.delete(doc(host, "sharingRooms", R, "members", "bob"));
  b.delete(doc(host, "sharingRooms", R, "joinProofs", "bob"));
  await b.commit();
})());
await expectDenied("removed member cannot read items", getDocs(collection(bob, "sharingRooms", R, "items")));
await expectOk("removed member tidies own list afterwards", setDoc(doc(bob, "sharingUsers", "bob"), { hostedRoomIds: [], joinedRoomIds: [], updatedAt: serverTimestamp() }));
await expectOk("host revokes invite (delete)", deleteDoc(doc(host, "sharingInvites", INVITE)));
await expectDenied("join with a revoked invite", joinRoom(mallory, "mallory", R, INVITE, [R]));

// ---------------------------------------------------------------- expiry
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, "sharingRooms", "room-old"), {
    ...roomData("host"), status: "open", memberUids: ["host", "alice"],
    createdAt: Timestamp.fromMillis(Date.now() - 80 * 3600_000), expiresAt: Timestamp.fromMillis(Date.now() - 3600_000), updatedAt: Timestamp.now(),
  });
  await setDoc(doc(db, "sharingRooms", "room-old", "items", "item-0"), { ...itemData("host", 0), updatedAt: Timestamp.now() });
  await setDoc(doc(db, "sharingRooms", "room-old", "members", "alice"), { ...memberData("member"), joinedAt: Timestamp.now(), lastSeenAt: Timestamp.now() });
});
await expectDenied("member cannot read items of an expired room", getDocs(collection(alice, "sharingRooms", "room-old", "items")));
await expectDenied("member cannot update items of an expired room", updateDoc(doc(alice, "sharingRooms", "room-old", "items", "item-0"), purchasePatch("alice", 2, "op-alice-0050")));
await expectOk("member can still read the expired room document itself", getDoc(doc(alice, "sharingRooms", "room-old")));

// ---------------------------------------------------------------- close and cleanup
await expectDenied("member cannot close the room", updateDoc(doc(alice, "sharingRooms", R), { status: "closed", closedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
await expectOk("host closes the room", updateDoc(doc(host, "sharingRooms", R), { status: "closed", closedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
await expectDenied("member cannot read items after close", getDocs(collection(alice, "sharingRooms", R, "items")));
await expectDenied("member cannot update items after close", updateDoc(doc(alice, "sharingRooms", R, "items", "item-8"), purchasePatch("alice", 2, "op-alice-0060")));
await expectOk("member can read the closed room document", getDoc(doc(alice, "sharingRooms", R)));
await expectDenied("host cannot reopen a closed room", updateDoc(doc(host, "sharingRooms", R), { status: "open", updatedAt: serverTimestamp() }));
const all = await getDocs(collection(host, "sharingRooms", R, "items"));
record("host lists items after close for cleanup", all.size > 0, `${all.size} items`);
for (const n of [20, 100, 400]) {
  const refs = (await getDocs(collection(host, "sharingRooms", R, "items"))).docs.slice(0, n).map((d) => d.ref);
  if (refs.length === 0) break;
  const b = writeBatch(host);
  refs.forEach((r) => b.delete(r));
  await expectOk(`cleanup batch of ${refs.length} item deletes`, b.commit());
}
await expectOk("host deletes a member document after close", deleteDoc(doc(host, "sharingRooms", R, "members", "alice")));
await expectOk("host drops the closed room from own list", setDoc(doc(host, "sharingUsers", "host"), { hostedRoomIds: [RF], joinedRoomIds: [RF], updatedAt: serverTimestamp() }));
await expectOk("alice drops the closed room from own list", setDoc(doc(alice, "sharingUsers", "alice"), { hostedRoomIds: [], joinedRoomIds: [RF], updatedAt: serverTimestamp() }));
await expectDenied("anyone deletes a room document", deleteDoc(doc(host, "sharingRooms", R)));
await expectDenied("unlisted path is denied", setDoc(doc(host, "other", "x"), { a: 1 }));

await env.cleanup();
const failed = results.filter((r) => !r.ok);
console.log(`\nTOTAL ${results.length}  PASS ${results.length - failed.length}  FAIL ${failed.length}`);
for (const f of failed) console.log(`  FAIL: ${f.name} ${f.note}`);
process.exit(0);

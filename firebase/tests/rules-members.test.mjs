// Rules tests: invites, joining, member documents (with the list of the items a
// member added), join proofs, leaving, removal.
// Protocol 3.3, 3.4, 3.6, 4.2, 5.2, 5.7 and the negative tests of 6.2.
// Requirements: SHR-JOIN-001/003/005/006/009, SHR-LIFE-002/003/009,
// SHR-SEC-003/005/006/012/013, SHR-ADD-005, SHR-DEC-045.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  allowed,
  anonymousDb,
  asAdmin,
  createRoom,
  dbOf,
  denied,
  hoursFromNow,
  INVITE_A,
  INVITE_B,
  inviteData,
  inviteRef,
  itemRef,
  joinRoom,
  leaveRoom,
  memberData,
  memberRef,
  proofRef,
  purchasePatch,
  readAsAdmin,
  removeMember,
  roomRef,
  seedAddedItemIds,
  seedInvite,
  seedRoom,
  setRuntime,
  startEnvironment,
  userLists,
  userRef,
} from "./support/harness.mjs";

let env;
before(async () => {
  env = await startEnvironment();
});
after(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await setRuntime(env);
});

describe("invites: the document ID is the secret (SHR-SEC-013, SHR-JOIN-001)", () => {
  beforeEach(async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
  });

  it("lets the host create, list and delete the invites of the room", async () => {
    const db = dbOf(env, "host");
    await allowed(
      setDoc(inviteRef(db, INVITE_A), inviteData("room-a", "host")),
    );
    const own = await allowed(
      getDocs(
        query(collection(db, "sharingInvites"), where("hostUid", "==", "host")),
      ),
    );
    assert.equal(own.size, 1);
    await allowed(deleteDoc(inviteRef(db, INVITE_A)));
  });

  it("lets a signed-in user read one invite by its ID, and nobody else", async () => {
    await seedInvite(env, INVITE_A, "room-a", "host");
    await allowed(getDoc(inviteRef(dbOf(env, "stranger"), INVITE_A)));
    await denied(getDoc(inviteRef(anonymousDb(env), INVITE_A)));
  });

  it("rejects listing invites that another account created", async () => {
    await seedInvite(env, INVITE_A, "room-a", "host");
    for (const uid of ["alice", "mallory"]) {
      const db = dbOf(env, uid);
      await denied(getDocs(collection(db, "sharingInvites")));
      await denied(
        getDocs(
          query(
            collection(db, "sharingInvites"),
            where("hostUid", "==", "host"),
          ),
        ),
      );
      await denied(
        getDocs(
          query(
            collection(db, "sharingInvites"),
            where("roomId", "==", "room-a"),
          ),
        ),
      );
    }
    await denied(getDocs(collection(dbOf(env, "host"), "sharingInvites")));
  });

  it("rejects an invite from anyone but the host of that room", async () => {
    await seedRoom(env, { roomId: "room-b", host: "mallory" });
    for (const uid of ["alice", "mallory"]) {
      const db = dbOf(env, uid);
      await denied(setDoc(inviteRef(db, INVITE_B), inviteData("room-a", uid)));
      await denied(
        setDoc(inviteRef(db, INVITE_B), inviteData("room-a", "host")),
      );
    }
    await denied(
      setDoc(
        inviteRef(anonymousDb(env), INVITE_B),
        inviteData("room-a", "host"),
      ),
    );
  });

  it("rejects a malformed invite", async () => {
    const db = dbOf(env, "host");
    const invite = (over) => inviteData("room-a", "host", over);
    await denied(setDoc(inviteRef(db, "x".repeat(21)), invite()));
    await denied(setDoc(inviteRef(db, "x".repeat(65)), invite()));
    await denied(
      setDoc(inviteRef(db, INVITE_B), invite({ expiresAt: hoursFromNow(100) })),
    );
    await denied(
      setDoc(inviteRef(db, INVITE_B), invite({ expiresAt: hoursFromNow(-1) })),
    );
    await denied(
      setDoc(
        inviteRef(db, INVITE_B),
        invite({ createdAt: Timestamp.fromMillis(Date.now() - 60_000) }),
      ),
    );
    await denied(setDoc(inviteRef(db, INVITE_B), invite({ extra: 1 })));
    await denied(setDoc(inviteRef(db, INVITE_B), invite({ eventLabel: "" })));
    await denied(
      setDoc(inviteRef(db, INVITE_B), invite({ hostNickname: "x".repeat(21) })),
    );
    await denied(setDoc(inviteRef(db, INVITE_B), invite({ itemCount: 301 })));
    await denied(setDoc(inviteRef(db, INVITE_B), invite({ maxMembers: 6 })));
    await denied(
      setDoc(inviteRef(db, INVITE_B), invite({ roomId: "no-room" })),
    );
    await allowed(setDoc(inviteRef(db, "x".repeat(22)), invite()));
    await allowed(setDoc(inviteRef(db, "y".repeat(64)), invite()));
  });

  it("rejects an invite for a room that is not open", async () => {
    await seedRoom(env, { roomId: "room-i", status: "initializing" });
    await seedRoom(env, { roomId: "room-c", status: "closed" });
    await seedRoom(env, { roomId: "room-e", expired: true });
    const db = dbOf(env, "host");
    for (const roomId of ["room-i", "room-c", "room-e"]) {
      await denied(setDoc(inviteRef(db, INVITE_B), inviteData(roomId, "host")));
    }
  });

  it("never lets an invite be changed, and lets only its host delete it", async () => {
    await seedInvite(env, INVITE_A, "room-a", "host");
    await denied(
      updateDoc(inviteRef(dbOf(env, "host"), INVITE_A), {
        expiresAt: hoursFromNow(48),
      }),
    );
    await denied(
      setDoc(
        inviteRef(dbOf(env, "host"), INVITE_A),
        inviteData("room-a", "host"),
      ),
    );
    await denied(deleteDoc(inviteRef(dbOf(env, "alice"), INVITE_A)));
    await denied(deleteDoc(inviteRef(dbOf(env, "mallory"), INVITE_A)));
    await allowed(deleteDoc(inviteRef(dbOf(env, "host"), INVITE_A)));
  });
});

describe("joining (protocol 5.2, SHR-JOIN-005/006, SHR-ROOM-003)", () => {
  beforeEach(async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"], items: 2 });
    await seedInvite(env, INVITE_A, "room-a", "host");
  });

  it("accepts the proof, the member list, the member document and the room list in one batch", async () => {
    const db = dbOf(env, "bob");
    await denied(getDoc(roomRef(db, "room-a")));
    await allowed(joinRoom(db, "bob", "room-a", INVITE_A));
    const room = (await allowed(getDoc(roomRef(db, "room-a")))).data();
    assert.deepEqual(room.memberUids, ["host", "alice", "bob"]);
    await allowed(getDocs(collection(db, "sharingRooms/room-a/members")));
    await allowed(getDocs(collection(db, "sharingRooms/room-a/items")));
  });

  it("rejects a join that leaves out one of the four writes", async () => {
    const db = dbOf(env, "bob");
    await denied(joinRoom(db, "bob", "room-a", INVITE_A, { skipProof: true }));
    await denied(joinRoom(db, "bob", "room-a", INVITE_A, { skipMember: true }));
    await denied(joinRoom(db, "bob", "room-a", INVITE_A, { skipLists: true }));
    await denied(joinRoom(db, "bob", "room-a", INVITE_A, { joined: [] }));
    await denied(
      updateDoc(roomRef(db, "room-a"), {
        memberUids: arrayUnion("bob"),
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it("rejects a join without a valid invite for this room", async () => {
    await seedRoom(env, { roomId: "room-b", host: "host-b" });
    await seedInvite(env, INVITE_B, "room-b", "host-b");
    await seedInvite(env, "inv_expired_0123456789abc", "room-a", "host", {
      expiresAt: hoursFromNow(-1),
    });
    const db = dbOf(env, "bob");
    await denied(joinRoom(db, "bob", "room-a", "inv_unknown_0123456789abc"));
    await denied(joinRoom(db, "bob", "room-a", "inv_expired_0123456789abc"));
    await denied(joinRoom(db, "bob", "room-a", INVITE_B));
    await denied(joinRoom(anonymousDb(env), "bob", "room-a", INVITE_A));
  });

  it("rejects a join after the invite was revoked, and accepts the reissued one (SHR-JOIN-009)", async () => {
    const host = dbOf(env, "host");
    await allowed(deleteDoc(inviteRef(host, INVITE_A)));
    await allowed(
      setDoc(inviteRef(host, INVITE_B), inviteData("room-a", "host")),
    );
    await denied(joinRoom(dbOf(env, "bob"), "bob", "room-a", INVITE_A));
    await allowed(joinRoom(dbOf(env, "bob"), "bob", "room-a", INVITE_B));
  });

  it("rejects a join into a room that is not open and accepting", async () => {
    const rooms = [
      ["room-i", { status: "initializing" }],
      ["room-c", { status: "closed" }],
      ["room-e", { expired: true }],
      ["room-n", { room: { acceptingMembers: false } }],
    ];
    for (const [roomId, options] of rooms) {
      await seedRoom(env, { roomId, host: "host-x", ...options });
      const inviteId = `inv_for_${roomId}_0123456789abc`;
      await seedInvite(env, inviteId, roomId, "host-x");
      await denied(joinRoom(dbOf(env, "bob"), "bob", roomId, inviteId));
    }
  });

  it("rejects a join into a full room (SHR-JOIN-006)", async () => {
    await seedRoom(env, {
      roomId: "room-f",
      host: "host-f",
      members: ["m1"],
      maxMembers: 2,
    });
    await seedInvite(env, INVITE_B, "room-f", "host-f", { maxMembers: 2 });
    await denied(joinRoom(dbOf(env, "bob"), "bob", "room-f", INVITE_B));
    await seedRoom(env, {
      roomId: "room-5",
      host: "host-5",
      members: ["m1", "m2", "m3", "m4"],
    });
    await seedInvite(env, "inv_room5_0123456789abcdef", "room-5", "host-5");
    await denied(
      joinRoom(dbOf(env, "bob"), "bob", "room-5", "inv_room5_0123456789abcdef"),
    );
  });

  it("keeps the member limit when two accounts join at the same time", async () => {
    await seedRoom(env, {
      roomId: "room-f",
      host: "host-f",
      members: ["m1", "m2", "m3"],
    });
    await seedInvite(env, INVITE_B, "room-f", "host-f");
    const results = await Promise.allSettled([
      joinRoom(dbOf(env, "bob"), "bob", "room-f", INVITE_B),
      joinRoom(dbOf(env, "carol"), "carol", "room-f", INVITE_B),
    ]);
    const room = await readAsAdmin(env, (db) => roomRef(db, "room-f"));
    assert.equal(room.memberUids.length, 5);
    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
    const rejected = results.find((result) => result.status === "rejected");
    assert.equal(rejected.reason.code, "permission-denied");
  });

  it("rejects adding another account, or joining as the host", async () => {
    const db = dbOf(env, "bob");
    await denied(
      joinRoom(db, "bob", "room-a", INVITE_A, {
        memberUids: arrayUnion("bob", "ghost"),
      }),
    );
    await denied(
      joinRoom(db, "bob", "room-a", INVITE_A, {
        memberUids: arrayUnion("ghost"),
      }),
    );
    await denied(
      joinRoom(db, "bob", "room-a", INVITE_A, { member: { role: "host" } }),
    );
    await denied(
      joinRoom(db, "bob", "room-a", INVITE_A, {
        memberUids: ["bob", "host", "alice"],
      }),
    );
  });

  it("rejects a second join by a member", async () => {
    await denied(joinRoom(dbOf(env, "alice"), "alice", "room-a", INVITE_A));
  });

  it("rejects a member document that does not start with an empty list of added items (SHR-ADD-005)", async () => {
    const db = dbOf(env, "bob");
    for (const addedItemIds of [["item-0"], ["x"], null, "", 0, {}]) {
      await denied(
        joinRoom(db, "bob", "room-a", INVITE_A, { member: { addedItemIds } }),
      );
    }
    await denied(
      joinRoom(db, "bob", "room-a", INVITE_A, {
        memberWithout: "addedItemIds",
      }),
    );
    // The host's own document, at the creation of a room, as well.
    const carol = dbOf(env, "carol");
    await denied(
      createRoom(carol, "carol", "room-c", {
        member: { addedItemIds: ["item-0"] },
      }),
    );
    await denied(
      createRoom(carol, "carol", "room-c", { memberWithout: "addedItemIds" }),
    );
    await allowed(createRoom(carol, "carol", "room-c"));
    await allowed(joinRoom(db, "bob", "room-a", INVITE_A));
    const stored = await readAsAdmin(env, (admin) =>
      memberRef(admin, "room-a", "bob"),
    );
    assert.deepEqual(stored.addedItemIds, []);
  });
});

describe("join proofs (protocol 3.4)", () => {
  beforeEach(async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice", "bob"] });
    await seedInvite(env, INVITE_A, "room-a", "host");
  });

  it("is readable by its owner only, so members do not learn the invite", async () => {
    await allowed(getDoc(proofRef(dbOf(env, "alice"), "room-a", "alice")));
    await denied(getDoc(proofRef(dbOf(env, "bob"), "room-a", "alice")));
    await denied(getDoc(proofRef(dbOf(env, "host"), "room-a", "alice")));
    await denied(getDoc(proofRef(dbOf(env, "mallory"), "room-a", "alice")));
    await denied(
      getDocs(collection(dbOf(env, "host"), "sharingRooms/room-a/joinProofs")),
    );
    await denied(
      getDocs(collection(dbOf(env, "alice"), "sharingRooms/room-a/joinProofs")),
    );
  });

  it("cannot be created outside a join, changed, or written for someone else", async () => {
    const proof = { inviteId: INVITE_A, createdAt: serverTimestamp() };
    await denied(
      setDoc(proofRef(dbOf(env, "mallory"), "room-a", "mallory"), proof),
    );
    await denied(
      setDoc(proofRef(dbOf(env, "mallory"), "no-room", "mallory"), proof),
    );
    await denied(
      setDoc(proofRef(dbOf(env, "alice"), "room-a", "alice"), proof),
    );
    await denied(
      updateDoc(proofRef(dbOf(env, "alice"), "room-a", "alice"), {
        inviteId: INVITE_B,
      }),
    );
    await denied(setDoc(proofRef(dbOf(env, "host"), "room-a", "carol"), proof));
  });

  it("rejects a malformed proof in a join", async () => {
    const attempt = (proof) => {
      const db = dbOf(env, "carol");
      const batch = writeBatch(db);
      batch.set(proofRef(db, "room-a", "carol"), proof);
      batch.update(roomRef(db, "room-a"), {
        memberUids: arrayUnion("carol"),
        updatedAt: serverTimestamp(),
      });
      batch.set(memberRef(db, "room-a", "carol"), memberData("member"));
      batch.set(userRef(db, "carol"), userLists([], ["room-a"]));
      return batch.commit();
    };
    await denied(attempt({ inviteId: INVITE_A }));
    await denied(
      attempt({ inviteId: INVITE_A, createdAt: serverTimestamp(), note: "x" }),
    );
    await denied(
      attempt({
        inviteId: INVITE_A,
        createdAt: Timestamp.fromMillis(Date.now() - 60_000),
      }),
    );
    await allowed(
      attempt({ inviteId: INVITE_A, createdAt: serverTimestamp() }),
    );
  });
});

describe("member documents (protocol 3.3, SHR-SEC-012)", () => {
  beforeEach(async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice", "bob"] });
  });

  const seen = () => ({ lastSeenAt: serverTimestamp() });

  it("lets a member update the own nickname, color and last-seen time", async () => {
    const own = memberRef(dbOf(env, "alice"), "room-a", "alice");
    await allowed(updateDoc(own, seen()));
    await allowed(
      updateDoc(own, { nickname: "あ".repeat(20), color: "c5", ...seen() }),
    );
    await allowed(
      updateDoc(memberRef(dbOf(env, "host"), "room-a", "host"), {
        nickname: "host name",
        ...seen(),
      }),
    );
    // None of these touches the list of the items the member added.
    await seedAddedItemIds(env, "room-a", "alice", ["added-1", "added-2"]);
    await allowed(
      updateDoc(own, { nickname: "again", color: "c2", ...seen() }),
    );
    await allowed(
      updateDoc(own, { addedItemIds: ["added-1", "added-2"], ...seen() }),
    );
    const stored = await readAsAdmin(env, (db) =>
      memberRef(db, "room-a", "alice"),
    );
    assert.deepEqual(stored.addedItemIds, ["added-1", "added-2"]);
  });

  it("rejects a changed role or join time, and a client time", async () => {
    const own = memberRef(dbOf(env, "alice"), "room-a", "alice");
    await denied(updateDoc(own, { role: "host", ...seen() }));
    await denied(updateDoc(own, { joinedAt: serverTimestamp(), ...seen() }));
    await denied(
      updateDoc(own, { lastSeenAt: Timestamp.fromMillis(Date.now() - 60_000) }),
    );
    await denied(updateDoc(own, { nickname: "new name" }));
  });

  it("rejects fields that could carry Google account details, and out-of-range values", async () => {
    const own = memberRef(dbOf(env, "alice"), "room-a", "alice");
    for (const field of ["email", "displayName", "photoURL", "name"]) {
      await denied(updateDoc(own, { [field]: "value", ...seen() }));
    }
    await denied(updateDoc(own, { nickname: "", ...seen() }));
    await denied(updateDoc(own, { nickname: "x".repeat(21), ...seen() }));
    await denied(updateDoc(own, { nickname: 5, ...seen() }));
    await denied(updateDoc(own, { color: "#ff0000", ...seen() }));
  });

  it("rejects writing another member's document", async () => {
    const other = memberRef(dbOf(env, "alice"), "room-a", "bob");
    await denied(updateDoc(other, { nickname: "x", ...seen() }));
    await denied(setDoc(other, memberData("member")));
    await denied(
      updateDoc(memberRef(dbOf(env, "host"), "room-a", "bob"), {
        nickname: "x",
        ...seen(),
      }),
    );
  });

  it("rejects a member document for an account that is not in the room", async () => {
    const db = dbOf(env, "mallory");
    await denied(
      setDoc(memberRef(db, "room-a", "mallory"), memberData("member")),
    );
    await denied(
      setDoc(memberRef(db, "room-a", "mallory"), memberData("host")),
    );
    await denied(getDoc(memberRef(db, "room-a", "alice")));
    await denied(getDocs(collection(db, "sharingRooms/room-a/members")));
    await denied(
      getDocs(collection(anonymousDb(env), "sharingRooms/room-a/members")),
    );
  });

  it("lets members read the member list while the room is open, and only the host afterwards", async () => {
    await allowed(
      getDocs(collection(dbOf(env, "alice"), "sharingRooms/room-a/members")),
    );
    for (const [roomId, options] of [
      ["room-c", { status: "closed" }],
      ["room-e", { expired: true }],
    ]) {
      await seedRoom(env, { roomId, members: ["alice"], ...options });
      const path = `sharingRooms/${roomId}/members`;
      await denied(getDocs(collection(dbOf(env, "alice"), path)));
      await denied(
        updateDoc(memberRef(dbOf(env, "alice"), roomId, "alice"), seen()),
      );
      await allowed(getDocs(collection(dbOf(env, "host"), path)));
    }
  });
});

// sharing-fs-v3: the items a member added, as a list that only grows, one ID at a time.
describe("the list of the items a member added (protocol 3.3, SHR-ADD-005, SHR-DEC-045)", () => {
  beforeEach(async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice", "bob"] });
    await seedAddedItemIds(env, "room-a", "alice", ["added-1", "added-2"]);
  });

  const seen = () => ({ lastSeenAt: serverTimestamp() });
  const own = (uid = "alice") => memberRef(dbOf(env, uid), "room-a", uid);
  const listOf = async (uid) =>
    (await readAsAdmin(env, (db) => memberRef(db, "room-a", uid))).addedItemIds;

  it("takes one new ID at its end", async () => {
    await allowed(
      updateDoc(own(), {
        addedItemIds: ["added-1", "added-2", "added-3"],
        ...seen(),
      }),
    );
    await allowed(
      updateDoc(own(), { addedItemIds: arrayUnion("added-4"), ...seen() }),
    );
    assert.deepEqual(await listOf("alice"), [
      "added-1",
      "added-2",
      "added-3",
      "added-4",
    ]);
  });

  it("rejects an update that takes an ID out, swaps one, or reorders the list", async () => {
    const shrunk = [
      [],
      ["added-1"],
      ["added-2"],
      ["added-1", "added-9"],
      ["added-9", "added-2"],
      ["added-2", "added-1"],
      // One out and one in: the length grows by one, the old IDs do not all stay.
      ["added-1", "added-8", "added-9"],
      ["added-9", "added-1", "added-2"],
      ["added-1", "added-9", "added-2"],
    ];
    for (const addedItemIds of shrunk) {
      await denied(updateDoc(own(), { addedItemIds, ...seen() }));
    }
    await denied(
      updateDoc(own(), { addedItemIds: arrayRemove("added-1"), ...seen() }),
    );
    await denied(updateDoc(own(), { addedItemIds: deleteField(), ...seen() }));
    assert.deepEqual(await listOf("alice"), ["added-1", "added-2"]);
  });

  it("rejects two new IDs in one update, an ID twice, and an ID that is not text", async () => {
    const rejected = [
      ["added-1", "added-2", "added-3", "added-4"],
      ["added-1", "added-2", "added-1"],
      ["added-1", "added-2", "added-2"],
      ["added-1", "added-2", ""],
      ["added-1", "added-2", 3],
      ["added-1", "added-2", null],
      ["added-1", "added-2", { id: "added-3" }],
      ["added-1", "added-2", "x".repeat(1501)],
    ];
    for (const addedItemIds of rejected) {
      await denied(updateDoc(own(), { addedItemIds, ...seen() }));
    }
    await denied(
      updateDoc(own(), {
        addedItemIds: arrayUnion("added-3", "added-4"),
        ...seen(),
      }),
    );
    for (const addedItemIds of ["added-3", 3, null, { 0: "added-1" }]) {
      await denied(updateDoc(own(), { addedItemIds, ...seen() }));
    }
    await allowed(
      updateDoc(own(), {
        addedItemIds: ["added-1", "added-2", "x".repeat(1500)],
        ...seen(),
      }),
    );
  });

  it("holds 50 IDs and rejects the 51st", async () => {
    const ids = Array.from({ length: 49 }, (_, index) => `added-${index}`);
    await seedAddedItemIds(env, "room-a", "alice", ids);
    await allowed(
      updateDoc(own(), { addedItemIds: [...ids, "added-49"], ...seen() }),
    );
    assert.equal((await listOf("alice")).length, 50);
    await denied(
      updateDoc(own(), { addedItemIds: arrayUnion("added-50"), ...seen() }),
    );
    // Full, and still a member document like any other.
    await allowed(updateDoc(own(), { nickname: "full", ...seen() }));
  });

  it("rejects a change of the list without the last-seen time of the server", async () => {
    await denied(updateDoc(own(), { addedItemIds: arrayUnion("added-3") }));
    await denied(
      updateDoc(own(), {
        addedItemIds: arrayUnion("added-3"),
        lastSeenAt: Timestamp.fromMillis(Date.now() - 60_000),
      }),
    );
  });

  it("rejects writing another member's list, by a member or by the host", async () => {
    for (const uid of ["bob", "host", "mallory"]) {
      const other = memberRef(dbOf(env, uid), "room-a", "alice");
      await denied(
        updateDoc(other, { addedItemIds: arrayUnion("added-3"), ...seen() }),
      );
      await denied(updateDoc(other, { addedItemIds: [], ...seen() }));
      await denied(
        updateDoc(other, { addedItemIds: ["added-1", "added-2"], ...seen() }),
      );
    }
    await denied(
      updateDoc(memberRef(anonymousDb(env), "room-a", "alice"), {
        addedItemIds: arrayUnion("added-3"),
        ...seen(),
      }),
    );
    assert.deepEqual(await listOf("alice"), ["added-1", "added-2"]);
  });

  it("starts empty again after the member left and joined again (SHR-DEC-045)", async () => {
    await seedInvite(env, INVITE_A, "room-a", "host");
    await allowed(leaveRoom(dbOf(env, "alice"), "alice", "room-a"));
    await denied(
      joinRoom(dbOf(env, "alice"), "alice", "room-a", INVITE_A, {
        member: { addedItemIds: ["added-1", "added-2"] },
      }),
    );
    await allowed(joinRoom(dbOf(env, "alice"), "alice", "room-a", INVITE_A));
    assert.deepEqual(await listOf("alice"), []);
  });

  it("rejects a change of the list after the room ended", async () => {
    for (const [roomId, options] of [
      ["room-c", { status: "closed" }],
      ["room-e", { expired: true }],
    ]) {
      await seedRoom(env, { roomId, members: ["alice"], ...options });
      await denied(
        updateDoc(memberRef(dbOf(env, "alice"), roomId, "alice"), {
          addedItemIds: arrayUnion("added-3"),
          ...seen(),
        }),
      );
    }
  });

  // sharing-fs-v2 以前の member の文書には、この一覧が無い。v3 の rules では、更新できない。
  it("takes no update of a member document of the version before, which has no list", async () => {
    await asAdmin(env, (db) =>
      updateDoc(memberRef(db, "room-a", "bob"), {
        addedItemIds: deleteField(),
      }),
    );
    await denied(updateDoc(own("bob"), seen()));
    await denied(updateDoc(own("bob"), { nickname: "new name", ...seen() }));
    await denied(updateDoc(own("bob"), { addedItemIds: [], ...seen() }));
    await denied(
      updateDoc(own("bob"), { addedItemIds: arrayUnion("added-1"), ...seen() }),
    );
  });
});

describe("leaving and removal (protocol 5.7, SHR-LIFE-002/003/009)", () => {
  beforeEach(async () => {
    await seedRoom(env, {
      roomId: "room-a",
      members: ["alice", "bob"],
      items: 2,
    });
    await seedInvite(env, INVITE_A, "room-a", "host");
  });

  const cannotUseRoom = async (uid) => {
    const db = dbOf(env, uid);
    await denied(getDoc(roomRef(db, "room-a")));
    await denied(getDocs(collection(db, "sharingRooms/room-a/items")));
    await denied(getDoc(itemRef(db, "room-a", "item-0")));
    await denied(getDocs(collection(db, "sharingRooms/room-a/members")));
    await denied(
      updateDoc(
        itemRef(db, "room-a", "item-0"),
        purchasePatch(uid, 2, "op-after-leave-1"),
      ),
    );
  };

  it("lets a member leave in one batch, after which the room is closed to that account", async () => {
    await allowed(leaveRoom(dbOf(env, "bob"), "bob", "room-a"));
    const room = await readAsAdmin(env, (db) => roomRef(db, "room-a"));
    assert.deepEqual(room.memberUids, ["host", "alice"]);
    await cannotUseRoom("bob");
  });

  it("rejects a leave that keeps the member document or the proof", async () => {
    const db = dbOf(env, "bob");
    await denied(leaveRoom(db, "bob", "room-a", { keepMember: true }));
    await denied(leaveRoom(db, "bob", "room-a", { keepProof: true }));
    await denied(deleteDoc(memberRef(db, "room-a", "bob")));
  });

  it("rejects the host leaving, and a member removing someone else", async () => {
    await denied(
      leaveRoom(dbOf(env, "host"), "host", "room-a", {
        hosted: [],
        joined: [],
      }),
    );
    await denied(
      updateDoc(roomRef(dbOf(env, "alice"), "room-a"), {
        memberUids: arrayRemove("bob"),
        updatedAt: serverTimestamp(),
      }),
    );
    await denied(removeMember(dbOf(env, "alice"), "room-a", "bob"));
    await denied(deleteDoc(memberRef(dbOf(env, "alice"), "room-a", "bob")));
    await denied(deleteDoc(proofRef(dbOf(env, "alice"), "room-a", "bob")));
  });

  it("lets the host remove a member in one batch, which ends that member's access", async () => {
    await allowed(removeMember(dbOf(env, "host"), "room-a", "bob"));
    await cannotUseRoom("bob");
    // The removed member tidies the own list afterwards.
    await allowed(setDoc(userRef(dbOf(env, "bob"), "bob"), userLists([], [])));
  });

  it("rejects a removal that keeps the member document or the proof", async () => {
    const db = dbOf(env, "host");
    await denied(removeMember(db, "room-a", "bob", { keepMember: true }));
    await denied(removeMember(db, "room-a", "bob", { keepProof: true }));
    await denied(deleteDoc(memberRef(db, "room-a", "bob")));
  });

  it("lets a member who left or was removed join again with a valid invite", async () => {
    await allowed(leaveRoom(dbOf(env, "bob"), "bob", "room-a"));
    await allowed(joinRoom(dbOf(env, "bob"), "bob", "room-a", INVITE_A));
    await allowed(removeMember(dbOf(env, "host"), "room-a", "alice"));
    await allowed(joinRoom(dbOf(env, "alice"), "alice", "room-a", INVITE_A));
  });

  it("lets the host delete member documents and proofs after the room closed", async () => {
    await seedRoom(env, {
      roomId: "room-c",
      members: ["alice"],
      status: "closed",
    });
    const db = dbOf(env, "host");
    await allowed(deleteDoc(memberRef(db, "room-c", "alice")));
    await allowed(deleteDoc(proofRef(db, "room-c", "alice")));
    await allowed(deleteDoc(memberRef(db, "room-c", "host")));
    await denied(deleteDoc(memberRef(dbOf(env, "bob"), "room-a", "alice")));
  });
});

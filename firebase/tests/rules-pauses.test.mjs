// Rules tests: pause marks (`sharing-fs-v4`) — who sets one and on whom, the
// days, no rewriting, who takes one off, tidying up, and access after a room
// ended.
// Protocol 3.14, 4.6, 5.12 and the negative tests of 6.2.
// Requirements: SHR-TAKE-001/024/025, SHR-DEC-166/167/169/203,
// SHR-SEC-003/005/006.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  Timestamp,
  updateDoc,
} from "firebase/firestore";
import {
  allowed,
  anonymousDb,
  closeRoom,
  dbOf,
  denied,
  leaveRoom,
  pauseData,
  pauseId,
  pauseRef,
  readAsAdmin,
  removeMember,
  seedPause,
  seedRoom,
  seedRoute,
  setRuntime,
  startEnvironment,
  without,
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
  await seedRoom(env, {
    roomId: "room-a",
    members: ["alice", "bob", "carol"],
    items: 3,
    layoutDays: ["1日目", "2日目"],
  });
});

const R = "room-a";
const DAY = "1日目";
/** The pause mark of `memberUid` for the day, as `uid` addresses it. */
const ref = (uid, memberUid, dayKey = DAY, roomId = R) =>
  pauseRef(dbOf(env, uid), roomId, memberUid, dayKey);
const refById = (uid, id, roomId = R) =>
  doc(dbOf(env, uid), "sharingRooms", roomId, "pauses", id);
const storedPause = (memberUid, dayKey = DAY, roomId = R) =>
  readAsAdmin(env, (db) => pauseRef(db, roomId, memberUid, dayKey));
const pausesOf = (db, roomId = R) =>
  collection(db, `sharingRooms/${roomId}/pauses`);

describe("setting a mark (protocol 3.14, SHR-TAKE-001)", () => {
  it("lets a member mark another member, oneself and the host", async () => {
    await allowed(setDoc(ref("bob", "alice"), pauseData("bob", "alice")));
    await allowed(setDoc(ref("carol", "carol"), pauseData("carol", "carol")));
    await allowed(setDoc(ref("alice", "host"), pauseData("alice", "host")));
    await allowed(setDoc(ref("host", "bob"), pauseData("host", "bob")));
    const mark = await storedPause("alice");
    assert.equal(mark.memberUid, "alice");
    assert.equal(mark.setByUid, "bob");
    assert.equal(mark.dayKey, DAY);
    assert.ok(mark.createdAt instanceof Timestamp);
  });

  it("keeps the marks of each day apart (SHR-DEC-169)", async () => {
    await allowed(setDoc(ref("bob", "alice"), pauseData("bob", "alice")));
    await allowed(
      setDoc(ref("bob", "alice", "2日目"), pauseData("bob", "alice", "2日目")),
    );
    assert.notEqual(pauseId("alice", DAY), pauseId("alice", "2日目"));
    await allowed(deleteDoc(ref("bob", "alice")));
    assert.equal(await storedPause("alice"), undefined);
    assert.equal((await storedPause("alice", "2日目")).dayKey, "2日目");
  });

  it("rejects a mark whose ID is not the member and the day", async () => {
    const mark = pauseData("bob", "alice");
    for (const id of [
      pauseId("bob", DAY),
      pauseId("alice", "2日目"),
      `alice_${DAY}`,
      `alice-${pauseId("", DAY).slice(1)}`,
      pauseId("alice", DAY).toUpperCase(),
      `${pauseId("alice", DAY)}_`,
      "alice_",
      "anything",
    ]) {
      await denied(setDoc(refById("bob", id), mark));
    }
    await denied(
      setDoc(refById("bob", pauseId("", DAY)), pauseData("bob", "")),
    );
  });

  it("rejects a mark in someone else's name, and a time that is not the server's (SHR-SEC-003)", async () => {
    await denied(setDoc(ref("bob", "alice"), pauseData("carol", "alice")));
    await denied(setDoc(ref("bob", "alice"), pauseData("alice", "alice")));
    await denied(
      setDoc(
        ref("bob", "alice"),
        pauseData("bob", "alice", DAY, {
          createdAt: Timestamp.fromMillis(Date.now() - 60_000),
        }),
      ),
    );
  });

  it("rejects unknown and missing fields, and values of the wrong type", async () => {
    const mark = pauseData("bob", "alice");
    await denied(setDoc(ref("bob", "alice"), { ...mark, note: "sick" }));
    await denied(setDoc(ref("bob", "alice"), { ...mark, updatedAt: null }));
    for (const key of ["memberUid", "dayKey", "setByUid", "createdAt"])
      await denied(setDoc(ref("bob", "alice"), without(mark, key)));
    await denied(setDoc(ref("bob", "alice"), { ...mark, memberUid: 1 }));
    await denied(setDoc(ref("bob", "alice"), { ...mark, dayKey: null }));
  });

  it("rejects a mark on someone who is not in the room", async () => {
    await seedRoom(env, {
      roomId: "room-b",
      host: "host-b",
      members: ["mallory"],
      layoutDays: [DAY],
    });
    await denied(setDoc(ref("bob", "mallory"), pauseData("bob", "mallory")));
    await denied(setDoc(ref("bob", "nobody"), pauseData("bob", "nobody")));
    // Someone who left is no longer in the room.
    await allowed(leaveRoom(dbOf(env, "carol"), "carol", R));
    await denied(setDoc(ref("bob", "carol"), pauseData("bob", "carol")));
  });

  it("rejects a day that the host's layout does not have", async () => {
    await denied(
      setDoc(ref("bob", "alice", "3日目"), pauseData("bob", "alice", "3日目")),
    );
    const long = "d".repeat(41);
    await denied(
      setDoc(ref("bob", "alice", long), pauseData("bob", "alice", long)),
    );
    await denied(
      setDoc(ref("bob", "alice", ""), pauseData("bob", "alice", "")),
    );
  });

  it("never rewrites a mark", async () => {
    await seedPause(env, R, "bob", "alice");
    const before = await storedPause("alice");
    await denied(setDoc(ref("carol", "alice"), pauseData("carol", "alice")));
    await denied(setDoc(ref("bob", "alice"), pauseData("bob", "alice")));
    await denied(updateDoc(ref("bob", "alice"), { setByUid: "bob" }));
    await denied(updateDoc(ref("alice", "alice"), { dayKey: "2日目" }));
    const after = await storedPause("alice");
    assert.equal(after.setByUid, "bob");
    assert.equal(after.createdAt.toMillis(), before.createdAt.toMillis());
  });
});

describe("taking a mark off (SHR-DEC-167)", () => {
  beforeEach(async () => {
    await seedPause(env, R, "bob", "alice");
  });

  it("lets any member take it off: whoever set it, the marked member, another member, the host", async () => {
    for (const uid of ["bob", "alice", "carol", "host"]) {
      await allowed(deleteDoc(ref(uid, "alice")));
      assert.equal(await storedPause("alice"), undefined);
      await seedPause(env, R, "bob", "alice");
    }
  });

  it("lets a mark be set again after it was taken off", async () => {
    await allowed(deleteDoc(ref("carol", "alice")));
    await allowed(setDoc(ref("carol", "alice"), pauseData("carol", "alice")));
    assert.equal((await storedPause("alice")).setByUid, "carol");
  });

  it("rejects those who are not in the room", async () => {
    await seedRoom(env, {
      roomId: "room-b",
      host: "host-b",
      members: ["mallory"],
      layoutDays: [DAY],
    });
    await denied(deleteDoc(ref("mallory", "alice")));
    await denied(deleteDoc(ref("host-b", "alice")));
    await denied(deleteDoc(pauseRef(anonymousDb(env), R, "alice")));
    assert.equal((await storedPause("alice")).setByUid, "bob");
  });
});

describe("reading the marks (SHR-SEC-005/006)", () => {
  beforeEach(async () => {
    await seedPause(env, R, "bob", "alice");
    await seedPause(env, R, "alice", "host", "2日目");
  });

  it("lets every active member read all the marks", async () => {
    for (const uid of ["host", "alice", "bob", "carol"]) {
      const snapshot = await allowed(getDocs(pausesOf(dbOf(env, uid))));
      assert.equal(snapshot.size, 2);
      await allowed(getDoc(ref(uid, "alice")));
    }
  });

  it("rejects the signed-out, members of another room and those who left", async () => {
    await seedRoom(env, {
      roomId: "room-b",
      host: "host-b",
      members: ["mallory"],
      layoutDays: [DAY],
    });
    await denied(getDocs(pausesOf(anonymousDb(env))));
    await denied(getDocs(pausesOf(dbOf(env, "mallory"))));
    await denied(getDoc(ref("mallory", "alice")));
    await allowed(leaveRoom(dbOf(env, "carol"), "carol", R));
    await denied(getDocs(pausesOf(dbOf(env, "carol"))));
    await denied(getDoc(ref("carol", "alice")));
  });
});

describe("leaving, removal and the end of the room (protocol 5.12, SHR-TAKE-024)", () => {
  it("takes the leaving member's own marks in the same write, and keeps the marks they set (SHR-DEC-203)", async () => {
    await seedPause(env, R, "bob", "alice");
    await seedPause(env, R, "bob", "alice", "2日目");
    await seedPause(env, R, "alice", "carol");
    await seedRoute(env, R, "alice", DAY);
    await allowed(
      leaveRoom(dbOf(env, "alice"), "alice", R, {
        routeDayKeys: [DAY],
        pauses: [
          ["alice", DAY],
          ["alice", "2日目"],
        ],
      }),
    );
    assert.equal(await storedPause("alice"), undefined);
    assert.equal(await storedPause("alice", "2日目"), undefined);
    assert.equal((await storedPause("carol")).setByUid, "alice");
    // Once out, they take nothing off and set nothing.
    await denied(deleteDoc(ref("alice", "carol")));
    await denied(setDoc(ref("alice", "bob"), pauseData("alice", "bob")));
    // Those who stay take off the mark that the one who left had set.
    await allowed(deleteDoc(ref("bob", "carol")));
  });

  it("lets the host take the marks of a member they remove, in the same write", async () => {
    await seedPause(env, R, "bob", "alice");
    await allowed(
      removeMember(dbOf(env, "host"), R, "alice", { pauses: [["alice", DAY]] }),
    );
    assert.equal(await storedPause("alice"), undefined);
  });

  it("takes no mark in a room that is closed or expired, and lets the host tidy up", async () => {
    await seedPause(env, R, "bob", "alice");
    await allowed(closeRoom(dbOf(env, "host"), R));
    await denied(setDoc(ref("bob", "carol"), pauseData("bob", "carol")));
    await denied(getDoc(ref("bob", "alice")));
    await allowed(getDocs(pausesOf(dbOf(env, "host"))));
    await allowed(deleteDoc(ref("host", "alice")));

    await seedRoom(env, {
      roomId: "room-late",
      members: ["alice", "bob"],
      expired: true,
      layoutDays: [DAY],
    });
    await denied(
      setDoc(ref("bob", "alice", DAY, "room-late"), pauseData("bob", "alice")),
    );
  });

  it("takes no mark while a room is being set up", async () => {
    await seedRoom(env, {
      roomId: "room-new",
      status: "initializing",
      layoutDays: [DAY],
    });
    await denied(
      setDoc(ref("host", "host", DAY, "room-new"), pauseData("host", "host")),
    );
  });
});

describe("the server gate (protocol 3.1)", () => {
  it("takes no new mark while business writes are off or the room's version is not accepted", async () => {
    await seedPause(env, R, "bob", "alice");
    await setRuntime(env, { writesEnabled: false });
    await denied(setDoc(ref("bob", "carol"), pauseData("bob", "carol")));
    // Taking a mark off is tidying up: it does not wait for the gate.
    await allowed(deleteDoc(ref("carol", "alice")));
    await setRuntime(env, { protocolVersions: ["sharing-fs-v3"] });
    await denied(setDoc(ref("bob", "carol"), pauseData("bob", "carol")));
    await setRuntime(env);
    await allowed(setDoc(ref("bob", "carol"), pauseData("bob", "carol")));
  });
});

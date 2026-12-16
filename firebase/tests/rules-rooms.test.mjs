// Rules tests: the server gate, room creation, room state, per-account room lists.
// Protocol 3.1, 3.2, 3.7, 4.1 and the negative tests of 6.2.
// Requirements: SHR-FLG-003, SHR-ROOM-003/004/005, SHR-LIFE-003/004/011,
// SHR-SEC-003/004/006/007, SHR-NFR-004.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  arrayRemove,
  arrayUnion,
} from "firebase/firestore";
import {
  allowed,
  anonymousDb,
  closeRoom,
  createRoom,
  dbOf,
  denied,
  hoursFromNow,
  itemData,
  itemRef,
  joinRoom,
  INVITE_A,
  openRoom,
  purchasePatch,
  readAsAdmin,
  roomData,
  roomRef,
  seedInvite,
  seedRoom,
  setRuntime,
  startEnvironment,
  userLists,
  userRef,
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
});

describe("sharingConfig/runtime: the server gate (SHR-FLG-003)", () => {
  it("is readable by a signed-in user only, one document at a time", async () => {
    await allowed(getDoc(doc(dbOf(env, "alice"), "sharingConfig/runtime")));
    await denied(getDoc(doc(anonymousDb(env), "sharingConfig/runtime")));
    await denied(getDocs(collection(dbOf(env, "alice"), "sharingConfig")));
  });

  it("cannot be written by any client", async () => {
    const db = dbOf(env, "host");
    const runtime = doc(db, "sharingConfig/runtime");
    await denied(setDoc(runtime, { createEnabled: true }));
    await denied(updateDoc(runtime, { writesEnabled: true }));
    await denied(deleteDoc(runtime));
    await denied(setDoc(doc(db, "sharingConfig/other"), { a: 1 }));
  });

  it("rejects creation, joining and business writes while each gate is closed", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"], items: 1 });
    await seedInvite(env, INVITE_A, "room-a", "host");

    await setRuntime(env, { createEnabled: false });
    await denied(createRoom(dbOf(env, "carol"), "carol", "room-c"));
    await allowed(joinRoom(dbOf(env, "bob"), "bob", "room-a", INVITE_A));

    await setRuntime(env, { joinEnabled: false });
    await denied(joinRoom(dbOf(env, "dave"), "dave", "room-a", INVITE_A));
    await allowed(createRoom(dbOf(env, "carol"), "carol", "room-c"));

    await setRuntime(env, { writesEnabled: false });
    const item = itemRef(dbOf(env, "alice"), "room-a", "item-0");
    await denied(updateDoc(item, purchasePatch("alice", 2, "op-gate-0001")));
    await denied(
      setDoc(
        itemRef(dbOf(env, "host"), "room-a", "item-new"),
        itemData("host", 9),
      ),
    );
    // Reading, leaving and closing still work, so a device can fall back.
    await allowed(getDoc(item));
    await allowed(closeRoom(dbOf(env, "host"), "room-a"));
  });

  it("rejects everything gated when the runtime document is missing or all gates are off", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"], items: 1 });
    await seedInvite(env, INVITE_A, "room-a", "host");
    const attempts = async () => {
      await denied(createRoom(dbOf(env, "carol"), "carol", "room-c"));
      await denied(joinRoom(dbOf(env, "bob"), "bob", "room-a", INVITE_A));
      await denied(
        updateDoc(
          itemRef(dbOf(env, "alice"), "room-a", "item-0"),
          purchasePatch("alice", 2, "op-gate-0002"),
        ),
      );
    };
    await setRuntime(env, {
      createEnabled: false,
      joinEnabled: false,
      writesEnabled: false,
    });
    await attempts();
    await env.withSecurityRulesDisabled((context) =>
      deleteDoc(doc(context.firestore(), "sharingConfig/runtime")),
    );
    await attempts();
  });

  it("stops rooms of a protocol version that is no longer accepted (SHR-NFR-004)", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"], items: 1 });
    await seedInvite(env, INVITE_A, "room-a", "host");
    await setRuntime(env, { protocolVersions: ["sharing-fs-v2"] });
    await denied(
      updateDoc(
        itemRef(dbOf(env, "alice"), "room-a", "item-0"),
        purchasePatch("alice", 2, "op-proto-0001"),
      ),
    );
    await denied(joinRoom(dbOf(env, "bob"), "bob", "room-a", INVITE_A));
    await denied(createRoom(dbOf(env, "carol"), "carol", "room-c"));
    await allowed(closeRoom(dbOf(env, "host"), "room-a"));
  });
});

describe("room creation (SHR-ROOM-004, SHR-SEC-003)", () => {
  it("accepts the room, the host's member document and the room lists in one batch", async () => {
    const db = dbOf(env, "host");
    await allowed(createRoom(db, "host", "room-a"));
    await allowed(getDoc(roomRef(db, "room-a")));
    const room = await readAsAdmin(env, (admin) => roomRef(admin, "room-a"));
    assert.equal(room.status, "initializing");
    assert.deepEqual(room.memberUids, ["host"]);
  });

  it("rejects an unauthenticated creation", async () => {
    await denied(createRoom(anonymousDb(env), "host", "room-a"));
  });

  const rejected = [
    ["another account as host", { hostUid: "alice" }],
    ["a second member", { memberUids: ["host", "alice"] }],
    ["another account as the only member", { memberUids: ["alice"] }],
    ["a status other than initializing", { status: "open" }],
    ["a closed status", { status: "closed", closedAt: serverTimestamp() }],
    ["an item count before the upload", { itemCount: 1 }],
    ["maps before any map is uploaded", { mapIds: ["map-1"] }],
    [
      "an expiry more than 7 days ahead",
      { expiresAt: hoursFromNow(7 * 24 + 1) },
    ],
    ["an expiry in the past", { expiresAt: hoursFromNow(-1) }],
    [
      "a client time as createdAt",
      { createdAt: Timestamp.fromMillis(Date.now() - 60_000) },
    ],
    [
      "a client time as updatedAt",
      { updatedAt: Timestamp.fromMillis(Date.now() - 60_000) },
    ],
    ["a closedAt on a new room", { closedAt: serverTimestamp() }],
    ["an unknown field", { extra: 1 }],
    ["more than 5 members allowed", { maxMembers: 6 }],
    ["fewer than 2 members allowed", { maxMembers: 1 }],
    ["an empty event label", { eventLabel: "" }],
    ["an event label of 101 characters", { eventLabel: "x".repeat(101) }],
    [
      "a protocol version the server does not accept",
      { protocolVersion: "other" },
    ],
    ["a non-boolean acceptingMembers", { acceptingMembers: "yes" }],
  ];
  for (const [name, room] of rejected) {
    it(`rejects a room with ${name}`, async () => {
      await denied(createRoom(dbOf(env, "host"), "host", "room-a", { room }));
    });
  }

  it("accepts the limits themselves", async () => {
    await allowed(
      createRoom(dbOf(env, "host"), "host", "room-a", {
        room: {
          eventLabel: "x".repeat(100),
          maxMembers: 2,
          expiresAt: hoursFromNow(7 * 24 - 1),
        },
      }),
    );
  });

  it("rejects a room that lacks a required field", async () => {
    const db = dbOf(env, "host");
    for (const data of [
      without(roomData("host"), "mapIds"),
      without(roomData("host"), "closedAt"),
    ]) {
      await denied(setDoc(roomRef(db, "room-a"), data));
    }
  });

  it("rejects a room without the host's member document or the room lists", async () => {
    const db = dbOf(env, "host");
    await denied(createRoom(db, "host", "room-a", { skipMember: true }));
    await denied(createRoom(db, "host", "room-b", { skipLists: true }));
    await denied(
      createRoom(db, "host", "room-c", { hosted: [], joined: ["room-c"] }),
    );
    await denied(setDoc(roomRef(db, "room-d"), roomData("host")));
  });

  it("limits an account to 2 hosted rooms and 5 rooms in all (SHR-DEC-017)", async () => {
    const db = dbOf(env, "host");
    await allowed(createRoom(db, "host", "room-1"));
    await allowed(
      createRoom(db, "host", "room-2", {
        hosted: ["room-1", "room-2"],
        joined: ["room-1", "room-2"],
      }),
    );
    await denied(
      createRoom(db, "host", "room-3", {
        hosted: ["room-1", "room-2", "room-3"],
        joined: ["room-1", "room-2", "room-3"],
      }),
    );
    // Leaving the room out of the lists does not get around the limit.
    await denied(
      createRoom(db, "host", "room-3", {
        hosted: ["room-1", "room-2"],
        joined: ["room-1", "room-2"],
      }),
    );
  });

  it("rejects a sixth room for an account that is already in 5", async () => {
    for (const index of [1, 2, 3, 4, 5]) {
      await seedRoom(env, {
        roomId: `room-${index}`,
        host: `host-${index}`,
        members: ["alice"],
      });
    }
    const joined = ["room-1", "room-2", "room-3", "room-4", "room-5"];
    await denied(
      createRoom(dbOf(env, "alice"), "alice", "room-6", {
        hosted: ["room-6"],
        joined: [...joined, "room-6"],
      }),
    );
    await seedRoom(env, { roomId: "room-7", host: "host-7" });
    await seedInvite(env, INVITE_A, "room-7", "host-7");
    await denied(
      joinRoom(dbOf(env, "alice"), "alice", "room-7", INVITE_A, {
        joined: [...joined, "room-7"],
      }),
    );
  });

  it("never lets a client list rooms or delete a room document", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    await denied(getDocs(collection(dbOf(env, "host"), "sharingRooms")));
    await denied(deleteDoc(roomRef(dbOf(env, "host"), "room-a")));
    await seedRoom(env, { roomId: "room-b", status: "closed" });
    await denied(deleteDoc(roomRef(dbOf(env, "host"), "room-b")));
  });
});

describe("room reads (SHR-SEC-005, SHR-SEC-006)", () => {
  it("lets members read the room document, also after it closed or expired", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    await seedRoom(env, {
      roomId: "room-b",
      members: ["alice"],
      status: "closed",
    });
    await seedRoom(env, {
      roomId: "room-c",
      members: ["alice"],
      expired: true,
    });
    for (const roomId of ["room-a", "room-b", "room-c"]) {
      await allowed(getDoc(roomRef(dbOf(env, "alice"), roomId)));
    }
  });

  it("rejects everyone else", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    await seedRoom(env, { roomId: "room-b", host: "bob" });
    await denied(getDoc(roomRef(dbOf(env, "bob"), "room-a")));
    await denied(getDoc(roomRef(anonymousDb(env), "room-a")));
    await denied(getDoc(roomRef(dbOf(env, "alice"), "room-b")));
  });
});

describe("room state (protocol 4.1, SHR-ROOM-003, SHR-LIFE-003)", () => {
  const stamp = () => ({ updatedAt: serverTimestamp() });

  it("lets the host open an initializing room and fix the item count", async () => {
    await seedRoom(env, { roomId: "room-a", status: "initializing" });
    await allowed(openRoom(dbOf(env, "host"), "room-a", 120));
  });

  it("lets the host close an initializing room and an open room", async () => {
    await seedRoom(env, { roomId: "room-a", status: "initializing" });
    await seedRoom(env, { roomId: "room-b" });
    await allowed(closeRoom(dbOf(env, "host"), "room-a"));
    await allowed(closeRoom(dbOf(env, "host"), "room-b"));
  });

  it("lets the host close an expired room, to tidy up", async () => {
    await seedRoom(env, { roomId: "room-a", expired: true });
    await allowed(closeRoom(dbOf(env, "host"), "room-a"));
  });

  it("rejects every transition out of closed, and back to initializing", async () => {
    await seedRoom(env, { roomId: "room-a", status: "closed" });
    await seedRoom(env, { roomId: "room-b" });
    const db = dbOf(env, "host");
    await denied(
      updateDoc(roomRef(db, "room-a"), { status: "open", ...stamp() }),
    );
    await denied(
      updateDoc(roomRef(db, "room-a"), {
        status: "open",
        closedAt: null,
        ...stamp(),
      }),
    );
    await denied(
      updateDoc(roomRef(db, "room-a"), { status: "initializing", ...stamp() }),
    );
    await denied(
      updateDoc(roomRef(db, "room-b"), { status: "initializing", ...stamp() }),
    );
  });

  it("requires the server time as closedAt, and only on a closed room", async () => {
    await seedRoom(env, { roomId: "room-a" });
    const room = roomRef(dbOf(env, "host"), "room-a");
    await denied(updateDoc(room, { status: "closed", ...stamp() }));
    await denied(
      updateDoc(room, {
        status: "closed",
        closedAt: Timestamp.fromMillis(Date.now() - 60_000),
        ...stamp(),
      }),
    );
    await denied(updateDoc(room, { closedAt: serverTimestamp(), ...stamp() }));
  });

  it("rejects a status that is not one of the three", async () => {
    await seedRoom(env, { roomId: "room-a" });
    await denied(
      updateDoc(roomRef(dbOf(env, "host"), "room-a"), {
        status: "closing",
        ...stamp(),
      }),
    );
  });

  it("rejects a member or an outsider changing the room", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    for (const uid of ["alice", "mallory"]) {
      const room = roomRef(dbOf(env, uid), "room-a");
      await denied(
        updateDoc(room, {
          status: "closed",
          closedAt: serverTimestamp(),
          ...stamp(),
        }),
      );
      await denied(updateDoc(room, { eventLabel: "renamed", ...stamp() }));
      await denied(updateDoc(room, { acceptingMembers: false, ...stamp() }));
      await denied(updateDoc(room, { itemCount: 5, ...stamp() }));
      await denied(updateDoc(room, { hostUid: uid, ...stamp() }));
    }
  });

  it("rejects the host changing what is fixed at creation", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    const room = roomRef(dbOf(env, "host"), "room-a");
    await denied(updateDoc(room, { hostUid: "alice", ...stamp() }));
    await denied(updateDoc(room, { protocolVersion: "other", ...stamp() }));
    await denied(updateDoc(room, { maxMembers: 4, ...stamp() }));
    await denied(updateDoc(room, { createdAt: serverTimestamp(), ...stamp() }));
    await denied(
      updateDoc(room, { expiresAt: hoursFromNow(8 * 24), ...stamp() }),
    );
    await denied(updateDoc(room, { itemCount: 301, ...stamp() }));
    await denied(updateDoc(room, { extra: true, ...stamp() }));
    await denied(updateDoc(room, { eventLabel: "renamed" }));
  });

  it("lets the host change the label, the acceptance of members and the expiry within 7 days", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    const room = roomRef(dbOf(env, "host"), "room-a");
    await allowed(updateDoc(room, { eventLabel: "renamed", ...stamp() }));
    await allowed(updateDoc(room, { acceptingMembers: false, ...stamp() }));
    await allowed(updateDoc(room, { itemCount: 300, ...stamp() }));
    await allowed(
      updateDoc(room, { expiresAt: hoursFromNow(6 * 24), ...stamp() }),
    );
  });

  // 期限切れの後は、作成から7日以内でも、期限を延ばせない（2026-12-12 利用者の決定）。
  it("rejects the host moving the expiry of a room that has expired", async () => {
    await seedRoom(env, { roomId: "room-a", expired: true });
    const room = roomRef(dbOf(env, "host"), "room-a");
    await denied(updateDoc(room, { expiresAt: hoursFromNow(24), ...stamp() }));
    await denied(updateDoc(room, { expiresAt: hoursFromNow(-2), ...stamp() }));
    // 期限に触れない変更と、後始末のための終了は、今までどおり通る。
    await allowed(updateDoc(room, { eventLabel: "renamed", ...stamp() }));
    await allowed(closeRoom(dbOf(env, "host"), "room-a"));
  });

  it("rejects the host leaving an open room or adding a member directly", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    const room = roomRef(dbOf(env, "host"), "room-a");
    await denied(
      updateDoc(room, { memberUids: arrayRemove("host"), ...stamp() }),
    );
    await denied(
      updateDoc(room, { memberUids: arrayUnion("bob"), ...stamp() }),
    );
    await denied(updateDoc(room, { memberUids: ["alice"], ...stamp() }));
  });
});

describe("sharingUsers: per-account room lists (SHR-LIFE-011, SHR-SEC-005)", () => {
  it("is readable and writable by its owner only", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice", "bob"] });
    await allowed(getDoc(userRef(dbOf(env, "alice"), "alice")));
    await denied(getDoc(userRef(dbOf(env, "alice"), "bob")));
    await denied(getDoc(userRef(dbOf(env, "host"), "alice")));
    await denied(getDoc(userRef(anonymousDb(env), "alice")));
    await denied(
      setDoc(userRef(dbOf(env, "alice"), "bob"), userLists([], ["room-a"])),
    );
    await denied(getDocs(collection(dbOf(env, "alice"), "sharingUsers")));
    await denied(deleteDoc(userRef(dbOf(env, "alice"), "alice")));
  });

  it("rejects dropping a room the account is still in", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    await denied(
      setDoc(userRef(dbOf(env, "alice"), "alice"), userLists([], [])),
    );
    await denied(setDoc(userRef(dbOf(env, "host"), "host"), userLists([], [])));
    await denied(
      setDoc(userRef(dbOf(env, "host"), "host"), userLists([], ["room-a"])),
    );
  });

  it("lets the account drop a room that closed or expired", async () => {
    await seedRoom(env, {
      roomId: "room-a",
      members: ["alice"],
      status: "closed",
    });
    await seedRoom(env, {
      roomId: "room-b",
      members: ["alice"],
      expired: true,
    });
    await allowed(
      setDoc(userRef(dbOf(env, "alice"), "alice"), userLists([], ["room-b"])),
    );
    await allowed(
      setDoc(userRef(dbOf(env, "alice"), "alice"), userLists([], [])),
    );
    await allowed(
      setDoc(
        userRef(dbOf(env, "host"), "host"),
        userLists(["room-b"], ["room-b"]),
      ),
    );
    await allowed(
      setDoc(userRef(dbOf(env, "host"), "host"), userLists([], [])),
    );
  });

  it("rejects listing a room the account is not in, or does not host", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    await denied(
      setDoc(
        userRef(dbOf(env, "mallory"), "mallory"),
        userLists([], ["room-a"]),
      ),
    );
    await denied(
      setDoc(
        userRef(dbOf(env, "alice"), "alice"),
        userLists(["room-a"], ["room-a"]),
      ),
    );
    await denied(
      setDoc(
        userRef(dbOf(env, "mallory"), "mallory"),
        userLists([], ["no-room"]),
      ),
    );
  });

  it("rejects a malformed list document", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    const own = userRef(dbOf(env, "alice"), "alice");
    await denied(setDoc(own, userLists([], ["room-a"], { extra: 1 })));
    await denied(setDoc(own, userLists([], ["room-a", "room-a"])));
    await denied(
      setDoc(own, { joinedRoomIds: ["room-a"], updatedAt: serverTimestamp() }),
    );
    await denied(
      setDoc(
        own,
        userLists([], ["room-a"], {
          updatedAt: Timestamp.fromMillis(Date.now() - 60_000),
        }),
      ),
    );
    await allowed(setDoc(own, userLists([], ["room-a"])));
  });

  it("rejects dropping two rooms in one write", async () => {
    await seedRoom(env, {
      roomId: "room-a",
      members: ["alice"],
      status: "closed",
    });
    await seedRoom(env, {
      roomId: "room-b",
      members: ["alice"],
      status: "closed",
    });
    await denied(
      setDoc(userRef(dbOf(env, "alice"), "alice"), userLists([], [])),
    );
  });
});

describe("paths that the protocol does not list (SHR-SEC-004)", () => {
  it("are denied for reads and writes", async () => {
    await seedRoom(env, { roomId: "room-a", members: ["alice"] });
    const db = dbOf(env, "host");
    await denied(setDoc(doc(db, "other/x"), { a: 1 }));
    await denied(getDoc(doc(db, "other/x")));
    await denied(setDoc(doc(db, "sharingRooms/room-a/history/x"), { a: 1 }));
    await denied(getDoc(doc(db, "sharingRooms/room-a/history/x")));
    await denied(setDoc(doc(db, "sharingRooms/room-a/layout/other"), { a: 1 }));
    await denied(
      setDoc(doc(db, "sharingRooms/room-a/items/item-0/notes/x"), { a: 1 }),
    );
  });
});

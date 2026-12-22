// Rules tests: handoffs of items in the execution column (`sharing-fs-v3`, kept in `sharing-fs-v4`) —
// offers to give and to take, the answers, first come, opening a settled offer
// again, tidying up, and access after a room ended.
// Protocol 3.13, 4.5, 5.7, 5.11 and the negative tests of 6.2.
// Requirements: SHR-HAND-001/002/003/015/016, SHR-DEC-049/050/059/060/062,
// SHR-SEC-003/005/006.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import {
  allowed,
  anonymousDb,
  closeRoom,
  dbOf,
  denied,
  giveData,
  handoffPatch,
  handoffRef,
  INVITE_A,
  joinRoom,
  leaveRoom,
  readAsAdmin,
  removeMember,
  seedHandoff,
  seedInvite,
  seedRoom,
  seedRoute,
  setRuntime,
  startEnvironment,
  takeData,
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
    layoutDays: ["1日目"],
  });
});

const R = "room-a";
const ITEM = "item-0";
const pastTime = () => Timestamp.fromMillis(Date.now() - 60_000);
/** The handoff of `holderUid` and `itemId`, as `uid` addresses it. */
const ref = (uid, holderUid, itemId = ITEM, roomId = R) =>
  handoffRef(dbOf(env, uid), roomId, holderUid, itemId);
/** A handoff document addressed by its whole ID. */
const refById = (uid, id, roomId = R) =>
  doc(dbOf(env, uid), "sharingRooms", roomId, "handoffs", id);
const storedHandoff = (holderUid, itemId = ITEM, roomId = R) =>
  readAsAdmin(env, (db) => handoffRef(db, roomId, holderUid, itemId));
const handoffsOf = (db, roomId = R) =>
  collection(db, `sharingRooms/${roomId}/handoffs`);

const cancelled = (rowVersion, over = {}) =>
  handoffPatch("cancelled", rowVersion, over);
const accepted = (uid, rowVersion, over = {}) =>
  handoffPatch("accepted", rowVersion, { respondedByUid: uid, ...over });
const declined = (uid, rowVersion, over = {}) =>
  handoffPatch("declined", rowVersion, { respondedByUid: uid, ...over });
const done = (rowVersion, over = {}) => handoffPatch("done", rowVersion, over);

// The three offers the tests start from. Alice holds the item in each.
const seedGive = (over = {}) =>
  seedHandoff(env, R, giveData("alice", ITEM, "bob", over));
const seedGiveToAnyone = (over = {}) =>
  seedHandoff(env, R, giveData("alice", ITEM, null, over));
const seedTake = (over = {}) =>
  seedHandoff(env, R, takeData("bob", "alice", ITEM, over));
// The same three, after the answer that makes the handoff stand.
const acceptedGive = {
  status: "accepted",
  respondedByUid: "bob",
  rowVersion: 2,
};
const acceptedByCarol = {
  status: "accepted",
  respondedByUid: "carol",
  rowVersion: 2,
};
const acceptedTake = {
  status: "accepted",
  respondedByUid: "alice",
  rowVersion: 2,
};

describe("offers: to give and to take (protocol 3.13, SHR-HAND-001/002)", () => {
  it("lets a member offer to give to one member or to anyone, and offer to take", async () => {
    await allowed(
      setDoc(
        ref("alice", "alice", "item-0"),
        giveData("alice", "item-0", "bob"),
      ),
    );
    await allowed(
      setDoc(
        ref("alice", "alice", "item-1"),
        giveData("alice", "item-1", null),
      ),
    );
    await allowed(
      setDoc(ref("bob", "alice", "item-2"), takeData("bob", "alice", "item-2")),
    );
    const give = await storedHandoff("alice", "item-0");
    assert.equal(give.status, "open");
    assert.equal(give.respondedByUid, null);
    assert.equal(give.rowVersion, 1);
    assert.equal(give.createdAt.toMillis(), give.updatedAt.toMillis());
    assert.equal((await storedHandoff("alice", "item-1")).takerUid, null);
    assert.equal((await storedHandoff("alice", "item-2")).createdByUid, "bob");
  });

  it("treats the host as one of the members", async () => {
    await allowed(
      setDoc(
        ref("host", "host", "item-0"),
        giveData("host", "item-0", "alice"),
      ),
    );
    await allowed(
      setDoc(
        ref("alice", "host", "item-1"),
        takeData("alice", "host", "item-1"),
      ),
    );
    // The host has no say in an offer between two others.
    await seedHandoff(env, R, giveData("alice", "item-2", "bob"));
    const other = ref("host", "alice", "item-2");
    await denied(updateDoc(other, accepted("host", 2)));
    await denied(updateDoc(other, declined("host", 2)));
    await denied(updateDoc(other, cancelled(2)));
  });

  it("rejects an offer whose ID is not the holder and the item", async () => {
    const give = giveData("alice", ITEM, "bob");
    for (const id of [
      `bob_${ITEM}`,
      "alice_item-1",
      `alice${ITEM}`,
      `alice-${ITEM}`,
      `${ITEM}_alice`,
      `alice_${ITEM}_`,
      `_alice_${ITEM}`,
      "alice_",
      "anything",
    ]) {
      await denied(setDoc(refById("alice", id), give));
    }
    // An offer to take sits under the holder, not under whoever offers.
    await denied(
      setDoc(refById("bob", `bob_${ITEM}`), takeData("bob", "alice", ITEM)),
    );
    // The holder and the item are text that the ID is made of: neither is empty.
    await denied(
      setDoc(refById("alice", "alice_"), giveData("alice", "", "bob")),
    );
    await denied(setDoc(refById("bob", `_${ITEM}`), takeData("bob", "", ITEM)));
  });

  it("rejects an offer in someone else's name (SHR-SEC-003)", async () => {
    const forged = [
      // Alice gives away what Bob holds.
      ["alice", "bob", giveData("bob", ITEM, "carol")],
      ["alice", "bob", giveData("bob", ITEM, "alice")],
      ["alice", "bob", giveData("bob", ITEM, null)],
      // Alice offers what she holds, but signs as someone else.
      [
        "alice",
        "alice",
        giveData("alice", ITEM, "bob", { createdByUid: "bob" }),
      ],
      // Alice has Bob take over what Carol holds.
      ["alice", "carol", takeData("bob", "carol", ITEM)],
      [
        "alice",
        "carol",
        takeData("bob", "carol", ITEM, { createdByUid: "alice" }),
      ],
      // An offer to take, signed by the holder.
      [
        "alice",
        "alice",
        takeData("bob", "alice", ITEM, { createdByUid: "alice" }),
      ],
    ];
    for (const [uid, holderUid, data] of forged) {
      await denied(setDoc(ref(uid, holderUid), data));
    }
  });

  const malformed = [
    ["an offer to take without a taker", takeData(null, "alice", ITEM)],
    ["an offer to take from oneself", takeData("alice", "alice", ITEM)],
    ["an offer to give to oneself", giveData("alice", ITEM, "alice")],
    ["a taker that is empty text", giveData("alice", ITEM, "")],
    ["a taker that is a number", giveData("alice", ITEM, 5)],
    ["an unknown kind", { kind: "lend" }],
    ["an unknown status", { status: "pending" }],
    ["a status other than open", { status: "cancelled" }],
    [
      "an answer already in place",
      { status: "accepted", respondedByUid: "bob" },
    ],
    ["an answerer on an open offer", { respondedByUid: "bob" }],
    ["a row version other than 1", { rowVersion: 2 }],
    ["a row version that is text", { rowVersion: "1" }],
    ["a client time as createdAt", { createdAt: pastTime() }],
    ["a client time as updatedAt", { updatedAt: pastTime() }],
    ["an empty day", { dayKey: "" }],
    ["a day of 41 characters", { dayKey: "x".repeat(41) }],
    ["a day that is not text", { dayKey: 1 }],
    ["a message", { message: "please" }],
    ["an expiry", { expiresAt: serverTimestamp() }],
    ["a quantity", { quantity: 1 }],
  ];
  for (const [name, data] of malformed) {
    it(`rejects ${name}`, async () => {
      await denied(
        setDoc(
          ref("alice", "alice"),
          "itemId" in data ? data : giveData("alice", ITEM, "bob", data),
        ),
      );
    });
  }

  it("rejects an offer that lacks a field", async () => {
    const give = giveData("alice", ITEM, "bob");
    for (const key of Object.keys(give)) {
      await denied(setDoc(ref("alice", "alice"), without(give, key)));
    }
    await allowed(setDoc(ref("alice", "alice"), give));
  });

  it("does not check the day against the layout (SHR-DEC-062)", async () => {
    // The layout of the room has "1日目" only. The app ignores such an offer.
    await allowed(
      setDoc(
        ref("alice", "alice"),
        giveData("alice", ITEM, "bob", { dayKey: "9日目" }),
      ),
    );
    await allowed(
      setDoc(
        ref("alice", "alice", "item-1"),
        giveData("alice", "item-1", null, { dayKey: "あ".repeat(40) }),
      ),
    );
  });

  it("does not check that the item exists or is in the holder's route", async () => {
    // The route is sent seconds after the list changes: the app checks (protocol 3.13).
    await seedRoute(env, R, "alice", "1日目", { itemIds: ["item-1"] });
    await allowed(
      setDoc(
        ref("alice", "alice", "item-2"),
        giveData("alice", "item-2", "bob"),
      ),
    );
    await allowed(
      setDoc(
        ref("alice", "alice", "no-item"),
        giveData("alice", "no-item", "bob"),
      ),
    );
  });

  it("takes user IDs and item IDs of the usual forms as the document ID (protocol 6.3)", async () => {
    // A user ID of Firebase Authentication has at most 128 characters; an item ID
    // of the app is a UUID. A Firestore document ID has at most 1,500 bytes.
    const longUid = "u".repeat(128);
    const usualUid = "Ab3dE6gH9jK2mN5pQ8sT1vW4yZ7x";
    await seedRoom(env, {
      roomId: "room-id",
      host: "host-id",
      members: [longUid, usualUid],
    });
    const itemIds = [
      "c2f6f3a0-0b1e-4b7a-9d3c-0d6f5a1b2c3d",
      "item_with_under_scores",
      "品目 1",
      "x".repeat(1371),
    ];
    assert.equal(
      new TextEncoder().encode(`${longUid}_${itemIds[3]}`).length,
      1500,
    );
    for (const itemId of itemIds) {
      await allowed(
        setDoc(
          ref(longUid, longUid, itemId, "room-id"),
          giveData(longUid, itemId, usualUid),
        ),
      );
      await allowed(
        updateDoc(
          ref(usualUid, longUid, itemId, "room-id"),
          accepted(usualUid, 2),
        ),
      );
    }
  });
});

describe("the other side of an offer is a member of the room (protocol 3.13)", () => {
  const seedOtherRoom = () =>
    seedRoom(env, { roomId: "room-b", host: "erin", members: ["dave"] });

  it("rejects an offer to give to an account that is not in the room", async () => {
    await seedOtherRoom();
    for (const taker of ["dave", "erin", "nobody"]) {
      await denied(
        setDoc(ref("alice", "alice"), giveData("alice", ITEM, taker)),
      );
    }
    await allowed(
      setDoc(ref("alice", "alice"), giveData("alice", ITEM, "host")),
    );
  });

  it("rejects an offer to take from an account that is not in the room", async () => {
    await seedOtherRoom();
    for (const holder of ["dave", "erin", "nobody"]) {
      await denied(setDoc(ref("bob", holder), takeData("bob", holder, ITEM)));
    }
    await allowed(setDoc(ref("bob", "host"), takeData("bob", "host", ITEM)));
  });

  it("rejects an offer to a member who left or was removed, and takes it once the member joined again", async () => {
    await seedInvite(env, INVITE_A, R, "host");
    await allowed(leaveRoom(dbOf(env, "bob"), "bob", R));
    await allowed(removeMember(dbOf(env, "host"), R, "carol"));
    for (const gone of ["bob", "carol"]) {
      await denied(
        setDoc(ref("alice", "alice"), giveData("alice", ITEM, gone)),
      );
      await denied(setDoc(ref("alice", gone), takeData("alice", gone, ITEM)));
    }
    await allowed(joinRoom(dbOf(env, "bob"), "bob", R, INVITE_A));
    await allowed(
      setDoc(ref("alice", "alice"), giveData("alice", ITEM, "bob")),
    );
    await allowed(
      setDoc(ref("alice", "bob", "item-1"), takeData("alice", "bob", "item-1")),
    );
  });

  it("checks the other side again when a settled offer is opened again", async () => {
    await seedGive({
      status: "declined",
      respondedByUid: "bob",
      rowVersion: 2,
    });
    await seedHandoff(
      env,
      R,
      takeData("alice", "bob", "item-1", {
        status: "cancelled",
        rowVersion: 2,
      }),
    );
    await allowed(leaveRoom(dbOf(env, "bob"), "bob", R));
    for (const taker of ["bob", "nobody"]) {
      await denied(
        setDoc(
          ref("alice", "alice"),
          giveData("alice", ITEM, taker, { rowVersion: 3 }),
        ),
      );
    }
    // What Bob held cannot be asked for any more.
    await denied(
      setDoc(
        ref("carol", "bob", "item-1"),
        takeData("carol", "bob", "item-1", { rowVersion: 3 }),
      ),
    );
    await allowed(
      setDoc(
        ref("alice", "alice"),
        giveData("alice", ITEM, null, { rowVersion: 3 }),
      ),
    );
  });

  it("does not check it for a cancel or an answer: the app ignores the offers of whoever left", async () => {
    await seedGive();
    await seedHandoff(env, R, takeData("carol", "bob", "item-1"));
    await seedHandoff(env, R, giveData("bob", "item-2", "carol"));
    await allowed(leaveRoom(dbOf(env, "bob"), "bob", R));
    await allowed(updateDoc(ref("alice", "alice"), cancelled(2)));
    await allowed(updateDoc(ref("carol", "bob", "item-1"), cancelled(2)));
    await allowed(
      updateDoc(ref("carol", "bob", "item-2"), accepted("carol", 2)),
    );
  });
});

describe("reading offers (SHR-HAND-003, SHR-SEC-005)", () => {
  beforeEach(async () => {
    await seedGive();
    await seedHandoff(env, R, takeData("carol", "bob", "item-1"));
  });

  it("lets every member of the room read every offer, a party or not", async () => {
    for (const uid of ["alice", "bob", "carol", "host"]) {
      const db = dbOf(env, uid);
      const all = await allowed(getDocs(handoffsOf(db)));
      assert.equal(all.size, 2);
      await allowed(getDoc(handoffRef(db, R, "alice", ITEM)));
      await allowed(getDoc(handoffRef(db, R, "bob", "item-1")));
    }
  });

  it("rejects outsiders, members of another room, and requests without login", async () => {
    await seedRoom(env, {
      roomId: "room-b",
      host: "host-b",
      members: ["dave"],
    });
    await seedHandoff(env, "room-b", giveData("dave", ITEM, "host-b"));
    for (const db of [
      dbOf(env, "mallory"),
      dbOf(env, "dave"),
      dbOf(env, "host-b"),
      anonymousDb(env),
    ]) {
      await denied(getDocs(handoffsOf(db)));
      await denied(getDoc(handoffRef(db, R, "alice", ITEM)));
    }
    await denied(getDocs(handoffsOf(dbOf(env, "alice"), "room-b")));
    await denied(
      getDoc(handoffRef(dbOf(env, "alice"), "room-b", "dave", ITEM)),
    );
  });

  it("rejects every write by an outsider, a member of another room, or without login", async () => {
    await seedRoom(env, {
      roomId: "room-b",
      host: "host-b",
      members: ["dave"],
    });
    for (const uid of ["mallory", "dave", "host-b"]) {
      const db = dbOf(env, uid);
      await denied(
        setDoc(handoffRef(db, R, uid, "item-2"), giveData(uid, "item-2", null)),
      );
      await denied(
        setDoc(
          handoffRef(db, R, "alice", "item-2"),
          takeData(uid, "alice", "item-2"),
        ),
      );
      await denied(
        updateDoc(handoffRef(db, R, "alice", ITEM), accepted(uid, 2)),
      );
      await denied(updateDoc(handoffRef(db, R, "alice", ITEM), cancelled(2)));
      await denied(deleteDoc(handoffRef(db, R, "alice", ITEM)));
    }
    const anonymous = anonymousDb(env);
    await denied(
      setDoc(
        handoffRef(anonymous, R, "alice", "item-2"),
        giveData("alice", "item-2", "bob"),
      ),
    );
    await denied(
      updateDoc(handoffRef(anonymous, R, "alice", ITEM), accepted("bob", 2)),
    );
    await denied(deleteDoc(handoffRef(anonymous, R, "alice", ITEM)));
    assert.equal((await storedHandoff("alice")).status, "open");
  });
});

describe("answers: cancel, accept, decline (protocol 4.5, SHR-HAND-003)", () => {
  it("lets whoever made the offer cancel it", async () => {
    await seedGive();
    await seedHandoff(env, R, takeData("bob", "alice", "item-1"));
    await allowed(updateDoc(ref("alice", "alice"), cancelled(2)));
    await allowed(updateDoc(ref("bob", "alice", "item-1"), cancelled(2)));
    const stored = await storedHandoff("alice");
    assert.equal(stored.status, "cancelled");
    assert.equal(stored.respondedByUid, null);
    assert.equal(stored.rowVersion, 2);
    assert.ok(stored.updatedAt.toMillis() >= stored.createdAt.toMillis());
  });

  it("rejects a cancel by anyone else", async () => {
    await seedGive();
    await seedHandoff(env, R, takeData("bob", "alice", "item-1"));
    // The offer to give: the taker, a bystander.
    await denied(updateDoc(ref("bob", "alice"), cancelled(2)));
    await denied(updateDoc(ref("carol", "alice"), cancelled(2)));
    // The offer to take: the holder, a bystander.
    await denied(updateDoc(ref("alice", "alice", "item-1"), cancelled(2)));
    await denied(updateDoc(ref("carol", "alice", "item-1"), cancelled(2)));
    // A cancel names nobody as the answerer.
    await denied(
      updateDoc(
        ref("alice", "alice"),
        cancelled(2, { respondedByUid: "alice" }),
      ),
    );
    // Nor does it change anything else: the creation time is that of the offer.
    for (const over of [
      { createdAt: serverTimestamp() },
      { takerUid: "carol" },
      { dayKey: "2日目" },
    ]) {
      await denied(updateDoc(ref("alice", "alice"), cancelled(2, over)));
    }
  });

  it("lets the named taker accept or decline an offer to give", async () => {
    await seedGive();
    await seedHandoff(env, R, giveData("alice", "item-1", "bob"));
    await allowed(updateDoc(ref("bob", "alice"), accepted("bob", 2)));
    await allowed(updateDoc(ref("bob", "alice", "item-1"), declined("bob", 2)));
    const stored = await storedHandoff("alice");
    assert.equal(stored.status, "accepted");
    assert.equal(stored.respondedByUid, "bob");
    assert.equal(stored.takerUid, "bob");
    assert.equal((await storedHandoff("alice", "item-1")).status, "declined");
  });

  it("lets the holder accept or decline an offer to take", async () => {
    await seedTake();
    await seedHandoff(env, R, takeData("bob", "alice", "item-1"));
    await allowed(updateDoc(ref("alice", "alice"), accepted("alice", 2)));
    await allowed(
      updateDoc(ref("alice", "alice", "item-1"), declined("alice", 2)),
    );
    const stored = await storedHandoff("alice");
    assert.equal(stored.respondedByUid, "alice");
    assert.equal(stored.takerUid, "bob");
  });

  it("lets the first member who answers accept an offer to anyone, and keeps the taker empty (SHR-DEC-062)", async () => {
    await seedGiveToAnyone();
    await seedHandoff(env, R, giveData("alice", "item-1", null));
    await allowed(updateDoc(ref("carol", "alice"), accepted("carol", 2)));
    await allowed(
      updateDoc(ref("host", "alice", "item-1"), accepted("host", 2)),
    );
    const stored = await storedHandoff("alice");
    assert.equal(stored.status, "accepted");
    assert.equal(stored.respondedByUid, "carol");
    assert.equal(stored.takerUid, null);
  });

  it("rejects an accept by anyone but the other side", async () => {
    await seedGive();
    await seedHandoff(env, R, takeData("bob", "alice", "item-1"));
    await seedHandoff(env, R, giveData("alice", "item-2", null));
    // The offer to give to Bob: a bystander, the holder herself.
    await denied(updateDoc(ref("carol", "alice"), accepted("carol", 2)));
    await denied(updateDoc(ref("alice", "alice"), accepted("alice", 2)));
    await denied(updateDoc(ref("host", "alice"), accepted("host", 2)));
    // The offer to take from Alice: a bystander, the taker himself.
    await denied(
      updateDoc(ref("carol", "alice", "item-1"), accepted("carol", 2)),
    );
    await denied(updateDoc(ref("bob", "alice", "item-1"), accepted("bob", 2)));
    // The offer to anyone: the holder is not "anyone".
    await denied(
      updateDoc(ref("alice", "alice", "item-2"), accepted("alice", 2)),
    );
  });

  it("rejects an accept or a decline in someone else's name", async () => {
    await seedGive();
    await seedGiveToAnyone({ itemId: "item-1" });
    for (const respondedByUid of ["alice", "carol", null]) {
      await denied(
        updateDoc(ref("bob", "alice"), accepted("bob", 2, { respondedByUid })),
      );
      await denied(
        updateDoc(ref("bob", "alice"), declined("bob", 2, { respondedByUid })),
      );
    }
    for (const respondedByUid of ["alice", "bob", null]) {
      await denied(
        updateDoc(
          ref("carol", "alice", "item-1"),
          accepted("carol", 2, { respondedByUid }),
        ),
      );
    }
  });

  it("rejects an accept that rewrites anything but the answer (SHR-DEC-062)", async () => {
    await seedGiveToAnyone();
    const rewrites = [
      // Whoever accepts an offer to anyone is the answerer, not the taker.
      { takerUid: "carol" },
      { kind: "take", takerUid: "carol", createdByUid: "carol" },
      { dayKey: "2日目" },
      { createdByUid: "carol" },
      { createdAt: serverTimestamp() },
      { createdAt: pastTime() },
      { updatedAt: pastTime() },
      { itemId: "item-1" },
      { holderUid: "bob" },
      { note: "thanks" },
    ];
    for (const over of rewrites) {
      await denied(
        updateDoc(ref("carol", "alice"), accepted("carol", 2, over)),
      );
    }
    await seedGive({ itemId: "item-1" });
    await denied(
      updateDoc(
        ref("bob", "alice", "item-1"),
        accepted("bob", 2, { takerUid: null }),
      ),
    );
    await denied(
      updateDoc(
        ref("bob", "alice", "item-1"),
        declined("bob", 2, { dayKey: "2日目" }),
      ),
    );
  });

  it("rejects declining an offer to anyone", async () => {
    await seedGiveToAnyone();
    for (const uid of ["bob", "carol", "host", "alice"]) {
      await denied(updateDoc(ref(uid, "alice"), declined(uid, 2)));
    }
    // The holder takes it back by cancelling.
    await allowed(updateDoc(ref("alice", "alice"), cancelled(2)));
  });

  it("rejects a decline by anyone but the other side", async () => {
    await seedGive();
    await seedHandoff(env, R, takeData("bob", "alice", "item-1"));
    await denied(updateDoc(ref("carol", "alice"), declined("carol", 2)));
    await denied(updateDoc(ref("alice", "alice"), declined("alice", 2)));
    await denied(
      updateDoc(ref("carol", "alice", "item-1"), declined("carol", 2)),
    );
    await denied(updateDoc(ref("bob", "alice", "item-1"), declined("bob", 2)));
  });

  it("rejects a second accept, and any answer to a settled offer", async () => {
    await seedGiveToAnyone(acceptedByCarol);
    // Bob still believes the offer is open; then he reads it and tries again.
    await denied(updateDoc(ref("bob", "alice"), accepted("bob", 2)));
    await denied(updateDoc(ref("bob", "alice"), accepted("bob", 3)));
    await denied(updateDoc(ref("carol", "alice"), accepted("carol", 3)));
    await denied(updateDoc(ref("alice", "alice"), cancelled(3)));
    assert.equal((await storedHandoff("alice")).respondedByUid, "carol");

    const settled = [
      ["item-1", { status: "cancelled", rowVersion: 2 }],
      ["item-2", { status: "declined", respondedByUid: "bob", rowVersion: 2 }],
      ["item-3", { status: "done", respondedByUid: "bob", rowVersion: 3 }],
    ];
    for (const [itemId, over] of settled) {
      await seedGive({ itemId, ...over });
      const next = over.rowVersion + 1;
      await denied(
        updateDoc(ref("bob", "alice", itemId), accepted("bob", next)),
      );
      await denied(
        updateDoc(ref("bob", "alice", itemId), declined("bob", next)),
      );
      await denied(updateDoc(ref("alice", "alice", itemId), cancelled(next)));
      await denied(updateDoc(ref("bob", "alice", itemId), done(next)));
    }
  });

  it("rejects a status that no transition leads to", async () => {
    await seedGive();
    // From open: straight to done, back to open by an update.
    await denied(updateDoc(ref("bob", "alice"), done(2)));
    await denied(
      updateDoc(ref("bob", "alice"), done(2, { respondedByUid: "bob" })),
    );
    await denied(updateDoc(ref("alice", "alice"), handoffPatch("open", 2)));
    await denied(updateDoc(ref("alice", "alice"), handoffPatch("pending", 2)));
    await seedGive({ itemId: "item-1", ...acceptedGive });
    // From accepted: declined after all, cancelled, the answerer swapped.
    await denied(updateDoc(ref("bob", "alice", "item-1"), declined("bob", 3)));
    await denied(updateDoc(ref("alice", "alice", "item-1"), cancelled(3)));
    await denied(
      updateDoc(
        ref("alice", "alice", "item-1"),
        cancelled(3, { respondedByUid: null }),
      ),
    );
    await denied(
      updateDoc(
        ref("carol", "alice", "item-1"),
        handoffPatch("accepted", 3, { respondedByUid: "carol" }),
      ),
    );
  });
});

describe("done: whoever received the item (protocol 4.5, SHR-DEC-059)", () => {
  it("lets the receiver mark an accepted handoff as done", async () => {
    await seedGive(acceptedGive);
    await seedGiveToAnyone({ itemId: "item-1", ...acceptedByCarol });
    await seedTake({ itemId: "item-2", ...acceptedTake });
    await allowed(updateDoc(ref("bob", "alice"), done(3)));
    await allowed(updateDoc(ref("carol", "alice", "item-1"), done(3)));
    await allowed(updateDoc(ref("bob", "alice", "item-2"), done(3)));
    const stored = await storedHandoff("alice", "item-1");
    assert.equal(stored.status, "done");
    assert.equal(stored.respondedByUid, "carol");
    assert.equal(stored.takerUid, null);
    assert.equal(
      (await storedHandoff("alice", "item-2")).respondedByUid,
      "alice",
    );
  });

  it("rejects done by the holder, a bystander, or the host", async () => {
    await seedGive(acceptedGive);
    await seedGiveToAnyone({ itemId: "item-1", ...acceptedByCarol });
    await seedTake({ itemId: "item-2", ...acceptedTake });
    for (const uid of ["alice", "carol", "host"]) {
      await denied(updateDoc(ref(uid, "alice"), done(3)));
    }
    for (const uid of ["alice", "bob", "host"]) {
      await denied(updateDoc(ref(uid, "alice", "item-1"), done(3)));
    }
    // The offer to take: the holder accepted it, the taker received the item.
    for (const uid of ["alice", "carol", "host"]) {
      await denied(updateDoc(ref(uid, "alice", "item-2"), done(3)));
    }
  });

  it("rejects done that rewrites anything else", async () => {
    await seedGive(acceptedGive);
    for (const over of [
      { respondedByUid: "carol" },
      { respondedByUid: null },
      { takerUid: "carol" },
      { dayKey: "2日目" },
      { createdAt: serverTimestamp() },
      { updatedAt: pastTime() },
      { note: "bought" },
    ]) {
      await denied(updateDoc(ref("bob", "alice"), done(3, over)));
    }
  });

  it("keeps the first handoff until its receiver hands the item on and marks it done", async () => {
    // Bob received the item from Alice, then gives it to Carol: a second document.
    await seedGive(acceptedGive);
    await allowed(setDoc(ref("bob", "bob"), giveData("bob", ITEM, "carol")));
    await allowed(updateDoc(ref("carol", "bob"), accepted("carol", 2)));
    // Marking the first one done is Bob's, not Carol's and not Alice's.
    await denied(updateDoc(ref("carol", "alice"), done(3)));
    await denied(updateDoc(ref("alice", "alice"), done(3)));
    await allowed(updateDoc(ref("bob", "alice"), done(3)));
  });
});

describe("opening a settled offer again (protocol 4.5, SHR-DEC-060/062)", () => {
  const settledStates = [
    ["cancelled", { status: "cancelled", rowVersion: 2 }],
    ["declined", { status: "declined", respondedByUid: "bob", rowVersion: 2 }],
    ["done", { status: "done", respondedByUid: "bob", rowVersion: 3 }],
  ];

  for (const [name, state] of settledStates) {
    it(`lets a ${name} offer be opened again in place, with a new creation time`, async () => {
      await seedGive({ ...state, createdAt: pastTime() });
      const before = await storedHandoff("alice");
      await allowed(
        setDoc(
          ref("alice", "alice"),
          giveData("alice", ITEM, "carol", {
            dayKey: "2日目",
            rowVersion: state.rowVersion + 1,
          }),
        ),
      );
      const stored = await storedHandoff("alice");
      assert.equal(stored.status, "open");
      assert.equal(stored.takerUid, "carol");
      assert.equal(stored.dayKey, "2日目");
      assert.equal(stored.respondedByUid, null);
      assert.equal(stored.rowVersion, state.rowVersion + 1);
      assert.ok(stored.createdAt.toMillis() > before.createdAt.toMillis());
      assert.equal(stored.createdAt.toMillis(), stored.updatedAt.toMillis());
    });
  }

  it("lets the new offer be of the other kind, by whoever makes it", async () => {
    // Alice's offer to give was declined; Carol now offers to take the same item.
    await seedGive({
      status: "declined",
      respondedByUid: "bob",
      rowVersion: 2,
    });
    await allowed(
      setDoc(
        ref("carol", "alice"),
        takeData("carol", "alice", ITEM, { rowVersion: 3 }),
      ),
    );
    const stored = await storedHandoff("alice");
    assert.equal(stored.kind, "take");
    assert.equal(stored.createdByUid, "carol");
    // And back: Alice cancelled nothing, Carol did; Alice offers to anyone.
    await allowed(updateDoc(ref("carol", "alice"), cancelled(4)));
    await allowed(
      updateDoc(ref("alice", "alice"), {
        ...giveData("alice", ITEM, null, { rowVersion: 5 }),
      }),
    );
    assert.equal((await storedHandoff("alice")).takerUid, null);
  });

  it("rejects opening an accepted offer again: it has to be done first (SHR-DEC-060)", async () => {
    await seedGive(acceptedGive);
    await denied(
      setDoc(
        ref("alice", "alice"),
        giveData("alice", ITEM, "carol", { rowVersion: 3 }),
      ),
    );
    await denied(
      setDoc(
        ref("alice", "alice"),
        giveData("alice", ITEM, "bob", { rowVersion: 3 }),
      ),
    );
    await denied(
      setDoc(
        ref("carol", "alice"),
        takeData("carol", "alice", ITEM, { rowVersion: 3 }),
      ),
    );
    // Once the receiver is done, the holder can offer again.
    await allowed(updateDoc(ref("bob", "alice"), done(3)));
    await allowed(
      setDoc(
        ref("alice", "alice"),
        giveData("alice", ITEM, "carol", { rowVersion: 4 }),
      ),
    );
  });

  it("rejects writing a new offer over an open one", async () => {
    await seedGive();
    await denied(
      setDoc(
        ref("alice", "alice"),
        giveData("alice", ITEM, "carol", { rowVersion: 2 }),
      ),
    );
    await denied(
      setDoc(ref("alice", "alice"), giveData("alice", ITEM, "carol")),
    );
    await denied(
      setDoc(
        ref("carol", "alice"),
        takeData("carol", "alice", ITEM, { rowVersion: 2 }),
      ),
    );
    assert.equal((await storedHandoff("alice")).takerUid, "bob");
  });

  it("rejects an opening that keeps the old creation time, or sets a client time", async () => {
    await seedGive({
      status: "cancelled",
      rowVersion: 2,
      createdAt: pastTime(),
    });
    const reopen = (over) => ({
      takerUid: "carol",
      ...handoffPatch("open", 3),
      ...over,
    });
    // An update that leaves `createdAt` as it was.
    await denied(updateDoc(ref("alice", "alice"), reopen({})));
    await denied(
      updateDoc(ref("alice", "alice"), reopen({ createdAt: pastTime() })),
    );
    await denied(
      updateDoc(
        ref("alice", "alice"),
        reopen({ createdAt: Timestamp.fromMillis(Date.now() + 60_000) }),
      ),
    );
    await allowed(
      updateDoc(
        ref("alice", "alice"),
        reopen({ createdAt: serverTimestamp() }),
      ),
    );
  });

  it("rejects an opening in someone else's name, or with an answer left in place", async () => {
    await seedGive({
      status: "declined",
      respondedByUid: "bob",
      rowVersion: 2,
    });
    // Carol reopens Alice's offer to give.
    await denied(
      setDoc(
        ref("carol", "alice"),
        giveData("alice", ITEM, "carol", { rowVersion: 3 }),
      ),
    );
    // Carol has Bob take it.
    await denied(
      setDoc(
        ref("carol", "alice"),
        takeData("bob", "alice", ITEM, { rowVersion: 3 }),
      ),
    );
    // The answer of the last round stays.
    await denied(
      setDoc(
        ref("alice", "alice"),
        giveData("alice", ITEM, "carol", {
          rowVersion: 3,
          respondedByUid: "bob",
        }),
      ),
    );
    // The holder and the item are the document's own.
    await denied(
      setDoc(
        ref("alice", "alice"),
        giveData("alice", "item-1", "carol", { rowVersion: 3 }),
      ),
    );
    await denied(
      setDoc(
        ref("carol", "alice"),
        giveData("carol", ITEM, "bob", { rowVersion: 3 }),
      ),
    );
  });
});

describe("the row version, and first come (protocol 3.13, SHR-HAND-003)", () => {
  it("rejects an update whose version does not advance by exactly 1", async () => {
    await seedGive();
    for (const rowVersion of [1, 3, 0, 1.5, "2"]) {
      await denied(updateDoc(ref("bob", "alice"), accepted("bob", rowVersion)));
      await denied(updateDoc(ref("bob", "alice"), declined("bob", rowVersion)));
      await denied(updateDoc(ref("alice", "alice"), cancelled(rowVersion)));
    }
    await allowed(updateDoc(ref("bob", "alice"), accepted("bob", 2)));
    for (const rowVersion of [2, 4, 1]) {
      await denied(updateDoc(ref("bob", "alice"), done(rowVersion)));
    }
    await allowed(updateDoc(ref("bob", "alice"), done(3)));
    for (const rowVersion of [3, 5, 1]) {
      await denied(
        setDoc(
          ref("alice", "alice"),
          giveData("alice", ITEM, "carol", { rowVersion }),
        ),
      );
    }
    await allowed(
      setDoc(
        ref("alice", "alice"),
        giveData("alice", ITEM, "carol", { rowVersion: 4 }),
      ),
    );
  });

  it("rejects an update without a version, or with a client time", async () => {
    await seedGive();
    await denied(
      updateDoc(ref("bob", "alice"), {
        status: "accepted",
        respondedByUid: "bob",
        updatedAt: serverTimestamp(),
      }),
    );
    await denied(
      updateDoc(
        ref("bob", "alice"),
        accepted("bob", 2, { updatedAt: pastTime() }),
      ),
    );
    await denied(
      updateDoc(ref("bob", "alice"), {
        status: "accepted",
        respondedByUid: "bob",
        rowVersion: 2,
      }),
    );
  });

  /** The accept as the protocol's transaction (5.11): read, then write if still open. */
  const acceptInTransaction = (uid) => {
    const db = dbOf(env, uid);
    const reference = handoffRef(db, R, "alice", ITEM);
    return runTransaction(db, async (transaction) => {
      const data = (await transaction.get(reference)).data();
      if (data.status !== "open") return "settled";
      transaction.update(reference, accepted(uid, data.rowVersion + 1));
      return "applied";
    });
  };

  it("lets exactly one of two members who accept an offer to anyone at the same time through", async () => {
    await seedGiveToAnyone();
    const results = await Promise.allSettled([
      acceptInTransaction("bob"),
      acceptInTransaction("carol"),
    ]);
    const outcomes = results.map((result) =>
      result.status === "fulfilled"
        ? result.value
        : `error:${result.reason.code}`,
    );
    assert.equal(
      outcomes.filter((outcome) => outcome === "applied").length,
      1,
      outcomes.join(),
    );
    // The other one sees the offer settled, or is rejected and has to read again.
    const other = outcomes.find((outcome) => outcome !== "applied");
    assert.ok(
      ["settled", "error:permission-denied"].includes(other),
      outcomes.join(),
    );
    const stored = await storedHandoff("alice");
    assert.equal(stored.status, "accepted");
    assert.equal(stored.rowVersion, 2);
    assert.equal(
      stored.respondedByUid,
      outcomes[0] === "applied" ? "bob" : "carol",
    );
  });

  it("lets one of two blind accepts land, and rejects the other", async () => {
    await seedGiveToAnyone();
    const results = await Promise.allSettled([
      updateDoc(ref("bob", "alice"), accepted("bob", 2)),
      updateDoc(ref("carol", "alice"), accepted("carol", 2)),
    ]);
    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal((await storedHandoff("alice")).rowVersion, 2);
  });

  it("lets one of an accept and a cancel land", async () => {
    await seedGive();
    const results = await Promise.allSettled([
      updateDoc(ref("bob", "alice"), accepted("bob", 2)),
      updateDoc(ref("alice", "alice"), cancelled(2)),
    ]);
    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal((await storedHandoff("alice")).rowVersion, 2);
  });
});

describe("deleting offers: the parties and the host (protocol 3.13, 5.7, SHR-HAND-016)", () => {
  it("lets the holder, the taker, and whoever accepted delete an offer", async () => {
    await seedGive();
    await seedGive({ itemId: "item-1" });
    await seedGiveToAnyone({ itemId: "item-2", ...acceptedByCarol });
    await seedTake({ itemId: "item-3" });
    await allowed(deleteDoc(ref("alice", "alice")));
    await allowed(deleteDoc(ref("bob", "alice", "item-1")));
    await allowed(deleteDoc(ref("carol", "alice", "item-2")));
    await allowed(deleteDoc(ref("bob", "alice", "item-3")));
    assert.equal(await storedHandoff("alice"), undefined);
  });

  it("lets the host delete any offer of the room", async () => {
    await seedGive();
    await seedTake({ itemId: "item-1", ...acceptedTake });
    await allowed(deleteDoc(ref("host", "alice")));
    await allowed(deleteDoc(ref("host", "alice", "item-1")));
  });

  it("rejects a delete by a member who is no party to the offer", async () => {
    await seedGive();
    await seedGiveToAnyone({ itemId: "item-1" });
    await seedTake({ itemId: "item-2" });
    await denied(deleteDoc(ref("carol", "alice")));
    // An offer to anyone has no taker until someone accepts.
    await denied(deleteDoc(ref("bob", "alice", "item-1")));
    await denied(deleteDoc(ref("carol", "alice", "item-1")));
    await denied(deleteDoc(ref("carol", "alice", "item-2")));
  });

  it("deletes a member's offers in the batch that leaves the room, and in the host's removal", async () => {
    await seedGive();
    await seedHandoff(env, R, takeData("bob", "carol", "item-1"));
    await seedHandoff(env, R, giveData("carol", "item-2", "alice"));
    await allowed(
      leaveRoom(dbOf(env, "bob"), "bob", R, {
        handoffs: [
          ["alice", ITEM],
          ["carol", "item-1"],
        ],
      }),
    );
    assert.equal(await storedHandoff("alice"), undefined);
    assert.equal(await storedHandoff("carol", "item-1"), undefined);
    await allowed(
      removeMember(dbOf(env, "host"), R, "carol", {
        handoffs: [["carol", "item-2"]],
      }),
    );
    assert.equal(await storedHandoff("carol", "item-2"), undefined);
  });

  it("rejects a leave that deletes an offer between others", async () => {
    await seedGive();
    await denied(
      leaveRoom(dbOf(env, "carol"), "carol", R, {
        handoffs: [["alice", ITEM]],
      }),
    );
    assert.equal((await storedHandoff("alice")).status, "open");
  });

  it("keeps the leave within the limits of the rules with many offers and routes (protocol 6.3)", async () => {
    // Ten routes and thirty offers, on top of the room, the member document,
    // the join proof and the room list: the write that touches the most documents.
    const dayKeys = Array.from(
      { length: 10 },
      (_, index) => `${index + 1}日目`,
    );
    const handoffs = [];
    for (const dayKey of dayKeys) await seedRoute(env, R, "bob", dayKey);
    for (let index = 0; index < 30; index += 1) {
      const itemId = `many-${index}`;
      if (index % 2 === 0) {
        await seedHandoff(env, R, giveData("bob", itemId, "alice"));
        handoffs.push(["bob", itemId]);
      } else {
        await seedHandoff(env, R, takeData("bob", "alice", itemId));
        handoffs.push(["alice", itemId]);
      }
    }
    await allowed(
      leaveRoom(dbOf(env, "bob"), "bob", R, {
        routeDayKeys: dayKeys,
        handoffs,
      }),
    );
    const left = await allowed(getDocs(handoffsOf(dbOf(env, "host"))));
    assert.equal(left.size, 0);
  });

  it("leaves what a member who left did not delete to the host and the other party", async () => {
    await seedGive();
    await seedHandoff(env, R, takeData("bob", "carol", "item-1"));
    await allowed(leaveRoom(dbOf(env, "bob"), "bob", R));
    // Bob is no member any more: no read, no answer, no delete.
    const bob = dbOf(env, "bob");
    await denied(getDocs(handoffsOf(bob)));
    await denied(getDoc(handoffRef(bob, R, "alice", ITEM)));
    await denied(
      updateDoc(handoffRef(bob, R, "alice", ITEM), accepted("bob", 2)),
    );
    await denied(
      updateDoc(handoffRef(bob, R, "carol", "item-1"), cancelled(2)),
    );
    await denied(deleteDoc(handoffRef(bob, R, "alice", ITEM)));
    await denied(
      setDoc(
        handoffRef(bob, R, "bob", "item-2"),
        giveData("bob", "item-2", null),
      ),
    );
    await denied(
      setDoc(
        handoffRef(bob, R, "alice", "item-2"),
        takeData("bob", "alice", "item-2"),
      ),
    );
    await allowed(deleteDoc(ref("alice", "alice")));
    await allowed(deleteDoc(ref("host", "carol", "item-1")));
  });

  it("lets a member who joined again use the offers as any member", async () => {
    await seedInvite(env, INVITE_A, R, "host");
    await seedGive();
    await allowed(leaveRoom(dbOf(env, "bob"), "bob", R));
    await allowed(joinRoom(dbOf(env, "bob"), "bob", R, INVITE_A));
    await allowed(updateDoc(ref("bob", "alice"), accepted("bob", 2)));
  });
});

describe("after the room ended, and the server gate (SHR-LIFE-004/005, SHR-FLG-003)", () => {
  for (const [name, options] of [
    ["closed", { status: "closed" }],
    ["expired", { expired: true }],
  ]) {
    it(`rejects reading and writing offers of a ${name} room; the host can tidy up`, async () => {
      await seedRoom(env, {
        roomId: "room-x",
        members: ["alice", "bob", "carol"],
        ...options,
      });
      await seedHandoff(env, "room-x", giveData("alice", ITEM, "bob"));
      await seedHandoff(
        env,
        "room-x",
        giveData("alice", "item-1", "bob", acceptedGive),
      );
      await seedHandoff(
        env,
        "room-x",
        giveData("alice", "item-2", "bob", {
          status: "cancelled",
          rowVersion: 2,
        }),
      );
      const at = (uid, itemId = ITEM) => ref(uid, "alice", itemId, "room-x");
      for (const uid of ["alice", "bob"]) {
        await denied(getDocs(handoffsOf(dbOf(env, uid), "room-x")));
        await denied(getDoc(at(uid)));
      }
      await denied(updateDoc(at("bob"), accepted("bob", 2)));
      await denied(updateDoc(at("bob"), declined("bob", 2)));
      await denied(updateDoc(at("alice"), cancelled(2)));
      await denied(updateDoc(at("bob", "item-1"), done(3)));
      await denied(
        setDoc(
          at("alice", "item-2"),
          giveData("alice", "item-2", "carol", { rowVersion: 3 }),
        ),
      );
      await denied(
        setDoc(at("alice", "item-3"), giveData("alice", "item-3", "bob")),
      );
      await denied(
        setDoc(at("carol", "item-3"), takeData("carol", "alice", "item-3")),
      );
      // The host is a member like the others for offers, and the one who tidies up.
      const host = dbOf(env, "host");
      await denied(
        setDoc(
          handoffRef(host, "room-x", "host", ITEM),
          giveData("host", ITEM, "alice"),
        ),
      );
      const all = await allowed(getDocs(handoffsOf(host, "room-x")));
      assert.equal(all.size, 3);
      const batch = writeBatch(host);
      all.docs.forEach((snapshot) => batch.delete(snapshot.ref));
      await allowed(batch.commit());
    });
  }

  it("lets a member leave an expired room and take the own offers along", async () => {
    await seedRoom(env, {
      roomId: "room-e",
      members: ["alice", "bob"],
      expired: true,
    });
    await seedHandoff(env, "room-e", giveData("alice", ITEM, "bob"));
    await allowed(
      leaveRoom(dbOf(env, "bob"), "bob", "room-e", {
        // Bob stays in the room of the other tests.
        joined: [R],
        handoffs: [["alice", ITEM]],
      }),
    );
    assert.equal(await storedHandoff("alice", ITEM, "room-e"), undefined);
  });

  it("rejects an answer that arrives after the host closed the room", async () => {
    await seedGive();
    await allowed(closeRoom(dbOf(env, "host"), R));
    await denied(updateDoc(ref("bob", "alice"), accepted("bob", 2)));
    assert.equal((await storedHandoff("alice")).status, "open");
  });

  it("rejects offers while the room is being set up", async () => {
    await seedRoom(env, {
      roomId: "room-i",
      members: ["alice"],
      status: "initializing",
    });
    await denied(
      setDoc(
        ref("alice", "alice", ITEM, "room-i"),
        giveData("alice", ITEM, "host"),
      ),
    );
    await denied(
      setDoc(
        ref("host", "host", ITEM, "room-i"),
        giveData("host", ITEM, "alice"),
      ),
    );
  });

  it("rejects every write of an offer while the server gate is off, or the room's protocol is not accepted", async () => {
    await seedGive();
    await seedGive({ itemId: "item-1", ...acceptedGive });
    await seedGive({ itemId: "item-2", status: "cancelled", rowVersion: 2 });
    const attempts = async (check) => {
      await check(
        setDoc(
          ref("carol", "carol", "new-1"),
          giveData("carol", "new-1", null),
        ),
      );
      await check(
        setDoc(
          ref("carol", "alice", "new-2"),
          takeData("carol", "alice", "new-2"),
        ),
      );
      await check(updateDoc(ref("bob", "alice"), accepted("bob", 2)));
      await check(updateDoc(ref("bob", "alice", "item-1"), done(3)));
      await check(
        setDoc(
          ref("alice", "alice", "item-2"),
          giveData("alice", "item-2", "carol", { rowVersion: 3 }),
        ),
      );
    };
    await setRuntime(env, { writesEnabled: false });
    await attempts(denied);
    await setRuntime(env, { protocolVersions: ["sharing-fs-v2"] });
    await attempts(denied);
    // Reading and tidying up do not go through the gate.
    await allowed(getDocs(handoffsOf(dbOf(env, "carol"))));
    await setRuntime(env);
    await attempts(allowed);
  });
});

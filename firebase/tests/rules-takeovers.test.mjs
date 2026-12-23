// Rules tests: takeover records (`sharing-fs-v4`) — the items of a member who
// is marked as paused, taken over without that member's answer; first come;
// an open offer to take that becomes a takeover; giving back; the holder's
// answer; and finishing the handoff that the paused member had received.
// Protocol 3.13, 3.14, 4.6, 5.12 and the negative tests of 6.2.
// Requirements: SHR-TAKE-007/008/011/012/020/021/023,
// SHR-DEC-165/188/189/197/198/212, SHR-SEC-003.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  deleteDoc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import {
  allowed,
  closeRoom,
  dbOf,
  denied,
  giveData,
  handoffPatch,
  handoffRef,
  pauseClearPatch,
  pauseData,
  pauseRef,
  readAsAdmin,
  seedHandoff,
  seedPause,
  seedRoom,
  setRuntime,
  startEnvironment,
  takeData,
  takeoverData,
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
  // Bob marked Alice as paused for the first day.
  await seedPause(env, R, "bob", "alice");
});

const R = "room-a";
const ITEM = "item-0";
const pastTime = () => Timestamp.fromMillis(Date.now() - 60_000);
/** The handoff of `holderUid` and `itemId`, as `uid` addresses it. */
const ref = (uid, holderUid, itemId = ITEM, roomId = R) =>
  handoffRef(dbOf(env, uid), roomId, holderUid, itemId);
const storedHandoff = (holderUid, itemId = ITEM, roomId = R) =>
  readAsAdmin(env, (db) => handoffRef(db, roomId, holderUid, itemId));
const unmark = (memberUid = "alice", dayKey = "1日目") =>
  allowed(
    updateDoc(
      pauseRef(dbOf(env, "host"), R, memberUid, dayKey),
      pauseClearPatch("host"),
    ),
  );

/** Bob's takeover of Alice's item, as stored. */
const seedTakeover = (over = {}, itemId = ITEM) =>
  seedHandoff(env, R, takeoverData("bob", "alice", itemId, over));
const givenBack = (rowVersion, over = {}) =>
  handoffPatch("cancelled", rowVersion, { respondedByUid: null, ...over });
const done = (rowVersion, over = {}) => handoffPatch("done", rowVersion, over);
const kept = (rowVersion, over = {}) => ({
  holderKept: true,
  rowVersion,
  updatedAt: serverTimestamp(),
  ...over,
});
const becomesTakeover = (uid, rowVersion, over = {}) =>
  handoffPatch("accepted", rowVersion, {
    kind: "takeover",
    respondedByUid: uid,
    ...over,
  });

describe("taking over (protocol 4.6, SHR-TAKE-007/008)", () => {
  it("lets a member take over an item of a member who is marked as paused", async () => {
    await allowed(
      setDoc(ref("bob", "alice"), takeoverData("bob", "alice", ITEM)),
    );
    const record = await storedHandoff("alice");
    assert.equal(record.kind, "takeover");
    assert.equal(record.status, "accepted");
    assert.equal(record.takerUid, "bob");
    assert.equal(record.createdByUid, "bob");
    assert.equal(record.respondedByUid, "bob");
    assert.equal(record.holderKept, false);
    assert.equal(record.rowVersion, 1);
    // The host's items are taken over like anyone's, and the host takes over too.
    await seedPause(env, R, "alice", "host");
    await allowed(
      setDoc(ref("carol", "host"), takeoverData("carol", "host", ITEM)),
    );
    await allowed(
      setDoc(
        ref("host", "alice", "item-1"),
        takeoverData("host", "alice", "item-1"),
      ),
    );
  });

  it("rejects a takeover from a member who is not marked", async () => {
    await denied(
      setDoc(ref("bob", "carol"), takeoverData("bob", "carol", ITEM)),
    );
    await unmark();
    await denied(
      setDoc(ref("bob", "alice"), takeoverData("bob", "alice", ITEM)),
    );
  });

  it("takes over again once the mark is set again", async () => {
    await unmark();
    await denied(
      setDoc(ref("bob", "alice"), takeoverData("bob", "alice", ITEM)),
    );
    await allowed(
      setDoc(
        pauseRef(dbOf(env, "carol"), R, "alice"),
        pauseData("carol", "alice"),
      ),
    );
    await allowed(
      setDoc(ref("bob", "alice"), takeoverData("bob", "alice", ITEM)),
    );
  });

  it("takes the mark of the same day only", async () => {
    await denied(
      setDoc(
        ref("bob", "alice"),
        takeoverData("bob", "alice", ITEM, { dayKey: "2日目" }),
      ),
    );
    await seedPause(env, R, "bob", "carol", "2日目");
    await denied(
      setDoc(ref("bob", "carol"), takeoverData("bob", "carol", ITEM)),
    );
    await allowed(
      setDoc(
        ref("bob", "carol"),
        takeoverData("bob", "carol", ITEM, { dayKey: "2日目" }),
      ),
    );
  });

  it("rejects a takeover from someone who is not in the room, even with a mark left over", async () => {
    await seedPause(env, R, "bob", "zed");
    await denied(setDoc(ref("bob", "zed"), takeoverData("bob", "zed", ITEM)));
  });

  it("rejects a record in someone else's name, and one that does not stand at once (SHR-SEC-003)", async () => {
    const forged = [
      takeoverData("carol", "alice", ITEM),
      takeoverData("bob", "alice", ITEM, { createdByUid: "alice" }),
      takeoverData("bob", "alice", ITEM, { respondedByUid: "alice" }),
      takeoverData("bob", "alice", ITEM, { respondedByUid: null }),
      takeoverData("bob", "alice", ITEM, { takerUid: null }),
      takeoverData("bob", "alice", ITEM, { status: "open" }),
      takeoverData("bob", "alice", ITEM, {
        status: "open",
        respondedByUid: null,
      }),
      takeoverData("bob", "alice", ITEM, { status: "done" }),
      takeoverData("bob", "alice", ITEM, { holderKept: true }),
      takeoverData("bob", "alice", ITEM, { rowVersion: 2 }),
      takeoverData("bob", "alice", ITEM, { createdAt: pastTime() }),
      takeoverData("bob", "alice", ITEM, { note: "mine" }),
      without(takeoverData("bob", "alice", ITEM), "holderKept"),
    ];
    for (const data of forged) await denied(setDoc(ref("bob", "alice"), data));
    // Nobody takes over from oneself.
    await denied(
      setDoc(ref("alice", "alice"), takeoverData("alice", "alice", ITEM)),
    );
    assert.equal(await storedHandoff("alice"), undefined);
  });

  it("lets only the first of two members take the same item over", async () => {
    await allowed(
      setDoc(ref("bob", "alice"), takeoverData("bob", "alice", ITEM)),
    );
    await denied(
      setDoc(ref("carol", "alice"), takeoverData("carol", "alice", ITEM)),
    );
    await denied(
      setDoc(
        ref("carol", "alice"),
        takeoverData("carol", "alice", ITEM, { rowVersion: 2 }),
      ),
    );
    assert.equal((await storedHandoff("alice")).takerUid, "bob");
  });

  it("leaves an open or accepted offer to those it is between (SHR-DEC-188)", async () => {
    const standing = [
      giveData("alice", ITEM, "carol"),
      giveData("alice", ITEM, null),
      takeData("carol", "alice", ITEM),
      giveData("alice", ITEM, "carol", {
        status: "accepted",
        respondedByUid: "carol",
        rowVersion: 2,
      }),
    ];
    for (const data of standing) {
      await seedHandoff(env, R, data);
      await denied(
        setDoc(
          ref("bob", "alice"),
          takeoverData("bob", "alice", ITEM, {
            rowVersion: data.rowVersion + 1,
          }),
        ),
      );
    }
  });

  it("makes the record in a settled document, with a new time", async () => {
    for (const [status, respondedByUid] of [
      ["declined", "carol"],
      ["cancelled", null],
      ["done", "carol"],
    ]) {
      await seedHandoff(
        env,
        R,
        giveData("alice", ITEM, "carol", {
          status,
          respondedByUid,
          rowVersion: 4,
          createdAt: pastTime(),
        }),
      );
      await denied(
        setDoc(
          ref("bob", "alice"),
          takeoverData("bob", "alice", ITEM, { rowVersion: 4 }),
        ),
      );
      await denied(
        setDoc(
          ref("bob", "alice"),
          takeoverData("bob", "alice", ITEM, {
            rowVersion: 5,
            createdAt: pastTime(),
          }),
        ),
      );
      await allowed(
        setDoc(
          ref("bob", "alice"),
          takeoverData("bob", "alice", ITEM, { rowVersion: 5 }),
        ),
      );
      const record = await storedHandoff("alice");
      assert.equal(record.kind, "takeover");
      assert.equal(record.rowVersion, 5);
      assert.equal(record.createdAt.toMillis(), record.updatedAt.toMillis());
    }
  });

  it("takes 100 records of one holder and day in one write", async () => {
    const db = dbOf(env, "bob");
    const batch = writeBatch(db);
    for (let index = 0; index < 100; index += 1)
      batch.set(
        handoffRef(db, R, "alice", `many-${index}`),
        takeoverData("bob", "alice", `many-${index}`),
      );
    await allowed(batch.commit());
    assert.equal((await storedHandoff("alice", "many-99")).takerUid, "bob");
  });

  it("takes nothing of a write in which one item is already taken", async () => {
    await seedHandoff(env, R, takeoverData("carol", "alice", "item-1"));
    const db = dbOf(env, "bob");
    const batch = writeBatch(db);
    for (const itemId of ["item-0", "item-1", "item-2"])
      batch.set(
        handoffRef(db, R, "alice", itemId),
        takeoverData("bob", "alice", itemId),
      );
    await denied(batch.commit());
    assert.equal(await storedHandoff("alice", "item-0"), undefined);
    assert.equal((await storedHandoff("alice", "item-1")).takerUid, "carol");
  });

  it("takes no record in a room that is closed, or while business writes are off", async () => {
    await setRuntime(env, { writesEnabled: false });
    await denied(
      setDoc(ref("bob", "alice"), takeoverData("bob", "alice", ITEM)),
    );
    await setRuntime(env);
    await allowed(closeRoom(dbOf(env, "host"), R));
    await denied(
      setDoc(ref("bob", "alice"), takeoverData("bob", "alice", ITEM)),
    );
  });
});

describe("an open offer to take, once the holder is marked (SHR-DEC-198)", () => {
  it("lets whoever made the offer make it stand as a takeover", async () => {
    await seedHandoff(env, R, takeData("carol", "alice", ITEM));
    await allowed(
      updateDoc(ref("carol", "alice"), becomesTakeover("carol", 2)),
    );
    const record = await storedHandoff("alice");
    assert.equal(record.kind, "takeover");
    assert.equal(record.status, "accepted");
    assert.equal(record.respondedByUid, "carol");
    assert.equal(record.takerUid, "carol");
  });

  it("rejects it without the mark, from anyone else, and with anything else changed", async () => {
    await seedHandoff(env, R, takeData("carol", "alice", ITEM));
    await denied(updateDoc(ref("bob", "alice"), becomesTakeover("bob", 2)));
    await denied(updateDoc(ref("bob", "alice"), becomesTakeover("carol", 2)));
    await denied(updateDoc(ref("carol", "alice"), becomesTakeover("alice", 2)));
    await denied(
      updateDoc(
        ref("carol", "alice"),
        becomesTakeover("carol", 2, { dayKey: "2日目" }),
      ),
    );
    await denied(
      updateDoc(
        ref("carol", "alice"),
        becomesTakeover("carol", 2, { holderKept: true }),
      ),
    );
    await denied(updateDoc(ref("carol", "alice"), becomesTakeover("carol", 3)));
    await unmark();
    await denied(updateDoc(ref("carol", "alice"), becomesTakeover("carol", 2)));
    // The holder still answers it as before.
    await allowed(
      updateDoc(
        ref("alice", "alice"),
        handoffPatch("accepted", 2, { respondedByUid: "alice" }),
      ),
    );
    assert.equal((await storedHandoff("alice")).kind, "take");
  });

  it("does not turn an offer to give, or an offer that stands, into a takeover", async () => {
    await seedHandoff(env, R, giveData("alice", ITEM, "carol"));
    await denied(updateDoc(ref("carol", "alice"), becomesTakeover("carol", 2)));
    await seedHandoff(
      env,
      R,
      takeData("carol", "alice", "item-1", {
        status: "accepted",
        respondedByUid: "alice",
        rowVersion: 2,
      }),
    );
    await denied(
      updateDoc(ref("carol", "alice", "item-1"), {
        kind: "takeover",
        rowVersion: 3,
        updatedAt: serverTimestamp(),
      }),
    );
  });
});

describe("giving back (SHR-TAKE-021, SHR-DEC-212)", () => {
  beforeEach(async () => {
    await seedTakeover();
  });

  it("lets whoever took the item over give it back, with the mark and without", async () => {
    await allowed(updateDoc(ref("bob", "alice"), givenBack(2)));
    const record = await storedHandoff("alice");
    assert.equal(record.status, "cancelled");
    assert.equal(record.respondedByUid, null);
    assert.equal(record.kind, "takeover");

    await seedTakeover({}, "item-1");
    await unmark();
    await allowed(updateDoc(ref("bob", "alice", "item-1"), givenBack(2)));
  });

  it("rejects anyone else, and a give-back that changes more", async () => {
    for (const uid of ["alice", "carol", "host"])
      await denied(updateDoc(ref(uid, "alice"), givenBack(2)));
    await denied(
      updateDoc(ref("bob", "alice"), givenBack(2, { respondedByUid: "bob" })),
    );
    await denied(
      updateDoc(ref("bob", "alice"), givenBack(2, { takerUid: "carol" })),
    );
    await denied(updateDoc(ref("bob", "alice"), givenBack(3)));
    await denied(updateDoc(ref("bob", "alice"), handoffPatch("declined", 2)));
    assert.equal((await storedHandoff("alice")).status, "accepted");
  });

  it("lets another member, or the same one, take over what was given back, while the mark stands", async () => {
    await allowed(updateDoc(ref("bob", "alice"), givenBack(2)));
    await allowed(
      setDoc(
        ref("carol", "alice"),
        takeoverData("carol", "alice", ITEM, { rowVersion: 3 }),
      ),
    );
    assert.equal((await storedHandoff("alice")).takerUid, "carol");
    await allowed(updateDoc(ref("carol", "alice"), givenBack(4)));
    await allowed(
      setDoc(
        ref("bob", "alice"),
        takeoverData("bob", "alice", ITEM, { rowVersion: 5 }),
      ),
    );
  });

  it("takes no new takeover of what was given back once the mark is off (SHR-TAKE-023)", async () => {
    await allowed(updateDoc(ref("bob", "alice"), givenBack(2)));
    await unmark();
    await denied(
      setDoc(
        ref("carol", "alice"),
        takeoverData("carol", "alice", ITEM, { rowVersion: 3 }),
      ),
    );
    // An ordinary offer is made in the same document again.
    await allowed(
      setDoc(
        ref("carol", "alice"),
        takeData("carol", "alice", ITEM, { rowVersion: 3 }),
      ),
    );
  });

  it("keeps what was taken over after the mark is off, and lets it be finished", async () => {
    await unmark();
    assert.equal((await storedHandoff("alice")).status, "accepted");
    await denied(updateDoc(ref("alice", "alice"), done(2)));
    await denied(updateDoc(ref("carol", "alice"), done(2)));
    await allowed(updateDoc(ref("bob", "alice"), done(2)));
  });
});

describe("the holder's answer (SHR-TAKE-020, SHR-DEC-197)", () => {
  beforeEach(async () => {
    await seedTakeover();
  });

  it("lets the holder tell that they keep the item, once", async () => {
    await allowed(updateDoc(ref("alice", "alice"), kept(2)));
    assert.equal((await storedHandoff("alice")).holderKept, true);
    await denied(
      updateDoc(ref("alice", "alice"), kept(3, { holderKept: false })),
    );
    await denied(updateDoc(ref("alice", "alice"), kept(3)));
    // Whoever took it over still finishes it or gives it back.
    await allowed(updateDoc(ref("bob", "alice"), givenBack(3)));
    assert.equal((await storedHandoff("alice")).holderKept, true);
  });

  it("rejects the answer from anyone else, and with anything else changed", async () => {
    for (const uid of ["bob", "carol", "host"])
      await denied(updateDoc(ref(uid, "alice"), kept(2)));
    await denied(
      updateDoc(ref("alice", "alice"), kept(2, { status: "cancelled" })),
    );
    await denied(
      updateDoc(ref("alice", "alice"), kept(2, { takerUid: "carol" })),
    );
    await denied(updateDoc(ref("alice", "alice"), kept(1)));
  });

  it("starts from no answer when the document is used again", async () => {
    await allowed(updateDoc(ref("alice", "alice"), kept(2)));
    await allowed(updateDoc(ref("bob", "alice"), givenBack(3)));
    await denied(
      setDoc(
        ref("carol", "alice"),
        takeoverData("carol", "alice", ITEM, {
          rowVersion: 4,
          holderKept: true,
        }),
      ),
    );
    await allowed(
      setDoc(
        ref("carol", "alice"),
        takeoverData("carol", "alice", ITEM, { rowVersion: 4 }),
      ),
    );
    assert.equal((await storedHandoff("alice")).holderKept, false);
  });

  it("is for a takeover only", async () => {
    await seedHandoff(
      env,
      R,
      takeData("bob", "alice", "item-1", {
        status: "accepted",
        respondedByUid: "alice",
        rowVersion: 2,
      }),
    );
    await denied(updateDoc(ref("alice", "alice", "item-1"), kept(3)));
    await denied(
      setDoc(
        ref("alice", "alice", "item-2"),
        giveData("alice", "item-2", "bob", { holderKept: true }),
      ),
    );
    await denied(
      setDoc(
        ref("alice", "alice", "item-2"),
        without(giveData("alice", "item-2", "bob"), "holderKept"),
      ),
    );
  });
});

describe("what the paused member had received (SHR-TAKE-012, SHR-DEC-189)", () => {
  // Carol gave item-1 to Alice; Alice took item-2 from Carol. Both stand.
  beforeEach(async () => {
    await seedHandoff(
      env,
      R,
      giveData("carol", "item-1", null, {
        status: "accepted",
        respondedByUid: "alice",
        rowVersion: 2,
      }),
    );
    await seedHandoff(
      env,
      R,
      takeData("alice", "carol", "item-2", {
        status: "accepted",
        respondedByUid: "carol",
        rowVersion: 2,
      }),
    );
  });

  it("lets whoever took the item over from the receiver finish the earlier handoff", async () => {
    await seedTakeover({}, "item-1");
    await seedTakeover({}, "item-2");
    await allowed(updateDoc(ref("bob", "carol", "item-1"), done(3)));
    await allowed(updateDoc(ref("bob", "carol", "item-2"), done(3)));
    assert.equal((await storedHandoff("carol", "item-1")).status, "done");
    // Carol offers the item again.
    await allowed(
      setDoc(
        ref("carol", "carol", "item-1"),
        giveData("carol", "item-1", "bob", { rowVersion: 4 }),
      ),
    );
  });

  it("rejects it from those who did not take that item over", async () => {
    await denied(updateDoc(ref("bob", "carol", "item-1"), done(3)));
    await denied(updateDoc(ref("host", "carol", "item-1"), done(3)));
    // A takeover of another item, by another member, or one that was given back.
    await seedTakeover({}, "item-0");
    await denied(updateDoc(ref("bob", "carol", "item-1"), done(3)));
    await seedHandoff(env, R, takeoverData("bob", "alice", "item-1"));
    await denied(updateDoc(ref("host", "carol", "item-1"), done(3)));
    await seedHandoff(
      env,
      R,
      takeoverData("bob", "alice", "item-2", {
        status: "cancelled",
        respondedByUid: null,
        rowVersion: 2,
      }),
    );
    await denied(updateDoc(ref("bob", "carol", "item-2"), done(3)));
    // The receiver still finishes it as before.
    await allowed(updateDoc(ref("alice", "carol", "item-2"), done(3)));
  });

  it("takes several of them in one write", async () => {
    const db = dbOf(env, "bob");
    for (let index = 0; index < 10; index += 1) {
      await seedHandoff(
        env,
        R,
        giveData("carol", `kept-${index}`, "alice", {
          status: "accepted",
          respondedByUid: "alice",
          rowVersion: 2,
        }),
      );
      await seedHandoff(env, R, takeoverData("bob", "alice", `kept-${index}`));
    }
    const batch = writeBatch(db);
    for (let index = 0; index < 10; index += 1)
      batch.update(handoffRef(db, R, "carol", `kept-${index}`), done(3));
    await allowed(batch.commit());
  });
});

describe("tidying up (protocol 5.12)", () => {
  it("lets the holder, whoever took over and the host delete the record, and nobody else", async () => {
    await seedTakeover();
    await denied(deleteDoc(ref("carol", "alice")));
    await allowed(getDoc(ref("carol", "alice")));
    await allowed(deleteDoc(ref("bob", "alice")));
    await seedTakeover();
    await allowed(deleteDoc(ref("alice", "alice")));
    await seedTakeover();
    await allowed(deleteDoc(ref("host", "alice")));
  });
});

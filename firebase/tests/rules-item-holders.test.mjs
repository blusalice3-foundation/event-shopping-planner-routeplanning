// Rules tests: items — content edits by whoever holds the item for another
// member (received in a handoff, or taken over, and not dealt with yet).
// Protocol 3.5, 3.13, 5.5 and the negative tests of 6.2.
// Requirements: SHR-DEC-262/264/265/266/267/268, SHR-ADD-004, SHR-SEC-003.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  arrayRemove,
  deleteDoc,
  deleteField,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import {
  allowed,
  asAdmin,
  contentPatch,
  dbOf,
  denied,
  giveData,
  handoffRef,
  itemData,
  itemRef,
  purchasePatch,
  readAsAdmin,
  roomRef,
  seedHandoff,
  seedMemberItem,
  seedPause,
  seedRoom,
  setRuntime,
  startEnvironment,
  takeData,
  takeoverData,
  tombstonePatch,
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
const ITEM = "item-0";
const item = (uid, itemId = ITEM) => itemRef(dbOf(env, uid), R, itemId);
const storedItem = (itemId = ITEM) =>
  readAsAdmin(env, (db) => itemRef(db, R, itemId));
/** A content edit as the app of a holder sends it: it names who the item is held from. */
const heldPatch = (uid, rowVersion, operationId, fromUid, over = {}) =>
  contentPatch(uid, rowVersion, operationId, {
    title: "fixed by the holder",
    heldFromUid: fromUid,
    ...over,
  });
/** Alice gave the item to Bob, and Bob accepted. */
const seedGiven = (itemId = ITEM, over = {}) =>
  seedHandoff(
    env,
    R,
    giveData("alice", itemId, "bob", {
      status: "accepted",
      respondedByUid: "bob",
      ...over,
    }),
  );

describe("content edits by whoever holds the item (SHR-DEC-262)", () => {
  it("lets the member who received an item edit its content", async () => {
    await seedGiven();
    await allowed(
      updateDoc(
        item("bob"),
        heldPatch("bob", 2, "op-bob-0200", "alice", {
          circle: "the right circle",
          block: "B",
          number: "21a",
          title: "the right title",
          quantity: 3,
          priorityLevel: "priority",
          url: "example.com/held",
        }),
      ),
    );
    const stored = await storedItem();
    assert.equal(stored.title, "the right title");
    assert.equal(stored.number, "21a");
    assert.equal(stored.quantity, 3);
    assert.equal(stored.url, "example.com/held");
    assert.equal(stored.heldFromUid, "alice");
    // Who added the item stays, and so does its day and its protection level.
    assert.equal(stored.createdByUid, "host");
    assert.equal(stored.eventDate, "1日目");
    assert.equal(stored.protectionLevel, null);
  });

  it("lets whoever accepted an offer to anyone edit the item, and nobody else", async () => {
    await seedHandoff(
      env,
      R,
      giveData("alice", ITEM, null, {
        status: "accepted",
        respondedByUid: "carol",
      }),
    );
    await denied(
      updateDoc(item("bob"), heldPatch("bob", 2, "op-bob-0201", "alice")),
    );
    await allowed(
      updateDoc(item("carol"), heldPatch("carol", 2, "op-carol-0201", "alice")),
    );
  });

  it("lets the taker of an accepted offer to take edit the item", async () => {
    await seedHandoff(
      env,
      R,
      takeData("bob", "alice", ITEM, {
        status: "accepted",
        respondedByUid: "alice",
      }),
    );
    await allowed(
      updateDoc(item("bob"), heldPatch("bob", 2, "op-bob-0202", "alice")),
    );
    // The holder who agreed is not the one who has the item now.
    await denied(
      updateDoc(item("alice"), heldPatch("alice", 3, "op-alice-0202", "alice")),
    );
  });

  it("lets whoever took an item over edit it, an item from a sheet included (SHR-DEC-264)", async () => {
    await asAdmin(env, (db) =>
      updateDoc(itemRef(db, R, ITEM), {
        source: "spreadsheet",
        sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef",
        protectionLevel: "none",
      }),
    );
    await seedPause(env, R, "carol", "alice");
    await seedHandoff(env, R, takeoverData("bob", "alice", ITEM));
    await allowed(
      updateDoc(item("bob"), heldPatch("bob", 2, "op-bob-0203", "alice")),
    );
    const stored = await storedItem();
    assert.equal(stored.source, "spreadsheet");
    assert.equal(stored.protectionLevel, "none");
    // The paused member told that they keep the item: both have it, and the
    // one who took it over still edits it.
    await asAdmin(env, (db) =>
      updateDoc(handoffRef(db, R, "alice", ITEM), { holderKept: true }),
    );
    await allowed(
      updateDoc(
        item("bob"),
        heldPatch("bob", 3, "op-bob-0204", "alice", { title: "again" }),
      ),
    );
  });

  it("lets whoever took an item over from the one who had received it edit it", async () => {
    // Alice gave the item to Bob; Bob is marked as paused; Carol took it over.
    await seedGiven();
    await seedPause(env, R, "alice", "bob");
    await seedHandoff(env, R, takeoverData("carol", "bob", ITEM));
    await allowed(
      updateDoc(item("carol"), heldPatch("carol", 2, "op-carol-0205", "bob")),
    );
    // Not by naming the first handoff, which is Bob's.
    await denied(
      updateDoc(item("carol"), heldPatch("carol", 3, "op-carol-0206", "alice")),
    );
  });
});

describe("what a holder does not change (SHR-DEC-265/266)", () => {
  beforeEach(async () => {
    await seedGiven();
  });

  it("rejects a change of the day, the protection level and where the item came from", async () => {
    const rejected = [
      { eventDate: "2日目" },
      { protectionLevel: "none" },
      { protectionLevel: "deletable" },
      { protectionLevel: "full" },
      { source: "app" },
      { source: "spreadsheet" },
      { sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef" },
      { createdByUid: "bob" },
    ];
    for (const [index, over] of rejected.entries())
      await denied(
        updateDoc(
          item("bob"),
          heldPatch("bob", 2, `op-bob-021${index}`, "alice", over),
        ),
      );
    assert.equal((await storedItem()).rowVersion, 1);
  });

  it("rejects the holder removing the item", async () => {
    await denied(
      updateDoc(
        item("bob"),
        tombstonePatch("bob", 2, "op-bob-0220", { heldFromUid: "alice" }),
      ),
    );
    await denied(deleteDoc(item("bob")));
    assert.equal((await storedItem()).deleted, false);
  });

  it("rejects a change of the purchase record under the holder's content edit", async () => {
    const rejected = [
      { purchaseStatus: "Purchased" },
      { price: 800 },
      { remarks: "note" },
      { purchaseUpdatedByUid: "bob" },
    ];
    for (const [index, over] of rejected.entries())
      await denied(
        updateDoc(
          item("bob"),
          heldPatch("bob", 2, `op-bob-023${index}`, "alice", over),
        ),
      );
  });

  it("still takes the holder's purchase record, with the raise of the protection", async () => {
    await asAdmin(env, (db) =>
      updateDoc(itemRef(db, R, ITEM), { protectionLevel: "none" }),
    );
    await allowed(
      updateDoc(
        item("bob"),
        purchasePatch("bob", 2, "op-bob-0240", {
          protectionLevel: "deletable",
        }),
      ),
    );
    await allowed(
      updateDoc(item("bob"), heldPatch("bob", 3, "op-bob-0241", "alice")),
    );
    assert.equal((await storedItem()).protectionLevel, "deletable");
  });
});

describe("the handoff that proves the holding (SHR-DEC-267/268)", () => {
  it("rejects the edit without the name of who the item is held from, or with a wrong one", async () => {
    await seedGiven();
    await denied(
      updateDoc(
        item("bob"),
        contentPatch("bob", 2, "op-bob-0250", { title: "no name" }),
      ),
    );
    for (const [index, from] of ["carol", "bob", "host", "", 7, null].entries())
      await denied(
        updateDoc(item("bob"), heldPatch("bob", 2, `op-bob-026${index}`, from)),
      );
    await denied(
      updateDoc(
        item("bob"),
        heldPatch("bob", 2, "op-bob-0267", "a".repeat(129)),
      ),
    );
  });

  it("rejects the edit of another item than the one that was handed over", async () => {
    await seedGiven("item-1");
    await denied(
      updateDoc(item("bob"), heldPatch("bob", 2, "op-bob-0270", "alice")),
    );
    await allowed(
      updateDoc(
        item("bob", "item-1"),
        heldPatch("bob", 2, "op-bob-0271", "alice"),
      ),
    );
  });

  it("does not take a handoff of an item whose ID ends like this one's", async () => {
    // Bob holds "x_item-0" from Alice: the document `alice_x_item-0`. Named as
    // "alice_x" for "item-0" it is the same path, and not this item's handoff.
    await seedGiven("x_item-0");
    await denied(
      updateDoc(item("bob"), heldPatch("bob", 2, "op-bob-0280", "alice_x")),
    );
  });

  it("rejects the edit unless the handoff is accepted and not done", async () => {
    for (const [index, status] of [
      "open",
      "declined",
      "cancelled",
      "done",
    ].entries()) {
      await seedGiven(ITEM, {
        status,
        respondedByUid:
          status === "open" || status === "cancelled" ? null : "bob",
      });
      await denied(
        updateDoc(
          item("bob"),
          heldPatch("bob", 2, `op-bob-029${index}`, "alice"),
        ),
      );
    }
    await seedGiven();
    await allowed(
      updateDoc(item("bob"), heldPatch("bob", 2, "op-bob-0295", "alice")),
    );
  });

  it("rejects the edit of a member who gave the item away, of another member, and of one who left", async () => {
    await seedGiven();
    await denied(
      updateDoc(item("alice"), heldPatch("alice", 2, "op-alice-0300", "alice")),
    );
    await denied(
      updateDoc(item("carol"), heldPatch("carol", 2, "op-carol-0300", "alice")),
    );
    await asAdmin(env, (db) =>
      updateDoc(roomRef(db, R), { memberUids: arrayRemove("bob") }),
    );
    await denied(
      updateDoc(item("bob"), heldPatch("bob", 2, "op-bob-0300", "alice")),
    );
  });

  it("rejects the edit while the server gate is closed, and of a removed item", async () => {
    await seedGiven();
    await setRuntime(env, { writesEnabled: false });
    await denied(
      updateDoc(item("bob"), heldPatch("bob", 2, "op-bob-0310", "alice")),
    );
    await setRuntime(env);
    await allowed(
      updateDoc(item("host"), tombstonePatch("host", 2, "op-host-0310")),
    );
    await denied(
      updateDoc(item("bob"), heldPatch("bob", 3, "op-bob-0311", "alice")),
    );
  });

  it("takes ten edits of held items in one write (protocol 6.3)", async () => {
    // Each edit makes the rules read one more handoff, next to the room and
    // the runtime settings: the app sends ten of them at once at most.
    const MANY = "room-many";
    await seedRoom(env, {
      roomId: MANY,
      members: ["alice", "bob"],
      items: 30,
      layoutDays: ["1日目"],
    });
    for (let index = 0; index < 30; index += 1)
      await seedHandoff(
        env,
        MANY,
        takeoverData("bob", "alice", `item-${index}`),
      );
    const db = dbOf(env, "bob");
    const edits = (from, count) => {
      const batch = writeBatch(db);
      for (let index = from; index < from + count; index += 1)
        batch.update(
          itemRef(db, MANY, `item-${index}`),
          heldPatch(
            "bob",
            2,
            `op-bob-04${String(index).padStart(2, "0")}`,
            "alice",
          ),
        );
      return batch.commit();
    };
    await allowed(edits(0, 10));
    const stored = await readAsAdmin(env, (admin) =>
      itemRef(admin, MANY, "item-9"),
    );
    assert.equal(stored.title, "fixed by the holder");
    assert.equal(stored.heldFromUid, "alice");
    // Twenty untouched ones in one write are more than the rules may read
    // for; the same items go through ten at a time.
    await denied(edits(10, 20));
    await allowed(edits(10, 10));
    await allowed(edits(20, 10));
  });
});

describe("the name of who an item was held from, afterwards (SHR-DEC-268)", () => {
  beforeEach(async () => {
    await seedGiven();
    await allowed(
      updateDoc(item("bob"), heldPatch("bob", 2, "op-bob-0320", "alice")),
    );
  });

  it("stays through the edits of everybody else, and gives nobody a right", async () => {
    await allowed(
      updateDoc(item("carol"), purchasePatch("carol", 3, "op-carol-0320")),
    );
    await allowed(
      updateDoc(
        item("host"),
        contentPatch("host", 4, "op-host-0320", { title: "by the host" }),
      ),
    );
    assert.equal((await storedItem()).heldFromUid, "alice");
    // Bob dealt with the item: the handoff is done, and the name left in the
    // item lets him edit it no more.
    await seedGiven(ITEM, { status: "done" });
    await denied(
      updateDoc(
        item("bob"),
        contentPatch("bob", 5, "op-bob-0321", { title: "after it was done" }),
      ),
    );
    await denied(
      updateDoc(item("bob"), heldPatch("bob", 5, "op-bob-0322", "alice")),
    );
  });

  it("is not changed by the host, by whoever added the item, or under a purchase record", async () => {
    await denied(
      updateDoc(
        item("host"),
        contentPatch("host", 3, "op-host-0330", { heldFromUid: "carol" }),
      ),
    );
    await denied(
      updateDoc(
        item("host"),
        contentPatch("host", 3, "op-host-0331", { heldFromUid: deleteField() }),
      ),
    );
    await denied(
      updateDoc(
        item("carol"),
        purchasePatch("carol", 3, "op-carol-0330", { heldFromUid: "carol" }),
      ),
    );
    await seedMemberItem(env, R, "carol", "added-1");
    await denied(
      updateDoc(
        item("carol", "added-1"),
        contentPatch("carol", 2, "op-carol-0331", {
          title: "mine",
          heldFromUid: "alice",
        }),
      ),
    );
    await allowed(
      updateDoc(
        item("carol", "added-1"),
        contentPatch("carol", 2, "op-carol-0332", { title: "mine" }),
      ),
    );
  });

  it("is not written when an item is created", async () => {
    await denied(
      setDoc(
        item("host", "new-1"),
        itemData("host", 5, { heldFromUid: "alice" }),
      ),
    );
    await allowed(setDoc(item("host", "new-1"), itemData("host", 5)));
  });

  it("is replaced by the next holder's edit", async () => {
    // Bob is marked as paused, and Carol takes the item over from him.
    await seedPause(env, R, "alice", "bob");
    await seedHandoff(env, R, takeoverData("carol", "bob", ITEM));
    await allowed(
      updateDoc(item("carol"), heldPatch("carol", 3, "op-carol-0340", "bob")),
    );
    assert.equal((await storedItem()).heldFromUid, "bob");
  });
});

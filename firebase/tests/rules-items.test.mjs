// Rules tests: items — creation by the host and by members, purchase records,
// content edits by the host and by whoever added the item, first-come, retries,
// limits, and access after a room ended.
// Protocol 2, 3.3, 3.5, 5.4, 5.5, 7 and the negative tests of 6.2.
// Requirements: SHR-DATA-002/005/006, SHR-SYNC-002/003/006/009/010/011,
// SHR-LIFE-002/004/005, SHR-SEC-003/005/006/007, SHR-ID-003,
// SHR-ADD-001/003/004/005/010, SHR-DEC-057/058.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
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
import {
  addMemberItem,
  allowed,
  anonymousDb,
  applyPurchase,
  asAdmin,
  closeRoom,
  contentPatch,
  dbOf,
  denied,
  INVITE_A,
  itemData,
  itemRef,
  joinRoom,
  leaveRoom,
  memberData,
  memberItemData,
  memberRef,
  purchasePatch,
  readAsAdmin,
  removeMember,
  seedAddedItemIds,
  seedInvite,
  seedMemberItem,
  seedRoom,
  setRuntime,
  startEnvironment,
  tombstonePatch,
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
    members: ["alice", "bob"],
    items: 4,
  });
});

const R = "room-a";
const pastTime = () => Timestamp.fromMillis(Date.now() - 60_000);
const storedItem = (itemId) => readAsAdmin(env, (db) => itemRef(db, R, itemId));
/** What the member's document lists as the items the member added. */
const addedOf = async (uid, roomId = R) =>
  (await readAsAdmin(env, (db) => memberRef(db, roomId, uid))).addedItemIds;

describe("item creation by the host (SHR-DATA-002)", () => {
  it("lets the host add items while the room is initializing or open", async () => {
    await seedRoom(env, { roomId: "room-i", status: "initializing" });
    const db = dbOf(env, "host");
    await allowed(setDoc(itemRef(db, "room-i", "new-1"), itemData("host", 1)));
    await allowed(setDoc(itemRef(db, R, "new-1"), itemData("host", 1)));
    await allowed(
      setDoc(
        itemRef(db, R, "c2f6f3a0-0b1e-4b7a-9d3c-0d6f5a1b2c3d"),
        itemData("host", 2),
      ),
    );
    // The host is recorded as who added the item; the host's own list is not used.
    assert.equal((await storedItem("new-1")).createdByUid, "host");
    assert.deepEqual(await addedOf("host"), []);
    assert.deepEqual(await addedOf("host", "room-i"), []);
  });

  it("rejects an item written alone by a member, an outsider, or without login", async () => {
    await denied(
      setDoc(itemRef(dbOf(env, "alice"), R, "new-1"), itemData("alice", 1)),
    );
    await denied(
      setDoc(itemRef(dbOf(env, "alice"), R, "new-1"), itemData("host", 1)),
    );
    await denied(
      setDoc(itemRef(dbOf(env, "mallory"), R, "new-1"), itemData("mallory", 1)),
    );
    await denied(
      setDoc(itemRef(anonymousDb(env), R, "new-1"), itemData("host", 1)),
    );
  });

  it("rejects an item in a closed or expired room", async () => {
    await seedRoom(env, { roomId: "room-c", status: "closed" });
    await seedRoom(env, { roomId: "room-e", expired: true });
    const db = dbOf(env, "host");
    await denied(setDoc(itemRef(db, "room-c", "new-1"), itemData("host", 1)));
    await denied(setDoc(itemRef(db, "room-e", "new-1"), itemData("host", 1)));
  });

  const rejected = [
    ["a row version other than 1", { rowVersion: 2 }],
    ["a tombstone at creation", { deleted: true }],
    ["an operation kind other than create", { lastOperationKind: "content" }],
    ["another account as the writer", { updatedByUid: "alice" }],
    ["another account as who added it", { createdByUid: "alice" }],
    ["nobody as who added it", { createdByUid: null }],
    ["a client time as updatedAt", { updatedAt: pastTime() }],
    [
      "another account as the purchase writer",
      { purchaseUpdatedByUid: "alice" },
    ],
    ["a client time as purchaseUpdatedAt", { purchaseUpdatedAt: pastTime() }],
    ["a url of 2,001 characters", { url: "x".repeat(2001) }],
    ["a url that is not text", { url: null }],
    ["an unknown protection level", { protectionLevel: "locked" }],
    ["a protection level that is empty text", { protectionLevel: "" }],
    ["an unknown source", { source: "import" }],
    [
      "a sheet fingerprint of 65 characters",
      { sheetIdentityFingerprint: "x".repeat(65) },
    ],
    ["a sheet fingerprint that is a number", { sheetIdentityFingerprint: 5 }],
    ["an order index", { orderIndex: 3 }],
    ["a postponed flag", { postponed: true }],
    ["quantity 0", { quantity: 0 }],
    ["quantity 1000", { quantity: 1000 }],
    ["a fractional quantity", { quantity: 1.5 }],
    ["a quantity that is text", { quantity: "2" }],
    ["a negative price", { price: -1 }],
    ["a price over the limit", { price: 10_000_000 }],
    ["a price that is text", { price: "500" }],
    ["an unknown purchase status", { purchaseStatus: "Stolen" }],
    ["an unknown priority level", { priorityLevel: "urgent" }],
    ["a circle of 201 characters", { circle: "x".repeat(201) }],
    ["a title of 401 characters", { title: "x".repeat(401) }],
    ["remarks of 2,001 characters", { remarks: "x".repeat(2001) }],
    ["a block of 41 characters", { block: "x".repeat(41) }],
    ["a number of 41 characters", { number: "x".repeat(41) }],
    ["an event date of 41 characters", { eventDate: "x".repeat(41) }],
    ["a title that is not text", { title: 5 }],
    ["an operation ID of 7 characters", { lastOperationId: "x".repeat(7) }],
    ["an operation ID of 65 characters", { lastOperationId: "x".repeat(65) }],
    [
      "a limited quantity without the limited status",
      { limitedPurchasedQuantity: 1 },
    ],
  ];
  for (const [name, over] of rejected) {
    it(`rejects an item with ${name} (SHR-DATA-005)`, async () => {
      await denied(
        setDoc(
          itemRef(dbOf(env, "host"), R, "new-1"),
          itemData("host", 1, over),
        ),
      );
    });
  }

  it("rejects an item that lacks a required field", async () => {
    const db = dbOf(env, "host");
    await denied(
      setDoc(itemRef(db, R, "new-1"), without(itemData("host", 1), "remarks")),
    );
    await denied(
      setDoc(
        itemRef(db, R, "new-2"),
        without(itemData("host", 1), "priorityLevel"),
      ),
    );
    // sharing-fs-v2: the four fields a device is restored from are required.
    for (const [index, key] of [
      "url",
      "protectionLevel",
      "source",
      "sheetIdentityFingerprint",
    ].entries()) {
      await denied(
        setDoc(
          itemRef(db, R, `new-v2-${index}`),
          without(itemData("host", 1), key),
        ),
      );
    }
    // sharing-fs-v3: who added the item is required as well.
    await denied(
      setDoc(
        itemRef(db, R, "new-v3"),
        without(itemData("host", 1), "createdByUid"),
      ),
    );
  });

  it("accepts the URL, the protection level and the sheet provenance (SHR-DEV-001)", async () => {
    const db = dbOf(env, "host");
    await allowed(
      setDoc(
        itemRef(db, R, "new-1"),
        itemData("host", 1, {
          url: "https://example.com/item?id=1",
          protectionLevel: "full",
          source: "spreadsheet",
          sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef",
        }),
      ),
    );
    // The URL is text for the rules: one without a scheme, or with another one, is stored.
    for (const [index, url] of [
      "example.com/page",
      "//example.com/page",
      "javascript:alert(1)",
      "あ".repeat(2000),
    ].entries()) {
      await allowed(
        setDoc(
          itemRef(db, R, `new-url-${index}`),
          itemData("host", 2 + index, { url }),
        ),
      );
    }
    for (const [index, protectionLevel] of [
      "deletable",
      "none",
      null,
    ].entries()) {
      await allowed(
        setDoc(
          itemRef(db, R, `new-level-${index}`),
          itemData("host", 10 + index, {
            protectionLevel,
            source: "app",
            sheetIdentityFingerprint: "x".repeat(64),
          }),
        ),
      );
    }
  });

  it("accepts the limits themselves", async () => {
    await allowed(
      setDoc(
        itemRef(dbOf(env, "host"), R, "new-1"),
        itemData("host", 1, {
          circle: "あ".repeat(200),
          title: "あ".repeat(400),
          remarks: "あ".repeat(2000),
          block: "あ".repeat(40),
          number: "あ".repeat(40),
          eventDate: "あ".repeat(40),
          quantity: 999,
          price: 9_999_999,
          lastOperationId: "x".repeat(64),
        }),
      ),
    );
    await allowed(
      setDoc(
        itemRef(dbOf(env, "host"), R, "new-2"),
        itemData("host", 2, {
          price: null,
          quantity: 1,
          lastOperationId: "x".repeat(8),
        }),
      ),
    );
  });

  it("counts text in UTF-16 units, as the app does (protocol chapter 2)", async () => {
    // "😀" and "𠮷" are one character and two UTF-16 units each. The emulator
    // counts units, which is how the app counts (`String.length`).
    const db = dbOf(env, "host");
    assert.equal("😀".repeat(100).length, 200);
    await allowed(
      setDoc(
        itemRef(db, R, "new-1"),
        itemData("host", 1, { circle: "😀".repeat(100) }),
      ),
    );
    await denied(
      setDoc(
        itemRef(db, R, "new-2"),
        itemData("host", 2, { circle: "😀".repeat(101) }),
      ),
    );
    await allowed(
      setDoc(
        itemRef(db, R, "new-3"),
        itemData("host", 3, { block: "𠮷".repeat(20) }),
      ),
    );
    await denied(
      setDoc(
        itemRef(db, R, "new-4"),
        itemData("host", 4, { block: "𠮷".repeat(21) }),
      ),
    );
  });
});

describe("item reads (SHR-SEC-005, SHR-SYNC-010)", () => {
  it("lets members read all items and those changed since a time", async () => {
    const db = dbOf(env, "alice");
    const all = await allowed(
      getDocs(collection(db, `sharingRooms/${R}/items`)),
    );
    assert.equal(all.size, 4);
    await allowed(getDoc(itemRef(db, R, "item-0")));
    await allowed(
      getDocs(
        query(
          collection(db, `sharingRooms/${R}/items`),
          where("updatedAt", ">=", Timestamp.fromMillis(0)),
        ),
      ),
    );
  });

  it("rejects members of another room, outsiders, and requests without login", async () => {
    await seedRoom(env, {
      roomId: "room-b",
      host: "host-b",
      members: ["carol"],
      items: 1,
    });
    for (const db of [
      dbOf(env, "carol"),
      dbOf(env, "host-b"),
      anonymousDb(env),
    ]) {
      await denied(getDocs(collection(db, `sharingRooms/${R}/items`)));
      await denied(getDoc(itemRef(db, R, "item-0")));
    }
    await denied(
      updateDoc(
        itemRef(dbOf(env, "carol"), R, "item-0"),
        purchasePatch("carol", 2, "op-other-room-1"),
      ),
    );
    await denied(
      getDocs(collection(dbOf(env, "alice"), "sharingRooms/room-b/items")),
    );
  });
});

describe("purchase records: every member (protocol 5.4, SHR-SYNC-009)", () => {
  const item = (uid, itemId = "item-0") => itemRef(dbOf(env, uid), R, itemId);

  it("lets a member change the four purchase fields, one version at a time", async () => {
    await allowed(
      updateDoc(item("alice"), purchasePatch("alice", 2, "op-alice-0001")),
    );
    await allowed(
      updateDoc(
        item("bob"),
        purchasePatch("bob", 3, "op-bob-0001", { price: 700, remarks: "note" }),
      ),
    );
    await allowed(
      updateDoc(
        item("alice"),
        purchasePatch("alice", 4, "op-alice-0002", {
          purchaseStatus: "LimitedPurchase",
          limitedPurchasedQuantity: 1,
        }),
      ),
    );
    await allowed(
      updateDoc(
        item("host"),
        purchasePatch("host", 5, "op-host-0001", {
          purchaseStatus: "SoldOut",
          limitedPurchasedQuantity: null,
        }),
      ),
    );
    const stored = await storedItem("item-0");
    assert.equal(stored.rowVersion, 5);
    assert.equal(stored.purchaseUpdatedByUid, "host");
    assert.equal(
      stored.updatedAt.toMillis(),
      stored.purchaseUpdatedAt.toMillis(),
    );
  });

  it("rejects a version that does not advance by exactly 1 (SHR-SYNC-006)", async () => {
    await allowed(
      updateDoc(item("alice"), purchasePatch("alice", 2, "op-alice-0001")),
    );
    await denied(
      updateDoc(item("alice"), purchasePatch("alice", 2, "op-alice-0002")),
    );
    await denied(
      updateDoc(item("alice"), purchasePatch("alice", 4, "op-alice-0003")),
    );
    await denied(
      updateDoc(item("alice"), purchasePatch("alice", 1, "op-alice-0004")),
    );
    // Bob still believes the item is at version 1.
    await denied(
      updateDoc(item("bob"), purchasePatch("bob", 2, "op-bob-0001")),
    );
  });

  it("rejects a forged writer or a client time (SHR-SEC-003)", async () => {
    const forged = [
      { updatedByUid: "bob" },
      { purchaseUpdatedByUid: "bob" },
      { purchaseUpdatedByUid: null },
      { updatedAt: pastTime() },
      { purchaseUpdatedAt: pastTime() },
      { purchaseUpdatedAt: null },
    ];
    for (const [index, over] of forged.entries()) {
      await denied(
        updateDoc(
          item("alice"),
          purchasePatch("alice", 2, `op-forged-000${index}`, over),
        ),
      );
    }
  });

  it("rejects a member changing the content under a purchase operation (SHR-DATA-002)", async () => {
    const content = [
      { title: "changed" },
      { circle: "changed" },
      { quantity: 9 },
      { block: "Z" },
      { number: "99z" },
      { eventDate: "2日目" },
      { priorityLevel: "highest" },
      { deleted: true },
      { url: "https://example.com" },
      { source: "app" },
      { sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef" },
      // The seeded items have no level and no source: only "deletable" is a raise.
      { protectionLevel: "full" },
      { protectionLevel: "none" },
      { createdByUid: "alice" },
    ];
    for (const [index, over] of content.entries()) {
      await denied(
        updateDoc(
          item("alice"),
          purchasePatch("alice", 2, `op-content-000${index}`, over),
        ),
      );
    }
  });

  it("rejects a member claiming a content or delete operation on an item someone else added", async () => {
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0010", { title: "changed" }),
      ),
    );
    await denied(
      updateDoc(item("alice"), contentPatch("alice", 2, "op-alice-0011")),
    );
    await denied(
      updateDoc(item("alice"), tombstonePatch("alice", 2, "op-alice-0012")),
    );
    await denied(
      updateDoc(
        item("alice"),
        purchasePatch("alice", 2, "op-alice-0013", {
          lastOperationKind: "create",
        }),
      ),
    );
    await denied(deleteDoc(item("alice")));
  });

  it("checks the purchase status with the limited quantity (SHR-SYNC-009)", async () => {
    const invalid = [
      { purchaseStatus: "Stolen" },
      { purchaseStatus: "LimitedPurchase" },
      { purchaseStatus: "LimitedPurchase", limitedPurchasedQuantity: 0 },
      // The planned quantity of the seeded items is 2: the limited quantity must be less.
      { purchaseStatus: "LimitedPurchase", limitedPurchasedQuantity: 2 },
      { purchaseStatus: "LimitedPurchase", limitedPurchasedQuantity: 3 },
      { purchaseStatus: "LimitedPurchase", limitedPurchasedQuantity: 0.5 },
      { purchaseStatus: "Purchased", limitedPurchasedQuantity: 1 },
      { purchaseStatus: "None", limitedPurchasedQuantity: 1 },
    ];
    for (const [index, over] of invalid.entries()) {
      await denied(
        updateDoc(
          item("alice"),
          purchasePatch("alice", 2, `op-status-000${index}`, over),
        ),
      );
    }
    for (const [index, status] of [
      "Purchased",
      "SoldOut",
      "Absent",
      "Postpone",
      "Late",
      "None",
    ].entries()) {
      await allowed(
        updateDoc(
          item("alice"),
          purchasePatch("alice", index + 2, `op-status-ok-0${index}`, {
            purchaseStatus: status,
          }),
        ),
      );
    }
  });

  it("checks the price, the remarks and unknown fields (SHR-DATA-005)", async () => {
    const invalid = [
      { price: -1 },
      { price: 10_000_000 },
      { price: "700" },
      { remarks: "x".repeat(2001) },
      { remarks: 5 },
      { orderIndex: 3 },
      { assignedTo: "bob" },
      { lastOperationId: "short" },
    ];
    for (const [index, over] of invalid.entries()) {
      await denied(
        updateDoc(
          item("alice"),
          purchasePatch("alice", 2, `op-value-000${index}`, over),
        ),
      );
    }
    await allowed(
      updateDoc(
        item("alice"),
        purchasePatch("alice", 2, "op-value-ok-1", {
          price: null,
          remarks: "x".repeat(2000),
        }),
      ),
    );
  });

  it("rejects an outsider, a request without login, and a full overwrite", async () => {
    await denied(
      updateDoc(item("mallory"), purchasePatch("mallory", 2, "op-mal-0001")),
    );
    await denied(
      updateDoc(
        itemRef(anonymousDb(env), R, "item-0"),
        purchasePatch("alice", 2, "op-anon-0001"),
      ),
    );
    await denied(setDoc(item("alice"), itemData("alice", 0)));
  });
});

// 購入を記録した端末は、保護を「none」から「deletable」へ上げる。rules が通すのは、その上げ方だけ。
describe("the protection level under a purchase update (protocol 5.4, SHR-DEV-003)", () => {
  const seedLevel = (roomId, item) =>
    seedRoom(env, { roomId, members: ["alice"], items: 1, item });
  const raise = (uid, roomId, operationId, over = {}) =>
    updateDoc(
      itemRef(dbOf(env, uid), roomId, "item-0"),
      purchasePatch(uid, 2, operationId, {
        protectionLevel: "deletable",
        ...over,
      }),
    );

  it("lets a member raise it from none, and from no level when the item is not from the app", async () => {
    await seedLevel("room-none", { protectionLevel: "none", source: "app" });
    await seedLevel("room-sheet", { source: "spreadsheet" });
    await seedLevel("room-plain", {});
    await allowed(raise("alice", "room-none", "op-raise-0001"));
    await allowed(raise("alice", "room-sheet", "op-raise-0002"));
    await allowed(raise("host", "room-plain", "op-raise-0003"));
    const stored = await readAsAdmin(env, (db) =>
      itemRef(db, "room-none", "item-0"),
    );
    assert.equal(stored.protectionLevel, "deletable");
    assert.equal(stored.purchaseStatus, "Purchased");
  });

  it("lets the raise stand alone, without a change of the purchase record", async () => {
    await seedLevel("room-none", { protectionLevel: "none" });
    await allowed(
      raise("alice", "room-none", "op-raise-0010", { purchaseStatus: "None" }),
    );
  });

  it("rejects a raise of an item that is fully protected, by its level or as added in the app", async () => {
    await seedLevel("room-full", { protectionLevel: "full" });
    await seedLevel("room-app", { source: "app" });
    await denied(raise("alice", "room-full", "op-raise-0020"));
    await denied(raise("host", "room-full", "op-raise-0021"));
    await denied(raise("alice", "room-app", "op-raise-0022"));
  });

  it("rejects every other change of the level under a purchase update", async () => {
    await seedLevel("room-del", { protectionLevel: "deletable" });
    await seedLevel("room-none", { protectionLevel: "none" });
    const patch = (uid, roomId, operationId, protectionLevel) =>
      updateDoc(
        itemRef(dbOf(env, uid), roomId, "item-0"),
        purchasePatch(uid, 2, operationId, { protectionLevel }),
      );
    await denied(patch("alice", "room-del", "op-level-0001", "none"));
    await denied(patch("alice", "room-del", "op-level-0002", "full"));
    await denied(patch("alice", "room-del", "op-level-0003", null));
    await denied(patch("host", "room-del", "op-level-0004", "none"));
    await denied(patch("alice", "room-none", "op-level-0005", "full"));
    await denied(patch("alice", "room-none", "op-level-0006", null));
    // The level as it is: an ordinary purchase update.
    await allowed(patch("alice", "room-del", "op-level-0007", "deletable"));
  });
});

describe("content edits and tombstones by the host (protocol 5.5, SHR-DATA-006)", () => {
  const hostItem = (itemId = "item-0") => itemRef(dbOf(env, "host"), R, itemId);

  it("lets the host edit the content without touching the purchase record", async () => {
    await allowed(
      updateDoc(
        itemRef(dbOf(env, "alice"), R, "item-0"),
        purchasePatch("alice", 2, "op-alice-0001"),
      ),
    );
    await allowed(
      updateDoc(
        hostItem(),
        contentPatch("host", 3, "op-host-0001", {
          title: "new title",
          circle: "renamed",
          quantity: 5,
          priorityLevel: "highest",
        }),
      ),
    );
    const stored = await storedItem("item-0");
    assert.equal(stored.purchaseUpdatedByUid, "alice");
    assert.equal(stored.purchaseStatus, "Purchased");
    assert.equal(stored.updatedByUid, "host");
  });

  it("lets the host change the URL, the protection level and the sheet provenance (SHR-DEV-001)", async () => {
    await allowed(
      updateDoc(
        hostItem(),
        contentPatch("host", 2, "op-host-0050", {
          url: "example.com/new",
          protectionLevel: "full",
          source: "spreadsheet",
          sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef",
        }),
      ),
    );
    // Any level, in any direction: the host's own choice.
    await allowed(
      updateDoc(
        hostItem(),
        contentPatch("host", 3, "op-host-0051", { protectionLevel: "none" }),
      ),
    );
    await allowed(
      updateDoc(
        hostItem(),
        contentPatch("host", 4, "op-host-0052", {
          protectionLevel: null,
          url: "",
          source: null,
          sheetIdentityFingerprint: null,
        }),
      ),
    );
    await denied(
      updateDoc(
        hostItem(),
        contentPatch("host", 5, "op-host-0053", { url: "x".repeat(2001) }),
      ),
    );
    await denied(
      updateDoc(
        hostItem(),
        contentPatch("host", 5, "op-host-0054", { protectionLevel: "locked" }),
      ),
    );
  });

  it("rejects the host changing who added an item (SHR-ADD-003)", async () => {
    await seedMemberItem(env, R, "alice", "added-1");
    await denied(
      updateDoc(
        hostItem(),
        contentPatch("host", 2, "op-host-0060", { createdByUid: "alice" }),
      ),
    );
    await denied(
      updateDoc(
        hostItem("added-1"),
        contentPatch("host", 2, "op-host-0061", { createdByUid: "host" }),
      ),
    );
    await denied(
      updateDoc(
        hostItem("added-1"),
        tombstonePatch("host", 2, "op-host-0062", { createdByUid: "host" }),
      ),
    );
    await denied(
      updateDoc(
        hostItem(),
        contentPatch("host", 2, "op-host-0063", {
          createdByUid: deleteField(),
        }),
      ),
    );
  });

  it("rejects a content edit that also changes the purchase record", async () => {
    const purchase = [
      { purchaseStatus: "Purchased" },
      { price: 1 },
      { remarks: "x" },
      { purchaseUpdatedByUid: "host" },
    ];
    for (const [index, over] of purchase.entries()) {
      await denied(
        updateDoc(
          hostItem(),
          contentPatch("host", 2, `op-host-001${index}`, over),
        ),
      );
    }
  });

  it("rejects a planned quantity that the limited quantity no longer fits", async () => {
    await allowed(
      updateDoc(
        hostItem(),
        purchasePatch("host", 2, "op-host-0020", {
          purchaseStatus: "LimitedPurchase",
          limitedPurchasedQuantity: 1,
        }),
      ),
    );
    await denied(
      updateDoc(
        hostItem(),
        contentPatch("host", 3, "op-host-0021", { quantity: 1 }),
      ),
    );
  });

  it("keeps a tombstone: no further update, and no physical delete while open", async () => {
    await allowed(
      updateDoc(hostItem(), tombstonePatch("host", 2, "op-host-0030")),
    );
    const stored = await storedItem("item-0");
    assert.equal(stored.deleted, true);
    await denied(
      updateDoc(
        itemRef(dbOf(env, "alice"), R, "item-0"),
        purchasePatch("alice", 3, "op-alice-0030"),
      ),
    );
    await denied(
      updateDoc(
        hostItem(),
        contentPatch("host", 3, "op-host-0031", { title: "back" }),
      ),
    );
    await denied(
      updateDoc(
        hostItem(),
        contentPatch("host", 3, "op-host-0032", { deleted: false }),
      ),
    );
    await denied(deleteDoc(hostItem()));
    await denied(deleteDoc(hostItem("item-1")));
  });

  it("rejects a tombstone flag that does not match the operation kind", async () => {
    await denied(
      updateDoc(
        hostItem(),
        contentPatch("host", 2, "op-host-0040", { deleted: true }),
      ),
    );
    await denied(
      updateDoc(
        hostItem(),
        tombstonePatch("host", 2, "op-host-0041", { deleted: false }),
      ),
    );
  });
});

// sharing-fs-v3: a member other than the host adds items, one per write and 50 in all.
describe("items added by a member (protocol 3.3, 3.5, 5.5, SHR-ADD-001/003/005)", () => {
  const add = (uid, itemId, options) =>
    addMemberItem(dbOf(env, uid), uid, R, itemId, options);
  /** The item and a full member document in one batch, for an account without one. */
  const addWithNewMemberDocument = (uid, itemId, roomId = R) => {
    const db = dbOf(env, uid);
    const batch = writeBatch(db);
    batch.set(itemRef(db, roomId, itemId), memberItemData(uid));
    batch.set(
      memberRef(db, roomId, uid),
      memberData("member", { addedItemIds: [itemId] }),
    );
    return batch.commit();
  };

  it("lets an active member add an item together with its ID in the own list", async () => {
    await allowed(add("alice", "added-1"));
    await allowed(add("alice", "c2f6f3a0-0b1e-4b7a-9d3c-0d6f5a1b2c3d"));
    await allowed(add("bob", "added-2"));
    const stored = await storedItem("added-1");
    assert.equal(stored.createdByUid, "alice");
    assert.equal(stored.updatedByUid, "alice");
    assert.equal(stored.source, "app");
    assert.equal(stored.rowVersion, 1);
    assert.deepEqual(await addedOf("alice"), [
      "added-1",
      "c2f6f3a0-0b1e-4b7a-9d3c-0d6f5a1b2c3d",
    ]);
    assert.deepEqual(await addedOf("bob"), ["added-2"]);
    // Every member reads it, as any item.
    await allowed(getDoc(itemRef(dbOf(env, "bob"), R, "added-1")));
    await allowed(getDoc(itemRef(dbOf(env, "host"), R, "added-1")));
  });

  it("lets the add carry a purchase record, as an add in focus mode does", async () => {
    await allowed(
      add("alice", "added-1", {
        item: {
          purchaseStatus: "Purchased",
          purchaseUpdatedByUid: "alice",
          purchaseUpdatedAt: serverTimestamp(),
        },
      }),
    );
    const stored = await storedItem("added-1");
    assert.equal(stored.purchaseStatus, "Purchased");
    assert.equal(stored.purchaseUpdatedByUid, "alice");
    await denied(
      add("alice", "added-2", {
        item: {
          purchaseStatus: "Purchased",
          purchaseUpdatedByUid: "bob",
          purchaseUpdatedAt: serverTimestamp(),
        },
      }),
    );
  });

  it("lets the add be the protocol's transaction: read both, write both (5.5)", async () => {
    const db = dbOf(env, "alice");
    const addOnce = (operationId) =>
      runTransaction(db, async (transaction) => {
        const member = (
          await transaction.get(memberRef(db, R, "alice"))
        ).data();
        const item = await transaction.get(itemRef(db, R, "added-1"));
        if (item.exists())
          return item.data().lastOperationId === operationId
            ? "already-applied"
            : "taken";
        transaction.set(
          itemRef(db, R, "added-1"),
          memberItemData("alice", 0, { lastOperationId: operationId }),
        );
        transaction.update(memberRef(db, R, "alice"), {
          addedItemIds: [...member.addedItemIds, "added-1"],
          lastSeenAt: serverTimestamp(),
        });
        return "applied";
      });
    assert.equal(await addOnce("op-add-0001"), "applied");
    assert.equal(await addOnce("op-add-0001"), "already-applied");
    assert.deepEqual(await addedOf("alice"), ["added-1"]);
  });

  it("rejects an add whose ID the same write does not put into the own list", async () => {
    // The item alone.
    await denied(add("alice", "added-1", { skipMember: true }));
    // The member document is written, but the list stays as it is.
    await denied(add("alice", "added-1", { addedItemIds: [] }));
    // Another ID goes into the list.
    await denied(
      add("alice", "added-1", { addedItemIds: arrayUnion("added-9") }),
    );
    // The ID was in the list before the write.
    await seedAddedItemIds(env, R, "alice", ["added-1"]);
    await denied(add("alice", "added-1"));
    await denied(add("alice", "added-1", { skipMember: true }));
    await denied(
      add("alice", "added-1", { addedItemIds: ["added-1", "added-1"] }),
    );
    assert.equal(await storedItem("added-1"), undefined);
    assert.deepEqual(await addedOf("alice"), ["added-1"]);
  });

  it("rejects an add in someone else's name (SHR-ADD-003)", async () => {
    for (const over of [
      { createdByUid: "bob" },
      { createdByUid: "host" },
      { createdByUid: "" },
      { createdByUid: null },
      { updatedByUid: "bob" },
    ]) {
      await denied(add("alice", "added-1", { item: over }));
    }
    // Alice's item, counted on Bob's list.
    const db = dbOf(env, "alice");
    const batch = writeBatch(db);
    batch.set(itemRef(db, R, "added-1"), memberItemData("alice"));
    batch.update(memberRef(db, R, "bob"), {
      addedItemIds: arrayUnion("added-1"),
      lastSeenAt: serverTimestamp(),
    });
    await denied(batch.commit());
    // Bob put the ID on his list; Alice creates the item in his name, or in hers.
    await seedAddedItemIds(env, R, "bob", ["added-2"]);
    await denied(setDoc(itemRef(db, R, "added-2"), memberItemData("alice", 0)));
    await denied(
      setDoc(
        itemRef(db, R, "added-2"),
        memberItemData("alice", 0, { createdByUid: "bob" }),
      ),
    );
    assert.equal(await storedItem("added-1"), undefined);
    assert.equal(await storedItem("added-2"), undefined);
  });

  it("rejects more than one item of a member in one write", async () => {
    const twoItems = (addedItemIds) => {
      const db = dbOf(env, "alice");
      const batch = writeBatch(db);
      batch.set(itemRef(db, R, "added-1"), memberItemData("alice", 1));
      batch.set(itemRef(db, R, "added-2"), memberItemData("alice", 2));
      batch.update(memberRef(db, R, "alice"), {
        addedItemIds,
        lastSeenAt: serverTimestamp(),
      });
      return batch.commit();
    };
    await denied(twoItems(arrayUnion("added-1")));
    await denied(twoItems(arrayUnion("added-2")));
    await denied(twoItems(arrayUnion("added-1", "added-2")));
    await denied(twoItems(["added-1", "added-2"]));
    assert.equal(await storedItem("added-1"), undefined);
    // One after the other: two writes.
    await allowed(add("alice", "added-1"));
    await allowed(add("alice", "added-2"));
    // The host's own batch of many items is as before.
    const host = dbOf(env, "host");
    const batch = writeBatch(host);
    for (let index = 0; index < 100; index += 1)
      batch.set(itemRef(host, R, `bulk-${index}`), itemData("host", index));
    await allowed(batch.commit());
  });

  it("accepts the 50th item of a member and rejects the 51st (SHR-ADD-005)", async () => {
    await seedAddedItemIds(
      env,
      R,
      "alice",
      Array.from({ length: 49 }, (_, index) => `earlier-${index}`),
    );
    await allowed(add("alice", "added-50"));
    assert.equal((await addedOf("alice")).length, 50);
    await denied(add("alice", "added-51"));
    await denied(add("alice", "added-51", { skipMember: true }));
    assert.equal(await storedItem("added-51"), undefined);
    // The limit is each member's own; the host's adds are not counted at all.
    await allowed(add("bob", "added-by-bob"));
    await allowed(
      setDoc(itemRef(dbOf(env, "host"), R, "new-1"), itemData("host", 1)),
    );
  });

  const notTheSingleAdd = [
    ["no source", { source: null }],
    ["the spreadsheet as its source", { source: "spreadsheet" }],
    [
      "a sheet fingerprint",
      { sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef" },
    ],
    ["a row version other than 1", { rowVersion: 2 }],
    ["a tombstone at creation", { deleted: true }],
    ["an operation kind other than create", { lastOperationKind: "content" }],
    ["a client time as updatedAt", { updatedAt: pastTime() }],
    ["quantity 0", { quantity: 0 }],
    ["a title of 401 characters", { title: "x".repeat(401) }],
    ["an unknown field", { assignedTo: "bob" }],
  ];
  for (const [name, over] of notTheSingleAdd) {
    it(`rejects a member's add with ${name}`, async () => {
      await denied(add("alice", "added-1", { item: over }));
      assert.deepEqual(await addedOf("alice"), []);
    });
  }

  it("rejects a member's add that lacks who added it", async () => {
    const db = dbOf(env, "alice");
    const batch = writeBatch(db);
    batch.set(
      itemRef(db, R, "added-1"),
      without(memberItemData("alice"), "createdByUid"),
    );
    batch.update(memberRef(db, R, "alice"), {
      addedItemIds: arrayUnion("added-1"),
      lastSeenAt: serverTimestamp(),
    });
    await denied(batch.commit());
  });

  it("rejects an add by an outsider, a member of another room, or without login", async () => {
    await seedRoom(env, {
      roomId: "room-b",
      host: "host-b",
      members: ["carol"],
    });
    for (const uid of ["mallory", "carol", "host-b"]) {
      await denied(
        setDoc(itemRef(dbOf(env, uid), R, "added-1"), memberItemData(uid)),
      );
      await denied(add(uid, "added-1"));
      await denied(addWithNewMemberDocument(uid, "added-1"));
    }
    await denied(
      setDoc(itemRef(anonymousDb(env), R, "added-1"), memberItemData("alice")),
    );
    // A member of this room has no say in the other one either.
    await denied(
      setDoc(
        itemRef(dbOf(env, "alice"), "room-b", "added-1"),
        memberItemData("alice"),
      ),
    );
    assert.equal(await storedItem("added-1"), undefined);
  });

  it("rejects an add by a member who left or was removed", async () => {
    await allowed(leaveRoom(dbOf(env, "bob"), "bob", R));
    await allowed(removeMember(dbOf(env, "host"), R, "alice"));
    for (const uid of ["bob", "alice"]) {
      await denied(
        setDoc(itemRef(dbOf(env, uid), R, "added-1"), memberItemData(uid)),
      );
      await denied(add(uid, "added-1"));
      await denied(addWithNewMemberDocument(uid, "added-1"));
    }
    assert.equal(await storedItem("added-1"), undefined);
  });

  it("rejects a member's add while the room is being set up, and after it ended", async () => {
    await seedRoom(env, {
      roomId: "room-i",
      members: ["alice"],
      status: "initializing",
    });
    await seedRoom(env, {
      roomId: "room-c",
      members: ["alice"],
      status: "closed",
    });
    await seedRoom(env, {
      roomId: "room-e",
      members: ["alice"],
      expired: true,
    });
    for (const roomId of ["room-i", "room-c", "room-e"]) {
      await denied(
        addMemberItem(dbOf(env, "alice"), "alice", roomId, "added-1"),
      );
      assert.deepEqual(await addedOf("alice", roomId), []);
    }
    // The host registers the items of a room that is being set up, as before.
    await allowed(
      setDoc(
        itemRef(dbOf(env, "host"), "room-i", "new-1"),
        itemData("host", 1),
      ),
    );
  });

  it("rejects a member's add while the server gate is off, or the room's protocol is not accepted", async () => {
    await setRuntime(env, { writesEnabled: false });
    await denied(add("alice", "added-1"));
    await setRuntime(env, { protocolVersions: ["sharing-fs-v2"] });
    await denied(add("alice", "added-1"));
    assert.deepEqual(await addedOf("alice"), []);
    await setRuntime(env);
    await allowed(add("alice", "added-1"));
  });

  it("lets two members add at the same time: no document is shared between them", async () => {
    const results = await Promise.allSettled([
      add("alice", "added-1"),
      add("bob", "added-2"),
      add("alice", "added-3"),
    ]);
    assert.deepEqual(
      results.map((result) => result.status),
      ["fulfilled", "fulfilled", "fulfilled"],
    );
    assert.deepEqual((await addedOf("alice")).sort(), ["added-1", "added-3"]);
  });
});

describe("what whoever added an item can do with it (protocol 3.5, SHR-ADD-004/010, SHR-DEC-057/058)", () => {
  beforeEach(async () => {
    await seedMemberItem(env, R, "alice", "added-1");
    await seedInvite(env, INVITE_A, R, "host");
  });
  const item = (uid, itemId = "added-1") => itemRef(dbOf(env, uid), R, itemId);

  it("lets the member edit the content of the own item", async () => {
    await allowed(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0100", {
          circle: "renamed",
          eventDate: "2日目",
          block: "B",
          number: "12b",
          title: "new title",
          quantity: 5,
          priorityLevel: "highest",
        }),
      ),
    );
    const stored = await storedItem("added-1");
    assert.equal(stored.title, "new title");
    assert.equal(stored.createdByUid, "alice");
    assert.equal(stored.updatedByUid, "alice");
    assert.equal(stored.rowVersion, 2);
    // The list of the member is not touched by an edit.
    assert.deepEqual(await addedOf("alice"), ["added-1"]);
  });

  it("lets the member change the URL and the protection level of the own item (SHR-DEC-057)", async () => {
    await allowed(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0110", { url: "example.com/a" }),
      ),
    );
    // Any level, in any direction, as the host may for every item.
    for (const [index, protectionLevel] of [
      "none",
      "deletable",
      null,
      "full",
    ].entries()) {
      await allowed(
        updateDoc(
          item("alice"),
          contentPatch("alice", 3 + index, `op-alice-012${index}`, {
            protectionLevel,
          }),
        ),
      );
    }
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 7, "op-alice-0130", { url: "x".repeat(2001) }),
      ),
    );
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 7, "op-alice-0131", {
          protectionLevel: "locked",
        }),
      ),
    );
  });

  it("lets the member remove the own item with a tombstone, and not physically", async () => {
    await denied(deleteDoc(item("alice")));
    await allowed(
      updateDoc(item("alice"), tombstonePatch("alice", 2, "op-alice-0140")),
    );
    assert.equal((await storedItem("added-1")).deleted, true);
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 3, "op-alice-0141", { deleted: false }),
      ),
    );
    await denied(deleteDoc(item("alice")));
    // The place on the list is not given back (protocol 3.3).
    assert.deepEqual(await addedOf("alice"), ["added-1"]);
    await denied(
      updateDoc(memberRef(dbOf(env, "alice"), R, "alice"), {
        addedItemIds: [],
        lastSeenAt: serverTimestamp(),
      }),
    );
  });

  it("lets the host edit and remove an item a member added", async () => {
    await allowed(
      updateDoc(
        item("host"),
        contentPatch("host", 2, "op-host-0100", {
          title: "by the host",
          url: "example.com/h",
          protectionLevel: "none",
          source: "spreadsheet",
          sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef",
        }),
      ),
    );
    await allowed(
      updateDoc(item("host"), tombstonePatch("host", 3, "op-host-0101")),
    );
    assert.equal((await storedItem("added-1")).createdByUid, "alice");
  });

  it("lets the other members change the purchase record of that item, and nothing else", async () => {
    await allowed(
      updateDoc(item("bob"), purchasePatch("bob", 2, "op-bob-0100")),
    );
    await allowed(
      updateDoc(
        item("host"),
        purchasePatch("host", 3, "op-host-0110", { purchaseStatus: "SoldOut" }),
      ),
    );
    await allowed(
      updateDoc(
        item("alice"),
        purchasePatch("alice", 4, "op-alice-0150", { remarks: "mine" }),
      ),
    );
    const content = [
      { title: "changed" },
      { quantity: 9 },
      { url: "https://example.com" },
      { protectionLevel: "none" },
      { protectionLevel: "deletable" },
      { source: null },
    ];
    for (const [index, over] of content.entries()) {
      await denied(
        updateDoc(
          item("bob"),
          contentPatch("bob", 5, `op-bob-011${index}`, over),
        ),
      );
      await denied(
        updateDoc(
          item("bob"),
          purchasePatch("bob", 5, `op-bob-012${index}`, over),
        ),
      );
    }
    await denied(updateDoc(item("bob"), contentPatch("bob", 5, "op-bob-0130")));
    await denied(
      updateDoc(item("bob"), tombstonePatch("bob", 5, "op-bob-0131")),
    );
    await denied(deleteDoc(item("bob")));
    assert.equal((await storedItem("added-1")).rowVersion, 4);
  });

  it("rejects a member editing or removing an item the host or another member added", async () => {
    await seedMemberItem(env, R, "bob", "added-2");
    for (const itemId of ["item-0", "added-2"]) {
      await denied(
        updateDoc(
          item("alice", itemId),
          contentPatch("alice", 2, "op-alice-0160", { title: "changed" }),
        ),
      );
      await denied(
        updateDoc(
          item("alice", itemId),
          contentPatch("alice", 2, "op-alice-0161", { url: "example.com" }),
        ),
      );
      await denied(
        updateDoc(
          item("alice", itemId),
          tombstonePatch("alice", 2, "op-alice-0162"),
        ),
      );
      await denied(deleteDoc(item("alice", itemId)));
    }
  });

  it("rejects a change of who added the item, by anyone (SHR-ADD-003)", async () => {
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0170", { createdByUid: "bob" }),
      ),
    );
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0171", { createdByUid: "host" }),
      ),
    );
    await denied(
      updateDoc(
        item("alice"),
        tombstonePatch("alice", 2, "op-alice-0172", { createdByUid: "bob" }),
      ),
    );
    // Bob takes the item over to edit it.
    await denied(
      updateDoc(
        item("bob"),
        contentPatch("bob", 2, "op-bob-0140", {
          createdByUid: "bob",
          title: "mine now",
        }),
      ),
    );
    await denied(
      updateDoc(
        item("bob"),
        purchasePatch("bob", 2, "op-bob-0141", { createdByUid: "bob" }),
      ),
    );
    // Alice claims an item of the host.
    await denied(
      updateDoc(
        item("alice", "item-0"),
        contentPatch("alice", 2, "op-alice-0173", { createdByUid: "alice" }),
      ),
    );
    await denied(
      updateDoc(
        item("alice", "item-0"),
        purchasePatch("alice", 2, "op-alice-0174", { createdByUid: "alice" }),
      ),
    );
    assert.equal((await storedItem("added-1")).createdByUid, "alice");
    assert.equal((await storedItem("item-0")).createdByUid, "host");
  });

  it("rejects the member changing where the own item came from, or its purchase record under a content edit", async () => {
    const rejected = [
      { source: "spreadsheet" },
      { source: null },
      { sheetIdentityFingerprint: "sheet-v1:1:0123456789abcdef" },
      { purchaseStatus: "Purchased" },
      { price: 1 },
      { remarks: "x" },
      { purchaseUpdatedByUid: "alice" },
      { purchaseUpdatedAt: serverTimestamp() },
      { deleted: true },
      { assignedTo: "bob" },
    ];
    for (const [index, over] of rejected.entries()) {
      await denied(
        updateDoc(
          item("alice"),
          contentPatch("alice", 2, `op-alice-018${index}`, over),
        ),
      );
    }
    await denied(
      updateDoc(
        item("alice"),
        tombstonePatch("alice", 2, "op-alice-0190", { deleted: false }),
      ),
    );
    await denied(
      updateDoc(
        item("alice"),
        tombstonePatch("alice", 2, "op-alice-0191", { source: null }),
      ),
    );
    // The version, the writer and the time are checked as for every update.
    await denied(
      updateDoc(item("alice"), contentPatch("alice", 3, "op-alice-0192")),
    );
    await denied(
      updateDoc(item("alice"), contentPatch("bob", 2, "op-alice-0193")),
    );
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0194", { updatedAt: pastTime() }),
      ),
    );
  });

  it("stops the member's edits once the member left, and takes them again after the member joined again (SHR-ADD-010, SHR-DEC-058)", async () => {
    await allowed(leaveRoom(dbOf(env, "alice"), "alice", R));
    // The item stays; only the host can change or remove it now.
    assert.equal((await storedItem("added-1")).deleted, false);
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0200", { title: "late" }),
      ),
    );
    await denied(
      updateDoc(item("alice"), tombstonePatch("alice", 2, "op-alice-0201")),
    );
    await denied(getDoc(item("alice")));
    await denied(
      updateDoc(
        item("bob"),
        contentPatch("bob", 2, "op-bob-0150", { title: "late" }),
      ),
    );
    await allowed(
      updateDoc(
        item("host"),
        contentPatch("host", 2, "op-host-0120", { title: "kept by the host" }),
      ),
    );
    // The same account joins again: its list starts empty, the item is its own again.
    await allowed(joinRoom(dbOf(env, "alice"), "alice", R, INVITE_A));
    assert.deepEqual(await addedOf("alice"), []);
    await allowed(
      updateDoc(
        item("alice"),
        contentPatch("alice", 3, "op-alice-0202", {
          title: "back",
          protectionLevel: "none",
        }),
      ),
    );
    await allowed(
      updateDoc(item("alice"), tombstonePatch("alice", 4, "op-alice-0203")),
    );
  });

  it("does the same after the host removed the member", async () => {
    await allowed(removeMember(dbOf(env, "host"), R, "alice"));
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0210", { title: "late" }),
      ),
    );
    await denied(
      updateDoc(item("alice"), tombstonePatch("alice", 2, "op-alice-0211")),
    );
    assert.equal((await storedItem("added-1")).deleted, false);
    await allowed(joinRoom(dbOf(env, "alice"), "alice", R, INVITE_A));
    await allowed(
      updateDoc(item("alice"), tombstonePatch("alice", 2, "op-alice-0212")),
    );
    // The host could have removed the item while the member was away.
    await seedMemberItem(env, R, "bob", "added-2");
    await allowed(removeMember(dbOf(env, "host"), R, "bob"));
    await allowed(
      updateDoc(
        item("host", "added-2"),
        tombstonePatch("host", 2, "op-host-0130"),
      ),
    );
  });

  it("rejects the member's edits behind the server gate and after the room ended", async () => {
    await setRuntime(env, { writesEnabled: false });
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0220", { title: "gated" }),
      ),
    );
    await setRuntime(env);
    await allowed(closeRoom(dbOf(env, "host"), R));
    await denied(
      updateDoc(
        item("alice"),
        contentPatch("alice", 2, "op-alice-0221", { title: "late" }),
      ),
    );
    await denied(
      updateDoc(item("alice"), tombstonePatch("alice", 2, "op-alice-0222")),
    );
    assert.equal((await storedItem("added-1")).rowVersion, 1);
  });
});

// sharing-fs-v2 以前の item の文書には、追加した人の field が無い。v3 の rules では、更新できない。
describe("an item of the version before, without who added it (protocol 3.5)", () => {
  it("takes no update, by a member or by the host", async () => {
    await asAdmin(env, (db) =>
      updateDoc(itemRef(db, R, "item-0"), { createdByUid: deleteField() }),
    );
    await denied(
      updateDoc(
        itemRef(dbOf(env, "alice"), R, "item-0"),
        purchasePatch("alice", 2, "op-old-item-1"),
      ),
    );
    await denied(
      updateDoc(
        itemRef(dbOf(env, "host"), R, "item-0"),
        contentPatch("host", 2, "op-old-item-2", { title: "changed" }),
      ),
    );
    // Not even an update that fills the field in.
    await denied(
      updateDoc(
        itemRef(dbOf(env, "host"), R, "item-0"),
        contentPatch("host", 2, "op-old-item-3", { createdByUid: "host" }),
      ),
    );
    await denied(
      updateDoc(
        itemRef(dbOf(env, "host"), R, "item-0"),
        tombstonePatch("host", 2, "op-old-item-4"),
      ),
    );
  });
});

describe("first come, and retries (protocol 5.4 and 7, SHR-SYNC-003/006)", () => {
  it("lets exactly one of two simultaneous updates of an item land", async () => {
    const results = await Promise.allSettled([
      applyPurchase(
        dbOf(env, "alice"),
        "alice",
        R,
        "item-0",
        1,
        "op-race-alice",
      ),
      applyPurchase(dbOf(env, "bob"), "bob", R, "item-0", 1, "op-race-bob"),
    ]);
    const outcomes = results.map((result) =>
      result.status === "fulfilled"
        ? result.value
        : `error:${result.reason.code}`,
    );
    const stored = await storedItem("item-0");
    assert.equal(stored.rowVersion, 2);
    assert.equal(
      outcomes.filter((outcome) => outcome === "applied").length,
      1,
      outcomes.join(),
    );
    // The other one sees the winner's state, or is rejected and has to read again.
    const other = outcomes.find((outcome) => outcome !== "applied");
    assert.ok(
      ["same-state", "conflict", "error:permission-denied"].includes(other),
      outcomes.join(),
    );
  });

  it("does not apply the same operation twice", async () => {
    const db = dbOf(env, "alice");
    assert.equal(
      await applyPurchase(db, "alice", R, "item-0", 1, "op-retry-0001"),
      "applied",
    );
    assert.equal(
      await applyPurchase(db, "alice", R, "item-0", 1, "op-retry-0001"),
      "already-applied",
    );
    assert.equal((await storedItem("item-0")).rowVersion, 2);
    // A blind resend of the same write is rejected as well.
    await denied(
      updateDoc(
        itemRef(db, R, "item-0"),
        purchasePatch("alice", 2, "op-retry-0001"),
      ),
    );
    assert.equal((await storedItem("item-0")).rowVersion, 2);
  });

  it("does not overwrite when another member moved the item on before the retry", async () => {
    await allowed(
      updateDoc(
        itemRef(dbOf(env, "bob"), R, "item-0"),
        purchasePatch("bob", 2, "op-bob-0001", { purchaseStatus: "SoldOut" }),
      ),
    );
    const outcome = await applyPurchase(
      dbOf(env, "alice"),
      "alice",
      R,
      "item-0",
      1,
      "op-alice-0001",
    );
    assert.equal(outcome, "conflict");
    const stored = await storedItem("item-0");
    assert.equal(stored.purchaseStatus, "SoldOut");
    assert.equal(stored.lastOperationId, "op-bob-0001");
  });

  it("lets one of a host content edit and a member purchase update land first", async () => {
    const results = await Promise.allSettled([
      updateDoc(
        itemRef(dbOf(env, "host"), R, "item-0"),
        contentPatch("host", 2, "op-host-race-1", { title: "edited" }),
      ),
      updateDoc(
        itemRef(dbOf(env, "alice"), R, "item-0"),
        purchasePatch("alice", 2, "op-alice-race-1"),
      ),
    ]);
    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal((await storedItem("item-0")).rowVersion, 2);
  });

  it("applies a batch entirely or not at all (SHR-SYNC-011)", async () => {
    const db = dbOf(env, "alice");
    const batch = writeBatch(db);
    batch.update(
      itemRef(db, R, "item-0"),
      purchasePatch("alice", 2, "op-atomic-0001"),
    );
    batch.update(
      itemRef(db, R, "item-1"),
      purchasePatch("alice", 9, "op-atomic-0002"),
    );
    await denied(batch.commit());
    assert.equal((await storedItem("item-0")).rowVersion, 1);

    await updateDoc(
      itemRef(dbOf(env, "bob"), R, "item-2"),
      purchasePatch("bob", 2, "op-bob-0002"),
    );
    // A transaction that still expects version 1 of item-2 lands nothing.
    await denied(
      runTransaction(db, async (transaction) => {
        for (const itemId of ["item-0", "item-1", "item-2", "item-3"]) {
          transaction.update(
            itemRef(db, R, itemId),
            purchasePatch("alice", 2, `op-bulk-${itemId}`),
          );
        }
      }),
    );
    for (const itemId of ["item-0", "item-1", "item-3"]) {
      assert.equal((await storedItem(itemId)).rowVersion, 1);
    }
  });
});

describe("after the room ended (SHR-LIFE-004/005, SHR-SEC-006)", () => {
  for (const [name, options] of [
    ["closed", { status: "closed" }],
    ["expired", { expired: true }],
  ]) {
    it(`rejects members reading or writing items of a ${name} room; the host can tidy up`, async () => {
      await seedRoom(env, {
        roomId: "room-x",
        members: ["alice"],
        items: 3,
        ...options,
      });
      const member = dbOf(env, "alice");
      await denied(getDocs(collection(member, "sharingRooms/room-x/items")));
      await denied(getDoc(itemRef(member, "room-x", "item-0")));
      await denied(
        updateDoc(
          itemRef(member, "room-x", "item-0"),
          purchasePatch("alice", 2, "op-ended-0001"),
        ),
      );
      await denied(deleteDoc(itemRef(member, "room-x", "item-0")));
      const host = dbOf(env, "host");
      await denied(
        updateDoc(
          itemRef(host, "room-x", "item-0"),
          purchasePatch("host", 2, "op-ended-0002"),
        ),
      );
      await denied(
        updateDoc(
          itemRef(host, "room-x", "item-0"),
          contentPatch("host", 2, "op-ended-0003", { title: "late" }),
        ),
      );
      const all = await allowed(
        getDocs(collection(host, "sharingRooms/room-x/items")),
      );
      assert.equal(all.size, 3);
      const batch = writeBatch(host);
      all.docs.forEach((snapshot) => batch.delete(snapshot.ref));
      await allowed(batch.commit());
    });
  }

  it("rejects an update that arrives after the host closed the room", async () => {
    await allowed(closeRoom(dbOf(env, "host"), R));
    await denied(
      updateDoc(
        itemRef(dbOf(env, "alice"), R, "item-0"),
        purchasePatch("alice", 2, "op-late-0001"),
      ),
    );
    assert.equal((await storedItem("item-0")).rowVersion, 1);
  });
});

// Rules tests: items — creation, purchase records, content edits, first-come,
// retries, limits, and access after a room ended.
// Protocol 2, 3.5, 5.4, 5.5, 7 and the negative tests of 6.2.
// Requirements: SHR-DATA-002/005/006, SHR-SYNC-002/003/006/009/010/011,
// SHR-LIFE-002/004/005, SHR-SEC-003/005/006/007, SHR-ID-003.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  collection,
  deleteDoc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  allowed,
  anonymousDb,
  applyPurchase,
  closeRoom,
  contentPatch,
  dbOf,
  denied,
  itemData,
  itemRef,
  purchasePatch,
  readAsAdmin,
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

describe("item creation: the host only (SHR-DATA-002)", () => {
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
  });

  it("rejects an item from a member, an outsider, or without login", async () => {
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

  it("rejects a member claiming a content or delete operation", async () => {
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

describe("content edits and tombstones: the host only (protocol 5.5, SHR-DATA-006)", () => {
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

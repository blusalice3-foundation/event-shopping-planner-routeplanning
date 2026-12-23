// Rules tests: the document only the host's devices read and write (where
// the event's sheet is), and the protocol version of a room.
// Protocol 3.12, 5.10 and the negative tests of 6.2.
// Requirements: SHR-DEV-004, SHR-SEC-005/006, SHR-NFR-004.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  collection,
  deleteDoc,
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
  hostStateData,
  hostStateRef,
  itemData,
  itemRef,
  PROTOCOL,
  purchasePatch,
  readAsAdmin,
  seedHostState,
  seedRoom,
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
    members: ["alice", "bob"],
    items: 1,
  });
});

const R = "room-a";
const pastTime = () => Timestamp.fromMillis(Date.now() - 60_000);
const stored = () => readAsAdmin(env, (db) => hostStateRef(db, R));

describe("the host's own document (protocol 3.12, SHR-DEV-004)", () => {
  it("lets the host create it, read it and write it again one version at a time", async () => {
    const db = dbOf(env, "host");
    await allowed(setDoc(hostStateRef(db, R), hostStateData()));
    const read = await allowed(getDoc(hostStateRef(db, R)));
    assert.equal(read.data().spreadsheetSheetName, "購入リスト");
    await allowed(
      setDoc(
        hostStateRef(db, R),
        hostStateData({
          rowVersion: 2,
          lastImportDate: "2026-12-18T00:00:00.000Z",
        }),
      ),
    );
    assert.equal((await stored()).rowVersion, 2);
    await denied(setDoc(hostStateRef(db, R), hostStateData({ rowVersion: 2 })));
    await denied(setDoc(hostStateRef(db, R), hostStateData({ rowVersion: 4 })));
  });

  it("lets the host create it while the room is being set up", async () => {
    await seedRoom(env, { roomId: "room-i", status: "initializing" });
    await allowed(
      setDoc(hostStateRef(dbOf(env, "host"), "room-i"), hostStateData()),
    );
  });

  it("keeps it from every other member, outsiders and requests without login", async () => {
    await seedHostState(env, R);
    for (const db of [
      dbOf(env, "alice"),
      dbOf(env, "mallory"),
      anonymousDb(env),
    ]) {
      await denied(getDoc(hostStateRef(db, R)));
      await denied(
        setDoc(hostStateRef(db, R), hostStateData({ rowVersion: 2 })),
      );
      await denied(updateDoc(hostStateRef(db, R), { spreadsheetUrl: "" }));
      await denied(deleteDoc(hostStateRef(db, R)));
    }
    // Nobody lists the collection, the host included: there is one document.
    await denied(
      getDocs(collection(dbOf(env, "alice"), `sharingRooms/${R}/hostState`)),
    );
    await denied(
      getDocs(collection(dbOf(env, "host"), `sharingRooms/${R}/hostState`)),
    );
  });

  it("keeps a member from creating it", async () => {
    await denied(setDoc(hostStateRef(dbOf(env, "alice"), R), hostStateData()));
  });

  it("accepts the document ID `current` only", async () => {
    const db = dbOf(env, "host");
    await denied(setDoc(hostStateRef(db, R, "other"), hostStateData()));
    await denied(getDoc(hostStateRef(db, R, "other")));
  });

  const rejected = [
    ["a row version other than 1 at creation", { rowVersion: 2 }],
    ["a client time as updatedAt", { updatedAt: pastTime() }],
    ["a sheet URL of 2,001 characters", { spreadsheetUrl: "x".repeat(2001) }],
    ["a sheet URL that is not text", { spreadsheetUrl: null }],
    [
      "a sheet name of 201 characters",
      { spreadsheetSheetName: "x".repeat(201) },
    ],
    ["an import date of 41 characters", { lastImportDate: "x".repeat(41) }],
    ["an unknown field", { accessToken: "secret" }],
  ];
  for (const [name, over] of rejected) {
    it(`rejects ${name}`, async () => {
      await denied(
        setDoc(hostStateRef(dbOf(env, "host"), R), hostStateData(over)),
      );
    });
  }

  it("rejects a document that lacks a field, and accepts the limits themselves", async () => {
    const db = dbOf(env, "host");
    for (const key of [
      "spreadsheetUrl",
      "spreadsheetSheetName",
      "lastImportDate",
      "rowVersion",
      "updatedAt",
    ]) {
      await denied(setDoc(hostStateRef(db, R), without(hostStateData(), key)));
    }
    await allowed(
      setDoc(
        hostStateRef(db, R),
        hostStateData({
          spreadsheetUrl: "あ".repeat(2000),
          spreadsheetSheetName: "あ".repeat(200),
          lastImportDate: "",
        }),
      ),
    );
  });

  it("stops writes while the server gate is closed, and keeps the host's read", async () => {
    await seedHostState(env, R);
    await setRuntime(env, { writesEnabled: false });
    const db = dbOf(env, "host");
    await denied(setDoc(hostStateRef(db, R), hostStateData({ rowVersion: 2 })));
    await allowed(getDoc(hostStateRef(db, R)));
  });

  for (const [name, options] of [
    ["closed", { status: "closed" }],
    ["expired", { expired: true }],
  ]) {
    it(`lets the host delete it, and write nothing, after the room is ${name}`, async () => {
      await seedRoom(env, { roomId: "room-x", members: ["alice"], ...options });
      await seedHostState(env, "room-x");
      const db = dbOf(env, "host");
      await denied(
        setDoc(hostStateRef(db, "room-x"), hostStateData({ rowVersion: 2 })),
      );
      await denied(deleteDoc(hostStateRef(dbOf(env, "alice"), "room-x")));
      await allowed(getDoc(hostStateRef(db, "room-x")));
      await allowed(deleteDoc(hostStateRef(db, "room-x")));
    });
  }

  it("keeps it while the room is in use: no delete before the room ended", async () => {
    await seedHostState(env, R);
    await denied(deleteDoc(hostStateRef(dbOf(env, "host"), R)));
    await allowed(closeRoom(dbOf(env, "host"), R));
    await allowed(deleteDoc(hostStateRef(dbOf(env, "host"), R)));
  });
});

// room は、作られた時の protocol を持ち続ける。server が受け付ける版に無い room へは、何も書けない。
describe("a room of another protocol version (SHR-NFR-004)", () => {
  it("takes no business write once the server accepts only the new version", async () => {
    await seedRoom(env, {
      roomId: "room-old",
      members: ["alice"],
      items: 1,
      room: { protocolVersion: "sharing-fs-v3" },
    });
    assert.equal(PROTOCOL, "sharing-fs-v4");
    const host = dbOf(env, "host");
    await denied(
      setDoc(itemRef(host, "room-old", "new-1"), itemData("host", 1)),
    );
    await denied(
      updateDoc(
        itemRef(dbOf(env, "alice"), "room-old", "item-0"),
        purchasePatch("alice", 2, "op-old-0001"),
      ),
    );
    await denied(setDoc(hostStateRef(host, "room-old"), hostStateData()));
    // The host can still end it and tidy up.
    await allowed(closeRoom(host, "room-old"));
    await allowed(deleteDoc(itemRef(host, "room-old", "item-0")));
  });

  it("takes the writes of a room only while the server lists the room's version", async () => {
    await seedRoom(env, {
      roomId: "room-new",
      members: ["alice"],
      items: 1,
    });
    await setRuntime(env, { protocolVersions: ["sharing-fs-v3"] });
    await denied(
      updateDoc(
        itemRef(dbOf(env, "alice"), "room-new", "item-0"),
        purchasePatch("alice", 2, "op-new-0001"),
      ),
    );
    await setRuntime(env, {
      protocolVersions: ["sharing-fs-v3", "sharing-fs-v4"],
    });
    await allowed(
      updateDoc(
        itemRef(dbOf(env, "alice"), "room-new", "item-0"),
        purchasePatch("alice", 2, "op-new-0002"),
      ),
    );
  });
});

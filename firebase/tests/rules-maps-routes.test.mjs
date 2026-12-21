// Rules tests: maps (catalog and parts), per-day settings, per-member routes.
// Protocol 3.8 to 3.11, 5.8, 5.9 and the negative tests of 6.2.
// Requirements: SHR-MAP-002/005, SHR-ROUTE-001, SHR-SEC-005/006/014.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import {
  addMap,
  allowed,
  anonymousDb,
  bytesOf,
  dbOf,
  denied,
  layoutData,
  layoutRef,
  leaveRoom,
  mapData,
  mapRef,
  PART_MAX_BYTES,
  partData,
  partRef,
  readAsAdmin,
  removeMember,
  roomRef,
  routeData,
  routeRef,
  seedMap,
  seedRoom,
  seedRoute,
  setRuntime,
  sha256Hex,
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
    items: 2,
    layoutDays: ["1日目", "2日目"],
  });
});

const R = "room-a";
const DAY = "1日目";
const pastTime = () => Timestamp.fromMillis(Date.now() - 60_000);
const stamp = () => ({ updatedAt: serverTimestamp() });
const storedMap = (mapId) => readAsAdmin(env, (db) => mapRef(db, R, mapId));

describe("maps: the catalog document (protocol 3.8, SHR-MAP-002)", () => {
  it("lets the host add a map with its parts and the room's map list in one batch", async () => {
    const db = dbOf(env, "host");
    await allowed(addMap(db, "host", R, "map-1"));
    const room = await readAsAdmin(env, (admin) => roomRef(admin, R));
    assert.deepEqual(room.mapIds, ["map-1"]);
    await seedRoom(env, { roomId: "room-i", status: "initializing" });
    await allowed(addMap(db, "host", "room-i", "map-1"));
  });

  it("rejects a map from a member, an outsider, or without login (SHR-SEC-014)", async () => {
    for (const db of [
      dbOf(env, "alice"),
      dbOf(env, "mallory"),
      anonymousDb(env),
    ]) {
      await denied(addMap(db, "alice", R, "map-1"));
      await denied(setDoc(mapRef(db, R, "map-1"), mapData("alice")));
    }
    await seedMap(env, R, "map-1", "host");
    const member = dbOf(env, "alice");
    await denied(
      updateDoc(mapRef(member, R, "map-1"), {
        halls: [{ id: "h1" }],
        rowVersion: 2,
        updatedByUid: "alice",
        ...stamp(),
      }),
    );
    await denied(deleteDoc(mapRef(member, R, "map-1")));
    await denied(
      updateDoc(roomRef(member, R), {
        mapIds: arrayUnion("map-9"),
        ...stamp(),
      }),
    );
  });

  it("rejects a map that is not in the room's map list after the write", async () => {
    const db = dbOf(env, "host");
    await denied(addMap(db, "host", R, "map-1", { skipRoom: true }));
    await denied(setDoc(mapRef(db, R, "map-1"), mapData("host")));
    await denied(
      addMap(db, "host", R, "map-1", { mapIds: arrayUnion("map-2") }),
    );
    // A listed map must exist as well.
    await denied(
      updateDoc(roomRef(db, R), { mapIds: arrayUnion("map-1"), ...stamp() }),
    );
  });

  it("limits a room to 6 maps (SHR-DEC-029)", async () => {
    const db = dbOf(env, "host");
    for (const index of [1, 2, 3, 4, 5, 6]) {
      await allowed(
        addMap(db, "host", R, `map-${index}`, {
          map: { mapKey: `地図${index}` },
        }),
      );
    }
    await denied(addMap(db, "host", R, "map-7", { map: { mapKey: "地図7" } }));
    const room = await readAsAdmin(env, (admin) => roomRef(admin, R));
    assert.equal(room.mapIds.length, 6);
  });

  it("rejects two maps in one write, and a duplicate or malformed map ID", async () => {
    const db = dbOf(env, "host");
    const batch = writeBatch(db);
    batch.update(roomRef(db, R), { mapIds: ["map-1", "map-2"], ...stamp() });
    batch.set(mapRef(db, R, "map-1"), mapData("host"));
    batch.set(
      mapRef(db, R, "map-2"),
      mapData("host", { mapKey: "2日目マップ" }),
    );
    await denied(batch.commit());
    await denied(
      addMap(db, "host", R, "map-1", { mapIds: ["map-1", "map-1"] }),
    );
    await denied(addMap(db, "host", R, "map-1", { mapIds: ["map-1", 5] }));
    await denied(addMap(db, "host", R, "x".repeat(65)));
  });

  const rejected = [
    ["an unknown field", { cells: [] }],
    ["a row version other than 1", { rowVersion: 2 }],
    ["a content version other than 1", { contentVersion: 2 }],
    ["another account as the writer", { updatedByUid: "alice" }],
    ["a client time", { updatedAt: pastTime() }],
    ["an empty name", { mapKey: "" }],
    ["a name of 41 characters", { mapKey: "x".repeat(41) }],
    ["a hash in upper case", { contentHash: "A".repeat(64) }],
    ["a hash of 63 characters", { contentHash: "a".repeat(63) }],
    ["a hash of 65 characters", { contentHash: "a".repeat(65) }],
    ["an unknown encoding", { encoding: "raw-json" }],
    ["no parts", { partCount: 0 }],
    ["5 parts", { partCount: 5 }],
    [
      "more compressed bytes than its parts can hold",
      { compressedBytes: PART_MAX_BYTES + 1 },
    ],
    ["no compressed bytes", { compressedBytes: 0 }],
    ["an expanded size over 64 MiB", { expandedBytes: 64 * 1024 * 1024 + 1 }],
    [
      "51 halls",
      {
        halls: Array.from({ length: 51 }, (_, index) => ({ id: `h${index}` })),
      },
    ],
    ["halls that are not a list", { halls: {} }],
  ];
  for (const [name, map] of rejected) {
    it(`rejects a map with ${name}`, async () => {
      await denied(
        addMap(dbOf(env, "host"), "host", R, "map-1", { map, partLengths: [] }),
      );
    });
  }

  it("accepts the limits themselves", async () => {
    await allowed(
      addMap(dbOf(env, "host"), "host", R, "map-1", {
        map: {
          mapKey: "あ".repeat(40),
          partCount: 4,
          compressedBytes: 4 * PART_MAX_BYTES,
          expandedBytes: 64 * 1024 * 1024,
          halls: Array.from({ length: 50 }, (_, index) => ({
            id: `h${index}`,
          })),
        },
        partLengths: [],
      }),
    );
  });

  it("lets the host change the halls alone, without a new content version", async () => {
    await seedMap(env, R, "map-1", "host");
    const map = mapRef(dbOf(env, "host"), R, "map-1");
    const hallsOnly = (rowVersion, over = {}) => ({
      halls: [{ id: "h1", name: "東1" }],
      rowVersion,
      updatedByUid: "host",
      ...stamp(),
      ...over,
    });
    await allowed(updateDoc(map, hallsOnly(2)));
    await denied(updateDoc(map, hallsOnly(3, { contentHash: "b".repeat(64) })));
    await denied(
      updateDoc(
        map,
        hallsOnly(3, { partCount: 2, compressedBytes: 1_000_000 }),
      ),
    );
    await denied(updateDoc(map, hallsOnly(3, { expandedBytes: 60_000 })));
    await denied(updateDoc(map, hallsOnly(2)));
    await denied(updateDoc(map, hallsOnly(4)));
    await denied(updateDoc(map, hallsOnly(3, { updatedByUid: "alice" })));
    assert.equal((await storedMap("map-1")).rowVersion, 2);
  });

  it("moves the content version by 0 or 1 only", async () => {
    await seedMap(env, R, "map-1", "host", {
      map: { contentVersion: 3, rowVersion: 5 },
    });
    const db = dbOf(env, "host");
    const replace = (contentVersion, rowVersion = 6) => {
      const batch = writeBatch(db);
      batch.update(mapRef(db, R, "map-1"), {
        contentVersion,
        contentHash: "c".repeat(64),
        rowVersion,
        updatedByUid: "host",
        ...stamp(),
      });
      batch.set(partRef(db, R, "map-1", 0), partData(contentVersion));
      return batch.commit();
    };
    await denied(replace(5));
    await denied(replace(2));
    await denied(replace(4, 7));
    await allowed(replace(4));
    assert.equal((await storedMap("map-1")).contentVersion, 4);
  });

  it("lets the host remove a map together with its entry in the map list", async () => {
    await seedMap(env, R, "map-1", "host");
    await seedMap(env, R, "map-2", "host", { map: { mapKey: "2日目マップ" } });
    const db = dbOf(env, "host");
    await denied(deleteDoc(mapRef(db, R, "map-1")));
    await denied(
      updateDoc(roomRef(db, R), { mapIds: arrayRemove("map-1"), ...stamp() }),
    );
    await denied(updateDoc(roomRef(db, R), { mapIds: [], ...stamp() }));
    const batch = writeBatch(db);
    batch.update(roomRef(db, R), { mapIds: arrayRemove("map-1"), ...stamp() });
    batch.delete(mapRef(db, R, "map-1"));
    batch.delete(partRef(db, R, "map-1", 0));
    await allowed(batch.commit());
    const room = await readAsAdmin(env, (admin) => roomRef(admin, R));
    assert.deepEqual(room.mapIds, ["map-2"]);
  });

  it("rejects map writes while the write gate is closed", async () => {
    await seedMap(env, R, "map-1", "host");
    await setRuntime(env, { writesEnabled: false });
    const db = dbOf(env, "host");
    await denied(
      addMap(db, "host", R, "map-2", { map: { mapKey: "2日目マップ" } }),
    );
    await denied(
      updateDoc(mapRef(db, R, "map-1"), {
        halls: [],
        rowVersion: 2,
        updatedByUid: "host",
        ...stamp(),
      }),
    );
    await denied(setDoc(partRef(db, R, "map-1", 0), partData(1)));
  });
});

describe("maps: the parts (protocol 3.9, SHR-MAP-005)", () => {
  it("accepts a catalog with 4 parts of the largest size in one batch", async () => {
    const db = dbOf(env, "host");
    await allowed(
      addMap(db, "host", R, "map-1", {
        map: { compressedBytes: 4 * PART_MAX_BYTES },
        partLengths: [
          PART_MAX_BYTES,
          PART_MAX_BYTES,
          PART_MAX_BYTES,
          PART_MAX_BYTES,
        ],
      }),
    );
    const part = (
      await allowed(getDoc(partRef(dbOf(env, "alice"), R, "map-1", 3)))
    ).data();
    assert.equal(part.data.toUint8Array().length, PART_MAX_BYTES);
  });

  it("rejects a part over the size limit, and leaves nothing of that batch behind", async () => {
    const db = dbOf(env, "host");
    await denied(
      addMap(db, "host", R, "map-1", {
        map: { compressedBytes: 2 * PART_MAX_BYTES },
        partLengths: [PART_MAX_BYTES, PART_MAX_BYTES + 1],
      }),
    );
    assert.equal(await storedMap("map-1"), undefined);
    assert.equal(
      await readAsAdmin(env, (admin) => partRef(admin, R, "map-1", 0)),
      undefined,
    );
    const room = await readAsAdmin(env, (admin) => roomRef(admin, R));
    assert.deepEqual(room.mapIds, []);
  });

  it("rejects a malformed part", async () => {
    await seedMap(env, R, "map-1", "host", {
      map: { partCount: 2 },
      partLengths: [1000, 1000],
    });
    const db = dbOf(env, "host");
    const part = (index) => partRef(db, R, "map-1", index);
    await denied(
      setDoc(part(1), { contentVersion: 1, data: bytesOf(PART_MAX_BYTES + 1) }),
    );
    await denied(setDoc(part(1), { contentVersion: 1, data: bytesOf(0) }));
    await denied(setDoc(part(1), { contentVersion: 1, data: "not bytes" }));
    await denied(setDoc(part(1), { contentVersion: 1, data: [1, 2, 3] }));
    await denied(setDoc(part(1), { contentVersion: 1 }));
    await denied(setDoc(part(1), { data: bytesOf(10) }));
    await denied(
      setDoc(part(1), { contentVersion: 1, data: bytesOf(10), extra: true }),
    );
    await denied(setDoc(part(1), { contentVersion: "1", data: bytesOf(10) }));
    await allowed(
      setDoc(part(1), { contentVersion: 1, data: bytesOf(PART_MAX_BYTES) }),
    );
  });

  it("rejects a part whose content version differs from the catalog's", async () => {
    await seedMap(env, R, "map-1", "host", { map: { contentVersion: 3 } });
    const db = dbOf(env, "host");
    await denied(setDoc(partRef(db, R, "map-1", 0), partData(2)));
    await denied(setDoc(partRef(db, R, "map-1", 0), partData(4)));
    await allowed(setDoc(partRef(db, R, "map-1", 0), partData(3)));
    // Replacing the content: a part still at the old version is rejected in the batch.
    const batch = writeBatch(db);
    batch.update(mapRef(db, R, "map-1"), {
      contentVersion: 4,
      contentHash: "d".repeat(64),
      rowVersion: 2,
      updatedByUid: "host",
      ...stamp(),
    });
    batch.set(partRef(db, R, "map-1", 0), partData(3));
    await denied(batch.commit());
    assert.equal((await storedMap("map-1")).contentVersion, 3);
  });

  it("rejects a part index outside 0 to 3, or beyond the catalog's part count", async () => {
    await seedMap(env, R, "map-1", "host", {
      map: { partCount: 2 },
      partLengths: [1000, 1000],
    });
    const db = dbOf(env, "host");
    for (const partIndex of ["4", "-1", "00", "1.0", "x", "10"]) {
      await denied(setDoc(partRef(db, R, "map-1", partIndex), partData(1)));
    }
    await denied(setDoc(partRef(db, R, "map-1", 2), partData(1)));
    await denied(setDoc(partRef(db, R, "map-1", 3), partData(1)));
    await allowed(setDoc(partRef(db, R, "map-1", 1), partData(1)));
  });

  it("rejects a part without a catalog, and a part from anyone but the host", async () => {
    await denied(
      setDoc(partRef(dbOf(env, "host"), R, "no-map", 0), partData(1)),
    );
    await seedMap(env, R, "map-1", "host");
    for (const db of [
      dbOf(env, "alice"),
      dbOf(env, "mallory"),
      anonymousDb(env),
    ]) {
      await denied(setDoc(partRef(db, R, "map-1", 0), partData(1)));
      await denied(deleteDoc(partRef(db, R, "map-1", 0)));
    }
  });

  it("lets the host shrink a map and delete the part that is left over", async () => {
    await seedMap(env, R, "map-1", "host", {
      map: { partCount: 2 },
      partLengths: [1000, 1000],
    });
    const db = dbOf(env, "host");
    const batch = writeBatch(db);
    batch.update(mapRef(db, R, "map-1"), {
      contentVersion: 2,
      contentHash: "e".repeat(64),
      partCount: 1,
      compressedBytes: 500,
      rowVersion: 2,
      updatedByUid: "host",
      ...stamp(),
    });
    batch.set(partRef(db, R, "map-1", 0), partData(2, 500));
    batch.delete(partRef(db, R, "map-1", 1));
    await allowed(batch.commit());
  });
});

describe("per-day settings (protocol 3.10, SHR-MAP-002)", () => {
  it("lets the host create and update the one settings document", async () => {
    await seedRoom(env, { roomId: "room-n" });
    const db = dbOf(env, "host");
    await allowed(setDoc(layoutRef(db, "room-n"), layoutData("host", [DAY])));
    await allowed(
      setDoc(
        layoutRef(db, "room-n"),
        layoutData("host", [DAY, "2日目"], { rowVersion: 2 }),
      ),
    );
    await seedRoom(env, { roomId: "room-i", status: "initializing" });
    await allowed(setDoc(layoutRef(db, "room-i"), layoutData("host", [DAY])));
  });

  it("rejects the settings from a member, an outsider, or without login (SHR-SEC-014)", async () => {
    for (const [db, uid] of [
      [dbOf(env, "alice"), "alice"],
      [dbOf(env, "mallory"), "mallory"],
      [anonymousDb(env), "host"],
    ]) {
      await denied(
        setDoc(layoutRef(db, R), layoutData(uid, [DAY], { rowVersion: 2 })),
      );
      await denied(
        setDoc(layoutRef(db, R), layoutData("host", [DAY], { rowVersion: 2 })),
      );
      await denied(deleteDoc(layoutRef(db, R)));
    }
  });

  it("rejects malformed settings", async () => {
    const db = dbOf(env, "host");
    const next = (dayKeys, over = {}) =>
      layoutData("host", dayKeys, { rowVersion: 2, ...over });
    const days = (count) =>
      Array.from({ length: count }, (_, index) => `day-${index}`);
    await denied(setDoc(layoutRef(db, R), next(days(11))));
    await denied(setDoc(layoutRef(db, R), next(["x".repeat(41)])));
    await denied(setDoc(layoutRef(db, R), next([DAY], { days: [DAY] })));
    await denied(setDoc(layoutRef(db, R), next([DAY], { extra: 1 })));
    await denied(setDoc(layoutRef(db, R), next([DAY], { rowVersion: 3 })));
    await denied(setDoc(layoutRef(db, R), next([DAY], { rowVersion: 1 })));
    await denied(
      setDoc(layoutRef(db, R), next([DAY], { updatedByUid: "alice" })),
    );
    await denied(
      setDoc(layoutRef(db, R), next([DAY], { updatedAt: pastTime() })),
    );
    await denied(setDoc(layoutRef(db, R, "other"), layoutData("host", [DAY])));
    await allowed(
      setDoc(layoutRef(db, R), next([...days(9), "あ".repeat(40)])),
    );
  });

  it("rejects the settings while the write gate is closed, and a delete while the room is open", async () => {
    const db = dbOf(env, "host");
    await denied(deleteDoc(layoutRef(db, R)));
    await setRuntime(env, { writesEnabled: false });
    await denied(
      setDoc(layoutRef(db, R), layoutData("host", [DAY], { rowVersion: 2 })),
    );
  });
});

describe("routes: one per member and day (protocol 3.11, SHR-ROUTE-001)", () => {
  const route = (uid, ownerUid = uid, dayKey = DAY) =>
    routeRef(dbOf(env, uid), R, ownerUid, dayKey);

  it("lets each member, the host included, write the own route", async () => {
    await allowed(setDoc(route("alice"), routeData(DAY)));
    await allowed(
      setDoc(
        route("alice"),
        routeData(DAY, { itemIds: ["item-1"], rowVersion: 2 }),
      ),
    );
    await allowed(setDoc(route("host"), routeData(DAY)));
    await allowed(setDoc(route("bob", "bob", "2日目"), routeData("2日目")));
    const stored = await readAsAdmin(env, (db) =>
      routeRef(db, R, "alice", DAY),
    );
    assert.deepEqual(stored.itemIds, ["item-1"]);
  });

  it("rejects writing another member's route, also by the host (SHR-SEC-014)", async () => {
    await seedRoute(env, R, "alice", DAY);
    await denied(
      setDoc(route("bob", "alice"), routeData(DAY, { rowVersion: 2 })),
    );
    await denied(
      setDoc(route("host", "alice"), routeData(DAY, { rowVersion: 2 })),
    );
    await denied(setDoc(route("bob", "alice", "2日目"), routeData("2日目")));
    await denied(setDoc(route("mallory", "mallory"), routeData(DAY)));
    await denied(
      setDoc(route("mallory", "alice"), routeData(DAY, { rowVersion: 2 })),
    );
    await denied(
      setDoc(
        routeRef(anonymousDb(env), R, "alice", DAY),
        routeData(DAY, { rowVersion: 2 }),
      ),
    );
  });

  it("rejects a route for a day that the settings do not have", async () => {
    await denied(setDoc(route("alice", "alice", "3日目"), routeData("3日目")));
    await seedRoom(env, { roomId: "room-n", members: ["alice"] });
    await denied(
      setDoc(
        routeRef(dbOf(env, "alice"), "room-n", "alice", DAY),
        routeData(DAY),
      ),
    );
  });

  it("rejects a route whose document ID is not the hash of its day", async () => {
    const db = dbOf(env, "alice");
    const at = (dayId) =>
      doc(db, "sharingRooms", R, "members", "alice", "routes", dayId);
    await denied(setDoc(at(DAY), routeData(DAY)));
    await denied(setDoc(at(sha256Hex("2日目")), routeData(DAY)));
    await denied(setDoc(at(sha256Hex(DAY).toUpperCase()), routeData(DAY)));
    await denied(setDoc(at(sha256Hex(DAY).slice(0, 32)), routeData(DAY)));
    await allowed(setDoc(at(sha256Hex(DAY)), routeData(DAY)));
    // The day of an existing route cannot be swapped.
    await denied(
      setDoc(at(sha256Hex(DAY)), routeData("2日目", { rowVersion: 2 })),
    );
  });

  it("rejects a malformed route", async () => {
    const invalid = [
      { rowVersion: 2 },
      { updatedAt: pastTime() },
      { extra: 1 },
      { updatedByUid: "alice" },
      { itemIds: Array.from({ length: 601 }, (_, index) => `item-${index}`) },
      { itemIds: "item-0" },
      { hallOrder: Array.from({ length: 201 }, (_, index) => `hall-${index}`) },
      { hallVisitLists: Array.from({ length: 201 }, () => ({ itemIds: [] })) },
      { hallOrder: null },
    ];
    for (const over of invalid) {
      await denied(setDoc(route("alice"), routeData(DAY, over)));
    }
    await denied(setDoc(route("alice"), without(routeData(DAY), "hallOrder")));
    await allowed(
      setDoc(
        route("alice"),
        routeData(DAY, {
          itemIds: Array.from({ length: 600 }, (_, index) => `item-${index}`),
          hallOrder: Array.from({ length: 200 }, (_, index) => `hall-${index}`),
          hallVisitLists: Array.from({ length: 200 }, () => ({ itemIds: [] })),
        }),
      ),
    );
  });

  it("moves the row version by exactly 1", async () => {
    await seedRoute(env, R, "alice", DAY);
    await denied(setDoc(route("alice"), routeData(DAY, { rowVersion: 1 })));
    await denied(setDoc(route("alice"), routeData(DAY, { rowVersion: 3 })));
    await allowed(setDoc(route("alice"), routeData(DAY, { rowVersion: 2 })));
  });

  it("rejects a route while the write gate is closed", async () => {
    await setRuntime(env, { writesEnabled: false });
    await denied(setDoc(route("alice"), routeData(DAY)));
  });

  it("lets every member read a route, and its owner or the host delete it", async () => {
    await seedRoute(env, R, "alice", DAY);
    await allowed(getDoc(route("bob", "alice")));
    await allowed(getDoc(route("host", "alice")));
    await allowed(
      getDocs(
        collection(dbOf(env, "bob"), `sharingRooms/${R}/members/alice/routes`),
      ),
    );
    await denied(getDoc(route("mallory", "alice")));
    await denied(getDoc(routeRef(anonymousDb(env), R, "alice", DAY)));
    await denied(deleteDoc(route("bob", "alice")));
    await denied(deleteDoc(route("mallory", "alice")));
    await allowed(deleteDoc(route("alice")));
    await seedRoute(env, R, "bob", DAY);
    await allowed(deleteDoc(route("host", "bob")));
  });

  it("lets a leave and a removal delete the member's routes in the same batch", async () => {
    await seedRoute(env, R, "alice", DAY);
    await seedRoute(env, R, "alice", "2日目");
    await seedRoute(env, R, "bob", DAY);
    await allowed(
      leaveRoom(dbOf(env, "alice"), "alice", R, {
        routeDayKeys: [DAY, "2日目"],
      }),
    );
    await allowed(
      removeMember(dbOf(env, "host"), R, "bob", { routeDayKeys: [DAY] }),
    );
    for (const [uid, dayKey] of [
      ["alice", DAY],
      ["alice", "2日目"],
      ["bob", DAY],
    ]) {
      assert.equal(
        await readAsAdmin(env, (db) => routeRef(db, R, uid, dayKey)),
        undefined,
      );
    }
  });
});

describe("maps, settings and routes of another room, a past member, an ended room (SHR-SEC-006)", () => {
  const readAll = async (db, roomId, ownerUid, expectation) => {
    await expectation(getDocs(collection(db, `sharingRooms/${roomId}/maps`)));
    await expectation(getDoc(mapRef(db, roomId, "map-1")));
    await expectation(
      getDocs(collection(db, `sharingRooms/${roomId}/maps/map-1/parts`)),
    );
    await expectation(getDoc(partRef(db, roomId, "map-1", 0)));
    await expectation(getDoc(layoutRef(db, roomId)));
    await expectation(getDoc(routeRef(db, roomId, ownerUid, DAY)));
    // The list of a member's routes: what a device watches for every other
    // member, to mark the items they hold (SHR-MARK-002).
    await expectation(
      getDocs(
        collection(db, `sharingRooms/${roomId}/members/${ownerUid}/routes`),
      ),
    );
  };

  it("lets members read them while the room is open", async () => {
    await seedMap(env, R, "map-1", "host");
    await seedRoute(env, R, "alice", DAY);
    await readAll(dbOf(env, "bob"), R, "alice", allowed);
    await readAll(dbOf(env, "host"), R, "alice", allowed);
  });

  it("rejects members of another room and requests without login", async () => {
    await seedMap(env, R, "map-1", "host");
    await seedRoute(env, R, "alice", DAY);
    await seedRoom(env, {
      roomId: "room-b",
      host: "host-b",
      members: ["carol"],
    });
    for (const db of [
      dbOf(env, "carol"),
      dbOf(env, "host-b"),
      anonymousDb(env),
    ]) {
      await readAll(db, R, "alice", denied);
    }
    await denied(
      setDoc(
        layoutRef(dbOf(env, "host-b"), R),
        layoutData("host-b", [DAY], { rowVersion: 2 }),
      ),
    );
    await denied(addMap(dbOf(env, "host-b"), "host-b", R, "map-2"));
    await denied(
      setDoc(routeRef(dbOf(env, "carol"), R, "carol", DAY), routeData(DAY)),
    );
  });

  it("rejects a member who left or was removed", async () => {
    await seedMap(env, R, "map-1", "host");
    await seedRoute(env, R, "alice", DAY);
    await allowed(leaveRoom(dbOf(env, "bob"), "bob", R));
    await readAll(dbOf(env, "bob"), R, "alice", denied);
    await denied(
      setDoc(routeRef(dbOf(env, "bob"), R, "bob", DAY), routeData(DAY)),
    );
    await allowed(
      removeMember(dbOf(env, "host"), R, "alice", { routeDayKeys: [DAY] }),
    );
    await seedRoute(env, R, "host", DAY);
    await readAll(dbOf(env, "alice"), R, "host", denied);
    await denied(
      setDoc(routeRef(dbOf(env, "alice"), R, "alice", DAY), routeData(DAY)),
    );
  });

  for (const [name, options] of [
    ["closed", { status: "closed" }],
    ["expired", { expired: true }],
  ]) {
    it(`rejects members in a ${name} room; the host can read and delete to tidy up`, async () => {
      await seedRoom(env, {
        roomId: "room-x",
        members: ["alice"],
        layoutDays: [DAY],
        ...options,
      });
      await seedMap(env, "room-x", "map-1", "host");
      await seedRoute(env, "room-x", "alice", DAY);
      const member = dbOf(env, "alice");
      await readAll(member, "room-x", "alice", denied);
      await denied(
        setDoc(
          routeRef(member, "room-x", "alice", DAY),
          routeData(DAY, { rowVersion: 2 }),
        ),
      );
      const host = dbOf(env, "host");
      await denied(
        addMap(host, "host", "room-x", "map-2", {
          map: { mapKey: "2日目マップ" },
        }),
      );
      await denied(
        updateDoc(mapRef(host, "room-x", "map-1"), {
          halls: [],
          rowVersion: 2,
          updatedByUid: "host",
          ...stamp(),
        }),
      );
      await denied(setDoc(partRef(host, "room-x", "map-1", 0), partData(1)));
      await denied(
        setDoc(
          layoutRef(host, "room-x"),
          layoutData("host", [DAY], { rowVersion: 2 }),
        ),
      );
      await denied(
        setDoc(routeRef(host, "room-x", "host", DAY), routeData(DAY)),
      );
      await readAll(host, "room-x", "alice", allowed);
      const batch = writeBatch(host);
      batch.delete(partRef(host, "room-x", "map-1", 0));
      batch.delete(mapRef(host, "room-x", "map-1"));
      batch.delete(layoutRef(host, "room-x"));
      batch.delete(routeRef(host, "room-x", "alice", DAY));
      await allowed(batch.commit());
      // A member can still remove the own route after the room ended.
      await seedRoute(env, "room-x", "alice", DAY);
      await allowed(deleteDoc(routeRef(member, "room-x", "alice", DAY)));
    });
  }
});

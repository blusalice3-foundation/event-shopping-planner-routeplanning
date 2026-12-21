// Measurements on the Firestore emulator, with the repository's rules:
//   1. how many documents one batch and one transaction can hold,
//   2. the first registration of 600 items (writes and time),
//   3. one day of use by 5 people with 600 items (reads, writes, deletes),
//      with what `sharing-fs-v3` added: items added by members, handoffs,
//      and the routes of all the others that every device follows.
//
// These are emulator results. They say nothing about a real project's speed.
// "Rules lookups" are not measured: they are calculated from the number of
// requests and the documents that the rules reference for each kind of request.
//
// The items are received as the app receives them (protocol 5.3,
// src/features/sharing/data/firebaseSharingApi.ts `watchItems` and
// sharingSync.ts `connect` and `verify`): a listener for the items changed
// after the newest time the device holds, then one aggregation (the count and
// the sum of `rowVersion`) that is compared with what the device holds. A
// device that holds no time yet listens to all items: that is the host before
// its first start (it registered the items from its own event). A member
// keeps the times of the items it read when it joined (sharingRoomActions.ts
// `toReplicas`). The room's screen reads the room and its members, not the
// items (roomService.ts `fetchRoom` with `items: false`).
//
// A member adds an item as `commitItemOperations` does: one transaction that
// reads the item and the member's own document, and writes both. A handoff is
// written as `writeHandoff` does: one transaction that reads the handoff and
// writes it. Every device listens to the room's handoffs and to the routes of
// each other member (sharingSync.ts, sharingHandoffSync.ts). A member who
// leaves, and the end of the room, list and delete as roomService.ts does.
//
//   npm run measure:sharing-emulator
//
// The result goes to the directory in ESP_SHARING_MEASURE_OUT
// (default: artifacts/sharing-emulator-measurement).

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  arrayUnion,
  collection,
  count,
  deleteDoc,
  getAggregateFromServer,
  getCountFromServer,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  sum,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  closeRoom,
  contentPatch,
  createRoom,
  dbOf,
  giveData,
  handoffPatch,
  handoffRef,
  inviteData,
  inviteRef,
  itemData,
  itemRef,
  joinRoom,
  layoutData,
  layoutRef,
  leaveRoom,
  mapData,
  mapRef,
  memberItemData,
  memberRef,
  openRoom,
  PART_MAX_BYTES,
  partData,
  partRef,
  proofRef,
  purchasePatch,
  roomRef,
  routeData,
  routeRef,
  seedRoom,
  seedRoute,
  setRuntime,
  startEnvironment,
  tombstonePatch,
  userLists,
  userRef,
} from "../tests/support/harness.mjs";

const FREE_TIER = { reads: 50_000, writes: 20_000, deletes: 20_000 };
const ITEM_COUNT = 600; // what a room holds (SHR-DEC-002)
const DAYS = ["1日目", "2日目"];
const PEOPLE = ["host", "member-1", "member-2", "member-3", "member-4"];

// The day that is simulated. Every number here is an assumption, not a measurement.
const DAY_PLAN = {
  sessionsPerPerson: 5, // the app is opened 5 times; each time the listeners start anew
  purchaseUpdates: 660, // every item once, 60 of them corrected once
  hostContentEdits: 10,
  hostTombstones: 3,
  lastSeenUpdatesPerPerson: 180, // 6 hours with the screen open, one update every 2 minutes
  routeUpdatesPerPerson: 40,
  mapReplacements: 2,
  mapPartBytes: 250_000,
  roomScreenOpensPerPerson: 3, // the sharing room's screen (state, members, invite)
  // `sharing-fs-v3`. The room holds 600 items in all, which is the most the
  // app lets a room hold: the host registers the rest.
  memberAddsPerMember: 10, // each of the 4 members other than the host
  handoffs: 50, // offered, accepted, and done once the receiver bought the item
  routeSendsPerHandoff: 3, // the giver once; the receiver twice (taken in, then put in its place)
  membersWhoLeave: 1, // at the end of the day, before the room ends
};
const MEMBER_ADDS = DAY_PLAN.memberAddsPerMember * (PEOPLE.length - 1);
const HOST_ITEMS = ITEM_COUNT - MEMBER_ADDS;
// The purchases past one for every item are corrections of the first items.
const CORRECTED_PURCHASES = DAY_PLAN.purchaseUpdates - ITEM_COUNT;

const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));
const elapsed = async (work) => {
  const start = performance.now();
  const value = await work();
  return { value, milliseconds: Math.round(performance.now() - start) };
};
const attempt = async (work) => {
  try {
    const { milliseconds } = await elapsed(work);
    return { ok: true, milliseconds };
  } catch (error) {
    return {
      ok: false,
      error: String(error.code ?? error.message).slice(0, 200),
    };
  }
};

const startedAt = performance.now();
const progress = (text) =>
  process.stderr.write(
    `[${Math.round((performance.now() - startedAt) / 1000)} s] ${text}\n`,
  );

const env = await startEnvironment();
const result = {
  measuredOn: "Firestore emulator",
  generatedAt: new Date().toISOString(),
};

// ---- 1. batch and transaction sizes ---------------------------------------

const measureSizes = async () => {
  await env.clearFirestore();
  await setRuntime(env);
  const batches = [];
  for (const size of [10, 50, 100, 200, 300, 400, 500, 600]) {
    const host = `bench-host-${size}`;
    const roomId = `bench-batch-${size}`;
    await seedRoom(env, { roomId, host, status: "initializing" });
    const db = dbOf(env, host);
    const batch = writeBatch(db);
    for (let index = 0; index < size; index += 1)
      batch.set(itemRef(db, roomId, `item-${index}`), itemData(host, index));
    batches.push({ documents: size, ...(await attempt(() => batch.commit())) });
    progress(`batch of ${size}`);
  }

  await seedRoom(env, {
    roomId: "bench-tx",
    host: "tx-host",
    members: ["tx-member"],
    items: ITEM_COUNT,
  });
  const transactions = [];
  for (const size of [10, 50, 100, 200, 300, ITEM_COUNT]) {
    const db = dbOf(env, "tx-member");
    transactions.push({
      documents: size,
      ...(await attempt(() =>
        runTransaction(db, async (transaction) => {
          const references = Array.from({ length: size }, (_, index) =>
            itemRef(db, "bench-tx", `item-${index}`),
          );
          const versions = [];
          for (const reference of references)
            versions.push((await transaction.get(reference)).data().rowVersion);
          references.forEach((reference, index) =>
            transaction.update(
              reference,
              purchasePatch(
                "tx-member",
                versions[index] + 1,
                `op-tx-${size}-${index}`,
              ),
            ),
          );
        }),
      )),
    });
  }

  progress("transactions done");
  // The operations that touch the most documents of different kinds.
  const operations = [];
  await seedRoom(env, {
    roomId: "bench-ops",
    host: "ops-host",
    members: ["ops-member"],
    layoutDays: Array.from({ length: 10 }, (_, index) => `day-${index}`),
  });
  for (let index = 0; index < 10; index += 1)
    await seedRoute(env, "bench-ops", "ops-member", `day-${index}`);
  const hostDb = dbOf(env, "ops-host");
  const fullMap = () => {
    const batch = writeBatch(hostDb);
    batch.update(roomRef(hostDb, "bench-ops"), {
      mapIds: ["map-full"],
      updatedAt: serverTimestamp(),
    });
    batch.set(
      mapRef(hostDb, "bench-ops", "map-full"),
      mapData("ops-host", {
        partCount: 4,
        compressedBytes: 4 * PART_MAX_BYTES,
      }),
    );
    for (let index = 0; index < 4; index += 1)
      batch.set(
        partRef(hostDb, "bench-ops", "map-full", index),
        partData(1, PART_MAX_BYTES),
      );
    return batch.commit();
  };
  operations.push({
    operation:
      "add a map: catalog, 4 parts of 900,000 bytes, room document (6 documents)",
    ...(await attempt(fullMap)),
  });
  operations.push({
    operation:
      "leave: room, member, join proof, 10 routes, room lists (14 documents)",
    ...(await attempt(() =>
      leaveRoom(dbOf(env, "ops-member"), "ops-member", "bench-ops", {
        routeDayKeys: Array.from({ length: 10 }, (_, index) => `day-${index}`),
      }),
    )),
  });
  return {
    itemCreationBatch: batches,
    purchaseTransaction: transactions,
    operations,
  };
};

// ---- 2. the first registration of 600 items --------------------------------

/** Protocol 5.1, steps 1 to 7, with `batchSize` items in one batch. */
const registerRoom = async (
  host,
  roomId,
  batchSize,
  tally,
  itemCount = ITEM_COUNT,
) => {
  const db = dbOf(env, host);
  const steps = [];
  const step = async (name, writes, lookups, work) => {
    const { milliseconds } = await elapsed(work);
    steps.push({ step: name, writes, milliseconds });
    tally?.request(writes, 0, lookups);
  };
  await step("room, host member, room lists", 3, 4, () =>
    createRoom(db, host, roomId),
  );
  for (let start = 0; start < itemCount; start += batchSize) {
    const size = Math.min(batchSize, itemCount - start);
    await step(`items ${start} to ${start + size - 1}`, size, 2, () => {
      const batch = writeBatch(db);
      for (let index = start; index < start + size; index += 1)
        batch.set(itemRef(db, roomId, `item-${index}`), itemData(host, index));
      return batch.commit();
    });
  }
  const counted = await elapsed(() =>
    getCountFromServer(collection(db, `sharingRooms/${roomId}/items`)),
  );
  if (counted.value.data().count !== itemCount)
    throw new Error("item count differs");
  tally?.get(1, 1); // one aggregation read for up to 1,000 index entries
  await step("per-day settings", 1, 2, () =>
    setDoc(layoutRef(db, roomId), layoutData(host, DAYS)),
  );
  for (const mapId of ["map-1", "map-2"]) {
    await step(`map ${mapId}: catalog, 1 part, room document`, 3, 3, () => {
      const batch = writeBatch(db);
      batch.update(roomRef(db, roomId), {
        mapIds: mapId === "map-1" ? ["map-1"] : ["map-1", "map-2"],
        updatedAt: serverTimestamp(),
      });
      batch.set(
        mapRef(db, roomId, mapId),
        mapData(host, {
          mapKey: mapId,
          compressedBytes: DAY_PLAN.mapPartBytes,
        }),
      );
      batch.set(
        partRef(db, roomId, mapId, 0),
        partData(1, DAY_PLAN.mapPartBytes),
      );
      return batch.commit();
    });
  }
  await getDocs(collection(db, `sharingRooms/${roomId}/maps`));
  tally?.get(2, 1);
  await step("open the room", 1, 0, () => openRoom(db, roomId, itemCount));
  await step("invite", 1, 1, () =>
    setDoc(
      inviteRef(db, `invite-of-${roomId}-0123456789`),
      inviteData(roomId, host),
    ),
  );
  return {
    batchSize,
    writes: steps.reduce((sum, entry) => sum + entry.writes, 0),
    requests: steps.length,
    milliseconds: steps.reduce((sum, entry) => sum + entry.milliseconds, 0),
    itemMilliseconds: steps
      .filter((entry) => entry.step.startsWith("items"))
      .reduce((sum, entry) => sum + entry.milliseconds, 0),
    countCheckMilliseconds: counted.milliseconds,
    steps,
  };
};

const measureRegistration = async () => {
  const runs = [];
  for (const batchSize of [50, 100, 300]) {
    await env.clearFirestore();
    await setRuntime(env);
    runs.push(
      await registerRoom(
        `reg-host-${batchSize}`,
        `reg-room-${batchSize}`,
        batchSize,
      ),
    );
    progress(`registration with ${batchSize} per batch`);
  }
  return runs;
};

// ---- 3. one day of use ------------------------------------------------------

const makeTally = () => {
  const phases = {};
  let current = "setup";
  const entry = () =>
    (phases[current] ??= {
      writes: 0,
      deletes: 0,
      readsByGet: 0,
      readsByListener: 0,
      rulesLookups: 0,
      requests: 0,
    });
  return {
    phases,
    phase: (name) => {
      if (name !== current) progress(name);
      current = name;
      entry();
    },
    request: (writes, deletes, lookups) => {
      const target = entry();
      target.writes += writes;
      target.deletes += deletes;
      target.rulesLookups += lookups;
      target.requests += 1;
    },
    get: (documents, lookups) => {
      const target = entry();
      target.readsByGet += documents;
      target.rulesLookups += lookups;
      target.requests += 1;
    },
    listen: (lookups) => {
      const target = entry();
      target.rulesLookups += lookups;
      target.requests += 1;
    },
    delivered: (documents) => {
      entry().readsByListener += documents;
    },
    deliveredTotal: () =>
      Object.values(phases).reduce(
        (sum, phase) => sum + phase.readsByListener,
        0,
      ),
  };
};

const measureDay = async () => {
  await env.clearFirestore();
  await setRuntime(env);
  const tally = makeTally();
  const roomId = "day-room";
  const settle = async () => {
    let last = -1;
    for (;;) {
      const now = tally.deliveredTotal();
      if (now === last) return;
      last = now;
      await sleep(300);
    }
  };

  // What each person's device holds: the version of every item it knows, the
  // newest item time (null until a listener has delivered one), the map versions.
  const known = Object.fromEntries(
    PEOPLE.map((uid) => [
      uid,
      { since: null, versions: new Map(), fullReads: 0, parts: {} },
    ]),
  );
  const routeVersions = Object.fromEntries(PEOPLE.map((uid) => [uid, 0]));
  const itemsOfRoom = (db) => collection(db, `sharingRooms/${roomId}/items`);
  const isLater = (a, b) =>
    a.seconds > b.seconds ||
    (a.seconds === b.seconds && a.nanoseconds > b.nanoseconds);
  // Items the server handed over: the device keeps the version and the time.
  const noteItemsOf = (state, documents) => {
    for (const document of documents) {
      const { rowVersion, updatedAt } = document.data();
      if ((state.versions.get(document.id) ?? 0) <= rowVersion)
        state.versions.set(document.id, rowVersion);
      if (state.since === null || isLater(updatedAt, state.since))
        state.since = updatedAt;
    }
  };

  /** One start of the app: a new connection, so every listener fetches anew. */
  const openSession = async (uid) => {
    const db = dbOf(env, uid);
    const stops = [];
    const state = known[uid];
    const noteItems = (documents) => noteItemsOf(state, documents);
    const started = (label, subscribe) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`${label} of ${uid} did not start`)),
          20_000,
        );
        stops.push(
          subscribe(() => {
            clearTimeout(timer);
            resolve();
          }, reject),
        );
      });
    // A query listener. The first result from the server is charged in full
    // (the documents may already be in the local cache); later ones by change.
    const watchQuery = (label, reference, onDocuments = () => {}) => {
      tally.listen(1);
      return started(label, (ready, fail) => {
        let synced = false;
        return onSnapshot(
          reference,
          { includeMetadataChanges: true },
          (snapshot) => {
            let documents;
            if (!synced) {
              if (snapshot.metadata.fromCache) return;
              synced = true;
              documents = snapshot.docs;
            } else {
              documents = snapshot
                .docChanges()
                .filter((change) => change.type !== "removed")
                .map((change) => change.doc);
            }
            documents = documents.filter(
              (document) => !document.metadata.hasPendingWrites,
            );
            tally.delivered(documents.length);
            onDocuments(documents);
            ready();
          },
          fail,
        );
      });
    };
    // A document listener: one read for each state that the server sent.
    const watchDocument = (label, reference, lookups) => {
      tally.listen(lookups);
      return started(label, (ready, fail) => {
        let counted = null;
        return onSnapshot(
          reference,
          { includeMetadataChanges: true },
          (snapshot) => {
            if (
              snapshot.metadata.fromCache ||
              snapshot.metadata.hasPendingWrites
            )
              return;
            const content = snapshot.exists()
              ? JSON.stringify(snapshot.data())
              : null;
            if (content !== null && content !== counted) {
              counted = content;
              tally.delivered(1);
            }
            ready();
          },
          fail,
        );
      });
    };

    // The room is read once before the listeners are attached.
    await getDoc(roomRef(db, roomId));
    tally.get(1, 0);
    await watchDocument("room", roomRef(db, roomId), 0);
    await watchQuery(
      "members",
      collection(db, `sharingRooms/${roomId}/members`),
    );
    // The items changed after the newest time the device holds. A device
    // that holds no time yet (the host before its first start: its records
    // come from its own event) listens to all items.
    await watchQuery(
      "items",
      state.since === null
        ? itemsOfRoom(db)
        : query(itemsOfRoom(db), where("updatedAt", ">", state.since)),
      noteItems,
    );
    // After the listener's first result: the count and the sum of the
    // versions, compared with what the device holds. One aggregation read
    // for up to 1,000 index entries. All items are read when they differ.
    const summary = (
      await getAggregateFromServer(itemsOfRoom(db), {
        count: count(),
        versionSum: sum("rowVersion"),
      })
    ).data();
    tally.get(1, 1);
    let versionSum = 0;
    for (const version of state.versions.values()) versionSum += version;
    if (
      summary.count !== state.versions.size ||
      summary.versionSum !== versionSum
    ) {
      const all = await getDocs(itemsOfRoom(db));
      tally.get(all.size, 1);
      noteItems(all.docs);
      state.fullReads += 1;
    }
    await watchDocument("settings", layoutRef(db, roomId), 1);
    await watchQuery(
      "maps",
      collection(db, `sharingRooms/${roomId}/maps`),
      (documents) => {
        for (const document of documents) {
          const version = document.data().contentVersion;
          if (state.parts[document.id] === version) continue;
          state.parts[document.id] = version;
          // A new content version: fetch the part (protocol 5.8). The host has it already.
          if (uid !== "host") {
            tally.get(1, 1);
            void getDoc(partRef(db, roomId, document.id, 0));
          }
        }
      },
    );
    // The routes of each other member, for the marks of whose list an item
    // is in (SHR-MARK-002): every device follows them while it shares.
    for (const other of PEOPLE)
      if (other !== uid)
        await watchQuery(
          `routes of ${other}`,
          collection(db, `sharingRooms/${roomId}/members/${other}/routes`),
        );
    // The handoffs of the room: all of them, whatever their state.
    await watchQuery(
      "handoffs",
      collection(db, `sharingRooms/${roomId}/handoffs`),
    );
    return { db, close: () => stops.forEach((stop) => stop()) };
  };

  // -- setup by the host, joins by the members
  tally.phase("setup: registration by the host");
  const registration = await registerRoom(
    "host",
    roomId,
    100,
    tally,
    HOST_ITEMS,
  );
  tally.phase("setup: 4 joins");
  for (const uid of PEOPLE.slice(1)) {
    const db = dbOf(env, uid);
    await getDoc(inviteRef(db, `invite-of-${roomId}-0123456789`));
    tally.get(1, 0);
    await joinRoom(db, uid, roomId, `invite-of-${roomId}-0123456789`);
    tally.request(4, 0, 6);
  }

  // -- what each device holds before its first start (the app's records from
  // creating or joining the room)
  tally.phase("day: first load of 5 people");
  // The host keeps what it registered: the versions, and no time of the server.
  for (let index = 0; index < HOST_ITEMS; index += 1)
    known.host.versions.set(`item-${index}`, 1);
  // A member reads the room it joined (the room, every item, the members) and
  // keeps the version and the server's time of every item.
  for (const uid of PEOPLE.slice(1)) {
    const db = dbOf(env, uid);
    await getDoc(roomRef(db, roomId));
    tally.get(1, 0);
    const [items, members] = await Promise.all([
      getDocs(itemsOfRoom(db)),
      getDocs(collection(db, `sharingRooms/${roomId}/members`)),
    ]);
    tally.get(items.size, 1);
    tally.get(members.size, 1);
    noteItemsOf(known[uid], items.docs);
  }

  // -- the day, in as many segments as there are sessions
  const segments = DAY_PLAN.sessionsPerPerson;
  const share = (total, segment) =>
    Math.floor((total * (segment + 1)) / segments) -
    Math.floor((total * segment) / segments);
  let purchaseIndex = 0;
  let contentIndex = 0;
  let mapVersion = 1;
  let handoffIndex = 0;
  // Every handoff of the day: [holderUid, itemId]. A settled one stays on
  // the server until its holder offers the item again, a party leaves, or
  // the room ends.
  const handoffsMade = [];
  const sendRoute = async (db, uid) => {
    routeVersions[uid] += 1;
    await setDoc(
      routeRef(db, roomId, uid, DAYS[0]),
      routeData(DAYS[0], {
        itemIds: Array.from({ length: 60 }, (_, index) => `item-${index}`),
        rowVersion: routeVersions[uid],
      }),
    );
    tally.request(1, 0, 3);
  };
  // One step of a handoff, as the app writes it: read, then write.
  const writeHandoff = async (db, holderUid, itemId, data) => {
    await runTransaction(db, async (transaction) => {
      const reference = handoffRef(db, roomId, holderUid, itemId);
      const snapshot = await transaction.get(reference);
      if (snapshot.exists()) transaction.update(reference, data);
      else transaction.set(reference, data);
    });
    tally.get(1, 1);
    tally.request(1, 0, 2);
  };
  const itemVersions = new Map();
  for (let segment = 0; segment < segments; segment += 1) {
    tally.phase(
      segment === 0
        ? "day: first load of 5 people"
        : "day: 4 more starts of the app",
    );
    const sessions = {};
    for (const uid of PEOPLE) sessions[uid] = await openSession(uid);
    await settle();

    // The members add their items at the start of the day, before the
    // purchases reach them.
    if (segment === 0) {
      tally.phase("day: items added by members");
      for (let added = 0; added < MEMBER_ADDS; added += 1) {
        const uid = PEOPLE[1 + (added % (PEOPLE.length - 1))];
        const itemId = `item-${HOST_ITEMS + added}`;
        const { db } = sessions[uid];
        await runTransaction(db, async (transaction) => {
          const item = itemRef(db, roomId, itemId);
          const member = memberRef(db, roomId, uid);
          await Promise.all([transaction.get(item), transaction.get(member)]);
          transaction.set(item, memberItemData(uid, HOST_ITEMS + added));
          transaction.update(member, {
            addedItemIds: arrayUnion(itemId),
            lastSeenAt: serverTimestamp(),
          });
        });
        tally.get(2, 1);
        tally.request(2, 0, 3);
      }
      await settle();
    }

    tally.phase("day: purchase records");
    for (
      let count = share(DAY_PLAN.purchaseUpdates, segment);
      count > 0;
      count -= 1
    ) {
      const uid = PEOPLE[purchaseIndex % PEOPLE.length];
      const itemId = `item-${purchaseIndex % ITEM_COUNT}`;
      const { db } = sessions[uid];
      const operationId = `op-purchase-${purchaseIndex}`;
      await runTransaction(db, async (transaction) => {
        const reference = itemRef(db, roomId, itemId);
        const data = (await transaction.get(reference)).data();
        transaction.update(
          reference,
          purchasePatch(uid, data.rowVersion + 1, operationId, {
            purchaseStatus:
              purchaseIndex < ITEM_COUNT ? "Purchased" : "SoldOut",
          }),
        );
        itemVersions.set(itemId, data.rowVersion + 1);
      });
      tally.get(1, 1);
      tally.request(1, 0, 2);
      purchaseIndex += 1;
    }

    tally.phase("day: content edits and deletions by the host");
    const hostDb = sessions.host.db;
    const hostEdits =
      share(DAY_PLAN.hostContentEdits, segment) +
      share(DAY_PLAN.hostTombstones, segment);
    const tombstones = share(DAY_PLAN.hostTombstones, segment);
    for (let count = 0; count < hostEdits; count += 1) {
      // Items that were bought earlier in the day and are not corrected later
      // (the corrections go to the first items; a deleted item takes none).
      const itemId = `item-${CORRECTED_PURCHASES + contentIndex}`;
      const reference = itemRef(hostDb, roomId, itemId);
      const rowVersion = (await getDoc(reference)).data().rowVersion + 1;
      tally.get(1, 1);
      const operationId = `op-content-${contentIndex}`;
      await updateDoc(
        reference,
        count < tombstones
          ? tombstonePatch("host", rowVersion, operationId)
          : contentPatch("host", rowVersion, operationId, {
              title: `edited ${contentIndex}`,
            }),
      );
      tally.request(1, 0, 2);
      contentIndex += 1;
    }

    tally.phase("day: last-seen updates");
    for (
      let count = share(DAY_PLAN.lastSeenUpdatesPerPerson, segment);
      count > 0;
      count -= 1
    ) {
      await Promise.all(
        PEOPLE.map((uid) =>
          updateDoc(memberRef(sessions[uid].db, roomId, uid), {
            lastSeenAt: serverTimestamp(),
          }),
        ),
      );
      PEOPLE.forEach(() => tally.request(1, 0, 1));
    }

    tally.phase("day: routes");
    for (
      let count = share(DAY_PLAN.routeUpdatesPerPerson, segment);
      count > 0;
      count -= 1
    ) {
      await Promise.all(PEOPLE.map((uid) => sendRoute(sessions[uid].db, uid)));
    }

    // A handoff: offered by the holder, accepted by the member it names,
    // and done once that member bought the item. Each of the two sends its
    // route as its list changes.
    tally.phase("day: handoffs");
    for (let count = share(DAY_PLAN.handoffs, segment); count > 0; count -= 1) {
      const holder = PEOPLE[handoffIndex % PEOPLE.length];
      const taker = PEOPLE[(handoffIndex + 1) % PEOPLE.length];
      const itemId = `item-${handoffIndex}`;
      await writeHandoff(
        sessions[holder].db,
        holder,
        itemId,
        giveData(holder, itemId, taker),
      );
      await writeHandoff(
        sessions[taker].db,
        holder,
        itemId,
        handoffPatch("accepted", 2, { respondedByUid: taker }),
      );
      tally.phase("day: routes sent for the handoffs");
      await sendRoute(sessions[holder].db, holder);
      for (let sent = 1; sent < DAY_PLAN.routeSendsPerHandoff; sent += 1)
        await sendRoute(sessions[taker].db, taker);
      tally.phase("day: handoffs");
      await writeHandoff(
        sessions[taker].db,
        holder,
        itemId,
        handoffPatch("done", 3),
      );
      handoffsMade.push([holder, itemId]);
      handoffIndex += 1;
    }

    tally.phase("day: map replacements");
    for (
      let count = share(DAY_PLAN.mapReplacements, segment);
      count > 0;
      count -= 1
    ) {
      mapVersion += 1;
      const batch = writeBatch(hostDb);
      batch.update(mapRef(hostDb, roomId, "map-1"), {
        contentVersion: mapVersion,
        contentHash: mapVersion.toString(16).padStart(64, "0"),
        rowVersion: mapVersion,
        updatedByUid: "host",
        updatedAt: serverTimestamp(),
      });
      batch.set(
        partRef(hostDb, roomId, "map-1", 0),
        partData(mapVersion, DAY_PLAN.mapPartBytes),
      );
      await batch.commit();
      tally.request(2, 0, 3);
    }
    await settle();
    for (const session of Object.values(sessions)) session.close();
  }

  // -- the sharing room's screen: the room and its members, not the items
  tally.phase("day: the room's screen is opened");
  for (const uid of PEOPLE) {
    const db = dbOf(env, uid);
    for (let open = 0; open < DAY_PLAN.roomScreenOpensPerPerson; open += 1) {
      await getDoc(roomRef(db, roomId));
      tally.get(1, 0);
      const members = await getDocs(
        collection(db, `sharingRooms/${roomId}/members`),
      );
      tally.get(members.size, 1);
    }
  }

  // -- one member leaves (protocol 5.7): it lists its routes and the room's
  // handoffs, and deletes those that name it in the write that takes it out.
  tally.phase("end: one member leaves");
  const leaver = PEOPLE[PEOPLE.length - 1];
  const taken = new Set();
  let leave = null;
  if (DAY_PLAN.membersWhoLeave > 0) {
    const db = dbOf(env, leaver);
    const routes = await getDocs(
      collection(db, `sharingRooms/${roomId}/members/${leaver}/routes`),
    );
    tally.get(routes.size, 1);
    const listed = await getDocs(
      collection(db, `sharingRooms/${roomId}/handoffs`),
    );
    tally.get(listed.size, 1);
    const own = listed.docs
      .map((entry) => entry.data())
      .filter((data) =>
        [data.holderUid, data.takerUid, data.respondedByUid].includes(leaver),
      );
    await leaveRoom(db, leaver, roomId, {
      routeDayKeys: [DAYS[0]],
      handoffs: own.map((data) => [data.holderUid, data.itemId]),
    });
    for (const data of own) taken.add(`${data.holderUid}_${data.itemId}`);
    // The room and the member's room lists; the member, its join proof, its
    // route and its handoffs.
    tally.request(2, 3 + own.length, 3);
    leave = {
      handoffsListed: listed.size,
      handoffsDeleted: own.length,
      routesDeleted: routes.size,
    };
  }
  const present = PEOPLE.filter(
    (uid) => DAY_PLAN.membersWhoLeave === 0 || uid !== leaver,
  );

  // -- the end of the room (protocol 5.7). The host lists what it deletes
  // (roomService.ts `closeRoom`): the items, the maps, each member's routes
  // and the handoffs.
  tally.phase("end: close and delete");
  const hostDb = dbOf(env, "host");
  await closeRoom(hostDb, roomId);
  tally.request(1, 0, 0);
  tally.get((await getDocs(itemsOfRoom(hostDb))).size, 1);
  tally.get(
    (await getDocs(collection(hostDb, `sharingRooms/${roomId}/maps`))).size,
    1,
  );
  for (const uid of present)
    tally.get(
      (
        await getDocs(
          collection(hostDb, `sharingRooms/${roomId}/members/${uid}/routes`),
        )
      ).size,
      1,
    );
  const handoffsLeft = await getDocs(
    collection(hostDb, `sharingRooms/${roomId}/handoffs`),
  );
  tally.get(handoffsLeft.size, 1);
  if (handoffsLeft.size !== handoffsMade.length - taken.size)
    throw new Error("the handoffs left differ from those made");
  const deletions = [inviteRef(hostDb, `invite-of-${roomId}-0123456789`)];
  for (let index = 0; index < ITEM_COUNT; index += 1)
    deletions.push(itemRef(hostDb, roomId, `item-${index}`));
  for (const mapId of ["map-1", "map-2"])
    deletions.push(
      partRef(hostDb, roomId, mapId, 0),
      mapRef(hostDb, roomId, mapId),
    );
  deletions.push(layoutRef(hostDb, roomId));
  for (const uid of present)
    deletions.push(routeRef(hostDb, roomId, uid, DAYS[0]));
  for (const entry of handoffsLeft.docs) deletions.push(entry.ref);
  for (const uid of present.slice(1))
    deletions.push(
      proofRef(hostDb, roomId, uid),
      memberRef(hostDb, roomId, uid),
    );
  deletions.push(memberRef(hostDb, roomId, "host"));
  const cleanup = await elapsed(async () => {
    for (let start = 0; start < deletions.length; start += 100) {
      const slice = deletions.slice(start, start + 100);
      const batch = writeBatch(hostDb);
      for (const reference of slice) batch.delete(reference);
      await batch.commit();
      tally.request(0, slice.length, 1);
    }
  });
  // The member who left wrote its room lists when it left.
  for (const uid of present) {
    await setDoc(userRef(dbOf(env, uid), uid), userLists([], []));
    tally.request(1, 0, 1);
  }
  // A single delete after the batches, to show that nothing is left to reject it.
  await deleteDoc(itemRef(hostDb, roomId, "item-0"));
  tally.request(0, 0, 1);

  const totals = {
    writes: 0,
    deletes: 0,
    readsByGet: 0,
    readsByListener: 0,
    rulesLookups: 0,
  };
  for (const phase of Object.values(tally.phases))
    for (const key of Object.keys(totals)) totals[key] += phase[key];
  const reads = totals.readsByGet + totals.readsByListener;
  const readsWithLookups = reads + totals.rulesLookups;
  const percent = (value, limit) => Math.round((value / limit) * 1000) / 10;
  return {
    assumptions: {
      people: PEOPLE.length,
      items: ITEM_COUNT,
      itemsRegisteredByHost: HOST_ITEMS,
      itemsAddedByMembers: MEMBER_ADDS,
      days: DAYS.length,
      ...DAY_PLAN,
    },
    handoffs: {
      made: handoffsMade.length,
      // What the member who left found and deleted (null: nobody left).
      leave,
      deletedAtTheEnd: handoffsLeft.size,
    },
    registration: {
      writes: registration.writes,
      milliseconds: registration.milliseconds,
    },
    cleanup: { deletes: deletions.length, milliseconds: cleanup.milliseconds },
    itemReception: {
      listener:
        "items with updatedAt later than the newest time the device holds; all items while it holds no time (the host before its first start; a member keeps the times it read when it joined)",
      check:
        "one aggregation (count and sum of rowVersion) after the first result of each listener; all items are read when it differs from what the device holds",
      // How often the check differed, so that all items were read again.
      fullReadsAfterCheck: Object.fromEntries(
        PEOPLE.map((uid) => [uid, known[uid].fullReads]),
      ),
    },
    phases: tally.phases,
    totals: { ...totals, reads, readsWithLookups },
    shareOfFreeTierPercent: {
      reads: percent(reads, FREE_TIER.reads),
      readsWithRulesLookups: percent(readsWithLookups, FREE_TIER.reads),
      writes: percent(totals.writes, FREE_TIER.writes),
      deletes: percent(totals.deletes, FREE_TIER.deletes),
    },
    notes: [
      "readsByGet and readsByListener count the documents that the server sent to the clients.",
      "rulesLookups is calculated: requests times the documents that the rules reference.",
      "An aggregation is counted as one read (up to 1,000 index entries); the emulator does not report what a real project charges.",
      "The room's screen reads the room and its members each time it is opened, and no item.",
      "Every device listens to the routes of each other member and to all handoffs of the room. A settled handoff stays on the server, so each start of the app receives all of them again.",
      "The end counts what the host lists before it deletes (items, maps, routes, handoffs). Earlier measurements did not count these reads.",
      "The member who leaves does so after the last session of the day was closed: what its leaving sends to the devices of the others is not included.",
      "Not included: the small reads around a join (the gate, the room lists, the members for the colour), the invite the host's room screen reads, and a room that is taken in on a second device.",
      "A real project may count differently (for example a listener that resumes within 30 minutes).",
    ],
  };
};

try {
  result.sizes = await measureSizes();
  result.registration = await measureRegistration();
  result.day = await measureDay();
} finally {
  await env.cleanup();
}

const outputDirectory = path.resolve(
  process.env.ESP_SHARING_MEASURE_OUT ??
    "artifacts/sharing-emulator-measurement",
);
mkdirSync(outputDirectory, { recursive: true });
const outputFile = path.join(outputDirectory, "emulator-measurement.json");
writeFileSync(outputFile, `${JSON.stringify(result, null, 2)}\n`, "utf8");

const line = (text) => process.stdout.write(`${text}\n`);
line(`written: ${outputFile}`);
for (const [name, rows] of Object.entries(result.sizes))
  for (const row of rows)
    line(
      `${name}: ${row.documents ?? row.operation} -> ${row.ok ? `ok, ${row.milliseconds} ms` : `rejected (${row.error})`}`,
    );
for (const run of result.registration)
  line(
    `registration, ${run.batchSize} per batch: ${run.writes} writes, ${run.requests} requests, ${run.milliseconds} ms`,
  );
line(`day totals: ${JSON.stringify(result.day.totals)}`);
line(
  `share of the free tier (%): ${JSON.stringify(result.day.shareOfFreeTierPercent)}`,
);
process.exit(0);

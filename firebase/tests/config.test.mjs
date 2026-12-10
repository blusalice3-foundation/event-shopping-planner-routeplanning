// The files in `firebase/` other than the rules themselves: the initial value
// of `sharingConfig/runtime`, the index definitions, the CLI configuration.
// Requirements: SHR-FLG-003 (server gates), SHR-NFR-004, protocol 3.1.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, it } from "node:test";
import { getDoc, setDoc, updateDoc } from "firebase/firestore";
import {
  allowed,
  createRoom,
  dbOf,
  denied,
  INVITE_A,
  itemData,
  itemRef,
  joinRoom,
  PROTOCOL,
  purchasePatch,
  seedInvite,
  seedRoom,
  setRuntime,
  startEnvironment,
} from "./support/harness.mjs";

const readJson = (name) =>
  JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), "utf8"));
const rulesText = readFileSync(
  new URL("../firestore.rules", import.meta.url),
  "utf8",
);

describe("the initial value of sharingConfig/runtime", () => {
  const initial = readJson("sharing-runtime.initial.json");

  it("names the runtime document and closes every gate", () => {
    assert.equal(initial.document, "sharingConfig/runtime");
    assert.deepEqual(Object.keys(initial.fields).sort(), [
      "createEnabled",
      "joinEnabled",
      "protocolVersions",
      "reason",
      "writesEnabled",
    ]);
    assert.equal(initial.fields.createEnabled, false);
    assert.equal(initial.fields.joinEnabled, false);
    assert.equal(initial.fields.writesEnabled, false);
    assert.deepEqual(initial.fields.protocolVersions, [PROTOCOL]);
    assert.equal(typeof initial.fields.reason, "string");
    assert.deepEqual(initial.serverTimestampFields, ["updatedAt"]);
  });

  describe("with that value in place", () => {
    let env;
    before(async () => {
      env = await startEnvironment();
    });
    after(async () => {
      await env.cleanup();
    });
    beforeEach(async () => {
      await env.clearFirestore();
      await setRuntime(env, initial.fields);
    });

    it("rejects room creation, joining and item writes; reads still work", async () => {
      await denied(createRoom(dbOf(env, "host"), "host", "room-new"));
      await seedRoom(env, { roomId: "room-a", members: ["alice"], items: 1 });
      await seedInvite(env, INVITE_A, "room-a", "host");
      await denied(joinRoom(dbOf(env, "bob"), "bob", "room-a", INVITE_A));
      await denied(
        updateDoc(
          itemRef(dbOf(env, "alice"), "room-a", "item-0"),
          purchasePatch("alice", 2, "op-1"),
        ),
      );
      await denied(
        setDoc(
          itemRef(dbOf(env, "host"), "room-a", "item-9"),
          itemData("host", 9),
        ),
      );
      await allowed(getDoc(itemRef(dbOf(env, "alice"), "room-a", "item-0")));
    });
  });
});

describe("the index definitions and the CLI configuration", () => {
  it("defines no composite index and only removes single-field indexes", () => {
    const indexes = readJson("firestore.indexes.json");
    assert.deepEqual(indexes.indexes, []);
    assert.ok(indexes.fieldOverrides.length > 0);
    for (const override of indexes.fieldOverrides) {
      assert.deepEqual(
        override.indexes,
        [],
        `${override.collectionGroup}.${override.fieldPath}`,
      );
    }
    const excluded = indexes.fieldOverrides.map(
      (override) => `${override.collectionGroup}.${override.fieldPath}`,
    );
    // The byte column of a map part must not be indexed (protocol 3.9).
    assert.ok(excluded.includes("parts.data"));
  });

  it("points the CLI at the rules and index files, and the emulator at this machine only", () => {
    const config = readJson("firebase.json");
    assert.equal(config.firestore.rules, "firestore.rules");
    assert.equal(config.firestore.indexes, "firestore.indexes.json");
    assert.equal(config.emulators.firestore.host, "127.0.0.1");
    assert.equal(config.emulators.singleProjectMode, true);
  });

  it("has rules of version 2 without an unconditional allow or a catch-all match", () => {
    assert.match(rulesText, /^rules_version = '2';/m);
    assert.doesNotMatch(rulesText, /allow[^;]*:\s*if\s+true\s*;/);
    // Paths that the rules do not name stay denied by default (see rules-rooms.test.mjs).
    assert.doesNotMatch(rulesText, /\{[A-Za-z]+=\*\*\}/);
  });
});

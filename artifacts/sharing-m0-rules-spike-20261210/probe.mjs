// Does the emulator enforce the documented access-call limits (10 per request, 20 per batch),
// and are repeated calls to the same document counted once?
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, setDoc, writeBatch } from "firebase/firestore";

const distinct = (n) =>
  Array.from({ length: n }, (_, i) => `exists(/databases/$(database)/documents/probeDocs/d${i})`).join(" && ");
const rules = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /single10/{id} { allow write: if ${distinct(10)}; }
    match /single11/{id} { allow write: if ${distinct(11)}; }
    match /perWriteDistinct/{id} {
      allow write: if exists(/databases/$(database)/documents/probeDocs/$(request.resource.data.k));
    }
    match /perWriteSame/{id} {
      allow write: if exists(/databases/$(database)/documents/probeDocs/d0)
        && get(/databases/$(database)/documents/probeDocs/d1).data.v == 1;
    }
  }
}`;
const env = await initializeTestEnvironment({ projectId: "demo-sharing-m0-probe", firestore: { rules } });
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  for (let i = 0; i < 40; i++) await setDoc(doc(db, "probeDocs", `d${i}`), { v: 1 });
});
const db = env.authenticatedContext("u").firestore();
const attempt = async (name, p) => {
  try {
    await p;
    console.log(`ALLOWED  ${name}`);
  } catch (e) {
    console.log(`REJECTED ${name}  (${e.code}) ${String(e.message).split("\n").slice(-1)[0].slice(0, 200)}`);
  }
};
await attempt("single write, 10 distinct documents read by rules", setDoc(doc(db, "single10", "a"), { x: 1 }));
await attempt("single write, 11 distinct documents read by rules", setDoc(doc(db, "single11", "a"), { x: 1 }));
for (const n of [10, 20, 21, 30]) {
  const b = writeBatch(db);
  for (let i = 0; i < n; i++) b.set(doc(db, "perWriteDistinct", `w${n}-${i}`), { k: `d${i}` });
  await attempt(`batch of ${n} writes, each reading a different document`, b.commit());
}
for (const n of [10, 11, 21, 100, 400]) {
  const b = writeBatch(db);
  for (let i = 0; i < n; i++) b.set(doc(db, "perWriteSame", `s${n}-${i}`), { x: i });
  await attempt(`batch of ${n} writes, each reading the same two documents`, b.commit());
}
await env.cleanup();
process.exit(0);

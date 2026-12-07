// Size of each kind of stored data in a backup (counts and bytes only; no names are printed).
import fs from "node:fs";
const root = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const data = root.data ?? root;
const bytes = (v) => Buffer.byteLength(JSON.stringify(v ?? null), "utf8");
const out = {};
for (const [store, value] of Object.entries(data)) out[store] = bytes(value);
console.log("BYTES", JSON.stringify(out));
const maps = data.mapData ?? {};
let i = 0;
for (const days of Object.values(maps)) {
  i++;
  const d = Object.values(days);
  console.log(
    "MAP event#" + i,
    JSON.stringify({
      days: d.length,
      cells: d.map((m) => m.cells?.length ?? 0),
      merged: d.map((m) => m.mergedCells?.length ?? 0),
      blocks: d.map((m) => m.blocks?.length ?? 0),
      bytes: d.map((m) => bytes(m)),
    }),
  );
}
let j = 0;
for (const list of Object.values(data.eventLists ?? {})) {
  j++;
  console.log("ITEMS event#" + j, JSON.stringify({ items: Array.isArray(list) ? list.length : null, bytes: bytes(list) }));
}

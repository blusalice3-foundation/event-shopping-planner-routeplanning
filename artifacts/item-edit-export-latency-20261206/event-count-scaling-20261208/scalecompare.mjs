// Compare two profile summaries (profsum3 JSON): functions whose time grows with the number of stored events.
import fs from "node:fs";
const [a, b, by = "total", top = "45"] = process.argv.slice(2);
const A = JSON.parse(fs.readFileSync(a, "utf8"));
const B = JSON.parse(fs.readFileSync(b, "utf8"));
console.log(`===== ${A.label} busy ${A.busy} ms  ->  ${B.label} busy ${B.busy} ms   (by ${by})`);
const keys = new Set([...Object.keys(A.rows), ...Object.keys(B.rows)]);
const rows = [...keys]
  .filter((k) => !/^\((root|program|idle)\)/.test(k))
  .map((k) => ({ k, a: A.rows[k]?.[by] ?? 0, b: B.rows[k]?.[by] ?? 0, src: (B.rows[k] ?? A.rows[k]).src }))
  .sort((x, y) => y.b - y.a - (x.b - x.a))
  .slice(0, Number(top));
for (const r of rows) console.log(`${String(r.a).padStart(6)} ${String(r.b).padStart(6)} ${String(r.b - r.a).padStart(6)}  ${r.k}  | ${r.src.slice(0, 150)}`);

const fs = require("fs");
const r = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const rows = [];
const walk = (s, file) => {
  for (const spec of s.specs || []) for (const t of spec.tests || []) for (const res of t.results || [])
    rows.push({ file: (spec.file || file || "").split(/[\\/]/).pop(), title: spec.title.slice(0, 70), start: new Date(res.startTime), dur: res.duration, status: res.status, worker: res.workerIndex });
  for (const c of s.suites || []) walk(c, s.file || file);
};
for (const s of r.suites) walk(s, s.file);
rows.sort((a, b) => a.start - b.start);
const jst = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(11, 19);
console.log("total results", rows.length, "stats", JSON.stringify(r.stats));
const lo = Date.parse("2026-12-15T18:05:00Z"), hi = Date.parse("2026-12-15T18:07:00Z");
for (const x of rows) { const end = x.start.getTime() + x.dur; if (end >= lo && x.start.getTime() <= hi) console.log(jst(x.start), "->", jst(new Date(end)), "w" + x.worker, x.status.padEnd(8), String(x.dur).padStart(6) + "ms", x.file, "|", x.title); }
const byStatus = {}; for (const x of rows) byStatus[x.status] = (byStatus[x.status] || 0) + 1; console.log(JSON.stringify(byStatus));
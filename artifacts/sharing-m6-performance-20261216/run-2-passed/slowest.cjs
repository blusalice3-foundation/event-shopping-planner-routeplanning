const fs = require("fs"), path = require("path");
const run = process.argv[2];
for (const g of ["shopping", "range", "drag", "transfer"]) {
  const rep = JSON.parse(fs.readFileSync(path.join(run, g, "report.json"), "utf8"));
  const found = [];
  const scan = (v, trail, test) => {
    if (!v || typeof v !== "object") return;
    if (!Array.isArray(v) && typeof v.medianMs === "number" && typeof v.p95Ms === "number") found.push({ trail: trail.slice(-3).join("."), median: v.medianMs, p95: v.p95Ms, count: v.count, test });
    for (const [k, x] of Object.entries(v)) scan(x, [...trail, k], test);
  };
  let attachments = 0;
  const walk = (s) => {
    for (const spec of s.specs || []) for (const t of spec.tests || []) for (const res of t.results || []) for (const a of res.attachments || []) {
      if (!/json/.test(a.contentType || "")) continue;
      let text = null;
      if (a.body) text = Buffer.from(a.body, "base64").toString("utf8"); else if (a.path && fs.existsSync(a.path)) text = fs.readFileSync(a.path, "utf8");
      if (!text) continue;
      try { attachments++; scan(JSON.parse(text), [a.name], spec.title.slice(0, 60)); } catch {}
    }
    for (const c of s.suites || []) walk(c);
  };
  for (const s of rep.suites) walk(s);
  const kinds = {};
  for (const f of found) { const k = f.trail.replace(/^[^.]*\./, ""); (kinds[k] ||= []).push(f); }
  console.log("==", g, "json attachments:", attachments, "summaries:", found.length);
  for (const [k, list] of Object.entries(kinds)) {
    const maxMed = list.reduce((a, b) => (b.median > a.median ? b : a)), maxP = list.reduce((a, b) => (b.p95 > a.p95 ? b : a));
    const counts = [...new Set(list.map((x) => x.count))].join("/");
    console.log(`  ${k.padEnd(34)} n=${String(list.length).padStart(3)} count=${counts}  max median=${maxMed.median.toFixed(1)}  max p95=${maxP.p95.toFixed(1)}  (${maxP.test})`);
  }
}
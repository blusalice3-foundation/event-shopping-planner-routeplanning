// Summarize a CDP CPU profile into inclusive / self time per function (same format as prof2.mjs).
import fs from "node:fs";
import path from "node:path";
const repo = process.env.ESP_REPO;

const sources = new Map();
export function summarize(outDir, id, label, prof) {
  const nodes = new Map(prof.nodes.map((n) => [n.id, n]));
  const self = new Map();
  const dt = prof.timeDeltas;
  prof.samples.forEach((s, i) => self.set(s, (self.get(s) || 0) + (dt[i] || 0) / 1000));
  const total = new Map();
  const walk = (nid) => {
    const n = nodes.get(nid);
    let t = self.get(nid) || 0;
    for (const c of n.children || []) t += walk(c);
    total.set(nid, t);
    return t;
  };
  walk(prof.nodes[0].id);
  const key = (n) => `${n.callFrame.functionName || "(anon)"}@${path.basename(n.callFrame.url || "")}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`;
  const aggSelf = new Map(), aggTotal = new Map(), frames = new Map();
  const walk2 = (nid, seen) => {
    const n = nodes.get(nid);
    const k = key(n);
    aggSelf.set(k, (aggSelf.get(k) || 0) + (self.get(nid) || 0));
    frames.set(k, n.callFrame);
    const first = !seen.has(k);
    if (first) { aggTotal.set(k, (aggTotal.get(k) || 0) + total.get(nid)); seen.add(k); }
    for (const c of n.children || []) walk2(c, seen);
    if (first) seen.delete(k);
  };
  walk2(prof.nodes[0].id, new Set());
  const snippet = (f) => {
    if (!f.url || !f.url.includes("127.0.0.1")) return "";
    if (!sources.has(f.url)) {
      const rel = decodeURIComponent(new URL(f.url).pathname.replace(/^\//, ""));
      try { sources.set(f.url, fs.readFileSync(path.join(repo, "dist", rel), "utf8")); } catch { sources.set(f.url, ""); }
    }
    const lines = sources.get(f.url).split("\n");
    return (lines[f.lineNumber] || "").slice(f.columnNumber, f.columnNumber + 260).replace(/\s+/g, " ");
  };
  const out = [`===== ${label}`];
  const top = (m, n) => [...m.entries()].filter(([k]) => !k.startsWith("(root)") && !k.startsWith("(program)") && !k.startsWith("(idle)")).sort((a, b) => b[1] - a[1]).slice(0, n);
  out.push("-- inclusive (ms)");
  for (const [k, v] of top(aggTotal, 110)) out.push(`${v.toFixed(0).padStart(6)}  ${k}  | ${snippet(frames.get(k))}`);
  out.push("-- self (ms)");
  for (const [k, v] of top(aggSelf, 45)) out.push(`${v.toFixed(0).padStart(6)}  ${k}  | ${snippet(frames.get(k))}`);
  fs.writeFileSync(path.join(outDir, `${id}.txt`), out.join("\n"));
  const idle = [...aggSelf.entries()].filter(([k]) => k.startsWith("(idle)")).reduce((a, [, v]) => a + v, 0);
  const all = [...aggSelf.values()].reduce((a, v) => a + v, 0);
  console.log("PROFILE", id, label, "busy(ms)", (all - idle).toFixed(0));
}

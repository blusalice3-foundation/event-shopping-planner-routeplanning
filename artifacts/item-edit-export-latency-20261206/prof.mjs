import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const [outDir, kind, eventXlsx] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const profile = path.join(outDir, "profile-" + kind);
fs.rmSync(profile, { recursive: true, force: true });
const context = await chromium.launchPersistentContext(profile, { viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
const page = context.pages()[0] ?? (await context.newPage());
page.setDefaultTimeout(8000);
const cdp = await context.newCDPSession(page);
await cdp.send("Profiler.enable");
await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
const sources = new Map();
const summarize = async (label, prof) => {
  const nodes = new Map(prof.nodes.map((n) => [n.id, n]));
  const self = new Map();
  const dt = prof.timeDeltas;
  prof.samples.forEach((id, i) => self.set(id, (self.get(id) || 0) + (dt[i] || 0) / 1000));
  const total = new Map();
  const walk = (id) => {
    const n = nodes.get(id);
    let t = self.get(id) || 0;
    for (const c of n.children || []) t += walk(c);
    total.set(id, t);
    return t;
  };
  walk(prof.nodes[0].id);
  const key = (n) => `${n.callFrame.functionName || "(anon)"}@${path.basename(n.callFrame.url || "")}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`;
  const aggSelf = new Map(), aggTotal = new Map(), frames = new Map();
  // inclusive time per function: count a function once per stack (outermost occurrence)
  const walk2 = (id, seen) => {
    const n = nodes.get(id);
    const k = key(n);
    aggSelf.set(k, (aggSelf.get(k) || 0) + (self.get(id) || 0));
    frames.set(k, n.callFrame);
    const first = !seen.has(k);
    if (first) { aggTotal.set(k, (aggTotal.get(k) || 0) + total.get(id)); seen.add(k); }
    for (const c of n.children || []) walk2(c, seen);
    if (first) seen.delete(k);
  };
  walk2(prof.nodes[0].id, new Set());
  const snippet = async (f) => {
    if (!f.url || !f.url.includes("127.0.0.1")) return "";
    if (!sources.has(f.url)) { const rel = new URL(f.url).pathname.replace(/^\//, ""); try { sources.set(f.url, fs.readFileSync(path.join("dist", rel), "utf8")); } catch { sources.set(f.url, ""); } }
    const lines = sources.get(f.url).split("\n");
    return (lines[f.lineNumber] || "").slice(f.columnNumber, f.columnNumber + 170).replace(/\s+/g, " ");
  };
  const out = [`===== ${label}`];
  const top = (m, title, n) => [...m.entries()].filter(([k]) => !k.startsWith("(root)") && !k.startsWith("(program)") && !k.startsWith("(idle)")).sort((a, b) => b[1] - a[1]).slice(0, n);
  out.push("-- inclusive (ms)");
  for (const [k, v] of top(aggTotal, "", 45)) out.push(`${v.toFixed(0).padStart(6)}  ${k}  | ${await snippet(frames.get(k))}`);
  out.push("-- self (ms)");
  for (const [k, v] of top(aggSelf, "", 30)) out.push(`${v.toFixed(0).padStart(6)}  ${k}  | ${await snippet(frames.get(k))}`);
  fs.writeFileSync(path.join(outDir, `${label}.txt`), out.join("\n"));
  console.log("WROTE", label, "idle", (aggSelf.get([...aggSelf.keys()].find((k) => k.startsWith("(idle)"))) || 0).toFixed(0));
};
const profiled = async (label, act, wait = 900) => {
  await cdp.send("Profiler.start");
  await act();
  await page.waitForTimeout(wait);
  const { profile: prof } = await cdp.send("Profiler.stop");
  await summarize(label, prof);
};
const btn = (name) => page.getByRole("button", { name, exact: true });
const cards = () => page.locator("[data-item-id]");
try {
  await page.goto("http://127.0.0.1:4190/");
  await page.locator("#loading-screen").waitFor({ state: "hidden" });
  await page.waitForTimeout(800);
  await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
  await page.getByRole("dialog").last().getByRole("button", { name: "別名で復元", exact: true }).click();
  await page.getByRole("button", { name: /^2日目/ }).first().waitFor({ timeout: 90000 });
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: /^2日目/ }).first().click();
  await page.waitForTimeout(800);
  await page.getByRole("group", { name: "モード切替" }).getByRole("button", { name: "編集モード", exact: true }).click();
  await page.waitForTimeout(1000);
  const press = async (n) => {
    const pt = await cards().nth(n).evaluate((el) => {
      const r = el.getBoundingClientRect();
      for (let y = r.top + 6; y < r.bottom - 4; y += 6)
        for (let x = r.left + 30; x < r.right - 10; x += 12) {
          const t = document.elementFromPoint(x, y);
          if (t && el.contains(t) && !t.closest("[data-drag-handle], button, input, select, a, label, [data-no-long-press]")) return { x, y };
        }
      return null;
    });
    await page.mouse.move(pt.x, pt.y); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.up();
    await page.waitForTimeout(300);
  };
  await press(1);
  await profiled("edit-open-1", () => btn("編集").first().click());
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  await press(2);
  await profiled("edit-open-2", () => btn("編集").first().click());
  const d = page.locator('[aria-modal="true"]').last();
  await d.getByLabel("ナンバー", { exact: false }).first().click();
  await page.keyboard.press("End");
  await profiled("edit-type-number", () => page.keyboard.insertText("1"));
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  const dis = page.getByRole("button", { name: /^破棄/ });
  if (await dis.count()) await dis.first().click();
  await page.waitForTimeout(500);
  await btn("メインメニュー").click(); await page.waitForTimeout(400);
  await btn("イベント一覧画面へ").click(); await page.waitForTimeout(600);
  await btn("メニュー").first().click(); await page.waitForTimeout(300);
  await profiled("export-open-1", () => page.getByRole("button", { name: /Excel形式で出力/ }).click(), 1200);
  await btn("閉じる").first().click(); await page.waitForTimeout(400);
  await btn("メニュー").first().click(); await page.waitForTimeout(300);
  await profiled("export-open-2", () => page.getByRole("button", { name: /Excel形式で出力/ }).click(), 1200);
  const x = page.locator('[aria-modal="true"]').last();
  await profiled("export-toggle", () => x.getByRole("checkbox").nth(1).click({ force: true }), 900);
} catch (e) {
  console.log("FAIL", String(e).slice(0, 500));
  await page.screenshot({ path: path.join(outDir, "fail.png") }).catch(() => {});
}
await context.close();

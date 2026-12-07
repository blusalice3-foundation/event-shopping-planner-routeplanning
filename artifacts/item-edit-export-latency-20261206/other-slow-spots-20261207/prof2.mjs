// CPU profiles (PC width) of the slow operations found by survey.mjs. Same summary format as the plan's prof.mjs.
import fs from "node:fs";
import path from "node:path";
import { startPreview, open, repo } from "./lib.mjs";

const [outDir, eventXlsx] = process.argv.slice(2);
const only = (process.env.SECTIONS || "all").split(",");
const want = (s) => only.includes("all") || only.includes(s);
const server = await startPreview();
let h;
try {
  h = await open({ outDir, kind: "pc", eventXlsx, cpu: 1 });
  const { page, cdp, shot, dump, btn, closeAny, mode, menu, cards, day, waitSaved, longPressCard } = h;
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
    const snippet = (f) => {
      if (!f.url || !f.url.includes("127.0.0.1")) return "";
      if (!sources.has(f.url)) { const rel = decodeURIComponent(new URL(f.url).pathname.replace(/^\//, "")); try { sources.set(f.url, fs.readFileSync(path.join(repo, "dist", rel), "utf8")); } catch { sources.set(f.url, ""); } }
      const lines = sources.get(f.url).split("\n");
      return (lines[f.lineNumber] || "").slice(f.columnNumber, f.columnNumber + 200).replace(/\s+/g, " ");
    };
    const out = [`===== ${label}`];
    const top = (m, n) => [...m.entries()].filter(([k]) => !k.startsWith("(root)") && !k.startsWith("(program)") && !k.startsWith("(idle)")).sort((a, b) => b[1] - a[1]).slice(0, n);
    out.push("-- inclusive (ms)");
    for (const [k, v] of top(aggTotal, 60)) out.push(`${v.toFixed(0).padStart(6)}  ${k}  | ${snippet(frames.get(k))}`);
    out.push("-- self (ms)");
    for (const [k, v] of top(aggSelf, 30)) out.push(`${v.toFixed(0).padStart(6)}  ${k}  | ${snippet(frames.get(k))}`);
    fs.writeFileSync(path.join(outDir, `${label}.txt`), out.join("\n"));
    const idle = [...aggSelf.entries()].filter(([k]) => k.startsWith("(idle)")).reduce((a, [, v]) => a + v, 0);
    const all = [...aggSelf.values()].reduce((a, v) => a + v, 0);
    console.log("WROTE", label, "busy(ms)", (all - idle).toFixed(0));
  };
  const profiled = async (label, act, wait = 1500) => {
    await cdp.send("Profiler.start");
    try {
      await act();
      await page.waitForTimeout(wait);
    } finally {
      const { profile: prof } = await cdp.send("Profiler.stop");
      await summarize(label, prof);
    }
  };
  const step = async (name, fn) => {
    if (!want(name)) return;
    console.log("STEP", name);
    try {
      await fn();
    } catch (e) {
      console.log("FAILSTEP", name, String(e).split("\n")[0].slice(0, 220));
      await shot("fail-" + name);
      await dump("fail-" + name);
    }
    await closeAny().catch(() => {});
  };
  const approveBtn = () => page.getByRole("button", { name: "確認して保存", exact: true });
  const side = async (name) => {
    await menu();
    await page.waitForTimeout(400);
    await page.getByTestId("app-side-menu").getByRole("button", { name }).first().click();
    await page.waitForTimeout(1500);
  };
  const toMap = async () => {
    const b = page.getByTitle("マップ表示に切り替え", { exact: true });
    if (await b.count()) { await b.first().click(); await page.locator("canvas").first().waitFor(); await page.waitForTimeout(1500); }
  };
  const panelSel = '[role="dialog"], [aria-modal="true"]';

  await day(2).click();
  await page.waitForTimeout(800);
  await mode("編集モード").click();
  await page.waitForTimeout(800);

  await step("itemsave", async () => {
    for (const i of [1, 2]) {
      await longPressCard(i);
      await btn("編集").first().click();
      await page.waitForTimeout(700);
      const d = page.locator('[aria-modal="true"]').last();
      await d.getByLabel("タイトル", { exact: false }).first().click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("x");
      await profiled(`item-save-title-${i}`, () => d.getByRole("button", { name: "保存", exact: true }).click());
      await waitSaved();
    }
    await longPressCard(3);
    await btn("編集").first().click();
    await page.waitForTimeout(700);
    const d = page.locator('[aria-modal="true"]').last();
    const pr = d.locator("select").filter({ hasText: "最優先" }).first();
    await pr.selectOption({ index: 1 });
    await profiled("item-save-priority", () => d.getByRole("button", { name: "保存", exact: true }).click());
    if (await approveBtn().count()) await approveBtn().click();
    await waitSaved();
  });

  await step("block", async () => {
    await toMap();
    await side(/^ブロック定義/);
    const panel = page.locator(panelSel).last();
    await panel.getByRole("button", { name: /^b 46セル/ }).click();
    await panel.getByRole("button", { name: "編集", exact: true }).click();
    await page.waitForTimeout(500);
    await panel.getByRole("textbox").first().click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("2");
    await panel.getByRole("button", { name: /^(確定|適用|OK|完了)$/ }).first().click();
    await page.waitForTimeout(500);
    await profiled("block-save", () => page.locator(panelSel).last().getByRole("button", { name: "保存", exact: true }).last().click(), 2000);
    if (await approveBtn().count()) await profiled("block-save-approve", () => approveBtn().click(), 3500);
    await waitSaved();
    const x = page.getByRole("button", { name: "ブロック定義を閉じる" });
    if (await x.count()) await x.click();
  });

  await step("hall", async () => {
    await toMap();
    await side(/^ホール定義/);
    const panel = page.locator(panelSel).last();
    await panel.getByRole("button", { name: "+ 新規" }).click();
    await panel.getByRole("textbox").first().click();
    await page.keyboard.insertText("東1");
    await panel.getByRole("button", { name: "マップ上で頂点を選択" }).click();
    await page.waitForTimeout(1200);
    for (const [x, y] of [[300, 400], [760, 400], [760, 640], [300, 640]]) { await page.mouse.click(x, y); await page.waitForTimeout(400); }
    await shot("hall-vertices");
    const ok1 = page.getByRole("button", { name: "確定", exact: true });
    console.log("VERTEX OK enabled", await ok1.first().isEnabled().catch(() => "?"));
    await profiled("hall-vertices-confirm", () => ok1.first().click(), 1500);
    await shot("hall-after-vertices");
    await dump("hall-after-vertices", panelSel);
    const ok2 = page.locator(panelSel).last().getByRole("button", { name: "確定", exact: true });
    if (await ok2.count()) await profiled("hall-edit-confirm", () => ok2.click(), 1500);
    await shot("hall-list");
    await profiled("hall-save", () => page.locator(panelSel).last().getByRole("button", { name: "保存", exact: true }).last().click(), 2500);
    if (await approveBtn().count()) await profiled("hall-save-approve", () => approveBtn().click(), 3500);
    await waitSaved();
    await shot("hall-after-save");
    const x = page.getByRole("button", { name: "ホール定義エリア設定を閉じる" });
    if (await x.count()) await x.click().catch(() => {});
  });

  await step("rename", async () => {
    const b = page.locator('button[title*="リスト表示"]');
    if (await b.count()) { await b.first().click(); await cards().first().waitFor(); }
    await menu(); await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click(); await page.waitForTimeout(800);
    await btn("メニュー").first().click(); await page.waitForTimeout(400);
    await page.getByRole("button", { name: /名称変更/ }).click();
    await page.waitForTimeout(500);
    const d = page.locator(panelSel).last();
    await d.getByRole("textbox").first().click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("2");
    await profiled("rename-submit", () => d.getByRole("button", { name: "変更", exact: true }).click(), 1500);
    if (await approveBtn().count()) await profiled("rename-approve", () => approveBtn().click(), 3500);
    await waitSaved();
  });
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  await h?.context.close().catch(() => {});
  server.kill();
}

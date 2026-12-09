// Narrow follow-up: (A) under which sequence the first save after opening an event takes the full-commit path;
// (B) script / style / layout split of the item-edit dialog. Nothing is written into the repository.
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const [outDir, kind, eventXlsx, eventsArg = "3"] = process.argv.slice(2);
const EVENTS = Number(eventsArg);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(async () => { console.log("WATCHDOG"); server.kill(); process.exit(2); }, 20 * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, cdp, phone, measure, btn, closeAny, mode, menu, cards, day, waitSaved, longPressCard } = h;
  page.on("dialog", (d) => { d.accept().catch(() => {}); });
  const throttle = Number(process.env.CPU ?? (phone ? 4 : 1));
  const goEventList = async () => {
    await closeAny().catch(() => {});
    if (await btn("Excel取り込み").count()) return;
    await menu();
    await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click();
    await page.waitForTimeout(1000);
  };
  await waitSaved(90000);
  if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  for (let i = 1; i < EVENTS; i++) {
    await goEventList();
    await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
    await page.getByRole("dialog").last().getByRole("button", { name: "別名で復元", exact: true }).click();
    await day(2).waitFor({ timeout: 180000 });
    await waitSaved(180000);
    await page.waitForTimeout(1500);
  }
  if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  await h.context.addInitScript(() => {
    const log = (window.__w = []);
    const W = window.Worker;
    window.Worker = class extends W {
      constructor(url, opts) {
        super(url, opts);
        this.__n = String(url).split("/").pop().split("-")[0].slice(0, 24);
        this.addEventListener("message", (e) => log.push({ t: performance.now(), dir: "in", w: this.__n, id: e.data?.id }));
      }
      postMessage(msg, ...rest) {
        const t = performance.now();
        const r = super.postMessage(msg, ...rest);
        log.push({ t, dir: "out", w: this.__n, id: msg?.id, method: msg?.method ?? msg?.type });
        return r;
      }
    };
  });
  const workerLog = async (label) => {
    const d = await page.evaluate(() => ({ w: window.__w.splice(0), ev: window.__p.ev.map((e) => e.s), st: window.__p.st.slice() }));
    const t0 = d.ev.length ? Math.min(...d.ev) : (d.w[0]?.t ?? 0);
    const out = new Map(d.w.filter((e) => e.dir === "out").map((e) => [e.w + e.id, e]));
    const calls = d.w.filter((e) => e.dir === "in" && out.has(e.w + e.id)).map((e) => { const o = out.get(e.w + e.id); return `${o.method}@${Math.round(o.t - t0)}+${Math.round(e.t - o.t)}ms`; });
    console.log("WORKER", label, JSON.stringify({ calls, status: d.st.map((s) => [Math.round(s.t - t0), s.label.slice(0, 5)]) }));
  };
  const reload = async () => {
    await page.reload({ timeout: 180000 });
    await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 180000 });
    await btn("Excel取り込み").waitFor({ timeout: 180000 });
    await page.waitForTimeout(2500);
    await page.evaluate(() => window.__w.splice(0));
  };
  const openEvent = async (nth = 0, wait = 2500) => {
    await goEventList();
    await page.evaluate(() => window.__w.splice(0));
    await page.getByText(/（復元/).nth(nth).click();
    await cards().first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(wait);
    await waitSaved(30000);
    await workerLog("（イベントを開く間の呼び出し）");
  };
  const curMode = async () => page.getByRole("group", { name: "モード切替" }).getByRole("button").evaluateAll((els) => (els.find((e) => e.getAttribute("aria-pressed") === "true" || e.getAttribute("aria-current") === "true" || e.getAttribute("aria-selected") === "true")?.textContent ?? "?").trim().slice(0, 6));
  const toggleMode = async (label) => {
    const cur = await curMode();
    const target = cur.startsWith("実行") ? "編集モード" : "実行モード";
    await measure(`${label}（${cur}→${target}）`, () => mode(target).click(), null, 3500);
    await workerLog(label);
  };
  const press = async (label, n) => {
    const s = page.getByRole("button", { name: /^Current status/ });
    await s.nth(n).scrollIntoViewIfNeeded().catch(() => {});
    await measure(label, () => s.nth(n).click(), null, 3500);
    await workerLog(label);
    await closeAny();
  };

  if (!process.env.SKIP_A) {
    await reload();
    await openEvent(0);
    await toggleMode("A1 再読み込み→開く→モード切替");
    await toggleMode("A2 続けてモード切替");
    await openEvent(0);
    await toggleMode("B1 一覧へ戻る→同じイベントを開く→モード切替");
    await toggleMode("B2 続けてモード切替");
    await openEvent(0);
    await toggleMode("C1 もう一度 一覧→同じイベント→モード切替");
    await openEvent(1);
    await toggleMode("D1 一覧→別のイベントを開く→モード切替");
    await toggleMode("D2 続けてモード切替");
    await openEvent(0);
    await toggleMode("E1 一覧→元のイベントを開く→モード切替");
    // make sure the event is in execute mode, then reopen and press a status first
    if (!(await curMode()).startsWith("実行")) await toggleMode("E2 実行モードへ");
    await openEvent(0);
    await press("F1 一覧→開く→購入状態を押す", 3);
    await toggleMode("F2 その後モード切替");
    await openEvent(0);
    await measure("G1 一覧→開く→日付 1日目へ", () => day(1).click(), null, 3500); await workerLog("G1");
    await measure("G2 日付 2日目へ", () => day(2).click(), null, 3500); await workerLog("G2");
    await toggleMode("G3 その後モード切替");
    await reload();
    await openEvent(0);
    await press("H1 再読み込み→開く→購入状態を押す", 4);
    await toggleMode("H2 その後モード切替");
  }

  // (B) item-edit dialog: script / style / layout
  await cdp.send("Performance.enable");
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const met = async (name, act, quiet = 1000) => {
    const m0 = await metrics();
    await measure(name, act, null, quiet);
    const m1 = await metrics();
    const d = (k) => Math.round((m1[k] - m0[k]) * 1000);
    console.log("METRIC", name, JSON.stringify({ script: d("ScriptDuration"), style: d("RecalcStyleDuration"), layout: d("LayoutDuration"), task: d("TaskDuration"), styleCount: m1.RecalcStyleCount - m0.RecalcStyleCount, layoutCount: m1.LayoutCount - m0.LayoutCount, nodes: m1.Nodes }));
  };
  if ((await curMode()).startsWith("実行")) { await mode("編集モード").click(); await page.waitForTimeout(1500); }
  await day(2).click().catch(() => {}); await page.waitForTimeout(800);
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const i of [1, 2]) {
    await longPressCard(i);
    await met(`アイテム編集を開く(${i})`, () => btn("編集").first().click());
    const d = page.locator('[aria-modal="true"]').last();
    for (const [label, key] of [["タイトル", "x"], ["ナンバー", "1"], ["ブロック", "あ"]]) {
      const field = d.getByLabel(label, { exact: false }).first();
      await field.click(); await page.keyboard.press("End");
      await met(`編集ダイアログ(${i}) ${label}に1文字`, () => page.keyboard.insertText(key));
      await met(`編集ダイアログ(${i}) ${label}を1文字削除`, () => page.keyboard.press("Backspace"));
    }
    await met(`アイテム編集を閉じる(${i})`, () => closeAny());
  }
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  await h?.context.close().catch(() => {});
  server.kill();
}

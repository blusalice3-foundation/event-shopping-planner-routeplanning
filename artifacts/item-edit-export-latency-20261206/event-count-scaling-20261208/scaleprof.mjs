// Why start-up and item saves take longer with more stored events:
// CPU profiles of the page and the persistence worker with 1 stored event and with 3.
import path from "node:path";
import { pathToFileURL } from "node:url";

const art = path.join(process.env.ESP_REPO, "artifacts/item-edit-export-latency-20261206/other-slow-spots-20261207");
const lib = await import(pathToFileURL(path.join(art, "lib.mjs")).href);
const { summarize } = await import(new URL("./profsum3.mjs", import.meta.url).href);
const [outDir, kind, eventXlsx] = process.argv.slice(2);
const server = await lib.startPreview();
let h;
const watchdog = setTimeout(() => { console.log("WATCHDOG"); server.kill(); process.exit(2); }, 14 * 60000);
try {
  h = await lib.open({ outDir, kind, eventXlsx });
  const { page, cdp, btn, closeAny, menu, cards, day, waitSaved, mode } = h;
  page.on("dialog", (d) => d.accept().catch(() => {}));
  // Times of each request to a worker and of its answer (method names and times only).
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
        log.push({ t, dir: "out", w: this.__n, id: msg?.id, method: msg?.method ?? msg?.type, post: performance.now() - t });
        return r;
      }
    };
  });
  const workerLog = async (label) => {
    const d = await page.evaluate(() => window.__w.splice(0));
    const t0 = d[0]?.t ?? 0;
    const out = new Map(d.filter((e) => e.dir === "out").map((e) => [e.w + e.id, e]));
    const calls = d.filter((e) => e.dir === "in" && out.has(e.w + e.id)).map((e) => { const o = out.get(e.w + e.id); return `${o.w}.${o.method}@${Math.round(o.t - t0)}+${Math.round(e.t - o.t)}ms(post ${Math.round(o.post)})`; });
    console.log("WORKER", label, JSON.stringify(calls));
  };

  // Workers: attach before they run, so that a profile covers a worker from its first statement.
  const sessions = new Map();
  const waiting = new Map();
  let wid = 0;
  let profileNewWorkers = false;
  const wsend = (sessionId, method, params = {}) => new Promise((resolve) => { const id = ++wid; waiting.set(id, resolve); cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) }).catch((e) => resolve({ error: String(e) })); });
  const isPersistence = (info) => info.type === "worker" && path.basename(info.url).startsWith("persistence.worker");
  const startWorkerProfile = async (sid) => { await wsend(sid, "Profiler.enable"); await wsend(sid, "Profiler.setSamplingInterval", { interval: 200 }); await wsend(sid, "Profiler.start"); };
  cdp.on("Target.attachedToTarget", async (e) => {
    sessions.set(e.sessionId, e.targetInfo);
    if (profileNewWorkers && isPersistence(e.targetInfo)) await startWorkerProfile(e.sessionId);
    await wsend(e.sessionId, "Runtime.runIfWaitingForDebugger");
  });
  cdp.on("Target.detachedFromTarget", (e) => sessions.delete(e.sessionId));
  cdp.on("Target.receivedMessageFromTarget", (e) => { const m = JSON.parse(e.message); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });
  const persistenceWorkers = () => [...sessions].filter(([, info]) => isPersistence(info)).map(([sid]) => sid);
  const startMain = async () => { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); };
  const stopAll = async (id, label) => {
    const { profile } = await cdp.send("Profiler.stop");
    summarize(outDir, id + "-main", label + " [画面]", profile);
    for (const sid of persistenceWorkers()) {
      const r = await wsend(sid, "Profiler.stop");
      if (r.result?.profile) summarize(outDir, id + "-worker", label + " [ワーカー]", r.result.profile);
      else console.log("NOPROFILE", JSON.stringify(r).slice(0, 160));
    }
  };

  const startup = async (tag) => {
    await startMain();
    profileNewWorkers = true;
    const n0 = performance.now();
    await page.reload({ timeout: 180000 });
    await page.locator("#loading-screen").waitFor({ state: "hidden", timeout: 180000 });
    await btn("Excel取り込み").waitFor({ timeout: 180000 });
    const ready = Math.round(performance.now() - n0);
    await page.waitForTimeout(2500);
    profileNewWorkers = false;
    await stopAll("startup-" + tag, "起動 " + tag);
    const laf = await page.evaluate(() => window.__p.laf.map((e) => [Math.round(e.s), Math.round(e.d)]));
    console.log("STARTUP", tag, JSON.stringify({ ready, lafSum: laf.reduce((a, e) => a + e[1], 0), long: laf.filter((e) => e[1] > 100) }));
    await workerLog("起動 " + tag);
  };
  const saves = async (tag) => {
    await page.getByText(/（復元/).first().click();
    await cards().first().waitFor({ timeout: 60000 });
    await day(2).click().catch(() => {});
    await page.waitForTimeout(1000);
    await mode("実行モード").click();
    await page.waitForTimeout(1500);
    await waitSaved(30000);
    await page.waitForTimeout(500);
    await page.evaluate(() => window.__w.splice(0));
    const status = page.getByRole("button", { name: /^Current status/ });
    await startMain();
    for (const sid of persistenceWorkers()) await startWorkerProfile(sid);
    for (let i = 0; i < 3; i++) {
      await h.measure(`[${tag}] 購入状態を押す(${i + 1})`, () => status.nth(3 + i).click(), null, 1500);
      await waitSaved(30000);
      await closeAny();
    }
    await stopAll("save-" + tag, "購入状態を3回 " + tag);
    await workerLog("購入状態を3回 " + tag);
    await mode("編集モード").click();
    await page.waitForTimeout(1500);
    await waitSaved(30000);
  };
  const goEventList = async () => {
    await closeAny().catch(() => {});
    if (await btn("Excel取り込み").count()) return;
    await menu();
    await page.waitForTimeout(400);
    await btn("イベント一覧画面へ").click();
    await page.waitForTimeout(1000);
  };
  const restore = async () => {
    await goEventList();
    await page.getByLabel("Excelファイルを選択").setInputFiles(eventXlsx);
    await page.getByRole("dialog").last().getByRole("button", { name: "別名で復元", exact: true }).click();
    await day(2).waitFor({ timeout: 120000 });
    await waitSaved(90000);
    await page.waitForTimeout(1000);
  };

  await waitSaved(60000);
  await startup("1件");
  await saves("1件");
  await restore();
  await restore();
  await startup("3件");
  await saves("3件");
} catch (e) {
  console.log("FATAL", String(e).slice(0, 500));
} finally {
  clearTimeout(watchdog);
  h?.save();
  await h?.context.close().catch(() => {});
  server.kill();
}
